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

    const fullAreaBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '整条顶边')
    expect(fullAreaBtn).toBeDefined()
    await fullAreaBtn!.trigger('click')
    expect(setAreaSpy).toHaveBeenCalledWith('full')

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

  it('updates topChromeTier segmented control', async () => {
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

    const tierRow = wrapper.get('[data-testid="top-chrome-tier-row"]')
    const bookmarksBtn = tierRow
      .findAll('button')
      .find((btn) => btn.text().trim() === translate('zh', 'settings.window.topChromeTierBookmarks'))
    expect(bookmarksBtn).toBeDefined()
    await bookmarksBtn!.trigger('click')
    expect(setTierSpy).toHaveBeenCalledWith(2)

    const swapBtn = tierRow.get('[data-testid="top-chrome-order-swap"]')
    await swapBtn.trigger('click')
    expect(setOrderSpy).toHaveBeenCalledWith('bookmarks-first')

    // Tier labels dynamically reflect swapped order (Tier 1 -> bookmarks, Tier 2 -> address)
    const tierRowButtons = tierRow
      .findAll('button')
      .slice(0, 3)
      .map((b) => b.text().trim())
    expect(tierRowButtons).toEqual([
      translate('zh', 'settings.window.topChromeTierCompact'),
      translate('zh', 'settings.window.topChromeTierBookmarks'),
      translate('zh', 'settings.window.topChromeTierAddress'),
    ])
    expect(translate('zh', 'settings.window.topChromeTierCompact')).toBe('默认单行')
  })
})
