import 'virtual:platform-fonts'
import {
  getBookmarkIconSvgShapes,
  type BookmarkIconSvgShape,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'
import type {
  BookmarkOverflowMenuAction,
  BookmarkOverflowMenuEntry,
  BookmarkOverflowRenderPayload,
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
    setLayoutExpanded(false)
    window.bookmarkOverflowMenu?.sendAction({
      type: 'contextMenu',
      bookmarkIndex: entry.bookmarkIndex,
    })
  })

  button.addEventListener('mouseenter', () => {
    setLayoutExpanded(false)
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
    root.hidden = true
    root.replaceChildren()
    layoutTriggerBtn = null
    renderFlyout()
    return
  }

  const nodes: HTMLElement[] = []

  for (const entry of payload.items) {
    nodes.push(buildBookmarkButton(entry))
    if (entry.children && entry.children.length > 0 && expandedFolders.has(entry.bookmarkIndex)) {
      const sub = document.createElement('div')
      sub.className = 'bm-menu-sublist'
      for (const child of entry.children) {
        sub.appendChild(buildBookmarkButton(child, { isChild: true }))
      }
      nodes.push(sub)
    }
  }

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

  root.replaceChildren(...nodes)
  root.hidden = false
  renderFlyout()
  if (shouldReportHeight) {
    reportHeight()
  }
}

window.bookmarkOverflowMenu?.onRender((payload) => {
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
  setLayoutExpanded(false)
})

window.addEventListener('contextmenu', (event) => {
  event.preventDefault()
})

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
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
