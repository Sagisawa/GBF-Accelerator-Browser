import 'virtual:platform-fonts'
import {
  computeBookmarkEffectiveScale,
  describeMouseButton,
  formatBookmarkKeymapBadge,
  formatBookmarkKeymapLabel,
  getBookmarkCustomFontSize,
  getBookmarkFontColor,
  getBookmarkItemOuterWidth,
  isBookmarkOverlayIconsEnabled,
  isBookmarkShownInOverlay,
  type BookmarkItem,
  type BookmarkOverlayState,
} from '@shared/bookmarks'
import type { AppLanguage } from '@shared/types'
import {
  createBookmarkIconSvg,
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from './lib/bookmarkIconSvg'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    bookmarkOverlay?: {
      getState(): Promise<BookmarkOverlayState>
      onStateChanged(cb: (state: BookmarkOverlayState) => void): () => void
      activateIndex(index: number): void
      setHoveredIndex(index: number | null): void
      setInteractive(interactive: boolean): void
      openContextMenu(index: number | null): void
      bindHoveredMouse(index: number | null, keymap: string): void
    }
  }
}

const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement | null

let currentState: BookmarkOverlayState | null = null
let currentEffectiveScale = 1
let currentLanguage: AppLanguage = 'zh'
let scrollOffsetY = 0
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

function getActiveScrollContainer(): HTMLDivElement | null {
  if (openSubParentId !== null) {
    return containerMap.get(openSubParentId) ?? null
  }
  return containerMap.get(0) ?? null
}

function applyScrollOffset(): void {
  const active = getActiveScrollContainer()
  if (!active) {
    scrollOffsetY = 0
    return
  }
  const contentHeight = active.getBoundingClientRect().height
  const maxScroll = Math.max(0, Math.ceil(contentHeight - window.innerHeight))
  scrollOffsetY = Math.max(0, Math.min(maxScroll, scrollOffsetY))
  for (const container of containerMap.values()) {
    container.style.transform =
      container === active && scrollOffsetY > 0 ? `translateY(${-scrollOffsetY}px)` : ''
  }
}

function setSubOpen(parentId: number | null): void {
  const prevParentId = openSubParentId
  openSubParentId = parentId
  if (!rootEl) return
  rootEl.classList.toggle('has-sub-open', parentId !== null)
  const subs = rootEl.querySelectorAll<HTMLElement>('.bookmark-container-sub')
  for (const sub of subs) {
    const pid = Number.parseInt(sub.dataset.parentId ?? '', 10)
    sub.classList.toggle('sub-open', parentId !== null && pid === parentId)
  }
  if (prevParentId !== parentId) {
    scrollOffsetY = 0
    applyScrollOffset()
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
    if (currentState?.config.hideDelay !== -2) {
      scrollOffsetY = 0
      applyScrollOffset()
    }
    scheduleAutoFade()
  }
}

function applyConfigStyles(): void {
  if (!rootEl || !currentState) return
  const { config } = currentState

  rootEl.style.setProperty('--bookmark-idle-opacity', String(config.opacity ?? 1))
  rootEl.style.setProperty('--bm-scale', String(currentEffectiveScale))
  rootEl.classList.toggle('bookmark-right', config.position === 'right')
  rootEl.classList.toggle('not-mixed-bookmark', config.mixed !== 'yes')
  rootEl.classList.toggle('has-icons', isBookmarkOverlayIconsEnabled(config))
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
  rootEl.classList.remove('size-1', 'size-2', 'size-3', 'size-4')
  rootEl.classList.add(`size-${config.size}`)

  if (config.size === 4) {
    rootEl.style.setProperty('--bm-custom-w', `${config.customWidth}px`)
    rootEl.style.setProperty('--bm-custom-h', `${config.customHeight}px`)
    rootEl.style.setProperty('--bm-custom-font', `${getBookmarkCustomFontSize(config.customHeight)}px`)
  }

  const outerWidth = getBookmarkItemOuterWidth(config.size, config.customWidth) * currentEffectiveScale
  const marginPx = config.margin * currentEffectiveScale
  const edgeOffset = Math.max(0, Math.min(outerWidth, outerWidth - marginPx))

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

interface AnchorRenderMeta {
  bg: string
  fg: string
  title: string
  labelText: string
  keymap: string
  iconKind: BookmarkSemanticIconKind | null
  originalIndex: number
  parentId: number
  isParentClass: boolean
  hoverBindEnabled: boolean
  labelEl: HTMLDivElement
  textEl: HTMLSpanElement
  iconEl: SVGSVGElement | null
  badgeEl: HTMLSpanElement | null
}

const containerMap = new Map<number, HTMLDivElement>()
const anchorMetaMap = new WeakMap<HTMLAnchorElement, AnchorRenderMeta>()

function makeSlotList(items: readonly IndexedBookmark[]): Array<IndexedBookmark | null> {
  if (items.length === 0) return []
  const maxIdx = Math.max(30, Math.min(100, Math.max(...items.map((entry) => entry.item.index))))
  const slots: Array<IndexedBookmark | null> = new Array(maxIdx).fill(null)
  for (const entry of items) {
    const slotIdx = Math.max(0, Math.min(maxIdx - 1, (entry.item.index | 0) - 1))
    slots[slotIdx] = entry
  }
  return slots
}

function createPlaceholderEl(): HTMLDivElement {
  const placeholder = document.createElement('div')
  placeholder.className = 'bookmark-item-lacia'
  return placeholder
}

function createAnchorEl(
  entry: IndexedBookmark,
  parentId: number,
  hoverBindEnabled: boolean,
  showIcons: boolean,
  hasChildren: boolean,
): HTMLAnchorElement {
  const { item, originalIndex } = entry
  const bg = item.background || '#297fc8'
  const fg = item.color || getBookmarkFontColor(bg)
  const isParentClass = parentId > 0 && (!item.parent || item.index === parentId)
  const title = item.keymap
    ? `${item.name} [${formatBookmarkKeymapLabel(item.keymap, currentLanguage)}]`
    : item.name
  const labelText = item.name || 'NoName'
  const iconKind: BookmarkSemanticIconKind | null = showIcons
    ? resolveBookmarkSemanticIconKind(item.url, hasChildren)
    : null

  const link = document.createElement('a')
  link.className = 'bookmark-item-lacia'
  if (isParentClass) {
    link.classList.add('bookmark-item-parent')
  }
  if (hoverBindEnabled) {
    link.classList.add('hover-bind-target')
  }
  link.style.backgroundColor = bg
  link.style.color = fg
  link.title = title
  link.dataset.bookmarkIndex = String(originalIndex)
  if (parentId > 0) {
    link.dataset.subParentId = String(parentId)
  }

  const labelEl = document.createElement('div')
  let iconEl: SVGSVGElement | null = null
  if (iconKind) {
    iconEl = createBookmarkIconSvg(iconKind)
    labelEl.appendChild(iconEl)
  }
  const textEl = document.createElement('span')
  textEl.className = 'bookmark-text'
  textEl.textContent = labelText
  labelEl.appendChild(textEl)
  link.appendChild(labelEl)

  let badgeEl: HTMLSpanElement | null = null
  if (item.keymap) {
    badgeEl = document.createElement('span')
    badgeEl.className = 'bookmark-keymap'
    badgeEl.textContent = formatBookmarkKeymapBadge(item.keymap, currentLanguage)
    link.appendChild(badgeEl)
  }

  anchorMetaMap.set(link, {
    bg,
    fg,
    title,
    labelText,
    keymap: item.keymap,
    iconKind,
    originalIndex,
    parentId,
    isParentClass,
    hoverBindEnabled,
    labelEl,
    textEl,
    iconEl,
    badgeEl,
  })

  return link
}

function updateAnchorEl(
  link: HTMLAnchorElement,
  entry: IndexedBookmark,
  parentId: number,
  hoverBindEnabled: boolean,
  showIcons: boolean,
  hasChildren: boolean,
): void {
  const meta = anchorMetaMap.get(link)
  if (!meta) {
    link.replaceWith(createAnchorEl(entry, parentId, hoverBindEnabled, showIcons, hasChildren))
    return
  }

  const { item, originalIndex } = entry
  const bg = item.background || '#297fc8'
  const fg = item.color || getBookmarkFontColor(bg)
  const isParentClass = parentId > 0 && (!item.parent || item.index === parentId)
  const title = item.keymap
    ? `${item.name} [${formatBookmarkKeymapLabel(item.keymap, currentLanguage)}]`
    : item.name
  const labelText = item.name || 'NoName'
  const iconKind: BookmarkSemanticIconKind | null = showIcons
    ? resolveBookmarkSemanticIconKind(item.url, hasChildren)
    : null

  if (meta.isParentClass !== isParentClass) {
    link.classList.toggle('bookmark-item-parent', isParentClass)
    meta.isParentClass = isParentClass
  }
  if (meta.hoverBindEnabled !== hoverBindEnabled) {
    link.classList.toggle('hover-bind-target', hoverBindEnabled)
    meta.hoverBindEnabled = hoverBindEnabled
  }
  if (meta.bg !== bg) {
    link.style.backgroundColor = bg
    meta.bg = bg
  }
  if (meta.fg !== fg) {
    link.style.color = fg
    meta.fg = fg
  }
  if (meta.title !== title) {
    link.title = title
    meta.title = title
  }
  if (meta.originalIndex !== originalIndex) {
    link.dataset.bookmarkIndex = String(originalIndex)
    meta.originalIndex = originalIndex
  }
  if (meta.parentId !== parentId) {
    if (parentId > 0) {
      link.dataset.subParentId = String(parentId)
    } else {
      delete link.dataset.subParentId
    }
    meta.parentId = parentId
  }
  if (meta.iconKind !== iconKind) {
    if (iconKind) {
      const nextIcon = createBookmarkIconSvg(iconKind)
      if (meta.iconEl) {
        meta.iconEl.replaceWith(nextIcon)
      } else {
        meta.labelEl.insertBefore(nextIcon, meta.textEl)
      }
      meta.iconEl = nextIcon
    } else if (meta.iconEl) {
      meta.iconEl.remove()
      meta.iconEl = null
    }
    meta.iconKind = iconKind
  }
  if (meta.labelText !== labelText) {
    meta.textEl.textContent = labelText
    meta.labelText = labelText
  }
  const badgeText = item.keymap ? formatBookmarkKeymapBadge(item.keymap, currentLanguage) : ''
  if (meta.keymap !== item.keymap || (meta.badgeEl && meta.badgeEl.textContent !== badgeText)) {
    if (item.keymap) {
      if (!meta.badgeEl) {
        meta.badgeEl = document.createElement('span')
        meta.badgeEl.className = 'bookmark-keymap'
        link.appendChild(meta.badgeEl)
      }
      meta.badgeEl.textContent = badgeText
    } else if (meta.badgeEl) {
      meta.badgeEl.remove()
      meta.badgeEl = null
    }
    meta.keymap = item.keymap
  }
}

function getOrCreateContainerEl(parentId: number): HTMLDivElement {
  const existing = containerMap.get(parentId)
  if (existing) {
    return existing
  }
  const container = document.createElement('div')
  container.className =
    parentId > 0 ? 'bookmark-container bookmark-container-sub' : 'bookmark-container'
  if (parentId > 0) {
    container.dataset.parentId = String(parentId)
  }
  containerMap.set(parentId, container)
  return container
}

function reconcileContainerEl(
  container: HTMLDivElement,
  slots: Array<IndexedBookmark | null>,
  parentId: number,
  hoverBindEnabled: boolean,
  showIcons: boolean,
  parentIdsWithChildren: ReadonlySet<number>,
): void {
  const children = container.children
  for (let i = 0; i < slots.length; i++) {
    const entry = slots[i]
    const existing = children[i] as HTMLElement | undefined

    if (!entry) {
      if (!existing) {
        container.appendChild(createPlaceholderEl())
      } else if (existing.tagName !== 'DIV') {
        existing.replaceWith(createPlaceholderEl())
      }
      continue
    }

    const hasChildren = !entry.item.parent && parentIdsWithChildren.has(entry.item.index)
    if (!existing) {
      container.appendChild(createAnchorEl(entry, parentId, hoverBindEnabled, showIcons, hasChildren))
    } else if (existing.tagName === 'A') {
      updateAnchorEl(
        existing as HTMLAnchorElement,
        entry,
        parentId,
        hoverBindEnabled,
        showIcons,
        hasChildren,
      )
    } else {
      existing.replaceWith(createAnchorEl(entry, parentId, hoverBindEnabled, showIcons, hasChildren))
    }
  }

  while (container.children.length > slots.length) {
    container.lastElementChild?.remove()
  }
}

function renderBookmarks(): void {
  if (!rootEl || !currentState) return

  const indexed: IndexedBookmark[] = currentState.list
    .map((item, originalIndex) => ({
      item,
      originalIndex,
    }))
    .filter((entry) => isBookmarkShownInOverlay(entry.item))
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

  for (const [pid, el] of containerMap.entries()) {
    if (pid > 0 && !childMap.has(pid)) {
      el.remove()
      containerMap.delete(pid)
    }
  }

  const hoverBind = currentState.config.hoverBindEnabled
  const showIcons = isBookmarkOverlayIconsEnabled(currentState.config)
  const parentIdsWithChildren = new Set<number>(childMap.keys())
  const orderedContainers: Array<{ pid: number; list: IndexedBookmark[] }> = []
  for (const [pid, list] of childMap.entries()) {
    orderedContainers.push({ pid, list })
  }
  orderedContainers.push({ pid: 0, list: parentEntries })

  for (let i = 0; i < orderedContainers.length; i++) {
    const { pid, list } = orderedContainers[i]
    const container = getOrCreateContainerEl(pid)
    reconcileContainerEl(
      container,
      makeSlotList(list),
      pid,
      hoverBind,
      showIcons,
      parentIdsWithChildren,
    )
    const currentChild = rootEl.children[i] ?? null
    if (currentChild !== container) {
      rootEl.insertBefore(container, currentChild)
    }
  }

  applyConfigStyles()
  if (openSubParentId !== null && childMap.has(openSubParentId)) {
    setSubOpen(openSubParentId)
  } else {
    setSubOpen(null)
  }
  applyScrollOffset()
}

function findBookmarkAnchorAt(clientX: number, clientY: number): HTMLAnchorElement | null {
  const el = document.elementFromPoint(clientX, clientY)
  if (!el || !el.closest) return null
  return el.closest<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')
}

function isPointerInsideExpandedColumn(clientX: number, clientY: number): boolean {
  if (!currentState) return false
  if (
    clientX < 0 ||
    clientY < 0 ||
    clientX >= window.innerWidth ||
    clientY >= window.innerHeight
  ) {
    return false
  }
  const outerWidth =
    (getBookmarkItemOuterWidth(currentState.config.size, currentState.config.customWidth) + 12) *
    currentEffectiveScale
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

  if (isExpanded && isPointerInsideExpandedColumn(clientX, clientY)) {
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

rootEl?.addEventListener('mousedown', (e) => {
  if (!currentState?.config.hoverBindEnabled) return
  const target = (e.target as Element | null)?.closest<HTMLAnchorElement>(
    'a.bookmark-item-lacia[data-bookmark-index]',
  )
  if (!target) return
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
  const idx = Number.parseInt(target.dataset.bookmarkIndex ?? '', 10)
  window.bookmarkOverlay?.bindHoveredMouse(Number.isInteger(idx) ? idx : null, formatted)
})

rootEl?.addEventListener('auxclick', (e) => {
  if (!currentState?.config.hoverBindEnabled) return
  if (e.button !== 1 && e.button !== 3 && e.button !== 4) return
  const target = (e.target as Element | null)?.closest<HTMLAnchorElement>(
    'a.bookmark-item-lacia[data-bookmark-index]',
  )
  if (!target) return
  e.preventDefault()
  e.stopPropagation()
})

document.addEventListener(
  'wheel',
  (e) => {
    if (
      !currentState ||
      !currentState.config.enabled ||
      (!isExpanded && currentState.config.hideDelay !== -2)
    ) {
      return
    }
    const active = getActiveScrollContainer()
    if (!active) return
    const maxScroll = Math.max(0, Math.ceil(active.getBoundingClientRect().height - window.innerHeight))
    if (maxScroll <= 0) return
    e.preventDefault()
    scrollOffsetY = Math.max(0, Math.min(maxScroll, scrollOffsetY + e.deltaY * 0.6))
    applyScrollOffset()
  },
  { passive: false },
)

window.addEventListener('resize', () => {
  applyScrollOffset()
})

let receivedLiveState = false

function applyNewState(state: BookmarkOverlayState): void {
  currentState = state
  currentLanguage = state.language ?? 'zh'
  currentEffectiveScale =
    typeof state.effectiveScale === 'number' &&
    Number.isFinite(state.effectiveScale) &&
    state.effectiveScale > 0
      ? state.effectiveScale
      : computeBookmarkEffectiveScale(state.config, 1)
  renderBookmarks()
}

window.bookmarkOverlay?.onStateChanged((state) => {
  receivedLiveState = true
  applyNewState(state)
})
void window.bookmarkOverlay?.getState().then((state) => {
  if (!receivedLiveState) {
    applyNewState(state)
  }
})
