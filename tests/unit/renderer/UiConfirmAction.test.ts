// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import UiConfirmAction from '@renderer/components/ui/UiConfirmAction.vue'
import UiStatusLiveRegion from '@renderer/components/ui/UiStatusLiveRegion.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

import { vi } from 'vitest'

describe('UiConfirmAction.vue', () => {
  it('focuses cancel on open, cancels on Escape and restores focus to trigger button', async () => {
    const onConfirm = vi.fn()
    const Host = defineComponent({
      components: { UiConfirmAction },
      setup() {
        const open = ref(false)
        return { open, onConfirm }
      },
      template: `
        <div>
          <button type="button" data-testid="trigger-btn" @click="open = true">Delete</button>
          <UiConfirmAction
            :open="open"
            tone="rose"
            title="Confirm delete"
            description="Cannot be undone"
            confirm-label="Delete now"
            @cancel="open = false"
            @confirm="onConfirm"
          />
        </div>
      `,
    })

    const wrapper = mount(Host, { attachTo: document.body })
    try {
      const trigger = wrapper.get('[data-testid="trigger-btn"]')
      ;(trigger.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(trigger.element)

      await trigger.trigger('click')
      await nextTick()

      const dialog = wrapper.get('[role="alertdialog"]')
      expect(dialog.text()).toContain('Confirm delete')
      const cancelBtn = wrapper.get('[data-confirm-cancel="true"]')
      expect(document.activeElement).toBe(cancelBtn.element)

      // IME composing Escape must be ignored
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }))
      await nextTick()
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)

      // Normal Escape cancels and restores focus to the trigger button
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await nextTick()
      await nextTick()
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
      expect(document.activeElement).toBe(trigger.element)
      expect(onConfirm).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('emits confirm on accept click and blocks confirm/cancel while loading', async () => {
    const wrapper = mount(UiConfirmAction, {
      props: {
        open: true,
        tone: 'amber',
        description: 'Reset defaults?',
        confirmLabel: 'Confirm Reset',
        loading: false,
      },
    })

    await wrapper.get('[data-confirm-accept="true"]').trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)

    await wrapper.setProps({ loading: true })
    await wrapper.get('[data-confirm-accept="true"]').trigger('click')
    await wrapper.get('[data-confirm-cancel="true"]').trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toBeUndefined()

    wrapper.unmount()
  })

  it('clears UiStatusLiveRegion announcement when status resets so repeated messages re-announce', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const wrapper = mount(UiStatusLiveRegion, { global: { plugins: [pinia] } })

    store.statusMessage = 'Cache cleared'
    await nextTick()
    expect(wrapper.get('[data-testid="shell-status-live-region"]').text()).toBe('Cache cleared')

    store.statusMessage = null
    await nextTick()
    expect(wrapper.get('[data-testid="shell-status-live-region"]').text()).toBe('')

    store.statusMessage = 'Cache cleared'
    await nextTick()
    expect(wrapper.get('[data-testid="shell-status-live-region"]').text()).toBe('Cache cleared')

    wrapper.unmount()
  })
})
