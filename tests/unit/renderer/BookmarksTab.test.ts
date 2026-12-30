// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import {
  BOOKMARK_PRESET_COLORS,
  DEFAULT_BOOKMARK_CONFIG,
  MAX_BOOKMARK_CUSTOM_HEIGHT,
  MAX_BOOKMARK_CUSTOM_WIDTH,
  MIN_BOOKMARK_CUSTOM_HEIGHT,
  MIN_BOOKMARK_CUSTOM_WIDTH,
} from '@shared/bookmarks'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import BookmarksTab from '@renderer/views/BookmarksTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    language: { value: 'zh' },
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('BookmarksTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('uses segmented controls and toggle switches for appearance options and patches config on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG, position: 'left', align: 'left', size: 2, mixed: 'no', animation: true, followGameZoom: true },
      list: [
        { name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
      ],
    }
    const updateSpy = vi.spyOn(store, 'updateBookmarkConfig').mockResolvedValue(store.bookmarkState)

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Appearance card should not use legacy native <select> elements
    expect(wrapper.findAll('select')).toHaveLength(0)

    const posControl = wrapper.get('[data-testid="bookmarks-position-control"]')
    const rightBtn = posControl.findAll('button').find((b) => b.text().trim() === translate('zh', 'bookmarks.posRightShort'))
    expect(rightBtn).toBeDefined()
    await rightBtn!.trigger('click')
    expect(updateSpy).toHaveBeenCalledWith({ position: 'right' })

    const sizeControl = wrapper.get('[data-testid="bookmarks-size-control"]')
    const customBtn = sizeControl.findAll('button').find((b) => b.text().trim() === translate('zh', 'bookmarks.sizeCustomShort'))
    expect(customBtn).toBeDefined()
    await customBtn!.trigger('click')
    expect(updateSpy).toHaveBeenCalledWith({ size: 4 })

    const animSwitch = wrapper.get(`button[role="switch"][aria-label="${translate('zh', 'bookmarks.animationLabel')}"]`)
    await animSwitch.trigger('click')
    expect(updateSpy).toHaveBeenCalledWith({ animation: false })

    const zoomSwitch = wrapper.get(`button[role="switch"][aria-label="${translate('zh', 'bookmarks.followGameZoomLabel')}"]`)
    await zoomSwitch.trigger('click')
    expect(updateSpy).toHaveBeenCalledWith({ followGameZoom: false })

    wrapper.unmount()
  })

  it('opens editor with preset color swatches and top-level parent selector when clicking a bookmark chip', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { name: '多人战', url: '#quest/assist', background: '#d97706', index: 2, parent: 0, keymap: '' },
      ],
    }

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Click chip body directly to edit
    const assistChipBtn = wrapper.findAll('button').find((b) => b.text().includes('多人战'))
    expect(assistChipBtn).toBeDefined()
    await assistChipBtn!.trigger('click')
    await nextTick()

    const swatches = wrapper.findAll('[data-testid="bookmark-color-swatch"]')
    expect(swatches).toHaveLength(BOOKMARK_PRESET_COLORS.length)

    const parentSelect = wrapper.get('[data-testid="bookmark-parent-select"]')
    const optionTexts = parentSelect.findAll('option').map((o) => o.text())
    expect(optionTexts).toContain(translate('zh', 'bookmarks.parentTopLevel'))
    expect(optionTexts).toContain('#1 主页')
    // The edited bookmark itself is excluded from its own parent options
    expect(optionTexts).not.toContain('#2 多人战')

    wrapper.unmount()
  })

  it('requires inline confirmation before deleting a bookmark or resetting defaults', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
      ],
    }
    const setListSpy = vi.spyOn(store, 'setBookmarkList').mockResolvedValue(store.bookmarkState)
    const resetSpy = vi.spyOn(store, 'resetBookmarkDefaults').mockResolvedValue(store.bookmarkState)

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // First click on reset button opens inline confirmation without resetting
    await wrapper.get('[data-testid="bookmarks-reset-defaults-btn"]').trigger('click')
    expect(resetSpy).not.toHaveBeenCalled()
    const resetConfirm = wrapper.get('[data-testid="bookmarks-reset-confirm"]')
    const confirmResetBtn = resetConfirm
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.confirmResetBtn'))
    expect(confirmResetBtn).toBeDefined()
    await confirmResetBtn!.trigger('click')
    await flushPromises()
    expect(resetSpy).toHaveBeenCalledTimes(1)

    // First click on delete icon opens inline confirmation without deleting
    const deleteIconBtn = wrapper.get(`button[aria-label="${translate('zh', 'bookmarks.deleteTip')}"]`)
    await deleteIconBtn.trigger('click')
    expect(setListSpy).not.toHaveBeenCalled()
    const deleteConfirm = wrapper.get('[data-testid="bookmarks-delete-confirm"]')
    const confirmDeleteBtn = deleteConfirm
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.confirmDeleteBtn'))
    expect(confirmDeleteBtn).toBeDefined()
    await confirmDeleteBtn!.trigger('click')
    await flushPromises()
    expect(setListSpy).toHaveBeenCalledWith([])

    wrapper.unmount()
  })

  it('allows setting idle opacity down to 0% from the appearance slider', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG, opacity: 0.8 },
      list: [],
    }
    const updateSpy = vi.spyOn(store, 'updateBookmarkConfig').mockResolvedValue(store.bookmarkState)

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    const opacitySlider = wrapper.get('[data-testid="bookmarks-opacity-slider"]')
    expect(opacitySlider.attributes('min')).toBe('0')
    expect(opacitySlider.attributes('max')).toBe('1')

    await opacitySlider.setValue('0')
    expect(updateSpy).toHaveBeenCalledWith({ opacity: 0 })

    wrapper.unmount()
  })

  it('curates top bookmark bar visibility, ordering, action hiding, child pinning, and editor display targets', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout.currentUrl = 'https://game.granbluefantasy.jp/#party/index/0/npc/0'
    store.bookmarkState = {
      config: {
        ...DEFAULT_BOOKMARK_CONFIG,
        topBarOrder: ['bm-reload', 'bm-home'],
      },
      list: [
        { id: 'bm-home', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'bm-child', name: '子页', url: '#arcarum2', background: '#259a80', index: 1, parent: 1, keymap: '' },
        { id: 'bm-reload', name: '刷新', url: 'reload', background: '#bb1155', index: 18, parent: 0, keymap: '' },
      ],
    }

    const setListSpy = vi.spyOn(store, 'setBookmarkList').mockImplementation(async (nextList) => {
      store.bookmarkState = {
        ...store.bookmarkState,
        list: nextList,
      }
      return store.bookmarkState
    })
    vi.spyOn(store, 'updateBookmarkConfig').mockImplementation(async (patch) => {
      store.bookmarkState = {
        ...store.bookmarkState,
        config: {
          ...store.bookmarkState.config,
          ...patch,
        },
      }
      return store.bookmarkState
    })
    const reorderSpy = vi.spyOn(store, 'reorderTopBarBookmark').mockResolvedValue(store.bookmarkState)

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Top-bar curation card starts collapsed by default to keep vertical space clean
    const curationToggle = wrapper.get('[data-testid="top-bar-curation-toggle"]')
    expect(curationToggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(false)

    // Click toggle header to expand curation body
    await curationToggle.trigger('click')
    await nextTick()
    expect(curationToggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(true)

    // Top-bar curation card renders items in custom order and lists child bookmark as add candidate
    const orderItems = wrapper.findAll('[data-testid="top-bar-order-item"]')
    expect(orderItems.map((el) => el.text())).toEqual(['刷新', '首页'])

    // 2D pointer drag-to-reorder across wrapped rows invokes atomic reorderTopBarBookmark
    vi.spyOn(orderItems[0]!.element, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 70,
      top: 0,
      bottom: 28,
      width: 70,
      height: 28,
    } as DOMRect)
    vi.spyOn(orderItems[1]!.element, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 70,
      top: 36,
      bottom: 64,
      width: 70,
      height: 28,
    } as DOMRect)

    orderItems[0]!.element.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 20, clientY: 14 }),
    )
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 60, clientY: 50 }))
    await nextTick()
    expect(wrapper.find('[data-testid="top-bar-order-drop-indicator"]').exists()).toBe(true)
    expect(document.body.querySelector('[data-testid="top-bar-drag-ghost"]')).not.toBeNull()

    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 60, clientY: 50 }))
    await nextTick()
    expect(reorderSpy).toHaveBeenCalledWith(2, 1)
    expect(document.body.querySelector('[data-testid="top-bar-drag-ghost"]')).toBeNull()

    // Keyboard ArrowRight also reorders cleanly when focused
    reorderSpy.mockClear()
    await orderItems[0]!.trigger('keydown', { key: 'ArrowRight' })
    expect(reorderSpy).toHaveBeenCalledWith(2, 1)

    // Hide navigation actions hides '刷新' from top bar without deleting it
    await wrapper.get('[data-testid="top-bar-hide-actions-btn"]').trigger('click')
    await flushPromises()
    expect(setListSpy).toHaveBeenCalled()
    expect(store.bookmarkState.list.find((b) => b.id === 'bm-reload')?.showInTopBar).toBe(false)

    // Click candidate chip ('首页 / 子页') pins child item directly to top bar
    const candidates = wrapper.findAll('[data-testid="top-bar-add-candidate"]')
    const childCandidate = candidates.find((el) => el.text().includes('子页'))
    expect(childCandidate).toBeDefined()
    await childCandidate!.trigger('click')
    await flushPromises()
    expect(store.bookmarkState.list.find((b) => b.id === 'bm-child')?.showInTopBar).toBe(true)

    // Add current page creates a top-bar-only bookmark (showInOverlay: false) and skips duplicates
    await wrapper.get('[data-testid="top-bar-add-current-btn"]').trigger('click')
    await flushPromises()
    const addedCurrent = store.bookmarkState.list.find((b) => b.url === '#party/index/0/npc/0')
    expect(addedCurrent).toBeDefined()
    expect(addedCurrent?.showInOverlay).toBe(false)

    await wrapper.get('[data-testid="top-bar-add-current-btn"]').trigger('click')
    await flushPromises()
    expect(store.bookmarkState.list.filter((b) => b.url === '#party/index/0/npc/0')).toHaveLength(1)

    // Redundant show-all-top-level button is removed
    expect(wrapper.find('[data-testid="top-bar-show-all-btn"]').exists()).toBe(false)

    // Add custom website form supports one-click missing preset refill (auto-hides once all present),
    // bare domains -> https://, and top-bar-only creation
    await wrapper.get('[data-testid="top-bar-add-site-btn"]').trigger('click')
    await nextTick()
    const customSiteForm = wrapper.get('[data-testid="top-bar-add-site-form"]')
    expect(customSiteForm.find('[data-testid="top-bar-site-companion-switch"]').exists()).toBe(false)
    expect(customSiteForm.find('input[type="color"]').exists()).toBe(false)
    expect(customSiteForm.find('[data-testid="top-bar-site-preset"]').exists()).toBe(false)

    // Missing presets -> fill button is visible; clicking adds all 5 as top-bar-only bookmarks & hides button
    await customSiteForm.get('[data-testid="top-bar-fill-site-presets"]').trigger('click')
    await flushPromises()
    const addedWiki = store.bookmarkState.list.find((b) => b.url === 'https://gbf.wiki/')
    expect(addedWiki).toBeDefined()
    expect(addedWiki?.name).toBe('GBF Wiki')
    expect(addedWiki?.showInOverlay).toBe(false)
    expect(customSiteForm.find('[data-testid="top-bar-fill-site-presets"]').exists()).toBe(false)

    // Also supports bare domain shorthand without https://
    await wrapper.get('[data-testid="top-bar-site-url-input"]').setValue('gbf.wiki/Tier_List')
    await wrapper.get('[data-testid="top-bar-site-name-input"]').setValue('节奏榜')
    await wrapper.get('[data-testid="top-bar-site-submit-btn"]').trigger('click')
    await flushPromises()
    const addedTier = store.bookmarkState.list.find((b) => b.url === 'https://gbf.wiki/Tier_List')
    expect(addedTier).toBeDefined()
    expect(addedTier?.name).toBe('节奏榜')
    expect(addedTier?.showInOverlay).toBe(false)
    expect(addedTier?.background).toMatch(/^#[0-9a-fA-F]{6}$/)

    // Top-only bookmarks live solely in the Top Bookmark Bar card (not duplicated in overlay list),
    // expose direct edit & delete controls, while overlay bookmarks pinned to top bar expose remove (X)
    const overlaySection = wrapper.get('[data-testid="bookmarks-overlay-section"]')
    expect(overlaySection.text()).toContain('首页')
    expect(overlaySection.text()).not.toContain('GBF Wiki')
    expect(overlaySection.findAll('[data-testid="top-bookmark-semantic-icon"]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="bookmarks-hidden-only-section"]').exists()).toBe(false)

    // Floating overlay icons default to off and appear when toggled on
    const showIconsSwitch = wrapper.get(
      `button[role="switch"][aria-label="${translate('zh', 'bookmarks.showIconsLabel')}"]`,
    )
    await showIconsSwitch.trigger('click')
    await nextTick()
    expect(store.bookmarkState.config.showIcons).toBe(true)
    expect(overlaySection.findAll('[data-testid="top-bookmark-semantic-icon"]').length).toBeGreaterThan(0)
    await showIconsSwitch.trigger('click')
    await nextTick()
    expect(store.bookmarkState.config.showIcons).toBe(false)
    expect(overlaySection.findAll('[data-testid="top-bookmark-semantic-icon"]')).toHaveLength(0)

    const topBarList = wrapper.get('[data-testid="top-bar-order-list"]')
    expect(topBarList.text()).toContain('GBF Wiki')
    expect(topBarList.text()).toContain('节奏榜')
    const tierChip = topBarList
      .findAll('[data-testid="top-bar-order-item"]')
      .find((el) => el.text().includes('节奏榜'))!
    expect(tierChip.find('[data-testid="top-bar-edit-item"]').exists()).toBe(true)
    expect(tierChip.find('[data-testid="top-bar-delete-item"]').exists()).toBe(true)
    expect(tierChip.find('[data-testid="top-bar-remove-item"]').exists()).toBe(false)

    // Clicking delete on a top-bar-only item shows inline delete confirmation inside the Top Bar card
    await tierChip.get('[data-testid="top-bar-delete-item"]').trigger('click')
    await nextTick()
    const topBarDeleteConfirm = wrapper.get('[data-testid="top-bar-delete-confirm"]')
    expect(topBarDeleteConfirm.text()).toContain('节奏榜')
    await topBarDeleteConfirm
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.confirmDeleteBtn'))!
      .trigger('click')
    await flushPromises()
    expect(store.bookmarkState.list.some((b) => b.url === 'https://gbf.wiki/Tier_List')).toBe(false)

    // Editing a bookmark exposes overlay & top-bar display target toggles and preserves id
    const homeChipBtn = wrapper.findAll('button').find((b) => b.text().includes('首页'))
    await homeChipBtn!.trigger('click')
    await nextTick()
    const overlayToggle = wrapper.get('[data-testid="bookmark-draft-overlay-toggle"]')
    const topBarToggle = wrapper.get('[data-testid="bookmark-draft-topbar-toggle"]')
    expect(overlayToggle.attributes('aria-pressed')).toBe('true')
    expect(topBarToggle.attributes('aria-pressed')).toBe('true')
    await overlayToggle.trigger('click')
    await topBarToggle.trigger('click')
    await nextTick()
    expect(wrapper.text()).toContain(translate('zh', 'bookmarks.bothHiddenHint'))

    const saveBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'common.save'))
    await saveBtn!.trigger('click')
    await flushPromises()
    const savedHome = store.bookmarkState.list.find((b) => b.id === 'bm-home')
    expect(savedHome?.showInOverlay).toBe(false)
    expect(savedHome?.showInTopBar).toBe(false)

    // Collapse top-bar curation card, then verify pendingBookmarkTopBarFocus auto-expands and scrolls it into view
    await curationToggle.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(false)
    const curationCardWrapper = wrapper.get('[data-testid="top-bar-curation-card"]').element
      .parentElement as HTMLElement
    const scrollIntoViewSpy = vi.fn()
    curationCardWrapper.scrollIntoView = scrollIntoViewSpy
    store.pendingBookmarkTopBarFocus = true
    await nextTick()
    await nextTick()
    expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(true)
    expect(store.pendingBookmarkTopBarFocus).toBe(false)
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })

    wrapper.unmount()
  })

  it('scrolls the editor card into view and focuses the name input when editing or adding a bookmark', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-home', name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'bm-wiki', name: 'GBF Wiki', url: 'https://gbf.wiki/', background: '#259a80', index: 2, parent: 0, keymap: '', showInOverlay: false },
      ],
    }

    const scrollProtoSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {})
    const focusProtoSpy = vi.spyOn(HTMLElement.prototype, 'focus')

    try {
      const wrapper = mount(BookmarksTab, {
        global: { plugins: [pinia] },
      })

      // Open top-bar curation card and click edit button on a top-bar-only item
      await wrapper.get('[data-testid="top-bar-curation-toggle"]').trigger('click')
      await nextTick()
      const wikiChip = wrapper
        .findAll('[data-testid="top-bar-order-item"]')
        .find((el) => el.text().includes('GBF Wiki'))!
      await wikiChip.get('[data-testid="top-bar-edit-item"]').trigger('click')
      await nextTick()
      await nextTick()

      const editorCard = wrapper.get('[data-testid="bookmark-editor-card"]')
      expect(editorCard.text()).toContain(translate('zh', 'bookmarks.editTitle'))
      expect(scrollProtoSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(scrollProtoSpy.mock.instances).toContain(editorCard.element)
      expect(focusProtoSpy).toHaveBeenCalledWith({ preventScroll: true })

      // Clicking edit on another bookmark while editor is already open still scrolls back to the editor
      scrollProtoSpy.mockClear()
      const homeEditBtn = wrapper
        .get('[data-testid="bookmarks-overlay-section"]')
        .get(`button[aria-label="${translate('zh', 'bookmarks.editTip')}"]`)
      await homeEditBtn.trigger('click')
      await nextTick()
      await nextTick()

      expect(scrollProtoSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(scrollProtoSpy.mock.instances).toContain(editorCard.element)

      // Clicking add bookmark also scrolls the editor into view
      scrollProtoSpy.mockClear()
      const addBtn = wrapper
        .findAll('button')
        .find((b) => b.text().trim() === translate('zh', 'bookmarks.addBtn'))!
      await addBtn.trigger('click')
      await nextTick()
      await nextTick()

      expect(editorCard.text()).toContain(translate('zh', 'bookmarks.addTitle'))
      expect(scrollProtoSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })

      wrapper.unmount()
    } finally {
      scrollProtoSpy.mockRestore()
      focusProtoSpy.mockRestore()
    }
  })

  it('waits for bookmark snapshot loading before consuming pendingBookmarkEditIndex and scrolls to editor', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-default', name: '默认项', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
      ],
    }
    store.bookmarkStateLoading = true
    store.pendingBookmarkEditIndex = 1

    const scrollProtoSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {})

    try {
      const wrapper = mount(BookmarksTab, {
        global: { plugins: [pinia] },
      })
      await nextTick()
      await nextTick()

      // Must not consume or drop the pending index while initial snapshot is still loading
      expect(store.pendingBookmarkEditIndex).toBe(1)
      expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(false)

      // Once real bookmark state arrives and loading finishes, editor opens the real item and scrolls into view
      store.bookmarkState = {
        config: { ...DEFAULT_BOOKMARK_CONFIG },
        list: [
          { id: 'bm-0', name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
          { id: 'bm-1', name: '古战场', url: '#event/teamraid', background: '#d97706', index: 2, parent: 0, keymap: '' },
        ],
      }
      store.bookmarkStateLoading = false
      await nextTick()
      await nextTick()

      expect(store.pendingBookmarkEditIndex).toBeNull()
      const editorCard = wrapper.get('[data-testid="bookmark-editor-card"]')
      const nameInput = editorCard.get('input[type="text"]').element as HTMLInputElement
      expect(nameInput.value).toBe('古战场')
      expect(scrollProtoSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(scrollProtoSpy.mock.instances).toContain(editorCard.element)

      wrapper.unmount()
    } finally {
      scrollProtoSpy.mockRestore()
    }
  })

  it('uses minimal editor (name + URL only) when editing an external URL top-bar-only bookmark and preserves hidden metadata on save', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-home', name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        {
          id: 'bm-nga',
          name: 'NGA GBF',
          url: 'https://bbs.nga.cn/thread.php?fid=560',
          background: '#8dc3dd',
          index: 25,
          parent: 0,
          keymap: '',
          showInOverlay: false,
        },
      ],
    }

    const setListSpy = vi.spyOn(store, 'setBookmarkList').mockImplementation(async (nextList) => {
      store.bookmarkState = {
        ...store.bookmarkState,
        list: nextList,
      }
      return store.bookmarkState
    })
    const faviconSpy = vi.spyOn(store, 'loadQuickSiteFavicons').mockResolvedValue()

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Open via top-bar curation edit button
    await wrapper.get('[data-testid="top-bar-curation-toggle"]').trigger('click')
    await nextTick()
    const ngaChip = wrapper
      .findAll('[data-testid="top-bar-order-item"]')
      .find((el) => el.text().includes('NGA GBF'))!
    await ngaChip.get('[data-testid="top-bar-edit-item"]').trigger('click')
    await nextTick()
    await nextTick()

    const editorCard = wrapper.get('[data-testid="bookmark-editor-card"]')
    expect(editorCard.attributes('data-editor-variant')).toBe('external-top-bar')
    expect(editorCard.find('[data-testid="bookmark-name-input"]').exists()).toBe(true)
    expect(editorCard.find('[data-testid="bookmark-url-input"]').exists()).toBe(true)
    expect(editorCard.find('[data-testid="bookmark-color-swatch"]').exists()).toBe(false)
    expect(editorCard.find('[data-testid="bookmark-parent-select"]').exists()).toBe(false)
    expect(editorCard.find('[data-testid="bookmark-draft-overlay-toggle"]').exists()).toBe(false)
    expect(editorCard.find('[data-testid="bookmark-draft-topbar-toggle"]').exists()).toBe(false)
    expect(editorCard.find(`button[title="${translate('zh', 'bookmarks.fillCurrentHashTip')}"]`).exists()).toBe(false)
    expect(editorCard.find(`input[placeholder="${translate('zh', 'bookmarks.clickToBindPlaceholder')}"]`).exists()).toBe(false)
    expect(editorCard.findAll('button').some((b) => b.text().trim() === 'reload')).toBe(false)

    // Clearing or entering bare domain stays in minimal mode without flickering full-mode fields
    const urlInput = editorCard.get('[data-testid="bookmark-url-input"]')
    const nameInput = editorCard.get('[data-testid="bookmark-name-input"]')
    await urlInput.setValue('')
    await nextTick()
    expect(editorCard.attributes('data-editor-variant')).toBe('external-top-bar')

    // Internal hash or quick action command is rejected in minimal mode (Save disabled)
    const saveBtn = () =>
      editorCard.findAll('button').find((b) => b.text().trim() === translate('zh', 'common.save'))!
    await urlInput.setValue('#mypage')
    await nextTick()
    expect(saveBtn().attributes('disabled')).toBeDefined()

    await urlInput.setValue('reload')
    await nextTick()
    expect(saveBtn().attributes('disabled')).toBeDefined()

    // Bare domain normalizes to https:// and empty name falls back to clean host label
    await urlInput.setValue('gbf.wiki/Tier_List')
    await nameInput.setValue('')
    await nextTick()
    expect(editorCard.attributes('data-editor-variant')).toBe('external-top-bar')
    expect(saveBtn().attributes('disabled')).toBeUndefined()

    faviconSpy.mockClear()
    await saveBtn().trigger('click')
    await flushPromises()

    expect(setListSpy).toHaveBeenCalledTimes(1)
    const saved = store.bookmarkState.list.find((b) => b.id === 'bm-nga')
    expect(saved).toEqual({
      id: 'bm-nga',
      name: 'gbf.wiki',
      url: 'https://gbf.wiki/Tier_List',
      background: '#8dc3dd',
      index: 25,
      parent: 0,
      keymap: '',
      showInOverlay: false,
    })
    expect(faviconSpy).toHaveBeenCalledWith(['https://gbf.wiki/Tier_List'])
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(false)

    // Also enters minimal mode when launched via pendingBookmarkEditIndex
    store.pendingBookmarkEditIndex = 1
    await nextTick()
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe(
      'external-top-bar',
    )

    wrapper.unmount()
  })

  it('keeps full editor for top-bar-only internal hash, overlay external URL, hidden-from-both external URL, and switching back to full edit/add', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        {
          id: 'bm-hash-top',
          name: '编成',
          url: '#party/index/0/npc/0',
          background: '#297fc8',
          index: 2,
          parent: 0,
          keymap: '',
          showInOverlay: false,
        },
        {
          id: 'bm-ext-overlay',
          name: 'Wiki悬浮',
          url: 'https://gbf.wiki/',
          background: '#259a80',
          index: 3,
          parent: 0,
          keymap: '',
        },
        {
          id: 'bm-ext-hidden',
          name: '隐藏外站',
          url: 'https://gbf.huijiwiki.com/',
          background: '#ff972d',
          index: 4,
          parent: 0,
          keymap: '',
          showInOverlay: false,
          showInTopBar: false,
        },
        {
          id: 'bm-ext-top',
          name: '顶部外站',
          url: 'https://bbs.nga.cn/thread.php?fid=560',
          background: '#8dc3dd',
          index: 5,
          parent: 0,
          keymap: '',
          showInOverlay: false,
        },
      ],
    }

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    await wrapper.get('[data-testid="top-bar-curation-toggle"]').trigger('click')
    await nextTick()

    // 1. Top-bar-only internal hash bookmark -> full editor
    const hashChip = wrapper
      .findAll('[data-testid="top-bar-order-item"]')
      .find((el) => el.text().includes('编成'))!
    await hashChip.get('[data-testid="top-bar-edit-item"]').trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe('full')

    // 2. External URL shown in overlay -> full editor
    const overlayChip = wrapper
      .get('[data-testid="bookmarks-overlay-section"]')
      .findAll('button')
      .find((b) => b.text().includes('Wiki悬浮'))!
    await overlayChip.trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe('full')

    // 3. External URL hidden from both bars -> full editor (so display targets stay reachable)
    const hiddenChip = wrapper
      .get('[data-testid="bookmarks-hidden-only-section"]')
      .findAll('button')
      .find((b) => b.text().includes('隐藏外站'))!
    await hiddenChip.trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe('full')

    // 4. Minimal edit -> switch to overlay edit and add bookmark both restore full mode
    const extTopChip = wrapper
      .findAll('[data-testid="top-bar-order-item"]')
      .find((el) => el.text().includes('顶部外站'))!
    await extTopChip.get('[data-testid="top-bar-edit-item"]').trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe(
      'external-top-bar',
    )

    await overlayChip.trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe('full')

    await extTopChip.get('[data-testid="top-bar-edit-item"]').trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe(
      'external-top-bar',
    )

    const addBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.addBtn'))!
    await addBtn.trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="bookmark-editor-card"]').attributes('data-editor-variant')).toBe('full')

    wrapper.unmount()
  })

  it('hides display target toggles in add mode and defaults new bookmarks to floating overlay only', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-home', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
      ],
    }

    vi.spyOn(store, 'setBookmarkList').mockImplementation(async (nextList) => {
      store.bookmarkState = {
        ...store.bookmarkState,
        list: nextList,
      }
      return store.bookmarkState
    })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    const addBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.addBtn'))!
    await addBtn.trigger('click')
    await nextTick()

    const editorCard = wrapper.get('[data-testid="bookmark-editor-card"]')
    expect(editorCard.attributes('data-editor-variant')).toBe('full')
    expect(editorCard.find('[data-testid="bookmark-draft-overlay-toggle"]').exists()).toBe(false)
    expect(editorCard.find('[data-testid="bookmark-draft-topbar-toggle"]').exists()).toBe(false)
    expect(editorCard.text()).not.toContain(translate('zh', 'bookmarks.displayTargetsLabel'))

    // Toggling parent to a group and back to top-level (0) must keep top-bar off in add mode
    const parentSelect = editorCard.get('[data-testid="bookmark-parent-select"]')
    await parentSelect.setValue('1')
    await parentSelect.setValue('0')
    await editorCard.get('[data-testid="bookmark-name-input"]').setValue('肉鸽')
    await editorCard.get('[data-testid="bookmark-url-input"]').setValue('#arcarum2')
    await editorCard
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'common.save'))!
      .trigger('click')
    await flushPromises()

    const added = store.bookmarkState.list.find((b) => b.url === '#arcarum2')
    expect(added).toBeDefined()
    expect(added?.showInOverlay).toBeUndefined()
    expect(added?.showInTopBar).toBe(false)

    // Full edit mode on the newly created bookmark still exposes display target toggles
    const editCreatedBtn = wrapper
      .get('[data-testid="bookmarks-overlay-section"]')
      .findAll('button')
      .find((b) => b.text().includes('肉鸽'))!
    await editCreatedBtn.trigger('click')
    await nextTick()
    const editCard = wrapper.get('[data-testid="bookmark-editor-card"]')
    expect(editCard.find('[data-testid="bookmark-draft-overlay-toggle"]').attributes('aria-pressed')).toBe('true')
    expect(editCard.find('[data-testid="bookmark-draft-topbar-toggle"]').attributes('aria-pressed')).toBe('false')

    wrapper.unmount()
  })

  it('shows delete confirmation in the clicked card for top-bar-only child bookmarks, omits topBarOnlyBadge when hidden from both bars, and clears top-bar delete confirm on collapse', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-parent', name: '分组', url: 'none', background: '#297fc8', index: 3, parent: 0, keymap: '' },
        {
          id: 'bm-child-top-only',
          name: '仅顶部子项',
          url: '#arcarum2',
          background: '#5fc829',
          index: 1,
          parent: 3,
          keymap: '',
          showInOverlay: false,
          showInTopBar: true,
        },
        {
          id: 'bm-child-hidden-both',
          name: '仅快捷键子项',
          url: '#trial_battle',
          background: '#eee3c8',
          index: 2,
          parent: 3,
          keymap: 'K',
          showInOverlay: false,
          showInTopBar: false,
        },
      ],
    }

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Top-bar-only child gets the Top badge; hidden-from-both child must NOT get the Top badge
    const topBadge = translate('zh', 'bookmarks.topBarOnlyBadge')
    const subChips = wrapper.findAll('.inset-panel').filter((el) => el.text().includes('#3'))
    expect(subChips.length).toBeGreaterThan(0)
    const childRowButtons = wrapper.findAll('button').filter((b) => b.text().includes('仅顶部子项'))
    expect(childRowButtons[0]?.text()).toContain(topBadge)
    const hiddenChildRowButtons = wrapper
      .findAll('button')
      .filter((b) => b.text().includes('仅快捷键子项'))
    expect(hiddenChildRowButtons[0]?.text()).not.toContain(topBadge)

    // With top-bar curation card collapsed, clicking Delete on the top-bar-only child in sub-groups
    // must show confirmation in the main list card instead of being hidden inside the collapsed card.
    const deleteTip = translate('zh', 'bookmarks.deleteTip')
    const deleteButtons = wrapper.findAll(`button[title="${deleteTip}"]`)
    // Index 0 = parent (#3), Index 1 = '仅顶部子项'
    await deleteButtons[1]!.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmarks-delete-confirm"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="bookmarks-delete-confirm"]').text()).toContain('仅顶部子项')
    expect(wrapper.find('[data-testid="top-bar-delete-confirm"]').exists()).toBe(false)

    // Expand top-bar curation card, trigger delete from top-bar chip, then collapse -> clears confirm
    await wrapper.get('[data-testid="top-bar-curation-toggle"]').trigger('click')
    await nextTick()
    await wrapper.get('[data-testid="top-bar-delete-item"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="top-bar-delete-confirm"]').exists()).toBe(true)
    await wrapper.get('[data-testid="top-bar-curation-toggle"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="top-bar-delete-confirm"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="bookmarks-delete-confirm"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('resolves edit target by stable id when list shifts mid-edit and closes editor on bookmark import', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { id: 'bm-first', name: '首页', url: '#mypage', background: '#297fc8', index: 3, parent: 0, keymap: '' },
        { id: 'bm-target', name: '木桩', url: '#trial_battle', background: '#eee3c8', index: 10, parent: 0, keymap: '' },
      ],
    }

    const setListSpy = vi.spyOn(store, 'setBookmarkList').mockImplementation(async (nextList) => {
      store.bookmarkState = { ...store.bookmarkState, list: nextList }
      return store.bookmarkState
    })
    vi.spyOn(store, 'importBookmarkJson').mockResolvedValue({
      canceled: false,
      result: {
        ok: true,
        state: {
          config: { ...DEFAULT_BOOKMARK_CONFIG },
          list: [{ id: 'bm-imported', name: '导入页', url: '#coopraid', background: '#297fc8', index: 1, parent: 0, keymap: '' }],
        },
        warnings: [],
      },
    })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Open editor for 'bm-target' (initially at index 1)
    const targetBtn = wrapper
      .get('[data-testid="bookmarks-overlay-section"]')
      .findAll('button')
      .find((b) => b.text().includes('木桩'))!
    await targetBtn.trigger('click')
    await nextTick()

    // Simulate concurrent list shift inserting a new item at index 0 -> 'bm-target' moves to index 2
    store.bookmarkState = {
      ...store.bookmarkState,
      list: [
        { id: 'bm-prepended', name: '前置项', url: '#coopraid', background: '#5fc829', index: 1, parent: 0, keymap: '' },
        store.bookmarkState.list[0]!,
        store.bookmarkState.list[1]!,
      ],
    }
    await nextTick()

    await wrapper.get('[data-testid="bookmark-name-input"]').setValue('新木桩')
    await wrapper
      .get('[data-testid="bookmark-editor-card"]')
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'common.save'))!
      .trigger('click')
    await flushPromises()

    expect(setListSpy).toHaveBeenCalledTimes(1)
    // Must update 'bm-target' (now index 2), NOT overwrite 'bm-first' (now index 1)
    expect(store.bookmarkState.list.find((b) => b.id === 'bm-first')?.name).toBe('首页')
    expect(store.bookmarkState.list.find((b) => b.id === 'bm-target')?.name).toBe('新木桩')

    // Reopen editor and trigger Import -> editor must close
    const reopenBtn = wrapper
      .get('[data-testid="bookmarks-overlay-section"]')
      .findAll('button')
      .find((b) => b.text().includes('首页'))!
    await reopenBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(true)

    const importBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.importBtn'))!
    await importBtn.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('loads favicons for overlay external bookmarks when showIcons is enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG, showIcons: true },
      list: [
        {
          id: 'bm-overlay-ext',
          name: 'GBF Wiki',
          url: 'https://gbf.wiki/',
          background: '#297fc8',
          index: 3,
          parent: 0,
          keymap: '',
          showInTopBar: false,
        },
      ],
    }

    const faviconSpy = vi.spyOn(store, 'loadQuickSiteFavicons').mockResolvedValue()
    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })
    await nextTick()

    expect(faviconSpy).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('shows preserved top-bar feedback and imported side count for legacy side bookmark imports', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [],
    }

    vi.spyOn(store, 'importBookmarkJson').mockResolvedValue({
      canceled: false,
      result: {
        ok: true,
        state: {
          config: { ...DEFAULT_BOOKMARK_CONFIG },
          list: [
            {
              id: 'bm-side',
              name: '首页',
              url: '#mypage',
              background: '#297fc8',
              index: 3,
              parent: 0,
              keymap: '',
              showInTopBar: false,
            },
            {
              id: 'bm-top',
              name: 'GBF Wiki',
              url: 'https://gbf.wiki/',
              background: '#297fc8',
              index: 21,
              parent: 0,
              keymap: '',
              showInOverlay: false,
            },
          ],
        },
        warnings: [],
        importedCount: 1,
        preservedTopBar: true,
      },
    })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    const importBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.importBtn'))!
    await importBtn.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain(
      translate('zh', 'bookmarks.importSuccessPreservedTopBar', { count: 1 }),
    )
    wrapper.unmount()
  })

  it('shows preserved top-bar warning feedback when legacy side import filters incompatible items', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [],
    }

    vi.spyOn(store, 'importBookmarkJson').mockResolvedValue({
      canceled: false,
      result: {
        ok: true,
        state: {
          config: { ...DEFAULT_BOOKMARK_CONFIG },
          list: [],
        },
        warnings: ['leftClickKey removed'],
        importedCount: 1,
        preservedTopBar: true,
      },
    })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    const importBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.importBtn'))!
    await importBtn.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain(
      translate('zh', 'bookmarks.importWarnPreservedTopBar', {
        count: 1,
        warnings: 'leftClickKey removed',
      }),
    )
    wrapper.unmount()
  })

  it('closes the floating bookmark editor drawer on Escape and backdrop click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [{ name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' }],
    }

    const wrapper = mount(BookmarksTab, { global: { plugins: [pinia] } })
    const addBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'bookmarks.addBtn'))!
    await addBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-editor-backdrop"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(false)

    await addBtn.trigger('click')
    await nextTick()
    // Entering key capture: first Escape cancels capture without closing the drawer; second closes drawer
    const keyInput = wrapper.get(
      `input[placeholder="${translate('zh', 'bookmarks.clickToBindPlaceholder')}"]`,
    )
    await keyInput.trigger('click')
    await nextTick()
    expect((keyInput.element as HTMLInputElement).value).toBe(
      translate('zh', 'bookmarks.pressKeyPlaceholder'),
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(true)
    expect((keyInput.element as HTMLInputElement).value).toBe('')

    await wrapper.get('[data-testid="bookmark-editor-backdrop"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('expands, scrolls to, and flashes TopBarCurationCard on first mount when pendingBookmarkTopBarFocus is already queued', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [{ name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' }],
    }
    store.pendingBookmarkTopBarFocus = true

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(BookmarksTab, {
        global: { plugins: [pinia] },
      })
      await nextTick()
      await nextTick()

      expect(store.pendingBookmarkTopBarFocus).toBe(false)
      expect(wrapper.get('[data-testid="top-bar-curation-toggle"]').attributes('aria-expanded')).toBe('true')
      expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(true)
      const cardEl = wrapper.get('[data-testid="top-bar-curation-card"]').element
      expect(cardEl.classList.contains('section-focus-flash')).toBe(true)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(scrollSpy.mock.contexts.at(-1)).toBe(cardEl.parentElement)

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('waits until bookmarkStateLoading completes before consuming pendingBookmarkTopBarFocus on mount', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkStateLoading = true
    store.pendingBookmarkTopBarFocus = true

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(BookmarksTab, {
        global: { plugins: [pinia] },
      })
      await nextTick()
      await nextTick()

      // Still loading: pending flag must remain intact and card stays collapsed until list finishes loading
      expect(store.pendingBookmarkTopBarFocus).toBe(true)
      expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(false)
      expect(scrollSpy).not.toHaveBeenCalled()

      store.bookmarkStateLoading = false
      await nextTick()
      await nextTick()

      expect(store.pendingBookmarkTopBarFocus).toBe(false)
      expect(wrapper.find('[data-testid="top-bar-curation-body"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('switches top bookmark bar overflow mode between collapse and legacy scroll in TopBarCurationCard', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [{ name: '主页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' }],
    }

    const updateConfigSpy = vi
      .spyOn(store, 'updateBookmarkConfig')
      .mockImplementation(async (patch) => {
        store.bookmarkState = {
          ...store.bookmarkState,
          config: { ...store.bookmarkState.config, ...patch },
        }
        return store.bookmarkState
      })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    await wrapper.get('[data-testid="top-bar-curation-toggle"]').trigger('click')
    const modeRow = wrapper.get('[data-testid="top-bar-overflow-mode-row"]')
    const buttons = modeRow.findAll('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]!.classes()).toContain('text-sys-blue')
    expect(buttons[1]!.classes()).not.toContain('text-sys-blue')

    // Clicking already-selected option is a no-op
    await buttons[0]!.trigger('click')
    expect(updateConfigSpy).not.toHaveBeenCalled()

    await buttons[1]!.trigger('click')
    expect(updateConfigSpy).toHaveBeenCalledWith({ topBarOverflowMode: 'scroll' })
    expect(buttons[1]!.classes()).toContain('text-sys-blue')

    await buttons[0]!.trigger('click')
    expect(updateConfigSpy).toHaveBeenCalledWith({ topBarOverflowMode: 'collapse' })
    expect(buttons[0]!.classes()).toContain('text-sys-blue')

    wrapper.unmount()
  })

  it('binds custom bookmark width and height sliders to expanded shared bounds and updates live preview', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: {
        ...DEFAULT_BOOKMARK_CONFIG,
        size: 4,
        customWidth: MIN_BOOKMARK_CUSTOM_WIDTH,
        customHeight: MIN_BOOKMARK_CUSTOM_HEIGHT,
      },
      list: [],
    }
    const updateConfigSpy = vi
      .spyOn(store, 'updateBookmarkConfig')
      .mockImplementation(async (patch) => {
        store.bookmarkState = {
          ...store.bookmarkState,
          config: { ...store.bookmarkState.config, ...patch },
        }
        return store.bookmarkState
      })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    const widthRange = wrapper.get('[data-testid="bookmarks-custom-width-range"]')
    const heightRange = wrapper.get('[data-testid="bookmarks-custom-height-range"]')
    const preview = wrapper.get('[data-testid="bookmarks-custom-size-preview"]')

    expect(widthRange.attributes('min')).toBe(String(MIN_BOOKMARK_CUSTOM_WIDTH))
    expect(widthRange.attributes('max')).toBe(String(MAX_BOOKMARK_CUSTOM_WIDTH))
    expect(heightRange.attributes('min')).toBe(String(MIN_BOOKMARK_CUSTOM_HEIGHT))
    expect(heightRange.attributes('max')).toBe(String(MAX_BOOKMARK_CUSTOM_HEIGHT))
    expect(wrapper.text()).toContain(`${MIN_BOOKMARK_CUSTOM_WIDTH}×${MIN_BOOKMARK_CUSTOM_HEIGHT} / 7px`)
    expect(preview.attributes('style')).toContain(`width: ${MIN_BOOKMARK_CUSTOM_WIDTH}px`)
    expect(preview.attributes('style')).toContain(`height: ${MIN_BOOKMARK_CUSTOM_HEIGHT}px`)

    await widthRange.setValue(String(MAX_BOOKMARK_CUSTOM_WIDTH))
    expect(updateConfigSpy).toHaveBeenCalledWith({ customWidth: MAX_BOOKMARK_CUSTOM_WIDTH })

    await heightRange.setValue(String(MAX_BOOKMARK_CUSTOM_HEIGHT))
    expect(updateConfigSpy).toHaveBeenCalledWith({ customHeight: MAX_BOOKMARK_CUSTOM_HEIGHT })
    await flushPromises()

    expect(wrapper.text()).toContain(`${MAX_BOOKMARK_CUSTOM_WIDTH}×${MAX_BOOKMARK_CUSTOM_HEIGHT} / 31px`)
    expect(preview.attributes('style')).toContain(`width: ${MAX_BOOKMARK_CUSTOM_WIDTH}px`)
    expect(preview.attributes('style')).toContain(`height: ${MAX_BOOKMARK_CUSTOM_HEIGHT}px`)
    expect(preview.attributes('style')).toContain('font-size: 31px')

    wrapper.unmount()
  })

  it('toggles floating bookmark shortcut badges while keeping shortcut labels visible in settings list', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG },
      list: [
        { name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: 'Z' },
      ],
    }
    const updateConfigSpy = vi
      .spyOn(store, 'updateBookmarkConfig')
      .mockImplementation(async (patch) => {
        store.bookmarkState = {
          ...store.bookmarkState,
          config: { ...store.bookmarkState.config, ...patch },
        }
        return store.bookmarkState
      })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    const toggle = wrapper.get(
      `button[role="switch"][aria-label="${translate('zh', 'bookmarks.showKeymapBadgesLabel')}"]`,
    )
    const overlaySection = wrapper.get('[data-testid="bookmarks-overlay-section"]')
    expect(toggle.attributes('aria-checked')).toBe('true')
    expect(overlaySection.text()).toContain('Z')

    await toggle.trigger('click')
    await nextTick()
    expect(updateConfigSpy).toHaveBeenCalledWith({ showKeymapBadges: false })
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(overlaySection.text()).toContain('Z')

    await toggle.trigger('click')
    await nextTick()
    expect(updateConfigSpy).toHaveBeenCalledWith({ showKeymapBadges: true })
    expect(toggle.attributes('aria-checked')).toBe('true')

    wrapper.unmount()
  })

  it('allows selecting custom icons for GBF in-game bookmarks and hides icon picker for external URLs', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.bookmarkState = {
      config: { ...DEFAULT_BOOKMARK_CONFIG, showIcons: true },
      list: [
        {
          id: 'bm-raid',
          name: '古战场',
          url: '#quest/assist',
          background: '#c96883',
          index: 1,
          parent: 0,
          keymap: '',
        },
      ],
    }

    const setListSpy = vi.spyOn(store, 'setBookmarkList').mockImplementation(async (nextList) => {
      store.bookmarkState = { ...store.bookmarkState, list: nextList }
      return store.bookmarkState
    })

    const wrapper = mount(BookmarksTab, {
      global: { plugins: [pinia] },
    })

    // Open editor for in-game bookmark
    const editBtn = wrapper
      .get('[data-testid="bookmarks-overlay-section"]')
      .findAll('button')
      .find((b) => b.text().includes('古战场'))!
    await editBtn.trigger('click')
    await nextTick()

    // Expand icon picker and choose 'flame' (icon-only trigger, no semantic text description)
    const iconToggle = wrapper.get('[data-testid="bookmark-icon-picker-toggle"]')
    expect(iconToggle.text().trim()).toBe('')
    await iconToggle.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-icon-picker-grid"]').exists()).toBe(true)

    const flameOption = wrapper.get('[data-testid="bookmark-icon-option-flame"]')
    expect(flameOption.attributes('title')).toBeUndefined()
    await flameOption.trigger('click')
    await nextTick()
    expect(iconToggle.text().trim()).toBe('')
    expect(wrapper.find('[data-testid="bookmark-icon-reset-btn"]').exists()).toBe(true)

    // Escape closes the icon picker first without dismissing the whole editor modal
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-icon-picker-grid"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="bookmark-editor-card"]').exists()).toBe(true)

    // Save -> persists custom icon
    await wrapper
      .get('[data-testid="bookmark-editor-card"]')
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'common.save'))!
      .trigger('click')
    await flushPromises()
    expect(setListSpy).toHaveBeenCalledTimes(1)
    expect(store.bookmarkState.list[0]?.icon).toBe('flame')

    // Reopen -> preserves 'flame', then reset back to auto
    const reopenBtn = wrapper
      .get('[data-testid="bookmarks-overlay-section"]')
      .findAll('button')
      .find((b) => b.text().includes('古战场'))!
    await reopenBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-icon-reset-btn"]').exists()).toBe(true)

    // Typing an external https:// URL hides the in-game icon picker
    await wrapper.get('[data-testid="bookmark-url-input"]').setValue('https://gbf.wiki/')
    await nextTick()
    expect(wrapper.find('[data-testid="bookmark-icon-picker-toggle"]').exists()).toBe(false)

    // Clearing the URL shows the neutral bookmark icon (not home/#mypage) when auto-matched
    await wrapper.get('[data-testid="bookmark-url-input"]').setValue('')
    await nextTick()
    await wrapper.get('[data-testid="bookmark-icon-reset-btn"]').trigger('click')
    await nextTick()
    expect(
      wrapper
        .get('[data-testid="bookmark-icon-picker-toggle"] [data-testid="top-bookmark-semantic-icon"]')
        .attributes('data-icon-kind'),
    ).toBe('bookmark')

    // Switching back to #quest/assist restores picker; resetting to auto omits icon on save
    await wrapper.get('[data-testid="bookmark-url-input"]').setValue('#quest/assist')
    await nextTick()
    await wrapper
      .get('[data-testid="bookmark-editor-card"]')
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'common.save'))!
      .trigger('click')
    await flushPromises()
    expect(store.bookmarkState.list[0]?.icon).toBeUndefined()

    wrapper.unmount()
  })
})
