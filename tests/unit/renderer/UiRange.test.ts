// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UiRange from '@renderer/components/ui/UiRange.vue'

describe('UiRange.vue', () => {
  it('computes --range-ratio from modelValue and min/max and updates immediately on input', async () => {
    const wrapper = mount(UiRange, {
      props: {
        modelValue: 0.5,
        min: 0,
        max: 1,
        step: 0.05,
      },
    })

    const input = wrapper.get('input[type="range"]')
    expect((input.element as HTMLInputElement).style.getPropertyValue('--range-ratio')).toBe('0.5')

    await input.setValue('0.8')
    expect(wrapper.emitted('update:modelValue')).toEqual([[0.8]])
    expect((input.element as HTMLInputElement).style.getPropertyValue('--range-ratio')).toBe('0.8')

    await wrapper.setProps({ modelValue: 0 })
    expect((input.element as HTMLInputElement).style.getPropertyValue('--range-ratio')).toBe('0')

    wrapper.unmount()
  })

  it('handles non-zero min bounds and clamping safely', () => {
    const wrapper = mount(UiRange, {
      props: {
        modelValue: 1.5,
        min: 0.5,
        max: 2.5,
        step: 0.05,
      },
    })

    const input = wrapper.get('input[type="range"]')
    expect((input.element as HTMLInputElement).style.getPropertyValue('--range-ratio')).toBe('0.5')
    wrapper.unmount()
  })
})
