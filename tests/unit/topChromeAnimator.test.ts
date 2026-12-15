import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeTopChromeAnimDurationMs,
  evaluateTopChromeEase,
  TopChromeHeightAnimator,
} from '../../src/main/window/topChromeAnimator'

describe('topChromeAnimator', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('evaluates fluid cubic-bezier easing monotonically across boundaries', () => {
    expect(evaluateTopChromeEase(-0.2)).toBe(0)
    expect(evaluateTopChromeEase(0)).toBe(0)
    expect(evaluateTopChromeEase(1)).toBe(1)
    expect(evaluateTopChromeEase(1.4)).toBe(1)

    const p25 = evaluateTopChromeEase(0.25)
    const p50 = evaluateTopChromeEase(0.5)
    const p75 = evaluateTopChromeEase(0.75)
    // `--ease-fluid` is strongly front-loaded ease-out (0.22, 1, 0.36, 1)
    expect(p25).toBeGreaterThan(0.5)
    expect(p50).toBeGreaterThan(p25)
    expect(p75).toBeGreaterThan(p50)
    expect(p75).toBeLessThan(1)
  })

  it('computes asymmetric expand/collapse durations and zero for sub-pixel deltas', () => {
    expect(computeTopChromeAnimDurationMs(34, 34.2)).toBe(0)
    const expandSingle = computeTopChromeAnimDurationMs(0, 34)
    const collapseSingle = computeTopChromeAnimDurationMs(34, 0)
    const expandDouble = computeTopChromeAnimDurationMs(0, 66)
    expect(expandSingle).toBeGreaterThan(collapseSingle)
    expect(expandDouble).toBeGreaterThan(expandSingle)
    expect(expandDouble).toBeLessThanOrEqual(270)
    expect(computeTopChromeAnimDurationMs(30, 34)).toBeGreaterThanOrEqual(120)
  })

  it('drives progressive animation frames, supports mid-flight retargeting, and completes cleanly', () => {
    vi.useFakeTimers()
    let nowMs = 0
    const frames: number[] = []
    const completions: number[] = []
    const animator = new TopChromeHeightAnimator({
      onFrame: (h) => frames.push(h),
      onComplete: (h) => completions.push(h),
      frameIntervalMs: 8,
      now: () => nowMs,
    })

    animator.animate(0, 66)
    expect(animator.isAnimating()).toBe(true)
    expect(frames).toEqual([0])

    nowMs = 40
    vi.advanceTimersByTime(40)
    expect(frames.length).toBeGreaterThan(1)
    const midHeight = frames[frames.length - 1]
    expect(midHeight).toBeGreaterThan(0)
    expect(midHeight).toBeLessThan(66)

    // Mid-flight retarget from current height back down to 34
    const retargetStart = animator.getCurrentHeight()!
    animator.animate(retargetStart, 34)
    expect(animator.isAnimating()).toBe(true)
    expect(completions).toEqual([])

    nowMs = 400
    vi.advanceTimersByTime(400)
    expect(animator.isAnimating()).toBe(false)
    expect(animator.getCurrentHeight()).toBeNull()
    expect(completions).toEqual([34])
  })

  it('completes synchronously when reducedMotion is enabled and stops cleanly on cancel()', () => {
    vi.useFakeTimers()
    let nowMs = 0
    const frames: number[] = []
    const completions: number[] = []
    const animator = new TopChromeHeightAnimator({
      onFrame: (h) => frames.push(h),
      onComplete: (h) => completions.push(h),
      now: () => nowMs,
    })

    animator.animate(0, 34, { reducedMotion: true })
    expect(animator.isAnimating()).toBe(false)
    expect(frames).toEqual([])
    expect(completions).toEqual([34])

    animator.animate(34, 0)
    expect(animator.isAnimating()).toBe(true)
    animator.cancel()
    expect(animator.isAnimating()).toBe(false)
    nowMs = 500
    vi.advanceTimersByTime(500)
    expect(completions).toEqual([34])
  })
})
