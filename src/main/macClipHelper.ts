import fs from 'node:fs'
import path from 'node:path'
import type { BaseWindow, Rectangle } from 'electron'

interface MacClipNativeModule {
  listSubviewPointers(windowHandle: Buffer): string[]
  wrapAddedSubview(
    windowHandle: Buffer,
    beforePointers: string[],
    clipKey: string,
    x: number,
    y: number,
    width: number,
    height: number,
    visible: boolean,
    isHole?: boolean,
  ): boolean
  updateClipContainer(
    windowHandle: Buffer,
    clipKey: string,
    x: number,
    y: number,
    width: number,
    height: number,
    visible: boolean,
  ): boolean
  removeClipContainer(windowHandle: Buffer, clipKey: string): boolean
  setWindowAcceptsMouseMoved?: (windowHandle: Buffer, accepts: boolean) => boolean
  setWindowExcludedFromWindowsMenu?: (windowHandle: Buffer, excluded: boolean) => boolean
  startMouseMoveMonitor?: (callback: () => void) => boolean
  stopMouseMoveMonitor?: () => boolean
  startMouseDragMonitor?: (callback: (isMouseUp: boolean) => void) => boolean
  stopMouseDragMonitor?: () => boolean
  startScrollSwipeMonitor?: (callback: (gesture: MacScrollSwipeGesture) => void) => boolean
  stopScrollSwipeMonitor?: () => boolean
  getWindowNumber?: (windowHandle: Buffer) => number
  syncSwipeOverlayState?: (
    windowHandle: Buffer,
    enabled: boolean,
    x: number,
    y: number,
    width: number,
    height: number,
    canGoBack: boolean,
    canGoForward: boolean,
    backDirectionSign: number,
    isDark: boolean,
  ) => boolean
  removeSwipeOverlay?: (windowHandle: Buffer | null, fallbackWindowNumber?: number) => boolean
  startModifierGlideMonitor?: (
    modifierKey: number,
    callback: (event: MacModifierGlideEvent) => void,
  ) => boolean
  stopModifierGlideMonitor?: () => boolean
  isPrimaryMouseButtonPressed?: () => boolean
  isShiftKeyPressed?: () => boolean
  enableWindowDragMonitor?: () => boolean
  performWindowDrag?: (windowHandle: Buffer) => boolean
  moveWindowByDelta?: (windowHandle: Buffer, deltaDipX: number, deltaDipY: number) => boolean
  attachChildWindow?: (parentHandle: Buffer, childHandle: Buffer) => boolean
  detachChildWindow?: (parentHandle: Buffer, childHandle: Buffer) => boolean
  isChildWindowAttached?: (parentHandle: Buffer, childHandle: Buffer) => boolean
  isWindowInLiveResize?: (windowHandle: Buffer) => boolean | undefined
}

export interface MacSwipeOverlayState {
  enabled: boolean
  x: number
  y: number
  width: number
  height: number
  canGoBack: boolean
  canGoForward: boolean
  backDirectionSign: 1 | -1
  isDark: boolean
}

/**
 * One completed trackpad scroll gesture, as summarised by the native monitor.
 * `sumX`/`sumY` are accumulated `scrollingDeltaX/Y` in points over the finger-driven
 * phase only; momentum (inertia) samples are never included.
 */
export interface MacScrollSwipeGesture {
  sumX: number
  sumY: number
  samples: number
  durationMs: number
  closedByMomentum: boolean
  cancelled: boolean
  windowNumber?: number
  locationX?: number
  locationY?: number
}

/** Which single modifier enables the macOS trackpad glide. */
export type MacModifierGlideKey = 'alt' | 'control'

export type MacModifierGlidePhase = 'down' | 'move' | 'up' | 'cancel'

/**
 * One boundary of a modifier-held pointer glide. `windowNumber` is the AppKit window
 * the native monitor saw the event in; it is absent when AppKit could not resolve one.
 */
export interface MacModifierGlideEvent {
  phase: MacModifierGlidePhase
  windowNumber?: number
}

let cachedAddon: MacClipNativeModule | null | undefined
function resolveMacClipAddonPath(): string | null {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'native', 'mac_clip.node'),
    path.join(process.cwd(), 'resources', 'native', 'mac_clip.node'),
    path.resolve(__dirname, '../../resources/native/mac_clip.node'),
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      return p
    }
  }
  return null
}

function loadMacClipAddon(): MacClipNativeModule | null {
  if (process.platform !== 'darwin' || !process.versions.electron) return null
  if (cachedAddon !== undefined) return cachedAddon
  const addonPath = resolveMacClipAddonPath()
  if (!addonPath) {
    cachedAddon = null
    return null
  }
  try {
    const mod = { exports: {} as MacClipNativeModule }
    process.dlopen(mod, addonPath)
    if (
      typeof mod.exports.listSubviewPointers === 'function' &&
      typeof mod.exports.wrapAddedSubview === 'function' &&
      typeof mod.exports.updateClipContainer === 'function' &&
      typeof mod.exports.removeClipContainer === 'function'
    ) {
      cachedAddon = mod.exports
      return cachedAddon
    }
  } catch (err) {
    console.warn('[MacViewClipper] Failed to load mac_clip.node:', err)
  }
  cachedAddon = null
  return null
}

/**
 * Enforces hardware compositor + hitTest clipping for oversized child WebContentsView
 * (`gameView`) on macOS, where Electron's `View` leaves NSView `clipsToBounds` /
 * CALayer `masksToBounds` disabled by default.
 */
export class MacViewClipper {
  private readonly clipKey: string
  private readonly isHole: boolean
  private beforePointers: string[] | null = null
  private wrapped = false

  constructor(clipKey: string, options?: { isHole?: boolean }) {
    this.clipKey = clipKey
    this.isHole = Boolean(options?.isHole)
  }

  captureBeforeMount(win: BaseWindow | null): void {
    if (process.platform !== 'darwin' || !win || win.isDestroyed()) return
    const addon = loadMacClipAddon()
    if (!addon) return
    this.wrapped = false
    this.beforePointers = addon.listSubviewPointers(win.getNativeWindowHandle())
  }

  sync(win: BaseWindow | null, bounds: Rectangle | null, visible: boolean): void {
    if (process.platform !== 'darwin' || !win || win.isDestroyed() || !bounds) return
    const addon = loadMacClipAddon()
    if (!addon) return
    const handle = win.getNativeWindowHandle()
    if (!this.wrapped && this.beforePointers) {
      this.wrapped = addon.wrapAddedSubview(
        handle,
        this.beforePointers,
        this.clipKey,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        visible,
        this.isHole,
      )
      if (this.wrapped) {
        this.beforePointers = null
      }
      return
    }
    if (this.wrapped) {
      const ok = addon.updateClipContainer(
        handle,
        this.clipKey,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        visible,
      )
      if (!ok) {
        this.wrapped = false
      }
    }
  }

  reset(win: BaseWindow | null): void {
    this.beforePointers = null
    if (process.platform !== 'darwin' || !this.wrapped) {
      this.wrapped = false
      return
    }
    this.wrapped = false
    if (!win || win.isDestroyed()) return
    const addon = loadMacClipAddon()
    addon?.removeClipContainer(win.getNativeWindowHandle(), this.clipKey)
  }
}

const mouseMoveListeners = new Set<() => void>()
let mouseMoveMonitorActive = false

function withMacWindowHandle(
  win: BaseWindow | null,
  action: (addon: MacClipNativeModule, handle: Buffer) => void,
): void {
  if (
    process.platform !== 'darwin' ||
    !win ||
    win.isDestroyed() ||
    typeof win.getNativeWindowHandle !== 'function'
  ) {
    return
  }
  const addon = loadMacClipAddon()
  if (!addon) return
  action(addon, win.getNativeWindowHandle())
}

export function setMacWindowAcceptsMouseMoved(win: BaseWindow | null, accepts: boolean): void {
  withMacWindowHandle(win, (addon, handle) => {
    addon.setWindowAcceptsMouseMoved?.(handle, accepts)
  })
}

/** Excludes auxiliary macOS overlay/popup windows from the Window menu and Dock window list. */
export function setMacWindowExcludedFromWindowsMenu(
  win: BaseWindow | null,
  excluded: boolean,
): void {
  withMacWindowHandle(win, (addon, handle) => {
    addon.setWindowExcludedFromWindowsMenu?.(handle, excluded)
  })
}

/** Returns the AppKit `windowNumber` for a BaseWindow/BrowserWindow, or `null` when unavailable. */
export function getMacWindowNumber(win: BaseWindow | null): number | null {
  let num: number | null = null
  withMacWindowHandle(win, (addon, handle) => {
    const raw = addon.getWindowNumber?.(handle)
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      num = raw
    }
  })
  return num
}

/** Pushes non-interactive swipe-indicator bounds/history state to the native AppKit layer. */
export function syncMacSwipeOverlayState(
  win: BaseWindow | null,
  state: MacSwipeOverlayState,
): void {
  withMacWindowHandle(win, (addon, handle) => {
    addon.syncSwipeOverlayState?.(
      handle,
      state.enabled,
      state.x,
      state.y,
      state.width,
      state.height,
      state.canGoBack,
      state.canGoForward,
      state.backDirectionSign,
      state.isDark,
    )
  })
}

/** Removes any native swipe-indicator overlay attached to `win` (or `fallbackWindowNumber`). */
export function removeMacSwipeOverlay(
  win: BaseWindow | null,
  fallbackWindowNumber?: number,
): void {
  if (process.platform !== 'darwin') return
  const addon = loadMacClipAddon()
  if (!addon?.removeSwipeOverlay) return
  const handle =
    win && !win.isDestroyed() && typeof win.getNativeWindowHandle === 'function'
      ? win.getNativeWindowHandle()
      : null
  const validFallback =
    typeof fallbackWindowNumber === 'number' &&
    Number.isFinite(fallbackWindowNumber) &&
    fallbackWindowNumber > 0
      ? fallbackWindowNumber
      : undefined
  if (!handle && validFallback === undefined) return
  addon.removeSwipeOverlay(handle, validFallback)
}

export function registerMacMouseMoveListener(listener: () => void): () => void {
  if (process.platform !== 'darwin') {
    return () => {}
  }
  mouseMoveListeners.add(listener)
  const addon = loadMacClipAddon()
  if (!mouseMoveMonitorActive && addon?.startMouseMoveMonitor) {
    mouseMoveMonitorActive = addon.startMouseMoveMonitor(() => {
      for (const cb of Array.from(mouseMoveListeners)) {
        try {
          cb()
        } catch {
          // Ignore listener failure
        }
      }
    })
  }
  return () => {
    mouseMoveListeners.delete(listener)
    if (mouseMoveListeners.size === 0 && mouseMoveMonitorActive) {
      mouseMoveMonitorActive = false
      addon?.stopMouseMoveMonitor?.()
    }
  }
}

export function isMacMouseMoveMonitorActive(): boolean {
  return process.platform === 'darwin' && mouseMoveMonitorActive
}

const mouseDragListeners = new Set<(isMouseUp: boolean) => void>()
let mouseDragMonitorActive = false

export function isMacPrimaryMouseButtonPressed(): boolean {
  if (process.platform !== 'darwin') {
    return false
  }
  const addon = loadMacClipAddon()
  return Boolean(addon?.isPrimaryMouseButtonPressed?.())
}

/**
 * Queries the live physical Shift key state via `mac_clip.node` (`[NSEvent modifierFlags]`).
 * Returns `null` when unavailable (non-macOS, outdated addon, or tests).
 */
export function queryMacShiftKeyPressed(options?: {
  loadAddon?: () => MacClipNativeModule | null
}): boolean | null {
  const addon = (options?.loadAddon ?? loadMacClipAddon)()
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

/** Installs the macOS local mouse-down monitor needed for native window drag handoff. */
export function enableMacWindowDragMonitor(): boolean {
  if (process.platform !== 'darwin') {
    return false
  }
  const addon = loadMacClipAddon()
  return Boolean(addon?.enableWindowDragMonitor?.())
}

/** Hands off the current mouse-down drag on `win` (or its child overlay) to macOS WindowServer. */
export function performMacWindowDrag(win: BaseWindow | null): boolean {
  if (
    process.platform !== 'darwin' ||
    !win ||
    win.isDestroyed() ||
    typeof win.getNativeWindowHandle !== 'function'
  ) {
    return false
  }
  const addon = loadMacClipAddon()
  if (!addon?.performWindowDrag) {
    return false
  }
  return Boolean(addon.performWindowDrag(win.getNativeWindowHandle()))
}

/**
 * Performs a pure-translation Cocoa `-[NSWindow setFrameOrigin:]` move by a relative DIP
 * delta (`deltaDipX`, `deltaDipY`) via `mac_clip.node`, bypassing `setBounds` size/layout checks.
 */
export function moveMacWindowByDelta(
  win: BaseWindow | null,
  deltaDipX: number,
  deltaDipY: number,
): boolean {
  if (
    process.platform !== 'darwin' ||
    !win ||
    win.isDestroyed() ||
    typeof win.getNativeWindowHandle !== 'function' ||
    !Number.isFinite(deltaDipX) ||
    !Number.isFinite(deltaDipY)
  ) {
    return false
  }
  const addon = loadMacClipAddon()
  if (!addon?.moveWindowByDelta) {
    return false
  }
  try {
    return Boolean(
      addon.moveWindowByDelta(
        win.getNativeWindowHandle(),
        Math.round(deltaDipX),
        Math.round(deltaDipY),
      ),
    )
  } catch {
    return false
  }
}

/**
 * Attaches `child` to `parent` at the AppKit NSWindow level (`addChildWindow:ordered:NSWindowAbove`)
 * so macOS WindowServer translates docked windows atomically with the anchor window.
 */
export function attachMacChildWindow(
  parent: BaseWindow | null,
  child: BaseWindow | null,
): boolean {
  if (
    process.platform !== 'darwin' ||
    !parent ||
    !child ||
    parent === child ||
    parent.isDestroyed() ||
    child.isDestroyed() ||
    typeof parent.getNativeWindowHandle !== 'function' ||
    typeof child.getNativeWindowHandle !== 'function'
  ) {
    return false
  }
  const addon = loadMacClipAddon()
  if (!addon?.attachChildWindow) {
    return false
  }
  try {
    return Boolean(
      addon.attachChildWindow(parent.getNativeWindowHandle(), child.getNativeWindowHandle()),
    )
  } catch {
    return false
  }
}

/** Detaches a previously attached AppKit child window (`removeChildWindow:`). */
export function detachMacChildWindow(
  parent: BaseWindow | null,
  child: BaseWindow | null,
): boolean {
  if (
    process.platform !== 'darwin' ||
    !child ||
    child.isDestroyed() ||
    typeof child.getNativeWindowHandle !== 'function'
  ) {
    return false
  }
  const addon = loadMacClipAddon()
  if (!addon?.detachChildWindow) {
    return false
  }
  try {
    const parentHandle =
      parent && !parent.isDestroyed() && typeof parent.getNativeWindowHandle === 'function'
        ? parent.getNativeWindowHandle()
        : Buffer.alloc(0)
    return Boolean(addon.detachChildWindow(parentHandle, child.getNativeWindowHandle()))
  } catch {
    return false
  }
}

/** Checks whether `child` currently has `parent` set as its AppKit parentWindow. */
export function isMacChildWindowAttached(
  parent: BaseWindow | null,
  child: BaseWindow | null,
): boolean {
  if (
    process.platform !== 'darwin' ||
    !parent ||
    !child ||
    parent.isDestroyed() ||
    child.isDestroyed() ||
    typeof parent.getNativeWindowHandle !== 'function' ||
    typeof child.getNativeWindowHandle !== 'function'
  ) {
    return false
  }
  const addon = loadMacClipAddon()
  if (!addon?.isChildWindowAttached) {
    return false
  }
  try {
    return Boolean(
      addon.isChildWindowAttached(parent.getNativeWindowHandle(), child.getNativeWindowHandle()),
    )
  } catch {
    return false
  }
}

/**
 * Queries AppKit `-[NSWindow inLiveResize]` via `mac_clip.node`.
 * Returns `true`/`false` on macOS when available, or `null` when unavailable.
 */
export function queryMacWindowInLiveResize(win: BaseWindow | null): boolean | null {
  if (
    process.platform !== 'darwin' ||
    !win ||
    win.isDestroyed() ||
    typeof win.getNativeWindowHandle !== 'function'
  ) {
    return null
  }
  const addon = loadMacClipAddon()
  if (!addon?.isWindowInLiveResize) {
    return null
  }
  try {
    const result = addon.isWindowInLiveResize(win.getNativeWindowHandle())
    return typeof result === 'boolean' ? result : null
  } catch {
    return null
  }
}

export function registerMacMouseDragListener(
  listener: (isMouseUp: boolean) => void,
): () => void {
  if (process.platform !== 'darwin') {
    return () => {}
  }
  mouseDragListeners.add(listener)
  const addon = loadMacClipAddon()
  if (!mouseDragMonitorActive && addon?.startMouseDragMonitor) {
    mouseDragMonitorActive = addon.startMouseDragMonitor((isMouseUp) => {
      for (const cb of Array.from(mouseDragListeners)) {
        try {
          cb(Boolean(isMouseUp))
        } catch {
          // Ignore listener failure
        }
      }
    })
  }
  return () => {
    mouseDragListeners.delete(listener)
    if (mouseDragListeners.size === 0 && mouseDragMonitorActive) {
      mouseDragMonitorActive = false
      addon?.stopMouseDragMonitor?.()
    }
  }
}

const scrollSwipeListeners = new Set<(gesture: MacScrollSwipeGesture) => void>()
let scrollSwipeMonitorActive = false

/** Whether the native monitor is currently registered (always false off macOS). */
export function isMacScrollSwipeMonitorActive(): boolean {
  return scrollSwipeMonitorActive
}

/**
 * Subscribes to native trackpad scroll-gesture summaries (macOS only).
 * The monitor is observation-only: it never consumes the event, so page scrolling
 * behaves exactly as before. Returns an unsubscribe function.
 */
export function registerMacScrollSwipeListener(
  listener: (gesture: MacScrollSwipeGesture) => void,
): () => void {
  if (process.platform !== 'darwin') {
    return () => {}
  }
  scrollSwipeListeners.add(listener)
  const addon = loadMacClipAddon()
  if (!scrollSwipeMonitorActive) {
    if (!addon?.startScrollSwipeMonitor) {
      console.warn('[mac-clip] scroll-swipe monitor unavailable (addon or export missing)')
    } else {
      scrollSwipeMonitorActive = addon.startScrollSwipeMonitor((gesture) => {
        for (const cb of Array.from(scrollSwipeListeners)) {
          try {
            cb(gesture)
          } catch {
            // Ignore listener failure
          }
        }
      })
      console.log(
        `[mac-clip] scroll-swipe monitor ${scrollSwipeMonitorActive ? 'active' : 'failed to start'}`,
      )
    }
  }
  return () => {
    scrollSwipeListeners.delete(listener)
    if (scrollSwipeListeners.size === 0 && scrollSwipeMonitorActive) {
      scrollSwipeMonitorActive = false
      addon?.stopScrollSwipeMonitor?.()
      console.log('[mac-clip] scroll-swipe monitor stopped (no subscribers)')
    }
  }
}

/** Native modifier key codes understood by `startModifierGlideMonitor`. */
const MODIFIER_GLIDE_KEY_CODES: Record<MacModifierGlideKey, number> = {
  alt: 1,
  control: 2,
}

const modifierGlideListeners = new Set<(event: MacModifierGlideEvent) => void>()
let modifierGlideMonitorActive = false
let activeModifierGlideKey: MacModifierGlideKey | null = null

/** Whether the native modifier-glide monitor is currently registered (false off macOS). */
export function isMacModifierGlideMonitorActive(): boolean {
  return modifierGlideMonitorActive
}

/**
 * Subscribes to native macOS "single modifier held + pointer glide" boundaries.
 *
 * The monitor is installed only while at least one subscriber exists, and it is
 * observation-only: it never consumes the event, so typing, clicks, wheel scrolling
 * and the context menu are untouched. Subscribing with a different modifier restarts
 * the monitor (one native monitor can watch exactly one modifier).
 */
export function registerMacModifierGlideListener(
  key: MacModifierGlideKey,
  listener: (event: MacModifierGlideEvent) => void,
): () => void {
  if (process.platform !== 'darwin') {
    return () => {}
  }
  modifierGlideListeners.add(listener)
  const addon = loadMacClipAddon()

  const needsRestart = modifierGlideMonitorActive && activeModifierGlideKey !== key
  if (needsRestart && modifierGlideMonitorActive) {
    modifierGlideMonitorActive = false
    activeModifierGlideKey = null
    addon?.stopModifierGlideMonitor?.()
  }

  if (!modifierGlideMonitorActive) {
    if (!addon?.startModifierGlideMonitor) {
      console.warn('[mac-clip] modifier-glide monitor unavailable (addon or export missing)')
    } else {
      modifierGlideMonitorActive = addon.startModifierGlideMonitor(
        MODIFIER_GLIDE_KEY_CODES[key],
        (event) => {
          for (const cb of Array.from(modifierGlideListeners)) {
            try {
              cb(event)
            } catch {
              // Ignore listener failure
            }
          }
        },
      )
      activeModifierGlideKey = modifierGlideMonitorActive ? key : null
      console.log(
        `[mac-clip] modifier-glide monitor (${key}) ${modifierGlideMonitorActive ? 'active' : 'failed to start'}`,
      )
    }
  }

  return () => {
    modifierGlideListeners.delete(listener)
    if (modifierGlideListeners.size === 0 && modifierGlideMonitorActive) {
      modifierGlideMonitorActive = false
      activeModifierGlideKey = null
      addon?.stopModifierGlideMonitor?.()
      console.log('[mac-clip] modifier-glide monitor stopped (no subscribers)')
    }
  }
}
