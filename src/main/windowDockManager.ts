import path from 'node:path'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import { screen, type BaseWindow } from 'electron'
import {
  DEFAULT_DOCK_STATE,
  type DockState,
  type DockWindowKind,
  type WindowBounds,
  type WindowDockPlacement,
  type WindowDockSide,
} from '@shared/types'
import {
  emitDiagnosticsIfEnabled,
  isDiagnosticsSinkEnabled,
} from '@shared/diagnostics'
import type { DiagnosticsSink } from './diagnostics'
import { clampWindowBoundsToWorkArea } from './gameViewport'
import {
  attachMacChildWindow,
  detachMacChildWindow,
  isMacChildWindowAttached,
  isMacPrimaryMouseButtonPressed,
  moveMacWindowByDelta,
  registerMacMouseDragListener,
} from './macClipHelper'
import { moveWinWindowByDelta, queryWinWindowFrameInsets } from './winSnapHelper'

export const DEFAULT_DOCK_SNAP_THRESHOLD_PX = 24
export const DEFAULT_DOCK_DETACH_THRESHOLD_PX = 40
const HEIGHT_CHANGE_TOLERANCE_PX = 4
const HEIGHT_RESNAP_THRESHOLD_PX = 8
const WM_ENTERSIZEMOVE = 0x0231
const WM_EXITSIZEMOVE = 0x0232
const DRAG_RELEASE_POLL_MS = 32

export interface WindowFrameInsets {
  left: number
  right: number
  top?: number
  bottom?: number
}

export interface ComputeDockedWindowBoundsInput {
  anchorBounds: WindowBounds
  childSize: { width: number; height: number }
  dockSide: Exclude<WindowDockSide, 'none'>
  stackOffsetPx?: number
  workArea: WindowBounds
  gapPx?: number
  overlapPx?: number
  workAreaInset?: Partial<WindowFrameInsets>
}

export interface DetectSnapTargetInput {
  anchorBounds: WindowBounds
  childBounds: WindowBounds
  currentDockSide?: WindowDockSide
  snapThresholdPx?: number
  detachThresholdPx?: number
  leftOverlapPx?: number
  rightOverlapPx?: number
  leftStackOffsetPx?: number
  rightStackOffsetPx?: number
  workArea?: WindowBounds
  workAreaInset?: Partial<WindowFrameInsets>
  autoSnapEnabled?: boolean
  sameDisplay?: boolean
}

export interface RegisteredDockWindowOptions {
  windowKey: string
  kind: DockWindowKind
  win: BaseWindow
  initialSize?: { width: number; height: number }
  defaultDockSide?: WindowDockSide
  onDockSideChanged?: (dockSide: WindowDockSide) => void
  matchAnchorHeightWhenDocked?: boolean
  matchAnchorHeightUntilCustom?: boolean
  minHeight?: number
  autoFlipSideWhenBlocked?: boolean
  shouldAutoShowWithAnchor?: () => boolean
  shouldPersistPlacement?: () => boolean
}

interface ManagedDockWindow {
  windowKey: string
  kind: DockWindowKind
  win: BaseWindow
  dockSide: WindowDockSide
  desiredSize: { width: number; height: number }
  lastSyncedBounds: WindowBounds | null
  lastObservedBoundsAfterSync: WindowBounds | null
  lastAnchorBoundsAfterSync: WindowBounds | null
  lastSyncedSize: { width: number; height: number } | null
  lastObservedSizeAfterSync: { width: number; height: number } | null
  lastKnownBounds: WindowBounds | null
  isMacChildAttached: boolean
  suppressNativeAttach: boolean
  isUserDragging: boolean
  isHidden: boolean
  hiddenWithAnchor: boolean
  hiddenWithAnchorMinimized: boolean
  onDockSideChanged?: (dockSide: WindowDockSide) => void
  matchAnchorHeightWhenDocked: boolean
  matchAnchorHeightUntilCustom: boolean
  minHeight: number
  customHeight: boolean
  programmaticUpdateDepth: number
  autoFlipSideWhenBlocked: boolean
  shouldAutoShowWithAnchor?: () => boolean
  shouldPersistPlacement?: () => boolean
  clearPendingSettle: () => void
  flushPendingSettle: () => void
  isDragActive: () => boolean
  hasPendingMove: () => boolean
  cleanup: () => void
}

function boundsEqual(a: WindowBounds | null, b: WindowBounds): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function displaysMatch(
  a: Pick<Electron.Display, 'id' | 'workArea'> | null | undefined,
  b: Pick<Electron.Display, 'id' | 'workArea'> | null | undefined,
): boolean {
  if (!a || !b) return true
  if (typeof a.id === 'number' && typeof b.id === 'number') {
    return a.id === b.id
  }
  if (a.workArea && b.workArea) {
    return boundsEqual(a.workArea, b.workArea)
  }
  return true
}

function isEdgeOrCornerResize(
  start: WindowBounds | null,
  end: WindowBounds,
  tolerancePx = 4,
): boolean {
  if (!start) return false
  if (start.width === end.width && start.height === end.height) return false
  const leftFixed = Math.abs(end.x - start.x) <= tolerancePx
  const rightFixed = Math.abs(end.x + end.width - (start.x + start.width)) <= tolerancePx
  const topFixed = Math.abs(end.y - start.y) <= tolerancePx
  const bottomFixed = Math.abs(end.y + end.height - (start.y + start.height)) <= tolerancePx
  return (leftFixed || rightFixed) && (topFixed || bottomFixed)
}

const frameInsetsCache = new WeakMap<BaseWindow, WindowFrameInsets>()
const frameInsetsListeners = new WeakSet<BaseWindow>()

function isValidDockSide(raw: unknown): raw is WindowDockSide {
  return raw === 'none' || raw === 'left' || raw === 'right'
}

function isValidDockKind(raw: unknown): raw is DockWindowKind {
  return (
    raw === 'toolPanel' ||
    raw === 'extensionPopup' ||
    raw === 'tarouPopup' ||
    raw === 'companion' ||
    raw === 'profileWindow'
  )
}

function sanitizeBounds(raw: unknown): WindowBounds | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.x !== 'number' ||
    !Number.isFinite(obj.x) ||
    typeof obj.y !== 'number' ||
    !Number.isFinite(obj.y) ||
    typeof obj.width !== 'number' ||
    !Number.isFinite(obj.width) ||
    typeof obj.height !== 'number' ||
    !Number.isFinite(obj.height)
  ) {
    return undefined
  }
  if (obj.width < 80 || obj.height < 80) return undefined
  return {
    x: Math.round(obj.x),
    y: Math.round(obj.y),
    width: Math.round(obj.width),
    height: Math.round(obj.height),
  }
}

const MAX_DIAGNOSTICS_DOCK_PLACEMENTS = 20

function summarizeDockPlacements(
  placements: Record<string, WindowDockPlacement>,
): Record<string, { kind: DockWindowKind; dockSide: WindowDockSide; bounds: WindowBounds | null }> {
  const out: Record<
    string,
    { kind: DockWindowKind; dockSide: WindowDockSide; bounds: WindowBounds | null }
  > = {}
  const entries = Object.entries(placements).sort(([keyA, a], [keyB, b]) => {
    const aTool = a.kind === 'toolPanel' ? 0 : 1
    const bTool = b.kind === 'toolPanel' ? 0 : 1
    if (aTool !== bTool) return aTool - bTool
    const aTime = typeof a.updatedAt === 'number' && Number.isFinite(a.updatedAt) ? a.updatedAt : 0
    const bTime = typeof b.updatedAt === 'number' && Number.isFinite(b.updatedAt) ? b.updatedAt : 0
    if (aTime !== bTime) return bTime - aTime
    return keyA.localeCompare(keyB)
  })
  for (const [key, value] of entries.slice(0, MAX_DIAGNOSTICS_DOCK_PLACEMENTS)) {
    out[key] = {
      kind: value.kind,
      dockSide: value.dockSide,
      bounds: value.bounds ? { ...value.bounds } : null,
    }
  }
  return out
}

export function sanitizeDockState(raw: unknown): DockState {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_DOCK_STATE,
      placements: {},
    }
  }
  const obj = raw as Record<string, unknown>
  const placements: Record<string, WindowDockPlacement> = {}
  if (obj.placements && typeof obj.placements === 'object') {
    for (const [key, value] of Object.entries(obj.placements as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || !key) continue
      const rec = value as Record<string, unknown>
      if (!isValidDockKind(rec.kind)) continue
      const dockSide: WindowDockSide = isValidDockSide(rec.dockSide) ? rec.dockSide : 'none'
      const bounds = sanitizeBounds(rec.bounds)
      const customHeight = rec.customHeight === true
      const updatedAt =
        typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
          ? rec.updatedAt
          : undefined
      placements[key] = {
        windowKey: typeof rec.windowKey === 'string' && rec.windowKey ? rec.windowKey : key,
        kind: rec.kind,
        dockSide,
        ...(bounds ? { bounds } : {}),
        ...(customHeight ? { customHeight: true } : {}),
        ...(updatedAt !== undefined ? { updatedAt } : {}),
      }
    }
  }

  return {
    toolPanelMode: isValidDockSide(obj.toolPanelMode)
      ? obj.toolPanelMode
      : DEFAULT_DOCK_STATE.toolPanelMode,
    tarouPopupMode: isValidDockSide(obj.tarouPopupMode)
      ? obj.tarouPopupMode
      : DEFAULT_DOCK_STATE.tarouPopupMode,
    profileWindowMode: isValidDockSide(obj.profileWindowMode)
      ? obj.profileWindowMode
      : DEFAULT_DOCK_STATE.profileWindowMode,
    companionMode: isValidDockSide(obj.companionMode)
      ? obj.companionMode
      : DEFAULT_DOCK_STATE.companionMode,
    placements,
  }
}

export function getWindowFrameInsets(win: BaseWindow | null): WindowFrameInsets {
  if (!win || win.isDestroyed()) {
    if (win) {
      frameInsetsCache.delete(win)
    }
    return { left: 0, right: 0 }
  }
  const cached = frameInsetsCache.get(win)
  if (cached) {
    return { ...cached }
  }
  if (typeof win.getBounds !== 'function' || typeof win.getContentBounds !== 'function') {
    return { left: 0, right: 0 }
  }
  try {
    const bounds = win.getBounds()
    const content = win.getContentBounds()
    if (!bounds || !content || bounds.width <= 0 || content.width <= 0) {
      return { left: 0, right: 0 }
    }
    const insets: WindowFrameInsets = {
      left: Math.max(0, Math.round(content.x - bounds.x)),
      right: Math.max(0, Math.round(bounds.x + bounds.width - (content.x + content.width))),
    }
    frameInsetsCache.set(win, insets)
    if (!frameInsetsListeners.has(win) && typeof win.once === 'function') {
      frameInsetsListeners.add(win)
      win.once('closed', () => {
        frameInsetsCache.delete(win)
        frameInsetsListeners.delete(win)
      })
    }
    return { ...insets }
  } catch {
    return { left: 0, right: 0 }
  }
}

function computeDockedWindowBoundsInternal(input: ComputeDockedWindowBoundsInput): {
  bounds: WindowBounds
  isClamped: boolean
} {
  const workAreaWidth = Math.max(1, Math.round(input.workArea.width))
  const workAreaHeight = Math.max(1, Math.round(input.workArea.height))
  const insetLeft = Math.max(0, Math.round(input.workAreaInset?.left ?? 0))
  const insetRight = Math.max(0, Math.round(input.workAreaInset?.right ?? 0))
  const insetTop = Math.max(0, Math.round(input.workAreaInset?.top ?? 0))
  const insetBottom = Math.max(0, Math.round(input.workAreaInset?.bottom ?? 0))
  const maxOuterWidth = workAreaWidth + insetLeft + insetRight
  const maxOuterHeight = workAreaHeight + insetTop + insetBottom
  const desiredWidth = Math.max(120, Math.round(input.childSize.width))
  const desiredHeight = Math.max(120, Math.round(input.childSize.height))
  const width = Math.min(maxOuterWidth, desiredWidth)
  const height = Math.min(maxOuterHeight, desiredHeight)
  const gap = Math.max(0, Math.round(input.gapPx ?? 0))
  const stackOffset = Math.max(0, Math.round(input.stackOffsetPx ?? 0))
  const overlap = Math.max(0, Math.round(input.overlapPx ?? 0))

  const rawX =
    input.dockSide === 'right'
      ? Math.round(input.anchorBounds.x + input.anchorBounds.width - overlap + gap + stackOffset)
      : Math.round(input.anchorBounds.x - width + overlap - gap - stackOffset)
  const rawY = Math.round(input.anchorBounds.y)

  const minX = input.workArea.x - insetLeft
  const maxX = input.workArea.x + Math.max(-insetLeft, workAreaWidth - width + insetRight)
  const minY = input.workArea.y - insetTop
  const maxY = input.workArea.y + Math.max(-insetTop, workAreaHeight - height + insetBottom)

  const x = Math.min(maxX, Math.max(minX, rawX))
  const y = Math.min(maxY, Math.max(minY, rawY))
  const isClamped = x !== rawX || y !== rawY || width !== desiredWidth || height !== desiredHeight

  return {
    bounds: { x, y, width, height },
    isClamped,
  }
}

export function computeDockedWindowBounds(input: ComputeDockedWindowBoundsInput): WindowBounds {
  return computeDockedWindowBoundsInternal(input).bounds
}

export function resolveEdgeSafeDockSide(input: {
  anchorBounds: WindowBounds
  childWidth: number
  dockSide: WindowDockSide
  workArea: WindowBounds
  anchorInsets?: Partial<WindowFrameInsets>
  childInsets?: Partial<WindowFrameInsets>
  severeCrushOnly?: boolean
}): WindowDockSide {
  if (input.dockSide !== 'left' && input.dockSide !== 'right') {
    return input.dockSide
  }
  const aLeft = Math.max(0, Math.round(input.anchorInsets?.left ?? 0))
  const aRight = Math.max(0, Math.round(input.anchorInsets?.right ?? 0))
  const cLeft = Math.max(0, Math.round(input.childInsets?.left ?? 0))
  const cRight = Math.max(0, Math.round(input.childInsets?.right ?? 0))
  const visibleChildWidth = Math.max(120, Math.round(input.childWidth) - cLeft - cRight)

  const leftAvailable = Math.max(0, input.anchorBounds.x + aLeft - input.workArea.x)
  const rightAvailable = Math.max(
    0,
    input.workArea.x +
      input.workArea.width -
      (input.anchorBounds.x + input.anchorBounds.width - aRight),
  )

  const currentAvailable = input.dockSide === 'left' ? leftAvailable : rightAvailable
  const oppositeAvailable = input.dockSide === 'left' ? rightAvailable : leftAvailable
  const oppositeSide: Exclude<WindowDockSide, 'none'> =
    input.dockSide === 'left' ? 'right' : 'left'

  if (input.severeCrushOnly) {
    if (currentAvailable <= 24 && oppositeAvailable >= visibleChildWidth) {
      return oppositeSide
    }
    return input.dockSide
  }

  if (currentAvailable < visibleChildWidth) {
    if (oppositeAvailable >= visibleChildWidth) {
      return oppositeSide
    }
    if (currentAvailable <= 48 && oppositeAvailable > currentAvailable + 48) {
      return oppositeSide
    }
  }

  return input.dockSide
}

export function detectSnapTarget(input: DetectSnapTargetInput): WindowDockSide {
  if (input.sameDisplay === false || input.autoSnapEnabled === false) {
    return 'none'
  }
  const snapThreshold = Math.max(0, input.snapThresholdPx ?? DEFAULT_DOCK_SNAP_THRESHOLD_PX)
  const detachThreshold = Math.max(
    snapThreshold,
    input.detachThresholdPx ?? DEFAULT_DOCK_DETACH_THRESHOLD_PX,
  )
  const leftOverlap = Math.max(0, Math.round(input.leftOverlapPx ?? 0))
  const rightOverlap = Math.max(0, Math.round(input.rightOverlapPx ?? 0))
  const leftStackOffset = Math.max(0, Math.round(input.leftStackOffsetPx ?? 0))
  const rightStackOffset = Math.max(0, Math.round(input.rightStackOffsetPx ?? 0))

  const overlapTop = Math.max(input.anchorBounds.y, input.childBounds.y)
  const overlapBottom = Math.min(
    input.anchorBounds.y + input.anchorBounds.height,
    input.childBounds.y + input.childBounds.height,
  )
  if (overlapBottom - overlapTop <= 0) {
    return 'none'
  }

  const rawLeftX =
    input.anchorBounds.x + leftOverlap - leftStackOffset - input.childBounds.width
  const rawRightX =
    input.anchorBounds.x + input.anchorBounds.width - rightOverlap + rightStackOffset
  const leftGap = Math.abs(rawLeftX - input.childBounds.x)
  const rightGap = Math.abs(input.childBounds.x - rawRightX)

  let leftDetachGap = leftGap
  let rightDetachGap = rightGap
  let leftBlockedByAnchor = false
  let rightBlockedByAnchor = false
  if (input.workArea) {
    const insetLeft = Math.max(0, Math.round(input.workAreaInset?.left ?? 0))
    const insetRight = Math.max(0, Math.round(input.workAreaInset?.right ?? 0))
    const workAreaWidth = Math.max(1, Math.round(input.workArea.width))
    const childWidth = Math.max(1, Math.round(input.childBounds.width))
    const minX = input.workArea.x - insetLeft
    const maxX = input.workArea.x + Math.max(-insetLeft, workAreaWidth - childWidth + insetRight)
    const clampedLeftX = Math.min(maxX, Math.max(minX, Math.round(rawLeftX)))
    const clampedRightX = Math.min(maxX, Math.max(minX, Math.round(rawRightX)))
    leftDetachGap = Math.min(leftGap, Math.abs(input.childBounds.x - clampedLeftX))
    rightDetachGap = Math.min(rightGap, Math.abs(input.childBounds.x - clampedRightX))

    const anchorInsetLeft = Math.max(0, leftOverlap - insetRight)
    const anchorInsetRight = Math.max(0, rightOverlap - insetLeft)
    const anchorVisibleLeft = input.anchorBounds.x + anchorInsetLeft
    const anchorVisibleRight = input.anchorBounds.x + input.anchorBounds.width - anchorInsetRight
    const anchorVisibleWidth = Math.max(1, anchorVisibleRight - anchorVisibleLeft)
    const childVisibleWidth = Math.max(1, childWidth - insetLeft - insetRight)
    const severeOverlapThreshold = Math.min(childVisibleWidth, anchorVisibleWidth) * 0.5

    const clampedLeftVisibleRight = clampedLeftX + childWidth - insetRight
    const leftOverlapOntoAnchor = Math.max(0, clampedLeftVisibleRight - anchorVisibleLeft)
    leftBlockedByAnchor = leftOverlapOntoAnchor >= severeOverlapThreshold

    const clampedRightVisibleLeft = clampedRightX + insetLeft
    const rightOverlapOntoAnchor = Math.max(0, anchorVisibleRight - clampedRightVisibleLeft)
    rightBlockedByAnchor = rightOverlapOntoAnchor >= severeOverlapThreshold
  }

  if (input.currentDockSide === 'left') {
    if (leftDetachGap <= detachThreshold) return 'left'
    if (!rightBlockedByAnchor && rightGap <= snapThreshold) return 'right'
    return 'none'
  }

  if (input.currentDockSide === 'right') {
    if (rightDetachGap <= detachThreshold) return 'right'
    if (!leftBlockedByAnchor && leftGap <= snapThreshold) return 'left'
    return 'none'
  }

  const canSnapLeft = !leftBlockedByAnchor && leftGap <= snapThreshold
  const canSnapRight = !rightBlockedByAnchor && rightGap <= snapThreshold
  if (canSnapLeft && canSnapRight) {
    return leftGap <= rightGap ? 'left' : 'right'
  }
  if (canSnapLeft) return 'left'
  if (canSnapRight) return 'right'
  return 'none'
}

export class WindowDockManager {
  private readonly profileDataDir: string
  private readonly dockStatePath: string
  private readonly platform: NodeJS.Platform
  private readonly usePhysDeltaMove: boolean
  private readonly supportsDipDeltaMove: boolean
  private readonly supportsNativeChildDock: boolean
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly nativeFrameInsetsProvider: (win: BaseWindow | null) => WindowFrameInsets | null
  private readonly nativeMoveWindowByDelta: (
    win: BaseWindow,
    deltaPhysX: number,
    deltaPhysY: number,
  ) => boolean
  private readonly nativeMoveWindowByDipDelta: (
    win: BaseWindow,
    deltaDipX: number,
    deltaDipY: number,
  ) => boolean
  private readonly nativeAttachChildWindow: (parent: BaseWindow, child: BaseWindow) => boolean
  private readonly nativeDetachChildWindow: (
    parent: BaseWindow | null,
    child: BaseWindow,
  ) => boolean
  private readonly nativeIsChildWindowAttached: (parent: BaseWindow, child: BaseWindow) => boolean
  private readonly isPrimaryMouseButtonPressed: () => boolean
  private readonly registerPrimaryMouseDragListener: (
    listener: (isMouseUp: boolean) => void,
  ) => () => void
  private readonly isAutoSnapEnabled: () => boolean
  private state: DockState
  private anchorWindow: BaseWindow | null = null
  private anchorCleanup: (() => void) | null = null
  private managedWindows = new Map<string, ManagedDockWindow>()
  private isSyncing = false
  private saveTimer: NodeJS.Timeout | null = null
  private onStateChanged?: (state: DockState) => void

  constructor(options: {
    profileDataDir: string
    onStateChanged?: (state: DockState) => void
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
    diagnosticsSink?: DiagnosticsSink
    platform?: NodeJS.Platform
    nativeFrameInsetsProvider?: (win: BaseWindow | null) => WindowFrameInsets | null
    nativeMoveWindowByDelta?: (win: BaseWindow, deltaPhysX: number, deltaPhysY: number) => boolean
    nativeMoveWindowByDipDelta?: (win: BaseWindow, deltaDipX: number, deltaDipY: number) => boolean
    nativeAttachChildWindow?: (parent: BaseWindow, child: BaseWindow) => boolean
    nativeDetachChildWindow?: (parent: BaseWindow | null, child: BaseWindow) => boolean
    nativeIsChildWindowAttached?: (parent: BaseWindow, child: BaseWindow) => boolean
    isPrimaryMouseButtonPressed?: () => boolean
    registerPrimaryMouseDragListener?: (listener: (isMouseUp: boolean) => void) => () => void
    isAutoSnapEnabled?: () => boolean
  }) {
    this.profileDataDir = options.profileDataDir
    this.dockStatePath = path.join(this.profileDataDir, 'dock-state.json')
    this.platform = options.platform ?? process.platform
    this.usePhysDeltaMove =
      Boolean(options.nativeMoveWindowByDelta) ||
      (this.platform === 'win32' && !options.nativeMoveWindowByDipDelta)
    this.supportsDipDeltaMove =
      Boolean(options.nativeMoveWindowByDipDelta) ||
      (!this.usePhysDeltaMove && this.platform === 'darwin')
    this.supportsNativeChildDock =
      Boolean(options.nativeAttachChildWindow) || this.platform === 'darwin'
    this.onStateChanged = options.onStateChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.diagnosticsSink = options.diagnosticsSink
    this.nativeFrameInsetsProvider =
      options.nativeFrameInsetsProvider ??
      ((win) => {
        if (
          this.platform !== 'win32' ||
          !win ||
          win.isDestroyed() ||
          typeof screen.dipToScreenRect !== 'function'
        ) {
          return null
        }
        try {
          return queryWinWindowFrameInsets(win, screen.dipToScreenRect(null, win.getBounds()))
        } catch {
          return null
        }
      })
    this.nativeMoveWindowByDelta = options.nativeMoveWindowByDelta ?? moveWinWindowByDelta
    this.nativeMoveWindowByDipDelta = options.nativeMoveWindowByDipDelta ?? moveMacWindowByDelta
    this.nativeAttachChildWindow = options.nativeAttachChildWindow ?? attachMacChildWindow
    this.nativeDetachChildWindow = options.nativeDetachChildWindow ?? detachMacChildWindow
    this.nativeIsChildWindowAttached =
      options.nativeIsChildWindowAttached ??
      (options.nativeAttachChildWindow ? () => true : isMacChildWindowAttached)
    this.isPrimaryMouseButtonPressed =
      options.isPrimaryMouseButtonPressed ??
      (this.platform === 'darwin' ? isMacPrimaryMouseButtonPressed : () => false)
    this.registerPrimaryMouseDragListener =
      options.registerPrimaryMouseDragListener ??
      (this.platform === 'darwin' ? registerMacMouseDragListener : () => () => {})
    this.isAutoSnapEnabled = options.isAutoSnapEnabled ?? (() => true)
    this.state = this.loadState()
  }

  private loadState(): DockState {
    const result = readJsonFileWithQuarantine(this.dockStatePath, { isValid: isPlainJsonObject })
    let state: DockState
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      state = sanitizeDockState(null)
    } else if (result.status === 'ok') {
      state = sanitizeDockState(result.value)
    } else {
      state = sanitizeDockState(null)
    }
    if (isDiagnosticsSinkEnabled(this.diagnosticsSink)) {
      const placementCount = Object.keys(state.placements).length
      emitDiagnosticsIfEnabled(this.diagnosticsSink, {
        category: 'viewport',
        event: 'dock-state-loaded',
        data: {
          status: result.status,
          toolPanelMode: state.toolPanelMode,
          tarouPopupMode: state.tarouPopupMode,
          profileWindowMode: state.profileWindowMode,
          companionMode: state.companionMode,
          placementCount,
          placementsTruncated: placementCount > MAX_DIAGNOSTICS_DOCK_PLACEMENTS,
          placements: summarizeDockPlacements(state.placements),
        },
      })
    }
    return state
  }

  private emitDockBoundsResolved(input: {
    windowKey: string
    kind: DockWindowKind
    resolutionPath: 'docked' | 'saved-bounds' | 'centered'
    savedDockSide: WindowDockSide | null
    savedBounds: WindowBounds | null
    preferredDockSide: WindowDockSide | null
    fallbackDefaultMode: WindowDockSide
    resolvedDockSide: WindowDockSide
    resolvedBounds: WindowBounds
    anchorBounds: WindowBounds | null
    workArea: WindowBounds
  }): void {
    if (!isDiagnosticsSinkEnabled(this.diagnosticsSink)) return
    emitDiagnosticsIfEnabled(this.diagnosticsSink, {
      category: 'viewport',
      event: 'dock-bounds-resolved',
      data: {
        windowKey: input.windowKey,
        kind: input.kind,
        resolutionPath: input.resolutionPath,
        savedDockSide: input.savedDockSide,
        savedBounds: input.savedBounds ? { ...input.savedBounds } : null,
        preferredDockSide: input.preferredDockSide,
        fallbackDefaultMode: input.fallbackDefaultMode,
        resolvedDockSide: input.resolvedDockSide,
        resolvedBounds: { ...input.resolvedBounds },
        anchorBounds: input.anchorBounds ? { ...input.anchorBounds } : null,
        workArea: { ...input.workArea },
      },
    })
  }

  private saveStateNow(force = false): void {
    try {
      writeJsonAtomicSync(this.dockStatePath, this.state, 2, force ? { force: true } : undefined)
    } catch {
      // Ignore write error
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveStateNow()
    }, 150)
  }

  private cloneState(): DockState {
    const placements: Record<string, WindowDockPlacement> = {}
    for (const [k, v] of Object.entries(this.state.placements)) {
      placements[k] = {
        ...v,
        ...(v.bounds ? { bounds: { ...v.bounds } } : {}),
      }
    }
    return {
      toolPanelMode: this.state.toolPanelMode,
      tarouPopupMode: this.state.tarouPopupMode,
      profileWindowMode: this.state.profileWindowMode,
      companionMode: this.state.companionMode,
      placements,
    }
  }

  private emitChanged(): void {
    this.onStateChanged?.(this.cloneState())
  }

  setOnStateChanged(cb: (state: DockState) => void): void {
    this.onStateChanged = cb
  }

  getState(): DockState {
    return this.cloneState()
  }

  getPlacement(windowKey: string): WindowDockPlacement | null {
    const found = this.state.placements[windowKey]
    if (!found) return null
    return {
      ...found,
      ...(found.bounds ? { bounds: { ...found.bounds } } : {}),
    }
  }

  private getDefaultModeForKind(kind: DockWindowKind): WindowDockSide {
    if (kind === 'toolPanel') return this.state.toolPanelMode
    if (kind === 'tarouPopup' || kind === 'extensionPopup') return this.state.tarouPopupMode
    if (kind === 'companion') return this.state.companionMode
    return this.state.profileWindowMode
  }

  private getOrderedManagedWindows(): ManagedDockWindow[] {
    return Array.from(this.managedWindows.values()).sort((a, b) => {
      const aPriority = a.kind === 'toolPanel' ? 0 : 1
      const bPriority = b.kind === 'toolPanel' ? 0 : 1
      return aPriority - bPriority
    })
  }

  private getAnchorBounds(): WindowBounds | null {
    if (!this.anchorWindow || this.anchorWindow.isDestroyed()) return null
    return this.anchorWindow.getBounds()
  }

  private getWorkAreaForBounds(bounds?: WindowBounds | null): WindowBounds {
    if (bounds) {
      return screen.getDisplayMatching(bounds).workArea
    }
    return screen.getPrimaryDisplay().workArea
  }

  private isSameDisplayAsAnchor(anchorBounds: WindowBounds, childBounds: WindowBounds): boolean {
    const anchorDisplay = screen.getDisplayMatching(anchorBounds)
    const childDisplay = screen.getDisplayMatching(childBounds)
    return displaysMatch(anchorDisplay, childDisplay)
  }

  private resolveDockInsetsWithSource(
    win: BaseWindow | null,
    hiddenNativeFallback?: WindowFrameInsets | null,
  ): { insets: WindowFrameInsets; fromNative: boolean } {
    if (!win || win.isDestroyed()) {
      return { insets: { left: 0, right: 0, top: 0, bottom: 0 }, fromNative: false }
    }
    const nativeInsets = this.nativeFrameInsetsProvider(win)
    if (nativeInsets) {
      return {
        insets: {
          left: Math.max(0, Math.round(nativeInsets.left)),
          right: Math.max(0, Math.round(nativeInsets.right)),
          top: Math.max(0, Math.round(nativeInsets.top ?? 0)),
          bottom: Math.max(0, Math.round(nativeInsets.bottom ?? 0)),
        },
        fromNative: true,
      }
    }
    if (hiddenNativeFallback && typeof win.isVisible === 'function' && !win.isVisible()) {
      return { insets: { ...hiddenNativeFallback }, fromNative: true }
    }
    const fallback = getWindowFrameInsets(win)
    return {
      insets: {
        left: fallback.left,
        right: fallback.right,
        top: 0,
        bottom: 0,
      },
      fromNative: false,
    }
  }

  private isWindowSizeUnchanged(
    entry: ManagedDockWindow,
    currentBounds: WindowBounds,
    target: WindowBounds,
  ): boolean {
    if (currentBounds.width === target.width && currentBounds.height === target.height) {
      return true
    }
    return (
      entry.lastSyncedSize !== null &&
      entry.lastSyncedSize.width === target.width &&
      entry.lastSyncedSize.height === target.height &&
      entry.lastObservedSizeAfterSync !== null &&
      currentBounds.width === entry.lastObservedSizeAfterSync.width &&
      currentBounds.height === entry.lastObservedSizeAfterSync.height
    )
  }

  private canUseNativePureMove(
    entry: ManagedDockWindow,
    currentBounds: WindowBounds,
    target: WindowBounds,
  ): boolean {
    if (!this.isWindowSizeUnchanged(entry, currentBounds, target)) {
      return false
    }
    if (this.usePhysDeltaMove) {
      if (typeof screen.dipToScreenRect !== 'function') {
        return false
      }
    } else if (!this.supportsDipDeltaMove) {
      return false
    }
    const currentDisplay = screen.getDisplayMatching(currentBounds)
    const targetDisplay = screen.getDisplayMatching(target)
    return (
      typeof currentDisplay?.scaleFactor === 'number' &&
      typeof targetDisplay?.scaleFactor === 'number' &&
      Number.isFinite(currentDisplay.scaleFactor) &&
      currentDisplay.scaleFactor > 0 &&
      currentDisplay.scaleFactor === targetDisplay.scaleFactor
    )
  }

  private applyDockedWindowBounds(
    entry: ManagedDockWindow,
    currentBounds: WindowBounds,
    target: WindowBounds,
  ): void {
    const sizeUnchanged = this.isWindowSizeUnchanged(entry, currentBounds, target)
    if (sizeUnchanged && currentBounds.x === target.x && currentBounds.y === target.y) {
      return
    }
    if (sizeUnchanged && this.canUseNativePureMove(entry, currentBounds, target)) {
      try {
        if (this.usePhysDeltaMove) {
          // Compute a relative physical delta via dipToScreenRect(null, ...) so both:
          // 1) a 7px invisible DWM overhang onto an adjacent mixed-DPI monitor scales in the window's display;
          // 2) Electron's internal HWND-vs-getBounds() offset (e.g. -8px on titleBarStyle:'hidden') is preserved.
          const currentPhysRect = screen.dipToScreenRect(null, currentBounds)
          const targetPhysRect = screen.dipToScreenRect(null, target)
          if (
            currentPhysRect &&
            targetPhysRect &&
            Number.isFinite(currentPhysRect.x) &&
            Number.isFinite(currentPhysRect.y) &&
            Number.isFinite(targetPhysRect.x) &&
            Number.isFinite(targetPhysRect.y)
          ) {
            const deltaPhysX = Math.round(targetPhysRect.x - currentPhysRect.x)
            const deltaPhysY = Math.round(targetPhysRect.y - currentPhysRect.y)
            if (deltaPhysX === 0 && deltaPhysY === 0) {
              return
            }
            if (this.nativeMoveWindowByDelta(entry.win, deltaPhysX, deltaPhysY)) {
              return
            }
          }
        } else {
          const deltaDipX = Math.round(target.x - currentBounds.x)
          const deltaDipY = Math.round(target.y - currentBounds.y)
          if (deltaDipX === 0 && deltaDipY === 0) {
            return
          }
          if (this.nativeMoveWindowByDipDelta(entry.win, deltaDipX, deltaDipY)) {
            return
          }
        }
      } catch {
        // Fall back to Electron setBounds when screen conversion or native move fails.
      }
    }
    entry.win.setBounds(target)
  }

  private getEntryEffectiveDockedWidth(
    entry: ManagedDockWindow,
    hiddenNativeFallback?: WindowFrameInsets | null,
  ): number {
    const { insets } = this.resolveDockInsetsWithSource(entry.win, hiddenNativeFallback)
    const width = entry.lastSyncedSize?.width ?? entry.desiredSize.width
    return Math.max(0, width - insets.left - insets.right)
  }

  private computeStackOffset(
    dockSide: Exclude<WindowDockSide, 'none'>,
    excludeWindowKey?: string,
    hiddenNativeFallback?: WindowFrameInsets | null,
  ): number {
    let offset = 0
    for (const entry of this.getOrderedManagedWindows()) {
      if (entry.windowKey === excludeWindowKey) continue
      if (entry.dockSide !== dockSide) continue
      if (entry.win.isDestroyed() || entry.win.isMinimized() || !entry.win.isVisible()) continue
      offset += this.getEntryEffectiveDockedWidth(entry, hiddenNativeFallback)
    }
    return offset
  }

  private getStackOffsetsBefore(
    windowKey: string,
    hiddenNativeFallback?: WindowFrameInsets | null,
  ): { left: number; right: number } {
    const offsets = { left: 0, right: 0 }
    for (const entry of this.getOrderedManagedWindows()) {
      if (entry.windowKey === windowKey) break
      if (entry.dockSide !== 'left' && entry.dockSide !== 'right') continue
      if (entry.win.isDestroyed() || entry.win.isMinimized() || !entry.win.isVisible()) continue
      offsets[entry.dockSide] += this.getEntryEffectiveDockedWidth(entry, hiddenNativeFallback)
    }
    return offsets
  }

  private sanitizeDesiredSize(size: { width: number; height: number }): {
    width: number
    height: number
  } {
    return {
      width: Number.isFinite(size.width) ? Math.max(120, Math.round(size.width)) : 400,
      height: Number.isFinite(size.height) ? Math.max(120, Math.round(size.height)) : 600,
    }
  }

  private writePlacement(
    windowKey: string,
    kind: DockWindowKind,
    dockSide: WindowDockSide,
    bounds?: WindowBounds,
    customHeight?: boolean,
  ): void {
    this.state.placements[windowKey] = {
      windowKey,
      kind,
      dockSide,
      ...(bounds ? { bounds: { ...bounds } } : {}),
      ...(customHeight ? { customHeight: true } : {}),
      updatedAt: Date.now(),
    }
  }

  private sanitizeMinHeight(minHeight?: number): number {
    return typeof minHeight === 'number' && Number.isFinite(minHeight)
      ? Math.max(120, Math.round(minHeight))
      : 120
  }

  private isAutoMatchingAnchorHeight(entry: ManagedDockWindow): boolean {
    if (entry.dockSide === 'none') return false
    return (
      entry.matchAnchorHeightWhenDocked ||
      (entry.matchAnchorHeightUntilCustom && !entry.customHeight)
    )
  }

  private computeMatchedAnchorHeight(input: {
    anchorBounds: WindowBounds
    workArea: WindowBounds
    childInsets: WindowFrameInsets
    minHeight: number
    hardLock: boolean
  }): number {
    const insetTop = Math.max(0, Math.round(input.childInsets.top ?? 0))
    const insetBottom = Math.max(0, Math.round(input.childInsets.bottom ?? 0))
    const maxWorkAreaOuterHeight =
      Math.max(1, Math.round(input.workArea.height)) + insetTop + insetBottom
    if (
      this.isWindowMaximized(this.anchorWindow) ||
      this.isWindowFullScreen(this.anchorWindow)
    ) {
      return Math.max(input.minHeight, maxWorkAreaOuterHeight)
    }
    if (input.hardLock) {
      return input.anchorBounds.height
    }
    return Math.max(input.minHeight, Math.round(input.anchorBounds.height))
  }

  private resolveClampedMatchedHeight(
    entry: ManagedDockWindow,
    anchorBounds: WindowBounds,
  ): number {
    const workArea = this.getWorkAreaForBounds(anchorBounds)
    const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
    const hiddenNativeFallback = anchor.fromNative ? anchor.insets : null
    const childInsets = this.resolveDockInsetsWithSource(entry.win, hiddenNativeFallback).insets
    const rawTargetHeight = this.computeMatchedAnchorHeight({
      anchorBounds,
      workArea,
      childInsets,
      minHeight: entry.minHeight,
      hardLock: false,
    })
    const insetTop = Math.max(0, Math.round(childInsets.top ?? 0))
    const insetBottom = Math.max(0, Math.round(childInsets.bottom ?? 0))
    const maxOuterHeight = Math.max(1, Math.round(workArea.height)) + insetTop + insetBottom
    return Math.min(maxOuterHeight, Math.max(120, Math.round(rawTargetHeight)))
  }

  private updateCustomHeightAfterUserResize(
    entry: ManagedDockWindow,
    startBounds: WindowBounds | null,
    currentBounds: WindowBounds,
  ): void {
    if (!entry.matchAnchorHeightUntilCustom) return
    const baseHeight =
      startBounds?.height ?? entry.lastSyncedSize?.height ?? currentBounds.height
    const heightDelta = Math.abs(currentBounds.height - baseHeight)
    if (heightDelta <= HEIGHT_CHANGE_TOLERANCE_PX) {
      return
    }
    if (entry.dockSide !== 'none') {
      const anchorBounds = this.getAnchorBounds()
      if (
        anchorBounds &&
        !this.isWindowMinimized(this.anchorWindow) &&
        !this.isWindowFullScreen(this.anchorWindow)
      ) {
        const clampedMatchedHeight = this.resolveClampedMatchedHeight(entry, anchorBounds)
        if (Math.abs(currentBounds.height - clampedMatchedHeight) <= HEIGHT_RESNAP_THRESHOLD_PX) {
          entry.customHeight = false
          return
        }
      }
    }
    entry.customHeight = true
  }

  private snapshotLogicalBounds(entry: ManagedDockWindow): WindowBounds {
    const b = entry.win.getBounds()
    let height = entry.desiredSize.height
    if (this.isAutoMatchingAnchorHeight(entry)) {
      const anchorBounds = this.getAnchorBounds()
      if (anchorBounds && !this.isWindowMinimized(this.anchorWindow)) {
        height = entry.matchAnchorHeightWhenDocked
          ? anchorBounds.height
          : this.resolveClampedMatchedHeight(entry, anchorBounds)
      }
    }
    return {
      x: b.x,
      y: b.y,
      width: entry.desiredSize.width,
      height,
    }
  }

  isSyncingBounds(): boolean {
    return this.isSyncing
  }

  isWindowDragging(windowKey: string): boolean {
    const entry = this.managedWindows.get(windowKey)
    if (!entry) return false
    return entry.isUserDragging || entry.isDragActive()
  }

  getWindowDesiredSize(windowKey: string): { width: number; height: number } | null {
    const entry = this.managedWindows.get(windowKey)
    if (!entry) return null
    return { ...entry.desiredSize }
  }

  isMatchingSyncedSize(windowKey: string): boolean {
    const entry = this.managedWindows.get(windowKey)
    if (!entry || entry.win.isDestroyed() || !entry.lastObservedBoundsAfterSync) {
      return false
    }
    const b = entry.win.getBounds()
    return (
      b.width === entry.lastObservedBoundsAfterSync.width &&
      b.height === entry.lastObservedBoundsAfterSync.height
    )
  }

  syncWindowSize(windowKey: string, size: { width?: number; height?: number }): void {
    const entry = this.managedWindows.get(windowKey)
    if (!entry) return
    if (!entry.isDragActive()) {
      if (entry.isUserDragging && entry.hasPendingMove()) {
        entry.flushPendingSettle()
      } else {
        entry.clearPendingSettle()
      }
    }
    let changed = false
    if (typeof size.width === 'number' && Number.isFinite(size.width)) {
      const nextW = Math.max(120, Math.round(size.width))
      if (nextW !== entry.desiredSize.width) {
        entry.desiredSize.width = nextW
        changed = true
      }
    }
    if (typeof size.height === 'number' && Number.isFinite(size.height)) {
      const nextH = Math.max(120, Math.round(size.height))
      if (nextH !== entry.desiredSize.height) {
        entry.desiredSize.height = nextH
        changed = true
      }
    }
    if (changed) {
      entry.lastSyncedBounds = null
      entry.lastObservedBoundsAfterSync = null
      entry.lastSyncedSize = null
      entry.lastObservedSizeAfterSync = null
    }
    if (!entry.isDragActive() && !entry.win.isDestroyed()) {
      entry.lastKnownBounds = entry.win.getBounds()
    }
  }

  /**
   * Executes a caller-driven programmatic bounds adjustment (e.g. width-only auto-fit)
   * without triggering user-resize tracking or polluting `desiredSize.height` / `customHeight`
   * from Windows fractional-DPI rounding drift.
   */
  runProgrammaticBoundsUpdate(
    windowKey: string,
    fn: () => void,
    updatedSize?: { width?: number; height?: number },
  ): void {
    const entry = this.managedWindows.get(windowKey)
    if (!entry) {
      fn()
      return
    }
    entry.programmaticUpdateDepth += 1
    try {
      fn()
    } finally {
      entry.programmaticUpdateDepth = Math.max(0, entry.programmaticUpdateDepth - 1)
    }
    if (!entry.isDragActive()) {
      if (entry.isUserDragging && entry.hasPendingMove()) {
        entry.flushPendingSettle()
      } else {
        entry.clearPendingSettle()
      }
    }
    if (typeof updatedSize?.width === 'number' && Number.isFinite(updatedSize.width)) {
      entry.desiredSize.width = Math.max(120, Math.round(updatedSize.width))
    }
    if (typeof updatedSize?.height === 'number' && Number.isFinite(updatedSize.height)) {
      entry.desiredSize.height = Math.max(120, Math.round(updatedSize.height))
    }
    entry.lastSyncedBounds = null
    entry.lastAnchorBoundsAfterSync = null
    entry.lastSyncedSize = null
    entry.lastObservedSizeAfterSync = null
    if (!entry.win.isDestroyed()) {
      const observed = entry.win.getBounds()
      entry.lastObservedBoundsAfterSync = observed
      if (!entry.isDragActive()) {
        entry.lastKnownBounds = { ...observed }
      }
    }
  }

  resolveInitialBounds(options: {
    windowKey: string
    kind: DockWindowKind
    defaultSize: { width: number; height: number }
    preferredDockSide?: WindowDockSide
    matchAnchorHeightWhenDocked?: boolean
    matchAnchorHeightUntilCustom?: boolean
    minHeight?: number
    autoFlipSideWhenBlocked?: boolean
  }): { bounds: WindowBounds; dockSide: WindowDockSide } {
    const saved = this.state.placements[options.windowKey]
    const fallbackDefaultMode = this.isAutoSnapEnabled()
      ? this.getDefaultModeForKind(options.kind)
      : 'none'
    let dockSide: WindowDockSide = options.preferredDockSide ?? saved?.dockSide ?? fallbackDefaultMode
    const size = saved?.bounds
      ? { width: saved.bounds.width, height: saved.bounds.height }
      : options.defaultSize

    const anchorMinimized = this.isWindowMinimized(this.anchorWindow)
    const anchorBounds = anchorMinimized ? null : this.getAnchorBounds()
    if (dockSide !== 'none' && anchorBounds) {
      const workArea = this.getWorkAreaForBounds(anchorBounds)
      const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
      const anchorInsets = anchor.insets
      const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
      const existingWin = this.managedWindows.get(options.windowKey)?.win ?? null
      const childInsets: WindowFrameInsets =
        existingWin && !existingWin.isDestroyed()
          ? this.resolveDockInsetsWithSource(existingWin, hiddenNativeFallback).insets
          : this.isWindowMaximized(this.anchorWindow) || this.isWindowFullScreen(this.anchorWindow)
            ? { left: 0, right: 0, top: 0, bottom: 0 }
            : anchorInsets
      if (options.autoFlipSideWhenBlocked && !options.preferredDockSide) {
        dockSide = resolveEdgeSafeDockSide({
          anchorBounds,
          childWidth: size.width,
          dockSide,
          workArea,
          anchorInsets,
          childInsets,
          severeCrushOnly: false,
        })
      }
      if (dockSide !== 'none') {
        const stackOffsetPx = this.computeStackOffset(
          dockSide,
          options.windowKey,
          hiddenNativeFallback,
        )
        const overlapPx =
          dockSide === 'right'
            ? anchorInsets.right + childInsets.left
            : anchorInsets.left + childInsets.right
        const minHeight = this.sanitizeMinHeight(options.minHeight)
        const shouldAutoMatchHeight =
          Boolean(options.matchAnchorHeightWhenDocked) ||
          (Boolean(options.matchAnchorHeightUntilCustom) &&
            saved?.customHeight !== true &&
            Number.isFinite(anchorBounds.height) &&
            anchorBounds.height > 0)
        const resolvedHeight = shouldAutoMatchHeight
          ? this.computeMatchedAnchorHeight({
              anchorBounds,
              workArea,
              childInsets,
              minHeight,
              hardLock: Boolean(options.matchAnchorHeightWhenDocked),
            })
          : size.height
        const resolvedSize = { width: size.width, height: resolvedHeight }
        const resolvedBounds = computeDockedWindowBounds({
          anchorBounds,
          childSize: resolvedSize,
          dockSide,
          stackOffsetPx,
          workArea,
          overlapPx,
          workAreaInset: childInsets,
        })
        this.emitDockBoundsResolved({
          windowKey: options.windowKey,
          kind: options.kind,
          resolutionPath: 'docked',
          savedDockSide: saved?.dockSide ?? null,
          savedBounds: saved?.bounds ?? null,
          preferredDockSide: options.preferredDockSide ?? null,
          fallbackDefaultMode,
          resolvedDockSide: dockSide,
          resolvedBounds,
          anchorBounds,
          workArea,
        })
        return {
          bounds: resolvedBounds,
          dockSide,
        }
      }
    }

    if (saved?.bounds) {
      const workArea = this.getWorkAreaForBounds(saved.bounds)
      const resolvedBounds = clampWindowBoundsToWorkArea(saved.bounds, workArea, {
        width: Math.min(200, size.width),
        height: Math.min(160, size.height),
      })
      this.emitDockBoundsResolved({
        windowKey: options.windowKey,
        kind: options.kind,
        resolutionPath: 'saved-bounds',
        savedDockSide: saved.dockSide,
        savedBounds: saved.bounds,
        preferredDockSide: options.preferredDockSide ?? null,
        fallbackDefaultMode,
        resolvedDockSide: dockSide,
        resolvedBounds,
        anchorBounds,
        workArea,
      })
      return {
        bounds: resolvedBounds,
        dockSide,
      }
    }

    const workArea = this.getWorkAreaForBounds(anchorBounds)
    const centered: WindowBounds = anchorBounds
      ? {
          x: anchorBounds.x + Math.round((anchorBounds.width - size.width) / 2),
          y: anchorBounds.y + Math.round((anchorBounds.height - size.height) / 2),
          width: size.width,
          height: size.height,
        }
      : {
          x: workArea.x + Math.round((workArea.width - size.width) / 2),
          y: workArea.y + Math.round((workArea.height - size.height) / 2),
          width: size.width,
          height: size.height,
        }
    const resolvedBounds = clampWindowBoundsToWorkArea(centered, workArea, {
      width: Math.min(200, size.width),
      height: Math.min(160, size.height),
    })
    this.emitDockBoundsResolved({
      windowKey: options.windowKey,
      kind: options.kind,
      resolutionPath: 'centered',
      savedDockSide: saved?.dockSide ?? null,
      savedBounds: saved?.bounds ?? null,
      preferredDockSide: options.preferredDockSide ?? null,
      fallbackDefaultMode,
      resolvedDockSide: dockSide,
      resolvedBounds,
      anchorBounds,
      workArea,
    })
    return {
      bounds: resolvedBounds,
      dockSide,
    }
  }

  private isWindowMinimized(win: BaseWindow | null): boolean {
    return Boolean(
      win && !win.isDestroyed() && typeof win.isMinimized === 'function' && win.isMinimized(),
    )
  }

  private isWindowFullScreen(win: BaseWindow | null): boolean {
    return Boolean(
      win && !win.isDestroyed() && typeof win.isFullScreen === 'function' && win.isFullScreen(),
    )
  }

  private isWindowMaximized(win: BaseWindow | null): boolean {
    return Boolean(
      win && !win.isDestroyed() && typeof win.isMaximized === 'function' && win.isMaximized(),
    )
  }

  private isWindowAlwaysOnTop(win: BaseWindow | null): boolean {
    return Boolean(
      win && !win.isDestroyed() && typeof win.isAlwaysOnTop === 'function' && win.isAlwaysOnTop(),
    )
  }

  private isAlwaysOnTopMatched(anchor: BaseWindow | null, child: BaseWindow | null): boolean {
    return this.isWindowAlwaysOnTop(anchor) === this.isWindowAlwaysOnTop(child)
  }

  private invalidateEntrySyncCache(entry: ManagedDockWindow): void {
    entry.lastSyncedBounds = null
    entry.lastObservedBoundsAfterSync = null
    entry.lastAnchorBoundsAfterSync = null
    entry.lastSyncedSize = null
    entry.lastObservedSizeAfterSync = null
  }

  private updateModePlacementPreserveNonPersisted(
    entry: ManagedDockWindow,
    dockSide: WindowDockSide,
  ): void {
    const allowPersist = !entry.shouldPersistPlacement || entry.shouldPersistPlacement()
    if (allowPersist) {
      this.writePlacement(
        entry.windowKey,
        entry.kind,
        dockSide,
        this.snapshotLogicalBounds(entry),
        entry.customHeight,
      )
      return
    }
    const existing = this.state.placements[entry.windowKey]
    this.writePlacement(
      entry.windowKey,
      entry.kind,
      dockSide,
      existing?.bounds,
      existing?.customHeight,
    )
  }

  private isWindowAttachEligible(win: BaseWindow | null): boolean {
    if (!win || win.isDestroyed()) return false
    if (typeof win.isVisible === 'function' && !win.isVisible()) return false
    if (typeof win.isMinimized === 'function' && win.isMinimized()) return false
    if (typeof win.isMaximized === 'function' && win.isMaximized()) return false
    if (typeof win.isFullScreen === 'function' && win.isFullScreen()) return false
    return true
  }

  private isWindowFocusedOrUnknown(win: BaseWindow | null): boolean {
    if (!win || win.isDestroyed()) return false
    if (typeof win.isFocused !== 'function') return true
    return win.isFocused()
  }

  private attachEntryChildWindow(entry: ManagedDockWindow, anchorBounds: WindowBounds): void {
    if (!this.supportsNativeChildDock) return
    if (
      entry.dockSide === 'none' ||
      entry.suppressNativeAttach ||
      !this.isWindowAttachEligible(this.anchorWindow) ||
      !this.isWindowFocusedOrUnknown(this.anchorWindow) ||
      !this.isWindowAttachEligible(entry.win) ||
      !this.isAlwaysOnTopMatched(this.anchorWindow, entry.win)
    ) {
      this.detachEntryChildWindow(entry)
      return
    }
    if (
      entry.isMacChildAttached &&
      this.nativeIsChildWindowAttached(this.anchorWindow!, entry.win)
    ) {
      entry.lastAnchorBoundsAfterSync = { ...anchorBounds }
      return
    }
    if (this.nativeAttachChildWindow(this.anchorWindow!, entry.win)) {
      entry.isMacChildAttached = true
      entry.lastAnchorBoundsAfterSync = { ...anchorBounds }
    }
  }

  private detachEntryChildWindow(entry: ManagedDockWindow): void {
    entry.lastAnchorBoundsAfterSync = null
    if (!entry.isMacChildAttached) return
    entry.isMacChildAttached = false
    if (!this.supportsNativeChildDock) return
    if (!entry.win.isDestroyed()) {
      this.nativeDetachChildWindow(this.anchorWindow, entry.win)
    }
  }

  private detachAllChildWindows(): void {
    for (const entry of this.managedWindows.values()) {
      this.detachEntryChildWindow(entry)
    }
  }

  setAnchorWindow(win: BaseWindow | null): void {
    if (this.anchorWindow === win) return
    this.detachAllChildWindows()
    if (this.anchorCleanup) {
      this.anchorCleanup()
      this.anchorCleanup = null
    }
    this.anchorWindow = win
    if (!win || win.isDestroyed()) return

    const syncFromAnchorActivity = (): void => {
      if (this.isSyncing || win.isMinimized()) return
      for (const entry of this.managedWindows.values()) {
        entry.suppressNativeAttach = false
        entry.flushPendingSettle()
      }
      this.syncAllDockedWindows()
    }
    const onAnchorMove = syncFromAnchorActivity
    const onAnchorResize = (): void => {
      if (this.isSyncing || win.isMinimized()) return
      this.syncAllDockedWindows()
    }
    const onAnchorFocus = (): void => {
      if (!this.supportsNativeChildDock) return
      syncFromAnchorActivity()
    }
    const onAnchorBlur = (): void => {
      if (!this.supportsNativeChildDock) return
      this.detachAllChildWindows()
    }
    const onMinimize = (): void => {
      this.detachAllChildWindows()
      this.runWithSyncGuard(() => {
        for (const entry of this.managedWindows.values()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          // Never minimize a hidden window (e.g. a closed ToolPanelWindow): on Windows,
          // calling minimize() on a hidden HWND marks it iconic so the subsequent anchor
          // restore() would call restore() and pop the closed window back open.
          if (!entry.win.isVisible() || entry.win.isMinimized()) continue
          entry.isHidden = false
          entry.win.minimize()
        }
      })
    }
    const onRestore = (): void => {
      this.runWithSyncGuard(() => {
        for (const entry of this.managedWindows.values()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          entry.lastSyncedBounds = null
          entry.lastObservedBoundsAfterSync = null
          entry.lastAnchorBoundsAfterSync = null
          entry.lastSyncedSize = null
          entry.lastObservedSizeAfterSync = null
          // Skip windows that were hidden (even if Win32 left WS_MINIMIZE set after hide())
          // or explicitly opt out of auto-showing with the anchor.
          if (entry.isHidden) continue
          if (entry.shouldAutoShowWithAnchor && !entry.shouldAutoShowWithAnchor()) continue
          if (entry.win.isMinimized()) {
            entry.win.restore()
          }
        }
      })
      this.syncAllDockedWindows()
    }
    const onShow = (): void => {
      const toShow: Array<{ entry: ManagedDockWindow; restoreMinimized: boolean }> = []
      for (const entry of this.getOrderedManagedWindows()) {
        if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
        if (!entry.hiddenWithAnchor) continue
        const restoreMinimized = entry.hiddenWithAnchorMinimized
        entry.hiddenWithAnchor = false
        entry.hiddenWithAnchorMinimized = false
        if (entry.shouldAutoShowWithAnchor && !entry.shouldAutoShowWithAnchor()) continue
        if (entry.win.isVisible()) continue
        if (!restoreMinimized) {
          this.prepareWindowForShow(entry.windowKey)
        }
        toShow.push({ entry, restoreMinimized })
      }
      this.runWithSyncGuard(() => {
        for (const { entry, restoreMinimized } of toShow) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          if (!entry.win.isVisible()) {
            entry.isHidden = false
            entry.win.showInactive()
            if (restoreMinimized) {
              entry.win.minimize()
            }
          }
        }
      })
      this.syncAllDockedWindows()
    }
    const onHide = (): void => {
      this.detachAllChildWindows()
      this.runWithSyncGuard(() => {
        for (const entry of this.managedWindows.values()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          if (entry.isHidden) continue
          const isMinimized =
            typeof entry.win.isMinimized === 'function' && entry.win.isMinimized()
          if (entry.win.isVisible() || isMinimized) {
            entry.hiddenWithAnchor = true
            entry.hiddenWithAnchorMinimized = isMinimized
            entry.isHidden = true
            entry.win.hide()
          }
        }
      })
    }
    const onEnterFullScreen = (): void => {
      this.detachAllChildWindows()
    }
    const onLeaveFullScreen = (): void => {
      for (const entry of this.managedWindows.values()) {
        this.invalidateEntrySyncCache(entry)
      }
      this.syncAllDockedWindows()
    }
    const onAlwaysOnTopChanged = (_e: unknown, isAlwaysOnTop: boolean): void => {
      this.syncAlwaysOnTop(isAlwaysOnTop)
    }
    const onClose = (): void => {
      this.detachAllChildWindows()
    }
    const onClosed = (): void => {
      this.detachAllChildWindows()
      if (this.anchorWindow === win) {
        this.setAnchorWindow(null)
      }
    }

    win.on('move', onAnchorMove)
    if (this.platform !== 'darwin') {
      win.on('moved', onAnchorMove)
    }
    win.on('resize', onAnchorResize)
    win.on('focus', onAnchorFocus)
    win.on('blur', onAnchorBlur)
    win.on('minimize', onMinimize)
    win.on('restore', onRestore)
    win.on('show', onShow)
    win.on('hide', onHide)
    win.on('enter-full-screen', onEnterFullScreen)
    win.on('leave-full-screen', onLeaveFullScreen)
    win.on('always-on-top-changed', onAlwaysOnTopChanged)
    win.on('close', onClose)
    win.on('closed', onClosed)

    this.anchorCleanup = () => {
      if (!win.isDestroyed()) {
        win.removeListener('move', onAnchorMove)
        if (this.platform !== 'darwin') {
          win.removeListener('moved', onAnchorMove)
        }
        win.removeListener('resize', onAnchorResize)
        win.removeListener('focus', onAnchorFocus)
        win.removeListener('blur', onAnchorBlur)
        win.removeListener('minimize', onMinimize)
        win.removeListener('restore', onRestore)
        win.removeListener('show', onShow)
        win.removeListener('hide', onHide)
        win.removeListener('enter-full-screen', onEnterFullScreen)
        win.removeListener('leave-full-screen', onLeaveFullScreen)
        win.removeListener('always-on-top-changed', onAlwaysOnTopChanged)
        win.removeListener('close', onClose)
        win.removeListener('closed', onClosed)
      }
    }
  }

  private runWithSyncGuard(fn: () => void): void {
    if (this.isSyncing) return
    this.isSyncing = true
    try {
      fn()
    } finally {
      this.isSyncing = false
    }
  }

  registerWindow(options: RegisteredDockWindowOptions): void {
    const existing = this.managedWindows.get(options.windowKey)
    if (existing) {
      existing.cleanup()
      this.managedWindows.delete(options.windowKey)
    }

    const saved = this.state.placements[options.windowKey]
    const fallbackDefaultMode = this.isAutoSnapEnabled()
      ? this.getDefaultModeForKind(options.kind)
      : 'none'
    const dockSide: WindowDockSide =
      options.defaultDockSide ?? saved?.dockSide ?? fallbackDefaultMode
    const initialDesiredSize = this.sanitizeDesiredSize(
      options.initialSize ?? options.win.getBounds(),
    )

    let settleTimer: NodeJS.Timeout | null = null
    let dragWatchTimer: NodeJS.Timeout | null = null
    let unregisterDragMonitor: (() => void) | null = null
    let win32InSizeMove = false
    const hookedWin32Messages: number[] = []
    let hasPendingMoveAfterDrag = false
    let hasPendingResizeAfterDrag = false
    let dragStartBounds: WindowBounds | null = null

    const isDragStillActive = (): boolean => {
      if (win32InSizeMove) return true
      if (this.platform === 'darwin' && this.isPrimaryMouseButtonPressed()) {
        return true
      }
      return false
    }

    const stopDragWatch = (): void => {
      if (dragWatchTimer) {
        clearTimeout(dragWatchTimer)
        dragWatchTimer = null
      }
      if (unregisterDragMonitor) {
        unregisterDragMonitor()
        unregisterDragMonitor = null
      }
    }

    const clearPendingTimersOnly = (): void => {
      if (settleTimer) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
      stopDragWatch()
    }

    const clearPendingSettle = (): void => {
      clearPendingTimersOnly()
      win32InSizeMove = false
      hasPendingMoveAfterDrag = false
      hasPendingResizeAfterDrag = false
      dragStartBounds = null
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        current.isUserDragging = false
      }
    }
    const flushPendingSettle = (): void => {
      if ((hasPendingMoveAfterDrag || hasPendingResizeAfterDrag) && !isDragStillActive()) {
        finalizePendingInteraction()
        return
      }
      clearPendingSettle()
    }
    const persistPlacement = (): void => {
      if (options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (!current) return
      if (current.shouldPersistPlacement && !current.shouldPersistPlacement()) {
        return
      }
      const bounds = options.win.getBounds()
      const persistedBounds =
        current.lastObservedBoundsAfterSync &&
        current.lastSyncedBounds &&
        boundsEqual(current.lastObservedBoundsAfterSync, bounds)
          ? { ...current.lastSyncedBounds }
          : this.snapshotLogicalBounds(current)
      this.writePlacement(
        options.windowKey,
        options.kind,
        current.dockSide,
        persistedBounds,
        current.customHeight,
      )
      this.scheduleSave()
    }

    const handleChildMoveEnd = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (!current) return

      const anchorBounds = this.getAnchorBounds()
      if (
        anchorBounds &&
        this.anchorWindow &&
        !this.anchorWindow.isMinimized() &&
        this.anchorWindow.isVisible()
      ) {
        const childBounds = options.win.getBounds()
        const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
        const anchorInsets = anchor.insets
        const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
        const childInsets = this.resolveDockInsetsWithSource(
          options.win,
          hiddenNativeFallback,
        ).insets
        const workArea = this.getWorkAreaForBounds(anchorBounds)
        const sameDisplay = this.isSameDisplayAsAnchor(anchorBounds, childBounds)
        const stackOffsets = this.getStackOffsetsBefore(current.windowKey, hiddenNativeFallback)
        const detected = detectSnapTarget({
          anchorBounds,
          childBounds,
          currentDockSide: current.dockSide,
          leftOverlapPx: anchorInsets.left + childInsets.right,
          rightOverlapPx: anchorInsets.right + childInsets.left,
          leftStackOffsetPx: stackOffsets.left,
          rightStackOffsetPx: stackOffsets.right,
          workArea,
          workAreaInset: childInsets,
          autoSnapEnabled: this.isAutoSnapEnabled(),
          sameDisplay,
        })
        if (detected !== current.dockSide) {
          current.dockSide = detected
          current.onDockSideChanged?.(detected)
          const allowPersist = !current.shouldPersistPlacement || current.shouldPersistPlacement()
          if (detected !== 'none') {
            this.syncAllDockedWindows()
            if (allowPersist) {
              if (this.state.placements[options.windowKey]?.dockSide !== detected) {
                this.writePlacement(
                  options.windowKey,
                  options.kind,
                  detected,
                  this.snapshotLogicalBounds(current),
                  current.customHeight,
                )
              }
              this.scheduleSave()
            }
          } else {
            this.detachEntryChildWindow(current)
            if (allowPersist) {
              this.writePlacement(
                options.windowKey,
                options.kind,
                detected,
                this.snapshotLogicalBounds(current),
                current.customHeight,
              )
              this.scheduleSave()
            }
          }
          this.emitChanged()
          return
        }
        if (current.dockSide !== 'none') {
          this.syncAllDockedWindows()
        }
      }

      persistPlacement()
    }

    const finalizePendingInteraction = (): void => {
      clearPendingTimersOnly()
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        current.isUserDragging = false
      }
      if (options.win.isDestroyed()) {
        hasPendingMoveAfterDrag = false
        hasPendingResizeAfterDrag = false
        dragStartBounds = null
        return
      }
      const startBounds = dragStartBounds
      dragStartBounds = null
      const shouldHandleResize = hasPendingResizeAfterDrag
      const shouldHandleMove = hasPendingMoveAfterDrag
      hasPendingResizeAfterDrag = false
      hasPendingMoveAfterDrag = false

      if (shouldHandleResize) {
        const currentBounds = options.win.getBounds()
        const anchorBounds = this.getAnchorBounds()
        const sameDisplay = anchorBounds
          ? this.isSameDisplayAsAnchor(anchorBounds, currentBounds)
          : true
        const preserveEdgeResize =
          !shouldHandleMove ||
          (sameDisplay &&
            (startBounds === null || isEdgeOrCornerResize(startBounds, currentBounds)))
        if (preserveEdgeResize) {
          if (current) {
            this.updateCustomHeightAfterUserResize(current, startBounds, currentBounds)
          }
          if (current && current.dockSide !== 'none') {
            this.syncAllDockedWindows()
          }
          if (current && !options.win.isDestroyed()) {
            current.lastKnownBounds = options.win.getBounds()
          }
          persistPlacement()
          return
        }
      }
      if (shouldHandleMove) {
        handleChildMoveEnd()
      }
      if (current && !options.win.isDestroyed()) {
        current.lastKnownBounds = options.win.getBounds()
      }
    }

    const startDragWatch = (): void => {
      if (this.platform !== 'darwin') return
      if (!unregisterDragMonitor) {
        unregisterDragMonitor = this.registerPrimaryMouseDragListener((isMouseUp) => {
          if (!isMouseUp || isDragStillActive()) return
          finalizePendingInteraction()
        })
      }
      if (dragWatchTimer) return
      const pollDragRelease = (): void => {
        dragWatchTimer = null
        if (options.win.isDestroyed()) {
          clearPendingSettle()
          return
        }
        if (isDragStillActive()) {
          dragWatchTimer = setTimeout(pollDragRelease, DRAG_RELEASE_POLL_MS)
          dragWatchTimer.unref?.()
          return
        }
        finalizePendingInteraction()
      }
      dragWatchTimer = setTimeout(pollDragRelease, DRAG_RELEASE_POLL_MS)
      dragWatchTimer.unref?.()
    }

    const scheduleOrDeferInteraction = (kind: 'move' | 'resize'): void => {
      const current = this.managedWindows.get(options.windowKey)
      if (kind === 'resize') {
        hasPendingResizeAfterDrag = true
      } else {
        hasPendingMoveAfterDrag = true
      }
      if (isDragStillActive()) {
        if (current) {
          current.isUserDragging = true
        }
        if (settleTimer) {
          clearTimeout(settleTimer)
          settleTimer = null
        }
        startDragWatch()
        return
      }
      if (current?.isUserDragging) {
        finalizePendingInteraction()
        return
      }
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        settleTimer = null
        finalizePendingInteraction()
      }, 120)
    }

    const onMove = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (current && current.programmaticUpdateDepth > 0) return
      if (current) {
        const childBounds = options.win.getBounds()
        if (
          current.lastObservedBoundsAfterSync &&
          boundsEqual(current.lastObservedBoundsAfterSync, childBounds)
        ) {
          return
        }
        if (
          current.isMacChildAttached &&
          current.lastObservedBoundsAfterSync &&
          current.lastAnchorBoundsAfterSync
        ) {
          const anchorBounds = this.getAnchorBounds()
          if (
            anchorBounds &&
            childBounds.width === current.lastObservedBoundsAfterSync.width &&
            childBounds.height === current.lastObservedBoundsAfterSync.height &&
            childBounds.x - current.lastObservedBoundsAfterSync.x ===
              anchorBounds.x - current.lastAnchorBoundsAfterSync.x &&
            childBounds.y - current.lastObservedBoundsAfterSync.y ===
              anchorBounds.y - current.lastAnchorBoundsAfterSync.y
          ) {
            current.lastObservedBoundsAfterSync = childBounds
            current.lastAnchorBoundsAfterSync = anchorBounds
            current.lastSyncedBounds = { ...childBounds }
            return
          }
        }
        if (!dragStartBounds) {
          dragStartBounds = current.lastObservedBoundsAfterSync
            ? { ...current.lastObservedBoundsAfterSync }
            : current.lastSyncedBounds
              ? { ...current.lastSyncedBounds }
              : current.lastKnownBounds
                ? { ...current.lastKnownBounds }
                : null
        }
        current.lastSyncedBounds = null
        current.lastObservedBoundsAfterSync = null
        current.lastAnchorBoundsAfterSync = null
        if (current.isMacChildAttached && isDragStillActive()) {
          this.detachEntryChildWindow(current)
        }
      }
      scheduleOrDeferInteraction('move')
    }

    const onResize = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      if (
        (typeof options.win.isMinimized === 'function' && options.win.isMinimized()) ||
        this.isWindowMaximized(options.win) ||
        this.isWindowFullScreen(options.win)
      ) {
        return
      }
      const current = this.managedWindows.get(options.windowKey)
      if (current && current.programmaticUpdateDepth > 0) return
      if (current) {
        const b = options.win.getBounds()
        if (
          current.lastObservedBoundsAfterSync &&
          b.width === current.lastObservedBoundsAfterSync.width &&
          b.height === current.lastObservedBoundsAfterSync.height
        ) {
          return
        }
        if (!dragStartBounds) {
          dragStartBounds = current.lastObservedBoundsAfterSync
            ? { ...current.lastObservedBoundsAfterSync }
            : current.lastSyncedBounds
              ? { ...current.lastSyncedBounds }
              : current.lastKnownBounds
                ? { ...current.lastKnownBounds }
                : null
        }
        current.desiredSize = this.sanitizeDesiredSize({ width: b.width, height: b.height })
        current.lastSyncedBounds = null
        current.lastObservedBoundsAfterSync = null
        current.lastAnchorBoundsAfterSync = null
        current.lastSyncedSize = null
        current.lastObservedSizeAfterSync = null
      }
      scheduleOrDeferInteraction('resize')
    }

    const onWin32Moved = (): void => {
      if (this.platform !== 'win32' || this.isSyncing || options.win.isDestroyed()) return
      if (!win32InSizeMove && !hasPendingMoveAfterDrag && !hasPendingResizeAfterDrag) return
      win32InSizeMove = false
      finalizePendingInteraction()
    }

    const onChildDetachTrigger = (): void => {
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        this.detachEntryChildWindow(current)
      }
    }

    const onChildFocus = (): void => {
      if (!this.supportsNativeChildDock) return
      const current = this.managedWindows.get(options.windowKey)
      if (current && current.dockSide !== 'none') {
        current.suppressNativeAttach = true
        this.detachEntryChildWindow(current)
      }
    }

    const onChildHideOrClose = (): void => {
      clearPendingSettle()
      onChildDetachTrigger()
    }

    const onChildHide = (): void => {
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        current.isHidden = true
      }
      onChildHideOrClose()
    }

    const onChildAttachRefresh = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        this.invalidateEntrySyncCache(current)
        if (current.dockSide !== 'none') {
          this.syncAllDockedWindows()
        }
      }
    }

    const onChildShowOrRestore = (): void => {
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        current.isHidden = false
        if (!this.isSyncing) {
          current.hiddenWithAnchor = false
          current.hiddenWithAnchorMinimized = false
        }
      }
      onChildAttachRefresh()
    }

    const onChildAlwaysOnTopChanged = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (!current) return
      if (!this.isAlwaysOnTopMatched(this.anchorWindow, options.win)) {
        this.detachEntryChildWindow(current)
        return
      }
      if (current.dockSide !== 'none') {
        this.syncAllDockedWindows()
      }
    }

    const onClosed = (): void => {
      clearPendingSettle()
      const current = this.managedWindows.get(options.windowKey)
      if (current && current.win === options.win) {
        current.cleanup()
        this.managedWindows.delete(options.windowKey)
        if (current.dockSide !== 'none') {
          this.syncAllDockedWindows()
        }
      }
    }

    options.win.on('move', onMove)
    if (this.platform === 'win32') {
      options.win.on('moved', onWin32Moved)
      if (typeof options.win.hookWindowMessage === 'function') {
        const tryHookWin32Message = (msg: number, cb: () => void): void => {
          try {
            options.win.hookWindowMessage(msg, cb)
            hookedWin32Messages.push(msg)
          } catch {
            // Ignore hook registration failures on unsupported window handles
          }
        }
        tryHookWin32Message(WM_ENTERSIZEMOVE, () => {
          win32InSizeMove = true
          if (!options.win.isDestroyed()) {
            dragStartBounds = options.win.getBounds()
          }
          if (settleTimer) {
            clearTimeout(settleTimer)
            settleTimer = null
          }
          const current = this.managedWindows.get(options.windowKey)
          if (current) {
            current.isUserDragging = true
          }
        })
        tryHookWin32Message(WM_EXITSIZEMOVE, () => {
          win32InSizeMove = false
          if (this.isSyncing || options.win.isDestroyed()) return
          if (settleTimer) clearTimeout(settleTimer)
          // Exit the Win32 modal move WndProc cleanly before issuing SetWindowPos / setBounds.
          settleTimer = setTimeout(() => {
            settleTimer = null
            if (this.isSyncing || options.win.isDestroyed()) return
            finalizePendingInteraction()
          }, 0)
        })
      }
    }
    options.win.on('resize', onResize)
    options.win.on('focus', onChildFocus)
    options.win.on('hide', onChildHide)
    options.win.on('minimize', onChildHideOrClose)
    options.win.on('maximize', onChildDetachTrigger)
    options.win.on('enter-full-screen', onChildDetachTrigger)
    options.win.on('close', onChildHideOrClose)
    options.win.on('show', onChildShowOrRestore)
    options.win.on('restore', onChildShowOrRestore)
    options.win.on('unmaximize', onChildAttachRefresh)
    options.win.on('leave-full-screen', onChildAttachRefresh)
    options.win.on('always-on-top-changed', onChildAlwaysOnTopChanged)
    options.win.on('closed', onClosed)

    const managed: ManagedDockWindow = {
      windowKey: options.windowKey,
      kind: options.kind,
      win: options.win,
      dockSide,
      desiredSize: initialDesiredSize,
      lastSyncedBounds: null,
      lastObservedBoundsAfterSync: null,
      lastAnchorBoundsAfterSync: null,
      lastSyncedSize: null,
      lastObservedSizeAfterSync: null,
      lastKnownBounds: options.win.isDestroyed() ? null : options.win.getBounds(),
      isMacChildAttached: false,
      suppressNativeAttach: false,
      isUserDragging: false,
      isHidden:
        !options.win.isDestroyed() &&
        typeof options.win.isVisible === 'function' &&
        !options.win.isVisible() &&
        !(typeof options.win.isMinimized === 'function' && options.win.isMinimized()),
      hiddenWithAnchor: false,
      hiddenWithAnchorMinimized: false,
      onDockSideChanged: options.onDockSideChanged,
      matchAnchorHeightWhenDocked: options.matchAnchorHeightWhenDocked === true,
      matchAnchorHeightUntilCustom: options.matchAnchorHeightUntilCustom === true,
      minHeight: this.sanitizeMinHeight(options.minHeight),
      customHeight:
        options.matchAnchorHeightUntilCustom === true ? saved?.customHeight === true : false,
      programmaticUpdateDepth: 0,
      autoFlipSideWhenBlocked: options.autoFlipSideWhenBlocked === true,
      shouldAutoShowWithAnchor: options.shouldAutoShowWithAnchor,
      shouldPersistPlacement: options.shouldPersistPlacement,
      clearPendingSettle,
      flushPendingSettle,
      isDragActive: isDragStillActive,
      hasPendingMove: () => hasPendingMoveAfterDrag,
      cleanup: () => {
        clearPendingSettle()
        this.detachEntryChildWindow(managed)
        if (!options.win.isDestroyed()) {
          options.win.removeListener('move', onMove)
          if (this.platform === 'win32') {
            options.win.removeListener('moved', onWin32Moved)
            if (typeof options.win.unhookWindowMessage === 'function') {
              for (const msg of hookedWin32Messages) {
                try {
                  options.win.unhookWindowMessage(msg)
                } catch {
                  // Ignore hook teardown failures
                }
              }
            }
            hookedWin32Messages.length = 0
          }
          options.win.removeListener('resize', onResize)
          options.win.removeListener('focus', onChildFocus)
          options.win.removeListener('hide', onChildHide)
          options.win.removeListener('minimize', onChildHideOrClose)
          options.win.removeListener('maximize', onChildDetachTrigger)
          options.win.removeListener('enter-full-screen', onChildDetachTrigger)
          options.win.removeListener('close', onChildHideOrClose)
          options.win.removeListener('show', onChildShowOrRestore)
          options.win.removeListener('restore', onChildShowOrRestore)
          options.win.removeListener('unmaximize', onChildAttachRefresh)
          options.win.removeListener('leave-full-screen', onChildAttachRefresh)
          options.win.removeListener('always-on-top-changed', onChildAlwaysOnTopChanged)
          options.win.removeListener('closed', onClosed)
        }
      },
    }

    this.managedWindows.set(options.windowKey, managed)

    if (this.anchorWindow && !this.anchorWindow.isDestroyed()) {
      const anchorOnTop = this.anchorWindow.isAlwaysOnTop()
      if (anchorOnTop && !options.win.isDestroyed()) {
        options.win.setAlwaysOnTop(true, 'floating')
      }
    }

    if (dockSide !== 'none') {
      this.syncAllDockedWindows()
    }
    if (isDiagnosticsSinkEnabled(this.diagnosticsSink)) {
      const current = this.managedWindows.get(options.windowKey)
      emitDiagnosticsIfEnabled(this.diagnosticsSink, {
        category: 'viewport',
        event: 'dock-window-registered',
        data: {
          windowKey: options.windowKey,
          kind: options.kind,
          initialDockSide: dockSide,
          finalDockSide: current?.dockSide ?? dockSide,
          initialSize: { ...initialDesiredSize },
          autoSnapEnabled: this.isAutoSnapEnabled(),
          matchAnchorHeightWhenDocked: options.matchAnchorHeightWhenDocked === true,
          anchorBounds: this.getAnchorBounds() ?? null,
          isVisible:
            !options.win.isDestroyed() && typeof options.win.isVisible === 'function'
              ? options.win.isVisible()
              : null,
          actualBounds:
            !options.win.isDestroyed() && typeof options.win.getBounds === 'function'
              ? options.win.getBounds()
              : null,
        },
      })
    }
    persistPlacement()
  }

  unregisterWindow(windowKey: string): void {
    const existing = this.managedWindows.get(windowKey)
    if (!existing) return
    const wasDocked = existing.dockSide !== 'none'
    existing.cleanup()
    this.managedWindows.delete(windowKey)
    if (wasDocked) {
      this.syncAllDockedWindows()
    }
  }

  removePlacement(windowKey: string): void {
    const hadManaged = this.managedWindows.has(windowKey)
    const hadPlacement = Object.prototype.hasOwnProperty.call(this.state.placements, windowKey)
    if (hadManaged) {
      this.unregisterWindow(windowKey)
    }
    if (hadPlacement) {
      delete this.state.placements[windowKey]
      this.saveStateNow()
      this.emitChanged()
    }
  }

  private applyEntryDockSideUpdate(entry: ManagedDockWindow, dockSide: WindowDockSide): void {
    entry.clearPendingSettle()
    entry.dockSide = dockSide
    if (dockSide === 'none') {
      entry.hiddenWithAnchor = false
      entry.hiddenWithAnchorMinimized = false
    }
    entry.lastSyncedBounds = null
    entry.lastObservedBoundsAfterSync = null
    entry.lastAnchorBoundsAfterSync = null
    this.detachEntryChildWindow(entry)
    entry.onDockSideChanged?.(dockSide)
  }

  setWindowDockSide(windowKey: string, dockSide: WindowDockSide): DockState {
    const managed = this.managedWindows.get(windowKey)
    let shouldPersist = true
    if (managed) {
      this.applyEntryDockSideUpdate(managed, dockSide)
      shouldPersist = !managed.shouldPersistPlacement || managed.shouldPersistPlacement()
      if (shouldPersist && !managed.win.isDestroyed()) {
        this.writePlacement(
          windowKey,
          managed.kind,
          dockSide,
          this.snapshotLogicalBounds(managed),
          managed.customHeight,
        )
      }
    } else if (this.state.placements[windowKey]) {
      const existing = this.state.placements[windowKey]
      this.writePlacement(
        windowKey,
        existing.kind,
        dockSide,
        existing.bounds,
        existing.customHeight,
      )
    }

    if (dockSide !== 'none') {
      this.syncAllDockedWindows()
    }
    if (shouldPersist) {
      this.saveStateNow()
    }
    this.emitChanged()
    return this.getState()
  }

  setToolPanelMode(dockSide: WindowDockSide): DockState {
    this.state.toolPanelMode = dockSide
    for (const entry of this.managedWindows.values()) {
      if (entry.kind === 'toolPanel') {
        this.applyEntryDockSideUpdate(entry, dockSide)
        if (!entry.win.isDestroyed()) {
          this.updateModePlacementPreserveNonPersisted(entry, dockSide)
        }
      }
    }
    this.syncAllDockedWindows()
    this.saveStateNow()
    this.emitChanged()
    return this.getState()
  }

  setExtensionPopupMode(dockSide: WindowDockSide): DockState {
    this.state.tarouPopupMode = dockSide
    for (const entry of this.managedWindows.values()) {
      if (entry.kind === 'tarouPopup' || entry.kind === 'extensionPopup') {
        this.applyEntryDockSideUpdate(entry, dockSide)
        if (!entry.win.isDestroyed()) {
          this.updateModePlacementPreserveNonPersisted(entry, dockSide)
        }
      }
    }
    this.syncAllDockedWindows()
    this.saveStateNow()
    this.emitChanged()
    return this.getState()
  }

  /** @deprecated use setExtensionPopupMode */
  setTarouPopupMode(dockSide: WindowDockSide): DockState {
    return this.setExtensionPopupMode(dockSide)
  }

  setCompanionMode(dockSide: WindowDockSide): DockState {
    this.state.companionMode = dockSide
    for (const entry of this.managedWindows.values()) {
      if (entry.kind === 'companion') {
        this.applyEntryDockSideUpdate(entry, dockSide)
        if (!entry.win.isDestroyed()) {
          this.updateModePlacementPreserveNonPersisted(entry, dockSide)
        }
      }
    }
    this.syncAllDockedWindows()
    this.saveStateNow()
    this.emitChanged()
    return this.getState()
  }

  setProfileWindowMode(dockSide: WindowDockSide, profileWindowKey?: string): DockState {
    if (!profileWindowKey) {
      this.state.profileWindowMode = dockSide
    }
    let matchedOpenWindow = false
    for (const entry of this.managedWindows.values()) {
      if (entry.kind !== 'profileWindow') continue
      if (profileWindowKey && entry.windowKey !== profileWindowKey) continue
      matchedOpenWindow = true
      this.applyEntryDockSideUpdate(entry, dockSide)
      if (!entry.win.isDestroyed()) {
        this.updateModePlacementPreserveNonPersisted(entry, dockSide)
      }
    }
    if (profileWindowKey && !matchedOpenWindow) {
      const existing = this.state.placements[profileWindowKey]
      this.writePlacement(
        profileWindowKey,
        'profileWindow',
        dockSide,
        existing?.bounds,
        existing?.customHeight,
      )
    }
    this.syncAllDockedWindows()
    this.saveStateNow()
    this.emitChanged()
    return this.getState()
  }

  setModes(modes: {
    toolPanelMode?: WindowDockSide
    tarouPopupMode?: WindowDockSide
    profileWindowMode?: WindowDockSide
    companionMode?: WindowDockSide
  }): DockState {
    if (isValidDockSide(modes.toolPanelMode)) {
      this.setToolPanelMode(modes.toolPanelMode)
    }
    if (isValidDockSide(modes.tarouPopupMode)) {
      this.setExtensionPopupMode(modes.tarouPopupMode)
    }
    if (isValidDockSide(modes.profileWindowMode)) {
      this.setProfileWindowMode(modes.profileWindowMode)
    }
    if (isValidDockSide(modes.companionMode)) {
      this.setCompanionMode(modes.companionMode)
    }
    return this.getState()
  }

  resetDefaults(options?: { clearPlacements?: boolean }): DockState {
    if (options?.clearPlacements) {
      this.state.placements = {}
      for (const entry of this.managedWindows.values()) {
        entry.customHeight = false
      }
    }
    this.setToolPanelMode(DEFAULT_DOCK_STATE.toolPanelMode)
    this.setExtensionPopupMode(DEFAULT_DOCK_STATE.tarouPopupMode)
    this.setProfileWindowMode(DEFAULT_DOCK_STATE.profileWindowMode)
    this.setCompanionMode(DEFAULT_DOCK_STATE.companionMode)
    // Reset is an explicit user action: bypass any quarantine freeze.
    this.saveStateNow(true)
    return this.getState()
  }

  private applyResolvedSideChange(
    entry: ManagedDockWindow,
    nextSide: WindowDockSide,
  ): boolean {
    if (nextSide === entry.dockSide) return false
    if (entry.kind === 'toolPanel') {
      this.state.toolPanelMode = nextSide
    }
    this.applyEntryDockSideUpdate(entry, nextSide)
    return true
  }

  /**
   * Positions a docked child window (and flips its dock side if the anchor is pressed
   * against the monitor edge) BEFORE calling show(), preventing a stale-position flash
   * or overlapping the anchor window.
   */
  prepareWindowForShow(windowKey: string): void {
    const entry = this.managedWindows.get(windowKey)
    if (!entry || entry.dockSide === 'none' || entry.win.isDestroyed()) return
    if (this.isWindowMinimized(this.anchorWindow)) return
    const anchorBounds = this.getAnchorBounds()
    if (!anchorBounds) return

    const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
    const anchorInsets = anchor.insets
    const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
    const workArea = this.getWorkAreaForBounds(anchorBounds)
    let sideChanged = false
    const initialDockSide = entry.dockSide

    this.runWithSyncGuard(() => {
      const currentBounds = entry.win.getBounds()
      const childInsets = this.resolveDockInsetsWithSource(entry.win, hiddenNativeFallback).insets
      let side = entry.dockSide
      if (entry.autoFlipSideWhenBlocked) {
        const resolvedSide = resolveEdgeSafeDockSide({
          anchorBounds,
          childWidth: entry.desiredSize.width,
          dockSide: side,
          workArea,
          anchorInsets,
          childInsets,
          severeCrushOnly: false,
        })
        if (this.applyResolvedSideChange(entry, resolvedSide)) {
          side = resolvedSide
          sideChanged = true
        }
      }
      if (side !== 'left' && side !== 'right') return
      const overlapPx =
        side === 'right'
          ? anchorInsets.right + childInsets.left
          : anchorInsets.left + childInsets.right
      const stackOffsetPx = this.computeStackOffset(side, entry.windowKey, hiddenNativeFallback)
      const autoMatchHeight = this.isAutoMatchingAnchorHeight(entry)
      const targetHeight = autoMatchHeight
        ? this.computeMatchedAnchorHeight({
            anchorBounds,
            workArea,
            childInsets,
            minHeight: entry.minHeight,
            hardLock: entry.matchAnchorHeightWhenDocked,
          })
        : entry.desiredSize.height
      const target = computeDockedWindowBounds({
        anchorBounds,
        childSize: {
          width: entry.desiredSize.width,
          height: targetHeight,
        },
        dockSide: side,
        stackOffsetPx,
        workArea,
        overlapPx,
        workAreaInset: childInsets,
      })
      if (entry.matchAnchorHeightUntilCustom && !entry.customHeight) {
        entry.desiredSize.height = target.height
      }

      const matchesLastSynced =
        boundsEqual(entry.lastSyncedBounds, target) &&
        entry.lastObservedBoundsAfterSync !== null &&
        boundsEqual(currentBounds, entry.lastObservedBoundsAfterSync)
      const didApply = !boundsEqual(currentBounds, target) && !matchesLastSynced
      if (didApply) {
        this.applyDockedWindowBounds(entry, currentBounds, target)
      }
      entry.lastSyncedBounds = { ...target }
      const observedBounds = entry.win.getBounds()
      entry.lastObservedBoundsAfterSync = observedBounds
      entry.lastKnownBounds = { ...observedBounds }
      entry.lastAnchorBoundsAfterSync = { ...anchorBounds }
      entry.lastSyncedSize = { width: target.width, height: target.height }
      entry.lastObservedSizeAfterSync = {
        width: observedBounds.width,
        height: observedBounds.height,
      }
      if (!entry.shouldPersistPlacement || entry.shouldPersistPlacement()) {
        this.writePlacement(entry.windowKey, entry.kind, side, target, entry.customHeight)
      }
      if (isDiagnosticsSinkEnabled(this.diagnosticsSink)) {
        emitDiagnosticsIfEnabled(this.diagnosticsSink, {
          category: 'viewport',
          event: 'dock-bounds-prepared',
          data: {
            windowKey: entry.windowKey,
            kind: entry.kind,
            initialDockSide,
            resolvedDockSide: side,
            sideChanged,
            boundsChanged: didApply,
            isVisible:
              !entry.win.isDestroyed() && typeof entry.win.isVisible === 'function'
                ? entry.win.isVisible()
                : null,
            beforeBounds: { ...currentBounds },
            targetBounds: { ...target },
            actualBounds: { ...observedBounds },
            anchorBounds: { ...anchorBounds },
            workArea: { ...workArea },
          },
        })
      }
    })

    if (sideChanged) {
      this.scheduleSave()
      this.emitChanged()
    }
  }

  handleDisplayMetricsChanged(): void {
    if (this.anchorWindow) {
      frameInsetsCache.delete(this.anchorWindow)
    }
    for (const entry of this.managedWindows.values()) {
      frameInsetsCache.delete(entry.win)
      this.invalidateEntrySyncCache(entry)
    }
    this.syncAllDockedWindows()
  }

  syncAllDockedWindows(): void {
    if (
      this.isWindowFullScreen(this.anchorWindow) ||
      this.isWindowMinimized(this.anchorWindow)
    ) {
      this.detachAllChildWindows()
      return
    }
    const anchorBounds = this.getAnchorBounds()
    if (!anchorBounds) return
    const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
    const anchorInsets = anchor.insets
    const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
    const workArea = this.getWorkAreaForBounds(anchorBounds)
    let anySideChanged = false

    this.runWithSyncGuard(() => {
      const stackOffsets: Record<'left' | 'right', number> = { left: 0, right: 0 }
      const sideClamped: Record<'left' | 'right', boolean> = { left: false, right: false }
      const anchorAttachEligible = this.isWindowAttachEligible(this.anchorWindow)
      for (const entry of this.getOrderedManagedWindows()) {
        if (
          entry.dockSide === 'none' ||
          entry.win.isDestroyed() ||
          entry.win.isMinimized() ||
          this.isWindowMaximized(entry.win) ||
          this.isWindowFullScreen(entry.win) ||
          !entry.win.isVisible() ||
          entry.isUserDragging
        ) {
          this.detachEntryChildWindow(entry)
          continue
        }
        const currentBounds = entry.win.getBounds()
        const childInsets = this.resolveDockInsetsWithSource(entry.win, hiddenNativeFallback).insets
        let side: WindowDockSide = entry.dockSide
        if (entry.autoFlipSideWhenBlocked) {
          const resolvedSide = resolveEdgeSafeDockSide({
            anchorBounds,
            childWidth: entry.desiredSize.width,
            dockSide: side,
            workArea,
            anchorInsets,
            childInsets,
            severeCrushOnly: true,
          })
          if (this.applyResolvedSideChange(entry, resolvedSide)) {
            side = resolvedSide
            anySideChanged = true
          }
        }
        if (side !== 'left' && side !== 'right') {
          this.detachEntryChildWindow(entry)
          continue
        }
        const overlapPx =
          side === 'right'
            ? anchorInsets.right + childInsets.left
            : anchorInsets.left + childInsets.right
        const autoMatchHeight = this.isAutoMatchingAnchorHeight(entry)
        const targetHeight = autoMatchHeight
          ? this.computeMatchedAnchorHeight({
              anchorBounds,
              workArea,
              childInsets,
              minHeight: entry.minHeight,
              hardLock: entry.matchAnchorHeightWhenDocked,
            })
          : entry.desiredSize.height
        const { bounds: target, isClamped } = computeDockedWindowBoundsInternal({
          anchorBounds,
          childSize: {
            width: entry.desiredSize.width,
            height: targetHeight,
          },
          dockSide: side,
          stackOffsetPx: stackOffsets[side],
          workArea,
          overlapPx,
          workAreaInset: childInsets,
        })
        if (entry.matchAnchorHeightUntilCustom && !entry.customHeight) {
          entry.desiredSize.height = target.height
        }
        stackOffsets[side] += Math.max(0, target.width - childInsets.left - childInsets.right)
        if (isClamped) {
          sideClamped[side] = true
        }
        const shouldAttachChild =
          this.supportsNativeChildDock &&
          anchorAttachEligible &&
          this.isWindowFocusedOrUnknown(this.anchorWindow) &&
          !entry.suppressNativeAttach &&
          !sideClamped[side] &&
          this.isWindowAttachEligible(entry.win) &&
          this.isAlwaysOnTopMatched(this.anchorWindow, entry.win)

        if (!shouldAttachChild) {
          this.detachEntryChildWindow(entry)
        }

        const matchesLastSynced =
          boundsEqual(entry.lastSyncedBounds, target) &&
          entry.lastObservedBoundsAfterSync !== null &&
          boundsEqual(currentBounds, entry.lastObservedBoundsAfterSync)
        const didApply = !boundsEqual(currentBounds, target) && !matchesLastSynced
        if (didApply) {
          this.applyDockedWindowBounds(entry, currentBounds, target)
        }
        if (shouldAttachChild) {
          this.attachEntryChildWindow(entry, anchorBounds)
        }
        entry.lastSyncedBounds = { ...target }
        const observedBounds =
          didApply || !entry.lastObservedBoundsAfterSync ? entry.win.getBounds() : currentBounds
        entry.lastObservedBoundsAfterSync = observedBounds
        entry.lastKnownBounds = { ...observedBounds }
        entry.lastAnchorBoundsAfterSync = { ...anchorBounds }
        entry.lastSyncedSize = { width: target.width, height: target.height }
        entry.lastObservedSizeAfterSync = {
          width: observedBounds.width,
          height: observedBounds.height,
        }
        if (!entry.shouldPersistPlacement || entry.shouldPersistPlacement()) {
          this.writePlacement(entry.windowKey, entry.kind, side, target, entry.customHeight)
        }
      }
    })

    if (anySideChanged) {
      this.scheduleSave()
      this.emitChanged()
    }
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.runWithSyncGuard(() => {
      if (this.supportsNativeChildDock) {
        this.detachAllChildWindows()
      }
      for (const entry of this.managedWindows.values()) {
        if (entry.win.isDestroyed()) continue
        entry.win.setAlwaysOnTop(alwaysOnTop, 'floating')
      }
    })
    if (this.supportsNativeChildDock) {
      this.syncAllDockedWindows()
    }
  }

  dispose(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.saveStateNow()
    }
    this.detachAllChildWindows()
    if (this.anchorCleanup) {
      this.anchorCleanup()
      this.anchorCleanup = null
    }
    this.anchorWindow = null
    for (const entry of this.managedWindows.values()) {
      entry.cleanup()
    }
    this.managedWindows.clear()
  }
}
