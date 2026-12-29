import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  systemPreferences: {
    getAnimationSettings: () => ({ prefersReducedMotion: false }),
  },
}))

import {
  computeMaxAllowedTopChromeExtraHeight,
  TopChromeMotionController,
} from '../../src/main/window/topChromeMotionController'
import {
  TOP_ADDRESS_BAR_HEIGHT,
  TOP_BOOKMARK_BAR_HEIGHT,
  TOP_CHROME_MIN_REMAINING_GAME_HEIGHT,
} from '../../src/main/gameViewport'

describe('TopChromeMotionController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('clamps max allowed extra height by remaining game height and row sum', () => {
    const maxBoth = TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT
    expect(computeMaxAllowedTopChromeExtraHeight(0, 34)).toBe(0)
    expect(computeMaxAllowedTopChromeExtraHeight(800, 0)).toBe(0)
    expect(computeMaxAllowedTopChromeExtraHeight(800, 34)).toBe(maxBoth)
    expect(
      computeMaxAllowedTopChromeExtraHeight(34 + TOP_CHROME_MIN_REMAINING_GAME_HEIGHT + 20, 34),
    ).toBe(20)
  })

  it('animates height transitions, deduplicates rounded bounds updates, and finishes cleanly', () => {
    let clockMs = 1000
    const onSendMotion = vi.fn()
    const onUpdateBounds = vi.fn()
    const emitState = vi.fn()

    const ctrl = new TopChromeMotionController({
      canRunFrame: () => true,
      canAnimate: () => true,
      getContentHeight: () => 800,
      getTitleBarHeight: () => 34,
      onSendMotion,
      onUpdateBounds,
      shouldReduceMotion: () => false,
      frameIntervalMs: 16,
      now: () => clockMs,
    })

    ctrl.transition({
      prevExtra: 0,
      animate: true,
      resolveTarget: () => ({ targetExtra: 34, titleBarHeight: 34 }),
      emitState,
    })

    expect(ctrl.isAnimating()).toBe(true)
    expect(ctrl.getPinnedGameHeight()).toBe(800 - 34)
    expect(emitState).toHaveBeenCalledTimes(1)
    expect(onSendMotion).toHaveBeenCalledWith(0, true)

    // Advance past animation duration so onComplete resets state and clears motion IPC
    for (let i = 0; i < 30; i++) {
      clockMs += 16
      vi.advanceTimersByTime(16)
    }

    expect(ctrl.isAnimating()).toBe(false)
    expect(ctrl.hasActiveMotion()).toBe(false)
    expect(ctrl.getOverrideExtraHeight()).toBeNull()
    expect(ctrl.getPinnedGameHeight()).toBeNull()
    expect(onSendMotion).toHaveBeenLastCalledWith(null, false)
    ctrl.dispose()
  })

  it('skips animating sub-4px deltas and reduced-motion transitions without mounting slivers', () => {
    const onSendMotion = vi.fn()
    const onUpdateBounds = vi.fn()
    const emitState = vi.fn()

    const ctrl = new TopChromeMotionController({
      canRunFrame: () => true,
      canAnimate: () => true,
      getContentHeight: () => 800,
      getTitleBarHeight: () => 34,
      onSendMotion,
      onUpdateBounds,
      shouldReduceMotion: () => false,
    })

    ctrl.transition({
      prevExtra: 32,
      animate: true,
      resolveTarget: () => ({ targetExtra: 34, titleBarHeight: 34 }),
      emitState,
    })
    expect(ctrl.isAnimating()).toBe(false)
    expect(onUpdateBounds).toHaveBeenCalledTimes(1)
    expect(emitState).toHaveBeenCalledTimes(1)

    // Reduced-motion also skips animation
    const reducedCtrl = new TopChromeMotionController({
      canRunFrame: () => true,
      canAnimate: () => true,
      getContentHeight: () => 800,
      getTitleBarHeight: () => 34,
      onSendMotion,
      onUpdateBounds,
      shouldReduceMotion: () => true,
    })
    reducedCtrl.transition({
      prevExtra: 0,
      animate: true,
      resolveTarget: () => ({ targetExtra: 66, titleBarHeight: 34 }),
      emitState,
    })
    expect(reducedCtrl.isAnimating()).toBe(false)
    ctrl.dispose()
    reducedCtrl.dispose()
  })

  it('tracks live drag preview and supports animated snap-back or immediate stop', () => {
    const clockMs = 0
    const onSendMotion = vi.fn()
    const onUpdateBounds = vi.fn()

    const ctrl = new TopChromeMotionController({
      canRunFrame: () => true,
      canAnimate: () => true,
      getContentHeight: () => 800,
      getTitleBarHeight: () => 34,
      onSendMotion,
      onUpdateBounds,
      shouldReduceMotion: () => false,
      frameIntervalMs: 16,
      now: () => clockMs,
    })

    // Start live drag preview (should NOT send animating IPC, only update bounds)
    ctrl.setDragPreview(20, { getTargetExtra: () => 0 })
    expect(ctrl.isDragActive()).toBe(true)
    expect(ctrl.getOverrideExtraHeight()).toBe(20)
    expect(onSendMotion).not.toHaveBeenCalled()
    expect(onUpdateBounds).toHaveBeenCalledWith({ motionTick: true })

    // Sub-pixel update rounding to same integer skips redundant bounds pass
    onUpdateBounds.mockClear()
    ctrl.setDragPreview(20.2, { getTargetExtra: () => 0 })
    expect(onUpdateBounds).not.toHaveBeenCalled()

    // Release with animateBack triggers spring-back animation
    ctrl.setDragPreview(null, { getTargetExtra: () => 0, animateBack: true })
    expect(ctrl.isDragActive()).toBe(false)
    expect(ctrl.isAnimating()).toBe(true)

    // Explicit stop cancels and notifies renderer
    ctrl.stop()
    expect(ctrl.hasActiveMotion()).toBe(false)
    expect(onSendMotion).toHaveBeenLastCalledWith(null, false)

    // Direct reset() clears active override/drag/pinned state even without prior dispose()
    ctrl.setDragPreview(18, { getTargetExtra: () => 0 })
    expect(ctrl.hasActiveMotion()).toBe(true)
    ctrl.reset()
    expect(ctrl.hasActiveMotion()).toBe(false)
    expect(ctrl.getOverrideExtraHeight()).toBeNull()
    expect(ctrl.getPinnedGameHeight()).toBeNull()
    expect(ctrl.isDragActive()).toBe(false)

    ctrl.dispose()
  })
})
