import { BaseWindow } from 'electron'
import { clampWindowOpacity, DEFAULT_WINDOW_OPACITY } from '@shared/types'

/**
 * Brief delay before treating a window blur as an application-wide blur so switching
 * focus between the main window, detached tool panel, companion window, or popup does
 * not flash semi-transparent for a single frame.
 */
export const WINDOW_OPACITY_BLUR_DEBOUNCE_MS = 60

export interface OpacityTargetWindow {
  isDestroyed(): boolean
  getOpacity?: () => number
  setOpacity?: (opacity: number) => void
}

/**
 * Applies OS-level window opacity safely and idempotently so we skip redundant Win32
 * `SetLayeredWindowAttributes` / AppKit `setAlphaValue` calls when the value is unchanged.
 */
export function applyOpacityToWindow(
  win: OpacityTargetWindow | null | undefined,
  opacity: number,
): boolean {
  if (!win || win.isDestroyed() || typeof win.setOpacity !== 'function') {
    return false
  }
  const safe = clampWindowOpacity(opacity)
  if (typeof win.getOpacity === 'function') {
    try {
      const current = win.getOpacity()
      if (typeof current === 'number' && Math.abs(current - safe) <= 0.001) {
        return false
      }
    } catch {
      // Fall through to setOpacity when getOpacity is unavailable in mocks or teardown.
    }
  }
  try {
    win.setOpacity(safe)
    return true
  } catch {
    return false
  }
}

export interface WindowOpacityControllerOptions {
  /** Initial configured opacity (0.10..1.00). */
  windowOpacity?: number
  /** Initial "only when unfocused" flag. */
  onlyWhenUnfocused?: boolean
  /** Debounce ms before applying unfocused opacity on blur. */
  blurDebounceMs?: number
  /** Returns true while any app window currently holds OS focus. */
  isAnyWindowFocused?: () => boolean
  /** Called whenever the effective opacity changes (or a forced re-sync is requested). */
  onEffectiveOpacityChanged?: (effectiveOpacity: number) => void
}

function defaultIsAnyWindowFocused(): boolean {
  try {
    if (typeof BaseWindow?.getFocusedWindow === 'function' && BaseWindow.getFocusedWindow()) {
      return true
    }
    if (typeof BaseWindow?.getAllWindows === 'function') {
      const windows = BaseWindow.getAllWindows()
      // During cold start before the first window exists, assume focused so
      // "only when unfocused" never flashes translucent on initial window show.
      if (windows.length === 0) {
        return true
      }
      for (const win of windows) {
        if (!win.isDestroyed() && typeof win.isFocused === 'function' && win.isFocused()) {
          return true
        }
      }
    }
  } catch {
    // Default to focused on query failure so windows stay clearly readable.
    return true
  }
  return false
}

/**
 * Computes and broadcasts the active OS-level window opacity across all runtimes.
 *
 * Purely compositor-level (`setOpacity`): never touches game DOM/CSS and never changes
 * window bounds or triggers `onresize`.
 */
export class WindowOpacityController {
  private windowOpacity: number
  private onlyWhenUnfocused: boolean
  private readonly blurDebounceMs: number
  private readonly isAnyWindowFocused: () => boolean
  private readonly onEffectiveOpacityChanged?: (effectiveOpacity: number) => void
  private appFocused: boolean
  private effectiveOpacity: number
  private blurTimer: NodeJS.Timeout | null = null
  private disposed = false

  constructor(options: WindowOpacityControllerOptions = {}) {
    this.windowOpacity = clampWindowOpacity(options.windowOpacity ?? DEFAULT_WINDOW_OPACITY)
    this.onlyWhenUnfocused = Boolean(options.onlyWhenUnfocused)
    this.blurDebounceMs = Math.max(0, options.blurDebounceMs ?? WINDOW_OPACITY_BLUR_DEBOUNCE_MS)
    this.isAnyWindowFocused = options.isAnyWindowFocused ?? defaultIsAnyWindowFocused
    this.onEffectiveOpacityChanged = options.onEffectiveOpacityChanged
    this.appFocused = this.isAnyWindowFocused()
    this.effectiveOpacity = this.computeEffectiveOpacity()
  }

  private computeEffectiveOpacity(): number {
    if (this.windowOpacity >= DEFAULT_WINDOW_OPACITY) {
      return DEFAULT_WINDOW_OPACITY
    }
    if (this.onlyWhenUnfocused && this.appFocused) {
      return DEFAULT_WINDOW_OPACITY
    }
    return this.windowOpacity
  }

  private clearBlurTimer(): void {
    if (this.blurTimer) {
      clearTimeout(this.blurTimer)
      this.blurTimer = null
    }
  }

  private commitEffectiveOpacity(force = false): number {
    const next = this.computeEffectiveOpacity()
    const changed = Math.abs(next - this.effectiveOpacity) > 0.001
    this.effectiveOpacity = next
    if ((changed || force) && !this.disposed) {
      this.onEffectiveOpacityChanged?.(next)
    }
    return next
  }

  getConfiguredOpacity(): number {
    return this.windowOpacity
  }

  isOnlyWhenUnfocused(): boolean {
    return this.onlyWhenUnfocused
  }

  getEffectiveOpacity(): number {
    return this.effectiveOpacity
  }

  updateConfig(config: { windowOpacity: number; onlyWhenUnfocused: boolean }): number {
    if (this.disposed) return this.effectiveOpacity
    this.clearBlurTimer()
    this.windowOpacity = clampWindowOpacity(config.windowOpacity)
    this.onlyWhenUnfocused = Boolean(config.onlyWhenUnfocused)
    this.appFocused = this.isAnyWindowFocused()
    return this.commitEffectiveOpacity()
  }

  /**
   * Called immediately when any tracked window receives focus.
   * Restores 100% opacity synchronously (0ms) so the user can interact right away.
   */
  handleWindowFocus(): void {
    if (this.disposed) return
    this.clearBlurTimer()
    this.appFocused = true
    if (!this.onlyWhenUnfocused || this.windowOpacity >= DEFAULT_WINDOW_OPACITY) {
      return
    }
    this.commitEffectiveOpacity()
  }

  /**
   * Called when any tracked window blurs. Defers briefly so inter-window focus handoffs
   * within this app (main window <-> tool panel / companion / popup) stay opaque.
   */
  handleWindowBlur(): void {
    if (this.disposed) return
    if (!this.onlyWhenUnfocused || this.windowOpacity >= DEFAULT_WINDOW_OPACITY) {
      return
    }
    this.clearBlurTimer()
    if (this.blurDebounceMs === 0) {
      this.appFocused = this.isAnyWindowFocused()
      this.commitEffectiveOpacity()
      return
    }
    this.blurTimer = setTimeout(() => {
      this.blurTimer = null
      if (this.disposed) return
      this.appFocused = this.isAnyWindowFocused()
      this.commitEffectiveOpacity()
    }, this.blurDebounceMs)
    this.blurTimer.unref?.()
  }

  /** Re-applies the current effective opacity (e.g. after boss-key restore or new window). */
  resync(): number {
    if (this.disposed) return this.effectiveOpacity
    this.clearBlurTimer()
    this.appFocused = this.isAnyWindowFocused()
    return this.commitEffectiveOpacity(true)
  }

  dispose(): void {
    this.disposed = true
    this.clearBlurTimer()
  }
}
