import type { BookmarkSemanticIconKind } from './bookmarkIcons'
import type { TopChromeRowKind } from './types'

export interface BookmarkOverflowMenuEntry {
  bookmarkIndex: number
  /**
   * 0-based position in `resolveTopBarBookmarks(...)` for draggable top-level entries
   * (`mode: 'overflow' | 'all'`). Omitted for folder children and folder-only popups.
   */
  topBarPosition?: number
  label: string
  keymapLabel?: string
  disabled: boolean
  canOpenInCompanion: boolean
  semanticIcon: BookmarkSemanticIconKind
  faviconDataUrl?: string
  children?: BookmarkOverflowMenuEntry[]
}

export interface BookmarkOverflowLayoutState {
  addressVisible: boolean
  bookmarksVisible: boolean
  bookmarksFirst: boolean
  orderEnabled: boolean
  labels: {
    topBarLayout: string
    addressRow: string
    bookmarksRow: string
    bookmarksFirst: string
  }
}

export interface BookmarkOverflowMenuActionLabels {
  addCurrentPage?: string
  manageBookmarks: string
}

export interface BookmarkOverflowRenderPayload {
  visible: boolean
  theme: 'light' | 'dark'
  flyoutSide?: 'left' | 'right'
  renderSeq?: number
  reuseDom?: boolean
  /** True when refreshing an already-visible menu in place (e.g. after drag-to-reorder). */
  inPlaceUpdate?: boolean
  items: BookmarkOverflowMenuEntry[]
  actions: BookmarkOverflowMenuActionLabels
  layout: BookmarkOverflowLayoutState
}

export type BookmarkOverflowMenuAction =
  | { type: 'activate'; bookmarkIndex: number }
  | { type: 'openInCompanion'; bookmarkIndex: number }
  | { type: 'contextMenu'; bookmarkIndex: number }
  | { type: 'reorder'; bookmarkIndex: number; targetPosition: number }
  | { type: 'addCurrentPage' }
  | { type: 'manageBookmarks' }
  | { type: 'toggleLayoutRow'; row: TopChromeRowKind }
  | { type: 'toggleLayoutOrder' }

export interface BookmarkOverflowDropSlotRect {
  top: number
  bottom: number
}

export interface BookmarkOverflowDropResolution {
  insertSlot: number
  targetIndex: number
  /** Content-relative Y coordinate for the horizontal insertion bar, or null when drop is a no-op. */
  indicatorY: number | null
}

/**
 * Pure geometry resolver for vertical drag-to-reorder inside the bookmark overflow popup.
 */
export function resolveBookmarkOverflowDropTarget(
  pointerY: number,
  fromIndex: number,
  blocks: readonly BookmarkOverflowDropSlotRect[],
): BookmarkOverflowDropResolution | null {
  const total = blocks.length
  if (total <= 1 || fromIndex < 0 || fromIndex >= total) return null

  let insertSlot = total
  for (let i = 0; i < total; i += 1) {
    const block = blocks[i]!
    const mid = (block.top + block.bottom) / 2
    if (pointerY < mid) {
      insertSlot = i
      break
    }
  }

  const rawTarget = insertSlot > fromIndex ? insertSlot - 1 : insertSlot
  const targetIndex = Math.max(0, Math.min(total - 1, rawTarget))
  if (targetIndex === fromIndex) {
    return { insertSlot, targetIndex, indicatorY: null }
  }

  let indicatorY: number
  if (insertSlot === 0) {
    indicatorY = Math.max(2, Math.round(blocks[0]!.top - 1))
  } else if (insertSlot >= total) {
    indicatorY = Math.round(blocks[total - 1]!.bottom)
  } else {
    indicatorY = Math.round((blocks[insertSlot - 1]!.bottom + blocks[insertSlot]!.top) / 2) - 1
  }

  return { insertSlot, targetIndex, indicatorY }
}
