import {
  getBookmarkFontColor,
  getBookmarkItemOuterWidth,
  type BookmarkItem,
  type BookmarkState,
} from '@shared/bookmarks'

declare global {
  interface Window {
    bookmarkOverlay?: {
      getState(): Promise<BookmarkState>
      onStateChanged(cb: (state: BookmarkState) => void): () => void
      activateIndex(index: number): void
      setHoveredIndex(index: number | null): void
      setInteractive(interactive: boolean): void
      openContextMenu(index: number | null): void
    }
  }
}

const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement | null

let currentState: BookmarkState | null = null
let isExpanded = false
let openSubParentId: number | null = null
let hideOpacityTimer: number | null = null
let collapseGraceTimer: number | null = null
let lastInteractive = false
let lastHoveredIndex: number | null = null

function clearHideOpacityTimer(): void {
  if (hideOpacityTimer !== null) {
    window.clearTimeout(hideOpacityTimer)
    hideOpacityTimer = null
  }
}

function clearCollapseGraceTimer(): void {
  if (collapseGraceTimer !== null) {
    window.clearTimeout(collapseGraceTimer)
    collapseGraceTimer = null
  }
}

function setInteractiveSafe(interactive: boolean): void {
  if (lastInteractive === interactive) return
  lastInteractive = interactive
  window.bookmarkOverlay?.setInteractive(interactive)
}

function setHoveredIndexSafe(index: number | null): void {
  if (lastHoveredIndex === index) return
  lastHoveredIndex = index
  window.bookmarkOverlay?.setHoveredIndex(index)
}

function scheduleAutoFade(): void {
  clearHideOpacityTimer()
  if (!rootEl || !currentState) return
  const delay = currentState.config.hideDelay
  rootEl.classList.remove('is-faded')
  if (delay <= 0) {
    return
  }
  hideOpacityTimer = window.setTimeout(() => {
    hideOpacityTimer = null
    if (rootEl && !isExpanded && currentState && currentState.config.hideDelay > 0) {
      rootEl.classList.add('is-faded')
    }
  }, delay * 1000)
}

function setSubOpen(parentId: number | null): void {
  openSubParentId = parentId
  if (!rootEl) return
  rootEl.classList.toggle('has-sub-open', parentId !== null)
  const subs = rootEl.querySelectorAll<HTMLElement>('.bookmark-container-sub')
  for (const sub of subs) {
    const pid = Number.parseInt(sub.dataset.parentId ?? '', 10)
    sub.classList.toggle('sub-open', parentId !== null && pid === parentId)
  }
}

function setExpanded(expanded: boolean): void {
  isExpanded = expanded
  if (!rootEl) return
  rootEl.classList.toggle('is-expanded', expanded)
  if (expanded) {
    clearHideOpacityTimer()
    rootEl.classList.remove('is-faded')
  } else {
    setSubOpen(null)
    scheduleAutoFade()
  }
}

function applyConfigStyles(): void {
  if (!rootEl || !currentState) return
  const { config } = currentState

  rootEl.style.setProperty('--bookmark-idle-opacity', String(config.opacity ?? 1))
  rootEl.classList.toggle('bookmark-right', config.position === 'right')
  rootEl.classList.toggle('not-mixed-bookmark', config.mixed !== 'yes')
  rootEl.classList.remove('align-left-bookmark', 'align-center-bookmark', 'align-right-bookmark')
  rootEl.classList.add(`align-${config.align}-bookmark`)

  rootEl.classList.remove('autohide-bookmark', 'keep-bookmark', 'full-bookmark')
  if (config.hideDelay === 0) {
    rootEl.classList.add('autohide-bookmark')
  } else if (config.hideDelay === -1) {
    rootEl.classList.add('keep-bookmark')
  } else if (config.hideDelay === -2) {
    rootEl.classList.add('full-bookmark')
  }

  rootEl.classList.toggle('bookmark-remove-anime', !config.animation)
  rootEl.classList.remove('size-1', 'size-2', 'size-3')
  rootEl.classList.add(`size-${config.size}`)

  const outerWidth = getBookmarkItemOuterWidth(config.size)
  const edgeOffset = Math.max(0, Math.min(outerWidth, outerWidth - config.margin))

  if (config.position === 'right') {
    rootEl.style.left = 'auto'
    rootEl.style.right = isExpanded || config.hideDelay === -2 ? '0px' : `-${edgeOffset}px`
  } else {
    rootEl.style.right = 'auto'
    rootEl.style.left = isExpanded || config.hideDelay === -2 ? '0px' : `-${edgeOffset}px`
  }

  if (config.hideDelay <= 0) {
    clearHideOpacityTimer()
    rootEl.classList.remove('is-faded')
  } else if (!isExpanded) {
    scheduleAutoFade()
  } else {
    rootEl.classList.remove('is-faded')
  }
}

interface IndexedBookmark {
  item: BookmarkItem
  originalIndex: number
}

function makeSlotList(items: readonly IndexedBookmark[]): Array<IndexedBookmark | null> {
  if (items.length === 0) return []
  const maxIdx = Math.max(30, Math.min(100, ...items.map((entry) => entry.item.index)))
  const slots: Array<IndexedBookmark | null> = new Array(maxIdx).fill(null)
  for (const entry of items) {
    const slotIdx = Math.max(0, Math.min(maxIdx - 1, (entry.item.index | 0) - 1))
    slots[slotIdx] = entry
  }
  return slots
}

function buildContainerEl(
  slots: Array<IndexedBookmark | null>,
  parentId: number,
  hoverBindEnabled: boolean,
): HTMLDivElement {
  const container = document.createElement('div')
  container.className =
    parentId > 0 ? 'bookmark-container bookmark-container-sub' : 'bookmark-container'
  if (parentId > 0) {
    container.dataset.parentId = String(parentId)
  }

  for (const entry of slots) {
    if (!entry) {
      const placeholder = document.createElement('div')
      placeholder.className = 'bookmark-item-lacia'
      container.appendChild(placeholder)
      continue
    }

    const { item, originalIndex } = entry
    const bg = item.background || '#297fc8'
    const fg = item.color || getBookmarkFontColor(bg)
    const link = document.createElement('a')
    link.className = 'bookmark-item-lacia'
    if (parentId > 0 && (!item.parent || item.index === parentId)) {
      link.classList.add('bookmark-item-parent')
    }
    if (hoverBindEnabled) {
      link.classList.add('hover-bind-target')
    }
    link.style.backgroundColor = bg
    link.style.color = fg
    link.title = item.keymap ? `${item.name} [${item.keymap}]` : item.name
    link.dataset.bookmarkIndex = String(originalIndex)
    if (parentId > 0) {
      link.dataset.subParentId = String(parentId)
    }

    const label = document.createElement('div')
    label.textContent = item.name || 'NoName'
    link.appendChild(label)

    if (item.keymap) {
      const badge = document.createElement('span')
      badge.className = 'bookmark-keymap'
      badge.textContent = item.keymap
      link.appendChild(badge)
    }

    container.appendChild(link)
  }

  return container
}

function renderBookmarks(): void {
  if (!rootEl || !currentState) return
  rootEl.replaceChildren()

  const indexed: IndexedBookmark[] = currentState.list.map((item, originalIndex) => ({
    item,
    originalIndex,
  }))
  const parentEntries = indexed.filter((e) => !e.item.parent)
  const childEntries = indexed.filter((e) => Boolean(e.item.parent))

  const childMap = new Map<number, IndexedBookmark[]>()
  for (const child of childEntries) {
    const pid = child.item.parent | 0
    if (!childMap.has(pid)) {
      childMap.set(pid, [])
    }
    childMap.get(pid)!.push(child)
  }

  for (const [pid, list] of childMap.entries()) {
    const parentEntry = parentEntries.find((p) => p.item.index === pid)
    if (parentEntry) {
      list.unshift(parentEntry)
    }
  }

  const hoverBind = currentState.config.hoverBindEnabled
  for (const [pid, list] of childMap.entries()) {
    rootEl.appendChild(buildContainerEl(makeSlotList(list), pid, hoverBind))
  }
  rootEl.appendChild(buildContainerEl(makeSlotList(parentEntries), 0, hoverBind))

  applyConfigStyles()
  if (openSubParentId !== null && childMap.has(openSubParentId)) {
    setSubOpen(openSubParentId)
  } else {
    setSubOpen(null)
  }
}

function findBookmarkAnchorAt(clientX: number, clientY: number): HTMLAnchorElement | null {
  const el = document.elementFromPoint(clientX, clientY)
  if (!el || !el.closest) return null
  return el.closest<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')
}

function isPointerInsideExpandedColumn(clientX: number): boolean {
  if (!currentState) return false
  const outerWidth = getBookmarkItemOuterWidth(currentState.config.size) + 12
  if (currentState.config.position === 'right') {
    return clientX >= window.innerWidth - outerWidth
  }
  return clientX <= outerWidth
}

function handlePointerAt(clientX: number, clientY: number): void {
  if (!currentState || !currentState.config.enabled) {
    setInteractiveSafe(false)
    setHoveredIndexSafe(null)
    return
  }

  const anchor = findBookmarkAnchorAt(clientX, clientY)
  if (anchor) {
    clearCollapseGraceTimer()
    setInteractiveSafe(true)
    if (!isExpanded) {
      setExpanded(true)
      applyConfigStyles()
    }

    const idx = Number.parseInt(anchor.dataset.bookmarkIndex ?? '', 10)
    setHoveredIndexSafe(Number.isInteger(idx) ? idx : null)

    const subPidRaw = anchor.dataset.subParentId
    if (subPidRaw) {
      const subPid = Number.parseInt(subPidRaw, 10)
      if (Number.isInteger(subPid) && subPid > 0) {
        setSubOpen(subPid)
      }
    } else {
      setSubOpen(null)
    }
    return
  }

  setHoveredIndexSafe(null)

  if (isExpanded && isPointerInsideExpandedColumn(clientX)) {
    setInteractiveSafe(false)
    if (collapseGraceTimer === null) {
      collapseGraceTimer = window.setTimeout(() => {
        collapseGraceTimer = null
        setInteractiveSafe(false)
        setExpanded(false)
        applyConfigStyles()
      }, 140)
    }
    return
  }

  clearCollapseGraceTimer()
  setInteractiveSafe(false)
  if (isExpanded) {
    setExpanded(false)
    applyConfigStyles()
  }
}

document.addEventListener(
  'mousemove',
  (e) => {
    handlePointerAt(e.clientX, e.clientY)
  },
  { passive: true },
)

document.documentElement.addEventListener('mouseleave', () => {
  clearCollapseGraceTimer()
  setInteractiveSafe(false)
  setHoveredIndexSafe(null)
  if (isExpanded) {
    setExpanded(false)
    applyConfigStyles()
  }
})

window.addEventListener('blur', () => {
  clearCollapseGraceTimer()
  setInteractiveSafe(false)
  setHoveredIndexSafe(null)
  if (isExpanded) {
    setExpanded(false)
    applyConfigStyles()
  }
})

rootEl?.addEventListener('click', (e) => {
  const target = (e.target as Element | null)?.closest<HTMLAnchorElement>(
    'a.bookmark-item-lacia[data-bookmark-index]',
  )
  if (!target) return
  e.preventDefault()
  const idx = Number.parseInt(target.dataset.bookmarkIndex ?? '', 10)
  if (Number.isInteger(idx)) {
    window.bookmarkOverlay?.activateIndex(idx)
  }
})

rootEl?.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  const target = (e.target as Element | null)?.closest<HTMLAnchorElement>(
    'a.bookmark-item-lacia[data-bookmark-index]',
  )
  const idx = target ? Number.parseInt(target.dataset.bookmarkIndex ?? '', 10) : null
  window.bookmarkOverlay?.openContextMenu(
    idx !== null && Number.isInteger(idx) ? idx : null,
  )
})

function applyNewState(state: BookmarkState): void {
  currentState = state
  renderBookmarks()
}

window.bookmarkOverlay?.onStateChanged(applyNewState)
void window.bookmarkOverlay?.getState().then(applyNewState)
