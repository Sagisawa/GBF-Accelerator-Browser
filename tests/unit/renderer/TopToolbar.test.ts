// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS, DEFAULT_DOCK_STATE, DEFAULT_PROFILE_COLOR, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME } from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import { translate } from '@shared/i18n'
import TopToolbar from '@renderer/views/TopToolbar.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('TopToolbar.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the Tarou WindowPanel button even on narrow main windows when Tarou is loaded and enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.tarouStatus = reactive({
      enabled: true,
      soundEnabled: false,
      loaded: true,
      sourceDir: 'D:\\Tarou',
      sourceSource: 'user-configured',
      extensionId: 'tarou-ext',
      name: 'Tarou',
      version: '1.0.0',
      sidePanelUrl: null,
      badgeText: '',
      error: null,
    })
    store.appSettings = reactive({
      ...DEFAULT_APP_SETTINGS,
      tarouToolbarButtonEnabled: true,
    })
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
      rightCollapsed: true,
    })
    store.dockState = reactive({ ...DEFAULT_DOCK_STATE })
    const openTarouViewSpy = vi.spyOn(store, 'openTarouView').mockResolvedValue()

    const wrapper = mount(TopToolbar, {
      global: { plugins: [pinia] },
    })

    const label = translate('zh', 'tabs.openWindowPanel')
    const btn = wrapper.find(`button[aria-label="${label}"]`)
    expect(btn.exists()).toBe(true)
    expect(btn.classes()).not.toContain('max-[340px]:hidden')

    await btn.trigger('click')
    expect(openTarouViewSpy).toHaveBeenCalledWith('WindowPanel')

    store.appSettings.tarouToolbarButtonEnabled = false
    await wrapper.vm.$nextTick()
    expect(wrapper.find(`button[aria-label="${label}"]`).exists()).toBe(false)
  })

  it('renders the Back button and calls window.gbfShell.goBack on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout = reactive({
      ...store.layout,
      profileId: DEFAULT_PROFILE_ID,
      profileName: DEFAULT_PROFILE_NAME,
      profileColor: DEFAULT_PROFILE_COLOR,
    })

    const goBack = vi.fn()
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { goBack },
    })

    try {
      const wrapper = mount(TopToolbar, {
        global: { plugins: [pinia] },
      })

      const backBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.back')}"]`)
      expect(backBtn.exists()).toBe(true)

      await backBtn.trigger('click')
      expect(goBack).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })
})
