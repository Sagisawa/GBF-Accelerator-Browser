/**
 * Pure layout math for the right-header tab strip.
 *
 * The strip is a flex row that must never silently clip its trailing tabs.
 * When the measured content no longer fits, this helper decides which tabs stay
 * visible and which ones move into the overflow menu. It is intentionally free
 * of DOM access so the behaviour can be unit-tested in a node environment.
 */

export interface TabOverflowMetrics {
  /** Tab ids in display order. */
  tabIds: readonly string[]
  /** The active tab; it is kept visible whenever physically possible. */
  activeId: string
  /** Width available to the strip, in CSS pixels. */
  availableWidth: number
  /** Measured width of every tab button, in CSS pixels. */
  widths: Readonly<Record<string, number>>
  /** Gap between adjacent tab buttons, in CSS pixels. */
  gap: number
  /** Horizontal padding inside the strip, in CSS pixels. */
  padding: number
  /** Width reserved for the overflow trigger (button plus its leading gap). */
  overflowButtonWidth: number
}

export interface TabOverflowResult {
  visibleIds: string[]
  hiddenIds: string[]
}

export function computeTabOverflow(metrics: TabOverflowMetrics): TabOverflowResult {
  const { tabIds, activeId, availableWidth, widths, gap, padding, overflowButtonWidth } = metrics
  const ids = [...tabIds]
  if (ids.length === 0) {
    return { visibleIds: [], hiddenIds: [] }
  }

  const widthOf = (id: string): number => Math.max(0, widths[id] ?? 0)
  const stripWidth = ids.reduce(
    (sum, id, index) => sum + widthOf(id) + (index > 0 ? gap : 0),
    padding,
  )
  if (stripWidth <= availableWidth) {
    return { visibleIds: ids, hiddenIds: [] }
  }

  // Reserve room for the overflow trigger before packing the remaining tabs.
  const budget = Math.max(0, availableWidth - Math.max(0, overflowButtonWidth))
  const visible: string[] = []
  let used = padding
  let closed = false

  for (const id of ids) {
    const isActive = id === activeId
    if (!isActive && closed) {
      continue
    }

    let cost = widthOf(id) + (visible.length > 0 ? gap : 0)
    if (isActive && used + cost > budget) {
      // The active tab must stay reachable: evict the right-most visible tab
      // until it fits, or until only the active tab would remain.
      while (visible.length > 0 && used + cost > budget) {
        const victim = visible.pop() as string
        used -= widthOf(victim) + (visible.length > 0 ? gap : 0)
        closed = true
        cost = widthOf(id) + (visible.length > 0 ? gap : 0)
      }
    }

    if (used + cost <= budget) {
      visible.push(id)
      used += cost
      continue
    }

    if (isActive) {
      // Extremely narrow strip: show the active tab even if it overflows a bit.
      visible.push(id)
      used += cost
    } else {
      closed = true
    }
  }

  const visibleSet = new Set(visible)
  return {
    visibleIds: visible,
    hiddenIds: ids.filter((id) => !visibleSet.has(id)),
  }
}
