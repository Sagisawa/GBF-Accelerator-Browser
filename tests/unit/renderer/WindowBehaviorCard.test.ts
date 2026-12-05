// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import WindowBehaviorCard from '@renderer/views/settings/WindowBehaviorCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('WindowBehaviorCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('displays Command+Shift+F on macOS and Ctrl+Shift+F on Windows without colliding with Boss Key presets', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'darwin',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('极简沉浸模式 (Command+Shift+F)')
    expect(wrapper.text()).toContain('Command+Shift+H')
    expect(wrapper.text()).not.toContain('Alt+Shift+H')

    store.appMeta.platform = 'win32'
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('极简沉浸模式 (Ctrl+Shift+F)')
    expect(wrapper.text()).toContain('Ctrl+Shift+H')
    expect(wrapper.text()).not.toContain('Alt+Shift+H')
  })

  it('renders immersive toolbar trigger options defaulting to handle and forwards changes to store', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setTriggerSpy = vi
      .spyOn(store, 'setImmersiveToolbarTrigger')
      .mockImplementation(async (mode) => {
        store.appSettings.immersiveToolbarTrigger = mode
        return { ...store.appSettings }
      })
    const setAreaSpy = vi
      .spyOn(store, 'setImmersiveHoverArea')
      .mockImplementation(async (area) => {
        store.appSettings.immersiveHoverArea = area
        return { ...store.appSettings }
      })
    const setDelaySpy = vi
      .spyOn(store, 'setImmersiveHoverDelayMs')
      .mockImplementation(async (delayMs) => {
        store.appSettings.immersiveHoverDelayMs = delayMs
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('沉浸模式顶栏呼出')
    expect(wrapper.text()).toContain('顶部拉手')
    expect(wrapper.text()).toContain('顶部悬停')
    expect(wrapper.text()).toContain('仅快捷键')
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.immersiveTriggerHintHandle'))
    expect(wrapper.text()).toContain('顶部拉手不透明度')
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('50%')
    // Hover-specific controls stay hidden until hover mode is selected
    expect(wrapper.text()).not.toContain('悬停触发范围')
    expect(wrapper.text()).not.toContain('悬停停留时间')

    const hoverBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '顶部悬停')
    expect(hoverBtn).toBeDefined()
    await hoverBtn!.trigger('click')
    expect(setTriggerSpy).toHaveBeenCalledWith('hover')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain(translate('zh', 'settings.window.immersiveTriggerHintHover'))
    expect(wrapper.text()).toContain('悬停触发范围')
    expect(wrapper.text()).toContain('顶部居中')
    expect(wrapper.text()).toContain('整条顶边')
    expect(wrapper.text()).toContain('悬停停留时间')
    expect(wrapper.text()).toContain('0.2s')

    const fullAreaBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '整条顶边')
    expect(fullAreaBtn).toBeDefined()
    await fullAreaBtn!.trigger('click')
    expect(setAreaSpy).toHaveBeenCalledWith('full')

    await wrapper.get('[data-testid="immersive-hover-delay-inc"]').trigger('click')
    expect(setDelaySpy).toHaveBeenLastCalledWith(300)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-hover-delay-reset"]').text()).toBe('0.3s')

    await wrapper.get('[data-testid="immersive-hover-delay-reset"]').trigger('click')
    expect(setDelaySpy).toHaveBeenLastCalledWith(200)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-hover-delay-reset"]').text()).toBe('0.2s')

    await wrapper.get('[data-testid="immersive-hover-delay-dec"]').trigger('click')
    await wrapper.get('[data-testid="immersive-hover-delay-dec"]').trigger('click')
    expect(setDelaySpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-hover-delay-reset"]').text()).toBe('0s (立即)')

    const shortcutBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '仅快捷键')
    expect(shortcutBtn).toBeDefined()
    await shortcutBtn!.trigger('click')
    expect(setTriggerSpy).toHaveBeenCalledWith('shortcut')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('悬停触发范围')
    expect(wrapper.text()).toContain(
      translate('zh', 'settings.window.immersiveTriggerHintShortcut', {
        shortcut: 'Ctrl+Shift+F',
      }),
    )
  })

  it('adjusts immersive drag area height in 4px steps with 0=off and reset to default 12px', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setDragHeightSpy = vi
      .spyOn(store, 'setImmersiveDragAreaHeightPx')
      .mockImplementation(async (heightPx) => {
        store.appSettings.immersiveDragAreaHeightPx = heightPx
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('12px')

    await wrapper.get('[data-testid="immersive-drag-area-inc"]').trigger('click')
    expect(setDragHeightSpy).toHaveBeenLastCalledWith(16)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('16px')

    await wrapper.get('[data-testid="immersive-drag-area-reset"]').trigger('click')
    expect(setDragHeightSpy).toHaveBeenLastCalledWith(12)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('12px')

    for (let i = 0; i < 3; i += 1) {
      await wrapper.get('[data-testid="immersive-drag-area-dec"]').trigger('click')
    }
    expect(setDragHeightSpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-drag-area-reset"]').text()).toBe('关闭')
  })

  it('adjusts immersive handle opacity in handle mode and resets to default 50%', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = reactive({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    })
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    const setOpacitySpy = vi
      .spyOn(store, 'setImmersiveHandleOpacity')
      .mockImplementation(async (opacity) => {
        store.appSettings.immersiveHandleOpacity = opacity
        return { ...store.appSettings }
      })

    const wrapper = mount(WindowBehaviorCard, {
      global: { plugins: [pinia] },
    })

    const range = wrapper.get('[data-testid="immersive-handle-opacity-range"]')
    await range.setValue('0')
    expect(setOpacitySpy).toHaveBeenLastCalledWith(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('0%')

    await range.setValue('0.35')
    expect(setOpacitySpy).toHaveBeenLastCalledWith(0.35)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('35%')

    await wrapper.get('[data-testid="immersive-handle-opacity-reset"]').trigger('click')
    expect(setOpacitySpy).toHaveBeenLastCalledWith(0.5)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="immersive-handle-opacity-reset"]').text()).toBe('50%')
  })
})
