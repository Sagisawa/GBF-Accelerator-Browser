import { BaseWindow, type Rectangle } from 'electron'
import type { DiagnosticsSink } from './diagnostics'

/**
 * Delay before hiding the invisible keep-alive host window after reparenting a
 * game clip view into it.
 *
 * On Windows, Chromium's compositor only enters the active `disable_hidden_`
 * high-frequency state once the host `BaseWindow` has rendered at least one
 * visible frame; calling `hide()` synchronously in the same tick leaves the
 * compositor throttled at ~1 FPS. Waiting 80ms (~4-5 frames at 60Hz) lets the
 * surface commit while remaining completely invisible (`opacity: 0`,
 * `skipTaskbar: true`, `focusable: false`, click-through).
 */
export const KEEP_ALIVE_HIDE_DELAY_MS = 80

const MIN_HOST_SIZE_PX = 100
const ICONIC_SENTINEL_COORD_THRESHOLD = -10000

export interface KeepAliveClipViewLike {
  getBounds?: () => Rectangle
  setBounds?: (bounds: Rectangle) => void
}

export interface KeepAliveContentViewLike {
  addChildView(view: unknown, index?: number): void
  removeChildView(view: unknown): void
}

export interface KeepAliveOwnerWindowLike {
  isDestroyed(): boolean
  getNormalBounds?: () => Rectangle
  getBounds?: () => Rectangle
  readonly contentView: KeepAliveContentViewLike
}

export interface KeepAliveHostWindowLike {
  isDestroyed(): boolean
  showInactive(): void
  hide(): void
  destroy(): void
  setBounds?: (bounds: Rectangle) => void
  setIgnoreMouseEvents?: (ignore: boolean) => void
  readonly contentView: KeepAliveContentViewLike
}

export interface MinimizeKeepAliveHostOptions {
  label?: string
  platform?: NodeJS.Platform
  hideDelayMs?: number
  createHostWindow?: (bounds: Rectangle) => KeepAliveHostWindowLike | null
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
  diagnosticsSink?: DiagnosticsSink
}

export interface ParkClipViewTarget {
  ownerWindow: KeepAliveOwnerWindowLike
  clipView: KeepAliveClipViewLike
  clipBounds?: Rectangle | null
}

function isValidClipBounds(bounds: Rectangle | null | undefined): bounds is Rectangle {
  return Boolean(
    bounds &&
      Number.isFinite(bounds.x) &&
      Number.isFinite(bounds.y) &&
      Number.isFinite(bounds.width) &&
      Number.isFinite(bounds.height) &&
      bounds.width > 0 &&
      bounds.height > 0,
  )
}

function boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function isUsableHostWindow(candidate: unknown): candidate is KeepAliveHostWindowLike {
  if (!candidate || typeof candidate !== 'object') return false
  const win = candidate as Partial<KeepAliveHostWindowLike>
  return (
    typeof win.isDestroyed === 'function' &&
    typeof win.showInactive === 'function' &&
    typeof win.hide === 'function' &&
    typeof win.destroy === 'function' &&
    Boolean(win.contentView) &&
    typeof win.contentView?.addChildView === 'function' &&
    typeof win.contentView?.removeChildView === 'function'
  )
}

/**
 * Computes safe outer bounds for the invisible keep-alive `BaseWindow`.
 *
 * Clamps Win32 iconic sentinel coordinates (`-32000`) and guarantees the host
 * is at least large enough to enclose `clipBounds` so the parked game view
 * keeps its exact layout width (`resizeCount === 0`).
 */
export function resolveKeepAliveHostBounds(
  ownerBounds: Rectangle | null | undefined,
  clipBounds: Rectangle,
): Rectangle {
  const rawX = ownerBounds && Number.isFinite(ownerBounds.x) ? Math.round(ownerBounds.x) : 0
  const rawY = ownerBounds && Number.isFinite(ownerBounds.y) ? Math.round(ownerBounds.y) : 0
  const x = rawX <= ICONIC_SENTINEL_COORD_THRESHOLD ? 0 : rawX
  const y = rawY <= ICONIC_SENTINEL_COORD_THRESHOLD ? 0 : rawY

  const ownerW =
    ownerBounds && Number.isFinite(ownerBounds.width) ? Math.round(ownerBounds.width) : 0
  const ownerH =
    ownerBounds && Number.isFinite(ownerBounds.height) ? Math.round(ownerBounds.height) : 0

  const minClipRight = Math.ceil(Math.max(0, clipBounds.x) + clipBounds.width)
  const minClipBottom = Math.ceil(Math.max(0, clipBounds.y) + clipBounds.height)

  return {
    x,
    y,
    width: Math.max(MIN_HOST_SIZE_PX, ownerW, minClipRight),
    height: Math.max(MIN_HOST_SIZE_PX, ownerH, minClipBottom),
  }
}

function defaultCreateHostWindow(bounds: Rectangle): KeepAliveHostWindowLike | null {
  if (typeof BaseWindow !== 'function') return null
  const host = new BaseWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    show: false,
    frame: false,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    opacity: 0,
    hasShadow: false,
  })
  if (typeof host.setIgnoreMouseEvents === 'function') {
    host.setIgnoreMouseEvents(true)
  }
  return host as unknown as KeepAliveHostWindowLike
}

/**
 * Keeps a Windows game `WebContentsView` (via its parent clip `View`) running
 * at full compositor frame rate while its owner window is minimized or hidden
 * by `Win+D`.
 *
 * When a Windows HWND enters `WS_MINIMIZE` (`IsIconic`), DWM stops delivering
 * normal VSync frames and Chromium throttles `requestAnimationFrame` and CSS
 * animations to ~1 FPS even with `backgroundThrottling: false`. Moving the
 * clip view into a hidden, non-minimized `BaseWindow` with identical bounds
 * preserves full-speed rendering and `resizeCount === 0` with zero page
 * intrusion.
 */
export class MinimizeKeepAliveHost {
  private readonly label: string
  private readonly platform: NodeJS.Platform
  private readonly hideDelayMs: number
  private readonly createHostWindow: (bounds: Rectangle) => KeepAliveHostWindowLike | null
  private readonly setTimeoutFn: typeof setTimeout
  private readonly clearTimeoutFn: typeof clearTimeout
  private readonly diagnosticsSink?: DiagnosticsSink

  private hostWindow: KeepAliveHostWindowLike | null = null
  private lastHostBounds: Rectangle | null = null
  private hideTimer: ReturnType<typeof setTimeout> | null = null
  private parked = false
  private parkedOwnerWindow: KeepAliveOwnerWindowLike | null = null
  private parkedClipView: KeepAliveClipViewLike | null = null
  private parkedClipBounds: Rectangle | null = null

  constructor(options: MinimizeKeepAliveHostOptions = {}) {
    this.label = options.label ?? 'main'
    this.platform = options.platform ?? process.platform
    this.hideDelayMs = Math.max(0, options.hideDelayMs ?? KEEP_ALIVE_HIDE_DELAY_MS)
    this.createHostWindow = options.createHostWindow ?? defaultCreateHostWindow
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout
    this.diagnosticsSink = options.diagnosticsSink
  }

  isParked(): boolean {
    return this.parked
  }

  hasHostWindow(): boolean {
    return Boolean(this.hostWindow && !this.hostWindow.isDestroyed())
  }

  park(target: ParkClipViewTarget): boolean {
    if (this.platform !== 'win32') return false

    const { ownerWindow, clipView } = target
    if (!ownerWindow || ownerWindow.isDestroyed() || !clipView) {
      return false
    }
    if (
      !ownerWindow.contentView ||
      typeof ownerWindow.contentView.removeChildView !== 'function' ||
      typeof ownerWindow.contentView.addChildView !== 'function'
    ) {
      return false
    }

    const candidateBounds = isValidClipBounds(target.clipBounds)
      ? target.clipBounds
      : clipView.getBounds?.()
    if (!isValidClipBounds(candidateBounds)) {
      return false
    }
    const effectiveClipBounds: Rectangle = { ...candidateBounds }

    if (
      this.parked &&
      this.parkedOwnerWindow === ownerWindow &&
      this.parkedClipView === clipView &&
      this.hostWindow &&
      !this.hostWindow.isDestroyed()
    ) {
      return true
    }

    if (this.parked) {
      this.unpark()
    }

    const rawOwnerBounds =
      typeof ownerWindow.getNormalBounds === 'function'
        ? ownerWindow.getNormalBounds()
        : ownerWindow.getBounds?.()
    const hostBounds = resolveKeepAliveHostBounds(rawOwnerBounds, effectiveClipBounds)

    const host = this.ensureHostWindow(hostBounds)
    if (!host) {
      return false
    }

    this.clearHideTimer()
    if (this.lastHostBounds && !boundsEqual(this.lastHostBounds, hostBounds)) {
      try {
        host.setBounds?.(hostBounds)
      } catch {
        // Ignore bounds sync failures on torn-down hosts
      }
    }
    this.lastHostBounds = { ...hostBounds }

    try {
      host.showInactive()
      ownerWindow.contentView.removeChildView(clipView)
      try {
        host.contentView.addChildView(clipView, 0)
      } catch (attachErr) {
        try {
          ownerWindow.contentView.addChildView(clipView, 0)
          clipView.setBounds?.(effectiveClipBounds)
        } catch {
          // Best-effort rollback
        }
        throw attachErr
      }
      clipView.setBounds?.(effectiveClipBounds)
    } catch {
      try {
        if (!host.isDestroyed()) {
          host.hide()
        }
      } catch {
        // Ignore cleanup errors
      }
      return false
    }

    this.parked = true
    this.parkedOwnerWindow = ownerWindow
    this.parkedClipView = clipView
    this.parkedClipBounds = effectiveClipBounds

    this.hideTimer = this.setTimeoutFn(() => {
      this.hideTimer = null
      if (!this.parked || !this.hostWindow || this.hostWindow.isDestroyed()) return
      try {
        this.hostWindow.hide()
      } catch {
        // Ignore shutdown races
      }
    }, this.hideDelayMs)
    if (typeof (this.hideTimer as NodeJS.Timeout).unref === 'function') {
      ;(this.hideTimer as NodeJS.Timeout).unref()
    }

    this.diagnosticsSink?.({
      category: 'viewport',
      event: 'minimize-keep-alive-parked',
      data: {
        label: this.label,
        hostWidth: hostBounds.width,
        hostHeight: hostBounds.height,
        clipWidth: effectiveClipBounds.width,
        clipHeight: effectiveClipBounds.height,
      },
    })
    return true
  }

  unpark(options?: { destroyHost?: boolean }): boolean {
    this.clearHideTimer()

    const wasParked = this.parked
    const owner = this.parkedOwnerWindow
    const clip = this.parkedClipView
    const clipBounds = this.parkedClipBounds
    this.parked = false
    this.parkedOwnerWindow = null
    this.parkedClipView = null
    this.parkedClipBounds = null

    if (wasParked && clip) {
      if (this.hostWindow && !this.hostWindow.isDestroyed()) {
        try {
          this.hostWindow.contentView.removeChildView(clip)
        } catch {
          // Ignore if already detached
        }
      }
      if (owner && !owner.isDestroyed()) {
        try {
          owner.contentView.addChildView(clip, 0)
          if (clipBounds) {
            clip.setBounds?.(clipBounds)
          }
        } catch {
          // Ignore teardown races
        }
      }
    }

    if (options?.destroyHost) {
      this.destroyHostWindow()
    } else if (this.hostWindow && !this.hostWindow.isDestroyed()) {
      try {
        this.hostWindow.hide()
      } catch {
        // Ignore shutdown races
      }
    }

    if (wasParked) {
      this.diagnosticsSink?.({
        category: 'viewport',
        event: 'minimize-keep-alive-unparked',
        data: {
          label: this.label,
          destroyedHost: Boolean(options?.destroyHost),
        },
      })
    }
    return wasParked
  }

  dispose(): void {
    this.unpark({ destroyHost: true })
  }

  private ensureHostWindow(bounds: Rectangle): KeepAliveHostWindowLike | null {
    if (this.hostWindow && !this.hostWindow.isDestroyed()) {
      return this.hostWindow
    }
    this.hostWindow = null
    this.lastHostBounds = null

    let candidate: KeepAliveHostWindowLike | null = null
    try {
      candidate = this.createHostWindow(bounds)
    } catch {
      return null
    }
    if (!isUsableHostWindow(candidate)) {
      return null
    }
    this.hostWindow = candidate
    this.lastHostBounds = { ...bounds }
    return candidate
  }

  private destroyHostWindow(): void {
    const host = this.hostWindow
    this.hostWindow = null
    this.lastHostBounds = null
    if (!host || host.isDestroyed()) return
    try {
      host.destroy()
    } catch {
      // Ignore shutdown races
    }
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== null) {
      this.clearTimeoutFn(this.hideTimer)
      this.hideTimer = null
    }
  }
}
