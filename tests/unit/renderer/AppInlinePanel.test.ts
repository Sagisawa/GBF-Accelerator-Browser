// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_DOCK_STATE,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
} from '@shared/types'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import App from '@renderer/App.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('App.vue inline vs detached tool panel mode', () => {
  const mountedWrappers: VueWrapper[] = []

  function mountApp(pinia: ReturnType<typeof createPinia>): VueWrapper {
    const wrapper = mount(App, {
      global: {
        plugins: [pinia],
        stubs: {
          ToolPanelWorkspace: true,
          OnboardingOverlay: true,
        },
      },
    })
    mountedWrappers.push(wrapper)
    return wrapper
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
  })

  it('mounts inline right pane and splitter only when toolPanelAttachment is inline and expanded, with Back button', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})

    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettingsLoaded = true
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      toolPanelAttachment: 'detached',
    })
    store.layout = reactive({
      ...store.layout,
      rightWidth: 420,
      rightCollapsed: false,
      activeTab: 'tarou',
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      isStarting: false,
      gameLoadError: null,
    })
    store.dockState = reactive({ ...DEFAULT_DOCK_STATE })

    const wrapper = mountApp(pinia)
    await flushPromises()

    // Detached mode: no inline <aside> in App.vue and Back button is present in TopToolbar
    expect(wrapper.find('aside').exists()).toBe(false)
    expect(wrapper.find(`button[title="${translate('zh', 'toolbar.back')}"]`).exists()).toBe(true)

    // Switch to inline mode: renders splitter + <aside> with configured rightWidth
    store.appSettings.toolPanelAttachment = 'inline'
    await flushPromises()
    const aside = wrapper.find('aside')
    expect(aside.exists()).toBe(true)
    expect(aside.attributes('style')).toContain('width: 420px')
    expect(wrapper.find('aside div[role="separator"]').exists()).toBe(true)
    expect(wrapper.find(`button[title="${translate('zh', 'toolbar.back')}"]`).exists()).toBe(true)

    // Collapsing inline panel hides <aside>
    store.layout.rightCollapsed = true
    await flushPromises()
    expect(wrapper.find('aside').exists()).toBe(false)
  })

  it('clamps tarouToast width and keeps top-3 offset in macOS windowed immersive mode while traffic lights are hidden', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'darwin',
    })
    store.appSettingsLoaded = true
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
    })
    store.layout = reactive({
      ...store.layout,
      isFullScreen: false,
      immersiveMode: true,
      immersiveToolbarRevealed: false,
      isStarting: false,
      gameLoadError: null,
    })
    store.tarouToast = {
      title: '沉浸模式',
      message: '按 ⌘⇧F 或移至顶端退出',
    }

    const wrapper = mountApp(pinia)
    await flushPromises()

    const toast = wrapper.find('main > div.liquid-glass')
    expect(toast.exists()).toBe(true)
    expect(toast.classes()).toContain('top-3')
    expect(toast.classes()).toContain('max-w-[calc(100%-24px)]')
    expect(toast.classes()).toContain('truncate')

    store.layout.immersiveToolbarRevealed = true
    await flushPromises()
    expect(wrapper.find('main > div.liquid-glass').classes()).toContain('top-3')
  })

  it('keeps zero left gutter and shrinks min-width below 320px on macOS when gameHoleWidth is zoomed below 320px (e.g. GREE 50% = 206px)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'darwin',
    })
    store.appSettingsLoaded = true
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      toolPanelAttachment: 'detached',
    })
    store.layout = reactive({
      ...store.layout,
      rightWidth: 400,
      rightCollapsed: false,
      gameHoleWidth: 206,
      isStarting: false,
      gameLoadError: null,
    })

    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(206)

    try {
      const wrapper = mountApp(pinia)
      await flushPromises()

      const main = wrapper.find('main')
      expect(main.classes()).toContain('min-w-0')
      expect(main.classes()).not.toContain('min-w-[320px]')

      // macOS overlay slot should have zero left gutter and a 206px transparent hole
      const holeChildren = wrapper.findAll('main > div')
      expect(holeChildren[0]?.classes()).toContain('bg-transparent')
      expect(holeChildren[0]?.attributes('style')).toContain('width: 206px')

      // Inline right panel max-width should clamp against 206px instead of 320px
      store.appSettings.toolPanelAttachment = 'inline'
      await flushPromises()
      const aside = wrapper.find('aside')
      expect(aside.attributes('style')).toContain('max-width: calc(100vw - 206px)')
    } finally {
      clientWidthSpy.mockRestore()
    }
  })

  it('hides TopToolbar and custom Windows caption buttons in win32 immersive mode and reveals them on hover or onboarding', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.appSettingsLoaded = true
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
    })
    store.layout = reactive({
      ...store.layout,
      immersiveMode: true,
      immersiveToolbarRevealed: false,
      isStarting: false,
      gameLoadError: null,
    })

    const wrapper = mountApp(pinia)
    await flushPromises()

    expect(wrapper.find('header').exists()).toBe(false)
    expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(false)

    store.layout.immersiveToolbarRevealed = true
    await flushPromises()
    expect(wrapper.find('header').exists()).toBe(true)
    expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(true)

    store.layout.immersiveToolbarRevealed = false
    store.appSettings.onboardingCompleted = false
    await flushPromises()
    expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(true)
  })
})
