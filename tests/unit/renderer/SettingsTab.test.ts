// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import SettingsTab from '@renderer/views/SettingsTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('SettingsTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the trackpad swipe card only on macOS', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const title = translate('zh', 'settings.trackpadSwipe.title')

    const mountTab = () =>
      mount(SettingsTab, {
        global: {
          plugins: [pinia],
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

    const wrapper = mount(SettingsTab, {
      global: {
        plugins: [pinia],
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
