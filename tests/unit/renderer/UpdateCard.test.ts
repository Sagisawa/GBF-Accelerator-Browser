// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import { getVisibleIgnoredUpdateVersion } from '@renderer/utils/updateUi'
import UpdateCard from '@renderer/views/settings/UpdateCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('getVisibleIgnoredUpdateVersion & UpdateCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('filters out ignored versions older than or equal to currentVersion', () => {
    expect(getVisibleIgnoredUpdateVersion('1.1.0', '1.1.1')).toBeNull()
    expect(getVisibleIgnoredUpdateVersion('v1.1.0', '1.1.0')).toBeNull()
    expect(getVisibleIgnoredUpdateVersion('1.2.0', '1.1.1')).toBe('1.2.0')
    expect(getVisibleIgnoredUpdateVersion('  ', '1.1.1')).toBeNull()
    expect(getVisibleIgnoredUpdateVersion(null, '1.1.1')).toBeNull()
  })

  it('hides stale skipped version note in UpdateCard when current version is newer', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.updateState.currentVersion = '1.1.1'
    store.appMeta.version = '1.1.1'
    store.appSettings.ignoredUpdateVersion = '1.1.0'

    const wrapper = mount(UpdateCard, {
      global: {
        plugins: [pinia],
      },
    })

    expect(wrapper.text()).not.toContain('已跳过自动提示版本 v1.1.0')
    wrapper.unmount()
  })

  it('shows skipped version note in UpdateCard when skipped version is newer than current version', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.updateState.currentVersion = '1.1.1'
    store.appMeta.version = '1.1.1'
    store.appSettings.ignoredUpdateVersion = '1.2.0'

    const wrapper = mount(UpdateCard, {
      global: {
        plugins: [pinia],
      },
    })

    expect(wrapper.text()).toContain('已跳过自动提示版本 v1.2.0')
    wrapper.unmount()
  })
})
