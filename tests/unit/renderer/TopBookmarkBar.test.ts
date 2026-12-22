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

    // Click overflow button -> opens native 'all' menu
    popupMenuSpy.mockClear()
    await wrapper.get('[data-testid="top-bookmark-more"]').trigger('click')
    expect(popupMenuSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'all' }))

    // Vertical wheel converts to horizontal scroll and calls preventDefault(); horizontal wheel preserves native scroll
    const stripEl = wrapper.get('[data-testid="top-bookmark-bar"] > div').element as HTMLElement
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
})
