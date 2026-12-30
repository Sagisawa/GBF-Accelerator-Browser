// @vitest-environment happy-dom
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BOOKMARK_CONFIG,
  MAX_BOOKMARK_CUSTOM_HEIGHT,
  MAX_BOOKMARK_CUSTOM_WIDTH,
  MIN_BOOKMARK_CUSTOM_HEIGHT,
  MIN_BOOKMARK_CUSTOM_WIDTH,
  type BookmarkItem,
  type BookmarkOverlayState,
} from '@shared/bookmarks'
import { createBookmarkOverlayController } from '@renderer/lib/bookmarkOverlayController'
import { attachBookmarkOverlayMouseHandlers } from '@renderer/lib/bookmarkOverlayInput'

describe('bookmarkOverlayInput mouse interactions', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function mountStrip(initialHoverBind: boolean) {
    document.body.innerHTML = `
      <div id="gbf-bookmark-lacia">
        <a class="bookmark-item-lacia" data-bookmark-index="0"><div><span>首页</span></div></a>
        <a class="bookmark-item-lacia" data-bookmark-index="1"><div><span>编成</span></div></a>
      </div>
    `
    const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement
    let hoverBindEnabled = initialHoverBind
    const activateIndex = vi.fn()
    const openInCompanion = vi.fn()
    const openContextMenu = vi.fn()
    const bindHoveredMouse = vi.fn()

    attachBookmarkOverlayMouseHandlers({
      rootEl,
      isHoverBindEnabled: () => hoverBindEnabled,
      activateIndex,
      openInCompanion,
      openContextMenu,
      bindHoveredMouse,
    })

    const links = Array.from(
      rootEl.querySelectorAll<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]'),
    )

    return {
      rootEl,
      links,
      setHoverBindEnabled: (next: boolean) => {
        hoverBindEnabled = next
      },
      activateIndex,
      openInCompanion,
      openContextMenu,
      bindHoveredMouse,
    }
  }

  it('preserves hover-bind middle-click when hoverBindEnabled is true and allows Ctrl/Cmd+click companion open', () => {
    const { links, activateIndex, openInCompanion, openContextMenu, bindHoveredMouse } =
      mountStrip(true)

    // Plain left click activates in place
    links[0]!.dispatchEvent(new MouseEvent('click', { button: 0, bubbles: true, cancelable: true }))
    expect(activateIndex).toHaveBeenCalledWith(0)
    expect(openInCompanion).not.toHaveBeenCalled()

    // Right click opens context menu with item index
    const ctxEvt = new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(ctxEvt)
    expect(ctxEvt.defaultPrevented).toBe(true)
    expect(openContextMenu).toHaveBeenCalledWith(1)

    // Middle-click with hoverBindEnabled=true keeps existing bindHoveredMouse behavior
    const midDown = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midDown)
    expect(midDown.defaultPrevented).toBe(true)
    expect(bindHoveredMouse).toHaveBeenCalledWith(1, '鼠标中键')

    const midAux = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midAux)
    expect(midAux.defaultPrevented).toBe(true)
    expect(openInCompanion).not.toHaveBeenCalled()

    // Ctrl+click and Cmd+click open in companion even while hoverBindEnabled=true
    activateIndex.mockClear()
    bindHoveredMouse.mockClear()
    links[1]!.dispatchEvent(
      new MouseEvent('click', { button: 0, ctrlKey: true, bubbles: true, cancelable: true }),
    )
    expect(openInCompanion).toHaveBeenCalledWith(1)
    expect(activateIndex).not.toHaveBeenCalled()
    expect(bindHoveredMouse).not.toHaveBeenCalled()

    openInCompanion.mockClear()
    links[0]!.dispatchEvent(
      new MouseEvent('click', { button: 0, metaKey: true, bubbles: true, cancelable: true }),
    )
    expect(openInCompanion).toHaveBeenCalledWith(0)
    expect(activateIndex).not.toHaveBeenCalled()
  })

  it('opens in companion on middle-click when hoverBindEnabled is false and suppresses autoscroll', () => {
    const { links, setHoverBindEnabled, openInCompanion, bindHoveredMouse } = mountStrip(true)
    setHoverBindEnabled(false)

    // Middle mousedown suppresses Chromium autoscroll without binding
    const midDown = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midDown)
    expect(midDown.defaultPrevented).toBe(true)
    expect(bindHoveredMouse).not.toHaveBeenCalled()

    // Middle auxclick opens in companion window
    const midAux = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midAux)
    expect(midAux.defaultPrevented).toBe(true)
    expect(openInCompanion).toHaveBeenCalledWith(1)

    // Mouse side buttons do not trigger companion open
    openInCompanion.mockClear()
    links[1]!.dispatchEvent(new MouseEvent('auxclick', { button: 3, bubbles: true, cancelable: true }))
    links[1]!.dispatchEvent(new MouseEvent('auxclick', { button: 4, bubbles: true, cancelable: true }))
    expect(openInCompanion).not.toHaveBeenCalled()
  })
})

function buildOverlayState(
  list: BookmarkItem[],
  configOverrides: Partial<BookmarkOverlayState['config']> = {},
): BookmarkOverlayState {
  return {
    list,
    config: {
      ...DEFAULT_BOOKMARK_CONFIG,
      hideDelay: -2,
      showIcons: true,
      ...configOverrides,
    },
    effectiveScale: 1,
    language: 'zh',
  }
}

describe('createBookmarkOverlayController two-level sub-bookmark behavior', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
    document.head.innerHTML = ''
  })

  function mountController(options?: {
    hitTarget?: () => Element | null
    viewport?: { width: number; height: number }
  }) {
    document.body.innerHTML = '<div id="gbf-bookmark-lacia"></div>'
    const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement
    const setInteractive = vi.fn()
    const setHoveredIndex = vi.fn()
    let currentHitTarget: Element | null = null

    const controller = createBookmarkOverlayController({
      rootEl,
      setInteractive,
      setHoveredIndex,
      elementFromPoint: () => (options?.hitTarget ? options.hitTarget() : currentHitTarget),
      getViewportSize: () => options?.viewport ?? { width: 120, height: 800 },
    })

    return {
      rootEl,
      controller,
      setInteractive,
      setHoveredIndex,
      setHitTarget: (el: Element | null) => {
        currentHitTarget = el
      },
      getMainContainer: () =>
        rootEl.querySelector<HTMLDivElement>('.bookmark-container:not(.bookmark-container-sub)'),
      getSubContainer: (parentId: number) =>
        rootEl.querySelector<HTMLDivElement>(
          `.bookmark-container-sub[data-parent-id="${parentId}"]`,
        ),
    }
  }

  it('keeps parent slot content intact in main list when a child shares the same slot index', () => {
    const { rootEl, controller, getMainContainer, getSubContainer } = mountController()

    controller.applyState(
      buildOverlayState([
        {
          name: '古戰場',
          url: '#event/teamraid',
          background: '#297fc8',
          index: 7,
          parent: 0,
          keymap: '',
        },
        {
          name: '塔罗',
          url: 'none',
          background: '#259a80',
          index: 10,
          parent: 0,
          keymap: '',
        },
        {
          name: '古戰肉',
          url: '#quest/supporter/101/1',
          background: '#ff972d',
          index: 7,
          parent: 7,
          keymap: '',
        },
        {
          name: '古戰90',
          url: '#quest/supporter/102/1',
          background: '#8dc3dd',
          index: 8,
          parent: 7,
          keymap: '',
        },
        {
          name: '世界',
          url: '#quest/supporter/201/1',
          background: '#ffeb3b',
          index: 10,
          parent: 10,
          keymap: '',
        },
      ]),
    )

    // Closed state: main list is active and displays parent bookmarks at slots #7 and #10.
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    const main = getMainContainer()
    expect(main).not.toBeNull()

    const mainSlot7 = main!.children[6] as HTMLAnchorElement
    expect(mainSlot7.tagName).toBe('A')
    expect(mainSlot7.textContent).toContain('古戰場')
    expect(mainSlot7.dataset.bookmarkIndex).toBe('0')
    expect(mainSlot7.dataset.subParentId).toBe('7')
    expect(mainSlot7.classList.contains('bookmark-item-parent')).toBe(false)

    const mainSlot10 = main!.children[9] as HTMLAnchorElement
    expect(mainSlot10.tagName).toBe('A')
    expect(mainSlot10.textContent).toContain('塔罗')
    expect(mainSlot10.dataset.bookmarkIndex).toBe('1')
    expect(mainSlot10.dataset.subParentId).toBe('10')
    expect(mainSlot10.querySelector('svg')?.dataset.iconKind).toBe('folder')

    // Sub-containers remain closed and same-slot children are NEVER tagged as `.bookmark-item-parent`.
    const sub7 = getSubContainer(7)
    expect(sub7).not.toBeNull()
    expect(sub7!.classList.contains('sub-open')).toBe(false)
    const sub7Slot7 = sub7!.children[6] as HTMLAnchorElement
    expect(sub7Slot7.tagName).toBe('A')
    expect(sub7Slot7.textContent).toContain('古戰肉')
    expect(sub7Slot7.dataset.bookmarkIndex).toBe('2')
    expect(sub7Slot7.dataset.subParentId).toBe('7')
    expect(sub7Slot7.classList.contains('bookmark-item-parent')).toBe(false)

    const sub10 = getSubContainer(10)
    expect(sub10).not.toBeNull()
    expect(sub10!.classList.contains('sub-open')).toBe(false)
    const sub10Slot10 = sub10!.children[9] as HTMLAnchorElement
    expect(sub10Slot10.tagName).toBe('A')
    expect(sub10Slot10.textContent).toContain('世界')
    expect(sub10Slot10.classList.contains('bookmark-item-parent')).toBe(false)

    controller.dispose()
  })

  it('opens sub-menu on hovering parent trigger, targets same-slot child, and restores parent on leave', () => {
    const {
      rootEl,
      controller,
      setHitTarget,
      setHoveredIndex,
      setInteractive,
      getMainContainer,
      getSubContainer,
    } = mountController()

    controller.applyState(
      buildOverlayState([
        {
          name: 'BP',
          url: '#quest/assist',
          background: '#c96883',
          index: 6,
          parent: 0,
          keymap: '',
        },
        {
          name: '古戰場',
          url: '#event/teamraid',
          background: '#297fc8',
          index: 7,
          parent: 0,
          keymap: '',
        },
        {
          name: '古戰肉',
          url: '#quest/supporter/101/1',
          background: '#ff972d',
          index: 7,
          parent: 7,
          keymap: '',
        },
        {
          name: '古戰90',
          url: '#quest/supporter/102/1',
          background: '#8dc3dd',
          index: 8,
          parent: 7,
          keymap: '',
        },
      ]),
    )

    const main = getMainContainer()!
    const sub7 = getSubContainer(7)!
    const mainSlot6 = main.children[5] as HTMLAnchorElement
    const mainSlot7 = main.children[6] as HTMLAnchorElement
    const sub7Slot8 = sub7.children[7] as HTMLAnchorElement

    // Hovering a regular item keeps sub-menus closed.
    setHitTarget(mainSlot6)
    controller.handlePointerAt(10, 120)
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect(controller.getOpenSubParentId()).toBeNull()
    expect(setHoveredIndex).toHaveBeenLastCalledWith(0)

    // Hovering parent #7 opens sub-menu #7 and points hovered index at the newly exposed child #7.
    setHitTarget(mainSlot7)
    controller.handlePointerAt(10, 145)
    expect(rootEl.classList.contains('has-sub-open')).toBe(true)
    expect(sub7.classList.contains('sub-open')).toBe(true)
    expect(controller.getOpenSubParentId()).toBe(7)
    expect(setInteractive).toHaveBeenLastCalledWith(true)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(2)

    // Moving to child #8 inside the opened sub-menu keeps it open and tracks child #8.
    setHitTarget(sub7Slot8)
    controller.handlePointerAt(10, 170)
    expect(sub7.classList.contains('sub-open')).toBe(true)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(3)

    // Leaving the overlay closes sub-menu #7 so parent #7 is visible again.
    controller.handlePointerLeave()
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect(sub7.classList.contains('sub-open')).toBe(false)
    expect(controller.getOpenSubParentId()).toBeNull()
    expect(setHoveredIndex).toHaveBeenLastCalledWith(null)
    expect(setInteractive).toHaveBeenLastCalledWith(false)

    controller.dispose()
  })

  it('keeps parent item at parent slot inside sub-menu when no child occupies the parent slot', () => {
    const { controller, setHitTarget, setHoveredIndex, getMainContainer, getSubContainer } =
      mountController()

    controller.applyState(
      buildOverlayState([
        {
          name: '自發',
          url: '#quest/extra',
          background: '#8dc3dd',
          index: 5,
          parent: 0,
          keymap: '',
        },
        {
          name: '子副本A',
          url: '#quest/supporter/301/1',
          background: '#ff972d',
          index: 6,
          parent: 5,
          keymap: '',
        },
      ]),
    )

    const main = getMainContainer()!
    const sub5 = getSubContainer(5)!
    const mainSlot5 = main.children[4] as HTMLAnchorElement
    const sub5Slot5 = sub5.children[4] as HTMLAnchorElement
    const sub5Slot6 = sub5.children[5] as HTMLAnchorElement

    expect(sub5Slot5.tagName).toBe('A')
    expect(sub5Slot5.textContent).toContain('自發')
    expect(sub5Slot5.dataset.bookmarkIndex).toBe('0')
    expect(sub5Slot5.classList.contains('bookmark-item-parent')).toBe(true)

    expect(sub5Slot6.tagName).toBe('A')
    expect(sub5Slot6.textContent).toContain('子副本A')
    expect(sub5Slot6.classList.contains('bookmark-item-parent')).toBe(false)

    // Hovering parent #5 opens sub-menu #5 and keeps hovered index on parent #5 at slot 5.
    setHitTarget(mainSlot5)
    controller.handlePointerAt(10, 100)
    expect(sub5.classList.contains('sub-open')).toBe(true)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(0)

    controller.dispose()
  })

  it('updates parent trigger dataset and sub-containers cleanly when children are added or removed', () => {
    const { rootEl, controller, setHitTarget, getMainContainer, getSubContainer } =
      mountController()

    // Initial: #7 has no children
    controller.applyState(
      buildOverlayState([
        {
          name: '古戰場',
          url: 'none',
          background: '#297fc8',
          index: 7,
          parent: 0,
          keymap: '',
        },
      ]),
    )

    const main = getMainContainer()!
    const mainSlot7 = main.children[6] as HTMLAnchorElement
    expect(mainSlot7.dataset.subParentId).toBeUndefined()
    expect(mainSlot7.querySelector('svg')?.dataset.iconKind).toBe('bookmark')
    expect(getSubContainer(7)).toBeNull()

    // Add child at same slot #7: existing main anchor is updated in place with trigger metadata & folder icon.
    controller.applyState(
      buildOverlayState([
        {
          name: '古戰場',
          url: 'none',
          background: '#297fc8',
          index: 7,
          parent: 0,
          keymap: '',
        },
        {
          name: '古戰肉',
          url: '#quest/supporter/101/1',
          background: '#ff972d',
          index: 7,
          parent: 7,
          keymap: '',
        },
      ]),
    )

    expect(main.children[6]).toBe(mainSlot7)
    expect(mainSlot7.textContent).toContain('古戰場')
    expect(mainSlot7.dataset.subParentId).toBe('7')
    expect(mainSlot7.querySelector('svg')?.dataset.iconKind).toBe('folder')
    expect(getSubContainer(7)).not.toBeNull()

    // Open sub-menu #7, then remove its child: sub-menu closes and trigger attribute clears.
    setHitTarget(mainSlot7)
    controller.handlePointerAt(10, 145)
    expect(rootEl.classList.contains('has-sub-open')).toBe(true)

    controller.applyState(
      buildOverlayState([
        {
          name: '古戰場',
          url: 'none',
          background: '#297fc8',
          index: 7,
          parent: 0,
          keymap: '',
        },
      ]),
    )

    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect(getSubContainer(7)).toBeNull()
    expect(mainSlot7.dataset.subParentId).toBeUndefined()
    expect(mainSlot7.querySelector('svg')?.dataset.iconKind).toBe('bookmark')

    controller.dispose()
  })

  it('ignores orphaned sub-bookmarks whose parent is hidden from the overlay', () => {
    const { controller, getMainContainer, getSubContainer } = mountController()

    controller.applyState(
      buildOverlayState([
        {
          name: '隐藏父书签',
          url: '#event/teamraid',
          background: '#297fc8',
          index: 7,
          parent: 0,
          keymap: '',
          showInOverlay: false,
        },
        {
          name: '古戰肉',
          url: '#quest/supporter/101/1',
          background: '#ff972d',
          index: 7,
          parent: 7,
          keymap: '',
        },
      ]),
    )

    expect(getMainContainer()?.children.length ?? 0).toBe(0)
    expect(getSubContainer(7)).toBeNull()

    controller.dispose()
  })

  it('preserves clamped scroll offset when opening a scrolled parent sub-menu', () => {
    const { controller, setHitTarget, getMainContainer, getSubContainer } = mountController({
      viewport: { width: 120, height: 300 },
    })

    controller.applyState(
      buildOverlayState([
        {
          name: '底部父书签',
          url: '#event/teamraid',
          background: '#297fc8',
          index: 20,
          parent: 0,
          keymap: '',
        },
        {
          name: '底部子书签20',
          url: '#quest/supporter/101/1',
          background: '#ff972d',
          index: 20,
          parent: 20,
          keymap: '',
        },
      ]),
    )

    const main = getMainContainer()!
    const sub20 = getSubContainer(20)!
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue({ height: 700 } as DOMRect)
    vi.spyOn(sub20, 'getBoundingClientRect').mockReturnValue({ height: 700 } as DOMRect)

    const preventDefault = vi.fn()
    controller.handleWheel({ deltaY: 200, preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(main.style.transform).toBe('translateY(-120px)')

    // Hovering parent #20 opens sub-menu #20 at the same scroll offset so slot #20 stays aligned.
    setHitTarget(main.children[19] as HTMLAnchorElement)
    controller.handlePointerAt(10, 120)
    expect(sub20.classList.contains('sub-open')).toBe(true)
    expect(sub20.style.transform).toBe('translateY(-120px)')
    expect(main.style.transform).toBe('')

    // Scrolling further inside sub-menu #20 must not pollute the main list after closing.
    controller.handleWheel({ deltaY: 300, preventDefault })
    expect(sub20.style.transform).toBe('translateY(-300px)')

    controller.handlePointerLeave()
    expect(sub20.classList.contains('sub-open')).toBe(false)
    expect(main.style.transform).toBe('translateY(-120px)')

    // Opening a shorter sub-menu that clamps scrollOffsetY still restores main's original offset on close.
    vi.spyOn(sub20, 'getBoundingClientRect').mockReturnValue({ height: 350 } as DOMRect)
    setHitTarget(main.children[19] as HTMLAnchorElement)
    controller.handlePointerAt(10, 120)
    expect(sub20.style.transform).toBe('translateY(-50px)')

    controller.handlePointerLeave()
    expect(main.style.transform).toBe('translateY(-120px)')

    controller.dispose()
  })

  it('resets open sub-menu and hover state when overlay is disabled and re-enabled', () => {
    const {
      rootEl,
      controller,
      setHitTarget,
      setHoveredIndex,
      setInteractive,
      getMainContainer,
      getSubContainer,
    } = mountController()

    const items: BookmarkItem[] = [
      {
        name: '古戰場',
        url: '#event/teamraid',
        background: '#297fc8',
        index: 7,
        parent: 0,
        keymap: '',
      },
      {
        name: '古戰肉',
        url: '#quest/supporter/101/1',
        background: '#ff972d',
        index: 7,
        parent: 7,
        keymap: '',
      },
    ]

    controller.applyState(buildOverlayState(items, { enabled: true }))
    const main = getMainContainer()!
    const sub7 = getSubContainer(7)!

    setHitTarget(main.children[6] as HTMLAnchorElement)
    controller.handlePointerAt(10, 145)
    expect(rootEl.classList.contains('has-sub-open')).toBe(true)
    expect(sub7.classList.contains('sub-open')).toBe(true)

    // Disable overlay without any mouseleave/blur (non-focusable overlay window).
    controller.applyState(buildOverlayState(items, { enabled: false }))
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect(sub7.classList.contains('sub-open')).toBe(false)
    expect(controller.getOpenSubParentId()).toBeNull()
    expect(setInteractive).toHaveBeenLastCalledWith(false)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(null)

    // Re-enabling must start cleanly on the main list rather than re-opening the stale sub-menu.
    controller.applyState(buildOverlayState(items, { enabled: true }))
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect(sub7.classList.contains('sub-open')).toBe(false)
    expect(controller.getOpenSubParentId()).toBeNull()

    controller.dispose()
  })

  it('expands from edge-peeking hideDelay=-1 on parent hover and collapses cleanly after grace timer', () => {
    vi.useFakeTimers()
    const {
      rootEl,
      controller,
      setHitTarget,
      setHoveredIndex,
      setInteractive,
      getMainContainer,
      getSubContainer,
    } = mountController()

    controller.applyState(
      buildOverlayState(
        [
          {
            name: '古戰場',
            url: '#event/teamraid',
            background: '#297fc8',
            index: 7,
            parent: 0,
            keymap: '',
          },
          {
            name: '古戰肉',
            url: '#quest/supporter/101/1',
            background: '#ff972d',
            index: 7,
            parent: 7,
            keymap: '',
          },
        ],
        { hideDelay: -1, margin: 13 },
      ),
    )

    const main = getMainContainer()!
    const sub7 = getSubContainer(7)!

    // Idle edge-peeking state: negative left offset, closed sub-menu, parent #7 visible in main list.
    expect(rootEl.classList.contains('keep-bookmark')).toBe(true)
    expect(rootEl.classList.contains('is-expanded')).toBe(false)
    expect(rootEl.style.left).toMatch(/^-\d+/)
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect((main.children[6] as HTMLAnchorElement).textContent).toContain('古戰場')

    // Hovering peeking edge of parent #7 expands bar to left=0px and opens sub-menu #7.
    setHitTarget(main.children[6] as HTMLAnchorElement)
    controller.handlePointerAt(6, 145)
    expect(rootEl.classList.contains('is-expanded')).toBe(true)
    expect(rootEl.style.left).toBe('0px')
    expect(rootEl.classList.contains('has-sub-open')).toBe(true)
    expect(sub7.classList.contains('sub-open')).toBe(true)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(1)

    // Moving onto an empty slot inside the expanded column triggers 140ms grace collapse.
    setHitTarget(null)
    controller.handlePointerAt(10, 20)
    expect(setInteractive).toHaveBeenLastCalledWith(false)
    expect(rootEl.classList.contains('is-expanded')).toBe(true)

    vi.advanceTimersByTime(140)
    expect(rootEl.classList.contains('is-expanded')).toBe(false)
    expect(rootEl.style.left).toMatch(/^-\d+/)
    expect(rootEl.classList.contains('has-sub-open')).toBe(false)
    expect(sub7.classList.contains('sub-open')).toBe(false)

    controller.dispose()
  })

  it('keeps closed sub-containers fully hidden and non-interactive in gameSurfaceOverlay.html CSS', () => {
    const htmlPath = path.resolve(process.cwd(), 'src/renderer/gameSurfaceOverlay.html')
    const html = fs.readFileSync(htmlPath, 'utf8')

    // Closed sub-containers must never expose `.bookmark-item-parent` over the main list.
    expect(html).not.toMatch(/\.bookmark-container-sub\s+\.bookmark-item-lacia\.bookmark-item-parent/)
    expect(html).toMatch(/\.bookmark-container-sub\s*\{[^}]*opacity:\s*0/)
    expect(html).toMatch(
      /\.bookmark-container-sub\s+\.bookmark-item-lacia,\s*\.bookmark-container-sub\s+a\.bookmark-item-lacia\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none/,
    )
    expect(html).toMatch(/\.bookmark-container-sub\.sub-open\s*\{[^}]*z-index:\s*4;[^}]*opacity:\s*1/)
  })

  it('scopes viewport rect, right-docked CSS vars, and wheel events to #bookmark-viewport', () => {
    document.body.innerHTML = `
      <div id="bookmark-viewport">
        <div id="gbf-bookmark-lacia"></div>
      </div>
    `
    const viewportEl = document.getElementById('bookmark-viewport') as HTMLDivElement
    const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement
    const setInteractive = vi.fn()
    const setHoveredIndex = vi.fn()
    let hitTarget: Element | null = null

    const controller = createBookmarkOverlayController({
      rootEl,
      viewportEl,
      setInteractive,
      setHoveredIndex,
      elementFromPoint: () => hitTarget,
      getViewportRect: () => ({ left: 250, top: 34, width: 150, height: 300 }),
    })

    controller.applyState({
      ...buildOverlayState(
        [
          {
            name: '底部书签',
            url: '#mypage',
            background: '#297fc8',
            index: 20,
            parent: 0,
            keymap: '',
          },
        ],
        { position: 'right', hideDelay: -2 },
      ),
      overlayVisible: true,
      topSafeInsetPx: 34,
      stripWidthPx: 150,
    })

    expect(viewportEl.classList.contains('bookmark-right')).toBe(true)
    expect(viewportEl.style.getPropertyValue('--bm-top-inset')).toBe('34px')
    expect(viewportEl.style.getPropertyValue('--bm-strip-width')).toBe('150px')

    const main = rootEl.querySelector<HTMLDivElement>('.bookmark-container:not(.bookmark-container-sub)')!
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue({ height: 700 } as DOMRect)

    // Wheel over the central game / floating-ball area (outside #bookmark-viewport) is ignored
    const outsidePrevent = vi.fn()
    controller.handleWheel({ deltaY: 200, clientX: 100, clientY: 200, preventDefault: outsidePrevent })
    expect(outsidePrevent).not.toHaveBeenCalled()
    expect(main.style.transform).toBe('')

    // Wheel inside the right-docked bookmark column scrolls the bookmark list
    const insidePrevent = vi.fn()
    controller.handleWheel({ deltaY: 200, clientX: 380, clientY: 200, preventDefault: insidePrevent })
    expect(insidePrevent).toHaveBeenCalledTimes(1)
    expect(main.style.transform).toBe('translateY(-120px)')

    // Hover an anchor so interactive/hovered states are active, then hide bookmark layer alone
    const anchor = main.querySelector<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')!
    hitTarget = anchor
    controller.handlePointerAt(380, 200)
    expect(rootEl.classList.contains('is-expanded')).toBe(true)
    expect(setInteractive).toHaveBeenLastCalledWith(true)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(0)

    controller.applyState({
      ...buildOverlayState([], { enabled: true }),
      overlayVisible: false,
    })
    expect(viewportEl.style.display).toBe('none')
    expect(rootEl.classList.contains('is-expanded')).toBe(false)
    expect(setInteractive).toHaveBeenLastCalledWith(false)
    expect(setHoveredIndex).toHaveBeenLastCalledWith(null)

    controller.dispose()
  })

  it('propagates extreme custom dimensions safely across CSS vars, edge offsets, and hit-testing', () => {
    vi.useFakeTimers()
    document.body.innerHTML = `
      <div id="bookmark-viewport">
        <div id="gbf-bookmark-lacia"></div>
      </div>
    `
    const viewportEl = document.getElementById('bookmark-viewport') as HTMLDivElement
    const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement
    const setInteractive = vi.fn()
    const setHoveredIndex = vi.fn()
    let hitTarget: Element | null = null

    const controller = createBookmarkOverlayController({
      rootEl,
      viewportEl,
      setInteractive,
      setHoveredIndex,
      elementFromPoint: () => hitTarget,
      getViewportRect: () => ({ left: 0, top: 0, width: 320, height: 400 }),
    })

    const items: BookmarkItem[] = [
      {
        name: '首页',
        url: '#mypage',
        background: '#297fc8',
        index: 1,
        parent: 0,
        keymap: 'Z',
      },
    ]

    // Minimum custom size with default margin (13): edgeOffset = 16 - 13 = 3px
    controller.applyState({
      ...buildOverlayState(items, {
        hideDelay: -1,
        size: 4,
        customWidth: MIN_BOOKMARK_CUSTOM_WIDTH,
        customHeight: MIN_BOOKMARK_CUSTOM_HEIGHT,
        position: 'left',
        margin: 13,
      }),
      effectiveScale: 1,
      overlayVisible: true,
      stripWidthPx: 150,
    })
    expect(rootEl.style.getPropertyValue('--bm-custom-w')).toBe('16px')
    expect(rootEl.style.getPropertyValue('--bm-custom-h')).toBe('10px')
    expect(rootEl.style.getPropertyValue('--bm-custom-font')).toBe('7px')
    expect(rootEl.style.left).toBe('-3px')

    // Margin larger than customWidth clamps collapsed edge offset to 0px (never positive)
    controller.applyState({
      ...buildOverlayState(items, {
        hideDelay: -1,
        size: 4,
        customWidth: MIN_BOOKMARK_CUSTOM_WIDTH,
        customHeight: MIN_BOOKMARK_CUSTOM_HEIGHT,
        position: 'left',
        margin: 20,
      }),
      effectiveScale: 1,
      overlayVisible: true,
      stripWidthPx: 150,
    })
    expect(rootEl.style.left).toBe('0px')

    // Maximum custom size, right-docked: edgeOffset = 240 - 13 = 227px
    controller.applyState({
      ...buildOverlayState(items, {
        hideDelay: -1,
        size: 4,
        customWidth: MAX_BOOKMARK_CUSTOM_WIDTH,
        customHeight: MAX_BOOKMARK_CUSTOM_HEIGHT,
        position: 'right',
        margin: 13,
      }),
      effectiveScale: 1,
      overlayVisible: true,
      stripWidthPx: 288,
    })
    expect(rootEl.style.getPropertyValue('--bm-custom-w')).toBe('240px')
    expect(rootEl.style.getPropertyValue('--bm-custom-h')).toBe('96px')
    expect(rootEl.style.getPropertyValue('--bm-custom-font')).toBe('31px')
    expect(rootEl.style.right).toBe('-227px')

    // Expanded column hit-testing spans the full customWidth + 12px from the right edge (320 - 252 = 68)
    const anchor = rootEl.querySelector<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')!
    hitTarget = anchor
    controller.handlePointerAt(300, 10)
    expect(rootEl.classList.contains('is-expanded')).toBe(true)

    // Pointer inside the 240+12px column (x=80) enters the 140ms grace period rather than collapsing immediately
    hitTarget = null
    controller.handlePointerAt(80, 10)
    expect(rootEl.classList.contains('is-expanded')).toBe(true)

    // Pointer outside the expanded column (x=60 < 68) collapses immediately
    controller.handlePointerAt(60, 10)
    expect(rootEl.classList.contains('is-expanded')).toBe(false)
    expect(rootEl.style.right).toBe('-227px')

    controller.dispose()
  })

  it('toggles corner shortcut badges without removing shortcut tooltips', () => {
    const { rootEl, controller } = mountController()
    const items: BookmarkItem[] = [
      {
        name: '首页',
        url: '#mypage',
        background: '#297fc8',
        index: 1,
        parent: 0,
        keymap: 'Z',
      },
    ]

    // Default (omitted): badge and tooltip are both present
    controller.applyState(buildOverlayState(items))
    const anchor = rootEl.querySelector<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')!
    expect(anchor.querySelector('.bookmark-keymap')?.textContent).toBe('Z')
    expect(anchor.title).toBe('首页 [Z]')

    // Disabled: badge is removed while tooltip still shows the shortcut
    controller.applyState(buildOverlayState(items, { showKeymapBadges: false }))
    expect(anchor.querySelector('.bookmark-keymap')).toBeNull()
    expect(anchor.title).toBe('首页 [Z]')

    // Re-enabled: badge is restored cleanly
    controller.applyState(buildOverlayState(items, { showKeymapBadges: true }))
    expect(anchor.querySelector('.bookmark-keymap')?.textContent).toBe('Z')
    expect(anchor.title).toBe('首页 [Z]')

    controller.dispose()
  })

  it('uses custom bookmark icon overrides when overlay icons are enabled', () => {
    const { rootEl, controller } = mountController()
    const item: BookmarkItem = {
      name: '古战场',
      url: '#quest/assist',
      background: '#c96883',
      index: 1,
      parent: 0,
      keymap: '',
      icon: 'flame',
    }

    controller.applyState(buildOverlayState([item], { showIcons: true }))
    const anchor = rootEl.querySelector<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')!
    expect(anchor.querySelector('svg')?.dataset.iconKind).toBe('flame')

    controller.applyState(buildOverlayState([{ ...item, icon: undefined }], { showIcons: true }))
    expect(anchor.querySelector('svg')?.dataset.iconKind).toBe('quest')

    controller.dispose()
  })
})
