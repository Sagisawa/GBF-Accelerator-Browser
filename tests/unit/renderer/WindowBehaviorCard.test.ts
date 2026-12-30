// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import WindowBehaviorCard from '@renderer/views/settings/WindowBehaviorCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('WindowBehaviorCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('collapses immersive details and boss key controls by default when disabled and expands on toggle or activation', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.layout = reactive({ ...store.layout, immersiveMode: false })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    // Merged Interaction & Shortcuts card header is shown
    expect(wrapper.text()).toContain(translate('zh', 'settings.interaction.title'))
    expect(wrapper.text()).toContain(translate('zh', 'settings.gameInput.raidAutoPaste'))
    expect(wrapper.text()).toContain(translate('zh', 'settings.bossKey.title'))

    // Both secondary detail blocks start collapsed
    expect(wrapper.find('[data-testid="immersive-details-toggle"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('沉浸模式顶栏呼出')
    expect(wrapper.find('[data-testid="boss-key-details-toggle"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('隐藏时自动静音游戏')

    // Manual expand toggles reveal them
    await wrapper.get('[data-testid="immersive-details-toggle"]').trigger('click')
    await wrapper.get('[data-testid="boss-key-details-toggle"]').trigger('click')
    expect(wrapper.text()).toContain('沉浸模式顶栏呼出')
    expect(wrapper.text()).toContain('隐藏时自动静音游戏')

    // Collapse back, then verify automatic expansion via immersiveMode / expandImmersiveTrigger / bossKey.enabled
    await wrapper.get('[data-testid="immersive-details-toggle"]').trigger('click')
    await wrapper.get('[data-testid="boss-key-details-toggle"]').trigger('click')
    expect(wrapper.text()).not.toContain('沉浸模式顶栏呼出')
    expect(wrapper.text()).not.toContain('隐藏时自动静音游戏')

    await wrapper.setProps({ expandImmersiveTrigger: 1 })
    expect(wrapper.text()).toContain('沉浸模式顶栏呼出')

    store.layout.immersiveMode = true
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="immersive-details-toggle"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('沉浸模式顶栏呼出')

    store.appSettings.bossKey = { ...store.appSettings.bossKey, enabled: true }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="boss-key-details-toggle"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('隐藏时自动静音游戏')
  })

  it('displays Command+Shift+F on macOS and Ctrl+Shift+F on Windows without colliding with Boss Key presets', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'darwin',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })
    await wrapper.get('[data-testid="boss-key-details-toggle"]').trigger('click')

    expect(wrapper.text()).toContain('主窗口始终置顶 (Command+T)')
    expect(wrapper.text()).toContain('极简沉浸模式 (Command+Shift+F)')
    expect(wrapper.text()).toContain('Command+Shift+H')
    expect(wrapper.text()).not.toContain('Alt+Shift+H')

    store.appMeta.platform = 'win32'
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('主窗口始终置顶 (Alt+T)')
    expect(wrapper.text()).toContain('极简沉浸模式 (Ctrl+Shift+F)')
    expect(wrapper.text()).toContain('Ctrl+Shift+H')
    expect(wrapper.text()).not.toContain('Alt+Shift+H')
  })

  it('renders immersive toolbar trigger options defaulting to handle and forwards changes to store', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setTriggerSpy = vi
      .spyOn(store, 'setImmersiveToolbarTrigger')
      .mockImplementation(async (mode) => {
        store.appSettings.immersiveToolbarTrigger = mode
        return { ...store.appSettings }
      })
    const setAreaSpy = vi
      .spyOn(store, 'setImmersiveHoverArea')
      .mockImplementation(async (area) => {
        store.appSettings.immersiveHoverArea = area
        return { ...store.appSettings }
      })
    const setDelaySpy = vi
      .spyOn(store, 'setImmersiveHoverDelayMs')
      .mockImplementation(async (delayMs) => {
        store.appSettings.immersiveHoverDelayMs = delayMs
        return { ...store.appSettings }
      })
    const setCenterAnchorSpy = vi
      .spyOn(store, 'setImmersiveHoverCenterAnchor')
      .mockImplementation(async (anchor) => {
        store.appSettings.immersiveHoverCenterAnchor = anchor
        return { ...store.appSettings }
      })
    const setHideDelaySpy = vi
      .spyOn(store, 'setImmersiveToolbarHideDelayMs')
      .mockImplementation(async (delayMs) => {
        store.appSettings.immersiveToolbarHideDelayMs = delayMs
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })
    await wrapper.get('[data-testid="immersive-details-toggle"]').trigger('click')

    expect(wrapper.text()).toContain('沉浸模式顶栏呼出')
    expect(wrapper.text()).toContain('顶部拉手')
    expect(wrapper.text()).toContain('顶部悬停')
    expect(wrapper.text()).toContain('仅快捷键')
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.immersiveTriggerHintHandle'))
    expect(wrapper.text()).toContain('顶部拉手不透明度')
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('50%')
    // Auto-hide delay is shown in handle mode as well (defaults to 0.2s)
    expect(wrapper.find('[data-testid="immersive-toolbar-hide-delay-row"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="immersive-toolbar-hide-delay-reset"]').text()).toBe('0.2s')
    // Hover-specific controls stay hidden until hover mode is selected
    expect(wrapper.text()).not.toContain('悬停触发范围')
    expect(wrapper.text()).not.toContain('悬停停留时间')

    const hoverBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '顶部悬停')
    expect(hoverBtn).toBeDefined()
    await hoverBtn!.trigger('click')
    expect(setTriggerSpy).toHaveBeenCalledWith('hover')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.immersiveTriggerHintHover'))
    expect(wrapper.text()).toContain('悬停触发范围')
    expect(wrapper.text()).toContain('顶部居中')
    expect(wrapper.text()).toContain('整条顶边')
    expect(wrapper.text()).toContain('悬停停留时间')
    expect(wrapper.text()).toContain('0.2s')
    // Center anchor sub-option stays hidden in detached mode
    expect(wrapper.find('[data-testid="immersive-hover-center-anchor-row"]').exists()).toBe(false)

    // In inline mode + top-center hover area, center anchor selector appears and forwards changes
    store.appSettings.toolPanelAttachment = 'inline'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="immersive-hover-center-anchor-row"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('居中基准')
    const windowAnchorBtn = wrapper
      .findAll('button')
      .find((btn) => btn.text().trim() === '整窗（含面板）')
    expect(windowAnchorBtn).toBeDefined()
    await windowAnchorBtn!.trigger('click')
    expect(setCenterAnchorSpy).toHaveBeenCalledWith('window')

    // Auto-hide delay slider previews on input without IPC spam and commits once on change
    const hideDelayRange = wrapper.get('[data-testid="immersive-toolbar-hide-delay-range"]')
    expect(hideDelayRange.attributes('aria-label')).toBe('移出收起延迟')
    const hideDelayInputEl = hideDelayRange.element as HTMLInputElement
    hideDelayInputEl.value = '900'
    await hideDelayRange.trigger('input')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-toolbar-hide-delay-reset"]').text()).toBe('0.9s')
    expect(setHideDelaySpy).not.toHaveBeenCalled()

    hideDelayInputEl.value = '1500'
    await hideDelayRange.trigger('input')
    await hideDelayRange.trigger('change')
    expect(setHideDelaySpy).toHaveBeenCalledTimes(1)
    expect(setHideDelaySpy).toHaveBeenLastCalledWith(1500)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-toolbar-hide-delay-reset"]').text()).toBe('1.5s')

    await hideDelayRange.setValue('0')
    expect(setHideDelaySpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-toolbar-hide-delay-reset"]').text()).toBe('0s')

    await wrapper.get('[data-testid="immersive-toolbar-hide-delay-reset"]').trigger('click')
    expect(setHideDelaySpy).toHaveBeenLastCalledWith(200)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-toolbar-hide-delay-reset"]').text()).toBe('0.2s')

    const fullAreaBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '整条顶边')
    expect(fullAreaBtn).toBeDefined()
    await fullAreaBtn!.trigger('click')
    expect(setAreaSpy).toHaveBeenCalledWith('full')
    await wrapper.vm.$nextTick()
    // Center anchor sub-option hides when full top edge is selected
    expect(wrapper.find('[data-testid="immersive-hover-center-anchor-row"]').exists()).toBe(false)

    await wrapper.get('[data-testid="immersive-hover-delay-inc"]').trigger('click')
    expect(setDelaySpy).toHaveBeenLastCalledWith(300)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-hover-delay-reset"]').text()).toBe('0.3s')

    await wrapper.get('[data-testid="immersive-hover-delay-reset"]').trigger('click')
    expect(setDelaySpy).toHaveBeenLastCalledWith(200)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-hover-delay-reset"]').text()).toBe('0.2s')

    await wrapper.get('[data-testid="immersive-hover-delay-dec"]').trigger('click')
    await wrapper.get('[data-testid="immersive-hover-delay-dec"]').trigger('click')
    expect(setDelaySpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-hover-delay-reset"]').text()).toBe('0s (立即)')

    const shortcutBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '仅快捷键')
    expect(shortcutBtn).toBeDefined()
    await shortcutBtn!.trigger('click')
    expect(setTriggerSpy).toHaveBeenCalledWith('shortcut')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('悬停触发范围')
    expect(wrapper.find('[data-testid="immersive-toolbar-hide-delay-row"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(
      translate('zh', 'settings.window.immersiveTriggerHintShortcut', {
        shortcut: 'Ctrl+Shift+F',
      }),
    )
  })

  it('adjusts immersive drag area height in 4px steps with 0=off and reset to default 12px', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setDragHeightSpy = vi
      .spyOn(store, 'setImmersiveDragAreaHeightPx')
      .mockImplementation(async (heightPx) => {
        store.appSettings.immersiveDragAreaHeightPx = heightPx
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })
    await wrapper.get('[data-testid="immersive-details-toggle"]').trigger('click')

    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('12px')

    await wrapper.get('[data-testid="immersive-drag-area-inc"]').trigger('click')
    expect(setDragHeightSpy).toHaveBeenLastCalledWith(16)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('16px')

    await wrapper.get('[data-testid="immersive-drag-area-reset"]').trigger('click')
    expect(setDragHeightSpy).toHaveBeenLastCalledWith(12)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('12px')

    for (let i = 0; i < 3; i += 1) {
      await wrapper.get('[data-testid="immersive-drag-area-dec"]').trigger('click')
    }
    expect(setDragHeightSpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('关闭')
  })

  it('adjusts immersive handle opacity in handle mode and resets to default 50%', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setOpacitySpy = vi
      .spyOn(store, 'setImmersiveHandleOpacity')
      .mockImplementation(async (opacity) => {
        store.appSettings.immersiveHandleOpacity = opacity
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })
    await wrapper.get('[data-testid="immersive-details-toggle"]').trigger('click')

    const range = wrapper.get('[data-testid="immersive-handle-opacity-range"]')
    await range.setValue('0')
    expect(setOpacitySpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('0%')

    await range.setValue('0.35')
    expect(setOpacitySpy).toHaveBeenLastCalledWith(0.35)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('35%')

    await wrapper.get('[data-testid="immersive-handle-opacity-reset"]').trigger('click')
    expect(setOpacitySpy).toHaveBeenLastCalledWith(0.5)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('50%')
  })

  it('configures companion start page mode, validates custom URL (incl. external guide URL), and fills current page', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.layout = reactive({
      ...store.layout,
      currentUrl: 'https://game.granbluefantasy.jp/#quest/assist',
    })

    const setCompanionSpy = vi
      .spyOn(store, 'setCompanionStartPage')
      .mockImplementation(async (cfg) => {
        store.appSettings.companionStartPage = { ...cfg }
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('伴随窗默认页面')
    expect(wrapper.find('[data-testid="companion-start-custom-url"]').exists()).toBe(false)

    const mypageBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === 'Mypage')
    expect(mypageBtn).toBeDefined()
    await mypageBtn!.trigger('click')
    expect(setCompanionSpy).toHaveBeenLastCalledWith({ mode: 'mypage', customUrl: '' })

    const customBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '自定义')
    expect(customBtn).toBeDefined()
    await customBtn!.trigger('click')
    expect(setCompanionSpy).toHaveBeenLastCalledWith({ mode: 'custom', customUrl: '' })
    await wrapper.vm.$nextTick()

    const urlInput = wrapper.get('[data-testid="companion-start-custom-url"]')
    const fillBtn = wrapper.get('[data-testid="companion-start-use-current"]')
    const saveBtn = wrapper.get('[data-testid="companion-start-save"]')
    // Input is standalone and not bundled inside a compound box with the fill button
    expect(urlInput.element.parentElement).not.toBe(fillBtn.element.parentElement)
    expect(saveBtn.attributes('disabled')).toBeDefined()

    await urlInput.setValue('javascript:alert(1)')
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.companionStartInvalidUrl'))
    expect(saveBtn.attributes('disabled')).toBeDefined()
    const callsBeforeInvalidBlur = setCompanionSpy.mock.calls.length
    await urlInput.trigger('blur')
    expect(setCompanionSpy.mock.calls.length).toBe(callsBeforeInvalidBlur)

    await urlInput.setValue('https://gbf.wiki/Main_Page')
    expect(saveBtn.attributes('disabled')).toBeUndefined()
    expect(saveBtn.text()).toBe(translate('zh', 'settings.window.companionStartSave'))
    await saveBtn.trigger('click')
    expect(setCompanionSpy).toHaveBeenLastCalledWith({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })
    await wrapper.vm.$nextTick()
    expect(saveBtn.text()).toBe(translate('zh', 'settings.window.companionStartSaved'))
    expect(saveBtn.attributes('disabled')).toBeDefined()

    await fillBtn.trigger('click')
    expect(setCompanionSpy).toHaveBeenLastCalledWith({
      mode: 'custom',
      customUrl: 'https://game.granbluefantasy.jp/#quest/assist',
    })

    // Switching away and back resets an unsaved invalid draft to the persisted customUrl
    await wrapper.get('[data-testid="companion-start-custom-url"]').setValue('invalid-draft')
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.companionStartInvalidUrl'))
    await mypageBtn!.trigger('click')
    await customBtn!.trigger('click')
    await wrapper.vm.$nextTick()
    expect(
      (wrapper.get('[data-testid="companion-start-custom-url"]').element as HTMLInputElement).value,
    ).toBe('https://game.granbluefantasy.jp/#quest/assist')
    expect(wrapper.text()).not.toContain(translate('zh', 'settings.window.companionStartInvalidUrl'))
  })

  it('toggles toolbar address bar visibility and updates address bar search engine', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const setVisibleSpy = vi
      .spyOn(store, 'setAddressBarVisible')
      .mockImplementation(async (enabled) => {
        store.appSettings.addressBarVisible = enabled
        return { ...store.appSettings }
      })
    const setSearchSpy = vi
      .spyOn(store, 'setAddressBarSearchEngine')
      .mockImplementation(async (engine) => {
        store.appSettings.addressBarSearchEngine = engine
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const row = wrapper.get('[data-testid="address-bar-visible-row"]')
    expect(row.text()).toContain('Alt+D')

    const toggle = row.get('button[role="switch"]')
    await toggle.trigger('click')
    expect(setVisibleSpy).toHaveBeenCalledWith(true)

    const bingBtn = row.findAll('button').find((btn) => btn.text().trim() === 'Bing')
    expect(bingBtn).toBeDefined()
    await bingBtn!.trigger('click')
    expect(setSearchSpy).toHaveBeenCalledWith('bing')
    // Duplicate quick-sites management UI has been consolidated into BookmarksTab
    expect(wrapper.find('[data-testid="quick-sites-toggle"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="quick-sites-panel"]').exists()).toBe(false)
  })

  it('toggles top chrome address & bookmark rows independently and exposes row order when both are shown', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const setTierSpy = vi
      .spyOn(store, 'setTopChromeTier')
      .mockImplementation(async (tier) => {
        store.appSettings.topChromeTier = tier
        return { ...store.appSettings }
      })
    const setOrderSpy = vi
      .spyOn(store, 'setTopChromeOrder')
      .mockImplementation(async (order) => {
        store.appSettings.topChromeOrder = order
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const addressBtn = wrapper.get('[data-testid="top-chrome-toggle-address"]')
    const bookmarksBtn = wrapper.get('[data-testid="top-chrome-toggle-bookmarks"]')

    // Default single row: neither row is active, inline toggle is visible, row order is hidden
    expect(addressBtn.attributes('aria-pressed')).toBe('false')
    expect(bookmarksBtn.attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('[data-testid="inline-address-bar-row"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-chrome-order-row"]').exists()).toBe(false)

    // Clicking Bookmarks directly enables bookmarks-only (order -> bookmarks-first, tier -> 1)
    await bookmarksBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setOrderSpy).toHaveBeenLastCalledWith('bookmarks-first')
    expect(setTierSpy).toHaveBeenLastCalledWith(1)
    expect(addressBtn.attributes('aria-pressed')).toBe('false')
    expect(bookmarksBtn.attributes('aria-pressed')).toBe('true')
    // Bookmarks-only still has no dedicated address row -> inline toolbar address toggle stays visible
    expect(wrapper.find('[data-testid="inline-address-bar-row"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-chrome-order-row"]').exists()).toBe(false)

    // Clicking Address opens both rows (tier -> 2): hides inline toggle, reveals row order control
    await addressBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setTierSpy).toHaveBeenLastCalledWith(2)
    expect(addressBtn.attributes('aria-pressed')).toBe('true')
    expect(bookmarksBtn.attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="inline-address-bar-row"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="address-bar-visible-row"]').text()).toContain('Bing')

    const orderRow = wrapper.get('[data-testid="top-chrome-order-row"]')
    const addressTopBtn = orderRow
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'settings.window.topChromeOrderAddressFirst'))
    expect(addressTopBtn).toBeDefined()
    await addressTopBtn!.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setOrderSpy).toHaveBeenLastCalledWith('address-first')

    // Unchecking Bookmarks while both are shown collapses cleanly to address-only (tier -> 1)
    await bookmarksBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setTierSpy).toHaveBeenLastCalledWith(1)
    expect(addressBtn.attributes('aria-pressed')).toBe('true')
    expect(bookmarksBtn.attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('[data-testid="top-chrome-order-row"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="inline-address-bar-row"]').exists()).toBe(false)

    // Unchecking Address collapses back to single row (tier -> 0) and restores inline toggle
    await addressBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setTierSpy).toHaveBeenLastCalledWith(0)
    expect(wrapper.find('[data-testid="inline-address-bar-row"]').exists()).toBe(true)

    // Rapid consecutive clicks on Bookmarks then Address serialize cleanly instead of racing to tier 1
    let releaseFirstOrder!: () => void
    const firstOrderGate = new Promise<void>((resolve) => {
      releaseFirstOrder = resolve
    })
    setOrderSpy.mockImplementationOnce(async (order) => {
      await firstOrderGate
      store.appSettings.topChromeOrder = order
      return { ...store.appSettings }
    })
    store.appSettings.topChromeOrder = 'address-first'
    await wrapper.vm.$nextTick()

    void bookmarksBtn.trigger('click')
    void addressBtn.trigger('click')
    releaseFirstOrder()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await wrapper.vm.$nextTick()
    expect(store.appSettings.topChromeOrder).toBe('bookmarks-first')
    expect(store.appSettings.topChromeTier).toBe(2)
    expect(addressBtn.attributes('aria-pressed')).toBe('true')
    expect(bookmarksBtn.attributes('aria-pressed')).toBe('true')
  })

  it('renders the drag auto-snap toggle defaulting to on and forwards changes to store', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setAutoSnapSpy = vi
      .spyOn(store, 'setWindowAutoSnapEnabled')
      .mockImplementation(async (enabled) => {
        store.appSettings.windowAutoSnapEnabled = enabled
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const row = wrapper.get('[data-testid="window-auto-snap-row"]')
    expect(row.text()).toContain(translate('zh', 'settings.window.windowAutoSnapEnabled'))
    expect(row.text()).toContain(translate('zh', 'settings.window.windowAutoSnapEnabledHint'))

    const toggle = row.get('button[role="switch"]')
    expect(toggle.attributes('aria-checked')).toBe('true')

    await toggle.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setAutoSnapSpy).toHaveBeenCalledWith(false)
    expect(toggle.attributes('aria-checked')).toBe('false')
  })

  it('renders window opacity slider (5%-100%), reset button, and unfocused-only toggle', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const setOpacitySpy = vi
      .spyOn(store, 'setWindowOpacity')
      .mockImplementation(async (opacity) => {
        store.appSettings.windowOpacity = opacity
        return { ...store.appSettings }
      })
    const setOnlyUnfocusedSpy = vi
      .spyOn(store, 'setWindowOpacityOnlyWhenUnfocused')
      .mockImplementation(async (enabled) => {
        store.appSettings.windowOpacityOnlyWhenUnfocused = enabled
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const row = wrapper.get('[data-testid="window-opacity-row"]')
    expect(row.text()).toContain('窗口不透明度')
    expect(row.text()).toContain('Ctrl+Shift+O')
    expect(wrapper.get('[data-testid="window-opacity-reset"]').text()).toBe('100%')

    const slider = wrapper.get('[data-testid="window-opacity-slider"]')
    expect(slider.attributes('min')).toBe('0.05')
    expect(slider.attributes('max')).toBe('1')
    await slider.setValue('0.05')
    await wrapper.vm.$nextTick()
    expect(setOpacitySpy).toHaveBeenCalledWith(0.05)
    expect(wrapper.get('[data-testid="window-opacity-reset"]').text()).toBe('5%')

    const unfocusedToggle = wrapper.get('[data-testid="window-opacity-unfocused-toggle"]')
    await unfocusedToggle.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setOnlyUnfocusedSpy).toHaveBeenCalledWith(true)

    await wrapper.get('[data-testid="window-opacity-reset"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(setOpacitySpy).toHaveBeenCalledWith(1)
    expect(wrapper.get('[data-testid="window-opacity-reset"]').text()).toBe('100%')
  })

  it('splits window settings into focused cards and hides unfocused-opacity and address-bar details by default', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const windowCard = wrapper.get('[data-testid="settings-window-card"]')
    const topBarCard = wrapper.get('[data-testid="settings-top-bar-card"]')
    const multiWindowCard = wrapper.get('[data-testid="settings-multi-window-card"]')
    const interactionCard = wrapper.get('[data-testid="settings-interaction-card"]')

    // Domain separation across cards
    expect(windowCard.text()).toContain(translate('zh', 'settings.window.gameZoomLabel'))
    expect(windowCard.text()).not.toContain('游戏画面缩放 (100%)')
    expect(windowCard.find('[data-testid="top-chrome-tier-row"]').exists()).toBe(false)
    expect(windowCard.find('[data-testid="window-auto-snap-row"]').exists()).toBe(false)

    expect(topBarCard.text()).toContain(translate('zh', 'settings.window.topBarCardTitle'))
    expect(topBarCard.find('[data-testid="top-chrome-tier-row"]').exists()).toBe(true)
    expect(topBarCard.find('[data-testid="top-toolbar-curation-row"]').exists()).toBe(true)
    expect(topBarCard.find('[data-testid="immersive-details-section"]').exists()).toBe(true)

    expect(multiWindowCard.text()).toContain(translate('zh', 'settings.window.multiWindowCardTitle'))
    expect(multiWindowCard.find('[data-testid="window-auto-snap-row"]').exists()).toBe(true)
    expect(multiWindowCard.find('[data-testid="companion-details-section"]').exists()).toBe(true)

    expect(interactionCard.text()).toContain(translate('zh', 'settings.interaction.title'))

    // Default 100% opacity keeps the unfocused-only sub-panel hidden until dimmed or enabled
    const setOnlyUnfocusedSpy = vi
      .spyOn(store, 'setWindowOpacityOnlyWhenUnfocused')
      .mockImplementation(async (enabled) => {
        store.appSettings.windowOpacityOnlyWhenUnfocused = enabled
        return { ...store.appSettings }
      })
    expect(windowCard.find('[data-testid="window-opacity-unfocused-panel"]').exists()).toBe(false)
    store.appSettings.windowOpacity = 0.85
    await wrapper.vm.$nextTick()
    const unfocusedPanel = windowCard.get('[data-testid="window-opacity-unfocused-panel"]')
    expect(
      unfocusedPanel.get('[data-testid="window-opacity-unfocused-toggle"]').attributes('aria-label'),
    ).toBe(translate('zh', 'settings.window.windowOpacityOnlyWhenUnfocused'))
    await unfocusedPanel.get('.cursor-pointer').trigger('click')
    expect(setOnlyUnfocusedSpy).toHaveBeenLastCalledWith(true)
    await unfocusedPanel.get('.cursor-pointer').trigger('click')
    expect(setOnlyUnfocusedSpy).toHaveBeenLastCalledWith(false)

    // Restoring 100% while unfocused-only is still off hides the sub-panel again
    store.appSettings.windowOpacity = 1
    await wrapper.vm.$nextTick()
    expect(windowCard.find('[data-testid="window-opacity-unfocused-panel"]').exists()).toBe(false)

    // If unfocused-only was already enabled, keep it accessible even at 100%
    store.appSettings.windowOpacityOnlyWhenUnfocused = true
    await wrapper.vm.$nextTick()
    expect(windowCard.find('[data-testid="window-opacity-unfocused-panel"]').exists()).toBe(true)

    // Address bar & search options start collapsed with live summary badge and expand on click or trigger
    const addrOptions = topBarCard.get('[data-testid="address-bar-options-section"]')
    const addrTrigger = addrOptions.get('[data-testid="collapsible-trigger"]')
    const addrBody = addrOptions.get('[data-testid="collapsible-body"]')
    expect(addrTrigger.attributes('aria-expanded')).toBe('false')
    expect(addrTrigger.text()).toContain('Google')
    expect((addrBody.element as HTMLElement).style.display).toBe('none')

    store.appSettings.addressBarVisible = true
    await wrapper.vm.$nextTick()
    expect(addrTrigger.text()).toContain('内嵌 · Google')

    await addrTrigger.trigger('click')
    expect(addrTrigger.attributes('aria-expanded')).toBe('true')
    expect((addrBody.element as HTMLElement).style.display).not.toBe('none')

    // Collapsing again and firing expandTopBarOptionsTrigger re-expands for quick-search jumps
    await addrTrigger.trigger('click')
    expect(addrTrigger.attributes('aria-expanded')).toBe('false')
    await wrapper.setProps({ expandTopBarOptionsTrigger: 1 })
    expect(addrTrigger.attributes('aria-expanded')).toBe('true')
  })

  it('supports 5% stepping, direct 1%-precision numeric input, keyboard nudging, and 100% reset for game zoom', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.layout = reactive({ ...store.layout, gameZoomFactor: 1.0 })

    const setGameZoomSpy = vi.spyOn(store, 'setGameZoom').mockImplementation(async (zoomFactor) => {
      store.layout.gameZoomFactor = zoomFactor
    })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const decBtn = wrapper.get('[data-testid="game-zoom-dec"]')
    const incBtn = wrapper.get('[data-testid="game-zoom-inc"]')
    const input = wrapper.get('[data-testid="game-zoom-input"]')
    const inputEl = input.element as HTMLInputElement

    // At default 100%, reset button is hidden and display includes %
    expect(inputEl.value).toBe('100%')
    expect(wrapper.find('[data-testid="game-zoom-reset"]').exists()).toBe(false)

    // Stepper uses 5% increments (e.g. 130% -> 135% -> 140% -> 135%)
    store.layout.gameZoomFactor = 1.3
    await wrapper.vm.$nextTick()
    expect(inputEl.value).toBe('130%')
    expect(wrapper.find('[data-testid="game-zoom-reset"]').exists()).toBe(true)

    await incBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.35)
    expect(inputEl.value).toBe('135%')

    await incBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.4)
    expect(inputEl.value).toBe('140%')

    await decBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.35)
    expect(inputEl.value).toBe('135%')

    // Focusing switches to raw digits; typing an arbitrary integer + Enter commits and formats with %
    await input.trigger('focus')
    await wrapper.vm.$nextTick()
    expect(inputEl.value).toBe('135')

    await input.setValue('137')
    await input.trigger('keydown', { key: 'Enter' })
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.37)
    expect(inputEl.value).toBe('137%')

    // Full-width digits + blur also work and clamp within 50%-200%
    await input.trigger('focus')
    await input.setValue('１３５％')
    await input.trigger('blur')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.35)
    expect(inputEl.value).toBe('135%')

    // Invalid input reverts without calling setGameZoom
    const callsBeforeInvalid = setGameZoomSpy.mock.calls.length
    await input.trigger('focus')
    await input.setValue('abc')
    await input.trigger('blur')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy.mock.calls.length).toBe(callsBeforeInvalid)
    expect(inputEl.value).toBe('135%')

    // Escape cancels edits without committing
    await input.trigger('focus')
    await input.setValue('180')
    await input.trigger('keydown', { key: 'Escape' })
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy.mock.calls.length).toBe(callsBeforeInvalid)
    expect(inputEl.value).toBe('135%')

    // ArrowUp / ArrowDown fine-tune by 1%, Shift+ArrowUp steps by 5%
    await input.trigger('focus')
    await input.trigger('keydown', { key: 'ArrowUp' })
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.36)
    expect(inputEl.value).toBe('136')

    await input.trigger('keydown', { key: 'ArrowUp', shiftKey: true })
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.4)
    expect(inputEl.value).toBe('140')

    // Reset button restores 100% and hides itself
    await wrapper.get('[data-testid="game-zoom-reset"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy).toHaveBeenLastCalledWith(1.0)
    expect(inputEl.value).toBe('100%')
    expect(wrapper.find('[data-testid="game-zoom-reset"]').exists()).toBe(false)

    // Bounds disable the matching stepper buttons
    store.layout.gameZoomFactor = 0.5
    await wrapper.vm.$nextTick()
    expect((decBtn.element as HTMLButtonElement).disabled).toBe(true)
    expect((incBtn.element as HTMLButtonElement).disabled).toBe(false)

    store.layout.gameZoomFactor = 2.0
    await wrapper.vm.$nextTick()
    expect((decBtn.element as HTMLButtonElement).disabled).toBe(false)
    expect((incBtn.element as HTMLButtonElement).disabled).toBe(true)

    // IME composing Enter/Escape must not commit or exit edit mode prematurely
    store.layout.gameZoomFactor = 1.35
    await wrapper.vm.$nextTick()
    await input.trigger('focus')
    await input.setValue('145')
    const callsBeforeIme = setGameZoomSpy.mock.calls.length
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await input.trigger('keydown', { key: 'Escape', isComposing: true })
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy.mock.calls.length).toBe(callsBeforeIme)
    expect(inputEl.value).toBe('145')
    await input.trigger('keydown', { key: 'Escape' })
    await wrapper.vm.$nextTick()
    expect(inputEl.value).toBe('135%')

    // Focusing without typing follows external zoom changes and never overwrites them on blur
    await input.trigger('focus')
    await wrapper.vm.$nextTick()
    expect(inputEl.value).toBe('135')
    store.layout.gameZoomFactor = 1.45
    await wrapper.vm.$nextTick()
    expect(inputEl.value).toBe('145')
    const callsBeforeCleanBlur = setGameZoomSpy.mock.calls.length
    await input.trigger('blur')
    await wrapper.vm.$nextTick()
    expect(setGameZoomSpy.mock.calls.length).toBe(callsBeforeCleanBlur)
    expect(inputEl.value).toBe('145%')

    // Failed IPC calls are caught cleanly and fall back to the real persisted store value
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      setGameZoomSpy.mockRejectedValueOnce(new Error('IPC closed'))
      await incBtn.trigger('click')
      await Promise.resolve()
      await wrapper.vm.$nextTick()
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(inputEl.value).toBe('145%')
    } finally {
      errorSpy.mockRestore()
    }
  })
})
