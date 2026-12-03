// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import WindowBehaviorCard from '@renderer/views/settings/WindowBehaviorCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('WindowBehaviorCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('displays Command+Shift+B on macOS and Ctrl+Shift+B on Windows without colliding with Boss Key presets', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'darwin',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('极简沉浸模式 (Command+Shift+B)')
    expect(wrapper.text()).toContain('Command+Shift+H')
    expect(wrapper.text()).not.toContain('Alt+Shift+H')

    store.appMeta.platform = 'win32'
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('极简沉浸模式 (Ctrl+Shift+B)')
    expect(wrapper.text()).toContain('Ctrl+Shift+H')
    expect(wrapper.text()).not.toContain('Alt+Shift+H')
  })
})
