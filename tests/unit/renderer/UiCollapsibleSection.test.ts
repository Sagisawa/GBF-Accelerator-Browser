// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UiCollapsibleSection from '@renderer/components/ui/UiCollapsibleSection.vue'

describe('UiCollapsibleSection.vue', () => {
  it('starts collapsed with summary pill and toggles aria-expanded on click', async () => {
    const wrapper = mount(UiCollapsibleSection, {
      props: {
        title: 'Advanced Tuning',
        summary: '100% · 0px',
      },
      slots: {
        default: '<div data-testid="inner-content">Inner control</div>',
      },
    })

    const trigger = wrapper.get('[data-testid="collapsible-trigger"]')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(trigger.text()).toContain('Advanced Tuning')
    expect(trigger.text()).toContain('100% · 0px')
    // Default keepMounted=true hides body via v-show while keeping DOM mounted
    expect((wrapper.get('[data-testid="collapsible-body"]').element as HTMLElement).style.display).toBe('none')

    await trigger.trigger('click')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect((wrapper.get('[data-testid="collapsible-body"]').element as HTMLElement).style.display).toBe('')
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])

    wrapper.unmount()
  })

  it('unmounts body when keepMounted is false and supports controlled modelValue', async () => {
    const wrapper = mount(UiCollapsibleSection, {
      props: {
        modelValue: false,
        title: 'Danger Zone',
        tone: 'danger',
        keepMounted: false,
      },
      slots: {
        default: '<button data-testid="danger-btn">Clear All</button>',
      },
    })

    expect(wrapper.find('[data-testid="danger-btn"]').exists()).toBe(false)
    await wrapper.get('[data-testid="collapsible-trigger"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])

    await wrapper.setProps({ modelValue: true })
    expect(wrapper.find('[data-testid="danger-btn"]').exists()).toBe(true)

    wrapper.unmount()
  })
})
