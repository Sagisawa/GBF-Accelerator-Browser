import { describe, expect, it } from 'vitest'
import {
  computeTopBookmarkOverflowLayout,
  computeVisibleTopBookmarkCount,
  TOP_BOOKMARK_GAP_PX,
  TOP_BOOKMARK_MORE_RESERVE_PX,
} from '@renderer/lib/topBookmarkOverflow'

describe('computeTopBookmarkOverflowLayout', () => {
  it('returns 0 for an empty list', () => {
    expect(computeTopBookmarkOverflowLayout([], 400)).toEqual({
      visibleCount: 0,
      trailingMaxWidthPx: null,
    })
  })

  it('falls back to showing all items when container or item layout widths are unavailable', () => {
    expect(computeVisibleTopBookmarkCount([60, 60, 60], 0)).toBe(3)
    expect(computeVisibleTopBookmarkCount([60, 60, 60], Number.NaN)).toBe(3)
    expect(computeVisibleTopBookmarkCount([60, 0, 60], 200)).toBe(3)
  })

  it('shows every item without reserving overflow button space when total fits exact width', () => {
    // 3 items * 60 + 2 gaps * 4 = 188px
    expect(
      computeTopBookmarkOverflowLayout([60, 60, 60], 188, {
        gapPx: TOP_BOOKMARK_GAP_PX,
        overflowButtonReservePx: TOP_BOOKMARK_MORE_RESERVE_PX,
      }),
    ).toEqual({ visibleCount: 3, trailingMaxWidthPx: null })
    expect(computeVisibleTopBookmarkCount([60, 60, 60], 300)).toBe(3)
  })

  it('reserves space for the >> trigger on 1px overflow when remaining space is below trailing min width', () => {
    // 3 items [60, 60, 60] need 188px; at 187px remaining for 3rd is 59px < 68px -> 2 full + >>
    expect(computeTopBookmarkOverflowLayout([60, 60, 60], 187)).toEqual({
      visibleCount: 2,
      trailingMaxWidthPx: null,
    })

    // Reserving 28px also evicts the previous item when remaining space is still < 68px
    expect(computeTopBookmarkOverflowLayout([60, 60, 20], 147)).toEqual({
      visibleCount: 1,
      trailingMaxWidthPx: null,
    })
  })

  it('truncates a wide trailing bookmark with ellipsis when generous space remains before >>', () => {
    // Mirrors narrow 309px window: Huiji Wiki (89), GBF Wiki (88), GameWith GBF (119), Kamigame (120), NGA (90)
    // availableWidth = 304 -> budget = 304 - 28 = 276 -> 89 + 4 + 88 = 181, remaining = 276 - 181 - 4 = 91px >= 68px
    expect(computeTopBookmarkOverflowLayout([89, 88, 119, 120, 90], 304)).toEqual({
      visibleCount: 3,
      trailingMaxWidthPx: 91,
    })

    // Below 68px threshold (availableWidth = 280 -> budget = 252 -> remaining = 67px < 68px): folds cleanly into >>
    expect(computeTopBookmarkOverflowLayout([89, 88, 119, 120, 90], 280)).toEqual({
      visibleCount: 2,
      trailingMaxWidthPx: null,
    })
  })

  it('truncates the final bookmark without showing >> when every preceding item already fits', () => {
    // Only 3 items: [89, 88, 119] need 304px; at 280px, remainingForLast = 280 - 181 - 4 = 95px >= 68px
    expect(computeTopBookmarkOverflowLayout([89, 88, 119], 280)).toEqual({
      visibleCount: 3,
      trailingMaxWidthPx: 95,
    })

    // Below 68px threshold (availableWidth = 252 -> remainingForLast = 67px < 68px): folds into >>
    expect(computeTopBookmarkOverflowLayout([89, 88, 119], 252)).toEqual({
      visibleCount: 2,
      trailingMaxWidthPx: null,
    })
  })

  it('requires extra minimum width before truncating a folder bookmark with a chevron trigger', () => {
    // Normal item allows truncation at 74px (>= 68px)
    expect(
      computeTopBookmarkOverflowLayout([89, 88, 130, 90], 287, {
        itemHasChildren: [false, false, false, false],
      }),
    ).toEqual({ visibleCount: 3, trailingMaxWidthPx: 74 })

    // Folder item requires 68 + 14 = 82px, so at 74px it folds cleanly into >>
    expect(
      computeTopBookmarkOverflowLayout([89, 88, 130, 90], 287, {
        itemHasChildren: [false, false, true, false],
      }),
    ).toEqual({ visibleCount: 2, trailingMaxWidthPx: null })

    // At 82px folder item truncates cleanly with chevron preserved
    expect(
      computeTopBookmarkOverflowLayout([89, 88, 130, 90], 295, {
        itemHasChildren: [false, false, true, false],
      }),
    ).toEqual({ visibleCount: 3, trailingMaxWidthPx: 82 })
  })

  it('returns 0 when even the first item cannot truncate above the minimum width alongside >>', () => {
    // At 120px, budget = 92px >= 68px -> first item truncates to 92px while 2nd overflows
    expect(computeTopBookmarkOverflowLayout([100, 100], 120)).toEqual({
      visibleCount: 1,
      trailingMaxWidthPx: 92,
    })
    // At 95px, budget = 67px < 68px -> 0 visible, all overflow into >>
    expect(computeTopBookmarkOverflowLayout([100, 100], 95)).toEqual({
      visibleCount: 0,
      trailingMaxWidthPx: null,
    })
    expect(computeTopBookmarkOverflowLayout([100, 100], 20)).toEqual({
      visibleCount: 0,
      trailingMaxWidthPx: null,
    })
  })
})
