// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { translate } from '@shared/i18n'
import type { CompanionTitlebarMaxButtonState, CompanionTitlebarState } from '@shared/types'
import CompanionTitlebarApp from '@renderer/CompanionTitlebarApp.vue'

describe('CompanionTitlebarApp.vue', () => {
  it('renders companion title, syncs theme/mute/pagebar indicators, dispatches actions, and applies native maximize hover/active classes', async () => {
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    let onMaxListener: ((state: CompanionTitlebarMaxButtonState) => void) | null = null
    const unsubState = vi.fn()
    const unsubMax = vi.fn()
    const sendAction = vi.fn()
    const initialState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'dark',
      language: 'zh',
      title: 'GBF 伴随窗 · 测试账号',
      profileColor: '#f43f5e',
      isMuted: true,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: true,
    }

    const previousApi = window.companionTitlebar
    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'win32',
        getState: vi.fn(async () => initialState),
        onState: vi.fn((cb: (state: CompanionTitlebarState) => void) => {
          onStateListener = cb
          return unsubState
        }),
        onMaxButtonState: vi.fn((cb: (state: CompanionTitlebarMaxButtonState) => void) => {
          onMaxListener = cb
          return unsubMax
        }),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      expect(wrapper.text()).toContain('GBF 伴随窗 · 测试账号')
      expect(document.documentElement.classList.contains('dark')).toBe(true)

      const muteBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.unmute')}"]`)
      expect(muteBtn.exists()).toBe(true)

      const moreBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.moreToolsTip')}"]`)
      expect(moreBtn.find('span.bg-sky-500').exists()).toBe(true)

      const backBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.back')}"]`)
      const reloadBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.reload')}"]`)
      await backBtn.trigger('click')
      await reloadBtn.trigger('click')
      await muteBtn.trigger('click')
      await moreBtn.trigger('click')

      expect(sendAction).toHaveBeenCalledWith({ action: 'back' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'reload' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleMute' })
      expect(sendAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'popupMenu' }))

      const controls = wrapper.find('[data-testid="window-controls"]')
      expect(controls.exists()).toBe(true)
      const maxBtn = controls.find(`button[title="${translate('zh', 'toolbar.windowMaximize')}"]`)
      expect(maxBtn.classes()).toContain('text-label-secondary')

      onMaxListener!({ hovered: true, active: false })
      await wrapper.vm.$nextTick()
      expect(maxBtn.classes()).toContain('text-label-primary')
      expect(maxBtn.classes()).toContain('bg-black/[0.06]')

      onMaxListener!({ hovered: true, active: true })
      await wrapper.vm.$nextTick()
      expect(maxBtn.classes()).toContain('bg-black/[0.11]')

      await controls.find(`button[title="${translate('zh', 'toolbar.windowMinimize')}"]`).trigger('click')
      await maxBtn.trigger('click')
      await controls.find(`button[title="${translate('zh', 'toolbar.windowClose')}"]`).trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'minimize' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleMaximize' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'close' })

      onStateListener!({
        ...initialState,
        platform: 'darwin',
        theme: 'light',
        isMuted: false,
        hasDesktopPageBarActive: false,
      })
      await wrapper.vm.$nextTick()
      expect(document.documentElement.classList.contains('dark')).toBe(false)
      expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(false)

      wrapper.unmount()
      expect(unsubState).toHaveBeenCalledTimes(1)
      expect(unsubMax).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })
})
