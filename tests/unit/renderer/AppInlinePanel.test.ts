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
import ToolPanelApp from '@renderer/ToolPanelApp.vue'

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
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
  })

  it('mounts inline right pane and splitter only on darwin in App.vue, while win32 reserves spacer only', async () => {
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

    // Switch to inline mode on win32: renders non-interactive width spacer only (no duplicate workspace/splitter)
    store.appSettings.toolPanelAttachment = 'inline'
    await flushPromises()
    const spacer = wrapper.find('aside[data-testid="inline-panel-spacer"]')
    expect(spacer.exists()).toBe(true)
    expect(spacer.attributes('style')).toContain('width: 420px')
    expect(wrapper.find('aside div[role="separator"]').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'ToolPanelWorkspace' }).exists()).toBe(false)
    expect(wrapper.find(`button[title="${translate('zh', 'toolbar.back')}"]`).exists()).toBe(true)

    // Hiding spacer during splitter drag avoids leaving a ghost border behind inlineToolPanelView
    store.layout.isDragging = true
    await flushPromises()
    expect(wrapper.find('aside[data-testid="inline-panel-spacer"]').exists()).toBe(false)
    store.layout.isDragging = false
    await flushPromises()
    expect(wrapper.find('aside[data-testid="inline-panel-spacer"]').exists()).toBe(true)

    // Switch platform to darwin: renders full inline <aside> + splitter + ToolPanelWorkspace in App.vue
    store.appMeta.platform = 'darwin'
    await flushPromises()
    expect(wrapper.find('aside[data-testid="inline-panel-spacer"]').exists()).toBe(false)
    const macAside = wrapper.find('aside')
    expect(macAside.exists()).toBe(true)
    expect(macAside.attributes('style')).toContain('width: 420px')
    expect(wrapper.find('aside div[role="separator"]').exists()).toBe(true)

    // Collapsing inline panel hides <aside>
    store.layout.rightCollapsed = true
    await flushPromises()
    expect(wrapper.find('aside').exists()).toBe(false)
  })

  it('renders ToolPanelApp in ?mode=inline without detached titlebar and supports screenX splitter drag and double-click reset', async () => {
    window.history.replaceState({}, '', '/?mode=inline')
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})
    const setRightWidthSpy = vi
      .spyOn(store, 'setRightWidthAsync')
      .mockResolvedValue()

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.layout = reactive({
      ...store.layout,
      rightWidth: 420,
      rightCollapsed: false,
      activeTab: 'tarou',
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })

    const rafCallbacks: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})

    const wrapper = mount(ToolPanelApp, {
      global: {
        plugins: [pinia],
        stubs: {
          ToolPanelWorkspace: true,
          DownloadPill: true,
        },
      },
    })
    mountedWrappers.push(wrapper)
    await flushPromises()

    // Inline host hides detached 34px titlebar and renders left splitter + workspace
    expect(wrapper.find('.titlebar-drag').exists()).toBe(false)
    const splitter = wrapper.find('div[role="separator"]')
    expect(splitter.exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'ToolPanelWorkspace' }).exists()).toBe(true)

    // Drag left by 50px via screenX -> width increases from 420 to 470
    const downEvt = new PointerEvent('pointerdown', { button: 0, pointerId: 1 })
    Object.defineProperty(downEvt, 'screenX', { value: 1000 })
    splitter.element.dispatchEvent(downEvt)
    expect(setRightWidthSpy).toHaveBeenCalledWith(420, { dragging: true })

    const moveEvt = new PointerEvent('pointermove', { pointerId: 1 })
    Object.defineProperty(moveEvt, 'screenX', { value: 950 })
    splitter.element.dispatchEvent(moveEvt)
    expect(rafCallbacks.length).toBeGreaterThan(0)
    rafCallbacks.shift()?.(16)
    expect(setRightWidthSpy).toHaveBeenCalledWith(470, { dragging: true })

    const upEvt = new PointerEvent('pointerup', { pointerId: 1 })
    Object.defineProperty(upEvt, 'screenX', { value: 940 })
    splitter.element.dispatchEvent(upEvt)
    await flushPromises()
    expect(setRightWidthSpy).toHaveBeenLastCalledWith(480, { dragging: false })

    // Double-click splitter resets to default 400
    await splitter.trigger('dblclick')
    expect(setRightWidthSpy).toHaveBeenLastCalledWith(400)

    // lostpointercapture cancels active drag and restores dragStartWidth
    setRightWidthSpy.mockClear()
    const downForCancel = new PointerEvent('pointerdown', { button: 0, pointerId: 2 })
    Object.defineProperty(downForCancel, 'screenX', { value: 1000 })
    splitter.element.dispatchEvent(downForCancel)
    const lostEvt = new PointerEvent('lostpointercapture', { pointerId: 2 })
    splitter.element.dispatchEvent(lostEvt)
    await flushPromises()
    expect(setRightWidthSpy).toHaveBeenLastCalledWith(420, { dragging: false })
  })

  it('supports Windows F5 game reload shortcut inside ToolPanelApp while skipping editable inputs', async () => {
    window.history.replaceState({}, '', '/?mode=inline')
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})
    const reloadSpy = vi.spyOn(store, 'reloadGame').mockImplementation(() => {})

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
      isStarting: false,
    })

    const wrapper = mount(ToolPanelApp, {
      global: {
        plugins: [pinia],
        stubs: {
          ToolPanelWorkspace: { template: '<div><input data-testid="panel-input" /></div>' },
          DownloadPill: true,
        },
      },
    })
    mountedWrappers.push(wrapper)
    await flushPromises()

    // Non-editable target -> triggers game reload
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', code: 'F5', cancelable: true }))
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    // Editable input inside panel -> ignored
    const inputEl = wrapper.find('[data-testid="panel-input"]').element as HTMLInputElement
    inputEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F5', code: 'F5', bubbles: true, cancelable: true }),
    )
    expect(reloadSpy).toHaveBeenCalledTimes(1)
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
    expect(toast.classes()).toContain('w-max')
    expect(toast.classes()).toContain('break-words')
    expect(toast.classes()).not.toContain('truncate')
    expect(toast.find('span.line-clamp-3').exists()).toBe(true)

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

  it('ends splitter drag cleanly on lostpointercapture and inline panel collapse on darwin', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})
    const setRightWidthSpy = vi.spyOn(store, 'setRightWidthAsync').mockResolvedValue()

    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'darwin',
    })
    store.appSettingsLoaded = true
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      toolPanelAttachment: 'inline',
    })
    store.layout = reactive({
      ...store.layout,
      rightWidth: 420,
      rightCollapsed: false,
      isStarting: false,
      gameLoadError: null,
    })

    const wrapper = mountApp(pinia)
    await flushPromises()

    const splitter = wrapper.find('aside div[role="separator"]')
    expect(splitter.exists()).toBe(true)

    await splitter.trigger('pointerdown', { button: 0, pointerId: 7, clientX: 600 })
    expect(setRightWidthSpy).toHaveBeenLastCalledWith(420, { dragging: true })

    await splitter.trigger('lostpointercapture', { pointerId: 7 })
    expect(setRightWidthSpy).toHaveBeenLastCalledWith(420, { dragging: false })

    // Collapsing the inline panel mid-drag also clears dragging state
    setRightWidthSpy.mockClear()
    await splitter.trigger('pointerdown', { button: 0, pointerId: 9, clientX: 600 })
    store.layout.rightCollapsed = true
    await flushPromises()
    expect(setRightWidthSpy).toHaveBeenLastCalledWith(420, { dragging: false })
  })
})
