// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS, DEFAULT_DOCK_STATE } from '@shared/types'
import type { ExtensionLoadFailure } from '@shared/extensionLoadFailure'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import TarouHostPanel from '@renderer/views/TarouHostPanel.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

const zh = (key: string, params?: Record<string, string | number>) => translate('zh', key, params)

type Store = ReturnType<typeof useShellStore>

function installState(store: Store, status: Partial<Store['tarouStatus']>): void {
  store.tarouStatus = reactive({
    enabled: true,
    soundEnabled: false,
    loaded: false,
    sourceDir: null,
    sourceSource: 'not-found',
    extensionId: null,
    name: null,
    version: null,
    sidePanelUrl: null,
    badgeText: '',
    error: null,
    capabilityGaps: [],
    ...status,
  })
  store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
  store.dockState = reactive({ ...DEFAULT_DOCK_STATE })
}

function failure(overrides: Partial<ExtensionLoadFailure> = {}): ExtensionLoadFailure {
  return {
    code: 'MISSING_ICON',
    file: 'assets/icon-16.png',
    fileExists: false,
    missingResources: [],
    ...overrides,
  }
}

function mountPanel(): { wrapper: VueWrapper; store: Store } {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useShellStore(pinia)
  const wrapper = mount(TarouHostPanel, { global: { plugins: [pinia] } })
  return { wrapper, store }
}

describe('TarouHostPanel.vue load-state messaging', () => {
  let activeWrapper: VueWrapper | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    activeWrapper?.unmount()
    activeWrapper = null
  })

  it('shows no failure banner on the healthy path', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      loaded: true,
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'saved-config',
      version: '4.0.9',
    })
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).not.toContain(zh('tarou.notDetectedTitle'))
    expect(text).not.toContain(zh('tarou.loadFailedTitle'))
    expect(text).toContain(zh('tarou.loadedBadge', { version: '4.0.9' }))
  })

  it('keeps the "directory not found" copy only when no source dir is resolved', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, { error: zh('tarou.errAutoDetectFailed') })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain(zh('tarou.notDetectedTitle'))
    expect(wrapper.text()).toContain(zh('tarou.dirReqTitle'))
  })

  it('names the real blocker when the directory exists but loading failed', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      loaded: false,
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'saved-config',
      error: "Loading extension at D:\\x failed with: Could not load icon './assets/icon-16.png' specified in 'action'.",
      loadFailure: failure(),
    })
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).toContain(zh('tarou.loadFailedTitle'))
    expect(text).toContain(zh('tarou.loadFailedDirOk'))
    expect(text).toContain(zh('extensionHost.errMissingIcon', { file: 'assets/icon-16.png' }))
    expect(text).toContain(zh('extensionHost.fixHintRepack'))
    // Directory guidance is noise once the directory itself is known-good
    expect(text).not.toContain(zh('tarou.dirReqTitle'))
    expect(text).not.toContain(zh('tarou.notDetectedTitle'))
  })

  it('distinguishes an unreadable icon from a missing one', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      error: 'Could not load icon',
      loadFailure: failure({ fileExists: true }),
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain(zh('extensionHost.errIconUnreadable', { file: 'assets/icon-16.png' }))
  })

  it('lists additionally missing declared resources', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      error: 'Could not load icon',
      loadFailure: failure({ missingResources: ['assets/icon-128.png'] }),
    })
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).toContain(zh('extensionHost.missingListTitle'))
    expect(text).toContain('assets/icon-128.png')
  })

  it('keeps the raw Chromium message behind a details toggle', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    const raw = "Could not load icon './assets/icon-16.png' specified in 'action'."
    installState(store, {
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      error: raw,
      loadFailure: failure(),
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain(raw)
    const toggle = wrapper
      .findAll('button')
      .find((button) => button.text() === zh('tarou.viewRawError'))
    expect(toggle).toBeTruthy()
    await toggle!.trigger('click')
    expect(wrapper.text()).toContain(raw)
  })

  it('does not push re-extraction advice when the cause is unattributed', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      error: 'Something unexpected',
      loadFailure: failure({ code: 'UNKNOWN', file: null }),
    })
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).toContain(zh('extensionHost.errLoadUnknown'))
    expect(text).not.toContain(zh('extensionHost.fixHintRepack'))
  })

  it('shows the disabled copy when the host is switched off', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, { enabled: false })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain(zh('tarou.disabledTitle'))
    expect(wrapper.text()).not.toContain(zh('tarou.notDetectedTitle'))
  })

  it('warns about declared APIs the host cannot provide without blocking the mount', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      loaded: true,
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'saved-config',
      version: '3.7.1',
      capabilityGaps: [{ permission: 'webRequest', apis: ['chrome.webRequest'] }],
    })
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).toContain(zh('extensionHost.capabilityGapTitle'))
    expect(text).toContain(zh('extensionHost.capabilityGap.webRequest'))
    // The prompt has to be actionable: name the fixed version range, not just the symptom
    expect(text).toContain(zh('extensionHost.capabilityGapUpgrade.webRequest'))
    expect(zh('extensionHost.capabilityGapUpgrade.webRequest')).toContain('4.0.x')
    // A capability gap is a degradation notice, not a load failure
    expect(text).toContain(zh('tarou.loadedBadge', { version: '3.7.1' }))
    expect(text).not.toContain(zh('tarou.loadFailedTitle'))
  })

  it('keeps the capability warning hidden for extensions the host fully supports', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      loaded: true,
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'saved-config',
      version: '4.0.9',
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain(zh('extensionHost.capabilityGapTitle'))
  })

  it('renders the Tarou auto-scale toggle when loaded and forwards changes to the store', async () => {
    const { wrapper, store } = mountPanel()
    activeWrapper = wrapper
    installState(store, {
      loaded: true,
      autoScaleEnabled: false,
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'saved-config',
      version: '4.0.9',
    })
    const spy = vi.spyOn(store, 'setTarouAutoScaleEnabled').mockResolvedValue()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain(zh('tarou.autoScale'))
    expect(wrapper.text()).toContain(zh('tarou.autoScaleHint'))
    const toggle = wrapper.find(`button[aria-label="${zh('tarou.autoScale')}"]`)
    expect(toggle.exists()).toBe(true)
    expect(toggle.attributes('aria-checked')).toBe('false')

    await toggle.trigger('click')
    expect(spy).toHaveBeenCalledWith(true)
  })
})
