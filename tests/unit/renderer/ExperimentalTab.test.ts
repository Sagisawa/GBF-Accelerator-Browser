// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import ExperimentalTab from '@renderer/views/ExperimentalTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('ExperimentalTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('scrolls to UserscriptsCard on mount and when pendingExperimentalSection updates to userscripts', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.pendingExperimentalSection = 'userscripts'

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(ExperimentalTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            WindowBehaviorCard: true,
            UserscriptsCard: true,
            CustomExtensionsCard: true,
            DataBackupCard: true,
          },
        },
      })

      await nextTick()
      await nextTick()

      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(store.pendingExperimentalSection).toBeNull()

      store.pendingExperimentalSection = 'userscripts'
      await nextTick()
      await nextTick()

      expect(scrollSpy).toHaveBeenCalledTimes(2)
      expect(store.pendingExperimentalSection).toBeNull()

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })
})
