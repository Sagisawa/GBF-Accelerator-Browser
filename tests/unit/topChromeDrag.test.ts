import { describe, expect, it } from 'vitest'
import {
  clampTopChromeDragExtraHeight,
  computeMaxDragExtraHeight,
  computeTopChromeSlotMetrics,
  getNextCycledTopChromeTier,
  getTopChromeTierExtraHeights,
  resolvePullDownTopChromeTier,
  TOP_CHROME_MAX_EXTRA_HEIGHT,
} from '../../src/renderer/lib/topChromeDrag'

describe('topChromeDrag', () => {
  it('resolves discrete tier transitions from drag deltaY with hysteresis', () => {
    // From Tier 0 (virtualY = 0 + deltaY)
    expect(resolvePullDownTopChromeTier(0, 10, 0)).toBe(0)
    expect(resolvePullDownTopChromeTier(0, 20, 0)).toBe(1)
    expect(resolvePullDownTopChromeTier(0, 54, 1)).toBe(2)

    // Hysteresis between Tier 1 and Tier 0: stay at 1 at virtualY=16, collapse at virtualY<=14
    expect(resolvePullDownTopChromeTier(1, -18, 1)).toBe(1) // 34 - 18 = 16
    expect(resolvePullDownTopChromeTier(1, -20, 1)).toBe(0) // 34 - 20 = 14

    // From Tier 1 -> Tier 2 at virtualY >= 54 (deltaY >= +20)
    expect(resolvePullDownTopChromeTier(1, 18, 1)).toBe(1) // 34 + 18 = 52
    expect(resolvePullDownTopChromeTier(1, 20, 1)).toBe(2) // 34 + 20 = 54

    // From Tier 2 (virtualY = 66 + deltaY): hysteresis holds 2 down to 47, drops to 1 at <=46, drops to 0 at <=14
    expect(resolvePullDownTopChromeTier(2, -18, 2)).toBe(2) // 66 - 18 = 48
    expect(resolvePullDownTopChromeTier(2, -20, 2)).toBe(1) // 66 - 20 = 46
    expect(resolvePullDownTopChromeTier(2, -52, 1)).toBe(0) // 66 - 52 = 14

    // Non-finite deltaY preserves currentTier
    expect(resolvePullDownTopChromeTier(1, Number.NaN, 1)).toBe(1)
  })

  it('cycles tiers cleanly on double click', () => {
    expect(getNextCycledTopChromeTier(0)).toBe(1)
    expect(getNextCycledTopChromeTier(1)).toBe(2)
    expect(getNextCycledTopChromeTier(2)).toBe(0)
  })

  it('clamps drag preview extraHeight by window height and preserves exact slot sum invariant', () => {
    expect(computeMaxDragExtraHeight(1000)).toBe(TOP_CHROME_MAX_EXTRA_HEIGHT)
    expect(computeMaxDragExtraHeight(200)).toBe(46) // 200 - 34 - 120
    expect(computeMaxDragExtraHeight(140)).toBe(0)

    expect(clampTopChromeDragExtraHeight(0, 25.4)).toBe(25.4)
    expect(clampTopChromeDragExtraHeight(34, -50)).toBe(0)
    expect(clampTopChromeDragExtraHeight(34, 60, 46)).toBe(46)

    for (const sample of [0, 0.4, 17, 33.7, 34, 48.3, 66]) {
      const m = computeTopChromeSlotMetrics(sample)
      expect(m.addressHeight + m.bookmarkHeight).toBe(m.totalInt)
    }
    const mid = computeTopChromeSlotMetrics(50)
    expect(mid.addressHeight).toBe(34)
    expect(mid.addressProgress).toBe(1)
    expect(mid.bookmarkHeight).toBe(16)
    expect(mid.bookmarkProgress).toBe(0.5)

    // Bookmarks-first order uses 32px Tier 1 and unveils bookmarks slot first
    expect(getTopChromeTierExtraHeights('bookmarks-first')).toEqual({ 0: 0, 1: 32, 2: 66 })
    expect(resolvePullDownTopChromeTier(0, 18, 0, 'bookmarks-first')).toBe(1)
    expect(resolvePullDownTopChromeTier(1, 20, 1, 'bookmarks-first')).toBe(2) // 32 + 20 = 52
    for (const sample of [0, 0.4, 16, 32, 49, 66]) {
      const m = computeTopChromeSlotMetrics(sample, 'bookmarks-first')
      expect(m.addressHeight + m.bookmarkHeight).toBe(m.totalInt)
    }
    const bmFirstMid = computeTopChromeSlotMetrics(50, 'bookmarks-first')
    expect(bmFirstMid.bookmarkHeight).toBe(32)
    expect(bmFirstMid.bookmarkProgress).toBe(1)
    expect(bmFirstMid.addressHeight).toBe(18)
  })
})
