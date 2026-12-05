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
