// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { translate } from '@shared/i18n'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import UserscriptsCard from '@renderer/views/settings/UserscriptsCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('UserscriptsCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('hides the userscript controls when masterEnabled is false and shows them when enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.userscriptStatus = reactive({
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: [
        {
          id: '0123456789abcdef',
          fileName: 'test.user.js',
          sourcePath: null,
          sourceUrl: 'https://example.com/test.user.js',
          enabled: true,
          meta: {
            name: 'Demo Script',
            version: '1.0.0',
            description: 'Demo',
            author: '',
            namespace: '',
            matches: [],
            includes: [],
            excludes: [],
            grants: [],
            connects: [],
            requires: [],
            runAt: 'document-idle',
          },
          effectiveMatches: ['https://game.granbluefantasy.jp/*'],
          warnings: [],
          sizeBytes: 100,
          updatedAt: 1,
        },
      ],
      error: null,
    })

    const wrapper = mount(UserscriptsCard, {
      global: { plugins: [pinia] },
    })

    const urlPlaceholder = translate('zh', 'settings.userscripts.urlPlaceholder')
    const toolbarLabel = translate('zh', 'settings.userscripts.toolbarButton')

    expect(wrapper.find(`input[placeholder="${urlPlaceholder}"]`).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Demo Script')
    expect(wrapper.text()).not.toContain(toolbarLabel)

    store.userscriptStatus.masterEnabled = true
    await wrapper.vm.$nextTick()

    expect(wrapper.find(`input[placeholder="${urlPlaceholder}"]`).exists()).toBe(true)
    expect(wrapper.text()).toContain('Demo Script')
    expect(wrapper.text()).toContain(toolbarLabel)

    store.userscriptStatus.masterEnabled = false
    await wrapper.vm.$nextTick()

    expect(wrapper.find(`input[placeholder="${urlPlaceholder}"]`).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Demo Script')
  })
})
