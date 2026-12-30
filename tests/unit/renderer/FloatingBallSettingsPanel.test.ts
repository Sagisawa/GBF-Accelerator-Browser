// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { createDefaultFloatingBallState } from '@shared/floatingBall'
import { translate } from '@shared/i18n'
import * as floatingBallImagePrep from '@renderer/lib/floatingBallImagePrep'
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

    // Update size via range input (up to 200px max) -> shows reset button -> reset restores 46px
    const sizeRange = wrapper.get('[data-testid="floating-ball-size-range-ball-1"]')
    expect(sizeRange.attributes('max')).toBe('200')
    await sizeRange.setValue('200')
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(updateSpy).toHaveBeenCalledWith('ball-1', { size: 200 })
    expect(wrapper.get('[data-testid="floating-ball-size-value-ball-1"]').text()).toBe('200px')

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

  it('uploads custom local images through interactive crop modal, surfaces errors, supports clearing/resetting, and stays mutually exclusive with icon/text', async () => {
    const imgUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.floatingBallState = reactive(createDefaultFloatingBallState())

    const updateSpy = vi.fn(
      async (
        ballId: string,
        patch: { icon?: string; iconText?: string; iconImage?: '' },
      ) => {
        store.floatingBallState = {
          ...store.floatingBallState,
          balls: store.floatingBallState.balls.map((ball) => {
            if (ball.id !== ballId) return ball
            const next = { ...ball }
            if (patch.iconImage === '' || patch.icon !== undefined || patch.iconText) {
              delete next.iconImage
            }
            if (patch.icon !== undefined) {
              if (patch.icon === 'default') delete next.icon
              else next.icon = patch.icon as typeof ball.icon
            }
            if (patch.iconText !== undefined) {
              if (patch.iconText) next.iconText = patch.iconText
              else delete next.iconText
            }
            return next
          }),
        }
        return store.floatingBallState
      },
    )
    const setIconImageSpy = vi.fn(
      async (ballId: string, _bytes: Uint8Array, _options?: { preserveAspect?: boolean }) => {
        store.floatingBallState = {
          ...store.floatingBallState,
          balls: store.floatingBallState.balls.map((ball) =>
            ball.id === ballId
              ? { ...ball, icon: undefined, iconText: undefined, iconImage: imgUrl }
              : ball,
          ),
        }
        return { ok: true, state: store.floatingBallState }
      },
    )
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        setEngineLogStreamActive: vi.fn(),
        updateFloatingBall: updateSpy,
        setFloatingBallIconImage: setIconImageSpy,
      },
    })

    const inspectDirectGifSpy = vi
      .spyOn(floatingBallImagePrep, 'inspectDirectGifUpload')
      .mockResolvedValue({ kind: 'notGif' })
    const inspectDirectSpy = vi.spyOn(floatingBallImagePrep, 'inspectDirectPngUpload')
    const decodeSpy = vi.spyOn(floatingBallImagePrep, 'decodeFloatingBallUploadBitmap')
    const exportSpy = vi.spyOn(floatingBallImagePrep, 'exportCropBoxFloatingBallPng')
    const exportOriginalSpy = vi.spyOn(floatingBallImagePrep, 'exportOriginalFloatingBallPng')
    const wrapper = mount(FloatingBallSettingsPanel, {
      global: { plugins: [pinia] },
    })

    try {
      await wrapper.get('[data-testid="floating-ball-icon-toggle-ball-1"]').trigger('click')
      await wrapper.vm.$nextTick()

      const fileInput = wrapper.get('[data-testid="floating-ball-icon-file-input"]')
        .element as HTMLInputElement
      const selectFile = async (file: File) => {
        Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] })
        fileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await flushPromises()
        await wrapper.vm.$nextTick()
      }

      // 1. Oversize / unsupported upload error renders inline alert without opening crop modal
      decodeSpy.mockResolvedValueOnce({ ok: false, errorCode: 'tooLarge' })
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File(['x'], 'big.webp', { type: 'image/webp' }))
      expect(setIconImageSpy).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="floating-ball-icon-image-error-ball-1"]').text()).toContain(
        '8 MB',
      )

      // 2. Selecting a valid file opens the crop modal; cancelling closes modal & frees bitmap without IPC
      const cancelBitmapClose = vi.fn()
      decodeSpy.mockResolvedValueOnce({
        ok: true,
        bitmap: { width: 400, height: 200, close: cancelBitmapClose },
      })
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File(['x'], 'char.webp', { type: 'image/webp' }))
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(true)
      // Crop modal backdrop must live outside .panel-scroll so .panel-scroll > * max-width never clips it
      expect(
        wrapper.get('[data-testid="floating-ball-crop-backdrop"]').element.closest('.panel-scroll'),
      ).toBeNull()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('256×128')

      await wrapper.get('[data-testid="floating-ball-crop-cancel"]').trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)
      expect(cancelBitmapClose).toHaveBeenCalledTimes(1)
      expect(setIconImageSpy).not.toHaveBeenCalled()

      // 3. Switching to 1:1 -> reset -> dragging right border inward exports exact rectangular crop with preserveAspect
      const confirmBitmapClose = vi.fn()
      const preparedBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
      decodeSpy.mockResolvedValueOnce({
        ok: true,
        bitmap: { width: 400, height: 200, close: confirmBitmapClose },
      })
      exportSpy.mockResolvedValueOnce({ ok: true, bytes: preparedBytes })
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File(['x'], 'char.webp', { type: 'image/webp' }))

      // Toggle 1:1 -> Reset -> Drag right border (x=218) left by 102px to 200x200
      await wrapper
        .get('[data-testid="floating-ball-crop-aspect-mode"] button[data-label="1:1"]')
        .trigger('click')
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('200×200')
      await wrapper.get('[data-testid="floating-ball-crop-reset"]').trigger('click')
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('256×128')

      const cropStage = wrapper.get('[data-testid="floating-ball-crop-stage"]').element
      const makePtr = (type: string, x: number, y: number) => {
        const ev = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }) as unknown as PointerEvent
        Object.defineProperty(ev, 'pointerId', { value: 1 })
        return ev
      }
      cropStage.dispatchEvent(makePtr('pointerdown', 218, 116))
      cropStage.dispatchEvent(makePtr('pointermove', 116, 116))
      cropStage.dispatchEvent(makePtr('pointerup', 116, 116))
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="floating-ball-crop-size-value"]').text()).toBe('200×200')

      await wrapper.get('[data-testid="floating-ball-crop-confirm"]').trigger('click')
      await flushPromises()
      await wrapper.vm.$nextTick()

      expect(exportSpy).toHaveBeenCalledWith(
        expect.objectContaining({ width: 400, height: 200 }),
        { sx: 0, sy: 0, sWidth: 200, sHeight: 200, targetWidth: 200, targetHeight: 200 },
      )
      expect(setIconImageSpy).toHaveBeenCalledWith('ball-1', preparedBytes, {
        preserveAspect: true,
      })
      expect(confirmBitmapClose).toHaveBeenCalledTimes(1)
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="floating-ball-icon-image-error-ball-1"]').exists()).toBe(
        false,
      )
      expect(
        wrapper.get('[data-testid="floating-ball-preview-image-ball-1"] img').attributes('src'),
      ).toBe(imgUrl)
      expect(
        wrapper.get('[data-testid="floating-ball-icon-thumb-ball-1"] img').attributes('src'),
      ).toBe(imgUrl)

      // 4. Clear button removes custom image via iconImage: ''
      await wrapper.get('[data-testid="floating-ball-icon-image-clear-ball-1"]').trigger('click')
      await flushPromises()
      await wrapper.vm.$nextTick()
      expect(updateSpy).toHaveBeenCalledWith('ball-1', { iconImage: '' })
      expect(wrapper.find('[data-testid="floating-ball-preview-image-ball-1"]').exists()).toBe(false)

      // 5. Main-process errorCode surfaces translated error message and still closes crop modal & bitmap
      const errBitmapClose = vi.fn()
      decodeSpy.mockResolvedValueOnce({
        ok: true,
        bitmap: { width: 128, height: 128, close: errBitmapClose },
      })
      exportSpy.mockResolvedValueOnce({ ok: true, bytes: preparedBytes })
      setIconImageSpy.mockResolvedValueOnce({
        ok: false,
        state: store.floatingBallState,
        errorCode: 'encodeFailed',
      } as never)
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File(['x'], 'noisy.png', { type: 'image/png' }))
      await wrapper.get('[data-testid="floating-ball-crop-confirm"]').trigger('click')
      await flushPromises()
      await wrapper.vm.$nextTick()

      expect(errBitmapClose).toHaveBeenCalledTimes(1)
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="floating-ball-icon-image-error-ball-1"]').text()).toContain(
        translate('zh', 'settings.floatingBall.iconImageErrEncode'),
      )

      // 6. Picking preset icon clears error and switches cleanly
      await wrapper.get('[data-testid="floating-ball-icon-option-ball-1-star"]').trigger('click')
      await flushPromises()
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="floating-ball-icon-image-error-ball-1"]').exists()).toBe(
        false,
      )

      // 7. Ready <= 256px static PNG applies directly without opening crop modal or calling decodeBitmap
      const rawSmallPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
      inspectDirectSpy.mockResolvedValueOnce({
        eligible: true,
        bytes: rawSmallPng,
        dims: { width: 96, height: 72 },
      })
      decodeSpy.mockClear()
      setIconImageSpy.mockClear()
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File([rawSmallPng], 'chibi.png', { type: 'image/png' }))
      expect(decodeSpy).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)
      expect(setIconImageSpy).toHaveBeenCalledWith('ball-1', rawSmallPng, { preserveAspect: true })
      // Custom image preview renders frameless (no outer glass border)
      expect(wrapper.get('[data-testid="floating-ball-preview-ball-1"]').classes()).not.toContain(
        'border',
      )

      // 8. Larger image opened in crop modal supports "Use Original" preserving aspect ratio
      const originalBitmapClose = vi.fn()
      const originalExportBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7])
      inspectDirectSpy.mockResolvedValueOnce({ eligible: false })
      decodeSpy.mockResolvedValueOnce({
        ok: true,
        bitmap: { width: 400, height: 200, close: originalBitmapClose },
      })
      exportOriginalSpy.mockResolvedValueOnce({ ok: true, bytes: originalExportBytes })
      setIconImageSpy.mockClear()
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File(['x'], 'wide-stamp.png', { type: 'image/png' }))
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(true)
      await wrapper.get('[data-testid="floating-ball-crop-use-original"]').trigger('click')
      await flushPromises()
      await wrapper.vm.$nextTick()
      expect(exportOriginalSpy).toHaveBeenCalledTimes(1)
      expect(setIconImageSpy).toHaveBeenCalledWith('ball-1', originalExportBytes, {
        preserveAspect: true,
      })
      expect(originalBitmapClose).toHaveBeenCalledTimes(1)
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)

      // 9. Multi-frame animated GIF applies directly without crop modal and shows inline performance notice
      const gifDataUrl =
        'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
      const rawGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
      inspectDirectGifSpy.mockResolvedValueOnce({
        kind: 'directGif',
        bytes: rawGif,
        dims: { width: 128, height: 128 },
        frameCount: 12,
      })
      setIconImageSpy.mockImplementationOnce(async (ballId: string) => {
        store.floatingBallState = {
          ...store.floatingBallState,
          balls: store.floatingBallState.balls.map((ball) =>
            ball.id === ballId
              ? { ...ball, icon: undefined, iconText: undefined, iconImage: gifDataUrl }
              : ball,
          ),
        }
        return { ok: true, state: store.floatingBallState }
      })
      decodeSpy.mockClear()
      setIconImageSpy.mockClear()
      expect(
        wrapper.find('[data-testid="floating-ball-icon-gif-perf-hint-ball-1"]').exists(),
      ).toBe(false)
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File([rawGif], 'dance.gif', { type: 'image/gif' }))
      expect(decodeSpy).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(false)
      expect(setIconImageSpy).toHaveBeenCalledWith('ball-1', rawGif, { preserveAspect: true })
      expect(
        wrapper.get('[data-testid="floating-ball-icon-gif-perf-hint-ball-1"]').text(),
      ).toContain(translate('zh', 'settings.floatingBall.iconImageGifPerfHint'))

      // 10. Oversized animated GIF displays dedicated GIF limit error
      inspectDirectGifSpy.mockResolvedValueOnce({ kind: 'error', errorCode: 'gifLimitExceeded' })
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File([rawGif], 'huge.gif', { type: 'image/gif' }))
      expect(wrapper.get('[data-testid="floating-ball-icon-image-error-ball-1"]').text()).toContain(
        translate('zh', 'settings.floatingBall.iconImageErrGifLimit'),
      )

      // 11. Single-frame static GIF routes into normal crop modal; clearing image hides GIF performance notice
      const staticGifClose = vi.fn()
      inspectDirectGifSpy.mockResolvedValueOnce({ kind: 'staticGif' })
      decodeSpy.mockResolvedValueOnce({
        ok: true,
        bitmap: { width: 200, height: 200, close: staticGifClose },
      })
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')
      await selectFile(new File([rawGif], 'still.gif', { type: 'image/gif' }))
      expect(wrapper.find('[data-testid="floating-ball-crop-modal"]').exists()).toBe(true)
      await wrapper.get('[data-testid="floating-ball-crop-cancel"]').trigger('click')
      await wrapper.vm.$nextTick()
      expect(staticGifClose).toHaveBeenCalledTimes(1)

      await wrapper.get('[data-testid="floating-ball-icon-image-clear-ball-1"]').trigger('click')
      await flushPromises()
      await wrapper.vm.$nextTick()
      expect(
        wrapper.find('[data-testid="floating-ball-icon-gif-perf-hint-ball-1"]').exists(),
      ).toBe(false)
    } finally {
      inspectDirectGifSpy.mockRestore()
      inspectDirectSpy.mockRestore()
      decodeSpy.mockRestore()
      exportSpy.mockRestore()
      exportOriginalSpy.mockRestore()
      wrapper.unmount()
    }
  })

  it('closes decoded ImageBitmap if panel unmounts while async decode is still in flight', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS, language: 'zh' })
    store.floatingBallState = reactive(createDefaultFloatingBallState())

    const pendingDecode: {
      resolve?: (val: { ok: true; bitmap: { width: number; height: number; close: () => void } }) => void
    } = {}
    const inspectDirectSpy = vi
      .spyOn(floatingBallImagePrep, 'inspectDirectPngUpload')
      .mockResolvedValueOnce({ eligible: false })
    const decodeSpy = vi
      .spyOn(floatingBallImagePrep, 'decodeFloatingBallUploadBitmap')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            pendingDecode.resolve = resolve
          }),
      )

    const wrapper = mount(FloatingBallSettingsPanel, {
      global: { plugins: [pinia] },
    })

    try {
      await wrapper.get('[data-testid="floating-ball-icon-toggle-ball-1"]').trigger('click')
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-testid="floating-ball-icon-image-upload-ball-1"]').trigger('click')

      const fileInput = wrapper.get('[data-testid="floating-ball-icon-file-input"]')
        .element as HTMLInputElement
      Object.defineProperty(fileInput, 'files', {
        configurable: true,
        value: [new File(['x'], 'late.webp', { type: 'image/webp' })],
      })
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      await flushPromises()

      // Unmount while decode is still pending
      wrapper.unmount()
      const leakedBitmapClose = vi.fn()
      pendingDecode.resolve?.({
        ok: true,
        bitmap: { width: 256, height: 256, close: leakedBitmapClose },
      })
      await flushPromises()

      expect(leakedBitmapClose).toHaveBeenCalledTimes(1)
    } finally {
      inspectDirectSpy.mockRestore()
      decodeSpy.mockRestore()
    }
  })
})
