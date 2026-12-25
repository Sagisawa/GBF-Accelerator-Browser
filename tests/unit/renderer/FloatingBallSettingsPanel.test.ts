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

  it('switches displayMode per ball between overlay and toolbar and hides overlay-only controls for pinned balls', async () => {
    const updateBallSpy = vi.fn(
      async (ballId: string, patch: { displayMode?: 'overlay' | 'toolbar' }) => ({
        ...store.floatingBallState,
        balls: store.floatingBallState.balls.map((b) =>
          b.id === ballId && patch.displayMode !== undefined
            ? { ...b, displayMode: patch.displayMode }
            : { ...b },
        ),
      }),
    )
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        setEngineLogStreamActive: vi.fn(),
        updateFloatingBall: updateBallSpy,
      },
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.floatingBallState = reactive(createDefaultFloatingBallState())

    const wrapper = mount(FloatingBallSettingsPanel, {
      global: { plugins: [pinia] },
    })

    // Default overlay mode shows glass density slider and reset-position button
    expect(wrapper.text()).toContain(translate('zh', 'settings.floatingBall.title'))
    expect(wrapper.text()).toContain(translate('zh', 'settings.floatingBall.opacityLabel'))
    expect(wrapper.text()).toContain(translate('zh', 'settings.floatingBall.resetPosBtn'))

    const segmented = wrapper.get('[data-testid="floating-ball-display-mode-ball-1"]')
    const toolbarOpt = segmented.find(
      `button[data-label="${translate('zh', 'settings.floatingBall.displayModeToolbar')}"]`,
    )
    expect(toolbarOpt.exists()).toBe(true)

    await toolbarOpt.trigger('click')
    await Promise.resolve()
    await wrapper.vm.$nextTick()

    expect(updateBallSpy).toHaveBeenCalledWith('ball-1', { displayMode: 'toolbar' })
    expect(wrapper.text()).toContain(translate('zh', 'settings.floatingBall.colorLabelToolbar'))
    expect(wrapper.text()).not.toContain(translate('zh', 'settings.floatingBall.opacityLabel'))
    expect(wrapper.text()).not.toContain(translate('zh', 'settings.floatingBall.resetPosBtn'))
  })

  it('never deletes a floating ball on double-clicking the delete trigger without clicking confirm', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.floatingBallState = {
      enabled: true,
      reloadOnSameUrl: false,
      balls: [
        {
          id: 'ball-1',
          name: 'Ball 1',
          enabled: true,
          displayMode: 'overlay',
          color: '#38bdf8',
          opacity: 0.78,
          keymap: '',
          position: { xRatio: 0.8, yRatio: 0.5 },
          savedUrl: null,
          savedAt: null,
        },
      ],
    }
    const removeSpy = vi.spyOn(store, 'removeFloatingBall').mockResolvedValue(store.floatingBallState)

    const wrapper = mount(FloatingBallSettingsPanel, { global: { plugins: [pinia] } })
    const deleteTrigger = wrapper.get('[data-testid="floating-ball-delete-btn"]')

    // Clicking the trigger opens confirmation; clicking it again toggles it closed without deleting
    await deleteTrigger.trigger('click')
    expect(wrapper.find('[data-testid="floating-ball-delete-confirm"]').exists()).toBe(true)
    await deleteTrigger.trigger('click')
    expect(wrapper.find('[data-testid="floating-ball-delete-confirm"]').exists()).toBe(false)
    expect(removeSpy).not.toHaveBeenCalled()

    // Only clicking the confirm action deletes
    await deleteTrigger.trigger('click')
    await wrapper.get('[data-testid="floating-ball-delete-confirm"]').trigger('click')
    expect(removeSpy).toHaveBeenCalledWith('ball-1')

    wrapper.unmount()
  })
})
