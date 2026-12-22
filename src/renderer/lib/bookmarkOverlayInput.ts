import { describeMouseButton } from '@shared/bookmarks'

export interface BookmarkOverlayInputDeps {
  rootEl: HTMLElement
  isHoverBindEnabled: () => boolean
  activateIndex: (index: number) => void
  openInCompanion: (index: number) => void
  openContextMenu: (index: number | null) => void
  bindHoveredMouse: (index: number | null, keymap: string) => void
}

/**
 * Attaches click, contextmenu, mousedown, and auxclick listeners to the floating bookmark
 * overlay strip:
 * - Left-click activates in place; Ctrl/Cmd+left-click always opens in a companion window.
 * - While `hoverBindEnabled` is true (default), middle/side mousedown preserves hover-bind.
 * - While `hoverBindEnabled` is false, middle-click suppresses autoscroll and opens in a
 *   companion window on `auxclick`.
 */
export function attachBookmarkOverlayMouseHandlers(deps: BookmarkOverlayInputDeps): void {
  const {
    rootEl,
    isHoverBindEnabled,
    activateIndex,
    openInCompanion,
    openContextMenu,
    bindHoveredMouse,
  } = deps

  const findBookmarkAnchor = (target: EventTarget | null): HTMLAnchorElement | null =>
    (target as Element | null)?.closest<HTMLAnchorElement>(
      'a.bookmark-item-lacia[data-bookmark-index]',
    ) ?? null

  const parseBookmarkIndex = (el: HTMLAnchorElement | null): number | null => {
    if (!el) return null
    const idx = Number.parseInt(el.dataset.bookmarkIndex ?? '', 10)
    return Number.isInteger(idx) ? idx : null
  }

  rootEl.addEventListener('click', (e) => {
    const idx = parseBookmarkIndex(findBookmarkAnchor(e.target))
    if (idx === null) return
    e.preventDefault()
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      openInCompanion(idx)
      return
    }
    activateIndex(idx)
  })

  rootEl.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    openContextMenu(parseBookmarkIndex(findBookmarkAnchor(e.target)))
  })

  rootEl.addEventListener('mousedown', (e) => {
    const target = findBookmarkAnchor(e.target)
    if (!target) return
    if (!isHoverBindEnabled()) {
      // Suppress Chromium's middle-click autoscroll so auxclick can open in companion cleanly.
      if (e.button === 1) {
        e.preventDefault()
      }
      return
    }
    const formatted = describeMouseButton({
      button: e.button,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
    })
    if (!formatted) return
    e.preventDefault()
    e.stopPropagation()
    bindHoveredMouse(parseBookmarkIndex(target), formatted)
  })

  rootEl.addEventListener('auxclick', (e) => {
    const target = findBookmarkAnchor(e.target)
    if (!target) return
    if (isHoverBindEnabled()) {
      if (e.button !== 1 && e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (e.button !== 1) return
    e.preventDefault()
    e.stopPropagation()
    const idx = parseBookmarkIndex(target)
    if (idx !== null) {
      openInCompanion(idx)
    }
  })
}
