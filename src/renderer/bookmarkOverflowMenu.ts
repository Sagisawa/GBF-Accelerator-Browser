import 'virtual:platform-fonts'
import {
  getBookmarkIconSvgShapes,
  type BookmarkIconSvgShape,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'
import {
  resolveBookmarkOverflowDropTarget,
  type BookmarkOverflowDropSlotRect,
  type BookmarkOverflowMenuAction,
  type BookmarkOverflowMenuEntry,
  type BookmarkOverflowRenderPayload,
} from '@shared/bookmarkOverflowMenu'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    bookmarkOverflowMenu?: {
      onRender(cb: (payload: BookmarkOverflowRenderPayload) => void): () => void
      sendAction(action: BookmarkOverflowMenuAction): void
      resize(height: number): void
      ready(seq?: number): void
      close(): void
    }
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg'

type ExtraSvgShape =
  | BookmarkIconSvgShape
  | ['line', number, number, number, number]

const ACTION_ICON_SHAPES: Record<
  'add-current' | 'manage' | 'top-chrome' | 'chevron' | 'check',
  readonly ExtraSvgShape[]
> = {
  'add-current': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 8, 12, 16, 12],
    ['line', 12, 8, 12, 16],
  ],
  manage: getBookmarkIconSvgShapes('settings'),
  'top-chrome': [
    ['rect', 3, 4, 18, 16, 2],
    ['line', 3, 9, 21, 9],
    ['line', 3, 14, 21, 14],
  ],
  chevron: [['path', 'm9 18 6-6-6-6']],
  check: [['path', 'M20 6 9 17l-5-5']],
}

function createSvgFromShapes(
  shapes: readonly ExtraSvgShape[],
  className?: string,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.9')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  if (className) {
    svg.setAttribute('class', className)
  }
  for (const shape of shapes) {
    const tag = shape[0]
    if (tag === 'path') {
      const el = document.createElementNS(SVG_NS, 'path')
      el.setAttribute('d', shape[1])
      svg.appendChild(el)
    } else if (tag === 'circle') {
      const el = document.createElementNS(SVG_NS, 'circle')
      el.setAttribute('cx', String(shape[1]))
      el.setAttribute('cy', String(shape[2]))
      el.setAttribute('r', String(shape[3]))
      svg.appendChild(el)
    } else if (tag === 'rect') {
      const el = document.createElementNS(SVG_NS, 'rect')
      el.setAttribute('x', String(shape[1]))
      el.setAttribute('y', String(shape[2]))
      el.setAttribute('width', String(shape[3]))
      el.setAttribute('height', String(shape[4]))
      if (shape[5] !== undefined) {
        el.setAttribute('rx', String(shape[5]))
      }
      svg.appendChild(el)
    } else if (tag === 'line') {
      const el = document.createElementNS(SVG_NS, 'line')
      el.setAttribute('x1', String(shape[1]))
      el.setAttribute('y1', String(shape[2]))
      el.setAttribute('x2', String(shape[3]))
      el.setAttribute('y2', String(shape[4]))
      svg.appendChild(el)
    }
  }
  return svg
}

function createBookmarkIconEl(
  semanticIcon: BookmarkSemanticIconKind,
  faviconDataUrl?: string,
): HTMLSpanElement {
  const wrap = document.createElement('span')
  wrap.className = 'bm-menu-icon'
  if (faviconDataUrl && faviconDataUrl.startsWith('data:image/')) {
    const img = document.createElement('img')
    img.src = faviconDataUrl
    img.alt = ''
    img.draggable = false
    img.addEventListener('error', () => {
      wrap.replaceChildren(createSvgFromShapes(getBookmarkIconSvgShapes(semanticIcon)))
    })
    wrap.appendChild(img)
    return wrap
  }
  wrap.appendChild(createSvgFromShapes(getBookmarkIconSvgShapes(semanticIcon)))
  return wrap
}

const stage = document.getElementById('bookmark-overflow-stage')
const root = document.getElementById('bookmark-overflow-menu')
const flyout = document.getElementById('bookmark-overflow-flyout')

stage?.addEventListener('mousedown', (event) => {
  if (event.target === stage) {
    setLayoutExpanded(false)
    window.bookmarkOverflowMenu?.close()
  }
})

let currentPayload: BookmarkOverflowRenderPayload | null = null
const expandedFolders = new Set<number>()
let layoutExpanded = false
let layoutCollapseTimer: number | null = null
let layoutTriggerBtn: HTMLButtonElement | null = null
let pendingReadyRaf1: number | null = null
let pendingReadyRaf2: number | null = null

const DRAG_THRESHOLD_PX = 5
const EDGE_AUTOSCROLL_PX = 24
const EDGE_AUTOSCROLL_STEP = 10

interface TopLevelDomBlock {
  button: HTMLButtonElement
  sublist: HTMLElement | null
  entry: BookmarkOverflowMenuEntry
  itemIndex: number
}

interface ActiveDragState {
  pointerId: number
  startX: number
  startY: number
  fromIndex: number
  bookmarkIndex: number
  button: HTMLButtonElement
  sublist: HTMLElement | null
  started: boolean
  menuRect: DOMRect | null
  blocks: BookmarkOverflowDropSlotRect[]
  targetIndex: number
}

const dropIndicator = document.createElement('div')
dropIndicator.className = 'bm-drop-indicator'
dropIndicator.setAttribute('aria-hidden', 'true')
dropIndicator.hidden = true

let topLevelBlocks: TopLevelDomBlock[] = []
let activeDrag: ActiveDragState | null = null
let suppressNextClick = false
let suppressClickResetTimer: number | null = null
let pendingCancelClickSuppressor: ((event: MouseEvent) => void) | null = null

function clearCancelClickSuppressor(): void {
  if (pendingCancelClickSuppressor) {
    window.removeEventListener('click', pendingCancelClickSuppressor, true)
    pendingCancelClickSuppressor = null
  }
}

function armCancelClickSuppressor(): void {
  clearCancelClickSuppressor()
  const suppressor = (event: MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    clearCancelClickSuppressor()
  }
  pendingCancelClickSuppressor = suppressor
  window.addEventListener('click', suppressor, true)
}

window.addEventListener('pointerdown', clearCancelClickSuppressor, true)

function removeDragWindowListeners(): void {
  window.removeEventListener('pointermove', onDragPointerMove)
  window.removeEventListener('pointerup', onDragPointerUp)
  window.removeEventListener('pointercancel', onDragPointerCancel)
}

function clearDragState(): ActiveDragState | null {
  const drag = activeDrag
  activeDrag = null
  removeDragWindowListeners()
  dropIndicator.hidden = true
  root?.classList.remove('is-dragging-list')
  if (drag) {
    drag.button.classList.remove('is-drag-source')
    drag.sublist?.classList.remove('is-drag-source')
    if (drag.started) {
      try {
        drag.button.releasePointerCapture?.(drag.pointerId)
      } catch {
        // Ignore if pointer capture was already released
      }
    }
  }
  return drag
}

function cancelActiveDrag(options?: { suppressClick?: boolean }): void {
  const cancelled = clearDragState()
  if (options?.suppressClick && cancelled?.started) {
    armCancelClickSuppressor()
  }
}

function scheduleSuppressNextClick(): void {
  suppressNextClick = true
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
  }
  suppressClickResetTimer = window.setTimeout(() => {
    suppressNextClick = false
    suppressClickResetTimer = null
  }, 0)
}

function onDragPointerMove(event: PointerEvent): void {
  if (!activeDrag || event.pointerId !== activeDrag.pointerId || !root) return

  if (!activeDrag.started) {
    const dist = Math.hypot(event.clientX - activeDrag.startX, event.clientY - activeDrag.startY)
    if (dist < DRAG_THRESHOLD_PX) return

    activeDrag.started = true
    setLayoutExpanded(false)

    const menuRect = root.getBoundingClientRect()
    const borderTop = root.clientTop
    const scrollTop = root.scrollTop
    const blocks: BookmarkOverflowDropSlotRect[] = topLevelBlocks.map((item) => {
      const btnRect = item.button.getBoundingClientRect()
      const bottomEdge = item.sublist
        ? item.sublist.getBoundingClientRect().bottom
        : btnRect.bottom
      return {
        top: btnRect.top - menuRect.top - borderTop + scrollTop,
        bottom: bottomEdge - menuRect.top - borderTop + scrollTop,
      }
    })
    activeDrag.menuRect = menuRect
    activeDrag.blocks = blocks

    root.classList.add('is-dragging-list')
    activeDrag.button.classList.add('is-drag-source')
    activeDrag.sublist?.classList.add('is-drag-source')
    try {
      activeDrag.button.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore environments without pointer capture support
    }
  }

  event.preventDefault()

  const menuRect = activeDrag.menuRect
  if (menuRect && root.scrollHeight > root.clientHeight) {
    if (event.clientY < menuRect.top + EDGE_AUTOSCROLL_PX) {
      root.scrollTop = Math.max(0, root.scrollTop - EDGE_AUTOSCROLL_STEP)
    } else if (event.clientY > menuRect.bottom - EDGE_AUTOSCROLL_PX) {
      root.scrollTop = Math.min(
        root.scrollHeight - root.clientHeight,
        root.scrollTop + EDGE_AUTOSCROLL_STEP,
      )
    }
  }

  const pointerContentY = menuRect
    ? event.clientY - menuRect.top - root.clientTop + root.scrollTop
    : 0
  const resolution = resolveBookmarkOverflowDropTarget(
    pointerContentY,
    activeDrag.fromIndex,
    activeDrag.blocks,
  )
  if (!resolution) {
    dropIndicator.hidden = true
    return
  }

  activeDrag.targetIndex = resolution.targetIndex
  if (resolution.indicatorY !== null) {
    dropIndicator.style.top = `${resolution.indicatorY}px`
    dropIndicator.hidden = false
  } else {
    dropIndicator.hidden = true
  }
}

function onDragPointerUp(event: PointerEvent): void {
  if (!activeDrag || event.pointerId !== activeDrag.pointerId) return
  const wasStarted = activeDrag.started
  const fromIndex = activeDrag.fromIndex
  const bookmarkIndex = activeDrag.bookmarkIndex
  const targetIndex = activeDrag.targetIndex

  clearDragState()

  if (!wasStarted) return
  scheduleSuppressNextClick()

  if (targetIndex !== fromIndex) {
    const targetEntry = currentPayload?.items[targetIndex]
    if (targetEntry && typeof targetEntry.topBarPosition === 'number') {
      window.bookmarkOverflowMenu?.sendAction({
        type: 'reorder',
        bookmarkIndex,
        targetPosition: targetEntry.topBarPosition,
      })
    }
  }
}

function onDragPointerCancel(event: PointerEvent): void {
  if (!activeDrag || event.pointerId !== activeDrag.pointerId) return
  cancelActiveDrag()
}

function beginDragCandidate(block: TopLevelDomBlock, event: PointerEvent): void {
  if (
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    (event.pointerType === 'touch' && !event.isPrimary) ||
    activeDrag !== null
  ) {
    return
  }
  if (typeof block.entry.topBarPosition !== 'number' || topLevelBlocks.length <= 1) return

  activeDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    fromIndex: block.itemIndex,
    bookmarkIndex: block.entry.bookmarkIndex,
    button: block.button,
    sublist: block.sublist,
    started: false,
    menuRect: null,
    blocks: [],
    targetIndex: block.itemIndex,
  }
  window.addEventListener('pointermove', onDragPointerMove)
  window.addEventListener('pointerup', onDragPointerUp)
  window.addEventListener('pointercancel', onDragPointerCancel)
}

function cancelPendingReadyRafs(): void {
  if (pendingReadyRaf1 !== null) {
    cancelAnimationFrame(pendingReadyRaf1)
    pendingReadyRaf1 = null
  }
  if (pendingReadyRaf2 !== null) {
    cancelAnimationFrame(pendingReadyRaf2)
    pendingReadyRaf2 = null
  }
}

function clearLayoutCollapseTimer(): void {
  if (layoutCollapseTimer !== null) {
    window.clearTimeout(layoutCollapseTimer)
    layoutCollapseTimer = null
  }
}

function scheduleLayoutCollapse(): void {
  clearLayoutCollapseTimer()
  layoutCollapseTimer = window.setTimeout(() => {
    layoutCollapseTimer = null
    setLayoutExpanded(false)
  }, 120)
}

function renderFlyout(): void {
  const payload = currentPayload
  if (!flyout || !payload || !payload.visible || !layoutExpanded) {
    if (flyout) {
      flyout.hidden = true
      flyout.replaceChildren()
    }
    layoutTriggerBtn?.classList.remove('is-active')
    layoutTriggerBtn?.setAttribute('aria-expanded', 'false')
    return
  }

  layoutTriggerBtn?.classList.add('is-active')
  layoutTriggerBtn?.setAttribute('aria-expanded', 'true')

  const nodes: HTMLElement[] = [
    buildCheckboxButton(
      payload.layout.labels.addressRow,
      payload.layout.addressVisible,
      true,
      () => {
        window.bookmarkOverflowMenu?.sendAction({ type: 'toggleLayoutRow', row: 'address' })
      },
    ),
    buildCheckboxButton(
      payload.layout.labels.bookmarksRow,
      payload.layout.bookmarksVisible,
      true,
      () => {
        window.bookmarkOverflowMenu?.sendAction({ type: 'toggleLayoutRow', row: 'bookmarks' })
      },
    ),
  ]
  const innerSep = document.createElement('div')
  innerSep.className = 'bm-menu-sep'
  innerSep.setAttribute('role', 'separator')
  nodes.push(innerSep)
  nodes.push(
    buildCheckboxButton(
      payload.layout.labels.bookmarksFirst,
      payload.layout.bookmarksFirst,
      payload.layout.orderEnabled,
      () => {
        window.bookmarkOverflowMenu?.sendAction({ type: 'toggleLayoutOrder' })
      },
    ),
  )

  flyout.replaceChildren(...nodes)
  flyout.hidden = false

  // Align flyout bottom to main menu bottom when tall, or top-align near the trigger when short.
  const flyoutHeight = flyout.offsetHeight
  const menuBottom = root ? root.offsetTop + root.offsetHeight : window.innerHeight - 10
  const maxTop = Math.max(10, window.innerHeight - flyoutHeight - 10)
  const idealTop = menuBottom - flyoutHeight
  flyout.style.top = `${Math.max(10, Math.min(maxTop, idealTop))}px`
}

function setLayoutExpanded(expanded: boolean): void {
  clearLayoutCollapseTimer()
  if (layoutExpanded === expanded) return
  layoutExpanded = expanded
  renderFlyout()
}

flyout?.addEventListener('mouseenter', () => {
  clearLayoutCollapseTimer()
})
flyout?.addEventListener('mouseleave', () => {
  scheduleLayoutCollapse()
})

function reportHeight(): void {
  if (!root || root.hidden) return
  requestAnimationFrame(() => {
    if (!root || root.hidden) return
    const height = Math.ceil(root.scrollHeight) + 2
    if (height > 0) {
      window.bookmarkOverflowMenu?.resize(height)
    }
  })
}

function buildBookmarkButton(
  entry: BookmarkOverflowMenuEntry,
  options: { isChild?: boolean } = {},
): HTMLButtonElement {
  const isFolder = !options.isChild && Boolean(entry.children && entry.children.length > 0)
  const button = document.createElement('button')
  button.type = 'button'
  button.className = options.isChild ? 'bm-menu-item is-child' : 'bm-menu-item'
  button.setAttribute('role', 'menuitem')
  button.disabled = entry.disabled
  button.title = entry.keymapLabel ? `${entry.label} [${entry.keymapLabel}]` : entry.label

  button.appendChild(createBookmarkIconEl(entry.semanticIcon, entry.faviconDataUrl))

  const label = document.createElement('span')
  label.className = 'bm-menu-label'
  label.textContent = entry.label
  button.appendChild(label)

  if (entry.keymapLabel && !isFolder) {
    const kbd = document.createElement('span')
    kbd.className = 'bm-menu-kbd'
    kbd.textContent = entry.keymapLabel
    button.appendChild(kbd)
  }

  if (isFolder) {
    const isOpen = expandedFolders.has(entry.bookmarkIndex)
    const chevron = createSvgFromShapes(
      ACTION_ICON_SHAPES.chevron,
      isOpen ? 'bm-menu-chevron is-open' : 'bm-menu-chevron',
    )
    button.setAttribute('aria-expanded', String(isOpen))
    button.appendChild(chevron)
  }

  button.addEventListener('click', (event) => {
    if (suppressNextClick) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (entry.disabled) return
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if (entry.canOpenInCompanion) {
        window.bookmarkOverflowMenu?.sendAction({
          type: 'openInCompanion',
          bookmarkIndex: entry.bookmarkIndex,
        })
      }
      return
    }
    if (isFolder) {
      if (expandedFolders.has(entry.bookmarkIndex)) {
        expandedFolders.delete(entry.bookmarkIndex)
      } else {
        expandedFolders.add(entry.bookmarkIndex)
      }
      renderCurrent(true)
      return
    }
    window.bookmarkOverflowMenu?.sendAction({
      type: 'activate',
      bookmarkIndex: entry.bookmarkIndex,
    })
  })

  button.addEventListener('mousedown', (event) => {
    if (event.button === 1) {
      event.preventDefault()
    }
  })

  button.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return
    event.preventDefault()
    if (!entry.canOpenInCompanion) return
    window.bookmarkOverflowMenu?.sendAction({
      type: 'openInCompanion',
      bookmarkIndex: entry.bookmarkIndex,
    })
  })

  button.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (activeDrag?.started) {
      cancelActiveDrag({ suppressClick: true })
      return
    }
    setLayoutExpanded(false)
    window.bookmarkOverflowMenu?.sendAction({
      type: 'contextMenu',
      bookmarkIndex: entry.bookmarkIndex,
    })
  })

  button.addEventListener('mouseenter', () => {
    if (!activeDrag?.started) {
      setLayoutExpanded(false)
    }
  })

  return button
}

function buildActionButton(
  labelText: string,
  iconKey: 'add-current' | 'manage' | 'top-chrome',
  onClick: () => void,
  options?: { expandable?: boolean; expanded?: boolean },
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'bm-menu-item'
  button.setAttribute('role', 'menuitem')

  const iconWrap = document.createElement('span')
  iconWrap.className = 'bm-menu-icon'
  iconWrap.appendChild(createSvgFromShapes(ACTION_ICON_SHAPES[iconKey]))
  button.appendChild(iconWrap)

  const label = document.createElement('span')
  label.className = 'bm-menu-label'
  label.textContent = labelText
  button.appendChild(label)

  if (options?.expandable) {
    button.setAttribute('aria-expanded', String(Boolean(options.expanded)))
    button.appendChild(
      createSvgFromShapes(
        ACTION_ICON_SHAPES.chevron,
        options.expanded ? 'bm-menu-chevron is-open' : 'bm-menu-chevron',
      ),
    )
  }

  button.addEventListener('click', onClick)
  return button
}

function buildCheckboxButton(
  labelText: string,
  checked: boolean,
  enabled: boolean,
  onClick: () => void,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'bm-menu-item is-flyout'
  button.setAttribute('role', 'menuitemcheckbox')
  button.setAttribute('aria-checked', String(checked))
  button.disabled = !enabled

  const checkWrap = document.createElement('span')
  checkWrap.className = 'bm-menu-check'
  if (checked) {
    checkWrap.appendChild(createSvgFromShapes(ACTION_ICON_SHAPES.check))
  }
  button.appendChild(checkWrap)

  const label = document.createElement('span')
  label.className = 'bm-menu-label'
  label.textContent = labelText
  button.appendChild(label)

  button.addEventListener('click', () => {
    if (!enabled) return
    onClick()
  })
  return button
}

function renderCurrent(shouldReportHeight: boolean): void {
  const payload = currentPayload
  if (!root || !payload) return

  document.documentElement.classList.toggle('dark', payload.theme === 'dark')
  document.documentElement.classList.toggle('flyout-left', payload.flyoutSide === 'left')

  if (!payload.visible) {
    cancelActiveDrag()
    topLevelBlocks = []
    root.hidden = true
    root.replaceChildren()
    layoutTriggerBtn = null
    renderFlyout()
    return
  }

  const nodes: HTMLElement[] = []
  const nextBlocks: TopLevelDomBlock[] = []

  for (let i = 0; i < payload.items.length; i += 1) {
    const entry = payload.items[i]!
    const button = buildBookmarkButton(entry)
    nodes.push(button)
    let sublist: HTMLElement | null = null
    if (entry.children && entry.children.length > 0 && expandedFolders.has(entry.bookmarkIndex)) {
      const sub = document.createElement('div')
      sub.className = 'bm-menu-sublist'
      for (const child of entry.children) {
        sub.appendChild(buildBookmarkButton(child, { isChild: true }))
      }
      sublist = sub
      nodes.push(sub)
    }
    const block: TopLevelDomBlock = {
      button,
      sublist,
      entry,
      itemIndex: i,
    }
    nextBlocks.push(block)
    if (typeof entry.topBarPosition === 'number' && payload.items.length > 1) {
      button.addEventListener('pointerdown', (event) => {
        beginDragCandidate(block, event)
      })
    }
  }
  topLevelBlocks = nextBlocks

  if (nodes.length > 0) {
    const sep = document.createElement('div')
    sep.className = 'bm-menu-sep'
    sep.setAttribute('role', 'separator')
    nodes.push(sep)
  }

  if (payload.actions.addCurrentPage) {
    const addBtn = buildActionButton(payload.actions.addCurrentPage, 'add-current', () => {
      window.bookmarkOverflowMenu?.sendAction({ type: 'addCurrentPage' })
    })
    addBtn.addEventListener('mouseenter', () => {
      setLayoutExpanded(false)
    })
    nodes.push(addBtn)
  }

  const manageBtn = buildActionButton(payload.actions.manageBookmarks, 'manage', () => {
    window.bookmarkOverflowMenu?.sendAction({ type: 'manageBookmarks' })
  })
  manageBtn.addEventListener('mouseenter', () => {
    setLayoutExpanded(false)
  })
  nodes.push(manageBtn)

  const layoutTrigger = buildActionButton(
    payload.layout.labels.topBarLayout,
    'top-chrome',
    () => {
      setLayoutExpanded(!layoutExpanded)
    },
    { expandable: true, expanded: layoutExpanded },
  )
  layoutTrigger.addEventListener('mouseenter', () => {
    setLayoutExpanded(true)
  })
  layoutTrigger.addEventListener('mouseleave', () => {
    scheduleLayoutCollapse()
  })
  layoutTriggerBtn = layoutTrigger
  nodes.push(layoutTrigger)

  dropIndicator.hidden = true
  nodes.push(dropIndicator)
  root.replaceChildren(...nodes)
  root.hidden = false
  renderFlyout()
  if (shouldReportHeight) {
    reportHeight()
  }
}

window.bookmarkOverflowMenu?.onRender((payload) => {
  cancelActiveDrag()
  if (payload.inPlaceUpdate && currentPayload && root && !root.hidden) {
    const prevItemCount = currentPayload.items.length
    const prevScrollTop = root.scrollTop
    const hadExpandedBefore = expandedFolders.size > 0
    const validFolderIndices = new Set(
      payload.items
        .filter((item) => item.children && item.children.length > 0)
        .map((item) => item.bookmarkIndex),
    )
    for (const idx of Array.from(expandedFolders)) {
      if (!validFolderIndices.has(idx)) {
        expandedFolders.delete(idx)
      }
    }
    currentPayload = payload
    const itemCountChanged = payload.items.length !== prevItemCount
    renderCurrent(itemCountChanged || hadExpandedBefore || expandedFolders.size > 0)
    root.scrollTop = Math.min(prevScrollTop, Math.max(0, root.scrollHeight - root.clientHeight))
    return
  }

  clearCancelClickSuppressor()
  cancelPendingReadyRafs()
  clearLayoutCollapseTimer()
  layoutExpanded = false
  if (payload.reuseDom && currentPayload && root && !root.hidden) {
    currentPayload = payload
    renderFlyout()
  } else {
    currentPayload = payload
    expandedFolders.clear()
    renderCurrent(false)
  }
  if (payload.visible) {
    const seq = payload.renderSeq
    pendingReadyRaf1 = requestAnimationFrame(() => {
      pendingReadyRaf1 = null
      pendingReadyRaf2 = requestAnimationFrame(() => {
        pendingReadyRaf2 = null
        window.bookmarkOverflowMenu?.ready(seq)
      })
    })
  }
})

window.addEventListener('blur', () => {
  clearCancelClickSuppressor()
  cancelActiveDrag()
  setLayoutExpanded(false)
})

window.addEventListener('contextmenu', (event) => {
  event.preventDefault()
})

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (activeDrag) {
      event.preventDefault()
      cancelActiveDrag({ suppressClick: true })
      return
    }
    setLayoutExpanded(false)
    window.bookmarkOverflowMenu?.close()
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const buttons = Array.from(
    root?.querySelectorAll<HTMLButtonElement>('.bm-menu-item:not(:disabled)') ?? [],
  )
  if (buttons.length === 0) return
  event.preventDefault()
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const next =
    current < 0
      ? delta > 0
        ? 0
        : buttons.length - 1
      : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus()
})
