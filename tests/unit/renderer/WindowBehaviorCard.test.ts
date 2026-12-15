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
  })

  it('manages Quick Sites list: fills presets, adds, edits, reorders, deletes, and opens in companion', async () => {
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
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, addressBarQuickSites: [] })

    const setQuickSitesSpy = vi
      .spyOn(store, 'setAddressBarQuickSites')
      .mockImplementation(async (sites) => {
        store.appSettings.addressBarQuickSites = sites.map((s) => ({ ...s }))
        return { ...store.appSettings }
      })
    const openCompanionSpy = vi.spyOn(store, 'openCompanionUrl').mockResolvedValue()

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.find('[data-testid="quick-sites-panel"]').exists()).toBe(false)
    await wrapper.get('[data-testid="quick-sites-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="quick-sites-panel"]').exists()).toBe(true)

    const usageHint = wrapper.get('[data-testid="quick-sites-usage-hint"]')
    expect(usageHint.text()).not.toMatch(/\{.+\}/)
    expect(usageHint.findAll('[data-testid="quick-sites-hint-globe-trigger"] svg')).toHaveLength(2)
    expect(usageHint.findAll('[data-testid="quick-sites-hint-globe-icon"] svg')).toHaveLength(1)
    expect(usageHint.findAll('[data-testid="quick-sites-hint-companion-icon"] svg')).toHaveLength(1)
    expect(usageHint.findAll('[data-testid="quick-sites-hint-more-icon"] svg')).toHaveLength(1)
    expect(usageHint.findAll('[data-testid="quick-sites-hint-star-icon"] svg')).toHaveLength(1)

    // Invalid URL shows error without persisting
    await wrapper.get('[data-testid="quick-site-url-input"]').setValue('javascript:alert(1)')
    await wrapper.get('[data-testid="quick-site-submit"]').trigger('click')
    expect(setQuickSitesSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.quickSitesInvalidUrl'))

    // IME composition Enter on title input does not submit or clear draft
    await wrapper.get('[data-testid="quick-site-title-input"]').setValue('测试输入法')
    await wrapper.get('[data-testid="quick-site-url-input"]').setValue('')
    setQuickSitesSpy.mockClear()
    await wrapper
      .get('[data-testid="quick-site-title-input"]')
      .trigger('keydown', { key: 'Enter', isComposing: true })
    expect(setQuickSitesSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain(translate('zh', 'settings.window.quickSitesInvalidUrl'))

    // Add a valid site
    await wrapper.get('[data-testid="quick-site-title-input"]').setValue('Bilibili')
    await wrapper.get('[data-testid="quick-site-url-input"]').setValue('bilibili.com')
    await wrapper.get('[data-testid="quick-site-submit"]').trigger('click')
    expect(setQuickSitesSpy).toHaveBeenLastCalledWith([
      { id: 'site-1', title: 'Bilibili', url: 'https://bilibili.com/' },
    ])

    // Fill GBF guide presets
    await wrapper.get('[data-testid="quick-sites-fill-presets"]').trigger('click')
    expect(store.appSettings.addressBarQuickSites.length).toBeGreaterThanOrEqual(5)
    expect(wrapper.find('[data-testid="quick-sites-fill-presets"]').exists()).toBe(false)

    // Move second item up to index 0
    await wrapper.findAll('[data-testid="quick-site-move-up"]')[1]!.trigger('click')
    expect(store.appSettings.addressBarQuickSites[0]!.url).toBe('https://gbf.wiki/')

    // Edit first item title
    await wrapper.findAll('[data-testid="quick-site-edit"]')[0]!.trigger('click')
    await wrapper.get('[data-testid="quick-site-title-input"]').setValue('GBF Wiki EN')
    await wrapper.get('[data-testid="quick-site-submit"]').trigger('click')
    expect(store.appSettings.addressBarQuickSites[0]!.title).toBe('GBF Wiki EN')

    // Editing item #2 to match item #1's URL deduplicates and preserves the edited title
    const countBeforeMerge = store.appSettings.addressBarQuickSites.length
    await wrapper.findAll('[data-testid="quick-site-edit"]')[1]!.trigger('click')
    await wrapper.get('[data-testid="quick-site-title-input"]').setValue('Wiki Merged Title')
    await wrapper.get('[data-testid="quick-site-url-input"]').setValue('https://gbf.wiki/')
    await wrapper.get('[data-testid="quick-site-submit"]').trigger('click')
    expect(store.appSettings.addressBarQuickSites).toHaveLength(countBeforeMerge - 1)
    expect(store.appSettings.addressBarQuickSites[0]!.title).toBe('Wiki Merged Title')

    // Click row to open in companion window
    await wrapper.findAll('[data-testid="quick-site-open"]')[0]!.trigger('click')
    expect(openCompanionSpy).toHaveBeenCalledWith({ url: 'https://gbf.wiki/' })

    // Delete first item
    const beforeCount = store.appSettings.addressBarQuickSites.length
    await wrapper.findAll('[data-testid="quick-site-delete"]')[0]!.trigger('click')
    expect(store.appSettings.addressBarQuickSites).toHaveLength(beforeCount - 1)
  })

  it('loads quick-site favicons only when the list expands and falls back to the globe icon', async () => {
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
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      addressBarQuickSites: [
        { id: 'site-1', title: 'GBF Wiki', url: 'https://gbf.wiki/' },
        { id: 'site-2', title: 'NGA GBF', url: 'https://bbs.nga.cn/' },
      ],
    })

    const loadSpy = vi.spyOn(store, 'loadQuickSiteFavicons').mockImplementation(async () => {
      store.quickSiteFavicons = {
        'https://gbf.wiki': 'data:image/png;base64,AAAA',
      }
    })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    // Collapsed list must not cost an IPC round-trip.
    expect(loadSpy).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="quick-sites-toggle"]').trigger('click')
    expect(loadSpy).toHaveBeenCalledTimes(1)

    const rows = wrapper.findAll('[data-testid="quick-site-row"]')
    expect(rows).toHaveLength(2)

    const cachedIcon = rows[0]!.find('[data-testid="quick-site-favicon"]')
    expect(cachedIcon.exists()).toBe(true)
    expect(cachedIcon.attributes('src')).toBe('data:image/png;base64,AAAA')
    expect(rows[0]!.find('[data-testid="quick-site-favicon-fallback"]').exists()).toBe(false)

    const fallback = rows[1]!.find('[data-testid="quick-site-favicon-fallback"]')
    expect(fallback.exists()).toBe(true)
    expect(fallback.element.tagName.toLowerCase()).toBe('svg')
    expect(rows[1]!.find('[data-testid="quick-site-favicon"]').exists()).toBe(false)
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
