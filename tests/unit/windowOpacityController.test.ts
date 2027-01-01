import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clampWindowOpacity,
  DEFAULT_WINDOW_OPACITY,
  MIN_WINDOW_OPACITY,
} from '../../src/shared/types'
import {
  applyOpacityToWindow,
  applyUserWindowOpacityChange,
  getWindowOpacityFloor,
  isLowWindowOpacity,
  LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
  LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
  LOW_WINDOW_OPACITY_TOAST_ID,
  LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
  resolveLowWindowOpacityHintAction,
  setWindowOpacityFloor,
  syncLowWindowOpacityHintForUserChange,
  WINDOW_OPACITY_BLUR_DEBOUNCE_MS,
  WindowOpacityController,
} from '../../src/main/windowOpacityController'
import { translate } from '../../src/shared/i18n'

afterEach(() => {
  vi.useRealTimers()
})

describe('clampWindowOpacity', () => {
  it('enforces the 5% safety floor, 100% ceiling, and 5% step', () => {
    expect(clampWindowOpacity(0)).toBe(MIN_WINDOW_OPACITY)
    expect(clampWindowOpacity(0.02)).toBe(MIN_WINDOW_OPACITY)
    expect(clampWindowOpacity(0.05)).toBe(0.05)
    expect(clampWindowOpacity(0.1)).toBe(0.1)
    expect(clampWindowOpacity(1.4)).toBe(1)
    expect(clampWindowOpacity(0.54)).toBe(0.55)
    expect(clampWindowOpacity(0.72)).toBe(0.7)
    expect(clampWindowOpacity(Number.NaN)).toBe(DEFAULT_WINDOW_OPACITY)
    expect(clampWindowOpacity('0.5')).toBe(DEFAULT_WINDOW_OPACITY)
  })
})

describe('applyOpacityToWindow', () => {
  it('skips destroyed windows and redundant calls when opacity is unchanged', () => {
    let current = 1
    const setOpacity = vi.fn((next: number) => {
      current = next
    })
    const win = {
      isDestroyed: () => false,
      getOpacity: () => current,
      setOpacity,
    }

    expect(applyOpacityToWindow(win, 1)).toBe(false)
    expect(setOpacity).not.toHaveBeenCalled()

    expect(applyOpacityToWindow(win, 0.5)).toBe(true)
    expect(setOpacity).toHaveBeenCalledWith(0.5)
    expect(applyOpacityToWindow(win, 0.5)).toBe(false)
    expect(setOpacity).toHaveBeenCalledTimes(1)

    // force bypasses the idempotent getOpacity check (used on win32 overlay init)
    expect(applyOpacityToWindow(win, 0.5, { force: true })).toBe(true)
    expect(setOpacity).toHaveBeenCalledTimes(2)
    expect(setOpacity).toHaveBeenLastCalledWith(0.5)

    current = 1
    expect(applyOpacityToWindow(win, 1, { force: true })).toBe(true)
    expect(setOpacity).toHaveBeenCalledTimes(3)
    expect(setOpacity).toHaveBeenLastCalledWith(1)

    const destroyed = {
      isDestroyed: () => true,
      getOpacity: () => 1,
      setOpacity: vi.fn(),
    }
    expect(applyOpacityToWindow(destroyed, 0.4)).toBe(false)
    expect(destroyed.setOpacity).not.toHaveBeenCalled()
  })

  it('enforces a temporary per-window opacity floor and restores lower opacity once cleared', () => {
    let current = 1
    const setOpacity = vi.fn((next: number) => {
      current = next
    })
    const win = {
      isDestroyed: () => false,
      getOpacity: () => current,
      setOpacity,
    }

    setWindowOpacityFloor(win, 1)
    expect(getWindowOpacityFloor(win)).toBe(1)
    // Lower opacity syncs are clamped up to the floor (already at 1 -> no redundant OS call)
    expect(applyOpacityToWindow(win, 0.15)).toBe(false)
    expect(setOpacity).not.toHaveBeenCalled()

    // Clearing the floor allows subsequent low-opacity syncs to apply normally
    setWindowOpacityFloor(win, null)
    expect(getWindowOpacityFloor(win)).toBeUndefined()
    expect(applyOpacityToWindow(win, 0.15)).toBe(true)
    expect(setOpacity).toHaveBeenCalledWith(0.15)
    expect(current).toBe(0.15)

    // Re-applying a floor raises a dimmed window immediately
    setWindowOpacityFloor(win, 1)
    expect(applyOpacityToWindow(win, 0.15)).toBe(true)
    expect(setOpacity).toHaveBeenLastCalledWith(1)
    expect(current).toBe(1)

    setWindowOpacityFloor(win, null)
  })
})

describe('low-opacity shortcut reminder policy', () => {
  it('treats strictly < 30% effective opacity as low opacity', () => {
    expect(isLowWindowOpacity(0.05)).toBe(true)
    expect(isLowWindowOpacity(0.25)).toBe(true)
    expect(isLowWindowOpacity(0.3)).toBe(false)
    expect(isLowWindowOpacity(0.5)).toBe(false)
    expect(isLowWindowOpacity(1)).toBe(false)
  })

  it('computes show / dismiss / noop transitions without slider spam or false triggers', () => {
    // Staying >= 30%
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 1,
        nextOpacity: 0.3,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: false,
      }),
    ).toBe('noop')

    // Crossing from >= 30% into < 30%
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.3,
        nextOpacity: 0.25,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: false,
      }),
    ).toBe('show')

    // Continuing to drag while hint is active -> refresh timer
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.25,
        nextOpacity: 0.2,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: true,
      }),
    ).toBe('show')

    // Lowering further from an already-low opacity after cold start / expired toast -> remind again
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.25,
        nextOpacity: 0.1,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: false,
      }),
    ).toBe('show')

    // Raising opacity while still < 30% and no hint is active -> stay quiet
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.05,
        nextOpacity: 0.2,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: false,
      }),
    ).toBe('noop')

    // Clicking the same low preset with no change and no active hint -> noop
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.25,
        nextOpacity: 0.25,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: false,
      }),
    ).toBe('noop')

    // Returning to >= 30% dismisses an active hint
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.25,
        nextOpacity: 0.3,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
        isHintActive: true,
      }),
    ).toBe('dismiss')

    // Only-when-unfocused keeps the focused window 100% opaque -> no reminder while enabled
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 1,
        nextOpacity: 0.15,
        prevOnlyWhenUnfocused: true,
        nextOnlyWhenUnfocused: true,
        isHintActive: false,
      }),
    ).toBe('noop')

    // Disabling only-when-unfocused while configured < 30% immediately dims the window -> show
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.2,
        nextOpacity: 0.2,
        prevOnlyWhenUnfocused: true,
        nextOnlyWhenUnfocused: false,
        isHintActive: false,
      }),
    ).toBe('show')

    // Enabling only-when-unfocused while dimmed immediately restores focused opacity -> dismiss
    expect(
      resolveLowWindowOpacityHintAction({
        prevOpacity: 0.2,
        nextOpacity: 0.2,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: true,
        isHintActive: true,
      }),
    ).toBe('dismiss')
  })

  it('dispatches platform-localized toast with readability floor and restore action, and dismisses on restore', () => {
    let active = false
    let lastOptions: { action?: { id: string; label: string; onClick: () => void } } | undefined
    const resetWindowOpacity = vi.fn(() => true)
    const notifyToolbarToast = vi.fn((_payload: unknown, options?: typeof lastOptions) => {
      active = true
      lastOptions = options
      return true
    })
    const dismissToolbarToast = vi.fn(() => {
      active = false
      return true
    })
    const runtime = {
      notifyToolbarToast,
      dismissToolbarToast,
      isToolbarToastActive: (id: string) => active && id === LOW_WINDOW_OPACITY_TOAST_ID,
      windowManager: { resetWindowOpacity },
    }

    const actionWin = syncLowWindowOpacityHintForUserChange({
      t: (key, params) => translate('zh', key, params),
      runtime,
      prevOpacity: 0.5,
      nextOpacity: 0.25,
      prevOnlyWhenUnfocused: false,
      nextOnlyWhenUnfocused: false,
      platform: 'win32',
    })
    expect(actionWin).toBe('show')
    expect(notifyToolbarToast).toHaveBeenCalledWith(
      {
        title: translate('zh', 'menus.toolbar.windowOpacityToastTitle'),
        message: translate('zh', 'menus.toolbar.windowOpacityLowHintToast', {
          shortcut: 'Ctrl+Shift+O',
        }),
      },
      {
        id: LOW_WINDOW_OPACITY_TOAST_ID,
        durationMs: LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
        minOpacity: LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
        action: {
          id: LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
          label: translate('zh', 'menus.toolbar.windowOpacityRestoreAction'),
          onClick: expect.any(Function),
        },
      },
    )

    // Clicking the action triggers resetWindowOpacity({ fromShortcut: true })
    lastOptions?.action?.onClick()
    expect(resetWindowOpacity).toHaveBeenCalledWith({ fromShortcut: true })

    const actionMac = syncLowWindowOpacityHintForUserChange({
      t: (key, params) => translate('en', key, params),
      runtime,
      prevOpacity: 0.25,
      nextOpacity: 0.1,
      prevOnlyWhenUnfocused: false,
      nextOnlyWhenUnfocused: false,
      platform: 'darwin',
    })
    expect(actionMac).toBe('show')
    expect(notifyToolbarToast).toHaveBeenLastCalledWith(
      {
        title: translate('en', 'menus.toolbar.windowOpacityToastTitle'),
        message: translate('en', 'menus.toolbar.windowOpacityLowHintToast', {
          shortcut: '⌘⇧O',
        }),
      },
      {
        id: LOW_WINDOW_OPACITY_TOAST_ID,
        durationMs: LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
        minOpacity: LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
        action: {
          id: LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
          label: translate('en', 'menus.toolbar.windowOpacityRestoreAction'),
          onClick: expect.any(Function),
        },
      },
    )

    const actionDismiss = syncLowWindowOpacityHintForUserChange({
      t: (key, params) => translate('zh', key, params),
      runtime,
      prevOpacity: 0.1,
      nextOpacity: 0.3,
      prevOnlyWhenUnfocused: false,
      nextOnlyWhenUnfocused: false,
      platform: 'win32',
    })
    expect(actionDismiss).toBe('dismiss')
    expect(dismissToolbarToast).toHaveBeenCalledWith(LOW_WINDOW_OPACITY_TOAST_ID)
  })

  it('treats missing or non-finite nextOpacity as noop without falsely dismissing an active hint', () => {
    const notifyToolbarToast = vi.fn(() => true)
    const dismissToolbarToast = vi.fn(() => true)
    const runtime = {
      notifyToolbarToast,
      dismissToolbarToast,
      isToolbarToastActive: () => true,
    }

    expect(
      syncLowWindowOpacityHintForUserChange({
        t: (key, params) => translate('zh', key, params),
        runtime,
        prevOpacity: 0.2,
        nextOpacity: undefined,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
      }),
    ).toBe('noop')
    expect(
      syncLowWindowOpacityHintForUserChange({
        t: (key, params) => translate('zh', key, params),
        runtime,
        prevOpacity: 0.2,
        nextOpacity: Number.NaN,
        prevOnlyWhenUnfocused: false,
        nextOnlyWhenUnfocused: false,
      }),
    ).toBe('noop')
    expect(
      applyUserWindowOpacityChange({
        t: (key, params) => translate('zh', key, params),
        runtime,
        getSettings: () => ({ windowOpacity: 0.2, windowOpacityOnlyWhenUnfocused: false }),
        mutate: () => undefined,
      }),
    ).toBeUndefined()
    expect(notifyToolbarToast).not.toHaveBeenCalled()
    expect(dismissToolbarToast).not.toHaveBeenCalled()
  })
})

describe('WindowOpacityController', () => {
  it('applies static opacity immediately regardless of focus state', () => {
    const applied: number[] = []
    let focused = true
    const ctrl = new WindowOpacityController({
      windowOpacity: 1,
      onlyWhenUnfocused: false,
      isAnyWindowFocused: () => focused,
      onEffectiveOpacityChanged: (val) => applied.push(val),
    })

    expect(ctrl.getEffectiveOpacity()).toBe(1)
    ctrl.updateConfig({ windowOpacity: 0.6, onlyWhenUnfocused: false })
    expect(ctrl.getEffectiveOpacity()).toBe(0.6)
    expect(applied).toEqual([0.6])

    focused = false
    ctrl.handleWindowBlur()
    expect(ctrl.getEffectiveOpacity()).toBe(0.6)
    expect(applied).toEqual([0.6])

    ctrl.dispose()
  })

  it('dims only after blur debounce and restores immediately on focus without inter-window flicker', () => {
    vi.useFakeTimers()
    const applied: number[] = []
    let focused = true
    const ctrl = new WindowOpacityController({
      windowOpacity: 0.45,
      onlyWhenUnfocused: true,
      isAnyWindowFocused: () => focused,
      onEffectiveOpacityChanged: (val) => applied.push(val),
    })

    // Focused at startup -> stays 100% opaque
    expect(ctrl.getEffectiveOpacity()).toBe(1)

    // Inter-window focus handoff (blur followed by focus within debounce) -> never flashes translucent
    focused = false
    ctrl.handleWindowBlur()
    vi.advanceTimersByTime(WINDOW_OPACITY_BLUR_DEBOUNCE_MS / 2)
    focused = true
    ctrl.handleWindowFocus()
    vi.advanceTimersByTime(WINDOW_OPACITY_BLUR_DEBOUNCE_MS * 2)
    expect(ctrl.getEffectiveOpacity()).toBe(1)
    expect(applied).toEqual([])

    // Genuine app blur -> dims once debounce settles
    focused = false
    ctrl.handleWindowBlur()
    expect(ctrl.getEffectiveOpacity()).toBe(1)
    vi.advanceTimersByTime(WINDOW_OPACITY_BLUR_DEBOUNCE_MS)
    expect(ctrl.getEffectiveOpacity()).toBe(0.45)
    expect(applied).toEqual([0.45])

    // Focus back -> restores synchronously (0ms)
    focused = true
    ctrl.handleWindowFocus()
    expect(ctrl.getEffectiveOpacity()).toBe(1)
    expect(applied).toEqual([0.45, 1])

    // Switching off onlyWhenUnfocused while focused applies configured opacity right away
    ctrl.updateConfig({ windowOpacity: 0.45, onlyWhenUnfocused: false })
    expect(ctrl.getEffectiveOpacity()).toBe(0.45)
    expect(applied).toEqual([0.45, 1, 0.45])

    // Resync forces re-emission (e.g. after boss-key restore)
    ctrl.resync()
    expect(applied).toEqual([0.45, 1, 0.45, 0.45])

    ctrl.dispose()
  })
})
