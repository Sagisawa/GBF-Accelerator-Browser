// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import ExtensionNotificationsCard from '@renderer/views/settings/ExtensionNotificationsCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('ExtensionNotificationsCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defaults both extension notification switches to on and forwards toggle updates to the store', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const setInGameSpy = vi
      .spyOn(store, 'setExtensionInGameToastEnabled')
      .mockImplementation(async (enabled) => {
        store.appSettings.extensionInGameToastEnabled = enabled
        return { ...store.appSettings }
      })
    const setDesktopSpy = vi
      .spyOn(store, 'setExtensionDesktopNotificationEnabled')
      .mockImplementation(async (enabled) => {
        store.appSettings.extensionDesktopNotificationEnabled = enabled
        return { ...store.appSettings }
      })

    const wrapper = mount(ExtensionNotificationsCard, {
      global: { plugins: [pinia] },
    })

    const inGameLabel = translate('zh', 'settings.notifications.inGameToast')
    const desktopLabel = translate('zh', 'settings.notifications.desktopPopup')
    const inGameSwitch = wrapper.find(`[role="switch"][aria-label="${inGameLabel}"]`)
    const desktopSwitch = wrapper.find(`[role="switch"][aria-label="${desktopLabel}"]`)

    expect(inGameSwitch.exists()).toBe(true)
    expect(desktopSwitch.exists()).toBe(true)
    expect(inGameSwitch.attributes('aria-checked')).toBe('true')
    expect(desktopSwitch.attributes('aria-checked')).toBe('true')

    await inGameSwitch.trigger('click')
    expect(setInGameSpy).toHaveBeenCalledWith(false)
    expect(inGameSwitch.attributes('aria-checked')).toBe('false')
    expect(desktopSwitch.attributes('aria-checked')).toBe('true')

    await desktopSwitch.trigger('click')
    expect(setDesktopSpy).toHaveBeenCalledWith(false)
    expect(desktopSwitch.attributes('aria-checked')).toBe('false')

    wrapper.unmount()
  })
})
