import os from 'node:os'
import { screen, type BaseWindow, type Rectangle } from 'electron'
import type { GamePageMetrics, PersistedWindowBounds } from '@shared/types'
import type { DiagnosticsSink } from '../diagnostics'
import {
  computeGameViewportLayout,
  computeOsMinWindowOuterWidth,
  computeWin11DirectResizeMinContentWidth,
  computeWindowFitPlan,
  isWindows11Release,
  isWindowSnappedToWorkArea,
  MacTilingResizeTracker,
  WINDOW_FIT_WIDTH_TOLERANCE_PX,
} from '../gameViewport'
import { isMacPrimaryMouseButtonPressed, queryMacWindowInLiveResize } from '../macClipHelper'
import { queryWinWindowArranged } from '../winSnapHelper'

const IS_WINDOWS_11 = isWindows11Release(process.platform, os.release())

const RESTORE_TRANSITION_MS = 800
const RESTORE_TRANSITION_GRACE_MS = 300
const RESTORE_BOUNDS_TOLERANCE_PX = 2
const RESIZE_SYNC_BURST_WINDOW_MS = 2000
const RESIZE_SYNC_BURST_LIMIT = 6
const WORK_AREA_OVERFLOW_TOLERANCE_PX = 8
const AUTO_FIT_SUPPRESS_AFTER_UNMAXIMIZE_MS = 800
const WINDOW_MOVE_JUMP_PX = 48
const WINDOW_MOVE_LOG_INTERVAL_MS = 400
const IGNORED_RESIZE_LOG_INTERVAL_MS = 500
const WINDOW_GEOMETRY_QUIET_MS = 400
const PROGRAMMATIC_RESIZE_ECHO_MS = 80
const PROGRAMMATIC_RESIZE_ECHO_TOLERANCE_PX = 2
const EXTERNAL_FIT_REVERT_WINDOW_MS = 120
const RESIZE_ANCHOR_TOLERANCE_PX = 3
const POST_RESTORE_FIT_MAX_WAIT_MS = 10_000
const WM_ENTERSIZEMOVE = 0x0231
const WM_EXITSIZEMOVE = 0x0232
export const MIN_WINDOW_HEIGHT = 400
const INLINE_RESTORE_DRIFT_TOLERANCE_PX = 4
const RESTORED_SNAPPED_DRIFT_TOLERANCE_PX = 4

function buildPersistedWindowBounds(
  bounds: Rectangle,
  wasSnapped: boolean,
): PersistedWindowBounds {
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized: false,
    ...(wasSnapped ? { wasSnapped: true } : {}),
  }
}

export interface WindowFitContext {
  plan: ReturnType<typeof computeWindowFitPlan>
  osMinOuterWidth: number
  directResizeMinContentWidth: number
  contentW: number
  contentH: number
  frameExtraW: number
  currentBounds: Rectangle
  workArea: Rectangle
}

interface ObservedWindowSnapshot {
  bounds: Rectangle
  contentBounds: Rectangle | null
  nativeArranged: boolean | null
}

export interface BoundsControllerHost {
  getMainWindow(): BaseWindow | null
  getLayoutInputs(): {
    titleBarHeight: number
    leftSidebarWidth: number
    rightWidth: number
    minRightWidth: number
    maxRightWidth: number
    rightCollapsed: boolean
    splitterWidth: number
    minCenterWidth: number
    mobageBarVisible: boolean
    gbfSubmenuVisible: boolean
    gameZoomFactor: number
    stableGbfGameWidth: number
    mobileViewportMode?: boolean
    metrics: GamePageMetrics
    isDragging: boolean
    onboardingActive?: boolean
  }
  isClosingOrDisposed(): boolean
  onRightWidthDragged(nextWidth: number): void
  onNativeSizeMoveEnd?: () => void
  saveLayout(): void
  updateViewBounds(): void
}

export class WindowBoundsController {
  private readonly diagnosticsSink?: DiagnosticsSink
  private persistedWindowBounds: PersistedWindowBounds | undefined
  private isProgrammaticResize = false
  private programmaticResizeEcho: { width: number; height: number; expiresAt: number } | null = null
  private programmaticNonSnappedBounds: Rectangle | null = null
  private nonConvergentFit: { targetContentWidth: number; observedContentWidth: number } | null =
    null
  private isNativeSizeMoveActive = false
  private pendingSettleAfterSizeMove = false
  private resizeSettleTimer: NodeJS.Timeout | null = null
  private boundsSaveTimer: NodeJS.Timeout | null = null
  private lastAppliedMinimumSize: { width: number; height: number } | null = null
  private lastAppliedDirectResizeMinContentWidth: number | null = null
  private restoredSnappedBounds: Rectangle | null = null
  private resizeSyncBurst = 0
  private lastResizeSyncAt = 0
  private lastObservedWindowSize: { width: number; height: number } | null = null
  private lastObservedSnapshot: ObservedWindowSnapshot | null = null
  private resizeBurstStartBounds: Rectangle | null = null
  private autoFitSuppressedUntil = 0
  private unmaximizeFitTimer: NodeJS.Timeout | null = null
  private lastUserGeometryAt = 0
  private lastIgnoredResizeLogAt = 0
  private lastMoveBounds: Rectangle | null = null
  private lastMoveLogAt = 0
  private pendingRestore: { bounds: Rectangle | null } | null = null
  private restoreTransition:
    | { bounds: Rectangle | null; activatedAt: number; deadline: number; sawInflation: boolean }
    | null = null
  private inlineExpandRestoreSnapshot: {
    preExpandBounds: Rectangle
    expandedBounds: Rectangle
    wasSnappedBeforeExpand: boolean
  } | null = null
  private readonly macTilingTracker = new MacTilingResizeTracker()
  private lastFitWrite: {
    fromContentWidth: number
    targetContentWidth: number
    writtenAt: number
  } | null = null
  private readonly queryNativeWindowArranged: (win: BaseWindow) => boolean | null
  private readonly queryMacLiveResize: (win: BaseWindow) => boolean | null
  private readonly queryMacPrimaryMousePressed: () => boolean
  private readonly syncDirectResizeMinContentWidth?: (
    win: BaseWindow,
    minContentWidthDip: number,
  ) => boolean | void

  constructor(options: {
    persistedWindowBounds?: PersistedWindowBounds
    diagnosticsSink?: DiagnosticsSink
    queryNativeWindowArranged?: (win: BaseWindow) => boolean | null
    queryMacWindowInLiveResize?: (win: BaseWindow) => boolean | null
    queryMacPrimaryMouseButtonPressed?: () => boolean
    syncDirectResizeMinContentWidth?: (win: BaseWindow, minContentWidthDip: number) => boolean | void
  }) {
    this.persistedWindowBounds = options.persistedWindowBounds
    this.diagnosticsSink = options.diagnosticsSink
    this.queryNativeWindowArranged =
      options.queryNativeWindowArranged ?? ((win) => queryWinWindowArranged(win))
    this.queryMacLiveResize =
      options.queryMacWindowInLiveResize ?? ((win) => queryMacWindowInLiveResize(win))
    this.queryMacPrimaryMousePressed =
      options.queryMacPrimaryMouseButtonPressed ?? (() => isMacPrimaryMouseButtonPressed())
    this.syncDirectResizeMinContentWidth = options.syncDirectResizeMinContentWidth
  }

  getPersistedWindowBounds(): PersistedWindowBounds | undefined {
    return this.persistedWindowBounds
  }

  isUserResizingOrMoving(): boolean {
    return this.isNativeSizeMoveActive
  }

  setPersistedWindowBounds(bounds: PersistedWindowBounds | undefined): void {
    this.persistedWindowBounds = bounds
    if (!bounds?.wasSnapped) {
      this.restoredSnappedBounds = null
    }
  }

  /**
   * Arms a non-OS hold after restoring a window persisted with `wasSnapped: true` so
   * startup `game-metrics` do not immediately shrink away the user's Snap Layout width.
   * Cleared as soon as the window leaves these bounds or undergoes maximize/unmaximize/reset.
   */
  armRestoredSnappedHold(mainWindow: BaseWindow | null): boolean {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.isMaximized() ||
      mainWindow.isFullScreen() ||
      mainWindow.isMinimized()
    ) {
      this.restoredSnappedBounds = null
      return false
    }
    const b = mainWindow.getBounds()
    if (b.width <= 0 || b.height <= 0) {
      this.restoredSnappedBounds = null
      return false
    }
    this.restoredSnappedBounds = { x: b.x, y: b.y, width: b.width, height: b.height }
    return true
  }

  clearRestoredSnappedHold(): void {
    this.restoredSnappedBounds = null
  }

  syncAndCheckRestoredSnappedHold(mainWindow: BaseWindow | null): boolean {
    const anchor = this.restoredSnappedBounds
    if (!anchor || !mainWindow || mainWindow.isDestroyed()) return false
    if (mainWindow.isMaximized() || mainWindow.isFullScreen()) {
      this.restoredSnappedBounds = null
      return false
    }
    if (
      mainWindow.isMinimized() ||
      this.pendingRestore !== null ||
      this.isRestoreTransitionActive()
    ) {
      return true
    }
    const b = mainWindow.getBounds()
    if (WindowBoundsController.boundsDiffer(b, anchor, RESTORED_SNAPPED_DRIFT_TOLERANCE_PX)) {
      this.restoredSnappedBounds = null
      return false
    }
    return true
  }

  /** Returns true when auto-shrink must stay off (live OS Snap or restored `wasSnapped` hold). */
  shouldPreserveSnappedWidth(mainWindow: BaseWindow | null): boolean {
    return this.isWindowSnapped(mainWindow) || this.syncAndCheckRestoredSnappedHold(mainWindow)
  }

  clearInlineExpandSnapshot(): void {
    this.inlineExpandRestoreSnapshot = null
  }

  isNativeSizeMoveInProgress(): boolean {
    return this.isNativeSizeMoveActive
  }

  /**
   * Returns the effective main-window content width (DIP px) for TopToolbar live previewing:
   * - If an inline tool panel temporarily expanded the window and the snapshot still matches
   *   the current bounds, returns the pre-expand content width that will be restored on collapse
   *   (preserving zoom, Mobage bar, #submenu, and narrow snap slots).
   * - Otherwise (detached panel, wide snap/maximized where inline expand did not grow the window,
   *   or permanently expanded inline panel), returns `mainWindow.getContentSize()[0]`.
   */
  getEffectiveToolbarPreviewWidth(mainWindow: BaseWindow | null): number | undefined {
    if (!mainWindow || mainWindow.isDestroyed()) return undefined
    if (typeof mainWindow.getContentSize !== 'function') return undefined
    const contentW = Math.round(mainWindow.getContentSize()[0] ?? 0)
    if (!Number.isFinite(contentW) || contentW <= 0) return undefined

    const snapshot = this.inlineExpandRestoreSnapshot
    if (
      snapshot &&
      !mainWindow.isMaximized?.() &&
      !mainWindow.isFullScreen?.() &&
      !mainWindow.isMinimized?.() &&
      typeof mainWindow.getBounds === 'function'
    ) {
      const currentBounds = mainWindow.getBounds()
      if (
        !WindowBoundsController.boundsDiffer(
          currentBounds,
          snapshot.expandedBounds,
          INLINE_RESTORE_DRIFT_TOLERANCE_PX,
        )
      ) {
        const frameExtraW = Math.max(0, currentBounds.width - contentW)
        const preExpandContentW = Math.round(snapshot.preExpandBounds.width - frameExtraW)
        if (Number.isFinite(preExpandContentW) && preExpandContentW > 0) {
          return preExpandContentW
        }
      }
    }
    return contentW
  }

  resetForNewWindow(): void {
    this.lastAppliedMinimumSize = null
    this.lastAppliedDirectResizeMinContentWidth = null
    this.resizeSyncBurst = 0
    this.lastResizeSyncAt = 0
    this.lastObservedWindowSize = null
    this.lastObservedSnapshot = null
    this.pendingRestore = null
    this.restoreTransition = null
    this.resizeBurstStartBounds = null
    this.autoFitSuppressedUntil = 0
    this.lastUserGeometryAt = 0
    this.programmaticResizeEcho = null
    this.programmaticNonSnappedBounds = null
    this.inlineExpandRestoreSnapshot = null
    this.restoredSnappedBounds = null
    this.nonConvergentFit = null
    this.macTilingTracker.reset()
    this.lastFitWrite = null
    this.isNativeSizeMoveActive = false
    this.pendingSettleAfterSizeMove = false
    if (this.unmaximizeFitTimer) {
      clearTimeout(this.unmaximizeFitTimer)
      this.unmaximizeFitTimer = null
    }
    this.lastMoveBounds = null
    this.lastMoveLogAt = 0
  }

  attachToWindow(mainWindow: BaseWindow, host: BoundsControllerHost): void {
    this.recordObservedSnapshot(mainWindow)
    this.resizeBurstStartBounds = null
    mainWindow.on('resize', () => {
      if (!this.isProgrammaticResize && !this.isMatchingProgrammaticResizeEcho(mainWindow)) {
        this.syncAndCheckRestoredSnappedHold(mainWindow)
      }
      this.trackUserGeometryChange(mainWindow)
      this.observeUserWindowGeometry(mainWindow)
      this.handleWindowResize(host)
      this.scheduleBoundsPersist(host)
    })
    mainWindow.on('move', () => {
      this.trackUserGeometryChange(mainWindow)
      if (!this.isProgrammaticResize && !this.isMatchingProgrammaticResizeEcho(mainWindow)) {
        this.syncAndCheckRestoredSnappedHold(mainWindow)
        this.observeUserWindowGeometry(mainWindow)
        this.macTilingTracker.onMove(() => this.isWindowSnapped(mainWindow))
      }
      this.scheduleBoundsPersist(host)
      this.logWindowMove(mainWindow)
    })
    mainWindow.on('maximize', () => {
      if (this.unmaximizeFitTimer) {
        clearTimeout(this.unmaximizeFitTimer)
        this.unmaximizeFitTimer = null
      }
      this.pendingRestore = null
      this.restoreTransition = null
      this.clearResizeTimers()
      this.autoFitSuppressedUntil = 0
      this.inlineExpandRestoreSnapshot = null
      this.restoredSnappedBounds = null
      this.lastFitWrite = null
      this.resizeBurstStartBounds = null
      if (mainWindow.isDestroyed()) {
        this.lastObservedSnapshot = null
      } else {
        this.recordObservedSnapshot(mainWindow, { allowMaximized: true })
      }
      this.macTilingTracker.reset()
      this.captureCurrentWindowBounds(mainWindow, host, true)
      host.updateViewBounds()
    })
    mainWindow.on('unmaximize', () => {
      this.pendingRestore = null
      this.restoreTransition = null
      this.restoredSnappedBounds = null
      this.lastFitWrite = null
      this.resizeBurstStartBounds = null
      this.recordObservedSnapshot(mainWindow)
      this.macTilingTracker.reset()
      this.captureCurrentWindowBounds(mainWindow, host, true)
      this.autoFitSuppressedUntil = Date.now() + AUTO_FIT_SUPPRESS_AFTER_UNMAXIMIZE_MS
      host.updateViewBounds()
      this.schedulePostRestoreGrowFit(host)
    })
    if (
      process.platform === 'win32' &&
      'hookWindowMessage' in mainWindow &&
      typeof mainWindow.hookWindowMessage === 'function'
    ) {
      mainWindow.hookWindowMessage(WM_ENTERSIZEMOVE, () => {
        this.isNativeSizeMoveActive = true
        this.inlineExpandRestoreSnapshot = null
      })
      mainWindow.hookWindowMessage(WM_EXITSIZEMOVE, () => {
        this.isNativeSizeMoveActive = false
        this.lastUserGeometryAt = Date.now()
        if (!this.isRestoreTransitionActive()) {
          this.recordObservedSnapshot(mainWindow)
        }
        this.refreshMinimumWindowSize(mainWindow, host)
        host.onNativeSizeMoveEnd?.()
        if (this.pendingSettleAfterSizeMove) {
          this.pendingSettleAfterSizeMove = false
          this.scheduleResizeSettle(host)
        }
      })
    }
    mainWindow.on('restore', () => {
      this.activateRestoreTransition()
    })
    mainWindow.on('minimize', () => {
      this.recordBoundsBeforeMinimize(mainWindow, host)
    })
  }

  captureCurrentWindowBounds(
    mainWindow: BaseWindow | null,
    host: BoundsControllerHost,
    saveNow = false,
  ): void {
    if (!mainWindow || mainWindow.isDestroyed() || this.isProgrammaticResize) {
      return
    }
    if (
      mainWindow.isMinimized() ||
      mainWindow.isFullScreen() ||
      this.pendingRestore !== null ||
      this.isRestoreTransitionActive()
    ) {
      return
    }
    if (mainWindow.isMaximized()) {
      const prev = this.persistedWindowBounds ?? mainWindow.getBounds()
      this.persistedWindowBounds = {
        x: prev.x,
        y: prev.y,
        width: prev.width,
        height: prev.height,
        isMaximized: true,
      }
    } else {
      const b = mainWindow.getBounds()
      this.persistedWindowBounds = buildPersistedWindowBounds(
        b,
        this.shouldPreserveSnappedWidth(mainWindow),
      )
    }
    if (saveNow) {
      host.saveLayout()
    }
  }

  private scheduleBoundsPersist(host: BoundsControllerHost): void {
    const mainWindow = host.getMainWindow()
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      this.isProgrammaticResize ||
      mainWindow.isMaximized() ||
      mainWindow.isMinimized() ||
      mainWindow.isFullScreen() ||
      this.pendingRestore !== null ||
      this.isRestoreTransitionActive()
    ) {
      return
    }
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer)
    }
    this.boundsSaveTimer = setTimeout(() => {
      this.boundsSaveTimer = null
      this.captureCurrentWindowBounds(host.getMainWindow(), host, true)
    }, 250)
  }

  private matchesProgrammaticNonSnappedBounds(bounds: Rectangle): boolean {
    if (!this.programmaticNonSnappedBounds) return false
    const p = this.programmaticNonSnappedBounds
    const matches =
      Math.abs(bounds.x - p.x) <= 4 &&
      Math.abs(bounds.y - p.y) <= 4 &&
      Math.abs(bounds.width - p.width) <= 4 &&
      Math.abs(bounds.height - p.height) <= 4
    if (!matches) {
      this.programmaticNonSnappedBounds = null
    }
    return matches
  }

  isWindowSnapped(mainWindow: BaseWindow | null): boolean {
    if (!mainWindow || mainWindow.isDestroyed()) return false
    if (mainWindow.isMaximized() || mainWindow.isMinimized() || mainWindow.isFullScreen()) {
      return false
    }
    // Prefer Win32 IsWindowArranged(HWND) on Windows 10 1903+/11 so every Snap Layout,
    // Snap Group divider drag, and un-snap transition reflects the authoritative OS state.
    const nativeArranged = this.queryNativeWindowArranged(mainWindow)
    if (nativeArranged !== null) {
      return nativeArranged
    }
    const bounds = mainWindow.getBounds()
    if (this.matchesProgrammaticNonSnappedBounds(bounds)) {
      return false
    }
    const contentBounds = mainWindow.getContentBounds()
    const normalBounds =
      typeof mainWindow.getNormalBounds === 'function' ? mainWindow.getNormalBounds() : null
    const workArea = screen.getDisplayMatching(bounds).workArea
    return isWindowSnappedToWorkArea({
      bounds,
      normalBounds,
      contentBounds,
      workArea,
      platform: process.platform,
      allowDarwinEdgeTiling: this.macTilingTracker.shouldAllowEdgeTiling(process.platform),
    })
  }

  private clearResizeTimers(): void {
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
      this.resizeSettleTimer = null
    }
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer)
      this.boundsSaveTimer = null
    }
  }

  clearPendingLifecycleTasks(): void {
    this.pendingRestore = null
    this.restoreTransition = null
    this.clearResizeTimers()
    this.isProgrammaticResize = false
    this.programmaticResizeEcho = null
    this.programmaticNonSnappedBounds = null
    this.inlineExpandRestoreSnapshot = null
    this.nonConvergentFit = null
    this.macTilingTracker.reset()
    this.lastFitWrite = null
    this.lastObservedSnapshot = null
    this.resizeBurstStartBounds = null
    this.isNativeSizeMoveActive = false
    this.pendingSettleAfterSizeMove = false
    if (this.unmaximizeFitTimer) {
      clearTimeout(this.unmaximizeFitTimer)
      this.unmaximizeFitTimer = null
    }
  }

  private recordObservedSnapshot(
    mainWindow: BaseWindow,
    options?: {
      bounds?: Rectangle
      nativeArranged?: boolean | null
      skipNativeArrangedQuery?: boolean
      allowMaximized?: boolean
    },
  ): ObservedWindowSnapshot | null {
    if (
      mainWindow.isDestroyed() ||
      mainWindow.isFullScreen() ||
      mainWindow.isMinimized() ||
      (!options?.allowMaximized && mainWindow.isMaximized())
    ) {
      return null
    }
    const bounds = options?.bounds ? { ...options.bounds } : { ...mainWindow.getBounds() }
    const nativeArranged = options?.skipNativeArrangedQuery
      ? (this.lastObservedSnapshot?.nativeArranged ?? null)
      : options?.nativeArranged !== undefined
        ? options.nativeArranged
        : this.queryNativeWindowArranged(mainWindow)
    // `contentBounds` is only needed by the geometric fallback (`nativeArranged === null`);
    // skip extra native/C++ reads during Win32 live drags and when IsWindowArranged is active.
    const contentBounds = options?.skipNativeArrangedQuery
      ? (this.lastObservedSnapshot?.contentBounds ?? null)
      : nativeArranged === null && typeof mainWindow.getContentBounds === 'function'
        ? { ...mainWindow.getContentBounds() }
        : null
    const snapshot: ObservedWindowSnapshot = { bounds, contentBounds, nativeArranged }
    this.lastObservedSnapshot = snapshot
    return snapshot
  }

  private wasWindowSnappedBeforeMinimize(
    mainWindow: BaseWindow,
    normalBounds: Rectangle | null,
  ): boolean {
    // Win32 IsWindowArranged(HWND) returns FALSE once IsIconic(HWND) is TRUE, so only
    // query live while still unminimized; once minimized, rely on the last non-minimized
    // native arranged state observed prior to minimize.
    if (this.syncAndCheckRestoredSnappedHold(mainWindow)) {
      return true
    }
    const liveArranged = !mainWindow.isMinimized()
      ? this.queryNativeWindowArranged(mainWindow)
      : null
    if (liveArranged !== null) {
      return liveArranged
    }
    const snapshot = this.lastObservedSnapshot
    if (snapshot && snapshot.nativeArranged !== null) {
      return snapshot.nativeArranged
    }
    const preMinimizeBounds = !mainWindow.isMinimized()
      ? mainWindow.getBounds()
      : (snapshot?.bounds ?? null)
    if (!preMinimizeBounds || preMinimizeBounds.width <= 0 || preMinimizeBounds.height <= 0) {
      return false
    }
    if (this.matchesProgrammaticNonSnappedBounds(preMinimizeBounds)) {
      return false
    }
    const preMinimizeContentBounds = !mainWindow.isMinimized()
      ? typeof mainWindow.getContentBounds === 'function'
        ? mainWindow.getContentBounds()
        : preMinimizeBounds
      : (snapshot?.contentBounds ?? preMinimizeBounds)
    const workArea = screen.getDisplayMatching(preMinimizeBounds).workArea
    return isWindowSnappedToWorkArea({
      bounds: preMinimizeBounds,
      normalBounds,
      contentBounds: preMinimizeContentBounds,
      workArea,
      platform: process.platform,
      allowDarwinEdgeTiling: this.macTilingTracker.shouldAllowEdgeTiling(process.platform),
    })
  }

  private recordBoundsBeforeMinimize(mainWindow: BaseWindow, host: BoundsControllerHost): void {
    if (mainWindow.isDestroyed()) return
    const hadPendingBoundsSave = this.boundsSaveTimer !== null
    this.clearResizeTimers()
    if (mainWindow.isMaximized() || mainWindow.isFullScreen()) {
      this.pendingRestore = null
      return
    }
    const normalBounds =
      typeof mainWindow.getNormalBounds === 'function' ? mainWindow.getNormalBounds() : null
    const snappedBeforeMinimize = this.wasWindowSnappedBeforeMinimize(mainWindow, normalBounds)
    if (
      hadPendingBoundsSave &&
      !this.isProgrammaticResize &&
      this.pendingRestore === null &&
      !this.isRestoreTransitionActive()
    ) {
      if (!mainWindow.isMinimized()) {
        this.captureCurrentWindowBounds(mainWindow, host, true)
      } else if (
        this.lastObservedSnapshot &&
        this.lastObservedSnapshot.bounds.width > 0 &&
        this.lastObservedSnapshot.bounds.height > 0
      ) {
        this.persistedWindowBounds = buildPersistedWindowBounds(
          this.lastObservedSnapshot.bounds,
          snappedBeforeMinimize,
        )
        host.saveLayout()
      }
    }
    if (snappedBeforeMinimize) {
      // Snapped/arranged windows retain their pre-snap floating bounds in Win32
      // WINDOWPLACEMENT.rcNormalPosition (`getNormalBounds()`). Pinning back to those
      // on restore would shrink the window and break OS Snap Layouts, so use a
      // suppress-only restore transition instead of issuing setBounds.
      this.pendingRestore = { bounds: null }
      return
    }
    const bounds = normalBounds ?? mainWindow.getBounds()
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      this.pendingRestore = null
      return
    }
    this.pendingRestore = { bounds: { ...bounds } }
  }

  private activateRestoreTransition(): void {
    const pending = this.pendingRestore
    if (!pending) return
    this.pendingRestore = null
    const now = Date.now()
    this.restoreTransition = {
      bounds: pending.bounds ? { ...pending.bounds } : null,
      activatedAt: now,
      deadline: now + RESTORE_TRANSITION_MS,
      sawInflation: false,
    }
    this.clearResizeTimers()
  }

  private isRestoreTransitionActive(): boolean {
    const transition = this.restoreTransition
    if (!transition) return false
    if (Date.now() > transition.deadline) {
      this.restoreTransition = null
      return false
    }
    return true
  }

  private isMatchingProgrammaticResizeEcho(mainWindow: BaseWindow): boolean {
    const echo = this.programmaticResizeEcho
    if (!echo || mainWindow.isDestroyed()) return false
    if (Date.now() > echo.expiresAt) {
      this.programmaticResizeEcho = null
      return false
    }
    const [width, height] = mainWindow.getSize()
    return (
      Math.abs(width - echo.width) <= PROGRAMMATIC_RESIZE_ECHO_TOLERANCE_PX &&
      Math.abs(height - echo.height) <= PROGRAMMATIC_RESIZE_ECHO_TOLERANCE_PX
    )
  }

  private runProgrammaticBoundsWrite(
    host: BoundsControllerHost,
    write: () => void,
    persistAfter = false,
  ): { boundsAfter: Rectangle; contentSizeAfter: [number, number] } {
    const win = host.getMainWindow()!
    this.isProgrammaticResize = true
    try {
      write()
    } finally {
      this.isProgrammaticResize = false
    }
    const boundsAfter = win.getBounds()
    const contentSizeAfter = win.getContentSize() as [number, number]
    this.programmaticResizeEcho = {
      width: boundsAfter.width,
      height: boundsAfter.height,
      expiresAt: Date.now() + PROGRAMMATIC_RESIZE_ECHO_MS,
    }
    this.lastObservedWindowSize = { width: boundsAfter.width, height: boundsAfter.height }
    this.recordObservedSnapshot(win, { bounds: boundsAfter })
    this.resizeBurstStartBounds = null
    if (persistAfter && !host.isClosingOrDisposed()) {
      this.captureCurrentWindowBounds(win, host, true)
    }
    return { boundsAfter, contentSizeAfter }
  }

  private applyRestoreTransitionBounds(host: BoundsControllerHost): void {
    const mainWindow = host.getMainWindow()
    const transition = this.restoreTransition
    if (!transition || !mainWindow || mainWindow.isDestroyed()) return

    const nativeArranged = this.queryNativeWindowArranged(mainWindow)
    if (transition.bounds && nativeArranged === true) {
      // Never write pre-minimize bounds onto a window that Windows restored into a Snap Layout.
      transition.bounds = null
    }

    if (!transition.bounds && nativeArranged !== false) {
      // Keep the pre-minimize snapshot fresh even if the restore transition expires by deadline
      // without another resize event after RESTORE_TRANSITION_GRACE_MS, without letting a
      // transient lagging restore frame clobber a known arranged snapshot.
      this.recordObservedSnapshot(mainWindow, { nativeArranged })
    }

    if (transition.bounds) {
      const current = mainWindow.getBounds()
      const inflated =
        current.width > transition.bounds.width + RESTORE_BOUNDS_TOLERANCE_PX ||
        current.height > transition.bounds.height + RESTORE_BOUNDS_TOLERANCE_PX

      if (inflated) {
        transition.sawInflation = true
        const restoreBounds = transition.bounds
        this.runProgrammaticBoundsWrite(host, () => {
          mainWindow.setBounds(restoreBounds)
        })
        host.updateViewBounds()
        return
      }
    }

    const elapsed = Date.now() - transition.activatedAt
    if (transition.sawInflation || elapsed > RESTORE_TRANSITION_GRACE_MS) {
      this.restoreTransition = null
      this.recordObservedSnapshot(mainWindow, { nativeArranged })
      host.updateViewBounds()
      return
    }

    host.updateViewBounds()
  }

  private handleWindowResize(host: BoundsControllerHost): void {
    const mainWindow = host.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) return
    const sizeChanged = this.trackObservedWindowSize(mainWindow)
    if (
      this.isProgrammaticResize ||
      this.isMatchingProgrammaticResizeEcho(mainWindow) ||
      mainWindow.isMaximized() ||
      mainWindow.isFullScreen() ||
      mainWindow.isMinimized()
    ) {
      host.updateViewBounds()
      return
    }

    if (this.pendingRestore) {
      this.activateRestoreTransition()
    }
    if (this.isRestoreTransitionActive()) {
      this.applyRestoreTransitionBounds(host)
      return
    }

    if (!sizeChanged) {
      this.logIgnoredResize(mainWindow)
      host.updateViewBounds()
      return
    }

    const [contentWidth, contentHeight] = mainWindow.getContentSize()
    const macInLiveResize =
      process.platform === 'darwin' ? this.queryMacLiveResize(mainWindow) : null
    const macManualBorderDrag = this.macTilingTracker.onResize(
      macInLiveResize,
      macInLiveResize === true ? this.queryMacPrimaryMousePressed() : false,
      () => this.isWindowSnapped(mainWindow),
    )

    if (this.lastFitWrite) {
      if (Date.now() - this.lastFitWrite.writtenAt > EXTERNAL_FIT_REVERT_WINDOW_MS) {
        this.lastFitWrite = null
      } else if (!this.isNativeSizeMoveActive && !macManualBorderDrag) {
        const { fromContentWidth, targetContentWidth } = this.lastFitWrite
        if (
          Math.abs(contentWidth - fromContentWidth) <= WINDOW_FIT_WIDTH_TOLERANCE_PX &&
          Math.abs(contentWidth - targetContentWidth) > WINDOW_FIT_WIDTH_TOLERANCE_PX
        ) {
          this.nonConvergentFit = {
            targetContentWidth,
            observedContentWidth: contentWidth,
          }
          this.diagnosticsSink?.({
            category: 'viewport',
            event: 'window-fit-loop-guard',
            data: {
              reason: 'external-revert',
              targetContentWidth,
              contentWidth,
              contentHeight,
            },
          })
          this.lastFitWrite = null
          host.updateViewBounds()
          return
        }
      }
    }

    const inputs = host.getLayoutInputs()
    if (
      !inputs.rightCollapsed &&
      inputs.metrics.hasGameColumn &&
      !inputs.metrics.hasModalOverlay &&
      !inputs.isDragging
    ) {
      const layout = computeGameViewportLayout({
        contentWidth,
        contentHeight,
        topBarHeight: inputs.titleBarHeight,
        leftSidebarWidth: inputs.leftSidebarWidth,
        rightWidth: inputs.rightWidth,
        rightCollapsed: inputs.rightCollapsed,
        splitterWidth: inputs.splitterWidth,
        minCenterWidth: inputs.minCenterWidth,
        mobageBarVisible: inputs.mobageBarVisible,
        gbfSubmenuVisible: inputs.gbfSubmenuVisible,
        webZoomFactor: inputs.gameZoomFactor,
        minStableGameWidth: inputs.stableGbfGameWidth,
        mobileViewportMode: inputs.mobileViewportMode,
        metrics: inputs.metrics,
      })
      const draggedRight =
        contentWidth - inputs.leftSidebarWidth - layout.desiredClipWidth - inputs.splitterWidth
      if (draggedRight >= inputs.minRightWidth) {
        const nextRight = Math.min(inputs.maxRightWidth, Math.round(draggedRight))
        if (nextRight !== inputs.rightWidth) {
          host.onRightWidthDragged(nextRight)
        }
      }
    }

    host.updateViewBounds()
    this.scheduleResizeSettle(host)
  }

  private scheduleResizeSettle(host: BoundsControllerHost): void {
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
    }
    this.resizeSettleTimer = setTimeout(() => {
      this.resizeSettleTimer = null
      const mainWindow = host.getMainWindow()
      if (
        !mainWindow ||
        mainWindow.isDestroyed() ||
        mainWindow.isMaximized() ||
        mainWindow.isFullScreen() ||
        mainWindow.isMinimized() ||
        this.isRestoreTransitionActive()
      ) {
        return
      }
      if (this.isNativeSizeMoveActive) {
        this.pendingSettleAfterSizeMove = true
        return
      }
      if (process.platform === 'darwin' && this.queryMacLiveResize(mainWindow) === true) {
        this.scheduleResizeSettle(host)
        return
      }
      if (Date.now() < this.autoFitSuppressedUntil) {
        this.diagnosticsSink?.({
          category: 'viewport',
          event: 'window-auto-fit-suppressed',
          data: {
            reason: 'unmaximize',
            remainingMs: this.autoFitSuppressedUntil - Date.now(),
            bounds: mainWindow.getBounds(),
          },
        })
        return
      }
      const inputs = host.getLayoutInputs()
      if (inputs.metrics.hasGameColumn && !inputs.metrics.hasModalOverlay) {
        host.saveLayout()
        if (!this.tryConsumeResizeSyncBudget(mainWindow)) {
          return
        }
        const snapped = this.isWindowSnapped(mainWindow)
        this.macTilingTracker.onResizeSettled(snapped, process.platform)
        const preserveWidth = snapped || this.syncAndCheckRestoredSnappedHold(mainWindow)
        this.syncWindowToLayout(host, {
          allowShrink: !preserveWidth,
          allowGrow: !preserveWidth,
          fromResizeSettle: true,
        })
      }
    }, 160)
  }

  private observeUserWindowGeometry(mainWindow: BaseWindow): void {
    if (
      mainWindow.isDestroyed() ||
      this.isProgrammaticResize ||
      this.isMatchingProgrammaticResizeEcho(mainWindow) ||
      mainWindow.isMaximized() ||
      mainWindow.isFullScreen() ||
      mainWindow.isMinimized() ||
      this.pendingRestore !== null ||
      this.isRestoreTransitionActive()
    ) {
      return
    }
    const previousBounds = this.lastObservedSnapshot?.bounds ?? null
    const snapshot = this.recordObservedSnapshot(mainWindow, {
      skipNativeArrangedQuery: this.isNativeSizeMoveActive,
    })
    if (snapshot) {
      this.updateResizeBurstAnchor(previousBounds, snapshot.bounds)
    }
  }

  private updateResizeBurstAnchor(previous: Rectangle | null, current: Rectangle): void {
    if (!previous) return
    if (
      current.x === previous.x &&
      current.y === previous.y &&
      current.width === previous.width &&
      current.height === previous.height
    ) {
      return
    }
    if (current.width !== previous.width) {
      if (!this.resizeBurstStartBounds) {
        this.resizeBurstStartBounds = { ...previous }
      }
    } else {
      this.resizeBurstStartBounds = null
    }
  }

  private trackObservedWindowSize(mainWindow: BaseWindow): boolean {
    if (mainWindow.isDestroyed()) return true
    const [width, height] = mainWindow.getSize()
    const previous = this.lastObservedWindowSize
    this.lastObservedWindowSize = { width, height }
    if (!previous) return true
    return previous.width !== width || previous.height !== height
  }

  private schedulePostRestoreGrowFit(
    host: BoundsControllerHost,
    delayMs = AUTO_FIT_SUPPRESS_AFTER_UNMAXIMIZE_MS,
    deadlineAt = Date.now() + POST_RESTORE_FIT_MAX_WAIT_MS,
  ): void {
    if (this.unmaximizeFitTimer) {
      clearTimeout(this.unmaximizeFitTimer)
    }
    this.unmaximizeFitTimer = setTimeout(() => {
      this.unmaximizeFitTimer = null
      const mainWindow = host.getMainWindow()
      const inputs = host.getLayoutInputs()
      if (
        !mainWindow ||
        mainWindow.isDestroyed() ||
        host.isClosingOrDisposed() ||
        inputs.isDragging ||
        mainWindow.isMaximized() ||
        mainWindow.isFullScreen() ||
        mainWindow.isMinimized() ||
        this.isRestoreTransitionActive()
      ) {
        return
      }
      if (!inputs.metrics.hasGameColumn || inputs.metrics.hasModalOverlay) {
        return
      }
      const now = Date.now()
      if (now >= deadlineAt) {
        return
      }
      if (this.isNativeSizeMoveActive) {
        this.schedulePostRestoreGrowFit(
          host,
          Math.min(WINDOW_GEOMETRY_QUIET_MS, Math.max(16, deadlineAt - now)),
          deadlineAt,
        )
        return
      }
      const quietFor = now - this.lastUserGeometryAt
      if (quietFor < WINDOW_GEOMETRY_QUIET_MS) {
        this.schedulePostRestoreGrowFit(
          host,
          Math.min(WINDOW_GEOMETRY_QUIET_MS - quietFor, Math.max(16, deadlineAt - now)),
          deadlineAt,
        )
        return
      }
      if (this.isWindowSnapped(mainWindow)) {
        return
      }
      this.syncWindowToLayout(host, { allowShrink: false })
    }, delayMs)
  }

  private static boundsDiffer(a: Rectangle, b: Rectangle, tolerancePx: number): boolean {
    return (
      Math.abs(a.x - b.x) > tolerancePx ||
      Math.abs(a.y - b.y) > tolerancePx ||
      Math.abs(a.width - b.width) > tolerancePx ||
      Math.abs(a.height - b.height) > tolerancePx
    )
  }

  private trackUserGeometryChange(mainWindow: BaseWindow): void {
    if (this.isProgrammaticResize || this.isMatchingProgrammaticResizeEcho(mainWindow)) return
    this.lastUserGeometryAt = Date.now()
    if (
      this.inlineExpandRestoreSnapshot &&
      !mainWindow.isDestroyed() &&
      !mainWindow.isMinimized()
    ) {
      const current = mainWindow.getBounds()
      if (
        WindowBoundsController.boundsDiffer(
          current,
          this.inlineExpandRestoreSnapshot.expandedBounds,
          INLINE_RESTORE_DRIFT_TOLERANCE_PX,
        )
      ) {
        this.inlineExpandRestoreSnapshot = null
      }
    }
  }

  private logIgnoredResize(mainWindow: BaseWindow): void {
    if (!this.diagnosticsSink || mainWindow.isDestroyed()) return
    const now = Date.now()
    if (now - this.lastIgnoredResizeLogAt < IGNORED_RESIZE_LOG_INTERVAL_MS) return
    this.lastIgnoredResizeLogAt = now
    const bounds = mainWindow.getBounds()
    this.diagnosticsSink({
      category: 'viewport',
      event: 'window-resize-ignored',
      data: { reason: 'size-unchanged', bounds },
    })
  }

  private logWindowMove(mainWindow: BaseWindow): void {
    if (!this.diagnosticsSink?.isEnabled() || mainWindow.isDestroyed()) return
    const bounds = mainWindow.getBounds()
    const previous = this.lastMoveBounds
    this.lastMoveBounds = { ...bounds }
    if (!previous) return
    const dx = bounds.x - previous.x
    const dy = bounds.y - previous.y
    const jump = Math.abs(dx) >= WINDOW_MOVE_JUMP_PX || Math.abs(dy) >= WINDOW_MOVE_JUMP_PX
    const now = Date.now()
    if (!jump && now - this.lastMoveLogAt < WINDOW_MOVE_LOG_INTERVAL_MS) return
    this.lastMoveLogAt = now
    this.diagnosticsSink({
      category: 'viewport',
      event: 'window-move',
      data: { bounds, previous, dx, dy, jump },
    })
  }

  private tryConsumeResizeSyncBudget(mainWindow: BaseWindow): boolean {
    const now = Date.now()
    if (now - this.lastResizeSyncAt > RESIZE_SYNC_BURST_WINDOW_MS) {
      this.resizeSyncBurst = 0
    }
    this.lastResizeSyncAt = now
    this.resizeSyncBurst += 1
    if (this.resizeSyncBurst <= RESIZE_SYNC_BURST_LIMIT) {
      return true
    }
    if (this.resizeSyncBurst === RESIZE_SYNC_BURST_LIMIT + 1) {
      const [contentWidth, contentHeight] = mainWindow.getContentSize()
      this.diagnosticsSink?.({
        category: 'viewport',
        event: 'window-fit-loop-guard',
        data: {
          burst: this.resizeSyncBurst,
          windowMs: RESIZE_SYNC_BURST_WINDOW_MS,
          contentWidth,
          contentHeight,
        },
      })
    }
    return false
  }

  private buildWindowFitPlan(
    mainWindow: BaseWindow,
    host: BoundsControllerHost,
    allowShrink: boolean,
  ): WindowFitContext | null {
    if (mainWindow.isDestroyed()) return null
    const [outerW] = mainWindow.getSize()
    const [contentW, contentH] = mainWindow.getContentSize()
    const frameExtraW = Math.max(0, outerW - contentW)
    const currentBounds = mainWindow.getBounds()
    const workArea = screen.getDisplayMatching(currentBounds).workArea
    const maxContentWidth = Math.max(420, workArea.width - frameExtraW)
    const inputs = host.getLayoutInputs()

    const plan = computeWindowFitPlan({
      currentContentWidth: contentW,
      maxContentWidth,
      leftSidebarWidth: inputs.leftSidebarWidth,
      rightWidth: inputs.rightWidth,
      minRightWidth: inputs.minRightWidth,
      maxRightWidth: inputs.maxRightWidth,
      rightCollapsed: inputs.rightCollapsed,
      splitterWidth: inputs.splitterWidth,
      mobageBarVisible: inputs.mobageBarVisible,
      gbfSubmenuVisible: inputs.gbfSubmenuVisible,
      webZoomFactor: inputs.gameZoomFactor,
      allowShrink,
      onboardingActive: inputs.onboardingActive,
      mobileViewportMode: inputs.mobileViewportMode,
      metrics: inputs.metrics,
    })

    const minWidthInput = {
      workAreaWidth: workArea.width,
      frameExtraW,
      planMinContentWidth: plan.minContentWidth,
      leftSidebarWidth: inputs.leftSidebarWidth,
      mobageBarVisible: inputs.mobageBarVisible,
      webZoomFactor: inputs.gameZoomFactor,
      mobileViewportMode: inputs.mobileViewportMode,
      onboardingActive: inputs.onboardingActive,
      win11SnapDividerCompensation: IS_WINDOWS_11,
      metrics: inputs.metrics,
    }
    const osMinOuterWidth = computeOsMinWindowOuterWidth(minWidthInput)
    const directResizeMinContentWidth = computeWin11DirectResizeMinContentWidth(minWidthInput)

    return {
      plan,
      osMinOuterWidth,
      directResizeMinContentWidth,
      contentW,
      contentH,
      frameExtraW,
      currentBounds,
      workArea,
    }
  }

  private clampRestoreBoundsWithFrameInsets(
    target: Rectangle,
    workArea: Rectangle,
    frameExtraW: number,
  ): { x: number; y: number; width: number } {
    const insetX = Math.ceil(Math.max(0, frameExtraW) / 2)
    const maxOuterWidth = workArea.width + frameExtraW
    const minOuterWidth = Math.min(maxOuterWidth, 200)
    const width = Math.min(maxOuterWidth, Math.max(minOuterWidth, Math.round(target.width)))

    const rawX = Math.round(target.x)
    const minVisibleX = Math.min(80, width)
    const horizontallyReachable =
      rawX + width >= workArea.x + minVisibleX && rawX <= workArea.x + workArea.width - minVisibleX
    const minX = workArea.x - insetX
    const maxX = workArea.x + Math.max(-insetX, workArea.width - width + insetX)
    const x = horizontallyReachable ? rawX : Math.min(maxX, Math.max(minX, rawX))

    const rawY = Math.round(target.y)
    const minVisibleTop = Math.min(40, Math.max(1, workArea.height))
    const verticallyReachable =
      rawY >= workArea.y - 8 && rawY <= workArea.y + workArea.height - minVisibleTop
    const clampedHeight = Math.min(workArea.height, Math.max(1, Math.round(target.height)))
    const maxY = workArea.y + Math.max(0, workArea.height - clampedHeight)
    const y = verticallyReachable ? rawY : Math.min(maxY, Math.max(workArea.y, rawY))
    return { x, y, width }
  }

  private writeBoundsPreservingContentHeight(
    mainWindow: BaseWindow,
    host: BoundsControllerHost,
    target: { x: number; y: number; width: number },
    currentBounds: Rectangle,
    currentContentHeight: number,
  ): { requestedBounds: Rectangle; boundsAfter: Rectangle; contentSizeAfter: [number, number] } {
    const baseHeight = process.platform === 'win32' ? currentContentHeight : currentBounds.height
    const requestedBounds: Rectangle = {
      x: target.x,
      y: target.y,
      width: target.width,
      height: baseHeight,
    }
    const { boundsAfter, contentSizeAfter } = this.runProgrammaticBoundsWrite(
      host,
      () => {
        mainWindow.setBounds(requestedBounds)
        const [, afterCH] = mainWindow.getContentSize()
        const heightDrift = afterCH - currentContentHeight
        if (heightDrift > 0) {
          const compensatedHeight = Math.max(MIN_WINDOW_HEIGHT, baseHeight - heightDrift)
          if (compensatedHeight < baseHeight) {
            mainWindow.setBounds({
              ...requestedBounds,
              height: compensatedHeight,
            })
          }
        }
      },
      true,
    )
    return { requestedBounds, boundsAfter, contentSizeAfter }
  }

  syncWindowForInlinePanelToggle(
    host: BoundsControllerHost,
    action: 'expand' | 'collapse',
  ): void {
    const mainWindow = host.getMainWindow()
    if (action === 'expand') {
      this.inlineExpandRestoreSnapshot = null
      if (
        !mainWindow ||
        mainWindow.isDestroyed() ||
        mainWindow.isMaximized() ||
        mainWindow.isFullScreen() ||
        mainWindow.isMinimized()
      ) {
        this.syncWindowToLayout(host, { allowShrink: false })
        return
      }
      const preExpandBounds = mainWindow.getBounds()
      const wasSnappedBeforeExpand = this.shouldPreserveSnappedWidth(mainWindow)
      this.syncWindowToLayout(host, { allowShrink: false })
      if (mainWindow.isDestroyed()) return
      const afterBounds = mainWindow.getBounds()
      if (WindowBoundsController.boundsDiffer(afterBounds, preExpandBounds, 1)) {
        this.inlineExpandRestoreSnapshot = {
          preExpandBounds: { ...preExpandBounds },
          expandedBounds: { ...afterBounds },
          wasSnappedBeforeExpand,
        }
      }
      return
    }

    const snapshot = this.inlineExpandRestoreSnapshot
    this.inlineExpandRestoreSnapshot = null
    if (
      snapshot &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.isMaximized() &&
      !mainWindow.isFullScreen() &&
      !mainWindow.isMinimized()
    ) {
      const currentBounds = mainWindow.getBounds()
      if (
        !WindowBoundsController.boundsDiffer(
          currentBounds,
          snapshot.expandedBounds,
          INLINE_RESTORE_DRIFT_TOLERANCE_PX,
        )
      ) {
        if (this.resizeSettleTimer) {
          clearTimeout(this.resizeSettleTimer)
          this.resizeSettleTimer = null
        }
        this.nonConvergentFit = null
        this.lastFitWrite = null
        const ctx = this.buildWindowFitPlan(mainWindow, host, true)
        const frameExtraW =
          ctx?.frameExtraW ?? Math.max(0, currentBounds.width - mainWindow.getContentSize()[0])
        const currentContentH = ctx?.contentH ?? mainWindow.getContentSize()[1]
        if (ctx) {
          this.applyMinimumWindowSize(
            mainWindow,
            ctx.osMinOuterWidth,
            ctx.directResizeMinContentWidth,
          )
        }
        const targetWorkArea = screen.getDisplayMatching(snapshot.preExpandBounds).workArea
        const restoredTarget = this.clampRestoreBoundsWithFrameInsets(
          snapshot.preExpandBounds,
          targetWorkArea,
          frameExtraW,
        )
        const { boundsAfter } = this.writeBoundsPreservingContentHeight(
          mainWindow,
          host,
          restoredTarget,
          currentBounds,
          currentContentH,
        )
        this.programmaticNonSnappedBounds = snapshot.wasSnappedBeforeExpand
          ? null
          : { ...boundsAfter }
        if (snapshot.wasSnappedBeforeExpand && !this.isWindowSnapped(mainWindow)) {
          this.armRestoredSnappedHold(mainWindow)
        }
        host.updateViewBounds()
        return
      }
    }

    this.syncWindowToLayout(host, {
      allowShrink: !this.shouldPreserveSnappedWidth(mainWindow),
    })
  }

  syncWindowToLayout(
    host: BoundsControllerHost,
    options?: {
      allowShrink?: boolean
      allowGrow?: boolean
      fromResizeSettle?: boolean
      preserveInlineExpandSnapshot?: boolean
    },
  ): void {
    const mainWindow = host.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
      this.resizeSettleTimer = null
    }
    if (!options?.fromResizeSettle) {
      this.nonConvergentFit = null
    }
    const resizeStart = options?.fromResizeSettle ? this.resizeBurstStartBounds : null
    if (options?.fromResizeSettle) {
      this.resizeBurstStartBounds = null
    }

    if (
      !mainWindow.isMaximized() &&
      !mainWindow.isFullScreen() &&
      !mainWindow.isMinimized() &&
      !this.isRestoreTransitionActive()
    ) {
      const ctx = this.buildWindowFitPlan(mainWindow, host, options?.allowShrink ?? true)
      if (ctx) {
        const { plan, frameExtraW, currentBounds, workArea } = ctx
        this.applyMinimumWindowSize(
          mainWindow,
          ctx.osMinOuterWidth,
          ctx.directResizeMinContentWidth,
        )

        const allowGrow = options?.allowGrow ?? true
        const shouldResizeWidth =
          plan.shouldResizeWidth && (allowGrow || plan.targetContentWidth <= ctx.contentW)

        if (shouldResizeWidth) {
          if (
            this.nonConvergentFit &&
            this.nonConvergentFit.targetContentWidth === plan.targetContentWidth &&
            Math.abs(ctx.contentW - this.nonConvergentFit.observedContentWidth) <=
              WINDOW_FIT_WIDTH_TOLERANCE_PX
          ) {
            this.diagnosticsSink?.({
              category: 'viewport',
              event: 'window-fit-loop-guard',
              data: {
                reason: 'non-convergent',
                targetContentWidth: plan.targetContentWidth,
                contentWidth: ctx.contentW,
                contentHeight: ctx.contentH,
              },
            })
            host.updateViewBounds()
            return
          }
          this.nonConvergentFit = null

          const targetOuterWidth = plan.targetContentWidth + frameExtraW
          const workRight = workArea.x + workArea.width
          const overflowBefore = currentBounds.x + currentBounds.width - workRight
          const clampedX =
            currentBounds.x + targetOuterWidth > workRight &&
            overflowBefore <= WORK_AREA_OVERFLOW_TOLERANCE_PX
          const anchorRightEdge = Boolean(
            resizeStart &&
              targetOuterWidth < currentBounds.width &&
              Math.abs(currentBounds.x - resizeStart.x) > RESIZE_ANCHOR_TOLERANCE_PX &&
              Math.abs(
                currentBounds.x + currentBounds.width - (resizeStart.x + resizeStart.width),
              ) <= RESIZE_ANCHOR_TOLERANCE_PX,
          )
          const targetX = anchorRightEdge
            ? currentBounds.x + currentBounds.width - targetOuterWidth
            : clampedX
              ? Math.max(workArea.x, workRight - targetOuterWidth)
              : currentBounds.x
          const wasSnappedBeforeFit = this.shouldPreserveSnappedWidth(mainWindow)
          const { requestedBounds, boundsAfter, contentSizeAfter } =
            this.writeBoundsPreservingContentHeight(
              mainWindow,
              host,
              { x: targetX, y: currentBounds.y, width: targetOuterWidth },
              currentBounds,
              ctx.contentH,
            )
          if (
            this.restoredSnappedBounds &&
            WindowBoundsController.boundsDiffer(
              boundsAfter,
              this.restoredSnappedBounds,
              RESTORED_SNAPPED_DRIFT_TOLERANCE_PX,
            )
          ) {
            this.restoredSnappedBounds = null
          }
          this.programmaticNonSnappedBounds = wasSnappedBeforeFit ? null : { ...boundsAfter }
          if (this.inlineExpandRestoreSnapshot) {
            if (options?.preserveInlineExpandSnapshot) {
              this.inlineExpandRestoreSnapshot.expandedBounds = { ...boundsAfter }
            } else {
              this.inlineExpandRestoreSnapshot = null
            }
          }
          const distBefore = Math.abs(ctx.contentW - plan.targetContentWidth)
          const distAfter = Math.abs(contentSizeAfter[0] - plan.targetContentWidth)
          if (distAfter > WINDOW_FIT_WIDTH_TOLERANCE_PX && distAfter >= distBefore) {
            this.nonConvergentFit = {
              targetContentWidth: plan.targetContentWidth,
              observedContentWidth: contentSizeAfter[0],
            }
            this.lastFitWrite = null
          } else if (options?.fromResizeSettle) {
            this.lastFitWrite = {
              fromContentWidth: ctx.contentW,
              targetContentWidth: plan.targetContentWidth,
              writtenAt: Date.now(),
            }
          } else {
            this.lastFitWrite = null
          }
          this.reportWindowFit(ctx, targetOuterWidth, options, {
            requestedBounds,
            boundsAfter,
            contentSizeAfter,
            overflowBefore,
            clampedX,
            nativeArranged: this.diagnosticsSink
              ? this.queryNativeWindowArranged(mainWindow)
              : null,
          })
        }
      }
    }

    host.updateViewBounds()
  }

  refreshMinimumWindowSize(mainWindow: BaseWindow | null, host: BoundsControllerHost): void {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.isMaximized() ||
      mainWindow.isFullScreen() ||
      mainWindow.isMinimized()
    ) {
      return
    }
    const ctx = this.buildWindowFitPlan(mainWindow, host, false)
    if (ctx) {
      this.applyMinimumWindowSize(
        mainWindow,
        ctx.osMinOuterWidth,
        ctx.directResizeMinContentWidth,
      )
    }
  }

  private applyMinimumWindowSize(
    mainWindow: BaseWindow,
    outerWidth: number,
    directResizeMinContentWidth = 0,
  ): void {
    if (mainWindow.isDestroyed()) return
    const width = Math.max(1, Math.round(outerWidth))
    const height = MIN_WINDOW_HEIGHT
    if (
      !this.lastAppliedMinimumSize ||
      this.lastAppliedMinimumSize.width !== width ||
      this.lastAppliedMinimumSize.height !== height
    ) {
      this.lastAppliedMinimumSize = { width, height }
      mainWindow.setMinimumSize(width, height)
    }
    const directMin =
      Number.isFinite(directResizeMinContentWidth) && directResizeMinContentWidth > 0
        ? Math.round(directResizeMinContentWidth)
        : 0
    if (
      this.syncDirectResizeMinContentWidth &&
      this.lastAppliedDirectResizeMinContentWidth !== directMin
    ) {
      const synced = this.syncDirectResizeMinContentWidth(mainWindow, directMin)
      if (synced !== false) {
        this.lastAppliedDirectResizeMinContentWidth = directMin
      }
    }
  }

  private reportWindowFit(
    ctx: WindowFitContext,
    targetOuterWidth: number,
    options?: { allowShrink?: boolean },
    write?: {
      requestedBounds: Rectangle
      boundsAfter: Rectangle
      contentSizeAfter: [number, number]
      overflowBefore: number
      clampedX: boolean
      nativeArranged: boolean | null
    },
  ): void {
    if (!this.diagnosticsSink) return
    const display = screen.getDisplayMatching(ctx.currentBounds)
    this.diagnosticsSink({
      category: 'viewport',
      event: 'window-fit',
      data: {
        allowShrink: options?.allowShrink ?? true,
        nativeArranged: write?.nativeArranged ?? null,
        macResizeSource: this.macTilingTracker.resizeSource,
        macExternalTiled: this.macTilingTracker.isExternalTiled,
        currentContentWidth: ctx.contentW,
        currentContentHeight: ctx.contentH,
        targetContentWidth: ctx.plan.targetContentWidth,
        currentOuterWidth: ctx.currentBounds.width,
        targetOuterWidth,
        frameExtraW: ctx.frameExtraW,
        outerBounds: ctx.currentBounds,
        requestedBounds: write?.requestedBounds ?? null,
        boundsAfter: write?.boundsAfter ?? null,
        contentSizeAfter: write
          ? { width: write.contentSizeAfter[0], height: write.contentSizeAfter[1] }
          : null,
        heightDelta: write ? write.contentSizeAfter[1] - ctx.contentH : null,
        overflowBefore: write?.overflowBefore ?? null,
        clampedX: write?.clampedX ?? null,
        workArea: ctx.workArea,
        scaleFactor: display.scaleFactor ?? 1,
      },
    })
  }
}
