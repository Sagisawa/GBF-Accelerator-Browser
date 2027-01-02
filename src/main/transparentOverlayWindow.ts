import path from 'node:path'
import { BaseWindow, BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { clampWindowOpacity } from '@shared/types'
import type { DiagnosticsSink } from './diagnostics'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import {
  isMacPrimaryMouseButtonPressed,
  registerMacMouseMoveListener,
  setMacWindowAcceptsMouseMoved,
  setMacWindowExcludedFromWindowsMenu,
} from './macClipHelper'
import { registerWinCursorMoveListener } from './winSnapHelper'
import { applyOpacityToWindow, setWindowOpacityFloor } from './windowOpacityController'

export function overlayBoundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/** Cursor sampling period for platforms without a native mouse-move hook. */
export const CURSOR_POLL_INTERVAL_MS = 80

/**
 * Windows has no counterpart to the macOS mouse-move monitor: once an overlay switches to
 * `setIgnoreMouseEvents(true, { forward: true })`, a stationary pointer produces no further
 * `mousemove` events, so renderer-side hit-testing can never re-enable click-through. A single
 * shared poller samples the real cursor position and fans it out to every subscribed overlay;
 * per-overlay de-duplication still lives in `forwardCursorAtScreenPoint`.
 */
export class CursorPollRegistry {
  private timer: NodeJS.Timeout | null = null
  private readonly listeners = new Set<(point: Electron.Point) => void>()

  constructor(
    private readonly readPoint: () => Electron.Point = () => screen.getCursorScreenPoint(),
    private readonly intervalMs: number = CURSOR_POLL_INTERVAL_MS,
  ) {}

  subscribe(listener: (point: Electron.Point) => void): () => void {
    this.listeners.add(listener)
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), this.intervalMs)
      this.timer.unref?.()
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    }
  }

  get subscriberCount(): number {
    return this.listeners.size
  }

  private tick(): void {
    if (this.listeners.size === 0) return
    let point: Electron.Point
    try {
      point = this.readPoint()
    } catch {
      // Screen APIs can throw during teardown; skip this sample.
      return
    }
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(point)
      } catch {
        // One failing overlay must not stall the remaining subscribers.
      }
    }
  }
}

const sharedCursorPoller = new CursorPollRegistry()

/** Overlays that forward mouse events need a cursor source; macOS has one, win32 does not. */
export function shouldPollCursor(platform: NodeJS.Platform, forwardMouseEvents: boolean): boolean {
  return platform === 'win32' && forwardMouseEvents
}

/**
 * macOS transparent child windows pass clicks/moves on alpha=0 pixels through to the parent
 * window even when `setIgnoreMouseEvents(false)` and do not reliably emit `mouseExited`, so
 * cursor forwarding must stay active while interactive (`mac_clip.mm` already suppresses callbacks
 * during button presses). Windows delivers native `WM_MOUSEMOVE`/`WM_MOUSELEAVE` across the full
 * HWND and must suppress the 80ms poller while interactive to avoid breaking drags.
 */
export function shouldForwardCursorWhileInteractive(platform: NodeJS.Platform): boolean {
  return platform === 'darwin'
}

export type OverlayCursorForwardEvent =
  | { type: 'move'; x: number; y: number }
  | { type: 'leave' }

/**
 * win32 only: mutually-exclusive silent click-through cursor strategies that replace
 * `setIgnoreMouseEvents(true, { forward: true })` (`WH_MOUSE_LL`) and non-interactive
 * `sendInputEvent({ type: 'mouseMove' })` so transparent overlays above `gameView` never
 * trigger Win32 `SetCursor(IDC_ARROW)` flicker against `gameView`'s active cursor.
 * - `'main-hit-test'` (paired with `shouldBeInteractiveAt`): hit-testing stays strictly in
 *   the main process and only switches interactive on target entry.
 * - `'ipc'`: pushes `OverlayCursorForwardEvent` samples to `channel` for dynamic DOM
 *   hit-testing (e.g. side bookmark strip) without invoking Chromium's input/cursor path.
 * - `'hybrid'`: combines `'main-hit-test'` (checked first via `shouldBeInteractiveAt`) with
 *   `'ipc'` forwarding gated by `shouldForwardIpcAt`, so blank central pixels produce zero
 *   IPC and zero `sendInputEvent` calls.
 */
export type WinClickThroughCursorMode =
  | { kind: 'main-hit-test' }
  | { kind: 'ipc'; channel: string }
  | {
      kind: 'hybrid'
      channel: string
      shouldForwardIpcAt: (localPoint: { x: number; y: number }) => boolean
    }

export interface TransparentOverlayWindowOptions {
  preloadDir: string
  rendererDir: string
  preloadFile: string
  htmlFile: string
  forwardMouseEvents?: boolean
  backgroundThrottling?: boolean
  raiseOnShow?: boolean
  /**
   * macOS only: defer showing a hidden `{ parent }` overlay while the parent window is
   * unfocused. Re-attaching/showing a hidden AppKit child window orders the parent group
   * forward above sibling windows (e.g. a newly opened external-site companion window).
   */
  deferShowWhenParentUnfocusedOnMac?: boolean
  alwaysOnTop?: boolean
  alwaysOnTopLevel?: 'floating' | 'pop-up-menu'
  visibleOnAllWorkspaces?: boolean
  diagnosticsSink?: DiagnosticsSink
  diagnosticsLabel?: string
  shouldBeInteractiveAt?: (localPoint: { x: number; y: number }) => boolean
  /**
   * Optional callback invoked whenever main-process hit-testing (`shouldBeInteractiveAt`)
   * evaluates the cursor. When set, the owner arbitrates `setInteractive(...)` instead of
   * letting `TransparentOverlayWindow` directly overwrite interactive state owned by another layer.
   */
  onMainHitTestChanged?: (hit: boolean) => void
  /**
   * win32 `'hybrid'` only: controls whether leaving `shouldBeInteractiveAt` while
   * `interactive && !interactionActive` auto-disarms back to click-through. Return `false`
   * when another layer (e.g. bookmark strip) currently owns interactive state.
   */
  shouldAutoDisarmOnMainHitTestLeave?: () => boolean
  /**
   * Called when an unfocused overlay force-disarms because the cursor moved outside bounds.
   * Owners should clear per-layer interactive flags and call `setInteractive(false)`.
   */
  onUnfocusedForceDisarm?: () => void
  /**
   * win32 only: when the cursor poller samples a point where `shouldBeInteractiveAt` is true,
   * flip the overlay interactive synchronously instead of waiting for a renderer IPC round-trip.
   * Prevents a quick press on a thin hit region from slipping through to the window underneath.
   */
  preArmInteractiveFromCursorPoll?: boolean
  /**
   * win32 only: silent click-through cursor strategy (see `WinClickThroughCursorMode`).
   * Omit to use the legacy `setIgnoreMouseEvents(true, { forward: true })` + `sendInputEvent` path.
   */
  winClickThroughCursorMode?: WinClickThroughCursorMode
  /**
   * Optional idle timeout (ms) after `hide()` before destroying the underlying BrowserWindow
   * to reclaim renderer memory. Keeps `disposed = false` so subsequent `init()`/`show()` calls
   * recreate the overlay seamlessly.
   */
  idleDestroyMs?: number
  onInteractiveChanged?: (interactive: boolean) => void
  onStaleInteractionEnd?: () => void
  onReady?: () => void
  onClosed?: () => void
}

const MAX_LOAD_RETRIES = 2
const MAX_RECREATE_ATTEMPTS = 2
const LOAD_RETRY_DELAY_MS = 250

export class TransparentOverlayWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly preloadFile: string
  private readonly htmlFile: string
  private forwardMouseEvents: boolean
  private backgroundThrottling: boolean
  private readonly raiseOnShow: boolean
  private readonly deferShowWhenParentUnfocusedOnMac: boolean
  private readonly alwaysOnTop: boolean
  private readonly alwaysOnTopLevel?: 'floating' | 'pop-up-menu'
  private readonly visibleOnAllWorkspaces: boolean
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly diagnosticsLabel: string
  private readonly shouldBeInteractiveAt?: (localPoint: { x: number; y: number }) => boolean
  private readonly onMainHitTestChanged?: (hit: boolean) => void
  private readonly shouldAutoDisarmOnMainHitTestLeave?: () => boolean
  private readonly onUnfocusedForceDisarm?: () => void
  private readonly preArmInteractiveFromCursorPoll: boolean
  private readonly winClickThroughCursorMode?: WinClickThroughCursorMode
  private readonly idleDestroyMs: number | null
  private readonly onInteractiveChanged?: (interactive: boolean) => void
  private readonly onStaleInteractionEnd?: () => void
  private readonly onReady?: () => void
  private readonly onClosed?: () => void

  private overlayWindow: BrowserWindow | null = null
  private parentWindow: BaseWindow | null = null
  private shown = false
  private ready = false
  private loadFailed = false
  private rendererGone = false
  private disposed = false
  private loadRetryCount = 0
  private recreateCount = 0
  private loadRetryTimer: NodeJS.Timeout | null = null
  private idleDestroyTimer: NodeJS.Timeout | null = null
  private lastBounds: Rectangle | null = null
  private interactive = false
  private interactionActive = false
  private opacity = 1
  private opacityFloor: number | null = null
  private cursorWasInside = false
  private cursorWasInIpcZone = false
  private lastForwardedLocal: { x: number; y: number } | null = null
  private unregisterMacMouseListener: (() => void) | null = null
  private unregisterWinParentCursorListener: (() => void) | null = null
  private unregisterWinOverlayCursorListener: (() => void) | null = null
  private usingNativeWinCursorWatch = false
  private nativeCursorResyncPending = false
  private isForwardingCursor = false
  private unregisterCursorPoller: (() => void) | null = null

  constructor(options: TransparentOverlayWindowOptions) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.preloadFile = options.preloadFile
    this.htmlFile = options.htmlFile
    this.forwardMouseEvents = options.forwardMouseEvents ?? true
    this.backgroundThrottling = options.backgroundThrottling ?? true
    this.raiseOnShow = options.raiseOnShow ?? false
    this.deferShowWhenParentUnfocusedOnMac = options.deferShowWhenParentUnfocusedOnMac ?? false
    this.alwaysOnTop = options.alwaysOnTop ?? false
    this.alwaysOnTopLevel = options.alwaysOnTopLevel
    this.visibleOnAllWorkspaces = options.visibleOnAllWorkspaces ?? false
    this.diagnosticsSink = options.diagnosticsSink
    this.diagnosticsLabel = options.diagnosticsLabel ?? options.htmlFile
    this.shouldBeInteractiveAt = options.shouldBeInteractiveAt
    this.onMainHitTestChanged = options.onMainHitTestChanged
    this.shouldAutoDisarmOnMainHitTestLeave = options.shouldAutoDisarmOnMainHitTestLeave
    this.onUnfocusedForceDisarm = options.onUnfocusedForceDisarm
    this.preArmInteractiveFromCursorPoll = Boolean(options.preArmInteractiveFromCursorPoll)
    this.winClickThroughCursorMode = options.winClickThroughCursorMode
    this.idleDestroyMs =
      typeof options.idleDestroyMs === 'number' &&
      Number.isFinite(options.idleDestroyMs) &&
      options.idleDestroyMs > 0
        ? options.idleDestroyMs
        : null
    this.onInteractiveChanged = options.onInteractiveChanged
    this.onStaleInteractionEnd = options.onStaleInteractionEnd
    this.onReady = options.onReady
    this.onClosed = options.onClosed
  }

  init(parent?: BaseWindow): void {
    this.clearIdleDestroyTimer()
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return
    }
    this.disposed = false
    this.shown = false
    this.clearLoadRetryTimer()
    this.loadFailed = false
    this.rendererGone = false
    this.loadRetryCount = 0

    const overlay = new BrowserWindow({
      ...(parent ? { parent } : {}),
      show: false,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      // Keep `minimizable: true` on Windows: Electron 45.8.3 / Chromium 156 flips the
      // whole process from `gpu_compositing: enabled` to `disabled_software` (`webgl:
      // enabled_readback`) under `--disable-direct-composition` when any frameless
      // transparent window with `alwaysOnTop` (at creation or via `setAlwaysOnTop`)
      // sets `minimizable: false`, regardless of `focusable` or `parent`.
      minimizable: process.platform === 'win32',
      maximizable: false,
      closable: false,
      focusable: false,
      ...(process.platform === 'darwin' ? { acceptFirstMouse: true } : {}),
      skipTaskbar: true,
      hasShadow: false,
      ...(this.alwaysOnTop ? { alwaysOnTop: true } : {}),
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.preloadDir, this.preloadFile),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        ...(this.backgroundThrottling ? {} : { backgroundThrottling: false }),
      },
    })

    if (this.alwaysOnTop) {
      overlay.setAlwaysOnTop(true, this.alwaysOnTopLevel ?? 'floating')
    } else if (parent && !parent.isDestroyed() && typeof parent.isAlwaysOnTop === 'function' && parent.isAlwaysOnTop()) {
      overlay.setAlwaysOnTop(true, this.alwaysOnTopLevel ?? 'floating')
    }
    const parentOpacity =
      parent && !parent.isDestroyed() && typeof parent.getOpacity === 'function'
        ? parent.getOpacity()
        : undefined
    const initialOpacity =
      typeof parentOpacity === 'number' && Number.isFinite(parentOpacity)
        ? parentOpacity
        : this.opacity
    this.opacity = initialOpacity
    if (this.opacityFloor !== null) {
      setWindowOpacityFloor(overlay, this.opacityFloor)
    }
    if (process.platform === 'win32') {
      // Force an initial setOpacity() even at 1.0 so Chromium locks WS_EX_LAYERED / LWA_ALPHA:
      // under DirectComposition it prevents setIgnoreMouseEvents from toggling WS_EX_LAYERED,
      // and under non-DirectComposition paths (`--use-angle=gl` or `--disable-direct-composition`)
      // it prevents invisible first-show overlays.
      // `applyOpacityToWindow` clamps against `this.opacityFloor` internally.
      applyOpacityToWindow(overlay, initialOpacity, { force: true })
    } else {
      const effectiveInitialOpacity =
        this.opacityFloor !== null
          ? Math.max(this.opacityFloor, clampWindowOpacity(initialOpacity))
          : initialOpacity
      if (effectiveInitialOpacity < 1) {
        applyOpacityToWindow(overlay, initialOpacity)
      }
    }
    if (!this.backgroundThrottling && typeof overlay.webContents.setBackgroundThrottling === 'function') {
      overlay.webContents.setBackgroundThrottling(false)
    }
    if (this.visibleOnAllWorkspaces && process.platform === 'darwin' && typeof overlay.setVisibleOnAllWorkspaces === 'function') {
      // Plain all-Spaces visibility only. Never pass `visibleOnFullScreen`: macOS Electron
      // implements it by demoting the whole process to the accessory (UIElement) activation
      // policy, which strips the Dock icon for the rest of the session, resets a dev Dock
      // icon to Electron's default, and drops our windows behind other apps. A transient
      // notice only needs to be on top while it is shown, not above full-screen Spaces.
      overlay.setVisibleOnAllWorkspaces(true)
    }
    this.applyIgnoreMouseEvents(overlay, false)
    overlay.setMenuBarVisibility(false)
    applyLocalWindowNavigationGuards(
      overlay.webContents,
      resolveLocalRendererUrl(this.rendererDir, this.htmlFile),
    )
    setMacWindowExcludedFromWindowsMenu(overlay, true)

    overlay.webContents.on('did-finish-load', () => {
      if (this.overlayWindow !== overlay || this.disposed) return
      this.ready = true
      this.loadFailed = false
      this.rendererGone = false
      this.loadRetryCount = 0
      if (this.diagnosticsSink?.isEnabled()) {
        this.diagnosticsSink({
          category: 'app',
          event: 'overlay-ready',
          data: { overlay: this.diagnosticsLabel },
        })
      }
      this.onReady?.()
      if (this.usingNativeWinCursorWatch && this.isVisible()) {
        this.scheduleNativeCursorResync()
      }
    })

    overlay.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3 || this.overlayWindow !== overlay || this.disposed) {
          return
        }
        this.ready = false
        this.loadFailed = true
        if (this.diagnosticsSink?.isEnabled()) {
          this.diagnosticsSink({
            category: 'error',
            event: 'overlay-did-fail-load',
            data: {
              overlay: this.diagnosticsLabel,
              errorCode,
              errorDescription,
              retryCount: this.loadRetryCount,
            },
          })
        }
        if (this.loadRetryCount < MAX_LOAD_RETRIES) {
          this.loadRetryCount += 1
          this.clearLoadRetryTimer()
          this.loadRetryTimer = setTimeout(() => {
            this.loadRetryTimer = null
            if (this.disposed || this.overlayWindow !== overlay || overlay.isDestroyed()) return
            this.loadContent(overlay)
          }, LOAD_RETRY_DELAY_MS)
          this.loadRetryTimer.unref?.()
        }
      },
    )

    overlay.webContents.on('render-process-gone', (_event, details) => {
      if (this.overlayWindow !== overlay || this.disposed) return
      this.ready = false
      this.rendererGone = true
      const payload = {
        category: 'error' as const,
        event: 'overlay-render-process-gone',
        data: {
          overlay: this.diagnosticsLabel,
          reason: details.reason,
          exitCode: details.exitCode,
          recreateCount: this.recreateCount,
        },
      }
      if (this.diagnosticsSink?.isEnabled()) {
        this.diagnosticsSink(payload)
      } else {
        this.diagnosticsSink?.recordPassiveCrash?.(payload)
      }
      this.tryRecreateOverlay()
    })

    overlay.on('show', () => {
      if (this.overlayWindow !== overlay || this.disposed || this.shown) return
      // OS (e.g. parent minimize -> restore) resurfaced an explicitly hidden child overlay.
      if (!overlay.isDestroyed() && overlay.isVisible()) {
        overlay.hide()
      }
    })

    overlay.on('closed', () => {
      if (this.overlayWindow !== overlay) return
      setWindowOpacityFloor(overlay, null)
      this.opacityFloor = null
      this.clearLoadRetryTimer()
      this.clearIdleDestroyTimer()
      this.stopCursorTracking()
      this.cursorWasInside = false
      this.cursorWasInIpcZone = false
      this.lastForwardedLocal = null
      this.overlayWindow = null
      this.parentWindow = null
      this.shown = false
      this.ready = false
      this.loadFailed = false
      this.rendererGone = false
      this.lastBounds = null
      this.interactive = false
      this.interactionActive = false
      this.onClosed?.()
    })

    this.parentWindow = parent ?? null
    this.overlayWindow = overlay
    this.loadContent(overlay)
    if (process.platform === 'darwin' && this.forwardMouseEvents) {
      if (parent && !parent.isDestroyed()) {
        setMacWindowAcceptsMouseMoved(parent, true)
      }
      setMacWindowAcceptsMouseMoved(overlay, true)
    }
  }

  private loadContent(overlay: BrowserWindow): void {
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const overlayUrl = new URL(this.htmlFile, rendererUrl).toString()
      void overlay.loadURL(overlayUrl)
    } else {
      void overlay.loadFile(path.join(this.rendererDir, this.htmlFile))
    }
  }

  private clearLoadRetryTimer(): void {
    if (this.loadRetryTimer) {
      clearTimeout(this.loadRetryTimer)
      this.loadRetryTimer = null
    }
  }

  private clearIdleDestroyTimer(): void {
    if (this.idleDestroyTimer) {
      clearTimeout(this.idleDestroyTimer)
      this.idleDestroyTimer = null
    }
  }

  private scheduleIdleDestroy(): void {
    if (
      this.idleDestroyMs === null ||
      this.disposed ||
      this.shown ||
      this.interactive ||
      this.interactionActive ||
      !this.overlayWindow ||
      this.overlayWindow.isDestroyed()
    ) {
      this.clearIdleDestroyTimer()
      return
    }
    // Preserve an already-running countdown so repeated hide()/syncLayout() calls while hidden
    // (e.g. window move/focus/blur/navigation while bookmarks are disabled) never starve recycling.
    if (this.idleDestroyTimer) {
      return
    }
    this.idleDestroyTimer = setTimeout(() => {
      this.idleDestroyTimer = null
      this.recycleIfHidden()
    }, this.idleDestroyMs)
    this.idleDestroyTimer.unref?.()
  }

  /**
   * Immediately destroys a currently hidden, non-interactive overlay window to reclaim renderer
   * memory without permanently disposing this host. Subsequent `init()` calls recreate cleanly.
   */
  recycleIfHidden(): boolean {
    this.clearIdleDestroyTimer()
    if (
      this.disposed ||
      this.shown ||
      this.interactive ||
      this.interactionActive ||
      !this.overlayWindow ||
      this.overlayWindow.isDestroyed()
    ) {
      return false
    }
    this.recreateCount = 0
    this.overlayWindow.destroy()
    return true
  }

  private tryRecreateOverlay(): boolean {
    if (this.disposed || this.recreateCount >= MAX_RECREATE_ATTEMPTS) {
      return false
    }
    const parent = this.parentWindow
    if (parent && parent.isDestroyed()) {
      return false
    }
    const savedBounds = this.lastBounds ? { ...this.lastBounds } : null
    const wasVisible = this.isVisible()
    const prev = this.overlayWindow
    this.recreateCount += 1
    this.clearLoadRetryTimer()
    this.clearIdleDestroyTimer()
    this.stopCursorTracking()
    this.overlayWindow = null
    this.shown = false
    this.ready = false
    this.loadFailed = false
    this.rendererGone = false
    this.lastBounds = null
    // `overlayWindow` is detached before `destroy()`, so the old window's `closed` handler
    // bails out on its identity check and never resets interaction state or lets derived
    // overlays (bookmark / floating ball / immersive handle) drop their caches. Do both
    // explicitly here, otherwise the rebuilt window comes back blank and click-through.
    this.interactive = false
    this.interactionActive = false
    this.cursorWasInside = false
    this.cursorWasInIpcZone = false
    this.lastForwardedLocal = null
    this.opacityFloor = null
    this.onClosed?.()
    if (prev && !prev.isDestroyed()) {
      setWindowOpacityFloor(prev, null)
      prev.destroy()
    }
    this.init(parent ?? undefined)
    if (savedBounds) {
      this.setBoundsIfChanged(savedBounds)
    }
    if (wasVisible) {
      this.showInactive()
    }
    return this.isAlive()
  }

  recoverIfNeeded(): void {
    if (this.disposed) return
    if (this.rendererGone) {
      this.tryRecreateOverlay()
      return
    }
    if (
      this.loadFailed &&
      !this.loadRetryTimer &&
      this.overlayWindow &&
      !this.overlayWindow.isDestroyed() &&
      !this.overlayWindow.webContents.isDestroyed()
    ) {
      this.loadFailed = false
      this.loadContent(this.overlayWindow)
    }
  }

  private startCursorTracking(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed() || !this.forwardMouseEvents) {
      return
    }
    if (process.platform === 'darwin') {
      if (!this.unregisterMacMouseListener) {
        this.unregisterMacMouseListener = registerMacMouseMoveListener(() => {
          this.forwardCursorAtScreenPoint(screen.getCursorScreenPoint())
        })
      }
      return
    }
    if (shouldPollCursor(process.platform, this.forwardMouseEvents)) {
      if (this.usingNativeWinCursorWatch || this.unregisterCursorPoller) {
        return
      }
      // Parented overlays (floating ball, bookmark bar, immersive handle) stay inside
      // parentWindow, so native per-window Win32 cursor messages replace the 80ms timer.
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        const onNativeMove = (): void => {
          this.forwardCursorAtScreenPoint(screen.getCursorScreenPoint())
        }
        const unregisterParent = registerWinCursorMoveListener(this.parentWindow, onNativeMove)
        if (unregisterParent) {
          this.unregisterWinParentCursorListener = unregisterParent
          this.unregisterWinOverlayCursorListener = registerWinCursorMoveListener(
            this.overlayWindow,
            onNativeMove,
          )
          this.usingNativeWinCursorWatch = true
          this.scheduleNativeCursorResync()
          return
        }
      }
      this.unregisterCursorPoller = sharedCursorPoller.subscribe((point) => {
        this.forwardCursorAtScreenPoint(point)
      })
    }
  }

  private stopCursorTracking(): void {
    this.unregisterMacMouseListener?.()
    this.unregisterMacMouseListener = null
    this.unregisterWinParentCursorListener?.()
    this.unregisterWinParentCursorListener = null
    this.unregisterWinOverlayCursorListener?.()
    this.unregisterWinOverlayCursorListener = null
    this.usingNativeWinCursorWatch = false
    this.nativeCursorResyncPending = false
    this.unregisterCursorPoller?.()
    this.unregisterCursorPoller = null
  }

  private scheduleNativeCursorResync(): void {
    if (!this.usingNativeWinCursorWatch || this.nativeCursorResyncPending) return
    this.nativeCursorResyncPending = true
    queueMicrotask(() => {
      if (!this.nativeCursorResyncPending) return
      this.nativeCursorResyncPending = false
      if (!this.usingNativeWinCursorWatch || this.disposed || !this.isVisible()) return
      try {
        this.forwardCursorAtScreenPoint(screen.getCursorScreenPoint())
      } catch {
        // Screen APIs can throw during teardown; skip this sample.
      }
    })
  }

  /**
   * Schedules a single microtask cursor re-evaluation when a shared host window stays visible
   * across a layer visibility edge or gesture end on Win32 native `attachCursorWatch`.
   */
  resyncNativeCursor(): void {
    if (!this.usingNativeWinCursorWatch || !this.isVisible() || !this.isReady()) return
    this.scheduleNativeCursorResync()
  }

  /**
   * Clears the non-interactive IPC cursor de-duplication cache so a hidden or interrupted layer
   * re-evaluates a stationary pointer without disturbing `cursorWasInside` leave tracking.
   */
  resetIpcCursorForwardCache(): void {
    this.cursorWasInIpcZone = false
    this.lastForwardedLocal = null
  }

  isAlive(): boolean {
    return Boolean(this.overlayWindow && !this.overlayWindow.isDestroyed())
  }

  isReady(): boolean {
    return Boolean(
      this.ready &&
        this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        !this.overlayWindow.webContents.isDestroyed(),
    )
  }

  isVisible(): boolean {
    return Boolean(
      this.shown &&
        this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        this.overlayWindow.isVisible(),
    )
  }

  ownsWebContents(wc: WebContents): boolean {
    return Boolean(
      this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        this.overlayWindow.webContents === wc,
    )
  }

  syncAlwaysOnTop(alwaysOnTop: boolean, level: 'floating' | 'pop-up-menu' = 'floating'): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (alwaysOnTop) {
      this.overlayWindow.setAlwaysOnTop(true, level)
    } else {
      this.overlayWindow.setAlwaysOnTop(false)
    }
  }

  syncOpacity(opacity: number): void {
    this.opacity = opacity
    applyOpacityToWindow(this.overlayWindow, opacity)
  }

  setOpacityFloor(floor: number | null): void {
    this.opacityFloor = floor === null ? null : clampWindowOpacity(floor)
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      setWindowOpacityFloor(this.overlayWindow, this.opacityFloor)
      applyOpacityToWindow(this.overlayWindow, this.opacity)
    }
  }

  isInteractive(): boolean {
    return this.interactive
  }

  setBackgroundThrottling(throttled: boolean): void {
    const next = Boolean(throttled)
    if (this.backgroundThrottling === next) return
    this.backgroundThrottling = next
    if (
      this.overlayWindow &&
      !this.overlayWindow.isDestroyed() &&
      !this.overlayWindow.webContents.isDestroyed() &&
      typeof this.overlayWindow.webContents.setBackgroundThrottling === 'function'
    ) {
      this.overlayWindow.webContents.setBackgroundThrottling(next)
    }
  }

  raiseIfParentFocused(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (
      typeof this.overlayWindow.moveTop === 'function' &&
      !this.isParentWindowUnfocused()
    ) {
      this.overlayWindow.moveTop()
    }
  }

  setForwardMouseEvents(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.forwardMouseEvents === next) return
    this.forwardMouseEvents = next
    if (!next) {
      this.stopCursorTracking()
      this.cursorWasInside = false
      this.cursorWasInIpcZone = false
      this.lastForwardedLocal = null
      if (this.interactive) {
        this.setInteractive(false)
      } else if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
        this.applyIgnoreMouseEvents(this.overlayWindow, false)
      }
      return
    }
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      if (process.platform === 'darwin') {
        if (this.parentWindow && !this.parentWindow.isDestroyed()) {
          setMacWindowAcceptsMouseMoved(this.parentWindow, true)
        }
        setMacWindowAcceptsMouseMoved(this.overlayWindow, true)
      }
      this.applyIgnoreMouseEvents(this.overlayWindow, this.interactive)
      if (this.isVisible()) {
        this.startCursorTracking()
      }
    }
  }

  getBounds(): Rectangle | null {
    if (process.platform === 'darwin' && this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow.getBounds()
    }
    if (this.lastBounds) return { ...this.lastBounds }
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return null
    return this.overlayWindow.getBounds()
  }

  setInteractionActive(active: boolean): void {
    const wasActive = this.interactionActive
    this.interactionActive = active
    if (active) {
      this.clearIdleDestroyTimer()
    } else if (!this.shown && !this.interactive) {
      this.scheduleIdleDestroy()
    }
    if (wasActive && !active && this.usingNativeWinCursorWatch && this.isVisible()) {
      this.scheduleNativeCursorResync()
    }
  }

  setInteractive(interactive: boolean): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (this.interactive === interactive) return
    this.interactive = interactive
    if (interactive) {
      this.clearIdleDestroyTimer()
    } else if (!this.shown && !this.interactionActive) {
      this.scheduleIdleDestroy()
    }
    if (!interactive) {
      // Dropping the last forwarded point makes the next cursor sample re-deliver a `mouseMove`
      // even though the pointer never moved. Without this, the renderer never re-runs its hit
      // test and the overlay stays click-through forever after a single click.
      this.lastForwardedLocal = null
    } else if (shouldForwardCursorWhileInteractive(process.platform)) {
      // Mark the pointer as inside so leaving to transparent/outer regions dispatches mouseLeave
      // even if interactive mode was triggered by a native enter event without a forwarded move.
      this.cursorWasInside = true
    } else {
      // Native OS events reach the overlay while interactive; discard any synthetic cursor state.
      this.cursorWasInside = false
      this.cursorWasInIpcZone = false
      this.lastForwardedLocal = null
    }
    this.applyIgnoreMouseEvents(this.overlayWindow, interactive)
    this.onInteractiveChanged?.(interactive)
    if (
      !interactive &&
      !this.isForwardingCursor &&
      !this.preArmInteractiveFromCursorPoll &&
      !this.isWinMainProcessHitTestOnly() &&
      !this.isWinHybridClickThrough() &&
      this.usingNativeWinCursorWatch &&
      this.isVisible()
    ) {
      this.scheduleNativeCursorResync()
    }
  }

  setBoundsIfChanged(targetBounds: Rectangle): boolean {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return false
    if (process.platform === 'darwin') {
      // Check live Cocoa bounds rather than a cached delta against parentWindow: if AppKit
      // already translated the `{ parent }` child window in lockstep we skip `setBounds`, and
      // if the child drifted or was hidden during a parent drag we immediately re-align it.
      const actualBounds = this.overlayWindow.getBounds()
      if (overlayBoundsEqual(actualBounds, targetBounds)) {
        this.lastBounds = { ...targetBounds }
        return false
      }
      this.overlayWindow.setBounds(targetBounds)
      this.lastBounds = { ...targetBounds }
      return true
    }
    if (overlayBoundsEqual(this.lastBounds, targetBounds)) {
      return false
    }
    this.overlayWindow.setBounds(targetBounds)
    this.lastBounds = { ...targetBounds }
    return true
  }

  private isParentWindowUnfocused(): boolean {
    return Boolean(
      this.parentWindow &&
        !this.parentWindow.isDestroyed() &&
        typeof this.parentWindow.isFocused === 'function' &&
        !this.parentWindow.isFocused(),
    )
  }

  private isParentWindowHiddenOrMinimized(): boolean {
    const parent = this.parentWindow
    if (!parent) return false
    if (parent.isDestroyed()) return true
    if (typeof parent.isMinimized === 'function' && parent.isMinimized()) {
      return true
    }
    if (typeof parent.isVisible === 'function' && !parent.isVisible()) {
      return true
    }
    return false
  }

  showInactive(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (this.isParentWindowHiddenOrMinimized()) return
    const wasVisible = this.overlayWindow.isVisible()
    if (
      !wasVisible &&
      this.deferShowWhenParentUnfocusedOnMac &&
      process.platform === 'darwin' &&
      this.isParentWindowUnfocused()
    ) {
      return
    }
    if (
      !this.alwaysOnTop &&
      this.parentWindow &&
      !this.parentWindow.isDestroyed() &&
      typeof this.parentWindow.isAlwaysOnTop === 'function' &&
      typeof this.overlayWindow.isAlwaysOnTop === 'function'
    ) {
      const parentOnTop = this.parentWindow.isAlwaysOnTop()
      if (parentOnTop !== this.overlayWindow.isAlwaysOnTop()) {
        this.overlayWindow.setAlwaysOnTop(parentOnTop, this.alwaysOnTopLevel ?? 'floating')
      }
    }
    this.clearIdleDestroyTimer()
    this.shown = true
    if (
      !this.backgroundThrottling &&
      typeof this.overlayWindow.webContents.setBackgroundThrottling === 'function'
    ) {
      this.overlayWindow.webContents.setBackgroundThrottling(false)
    }
    if (!wasVisible) {
      this.overlayWindow.showInactive()
      if (
        this.raiseOnShow &&
        typeof this.overlayWindow.moveTop === 'function' &&
        !this.isParentWindowUnfocused()
      ) {
        this.overlayWindow.moveTop()
      }
    }
    this.startCursorTracking()
  }

  hide(): void {
    const wasShown = this.shown
    this.shown = false
    this.stopCursorTracking()
    this.cursorWasInside = false
    this.cursorWasInIpcZone = false
    this.lastForwardedLocal = null
    this.interactionActive = false
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    // When a parent window minimizes, macOS AppKit / Win32 may hide child/owned overlays before
    // our `minimize` listener runs (`isVisible()` is already false). Still issue `hide()` once
    // when previously shown so the OS does not auto-resurface the overlay without cursor tracking.
    if (this.overlayWindow.isVisible() || wasShown) {
      this.overlayWindow.hide()
    }
    if (
      !this.backgroundThrottling &&
      typeof this.overlayWindow.webContents.setBackgroundThrottling === 'function'
    ) {
      this.overlayWindow.webContents.setBackgroundThrottling(true)
    }
    this.scheduleIdleDestroy()
  }

  send(channel: string, payload: unknown): boolean {
    if (!this.isReady()) return false
    this.overlayWindow!.webContents.send(channel, payload)
    return true
  }

  dispose(): void {
    this.disposed = true
    this.clearLoadRetryTimer()
    this.clearIdleDestroyTimer()
    this.stopCursorTracking()
    this.cursorWasInside = false
    this.cursorWasInIpcZone = false
    this.lastForwardedLocal = null
    this.interactionActive = false
    this.opacityFloor = null
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      setWindowOpacityFloor(this.overlayWindow, null)
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.parentWindow = null
    this.shown = false
    this.ready = false
    this.loadFailed = false
    this.rendererGone = false
    this.recreateCount = 0
    this.lastBounds = null
    this.interactive = false
  }

  private forwardCursorAtScreenPoint(pt: Electron.Point): void {
    if (
      !this.isReady() ||
      !this.isVisible() ||
      !this.overlayWindow ||
      this.overlayWindow.isDestroyed()
    ) {
      this.cursorWasInside = false
      this.cursorWasInIpcZone = false
      this.lastForwardedLocal = null
      return
    }
    const wc = this.overlayWindow.webContents
    if (wc.isDestroyed()) return
    this.isForwardingCursor = true
    try {
      this.forwardCursorAtScreenPointInner(pt, wc)
    } finally {
      this.isForwardingCursor = false
    }
  }

  private forwardCursorAtScreenPointInner(pt: Electron.Point, wc: WebContents): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    let bounds = this.getBounds() ?? this.overlayWindow.getBounds()
    let inside =
      pt.x >= bounds.x &&
      pt.x < bounds.x + bounds.width &&
      pt.y >= bounds.y &&
      pt.y < bounds.y + bounds.height

    if (this.interactive && !shouldForwardCursorWhileInteractive(process.platform)) {
      const localX = Math.max(0, Math.min(Math.max(0, bounds.width - 1), Math.round(pt.x - bounds.x)))
      const localY = Math.max(0, Math.min(Math.max(0, bounds.height - 1), Math.round(pt.y - bounds.y)))
      const hybridMode = this.getWinHybridClickThroughMode()
      this.cursorWasInside = false
      this.lastForwardedLocal = null
      if (
        (this.preArmInteractiveFromCursorPoll || this.isWinMainProcessHitTestOnly() || hybridMode) &&
        this.shouldBeInteractiveAt &&
        !this.interactionActive
      ) {
        const allowAutoDisarm = hybridMode
          ? (this.shouldAutoDisarmOnMainHitTestLeave?.() ?? true)
          : true
        if (allowAutoDisarm) {
          const stillOverTarget = inside && this.shouldBeInteractiveAt({ x: localX, y: localY })
          if (!stillOverTarget) {
            const enteringIpcZone = Boolean(
              hybridMode && inside && hybridMode.shouldForwardIpcAt({ x: localX, y: localY }),
            )
            if (enteringIpcZone && hybridMode) {
              // Deliver a mouseMove before disarming to clear :hover without emitting an
              // out-of-order mouseLeave that could race and close the newly entered IPC layer.
              wc.sendInputEvent({ type: 'mouseMove', x: localX, y: localY })
              this.notifyMainHitTestChanged(false)
              if (!this.interactive) {
                this.cursorWasInIpcZone = true
                this.lastForwardedLocal = { x: localX, y: localY }
                wc.send(hybridMode.channel, {
                  type: 'move',
                  x: localX,
                  y: localY,
                } satisfies OverlayCursorForwardEvent)
              }
              return
            }
            this.notifyMainHitTestChanged(false)
            if (!this.interactive) {
              this.dispatchLeaveToOverlay(wc, { fromInteractive: true })
            }
            return
          }
          return
        }
      }
      // Un-wedge an occluded unfocused overlay if the cursor moved outside its bounds
      // and never delivered native mouseleave, while leaving focused drags and inside clicks intact.
      if (
        !inside &&
        !this.interactionActive &&
        this.isParentWindowUnfocused()
      ) {
        if (this.onUnfocusedForceDisarm) {
          this.onUnfocusedForceDisarm()
        }
        if (this.interactive) {
          this.setInteractive(false)
        }
        this.dispatchLeaveToOverlay(wc, {
          fromInteractive: true,
          forceIpcLeave: Boolean(hybridMode),
        })
      }
      return
    }

    if (process.platform === 'darwin') {
      if (isMacPrimaryMouseButtonPressed()) {
        return
      }
      if (this.interactionActive) {
        this.interactionActive = false
        this.onStaleInteractionEnd?.()
        if (!this.overlayWindow || this.overlayWindow.isDestroyed() || !this.isVisible()) {
          return
        }
        bounds = this.getBounds() ?? this.overlayWindow.getBounds()
        inside =
          pt.x >= bounds.x &&
          pt.x < bounds.x + bounds.width &&
          pt.y >= bounds.y &&
          pt.y < bounds.y + bounds.height
      }
    }

    if (inside) {
      this.cursorWasInside = true
      const localX = Math.max(0, Math.min(Math.max(0, bounds.width - 1), Math.round(pt.x - bounds.x)))
      const localY = Math.max(0, Math.min(Math.max(0, bounds.height - 1), Math.round(pt.y - bounds.y)))
      const hybridMode = this.getWinHybridClickThroughMode()
      if (process.platform === 'darwin' && this.shouldBeInteractiveAt && !this.interactionActive) {
        const shouldInteract = this.shouldBeInteractiveAt({ x: localX, y: localY })
        if (this.onMainHitTestChanged) {
          this.onMainHitTestChanged(shouldInteract)
        } else if (shouldInteract !== this.interactive) {
          this.setInteractive(shouldInteract)
        }
      } else if (hybridMode) {
        if (
          !this.interactive &&
          !this.interactionActive &&
          this.shouldBeInteractiveAt!({ x: localX, y: localY })
        ) {
          if (this.cursorWasInIpcZone) {
            this.cursorWasInIpcZone = false
            wc.send(hybridMode.channel, { type: 'leave' } satisfies OverlayCursorForwardEvent)
          }
          this.notifyMainHitTestChanged(true)
          if (this.interactive) {
            wc.sendInputEvent({ type: 'mouseMove', x: localX, y: localY })
          }
          return
        }
        if (hybridMode.shouldForwardIpcAt({ x: localX, y: localY })) {
          this.cursorWasInIpcZone = true
          if (
            this.lastForwardedLocal &&
            this.lastForwardedLocal.x === localX &&
            this.lastForwardedLocal.y === localY
          ) {
            return
          }
          this.lastForwardedLocal = { x: localX, y: localY }
          wc.send(hybridMode.channel, {
            type: 'move',
            x: localX,
            y: localY,
          } satisfies OverlayCursorForwardEvent)
        } else {
          this.lastForwardedLocal = null
          if (this.cursorWasInIpcZone) {
            this.cursorWasInIpcZone = false
            wc.send(hybridMode.channel, { type: 'leave' } satisfies OverlayCursorForwardEvent)
          }
        }
        return
      } else if (this.isWinMainProcessHitTestOnly()) {
        if (
          !this.interactive &&
          !this.interactionActive &&
          this.shouldBeInteractiveAt!({ x: localX, y: localY })
        ) {
          this.notifyMainHitTestChanged(true)
          if (this.interactive) {
            wc.sendInputEvent({ type: 'mouseMove', x: localX, y: localY })
          }
        }
        return
      } else if (
        this.preArmInteractiveFromCursorPoll &&
        this.shouldBeInteractiveAt &&
        !this.interactive &&
        !this.interactionActive &&
        this.shouldBeInteractiveAt({ x: localX, y: localY })
      ) {
        // win32: arm immediately; native WM_MOUSEMOVE/WM_MOUSELEAVE handles disarming afterwards.
        this.notifyMainHitTestChanged(true)
      }
      if (
        this.lastForwardedLocal &&
        this.lastForwardedLocal.x === localX &&
        this.lastForwardedLocal.y === localY
      ) {
        return
      }
      this.lastForwardedLocal = { x: localX, y: localY }
      const winCursorChannel = this.getWinCursorIpcChannel()
      if (winCursorChannel) {
        wc.send(winCursorChannel, {
          type: 'move',
          x: localX,
          y: localY,
        } satisfies OverlayCursorForwardEvent)
      } else {
        wc.sendInputEvent({ type: 'mouseMove', x: localX, y: localY })
      }
      return
    }

    if (this.cursorWasInside || this.cursorWasInIpcZone) {
      const hadIpcZone = this.cursorWasInIpcZone
      this.cursorWasInside = false
      this.cursorWasInIpcZone = false
      this.lastForwardedLocal = null
      if (
        process.platform === 'darwin' &&
        this.shouldBeInteractiveAt &&
        !this.interactionActive &&
        this.interactive
      ) {
        if (this.isParentWindowUnfocused() && this.onUnfocusedForceDisarm) {
          this.onUnfocusedForceDisarm()
          if (this.interactive) {
            this.setInteractive(false)
          }
        } else {
          this.notifyMainHitTestChanged(false)
        }
      }
      this.dispatchLeaveToOverlay(wc, {
        fromInteractive: false,
        forceIpcLeave: hadIpcZone,
      })
    }
  }

  private notifyMainHitTestChanged(hit: boolean): void {
    if (this.onMainHitTestChanged) {
      this.onMainHitTestChanged(hit)
      return
    }
    this.setInteractive(hit)
  }

  private dispatchLeaveToOverlay(
    wc: WebContents,
    options: { fromInteractive: boolean; forceIpcLeave?: boolean },
  ): void {
    const hybridMode = this.getWinHybridClickThroughMode()
    if (hybridMode) {
      if (options.forceIpcLeave || this.cursorWasInIpcZone) {
        this.cursorWasInIpcZone = false
        wc.send(hybridMode.channel, { type: 'leave' } satisfies OverlayCursorForwardEvent)
      }
      if (options.fromInteractive) {
        wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
      }
      return
    }
    const winCursorChannel = this.getWinCursorIpcChannel()
    if (winCursorChannel) {
      wc.send(winCursorChannel, { type: 'leave' } satisfies OverlayCursorForwardEvent)
      return
    }
    if (this.isWinMainProcessHitTestOnly()) {
      if (options.fromInteractive) {
        wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
      }
      return
    }
    wc.sendInputEvent({ type: 'mouseMove', x: -1, y: -1 })
    wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
  }

  private isWinMainProcessHitTestOnly(): boolean {
    return (
      process.platform === 'win32' &&
      this.winClickThroughCursorMode?.kind === 'main-hit-test' &&
      Boolean(this.shouldBeInteractiveAt)
    )
  }

  private getWinHybridClickThroughMode(): Extract<
    WinClickThroughCursorMode,
    { kind: 'hybrid' }
  > | null {
    if (
      process.platform !== 'win32' ||
      this.winClickThroughCursorMode?.kind !== 'hybrid' ||
      !this.winClickThroughCursorMode.channel ||
      !this.shouldBeInteractiveAt
    ) {
      return null
    }
    return this.winClickThroughCursorMode
  }

  private isWinHybridClickThrough(): boolean {
    return this.getWinHybridClickThroughMode() !== null
  }

  private getWinCursorIpcChannel(): string | null {
    if (process.platform !== 'win32') {
      return null
    }
    if (
      this.winClickThroughCursorMode?.kind === 'ipc' ||
      this.winClickThroughCursorMode?.kind === 'hybrid'
    ) {
      return this.winClickThroughCursorMode.channel || null
    }
    return null
  }

  private usesSilentWinClickThrough(): boolean {
    return (
      this.isWinMainProcessHitTestOnly() ||
      this.isWinHybridClickThrough() ||
      this.getWinCursorIpcChannel() !== null
    )
  }

  private applyIgnoreMouseEvents(overlay: BrowserWindow, interactive: boolean): void {
    if (interactive) {
      overlay.setIgnoreMouseEvents(false)
    } else if (this.forwardMouseEvents && !this.usesSilentWinClickThrough()) {
      overlay.setIgnoreMouseEvents(true, { forward: true })
    } else {
      overlay.setIgnoreMouseEvents(true)
    }
  }
}
