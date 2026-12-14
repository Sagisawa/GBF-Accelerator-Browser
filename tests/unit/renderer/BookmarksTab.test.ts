// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { BOOKMARK_PRESET_COLORS, DEFAULT_BOOKMARK_CONFIG } from '@shared/bookmarks'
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
})
