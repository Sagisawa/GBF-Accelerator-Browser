// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { translate } from '@shared/i18n'
import { getAlwaysOnTopShortcutLabel } from '@shared/platform'
import {
  createDefaultTopToolbarConfig,
  getToolbarItemVisibility,
  setToolbarItemConfig,
  type ToolbarItemId,
} from '@shared/toolbar'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  type CompanionTitlebarState,
} from '@shared/types'
import {
  computeCompanionFloatingBallMaxSlots,
  computeTopToolbarLayout,
  estimateToolbarInnerWidth,
} from '@renderer/lib/toolbarLayout'
import { useShellStore } from '@renderer/stores/shellStore'
import TopToolbar from '@renderer/views/TopToolbar.vue'
import TopToolbarEditorModal from '@renderer/views/settings/TopToolbarEditorModal.vue'
import CompanionTitlebarApp from '@renderer/CompanionTitlebarApp.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('computeTopToolbarLayout anti-crowding & guaranteed drag zone', () => {
  const crowdedLeft: ToolbarItemId[] = [
    'back',
    'reload',
    'home',
    'companion',
    'primaryExtensionPanel',
    'userscripts',
    'customExtensions',
    'copyUrl',
  ]
  const crowdedRight: ToolbarItemId[] = ['mute', 'alwaysOnTop', 'immersive', 'windowOpacity', 'profile']

  it('always preserves the guaranteed drag spacer across narrow-to-wide widths even with 13 pinned items and 4 floating balls', () => {
    for (const vp of [320, 360, 400, 420, 480, 620, 760, 1024]) {
      for (const isMac of [false, true]) {
        const innerWidth = estimateToolbarInnerWidth(vp, { isMac, isMacWindowed: isMac })
        const res = computeTopToolbarLayout({
          innerWidth,
          viewportWidth: vp,
          leftItems: crowdedLeft,
          rightItems: crowdedRight,
          showPanelButton: true,
          floatingBallCount: 4,
          wantsInlineAddressBar: true,
          activeAlertIds: new Set<ToolbarItemId>(['alwaysOnTop']),
        })

        expect(res.estimatedDragPx, `vp=${vp} mac=${isMac}`).toBeGreaterThanOrEqual(res.minDragPx)
        expect(res.minDragPx).toBeGreaterThanOrEqual(22)
        expect(res.visibleLeftIds).toContain('reload')
        if (vp >= 360) {
          expect(res.visibleRightIds).toContain('alwaysOnTop')
        }
        const totalAccounted =
          res.visibleLeftIds.length +
          res.visibleRightIds.length +
          res.overflowIds.filter((id) => id !== 'panel').length
        expect(totalAccounted).toBe(crowdedLeft.length + crowdedRight.length)
      }
    }
  })

  it('interleaves left and right pins fairly so pinned Mute on right is not starved by 7 left buttons at 420px', () => {
    const innerWidth = estimateToolbarInnerWidth(420, { isMac: false, isMacWindowed: false })
    const res = computeTopToolbarLayout({
      innerWidth,
      viewportWidth: 420,
      leftItems: ['back', 'reload', 'home', 'companion', 'primaryExtensionPanel', 'userscripts', 'customExtensions'],
      rightItems: ['mute', 'alwaysOnTop', 'profile'],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })

    expect(res.visibleRightIds).toContain('mute')
    expect(res.minDragPx).toBe(28)
    expect(res.estimatedDragPx).toBeGreaterThanOrEqual(res.minDragPx)
    expect(res.overflowIds.length).toBeGreaterThan(0)
  })

  it('respects user ordering on narrow windows and upgrades profile pill even when moved to the left zone', () => {
    // Putting primaryExtensionPanel first in leftItems keeps it visible ahead of later left items on 320px
    const inner320 = estimateToolbarInnerWidth(320, { isMac: false, isMacWindowed: false })
    const customOrder = computeTopToolbarLayout({
      innerWidth: inner320,
      viewportWidth: 320,
      leftItems: [
        'primaryExtensionPanel',
        'companion',
        'home',
        'back',
        'reload',
        'userscripts',
        'customExtensions',
        'copyUrl',
      ],
      rightItems: ['mute', 'alwaysOnTop'],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })
    expect(customOrder.visibleLeftIds[0]).toBe('primaryExtensionPanel')
    expect(customOrder.visibleLeftIds).toContain('companion')
    expect(customOrder.overflowIds).toContain('copyUrl')

    // Moving profile to left zone still upgrades to full pill label on wide windows (>= 520px)
    const inner720 = estimateToolbarInnerWidth(720, { isMac: false, isMacWindowed: false })
    const leftProfileWide = computeTopToolbarLayout({
      innerWidth: inner720,
      viewportWidth: 720,
      leftItems: ['profile', 'back', 'reload'],
      rightItems: ['mute'],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })
    expect(leftProfileWide.visibleLeftIds).toContain('profile')
    expect(leftProfileWide.showProfilePillLabel).toBe(true)

    // Windows inner width estimate matches actual DOM chrome overhead (99px at 320px, 105px at >=420px):
    // 7 left icons fit on 320px (leaving 23px spacer + 4px flex gaps = 27px real blank drag area),
    // while an 8th icon overflows cleanly into `...`.
    expect(estimateToolbarInnerWidth(320, { isMac: false, isMacWindowed: false })).toBe(221)
    expect(estimateToolbarInnerWidth(420, { isMac: false, isMacWindowed: false })).toBe(315)
    const sevenLeftAt320 = computeTopToolbarLayout({
      innerWidth: estimateToolbarInnerWidth(320, { isMac: false, isMacWindowed: false }),
      viewportWidth: 320,
      leftItems: ['back', 'reload', 'home', 'companion', 'primaryExtensionPanel', 'topChromeDrawer', 'quickSites'],
      rightItems: [],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })
    expect(sevenLeftAt320.visibleLeftIds).toHaveLength(7)
    expect(sevenLeftAt320.overflowIds).toEqual([])
    expect(sevenLeftAt320.estimatedDragPx).toBe(23)

    const eightLeftAt320 = computeTopToolbarLayout({
      innerWidth: estimateToolbarInnerWidth(320, { isMac: false, isMacWindowed: false }),
      viewportWidth: 320,
      leftItems: [
        'back',
        'reload',
        'home',
        'companion',
        'primaryExtensionPanel',
        'topChromeDrawer',
        'quickSites',
        'copyUrl',
      ],
      rightItems: [],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })
    expect(eightLeftAt320.visibleLeftIds).toHaveLength(7)
    expect(eightLeftAt320.overflowIds).toEqual(['copyUrl'])
  })

  it('hides the profile color dot below 360px just like the classic narrow toolbar and restores it at 360px–519px', async () => {
    const inner320 = estimateToolbarInnerWidth(320, { isMac: false, isMacWindowed: false })
    const layout320 = computeTopToolbarLayout({
      innerWidth: inner320,
      viewportWidth: 320,
      leftItems: ['back', 'reload', 'home', 'companion'],
      rightItems: ['profile'],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })
    expect(layout320.visibleRightIds).not.toContain('profile')
    expect(layout320.overflowIds).toContain('profile')

    // Also hides profile below 360px even if moved to left zone
    const layout320LeftProfile = computeTopToolbarLayout({
      innerWidth: inner320,
      viewportWidth: 320,
      leftItems: ['back', 'reload', 'profile'],
      rightItems: [],
      showPanelButton: true,
      floatingBallCount: 0,
      wantsInlineAddressBar: false,
    })
    expect(layout320LeftProfile.visibleLeftIds).not.toContain('profile')
    expect(layout320LeftProfile.overflowIds).toContain('profile')

    // Component integration: 320px narrow window renders neither the profile dot nor a spurious More overflow dot
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({ ...store.appMeta, platform: 'win32' })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      topToolbar: createDefaultTopToolbarConfig(),
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })

    const previousInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 })
    try {
      const wrapper = mount(TopToolbar, { global: { plugins: [pinia] } })
      expect(wrapper.find('[data-testid="toolbar-profile-dot"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="toolbar-profile-pill"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="toolbar-more-overflow-dot"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="toolbar-more-btn"]').attributes('data-overflow-count')).toBe('0')

      // Widening to 400px (360px–519px) brings back the compact profile dot with `hidden min-[360px]:flex`
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 })
      window.dispatchEvent(new Event('resize'))
      await wrapper.vm.$nextTick()
      const dotBtn = wrapper.find('[data-testid="toolbar-profile-dot"]')
      expect(dotBtn.exists()).toBe(true)
      expect(dotBtn.classes()).toContain('hidden')
      expect(dotBtn.classes()).toContain('min-[360px]:flex')

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousInnerWidth })
    }
  })

  it('bounds companion window floating ball slots to >= 1 when balls exist so narrow companion windows stay draggable and reachable', () => {
    const tight = computeCompanionFloatingBallMaxSlots({
      innerWidth: 210,
      viewportWidth: 306,
      ballCount: 4,
      rightButtonCount: 3,
    })
    expect(tight).toBe(1)

    const empty = computeCompanionFloatingBallMaxSlots({
      innerWidth: 210,
      viewportWidth: 306,
      ballCount: 0,
      rightButtonCount: 3,
    })
    expect(empty).toBe(0)

    const wide = computeCompanionFloatingBallMaxSlots({
      innerWidth: 500,
      viewportWidth: 600,
      ballCount: 4,
      rightButtonCount: 2,
    })
    expect(wide).toBe(4)
  })
})

describe('TopToolbar, CompanionTitlebarApp & TopToolbarCurationSection UI integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders pinned Mute even when unmuted, enforces drag spacer on 420px crowded toolbar, and forwards overflowIds to More menu', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    let cfg = createDefaultTopToolbarConfig()
    cfg = setToolbarItemConfig(cfg, 'mute', { visibility: 'always' })
    cfg = setToolbarItemConfig(cfg, 'alwaysOnTop', { visibility: 'always' })
    cfg = setToolbarItemConfig(cfg, 'primaryExtensionPanel', { visibility: 'always' })
    cfg = setToolbarItemConfig(cfg, 'userscripts', { visibility: 'always' })
    cfg = setToolbarItemConfig(cfg, 'customExtensions', { visibility: 'always' })
    cfg = setToolbarItemConfig(cfg, 'immersive', { visibility: 'always' })

    store.appMeta = reactive({ ...store.appMeta, platform: 'win32' })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      tarouToolbarButtonEnabled: true,
      userscriptsToolbarButtonEnabled: true,
      customExtensionsToolbarButtonEnabled: true,
      topToolbar: cfg,
    })
    store.tarouStatus = reactive({ ...store.tarouStatus, loaded: true })
    store.userscriptStatus = reactive({ ...store.userscriptStatus, masterEnabled: true })
    store.customExtensionsStatus = reactive({ ...store.customExtensionsStatus, masterEnabled: true })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      isMuted: false,
      alwaysOnTop: false,
    })

    const popupToolbarMoreMenu = vi.fn(async () => {})
    const toggleMute = vi.fn(async () => ({ ...store.layout, isMuted: true }))
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    const previousInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 420 })
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { popupToolbarMoreMenu, toggleMute },
    })

    try {
      const wrapper = mount(TopToolbar, { global: { plugins: [pinia] } })

      const muteBtn = wrapper.find('[data-testid="toolbar-item-mute"]')
      expect(muteBtn.exists()).toBe(true)
      await muteBtn.trigger('click')
      expect(toggleMute).toHaveBeenCalledTimes(1)

      const dragSpacer = wrapper.get('[data-testid="toolbar-drag-spacer"]')
      const minW = Number.parseInt((dragSpacer.element as HTMLElement).style.minWidth, 10)
      expect(minW).toBeGreaterThanOrEqual(28)

      // Crowded 420px toolbar overflows excess buttons cleanly into More menu
      const moreBtn = wrapper.get('[data-testid="toolbar-more-btn"]')
      expect(Number(moreBtn.attributes('data-overflow-count'))).toBeGreaterThan(0)
      // When pinned alwaysOnTop is active and visible, neutral overflow dot still appears rather than being masked by a hidden blue dot
      store.layout.alwaysOnTop = true
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-more-overflow-dot"]').exists()).toBe(true)

      // When alwaysOnTop is hidden from the toolbar while active, blue indicator dot stays visible without `hidden`
      store.appSettings.topToolbar = setToolbarItemConfig(store.appSettings.topToolbar, 'alwaysOnTop', {
        visibility: 'hidden',
      })
      await wrapper.vm.$nextTick()
      const hiddenActiveBlueDot = moreBtn.find('span.bg-sky-500')
      expect(hiddenActiveBlueDot.exists()).toBe(true)
      expect(hiddenActiveBlueDot.classes()).not.toContain('hidden')

      await moreBtn.trigger('click')
      expect(popupToolbarMoreMenu).toHaveBeenCalledWith(
        expect.any(Number),
        expect.objectContaining({
          overflowIds: expect.arrayContaining(['customExtensions']),
        }),
      )

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousInnerWidth })
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('shows persistent Mute and Pin buttons in CompanionTitlebarApp when toolbarPrefs sets always', async () => {
    const sendAction = vi.fn()
    const initialState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'light',
      language: 'zh',
      title: '伴随窗',
      profileColor: '#38bdf8',
      isMuted: false,
      alwaysOnTop: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
      toolbarPrefs: {
        muteVisibility: 'always',
        alwaysOnTopVisibility: 'always',
      },
    }

    const previousApi = window.companionTitlebar
    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'win32',
        getState: vi.fn(async () => initialState),
        onState: vi.fn(() => () => {}),
        onMaxButtonState: vi.fn(() => () => {}),
        onFocusAddressBar: vi.fn(() => () => {}),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      const muteBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.mute')}"]`)
      expect(muteBtn.exists()).toBe(true)
      await muteBtn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleMute' })

      const pinBtn = wrapper.find(
        `button[title="${translate('zh', 'toolbar.pinWindowTip', {
          shortcut: getAlwaysOnTopShortcutLabel('win32'),
        })}"]`,
      )
      expect(pinBtn.exists()).toBe(true)
      await pinBtn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleAlwaysOnTop' })

      wrapper.unmount()

      // When muted while muteVisibility is hidden, the companion More button surfaces a blue active dot
      const hiddenActiveState: CompanionTitlebarState = {
        ...initialState,
        isMuted: true,
        toolbarPrefs: {
          muteVisibility: 'hidden',
          alwaysOnTopVisibility: 'hidden',
        },
      }
      ;(window.companionTitlebar as unknown as { getState: ReturnType<typeof vi.fn> }).getState =
        vi.fn(async () => hiddenActiveState)
      const hiddenWrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await hiddenWrapper.vm.$nextTick()
      expect(hiddenWrapper.find('[data-testid="companion-more-blue-dot"]').exists()).toBe(true)
      hiddenWrapper.unmount()
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
    }
  })

  it('lets users customize presets, 3-way modes, toggles, zone swaps, vertical reorder, and Escape close in TopToolbarEditorModal', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      topToolbar: createDefaultTopToolbarConfig(),
    })

    const setTopToolbarSpy = vi.spyOn(store, 'setTopToolbar').mockImplementation(async (next) => {
      store.appSettings.topToolbar = next
      return store.appSettings
    })
    const setAddressBarVisibleSpy = vi
      .spyOn(store, 'setAddressBarVisible')
      .mockImplementation(async (enabled) => {
        store.appSettings.addressBarVisible = enabled
        return store.appSettings
      })

    const wrapper = mount(TopToolbarEditorModal, { global: { plugins: [pinia] } })
    expect(wrapper.find('[data-testid="top-toolbar-editor-modal"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-toolbar-preview-drag-zone"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-toolbar-companion-sync-note"]').exists()).toBe(true)

    // Steady-state 480px (GBF medium) default preview shows profile color dot (not dimmed inactive mute/pin)
    expect(wrapper.find('[data-testid="top-toolbar-preview-profile-dot"]').exists()).toBe(true)
    const initialDragLabel = wrapper.get('[data-testid="top-toolbar-preview-drag-zone"]').text()
    const expectedDragPx = store.appMeta.platform === 'darwin' ? '180px' : '159px'
    expect(initialDragLabel).toContain(expectedDragPx)

    // Preview width switcher: 320px hides profile dot without false overflow; 640px (GBF large) shows profile pill
    const previewTabs = wrapper.get('[data-testid="top-toolbar-preview-width-tabs"]').findAll('button')
    expect(previewTabs).toHaveLength(3)
    await previewTabs[0]!.trigger('click') // 320px
    expect(wrapper.find('[data-testid="top-toolbar-preview-profile-dot"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="top-toolbar-preview-overflow-note"]').exists()).toBe(false)

    await previewTabs[2]!.trigger('click') // 640px (address bar off -> full profile pill)
    expect(wrapper.find('[data-testid="top-toolbar-preview-profile-pill"]').exists()).toBe(true)

    // Toggle synced Row-1 inline address bar on: 640px shows centered inline bar, 320px shows centered globe trigger
    await wrapper.get('[data-testid="top-toolbar-inline-address-toggle"]').trigger('click')
    expect(setAddressBarVisibleSpy).toHaveBeenCalledWith(true)
    expect(wrapper.find('[data-testid="top-toolbar-preview-inline-address"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-toolbar-preview-drag-zone-right"]').exists()).toBe(true)

    await previewTabs[0]!.trigger('click') // 320px
    expect(wrapper.find('[data-testid="top-toolbar-preview-address-trigger"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-toolbar-preview-drag-zone"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="top-toolbar-preview-drag-zone-right"]').exists()).toBe(true)

    await previewTabs[1]!.trigger('click') // back to 480px

    // Opens on Right zone by default: Mute is immediately visible with a 3-way segmented control
    const muteControl = wrapper.get('[data-testid="top-toolbar-mode-mute"]')
    const alwaysMuteBtn = muteControl
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'settings.window.topToolbarModeAlways'))
    expect(alwaysMuteBtn).toBeDefined()
    await alwaysMuteBtn!.trigger('click')
    expect(getToolbarItemVisibility(store.appSettings.topToolbar, 'mute')).toBe('always')

    // Toggle Immersive via UiToggleSwitch
    await wrapper.get('[data-testid="top-toolbar-toggle-immersive"]').trigger('click')
    expect(getToolbarItemVisibility(store.appSettings.topToolbar, 'immersive')).toBe('always')

    // Keyboard ArrowUp on Mute row reorders it upward in right zone
    const muteRow = wrapper.get('[data-testid="top-toolbar-row-mute"]')
    const rightBefore = store.appSettings.topToolbar.items
      .filter((i) => i.zone === 'right')
      .map((i) => i.id)
    const muteIdxBefore = rightBefore.indexOf('mute')
    await muteRow.trigger('keydown', { key: 'ArrowUp' })
    const rightAfter = store.appSettings.topToolbar.items
      .filter((i) => i.zone === 'right')
      .map((i) => i.id)
    expect(rightAfter.indexOf('mute')).toBe(muteIdxBefore - 1)

    // Swap Mute from right -> left zone
    await wrapper.get('[data-testid="top-toolbar-swap-mute"]').trigger('click')
    expect(store.appSettings.topToolbar.items.find((i) => i.id === 'mute')?.zone).toBe('left')

    // Switch to Left zone tab, toggle Home and Reload off, and test inactive host jump button
    const zoneTabBtns = wrapper.get('[data-testid="top-toolbar-zone-tabs"]').findAll('button')
    await zoneTabBtns[0]!.trigger('click')
    await wrapper.get('[data-testid="top-toolbar-toggle-home"]').trigger('click')
    expect(getToolbarItemVisibility(store.appSettings.topToolbar, 'home')).toBe('hidden')
    await wrapper.get('[data-testid="top-toolbar-toggle-reload"]').trigger('click')
    expect(getToolbarItemVisibility(store.appSettings.topToolbar, 'reload')).toBe('hidden')
    await wrapper.get('[data-testid="top-toolbar-host-jump-userscripts"]').trigger('click')
    expect(wrapper.emitted('navigate-host')).toEqual([['userscripts']])

    // Reset Default restores both topToolbar and addressBarVisible back to default (false)
    expect(setTopToolbarSpy).toHaveBeenCalled()
    await wrapper.get('[data-testid="top-toolbar-preset-default"]').trigger('click')
    expect(getToolbarItemVisibility(store.appSettings.topToolbar, 'mute')).toBe('when-active')
    expect(getToolbarItemVisibility(store.appSettings.topToolbar, 'reload')).toBe('always')
    expect(setAddressBarVisibleSpy).toHaveBeenLastCalledWith(false)
    expect(store.appSettings.addressBarVisible).toBe(false)

    // Pressing Escape emits close
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)

    wrapper.unmount()
  })

  it('auto-reads current mainToolbarPreviewWidth in TopToolbarEditorModal, deduplicates nearby presets, and updates reactively', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      topToolbar: createDefaultTopToolbarConfig(),
    })
    store.layout = reactive({
      ...store.layout,
      mainToolbarPreviewWidth: 432,
    })

    const wrapper = mount(TopToolbarEditorModal, { global: { plugins: [pinia] } })
    let tabs = wrapper.get('[data-testid="top-toolbar-preview-width-tabs"]').findAll('button')
    expect(tabs.map((b) => b.text().trim())).toEqual(['当前 432px', '320px', '480px', '640px'])
    expect(wrapper.text()).toContain('432px')

    // Resizing main window close to 480px (482px, within ±4px) deduplicates the 480px reference preset
    store.layout.mainToolbarPreviewWidth = 482
    await wrapper.vm.$nextTick()
    tabs = wrapper.get('[data-testid="top-toolbar-preview-width-tabs"]').findAll('button')
    expect(tabs.map((b) => b.text().trim())).toEqual(['当前 482px', '320px', '640px'])
    expect(wrapper.text()).toContain('482px')

    wrapper.unmount()
  })

  it('snapshots row bounds once on vertical drag start instead of measuring every row per pointermove', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      topToolbar: createDefaultTopToolbarConfig(),
    })
    vi.spyOn(store, 'setTopToolbar').mockImplementation(async (next) => {
      store.appSettings.topToolbar = next
      return store.appSettings
    })

    const wrapper = mount(TopToolbarEditorModal, { global: { plugins: [pinia] } })
    const rows = wrapper.findAll('[data-toolbar-row]')
    expect(rows.length).toBeGreaterThanOrEqual(3)

    const rectCalls = vi.fn()
    rows.forEach((row, index) => {
      vi.spyOn(row.element, 'getBoundingClientRect').mockImplementation(() => {
        rectCalls()
        return {
          x: 0,
          y: index * 48,
          top: index * 48,
          bottom: (index + 1) * 48,
          left: 0,
          right: 360,
          width: 360,
          height: 48,
          toJSON: () => ({}),
        } as DOMRect
      })
    })

    const rightBefore = store.appSettings.topToolbar.items
      .filter((i) => i.zone === 'right')
      .map((i) => i.id)
    const dragId = rightBefore[2]!
    const grip = wrapper.get(`[data-testid="top-toolbar-grip-${dragId}"]`)

    await grip.trigger('pointerdown', { button: 0, pointerId: 1, clientY: 120 })
    // Clicking the grip without dragging past the 4px threshold performs zero DOM measurement
    expect(rectCalls).not.toHaveBeenCalled()

    // Dispatch many pointermove events: row geometry is snapshotted once on drag activation only
    for (let y = 110; y >= 10; y -= 10) {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientY: y }))
    }
    expect(rectCalls).toHaveBeenCalledTimes(rows.length)

    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientY: 10 }))
    await wrapper.vm.$nextTick()

    const rightAfter = store.appSettings.topToolbar.items
      .filter((i) => i.zone === 'right')
      .map((i) => i.id)
    expect(rightAfter[0]).toBe(dragId)
    expect(rectCalls).toHaveBeenCalledTimes(rows.length)

    wrapper.unmount()
  })
})
