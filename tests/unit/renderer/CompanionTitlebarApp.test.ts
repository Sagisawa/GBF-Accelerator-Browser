// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { translate } from '@shared/i18n'
import { getAlwaysOnTopShortcutLabel } from '@shared/platform'
import type { CompanionTitlebarMaxButtonState, CompanionTitlebarState } from '@shared/types'
import CompanionTitlebarApp from '@renderer/CompanionTitlebarApp.vue'

describe('CompanionTitlebarApp.vue', () => {
  it('renders companion title, syncs theme/mute/pagebar indicators, dispatches actions, and applies native maximize hover/active classes', async () => {
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    let onMaxListener: ((state: CompanionTitlebarMaxButtonState) => void) | null = null
    let onFocusAddressListener: (() => void) | null = null
    const unsubState = vi.fn()
    const unsubMax = vi.fn()
    const unsubFocusAddress = vi.fn()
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
      currentUrl: 'https://game.granbluefantasy.jp/#quest/assist',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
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
        onFocusAddressBar: vi.fn((cb: () => void) => {
          onFocusAddressListener = cb
          return unsubFocusAddress
        }),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      expect(onFocusAddressListener).not.toBeNull()
      expect(wrapper.text()).toContain('GBF 伴随窗 · 测试账号')
      expect(document.documentElement.classList.contains('dark')).toBe(true)

      const muteBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.unmute')}"]`)
      expect(muteBtn.exists()).toBe(true)

      const moreBtn = wrapper.find(`button[title="${translate('zh', 'toolbar.moreToolsTip')}"]`)
      expect(moreBtn.find('span.bg-sky-500').exists()).toBe(true)

      const backBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.back')}"]`)
      const reloadBtn = wrapper.find(`button[title="${translate('zh', 'menus.companionWindow.reloadTipWithHard')}"]`)
      await backBtn.trigger('click')
      await reloadBtn.trigger('click')
      await reloadBtn.trigger('click', { shiftKey: true })
      await muteBtn.trigger('click')
      await moreBtn.trigger('click')

      expect(sendAction).toHaveBeenCalledWith({ action: 'back' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'reload' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'hardReload' })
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
        alwaysOnTop: true,
      })
      await wrapper.vm.$nextTick()
      const pinBtnWin = wrapper.find(
        `button[title="${translate('zh', 'toolbar.alwaysOnTopTip', {
          shortcut: getAlwaysOnTopShortcutLabel('win32'),
        })}"]`,
      )
      expect(pinBtnWin.exists()).toBe(true)
      await pinBtnWin.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleAlwaysOnTop' })

      onStateListener!({
        ...initialState,
        platform: 'darwin',
        theme: 'light',
        isMuted: false,
        alwaysOnTop: true,
        hasDesktopPageBarActive: false,
      })
      await wrapper.vm.$nextTick()
      expect(document.documentElement.classList.contains('dark')).toBe(false)
      expect(wrapper.find('[data-testid="window-controls"]').exists()).toBe(false)
      const pinBtnMac = wrapper.find(
        `button[title="${translate('zh', 'toolbar.alwaysOnTopTip', {
          shortcut: getAlwaysOnTopShortcutLabel('darwin'),
        })}"]`,
      )
      expect(pinBtnMac.exists()).toBe(true)

      wrapper.unmount()
      expect(unsubState).toHaveBeenCalledTimes(1)
      expect(unsubMax).toHaveBeenCalledTimes(1)
      expect(unsubFocusAddress).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('supports inline address bar and onFocusAddressBar overlay navigation in companion titlebar', async () => {
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    let onFocusAddressListener: (() => void) | null = null
    const sendAction = vi.fn()
    const initialState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'light',
      language: 'zh',
      title: '伴随窗 · 主账号',
      profileColor: '#38bdf8',
      isMuted: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#quest/assist',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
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
          return vi.fn()
        }),
        onMaxButtonState: vi.fn(() => vi.fn()),
        onFocusAddressBar: vi.fn((cb: () => void) => {
          onFocusAddressListener = cb
          return vi.fn()
        }),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)
      onFocusAddressListener!()
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-testid="toolbar-address-quick-sites"]').trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'popupQuickSites', anchorX: 0 })
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)
      onFocusAddressListener!()
      await wrapper.vm.$nextTick()

      const input = wrapper.get('[data-testid="toolbar-address-input"]')
      await input.setValue('gbf.wiki')
      await input.trigger('keydown', { key: 'Enter' })
      await wrapper.vm.$nextTick()
      expect(sendAction).toHaveBeenCalledWith({ action: 'navigate', url: 'https://gbf.wiki/' })
      expect(sendAction).toHaveBeenCalledWith({ action: 'focusGame' })
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(false)

      onStateListener!({ ...initialState, addressBarVisible: true })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(true)
      expect(
        (wrapper.get('[data-testid="toolbar-address-input"]').element as HTMLInputElement).value,
      ).toBe('game.granbluefantasy.jp/#quest/assist')
      expect(wrapper.find('[data-testid="toolbar-address-star"]').exists()).toBe(false)

      sendAction.mockClear()
      await wrapper.get('[data-testid="companion-address-trigger"]').trigger('contextmenu')
      expect(sendAction).toHaveBeenCalledWith({ action: 'popupQuickSites', anchorX: 0 })
      await wrapper.get('[data-testid="toolbar-address-quick-sites"]').trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'popupQuickSites', anchorX: 0 })

      onStateListener!({
        ...initialState,
        addressBarVisible: false,
        currentUrl: 'https://gbf.wiki/Main_Page',
        isCurrentUrlQuickSite: false,
      })
      await wrapper.vm.$nextTick()
      onFocusAddressListener!()
      await wrapper.vm.$nextTick()
      const overlayStarBtn = wrapper.get('[data-testid="toolbar-address-star"]')
      expect(overlayStarBtn.attributes('aria-pressed')).toBe('false')
      await overlayStarBtn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleQuickSite' })
      await wrapper.get('[data-testid="toolbar-address-input"]').trigger('keydown', { key: 'Escape' })
      await wrapper.vm.$nextTick()

      onStateListener!({
        ...initialState,
        addressBarVisible: true,
        currentUrl: 'https://gbf.wiki/Main_Page',
        isCurrentUrlQuickSite: false,
      })
      await wrapper.vm.$nextTick()
      const starBtn = wrapper.get('[data-testid="toolbar-address-star"]')
      expect(starBtn.attributes('aria-pressed')).toBe('false')
      await starBtn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({ action: 'toggleQuickSite' })

      onStateListener!({
        ...initialState,
        addressBarVisible: true,
        currentUrl: 'https://gbf.wiki/Main_Page',
        isCurrentUrlQuickSite: true,
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="toolbar-address-star"]').attributes('aria-pressed')).toBe('true')

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('renders the external page favicon and title in place of the account dot', async () => {
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    const sendAction = vi.fn()
    const initialState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'light',
      language: 'zh',
      title: '伴随窗 · 主账号',
      profileColor: '#38bdf8',
      isMuted: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#quest/assist',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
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
          return vi.fn()
        }),
        onMaxButtonState: vi.fn(() => vi.fn()),
        onFocusAddressBar: vi.fn(() => vi.fn()),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      // GBF pages keep the account colour dot and the branded title.
      expect(wrapper.find('span.w-2.rounded-full').exists()).toBe(true)
      expect(wrapper.find('[data-testid="companion-page-favicon"]').exists()).toBe(false)

      onStateListener!({
        ...initialState,
        currentUrl: 'https://gbf.huijiwiki.com/wiki/首页',
        title: '碧蓝幻想中文维基 - 灰机wiki',
        titleTooltip: '碧蓝幻想中文维基 - 灰机wiki · 小号',
        pageFaviconDataUrl: 'data:image/png;base64,AAAA',
      })
      await wrapper.vm.$nextTick()

      const favicon = wrapper.get('[data-testid="companion-page-favicon"]')
      expect(favicon.attributes('src')).toBe('data:image/png;base64,AAAA')
      expect(favicon.attributes('draggable')).toBe('false')
      // The identity dot is replaced, not merely hidden.
      expect(wrapper.find('span.w-2.rounded-full').exists()).toBe(false)
      expect(wrapper.get('[data-testid="companion-window-title"]').text()).toBe(
        '碧蓝幻想中文维基 - 灰机wiki',
      )
      expect(wrapper.get('[data-testid="companion-window-title"]').attributes('title')).toBe(
        '碧蓝幻想中文维基 - 灰机wiki · 小号',
      )

      // No decodable icon yet: a Globe stands in.
      onStateListener!({
        ...initialState,
        currentUrl: 'https://gbf.wiki/Main_Page',
        title: 'gbf.wiki',
        pageFaviconDataUrl: null,
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="companion-page-favicon"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="companion-page-favicon-fallback"]').exists()).toBe(true)

      // Anything that is not a data: image is refused rather than rendered.
      onStateListener!({
        ...initialState,
        currentUrl: 'https://gbf.wiki/Main_Page',
        title: 'gbf.wiki',
        pageFaviconDataUrl: 'https://tracker.test/pixel.png',
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="companion-page-favicon"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="companion-page-favicon-fallback"]').exists()).toBe(true)

      // Persistent address bar: icon + responsive title + inline address bar coexist.
      onStateListener!({
        ...initialState,
        currentUrl: 'https://gbf.wiki/Main_Page',
        title: 'GBF Wiki',
        pageFaviconDataUrl: 'data:image/png;base64,BBBB',
        addressBarVisible: true,
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="companion-page-favicon"]').exists()).toBe(true)
      const inlineTitle = wrapper.get('[data-testid="companion-window-title"]')
      expect(inlineTitle.text()).toBe('GBF Wiki')
      expect(inlineTitle.classes()).toContain('hidden')
      expect(inlineTitle.classes()).toContain('min-[640px]:inline')
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="toolbar-address-star"]').exists()).toBe(true)

      // No competing sibling `flex-1` filler may steal 50% of the inline address bar's width.
      const addressWrapper = wrapper.get('[data-testid="toolbar-address-bar"]').element.parentElement!
      const flex1Siblings = Array.from(addressWrapper.parentElement!.children).filter((el) =>
        el.classList.contains('flex-1'),
      )
      expect(flex1Siblings).toEqual([addressWrapper])

      // Below 380px with persistent address bar on and no site favicon, hide the fallback Globe so
      // it never duplicates the narrow Globe address-bar trigger button next to it.
      onStateListener!({
        ...initialState,
        currentUrl: 'https://gbf.wiki/Main_Page',
        title: 'GBF Wiki',
        pageFaviconDataUrl: null,
        addressBarVisible: true,
      })
      await wrapper.vm.$nextTick()
      const narrowFallback = wrapper.get('[data-testid="companion-page-favicon-fallback"]')
      expect(narrowFallback.classes()).toContain('hidden')
      expect(narrowFallback.classes()).toContain('min-[380px]:block')

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('renders 2-row tabbed chrome for external companion windows, disables + at cap, and opens inline URL on focusAddressBarSeq', async () => {
    const previousApi = (window as unknown as { companionTitlebar?: unknown }).companionTitlebar
    const actionSpy = vi.fn()
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null

    const externalState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'dark',
      language: 'zh',
      windowKind: 'external',
      title: 'GBF Wiki',
      profileColor: '#38bdf8',
      isMuted: false,
      alwaysOnTop: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://gbf.wiki/Main_Page',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
      canGoForward: true,
      canOpenNewTab: true,
      focusAddressBarSeq: 0,
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', title: 'GBF Wiki', url: 'https://gbf.wiki/Main_Page', isLoading: false, isActive: true },
        { id: 'tab-2', title: 'Huiji', url: 'https://gbf.huijiwiki.com/', isLoading: true, isActive: false },
      ],
    }

    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'win32',
        getState: vi.fn(async () => externalState),
        onState: vi.fn((cb: (state: CompanionTitlebarState) => void) => {
          onStateListener = cb
          return () => {}
        }),
        onMaxButtonState: vi.fn(() => () => {}),
        onFocusAddressBar: vi.fn(() => () => {}),
        sendAction: actionSpy,
        getAddressBarSuggestions: vi.fn(async () => []),
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await flushPromises()

      expect(wrapper.find('[data-testid="companion-external-chrome"]').exists()).toBe(true)
      const tabEls = wrapper.findAll('[data-testid="companion-tab"]')
      expect(tabEls).toHaveLength(2)

      // Forward button enabled when canGoForward is true, newTab + works
      const forwardBtn = wrapper.get('[data-testid="companion-forward-btn"]')
      expect(forwardBtn.attributes('disabled')).toBeUndefined()
      await forwardBtn.trigger('click')
      expect(actionSpy).toHaveBeenCalledWith({ action: 'forward' })

      const newTabBtn = wrapper.get('[data-testid="companion-new-tab-btn"]')
      await newTabBtn.trigger('click')
      expect(actionSpy).toHaveBeenCalledWith({ action: 'newTab' })

      // Close specific tab
      await wrapper.findAll('[data-testid="companion-tab-close"]')[1]!.trigger('click')
      expect(actionSpy).toHaveBeenCalledWith({ action: 'closeTab', tabId: 'tab-2' })

      // At tab cap + canGoForward false + focusAddressBarSeq increments
      onStateListener!({
        ...externalState,
        canOpenNewTab: false,
        canGoForward: false,
        focusAddressBarSeq: 1,
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="companion-new-tab-btn"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="companion-forward-btn"]').attributes('disabled')).toBeDefined()
      expect(wrapper.find('[data-testid="toolbar-address-bar"]').exists()).toBe(true)

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('supports pull-down 3-tier top chrome, swappable order, bookmarks, and synchronized motion in GBF companion windows', async () => {
    const previousApi = (window as unknown as { companionTitlebar?: unknown }).companionTitlebar
    const actionSpy = vi.fn()
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    const motionListeners: Array<
      (payload: { extraHeight: number | null; animating: boolean }) => void
    > = []

    const gameState: CompanionTitlebarState = {
      platform: 'darwin',
      theme: 'light',
      language: 'zh',
      windowKind: 'game',
      title: '伴随窗 · 主账号',
      profileColor: '#38bdf8',
      isMuted: false,
      alwaysOnTop: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
      topChromeTier: 0,
      topChromeOrder: 'address-first',
      bookmarks: [
        { name: 'MyPage', url: '#mypage', index: 1, parent: 0, background: '#38bdf8', keymap: '' },
      ],
    }

    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'darwin',
        getState: vi.fn(async () => gameState),
        onState: vi.fn((cb: (state: CompanionTitlebarState) => void) => {
          onStateListener = cb
          return () => {}
        }),
        onMaxButtonState: vi.fn(() => () => {}),
        onFocusAddressBar: vi.fn(() => () => {}),
        onTopChromeMotion: vi.fn(
          (cb: (payload: { extraHeight: number | null; animating: boolean }) => void) => {
            motionListeners.push(cb)
            return () => {}
          },
        ),
        sendAction: actionSpy,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await flushPromises()

      expect(wrapper.find('[data-testid="companion-top-chrome-stack"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="top-address-bar-slot"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="top-bookmark-bar-slot"]').exists()).toBe(false)

      // Drag handle down to preview Tier 1 address slot and commit on pointerup
      const handle = wrapper.get('[data-testid="companion-top-chrome-pull-handle"]')
      const downEvt = new PointerEvent('pointerdown', { button: 0, pointerId: 1 })
      Object.defineProperty(downEvt, 'screenY', { value: 100 })
      handle.element.dispatchEvent(downEvt)

      const moveEvt = new PointerEvent('pointermove', { pointerId: 1 })
      Object.defineProperty(moveEvt, 'screenY', { value: 124 })
      handle.element.dispatchEvent(moveEvt)
      await flushPromises()
      expect(actionSpy).toHaveBeenLastCalledWith({ action: 'topChromeDragPreview', extraHeight: 24 })
      expect(wrapper.get('[data-testid="top-address-bar-slot"]').attributes('style')).toContain(
        'height: 24px',
      )

      const upEvt = new PointerEvent('pointerup', { pointerId: 1 })
      Object.defineProperty(upEvt, 'screenY', { value: 124 })
      handle.element.dispatchEvent(upEvt)
      await flushPromises()
      expect(actionSpy).toHaveBeenLastCalledWith({ action: 'setTopChromeTier', tier: 1 })

      // Main completes transition & switches order to bookmarks-first at Tier 2
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })
      onStateListener!({
        ...gameState,
        topChromeTier: 2,
        topChromeOrder: 'bookmarks-first',
      })
      await flushPromises()

      const slots = wrapper
        .get('[data-testid="companion-top-chrome-stack"]')
        .findAll('[data-testid="top-bookmark-bar-slot"], [data-testid="top-address-bar-slot"]')
      expect(slots.map((el) => el.attributes('data-testid'))).toEqual([
        'top-bookmark-bar-slot',
        'top-address-bar-slot',
      ])

      await wrapper.get('[data-testid="top-bookmark-item"]').trigger('click')
      expect(actionSpy).toHaveBeenLastCalledWith({ action: 'activateBookmark', bookmarkIndex: 0 })

      await wrapper.get('[data-testid="top-bookmark-item"]').trigger('auxclick', { button: 1 })
      expect(actionSpy).toHaveBeenLastCalledWith({
        action: 'openBookmarkInCompanion',
        bookmarkIndex: 0,
      })

      actionSpy.mockClear()
      await wrapper.get('[data-testid="top-bookmark-item"]').trigger('click', { ctrlKey: true })
      expect(actionSpy).toHaveBeenLastCalledWith({
        action: 'openBookmarkInCompanion',
        bookmarkIndex: 0,
      })

      // Double-click cycles 2 -> 0
      await handle.trigger('dblclick')
      expect(actionSpy).toHaveBeenLastCalledWith({ action: 'setTopChromeTier', tier: 0 })

      // Fast downward pull releasing over gameView via lostpointercapture still commits reached tier
      onStateListener!({
        ...gameState,
        topChromeTier: 0,
        topChromeOrder: 'address-first',
      })
      await flushPromises()
      actionSpy.mockClear()
      const fastDown = new PointerEvent('pointerdown', { button: 0, pointerId: 3 })
      Object.defineProperty(fastDown, 'screenY', { value: 100 })
      handle.element.dispatchEvent(fastDown)
      const fastMove = new PointerEvent('pointermove', { pointerId: 3 })
      Object.defineProperty(fastMove, 'screenY', { value: 240 })
      handle.element.dispatchEvent(fastMove)
      handle.element.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 3 }))
      await flushPromises()
      expect(actionSpy).toHaveBeenLastCalledWith({ action: 'setTopChromeTier', tier: 2 })
      for (const cb of motionListeners) cb({ extraHeight: null, animating: false })

      // State push omitting unchanged bookmarks preserves previously synced bookmarks
      const stateWithoutBookmarks: CompanionTitlebarState = {
        ...gameState,
        topChromeTier: 2,
        topChromeOrder: 'bookmarks-first',
      }
      delete stateWithoutBookmarks.bookmarks
      onStateListener!(stateWithoutBookmarks)
      await flushPromises()
      expect(wrapper.findAll('[data-testid="top-bookmark-item"]')).toHaveLength(1)

      // Custom bookmarkTopBarOrder renders reordered items, survives bookmark-omitted updates, and drag dispatches reorderTopBarBookmark
      onStateListener!({
        ...gameState,
        topChromeTier: 2,
        topChromeOrder: 'bookmarks-first',
        bookmarks: [
          { id: 'bm-1', name: 'MyPage', url: '#mypage', index: 1, parent: 0, background: '#38bdf8', keymap: '' },
          { id: 'bm-2', name: 'Co-op', url: '#coopraid', index: 2, parent: 0, background: '#ffeb3b', keymap: '' },
        ],
        bookmarkTopBarOrder: ['bm-2', 'bm-1'],
      })
      await flushPromises()
      expect(wrapper.findAll('[data-testid="top-bookmark-item"]').map((el) => el.text())).toEqual([
        'Co-op',
        'MyPage',
      ])
      const omittedAgain: CompanionTitlebarState = {
        ...gameState,
        topChromeTier: 2,
        topChromeOrder: 'bookmarks-first',
      }
      delete omittedAgain.bookmarks
      delete omittedAgain.bookmarkTopBarOrder
      onStateListener!(omittedAgain)
      await flushPromises()
      expect(wrapper.findAll('[data-testid="top-bookmark-item"]').map((el) => el.text())).toEqual([
        'Co-op',
        'MyPage',
      ])

      const compSlots = wrapper.findAll('[data-testid="top-bookmark-slot"]')
      vi.spyOn(compSlots[0]!.element, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        width: 60,
        right: 60,
        top: 0,
        bottom: 32,
        height: 32,
      } as DOMRect)
      vi.spyOn(compSlots[1]!.element, 'getBoundingClientRect').mockReturnValue({
        left: 64,
        width: 60,
        right: 124,
        top: 0,
        bottom: 32,
        height: 32,
      } as DOMRect)
      actionSpy.mockClear()
      compSlots[0]!.element.dispatchEvent(
        new PointerEvent('pointerdown', { button: 0, pointerId: 9, clientX: 10, clientY: 16 }),
      )
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, clientX: 115, clientY: 16 }))
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, clientX: 115, clientY: 16 }))
      await flushPromises()
      expect(actionSpy).toHaveBeenCalledWith({
        action: 'reorderTopBarBookmark',
        bookmarkIndex: 1,
        targetPosition: 1,
      })

      // Narrow external page in a GBF companion keeps the fallback globe visible when the dedicated address row is active
      onStateListener!({
        ...gameState,
        currentUrl: 'https://gbf.wiki/Main_Page',
        addressBarVisible: true,
        topChromeTier: 1,
        topChromeOrder: 'address-first',
      })
      await flushPromises()
      const fallbackGlobe = wrapper.get('[data-testid="companion-page-favicon-fallback"]')
      expect(fallbackGlobe.classes()).not.toContain('hidden')

      // External windowKind without tabs hides the pull-down handle instead of exposing a dead drag handle
      onStateListener!({
        ...gameState,
        windowKind: 'external',
        tabs: [],
        topChromeTier: 0,
      })
      await flushPromises()
      expect(wrapper.find('[data-testid="companion-top-chrome-pull-handle"]').exists()).toBe(false)

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('renders pinned toolbar floating balls on game companion titlebars and dispatches navigate/save/menu actions', async () => {
    vi.useFakeTimers()
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    const sendAction = vi.fn()
    const baseState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'light',
      language: 'zh',
      windowKind: 'game',
      title: '伴随窗 · 主账号',
      profileColor: '#38bdf8',
      isMuted: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#quest/assist',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
      floatingBallState: {
        enabled: true,
        reloadOnSameUrl: false,
        balls: [
          {
            id: 'ball-1',
            name: '#1',
            enabled: true,
            displayMode: 'toolbar',
            color: '#38bdf8',
            opacity: 0.78,
            keymap: 'F2',
            savedUrl: 'https://game.granbluefantasy.jp/#quest/assist',
            savedAt: 1000,
            position: { xRatio: 0.96, yRatio: 0.72 },
          },
          {
            id: 'ball-2',
            name: '#2',
            enabled: true,
            displayMode: 'toolbar',
            color: '#34d399',
            opacity: 0.78,
            keymap: '',
            savedUrl: null,
            savedAt: null,
            position: { xRatio: 0.96, yRatio: 0.58 },
          },
          {
            id: 'ball-3',
            name: '#3',
            enabled: true,
            displayMode: 'toolbar',
            color: '#fbbf24',
            opacity: 0.78,
            keymap: '',
            savedUrl: null,
            savedAt: null,
            position: { xRatio: 0.96, yRatio: 0.44 },
          },
        ],
      },
    }

    const previousApi = window.companionTitlebar
    const previousInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 })
    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'win32',
        getState: vi.fn(async () => baseState),
        onState: vi.fn((cb: (state: CompanionTitlebarState) => void) => {
          onStateListener = cb
          return vi.fn()
        }),
        onMaxButtonState: vi.fn(() => vi.fn()),
        onFocusAddressBar: vi.fn(() => vi.fn()),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      const ball1Btn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-1"]')
      await ball1Btn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({
        action: 'floatingBallNavigate',
        ballId: 'ball-1',
      })

      ball1Btn.element.dispatchEvent(
        new PointerEvent('pointerdown', { button: 0, pointerId: 3, clientX: 40, clientY: 16 }),
      )
      vi.advanceTimersByTime(560)
      expect(sendAction).toHaveBeenCalledWith({
        action: 'floatingBallSave',
        ballId: 'ball-1',
      })
      window.dispatchEvent(
        new PointerEvent('pointerup', { button: 0, pointerId: 3, clientX: 40, clientY: 16 }),
      )

      await ball1Btn.trigger('contextmenu', { clientX: 52 })
      expect(sendAction).toHaveBeenCalledWith({
        action: 'floatingBallContextMenu',
        ballId: 'ball-1',
        anchorX: 52,
      })

      const overflowBtn = wrapper.get('[data-testid="toolbar-floating-ball-overflow"]')
      expect(overflowBtn.attributes('data-overflow-count')).toBe('2')
      expect(overflowBtn.text()).toBe('')
      await overflowBtn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({
        action: 'floatingBallOverflowMenu',
        ballIds: ['ball-2', 'ball-3'],
        anchorX: expect.any(Number),
      })

      // Single-window external companion windows (without tabs) clear floatingBallState and hide the strip
      onStateListener!({
        ...baseState,
        windowKind: 'external',
        floatingBallState: undefined,
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-strip"]').exists()).toBe(false)

      // External tabbed companion windows do not render floating ball toolbar buttons
      onStateListener!({
        ...baseState,
        windowKind: 'external',
        tabs: [
          {
            id: 'tab-1',
            title: 'Wiki',
            url: 'https://gbf.wiki/Main_Page',
            isLoading: false,
            isActive: true,
          },
        ],
        activeTabId: 'tab-1',
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-strip"]').exists()).toBe(false)

      wrapper.unmount()
    } finally {
      vi.useRealTimers()
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: previousInnerWidth,
      })
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('syncs bookmarkTopBarOverflowMode and dispatches overflow/bar/all bookmark menu actions in companion titlebar', async () => {
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null
    const sendAction = vi.fn()
    const baseState: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'light',
      language: 'zh',
      title: '伴随窗 · 主账号',
      profileColor: '#38bdf8',
      isMuted: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
      topChromeTier: 2,
      topChromeOrder: 'address-first',
      bookmarks: [
        { id: 'bm-1', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'bm-2', name: '编队', url: '#party', background: '#5fc829', index: 2, parent: 0, keymap: '' },
        { id: 'bm-3', name: '水滴', url: '#shop/exchange/trajectory', background: '#8dc3dd', index: 3, parent: 0, keymap: '' },
      ],
      bookmarkTopBarOrder: [],
      bookmarkTopBarOverflowMode: 'collapse',
    }

    const previousApi = window.companionTitlebar
    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'win32',
        getState: vi.fn(async () => baseState),
        onState: vi.fn((cb: (state: CompanionTitlebarState) => void) => {
          onStateListener = cb
          return vi.fn()
        }),
        onMaxButtonState: vi.fn(() => vi.fn()),
        onFocusAddressBar: vi.fn(() => vi.fn()),
        sendAction,
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      await flushPromises()
      await wrapper.vm.$nextTick()

      // Default collapse mode: empty-area right-click dispatches 'bar' mode
      await wrapper.get('[data-testid="top-bookmark-strip"]').trigger('contextmenu', { clientX: 60 })
      expect(sendAction).toHaveBeenCalledWith({
        action: 'popupBookmarkMenu',
        bookmarkMenuMode: 'bar',
        anchorX: 60,
      })

      // Narrow container triggers >> overflow button with exact overflowBookmarkIndices
      const contentEl = wrapper.get('[data-testid="top-bookmark-strip-content"]').element as HTMLElement
      const slotEls = wrapper.findAll('[data-testid="top-bookmark-slot"]')
      vi.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue(
        { left: 0, right: 160, width: 160, top: 0, bottom: 32, height: 32 } as DOMRect,
      )
      slotEls.forEach((slot, idx) => {
        const left = idx * 64
        vi.spyOn(slot.element, 'getBoundingClientRect').mockReturnValue(
          { left, right: left + 60, width: 60, top: 0, bottom: 32, height: 32 } as DOMRect,
        )
      })
      window.dispatchEvent(new Event('resize'))
      await wrapper.vm.$nextTick()

      sendAction.mockClear()
      const overflowBtn = wrapper.get('[data-testid="top-bookmark-more"]')
      expect(overflowBtn.attributes('data-overflow-count')).toBe('1')
      await overflowBtn.trigger('click')
      expect(sendAction).toHaveBeenCalledWith({
        action: 'popupBookmarkMenu',
        bookmarkMenuMode: 'overflow',
        anchorX: expect.any(Number),
        overflowBookmarkIndices: [2],
      })

      // Live push switching to legacy 'scroll' mode updates strip and restores 'all' menu
      onStateListener!({
        ...baseState,
        bookmarkTopBarOverflowMode: 'scroll',
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="top-bookmark-bar"]').attributes('data-overflow-mode')).toBe(
        'scroll',
      )
      sendAction.mockClear()
      await wrapper.get('[data-testid="top-bookmark-more"]').trigger('click')
      expect(sendAction).toHaveBeenCalledWith({
        action: 'popupBookmarkMenu',
        bookmarkMenuMode: 'all',
        anchorX: expect.any(Number),
      })

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'companionTitlebar', {
        configurable: true,
        writable: true,
        value: previousApi,
      })
      document.documentElement.classList.remove('dark', 'platform-mac', 'platform-win')
    }
  })

  it('hydrates floatingBallState from initial getState when an early push omits it and renders custom image balls', async () => {
    const imgUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    let resolveInitial!: (state: CompanionTitlebarState) => void
    const initialPromise = new Promise<CompanionTitlebarState>((resolve) => {
      resolveInitial = resolve
    })
    let onStateListener: ((state: CompanionTitlebarState) => void) | null = null

    const basePush: CompanionTitlebarState = {
      platform: 'win32',
      theme: 'dark',
      language: 'zh',
      title: '伴随窗',
      profileColor: '#38bdf8',
      isMuted: false,
      alwaysOnTop: false,
      isMaximized: false,
      isFullScreen: false,
      hasDesktopPageBarActive: false,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      gameEntry: 'web',
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      isCurrentUrlQuickSite: false,
    }

    const previousApi = window.companionTitlebar
    Object.defineProperty(window, 'companionTitlebar', {
      configurable: true,
      writable: true,
      value: {
        platform: 'win32',
        getState: vi.fn(() => initialPromise),
        onState: vi.fn((cb: (state: CompanionTitlebarState) => void) => {
          onStateListener = cb
          return vi.fn()
        }),
        onMaxButtonState: vi.fn(() => vi.fn()),
        onFocusAddressBar: vi.fn(() => vi.fn()),
        sendAction: vi.fn(),
      },
    })

    try {
      const wrapper = mount(CompanionTitlebarApp)
      // An early version-gated push arrives without floatingBallState
      onStateListener!({ ...basePush, isMuted: true })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-strip"]').exists()).toBe(false)

      // Initial getState resolves with floatingBallState -> hydrates without clobbering live isMuted
      resolveInitial({
        ...basePush,
        isMuted: false,
        floatingBallState: {
          enabled: true,
          reloadOnSameUrl: false,
          balls: [
            {
              id: 'ball-img',
              name: '贴图',
              enabled: true,
              displayMode: 'toolbar',
              color: '#38bdf8',
              opacity: 0.78,
              iconImage: imgUrl,
              keymap: '',
              savedUrl: 'https://game.granbluefantasy.jp/#quest',
              savedAt: 1000,
              position: { xRatio: 0.96, yRatio: 0.72 },
            },
          ],
        },
      })
      await Promise.resolve()
      await Promise.resolve()
      await wrapper.vm.$nextTick()

      const imgBtn = wrapper.get('[data-testid="toolbar-floating-ball-btn-ball-img"]')
      expect(imgBtn.attributes('data-icon-kind')).toBe('image')
      expect(
        imgBtn.get('[data-testid="toolbar-floating-ball-custom-image"] img').attributes('src'),
      ).toBe(imgUrl)

      // Subsequent push omitting floatingBallState keeps the hydrated toolbar image ball intact
      onStateListener!({ ...basePush, isMuted: false })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="toolbar-floating-ball-btn-ball-img"]').exists()).toBe(true)

      wrapper.unmount()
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
