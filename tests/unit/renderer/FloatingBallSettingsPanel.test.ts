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

  it('records bare right-click, suppresses contextmenu, rejects modified right-click, and toggles gesture hint', async () => {
    const updateIpcSpy = vi.fn(async (ballId: string, patch: { keymap?: string }) => ({
      ...store.floatingBallState,
      balls: store.floatingBallState.balls.map((b) =>
        b.id === ballId && patch.keymap !== undefined ? { ...b, keymap: patch.keymap } : { ...b },
      ),
    }))
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        setEngineLogStreamActive: vi.fn(),
        updateFloatingBall: updateIpcSpy,
      },
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.floatingBallState = reactive(createDefaultFloatingBallState())
    store.gestureConfig = reactive({ ...store.gestureConfig, enabled: true })

    const wrapper = mount(FloatingBallSettingsPanel, {
      global: { plugins: [pinia] },
    })

    const btn = wrapper.get('[data-testid="floating-ball-shortcut-btn-ball-1"]')

    // Shift + Right-Click is rejected while recording and its contextmenu is suppressed
    await btn.trigger('click')
    await btn.trigger('mousedown', { button: 2, shiftKey: true })
    expect(updateIpcSpy).not.toHaveBeenCalled()
    const shiftCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    btn.element.dispatchEvent(shiftCtx)
    expect(shiftCtx.defaultPrevented).toBe(true)

    // Bare Right-Click held longer than 400ms still suppresses paired contextmenu on release
    const baseNow = Date.now() + 1000
    const nowSpy = vi.spyOn(Date, 'now')
    try {
      nowSpy.mockReturnValue(baseNow)
      await btn.trigger('mousedown', { button: 2 })
      nowSpy.mockReturnValue(baseNow + 650)
      window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true, cancelable: true }))
      const rightCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      btn.element.dispatchEvent(rightCtx)
      expect(rightCtx.defaultPrevented).toBe(true)
    } finally {
      nowSpy.mockRestore()
    }
    await Promise.resolve()
    await wrapper.vm.$nextTick()

    expect(updateIpcSpy).toHaveBeenCalledWith('ball-1', { keymap: '鼠标右键' })
    expect(btn.text()).toContain('鼠标右键')

    // Dynamic hint reflects Mouse Gestures enabled vs disabled
    const hint = wrapper.get('[data-testid="floating-ball-shortcut-rightclick-hint-ball-1"]')
    expect(hint.text()).toContain(
      translate('zh', 'settings.floatingBall.shortcutRightClickWithGestures'),
    )

    store.gestureConfig.enabled = false
    await wrapper.vm.$nextTick()
    expect(hint.text()).toContain(translate('zh', 'settings.floatingBall.shortcutRightClickDirect'))

    wrapper.unmount()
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

  it('edits floating ball size (overlay only) and icon / short text with IME safety and live preview', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.floatingBallState = reactive(createDefaultFloatingBallState())

    const updateSpy = vi
      .spyOn(store, 'updateFloatingBall')
      .mockImplementation(async (ballId, patch) => {
        store.floatingBallState = {
          ...store.floatingBallState,
          balls: store.floatingBallState.balls.map((ball) => {
            if (ball.id !== ballId) return ball
            return {
              ...ball,
              ...(patch.displayMode !== undefined ? { displayMode: patch.displayMode } : {}),
              ...(patch.size !== undefined ? { size: patch.size === 46 ? undefined : patch.size } : {}),
              ...(patch.icon !== undefined ? { icon: patch.icon === 'default' ? undefined : patch.icon } : {}),
              ...(patch.iconText !== undefined ? { iconText: patch.iconText || undefined } : {}),
            }
          }),
        }
        return store.floatingBallState
      })

    const wrapper = mount(FloatingBallSettingsPanel, { global: { plugins: [pinia] } })

    // Overlay mode shows size range slider with default 46px and no reset button yet
    expect(wrapper.get('[data-testid="floating-ball-size-value-ball-1"]').text()).toBe('46px')
    expect(wrapper.find('[data-testid="floating-ball-size-reset-ball-1"]').exists()).toBe(false)

    // Update size via range input -> shows reset button -> reset restores 46px
    const sizeRange = wrapper.get('[data-testid="floating-ball-size-range-ball-1"]')
    await sizeRange.setValue('56')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateSpy).toHaveBeenCalledWith('ball-1', { size: 56 })
    expect(wrapper.get('[data-testid="floating-ball-size-value-ball-1"]').text()).toBe('56px')

    await wrapper.get('[data-testid="floating-ball-size-reset-ball-1"]').trigger('click')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateSpy).toHaveBeenCalledWith('ball-1', { size: 46 })

    // Expand icon picker, pick preset icon 'flame'
    await wrapper.get('[data-testid="floating-ball-icon-toggle-ball-1"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="floating-ball-icon-editor-ball-1"]').exists()).toBe(true)

    await wrapper.get('[data-testid="floating-ball-icon-option-ball-1-flame"]').trigger('click')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateSpy).toHaveBeenCalledWith('ball-1', { icon: 'flame', iconText: '' })
    expect(wrapper.get('[data-testid="floating-ball-icon-toggle-ball-1"]').text().trim()).toBe('')
    expect(
      wrapper.get('[data-testid="floating-ball-icon-option-ball-1-flame"]').attributes('title'),
    ).toBeUndefined()
    expect(wrapper.get('[data-testid="floating-ball-preview-ball-1"]').find('svg').exists()).toBe(
      true,
    )

    // IME composition does not commit intermediate pinyin until compositionend,
    // and background state broadcasts must not wipe the in-progress draft
    updateSpy.mockClear()
    const textInput = wrapper.get('[data-testid="floating-ball-icon-text-input-ball-1"]')
    await textInput.trigger('focus')
    await textInput.trigger('compositionstart')
    ;(textInput.element as HTMLInputElement).value = 'gu'
    await textInput.trigger('input')
    expect(updateSpy).not.toHaveBeenCalled()

    store.floatingBallState.balls[0]!.savedUrl = 'https://game.granbluefantasy.jp/#mypage'
    await wrapper.vm.$nextTick()
    expect((textInput.element as HTMLInputElement).value).toBe('gu')

    ;(textInput.element as HTMLInputElement).value = '古战场'
    await textInput.trigger('compositionend')
    await textInput.trigger('blur')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateSpy).toHaveBeenCalledWith('ball-1', { icon: 'default', iconText: '古' })
    expect(wrapper.get('[data-testid="floating-ball-preview-ball-1"]').text()).toContain('古')

    // Reset icon back to default orb
    await wrapper.get('[data-testid="floating-ball-icon-reset-ball-1"]').trigger('click')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateSpy).toHaveBeenCalledWith('ball-1', { icon: 'default', iconText: '' })

    // Rapid type -> backspace while IPC is still in flight must still emit the clearing update
    const delayed: { resolve?: () => void } = {}
    updateSpy.mockClear()
    updateSpy.mockImplementationOnce(
      (ballId, patch) =>
        new Promise((resolve) => {
          delayed.resolve = () => {
            store.floatingBallState = {
              ...store.floatingBallState,
              balls: store.floatingBallState.balls.map((ball) =>
                ball.id === ballId ? { ...ball, iconText: patch.iconText || undefined } : ball,
              ),
            }
            resolve(store.floatingBallState)
          }
        }),
    )
    const rapidInput = wrapper.get('[data-testid="floating-ball-icon-text-input-ball-1"]')
    await rapidInput.trigger('focus')
    ;(rapidInput.element as HTMLInputElement).value = 'A'
    await rapidInput.trigger('input')
    expect(updateSpy).toHaveBeenNthCalledWith(1, 'ball-1', { icon: 'default', iconText: 'A' })
    // Store still has iconText === undefined because IPC #1 has not settled yet
    ;(rapidInput.element as HTMLInputElement).value = ''
    await rapidInput.trigger('input')
    expect(updateSpy).toHaveBeenNthCalledWith(2, 'ball-1', { iconText: '' })
    delayed.resolve?.()
    await Promise.resolve()
    await rapidInput.trigger('blur')
    await wrapper.vm.$nextTick()

    // Interrupted IME blur (without compositionend) must not commit raw pinyin or wipe preset icon
    await wrapper.get('[data-testid="floating-ball-icon-option-ball-1-flame"]').trigger('click')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    updateSpy.mockClear()
    await rapidInput.trigger('focus')
    await rapidInput.trigger('compositionstart')
    ;(rapidInput.element as HTMLInputElement).value = 'gu'
    await rapidInput.trigger('input')
    await rapidInput.trigger('blur')
    await wrapper.vm.$nextTick()
    expect(updateSpy).not.toHaveBeenCalled()
    expect((rapidInput.element as HTMLInputElement).value).toBe('')
    expect(store.floatingBallState.balls[0]?.icon).toBe('flame')

    // Switching to toolbar mode hides size range but keeps icon picker available
    store.floatingBallState.balls[0]!.displayMode = 'toolbar'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="floating-ball-size-range-ball-1"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="floating-ball-icon-toggle-ball-1"]').exists()).toBe(true)

    // External removal of the expanded ball cleanly resets expanded icon picker state
    store.floatingBallState = { ...store.floatingBallState, balls: [] }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="floating-ball-icon-editor-ball-1"]').exists()).toBe(false)

    wrapper.unmount()
  })
})
