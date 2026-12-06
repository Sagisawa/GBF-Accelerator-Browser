// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import ExperimentalTab from '@renderer/views/ExperimentalTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

const cardStubs = {
  UpdateCard: true,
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

describe('ExperimentalTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps Brand Hero on first screen and moves UpdateCard to maintenance', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, shortName: 'GBF Accel Browser', version: '1.2.3', platform: 'darwin' }

    const wrapper = mount(ExperimentalTab, {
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
    // TrackpadSwipeCard is no longer rendered inside ExperimentalTab (moved to SettingsTab)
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

  it('shows the GREE touch emulation card only for the GREE entry', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const extensionsLabel = translate('zh', 'settings.subTabs.extensions')

    store.layout.gameEntry = 'web'
    const webWrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    await selectSubTab(webWrapper, extensionsLabel)
    expect(webWrapper.text()).not.toContain('GREE 触摸仿真')
    webWrapper.unmount()

    store.layout.gameEntry = 'steam'
    const steamWrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    await selectSubTab(steamWrapper, extensionsLabel)
    expect(steamWrapper.text()).not.toContain('GREE 触摸仿真')
    steamWrapper.unmount()

    store.layout.gameEntry = 'gree'
    const greeWrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    await selectSubTab(greeWrapper, extensionsLabel)
    expect(greeWrapper.text()).toContain('GREE 触摸仿真')
    greeWrapper.unmount()
  })

  it('writes the GREE touch emulation switch through to the store when clicked', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout.gameEntry = 'gree'
    expect(store.layout.greeTouchEmulation).toBe(true)

    const setter = vi.spyOn(store, 'setGreeTouchEmulation').mockResolvedValue()

    const wrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    await selectSubTab(wrapper, translate('zh', 'settings.subTabs.extensions'))
    await nextTick()

    const ariaLabel = translate('zh', 'settings.greeTouch.ariaLabel')
    const toggle = wrapper.find(`[role="switch"][aria-label="${ariaLabel}"]`)
    expect(toggle.exists()).toBe(true)

    await toggle.trigger('click')

    expect(setter).toHaveBeenCalledTimes(1)
    expect(setter).toHaveBeenCalledWith(false)
    wrapper.unmount()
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
      const wrapper = mount(ExperimentalTab, {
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
      const wrapper = mount(ExperimentalTab, {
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

  it('scrolls to and highlights the immersive settings block when pendingExperimentalSection is immersive', async () => {
    vi.useFakeTimers()
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(ExperimentalTab, {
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

  it('scrolls to and highlights the quickSites block when pendingExperimentalSection is quickSites', async () => {
    vi.useFakeTimers()
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(ExperimentalTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            ExtensionNotificationsCard: true,
            WindowBehaviorCard: {
              props: ['expandQuickSitesTrigger'],
              template:
                '<div><div data-settings-section="quickSites" :data-expand="String(expandQuickSitesTrigger ?? 0)" class="quick-sites-probe" /></div>',
            },
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })
      await nextTick()

      store.pendingExperimentalSection = 'quickSites'
      await nextTick()
      await nextTick()

      const target = wrapper.find('.quick-sites-probe')
      expect(target.attributes('data-expand')).toBe('1')
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
      expect(scrollSpy.mock.contexts[0]).toBe(target.element)
      expect(target.classes()).toContain('section-focus-flash')
      expect(store.pendingExperimentalSection).toBeNull()

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
      vi.useRealTimers()
    }
  })
})
