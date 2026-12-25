// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import GesturesTab from '@renderer/views/GesturesTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('GesturesTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the trackpad swipe card only on macOS', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const title = translate('zh', 'settings.trackpadSwipe.title')

    const mountTab = () =>
      mount(GesturesTab, {
        global: {
          plugins: [pinia],
        },
      })

    store.appMeta = { ...store.appMeta, platform: 'win32' }
    const windowsTab = mountTab()
    await nextTick()
    expect(windowsTab.text()).not.toContain(title)
    windowsTab.unmount()

    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    const macTab = mountTab()
    await nextTick()
    expect(macTab.text()).toContain(title)
    macTab.unmount()
  })

  it('shows the macOS System Settings warning only when enabled and system swipe is off', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    store.appSettings = { ...store.appSettings, trackpadSwipeEnabled: true }
    store.trackpadSwipeSystemEnabled = false

    const wrapper = mount(GesturesTab, {
      global: {
        plugins: [pinia],
      },
    })
    await nextTick()

    expect(wrapper.find('[data-testid="trackpad-system-warning"]').exists()).toBe(true)

    store.trackpadSwipeSystemEnabled = true
    await nextTick()
    expect(wrapper.find('[data-testid="trackpad-system-warning"]').exists()).toBe(false)

    store.trackpadSwipeSystemEnabled = false
    store.appSettings = { ...store.appSettings, trackpadSwipeEnabled: false }
    await nextTick()
    expect(wrapper.find('[data-testid="trackpad-system-warning"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('offers the macOS modifier glide trigger with Option selected by default', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const mountTab = () =>
      mount(GesturesTab, {
        global: {
          plugins: [pinia],
        },
      })

    store.appMeta = { ...store.appMeta, platform: 'win32' }
    const windowsTab = mountTab()
    await nextTick()
    expect(windowsTab.find('[data-testid="gesture-modifier-trigger"]').exists()).toBe(false)
    expect(windowsTab.text()).toContain(translate('zh', 'gestures.intro'))
    windowsTab.unmount()

    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    const macTab = mountTab()
    await nextTick()
    expect(macTab.text()).toContain(translate('zh', 'gestures.introMac'))
    const row = macTab.find('[data-testid="gesture-modifier-trigger"]')
    expect(row.exists()).toBe(true)
    const macText = macTab.text()
    expect(macText.indexOf(translate('zh', 'gestures.modifierTrigger'))).toBeLessThan(
      macText.indexOf(translate('zh', 'gestures.showTrail')),
    )
    expect(store.gestureConfig.modifierTrigger).toBe('alt')
    expect(row.text()).toContain(translate('zh', 'gestures.modifierAlt'))
    expect(row.text()).toContain(translate('zh', 'gestures.modifierControl'))

    const updateSpy = vi.spyOn(store, 'updateGestureConfig').mockResolvedValue(store.gestureConfig)
    const controlButton = row
      .findAll('button')
      .find((btn) => btn.text() === translate('zh', 'gestures.modifierControl'))
    expect(controlButton).toBeDefined()
    await controlButton!.trigger('click')
    expect(updateSpy).toHaveBeenCalledWith({ modifierTrigger: 'control' })

    macTab.unmount()
  })

  it('records on the pad with Option alone and ignores Cmd/Shift combos', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    store.gestureConfig = { ...store.gestureConfig, modifierTrigger: 'alt' }

    const wrapper = mount(GesturesTab, { global: { plugins: [pinia] } })
    await nextTick()
    const canvas = wrapper.find('canvas')

    const glide = (fromX: number, toX: number, init: MouseEventInit = {}) => {
      canvas.element.dispatchEvent(
        new MouseEvent('pointermove', {
          bubbles: true,
          buttons: 0,
          clientX: fromX,
          clientY: 60,
          ...init,
        }),
      )
      canvas.element.dispatchEvent(
        new MouseEvent('pointermove', {
          bubbles: true,
          buttons: 0,
          clientX: toX,
          clientY: 60,
          ...init,
        }),
      )
    }

    // Cmd / Shift held with Option means "composing a shortcut", not a glide.
    glide(100, 180, { altKey: true, metaKey: true })
    glide(100, 180, { altKey: true, shiftKey: true })
    await nextTick()
    expect(wrapper.text()).not.toContain(translate('zh', 'gestures.recordedLabel', { arrows: '→' }))

    glide(100, 180, { altKey: true })
    await nextTick()
    expect(wrapper.text()).toContain(translate('zh', 'gestures.recordedLabel', { arrows: '→' }))

    wrapper.unmount()
  })

  it('requires inline confirmation before resetting default gestures or deleting a binding', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const resetSpy = vi.spyOn(store, 'resetGestureConfig').mockResolvedValue(store.gestureConfig)
    const updateSpy = vi.spyOn(store, 'updateGestureConfig').mockResolvedValue(store.gestureConfig)

    const wrapper = mount(GesturesTab, { global: { plugins: [pinia] } })
    await nextTick()

    await wrapper.get('[data-testid="gestures-reset-defaults-btn"]').trigger('click')
    expect(resetSpy).not.toHaveBeenCalled()
    const resetConfirm = wrapper.get('[data-testid="gestures-reset-confirm"]')
    const confirmResetBtn = resetConfirm
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'gestures.confirmResetBtn'))
    expect(confirmResetBtn).toBeDefined()
    await confirmResetBtn!.trigger('click')
    expect(resetSpy).toHaveBeenCalledTimes(1)

    const deleteBtn = wrapper.find('[data-testid="gesture-delete-btn"]')
    expect(deleteBtn.exists()).toBe(true)
    await deleteBtn.trigger('click')
    expect(updateSpy).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="gesture-delete-confirm-btn"]').trigger('click')
    expect(updateSpy).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })
})
