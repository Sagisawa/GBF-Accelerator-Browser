// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
} from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import TopAddressBar from '@renderer/views/TopAddressBar.vue'

describe('TopAddressBar.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('navigates GBF URLs in main view, routes external URLs to companion, triggers quick sites, and removes bottom border at Tier 2', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      ...store.appMeta,
      platform: 'win32',
    })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      addressBarSearchEngine: 'google',
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      topChromeTier: 1,
    })

    const navigate = vi.fn()
    const focusGameView = vi.fn()
    const setAddressBarFocused = vi.fn()
    const openCompanionSpy = vi.spyOn(store, 'openCompanionUrl').mockResolvedValue()
    const popupQuickSitesSpy = vi.spyOn(store, 'popupQuickSitesMenu').mockResolvedValue()

    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { navigate, focusGameView, setAddressBarFocused },
    })

    try {
      const wrapper = mount(TopAddressBar, {
        global: { plugins: [pinia] },
      })

      expect(wrapper.get('[data-testid="top-address-bar"]').classes()).not.toContain('!border-b-0')

      const input = wrapper.get('[data-testid="toolbar-address-input"]')
      await input.trigger('focus')
      await input.setValue('#quest/assist')
      await input.trigger('keydown', { key: 'Enter' })
      expect(navigate).toHaveBeenCalledWith('https://game.granbluefantasy.jp/#quest/assist')
      expect(focusGameView).toHaveBeenCalledTimes(1)

      await input.trigger('focus')
      await input.setValue('gbf.wiki/Main_Page')
      await input.trigger('keydown', { key: 'Enter' })
      expect(openCompanionSpy).toHaveBeenCalledWith({ url: 'https://gbf.wiki/Main_Page' })

      await wrapper.get('[data-testid="toolbar-address-quick-sites"]').trigger('click')
      expect(popupQuickSitesSpy).toHaveBeenCalledTimes(1)

      store.layout.topChromeTier = 2
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="top-address-bar"]').classes()).toContain('!border-b-0')

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })
})
