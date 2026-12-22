// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { createDefaultFloatingBallState } from '@shared/floatingBall'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import FloatingBallSettingsPanel from '@renderer/views/FloatingBallSettingsPanel.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('FloatingBallSettingsPanel.vue shortcuts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('records keyboard and mouse side button shortcuts, clears them, and warns on bookmark conflicts', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.floatingBallState = reactive(createDefaultFloatingBallState())
    store.bookmarkState = reactive({
      ...store.bookmarkState,
      list: [
        {
          id: 'bm-1',
          name: '副本列表',
          url: '#quest/assist',
          background: '#c96883',
          index: 1,
          parent: 0,
          keymap: 'Z',
        },
      ],
    })

    const updateIpcSpy = vi.fn(async (ballId: string, patch: { keymap?: string }) => {
      const next = {
        ...store.floatingBallState,
        balls: store.floatingBallState.balls.map((b) =>
          b.id === ballId && patch.keymap !== undefined ? { ...b, keymap: patch.keymap } : { ...b },
        ),
      }
      return next
    })
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { updateFloatingBall: updateIpcSpy },
    })

    const wrapper = mount(FloatingBallSettingsPanel, {
      global: { plugins: [pinia] },
    })

    const btn = wrapper.get('[data-testid="floating-ball-shortcut-btn-ball-1"]')
    expect(btn.text()).toContain('点击设置快捷键')

    // Click to enter capture mode, then press Escape to cancel without saving
    await btn.trigger('click')
    expect(btn.text()).toContain('请按下按键或鼠标侧键')
    await btn.trigger('keydown', { key: 'Escape', code: 'Escape' })
    expect(updateIpcSpy).not.toHaveBeenCalled()
    expect(btn.text()).toContain('点击设置快捷键')

    // Capture a keyboard shortcut colliding with an existing bookmark ("Z")
    await btn.trigger('click')
    await btn.trigger('keydown', { key: 'z', code: 'KeyZ' })
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateIpcSpy).toHaveBeenCalledWith('ball-1', { keymap: 'Z' })

    const conflict = wrapper.find('[data-testid="floating-ball-shortcut-conflict-ball-1"]')
    expect(conflict.exists()).toBe(true)
    expect(conflict.text()).toContain('副本列表')

    // Capture a mouse side button shortcut
    await btn.trigger('click')
    await btn.trigger('mousedown', { button: 3, altKey: true })
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateIpcSpy).toHaveBeenCalledWith('ball-1', { keymap: 'Alt+鼠标侧键1' })
    expect(btn.text()).toContain('Alt+鼠标下侧键')
    expect(wrapper.find('[data-testid="floating-ball-shortcut-conflict-ball-1"]').exists()).toBe(
      false,
    )

    // Clear shortcut
    await wrapper.get('[data-testid="floating-ball-shortcut-clear-ball-1"]').trigger('click')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateIpcSpy).toHaveBeenCalledWith('ball-1', { keymap: '' })
  })
})
