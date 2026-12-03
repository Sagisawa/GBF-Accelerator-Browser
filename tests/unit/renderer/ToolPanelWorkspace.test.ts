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
})
