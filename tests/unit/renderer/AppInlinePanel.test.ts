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

  it('mounts TopAddressBar / TopBookmarkBar by topChromeTier, previews live drag smoothly, and responds to onTopChromeMotion frames', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    vi.spyOn(store, 'init').mockResolvedValue()
    vi.spyOn(store, 'dispose').mockImplementation(() => {})
    const patchTopBarSpy = vi
      .spyOn(store, 'patchTopBarSettings')
      .mockImplementation(async (patch) => {
        if (patch.topChromeTier !== undefined) {
          store.layout.topChromeTier = patch.topChromeTier
          store.appSettings.topChromeTier = patch.topChromeTier
        }
        return { ...store.appSettings }
      })

    const dragPreviewSpy = vi.fn()
    const motionListeners: Array<
      (payload: { extraHeight: number | null; animating: boolean }) => void
    > = []
    const prevGbfShell = (window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell
    ;(window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell = {
      ...(prevGbfShell ?? {}),
      setTopChromeDragPreview: dragPreviewSpy,
      onTopChromeMotion: vi.fn(
        (cb: (payload: { extraHeight: number | null; animating: boolean }) => void) => {
          motionListeners.push(cb)
          return () => {
            const idx = motionListeners.indexOf(cb)
            if (idx >= 0) motionListeners.splice(idx, 1)
          }
        },
      ),
    }

    try {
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
        isStarting: false,
        gameLoadError: null,
        topChromeTier: 0,
        gameHoleWidth: 480,
      })

      const wrapper = mountApp(pinia)
      await flushPromises()

      expect(wrapper.find('[data-testid="top-address-bar"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="top-bookmark-bar"]').exists()).toBe(false)

      // Live drag preview smoothly unveils address & bookmark slots before committing on pointerup
      const handle = wrapper.get('[data-testid="top-chrome-pull-handle"]')
      const downEvt = new PointerEvent('pointerdown', { button: 0, pointerId: 1 })
      Object.defineProperty(downEvt, 'screenY', { value: 100 })
      handle.element.dispatchEvent(downEvt)

      const moveTo24 = new PointerEvent('pointermove', { pointerId: 1 })
      Object.defineProperty(moveTo24, 'screenY', { value: 124 })
      handle.element.dispatchEvent(moveTo24)
      await flushPromises()
      expect(dragPreviewSpy).toHaveBeenLastCalledWith(24)
      expect(patchTopBarSpy).not.toHaveBeenCalled()
      expect(wrapper.get('[data-testid="top-address-bar-slot"]').attributes('style')).toContain(
        'height: 24px',
      )
      expect(wrapper.find('[data-testid="top-bookmark-bar-slot"]').exists()).toBe(false)

      const moveTo60 = new PointerEvent('pointermove', { pointerId: 1 })
      Object.defineProperty(moveTo60, 'screenY', { value: 160 })
      handle.element.dispatchEvent(moveTo60)
      await flushPromises()
      expect(dragPreviewSpy).toHaveBeenLastCalledWith(60)
      expect(wrapper.get('[data-testid="top-address-bar-slot"]').attributes('style')).toContain(
        'height: 34px',
      )
      expect(wrapper.get('[data-testid="top-bookmark-bar-slot"]').attributes('style')).toContain(
        'height: 26px',
      )

      const upEvt = new PointerEvent('pointerup', { pointerId: 1 })
      Object.defineProperty(upEvt, 'screenY', { value: 160 })
      handle.element.dispatchEvent(upEvt)
      await flushPromises()
      expect(patchTopBarSpy).toHaveBeenLastCalledWith({ topChromeTier: 2 })

      // Simulate main-process synchronized animation frames & completion
      for (const cb of motionListeners) cb({ extraHeight: 45, animating: true })
      await flushPromises()
      expect(wrapper.get('[data-testid="top-bookmark-bar-slot"]').attributes('style')).toContain(
        'height: 11px',
      )
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })
      await flushPromises()
      expect(wrapper.get('[data-testid="top-address-bar-slot"]').attributes('style')).toContain(
        'height: 34px',
      )
      expect(wrapper.get('[data-testid="top-bookmark-bar-slot"]').attributes('style')).toContain(
        'height: 32px',
      )

      // Double-click cycles 2 -> 0 -> 1 -> 2
      await handle.trigger('dblclick')
      await flushPromises()
      expect(patchTopBarSpy).toHaveBeenLastCalledWith({ topChromeTier: 0 })
      expect(wrapper.find('[data-testid="top-address-bar"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="top-bookmark-bar"]').exists()).toBe(false)

      // Swapping order to bookmarks-first unveils bookmark bar first and places it before address bar at Tier 2
      store.layout.topChromeOrder = 'bookmarks-first'
      store.appSettings.topChromeOrder = 'bookmarks-first'
      await flushPromises()

      const bmDown = new PointerEvent('pointerdown', { button: 0, pointerId: 2 })
      Object.defineProperty(bmDown, 'screenY', { value: 100 })
      handle.element.dispatchEvent(bmDown)
      const bmMove = new PointerEvent('pointermove', { pointerId: 2 })
      Object.defineProperty(bmMove, 'screenY', { value: 124 })
      handle.element.dispatchEvent(bmMove)
      await flushPromises()
      expect(wrapper.get('[data-testid="top-bookmark-bar-slot"]').attributes('style')).toContain(
        'height: 24px',
      )
      expect(wrapper.find('[data-testid="top-address-bar-slot"]').exists()).toBe(false)
      const bmUp = new PointerEvent('pointerup', { pointerId: 2 })
      Object.defineProperty(bmUp, 'screenY', { value: 124 })
      handle.element.dispatchEvent(bmUp)
      await flushPromises()
      expect(patchTopBarSpy).toHaveBeenLastCalledWith({ topChromeTier: 1 })
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })

      store.layout.topChromeTier = 2
      await flushPromises()
      const slots = wrapper
        .get('[data-testid="top-chrome-stack"]')
        .findAll('[data-testid="top-bookmark-bar-slot"], [data-testid="top-address-bar-slot"]')
      expect(slots.map((el) => el.attributes('data-testid'))).toEqual([
        'top-bookmark-bar-slot',
        'top-address-bar-slot',
      ])

      // Fast downward pull releasing over gameView fires lostpointercapture instead of pointerup:
      // must commit the reached tier rather than snapping back to 0.
      store.layout.topChromeTier = 0
      store.layout.topChromeOrder = 'address-first'
      store.appSettings.topChromeOrder = 'address-first'
      await flushPromises()
      patchTopBarSpy.mockClear()
      dragPreviewSpy.mockClear()

      const fastDown = new PointerEvent('pointerdown', { button: 0, pointerId: 3 })
      Object.defineProperty(fastDown, 'screenY', { value: 100 })
      handle.element.dispatchEvent(fastDown)
      const fastMove = new PointerEvent('pointermove', { pointerId: 3 })
      Object.defineProperty(fastMove, 'screenY', { value: 260 })
      handle.element.dispatchEvent(fastMove)
      // Repeated clamped moves past max extra height (66px) must not spam duplicate IPCs
      const fastMoveExtra = new PointerEvent('pointermove', { pointerId: 3 })
      Object.defineProperty(fastMoveExtra, 'screenY', { value: 320 })
      handle.element.dispatchEvent(fastMoveExtra)
      expect(dragPreviewSpy).toHaveBeenCalledTimes(1)
      expect(dragPreviewSpy).toHaveBeenCalledWith(66)
      const lostEvt = new PointerEvent('lostpointercapture', { pointerId: 3 })
      handle.element.dispatchEvent(lostEvt)
      await flushPromises()
      expect(patchTopBarSpy).toHaveBeenCalledWith({ topChromeTier: 2 })
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })

      // Escape key explicitly cancels an active drag and animates back without committing
      store.layout.topChromeTier = 0
      await flushPromises()
      patchTopBarSpy.mockClear()
      dragPreviewSpy.mockClear()
      const escDown = new PointerEvent('pointerdown', { button: 0, pointerId: 4 })
      Object.defineProperty(escDown, 'screenY', { value: 100 })
      handle.element.dispatchEvent(escDown)
      const escMove = new PointerEvent('pointermove', { pointerId: 4 })
      Object.defineProperty(escMove, 'screenY', { value: 180 })
      handle.element.dispatchEvent(escMove)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(patchTopBarSpy).not.toHaveBeenCalled()
      expect(dragPreviewSpy).toHaveBeenLastCalledWith(null, { animateBack: true })
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })

      // Ultra-fast flick (pointerdown -> pointerup without intermediate pointermove) still commits
      patchTopBarSpy.mockClear()
      const flickDown = new PointerEvent('pointerdown', { button: 0, pointerId: 5 })
      Object.defineProperty(flickDown, 'screenY', { value: 100 })
      handle.element.dispatchEvent(flickDown)
      const flickUp = new PointerEvent('pointerup', { pointerId: 5 })
      Object.defineProperty(flickUp, 'screenY', { value: 200 })
      handle.element.dispatchEvent(flickUp)
      await flushPromises()
      expect(patchTopBarSpy).toHaveBeenCalledWith({ topChromeTier: 2 })
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })

      // Window blur cancels an active drag and animates back without committing
      store.layout.topChromeTier = 0
      await flushPromises()
      patchTopBarSpy.mockClear()
      dragPreviewSpy.mockClear()
      const blurDown = new PointerEvent('pointerdown', { button: 0, pointerId: 6, isPrimary: true })
      Object.defineProperty(blurDown, 'screenY', { value: 100 })
      handle.element.dispatchEvent(blurDown)
      const blurMove = new PointerEvent('pointermove', { pointerId: 6, isPrimary: true })
      Object.defineProperty(blurMove, 'screenY', { value: 150 })
      handle.element.dispatchEvent(blurMove)
      window.dispatchEvent(new Event('blur'))
      await flushPromises()
      expect(patchTopBarSpy).not.toHaveBeenCalled()
      expect(dragPreviewSpy).toHaveBeenLastCalledWith(null, { animateBack: true })
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })

      // Immersive mode hides the entire top chrome stack until revealed
      store.layout.topChromeTier = 2
      store.layout.immersiveMode = true
      store.layout.immersiveToolbarRevealed = false
      await flushPromises()
      expect(wrapper.find('[data-testid="top-chrome-stack"]').exists()).toBe(false)

      wrapper.unmount()
    } finally {
      if (prevGbfShell) {
        ;(window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell = prevGbfShell
      } else {
        delete (window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell
      }
    }
  })

  it('returns focus to gameView when clicking blank black-border shell areas without interfering with covered states', async () => {
    const focusGameViewSpy = vi.fn()
    const prevGbfShell = (window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell
    ;(window as unknown as { gbfShell: Record<string, unknown> }).gbfShell = {
      ...(prevGbfShell ?? {}),
      setEngineLogStreamActive: vi.fn(),
      focusGameView: focusGameViewSpy,
    }

    try {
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
        toolPanelAttachment: 'detached',
      })
      store.layout = reactive({
        ...store.layout,
        isStarting: false,
        gameLoadError: null,
        isDragging: false,
        gameHoleWidth: 480,
      })

      const wrapper = mountApp(pinia)
      await flushPromises()

      const main = wrapper.find('main')
      expect(main.exists()).toBe(true)

      // Win32 blank area accepts primary/middle/right mouse buttons and ignores exotic buttons
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 1 }))
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }))
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 3 }))
      expect(focusGameViewSpy).toHaveBeenCalledTimes(3)

      // Covered states never steal focus away from recovery UI, startup, onboarding, or drag
      focusGameViewSpy.mockClear()
      store.layout.isStarting = true
      await flushPromises()
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      store.layout.isStarting = false
      store.layout.gameLoadError = {
        errorCode: -105,
        errorDescription: 'ERR_NAME_NOT_RESOLVED',
        validatedUrl: 'https://game.granbluefantasy.jp/',
        isMainFrame: true,
        timestamp: Date.now(),
      }
      await flushPromises()
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      const retryBtn = main.find('button')
      expect(retryBtn.exists()).toBe(true)
      retryBtn.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      store.layout.gameLoadError = null
      store.layout.isDragging = true
      await flushPromises()
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      store.layout.isDragging = false
      store.appSettings.onboardingCompleted = false
      await flushPromises()
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      store.appSettings.onboardingCompleted = true
      store.appSettingsLoaded = false
      await flushPromises()
      main.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      expect(focusGameViewSpy).not.toHaveBeenCalled()

      // macOS renders dedicated left/right gutters and routes mousedown on both to focusGameView
      store.appSettingsLoaded = true
      store.appMeta.platform = 'darwin'
      await flushPromises()

      const rightGutter = wrapper.find('[data-testid="game-gutter-right"]')
      expect(rightGutter.exists()).toBe(true)
      rightGutter.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      expect(focusGameViewSpy).toHaveBeenCalledTimes(1)

      // Force leftGutterPx > 0 via a mocked ResizeObserver
      const origRO = globalThis.ResizeObserver
      try {
        globalThis.ResizeObserver = class MockRO {
          private readonly cb: ResizeObserverCallback
          constructor(cb: ResizeObserverCallback) {
            this.cb = cb
          }
          observe(target: Element): void {
            Object.defineProperty(target, 'clientWidth', { value: 900, configurable: true })
            this.cb([], this as unknown as ResizeObserver)
          }
          unobserve(): void {}
          disconnect(): void {}
        } as unknown as typeof ResizeObserver
        const roWrapper = mountApp(pinia)
        await flushPromises()
        const leftGutter = roWrapper.find('[data-testid="game-gutter-left"]')
        expect(leftGutter.exists()).toBe(true)
        leftGutter.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
        expect(focusGameViewSpy).toHaveBeenCalledTimes(2)
      } finally {
        globalThis.ResizeObserver = origRO
      }
    } finally {
      if (prevGbfShell) {
        ;(window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell = prevGbfShell
      } else {
        delete (window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell
      }
    }
  })
})
