// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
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
import ToolPanelWorkspace from '@renderer/views/ToolPanelWorkspace.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

function installLoadedTarouState(store: ReturnType<typeof useShellStore>): void {
  store.tarouStatus = reactive({
    enabled: true,
    soundEnabled: true,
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
  store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
  store.layout = reactive({
    ...store.layout,
    profileId: DEFAULT_PROFILE_ID,
    profileName: DEFAULT_PROFILE_NAME,
    profileColor: DEFAULT_PROFILE_COLOR,
    activeTab: 'tarou',
    tarouManageOpen: false,
  })
  store.dockState = reactive({ ...DEFAULT_DOCK_STATE })
}

describe('ToolPanelWorkspace.vue', () => {
  let activeWrapper: VueWrapper | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    activeWrapper?.unmount()
    activeWrapper = null
  })

  it('groups Tarou-only header actions between dividers separated from tabs and the global theme toggle', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)

    const wrapper = mount(ToolPanelWorkspace, {
      global: { plugins: [pinia] },
    })
    activeWrapper = wrapper

    const group = wrapper.find('[data-testid="tarou-header-actions"]')
    const dividers = wrapper.findAll('[data-testid="tarou-header-divider"]')
    expect(group.exists()).toBe(true)
    expect(dividers).toHaveLength(2)

    expect(group.findAll('button')).toHaveLength(3)
    expect(group.find(`button[title="${translate('zh', 'tabs.tarouSoundOn')}"]`).exists()).toBe(true)
    expect(group.find(`button[title="${translate('zh', 'tabs.openWindowPanel')}"]`).exists()).toBe(true)
    expect(group.find(`button[title="${translate('zh', 'tabs.tarouMoreActions')}"]`).exists()).toBe(true)

    // Secondary actions stay inside the menu rather than crowding the header bar
    expect(wrapper.find(`button[title="${translate('zh', 'tabs.reloadTarou')}"]`).exists()).toBe(false)
    expect(wrapper.find(`button[title="${translate('zh', 'tabs.manageTarou')}"]`).exists()).toBe(false)

    // Switching away from the Tarou tab hides the Tarou group and both dividers
    store.layout.activeTab = 'accelerator'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="tarou-header-actions"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="tarou-header-divider"]')).toHaveLength(0)
  })

  it('opens the Tarou action menu with localized reload and manage/back items', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)

    const openTarouActionMenu = vi.fn(async () => {})
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { openTarouActionMenu },
    })

    try {
      const wrapper = mount(ToolPanelWorkspace, {
        global: { plugins: [pinia] },
      })
      activeWrapper = wrapper

      const moreBtn = wrapper.find(`button[title="${translate('zh', 'tabs.tarouMoreActions')}"]`)
      await moreBtn.trigger('click')

      expect(openTarouActionMenu).toHaveBeenCalledTimes(1)
      expect(openTarouActionMenu).toHaveBeenLastCalledWith(
        [
          { id: 'reloadTarou', label: translate('zh', 'tabs.reloadTarou') },
          { id: 'manageTarou', label: translate('zh', 'tabs.manageTarou') },
        ],
        expect.objectContaining({ left: expect.any(Number), bottom: expect.any(Number) }),
        'light',
      )

      store.layout.tarouManageOpen = true
      await wrapper.vm.$nextTick()
      await moreBtn.trigger('click')

      expect(openTarouActionMenu).toHaveBeenLastCalledWith(
        [
          { id: 'reloadTarou', label: translate('zh', 'tabs.reloadTarou') },
          { id: 'backToTarou', label: translate('zh', 'tabs.backToTarou') },
        ],
        expect.objectContaining({ left: expect.any(Number), bottom: expect.any(Number) }),
        'light',
      )
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('supports dragging the main window from inline header blank space across handle, hover, and shortcut modes', async () => {
    const startWindowDrag = vi.fn()
    const moveWindowDrag = vi.fn()
    const endWindowDrag = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        setEngineLogStreamActive: vi.fn(),
        startWindowDrag,
        moveWindowDrag,
        endWindowDrag,
      },
    })

    const createPointer = (
      type: string,
      opts: Partial<PointerEventInit> & { pointerType?: string } = {},
    ) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: 'mouse',
        ...opts,
      })

    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const store = useShellStore(pinia)
      installLoadedTarouState(store)
      store.appSettings.immersiveDragAreaHeightPx = 12
      store.layout.immersiveMode = true
      store.layout.immersiveToolbarRevealed = false
      store.layout.isMaximized = false

      const wrapper = mount(ToolPanelWorkspace, {
        props: { inlineHost: true },
        global: { plugins: [pinia] },
      })
      activeWrapper = wrapper

      const header = wrapper.get('[data-testid="tool-panel-header"]')
      for (const trigger of ['handle', 'hover', 'shortcut'] as const) {
        store.appSettings.immersiveToolbarTrigger = trigger
        await wrapper.vm.$nextTick()

        expect(header.classes()).toContain('cursor-grab')
        header.element.dispatchEvent(createPointer('pointerdown'))
        await wrapper.vm.$nextTick()
        expect(startWindowDrag).toHaveBeenCalledTimes(1)
        expect(header.classes()).toContain('cursor-grabbing')

        header.element.dispatchEvent(createPointer('pointermove'))
        expect(moveWindowDrag).toHaveBeenCalledTimes(1)

        header.element.dispatchEvent(createPointer('pointerup', { buttons: 0 }))
        await wrapper.vm.$nextTick()
        expect(endWindowDrag).toHaveBeenCalledTimes(1)
        expect(header.classes()).toContain('cursor-grab')

        vi.clearAllMocks()
      }

      // Clicking interactive header controls (tabs, Tarou actions, theme toggle) never starts window drag
      const tabNav = wrapper.get('nav')
      tabNav.element.dispatchEvent(createPointer('pointerdown'))
      wrapper.get(`button[title="${translate('zh', 'tabs.tarouSoundOn')}"]`).element.dispatchEvent(createPointer('pointerdown'))
      wrapper.get('div[data-no-window-drag] button:last-child').element.dispatchEvent(createPointer('pointerdown'))
      expect(startWindowDrag).not.toHaveBeenCalled()

      // Ends cleanly on pointercancel, lostpointercapture, window blur, and unmount
      header.element.dispatchEvent(createPointer('pointerdown'))
      header.element.dispatchEvent(createPointer('pointercancel'))
      expect(endWindowDrag).toHaveBeenCalledTimes(1)

      header.element.dispatchEvent(createPointer('pointerdown'))
      header.element.dispatchEvent(createPointer('lostpointercapture'))
      expect(endWindowDrag).toHaveBeenCalledTimes(2)

      header.element.dispatchEvent(createPointer('pointerdown'))
      window.dispatchEvent(new Event('blur'))
      expect(endWindowDrag).toHaveBeenCalledTimes(3)

      header.element.dispatchEvent(createPointer('pointerdown'))
      wrapper.unmount()
      activeWrapper = null
      expect(endWindowDrag).toHaveBeenCalledTimes(4)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('disables header blank-space drag when detached, drag area is off, maximized, non-immersive, or toolbar is revealed', async () => {
    const startWindowDrag = vi.fn()
    const endWindowDrag = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        setEngineLogStreamActive: vi.fn(),
        startWindowDrag,
        moveWindowDrag: vi.fn(),
        endWindowDrag,
      },
    })

    const fireDown = (el: Element) => {
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerId: 1,
          pointerType: 'mouse',
        }),
      )
    }

    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const store = useShellStore(pinia)
      installLoadedTarouState(store)
      store.layout.immersiveMode = true
      store.layout.immersiveToolbarRevealed = false
      store.layout.isMaximized = false
      store.appSettings.immersiveDragAreaHeightPx = 12

      // Detached host (inlineHost: false) does not drag main window
      const detachedWrapper = mount(ToolPanelWorkspace, {
        props: { inlineHost: false },
        global: { plugins: [pinia] },
      })
      fireDown(detachedWrapper.get('[data-testid="tool-panel-header"]').element)
      expect(startWindowDrag).not.toHaveBeenCalled()
      detachedWrapper.unmount()

      const inlineWrapper = mount(ToolPanelWorkspace, {
        props: { inlineHost: true },
        global: { plugins: [pinia] },
      })
      activeWrapper = inlineWrapper
      const header = inlineWrapper.get('[data-testid="tool-panel-header"]')

      store.appSettings.immersiveDragAreaHeightPx = 0
      await inlineWrapper.vm.$nextTick()
      fireDown(header.element)
      expect(startWindowDrag).not.toHaveBeenCalled()

      store.appSettings.immersiveDragAreaHeightPx = 12
      store.layout.isMaximized = true
      await inlineWrapper.vm.$nextTick()
      fireDown(header.element)
      expect(startWindowDrag).not.toHaveBeenCalled()

      store.layout.isMaximized = false
      store.layout.immersiveToolbarRevealed = true
      await inlineWrapper.vm.$nextTick()
      fireDown(header.element)
      expect(startWindowDrag).not.toHaveBeenCalled()

      store.layout.immersiveToolbarRevealed = false
      store.layout.immersiveMode = false
      await inlineWrapper.vm.$nextTick()
      fireDown(header.element)
      expect(startWindowDrag).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })
  it('drives the specular highlight from a mouse pointer and clears it on leave', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)

    const wrapper = mount(ToolPanelWorkspace, {
      global: { plugins: [pinia] },
    })
    activeWrapper = wrapper

    const nav = wrapper.get('nav').element as HTMLElement
    const pointerEvent = (type: string, pointerType: string, x: number, y: number): Event => {
      const event = new Event(type, { bubbles: true })
      Object.defineProperty(event, 'pointerType', { value: pointerType })
      Object.defineProperty(event, 'clientX', { value: x })
      Object.defineProperty(event, 'clientY', { value: y })
      return event
    }

    // Touch has no hover semantics: it must not arm the highlight at all
    nav.dispatchEvent(pointerEvent('pointermove', 'touch', 60, 12))
    await new Promise((resolve) => setTimeout(resolve, 32))
    expect(nav.style.getPropertyValue('--specular-opacity')).toBe('')

    nav.dispatchEvent(pointerEvent('pointermove', 'mouse', 120, 14))
    await new Promise((resolve) => setTimeout(resolve, 32))
    expect(nav.style.getPropertyValue('--specular-opacity')).toBe('1')
    expect(nav.style.getPropertyValue('--specular-x')).toBe('120px')
    expect(nav.style.getPropertyValue('--specular-y')).toBe('14px')

    nav.dispatchEvent(pointerEvent('pointerleave', 'mouse', 120, 14))
    expect(nav.style.getPropertyValue('--specular-opacity')).toBe('0')
  })

  it('exposes tablist semantics and supports ArrowRight and Cmd/Ctrl+1..7 keyboard switching', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)
    store.appMeta = { ...store.appMeta, platform: 'win32' }
    store.appSettingsLoaded = true
    store.appSettings.onboardingCompleted = true
    const setTabSpy = vi.spyOn(store, 'setActiveTab').mockImplementation(async (tab) => {
      store.layout.activeTab = tab
    })

    const wrapper = mount(ToolPanelWorkspace, {
      global: { plugins: [pinia] },
    })
    activeWrapper = wrapper

    const nav = wrapper.get('nav[role="tablist"]')
    const tabs = nav.findAll('button[role="tab"]')
    expect(tabs.length).toBe(7)
    expect(tabs[0].attributes('aria-selected')).toBe('true')

    await nav.trigger('keydown', { key: 'ArrowRight' })
    expect(setTabSpy).toHaveBeenLastCalledWith('accelerator')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', ctrlKey: true, cancelable: true }))
    expect(setTabSpy).toHaveBeenLastCalledWith('bookmarks')

    // Shortcuts inside an editable input must be ignored
    const input = document.createElement('input')
    document.body.appendChild(input)
    try {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true }))
      expect(setTabSpy).toHaveBeenLastCalledWith('bookmarks')
    } finally {
      input.remove()
    }
  })

  it('reports tab overflow availability only when overflow tabs exist and clears it on unmount', async () => {
    vi.useFakeTimers()
    const resizeCallbacks: Array<() => void> = []
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb)
      }
      observe(): void {}
      disconnect(): void {}
    }
    const previousResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    const setTabOverflowAvailable = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        setTabOverflowAvailable,
        setEngineLogStreamActive: vi.fn(),
      },
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)

    let currentWidth = 800
    try {
      const wrapper = mount(ToolPanelWorkspace, {
        global: { plugins: [pinia] },
      })
      activeWrapper = wrapper

      const rootEl = wrapper.element as HTMLElement
      const headerEl = wrapper.get('[data-testid="tool-panel-header"]').element as HTMLElement
      const navEl = wrapper.get('nav[role="tablist"]').element as HTMLElement
      for (const el of [rootEl, headerEl, navEl]) {
        Object.defineProperty(el, 'clientWidth', {
          configurable: true,
          get: () => currentWidth,
        })
      }

      // Trigger resize observer at wide width (800px -> no compact mode, no '...')
      resizeCallbacks.forEach((cb) => cb())
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(100)
      await wrapper.vm.$nextTick()
      expect(setTabOverflowAvailable).not.toHaveBeenCalled()

      // Shrink to narrow width (200px -> compact mode + '...' appears)
      currentWidth = 200
      resizeCallbacks.forEach((cb) => cb())
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(100)
      await wrapper.vm.$nextTick()
      expect(setTabOverflowAvailable).toHaveBeenCalledTimes(1)
      expect(setTabOverflowAvailable).toHaveBeenLastCalledWith(true)

      // Widen back to 800px ('...' disappears)
      currentWidth = 800
      resizeCallbacks.forEach((cb) => cb())
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(100)
      await wrapper.vm.$nextTick()
      expect(setTabOverflowAvailable).toHaveBeenCalledTimes(2)
      expect(setTabOverflowAvailable).toHaveBeenLastCalledWith(false)

      // Shrink again and unmount while overflowing -> resets availability to false
      currentWidth = 200
      resizeCallbacks.forEach((cb) => cb())
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(100)
      await wrapper.vm.$nextTick()
      expect(setTabOverflowAvailable).toHaveBeenLastCalledWith(true)

      wrapper.unmount()
      activeWrapper = null
      expect(setTabOverflowAvailable).toHaveBeenLastCalledWith(false)
    } finally {
      vi.useRealTimers()
      globalThis.ResizeObserver = previousResizeObserver
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })

  it('scopes panelFontScale via data-panel-font-scale on the workspace root and widens tab pills at large tiers', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)
    store.appSettings.panelFontScale = 1.0

    const wrapper = mount(ToolPanelWorkspace, {
      global: { plugins: [pinia] },
    })
    activeWrapper = wrapper

    expect(wrapper.classes()).toContain('panel-font-scope')
    expect(wrapper.attributes('data-panel-font-scale')).toBe('100')
    expect(wrapper.get('button[role="tab"]').classes()).toContain('h-7')

    store.appSettings.panelFontScale = 1.4
    await wrapper.vm.$nextTick()

    expect(wrapper.attributes('data-panel-font-scale')).toBe('140')
    expect(wrapper.get('button[role="tab"]').classes()).toContain('h-8')
  })

  it('accounts for wider 32px compact tabs and overflow trigger at >= 130% panelFontScale', async () => {
    vi.useFakeTimers()
    const resizeCallbacks: Array<() => void> = []
    const previousResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver

    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    installLoadedTarouState(store)
    store.layout.activeTab = 'experimental'
    store.appSettings.panelFontScale = 1.0

    try {
      const wrapper = mount(ToolPanelWorkspace, {
        global: { plugins: [pinia] },
      })
      activeWrapper = wrapper

      // 264px header - 8px gap = 256px available:
      // At 100% (28px inactive): 70 + 6*28 + 6*2 = 250px <= 256px (fits without overflow)
      // At 140% (32px inactive): 70 + 6*32 + 6*2 = 274px > 256px (must overflow)
      const rootEl = wrapper.element as HTMLElement
      const headerEl = wrapper.get('[data-testid="tool-panel-header"]').element as HTMLElement
      const navEl = wrapper.get('nav[role="tablist"]').element as HTMLElement
      for (const el of [rootEl, headerEl, navEl]) {
        Object.defineProperty(el, 'clientWidth', {
          configurable: true,
          get: () => 264,
        })
      }
      const tabs = wrapper.findAll('button[role="tab"]')
      const activeBtn = tabs[tabs.length - 1]!.element as HTMLElement
      Object.defineProperty(activeBtn, 'offsetWidth', {
        configurable: true,
        get: () => 70,
      })

      resizeCallbacks.forEach((cb) => cb())
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(100)
      await wrapper.vm.$nextTick()
      expect(wrapper.findAll('button[role="tab"]')).toHaveLength(7)

      store.appSettings.panelFontScale = 1.4
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(100)
      await wrapper.vm.$nextTick()

      const visibleAt140 = wrapper.findAll('button[role="tab"]')
      expect(visibleAt140.length).toBeLessThan(7)
      expect(wrapper.find('button[aria-haspopup="menu"]').exists()).toBe(true)
    } finally {
      vi.useRealTimers()
      globalThis.ResizeObserver = previousResizeObserver
    }
  })
})
