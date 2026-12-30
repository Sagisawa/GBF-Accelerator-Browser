// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import OnboardingOverlay from '@renderer/components/OnboardingOverlay.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

const zh = (key: string, params?: Record<string, string | number>) => translate('zh', key, params)

describe('OnboardingOverlay.vue Tarou status copy', () => {
  let activeWrapper: VueWrapper | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    activeWrapper?.unmount()
    activeWrapper = null
  })

  function mountWithTarou(status: Record<string, unknown>): VueWrapper {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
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
    const wrapper = mount(OnboardingOverlay, { global: { plugins: [pinia] } })
    activeWrapper = wrapper
    return wrapper
  }

  it('says the folder is missing only when no source dir was resolved', () => {
    const wrapper = mountWithTarou({ error: zh('tarou.errAutoDetectFailed') })

    expect(wrapper.text()).toContain(zh('onboarding.tarouMissingTitle', { source: zh('onboarding.tarouSrcNotFound') }))
    expect(wrapper.text()).not.toContain(zh('onboarding.tarouLoadFailedTitle', { source: '' }))
  })

  it('says the folder was found but the extension failed, and shows a localized reason', () => {
    const wrapper = mountWithTarou({
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'saved-config',
      error: "Could not load icon './assets/icon-16.png' specified in 'action'.",
      loadFailure: {
        code: 'MISSING_ICON',
        file: 'assets/icon-16.png',
        fileExists: false,
        missingResources: [],
      },
    })

    const text = wrapper.text()
    expect(text).toContain(zh('onboarding.tarouLoadFailedTitle', { source: zh('onboarding.tarouSrcSaved') }))
    expect(text).not.toContain(zh('onboarding.tarouMissingTitle', { source: zh('onboarding.tarouSrcSaved') }))
    // Localized reason replaces the raw Chromium text
    expect(text).toContain(zh('extensionHost.errMissingIcon', { file: 'assets/icon-16.png' }))
    expect(text).not.toContain("Could not load icon './assets/icon-16.png'")
  })
})

describe('OnboardingOverlay.vue 3-step wizard navigation', () => {
  let activeWrapper: VueWrapper | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    activeWrapper?.unmount()
    activeWrapper = null
    vi.restoreAllMocks()
  })

  function mountWizard(overrides?: {
    engineMode?: 'attached' | 'spawned' | 'unavailable'
    goConfig?: Record<string, unknown> | null
    managedSupported?: boolean
    followSystemProxy?: boolean
  }) {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = reactive({
      ...store.engineInfo,
      mode: overrides?.engineMode ?? 'spawned',
      proxyPort: 8124,
      controlPort: 8125,
    })
    store.managedProxyState = reactive({
      ...store.managedProxyState,
      supported: overrides?.managedSupported ?? false,
      followSystemProxy: overrides?.followSystemProxy ?? false,
    })
    if (overrides?.goConfig !== undefined) {
      store.goConfig = overrides.goConfig as typeof store.goConfig
    }
    const setThemeSpy = vi
      .spyOn(store, 'setTheme')
      .mockImplementation(async (theme) => {
        store.appSettings = { ...store.appSettings, theme }
        return store.appSettings
      })
    const patchGeneralSpy = vi
      .spyOn(store, 'patchGeneralSettings')
      .mockImplementation(async (patch) => {
        store.appSettings = { ...store.appSettings, ...patch }
        return store.appSettings
      })
    const completeOnboardingSpy = vi
      .spyOn(store, 'completeOnboarding')
      .mockImplementation(async (completed = true) => {
        store.appSettings = { ...store.appSettings, onboardingCompleted: completed }
        return store.appSettings
      })
    const applyConfigPatchSpy = vi.spyOn(store, 'applyConfigPatch').mockResolvedValue(true)

    const wrapper = mount(OnboardingOverlay, { global: { plugins: [pinia] } })
    activeWrapper = wrapper
    return {
      wrapper,
      store,
      setThemeSpy,
      patchGeneralSpy,
      completeOnboardingSpy,
      applyConfigPatchSpy,
    }
  }

  function isPanelShown(wrapper: VueWrapper, step: 1 | 2 | 3): boolean {
    const el = wrapper.get(`[data-testid="onboarding-panel-${step}"]`).element as HTMLElement
    return el.style.display !== 'none'
  }

  it('starts on Step 1, steps forward/backward cleanly, and shows Finish only on Step 3', async () => {
    const { wrapper } = mountWizard()

    expect(wrapper.get('[data-testid="onboarding-step-1"]').attributes('aria-selected')).toBe('true')
    expect(isPanelShown(wrapper, 1)).toBe(true)
    expect(isPanelShown(wrapper, 2)).toBe(false)
    expect(isPanelShown(wrapper, 3)).toBe(false)
    expect(wrapper.find('[data-testid="onboarding-prev-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="onboarding-finish-btn"]').exists()).toBe(false)

    await wrapper.get('[data-testid="onboarding-next-btn"]').trigger('click')
    expect(wrapper.get('[data-testid="onboarding-step-2"]').attributes('aria-selected')).toBe('true')
    expect(isPanelShown(wrapper, 1)).toBe(false)
    expect(isPanelShown(wrapper, 2)).toBe(true)
    expect(isPanelShown(wrapper, 3)).toBe(false)
    expect(wrapper.find('[data-testid="onboarding-prev-btn"]').exists()).toBe(true)

    await wrapper.get('[data-testid="onboarding-next-btn"]').trigger('click')
    expect(wrapper.get('[data-testid="onboarding-step-3"]').attributes('aria-selected')).toBe('true')
    expect(isPanelShown(wrapper, 1)).toBe(false)
    expect(isPanelShown(wrapper, 2)).toBe(false)
    expect(isPanelShown(wrapper, 3)).toBe(true)
    expect(wrapper.find('[data-testid="onboarding-next-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="onboarding-finish-btn"]').exists()).toBe(true)

    await wrapper.get('[data-testid="onboarding-prev-btn"]').trigger('click')
    expect(wrapper.get('[data-testid="onboarding-step-2"]').attributes('aria-selected')).toBe('true')
    expect(isPanelShown(wrapper, 2)).toBe(true)
  })

  it('preserves typed custom proxy value across step switches and saves on finish', async () => {
    const { wrapper, applyConfigPatchSpy, completeOnboardingSpy } = mountWizard({
      goConfig: { direct_mode: false, upstream_proxy: 'auto' },
    })

    await wrapper.get('[data-testid="onboarding-step-2"]').trigger('click')
    const customBtn = wrapper
      .findAll('#onboarding-panel-2 button')
      .find((btn) => btn.text().trim() === zh('onboarding.proxyCustom'))
    expect(customBtn).toBeTruthy()
    await customBtn!.trigger('click')

    const proxyInput = wrapper.get('[data-testid="onboarding-custom-proxy-input"]')
    await proxyInput.setValue('socks5://127.0.0.1:7897')

    // Navigate away to Step 1 and Step 3, then back to Step 2
    await wrapper.get('[data-testid="onboarding-step-1"]').trigger('click')
    await wrapper.get('[data-testid="onboarding-step-3"]').trigger('click')
    await wrapper.get('[data-testid="onboarding-step-2"]').trigger('click')
    expect(
      (wrapper.get('[data-testid="onboarding-custom-proxy-input"]').element as HTMLInputElement).value,
    ).toBe('socks5://127.0.0.1:7897')

    // Finish from Step 3
    await wrapper.get('[data-testid="onboarding-step-3"]').trigger('click')
    await wrapper.get('[data-testid="onboarding-finish-btn"]').trigger('click')
    expect(applyConfigPatchSpy).toHaveBeenCalledWith({
      direct_mode: false,
      upstream_proxy: 'socks5://127.0.0.1:7897',
    })
    expect(completeOnboardingSpy).toHaveBeenCalledWith(true)
  })

  it('jumps back to Step 2 with validation feedback when custom proxy is empty on finish', async () => {
    const { wrapper, completeOnboardingSpy } = mountWizard({
      goConfig: { direct_mode: false, upstream_proxy: 'auto' },
    })

    await wrapper.get('[data-testid="onboarding-step-2"]').trigger('click')
    const customBtn = wrapper
      .findAll('#onboarding-panel-2 button')
      .find((btn) => btn.text().trim() === zh('onboarding.proxyCustom'))
    await customBtn!.trigger('click')

    // Jump to Step 3 and try to finish with empty custom proxy
    await wrapper.get('[data-testid="onboarding-step-3"]').trigger('click')
    await wrapper.get('[data-testid="onboarding-finish-btn"]').trigger('click')

    expect(completeOnboardingSpy).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="onboarding-step-2"]').attributes('aria-selected')).toBe('true')
    expect(isPanelShown(wrapper, 2)).toBe(true)
    expect(wrapper.text()).toContain(zh('onboarding.customProxyRequired'))
  })

  it('supports switching theme and game entry on Step 1 and completing via Quick Finish', async () => {
    const { wrapper, setThemeSpy, patchGeneralSpy, completeOnboardingSpy } = mountWizard({
      goConfig: { direct_mode: false, upstream_proxy: 'auto' },
    })

    const darkBtn = wrapper
      .findAll('#onboarding-panel-1 button')
      .find((btn) => btn.text().trim() === zh('onboarding.themeDark'))
    expect(darkBtn).toBeTruthy()
    await darkBtn!.trigger('click')
    expect(setThemeSpy).toHaveBeenCalledWith('dark', expect.anything())

    await wrapper.get('[data-testid="onboarding-entry-steam"]').trigger('click')
    await wrapper.get('[data-testid="onboarding-quick-finish-btn"]').trigger('click')

    expect(patchGeneralSpy).toHaveBeenCalledWith({ gameEntry: 'steam' })
    expect(completeOnboardingSpy).toHaveBeenCalledWith(true)
  })

  it('supports keyboard ArrowRight / ArrowLeft navigation on the stepper tablist', async () => {
    const { wrapper } = mountWizard()
    const tablist = wrapper.get('[role="tablist"]')

    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get('[data-testid="onboarding-step-2"]').attributes('aria-selected')).toBe('true')

    await tablist.trigger('keydown', { key: 'End' })
    expect(wrapper.get('[data-testid="onboarding-step-3"]').attributes('aria-selected')).toBe('true')

    await tablist.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.get('[data-testid="onboarding-step-2"]').attributes('aria-selected')).toBe('true')

    await tablist.trigger('keydown', { key: 'Home' })
    expect(wrapper.get('[data-testid="onboarding-step-1"]').attributes('aria-selected')).toBe('true')
  })

  it('does not overwrite user-edited custom proxy when background managedProxyState refreshes', async () => {
    const { wrapper, store } = mountWizard({
      managedSupported: true,
      followSystemProxy: true,
      goConfig: { direct_mode: false, upstream_proxy: 'http://127.0.0.1:7890' },
    })

    await wrapper.get('[data-testid="onboarding-step-2"]').trigger('click')
    const customBtn = wrapper
      .findAll('#onboarding-panel-2 button')
      .find((btn) => btn.text().trim() === zh('onboarding.proxyCustom'))
    await customBtn!.trigger('click')

    const proxyInput = wrapper.get('[data-testid="onboarding-custom-proxy-input"]')
    await proxyInput.setValue('socks5://127.0.0.1:10808')

    // Simulate a background OS proxy monitor refresh arriving from main process
    store.managedProxyState = reactive({
      ...store.managedProxyState,
      resolvedProxyUrl: 'http://127.0.0.1:7891',
      appliedUpstreamProxy: 'http://127.0.0.1:7891',
      lastCheckedAt: Date.now(),
    })
    await wrapper.vm.$nextTick()

    expect(
      (wrapper.get('[data-testid="onboarding-custom-proxy-input"]').element as HTMLInputElement).value,
    ).toBe('socks5://127.0.0.1:10808')
  })

  it('updates Step 2 readiness indicator to warn on empty custom proxy and error on sync failure', async () => {
    const { wrapper, store } = mountWizard({
      managedSupported: true,
      followSystemProxy: true,
      goConfig: { direct_mode: false, upstream_proxy: 'auto' },
    })

    expect(wrapper.get('[data-testid="onboarding-step-2-dot"]').attributes('data-tone')).toBe('ready')

    // System proxy sync failure marks Step 2 as error
    store.managedProxyState.noteCode = 'syncFailed'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="onboarding-step-2-dot"]').attributes('data-tone')).toBe('error')

    // Switching to custom mode with empty URL marks Step 2 as warn
    store.managedProxyState.noteCode = null
    await wrapper.get('[data-testid="onboarding-step-2"]').trigger('click')
    const customBtn = wrapper
      .findAll('#onboarding-panel-2 button')
      .find((btn) => btn.text().trim() === zh('onboarding.proxyCustom'))
    await customBtn!.trigger('click')
    expect(wrapper.get('[data-testid="onboarding-step-2-dot"]').attributes('data-tone')).toBe('warn')

    // Validation error after attempting to finish marks Step 2 as error
    await wrapper.get('[data-testid="onboarding-quick-finish-btn"]').trigger('click')
    expect(wrapper.get('[data-testid="onboarding-step-2-dot"]').attributes('data-tone')).toBe('error')
  })

  it('renders and dismisses store.cacheFeedback and shows cache-dir risk banner on Step 2 without probing fallback text', async () => {
    const { wrapper, store } = mountWizard({
      goConfig: { direct_mode: false, upstream_proxy: 'auto' },
    })
    const checkSpy = vi.spyOn(store, 'checkCacheDirAccess')
    // Empty detectedCacheDir must not call checkCacheDirAccess with localized fallback copy
    expect(checkSpy).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="onboarding-step-2"]').trigger('click')

    // Feedback from failed cacheDir selection is visible and dismissible
    store.cacheFeedback = { tone: 'rose', text: '不能将缓存目录设在浏览器安装目录内' }
    await wrapper.vm.$nextTick()
    const feedback = wrapper.get('[data-testid="onboarding-cache-feedback"]')
    expect(feedback.text()).toContain('不能将缓存目录设在浏览器安装目录内')
    expect(wrapper.get('[data-testid="onboarding-step-2-dot"]').attributes('data-tone')).toBe('error')

    await wrapper.get('[data-testid="onboarding-cache-feedback-close"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="onboarding-cache-feedback"]').exists()).toBe(false)

    // Risky existing cache dir displays banner with one-click safe default button
    const recommendedDir = 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https'
    checkSpy.mockResolvedValueOnce({
      path: 'D:\\GBF Accelerator Browser',
      exists: true,
      readable: true,
      writable: true,
      risk: {
        kind: 'inside-nsis-install-dir',
        installDir: 'D:\\GBF Accelerator Browser',
        recommendedDir,
      },
    })
    const startMigrateSpy = vi.spyOn(store, 'startCacheDirSwitchOrMigrate').mockResolvedValue()
    store.engineInfo.detectedCacheDir = 'D:\\GBF Accelerator Browser'
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="onboarding-cache-risk-banner"]').exists()).toBe(true)
    })
    expect(checkSpy).toHaveBeenCalledWith('D:\\GBF Accelerator Browser')
    expect(wrapper.get('[data-testid="onboarding-step-2-dot"]').attributes('data-tone')).toBe('error')

    await wrapper.get('[data-testid="onboarding-cache-risk-default-btn"]').trigger('click')
    expect(startMigrateSpy).toHaveBeenCalledWith(recommendedDir)
  })
})
