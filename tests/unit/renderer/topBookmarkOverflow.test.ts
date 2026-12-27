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
    // 3 items * 60 + 2 gaps * 2 = 184px
    expect(
      computeTopBookmarkOverflowLayout([60, 60, 60], 184, {
        gapPx: TOP_BOOKMARK_GAP_PX,
        overflowButtonReservePx: TOP_BOOKMARK_MORE_RESERVE_PX,
      }),
    ).toEqual({ visibleCount: 3, trailingMaxWidthPx: null })
    expect(computeVisibleTopBookmarkCount([60, 60, 60], 300)).toBe(3)
  })

  it('reserves space for the >> trigger on 1px overflow when remaining space is below trailing min width', () => {
    // 3 items [60, 60, 60] need 184px; at 183px remaining for 3rd is 59px < 62px -> 2 full + >>
    expect(computeTopBookmarkOverflowLayout([60, 60, 60], 183)).toEqual({
      visibleCount: 2,
      trailingMaxWidthPx: null,
    })

    // Reserving 28px also evicts the previous item when remaining space is still < 62px
    // [60, 60, 20] needs 144px; at 143px budget is 115px < 122px -> 1 full, remaining = 53px < 62px
    expect(computeTopBookmarkOverflowLayout([60, 60, 20], 143)).toEqual({
      visibleCount: 1,
      trailingMaxWidthPx: null,
    })
  })

  it('truncates a wide trailing bookmark with ellipsis when generous space remains before >>', () => {
    // Narrow 317px Chinese window: 首页(54), 未确认(66), 输入房间(78), 通知设置(78), 木桩(54)
    // availableWidth = 301 -> budget = 273 -> 54 + 2 + 66 + 2 + 78 = 202, remaining = 273 - 202 - 2 = 69px >= 62px
    expect(computeTopBookmarkOverflowLayout([54, 66, 78, 78, 54], 301)).toEqual({
      visibleCount: 4,
      trailingMaxWidthPx: 69,
    })

    // Below 62px threshold (availableWidth = 293 -> budget = 265 -> remaining = 61px < 62px): folds cleanly into >>
    expect(computeTopBookmarkOverflowLayout([54, 66, 78, 78, 54], 293)).toEqual({
      visibleCount: 3,
      trailingMaxWidthPx: null,
    })
  })

  it('truncates the final bookmark without showing >> when every preceding item already fits', () => {
    // Only 3 items: [89, 88, 119] need 300px; at 276px, remainingForLast = 276 - 179 - 2 = 95px >= 62px
    expect(computeTopBookmarkOverflowLayout([89, 88, 119], 276)).toEqual({
      visibleCount: 3,
      trailingMaxWidthPx: 95,
    })

    // Below 62px threshold (availableWidth = 242 -> remainingForLast = 61px < 62px): folds into >>
    expect(computeTopBookmarkOverflowLayout([89, 88, 119], 242)).toEqual({
      visibleCount: 2,
      trailingMaxWidthPx: null,
    })
  })

  it('requires extra minimum width before truncating a folder bookmark with a chevron trigger', () => {
    // Normal item allows truncation at 70px (>= 62px): 89 + 2 + 88 + 2 = 181; budget = 251 -> availableWidth = 279
    expect(
      computeTopBookmarkOverflowLayout([89, 88, 130, 90], 279, {
        itemHasChildren: [false, false, false, false],
      }),
    ).toEqual({ visibleCount: 3, trailingMaxWidthPx: 70 })

    // Folder item requires 62 + 14 = 76px, so at 70px it folds cleanly into >>
    expect(
      computeTopBookmarkOverflowLayout([89, 88, 130, 90], 279, {
        itemHasChildren: [false, false, true, false],
      }),
    ).toEqual({ visibleCount: 2, trailingMaxWidthPx: null })

    // At 76px folder item truncates cleanly with chevron preserved (181 + 76 + 28 = 285)
    expect(
      computeTopBookmarkOverflowLayout([89, 88, 130, 90], 285, {
        itemHasChildren: [false, false, true, false],
      }),
    ).toEqual({ visibleCount: 3, trailingMaxWidthPx: 76 })
  })

  it('returns 0 when even the first item cannot truncate above the minimum width alongside >>', () => {
    // At 120px, budget = 92px >= 62px -> first item truncates to 92px while 2nd overflows
    expect(computeTopBookmarkOverflowLayout([100, 100], 120)).toEqual({
      visibleCount: 1,
      trailingMaxWidthPx: 92,
    })
    // At 89px, budget = 61px < 62px -> 0 visible, all overflow into >>
    expect(computeTopBookmarkOverflowLayout([100, 100], 89)).toEqual({
      visibleCount: 0,
      trailingMaxWidthPx: null,
    })
    expect(computeTopBookmarkOverflowLayout([100, 100], 20)).toEqual({
      visibleCount: 0,
      trailingMaxWidthPx: null,
    })
  })
})
