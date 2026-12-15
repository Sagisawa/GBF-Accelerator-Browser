import {
  DEFAULT_TOP_CHROME_ORDER,
  sanitizeTopChromeOrder,
  type TopChromeOrder,
  type TopChromeTier,
} from '@shared/types'

export const TOP_CHROME_TITLE_BAR_HEIGHT = 34
export const TOP_CHROME_ADDRESS_BAR_HEIGHT = 34
export const TOP_CHROME_BOOKMARK_BAR_HEIGHT = 32
export const TOP_CHROME_MAX_EXTRA_HEIGHT =
  TOP_CHROME_ADDRESS_BAR_HEIGHT + TOP_CHROME_BOOKMARK_BAR_HEIGHT
export const TOP_CHROME_MIN_GAME_HEIGHT = 120

/** Additional chrome height (CSS px) added below the 34px titlebar at each tier (default order). */
export const TOP_CHROME_TIER_EXTRA_HEIGHTS: Record<TopChromeTier, number> = {
  0: 0,
  1: TOP_CHROME_ADDRESS_BAR_HEIGHT,
  2: TOP_CHROME_MAX_EXTRA_HEIGHT,
}

export function getTopChromeTierExtraHeights(
  order: TopChromeOrder = DEFAULT_TOP_CHROME_ORDER,
): Record<TopChromeTier, number> {
  if (sanitizeTopChromeOrder(order) === 'bookmarks-first') {
    return {
      0: 0,
      1: TOP_CHROME_BOOKMARK_BAR_HEIGHT,
      2: TOP_CHROME_MAX_EXTRA_HEIGHT,
    }
  }
  return TOP_CHROME_TIER_EXTRA_HEIGHTS
}

export interface TopChromeSlotMetrics {
  totalInt: number
  addressHeight: number
  addressProgress: number
  bookmarkHeight: number
  bookmarkProgress: number
}

export function computeMaxDragExtraHeight(windowHeight: number): number {
  if (!Number.isFinite(windowHeight) || windowHeight <= 0) {
    return TOP_CHROME_MAX_EXTRA_HEIGHT
  }
  return Math.max(
    0,
    Math.min(
      TOP_CHROME_MAX_EXTRA_HEIGHT,
      windowHeight - TOP_CHROME_TITLE_BAR_HEIGHT - TOP_CHROME_MIN_GAME_HEIGHT,
    ),
  )
}

export function clampTopChromeDragExtraHeight(
  startExtraHeight: number,
  deltaY: number,
  maxExtraHeight = TOP_CHROME_MAX_EXTRA_HEIGHT,
): number {
  const safeMax = Math.max(0, Math.min(TOP_CHROME_MAX_EXTRA_HEIGHT, maxExtraHeight))
  const safeStart = Number.isFinite(startExtraHeight)
    ? Math.max(0, Math.min(safeMax, startExtraHeight))
    : 0
  if (!Number.isFinite(deltaY)) {
    return safeStart
  }
  return Math.max(0, Math.min(safeMax, safeStart + deltaY))
}

export function computeTopChromeSlotMetrics(
  extraHeight: number,
  order: TopChromeOrder = DEFAULT_TOP_CHROME_ORDER,
): TopChromeSlotMetrics {
  const clamped = Number.isFinite(extraHeight)
    ? Math.max(0, Math.min(TOP_CHROME_MAX_EXTRA_HEIGHT, extraHeight))
    : 0
  const totalInt = Math.round(clamped)
  const bookmarksFirst = sanitizeTopChromeOrder(order) === 'bookmarks-first'
  const firstRowH = bookmarksFirst ? TOP_CHROME_BOOKMARK_BAR_HEIGHT : TOP_CHROME_ADDRESS_BAR_HEIGHT
  const secondRowH = bookmarksFirst ? TOP_CHROME_ADDRESS_BAR_HEIGHT : TOP_CHROME_BOOKMARK_BAR_HEIGHT

  const firstHeight = Math.min(firstRowH, totalInt)
  const secondHeight = Math.max(0, totalInt - firstRowH)
  const firstProgress = Math.min(1, clamped / firstRowH)
  const secondProgress = Math.max(0, Math.min(1, (clamped - firstRowH) / secondRowH))

  return {
    totalInt,
    addressHeight: bookmarksFirst ? secondHeight : firstHeight,
    addressProgress: bookmarksFirst ? secondProgress : firstProgress,
    bookmarkHeight: bookmarksFirst ? firstHeight : secondHeight,
    bookmarkProgress: bookmarksFirst ? firstProgress : secondProgress,
  }
}

/**
 * Resolves the target pull-down chrome tier from pointer drag deltaY using
 * discrete detent thresholds with hysteresis so dragging feels responsive
 * without flickering at tier boundaries.
 */
export function resolvePullDownTopChromeTier(
  startTier: TopChromeTier,
  deltaY: number,
  currentTier: TopChromeTier,
  order: TopChromeOrder = DEFAULT_TOP_CHROME_ORDER,
): TopChromeTier {
  if (!Number.isFinite(deltaY)) return currentTier
  const safeOrder = sanitizeTopChromeOrder(order)
  const tierHeights = getTopChromeTierExtraHeights(safeOrder)
  const firstRowHeight =
    safeOrder === 'bookmarks-first' ? TOP_CHROME_BOOKMARK_BAR_HEIGHT : TOP_CHROME_ADDRESS_BAR_HEIGHT
  const virtualY = tierHeights[startTier] + deltaY
  const expandTier2 = firstRowHeight + 20
  const collapseTier0 = firstRowHeight - 20
  const expandTier1 = firstRowHeight - 14
  const collapseTier1 = firstRowHeight + 12

  if (virtualY >= expandTier2) return 2
  if (virtualY <= collapseTier0) return 0
  if (currentTier === 0) return virtualY >= expandTier1 ? 1 : 0
  if (currentTier === 2) return virtualY <= collapseTier1 ? 1 : 2
  return 1
}

export function getNextCycledTopChromeTier(currentTier: TopChromeTier): TopChromeTier {
  if (currentTier === 0) return 1
  if (currentTier === 1) return 2
  return 0
}

export function buildTopChromeSlotInnerStyle(
  progress: number,
  moving: boolean,
): Record<string, string> {
  if (progress >= 1) {
    return {
      opacity: '1',
      transform: 'none',
      willChange: moving ? 'transform, opacity' : 'auto',
    }
  }
  const easedOpacity = Math.min(1, Math.pow(Math.max(0, progress), 0.85))
  const shiftY = -((1 - Math.max(0, progress)) * 6)
  return {
    opacity: String(Number(easedOpacity.toFixed(3))),
    transform: `translate3d(0, ${shiftY.toFixed(2)}px, 0)`,
    willChange: moving ? 'transform, opacity' : 'auto',
  }
}
