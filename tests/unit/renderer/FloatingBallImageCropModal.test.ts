// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { translate } from '@shared/i18n'
import FloatingBallImageCropModal from '@renderer/components/ui/FloatingBallImageCropModal.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

function dispatchPointer(
  el: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  clientX: number,
  clientY: number,
  extra?: Partial<MouseEventInit>,
): void {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX,
    clientY,
    ...extra,
  }) as unknown as PointerEvent
  Object.defineProperty(ev, 'pointerId', { value: 1 })
  el.dispatchEvent(ev)
}

describe('FloatingBallImageCropModal.vue', () => {
  it('supports dragging borders/corners to resize, moving inside, 1:1 mode, reset, Use Original, Escape cancel, and confirm', async () => {
    // 400x200 image in 232x232 stage (padding=14): scale=0.51, image rect=(14, 65, 204, 102)
    const bitmap = { width: 400, height: 200, close: vi.fn() }
    const wrapper = mount(FloatingBallImageCropModal, {
      props: {
        bitmap,
        ballName: '古战场',
        ballColor: '#38bdf8',
        ballOpacity: 0.8,
        ballSaved: true,
      },
    })

    try {
      const stage = wrapper.get('[data-testid="floating-ball-crop-stage"]')
      const resetBtn = wrapper.get('[data-testid="floating-ball-crop-reset"]')
      expect(resetBtn.attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('256×128')

      // Drag right edge (x=218, y=116) inward by 102px -> width shrinks from 400 to 200 (200x200)
      dispatchPointer(stage.element, 'pointerdown', 218, 116)
      dispatchPointer(stage.element, 'pointermove', 116, 116)
      dispatchPointer(stage.element, 'pointerup', 116, 116)
      await wrapper.vm.$nextTick()

      expect(resetBtn.attributes('disabled')).toBeUndefined()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('200×200')

      // Drag inside crop box (x=65, y=116) right by 51px -> shifts sx from 0 to 100
      dispatchPointer(stage.element, 'pointerdown', 65, 116)
      dispatchPointer(stage.element, 'pointermove', 116, 116)
      dispatchPointer(stage.element, 'pointerup', 116, 116)
      await wrapper.vm.$nextTick()

      await wrapper.get('[data-testid="floating-ball-crop-confirm"]').trigger('click')
      const confirmed = wrapper.emitted('confirm')
      expect(confirmed).toHaveLength(1)
      expect(confirmed![0]![0]).toEqual({
        sx: 100,
        sy: 0,
        sWidth: 200,
        sHeight: 200,
        targetWidth: 200,
        targetHeight: 200,
      })

      // Reset returns to full free image (256x128)
      await resetBtn.trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('256×128')
      expect(resetBtn.attributes('disabled')).toBeDefined()

      // Switch to 1:1 mode snaps full 400x200 box to centered 200x200 (200x200)
      await wrapper.get('[data-testid="floating-ball-crop-aspect-mode"] button[data-label="1:1"]').trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('200×200')
      expect(resetBtn.attributes('disabled')).toBeUndefined()

      // Arrow key moves crop box horizontally without throwing
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-testid="floating-ball-crop-confirm"]').trigger('click')
      const afterNudge = wrapper.emitted('confirm')![1]![0] as { sx: number; sWidth: number; sHeight: number }
      expect(afterNudge.sx).toBeGreaterThan(100)
      expect(afterNudge.sWidth).toBe(200)
      expect(afterNudge.sHeight).toBe(200)

      // Arrow keys are ignored while dragging a border or while submitting
      dispatchPointer(stage.element, 'pointerdown', 65, 116)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      dispatchPointer(stage.element, 'pointerup', 65, 116)
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-testid="floating-ball-crop-confirm"]').trigger('click')
      const afterDragKeyAttempt = wrapper.emitted('confirm')![2]![0] as { sx: number }
      expect(afterDragKeyAttempt.sx).toBe(afterNudge.sx)

      await wrapper.setProps({ submitting: true })
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
      await wrapper.setProps({ submitting: false })
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-testid="floating-ball-crop-confirm"]').trigger('click')
      const afterSubmittingKeyAttempt = wrapper.emitted('confirm')![3]![0] as { sx: number }
      expect(afterSubmittingKeyAttempt.sx).toBe(afterNudge.sx)

      // Resetting while a drag is in progress cleanly ends the drag so stale pointermove does not overwrite reset box
      dispatchPointer(stage.element, 'pointerdown', 165, 116)
      await resetBtn.trigger('click')
      dispatchPointer(stage.element, 'pointermove', 200, 116)
      dispatchPointer(stage.element, 'pointerup', 200, 116)
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('256×128')
      expect(resetBtn.attributes('disabled')).toBeDefined()

      // Frameless live preview has no glass box border; Use Original emits use-original
      expect(
        wrapper.get('[data-testid="floating-ball-crop-live-preview"]').classes(),
      ).not.toContain('border')
      await wrapper.get('[data-testid="floating-ball-crop-use-original"]').trigger('click')
      expect(wrapper.emitted('use-original')).toHaveLength(1)

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('cancel')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })
})
