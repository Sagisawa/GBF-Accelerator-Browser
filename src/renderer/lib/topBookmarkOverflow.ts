/**
 * Pure layout math for the top bookmark strip.
 *
 * When every bookmark fits naturally inside the strip's inner width, all items stay
 * visible with no overflow trigger. When space runs short:
 * - If generous room remains for the next bookmark (`>= trailingMinWidthPx`, plus
 *   extra allowance for folder chevron triggers), that trailing visible bookmark is
 *   truncated gracefully with an ellipsis instead of leaving a wide blank gap.
 * - Remaining items that cannot fit comfortably move into the `>>` overflow menu.
 */

export const TOP_BOOKMARK_GAP_PX = 2
export const TOP_BOOKMARK_MORE_BUTTON_PX = 24
export const TOP_BOOKMARK_MORE_GAP_PX = 4
export const TOP_BOOKMARK_MORE_RESERVE_PX =
  TOP_BOOKMARK_MORE_BUTTON_PX + TOP_BOOKMARK_MORE_GAP_PX
export const TOP_BOOKMARK_TRAILING_MIN_WIDTH_PX = 62
export const TOP_BOOKMARK_FOLDER_TRIGGER_EXTRA_PX = 14

export interface TopBookmarkOverflowOptions {
  /** Flex gap between adjacent bookmark slots, in CSS pixels. */
  gapPx?: number
  /** Width reserved for the `>>` button plus its leading gap, in CSS pixels. */
  overflowButtonReservePx?: number
  /** Minimum CSS px width required before truncating a trailing normal bookmark with ellipsis. */
  trailingMinWidthPx?: number
  /** Extra minimum CSS px width required for folder bookmarks that also render a chevron trigger. */
  folderTriggerExtraPx?: number
  /** Per-item flag indicating whether the slot renders a folder chevron trigger. */
  itemHasChildren?: readonly boolean[]
}

export interface TopBookmarkOverflowLayout {
  /** Number of items visible in the strip (`0..itemWidths.length`). */
  visibleCount: number
  /**
   * Max width in CSS pixels applied to the last visible item (`visibleCount - 1`)
   * when it is gracefully truncated with an ellipsis, or `null` when every visible
   * item renders at its full natural width.
   */
  trailingMaxWidthPx: number | null
}

export function computeTopBookmarkOverflowLayout(
  itemWidths: readonly number[],
  availableWidth: number,
  options: TopBookmarkOverflowOptions = {},
): TopBookmarkOverflowLayout {
  const count = itemWidths.length
  if (count === 0) return { visibleCount: 0, trailingMaxWidthPx: null }
  // Non-layout environment (e.g. unit tests without geometry stubs) or hidden transition frame:
  // fall back to showing every item rather than falsely collapsing the entire strip.
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    return { visibleCount: count, trailingMaxWidthPx: null }
  }
  for (let i = 0; i < count; i += 1) {
    const w = itemWidths[i]!
    if (!Number.isFinite(w) || w <= 0) {
      return { visibleCount: count, trailingMaxWidthPx: null }
    }
  }

  const gapPx = Math.max(0, options.gapPx ?? TOP_BOOKMARK_GAP_PX)
  const reservePx = Math.max(
    0,
    options.overflowButtonReservePx ?? TOP_BOOKMARK_MORE_RESERVE_PX,
  )
  const baseMinWidth = Math.max(
    0,
    options.trailingMinWidthPx ?? TOP_BOOKMARK_TRAILING_MIN_WIDTH_PX,
  )
  const folderExtra = Math.max(
    0,
    options.folderTriggerExtraPx ?? TOP_BOOKMARK_FOLDER_TRIGGER_EXTRA_PX,
  )
  const minWidthOf = (idx: number): number =>
    baseMinWidth + (options.itemHasChildren?.[idx] ? folderExtra : 0)

  // Pass 1: check whether all items fit naturally without showing the `>>` button.
  let prefixBeforeLast = 0
  for (let i = 0; i < count - 1; i += 1) {
    prefixBeforeLast += (i > 0 ? gapPx : 0) + itemWidths[i]!
  }
  const lastCost = (count > 1 ? gapPx : 0) + itemWidths[count - 1]!
  if (prefixBeforeLast + lastCost <= availableWidth) {
    return { visibleCount: count, trailingMaxWidthPx: null }
  }

  // Pass 1b: if all items before the final one fit naturally and the final item can truncate
  // comfortably in the remaining full width, show all items with no `>>` trigger needed.
  const remainingForLast = Math.floor(
    availableWidth - prefixBeforeLast - (count > 1 ? gapPx : 0),
  )
  if (
    baseMinWidth > 0 &&
    remainingForLast >= minWidthOf(count - 1) &&
    remainingForLast < itemWidths[count - 1]!
  ) {
    return {
      visibleCount: count,
      trailingMaxWidthPx: remainingForLast,
    }
  }

  // Pass 2: at least one item overflows, so reserve space for the `>>` trigger
  // before packing full items from left to right.
  const budget = Math.max(0, availableWidth - reservePx)
  let used = 0
  let visible = 0
  for (let i = 0; i < count; i += 1) {
    const cost = (i > 0 ? gapPx : 0) + itemWidths[i]!
    if (used + cost <= budget) {
      used += cost
      visible += 1
    } else {
      break
    }
  }

  // Pass 2b: if generous space remains before `>>`, keep the next item visible with
  // graceful ellipsis truncation instead of leaving a wide blank void.
  if (visible < count && baseMinWidth > 0) {
    const remaining = Math.floor(budget - used - (visible > 0 ? gapPx : 0))
    if (remaining >= minWidthOf(visible) && remaining < itemWidths[visible]!) {
      return {
        visibleCount: visible + 1,
        trailingMaxWidthPx: remaining,
      }
    }
  }

  return { visibleCount: visible, trailingMaxWidthPx: null }
}

export function computeVisibleTopBookmarkCount(
  itemWidths: readonly number[],
  availableWidth: number,
  options: TopBookmarkOverflowOptions = {},
): number {
  return computeTopBookmarkOverflowLayout(itemWidths, availableWidth, options).visibleCount
}
