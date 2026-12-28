import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcHandlers, ipcOnListeners } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  ipcOnListeners: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '1.9.0',
  },
  BrowserWindow: class {},
  View: class {},
  WebContentsView: class {
    webContents = {
      isDestroyed: () => false,
      setBackgroundThrottling: vi.fn(),
      setAudioMuted: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      loadURL: vi.fn(),
    }
    setBackgroundColor = vi.fn()
    setBounds = vi.fn()
  },
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
    setApplicationMenu: vi.fn(),
  },
  nativeImage: {
    createFromBitmap: vi.fn(() => ({ isEmpty: () => false })),
    createEmpty: vi.fn(() => ({
      isEmpty: () => false,
      addRepresentation: vi.fn(),
      setTemplateImage: vi.fn(),
    })),
  },
  clipboard: {
    readText: vi.fn(async () => ''),
    writeText: vi.fn(async () => {}),
    read: vi.fn(async () => []),
  },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcOnListeners.set(channel, listener)
    }),
    removeHandler: vi.fn((channel: string) => {
      ipcHandlers.delete(channel)
    }),
    removeAllListeners: vi.fn((channel: string) => {
      ipcOnListeners.delete(channel)
    }),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
}))

import { buildMacApplicationMenuTemplate } from '@main/appMenu'
import { createExtensionSidePanelView } from '@main/extensionSidePanelView'
import { GameViewController } from '@main/window/gameViewController'
import {
  buildExternalTabContextMenuTemplate,
  buildToolbarMenuTemplate,
  buildWebContentsContextMenuTemplate,
  buildWindowMenuTemplate,
  type CompanionMenuModel,
} from '@main/companion/menus'
import { dispatchCompanionTitlebarAction } from '@main/companion/titlebar'
import { IpcBridge } from '@main/ipc'
import { translate } from '@shared/i18n'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { IPC_CHANNEL_SENDER_POLICY } from '@shared/ipcChannelPolicy'
import { getHardReloadShortcutLabel, isHardReloadShortcut } from '@shared/platform'

afterEach(() => {
  ipcHandlers.clear()
  ipcOnListeners.clear()
  vi.clearAllMocks()
})

describe('hard reload shortcut helpers', () => {
  it('formats platform shortcut labels accurately', () => {
    expect(getHardReloadShortcutLabel('darwin')).toBe('Command+Shift+R')
    expect(getHardReloadShortcutLabel('darwin', { compact: true })).toBe('⌘⇧R')
    expect(getHardReloadShortcutLabel('win32')).toBe('Ctrl+Shift+R')
    expect(getHardReloadShortcutLabel('linux')).toBe('Ctrl+Shift+R')
  })

  it('matches Ctrl+Shift+R and Ctrl+F5 on Windows/Linux and Command+Shift+R on macOS', () => {
    expect(
      isHardReloadShortcut(
        { type: 'keyDown', key: 'R', code: 'KeyR', control: true, shift: true, meta: false, alt: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isHardReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', control: true, shift: false, meta: false, alt: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isHardReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', control: false, shift: false, meta: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isHardReloadShortcut(
        { type: 'keyDown', key: 'R', code: 'KeyR', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isHardReloadShortcut(
        { type: 'keyDown', key: 'R', code: 'KeyR', control: true, shift: true, meta: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isHardReloadShortcut(
        {
          type: 'keyDown',
          key: 'R',
          code: 'KeyR',
          control: true,
          shift: true,
          meta: false,
          alt: false,
          isAutoRepeat: true,
        },
        'win32',
      ),
    ).toBe(false)
  })
})

describe('macOS app menu and companion menus include hard reload', () => {
  it('wires Cmd+Shift+R in macOS View menu to onHardReloadGame', () => {
    const onHardReloadGame = vi.fn()
    const template = buildMacApplicationMenuTemplate({
      appName: 'GBF Accelerator Browser',
      language: 'zh',
      onNavigateBack: vi.fn(),
      onNavigateForward: vi.fn(),
      onReloadGame: vi.fn(),
      onHardReloadGame,
      onZoomIn: vi.fn(),
      onZoomOut: vi.fn(),
      onZoomReset: vi.fn(),
      onToggleDevTools: vi.fn(),
    })

    const viewMenu = template[2].submenu as Electron.MenuItemConstructorOptions[]
    const hardReloadItem = viewMenu.find((item) => item.accelerator === 'Cmd+Shift+R')
    expect(hardReloadItem).toBeDefined()
    hardReloadItem?.click?.({} as never, undefined, {} as never)
    expect(onHardReloadGame).toHaveBeenCalledTimes(1)
  })

  it('wires hardReload across companion window/toolbar/context/tab menus and titlebar action', () => {
    const onHardReload = vi.fn()
    const onHardReloadTab = vi.fn()
    const model: CompanionMenuModel = {
      entry: {
        zoomFactor: 1,
        dockSide: 'none',
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        isMuted: false,
      } as never,
      t: (key, params) => translate('zh', key, params),
      language: 'zh',
      currentUrl: 'https://game.granbluefantasy.jp/',
      getCurrentUrl: () => 'https://game.granbluefantasy.jp/',
      quickSites: [],
      canSaveQuickSite: false,
      isCurrentUrlQuickSite: false,
      isMobileEntry: false,
      canGoBack: true,
      canGoForward: false,
      alwaysOnTop: false,
      shortcutAlwaysOnTop: 'Alt+T',
      shortcutFocusAddressBar: 'Alt+D',
      canOpenExternalLink: () => true,
      onFocusAddressBar: vi.fn(),
      onCopy: vi.fn(),
      onInspect: vi.fn(),
      onClose: vi.fn(),
      onBack: vi.fn(),
      onForward: vi.fn(),
      onReload: vi.fn(),
      onHardReload,
      onToggleAlwaysOnTop: vi.fn(),
      onToggleQuickSite: vi.fn(),
      onOpenQuickSite: vi.fn(),
      setZoomFactor: vi.fn(),
      setDockSide: vi.fn(),
      toggleMobageBar: vi.fn(),
      toggleGbfSubmenu: vi.fn(),
      toggleMute: vi.fn(),
    }

    const hardLabel = translate('zh', 'menus.companionWindow.hardReload')

    const toolbarItem = buildToolbarMenuTemplate(model).find((i) => i.label === hardLabel)
    expect(toolbarItem).toBeDefined()
    toolbarItem?.click?.({} as never, undefined, {} as never)

    const ctxItem = buildWebContentsContextMenuTemplate(model, {
      x: 10,
      y: 10,
      editFlags: { canCopy: false },
    }).find((i) => i.label === hardLabel)
    expect(ctxItem).toBeDefined()
    ctxItem?.click?.({} as never, undefined, {} as never)

    const winNavMenu = buildWindowMenuTemplate(model)[0]
      .submenu as Electron.MenuItemConstructorOptions[]
    const winItem = winNavMenu.find((i) => i.label === hardLabel)
    expect(winItem).toBeDefined()
    winItem?.click?.({} as never, undefined, {} as never)

    expect(onHardReload).toHaveBeenCalledTimes(3)

    const tabItem = buildExternalTabContextMenuTemplate({
      t: (key, params) => translate('zh', key, params),
      canDuplicate: true,
      hasOtherTabs: false,
      hasTabsToRight: false,
      canOpenInNewWindow: true,
      onReloadTab: vi.fn(),
      onHardReloadTab,
      onDuplicateTab: vi.fn(),
      onCloseTab: vi.fn(),
      onCloseOtherTabs: vi.fn(),
      onCloseTabsToRight: vi.fn(),
      onOpenTabInNewWindow: vi.fn(),
    }).find((i) => i.label === hardLabel)
    expect(tabItem).toBeDefined()
    tabItem?.click?.({} as never, undefined, {} as never)
    expect(onHardReloadTab).toHaveBeenCalledTimes(1)

    const titlebarHardReload = vi.fn()
    dispatchCompanionTitlebarAction(
      { action: 'hardReload' },
      {
        back: vi.fn(),
        reload: vi.fn(),
        hardReload: titlebarHardReload,
        toggleMute: vi.fn(),
        toggleAlwaysOnTop: vi.fn(),
        popupMenu: vi.fn(),
        popupQuickSites: vi.fn(),
        toggleQuickSite: vi.fn(),
        navigate: vi.fn(),
        focusGame: vi.fn(),
        minimize: vi.fn(),
        toggleMaximize: vi.fn(),
        close: vi.fn(),
      },
    )
    expect(titlebarHardReload).toHaveBeenCalledTimes(1)
  })
})

describe('NAV_HARD_RELOAD & TOOLBAR_POPUP_RELOAD_MENU IPC authorization', () => {
  it('enforces shell-only policy and dispatches reloadIgnoringCache + reload popup menu', async () => {
    expect(IPC_CHANNEL_SENDER_POLICY[IPC_CHANNELS.NAV_HARD_RELOAD]).toBe('shell')
    expect(IPC_CHANNEL_SENDER_POLICY[IPC_CHANNELS.TOOLBAR_POPUP_RELOAD_MENU]).toBe('shell')

    const shellWc = { id: 10, isDestroyed: () => false }
    const gameWc = { id: 20, isDestroyed: () => false }
    const reload = vi.fn()
    const reloadIgnoringCache = vi.fn()
    const popupToolbarMenu = vi.fn()

    const runtime = {
      profileId: 'default',
      getMainWindow: () => null,
      windowManager: {
        getShellWebContents: () => shellWc,
        getInlineToolPanelWebContents: () => null,
        getAliveGameWebContents: () => gameWc,
        getLayoutState: () => ({ gameLoadError: null }),
        reload,
        reloadIgnoringCache,
        popupToolbarMenu,
      },
      companionWindows: { isAliveGameWebContents: () => false },
    }

    const bridge = new IpcBridge({
      engineManager: { getInfo: () => ({ mode: 'unavailable' }) } as never,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: false }),
        syncIfNeeded: vi.fn(async () => ({})),
      } as never,
      appSettingsManager: { getSettings: () => ({ language: 'zh', theme: 'dark' }) } as never,
      profileManager: { setGetLanguage: vi.fn(), listProfiles: () => [] } as never,
      bookmarkManager: {} as never,
      gestureManager: {} as never,
      coordinator: {
        getPrimaryRuntime: () => runtime as never,
        getRuntime: () => runtime as never,
        listRuntimes: () => [runtime as never],
        resolveRuntimeBySender: (s: unknown) =>
          s === shellWc || s === gameWc ? (runtime as never) : null,
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
    })
    bridge.registerHandlers()

    const hardReloadListener = ipcOnListeners.get(IPC_CHANNELS.NAV_HARD_RELOAD)
    expect(hardReloadListener).toBeTypeOf('function')
    hardReloadListener!({ sender: gameWc })
    expect(reloadIgnoringCache).not.toHaveBeenCalled()
    hardReloadListener!({ sender: shellWc })
    expect(reloadIgnoringCache).toHaveBeenCalledTimes(1)

    const popupHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_RELOAD_MENU)
    expect(popupHandler).toBeTypeOf('function')
    expect(() => popupHandler!({ sender: gameWc }, 60)).toThrow('Unauthorized IPC sender')

    await popupHandler!({ sender: shellWc }, 60)
    expect(popupToolbarMenu).toHaveBeenCalledTimes(1)
    const menuItems = popupToolbarMenu.mock.calls[0][0] as Electron.MenuItemConstructorOptions[]
    expect(menuItems).toHaveLength(2)
    menuItems[0]?.click?.({} as never, undefined, {} as never)
    menuItems[1]?.click?.({} as never, undefined, {} as never)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reloadIgnoringCache).toHaveBeenCalledTimes(2)

    bridge.dispose()
  })
})

describe('GameViewController.reloadIgnoringCache & extensionSidePanelView hard reload', () => {
  it('awaits session.clearCache before reloadIgnoringCache, tolerates clearCache failure, and deduplicates burst calls', async () => {
    vi.useFakeTimers()
    try {
      const callOrder: string[] = []
      let resolveClear!: () => void
      const clearCache = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            callOrder.push('clearCache:start')
            resolveClear = () => {
              callOrder.push('clearCache:done')
              resolve()
            }
          }),
      )
      const reloadIgnoringCacheWc = vi.fn(() => {
        callOrder.push('reloadIgnoringCache')
      })
      const diagEvents: unknown[] = []
      const diagnosticsSink = Object.assign(
        (entry: unknown) => {
          diagEvents.push(entry)
        },
        { isEnabled: () => true },
      )

      const ctrl = new GameViewController({
        partition: 'persist:gbf-game',
        preloadDir: process.cwd(),
        initialUrl: 'https://game.granbluefantasy.jp/',
        diagnosticsSink: diagnosticsSink as never,
        callbacks: {
          getMainWindow: () => null,
          getDefaultEntryUrl: () => 'https://game.granbluefantasy.jp/',
          getLanguage: () => 'zh',
          getTheme: () => 'dark',
          getAppVersion: () => '1.9.0',
          getKeepRunningInBackground: () => false,
          getClipboardReadEnabled: () => false,
          getGameEntry: () => 'web',
          isClosingOrDisposed: () => false,
          getEffectiveMobageBarVisible: () => false,
          getEffectiveGbfSubmenuVisible: () => false,
          isLayoutSuspendedForModal: () => false,
          getGameZoomFactor: () => 1,
          getTarouAudioMuted: () => false,
          setTarouSidePanelMuted: vi.fn(),
          onSyncVisibility: vi.fn(),
          onStateChanged: vi.fn(),
          onLayoutRecomputeNeeded: vi.fn(),
        } as never,
      })

      ;(ctrl as unknown as { gameView: unknown }).gameView = {
        webContents: {
          isDestroyed: () => false,
          session: { clearCache },
          reloadIgnoringCache: reloadIgnoringCacheWc,
        },
      }

      // First call + concurrent second call while clearCache is in flight -> coalesced into one!
      const p1 = ctrl.reloadIgnoringCache()
      const p2 = ctrl.reloadIgnoringCache()
      expect(clearCache).toHaveBeenCalledTimes(1)
      expect(reloadIgnoringCacheWc).not.toHaveBeenCalled()

      resolveClear()
      await Promise.all([p1, p2])
      expect(callOrder).toEqual(['clearCache:start', 'clearCache:done', 'reloadIgnoringCache'])
      expect(reloadIgnoringCacheWc).toHaveBeenCalledTimes(1)
      expect(diagEvents).toEqual([
        { category: 'nav', event: 'game-hard-reload', data: { clearHttpCache: true } },
      ])

      // Rapid repeat within 250ms dedup window (e.g. macOS menu + before-input-event) is suppressed
      vi.advanceTimersByTime(100)
      await ctrl.reloadIgnoringCache()
      expect(clearCache).toHaveBeenCalledTimes(1)
      expect(reloadIgnoringCacheWc).toHaveBeenCalledTimes(1)

      // After dedup window expires, clearCache failure still falls through to reloadIgnoringCache
      vi.advanceTimersByTime(200)
      clearCache.mockRejectedValueOnce(new Error('cache busy'))
      await ctrl.reloadIgnoringCache()
      expect(clearCache).toHaveBeenCalledTimes(2)
      expect(reloadIgnoringCacheWc).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('forwards hard reload shortcut from extensionSidePanelView before-input-event', () => {
    const onHardReloadGame = vi.fn()
    const panelView = createExtensionSidePanelView({
      gameSession: {} as never,
      getMenuWindow: () => null,
      getTheme: () => 'dark',
      getLanguage: () => 'zh',
      getGameEntry: () => 'web',
      getKeepRunningInBackground: () => false,
      getAudioMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: vi.fn(),
      onHardReloadGame,
    })

    const onMock = panelView.webContents.on as unknown as ReturnType<typeof vi.fn>
    const beforeInputCall = onMock.mock.calls.find((call) => call[0] === 'before-input-event')
    expect(beforeInputCall).toBeDefined()
    const listener = beforeInputCall![1] as (
      event: { preventDefault: () => void },
      input: Record<string, unknown>,
    ) => void

    const preventDefault = vi.fn()
    const input =
      process.platform === 'darwin'
        ? { type: 'keyDown', key: 'R', code: 'KeyR', meta: true, shift: true, control: false, alt: false }
        : { type: 'keyDown', key: 'R', code: 'KeyR', control: true, shift: true, meta: false, alt: false }
    listener({ preventDefault }, input)

    expect(onHardReloadGame).toHaveBeenCalledTimes(1)
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })
})
