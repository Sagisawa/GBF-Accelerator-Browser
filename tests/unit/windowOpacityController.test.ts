import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clampWindowOpacity,
  DEFAULT_WINDOW_OPACITY,
  MIN_WINDOW_OPACITY,
} from '../../src/shared/types'
import {
  applyOpacityToWindow,
  WINDOW_OPACITY_BLUR_DEBOUNCE_MS,
  WindowOpacityController,
} from '../../src/main/windowOpacityController'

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

    const destroyed = {
      isDestroyed: () => true,
      getOpacity: () => 1,
      setOpacity: vi.fn(),
    }
    expect(applyOpacityToWindow(destroyed, 0.4)).toBe(false)
    expect(destroyed.setOpacity).not.toHaveBeenCalled()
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
