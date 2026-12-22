// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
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

  it('observes button resize changes for font-scale pill sync without duplicate observations', async () => {
    const observed = new Set<Element>()
    const observeSpy = vi.fn((el: Element) => {
      observed.add(el)
    })
    const unobserveSpy = vi.fn((el: Element) => {
      observed.delete(el)
    })
    const disconnectSpy = vi.fn(() => {
      observed.clear()
    })
    const resizeCallbacks: Array<() => void> = []
    const previousResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb)
      }
      observe = observeSpy
      unobserve = unobserveSpy
      disconnect = disconnectSpy
    } as unknown as typeof ResizeObserver

    try {
      const wrapper = mount(UiSegmentedControl, {
        props: {
          modelValue: 'b',
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ],
        },
      })
      await nextTick()

      const buttons = wrapper.findAll('button')
      const btnB = buttons[1]!.element as HTMLButtonElement
      let bLeft = 40
      let bWidth = 36
      Object.defineProperty(btnB, 'offsetLeft', { configurable: true, get: () => bLeft })
      Object.defineProperty(btnB, 'offsetWidth', { configurable: true, get: () => bWidth })

      // Container + 2 buttons are observed
      expect(observed.has(wrapper.element)).toBe(true)
      expect(observed.has(buttons[0]!.element)).toBe(true)
      expect(observed.has(btnB)).toBe(true)
      const initialObserveCount = observeSpy.mock.calls.length

      // Re-rendering with unchanged buttons must not re-observe existing nodes
      await wrapper.setProps({ disabled: true })
      await nextTick()
      expect(observeSpy.mock.calls.length).toBe(initialObserveCount)

      // Simulate font-scale widening button B
      bLeft = 56
      bWidth = 52
      resizeCallbacks.forEach((cb) => cb())
      await nextTick()

      const pill = wrapper.get('.liquid-pill')
      expect(pill.attributes('style')).toContain('width: 52px')
      expect(pill.attributes('style')).toContain('translate3d(56px, 0, 0)')

      wrapper.unmount()
      expect(disconnectSpy).toHaveBeenCalled()
    } finally {
      globalThis.ResizeObserver = previousResizeObserver
    }
  })
})
