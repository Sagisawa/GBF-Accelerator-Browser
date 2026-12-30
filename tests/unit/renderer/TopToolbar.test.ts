// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS, DEFAULT_DOCK_STATE, DEFAULT_PROFILE_COLOR, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME } from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import { translate } from '@shared/i18n'
import { getAlwaysOnTopShortcutLabel } from '@shared/platform'
import * as floatingBallGifPoster from '@renderer/lib/floatingBallGifPoster'
import ToolPanelApp from '@renderer/ToolPanelApp.vue'
import TopToolbar from '@renderer/views/TopToolbar.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('TopToolbar.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the Tarou WindowPanel button even on narrow main windows when Tarou is loaded and enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.tarouStatus = reactive({
      enabled: true,
      soundEnabled: false,
      loaded: true,
      sourceDir: 'D:\\Tarou',
      sourceSource: 'user-configured',
      extensionId: 'tarou-ext',
      name: 'Tarou',
      version: '1.0.0',
      sidePanelUrl: null,
      badgeText: '',
      error: null,
      capabilityGaps: [],
    })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      tarouToolbarButtonEnabled: true,
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      rightCollapsed: true,
    })
    store.dockState = reactive({ ...DEFAULT_DOCK_STATE })
    const openTarouViewSpy = vi.spyOn(store, 'openTarouView').mockResolvedValue()

    const wrapper = mount(TopToolbar, {
      global: { plugins: [pinia] },
    })

    const label = translate('zh', 'tabs.openWindowPanel')
    const btn = wrapper.find(`button[aria-label="${label}"]`)
    expect(btn.exists()).toBe(true)
    expect(btn.classes()).not.toContain('max-[340px]:hidden')

    await btn.trigger('click')
    expect(openTarouViewSpy).toHaveBeenCalledWith('WindowPanel')

    store.appSettings.tarouToolbarButtonEnabled = false
    await wrapper.vm.$nextTick()
    expect(wrapper.find(`button[aria-label="${label}"]`).exists()).toBe(false)
  })

  it('renders the Back button and calls window.gbfShell.goBack on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })

    const goBack = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { goBack },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const backBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.back')}"]`)
      expect(backBtn.exists()).toBe(true)

      await backBtn.trigger('click')
      expect(goBack).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('shows the userscripts button when masterEnabled and userscriptsToolbarButtonEnabled are true and opens menu on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      userscriptsToolbarButtonEnabled: true,
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })
    store.userscriptStatus = reactive({
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: [],
      error: null,
    })

    const popupToolbarUserscriptsMenu = vi.fn(async () => {})
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { popupToolbarUserscriptsMenu },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const label = translate('zh', 'toolbar.userscriptsMenuLabel')
      expect(wrapper.find(`button[aria-label="${label}"]`).exists()).toBe(false)

      store.userscriptStatus.masterEnabled = true
      await wrapper.vm.$nextTick()

      const btn = wrapper.find(`button[aria-label="${label}"]`)
      expect(btn.exists()).toBe(true)
      expect(btn.find('span').exists()).toBe(false)

      store.userscriptStatus.scripts = [
        {
          id: '0123456789abcdef',
          fileName: 'test.user.js',
          sourcePath: null,
          sourceUrl: null,
          enabled: true,
          meta: {
            name: 'BLHXFY',
            version: '1.0.0',
            description: 'Translate GBF',
            author: '',
            namespace: '',
            matches: [],
            includes: [],
            excludes: [],
            grants: [],
            connects: [],
            requires: [],
            runAt: 'document-end',
          },
          effectiveMatches: ['https://game.granbluefantasy.jp/*'],
          warnings: [],
          sizeBytes: 128,
          updatedAt: 1,
        },
      ]
      await wrapper.vm.$nextTick()
      const activeBtn = wrapper.find(`button[aria-label="${label}"]`)
      expect(activeBtn.find('span').exists()).toBe(false)
      expect(activeBtn.attributes('title')).toBe(
        translate('zh', 'toolbar.userscriptsMenuActiveTip', { count: 1 }),
      )

      await wrapper.find(`button[aria-label="${label}"]`).trigger('click')
      expect(popupToolbarUserscriptsMenu).toHaveBeenCalledTimes(1)

      store.appSettings.userscriptsToolbarButtonEnabled = false
      await wrapper.vm.$nextTick()
      expect(wrapper.find(`button[aria-label="${label}"]`).exists()).toBe(false)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('does not render overlapping tarouToast pills inside TopToolbar on macOS or Windows', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'darwin',
    })
    store.tarouToast = {
      title: '用户脚本',
      message: '已启用「测试脚本」，刷新游戏页后生效',
    }

    const wrapper = mount(TopToolbar, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).not.toContain('已启用「测试脚本」')

    store.appMeta.platform = 'win32'
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('已启用「测试脚本」')
  })

  it('shows custom extensions quick menu button when extensions are enabled and invokes menu IPC', async () => {
    const popupToolbarCustomExtensionsMenu = vi.fn()
    ;(window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell = {
      setEngineLogStreamActive: vi.fn(),
      popupToolbarCustomExtensionsMenu,
    }
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = {
      ...store.appSettings,
      customExtensionsToolbarButtonEnabled: true,
    }
    store.customExtensionsStatus = {
      masterEnabled: true,
      extensions: [
        {
          id: 'abcdef0123456789',
          extensionId: 'ext-demo-id',
          sourceDir: 'D:\\ext\\demo',
          enabled: true,
          loaded: true,
          manifest: {
            manifestVersion: 3,
            name: 'Demo Extension',
            version: '1.0.0',
            description: 'Demo description',
            permissions: ['storage'],
            hostPermissions: [],
            unsupportedPermissions: [],
            capabilityGaps: [],
            hasServiceWorker: true,
            hasContentScripts: false,
            actionPopupPath: 'popup.html',
            sidePanelPath: null,
            optionsPath: null,
            devtoolsPage: null,
          },
          warnings: [],
          iconDataUrl: null,
          badgeText: '',
          error: null,
          addedAt: 1,
          updatedAt: 1,
        },
      ],
      error: null,
    }

    const wrapper = mount(TopToolbar, {
      global: { plugins: [pinia] },
    })

    const btn = wrapper.find('button[aria-label="自定义扩展菜单"]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('title')).toContain('1')
    await btn.trigger('click')
    expect(popupToolbarCustomExtensionsMenu).toHaveBeenCalledTimes(1)

    store.appSettings.customExtensionsToolbarButtonEnabled = false
    await wrapper.vm.$nextTick()
    expect(wrapper.find('button[aria-label="自定义扩展菜单"]').exists()).toBe(false)
  })

  it('keeps normal left nav sizing and spacing even when all three optional buttons are visible', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      tarouToolbarButtonEnabled: true,
      userscriptsToolbarButtonEnabled: true,
      customExtensionsToolbarButtonEnabled: false,
    })
    store.tarouStatus = reactive({ ...store.tarouStatus, loaded: true })
    store.userscriptStatus = reactive({ ...store.userscriptStatus, masterEnabled: true })
    store.customExtensionsStatus = reactive({
      ...store.customExtensionsStatus,
      masterEnabled: true,
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })

    const wrapper = mount(TopToolbar, {
      global: { plugins: [pinia] },
    })

    const nav = wrapper.find('nav')
    const backBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.back')}"]`)

    expect(nav.classes()).toContain('gap-0.5')
    expect(nav.classes()).not.toContain('gap-0')
    expect(backBtn.classes()).toContain('w-5')
    expect(backBtn.classes()).toContain('min-[360px]:w-6')
    expect(backBtn.classes()).toContain('min-[420px]:w-7')
    expect(backBtn.classes()).toContain('min-[420px]:h-7')
    expect(backBtn.find('svg').classes()).toContain('w-3.5')

    store.appSettings.customExtensionsToolbarButtonEnabled = true
    await wrapper.vm.$nextTick()

    expect(nav.classes()).toContain('gap-0.5')
    expect(nav.classes()).not.toContain('gap-0')
    expect(nav.classes()).not.toContain('min-[420px]:gap-px')
    expect(backBtn.classes()).toContain('w-5')
    expect(backBtn.classes()).toContain('min-[360px]:w-6')
    expect(backBtn.classes()).toContain('min-[420px]:w-7')
    expect(backBtn.classes()).toContain('min-[420px]:h-7')
    expect(backBtn.classes()).not.toContain('w-[18px]')
    expect(backBtn.find('svg').classes()).toContain('w-3.5')
    expect(backBtn.find('svg').classes()).not.toContain('w-3')
  })

  it('hides desktop page-bar indicator dot on the more-tools button in GREE mobile mode while preserving it for web/steam and alwaysOnTop', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'darwin',
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      gameEntry: 'web',
      mobageBarVisible: true,
      gbfSubmenuVisible: false,
      alwaysOnTop: false,
    })

    const wrapper = mount(TopToolbar, {
      global: { plugins: [pinia] },
    })

    const moreBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.moreToolsTip')}"]`)
    expect(moreBtn.find('span.bg-sky-500').exists()).toBe(true)

    // Switch to GREE mobile mode: desktop page-bar flags should no longer show indicator dot
    store.layout.gameEntry = 'gree'
    await wrapper.vm.$nextTick()
    expect(moreBtn.find('span.bg-sky-500').exists()).toBe(false)

    // alwaysOnTop shows Pin button at >=320px and keeps indicator dot as <320px fallback
    const toggleAlwaysOnTopSpy = vi.spyOn(store, 'toggleAlwaysOnTop').mockResolvedValue()
    store.layout.alwaysOnTop = true
    await wrapper.vm.$nextTick()
    const pinBtn = wrapper.find(
      `button[title="${translate('zh', 'toolbar.alwaysOnTopTip', {
        shortcut: getAlwaysOnTopShortcutLabel(store.appMeta.platform),
      })}"]`,
    )
    expect(pinBtn.exists()).toBe(true)
    expect(pinBtn.classes()).toContain('min-[320px]:flex')
    expect(pinBtn.classes()).not.toContain('min-[420px]:flex')
    await pinBtn.trigger('click')
    expect(toggleAlwaysOnTopSpy).toHaveBeenCalledTimes(1)
    const alwaysOnTopDot = moreBtn.find('span.bg-sky-500')
    expect(alwaysOnTopDot.exists()).toBe(true)
    expect(alwaysOnTopDot.classes()).toContain('min-[320px]:hidden')

    const header = wrapper.find('header')
    expect(header.classes()).toContain('min-[291px]:gap-0.5')
    expect(header.classes()).toContain('min-[420px]:gap-1')

    // Switching back to steam restores indicator dot even without alwaysOnTop
    store.layout.alwaysOnTop = false
    store.layout.gameEntry = 'steam'
    await wrapper.vm.$nextTick()
    expect(moreBtn.find('span.bg-sky-500').exists()).toBe(true)
  })

  it('renders download pill in TopToolbar with narrow-window dot fallback and also renders visibly in ToolPanelApp', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})

    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      gameEntry: 'gree',
      alwaysOnTop: false,
    })
    store.downloads = reactive([
      {
        id: 'dl-1',
        filename: 'Tarou-Extension-4.0.9.zip',
        url: 'https://example.com/tarou.zip',
        savePath: 'C:\\Downloads\\Tarou-Extension-4.0.9.zip',
        receivedBytes: 512,
        totalBytes: 1024,
        percent: 50,
        speedBytesPerSec: 128,
        state: 'progressing',
        startedAt: 1,
        updatedAt: 2,
      },
    ])

    const popupDownloadsMenu = vi.fn(async () => {})
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { popupDownloadsMenu },
    })

    try {
      const toolbarWrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const expectedTip = translate('zh', 'toolbar.downloadProgressTip', {
        name: 'Tarou-Extension-4.0.9.zip',
        progress: '50% (512 B / 1.0 KB) · 128 B/s',
      })
      const toolbarPill = toolbarWrapper.find(`button[aria-label="${expectedTip}"]`)
      expect(toolbarPill.exists()).toBe(true)
      expect(toolbarPill.classes()).toContain('max-[380px]:hidden')
      expect(toolbarPill.text()).toContain('50%')
      expect(toolbarPill.find('span.hidden').classes()).toContain('min-[440px]:inline')

      // Narrow-window indicator dot appears on More button for hidden download pill
      const moreBtn = toolbarWrapper.find(`button[title="${translate('zh', 'toolbar.moreToolsTip')}"]`)
      const dot = moreBtn.find('span.bg-sky-500')
      expect(dot.exists()).toBe(true)
      expect(dot.classes()).toContain('min-[381px]:hidden')

      // Even when alwaysOnTop is also active, hidden download pill keeps the <381px dot breakpoint
      store.layout.alwaysOnTop = true
      await toolbarWrapper.vm.$nextTick()
      expect(moreBtn.find('span.bg-sky-500').classes()).toContain('min-[381px]:hidden')

      // Detached ToolPanelApp renders DownloadPill visibly without max-[380px]:hidden
      const panelWrapper = mount(ToolPanelApp, {
        global: {
          plugins: [pinia],
          stubs: { ToolPanelWorkspace: true },
        },
      })
      const panelPill = panelWrapper.find(`button[aria-label="${expectedTip}"]`)
      expect(panelPill.exists()).toBe(true)
      expect(panelPill.classes()).not.toContain('max-[380px]:hidden')
      expect(panelPill.text()).toContain('50%')

      await panelPill.trigger('click')
      expect(popupDownloadsMenu).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('renders custom Windows caption buttons on win32 (hidden on darwin) and calls window control APIs', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      isMaximized: false,
    })

    const minimizeWindow = vi.fn()
    const toggleMaximizeWindow = vi.fn()
    const closeWindow = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { minimizeWindow, toggleMaximizeWindow, closeWindow },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const controls = wrapper.find('[data-testid="window-controls"]')
      expect(controls.exists()).toBe(true)

      const minBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowMinimize')}"]`)
      const maxBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowMaximize')}"]`)
      const closeBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowClose')}"]`)
      expect(minBtn.exists()).toBe(true)
      expect(maxBtn.exists()).toBe(true)
      expect(closeBtn.exists()).toBe(true)

      await minBtn.trigger('click')
      await maxBtn.trigger('click')
      await closeBtn.trigger('click')
      expect(minimizeWindow).toHaveBeenCalledTimes(1)
      expect(toggleMaximizeWindow).toHaveBeenCalledTimes(1)
      expect(closeWindow).toHaveBeenCalledTimes(1)

      // Toggles tooltip to Restore when maximized
      store.layout.isMaximized = true
      await wrapper.vm.$nextTick()
      expect(
        controls.find(`button[title="${translate('zh', 'toolbar.windowRestore')}"]`).exists(),
      ).toBe(true)

      // Hidden on macOS
      store.appMeta.platform = 'darwin'
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(false)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('opens companion window on left-click and pops companion menu on right-click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const openCompanionUrlSpy = vi.spyOn(store, 'openCompanionUrl').mockResolvedValue()
    const popupToolbarCompanionMenu = vi.fn(async () => {})
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { popupToolbarCompanionMenu },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const companionBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.companion')}"]`)
      expect(companionBtn.exists()).toBe(true)

      await companionBtn.trigger('click')
      expect(openCompanionUrlSpy).toHaveBeenCalledTimes(1)

      await companionBtn.trigger('contextmenu')
      expect(popupToolbarCompanionMenu).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('applies native Windows Maximize hover/active classes from onWindowMaxButtonState and unsubscribes on unmount', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      isMaximized: false,
    })

    let stateListener: ((state: { hovered: boolean; active: boolean }) => void) | null = null
    const unsubscribe = vi.fn()
    const onWindowMaxButtonState = vi.fn((cb: (state: { hovered: boolean; active: boolean }) => void) => {
      stateListener = cb
      return unsubscribe
    })
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { onWindowMaxButtonState },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      expect(onWindowMaxButtonState).toHaveBeenCalledTimes(1)
      expect(stateListener).not.toBeNull()

      const maxBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.windowMaximize')}"]`)
      expect(maxBtn.classes()).toContain('text-label-secondary')

      stateListener!({ hovered: true, active: false })
      await wrapper.vm.$nextTick()
      expect(maxBtn.classes()).toContain('text-label-primary')
      expect(maxBtn.classes()).toContain('bg-black/[0.06]')

      stateListener!({ hovered: true, active: true })
      await wrapper.vm.$nextTick()
      expect(maxBtn.classes()).toContain('bg-black/[0.11]')

      stateListener!({ hovered: false, active: false })
      await wrapper.vm.$nextTick()
      expect(maxBtn.classes()).toContain('text-label-secondary')

      wrapper.unmount()
      expect(unsubscribe).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('renders Minimize and Close caption buttons on detached ToolPanelApp on win32 and invokes IPCs', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })

    const minimizeToolPanel = vi.fn()
    const closeToolPanel = vi.fn(async () => store.layout)
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { minimizeToolPanel, closeToolPanel },
    })

    try {
      const wrapper = mount(ToolPanelApp, {
        global: {
          plugins: [pinia],
          stubs: { ToolPanelWorkspace: true },
        },
      })

      const controls = wrapper.find('[data-testid="window-controls"]')
      expect(controls.exists()).toBe(true)

      const minBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowMinimize')}"]`)
      const maxBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowMaximize')}"]`)
      const closeBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowClose')}"]`)
      expect(minBtn.exists()).toBe(true)
      expect(maxBtn.exists()).toBe(false)
      expect(closeBtn.exists()).toBe(true)

      await minBtn.trigger('click')
      await closeBtn.trigger('click')
      expect(minimizeToolPanel).toHaveBeenCalledTimes(1)
      expect(closeToolPanel).toHaveBeenCalledTimes(1)

      store.appMeta.platform = 'darwin'
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(false)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('supports optional persistent address bar, temporary Alt+D expansion, Alt+Enter companion open, and Escape cancel', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
    })

    let focusAddressBarListener: (() => void) | null = null
    const navigate = vi.fn()
    const focusGameView = vi.fn()
    const setAddressBarFocused = vi.fn()
    const openCompanionUrlSpy = vi.spyOn(store, 'openCompanionUrl').mockResolvedValue()
    const onFocusAddressBar = vi.fn((cb: () => void) => {
      focusAddressBarListener = cb
      return () => {
        focusAddressBarListener = null
      }
    })

    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    const popupQuickSitesMenu = vi.fn(async () => {})
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { navigate, focusGameView, setAddressBarFocused, onFocusAddressBar, popupQuickSitesMenu },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      // Default off: address bar not rendered until toggled or triggered
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)
      expect(focusAddressBarListener).not.toBeNull()

      // Temporary expand via Alt+D / menu signal hides underlying nav/right controls and exposes Quick Sites trigger (clicking it collapses overlay)
      focusAddressBarListener!()
      await wrapper.vm.$nextTick()
      expect(wrapper.get('nav').classes()).toContain('invisible')
      await wrapper.get('[data-testid="toolbar-address-quick-sites"]').trigger('click')
      expect(popupQuickSitesMenu).toHaveBeenCalledTimes(1)
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)
      popupQuickSitesMenu.mockClear()
      focusAddressBarListener!()
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="toolbar-address-open-companion"]').attributes('title')).toBe(
        translate('zh', 'toolbar.addressBarOpenCompanionTip', { shortcut: 'Alt+Enter' }),
      )
      store.appMeta.platform = 'darwin'
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="toolbar-address-open-companion"]').attributes('title')).toBe(
        translate('zh', 'toolbar.addressBarOpenCompanionTip', { shortcut: 'Option+Enter' }),
      )
      store.appMeta.platform = 'win32'
      await wrapper.vm.$nextTick()
      const overlayInput = wrapper.get('[data-testid="toolbar-address-input"]')
      expect((overlayInput.element as HTMLInputElement).value).toBe(
        'https://game.granbluefantasy.jp/#mypage',
      )

      // Blocked protocol shows error and does not navigate
      await overlayInput.setValue('javascript:alert(1)')
      await overlayInput.trigger('keydown', { key: 'Enter' })
      expect(navigate).not.toHaveBeenCalled()
      expect(overlayInput.attributes('aria-invalid')).toBe('true')

      // Escape cancels and refocuses game view
      await overlayInput.trigger('keydown', { key: 'Escape' })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)
      expect(wrapper.get('nav').classes()).not.toContain('invisible')
      expect(focusGameView).toHaveBeenCalledTimes(1)

      // Alt+Enter opens resolved URL in companion window
      focusAddressBarListener!()
      await wrapper.vm.$nextTick()
      const overlayInput2 = wrapper.get('[data-testid="toolbar-address-input"]')
      await overlayInput2.setValue('gbf.wiki/Main_Page')
      await overlayInput2.trigger('keydown', { key: 'Enter', altKey: true })
      await wrapper.vm.$nextTick()
      expect(openCompanionUrlSpy).toHaveBeenCalledWith({ url: 'https://gbf.wiki/Main_Page' })
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)

      // Persistent inline mode renders compact display, blurs & resets on Alt+Enter, and navigates on Enter
      store.appSettings.addressBarVisible = true
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-testid="toolbar-address-trigger"]').trigger('contextmenu')
      expect(popupQuickSitesMenu).toHaveBeenCalledTimes(1)
      popupQuickSitesMenu.mockClear()
      await wrapper.get('[data-testid="toolbar-address-quick-sites"]').trigger('click')
      expect(popupQuickSitesMenu).toHaveBeenCalledTimes(1)
      const inlineInput = wrapper.get('[data-testid="toolbar-address-input"]')
      expect((inlineInput.element as HTMLInputElement).value).toBe('game.granbluefantasy.jp/#mypage')

      await inlineInput.trigger('focus')
      await inlineInput.setValue('gbf.wiki/Main_Page')
      setAddressBarFocused.mockClear()
      await inlineInput.trigger('keydown', { key: 'Enter', altKey: true })
      await wrapper.vm.$nextTick()
      expect(openCompanionUrlSpy).toHaveBeenLastCalledWith({ url: 'https://gbf.wiki/Main_Page' })
      expect(setAddressBarFocused).toHaveBeenCalledWith(false)
      expect((inlineInput.element as HTMLInputElement).value).toBe('game.granbluefantasy.jp/#mypage')

      await inlineInput.trigger('focus')
      await inlineInput.setValue('#quest/assist')
      await inlineInput.trigger('keydown', { key: 'Enter' })
      expect(navigate).toHaveBeenCalledWith('https://game.granbluefantasy.jp/#quest/assist')
      expect(focusGameView).toHaveBeenCalled()

      // Plain Enter on a GBF host URL also navigates the main window without opening companion
      openCompanionUrlSpy.mockClear()
      navigate.mockClear()
      focusGameView.mockClear()
      await inlineInput.trigger('focus')
      await inlineInput.setValue('https://game.granbluefantasy.jp/#mypage')
      await inlineInput.trigger('keydown', { key: 'Enter' })
      expect(navigate).toHaveBeenCalledWith('https://game.granbluefantasy.jp/#mypage')
      expect(focusGameView).toHaveBeenCalledTimes(1)
      expect(openCompanionUrlSpy).not.toHaveBeenCalled()

      // Plain Enter on external URLs or search queries routes directly to a companion window without disturbing main view
      openCompanionUrlSpy.mockClear()
      navigate.mockClear()
      focusGameView.mockClear()
      await inlineInput.trigger('focus')
      await inlineInput.setValue('bbs.nga.cn/thread.php')
      await inlineInput.trigger('keydown', { key: 'Enter' })
      expect(openCompanionUrlSpy).toHaveBeenCalledWith({ url: 'https://bbs.nga.cn/thread.php' })
      expect(navigate).not.toHaveBeenCalled()
      expect(focusGameView).not.toHaveBeenCalled()

      openCompanionUrlSpy.mockClear()
      await inlineInput.trigger('focus')
      await inlineInput.setValue('暗方阵')
      await inlineInput.trigger('keydown', { key: 'Enter' })
      expect(openCompanionUrlSpy).toHaveBeenCalledWith({
        url: 'https://www.google.com/search?q=%E6%9A%97%E6%96%B9%E9%98%B5',
      })
      expect(navigate).not.toHaveBeenCalled()
      expect(focusGameView).not.toHaveBeenCalled()

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('ignores Enter/Escape during IME composition and preserves caret placement after keyboard focus', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
    })

    let focusAddressBarListener: (() => void) | null = null
    const navigate = vi.fn()
    const focusGameView = vi.fn()
    const setAddressBarFocused = vi.fn()
    const openCompanionUrlSpy = vi.spyOn(store, 'openCompanionUrl').mockResolvedValue()
    const onFocusAddressBar = vi.fn((cb: () => void) => {
      focusAddressBarListener = cb
      return () => {
        focusAddressBarListener = null
      }
    })

    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    const popupQuickSitesMenu = vi.fn(async () => {})
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { navigate, focusGameView, setAddressBarFocused, onFocusAddressBar, popupQuickSitesMenu },
    })

    const selectSpy = vi.spyOn(HTMLInputElement.prototype, 'select').mockImplementation(() => {})

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      // IME composition Enter/Escape must not submit or dismiss overlay
      focusAddressBarListener!()
      await wrapper.vm.$nextTick()
      const overlayInput = wrapper.get('[data-testid="toolbar-address-input"]')
      await overlayInput.setValue('暗方阵')
      await overlayInput.trigger('keydown', { key: 'Enter', isComposing: true })
      await overlayInput.trigger('keydown', { key: 'Enter', keyCode: 229 })
      await overlayInput.trigger('keydown', { key: 'Escape', isComposing: true })
      expect(openCompanionUrlSpy).not.toHaveBeenCalled()
      expect(navigate).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(true)

      await overlayInput.trigger('keydown', { key: 'Enter' })
      expect(openCompanionUrlSpy).toHaveBeenCalledWith({
        url: 'https://www.google.com/search?q=%E6%9A%97%E6%96%B9%E9%98%B5',
      })

      // Keyboard focus should not re-trigger select-all on subsequent single click
      store.appSettings.addressBarVisible = true
      await wrapper.vm.$nextTick()
      const inlineInput = wrapper.get('[data-testid="toolbar-address-input"]')
      selectSpy.mockClear()

      focusAddressBarListener!()
      await wrapper.vm.$nextTick()
      expect(selectSpy).toHaveBeenCalledTimes(1)

      selectSpy.mockClear()
      await inlineInput.trigger('mousedown')
      await inlineInput.trigger('mouseup')
      expect(selectSpy).not.toHaveBeenCalled()

      // Clicking unfocused input with the mouse still selects all on mouseup
      await inlineInput.trigger('blur')
      selectSpy.mockClear()
      await inlineInput.trigger('mousedown')
      await inlineInput.trigger('focus')
      await wrapper.vm.$nextTick()
      await inlineInput.trigger('mouseup')
      expect(selectSpy).toHaveBeenCalledTimes(2)

      wrapper.unmount()
    } finally {
      selectSpy.mockRestore()
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('renders a narrow-window profile color-dot button (360px–519px) that opens the profile menu', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout = reactive({
      ...store.layout,
      profileId: 'alt-1',
      profileName: '小号A',
      profileColor: '#f472b6',
    })

    const popupToolbarProfileMenu = vi.fn(async () => {})
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { popupToolbarProfileMenu },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const dotBtn = wrapper.get('[data-testid="toolbar-profile-dot"]')
      expect(dotBtn.classes()).toContain('min-[360px]:flex')
      expect(dotBtn.classes()).toContain('min-[520px]:hidden')
      expect(dotBtn.attributes('title')).toBe(
        translate('zh', 'toolbar.profileTitle', { name: '小号A' }),
      )
      expect((dotBtn.find('span').element as HTMLElement).style.backgroundColor).toBe(
        '#f472b6',
      )

      await dotBtn.trigger('click')
      expect(popupToolbarProfileMenu).toHaveBeenCalledTimes(1)

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('keeps center spacer clean when address bar is hidden, suppresses duplicate Row 1 address bar at Tier >= 1, and fuses bottom border', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      addressBarVisible: false,
    })
    store.layout = reactive({
      ...store.layout,
      gameEntry: 'web',
      gameZoomFactor: 1,
      topChromeTier: 0,
    })

    let focusAddressBarListener: (() => void) | null = null
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        onFocusAddressBar: (cb: () => void) => {
          focusAddressBarListener = cb
          return () => {
            focusAddressBarListener = null
          }
        },
      },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      expect(wrapper.find('[data-testid="toolbar-center-title"]').exists()).toBe(false)
      expect(wrapper.get('header').classes()).not.toContain('!border-b-0')

      // Even when addressBarVisible is true, Tier 1 suppresses Row 1 address bar and emits focus-row-address-bar
      store.appSettings.addressBarVisible = true
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(true)

      store.layout.gameEntry = 'gree'
      store.layout.gameZoomFactor = 1.2
      store.layout.topChromeTier = 1
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="toolbar-center-title"]').exists()).toBe(false)
      expect(wrapper.get('header').classes()).toContain('!border-b-0')

      focusAddressBarListener!()
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('focus-row-address-bar')).toHaveLength(1)
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)

      // When bookmarks-first is active at Tier 1, address row is NOT shown yet so Row 1 address bar stays available
      store.layout.topChromeOrder = 'bookmarks-first'
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(true)

      store.layout.topChromeTier = 2
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('renders pinned toolbar floating balls with short-click jump, long-press save without stray release navigation, context menu, and overflow menu', async () => {
    vi.useFakeTimers()
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })
    store.floatingBallState = reactive({
      enabled: true,
      reloadOnSameUrl: false,
      balls: [
        {
          id: 'ball-1',
          name: '古战场',
          enabled: true,
          displayMode: 'overlay',
          color: '#38bdf8',
          opacity: 0.78,
          keymap: 'Alt+1',
          savedUrl: 'https://game.granbluefantasy.jp/#quest/supporter/1/1',
          savedAt: 1000,
          position: { xRatio: 0.96, yRatio: 0.72 },
        },
        {
          id: 'ball-2',
          name: '沙盒',
          enabled: true,
          displayMode: 'overlay',
          color: '#34d399',
          opacity: 0.78,
          keymap: '',
          savedUrl: null,
          savedAt: null,
          position: { xRatio: 0.96, yRatio: 0.58 },
        },
        {
          id: 'ball-3',
          name: '共斗',
          enabled: true,
          displayMode: 'overlay',
          color: '#fbbf24',
          opacity: 0.78,
          keymap: '',
          savedUrl: null,
          savedAt: null,
          position: { xRatio: 0.96, yRatio: 0.44 },
        },
      ],
    })

    const navigateFloatingBall = vi.fn(async () => ({ ok: true, navigated: true }))
    const saveCurrentFloatingBallUrl = vi.fn(async () => ({
      ok: true,
      state: store.floatingBallState,
    }))
    const popupFloatingBallToolbarContextMenu = vi.fn(async () => {})
    const popupFloatingBallToolbarOverflowMenu = vi.fn(async () => {})
    const focusGameView = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    const previousInnerWidth = window.innerWidth
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        navigateFloatingBall,
        saveCurrentFloatingBallUrl,
        popupFloatingBallToolbarContextMenu,
        popupFloatingBallToolbarOverflowMenu,
        focusGameView,
      },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      // When all balls are in overlay mode, toolbar strip stays hidden
      expect(wrapper.find('[data-testid="toolbar-floating-ball-strip"]').exists()).toBe(false)

      // Pinning ball-1 renders only ball-1 in the toolbar (ball-2 & ball-3 stay floating)
      store.floatingBallState.balls[0].displayMode = 'toolbar'
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-strip"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-1"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-2"]').exists()).toBe(false)

      // Pinning ball-2 & ball-3 as well brings all 3 into the toolbar strip
      store.floatingBallState.balls[1].displayMode = 'toolbar'
      store.floatingBallState.balls[2].displayMode = 'toolbar'
      await wrapper.vm.$nextTick()

      const ball1Btn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-1"]')
      expect(ball1Btn.attributes('data-saved')).toBe('true')
      expect(ball1Btn.attributes('title')).toContain('古战场')
      expect(ball1Btn.attributes('title')).toContain('Alt+1')

      // Short press (pointerdown -> pointerup -> click) navigates exactly once
      ball1Btn.element.dispatchEvent(
        new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 20, clientY: 16 }),
      )
      vi.advanceTimersByTime(120)
      ball1Btn.element.dispatchEvent(
        new PointerEvent('pointerup', { button: 0, pointerId: 1, clientX: 20, clientY: 16 }),
      )
      await ball1Btn.trigger('click')
      await Promise.resolve()
      expect(navigateFloatingBall).toHaveBeenCalledTimes(1)
      expect(navigateFloatingBall).toHaveBeenCalledWith('ball-1')
      expect(focusGameView).toHaveBeenCalledTimes(1)
      expect(saveCurrentFloatingBallUrl).not.toHaveBeenCalled()
      vi.advanceTimersByTime(10)

      // Long press (>= 550ms) saves current page, returns focus to game view, and releasing 350ms later + browser click must NOT navigate
      navigateFloatingBall.mockClear()
      ball1Btn.element.dispatchEvent(
        new PointerEvent('pointerdown', { button: 0, pointerId: 2, clientX: 20, clientY: 16 }),
      )
      vi.advanceTimersByTime(560)
      await Promise.resolve()
      expect(saveCurrentFloatingBallUrl).toHaveBeenCalledTimes(1)
      expect(saveCurrentFloatingBallUrl).toHaveBeenCalledWith('ball-1')
      expect(focusGameView).toHaveBeenCalledTimes(2)

      vi.advanceTimersByTime(350)
      window.dispatchEvent(
        new PointerEvent('pointerup', { button: 0, pointerId: 2, clientX: 20, clientY: 16 }),
      )
      await ball1Btn.trigger('click')
      await Promise.resolve()
      expect(navigateFloatingBall).not.toHaveBeenCalled()

      // Cancels pending long-press if the pressed ball leaves the toolbar mid-press
      saveCurrentFloatingBallUrl.mockClear()
      const ball2Btn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-2"]')
      ball2Btn.element.dispatchEvent(
        new PointerEvent('pointerdown', { button: 0, pointerId: 3, clientX: 48, clientY: 16 }),
      )
      vi.advanceTimersByTime(200)
      store.floatingBallState.balls[1].displayMode = 'overlay'
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(450)
      expect(saveCurrentFloatingBallUrl).not.toHaveBeenCalled()
      store.floatingBallState.balls[1].displayMode = 'toolbar'
      await wrapper.vm.$nextTick()

      // Right-click opens toolbar context menu
      await ball1Btn.trigger('contextmenu', { clientX: 64 })
      expect(popupFloatingBallToolbarContextMenu).toHaveBeenCalledWith('ball-1', 64)

      // Narrow viewport collapses 3 balls into 1 direct + icon overflow button (never wastes a slot on a 1-item overflow)
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 })
      window.dispatchEvent(new Event('resize'))
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-1"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-2"]').exists()).toBe(false)
      const overflowBtn = wrapper.get('[data-testid="toolbar-floating-ball-overflow"]')
      expect(overflowBtn.attributes('data-overflow-count')).toBe('2')
      expect(overflowBtn.text()).toBe('')
      await overflowBtn.trigger('click')
      expect(popupFloatingBallToolbarOverflowMenu).toHaveBeenCalledWith(
        ['ball-2', 'ball-3'],
        expect.any(Number),
      )

      // When only 2 balls exist on a narrow viewport, both render directly with no overflow trigger
      store.floatingBallState.balls = store.floatingBallState.balls.slice(0, 2)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-1"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-2"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toolbar-floating-ball-overflow"]').exists()).toBe(false)

      wrapper.unmount()
    } finally {
      vi.useRealTimers()
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: previousInnerWidth,
      })
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('renders default, custom vector icon, custom image, and custom short-text badges for toolbar-pinned floating balls', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    const imgUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    store.floatingBallState = reactive({
      enabled: true,
      reloadOnSameUrl: false,
      balls: [
        {
          id: 'ball-default',
          name: '默认',
          enabled: true,
          displayMode: 'toolbar',
          color: '#38bdf8',
          opacity: 0.78,
          keymap: '',
          savedUrl: 'https://game.granbluefantasy.jp/#mypage',
          savedAt: 1000,
          position: { xRatio: 0.96, yRatio: 0.72 },
        },
        {
          id: 'ball-icon',
          name: '火团',
          enabled: true,
          displayMode: 'toolbar',
          color: '#fb7185',
          opacity: 0.78,
          icon: 'flame',
          keymap: '',
          savedUrl: 'https://game.granbluefantasy.jp/#quest/assist',
          savedAt: 1000,
          position: { xRatio: 0.96, yRatio: 0.58 },
        },
        {
          id: 'ball-image',
          name: '贴图',
          enabled: true,
          displayMode: 'toolbar',
          color: '#a78bfa',
          opacity: 0.78,
          iconImage: imgUrl,
          keymap: '',
          savedUrl: 'https://game.granbluefantasy.jp/#quest',
          savedAt: 1000,
          position: { xRatio: 0.96, yRatio: 0.5 },
        },
        {
          id: 'ball-text',
          name: 'FA',
          enabled: true,
          displayMode: 'toolbar',
          color: '#34d399',
          opacity: 0.78,
          iconText: 'FA',
          keymap: '',
          savedUrl: null,
          savedAt: null,
          position: { xRatio: 0.96, yRatio: 0.44 },
        },
      ],
    })

    const wrapper = mount(TopToolbar, { global: { plugins: [pinia] } })

    const defaultBtn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-default"]')
    expect(defaultBtn.attributes('data-icon-kind')).toBe('default')
    expect(defaultBtn.find('[data-testid="toolbar-floating-ball-custom-icon"]').exists()).toBe(false)

    const iconBtn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-icon"]')
    expect(iconBtn.attributes('data-icon-kind')).toBe('flame')
    expect(iconBtn.find('[data-testid="toolbar-floating-ball-custom-icon"]').exists()).toBe(true)

    const imageBtn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-image"]')
    expect(imageBtn.attributes('data-icon-kind')).toBe('image')
    const imageSlot = imageBtn.get('[data-testid="toolbar-floating-ball-custom-image"]')
    expect(imageSlot.classes()).not.toContain('border')
    expect(imageSlot.get('img').attributes('src')).toBe(imgUrl)

    const textBtn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-text"]')
    expect(textBtn.attributes('data-icon-kind')).toBe('text')
    expect(textBtn.attributes('data-saved')).toBe('false')
    expect(textBtn.get('[data-testid="toolbar-floating-ball-custom-text"]').text()).toBe('FA')

    wrapper.unmount()
  })

  it('freezes animated GIF toolbar floating balls to a static PNG first-frame poster', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })

    const gifUrl =
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    const posterPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='

    floatingBallGifPoster.clearGifFirstFrameCache()
    const posterSpy = vi
      .spyOn(floatingBallGifPoster, 'extractGifFirstFrameDataUrl')
      .mockResolvedValueOnce(posterPng)

    store.floatingBallState = reactive({
      enabled: true,
      reloadOnSameUrl: false,
      balls: [
        {
          id: 'ball-gif',
          name: '动图',
          enabled: true,
          displayMode: 'toolbar',
          color: '#38bdf8',
          opacity: 0.78,
          iconImage: gifUrl,
          keymap: '',
          savedUrl: 'https://game.granbluefantasy.jp/#quest',
          savedAt: 1000,
          position: { xRatio: 0.96, yRatio: 0.5 },
        },
      ],
    })

    const wrapper = mount(TopToolbar, { global: { plugins: [pinia] } })
    try {
      await flushPromises()
      await wrapper.vm.$nextTick()

      expect(posterSpy).toHaveBeenCalledWith(gifUrl)
      const gifImg = wrapper.get(
        '[data-testid="toolbar-floating-ball-btn-ball-gif"] [data-testid="toolbar-floating-ball-custom-image"] img',
      )
      expect(gifImg.attributes('src')).toBe(posterPng)
      expect(gifImg.attributes('data-animated-poster')).toBe('true')
    } finally {
      posterSpy.mockRestore()
      floatingBallGifPoster.clearGifFirstFrameCache()
      wrapper.unmount()
    }
  })
})
