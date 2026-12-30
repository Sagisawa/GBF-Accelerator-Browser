import type { Ref } from 'vue'
import type { BookmarkPopupMenuPayload } from '@shared/ipcContract'
import type { ActiveRightTab } from '@shared/types'
import {
  buildBookmarkConfigPatch,
  type BookmarkConfig,
  type BookmarkImportResult,
  type BookmarkItem,
  type BookmarkState,
} from '@shared/bookmarks'

export interface BookmarksActionsContext {
  bookmarkState: Ref<BookmarkState>
  pendingBookmarkEditIndex: Ref<number | null>
  pendingBookmarkTopBarFocus: Ref<boolean>
  setActiveTab: (tab: ActiveRightTab) => Promise<void>
}

/**
 * Bookmark CRUD, top-bar ordering, JSON import/export, and cross-view focus actions.
 */
export function createBookmarksActions(ctx: BookmarksActionsContext) {
  const {
    bookmarkState,
    pendingBookmarkEditIndex,
    pendingBookmarkTopBarFocus,
    setActiveTab,
  } = ctx

  async function activateBookmarkFromShell(index: number): Promise<void> {
    await window.gbfShell?.activateBookmarkFromShell?.(index)
  }

  async function openBookmarkInCompanionFromShell(index: number): Promise<void> {
    await window.gbfShell?.openBookmarkInCompanionFromShell?.(index)
  }

  async function reorderTopBarBookmark(
    fromIndex: number,
    toPosition: number,
  ): Promise<BookmarkState | null> {
    if (typeof window.gbfShell?.reorderTopBarBookmark !== 'function') return null
    const next = await window.gbfShell.reorderTopBarBookmark(fromIndex, toPosition)
    bookmarkState.value = next
    return next
  }

  async function popupTopBookmarkMenu(payload?: BookmarkPopupMenuPayload): Promise<void> {
    await window.gbfShell?.popupTopBookmarkMenu?.(payload)
  }

  function prewarmBookmarkOverflow(): void {
    window.gbfShell?.prewarmBookmarkOverflow?.()
  }

  function syncBookmarkOverflow(overflowBookmarkIndices: number[]): void {
    window.gbfShell?.syncBookmarkOverflow?.(overflowBookmarkIndices)
  }

  async function openBookmarkManager(target?: number | 'top-bar'): Promise<void> {
    if (typeof window.gbfShell?.openBookmarkManager === 'function') {
      await window.gbfShell.openBookmarkManager(target)
      return
    }
    if (target === 'top-bar') {
      pendingBookmarkTopBarFocus.value = true
    } else if (typeof target === 'number' && Number.isInteger(target)) {
      pendingBookmarkEditIndex.value = target
    }
    await setActiveTab('bookmarks')
  }

  async function updateBookmarkConfig(patch: Partial<BookmarkConfig>): Promise<BookmarkState> {
    const plainPatch = buildBookmarkConfigPatch(patch)
    const next = await window.gbfShell.updateBookmarkConfig(plainPatch)
    bookmarkState.value = next
    return next
  }

  async function setBookmarkList(list: BookmarkItem[]): Promise<BookmarkState> {
    const plainList: BookmarkItem[] = list.map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      name: item.name,
      url: item.url,
      background: item.background,
      ...(item.color ? { color: item.color } : {}),
      index: item.index,
      parent: item.parent,
      keymap: item.keymap,
      ...(item.icon ? { icon: item.icon } : {}),
      ...(item.showInOverlay === false ? { showInOverlay: false } : {}),
      ...(typeof item.showInTopBar === 'boolean' ? { showInTopBar: item.showInTopBar } : {}),
    }))
    const next = await window.gbfShell.setBookmarkList(plainList)
    bookmarkState.value = next
    return next
  }

  async function resetBookmarkDefaults(): Promise<BookmarkState> {
    const next = await window.gbfShell.resetBookmarkDefaults()
    bookmarkState.value = next
    return next
  }

  async function importBookmarkJson(): Promise<{ canceled: boolean; result?: BookmarkImportResult }> {
    const resp = await window.gbfShell.importBookmarkJson()
    if (!resp.canceled && resp.result?.ok) {
      bookmarkState.value = resp.result.state
    }
    return resp
  }

  async function exportBookmarkJson(): Promise<{
    canceled: boolean
    filePath?: string
    error?: string
  }> {
    return window.gbfShell.exportBookmarkJson()
  }

  function consumePendingBookmarkEditIndex(): number | null {
    const idx = pendingBookmarkEditIndex.value
    pendingBookmarkEditIndex.value = null
    return idx
  }

  function consumePendingBookmarkTopBarFocus(): boolean {
    const pending = pendingBookmarkTopBarFocus.value
    pendingBookmarkTopBarFocus.value = false
    return pending
  }

  return {
    activateBookmarkFromShell,
    openBookmarkInCompanionFromShell,
    reorderTopBarBookmark,
    popupTopBookmarkMenu,
    prewarmBookmarkOverflow,
    syncBookmarkOverflow,
    openBookmarkManager,
    updateBookmarkConfig,
    setBookmarkList,
    resetBookmarkDefaults,
    importBookmarkJson,
    exportBookmarkJson,
    consumePendingBookmarkEditIndex,
    consumePendingBookmarkTopBarFocus,
  }
}
