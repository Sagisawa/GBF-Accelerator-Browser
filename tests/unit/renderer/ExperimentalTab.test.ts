// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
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

describe('ExperimentalTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the GREE touch emulation card only for the GREE entry', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    store.layout.gameEntry = 'web'
    const webWrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    expect(webWrapper.text()).not.toContain('GREE 触摸仿真')
    webWrapper.unmount()

    store.layout.gameEntry = 'steam'
    const steamWrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
    expect(steamWrapper.text()).not.toContain('GREE 触摸仿真')
    steamWrapper.unmount()

    store.layout.gameEntry = 'gree'
    const greeWrapper = mount(ExperimentalTab, {
      global: { plugins: [pinia], stubs: cardStubs },
    })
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
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })

      await nextTick()
      await nextTick()

      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(store.pendingExperimentalSection).toBeNull()

      store.pendingExperimentalSection = 'userscripts'
      await nextTick()
      await nextTick()

      expect(scrollSpy).toHaveBeenCalledTimes(2)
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

  it('shows the trackpad swipe card only on macOS', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const title = translate('zh', 'settings.trackpadSwipe.title')

    const mountTab = () =>
      mount(ExperimentalTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            WindowBehaviorCard: true,
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })

    store.appMeta = { ...store.appMeta, platform: 'win32' }
    const windowsTab = mountTab()
    await nextTick()
    expect(windowsTab.text()).not.toContain(title)
    windowsTab.unmount()

    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    const macTab = mountTab()
    await nextTick()
    expect(macTab.text()).toContain(title)
    macTab.unmount()
  })

  it('shows the macOS System Settings warning only when enabled and system swipe is off', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    store.appSettings = { ...store.appSettings, trackpadSwipeEnabled: true }
    store.trackpadSwipeSystemEnabled = false

    const wrapper = mount(ExperimentalTab, {
      global: {
        plugins: [pinia],
        stubs: {
          UpdateCard: true,
          WindowBehaviorCard: true,
          UserscriptsCard: true,
          CustomExtensionsCard: true,
          DataBackupCard: true,
        },
      },
    })
    await nextTick()

    expect(wrapper.find('[data-testid="trackpad-system-warning"]').exists()).toBe(true)

    store.trackpadSwipeSystemEnabled = true
    await nextTick()
    expect(wrapper.find('[data-testid="trackpad-system-warning"]').exists()).toBe(false)

    store.trackpadSwipeSystemEnabled = false
    store.appSettings = { ...store.appSettings, trackpadSwipeEnabled: false }
    await nextTick()
    expect(wrapper.find('[data-testid="trackpad-system-warning"]').exists()).toBe(false)

    wrapper.unmount()
  })
})
