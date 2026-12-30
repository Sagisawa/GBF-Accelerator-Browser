// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
} from '@shared/types'
import { DEFAULT_BOOKMARK_CONFIG } from '@shared/bookmarks'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import TopBookmarkBar from '@renderer/views/TopBookmarkBar.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('TopBookmarkBar.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders ordered top-level bookmarks, activates on click, and triggers folder/context/all menus', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        // Child item should not render directly in the top strip
        { name: '子项', url: '#quest/assist', background: '#c96883', index: 1, parent: 10, keymap: '' },
        { name: '共斗', url: '#coopraid/offer/null/0/1', background: '#ffeb3b', index: 20, parent: 0, keymap: '' },
        { name: '文件夹', url: 'none', background: '#297fc8', index: 10, parent: 0, keymap: '' },
        { name: '首页', url: '#mypage', background: '#297fc8', index: 2, parent: 0, keymap: 'H' },
      ],
    })

    const activateSpy = vi.spyOn(store, 'activateBookmarkFromShell').mockResolvedValue()
    const popupMenuSpy = vi.spyOn(store, 'popupTopBookmarkMenu').mockResolvedValue()

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const items = wrapper.findAll('[data-testid="top-bookmark-item"]')
    expect(items).toHaveLength(3)
    expect(items.map((el) => el.text())).toEqual(['首页', '文件夹', '共斗'])
    expect(items[0]?.attributes('title')).toContain('首页')

    // Click actionable bookmark -> activates originalIndex 3
    await items[0]!.trigger('click')
    expect(activateSpy).toHaveBeenCalledWith(3)

    // Click folder-only item (url === 'none' with children) -> opens native folder menu
    await items[1]!.trigger('click')
    expect(popupMenuSpy).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'folder', parentId: 10 }),
    )

    // Click folder chevron trigger -> opens native folder menu
    popupMenuSpy.mockClear()
    const chevron = wrapper.get('[data-testid="top-bookmark-folder-trigger"]')
    await chevron.trigger('click')
    expect(popupMenuSpy).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'folder', parentId: 10 }),
    )

    // Right-click item -> opens native context menu with originalIndex
    popupMenuSpy.mockClear()
    await items[2]!.trigger('contextmenu')
    expect(popupMenuSpy).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'context', bookmarkIndex: 1 }),
    )

    // Default 'collapse' mode hides the >> trigger when all items fit (no overflow)
    expect(wrapper.find('[data-testid="top-bookmark-more"]').exists()).toBe(false)

    // Right-clicking empty strip area in collapse mode opens compact 'bar' management menu
    popupMenuSpy.mockClear()
    await wrapper.get('[data-testid="top-bookmark-strip"]').trigger('contextmenu')
    expect(popupMenuSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'bar' }))

    // Vertical wheel does not hijack scroll in collapse mode
    const stripEl = wrapper.get('[data-testid="top-bookmark-strip"]').element as HTMLElement
    stripEl.scrollLeft = 0
    const collapseWheel = new WheelEvent('wheel', { deltaY: 40, deltaX: 0, cancelable: true })
    stripEl.dispatchEvent(collapseWheel)
    expect(collapseWheel.defaultPrevented).toBe(false)
    expect(stripEl.scrollLeft).toBe(0)

    // Switching to legacy 'scroll' mode restores always-visible >> ('all' menu) and wheel scroll
    store.bookmarkState.config.topBarOverflowMode = 'scroll'
    await wrapper.vm.$nextTick()

    popupMenuSpy.mockClear()
    const moreBtn = wrapper.get('[data-testid="top-bookmark-more"]')
    expect(moreBtn.attributes('title')).toBe(translate('zh', 'toolbar.bookmarkBarMoreTip'))
    await moreBtn.trigger('click')
    expect(popupMenuSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'all' }))

    popupMenuSpy.mockClear()
    await wrapper.get('[data-testid="top-bookmark-strip"]').trigger('contextmenu')
    expect(popupMenuSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'all' }))

    stripEl.scrollLeft = 0
    const verticalWheel = new WheelEvent('wheel', { deltaY: 40, deltaX: 0, cancelable: true })
    stripEl.dispatchEvent(verticalWheel)
    expect(verticalWheel.defaultPrevented).toBe(true)
    expect(stripEl.scrollLeft).toBe(40)

    const horizontalWheel = new WheelEvent('wheel', { deltaY: 0, deltaX: 30, cancelable: true })
    stripEl.dispatchEvent(horizontalWheel)
    expect(horizontalWheel.defaultPrevented).toBe(false)

    wrapper.unmount()
  })

  it('folds overflowing trailing bookmarks into >> in collapse mode, updates on resize, and clamps drag bounds to visible slots', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-1', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'bm-2', name: '编队', url: '#party/index/0/npc/0', background: '#5fc829', index: 2, parent: 0, keymap: '' },
        { id: 'bm-3', name: '救援', url: '#quest/assist', background: '#c96883', index: 3, parent: 0, keymap: '' },
        { id: 'bm-4', name: '水滴', url: '#shop/exchange/trajectory', background: '#8dc3dd', index: 4, parent: 0, keymap: '' },
      ],
    })

    const popupMenuSpy = vi.spyOn(store, 'popupTopBookmarkMenu').mockResolvedValue()
    const reorderSpy = vi.spyOn(store, 'reorderTopBarBookmark').mockResolvedValue(null)

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const contentEl = wrapper.get('[data-testid="top-bookmark-strip-content"]').element as HTMLElement
    const slotEls = wrapper.findAll('[data-testid="top-bookmark-slot"]')
    expect(slotEls).toHaveLength(4)

    // Each slot is 60px wide (4 items = 252px total). Set container width = 160px ->
    // overflow occurs, reserving 28px leaves 132px -> first 2 items (124px) fit, last 2 overflow.
    let containerWidth = 160
    vi.spyOn(contentEl, 'getBoundingClientRect').mockImplementation(
      () => ({ left: 0, right: containerWidth, width: containerWidth, top: 0, bottom: 32, height: 32 }) as DOMRect,
    )
    slotEls.forEach((slot, idx) => {
      const left = idx * 64
      vi.spyOn(slot.element, 'getBoundingClientRect').mockReturnValue(
        { left, right: left + 60, width: 60, top: 0, bottom: 32, height: 32 } as DOMRect,
      )
    })

    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()

    expect(slotEls[0]!.attributes('data-overflow-hidden')).toBeUndefined()
    expect(slotEls[1]!.attributes('data-overflow-hidden')).toBeUndefined()
    expect(slotEls[2]!.attributes('data-overflow-hidden')).toBe('true')
    expect(slotEls[3]!.attributes('data-overflow-hidden')).toBe('true')
    expect(slotEls[2]!.classes()).toContain('invisible')
    expect(slotEls[2]!.classes()).toContain('pointer-events-none')

    const moreBtn = wrapper.get('[data-testid="top-bookmark-more"]')
    expect(moreBtn.attributes('data-overflow-count')).toBe('2')
    expect(moreBtn.attributes('title')).toBe(
      translate('zh', 'toolbar.bookmarkBarOverflowTip', { count: 2 }),
    )

    await moreBtn.trigger('click')
    expect(popupMenuSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'overflow',
        overflowBookmarkIndices: [2, 3],
      }),
    )

    popupMenuSpy.mockClear()
    await moreBtn.trigger('contextmenu')
    expect(popupMenuSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'bar' }))

    // Dragging slot 0 far to the right clamps targetPos to last visible slot (1), never hidden slots (2/3)
    slotEls[0]!.element.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, pointerId: 11, clientX: 20, clientY: 16 }),
    )
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, clientX: 240, clientY: 16 }))
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, clientX: 240, clientY: 16 }))
    await wrapper.vm.$nextTick()
    expect(reorderSpy).toHaveBeenCalledWith(0, 1)

    // Widening container so all 4 items fit (252px <= 300px) hides >> and restores all slots
    containerWidth = 300
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="top-bookmark-more"]').exists()).toBe(false)
    expect(slotEls.every((slot) => slot.attributes('data-overflow-hidden') === undefined)).toBe(true)

    // Vertical-only resize (same horizontal width) does not cancel an active drag
    reorderSpy.mockClear()
    slotEls[0]!.element.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, pointerId: 12, clientX: 20, clientY: 16 }),
    )
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 12, clientX: 180, clientY: 16 }))
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, clientX: 180, clientY: 16 }))
    await wrapper.vm.$nextTick()
    expect(reorderSpy).toHaveBeenCalledWith(0, 2)

    wrapper.unmount()
  })

  it('does not flash >> or hide items when mounting empty and later receiving bookmarks asynchronously', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [],
    })

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="top-bookmark-more"]').exists()).toBe(false)

    // Bookmarks arrive after initial empty mount: items stay visible with no spurious >> flash
    store.bookmarkState.list = [
      { id: 'bm-1', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
      { id: 'bm-2', name: '救援', url: '#quest/assist', background: '#c96883', index: 2, parent: 0, keymap: '' },
    ]
    await wrapper.vm.$nextTick()

    const slots = wrapper.findAll('[data-testid="top-bookmark-slot"]')
    expect(slots).toHaveLength(2)
    expect(slots.every((slot) => slot.attributes('data-overflow-hidden') === undefined)).toBe(true)
    expect(wrapper.find('[data-testid="top-bookmark-more"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('truncates a wide trailing bookmark with ellipsis when generous room remains before >> and restores full width on widen', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-1', name: 'Huiji Wiki', url: 'https://gbf.huijiwiki.com/', background: '#259a80', index: 1, parent: 0, keymap: '' },
        { id: 'bm-2', name: 'GBF Wiki', url: 'https://gbf.wiki/', background: '#297fc8', index: 2, parent: 0, keymap: '' },
        { id: 'bm-3', name: 'GameWith GBF', url: 'https://gamewith.jp/', background: '#ff972d', index: 3, parent: 0, keymap: '' },
        { id: 'bm-4', name: 'NGA GBF', url: 'https://bbs.nga.cn/', background: '#8dc3dd', index: 4, parent: 0, keymap: '' },
      ],
    })

    const popupMenuSpy = vi.spyOn(store, 'popupTopBookmarkMenu').mockResolvedValue()
    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const contentEl = wrapper.get('[data-testid="top-bookmark-strip-content"]').element as HTMLElement
    const slotEls = wrapper.findAll('[data-testid="top-bookmark-slot"]')
    const naturalWidths = [89, 88, 119, 90]
    let containerWidth = 304

    vi.spyOn(contentEl, 'getBoundingClientRect').mockImplementation(
      () => ({ left: 0, right: containerWidth, width: containerWidth, top: 0, bottom: 32, height: 32 }) as DOMRect,
    )
    slotEls.forEach((slot, idx) => {
      const el = slot.element as HTMLElement
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
        const clamped = el.style.maxWidth ? Number.parseFloat(el.style.maxWidth) : naturalWidths[idx]!
        const width = Math.min(naturalWidths[idx]!, clamped)
        return { left: 0, right: width, width, top: 0, bottom: 32, height: 32 } as DOMRect
      })
    })

    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()

    // 3rd item ('GameWith GBF', 119px) truncates to 95px; only 4th item ('NGA GBF') overflows into >>
    expect(slotEls[2]!.attributes('data-overflow-hidden')).toBeUndefined()
    expect(slotEls[2]!.attributes('data-trailing-truncated')).toBe('true')
    expect((slotEls[2]!.element as HTMLElement).style.maxWidth).toBe('95px')
    expect(slotEls[3]!.attributes('data-overflow-hidden')).toBe('true')

    const moreBtn = wrapper.get('[data-testid="top-bookmark-more"]')
    expect(moreBtn.attributes('data-overflow-count')).toBe('1')
    await moreBtn.trigger('click')
    expect(popupMenuSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'overflow',
        overflowBookmarkIndices: [3],
      }),
    )

    // Removing the truncated trailing item never transfers its stale maxWidth to a different slot
    store.bookmarkState.list = store.bookmarkState.list.slice(0, 2)
    await wrapper.vm.$nextTick()
    const remainingSlots = wrapper.findAll('[data-testid="top-bookmark-slot"]')
    expect(remainingSlots).toHaveLength(2)
    expect(remainingSlots[1]!.attributes('data-trailing-truncated')).toBeUndefined()
    expect((remainingSlots[1]!.element as HTMLElement).style.maxWidth).toBe('')

    // Restore full 4-item list and widen so all 4 items fit naturally using true unclipped measurement
    store.bookmarkState.list = [
      { id: 'bm-1', name: 'Huiji Wiki', url: 'https://gbf.huijiwiki.com/', background: '#259a80', index: 1, parent: 0, keymap: '' },
      { id: 'bm-2', name: 'GBF Wiki', url: 'https://gbf.wiki/', background: '#297fc8', index: 2, parent: 0, keymap: '' },
      { id: 'bm-3', name: 'GameWith GBF', url: 'https://gamewith.jp/', background: '#ff972d', index: 3, parent: 0, keymap: '' },
      { id: 'bm-4', name: 'NGA GBF', url: 'https://bbs.nga.cn/', background: '#8dc3dd', index: 4, parent: 0, keymap: '' },
    ]
    await wrapper.vm.$nextTick()
    const restoredSlots = wrapper.findAll('[data-testid="top-bookmark-slot"]')
    restoredSlots.forEach((slot, idx) => {
      const el = slot.element as HTMLElement
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
        const clamped = el.style.maxWidth ? Number.parseFloat(el.style.maxWidth) : naturalWidths[idx]!
        const width = Math.min(naturalWidths[idx]!, clamped)
        return { left: 0, right: width, width, top: 0, bottom: 32, height: 32 } as DOMRect
      })
    })
    containerWidth = 304
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect((restoredSlots[2]!.element as HTMLElement).style.maxWidth).toBe('95px')

    containerWidth = 420
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()

    expect(restoredSlots[2]!.attributes('data-trailing-truncated')).toBeUndefined()
    expect((restoredSlots[2]!.element as HTMLElement).style.maxWidth).toBe('')
    expect(restoredSlots[3]!.attributes('data-overflow-hidden')).toBeUndefined()
    expect(wrapper.find('[data-testid="top-bookmark-more"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('shows empty-state manage link when bookmark list is empty and focuses Top Bookmark Bar curation on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.layout = reactive({
      ...store.layout,
      rightCollapsed: true,
    })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [],
    })

    const toggleCollapseSpy = vi.spyOn(store, 'toggleRightCollapse').mockResolvedValue()
    const openManagerSpy = vi.spyOn(store, 'openBookmarkManager').mockResolvedValue()

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const emptyBtn = wrapper.get('[data-testid="top-bookmark-manage-empty"]')
    expect(emptyBtn.text()).toContain(translate('zh', 'toolbar.bookmarkBarManage'))
    await emptyBtn.trigger('click')
    expect(toggleCollapseSpy).not.toHaveBeenCalled()
    expect(openManagerSpy).toHaveBeenCalledWith('top-bar')

    wrapper.unmount()
  })

  it('respects custom topBarOrder, visibility flags, pinned child items, all-hidden state, and pointer drag-to-reorder', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })
    store.bookmarkState = reactive({
      config: {
        ...DEFAULT_BOOKMARK_CONFIG,
        topBarOrder: ['bm-c', 'bm-child', 'bm-a'],
      },
      list: [
        { id: 'bm-a', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        {
          id: 'bm-hidden',
          name: '刷新',
          url: 'reload',
          background: '#bb1155',
          index: 2,
          parent: 0,
          keymap: '',
          showInTopBar: false,
        },
        { id: 'bm-c', name: '共斗', url: '#coopraid', background: '#ffeb3b', index: 3, parent: 0, keymap: '' },
        {
          id: 'bm-child',
          name: '子页',
          url: '#arcarum2',
          background: '#259a80',
          index: 1,
          parent: 1,
          keymap: '',
          showInTopBar: true,
        },
      ],
    })

    const reorderSpy = vi.spyOn(store, 'reorderTopBarBookmark').mockResolvedValue(null)
    const activateSpy = vi.spyOn(store, 'activateBookmarkFromShell').mockResolvedValue()

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const items = wrapper.findAll('[data-testid="top-bookmark-item"]')
    expect(items.map((el) => el.text())).toEqual(['共斗', '子页', '首页'])

    // Stub bounding rects for the 3 slots so drag midpoint calculation is deterministic
    const slotEls = wrapper.findAll('[data-testid="top-bookmark-slot"]')
    expect(slotEls).toHaveLength(3)
    const rects = [
      { left: 0, width: 60, right: 60, top: 0, bottom: 32, height: 32 },
      { left: 64, width: 60, right: 124, top: 0, bottom: 32, height: 32 },
      { left: 128, width: 60, right: 188, top: 0, bottom: 32, height: 32 },
    ]
    slotEls.forEach((slot, idx) => {
      vi.spyOn(slot.element, 'getBoundingClientRect').mockReturnValue(rects[idx] as DOMRect)
    })

    // Drag first chip ('共斗', originalIndex 2) past the last chip midpoint (x = 180)
    const downEvt = new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 20, clientY: 16 })
    slotEls[0]!.element.dispatchEvent(downEvt)
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 180, clientY: 16 }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="top-bookmark-drop-indicator"]').exists()).toBe(true)
    // Dragged slot translates live with pointer while displaced neighbors shift left smoothly
    expect((slotEls[0]!.element as HTMLElement).style.transform).toContain('translate3d(128px, 0, 0)')
    expect((slotEls[1]!.element as HTMLElement).style.transform).toBe('translate3d(-64px, 0, 0)')
    expect((slotEls[2]!.element as HTMLElement).style.transform).toBe('translate3d(-64px, 0, 0)')

    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 180, clientY: 16 }))
    await wrapper.vm.$nextTick()
    expect(reorderSpy).toHaveBeenCalledWith(2, 2)
    expect((slotEls[0]!.element as HTMLElement).style.transform).toBe('')

    // Trailing click immediately after drag is suppressed so it never navigates accidentally
    await items[0]!.trigger('click')
    expect(activateSpy).not.toHaveBeenCalled()

    // Escape cancels an in-progress drag without emitting reorder
    reorderSpy.mockClear()
    slotEls[0]!.element.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, pointerId: 2, clientX: 20, clientY: 16 }),
    )
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, clientX: 180, clientY: 16 }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, clientX: 180, clientY: 16 }))
    expect(reorderSpy).not.toHaveBeenCalled()

    // External list mutation mid-drag cancels drag so stale indices are never emitted
    slotEls[0]!.element.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, pointerId: 3, clientX: 20, clientY: 16 }),
    )
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, clientX: 180, clientY: 16 }))
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        {
          id: 'bm-wiki',
          name: 'GBF Wiki',
          url: 'https://gbf.wiki/',
          background: '#ff972d',
          index: 1,
          parent: 0,
          keymap: '',
          showInOverlay: false,
        },
      ],
    })
    await wrapper.vm.$nextTick()
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, clientX: 180, clientY: 16 }))
    expect(reorderSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="top-bookmark-external-icon"]').exists()).toBe(true)

    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        {
          id: 'bm-only',
          name: '首页',
          url: '#mypage',
          background: '#297fc8',
          index: 1,
          parent: 0,
          keymap: '',
          showInTopBar: false,
        },
      ],
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="top-bookmark-manage-empty"]').text()).toContain(
      translate('zh', 'toolbar.bookmarkBarAllHidden'),
    )

    wrapper.unmount()
  })

  it('renders cached favicons for external bookmarks, semantic icons for in-game routes, and loads favicons lazily', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-home', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'bm-raid', name: '救援', url: '#quest/assist', background: '#c96883', index: 2, parent: 0, keymap: '' },
        { id: 'bm-reload', name: '刷新', url: 'reload', background: '#bb1155', index: 3, parent: 0, keymap: '' },
      ],
    })

    const loadFaviconsSpy = vi.spyOn(store, 'loadQuickSiteFavicons').mockResolvedValue()

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    // Purely in-game bookmarks do not trigger external favicon loading
    expect(loadFaviconsSpy).not.toHaveBeenCalled()
    const semanticIcons = wrapper.findAll('[data-testid="top-bookmark-semantic-icon"]')
    expect(semanticIcons.map((el) => el.attributes('data-icon-kind'))).toEqual([
      'home',
      'quest',
      'reload',
    ])

    // Adding external bookmarks triggers lazy favicon load and renders cached PNG data URLs
    const fakePng = 'data:image/png;base64,iVBORw0KGgo='
    store.quickSiteFavicons = {
      'https://gbf.wiki': fakePng,
      'https://www.bilibili.com': fakePng,
      'https://bad.example': 'https://evil.example/icon.png',
    }
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        ...store.bookmarkState.list,
        { id: 'bm-wiki', name: 'GBF Wiki', url: 'https://gbf.wiki/Main_Page', background: '#ff972d', index: 4, parent: 0, keymap: '' },
        { id: 'bm-bili', name: 'Bilibili', url: 'https://bilibili.com/', background: '#297fc8', index: 5, parent: 0, keymap: '' },
        { id: 'bm-bad', name: 'Untrusted', url: 'https://bad.example/', background: '#297fc8', index: 6, parent: 0, keymap: '' },
        { id: 'bm-miss', name: 'NoIcon', url: 'https://example.org/', background: '#297fc8', index: 7, parent: 0, keymap: '' },
      ],
    })
    await wrapper.vm.$nextTick()

    expect(loadFaviconsSpy).toHaveBeenCalledTimes(1)
    const faviconImgs = wrapper.findAll('[data-testid="top-bookmark-favicon"]')
    expect(faviconImgs).toHaveLength(2)
    expect(faviconImgs[0]!.attributes('src')).toBe(fakePng)
    expect(faviconImgs[1]!.attributes('src')).toBe(fakePng)
    // Untrusted non-data URL and uncached origin both fall back to neutral Globe icon
    expect(wrapper.findAll('[data-testid="top-bookmark-external-icon"]')).toHaveLength(2)

    wrapper.unmount()
  })

  it('opens actionable bookmarks in companion on middle-click or Ctrl/Cmd+click while ignoring folder-only and special actions', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-home', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'bm-folder', name: '文件夹', url: 'none', background: '#297fc8', index: 2, parent: 0, keymap: '' },
        { id: 'bm-child', name: '子项', url: '#quest/assist', background: '#c96883', index: 1, parent: 2, keymap: '' },
        { id: 'bm-reload', name: '刷新', url: 'reload', background: '#bb1155', index: 3, parent: 0, keymap: '' },
      ],
    })

    const activateSpy = vi.spyOn(store, 'activateBookmarkFromShell').mockResolvedValue()
    const openCompanionSpy = vi.spyOn(store, 'openBookmarkInCompanionFromShell').mockResolvedValue()
    const popupMenuSpy = vi.spyOn(store, 'popupTopBookmarkMenu').mockResolvedValue()

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const items = wrapper.findAll('[data-testid="top-bookmark-item"]')
    expect(items.map((el) => el.text())).toEqual(['首页', '文件夹', '刷新'])

    // Middle mousedown prevents Chromium autoscroll; middle auxclick opens in companion
    const midDown = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true })
    items[0]!.element.dispatchEvent(midDown)
    expect(midDown.defaultPrevented).toBe(true)

    await items[0]!.trigger('auxclick', { button: 1 })
    expect(openCompanionSpy).toHaveBeenCalledWith(0)
    expect(activateSpy).not.toHaveBeenCalled()

    // Ctrl+click and Cmd+click both open in companion without activating in place
    openCompanionSpy.mockClear()
    await items[0]!.trigger('click', { ctrlKey: true })
    expect(openCompanionSpy).toHaveBeenCalledWith(0)
    expect(activateSpy).not.toHaveBeenCalled()

    openCompanionSpy.mockClear()
    await items[0]!.trigger('click', { metaKey: true })
    expect(openCompanionSpy).toHaveBeenCalledWith(0)
    expect(activateSpy).not.toHaveBeenCalled()

    // Folder-only ('none') and special action ('reload') bookmarks are ignored for companion opening
    openCompanionSpy.mockClear()
    await items[1]!.trigger('auxclick', { button: 1 })
    await items[1]!.trigger('click', { ctrlKey: true })
    await items[2]!.trigger('auxclick', { button: 1 })
    await items[2]!.trigger('click', { ctrlKey: true })
    expect(openCompanionSpy).not.toHaveBeenCalled()
    expect(popupMenuSpy).not.toHaveBeenCalled()
    expect(activateSpy).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('renders custom semantic icons for GBF in-game bookmarks while keeping external sites on globe/favicon', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.bookmarkState = reactive({
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        {
          id: 'bm-flame',
          name: '古战场',
          url: '#quest/assist',
          background: '#c96883',
          index: 1,
          parent: 0,
          keymap: '',
          icon: 'flame',
        },
        {
          id: 'bm-ext',
          name: 'GBF Wiki',
          url: 'https://gbf.wiki/',
          background: '#297fc8',
          index: 2,
          parent: 0,
          keymap: '',
          icon: 'star',
        },
      ],
    })

    const wrapper = mount(TopBookmarkBar, {
      global: { plugins: [pinia] },
    })

    const items = wrapper.findAll('[data-testid="top-bookmark-item"]')
    expect(
      items[0]!.get('[data-testid="top-bookmark-semantic-icon"]').attributes('data-icon-kind'),
    ).toBe('flame')
    expect(items[1]!.find('[data-testid="top-bookmark-external-icon"]').exists()).toBe(true)

    wrapper.unmount()
  })
})
