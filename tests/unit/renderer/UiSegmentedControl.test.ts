// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UiSegmentedControl from '@renderer/components/ui/UiSegmentedControl.vue'

describe('UiSegmentedControl.vue', () => {
  it('renders proportional flex options and emits updates on click', async () => {
    const wrapper = mount(UiSegmentedControl, {
      props: {
        modelValue: 'alt',
        size: 'xs',
        options: [
          { value: 'off', label: '关闭' },
          { value: 'alt', label: 'Option (⌥)' },
          { value: 'control', label: 'Control (⌃)' },
          { value: 'toString', label: 'Prototype Key Safe' },
        ],
      },
    })

    const container = wrapper.element as HTMLElement
    expect(container.className).toContain('flex')
    expect(container.className).toContain('max-w-full')

    const buttons = wrapper.findAll('button')
    expect(buttons).toHaveLength(4)
    for (const btn of buttons) {
      expect(btn.classes()).toContain('flex-auto')
      expect(btn.classes()).toContain('min-w-0')
    }
    expect(buttons[1]!.classes()).toContain('font-bold')

    await buttons[2]!.trigger('click')
    await buttons[3]!.trigger('click')
    const emitted = wrapper.emitted('update:modelValue')
    expect(emitted).toBeTruthy()
    expect(emitted![0]![0]).toBe('control')
    expect(emitted![1]![0]).toBe('toString')

    wrapper.unmount()
  })
})
