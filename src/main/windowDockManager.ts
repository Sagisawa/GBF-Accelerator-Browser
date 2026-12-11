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
import { clampWindowBoundsToWorkArea } from './gameViewport'
import { moveWinWindowByDelta, queryWinWindowFrameInsets } from './winSnapHelper'

export const DEFAULT_DOCK_SNAP_THRESHOLD_PX = 24
export const DEFAULT_DOCK_DETACH_THRESHOLD_PX = 40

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
}

export interface RegisteredDockWindowOptions {
  windowKey: string
  kind: DockWindowKind
  win: BaseWindow
  initialSize?: { width: number; height: number }
  defaultDockSide?: WindowDockSide
  onDockSideChanged?: (dockSide: WindowDockSide) => void
  matchAnchorHeightWhenDocked?: boolean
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
  lastSyncedSize: { width: number; height: number } | null
  lastObservedSizeAfterSync: { width: number; height: number } | null
  onDockSideChanged?: (dockSide: WindowDockSide) => void
  matchAnchorHeightWhenDocked: boolean
  autoFlipSideWhenBlocked: boolean
  shouldAutoShowWithAnchor?: () => boolean
  shouldPersistPlacement?: () => boolean
  clearPendingSettle?: () => void
  cleanup: () => void
}

function boundsEqual(a: WindowBounds | null, b: WindowBounds): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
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
      const updatedAt =
        typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
          ? rec.updatedAt
          : undefined
      placements[key] = {
        windowKey: typeof rec.windowKey === 'string' && rec.windowKey ? rec.windowKey : key,
        kind: rec.kind,
        dockSide,
        ...(bounds ? { bounds } : {}),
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

export function computeDockedWindowBounds(input: ComputeDockedWindowBoundsInput): WindowBounds {
  const workAreaWidth = Math.max(1, Math.round(input.workArea.width))
  const workAreaHeight = Math.max(1, Math.round(input.workArea.height))
  const insetLeft = Math.max(0, Math.round(input.workAreaInset?.left ?? 0))
  const insetRight = Math.max(0, Math.round(input.workAreaInset?.right ?? 0))
  const insetTop = Math.max(0, Math.round(input.workAreaInset?.top ?? 0))
  const insetBottom = Math.max(0, Math.round(input.workAreaInset?.bottom ?? 0))
  const maxOuterWidth = workAreaWidth + insetLeft + insetRight
  const maxOuterHeight = workAreaHeight + insetTop + insetBottom
  const width = Math.min(maxOuterWidth, Math.max(120, Math.round(input.childSize.width)))
  const height = Math.min(maxOuterHeight, Math.max(120, Math.round(input.childSize.height)))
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

  return {
    x: Math.min(maxX, Math.max(minX, rawX)),
    y: Math.min(maxY, Math.max(minY, rawY)),
    width,
    height,
  }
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
  const snapThreshold = Math.max(0, input.snapThresholdPx ?? DEFAULT_DOCK_SNAP_THRESHOLD_PX)
  const detachThreshold = Math.max(
    snapThreshold,
    input.detachThresholdPx ?? DEFAULT_DOCK_DETACH_THRESHOLD_PX,
  )
  const leftOverlap = Math.max(0, Math.round(input.leftOverlapPx ?? 0))
  const rightOverlap = Math.max(0, Math.round(input.rightOverlapPx ?? 0))

  const overlapTop = Math.max(input.anchorBounds.y, input.childBounds.y)
  const overlapBottom = Math.min(
    input.anchorBounds.y + input.anchorBounds.height,
    input.childBounds.y + input.childBounds.height,
  )
  if (overlapBottom - overlapTop <= 0) {
    return 'none'
  }

  const leftGap = Math.abs(
    input.anchorBounds.x + leftOverlap - (input.childBounds.x + input.childBounds.width),
  )
  const rightGap = Math.abs(
    input.childBounds.x - (input.anchorBounds.x + input.anchorBounds.width - rightOverlap),
  )

  if (input.currentDockSide === 'left') {
    if (leftGap <= detachThreshold) return 'left'
    if (rightGap <= snapThreshold) return 'right'
    return 'none'
  }

  if (input.currentDockSide === 'right') {
    if (rightGap <= detachThreshold) return 'right'
    if (leftGap <= snapThreshold) return 'left'
    return 'none'
  }

  const canSnapLeft = leftGap <= snapThreshold
  const canSnapRight = rightGap <= snapThreshold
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
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly nativeFrameInsetsProvider: (win: BaseWindow | null) => WindowFrameInsets | null
  private readonly nativeMoveWindowByDelta: (
    win: BaseWindow,
    deltaPhysX: number,
    deltaPhysY: number,
  ) => boolean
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
    nativeFrameInsetsProvider?: (win: BaseWindow | null) => WindowFrameInsets | null
    nativeMoveWindowByDelta?: (win: BaseWindow, deltaPhysX: number, deltaPhysY: number) => boolean
  }) {
    this.profileDataDir = options.profileDataDir
    this.dockStatePath = path.join(this.profileDataDir, 'dock-state.json')
    this.onStateChanged = options.onStateChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.nativeFrameInsetsProvider =
      options.nativeFrameInsetsProvider ??
      ((win) => {
        if (!win || win.isDestroyed() || typeof screen.dipToScreenRect !== 'function') {
          return null
        }
        try {
          return queryWinWindowFrameInsets(win, screen.dipToScreenRect(null, win.getBounds()))
        } catch {
          return null
        }
      })
    this.nativeMoveWindowByDelta = options.nativeMoveWindowByDelta ?? moveWinWindowByDelta
    this.state = this.loadState()
  }

  private loadState(): DockState {
    const result = readJsonFileWithQuarantine(this.dockStatePath, { isValid: isPlainJsonObject })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
    } else if (result.status === 'ok') {
      return sanitizeDockState(result.value)
    }
    return sanitizeDockState(null)
  }

  private saveStateNow(): void {
    try {
      writeJsonAtomicSync(this.dockStatePath, this.state)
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
    if (typeof screen.dipToScreenRect !== 'function') {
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
      } catch {
        // Fall back to Electron setBounds when screen conversion or native move fails.
      }
    }
    entry.win.setBounds(target)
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
      const { insets } = this.resolveDockInsetsWithSource(entry.win, hiddenNativeFallback)
      offset += Math.max(0, entry.desiredSize.width - insets.left - insets.right)
    }
    return offset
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

  private snapshotLogicalBounds(entry: ManagedDockWindow): WindowBounds {
    const b = entry.win.getBounds()
    return {
      x: b.x,
      y: b.y,
      width: entry.desiredSize.width,
      height:
        entry.dockSide !== 'none' && entry.matchAnchorHeightWhenDocked
          ? (this.getAnchorBounds()?.height ?? entry.desiredSize.height)
          : entry.desiredSize.height,
    }
  }

  isSyncingBounds(): boolean {
    return this.isSyncing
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
    entry.clearPendingSettle?.()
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
  }

  resolveInitialBounds(options: {
    windowKey: string
    kind: DockWindowKind
    defaultSize: { width: number; height: number }
    preferredDockSide?: WindowDockSide
    matchAnchorHeightWhenDocked?: boolean
    autoFlipSideWhenBlocked?: boolean
  }): { bounds: WindowBounds; dockSide: WindowDockSide } {
    const saved = this.state.placements[options.windowKey]
    let dockSide: WindowDockSide =
      options.preferredDockSide ?? saved?.dockSide ?? this.getDefaultModeForKind(options.kind)
    const size = saved?.bounds
      ? { width: saved.bounds.width, height: saved.bounds.height }
      : options.defaultSize

    const anchorBounds = this.getAnchorBounds()
    if (dockSide !== 'none' && anchorBounds) {
      const workArea = this.getWorkAreaForBounds(anchorBounds)
      const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
      const anchorInsets = anchor.insets
      const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
      const existingWin = this.managedWindows.get(options.windowKey)?.win ?? null
      const childInsets =
        existingWin && !existingWin.isDestroyed()
          ? this.resolveDockInsetsWithSource(existingWin, hiddenNativeFallback).insets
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
        const resolvedSize = options.matchAnchorHeightWhenDocked
          ? { width: size.width, height: anchorBounds.height }
          : size
        return {
          bounds: computeDockedWindowBounds({
            anchorBounds,
            childSize: resolvedSize,
            dockSide,
            stackOffsetPx,
            workArea,
            overlapPx,
            workAreaInset: childInsets,
          }),
          dockSide,
        }
      }
    }

    if (saved?.bounds) {
      const workArea = this.getWorkAreaForBounds(saved.bounds)
      return {
        bounds: clampWindowBoundsToWorkArea(saved.bounds, workArea, {
          width: Math.min(200, size.width),
          height: Math.min(160, size.height),
        }),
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
    return {
      bounds: clampWindowBoundsToWorkArea(centered, workArea, {
        width: Math.min(200, size.width),
        height: Math.min(160, size.height),
      }),
      dockSide,
    }
  }

  setAnchorWindow(win: BaseWindow | null): void {
    if (this.anchorWindow === win) return
    if (this.anchorCleanup) {
      this.anchorCleanup()
      this.anchorCleanup = null
    }
    this.anchorWindow = win
    if (!win || win.isDestroyed()) return

    const onMoveOrResize = (): void => {
      if (this.isSyncing || win.isMinimized()) return
      this.syncAllDockedWindows()
    }
    const onMinimize = (): void => {
      this.runWithSyncGuard(() => {
        for (const entry of this.managedWindows.values()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          if (!entry.win.isMinimized()) {
            entry.win.minimize()
          }
        }
      })
    }
    const onRestore = (): void => {
      this.runWithSyncGuard(() => {
        for (const entry of this.managedWindows.values()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          entry.lastSyncedBounds = null
          entry.lastObservedBoundsAfterSync = null
          entry.lastSyncedSize = null
          entry.lastObservedSizeAfterSync = null
          if (entry.win.isMinimized()) {
            entry.win.restore()
          }
        }
      })
      this.syncAllDockedWindows()
    }
    const onShow = (): void => {
      for (const entry of this.getOrderedManagedWindows()) {
        if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
        if (entry.shouldAutoShowWithAnchor && !entry.shouldAutoShowWithAnchor()) continue
        this.prepareWindowForShow(entry.windowKey)
      }
      this.runWithSyncGuard(() => {
        for (const entry of this.getOrderedManagedWindows()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          if (entry.shouldAutoShowWithAnchor && !entry.shouldAutoShowWithAnchor()) continue
          if (!entry.win.isVisible()) {
            entry.win.showInactive()
          }
        }
      })
      this.syncAllDockedWindows()
    }
    const onHide = (): void => {
      this.runWithSyncGuard(() => {
        for (const entry of this.managedWindows.values()) {
          if (entry.dockSide === 'none' || entry.win.isDestroyed()) continue
          if (entry.win.isVisible()) {
            entry.win.hide()
          }
        }
      })
    }
    const onAlwaysOnTopChanged = (_e: unknown, isAlwaysOnTop: boolean): void => {
      this.syncAlwaysOnTop(isAlwaysOnTop)
    }
    const onClosed = (): void => {
      if (this.anchorWindow === win) {
        this.setAnchorWindow(null)
      }
    }

    win.on('move', onMoveOrResize)
    win.on('resize', onMoveOrResize)
    win.on('minimize', onMinimize)
    win.on('restore', onRestore)
    win.on('show', onShow)
    win.on('hide', onHide)
    win.on('always-on-top-changed', onAlwaysOnTopChanged)
    win.on('closed', onClosed)

    this.anchorCleanup = () => {
      if (!win.isDestroyed()) {
        win.removeListener('move', onMoveOrResize)
        win.removeListener('resize', onMoveOrResize)
        win.removeListener('minimize', onMinimize)
        win.removeListener('restore', onRestore)
        win.removeListener('show', onShow)
        win.removeListener('hide', onHide)
        win.removeListener('always-on-top-changed', onAlwaysOnTopChanged)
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
    const dockSide: WindowDockSide =
      options.defaultDockSide ?? saved?.dockSide ?? this.getDefaultModeForKind(options.kind)
    const initialDesiredSize = this.sanitizeDesiredSize(
      options.initialSize ?? options.win.getBounds(),
    )

    let settleTimer: NodeJS.Timeout | null = null
    const clearPendingSettle = (): void => {
      if (settleTimer) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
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
      this.state.placements[options.windowKey] = {
        windowKey: options.windowKey,
        kind: options.kind,
        dockSide: current.dockSide,
        bounds: persistedBounds,
        updatedAt: Date.now(),
      }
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
        const childInsets = this.resolveDockInsetsWithSource(
          options.win,
          anchor.fromNative ? anchorInsets : null,
        ).insets
        const detected = detectSnapTarget({
          anchorBounds,
          childBounds,
          currentDockSide: current.dockSide,
          leftOverlapPx: anchorInsets.left + childInsets.right,
          rightOverlapPx: anchorInsets.right + childInsets.left,
        })
        if (detected !== current.dockSide) {
          current.dockSide = detected
          current.onDockSideChanged?.(detected)
          const allowPersist = !current.shouldPersistPlacement || current.shouldPersistPlacement()
          if (allowPersist) {
            this.state.placements[options.windowKey] = {
              windowKey: options.windowKey,
              kind: options.kind,
              dockSide: detected,
              bounds: this.snapshotLogicalBounds(current),
              updatedAt: Date.now(),
            }
          }
          if (detected !== 'none') {
            this.syncAllDockedWindows()
          } else if (allowPersist) {
            this.scheduleSave()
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

    const onMove = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        if (
          current.lastObservedBoundsAfterSync &&
          boundsEqual(current.lastObservedBoundsAfterSync, options.win.getBounds())
        ) {
          return
        }
        current.lastSyncedBounds = null
        current.lastObservedBoundsAfterSync = null
      }
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        settleTimer = null
        handleChildMoveEnd()
      }, 120)
    }

    const onResize = (): void => {
      if (this.isSyncing || options.win.isDestroyed()) return
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        const b = options.win.getBounds()
        if (
          current.lastObservedBoundsAfterSync &&
          b.width === current.lastObservedBoundsAfterSync.width &&
          b.height === current.lastObservedBoundsAfterSync.height
        ) {
          return
        }
        current.desiredSize = this.sanitizeDesiredSize({ width: b.width, height: b.height })
        current.lastSyncedBounds = null
        current.lastObservedBoundsAfterSync = null
        current.lastSyncedSize = null
        current.lastObservedSizeAfterSync = null
      }
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        settleTimer = null
        if (options.win.isDestroyed()) return
        const settled = this.managedWindows.get(options.windowKey)
        if (settled && settled.dockSide !== 'none') {
          this.syncAllDockedWindows()
        }
        persistPlacement()
      }, 120)
    }

    const onClosed = (): void => {
      if (settleTimer) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
      const current = this.managedWindows.get(options.windowKey)
      if (current) {
        current.cleanup()
        this.managedWindows.delete(options.windowKey)
        if (current.dockSide !== 'none') {
          this.syncAllDockedWindows()
        }
      }
    }

    options.win.on('move', onMove)
    options.win.on('resize', onResize)
    options.win.on('closed', onClosed)

    const managed: ManagedDockWindow = {
      windowKey: options.windowKey,
      kind: options.kind,
      win: options.win,
      dockSide,
      desiredSize: initialDesiredSize,
      lastSyncedBounds: null,
      lastObservedBoundsAfterSync: null,
      lastSyncedSize: null,
      lastObservedSizeAfterSync: null,
      onDockSideChanged: options.onDockSideChanged,
      matchAnchorHeightWhenDocked: options.matchAnchorHeightWhenDocked === true,
      autoFlipSideWhenBlocked: options.autoFlipSideWhenBlocked === true,
      shouldAutoShowWithAnchor: options.shouldAutoShowWithAnchor,
      shouldPersistPlacement: options.shouldPersistPlacement,
      clearPendingSettle,
      cleanup: () => {
        clearPendingSettle()
        if (!options.win.isDestroyed()) {
          options.win.removeListener('move', onMove)
          options.win.removeListener('resize', onResize)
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

  setWindowDockSide(windowKey: string, dockSide: WindowDockSide): DockState {
    const managed = this.managedWindows.get(windowKey)
    let shouldPersist = true
    if (managed) {
      managed.dockSide = dockSide
      managed.lastSyncedBounds = null
      managed.lastObservedBoundsAfterSync = null
      managed.onDockSideChanged?.(dockSide)
      shouldPersist = !managed.shouldPersistPlacement || managed.shouldPersistPlacement()
      if (shouldPersist && !managed.win.isDestroyed()) {
        this.state.placements[windowKey] = {
          windowKey,
          kind: managed.kind,
          dockSide,
          bounds: this.snapshotLogicalBounds(managed),
          updatedAt: Date.now(),
        }
      }
    } else if (this.state.placements[windowKey]) {
      this.state.placements[windowKey] = {
        ...this.state.placements[windowKey],
        dockSide,
        updatedAt: Date.now(),
      }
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
        entry.dockSide = dockSide
        entry.lastSyncedBounds = null
        entry.lastObservedBoundsAfterSync = null
        entry.onDockSideChanged?.(dockSide)
        if (!entry.win.isDestroyed()) {
          this.state.placements[entry.windowKey] = {
            windowKey: entry.windowKey,
            kind: entry.kind,
            dockSide,
            bounds: this.snapshotLogicalBounds(entry),
            updatedAt: Date.now(),
          }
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
        entry.dockSide = dockSide
        entry.lastSyncedBounds = null
        entry.lastObservedBoundsAfterSync = null
        entry.onDockSideChanged?.(dockSide)
        if (!entry.win.isDestroyed()) {
          this.state.placements[entry.windowKey] = {
            windowKey: entry.windowKey,
            kind: entry.kind,
            dockSide,
            bounds: this.snapshotLogicalBounds(entry),
            updatedAt: Date.now(),
          }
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
        entry.dockSide = dockSide
        entry.lastSyncedBounds = null
        entry.lastObservedBoundsAfterSync = null
        entry.onDockSideChanged?.(dockSide)
        if (!entry.win.isDestroyed()) {
          this.state.placements[entry.windowKey] = {
            windowKey: entry.windowKey,
            kind: entry.kind,
            dockSide,
            bounds: this.snapshotLogicalBounds(entry),
            updatedAt: Date.now(),
          }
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
      entry.dockSide = dockSide
      entry.lastSyncedBounds = null
      entry.lastObservedBoundsAfterSync = null
      entry.onDockSideChanged?.(dockSide)
      if (!entry.win.isDestroyed()) {
        this.state.placements[entry.windowKey] = {
          windowKey: entry.windowKey,
          kind: entry.kind,
          dockSide,
          bounds: this.snapshotLogicalBounds(entry),
          updatedAt: Date.now(),
        }
      }
    }
    if (profileWindowKey && !matchedOpenWindow) {
      const existing = this.state.placements[profileWindowKey]
      this.state.placements[profileWindowKey] = {
        windowKey: profileWindowKey,
        kind: 'profileWindow',
        dockSide,
        ...(existing?.bounds ? { bounds: { ...existing.bounds } } : {}),
        updatedAt: Date.now(),
      }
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
    }
    this.setToolPanelMode(DEFAULT_DOCK_STATE.toolPanelMode)
    this.setExtensionPopupMode(DEFAULT_DOCK_STATE.tarouPopupMode)
    this.setProfileWindowMode(DEFAULT_DOCK_STATE.profileWindowMode)
    this.setCompanionMode(DEFAULT_DOCK_STATE.companionMode)
    return this.getState()
  }

  private applyResolvedSideChange(
    entry: ManagedDockWindow,
    nextSide: WindowDockSide,
  ): boolean {
    if (nextSide === entry.dockSide) return false
    entry.dockSide = nextSide
    entry.lastSyncedBounds = null
    entry.lastObservedBoundsAfterSync = null
    if (entry.kind === 'toolPanel') {
      this.state.toolPanelMode = nextSide
    }
    entry.onDockSideChanged?.(nextSide)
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
    const anchorBounds = this.getAnchorBounds()
    if (!anchorBounds) return

    const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
    const anchorInsets = anchor.insets
    const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
    const workArea = this.getWorkAreaForBounds(anchorBounds)
    let sideChanged = false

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
      const target = computeDockedWindowBounds({
        anchorBounds,
        childSize: {
          width: entry.desiredSize.width,
          height: entry.matchAnchorHeightWhenDocked ? anchorBounds.height : entry.desiredSize.height,
        },
        dockSide: side,
        stackOffsetPx,
        workArea,
        overlapPx,
        workAreaInset: childInsets,
      })

      if (
        !boundsEqual(currentBounds, target) &&
        !boundsEqual(entry.lastSyncedBounds, target)
      ) {
        this.applyDockedWindowBounds(entry, currentBounds, target)
      }
      entry.lastSyncedBounds = { ...target }
      const observedBounds = entry.win.getBounds()
      entry.lastObservedBoundsAfterSync = observedBounds
      entry.lastSyncedSize = { width: target.width, height: target.height }
      entry.lastObservedSizeAfterSync = {
        width: observedBounds.width,
        height: observedBounds.height,
      }
      this.state.placements[entry.windowKey] = {
        windowKey: entry.windowKey,
        kind: entry.kind,
        dockSide: side,
        bounds: { ...target },
        updatedAt: Date.now(),
      }
    })

    if (sideChanged) {
      this.scheduleSave()
      this.emitChanged()
    }
  }

  syncAllDockedWindows(): void {
    const anchorBounds = this.getAnchorBounds()
    if (!anchorBounds) return
    const anchor = this.resolveDockInsetsWithSource(this.anchorWindow)
    const anchorInsets = anchor.insets
    const hiddenNativeFallback = anchor.fromNative ? anchorInsets : null
    const workArea = this.getWorkAreaForBounds(anchorBounds)
    let anySideChanged = false

    this.runWithSyncGuard(() => {
      const stackOffsets: Record<'left' | 'right', number> = { left: 0, right: 0 }
      for (const entry of this.getOrderedManagedWindows()) {
        if (
          entry.dockSide === 'none' ||
          entry.win.isDestroyed() ||
          entry.win.isMinimized() ||
          !entry.win.isVisible()
        ) {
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
          continue
        }
        const overlapPx =
          side === 'right'
            ? anchorInsets.right + childInsets.left
            : anchorInsets.left + childInsets.right
        const target = computeDockedWindowBounds({
          anchorBounds,
          childSize: {
            width: entry.desiredSize.width,
            height: entry.matchAnchorHeightWhenDocked ? anchorBounds.height : entry.desiredSize.height,
          },
          dockSide: side,
          stackOffsetPx: stackOffsets[side],
          workArea,
          overlapPx,
          workAreaInset: childInsets,
        })
        stackOffsets[side] += Math.max(0, target.width - childInsets.left - childInsets.right)

        if (
          !boundsEqual(currentBounds, target) &&
          !boundsEqual(entry.lastSyncedBounds, target)
        ) {
          this.applyDockedWindowBounds(entry, currentBounds, target)
        }
        entry.lastSyncedBounds = { ...target }
        const observedBounds = entry.win.getBounds()
        entry.lastObservedBoundsAfterSync = observedBounds
        entry.lastSyncedSize = { width: target.width, height: target.height }
        entry.lastObservedSizeAfterSync = {
          width: observedBounds.width,
          height: observedBounds.height,
        }
        this.state.placements[entry.windowKey] = {
          windowKey: entry.windowKey,
          kind: entry.kind,
          dockSide: side,
          bounds: { ...target },
          updatedAt: Date.now(),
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
      for (const entry of this.managedWindows.values()) {
        if (entry.win.isDestroyed()) continue
        entry.win.setAlwaysOnTop(alwaysOnTop, 'floating')
      }
    })
  }

  dispose(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.saveStateNow()
    }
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
