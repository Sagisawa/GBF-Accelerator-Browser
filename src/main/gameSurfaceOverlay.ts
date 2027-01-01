import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import {
  computeBookmarkEffectiveScale,
  computeBookmarkOverlayStripWidth,
  type BookmarkOverlayState,
  type BookmarkPosition,
  type BookmarkState,
} from '@shared/bookmarks'
import {
  computeFloatingBallPixelPos,
  resolveFloatingBallSize,
  sanitizeFloatingBallIconImage,
  type FloatingBallFeedback,
  type FloatingBallNativeDragEvent,
  type FloatingBallOverlayBallSnapshot,
  type FloatingBallOverlaySnapshot,
  type FloatingBallState,
} from '@shared/floatingBall'
import type { GestureOverlayFrame } from '@shared/gestures'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppLanguage, AppTheme } from '@shared/types'
import type { DiagnosticsSink } from './diagnostics'
import { hashFloatingBallIconImage } from './floatingBallImageBytes'
import { registerMacMouseDragListener } from './macClipHelper'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

const DEFAULT_TOP_SAFE_INSET_PX = 34
const FLOATING_BALL_FEEDBACK_DURATION_MS = 1900
const GESTURE_FADE_OUT_MS = 135

export interface BookmarkOverlayLayoutParams {
  visible: boolean
  clipBounds: Rectangle | null
  state: BookmarkState
  gameScale?: number
  language?: AppLanguage
}

export interface BookmarkOverlayPort {
  ownsWebContents(wc: WebContents): boolean
  getCurrentOverlayState(): BookmarkOverlayState | null
  setInteractive(interactive: boolean): void
  syncLayout(params: BookmarkOverlayLayoutParams): void
  pushState(state: BookmarkState): void
  hideImmediate(): void
  releaseIfHidden(): boolean
  syncAlwaysOnTop(alwaysOnTop: boolean): void
  syncOpacity(opacity: number): void
  dispose(): void
}

export interface FloatingBallOverlayLayoutParams {
  visible: boolean
  clipBounds: Rectangle | null
  state: FloatingBallState
  theme: AppTheme
  language: AppLanguage
}

export interface FloatingBallOverlayPort {
  ownsWebContents(wc: WebContents): boolean
  setInteractive(interactive: boolean): void
  setInteractionActive(active: boolean): void
  showFeedback(feedback: FloatingBallFeedback): void
  getCurrentSnapshot(): FloatingBallOverlaySnapshot | null
  syncLayout(params: FloatingBallOverlayLayoutParams): void
  hideImmediate(): void
  releaseIfHidden(): boolean
  syncAlwaysOnTop(alwaysOnTop: boolean): void
  syncOpacity(opacity: number): void
  dispose(): void
}

export interface GestureOverlayPort {
  prewarm(): void
  isReady(): boolean
  isVisible(): boolean
  showFrame(bounds: Rectangle, frame: GestureOverlayFrame): void
  fadeOut(lastFrame: GestureOverlayFrame): void
  hideImmediate(): void
  releaseIfHidden(): boolean
  syncAlwaysOnTop(alwaysOnTop: boolean): void
  syncOpacity(opacity: number): void
  dispose(): void
}

export interface GameSurfaceOverlayOptions {
  preloadDir: string
  rendererDir: string
  topSafeInsetPx?: number
  onBookmarkInteractiveReset?: () => void
  diagnosticsSink?: DiagnosticsSink
  diagnosticsLabel?: string
  /** Optional idle timeout (ms) after hide; 0 (default) keeps active features warm. */
  idleDestroyMs?: number
}

function createHiddenGestureFrame(): GestureOverlayFrame {
  return {
    visible: false,
    points: [],
    pattern: '',
    arrowsText: '',
    actionLabel: null,
    matched: false,
    trailColor: '#38bdf8',
    trailWidth: 3,
    showTrail: false,
    showHint: false,
  }
}

/**
 * Single transparent overlay host per game window consolidating the three overlays that share
 * `gameClipScreenBounds`: floating side bookmarks, floating ball(s), and mouse-gesture trails.
 *
 * Keeps all three layers independent in visibility, keep-warm lifetime, hit-testing, and state
 * recovery while reducing Chromium renderer processes from 3 per window to at most 1.
 */
export class GameSurfaceOverlay {
  private readonly topSafeInsetPx: number
  private readonly onBookmarkInteractiveReset?: () => void
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly diagnosticsLabel: string
  private readonly host: TransparentOverlayWindow
  private parentWindow: BaseWindow | null = null
  private disposed = false

  // Bookmark layer state
  private bookmarkVisible = false
  private bookmarkInteractive = false
  private bookmarkStripWidthPx = 0
  private bookmarkPosition: BookmarkPosition = 'left'
  private bookmarkLastSerializedState = ''
  private bookmarkPendingState: BookmarkOverlayState | null = null
  private bookmarkLastRawState: BookmarkState | null = null
  private bookmarkLastGameScale = 1
  private bookmarkLastLanguage: AppLanguage = 'zh'
  private bookmarkLastLayoutParams: BookmarkOverlayLayoutParams | null = null

  // Floating-ball layer state
  private floatingBallVisible = false
  private floatingBallInteractive = false
  private floatingBallInteractionActive = false
  private floatingBallLastSerializedSnapshot = ''
  private floatingBallPendingSnapshot: FloatingBallOverlaySnapshot | null = null
  private floatingBallLastSnapshot: FloatingBallOverlaySnapshot | null = null
  private floatingBallImagePool = new Map<string, string>()
  private floatingBallImageHashCache = new Map<
    string,
    { raw: string; clean: string; key: string }
  >()
  private sentOverlayImageKeys = new Set<string>()
  private floatingBallActiveFeedback: FloatingBallFeedback | null = null
  private floatingBallFeedbackTimer: NodeJS.Timeout | null = null
  private floatingBallLastLayoutParams: FloatingBallLayoutParams | null = null
  private unregisterMacDragListener: (() => void) | null = null

  // Gesture layer state
  private gestureVisible = false
  private gestureDrawingActive = false
  private gestureKeepWarm = false
  private gestureFadeTimer: NodeJS.Timeout | null = null
  private gesturePendingFrame: GestureOverlayFrame | null = null

  private lastClipBounds: Rectangle | null = null
  private lastHostBounds: Rectangle | null = null

  readonly bookmarks: BookmarkOverlayPort
  readonly floatingBall: FloatingBallOverlayPort
  readonly gesture: GestureOverlayPort

  constructor(options: GameSurfaceOverlayOptions) {
    this.topSafeInsetPx =
      typeof options.topSafeInsetPx === 'number' && Number.isFinite(options.topSafeInsetPx)
        ? Math.max(0, Math.round(options.topSafeInsetPx))
        : DEFAULT_TOP_SAFE_INSET_PX
    this.onBookmarkInteractiveReset = options.onBookmarkInteractiveReset
    this.diagnosticsSink = options.diagnosticsSink
    this.diagnosticsLabel = options.diagnosticsLabel ?? 'game-surface-overlay'
    const idleDestroyMs = options.idleDestroyMs ?? 0

    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: false,
      backgroundThrottling: true,
      raiseOnShow: false,
      idleDestroyMs: idleDestroyMs > 0 ? idleDestroyMs : undefined,
      diagnosticsSink: options.diagnosticsSink,
      diagnosticsLabel: this.diagnosticsLabel,
      preArmInteractiveFromCursorPoll: true,
      winClickThroughCursorMode: {
        kind: 'hybrid',
        channel: IPC_CHANNELS.BOOKMARK_OVERLAY_CURSOR,
        shouldForwardIpcAt: (pt) => this.isPointInBookmarkZone(pt.x, pt.y),
      },
      shouldBeInteractiveAt: (pt) => this.isPointOverBall(pt.x, pt.y),
      onMainHitTestChanged: (hit) => this.handleMainHitTestChanged(hit),
      shouldAutoDisarmOnMainHitTestLeave: () =>
        !this.bookmarkVisible || !this.bookmarkInteractive,
      onUnfocusedForceDisarm: () => this.handleUnfocusedForceDisarm(),
      onStaleInteractionEnd: () => this.finishStaleMacInteraction(),
      onReady: () => this.handleHostReady(),
      onClosed: () => this.handleHostClosed(),
    })

    this.bookmarks = {
      ownsWebContents: (wc) => this.ownsWebContents(wc),
      getCurrentOverlayState: () => this.getCurrentBookmarkOverlayState(),
      setInteractive: (interactive) => this.setBookmarkInteractive(interactive),
      syncLayout: (params) => this.syncBookmarkLayout(params),
      pushState: (state) => this.pushBookmarkState(state),
      hideImmediate: () => this.hideBookmarkLayer(),
      releaseIfHidden: () => this.maybeRecycleIfIdleAndUnneeded(),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      dispose: () => this.hideBookmarkLayer(),
    }

    this.floatingBall = {
      ownsWebContents: (wc) => this.ownsWebContents(wc),
      setInteractive: (interactive) => this.setFloatingBallInteractive(interactive),
      setInteractionActive: (active) => this.setFloatingBallInteractionActive(active),
      showFeedback: (feedback) => this.showFloatingBallFeedback(feedback),
      getCurrentSnapshot: () => this.getCurrentFloatingBallSnapshot(),
      syncLayout: (params) => this.syncFloatingBallLayout(params),
      hideImmediate: () => this.hideFloatingBallLayer(),
      releaseIfHidden: () => this.maybeRecycleIfIdleAndUnneeded(),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      dispose: () => this.hideFloatingBallLayer(),
    }

    this.gesture = {
      prewarm: () => this.prewarmGesture(),
      isReady: () => this.host.isReady(),
      isVisible: () => this.gestureVisible && this.host.isVisible(),
      showFrame: (bounds, frame) => this.showGestureFrame(bounds, frame),
      fadeOut: (lastFrame) => this.fadeOutGesture(lastFrame),
      hideImmediate: () => this.hideGestureLayer(),
      releaseIfHidden: () => this.releaseGestureIfHidden(),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      dispose: () => this.hideGestureLayer(),
    }
  }

  /** Records the host window only; the BrowserWindow is created lazily on first show or prewarm. */
  init(parent: BaseWindow): void {
    this.disposed = false
    this.parentWindow = parent
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  syncOpacity(opacity: number): void {
    this.host.syncOpacity(opacity)
  }

  releaseIfHidden(): boolean {
    return this.maybeRecycleIfIdleAndUnneeded()
  }

  toManagedOverlayEntry(id = 'game-surface-overlay'): ManagedOverlayEntry {
    return {
      id,
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      hideForBossKey: () => this.hideImmediate(),
      dispose: () => this.dispose(),
    }
  }

  hideImmediate(): void {
    this.hideBookmarkLayer()
    this.hideFloatingBallLayer()
    this.hideGestureLayer()
    this.forceHideHost()
  }

  dispose(): void {
    this.disposed = true
    this.clearFloatingBallFeedbackTimer()
    this.clearGestureFadeTimer()
    this.stopMacDragTracking()
    this.bookmarkVisible = false
    this.bookmarkInteractive = false
    this.bookmarkStripWidthPx = 0
    this.bookmarkLastSerializedState = ''
    this.bookmarkPendingState = null
    this.bookmarkLastRawState = null
    this.bookmarkLastLayoutParams = null
    this.floatingBallVisible = false
    this.floatingBallInteractive = false
    this.floatingBallInteractionActive = false
    this.floatingBallLastSerializedSnapshot = ''
    this.floatingBallPendingSnapshot = null
    this.floatingBallLastSnapshot = null
    this.floatingBallImagePool.clear()
    this.floatingBallImageHashCache.clear()
    this.sentOverlayImageKeys.clear()
    this.floatingBallActiveFeedback = null
    this.floatingBallLastLayoutParams = null
    this.gestureVisible = false
    this.gestureDrawingActive = false
    this.gestureKeepWarm = false
    this.gesturePendingFrame = null
    this.lastClipBounds = null
    this.lastHostBounds = null
    this.host.dispose()
    this.parentWindow = null
  }

  // ---------------------------------------------------------------------------
  // Host lifecycle & shared arbitration
  // ---------------------------------------------------------------------------

  private ensureHostInitialized(): boolean {
    if (this.disposed) return false
    if (this.host.isAlive()) return true
    const parent = this.parentWindow
    if (!parent || parent.isDestroyed()) return false
    this.host.init(parent)
    return this.host.isAlive()
  }

  private isBookmarkKeepWarm(): boolean {
    return Boolean(this.bookmarkLastLayoutParams?.state.config.enabled)
  }

  private isFloatingBallKeepWarm(): boolean {
    const p = this.floatingBallLastLayoutParams
    if (!p || !p.state.enabled) return false
    return p.state.balls.some((b) => b.enabled && b.displayMode === 'overlay')
  }

  private maybeRecycleIfIdleAndUnneeded(): boolean {
    if (
      this.disposed ||
      this.bookmarkVisible ||
      this.floatingBallVisible ||
      this.gestureVisible ||
      this.isBookmarkKeepWarm() ||
      this.isFloatingBallKeepWarm() ||
      this.gestureKeepWarm ||
      this.host.isVisible()
    ) {
      return false
    }
    return typeof this.host.recycleIfHidden === 'function' ? this.host.recycleIfHidden() : false
  }

  private handleHostReady(): void {
    // Bookmark replay (explicitly sends overlayVisible: false when currently hidden)
    if (this.bookmarkPendingState) {
      const next = this.bookmarkPendingState
      this.bookmarkPendingState = null
      this.sendBookmarkState(next, true)
    } else if (this.bookmarkLastLayoutParams) {
      if (this.bookmarkVisible && this.bookmarkLastLayoutParams.visible) {
        this.syncBookmarkLayout(this.bookmarkLastLayoutParams)
      } else {
        this.sendBookmarkState(
          this.buildBookmarkOverlayState(
            this.bookmarkLastLayoutParams.state,
            this.bookmarkLastGameScale,
            this.bookmarkLastLanguage,
            false,
          ),
          true,
        )
      }
    }

    // Floating-ball replay (reset delta tracker so the fresh renderer receives every active image)
    this.sentOverlayImageKeys.clear()
    if (this.floatingBallPendingSnapshot) {
      const next = this.floatingBallPendingSnapshot
      this.floatingBallPendingSnapshot = null
      this.sendFloatingBallSnapshot(next, this.floatingBallImagePool, true)
    } else if (this.floatingBallLastLayoutParams) {
      if (this.floatingBallVisible && this.floatingBallLastLayoutParams.visible) {
        this.syncFloatingBallLayout(this.floatingBallLastLayoutParams)
      } else {
        const built = this.buildFloatingBallSnapshotFromLastLayout(false)
        if (built) {
          this.sendFloatingBallSnapshot(built.snapshot, built.imagePool, true)
        }
      }
    }

    // Gesture replay
    if (this.gesturePendingFrame) {
      const frame = this.gesturePendingFrame
      this.gesturePendingFrame = null
      this.sendGestureFrame(frame)
    }

    // If a crash happened while only a transient gesture was visible, `handleHostClosed()` cleared
    // `gestureVisible` while `tryRecreateOverlay()` re-showed the host window from pre-crash state.
    // Re-hide immediately so no empty visible overlay can linger or block idle recycling.
    if (
      !this.bookmarkVisible &&
      !this.floatingBallVisible &&
      !this.gestureVisible &&
      this.host.isVisible()
    ) {
      this.forceHideHost()
      this.maybeRecycleIfIdleAndUnneeded()
    }
  }

  private handleHostClosed(): void {
    const hadBookmarkInteractive = this.bookmarkInteractive
    this.clearFloatingBallFeedbackTimer()
    this.clearGestureFadeTimer()
    this.stopMacDragTracking()
    this.bookmarkInteractive = false
    this.bookmarkLastSerializedState = ''
    this.bookmarkPendingState = null
    this.floatingBallInteractive = false
    this.floatingBallInteractionActive = false
    this.floatingBallLastSerializedSnapshot = ''
    this.floatingBallPendingSnapshot = null
    this.floatingBallLastSnapshot = null
    this.floatingBallImagePool.clear()
    this.floatingBallImageHashCache.clear()
    this.sentOverlayImageKeys.clear()
    this.floatingBallActiveFeedback = null
    this.gesturePendingFrame = null
    this.gestureVisible = false
    this.gestureDrawingActive = false
    this.host.setBackgroundThrottling(true)
    if (hadBookmarkInteractive) {
      this.onBookmarkInteractiveReset?.()
    }
  }

  private computeTargetHostInteractive(): boolean {
    if (this.gestureDrawingActive) return false
    return (
      (this.bookmarkVisible && this.bookmarkInteractive) ||
      (this.floatingBallVisible &&
        (this.floatingBallInteractive || this.floatingBallInteractionActive))
    )
  }

  private computeTargetHostInteractionActive(): boolean {
    if (this.gestureDrawingActive) return false
    return this.floatingBallVisible && this.floatingBallInteractionActive
  }

  private recomputeHostInteractive(): void {
    const nextActive = this.computeTargetHostInteractionActive()
    const nextInteractive = this.computeTargetHostInteractive()
    if (this.host.isAlive()) {
      this.host.setInteractionActive(nextActive)
      this.host.setInteractive(nextInteractive)
    }
    this.syncMacDragTracking()
  }

  private resetAllInteractiveState(): void {
    const hadBookmark = this.bookmarkInteractive
    this.bookmarkInteractive = false
    this.floatingBallInteractive = false
    this.floatingBallInteractionActive = false
    this.stopMacDragTracking()
    if (this.host.isAlive()) {
      this.host.setInteractionActive(false)
      this.host.setInteractive(false)
    }
    if (hadBookmark) {
      this.onBookmarkInteractiveReset?.()
    }
  }

  private syncHostVisibilityAndForwarding(options?: { allowShow?: boolean }): void {
    const anyVisible = this.bookmarkVisible || this.floatingBallVisible || this.gestureVisible
    if (!anyVisible) {
      this.forceHideHost()
      return
    }
    const wantsForward = this.bookmarkVisible || this.floatingBallVisible
    this.host.setForwardMouseEvents(wantsForward)
    this.recomputeHostInteractive()
    if (options?.allowShow !== false && !this.host.isVisible()) {
      this.host.showInactive()
    }
  }

  private forceHideHost(): void {
    this.resetAllInteractiveState()
    if (!this.host.isAlive()) return
    this.host.setForwardMouseEvents(false)
    this.host.setBackgroundThrottling(true)
    this.host.hide()
  }

  private isBookmarkStripOnlyMode(): boolean {
    return this.bookmarkVisible && !this.floatingBallVisible && !this.gestureVisible
  }

  private computeEffectiveBookmarkTopInsetPx(): number {
    return this.isBookmarkStripOnlyMode() ? 0 : this.topSafeInsetPx
  }

  private computeBookmarkStripBounds(
    clipBounds: Rectangle,
    stripWidthPx: number,
    position: BookmarkPosition,
  ): Rectangle {
    const safeWidth = Math.max(1, Math.min(clipBounds.width, Math.round(stripWidthPx)))
    const safeHeight = Math.max(1, clipBounds.height - this.topSafeInsetPx)
    const x = position === 'right' ? clipBounds.x + clipBounds.width - safeWidth : clipBounds.x
    return { x, y: clipBounds.y + this.topSafeInsetPx, width: safeWidth, height: safeHeight }
  }

  private computeTargetHostBounds(clipBounds: Rectangle): Rectangle {
    if (this.isBookmarkStripOnlyMode()) {
      const width = this.bookmarkStripWidthPx > 0 ? this.bookmarkStripWidthPx : clipBounds.width
      return this.computeBookmarkStripBounds(clipBounds, width, this.bookmarkPosition)
    }
    return {
      x: clipBounds.x,
      y: clipBounds.y,
      width: clipBounds.width,
      height: clipBounds.height,
    }
  }

  private sendCurrentBookmarkStateForTransition(): void {
    if (!this.bookmarkLastLayoutParams) return
    const nextBookmarkState = this.buildBookmarkOverlayState(
      this.bookmarkLastLayoutParams.state,
      this.bookmarkLastGameScale,
      this.bookmarkLastLanguage,
      true,
    )
    this.bookmarkStripWidthPx = nextBookmarkState.stripWidthPx ?? this.bookmarkStripWidthPx
    this.sendBookmarkState(nextBookmarkState)
  }

  private shrinkHostToBookmarkStripIfNeeded(): void {
    if (!this.lastClipBounds) return
    // Recompute & publish bookmark state first so `this.bookmarkStripWidthPx` reflects the latest
    // `lastClipBounds.width` before shrinking the host window bounds.
    this.sendCurrentBookmarkStateForTransition()
    this.updateHostBounds(this.computeTargetHostBounds(this.lastClipBounds))
    this.host.resetIpcCursorForwardCache()
  }

  private boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
    return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  }

  private updateHostBounds(bounds: Rectangle): void {
    this.lastHostBounds = { ...bounds }
    this.host.setBoundsIfChanged(bounds)
  }

  private handleMainHitTestChanged(hit: boolean): void {
    if (hit && (!this.floatingBallVisible || this.gestureDrawingActive)) {
      return
    }
    this.floatingBallInteractive = hit
    this.recomputeHostInteractive()
  }

  private handleUnfocusedForceDisarm(): void {
    this.resetAllInteractiveState()
  }

  // ---------------------------------------------------------------------------
  // Bookmark layer
  // ---------------------------------------------------------------------------

  private isPointInBookmarkZone(localX: number, localY: number): boolean {
    if (
      !this.bookmarkVisible ||
      this.gestureDrawingActive ||
      this.floatingBallInteractionActive ||
      !this.lastHostBounds ||
      this.bookmarkStripWidthPx <= 0
    ) {
      return false
    }
    const { width, height } = this.lastHostBounds
    const topInset = this.computeEffectiveBookmarkTopInsetPx()
    if (localY < topInset || localY >= height) {
      return false
    }
    if (this.bookmarkPosition === 'right') {
      return localX >= width - this.bookmarkStripWidthPx && localX < width
    }
    return localX >= 0 && localX < this.bookmarkStripWidthPx
  }

  private setBookmarkInteractive(interactive: boolean): void {
    const next = Boolean(interactive) && this.bookmarkVisible && !this.gestureDrawingActive
    this.bookmarkInteractive = next
    this.recomputeHostInteractive()
  }

  private getCurrentBookmarkOverlayState(): BookmarkOverlayState | null {
    if (this.bookmarkPendingState) return this.bookmarkPendingState
    if (!this.bookmarkLastLayoutParams) return null
    return this.buildBookmarkOverlayState(
      this.bookmarkLastLayoutParams.state,
      this.bookmarkLastGameScale,
      this.bookmarkLastLanguage,
      this.bookmarkVisible,
    )
  }

  private buildBookmarkOverlayState(
    state: BookmarkState,
    gameScale: number,
    language: AppLanguage,
    overlayVisible: boolean,
  ): BookmarkOverlayState {
    const effectiveScale = computeBookmarkEffectiveScale(state.config, gameScale)
    const maxWidth = this.lastClipBounds?.width ?? this.lastHostBounds?.width ?? 150
    const stripWidthPx = computeBookmarkOverlayStripWidth(
      state.config.size,
      effectiveScale,
      maxWidth,
      state.config.customWidth,
    )
    return {
      ...state,
      effectiveScale,
      language,
      overlayVisible,
      topSafeInsetPx: this.computeEffectiveBookmarkTopInsetPx(),
      stripWidthPx,
    }
  }

  private syncBookmarkLayout(params: BookmarkOverlayLayoutParams): void {
    const cachedState =
      params.state === this.bookmarkLastRawState && this.bookmarkLastLayoutParams
        ? this.bookmarkLastLayoutParams.state
        : {
            ...params.state,
            config: { ...params.state.config },
            list: params.state.list.map((item) => ({ ...item })),
          }
    this.bookmarkLastRawState = params.state
    this.bookmarkLastLayoutParams = {
      visible: params.visible,
      clipBounds: params.clipBounds ? { ...params.clipBounds } : null,
      state: cachedState,
      gameScale: params.gameScale,
      language: params.language,
    }
    const { visible, clipBounds, state } = params
    const gameScale =
      typeof params.gameScale === 'number' &&
      Number.isFinite(params.gameScale) &&
      params.gameScale > 0
        ? params.gameScale
        : 1
    this.bookmarkLastGameScale = gameScale
    if (params.language) {
      this.bookmarkLastLanguage = params.language
    }

    if (!state.config.enabled) {
      this.hideBookmarkLayer()
      this.maybeRecycleIfIdleAndUnneeded()
      return
    }

    if (
      !visible ||
      !clipBounds ||
      clipBounds.width <= 0 ||
      clipBounds.height <= this.topSafeInsetPx + 10
    ) {
      this.hideBookmarkLayer()
      return
    }

    if (!this.ensureHostInitialized()) return

    this.lastClipBounds = { ...clipBounds }
    const effectiveScale = computeBookmarkEffectiveScale(state.config, gameScale)
    const stripWidthPx = computeBookmarkOverlayStripWidth(
      state.config.size,
      effectiveScale,
      clipBounds.width,
      state.config.customWidth,
    )
    this.bookmarkStripWidthPx = stripWidthPx
    this.bookmarkPosition = state.config.position
    const wasVisible = this.bookmarkVisible
    const hostWasVisible = this.host.isVisible()
    this.bookmarkVisible = true

    const targetBounds = this.computeTargetHostBounds(clipBounds)
    const prevHostBounds = this.lastHostBounds
    const inStripOnlyMode = this.isBookmarkStripOnlyMode()
    this.updateHostBounds(targetBounds)
    const stripBoundsChanged =
      inStripOnlyMode && prevHostBounds !== null && !this.boundsEqual(prevHostBounds, targetBounds)
    if (stripBoundsChanged) {
      this.host.resetIpcCursorForwardCache()
    }
    this.sendBookmarkState(
      {
        ...state,
        effectiveScale,
        language: this.bookmarkLastLanguage,
        overlayVisible: true,
        topSafeInsetPx: this.computeEffectiveBookmarkTopInsetPx(),
        stripWidthPx,
      },
    )

    if (!wasVisible) {
      this.bookmarkInteractive = false
    }
    this.syncHostVisibilityAndForwarding()
    if ((!wasVisible || stripBoundsChanged) && hostWasVisible) {
      this.host.resyncNativeCursor()
    }
  }

  private pushBookmarkState(state: BookmarkState): void {
    const clonedState: BookmarkState =
      state === this.bookmarkLastRawState && this.bookmarkLastLayoutParams
        ? this.bookmarkLastLayoutParams.state
        : {
            ...state,
            config: { ...state.config },
            list: state.list.map((item) => ({ ...item })),
          }
    this.bookmarkLastRawState = state
    if (this.bookmarkLastLayoutParams) {
      this.bookmarkLastLayoutParams = {
        ...this.bookmarkLastLayoutParams,
        state: clonedState,
      }
    }
    if (!this.host.isAlive()) return
    const payload = this.buildBookmarkOverlayState(
      clonedState,
      this.bookmarkLastGameScale,
      this.bookmarkLastLanguage,
      this.bookmarkVisible,
    )
    this.bookmarkStripWidthPx = payload.stripWidthPx ?? this.bookmarkStripWidthPx
    this.bookmarkPosition = clonedState.config.position
    if (this.isBookmarkStripOnlyMode() && this.lastClipBounds) {
      const prevBounds = this.lastHostBounds
      const nextBounds = this.computeBookmarkStripBounds(
        this.lastClipBounds,
        this.bookmarkStripWidthPx,
        this.bookmarkPosition,
      )
      this.updateHostBounds(nextBounds)
      if (prevBounds && !this.boundsEqual(prevBounds, nextBounds)) {
        this.host.resetIpcCursorForwardCache()
        if (this.host.isVisible()) {
          this.host.resyncNativeCursor()
        }
      }
    }
    this.sendBookmarkState(payload)
  }

  private hideBookmarkLayer(): void {
    const wasVisible = this.bookmarkVisible
    const wasInteractive = this.bookmarkInteractive
    this.bookmarkVisible = false
    this.bookmarkInteractive = false
    if (this.bookmarkLastLayoutParams) {
      this.bookmarkLastLayoutParams.visible = false
    }
    if (wasVisible || wasInteractive) {
      this.onBookmarkInteractiveReset?.()
    }
    if (this.host.isAlive()) {
      if (wasVisible && this.bookmarkLastLayoutParams) {
        this.sendBookmarkState(
          this.buildBookmarkOverlayState(
            this.bookmarkLastLayoutParams.state,
            this.bookmarkLastGameScale,
            this.bookmarkLastLanguage,
            false,
          ),
        )
      }
      if (wasVisible) {
        this.host.resetIpcCursorForwardCache()
      }
      this.syncHostVisibilityAndForwarding({ allowShow: false })
      if (wasVisible && this.floatingBallVisible && this.host.isVisible()) {
        this.host.resyncNativeCursor()
      }
    }
  }

  private sendBookmarkState(state: BookmarkOverlayState, force = false): void {
    if (!this.host.isAlive()) return
    if (!this.host.isReady()) {
      this.bookmarkPendingState = state
      return
    }
    const serialized = JSON.stringify(state)
    if (!force && serialized === this.bookmarkLastSerializedState) {
      return
    }
    this.bookmarkLastSerializedState = serialized
    this.host.send(IPC_CHANNELS.BOOKMARK_STATE_CHANGED, state)
  }

  // ---------------------------------------------------------------------------
  // Floating-ball layer
  // ---------------------------------------------------------------------------

  private isPointOverBall(localX: number, localY: number): boolean {
    if (!this.floatingBallVisible || this.gestureDrawingActive) return false
    const snapshot =
      this.floatingBallLastSnapshot ??
      this.floatingBallPendingSnapshot ??
      this.buildFloatingBallSnapshotFromLastLayout(this.floatingBallVisible)?.snapshot ??
      null
    if (!snapshot) return false
    const minOffset = process.platform === 'darwin' ? -1 : 0
    return snapshot.balls.some((b) => {
      const ballSize = resolveFloatingBallSize(b.item.size)
      const maxOffset = process.platform === 'darwin' ? ballSize + 3 : ballSize + 2
      return (
        localX >= b.pixelPos.x + minOffset &&
        localX < b.pixelPos.x + maxOffset &&
        localY >= b.pixelPos.y + minOffset &&
        localY < b.pixelPos.y + maxOffset
      )
    })
  }

  private setFloatingBallInteractive(interactive: boolean): void {
    const next = Boolean(interactive) && this.floatingBallVisible && !this.gestureDrawingActive
    this.floatingBallInteractive = next
    this.recomputeHostInteractive()
  }

  private setFloatingBallInteractionActive(active: boolean): void {
    const next = Boolean(active) && this.floatingBallVisible && !this.gestureDrawingActive
    this.floatingBallInteractionActive = next
    if (next && this.bookmarkInteractive) {
      this.bookmarkInteractive = false
      this.onBookmarkInteractiveReset?.()
    }
    this.recomputeHostInteractive()
  }

  private showFloatingBallFeedback(feedback: FloatingBallFeedback): void {
    this.clearFloatingBallFeedbackTimer()
    this.floatingBallActiveFeedback = feedback
    this.floatingBallFeedbackTimer = setTimeout(() => {
      this.floatingBallFeedbackTimer = null
      this.floatingBallActiveFeedback = null
      if (this.floatingBallLastLayoutParams) {
        this.syncFloatingBallLayout(this.floatingBallLastLayoutParams)
      }
    }, FLOATING_BALL_FEEDBACK_DURATION_MS)
    if (this.floatingBallLastLayoutParams) {
      this.syncFloatingBallLayout(this.floatingBallLastLayoutParams)
    }
  }

  private attachImagesToSnapshot(
    snapshot: FloatingBallOverlaySnapshot,
    imagePool: ReadonlyMap<string, string>,
  ): FloatingBallOverlaySnapshot {
    if (snapshot.overlayVisible === false || snapshot.balls.length === 0) {
      return snapshot
    }
    const iconImages: Record<string, string> = {}
    let hasImage = false
    for (const ball of snapshot.balls) {
      const key = ball.iconImageKey
      if (!key || key in iconImages) continue
      const dataUrl = imagePool.get(key)
      if (dataUrl) {
        iconImages[key] = dataUrl
        hasImage = true
      }
    }
    return hasImage ? { ...snapshot, iconImages } : snapshot
  }

  private getCurrentFloatingBallSnapshot(): FloatingBallOverlaySnapshot | null {
    if (this.floatingBallPendingSnapshot) {
      return this.attachImagesToSnapshot(this.floatingBallPendingSnapshot, this.floatingBallImagePool)
    }
    const built = this.buildFloatingBallSnapshotFromLastLayout(this.floatingBallVisible)
    return built ? this.attachImagesToSnapshot(built.snapshot, built.imagePool) : null
  }

  private syncFloatingBallLayout(params: FloatingBallLayoutParams): void {
    this.floatingBallLastLayoutParams = {
      visible: params.visible,
      clipBounds: params.clipBounds ? { ...params.clipBounds } : null,
      state: {
        enabled: params.state.enabled,
        reloadOnSameUrl: params.state.reloadOnSameUrl,
        balls: params.state.balls.map((b) => ({ ...b, position: { ...b.position } })),
      },
      theme: params.theme,
      language: params.language,
    }

    const { visible, clipBounds, state, theme, language } = params
    const activeBalls = state.balls.filter((b) => b.enabled && b.displayMode === 'overlay')
    if (!state.enabled || activeBalls.length === 0) {
      this.hideFloatingBallLayer({ clearImages: true })
      this.maybeRecycleIfIdleAndUnneeded()
      return
    }
    const minActiveBallSize = Math.min(
      ...activeBalls.map((ball) => resolveFloatingBallSize(ball.size)),
    )
    if (
      !visible ||
      !clipBounds ||
      clipBounds.width < minActiveBallSize ||
      clipBounds.height < minActiveBallSize
    ) {
      this.hideFloatingBallLayer()
      return
    }

    if (!this.ensureHostInitialized()) return

    const wasVisible = this.floatingBallVisible
    const wasBookmarkStripOnly = this.isBookmarkStripOnlyMode()
    const hostWasVisible = this.host.isVisible()
    this.lastClipBounds = { ...clipBounds }
    this.floatingBallVisible = true
    if (wasBookmarkStripOnly) {
      this.sendCurrentBookmarkStateForTransition()
    }
    const targetBounds: Rectangle = {
      x: clipBounds.x,
      y: clipBounds.y,
      width: clipBounds.width,
      height: clipBounds.height,
    }
    this.updateHostBounds(targetBounds)
    if (wasBookmarkStripOnly) {
      this.host.resetIpcCursorForwardCache()
    }

    const built = this.buildFloatingBallSnapshot(targetBounds, state, theme, language, true)
    this.sendFloatingBallSnapshot(built.snapshot, built.imagePool)

    if (!wasVisible) {
      this.floatingBallInteractive = false
      this.floatingBallInteractionActive = false
    }
    this.syncHostVisibilityAndForwarding()
    if (!wasVisible && hostWasVisible) {
      this.host.resyncNativeCursor()
    }
  }

  private hideFloatingBallLayer(options?: { clearImages?: boolean }): void {
    const clearImages = options?.clearImages === true
    const wasVisible = this.floatingBallVisible
    const hadCachedImages =
      this.floatingBallImagePool.size > 0 || this.sentOverlayImageKeys.size > 0
    this.clearFloatingBallFeedbackTimer()
    this.floatingBallActiveFeedback = null
    this.stopMacDragTracking()
    this.floatingBallVisible = false
    this.floatingBallInteractive = false
    this.floatingBallInteractionActive = false
    this.floatingBallLastSnapshot = null
    if (clearImages) {
      this.floatingBallImagePool.clear()
      this.floatingBallImageHashCache.clear()
      this.sentOverlayImageKeys.clear()
    }
    if (this.floatingBallLastLayoutParams) {
      this.floatingBallLastLayoutParams.visible = false
    }
    if (this.host.isAlive()) {
      if ((wasVisible || (clearImages && hadCachedImages)) && this.floatingBallLastLayoutParams) {
        const built = this.buildFloatingBallSnapshotFromLastLayout(false, clearImages)
        if (built) {
          this.sendFloatingBallSnapshot(built.snapshot, built.imagePool)
        } else {
          this.floatingBallPendingSnapshot = null
        }
      } else {
        this.floatingBallPendingSnapshot = null
      }
      if (wasVisible && this.isBookmarkStripOnlyMode()) {
        this.shrinkHostToBookmarkStripIfNeeded()
      }
      this.syncHostVisibilityAndForwarding({ allowShow: false })
      if (wasVisible && this.bookmarkVisible && this.host.isVisible()) {
        this.host.resyncNativeCursor()
      }
    } else {
      this.floatingBallPendingSnapshot = null
    }
  }

  private syncMacDragTracking(): void {
    if (process.platform !== 'darwin') return
    const shouldTrack =
      this.floatingBallVisible &&
      !this.gestureDrawingActive &&
      (this.floatingBallInteractive || this.floatingBallInteractionActive)
    if (shouldTrack) {
      this.startMacDragTracking()
    } else {
      this.stopMacDragTracking()
    }
  }

  private startMacDragTracking(): void {
    if (this.unregisterMacDragListener) return
    this.unregisterMacDragListener = registerMacMouseDragListener((isMouseUp) => {
      this.handleMacDragEvent(isMouseUp)
    })
  }

  private stopMacDragTracking(): void {
    this.unregisterMacDragListener?.()
    this.unregisterMacDragListener = null
  }

  private handleMacDragEvent(isMouseUp: boolean): void {
    if (!this.host.isReady() || !this.host.isVisible() || !this.floatingBallVisible) return
    if (!this.floatingBallInteractionActive && !this.floatingBallInteractive) return
    const bounds = this.host.getBounds()
    if (!bounds) return
    const pt = screen.getCursorScreenPoint()
    const payload: FloatingBallNativeDragEvent = {
      type: isMouseUp ? 'up' : 'move',
      clientX: pt.x - bounds.x,
      clientY: pt.y - bounds.y,
    }
    if (isMouseUp) {
      this.floatingBallInteractionActive = false
      this.recomputeHostInteractive()
    }
    this.host.send(IPC_CHANNELS.FLOATING_BALL_NATIVE_DRAG, payload)
  }

  private finishStaleMacInteraction(): void {
    if (!this.floatingBallInteractionActive) return
    this.handleMacDragEvent(true)
  }

  private clearFloatingBallFeedbackTimer(): void {
    if (this.floatingBallFeedbackTimer) {
      clearTimeout(this.floatingBallFeedbackTimer)
      this.floatingBallFeedbackTimer = null
    }
  }

  private resolveCachedBallImage(
    ballId: string,
    rawIconImage: string | undefined,
  ): { clean: string; key: string } | null {
    if (!rawIconImage) {
      this.floatingBallImageHashCache.delete(ballId)
      return null
    }
    const cached = this.floatingBallImageHashCache.get(ballId)
    if (cached && cached.raw === rawIconImage) {
      return cached.clean && cached.key ? { clean: cached.clean, key: cached.key } : null
    }
    const clean = sanitizeFloatingBallIconImage(rawIconImage)
    const key = clean ? hashFloatingBallIconImage(clean) : ''
    this.floatingBallImageHashCache.set(ballId, { raw: rawIconImage, clean, key })
    return clean && key ? { clean, key } : null
  }

  private buildFloatingBallSnapshot(
    clipBounds: Rectangle,
    state: FloatingBallState,
    theme: AppTheme,
    language: AppLanguage,
    overlayVisible: boolean,
    clearImageCache = false,
  ): { snapshot: FloatingBallOverlaySnapshot; imagePool: Map<string, string> } {
    const imagePool = new Map<string, string>()
    const activeIds = new Set<string>()
    const balls: FloatingBallOverlayBallSnapshot[] = overlayVisible
      ? state.balls
          .filter((item) => item.enabled && item.displayMode === 'overlay')
          .map((item) => {
            activeIds.add(item.id)
            const { iconImage, ...restItem } = item
            const resolved = this.resolveCachedBallImage(item.id, iconImage)
            let iconImageKey: string | undefined
            if (resolved) {
              iconImageKey = resolved.key
              imagePool.set(resolved.key, resolved.clean)
            }
            return {
              item: { ...restItem, position: { ...item.position } },
              pixelPos: computeFloatingBallPixelPos(
                { width: clipBounds.width, height: clipBounds.height },
                item.position,
                resolveFloatingBallSize(item.size),
              ),
              ...(iconImageKey ? { iconImageKey } : {}),
            }
          })
      : []

    if (overlayVisible) {
      for (const cachedId of this.floatingBallImageHashCache.keys()) {
        if (!activeIds.has(cachedId)) {
          this.floatingBallImageHashCache.delete(cachedId)
        }
      }
    }

    return {
      snapshot: {
        theme,
        language,
        viewportWidth: clipBounds.width,
        viewportHeight: clipBounds.height,
        balls,
        feedback:
          overlayVisible && this.floatingBallActiveFeedback
            ? { ...this.floatingBallActiveFeedback }
            : null,
        overlayVisible,
        ...(clearImageCache ? { clearImageCache: true } : {}),
      },
      imagePool,
    }
  }

  private buildFloatingBallSnapshotFromLastLayout(
    overlayVisible: boolean,
    clearImageCache = false,
  ): { snapshot: FloatingBallOverlaySnapshot; imagePool: Map<string, string> } | null {
    const p = this.floatingBallLastLayoutParams
    if (!p) return null
    const bounds =
      p.clipBounds ??
      (overlayVisible ? null : this.lastHostBounds ?? { x: 0, y: 0, width: 0, height: 0 })
    if (!bounds) return null
    return this.buildFloatingBallSnapshot(
      bounds,
      p.state,
      p.theme,
      p.language,
      overlayVisible,
      clearImageCache,
    )
  }

  private sendFloatingBallSnapshot(
    snapshot: FloatingBallOverlaySnapshot,
    imagePool: ReadonlyMap<string, string>,
    force = false,
  ): void {
    if (!this.host.isAlive()) return
    this.floatingBallLastSnapshot = snapshot
    if (snapshot.overlayVisible !== false) {
      this.floatingBallImagePool = new Map(imagePool)
    }
    if (!this.host.isReady()) {
      this.floatingBallPendingSnapshot = snapshot
      return
    }
    const serialized = JSON.stringify(snapshot)
    const hasUnsentImage =
      snapshot.overlayVisible !== false &&
      snapshot.balls.some((ball) =>
        Boolean(
          ball.iconImageKey &&
            !this.sentOverlayImageKeys.has(ball.iconImageKey) &&
            imagePool.has(ball.iconImageKey),
        ),
      )
    if (!force && !hasUnsentImage && serialized === this.floatingBallLastSerializedSnapshot) {
      return
    }

    let wireSnapshot = snapshot
    if (snapshot.overlayVisible !== false) {
      const deltaImages: Record<string, string> = {}
      let hasDelta = false
      const activeKeys = new Set<string>()
      for (const ball of snapshot.balls) {
        const key = ball.iconImageKey
        if (!key) continue
        if (this.sentOverlayImageKeys.has(key)) {
          activeKeys.add(key)
          continue
        }
        const dataUrl = imagePool.get(key)
        if (dataUrl) {
          deltaImages[key] = dataUrl
          hasDelta = true
          activeKeys.add(key)
        }
      }
      if (hasDelta) {
        wireSnapshot = { ...snapshot, iconImages: deltaImages }
      }
      // Lockstep eviction with the overlay renderer: drop keys no longer referenced by any
      // active overlay ball so re-enabling a ball later always re-sends its image cleanly.
      this.sentOverlayImageKeys = activeKeys
    }

    this.floatingBallLastSerializedSnapshot = serialized
    this.host.send(IPC_CHANNELS.FLOATING_BALL_OVERLAY_SNAPSHOT, wireSnapshot)
  }

  // ---------------------------------------------------------------------------
  // Gesture layer
  // ---------------------------------------------------------------------------

  private prewarmGesture(): void {
    if (this.disposed) return
    this.gestureKeepWarm = true
    this.ensureHostInitialized()
  }

  private releaseGestureIfHidden(): boolean {
    if (this.disposed) return false
    this.gestureKeepWarm = false
    if (this.gestureVisible) return false
    this.clearGestureFadeTimer()
    this.gesturePendingFrame = null
    return this.maybeRecycleIfIdleAndUnneeded()
  }

  private showGestureFrame(bounds: Rectangle, frame: GestureOverlayFrame): void {
    if (this.disposed) return
    this.gestureKeepWarm = true
    if (!this.ensureHostInitialized()) return
    this.host.recoverIfNeeded()
    if (bounds.width <= 0 || bounds.height <= 0) return

    const wasGestureVisible = this.gestureVisible
    const wasBookmarkStripOnly = this.isBookmarkStripOnlyMode()
    this.clearGestureFadeTimer()
    this.lastClipBounds = { ...bounds }
    this.gestureVisible = true
    this.gestureDrawingActive = !frame.fading
    if (this.gestureDrawingActive) {
      this.resetAllInteractiveState()
      this.host.resetIpcCursorForwardCache()
    }
    if (wasBookmarkStripOnly) {
      this.sendCurrentBookmarkStateForTransition()
    }
    this.host.setBackgroundThrottling(false)
    this.updateHostBounds(bounds)
    if (wasBookmarkStripOnly && !this.gestureDrawingActive) {
      this.host.resetIpcCursorForwardCache()
    }
    this.syncHostVisibilityAndForwarding()
    if (wasBookmarkStripOnly && !this.gestureDrawingActive && this.host.isVisible()) {
      this.host.resyncNativeCursor()
    }
    if (!wasGestureVisible) {
      this.host.raiseIfParentFocused()
    }
    this.sendGestureFrame(frame)
    if (!wasGestureVisible && this.diagnosticsSink?.isEnabled()) {
      this.diagnosticsSink({
        category: 'app',
        event: 'gesture-overlay-show',
        data: {
          overlay: this.diagnosticsLabel,
          ready: this.host.isReady(),
          visible: this.host.isVisible(),
          bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
          showTrail: frame.showTrail,
          showHint: frame.showHint,
        },
      })
    }
  }

  private fadeOutGesture(lastFrame: GestureOverlayFrame): void {
    if (!this.host.isAlive() || !this.gestureVisible) return
    const wasDrawing = this.gestureDrawingActive
    this.clearGestureFadeTimer()
    this.gestureDrawingActive = false
    this.recomputeHostInteractive()
    this.sendGestureFrame({ ...lastFrame, visible: true, fading: true })
    if (
      wasDrawing &&
      (this.bookmarkVisible || this.floatingBallVisible) &&
      this.host.isVisible()
    ) {
      this.host.resyncNativeCursor()
    }
    this.gestureFadeTimer = setTimeout(() => {
      this.gestureFadeTimer = null
      this.hideGestureLayer()
    }, GESTURE_FADE_OUT_MS)
  }

  private hideGestureLayer(): void {
    const wasVisible = this.gestureVisible
    const wasDrawing = this.gestureDrawingActive
    const hadPending = this.gesturePendingFrame !== null
    this.clearGestureFadeTimer()
    this.gesturePendingFrame = null
    this.gestureVisible = false
    this.gestureDrawingActive = false
    if (!this.host.isAlive()) return
    if (wasVisible || wasDrawing || hadPending) {
      this.sendGestureFrame(createHiddenGestureFrame())
      this.host.setBackgroundThrottling(true)
    }
    const enteredBookmarkStripOnly = wasVisible && this.isBookmarkStripOnlyMode()
    if (enteredBookmarkStripOnly) {
      this.shrinkHostToBookmarkStripIfNeeded()
    }
    this.syncHostVisibilityAndForwarding({ allowShow: false })
    if (
      (wasDrawing || enteredBookmarkStripOnly) &&
      (this.bookmarkVisible || this.floatingBallVisible) &&
      this.host.isVisible()
    ) {
      this.host.resyncNativeCursor()
    }
    this.maybeRecycleIfIdleAndUnneeded()
  }

  private clearGestureFadeTimer(): void {
    if (this.gestureFadeTimer) {
      clearTimeout(this.gestureFadeTimer)
      this.gestureFadeTimer = null
    }
  }

  private sendGestureFrame(frame: GestureOverlayFrame): void {
    if (!this.host.isAlive()) return
    if (!this.host.isReady()) {
      this.gesturePendingFrame = frame
      return
    }
    this.host.send(IPC_CHANNELS.GESTURE_OVERLAY_FRAME, frame)
  }
}

type FloatingBallLayoutParams = FloatingBallOverlayLayoutParams
