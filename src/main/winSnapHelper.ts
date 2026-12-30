import fs from 'node:fs'
import path from 'node:path'
import type { BaseWindow, Rectangle } from 'electron'

export type WinSnapNativeEvent =
  | 'hover-enter'
  | 'hover-leave'
  | 'press-down'
  | 'press-up'
  | 'click'
  | 'native-drag-end'

export interface WinNativeWindowFrameBounds {
  winLeft: number
  winTop: number
  winRight: number
  winBottom: number
  extLeft: number
  extTop: number
  extRight: number
  extBottom: number
  dpi: number
  isZoomed: boolean
}

export interface WinFrameInsetsDip {
  left: number
  top: number
  right: number
  bottom: number
  dpi: number
  isZoomed: boolean
}

export interface WinSnapNativeModule {
  attachMaximizeHitTest(
    windowHandle: Buffer,
    onEvent: (event: WinSnapNativeEvent) => void,
  ): boolean
  setMaximizeHitRect(
    windowHandle: Buffer,
    rightOffsetDip: number,
    topDip: number,
    widthDip: number,
    heightDip: number,
    enabled: boolean,
  ): boolean
  detachMaximizeHitTest(windowHandle: Buffer): boolean
  setTopDragBand?(
    windowHandle: Buffer,
    heightDip: number,
    leftMarginDip: number,
    rightMarginDip: number,
    enabled: boolean,
  ): boolean
  setDirectResizeMinContentWidth?(windowHandle: Buffer, minContentWidthDip: number): boolean
  isWindowArranged?(windowHandle: Buffer): boolean | undefined
  getWindowFrameBounds?(windowHandle: Buffer): WinNativeWindowFrameBounds | undefined
  moveWindowByDelta?(windowHandle: Buffer, deltaPhysX: number, deltaPhysY: number): boolean
  isSecondaryMouseButtonPressed?(): boolean
  isShiftKeyPressed?(): boolean
  performWindowDrag?(windowHandle: Buffer): boolean
  attachCursorWatch?(windowHandle: Buffer, onCursorMove: () => void): boolean
  detachCursorWatch?(windowHandle: Buffer): boolean
}

export interface WinMaximizeButtonRect {
  rightOffset: number
  top: number
  width: number
  height: number
  enabled: boolean
}

export interface WinMaxButtonState {
  hovered: boolean
  active: boolean
}

export interface WinSnapMaximizeCallbacks {
  onHoverActiveChanged: (state: WinMaxButtonState) => void
  onClick: () => void
  onNativeDragEnded?: () => void
}

let cachedAddon: WinSnapNativeModule | null | undefined

function resolveWinSnapAddonPath(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'native', 'win_snap.node') : '',
    path.join(process.cwd(), 'resources', 'native', 'win_snap.node'),
    path.resolve(__dirname, '../../resources/native/win_snap.node'),
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      return p
    }
  }
  return null
}

function loadWinSnapAddon(): WinSnapNativeModule | null {
  if (process.platform !== 'win32' || !process.versions.electron) return null
  if (cachedAddon !== undefined) return cachedAddon
  const addonPath = resolveWinSnapAddonPath()
  if (!addonPath) {
    cachedAddon = null
    return null
  }
  try {
    const mod = { exports: {} as WinSnapNativeModule }
    process.dlopen(mod, addonPath)
    if (
      typeof mod.exports.attachMaximizeHitTest === 'function' &&
      typeof mod.exports.setMaximizeHitRect === 'function' &&
      typeof mod.exports.detachMaximizeHitTest === 'function'
    ) {
      cachedAddon = mod.exports
      return cachedAddon
    }
  } catch (err) {
    console.warn('[WinSnapHelper] Failed to load win_snap.node:', err)
  }
  cachedAddon = null
  return null
}

/**
 * Queries Win32 `IsWindowArranged(HWND)` via `win_snap.node`.
 * Returns `true`/`false` when Windows 10 1903+/11 reports a definitive arranged (snapped)
 * state, or `null` when unavailable (non-Windows, pre-1903 Windows, missing/outdated addon,
 * or non-Electron test environments).
 */
export function queryWinWindowArranged(
  win: BaseWindow | null,
  options?: { loadAddon?: () => WinSnapNativeModule | null },
): boolean | null {
  if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') {
    return null
  }
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.isWindowArranged !== 'function') {
    return null
  }
  try {
    const result = addon.isWindowArranged(win.getNativeWindowHandle())
    return typeof result === 'boolean' ? result : null
  } catch {
    return null
  }
}

/**
 * Queries the live physical secondary (right, respecting `SM_SWAPBUTTON`) mouse button state
 * via `win_snap.node`. Returns `null` when unavailable (non-Windows, outdated addon, or tests).
 */
export function queryWinSecondaryMouseButtonPressed(options?: {
  loadAddon?: () => WinSnapNativeModule | null
}): boolean | null {
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.isSecondaryMouseButtonPressed !== 'function') {
    return null
  }
  try {
    const result = addon.isSecondaryMouseButtonPressed()
    return typeof result === 'boolean' ? result : null
  } catch {
    return null
  }
}

/**
 * Queries the live physical Shift key state via `win_snap.node` (`GetAsyncKeyState(VK_SHIFT)`).
 * Returns `null` when unavailable (non-Windows, outdated addon, or tests).
 */
export function queryWinShiftKeyPressed(options?: {
  loadAddon?: () => WinSnapNativeModule | null
}): boolean | null {
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.isShiftKeyPressed !== 'function') {
    return null
  }
  try {
    const result = addon.isShiftKeyPressed()
    return typeof result === 'boolean' ? result : null
  } catch {
    return null
  }
}

const nativeFrameInsetsCache = new WeakMap<BaseWindow, WinFrameInsetsDip>()
const nativeFrameInsetsListeners = new WeakSet<BaseWindow>()

function isValidNativeWindowFrameBounds(raw: unknown): raw is WinNativeWindowFrameBounds {
  if (!raw || typeof raw !== 'object') return false
  const rec = raw as Record<string, unknown>
  return (
    typeof rec.winLeft === 'number' &&
    Number.isFinite(rec.winLeft) &&
    typeof rec.winTop === 'number' &&
    Number.isFinite(rec.winTop) &&
    typeof rec.winRight === 'number' &&
    Number.isFinite(rec.winRight) &&
    typeof rec.winBottom === 'number' &&
    Number.isFinite(rec.winBottom) &&
    typeof rec.extLeft === 'number' &&
    Number.isFinite(rec.extLeft) &&
    typeof rec.extTop === 'number' &&
    Number.isFinite(rec.extTop) &&
    typeof rec.extRight === 'number' &&
    Number.isFinite(rec.extRight) &&
    typeof rec.extBottom === 'number' &&
    Number.isFinite(rec.extBottom) &&
    rec.winRight > rec.winLeft &&
    rec.winBottom > rec.winTop &&
    rec.extRight > rec.extLeft &&
    rec.extBottom > rec.extTop &&
    typeof rec.dpi === 'number' &&
    Number.isFinite(rec.dpi) &&
    rec.dpi > 0 &&
    typeof rec.isZoomed === 'boolean'
  )
}

function isValidPhysicalRect(rect: Rectangle | null | undefined): rect is Rectangle {
  return Boolean(
    rect &&
      Number.isFinite(rect.x) &&
      Number.isFinite(rect.y) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0,
  )
}

/**
 * Computes the invisible DWM frame borders INCLUDED inside Electron's `win.getBounds()` coordinate
 * space (`electronBoundsPhys` vs `DWMWA_EXTENDED_FRAME_BOUNDS`), converted to DIP via
 * `GetDpiForWindow(HWND)`.
 *
 * Measuring directly against `electronBoundsPhys` avoids double-subtracting the ~7-8px frame on
 * `titleBarStyle: 'hidden'` windows (whose `win.getBounds()` already excludes Chromium's non-client
 * border) while accurately reporting the ~7px invisible DWM border on native-frame windows such as
 * Tarou popups. Reuses the last valid snapshot only on transient 1-frame DWM drag lag while visible.
 */
export function queryWinWindowFrameInsets(
  win: BaseWindow | null,
  electronBoundsPhys: Rectangle | null,
  options?: { loadAddon?: () => WinSnapNativeModule | null },
): WinFrameInsetsDip | null {
  if (!win || win.isDestroyed()) {
    if (win) {
      nativeFrameInsetsCache.delete(win)
    }
    return null
  }
  if (typeof win.getNativeWindowHandle !== 'function' || !isValidPhysicalRect(electronBoundsPhys)) {
    return null
  }
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.getWindowFrameBounds !== 'function') {
    return null
  }
  try {
    const raw = addon.getWindowFrameBounds(win.getNativeWindowHandle())
    if (isValidNativeWindowFrameBounds(raw)) {
      const eLeft = electronBoundsPhys.x
      const eTop = electronBoundsPhys.y
      const eRight = electronBoundsPhys.x + electronBoundsPhys.width
      const eBottom = electronBoundsPhys.y + electronBoundsPhys.height

      const signedLeftPx = raw.extLeft - eLeft
      const signedTopPx = raw.extTop - eTop
      const signedRightPx = eRight - raw.extRight
      const signedBottomPx = eBottom - raw.extBottom
      const maxInsetPx = Math.max(32, Math.round((raw.dpi * 32) / 96))
      const maxOutsetPx = Math.max(4, Math.round((raw.dpi * 3) / 96))

      // Validate that electronBoundsPhys and DWM extRect are in sync (not lagging by a drag frame).
      const symmetricLR = Math.abs(signedLeftPx - signedRightPx) <= 2
      const inRange =
        signedLeftPx >= -maxOutsetPx &&
        signedLeftPx <= maxInsetPx &&
        signedRightPx >= -maxOutsetPx &&
        signedRightPx <= maxInsetPx &&
        signedTopPx >= -maxOutsetPx &&
        signedTopPx <= maxInsetPx &&
        signedBottomPx >= -maxOutsetPx &&
        signedBottomPx <= maxInsetPx

      if (symmetricLR && inRange) {
        const scale = 96 / raw.dpi
        const insets: WinFrameInsetsDip = {
          left: Math.max(0, Math.round(Math.max(0, signedLeftPx) * scale)),
          top: Math.max(0, Math.round(Math.max(0, signedTopPx) * scale)),
          right: Math.max(0, Math.round(Math.max(0, signedRightPx) * scale)),
          bottom: Math.max(0, Math.round(Math.max(0, signedBottomPx) * scale)),
          dpi: raw.dpi,
          isZoomed: raw.isZoomed,
        }
        nativeFrameInsetsCache.set(win, insets)
        if (!nativeFrameInsetsListeners.has(win) && typeof win.once === 'function') {
          nativeFrameInsetsListeners.add(win)
          win.once('closed', () => {
            nativeFrameInsetsCache.delete(win)
            nativeFrameInsetsListeners.delete(win)
          })
        }
        return { ...insets }
      }
    }
  } catch {
    return null
  }

  // Transient 1-frame DWM lag fallback: reuse last valid snapshot only if still visible,
  // unminimized, and in the same maximized/restored state.
  const visible = typeof win.isVisible === 'function' ? win.isVisible() : true
  const minimized = typeof win.isMinimized === 'function' ? win.isMinimized() : false
  if (visible && !minimized) {
    const cached = nativeFrameInsetsCache.get(win)
    if (cached) {
      const zoomedMatches =
        typeof win.isMaximized !== 'function' || win.isMaximized() === cached.isZoomed
      if (zoomedMatches) {
        return { ...cached }
      }
    }
  }
  return null
}

/**
 * Performs a pure-translation Win32 `SetWindowPos(..., SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
 * | SWP_NOOWNERZORDER)` move by a relative physical pixel delta (`deltaPhysX`, `deltaPhysY`).
 * Using a relative delta against `GetWindowRect` preserves Electron's internal HWND-vs-getBounds()
 * frame offset (e.g. -8px on `titleBarStyle: 'hidden'` windows) without touching window size.
 */
export function moveWinWindowByDelta(
  win: BaseWindow | null,
  deltaPhysX: number,
  deltaPhysY: number,
  options?: { loadAddon?: () => WinSnapNativeModule | null },
): boolean {
  if (
    !win ||
    win.isDestroyed() ||
    typeof win.getNativeWindowHandle !== 'function' ||
    !Number.isFinite(deltaPhysX) ||
    !Number.isFinite(deltaPhysY)
  ) {
    return false
  }
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.moveWindowByDelta !== 'function') {
    return false
  }
  try {
    return Boolean(
      addon.moveWindowByDelta(
        win.getNativeWindowHandle(),
        Math.round(deltaPhysX),
        Math.round(deltaPhysY),
      ),
    )
  } catch {
    return false
  }
}

/**
 * Hands off the active primary-button drag on `win` (or its owned overlay) to the native
 * Windows caption move/Snap loop via `win_snap.node`. Returns `true` when the async native
 * drag handoff was queued (completion will emit `'native-drag-end'` on the attached controller),
 * or `false` when unavailable so callers can fall back to JS `setBounds` dragging.
 */
export function performWinWindowDrag(
  win: BaseWindow | null,
  options?: { loadAddon?: () => WinSnapNativeModule | null },
): boolean {
  if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') {
    return false
  }
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.performWindowDrag !== 'function') {
    return false
  }
  try {
    return Boolean(addon.performWindowDrag(win.getNativeWindowHandle()))
  } catch {
    return false
  }
}

interface WinCursorWatchEntry {
  listeners: Set<() => void>
  detach: () => void
}

const winCursorWatchRegistry = new WeakMap<BaseWindow, WinCursorWatchEntry>()

/**
 * Subscribes to native per-window Win32 cursor move/leave notifications (`WM_MOUSEMOVE`,
 * `WM_NCMOUSEMOVE`, `WM_SETCURSOR`, `WM_MOUSELEAVE`, `WM_NCMOUSELEAVE`) without installing
 * any global system hook. Multiple subscribers on the same `BaseWindow` share a single native
 * subclass and detach automatically when the last listener unsubscribes or the window closes.
 *
 * Returns an unsubscribe function when native cursor watching is active, or `null` when
 * unavailable (non-Windows, missing/legacy addon, or attach failure) so callers can fall back.
 */
export function registerWinCursorMoveListener(
  win: BaseWindow | null,
  listener: () => void,
  options?: { loadAddon?: () => WinSnapNativeModule | null },
): (() => void) | null {
  if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') {
    return null
  }

  let entry = winCursorWatchRegistry.get(win)
  if (!entry) {
    const addon = (options?.loadAddon ?? loadWinSnapAddon)()
    if (
      !addon ||
      typeof addon.attachCursorWatch !== 'function' ||
      typeof addon.detachCursorWatch !== 'function'
    ) {
      return null
    }
    let handle: Buffer
    try {
      handle = win.getNativeWindowHandle()
    } catch {
      return null
    }
    const listeners = new Set<() => void>()
    let attached = false
    try {
      attached = Boolean(
        addon.attachCursorWatch(handle, () => {
          for (const cb of Array.from(listeners)) {
            try {
              cb()
            } catch {
              // One failing listener must not stall sibling subscribers.
            }
          }
        }),
      )
    } catch {
      return null
    }
    if (!attached) {
      return null
    }

    let detached = false
    const onClosed = (): void => {
      detachEntry()
    }
    const detachEntry = (): void => {
      if (detached) return
      detached = true
      if (winCursorWatchRegistry.get(win) === createdEntry) {
        winCursorWatchRegistry.delete(win)
      }
      if (typeof win.removeListener === 'function') {
        try {
          win.removeListener('closed', onClosed)
        } catch {
          // Ignore listener cleanup errors during teardown
        }
      }
      listeners.clear()
      try {
        addon.detachCursorWatch?.(handle)
      } catch {
        // Ignore native teardown errors
      }
    }

    const createdEntry: WinCursorWatchEntry = { listeners, detach: detachEntry }
    winCursorWatchRegistry.set(win, createdEntry)
    if (typeof win.once === 'function') {
      win.once('closed', onClosed)
    }
    entry = createdEntry
  }

  entry.listeners.add(listener)
  let unsubscribed = false
  return () => {
    if (unsubscribed) return
    unsubscribed = true
    entry.listeners.delete(listener)
    if (entry.listeners.size === 0) {
      entry.detach()
    }
  }
}

export const WIN_CAPTION_BUTTON_WIDTH = 30

export interface WinTopDragBandRect {
  height: number
  leftMargin: number
  rightMargin: number
  enabled: boolean
}

export function computeWinTopDragBand(input: {
  contentWidth: number
  dragAreaHeight: number
  leftMargin: number
  rightMargin: number
  enabled: boolean
}): WinTopDragBandRect {
  if (
    !input.enabled ||
    !Number.isFinite(input.contentWidth) ||
    input.contentWidth <= 0 ||
    !Number.isFinite(input.dragAreaHeight) ||
    input.dragAreaHeight <= 0
  ) {
    return { height: 0, leftMargin: 0, rightMargin: 0, enabled: false }
  }
  const leftMargin = Math.max(0, Math.round(Number.isFinite(input.leftMargin) ? input.leftMargin : 0))
  const rightMargin = Math.max(
    0,
    Math.round(Number.isFinite(input.rightMargin) ? input.rightMargin : 0),
  )
  if (leftMargin + rightMargin >= input.contentWidth) {
    return { height: 0, leftMargin: 0, rightMargin: 0, enabled: false }
  }
  return {
    height: Math.round(input.dragAreaHeight),
    leftMargin,
    rightMargin,
    enabled: true,
  }
}

/**
 * Computes the client-relative DIP bounds of TopToolbar's custom Maximize/Restore button.
 * Mirrors TopToolbar.vue's `w-[30px]` button width (90px total for 3 buttons) and 34px bar height.
 */
export function computeWinMaximizeButtonRect(input: {
  contentWidth: number
  topBarHeight: number
  isFullScreen: boolean
}): WinMaximizeButtonRect {
  if (
    !Number.isFinite(input.contentWidth) ||
    !Number.isFinite(input.topBarHeight) ||
    input.topBarHeight <= 0 ||
    input.isFullScreen ||
    input.contentWidth < WIN_CAPTION_BUTTON_WIDTH * 3
  ) {
    return { rightOffset: 0, top: 0, width: 0, height: 0, enabled: false }
  }
  const btnWidth = WIN_CAPTION_BUTTON_WIDTH
  return {
    rightOffset: btnWidth,
    top: 0,
    width: btnWidth,
    height: Math.round(input.topBarHeight),
    enabled: true,
  }
}

/**
 * Bridges Windows 11 native WM_NCHITTEST (HTMAXBUTTON) Snap Layouts hover flyout with
 * TopToolbar's custom Maximize button while automatically disabling hit-test interception
 * in immersive mode or fullscreen.
 */
export class WinSnapMaximizeController {
  private readonly loadAddon: () => WinSnapNativeModule | null
  private addon: WinSnapNativeModule | null = null
  private attached = false
  private hovered = false
  private active = false
  private lastEmitted: WinMaxButtonState | null = null
  private lastSyncedRect: WinMaximizeButtonRect | null = null
  private lastSyncedTopDragBand: WinTopDragBandRect | null = null
  private lastSyncedDirectResizeMinContentWidth: number | null = null
  private callbacks: WinSnapMaximizeCallbacks | null = null

  constructor(options?: { loadAddon?: () => WinSnapNativeModule | null }) {
    this.loadAddon = options?.loadAddon ?? loadWinSnapAddon
  }

  attach(win: BaseWindow | null, callbacks: WinSnapMaximizeCallbacks): boolean {
    this.detach(win)
    if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') {
      return false
    }
    const addon = this.loadAddon()
    if (!addon) {
      return false
    }
    this.addon = addon
    this.callbacks = callbacks
    try {
      const ok = addon.attachMaximizeHitTest(win.getNativeWindowHandle(), (event) => {
        this.handleNativeEvent(event)
      })
      this.attached = Boolean(ok)
      if (!this.attached) {
        this.callbacks = null
      }
      return this.attached
    } catch {
      this.attached = false
      this.callbacks = null
      return false
    }
  }

  syncRect(
    win: BaseWindow | null,
    input: { contentWidth: number; topBarHeight: number; isFullScreen: boolean },
  ): void {
    if (!this.attached || !this.addon || !win || win.isDestroyed()) return
    if (typeof win.getNativeWindowHandle !== 'function') return

    const next = computeWinMaximizeButtonRect(input)
    if (
      this.lastSyncedRect &&
      this.lastSyncedRect.rightOffset === next.rightOffset &&
      this.lastSyncedRect.top === next.top &&
      this.lastSyncedRect.width === next.width &&
      this.lastSyncedRect.height === next.height &&
      this.lastSyncedRect.enabled === next.enabled
    ) {
      return
    }
    this.lastSyncedRect = next
    try {
      this.addon.setMaximizeHitRect(
        win.getNativeWindowHandle(),
        next.rightOffset,
        next.top,
        next.width,
        next.height,
        next.enabled,
      )
    } catch {
      // Ignore native sync errors during window teardown
    }
    if (!next.enabled && (this.hovered || this.active)) {
      this.hovered = false
      this.active = false
      this.emitStateIfChanged()
    }
  }

  detach(win: BaseWindow | null): void {
    const wasAttached = this.attached
    const addon = this.addon
    this.attached = false
    this.lastSyncedRect = null
    this.lastSyncedTopDragBand = null
    this.lastSyncedDirectResizeMinContentWidth = null
    this.hovered = false
    this.active = false
    this.lastEmitted = null
    if (wasAttached && addon && win && !win.isDestroyed() && typeof win.getNativeWindowHandle === 'function') {
      try {
        addon.detachMaximizeHitTest(win.getNativeWindowHandle())
      } catch {
        // Ignore native teardown errors
      }
    }
    this.addon = null
    this.callbacks = null
  }

  isAttached(): boolean {
    return this.attached
  }

  supportsTopDragBand(): boolean {
    return this.attached && typeof this.addon?.setTopDragBand === 'function'
  }

  supportsDirectResizeMinContentWidth(): boolean {
    return this.attached && typeof this.addon?.setDirectResizeMinContentWidth === 'function'
  }

  syncDirectResizeMinContentWidth(
    win: BaseWindow | null,
    minContentWidthDip: number,
  ): boolean {
    if (
      !this.supportsDirectResizeMinContentWidth() ||
      !win ||
      win.isDestroyed() ||
      typeof win.getNativeWindowHandle !== 'function'
    ) {
      return false
    }
    const next =
      Number.isFinite(minContentWidthDip) && minContentWidthDip > 0
        ? Math.round(minContentWidthDip)
        : 0
    if (this.lastSyncedDirectResizeMinContentWidth === next) {
      return true
    }
    try {
      const ok = Boolean(
        this.addon!.setDirectResizeMinContentWidth!(win.getNativeWindowHandle(), next),
      )
      if (ok) {
        this.lastSyncedDirectResizeMinContentWidth = next
      }
      return ok
    } catch {
      return false
    }
  }

  syncTopDragBand(
    win: BaseWindow | null,
    input: {
      contentWidth: number
      dragAreaHeight: number
      leftMargin: number
      rightMargin: number
      enabled: boolean
    },
  ): boolean {
    if (
      !this.supportsTopDragBand() ||
      !win ||
      win.isDestroyed() ||
      typeof win.getNativeWindowHandle !== 'function'
    ) {
      return false
    }
    const next = computeWinTopDragBand(input)
    if (
      this.lastSyncedTopDragBand &&
      this.lastSyncedTopDragBand.height === next.height &&
      this.lastSyncedTopDragBand.leftMargin === next.leftMargin &&
      this.lastSyncedTopDragBand.rightMargin === next.rightMargin &&
      this.lastSyncedTopDragBand.enabled === next.enabled
    ) {
      return true
    }
    this.lastSyncedTopDragBand = next
    try {
      this.addon!.setTopDragBand!(
        win.getNativeWindowHandle(),
        next.height,
        next.leftMargin,
        next.rightMargin,
        next.enabled,
      )
    } catch {
      // Ignore native sync errors during window teardown
    }
    return true
  }

  private emitStateIfChanged(): void {
    const next: WinMaxButtonState = { hovered: this.hovered, active: this.active }
    if (
      this.lastEmitted &&
      this.lastEmitted.hovered === next.hovered &&
      this.lastEmitted.active === next.active
    ) {
      return
    }
    this.lastEmitted = next
    this.callbacks?.onHoverActiveChanged(next)
  }

  private handleNativeEvent(event: WinSnapNativeEvent): void {
    if (!this.attached) return
    switch (event) {
      case 'hover-enter':
        this.hovered = true
        this.emitStateIfChanged()
        break
      case 'hover-leave':
        this.hovered = false
        this.active = false
        this.emitStateIfChanged()
        break
      case 'press-down':
        this.hovered = true
        this.active = true
        this.emitStateIfChanged()
        break
      case 'press-up':
        this.active = false
        this.emitStateIfChanged()
        break
      case 'click':
        this.active = false
        this.emitStateIfChanged()
        this.callbacks?.onClick()
        break
      case 'native-drag-end':
        this.callbacks?.onNativeDragEnded?.()
        break
    }
  }
}
