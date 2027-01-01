import { BaseWindow } from 'electron'
import { getResetWindowOpacityShortcutLabel } from '@shared/platform'
import { clampWindowOpacity, DEFAULT_WINDOW_OPACITY } from '@shared/types'
import type { TopToastShowOptions } from './topToastOverlay'

/**
 * Brief delay before treating a window blur as an application-wide blur so switching
 * focus between the main window, detached tool panel, companion window, or popup does
 * not flash semi-transparent for a single frame.
 */
export const WINDOW_OPACITY_BLUR_DEBOUNCE_MS = 60

/** Below 30% effective opacity (i.e. <= 25%), remind the user of the instant 100% restore shortcut. */
export const LOW_WINDOW_OPACITY_HINT_THRESHOLD = 0.3
export const LOW_WINDOW_OPACITY_TOAST_ID = 'low-window-opacity-hint'
export const LOW_WINDOW_OPACITY_RESTORE_ACTION_ID = 'restore-window-opacity'
export const LOW_WINDOW_OPACITY_TOAST_DURATION_MS = 4500
export const LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY = DEFAULT_WINDOW_OPACITY

export interface OpacityTargetWindow {
  isDestroyed(): boolean
  getOpacity?: () => number
  setOpacity?: (opacity: number) => void
}

const windowOpacityFloors = new WeakMap<OpacityTargetWindow, number>()

/**
 * Registers or clears a temporary minimum OS opacity floor for a specific window
 * (e.g. keeping the low-opacity shortcut toast crisp above a 5%-25% main window).
 */
export function setWindowOpacityFloor(
  win: OpacityTargetWindow | null | undefined,
  floor: number | null,
): void {
  if (!win) return
  if (floor === null) {
    windowOpacityFloors.delete(win)
  } else {
    windowOpacityFloors.set(win, clampWindowOpacity(floor))
  }
}

export function getWindowOpacityFloor(
  win: OpacityTargetWindow | null | undefined,
): number | undefined {
  return win ? windowOpacityFloors.get(win) : undefined
}

/**
 * Applies OS-level window opacity safely and idempotently so we skip redundant Win32
 * `SetLayeredWindowAttributes` / AppKit `setAlphaValue` calls when the value is unchanged.
 */
export function applyOpacityToWindow(
  win: OpacityTargetWindow | null | undefined,
  opacity: number,
  options?: { force?: boolean },
): boolean {
  if (!win || win.isDestroyed() || typeof win.setOpacity !== 'function') {
    return false
  }
  const clamped = clampWindowOpacity(opacity)
  const floor = windowOpacityFloors.get(win)
  const safe = floor !== undefined ? Math.max(floor, clamped) : clamped
  if (!options?.force && typeof win.getOpacity === 'function') {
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

export function isLowWindowOpacity(opacity: number): boolean {
  return clampWindowOpacity(opacity) < LOW_WINDOW_OPACITY_HINT_THRESHOLD - 0.001
}

export type LowWindowOpacityHintAction = 'show' | 'dismiss' | 'noop'

export function resolveLowWindowOpacityHintAction(params: {
  prevOpacity: number
  nextOpacity: number
  prevOnlyWhenUnfocused: boolean
  nextOnlyWhenUnfocused: boolean
  isHintActive: boolean
}): LowWindowOpacityHintAction {
  const prevEffective = params.prevOnlyWhenUnfocused
    ? DEFAULT_WINDOW_OPACITY
    : clampWindowOpacity(params.prevOpacity)
  const nextEffective = params.nextOnlyWhenUnfocused
    ? DEFAULT_WINDOW_OPACITY
    : clampWindowOpacity(params.nextOpacity)

  if (!isLowWindowOpacity(nextEffective)) {
    return params.isHintActive ? 'dismiss' : 'noop'
  }

  if (!isLowWindowOpacity(prevEffective)) {
    return 'show'
  }

  // Already below 30%: extend the active reminder silently while dragging, or re-remind
  // when lowering opacity further after an earlier reminder has already hidden.
  if (params.isHintActive || nextEffective < prevEffective - 0.001) {
    return 'show'
  }

  return 'noop'
}

export interface LowWindowOpacityHintTarget {
  notifyToolbarToast?: (
    payload: { title: string; message: string },
    options?: TopToastShowOptions,
  ) => boolean
  dismissToolbarToast?: (toastId: string) => boolean
  isToolbarToastActive?: (toastId: string) => boolean
  windowManager?: {
    resetWindowOpacity?: (options?: { fromShortcut?: boolean }) => boolean
  }
}

export function syncLowWindowOpacityHintForUserChange(params: {
  t: (key: string, params?: Record<string, string | number>) => string
  runtime: LowWindowOpacityHintTarget | null | undefined
  prevOpacity: number | undefined
  nextOpacity: number | undefined
  prevOnlyWhenUnfocused: boolean | undefined
  nextOnlyWhenUnfocused: boolean | undefined
  platform?: NodeJS.Platform
}): LowWindowOpacityHintAction {
  const { runtime, nextOpacity } = params
  if (!runtime || typeof nextOpacity !== 'number' || !Number.isFinite(nextOpacity)) {
    return 'noop'
  }
  const isHintActive = runtime.isToolbarToastActive?.(LOW_WINDOW_OPACITY_TOAST_ID) ?? false
  const action = resolveLowWindowOpacityHintAction({
    prevOpacity: clampWindowOpacity(params.prevOpacity),
    nextOpacity: clampWindowOpacity(nextOpacity),
    prevOnlyWhenUnfocused: Boolean(params.prevOnlyWhenUnfocused),
    nextOnlyWhenUnfocused: Boolean(params.nextOnlyWhenUnfocused),
    isHintActive,
  })
  if (action === 'show') {
    runtime.notifyToolbarToast?.(
      {
        title: params.t('menus.toolbar.windowOpacityToastTitle'),
        message: params.t('menus.toolbar.windowOpacityLowHintToast', {
          shortcut: getResetWindowOpacityShortcutLabel(params.platform ?? process.platform, {
            compact: true,
          }),
        }),
      },
      {
        id: LOW_WINDOW_OPACITY_TOAST_ID,
        durationMs: LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
        minOpacity: LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
        action: {
          id: LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
          label: params.t('menus.toolbar.windowOpacityRestoreAction'),
          onClick: () => {
            runtime.windowManager?.resetWindowOpacity?.({ fromShortcut: true })
          },
        },
      },
    )
  } else if (action === 'dismiss') {
    runtime.dismissToolbarToast?.(LOW_WINDOW_OPACITY_TOAST_ID)
  }
  return action
}

export interface WindowOpacitySettingsSlice {
  windowOpacity?: number
  windowOpacityOnlyWhenUnfocused?: boolean
}

export function applyUserWindowOpacityChange<
  TSettings extends WindowOpacitySettingsSlice,
>(params: {
  t: (key: string, params?: Record<string, string | number>) => string
  runtime: LowWindowOpacityHintTarget | null | undefined
  getSettings: (() => WindowOpacitySettingsSlice | undefined) | undefined
  mutate: () => TSettings | undefined
  platform?: NodeJS.Platform
}): TSettings | undefined {
  const prev = params.getSettings?.()
  const prevOpacity = prev?.windowOpacity
  const prevOnlyWhenUnfocused = prev?.windowOpacityOnlyWhenUnfocused
  const next = params.mutate()
  if (next) {
    syncLowWindowOpacityHintForUserChange({
      t: params.t,
      runtime: params.runtime,
      prevOpacity,
      nextOpacity: next.windowOpacity,
      prevOnlyWhenUnfocused,
      nextOnlyWhenUnfocused: next.windowOpacityOnlyWhenUnfocused,
      platform: params.platform,
    })
  }
  return next
}

export interface WindowOpacityControllerOptions {
  /** Initial configured opacity (0.05..1.00). */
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
