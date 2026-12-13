import { describe, expect, it } from 'vitest'
import { computeTabOverflow, type TabOverflowMetrics } from '../../src/renderer/lib/tabOverflow'

const base: Omit<TabOverflowMetrics, 'tabIds' | 'activeId' | 'availableWidth' | 'widths'> = {
  gap: 2,
  padding: 4,
  overflowButtonWidth: 30,
}

describe('computeTabOverflow', () => {
  it('keeps every tab visible when the strip fits', () => {
    const result = computeTabOverflow({
      ...base,
      tabIds: ['a', 'b', 'c'],
      activeId: 'a',
      availableWidth: 200,
      widths: { a: 40, b: 40, c: 40 },
    })
    expect(result.visibleIds).toEqual(['a', 'b', 'c'])
    expect(result.hiddenIds).toEqual([])
  })

  it('hides trailing tabs when the strip overflows', () => {
    const result = computeTabOverflow({
      ...base,
      tabIds: ['a', 'b', 'c', 'd'],
      activeId: 'a',
      availableWidth: 120,
      widths: { a: 40, b: 40, c: 40, d: 40 },
    })
    expect(result.visibleIds).toEqual(['a', 'b'])
    expect(result.hiddenIds).toEqual(['c', 'd'])
  })

  it('keeps the active tab visible by evicting an earlier tab', () => {
    const result = computeTabOverflow({
      ...base,
      tabIds: ['a', 'b', 'c', 'd'],
      activeId: 'd',
      availableWidth: 120,
      widths: { a: 40, b: 40, c: 40, d: 40 },
    })
    expect(result.visibleIds).toContain('d')
    expect(result.hiddenIds).toContain('c')
    expect(result.hiddenIds).toContain('b')
  })

  it('falls back to only the active tab when space is extremely tight', () => {
    const result = computeTabOverflow({
      ...base,
      tabIds: ['a', 'b', 'c'],
      activeId: 'c',
      availableWidth: 20,
      widths: { a: 40, b: 40, c: 40 },
    })
    expect(result.visibleIds).toEqual(['c'])
    expect(result.hiddenIds).toEqual(['a', 'b'])
  })

  it('returns empty lists for an empty strip', () => {
    const result = computeTabOverflow({
      ...base,
      tabIds: [],
      activeId: 'a',
      availableWidth: 100,
      widths: {},
    })
    expect(result).toEqual({ visibleIds: [], hiddenIds: [] })
  })

  it('treats missing measurements as zero-width', () => {
    const result = computeTabOverflow({
      ...base,
      tabIds: ['a', 'b'],
      activeId: 'a',
      availableWidth: 10,
      widths: {},
    })
    expect(result.visibleIds).toEqual(['a', 'b'])
    expect(result.hiddenIds).toEqual([])
  })

  it('does not subtract an imaginary leading gap when evicting down to 0 or allow trailing non-active tabs after eviction', () => {
    // padding=4, gap=2, overflowButtonWidth=30 -> budget=44 (availableWidth=74).
    // 'a'(40) fits -> used=44; active 'b'(40) needs 42 -> pops 'a' (visible becomes empty -> subtract only 40, NOT 42 -> used=4),
    // then 'b' adds 40 -> used=44 <= 44. A tiny trailing tab 'c'(1) must stay hidden (closed=true).
    const result = computeTabOverflow({
      tabIds: ['a', 'b', 'c'],
      activeId: 'b',
      availableWidth: 74,
      overflowButtonWidth: 30,
      padding: 4,
      gap: 2,
      widths: { a: 40, b: 40, c: 1 },
    })
    expect(result.visibleIds).toEqual(['b'])
    expect(result.hiddenIds).toEqual(['a', 'c'])
  })
})
