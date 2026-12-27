import type { BookmarkSemanticIconKind } from './bookmarkIcons'
import type { TopChromeRowKind } from './types'

export interface BookmarkOverflowMenuEntry {
  bookmarkIndex: number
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
  items: BookmarkOverflowMenuEntry[]
  actions: BookmarkOverflowMenuActionLabels
  layout: BookmarkOverflowLayoutState
}

export type BookmarkOverflowMenuAction =
  | { type: 'activate'; bookmarkIndex: number }
  | { type: 'openInCompanion'; bookmarkIndex: number }
  | { type: 'contextMenu'; bookmarkIndex: number }
  | { type: 'addCurrentPage' }
  | { type: 'manageBookmarks' }
  | { type: 'toggleLayoutRow'; row: TopChromeRowKind }
  | { type: 'toggleLayoutOrder' }
