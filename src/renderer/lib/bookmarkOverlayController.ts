import {
  computeBookmarkEffectiveScale,
  formatBookmarkKeymapBadge,
  formatBookmarkKeymapLabel,
  getBookmarkCustomFontSize,
  getBookmarkFontColor,
  getBookmarkItemOuterWidth,
  isBookmarkOverlayIconsEnabled,
  isBookmarkOverlayKeymapBadgesEnabled,
  isBookmarkShownInOverlay,
  type BookmarkItem,
  type BookmarkOverlayState,
} from '@shared/bookmarks'
import type { AppLanguage } from '@shared/types'
import {
  createBookmarkIconSvg,
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from './bookmarkIconSvg'

export interface BookmarkOverlayControllerDeps {
  rootEl: HTMLDivElement
  viewportEl?: HTMLDivElement | null
  setInteractive: (interactive: boolean) => void
  setHoveredIndex: (index: number | null) => void
  elementFromPoint?: (x: number, y: number) => Element | null
  getViewportSize?: () => { width: number; height: number }
  getViewportRect?: () => { left: number; top: number; width: number; height: number }
}

export interface BookmarkOverlayController {
  applyState: (state: BookmarkOverlayState) => void
  getCurrentState: () => BookmarkOverlayState | null
  getOpenSubParentId: () => number | null
  handlePointerAt: (clientX: number, clientY: number) => void
  handlePointerLeave: () => void
  handleWheel: (
    event: Pick<WheelEvent, 'deltaY' | 'preventDefault'> & {
      clientX?: number
      clientY?: number
    },
  ) => void
  handleResize: () => void
  dispose: () => void
}

interface IndexedBookmark {
  item: BookmarkItem
  originalIndex: number
}

interface AnchorRenderFlags {
  hoverBindEnabled: boolean
  showIcons: boolean
  showKeymapBadges: boolean
}

interface AnchorRenderMeta {
  bg: string
  fg: string
  title: string
  labelText: string
  badgeText: string
  iconKind: BookmarkSemanticIconKind | null
  originalIndex: number
  subParentId: number
  isParentClass: boolean
  hoverBindEnabled: boolean
  labelEl: HTMLDivElement
  textEl: HTMLSpanElement
  iconEl: SVGSVGElement | null
  badgeEl: HTMLSpanElement | null
}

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

/**
 * Controls DOM reconciliation, sub-menu expansion, scrolling, and pointer state for the
 * floating side bookmark overlay strip.
 *
 * Top-level bookmarks always render inside the primary container (`pid === 0`), while sub-menu
 * containers (`pid > 0`) remain completely hidden (`opacity: 0; pointer-events: none`) until
 * explicitly opened by hovering a parent trigger. This prevents child bookmarks whose `index`
 * equals their `parent` slot from bleeding through and covering the parent item while closed.
 */
export function createBookmarkOverlayController(
  deps: BookmarkOverlayControllerDeps,
): BookmarkOverlayController {
  const { rootEl, viewportEl } = deps
  const resolveElementFromPoint =
    deps.elementFromPoint ?? ((x: number, y: number) => document.elementFromPoint(x, y))
  const getViewportSize =
    deps.getViewportSize ?? (() => ({ width: window.innerWidth, height: window.innerHeight }))
  const getViewportRect =
    deps.getViewportRect ??
    (() => {
      if (viewportEl) {
        const rect = viewportEl.getBoundingClientRect()
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      }
      const size = getViewportSize()
      return { left: 0, top: 0, width: size.width, height: size.height }
    })

  let currentState: BookmarkOverlayState | null = null
  let layerVisible = true
  let currentEffectiveScale = 1
  let currentLanguage: AppLanguage = 'zh'
  let scrollOffsetY = 0
  let savedMainScrollOffsetY: number | null = null
  let isExpanded = false
  let openSubParentId: number | null = null
  let hideOpacityTimer: number | null = null
  let collapseGraceTimer: number | null = null
  let lastInteractive = false
  let lastHoveredIndex: number | null = null

  const containerMap = new Map<number, HTMLDivElement>()
  const anchorMetaMap = new WeakMap<HTMLAnchorElement, AnchorRenderMeta>()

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
    deps.setInteractive(interactive)
  }

  function setHoveredIndexSafe(index: number | null): void {
    if (lastHoveredIndex === index) return
    lastHoveredIndex = index
    deps.setHoveredIndex(index)
  }

  function scheduleAutoFade(): void {
    clearHideOpacityTimer()
    if (!currentState) return
    const delay = currentState.config.hideDelay
    rootEl.classList.remove('is-faded')
    if (delay <= 0) {
      return
    }
    hideOpacityTimer = window.setTimeout(() => {
      hideOpacityTimer = null
      if (!isExpanded && currentState && currentState.config.hideDelay > 0) {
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
    const maxScroll = Math.max(0, Math.ceil(contentHeight - getViewportRect().height))
    scrollOffsetY = Math.max(0, Math.min(maxScroll, scrollOffsetY))
    for (const container of containerMap.values()) {
      container.style.transform =
        container === active && scrollOffsetY > 0 ? `translateY(${-scrollOffsetY}px)` : ''
    }
  }

  function setSubOpen(parentId: number | null): void {
    const prevParentId = openSubParentId
    openSubParentId = parentId
    rootEl.classList.toggle('has-sub-open', parentId !== null)
    for (const [pid, container] of containerMap.entries()) {
      if (pid <= 0) continue
      container.classList.toggle('sub-open', parentId !== null && pid === parentId)
    }
    if (prevParentId !== parentId) {
      if (prevParentId === null && parentId !== null) {
        savedMainScrollOffsetY = scrollOffsetY
      } else if (prevParentId !== null && parentId === null) {
        scrollOffsetY = savedMainScrollOffsetY ?? 0
        savedMainScrollOffsetY = null
      }
      // Preserve current scroll offset (clamped by applyScrollOffset) so opening a scrolled
      // parent bookmark keeps its sub-menu aligned under the cursor, and restore the main
      // container's offset when closing back to the top level.
      applyScrollOffset()
    }
  }

  function setExpanded(expanded: boolean): void {
    isExpanded = expanded
    rootEl.classList.toggle('is-expanded', expanded)
    if (expanded) {
      clearHideOpacityTimer()
      rootEl.classList.remove('is-faded')
    } else {
      const shouldResetScroll = currentState?.config.hideDelay !== -2
      const hadOpenSub = openSubParentId !== null
      if (shouldResetScroll) {
        savedMainScrollOffsetY = null
        scrollOffsetY = 0
      }
      setSubOpen(null)
      if (shouldResetScroll && !hadOpenSub) {
        applyScrollOffset()
      }
      scheduleAutoFade()
    }
  }

  function applyConfigStyles(): void {
    if (!currentState) return
    const { config } = currentState

    rootEl.style.setProperty('--bookmark-idle-opacity', String(config.opacity ?? 1))
    rootEl.style.setProperty('--bm-scale', String(currentEffectiveScale))
    rootEl.classList.toggle('bookmark-right', config.position === 'right')
    if (viewportEl) {
      viewportEl.classList.toggle('bookmark-right', config.position === 'right')
      if (
        typeof currentState.topSafeInsetPx === 'number' &&
        Number.isFinite(currentState.topSafeInsetPx)
      ) {
        viewportEl.style.setProperty(
          '--bm-top-inset',
          `${Math.max(0, Math.round(currentState.topSafeInsetPx))}px`,
        )
      }
      if (
        typeof currentState.stripWidthPx === 'number' &&
        Number.isFinite(currentState.stripWidthPx)
      ) {
        viewportEl.style.setProperty(
          '--bm-strip-width',
          `${Math.max(1, Math.round(currentState.stripWidthPx))}px`,
        )
      }
    }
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
      rootEl.style.setProperty(
        '--bm-custom-font',
        `${getBookmarkCustomFontSize(config.customHeight)}px`,
      )
    }

    const outerWidth =
      getBookmarkItemOuterWidth(config.size, config.customWidth) * currentEffectiveScale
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

  function resolveAnchorProps(
    entry: IndexedBookmark,
    parentId: number,
    flags: AnchorRenderFlags,
    hasChildren: boolean,
  ) {
    const { item, originalIndex } = entry
    const bg = item.background || '#297fc8'
    const fg = item.color || getBookmarkFontColor(bg)
    const isParentClass = parentId > 0 && !item.parent
    const subParentId = parentId > 0 ? parentId : hasChildren ? item.index | 0 : 0
    const title = item.keymap
      ? `${item.name} [${formatBookmarkKeymapLabel(item.keymap, currentLanguage)}]`
      : item.name
    const labelText = item.name || 'NoName'
    const iconKind: BookmarkSemanticIconKind | null = flags.showIcons
      ? resolveBookmarkSemanticIconKind(item.url, hasChildren, item.icon)
      : null
    const badgeText =
      flags.showKeymapBadges && item.keymap
        ? formatBookmarkKeymapBadge(item.keymap, currentLanguage)
        : ''
    return {
      bg,
      fg,
      title,
      labelText,
      badgeText,
      iconKind,
      originalIndex,
      subParentId,
      isParentClass,
    }
  }

  function createAnchorEl(
    entry: IndexedBookmark,
    parentId: number,
    flags: AnchorRenderFlags,
    hasChildren: boolean,
  ): HTMLAnchorElement {
    const {
      bg,
      fg,
      title,
      labelText,
      badgeText,
      iconKind,
      originalIndex,
      subParentId,
      isParentClass,
    } = resolveAnchorProps(entry, parentId, flags, hasChildren)

    const link = document.createElement('a')
    link.className = 'bookmark-item-lacia'
    if (isParentClass) {
      link.classList.add('bookmark-item-parent')
    }
    if (flags.hoverBindEnabled) {
      link.classList.add('hover-bind-target')
    }
    link.style.backgroundColor = bg
    link.style.color = fg
    link.title = title
    link.dataset.bookmarkIndex = String(originalIndex)
    if (subParentId > 0) {
      link.dataset.subParentId = String(subParentId)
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
    if (badgeText) {
      badgeEl = document.createElement('span')
      badgeEl.className = 'bookmark-keymap'
      badgeEl.textContent = badgeText
      link.appendChild(badgeEl)
    }

    anchorMetaMap.set(link, {
      bg,
      fg,
      title,
      labelText,
      badgeText,
      iconKind,
      originalIndex,
      subParentId,
      isParentClass,
      hoverBindEnabled: flags.hoverBindEnabled,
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
    flags: AnchorRenderFlags,
    hasChildren: boolean,
  ): void {
    const meta = anchorMetaMap.get(link)
    if (!meta) {
      link.replaceWith(createAnchorEl(entry, parentId, flags, hasChildren))
      return
    }

    const {
      bg,
      fg,
      title,
      labelText,
      badgeText,
      iconKind,
      originalIndex,
      subParentId,
      isParentClass,
    } = resolveAnchorProps(entry, parentId, flags, hasChildren)

    if (meta.isParentClass !== isParentClass) {
      link.classList.toggle('bookmark-item-parent', isParentClass)
      meta.isParentClass = isParentClass
    }
    if (meta.hoverBindEnabled !== flags.hoverBindEnabled) {
      link.classList.toggle('hover-bind-target', flags.hoverBindEnabled)
      meta.hoverBindEnabled = flags.hoverBindEnabled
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
    if (meta.subParentId !== subParentId) {
      if (subParentId > 0) {
        link.dataset.subParentId = String(subParentId)
      } else {
        delete link.dataset.subParentId
      }
      meta.subParentId = subParentId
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
    if (meta.badgeText !== badgeText) {
      if (badgeText) {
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
      meta.badgeText = badgeText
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
    flags: AnchorRenderFlags,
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

      const hasChildren = !entry.item.parent && parentIdsWithChildren.has(entry.item.index | 0)
      if (!existing) {
        container.appendChild(createAnchorEl(entry, parentId, flags, hasChildren))
      } else if (existing.tagName === 'A') {
        updateAnchorEl(existing as HTMLAnchorElement, entry, parentId, flags, hasChildren)
      } else {
        existing.replaceWith(createAnchorEl(entry, parentId, flags, hasChildren))
      }
    }

    while (container.children.length > slots.length) {
      container.lastElementChild?.remove()
    }
  }

  function renderBookmarks(): void {
    if (!currentState) return

    const indexed: IndexedBookmark[] = currentState.list
      .map((item, originalIndex) => ({
        item,
        originalIndex,
      }))
      .filter((entry) => isBookmarkShownInOverlay(entry.item))
    const parentEntries = indexed.filter((e) => !e.item.parent)
    const childEntries = indexed.filter((e) => Boolean(e.item.parent))

    // Track the effective top-level item at each slot (matching makeSlotList last-write-wins).
    const parentEntryByIndex = new Map<number, IndexedBookmark>()
    for (const parentEntry of parentEntries) {
      const idx = parentEntry.item.index | 0
      if (idx > 0) {
        parentEntryByIndex.set(idx, parentEntry)
      }
    }

    const childMap = new Map<number, IndexedBookmark[]>()
    for (const child of childEntries) {
      const pid = child.item.parent | 0
      if (pid <= 0 || !parentEntryByIndex.has(pid)) {
        continue
      }
      if (!childMap.has(pid)) {
        childMap.set(pid, [])
      }
      childMap.get(pid)!.push(child)
    }

    for (const [pid, list] of childMap.entries()) {
      const parentEntry = parentEntryByIndex.get(pid)
      if (!parentEntry) continue
      // Only place the parent item as an anchor inside the sub-container when no child occupies
      // the parent's own slot; otherwise the child owns that slot once the sub-menu opens.
      const hasSameSlotChild = list.some((entry) => (entry.item.index | 0) === pid)
      if (!hasSameSlotChild) {
        list.unshift(parentEntry)
      }
    }

    for (const [pid, el] of containerMap.entries()) {
      if (pid > 0 && !childMap.has(pid)) {
        el.remove()
        containerMap.delete(pid)
      }
    }

    const renderFlags: AnchorRenderFlags = {
      hoverBindEnabled: currentState.config.hoverBindEnabled,
      showIcons: isBookmarkOverlayIconsEnabled(currentState.config),
      showKeymapBadges: isBookmarkOverlayKeymapBadgesEnabled(currentState.config),
    }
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
        renderFlags,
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
    const el = resolveElementFromPoint(clientX, clientY)
    if (!el || !el.closest) return null
    return el.closest<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')
  }

  function resolveSubContainerSlotAnchor(subPid: number, slotNumber: number): HTMLAnchorElement | null {
    const container = containerMap.get(subPid)
    if (!container) return null
    const slotEl = container.children[slotNumber - 1]
    return slotEl && slotEl.tagName === 'A' ? (slotEl as HTMLAnchorElement) : null
  }

  function isPointerInsideExpandedColumn(clientX: number, clientY: number): boolean {
    if (!currentState) return false
    const { left, top, width: viewportWidth, height: viewportHeight } = getViewportRect()
    const localX = clientX - left
    const localY = clientY - top
    if (localX < 0 || localY < 0 || localX >= viewportWidth || localY >= viewportHeight) {
      return false
    }
    const outerWidth =
      (getBookmarkItemOuterWidth(currentState.config.size, currentState.config.customWidth) + 12) *
      currentEffectiveScale
    if (currentState.config.position === 'right') {
      return localX >= viewportWidth - outerWidth
    }
    return localX <= outerWidth
  }

  function handlePointerAt(clientX: number, clientY: number): void {
    if (!layerVisible || !currentState || !currentState.config.enabled) {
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

      let activeAnchor = anchor
      const subPidRaw = anchor.dataset.subParentId
      if (subPidRaw) {
        const subPid = Number.parseInt(subPidRaw, 10)
        if (Number.isInteger(subPid) && subPid > 0) {
          const didOpenSub = openSubParentId !== subPid
          setSubOpen(subPid)
          if (didOpenSub) {
            const subContainer = containerMap.get(subPid)
            const hoveredSubAnchor = findBookmarkAnchorAt(clientX, clientY)
            const resolvedSubAnchor =
              hoveredSubAnchor &&
              subContainer &&
              hoveredSubAnchor.closest('.bookmark-container-sub') === subContainer
                ? hoveredSubAnchor
                : resolveSubContainerSlotAnchor(subPid, subPid)
            if (resolvedSubAnchor) {
              activeAnchor = resolvedSubAnchor
            }
          }
        }
      } else {
        setSubOpen(null)
      }

      const idx = Number.parseInt(activeAnchor.dataset.bookmarkIndex ?? '', 10)
      setHoveredIndexSafe(Number.isInteger(idx) ? idx : null)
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

  function handlePointerLeave(): void {
    clearCollapseGraceTimer()
    setInteractiveSafe(false)
    setHoveredIndexSafe(null)
    if (isExpanded) {
      setExpanded(false)
      applyConfigStyles()
    } else if (openSubParentId !== null) {
      setSubOpen(null)
    }
  }

  function handleWheel(
    event: Pick<WheelEvent, 'deltaY' | 'preventDefault'> & {
      clientX?: number
      clientY?: number
    },
  ): void {
    if (
      !layerVisible ||
      !currentState ||
      !currentState.config.enabled ||
      (!isExpanded && currentState.config.hideDelay !== -2)
    ) {
      return
    }
    if (
      typeof event.clientX === 'number' &&
      typeof event.clientY === 'number' &&
      !isPointerInsideExpandedColumn(event.clientX, event.clientY)
    ) {
      return
    }
    const active = getActiveScrollContainer()
    if (!active) return
    const maxScroll = Math.max(
      0,
      Math.ceil(active.getBoundingClientRect().height - getViewportRect().height),
    )
    if (maxScroll <= 0) return
    event.preventDefault()
    scrollOffsetY = Math.max(0, Math.min(maxScroll, scrollOffsetY + event.deltaY * 0.6))
    applyScrollOffset()
  }

  function applyState(state: BookmarkOverlayState): void {
    currentState = state
    currentLanguage = state.language ?? 'zh'
    currentEffectiveScale =
      typeof state.effectiveScale === 'number' &&
      Number.isFinite(state.effectiveScale) &&
      state.effectiveScale > 0
        ? state.effectiveScale
        : computeBookmarkEffectiveScale(state.config, 1)
    if (state.overlayVisible === false) {
      layerVisible = false
      handlePointerLeave()
      if (viewportEl) {
        viewportEl.style.display = 'none'
      }
      applyConfigStyles()
      clearHideOpacityTimer()
      return
    }
    layerVisible = true
    if (viewportEl) {
      viewportEl.style.display = ''
    }
    if (!state.config.enabled) {
      handlePointerLeave()
    }
    renderBookmarks()
  }

  return {
    applyState,
    getCurrentState: () => currentState,
    getOpenSubParentId: () => openSubParentId,
    handlePointerAt,
    handlePointerLeave,
    handleWheel,
    handleResize: applyScrollOffset,
    dispose: () => {
      clearHideOpacityTimer()
      clearCollapseGraceTimer()
    },
  }
}
