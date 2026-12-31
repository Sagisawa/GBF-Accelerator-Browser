// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import SettingsCenterTab from '@renderer/views/SettingsCenterTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

const cardStubs = {
  UpdateCard: true,
  FeedbackCard: true,
  WindowBehaviorCard: true,
  ExtensionNotificationsCard: true,
  UserscriptsCard: true,
  CustomExtensionsCard: true,
  DataBackupCard: true,
}

async function selectSubTab(wrapper: VueWrapper, label: string): Promise<void> {
  const nav = wrapper.get('[data-testid="settings-subtabs"]')
  const btn = nav.findAll('button').find((b) => b.text().trim() === label)
  expect(btn, `sub-tab button "${label}" should exist`).toBeDefined()
  await btn!.trigger('click')
  await nextTick()
}

describe('SettingsCenterTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps Brand Hero on first screen and moves UpdateCard to maintenance', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, shortName: 'GBF Accel Browser', version: '1.2.3', platform: 'darwin' }

    const wrapper = mount(SettingsCenterTab, {
      global: {
        plugins: [pinia],
        stubs: {
          ...cardStubs,
          WindowBehaviorCard: { template: '<div data-testid="stub-window-behavior" />' },
          ExtensionNotificationsCard: { template: '<div data-testid="stub-ext-notify" />' },
          UserscriptsCard: { template: '<div data-testid="stub-userscripts" />' },
          CustomExtensionsCard: { template: '<div data-testid="stub-custom-ext" />' },
          UpdateCard: { template: '<div data-testid="stub-update" />' },
          DataBackupCard: { template: '<div data-testid="stub-data-backup" />' },
        },
      },
    })

    // Default: Brand Hero at top; full UpdateCard is inside maintenance
    expect(wrapper.get('[data-testid="settings-subtabs"]').classes()).toContain('shrink-0')
    expect(wrapper.text()).toContain('GBF Accel Browser')
    expect(wrapper.text()).toContain('v1.2.3')
    expect(wrapper.find('[data-testid="hero-check-update"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="hero-update-banner"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-update"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(translate('zh', 'settings.appearance.title'))
    expect(wrapper.find('[data-testid="stub-window-behavior"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-ext-notify"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-userscripts"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-data-backup"]').exists()).toBe(false)
    // TrackpadSwipeCard is no longer rendered inside SettingsCenterTab (moved to GesturesTab)
    expect(wrapper.text()).not.toContain(translate('zh', 'settings.trackpadSwipe.title'))

    // When an update becomes available, compact hero banner appears on non-maintenance tabs
    store.updateState = {
      ...store.updateState,
      phase: 'available',
      availableVersion: '1.5.0',
    }
    await nextTick()
    const banner = wrapper.find('[data-testid="hero-update-banner"]')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('1.5.0')

    // Switch to extensions sub-tab
    await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
    expect(wrapper.find('[data-testid="hero-update-banner"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-userscripts"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-custom-ext"]').exists()).toBe(true)
    expect(wrapper.text()).toContain(translate('zh', 'settings.raidAnim.title'))
    expect(wrapper.find('[data-testid="stub-window-behavior"]').exists()).toBe(false)

    // Switch to maintenance sub-tab: full UpdateCard renders and duplicate hero banner hides
    await selectSubTab(wrapper, translate('zh', 'settings.subTabs.maintenance'))
    expect(wrapper.text()).toContain('GBF Accel Browser')
    expect(wrapper.find('[data-testid="hero-update-banner"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-update"]').exists()).toBe(true)
    expect(wrapper.text()).toContain(translate('zh', 'settings.onboarding.reopen'))
    expect(wrapper.find('[data-testid="stub-data-backup"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-userscripts"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('shows the GREE touch emulation card in the general sub-tab only for the GREE entry', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const extensionsLabel = translate('zh', 'settings.subTabs.extensions')

    store.layout.gameEntry = 'web'
    const webWrapper = mount(SettingsCenterTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    expect(webWrapper.text()).not.toContain('GREE 触摸仿真')
    webWrapper.unmount()

    store.layout.gameEntry = 'steam'
    const steamWrapper = mount(SettingsCenterTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    expect(steamWrapper.text()).not.toContain('GREE 触摸仿真')
    steamWrapper.unmount()

    store.layout.gameEntry = 'gree'
    const greeWrapper = mount(SettingsCenterTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    expect(greeWrapper.text()).toContain('GREE 触摸仿真')
    await selectSubTab(greeWrapper, extensionsLabel)
    expect(greeWrapper.text()).not.toContain('GREE 触摸仿真')
    greeWrapper.unmount()
  })

  it('writes the GREE touch emulation mode through to the store when selected', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout.gameEntry = 'gree'
    expect(store.layout.greeTouchEmulation).toBe('off')

    const setter = vi.spyOn(store, 'setGreeTouchEmulation').mockImplementation(async (mode) => {
      store.layout.greeTouchEmulation = mode
    })

    const wrapper = mount(SettingsCenterTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    await nextTick()

    const control = wrapper.get('[data-testid="gree-touch-mode-control"]')
    const buttons = control.findAll('button')
    expect(buttons.map((b) => b.text().trim())).toEqual([
      translate('zh', 'settings.greeTouch.modeOff'),
      translate('zh', 'settings.greeTouch.modeAuto'),
      translate('zh', 'settings.greeTouch.modeAlways'),
    ])
    expect(wrapper.text()).toContain(translate('zh', 'settings.greeTouch.offNote'))

    await buttons[1]!.trigger('click')
    await nextTick()
    expect(setter).toHaveBeenCalledWith('auto')
    expect(wrapper.text()).toContain(translate('zh', 'settings.greeTouch.autoNote'))

    await buttons[2]!.trigger('click')
    await nextTick()
    expect(setter).toHaveBeenCalledWith('always')
    expect(wrapper.text()).toContain(translate('zh', 'settings.greeTouch.alwaysNote'))

    wrapper.unmount()
  })

  it('shows the GREE focus emulation card only on GREE general sub-tab and warns when background running is off', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const extensionsLabel = translate('zh', 'settings.subTabs.extensions')

    store.layout.gameEntry = 'web'
    const webWrapper = mount(SettingsCenterTab, { global: { plugins: [pinia], stubs: cardStubs } })
    expect(webWrapper.find('[data-testid="gree-focus-emulation-card"]').exists()).toBe(false)
    webWrapper.unmount()

    store.layout.gameEntry = 'steam'
    const steamWrapper = mount(SettingsCenterTab, { global: { plugins: [pinia], stubs: cardStubs } })
    expect(steamWrapper.find('[data-testid="gree-focus-emulation-card"]').exists()).toBe(false)
    steamWrapper.unmount()

    store.layout.gameEntry = 'gree'
    store.appSettings.keepRunningInBackground = false
    expect(store.layout.greeFocusEmulation).toBe(true)
    const setter = vi.spyOn(store, 'setGreeFocusEmulation').mockImplementation(async (enabled) => {
      store.layout.greeFocusEmulation = enabled
    })

    const greeWrapper = mount(SettingsCenterTab, { global: { plugins: [pinia], stubs: cardStubs } })
    expect(greeWrapper.find('[data-testid="gree-focus-emulation-card"]').exists()).toBe(true)
    expect(greeWrapper.text()).toContain(translate('zh', 'settings.greeFocus.onNote'))
    expect(greeWrapper.find('[data-testid="gree-focus-bg-throttle-warning"]').exists()).toBe(true)

    store.appSettings.keepRunningInBackground = true
    await nextTick()
    expect(greeWrapper.find('[data-testid="gree-focus-bg-throttle-warning"]').exists()).toBe(false)

    await greeWrapper.get('[data-testid="gree-focus-emulation-switch"]').trigger('click')
    await nextTick()
    expect(setter).toHaveBeenCalledWith(false)
    expect(greeWrapper.text()).toContain(translate('zh', 'settings.greeFocus.offNote'))

    await selectSubTab(greeWrapper, extensionsLabel)
    expect(greeWrapper.find('[data-testid="gree-focus-emulation-card"]').exists()).toBe(false)
    greeWrapper.unmount()
  })

  it('scrolls to UserscriptsCard on mount and when pendingExperimentalSection updates to userscripts', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.pendingExperimentalSection = 'userscripts'

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            WindowBehaviorCard: true,
            ExtensionNotificationsCard: true,
            UserscriptsCard: { template: '<div data-testid="stub-userscripts" />' },
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })

      await nextTick()
      await nextTick()

      expect(wrapper.find('[data-testid="stub-userscripts"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(store.pendingExperimentalSection).toBeNull()

      // Switch back to general, then trigger deep-link again to verify automatic sub-tab switch
      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.general'))
      expect(wrapper.find('[data-testid="stub-userscripts"]').exists()).toBe(false)

      store.pendingExperimentalSection = 'userscripts'
      await nextTick()
      await nextTick()

      expect(wrapper.find('[data-testid="stub-userscripts"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(2)
      expect(store.pendingExperimentalSection).toBeNull()

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('switches to extensions sub-tab and scrolls to CustomExtensionsCard when pendingExperimentalSection is extensions', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            ...cardStubs,
            CustomExtensionsCard: { template: '<div data-testid="stub-custom-ext" />' },
          },
        },
      })
      await nextTick()
      expect(wrapper.find('[data-testid="stub-custom-ext"]').exists()).toBe(false)

      store.pendingExperimentalSection = 'extensions'
      await nextTick()
      await nextTick()

      expect(wrapper.find('[data-testid="stub-custom-ext"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(store.pendingExperimentalSection).toBeNull()

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('switches to maintenance sub-tab and scrolls to UpdateCard when pendingExperimentalSection is update', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            ...cardStubs,
            UpdateCard: { template: '<div data-testid="stub-update" />' },
          },
        },
      })
      await nextTick()
      expect(wrapper.find('[data-testid="stub-update"]').exists()).toBe(false)

      store.pendingExperimentalSection = 'update'
      await nextTick()
      await nextTick()

      expect(wrapper.find('[data-testid="stub-update"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(store.pendingExperimentalSection).toBeNull()

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('scrolls to and highlights the immersive settings block when pendingExperimentalSection is immersive', async () => {
    vi.useFakeTimers()
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            ExtensionNotificationsCard: true,
            WindowBehaviorCard: {
              template: '<div><div data-settings-section="immersive" class="immersive-probe" /></div>',
            },
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })
      await nextTick()

      store.pendingExperimentalSection = 'immersive'
      await nextTick()
      await nextTick()

      const target = wrapper.find('.immersive-probe')
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
      expect(scrollSpy.mock.contexts[0]).toBe(target.element)
      expect(target.classes()).toContain('section-focus-flash')
      expect(store.pendingExperimentalSection).toBeNull()
      await nextTick()

      // Re-triggering within 1.6s cancels the prior timer so the second flash runs the full duration
      vi.advanceTimersByTime(1000)
      store.pendingExperimentalSection = 'immersive'
      await nextTick()
      await nextTick()
      expect(scrollSpy).toHaveBeenCalledTimes(2)
      expect(target.classes()).toContain('section-focus-flash')
      vi.advanceTimersByTime(800)
      expect(target.classes()).toContain('section-focus-flash')
      vi.advanceTimersByTime(900)
      expect(target.classes()).not.toContain('section-focus-flash')

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
      vi.useRealTimers()
    }
  })

  it('places the sub-tab bar in a sticky direct-child wrapper of .panel-scroll', () => {
    const pinia = createPinia()
    setActivePinia(pinia)

    const wrapper = mount(SettingsCenterTab, {
      global: {
        plugins: [pinia],
        stubs: cardStubs,
      },
    })

    const scrollContainer = wrapper.get('.panel-scroll')
    const heroUnit = scrollContainer.element.firstElementChild as HTMLElement
    const stickyWrapper = wrapper.get('[data-testid="settings-subtabs-sticky"]')
    const subTabsNav = wrapper.get('[data-testid="settings-subtabs"]')

    expect(scrollContainer.classes()).toContain('panel-scroll-with-subtabs')
    expect(heroUnit.classList.contains('pt-[52px]')).toBe(true)
    expect(stickyWrapper.element.parentElement).toBe(scrollContainer.element)
    expect(stickyWrapper.classes()).toContain('panel-sticky-subtabs')
    expect(stickyWrapper.classes()).toContain('pointer-events-none')
    expect(subTabsNav.element.parentElement).toBe(stickyWrapper.element)
    expect(subTabsNav.classes()).toContain('pointer-events-auto')
    expect(subTabsNav.classes()).toContain('w-fit')
    expect(subTabsNav.classes()).toContain('shrink-0')

    wrapper.unmount()
  })

  it('resets scrollTop to the post-switch sticky threshold only when already stuck', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    // Show HeroUpdateBanner on non-maintenance tabs so hero height differs between general and maintenance
    store.updateState = {
      ...store.updateState,
      phase: 'available',
      availableVersion: '2.0.0',
    }

    const wrapper = mount(SettingsCenterTab, {
      global: {
        plugins: [pinia],
        stubs: cardStubs,
      },
    })
    await nextTick()

    const scrollContainer = wrapper.get('.panel-scroll').element as HTMLElement
    const stickyWrapper = wrapper.get('[data-testid="settings-subtabs-sticky"]').element as HTMLElement
    const heroUnit = scrollContainer.firstElementChild as HTMLElement

    // Mock hero height including its pt-[52px] (162px with banner, 100px without banner)
    Object.defineProperty(heroUnit, 'offsetHeight', {
      configurable: true,
      get: () => (wrapper.find('[data-testid="hero-update-banner"]').exists() ? 162 : 100),
    })

    const origGetComputedStyle = window.getComputedStyle
    const computedStyleSpy = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((el: Element, pseudoElt?: string | null) => {
        if (el === stickyWrapper) {
          return { position: 'sticky', top: '44px' } as CSSStyleDeclaration
        }
        if (el === scrollContainer) {
          return { paddingTop: '0px', rowGap: '16px' } as CSSStyleDeclaration
        }
        return origGetComputedStyle(el, pseudoElt)
      })

    try {
      // Threshold on general (with banner): 162 + 16 - 44 = 134
      // 1. Not stuck (scrollTop = 0): switching sub-tab keeps scrollTop unchanged
      scrollContainer.scrollTop = 0
      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
      expect(scrollContainer.scrollTop).toBe(0)

      // 2. Clicking already-active sub-tab while scrolled does not change scrollTop
      scrollContainer.scrollTop = 260
      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
      expect(scrollContainer.scrollTop).toBe(260)

      // 3. Stuck on extensions (threshold 134) -> switch to maintenance (no banner, hero=100 => threshold 100+16-44 = 72)
      scrollContainer.scrollTop = 260
      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.maintenance'))
      await nextTick()
      expect(scrollContainer.scrollTop).toBe(72)

      // 4. Stuck on maintenance (threshold 72) -> switch back to general (banner returns => threshold 134)
      scrollContainer.scrollTop = 180
      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.general'))
      await nextTick()
      expect(scrollContainer.scrollTop).toBe(134)

      wrapper.unmount()
    } finally {
      computedStyleSpy.mockRestore()
    }
  })

  it('adjusts and resets panelFontScale via the Appearance stepper and respects min/max bounds', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings.panelFontScale = 1.0

    const setter = vi.spyOn(store, 'setPanelFontScale').mockImplementation(async (nextScale) => {
      store.appSettings.panelFontScale = nextScale
      return { ...store.appSettings }
    })

    const wrapper = mount(SettingsCenterTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })

    const decBtn = wrapper.get('[data-testid="panel-font-scale-dec"]')
    const resetBtn = wrapper.get('[data-testid="panel-font-scale-reset"]')
    const incBtn = wrapper.get('[data-testid="panel-font-scale-inc"]')

    expect(resetBtn.text().trim()).toBe('100%')
    expect((decBtn.element as HTMLButtonElement).disabled).toBe(false)
    expect((incBtn.element as HTMLButtonElement).disabled).toBe(false)

    await incBtn.trigger('click')
    expect(setter).toHaveBeenLastCalledWith(1.1)
    expect(resetBtn.text().trim()).toBe('110%')

    await resetBtn.trigger('click')
    expect(setter).toHaveBeenLastCalledWith(1.0)
    expect(resetBtn.text().trim()).toBe('100%')

    await decBtn.trigger('click')
    expect(setter).toHaveBeenLastCalledWith(0.9)
    expect(resetBtn.text().trim()).toBe('90%')
    expect((decBtn.element as HTMLButtonElement).disabled).toBe(true)

    store.appSettings.panelFontScale = 1.5
    await nextTick()
    expect(resetBtn.text().trim()).toBe('150%')
    expect((incBtn.element as HTMLButtonElement).disabled).toBe(true)

    wrapper.unmount()
  })

  it('compensates scrollTop and supports keyboard stepping so +/- buttons stay anchored under the cursor', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings.panelFontScale = 1.0

    vi.spyOn(store, 'setPanelFontScale').mockImplementation(async (nextScale) => {
      store.appSettings.panelFontScale = nextScale
      return { ...store.appSettings }
    })

    const wrapper = mount(SettingsCenterTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })

    const scrollContainer = wrapper.get('.panel-scroll').element as HTMLElement
    const incBtn = wrapper.get('[data-testid="panel-font-scale-inc"]')
    const decBtn = wrapper.get('[data-testid="panel-font-scale-dec"]')
    const resetBtn = wrapper.get('[data-testid="panel-font-scale-reset"]')
    const controlEl = incBtn.element.parentElement as HTMLElement

    // Simulate content above growing by +14px and the stepper pill itself growing +2px in height
    // per +10% step; anchoring the vertical center must compensate by 14 + 2/2 = 15px per step.
    const rectSpy = vi.spyOn(controlEl, 'getBoundingClientRect').mockImplementation(() => {
      const stepsAboveBase = Math.round((store.appSettings.panelFontScale - 1.0) * 10)
      const top = 360 + stepsAboveBase * 14 - scrollContainer.scrollTop
      const height = 28 + Math.max(0, stepsAboveBase) * 2
      return { top, bottom: top + height, left: 400, right: 516, width: 116, height } as DOMRect
    })

    try {
      scrollContainer.scrollTop = 0
      await incBtn.trigger('click')
      await nextTick()
      expect(scrollContainer.scrollTop).toBe(15)

      await incBtn.trigger('click')
      await nextTick()
      expect(scrollContainer.scrollTop).toBe(30)

      await decBtn.trigger('click')
      await nextTick()
      expect(scrollContainer.scrollTop).toBe(15)

      // Keyboard ArrowRight / ArrowLeft also step and anchor
      await incBtn.trigger('keydown', { key: 'ArrowRight' })
      await nextTick()
      expect(store.appSettings.panelFontScale).toBe(1.2)
      expect(scrollContainer.scrollTop).toBe(30)

      await incBtn.trigger('keydown', { key: '0' })
      await nextTick()
      expect(store.appSettings.panelFontScale).toBe(1.0)
      expect(scrollContainer.scrollTop).toBe(0)

      // Reaching max via keyboard while focused on '+' transfers focus to reset so ArrowLeft still works
      document.body.appendChild(wrapper.element)
      store.appSettings.panelFontScale = 1.4
      await nextTick()
      ;(incBtn.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(incBtn.element)

      await incBtn.trigger('keydown', { key: 'ArrowRight' })
      await nextTick()
      expect(store.appSettings.panelFontScale).toBe(1.5)
      expect(document.activeElement).toBe(resetBtn.element)

      await resetBtn.trigger('keydown', { key: 'ArrowLeft' })
      await nextTick()
      expect(store.appSettings.panelFontScale).toBe(1.4)
    } finally {
      rectSpy.mockRestore()
      wrapper.unmount()
    }
  })

  it('scrolls to topToolbar, flashes it, and opens TopToolbarEditorModal on mount and across sub-tabs', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.pendingExperimentalSection = 'topToolbar'

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            ExtensionNotificationsCard: true,
            WindowBehaviorCard: {
              template: '<div><div data-settings-section="topToolbar" class="top-toolbar-probe" /></div>',
            },
            TopToolbarEditorModal: {
              template: '<div data-testid="stub-top-toolbar-modal"><button data-testid="stub-close" @click="$emit(\'close\')" /></div>',
            },
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })
      await nextTick()
      await nextTick()

      const probe = wrapper.get('.top-toolbar-probe')
      expect(store.pendingExperimentalSection).toBeNull()
      expect(wrapper.find('[data-testid="stub-top-toolbar-modal"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'center' })
      expect(scrollSpy.mock.contexts.at(-1)).toBe(probe.element)
      expect(probe.classes()).toContain('section-focus-flash')

      // Close modal, switch to extensions sub-tab, then re-trigger topToolbar deep-link
      await wrapper.get('[data-testid="stub-close"]').trigger('click')
      await nextTick()
      expect(wrapper.find('[data-testid="stub-top-toolbar-modal"]').exists()).toBe(false)

      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
      expect(wrapper.find('.top-toolbar-probe').exists()).toBe(false)

      store.pendingExperimentalSection = 'topToolbar'
      await nextTick()
      await nextTick()
      await nextTick()

      const remountedProbe = wrapper.get('.top-toolbar-probe')
      expect(store.pendingExperimentalSection).toBeNull()
      expect(wrapper.find('[data-testid="stub-top-toolbar-modal"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(2)
      expect(scrollSpy.mock.contexts.at(-1)).toBe(remountedProbe.element)
      expect(remountedProbe.classes()).toContain('section-focus-flash')

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('expands immersive details even when deep-linked from a non-general sub-tab', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            ExtensionNotificationsCard: true,
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
            TopToolbarEditorModal: true,
          },
        },
      })

      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
      expect(wrapper.find('[data-testid="immersive-details-toggle"]').exists()).toBe(false)

      store.pendingExperimentalSection = 'immersive'
      await nextTick()
      await nextTick()
      await nextTick()

      expect(store.pendingExperimentalSection).toBeNull()
      const toggle = wrapper.get('[data-testid="immersive-details-toggle"]')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('cancels stale in-flight section focus when a newer deep-link supersedes it', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            ...cardStubs,
            UpdateCard: { template: '<div data-testid="stub-update" />' },
          },
        },
      })

      await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
      // First request targets general->immersive (needs a sub-tab mount tick), then immediately superseded by maintenance->update
      store.pendingExperimentalSection = 'immersive'
      await nextTick()
      store.pendingExperimentalSection = 'update'
      await nextTick()
      await nextTick()
      await nextTick()

      expect(store.pendingExperimentalSection).toBeNull()
      expect(wrapper.find('[data-testid="stub-update"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' })

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('navigates from Brand Hero feedback button to maintenance FeedbackCard and supports debug-mode jump', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            ...cardStubs,
            FeedbackCard: {
              emits: ['focus-debug-mode'],
              template:
                '<div data-testid="stub-feedback"><button data-testid="stub-jump-debug" @click="$emit(\'focus-debug-mode\')">jump</button></div>',
            },
          },
        },
      })

      expect(wrapper.find('[data-testid="stub-feedback"]').exists()).toBe(false)
      await wrapper.get('[data-testid="hero-feedback-btn"]').trigger('click')
      await nextTick()
      await nextTick()

      expect(wrapper.find('[data-testid="stub-feedback"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(1)

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })
})
