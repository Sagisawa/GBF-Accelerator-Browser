import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { translate } from '@shared/i18n'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
  getResetWindowOpacityShortcutLabel,
} from '@shared/platform'
import {
  LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
  LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
  LOW_WINDOW_OPACITY_TOAST_ID,
  LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
} from '@main/windowOpacityController'
import type { GameEntryId } from '@shared/types'

const ipcHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
const ipcOnListeners = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
      ipcOnListeners.set(channel, listener)
    }),
  },
  nativeImage: {
    createFromBitmap: vi.fn((_buf: Buffer, opts: { width: number; height: number }) => ({
      isEmpty: () => false,
      toPNG: () => Buffer.from(`png-${opts.width}x${opts.height}`),
    })),
    createEmpty: vi.fn(() => {
      const reps: Array<{ scaleFactor: number; buffer: Buffer }> = []
      return {
        isEmpty: () => reps.length === 0,
        addRepresentation: (rep: { scaleFactor: number; buffer: Buffer }) => {
          reps.push(rep)
        },
        setTemplateImage: vi.fn(),
      }
    }),
  },
}))

import { registerLayoutNavIpc } from '@main/ipc/layoutNavIpc'
import { registerExtensionIpc } from '@main/ipc/extensionIpc'
import { registerToolsIpc } from '@main/ipc/toolsIpc'
import type { IpcContext } from '@main/ipc/context'
import type {
  CompanionStartPageConfig,
  DownloadItemInfo,
  ImmersiveToolbarTriggerMode,
  QuickSiteItem,
} from '@shared/types'

describe('layoutNavIpc TOOLBAR_POPUP_MORE_MENU', () => {
  let currentEntry: GameEntryId
  let currentMuted: boolean
  let currentAlwaysOnTop: boolean
  let currentImmersiveMode: boolean
  let currentMobageBarVisible: boolean
  let currentGbfSubmenuVisible: boolean
  let currentDevToolsOpen: boolean
  let currentProfileColor: string
  let currentTriggerMode: ImmersiveToolbarTriggerMode
  let currentTopChromeTier: 0 | 1 | 2
  let currentTopChromeOrder: 'address-first' | 'bookmarks-first'
  let capturedAnchorY: number | undefined
  let currentGameUrl: string
  let currentCompanionStartPage: CompanionStartPageConfig
  let currentQuickSites: QuickSiteItem[]
  let openCompanionWindowsList: Array<{ id: number }>
  let capturedTemplate: MenuItemConstructorOptions[]
  let currentDownloads: DownloadItemInfo[]
  let popupTargetWinArg: unknown
  let tabOverflowOpen: ReturnType<typeof vi.fn>
  let tabOverflowSetAvailable: ReturnType<typeof vi.fn>
  const senderWin = { id: 42, isDestroyed: () => false }
  const mainShellSender = { id: 101 }
  const toolPanelSender = { id: 102 }
  const unauthorizedSender = { id: 999 }
  let minimizeMainWindow: ReturnType<typeof vi.fn>
  let toggleMaximizeMainWindow: ReturnType<typeof vi.fn>
  let closeMainWindow: ReturnType<typeof vi.fn>
  let focusAddressBar: ReturnType<typeof vi.fn>
  let focusGameView: ReturnType<typeof vi.fn>
  let setAddressBarFocused: ReturnType<typeof vi.fn>
  let toolPanelMinimize: ReturnType<typeof vi.fn>
  let companionGetTitlebarState: ReturnType<typeof vi.fn>
  let companionHandleTitlebarAction: ReturnType<typeof vi.fn>
  const detachedPanelWin = { id: 43, isDestroyed: () => false, minimize: () => toolPanelMinimize() }
  let openImmersiveSettings: ReturnType<typeof vi.fn>
  let openCompanionSettings: ReturnType<typeof vi.fn>
  let openQuickSitesSettings: ReturnType<typeof vi.fn>
  let openBookmarkManager: ReturnType<typeof vi.fn>
  let navigateMainWindow: ReturnType<typeof vi.fn>
  let applyAddressBarQuickSitePresets: ReturnType<typeof vi.fn>
  let setImmersiveToolbarTrigger: ReturnType<typeof vi.fn>
  let setTopChromeTier: ReturnType<typeof vi.fn>
  let setTopChromeOrder: ReturnType<typeof vi.fn>
  let setCompanionStartPage: ReturnType<typeof vi.fn>
  let currentWindowOpacity: number
  let currentWindowOpacityOnlyWhenUnfocused: boolean
  let setWindowOpacity: ReturnType<typeof vi.fn>
  let setWindowOpacityOnlyWhenUnfocused: ReturnType<typeof vi.fn>
  let activeToastId: string | null
  let notifyToolbarToast: ReturnType<typeof vi.fn>
  let dismissToolbarToast: ReturnType<typeof vi.fn>
  let companionOpen: ReturnType<typeof vi.fn>
  let companionCloseAll: ReturnType<typeof vi.fn>
  let ensureMissingForSitesMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    ipcHandlers.clear()
    ipcOnListeners.clear()
    currentEntry = 'web'
    currentMuted = false
    currentAlwaysOnTop = false
    currentImmersiveMode = false
    currentMobageBarVisible = false
    currentGbfSubmenuVisible = false
    currentDevToolsOpen = false
    currentProfileColor = '#38bdf8'
    currentTriggerMode = 'handle'
    currentTopChromeTier = 0
    currentTopChromeOrder = 'address-first'
    capturedAnchorY = undefined
    currentGameUrl = 'https://game.granbluefantasy.jp/#raid/12345'
    currentCompanionStartPage = { mode: 'current', customUrl: '' }
    currentQuickSites = []
    openCompanionWindowsList = []
    capturedTemplate = []
    currentDownloads = []
    popupTargetWinArg = undefined
    tabOverflowOpen = vi.fn()
    tabOverflowSetAvailable = vi.fn()
    minimizeMainWindow = vi.fn()
    toggleMaximizeMainWindow = vi.fn()
    closeMainWindow = vi.fn()
    focusAddressBar = vi.fn()
    focusGameView = vi.fn()
    setAddressBarFocused = vi.fn()
    toolPanelMinimize = vi.fn()
    companionGetTitlebarState = vi.fn(() => ({ title: 'GBF 伴随窗 · 主账号' }))
    companionHandleTitlebarAction = vi.fn()
    openImmersiveSettings = vi.fn()
    openCompanionSettings = vi.fn()
    openQuickSitesSettings = vi.fn()
    openBookmarkManager = vi.fn()
    navigateMainWindow = vi.fn()
    applyAddressBarQuickSitePresets = vi.fn()
    setImmersiveToolbarTrigger = vi.fn((mode: ImmersiveToolbarTriggerMode) => {
      currentTriggerMode = mode
    })
    setTopChromeTier = vi.fn((tier: 0 | 1 | 2) => {
      currentTopChromeTier = tier
    })
    setTopChromeOrder = vi.fn((order: 'address-first' | 'bookmarks-first') => {
      currentTopChromeOrder = order
    })
    setCompanionStartPage = vi.fn((cfg: CompanionStartPageConfig) => {
      currentCompanionStartPage = cfg
    })
    currentWindowOpacity = 1
    currentWindowOpacityOnlyWhenUnfocused = false
    setWindowOpacity = vi.fn((opacity: number) => {
      currentWindowOpacity = opacity
      return {
        windowOpacity: currentWindowOpacity,
        windowOpacityOnlyWhenUnfocused: currentWindowOpacityOnlyWhenUnfocused,
      }
    })
    setWindowOpacityOnlyWhenUnfocused = vi.fn((enabled: boolean) => {
      currentWindowOpacityOnlyWhenUnfocused = enabled
      return {
        windowOpacity: currentWindowOpacity,
        windowOpacityOnlyWhenUnfocused: currentWindowOpacityOnlyWhenUnfocused,
      }
    })
    activeToastId = null
    notifyToolbarToast = vi.fn((_payload: unknown, options?: { id?: string }) => {
      activeToastId = options?.id ?? null
      return true
    })
    dismissToolbarToast = vi.fn((id: string) => {
      if (activeToastId === id) {
        activeToastId = null
        return true
      }
      return false
    })
    companionOpen = vi.fn()
    companionCloseAll = vi.fn()
    ensureMissingForSitesMock = vi.fn(async () => {})

    const fakeRuntime = {
      getMainWindow: () => ({ getContentSize: () => [600, 800] }),
      getEffectiveGameEntry: () => currentEntry,
      notifyToolbarToast,
      dismissToolbarToast,
      isToolbarToastActive: (id: string) => activeToastId === id,
      companionWindows: {
        open: companionOpen,
        closeAll: companionCloseAll,
        listOpenWindows: () => openCompanionWindowsList,
        getTitlebarStateBySender: companionGetTitlebarState,
        handleTitlebarAction: companionHandleTitlebarAction,
      },
      toolPanelWindow: {
        getWebContents: () => toolPanelSender,
        getWindow: () => detachedPanelWin,
      },
      downloadManager: {
        getDownloads: () => currentDownloads,
      },
      windowManager: {
        getLayoutState: () => ({
          profileId: 'default',
          profileName: '默认账号',
          profileColor: currentProfileColor,
          gameEntry: currentEntry,
          isMuted: currentMuted,
          alwaysOnTop: currentAlwaysOnTop,
          immersiveMode: currentImmersiveMode,
          rightCollapsed: true,
          mobageBarVisible: currentMobageBarVisible,
          gbfSubmenuVisible: currentGbfSubmenuVisible,
          isDevToolsOpen: currentDevToolsOpen,
        }),
        popupToolbarMenu: (
          template: MenuItemConstructorOptions[],
          _anchorX?: number,
          anchorY?: number,
          targetWin?: unknown,
        ) => {
          capturedTemplate = template
          capturedAnchorY = anchorY
          popupTargetWinArg = targetWin
        },
        getEffectiveTopBarHeight: () =>
          currentTopChromeTier === 2
            ? 100
            : currentTopChromeTier === 1
              ? currentTopChromeOrder === 'bookmarks-first'
                ? 66
                : 68
              : 34,
        getTopBookmarkBarBottomY: () =>
          currentTopChromeOrder === 'bookmarks-first' && currentTopChromeTier >= 1 ? 66 : 100,
        copyCurrentUrl: vi.fn(),
        focusAddressBar,
        focusGameView,
        setAddressBarFocused,
        toggleMute: vi.fn(),
        toggleAlwaysOnTop: vi.fn(),
        toggleImmersiveMode: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openImmersiveSettings,
        openCompanionSettings,
        openQuickSitesSettings,
        openBookmarkManager,
        navigate: navigateMainWindow,
        getGameTabInfo: () => ({ id: 1, url: currentGameUrl }),
        getShellWebContents: () => mainShellSender,
        minimizeMainWindow,
        toggleMaximizeMainWindow,
        closeMainWindow,
      },
      userscriptHost: {
        getMenuCommands: () => [],
      },
    }

    const fakeCtx = {
      resolveRuntime: () => fakeRuntime,
      resolveShellRuntime: (sender: unknown) =>
        sender === unauthorizedSender ? null : fakeRuntime,
      resolveSenderWindow: () => senderWin,
      resolveSenderContentOffset: (sender: unknown) =>
        sender === toolPanelSender ? { x: 480, y: 34 } : { x: 0, y: 0 },
      tabOverflowMenu: {
        open: tabOverflowOpen,
        setOverflowAvailable: tabOverflowSetAvailable,
        owns: () => false,
        close: vi.fn(),
        handleSelect: vi.fn(),
      },
      tarouHost: {
        getStatus: () => ({ loaded: false }),
      },
      customExtensionHost: {
        getStatus: () => ({ masterEnabled: false, riskAcknowledged: false, extensions: [] }),
      },
      userscriptHost: {
        getStatus: () => ({ masterEnabled: false, riskAcknowledged: false, scripts: [] }),
      },
      appSettingsManager: {
        getSettings: () => ({
          language: 'zh',
          immersiveToolbarTrigger: currentTriggerMode,
          topChromeTier: currentTopChromeTier,
          topChromeOrder: currentTopChromeOrder,
          companionStartPage: currentCompanionStartPage,
          addressBarQuickSites: currentQuickSites,
          windowOpacity: currentWindowOpacity,
          windowOpacityOnlyWhenUnfocused: currentWindowOpacityOnlyWhenUnfocused,
        }),
        setImmersiveToolbarTrigger,
        setTopChromeTier,
        setTopChromeOrder,
        setCompanionStartPage,
        setWindowOpacity,
        setWindowOpacityOnlyWhenUnfocused,
        applyAddressBarQuickSitePresets,
      },
      t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
      buildProfileMenuTemplate: () => [],
      buildUserscriptMenuTemplate: () => [],
      buildDownloadsMenuTemplate: () => [{ label: 'item-entry' }],
      gestureManager: { getConfig: () => ({}) },
      bookmarkManager: {
        getState: () => ({ list: [], config: {} }),
      },
      floatingBallManager: {},
      quickSiteFaviconService: {
        getMenuIcon: (url: string) => (url === 'https://gbf.wiki/' ? { fakeIcon: true } : undefined),
        ensureMissingForSites: ensureMissingForSitesMock,
        getFaviconDataUrlMap: () => ({}),
      },
    } as unknown as IpcContext

    registerLayoutNavIpc(fakeCtx)
    registerExtensionIpc(fakeCtx)
    registerToolsIpc(fakeCtx)
  })

  it('includes Mobage bar and GBF submenu toggles for web and steam entries, and hides them for gree', () => {
    const handler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)
    expect(handler).toBeTypeOf('function')

    const mobageLabel = translate('zh', 'menus.toolbar.showMobageBar')
    const submenuLabel = translate('zh', 'menus.toolbar.showGbfSubmenu')
    const expandLabel = translate('zh', 'menus.toolbar.expandPanel')

    currentEntry = 'web'
    handler!({ sender: {} }, 100)
    const webLabels = capturedTemplate.map((item) => item.label).filter(Boolean)
    expect(webLabels).toContain(mobageLabel)
    expect(webLabels).toContain(submenuLabel)
    expect(webLabels).toContain(expandLabel)

    currentEntry = 'steam'
    handler!({ sender: {} }, 100)
    const steamLabels = capturedTemplate.map((item) => item.label).filter(Boolean)
    expect(steamLabels).toContain(mobageLabel)
    expect(steamLabels).toContain(submenuLabel)

    currentEntry = 'gree'
    handler!({ sender: {} }, 100)
    const greeLabels = capturedTemplate.map((item) => item.label).filter(Boolean)
    expect(greeLabels).not.toContain(mobageLabel)
    expect(greeLabels).not.toContain(submenuLabel)
    expect(greeLabels).toContain(expandLabel)
  })

  it('includes Downloads submenu in more menu when downloads exist and anchors downloads popup to sender window', () => {
    const moreHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)
    const dlHandler = ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_POPUP_MENU)
    expect(moreHandler).toBeTypeOf('function')
    expect(dlHandler).toBeTypeOf('function')

    // No downloads -> omitted
    moreHandler!({ sender: {} }, 100)
    expect(capturedTemplate.some((item) => item.label?.startsWith('下载'))).toBe(false)

    // Active download with percent
    currentDownloads = [
      {
        id: 'dl-1',
        filename: 'Tarou-Extension-4.0.9.zip',
        url: 'https://example.com/tarou.zip',
        savePath: 'C:\\Downloads\\Tarou-Extension-4.0.9.zip',
        receivedBytes: 420,
        totalBytes: 1000,
        percent: 42,
        speedBytesPerSec: 100,
        state: 'progressing',
        startedAt: 1,
        updatedAt: 2,
      },
    ]
    moreHandler!({ sender: {} }, 100)
    const dlMenuItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.downloadsMenuStatus', { status: '42%' }),
    )
    expect(dlMenuItem).toBeDefined()
    expect(Array.isArray(dlMenuItem?.submenu)).toBe(true)

    // Completed download
    currentDownloads = [{ ...currentDownloads[0], state: 'completed', percent: 100, receivedBytes: 1000 }]
    moreHandler!({ sender: {} }, 100)
    expect(
      capturedTemplate.some(
        (item) =>
          item.label ===
          translate('zh', 'menus.toolbar.downloadsMenuStatus', {
            status: translate('zh', 'menus.downloads.completed'),
          }),
      ),
    ).toBe(true)

    // DOWNLOADS_POPUP_MENU anchors to resolved sender window (e.g. ToolPanelWindow)
    dlHandler!({ sender: {} }, 120)
    expect(popupTargetWinArg).toBe(senderWin)
  })

  it('allows window control IPCs only from the main window shell WebContents', () => {
    const onMin = ipcOnListeners.get(IPC_CHANNELS.WINDOW_MINIMIZE)
    const onMax = ipcOnListeners.get(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE)
    const onClose = ipcOnListeners.get(IPC_CHANNELS.WINDOW_CLOSE)
    expect(onMin).toBeTypeOf('function')
    expect(onMax).toBeTypeOf('function')
    expect(onClose).toBeTypeOf('function')

    // Non-main-shell senders (e.g. detached ToolPanelWindow or gameView) are ignored
    onMin!({ sender: toolPanelSender })
    onMax!({ sender: toolPanelSender })
    onClose!({ sender: toolPanelSender })
    expect(minimizeMainWindow).not.toHaveBeenCalled()
    expect(toggleMaximizeMainWindow).not.toHaveBeenCalled()
    expect(closeMainWindow).not.toHaveBeenCalled()

    // Main shell sender triggers window controls
    onMin!({ sender: mainShellSender })
    onMax!({ sender: mainShellSender })
    onClose!({ sender: mainShellSender })
    expect(minimizeMainWindow).toHaveBeenCalledTimes(1)
    expect(toggleMaximizeMainWindow).toHaveBeenCalledTimes(1)
    expect(closeMainWindow).toHaveBeenCalledTimes(1)
  })

  it('shows immersive trigger quick-settings submenu only when immersiveMode is active', () => {
    const moreHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!
    const submenuLabel = translate('zh', 'menus.toolbar.immersiveTriggerMenu')

    // Hidden when immersiveMode is off
    currentImmersiveMode = false
    moreHandler({ sender: {} }, 100)
    expect(capturedTemplate.some((item) => item.label === submenuLabel)).toBe(false)

    // Visible when immersiveMode is on, reflects active trigger, switches modes, and opens settings
    currentImmersiveMode = true
    currentTriggerMode = 'handle'
    moreHandler({ sender: {} }, 100)
    const triggerItem = capturedTemplate.find((item) => item.label === submenuLabel)
    expect(triggerItem).toBeDefined()
    const sub = triggerItem?.submenu as MenuItemConstructorOptions[]
    expect(sub).toHaveLength(5)
    expect(sub[0]).toMatchObject({
      label: translate('zh', 'settings.window.immersiveTriggerHandle'),
      type: 'radio',
      checked: true,
    })
    expect(sub[1]).toMatchObject({
      label: translate('zh', 'settings.window.immersiveTriggerHover'),
      type: 'radio',
      checked: false,
    })
    expect(sub[2]).toMatchObject({
      label: translate('zh', 'settings.window.immersiveTriggerShortcut'),
      type: 'radio',
      checked: false,
    })
    sub[1].click?.({} as never, undefined, {} as never)
    expect(setImmersiveToolbarTrigger).toHaveBeenCalledWith('hover')
    sub[4].click?.({} as never, undefined, {} as never)
    expect(openImmersiveSettings).toHaveBeenCalledTimes(1)
  })

  it('offsets tab overflow and tarou action menu anchors by sender content bounds when opened from inlineToolPanelView', async () => {
    const openOverflow = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_OPEN_TAB_OVERFLOW)!
    const openTarouMenu = ipcHandlers.get(IPC_CHANNELS.TAROU_OPEN_ACTION_MENU)!

    await openOverflow(
      { sender: toolPanelSender },
      {
        items: [{ id: 'settings', label: '手势' }],
        anchor: { left: 100, top: 8, right: 128, bottom: 36 },
        theme: 'light',
      },
    )
    expect(tabOverflowOpen).toHaveBeenLastCalledWith(
      expect.objectContaining({
        anchor: { left: 580, top: 42, right: 608, bottom: 70 },
      }),
    )

    await openTarouMenu(
      { sender: mainShellSender },
      {
        items: [{ id: 'reloadTarou', label: '重载' }],
        anchor: { left: 20, top: 10, right: 48, bottom: 38 },
        theme: 'dark',
      },
    )
    expect(tabOverflowOpen).toHaveBeenLastCalledWith(
      expect.objectContaining({
        anchor: { left: 20, top: 10, right: 48, bottom: 38 },
      }),
    )

    await openTarouMenu(
      { sender: toolPanelSender },
      {
        items: [{ id: 'reloadTarou', label: '重载' }],
        anchor: { left: 20, top: 10, right: 48, bottom: 38 },
        theme: 'dark',
      },
    )
      expect(tabOverflowOpen).toHaveBeenLastCalledWith(
        expect.objectContaining({
          anchor: { left: 500, top: 44, right: 528, bottom: 72 },
        }),
      )
  })

  it('resolves COMPANION_OPEN_URL via companionStartPage when url is omitted and preserves explicit url', () => {
    const openCompanion = ipcHandlers.get(IPC_CHANNELS.COMPANION_OPEN_URL)!
    expect(openCompanion).toBeTypeOf('function')

    // Default current mode -> uses current game URL
    openCompanion({ sender: mainShellSender })
    expect(companionOpen).toHaveBeenLastCalledWith({
      url: 'https://game.granbluefantasy.jp/#raid/12345',
      dockSide: undefined,
    })

    // Mypage mode respects per-account gameEntry (steam)
    currentEntry = 'steam'
    currentCompanionStartPage = { mode: 'mypage', customUrl: '' }
    openCompanion({ sender: mainShellSender }, { dockSide: 'left' })
    expect(companionOpen).toHaveBeenLastCalledWith({
      url: 'https://steam.granbluefantasy.com/#mypage',
      dockSide: 'left',
    })

    // Custom mode supports #hash shorthand and external guide URLs
    currentCompanionStartPage = { mode: 'custom', customUrl: '#quest/assist' }
    openCompanion({ sender: mainShellSender })
    expect(companionOpen).toHaveBeenLastCalledWith({
      url: 'https://steam.granbluefantasy.com/#quest/assist',
      dockSide: undefined,
    })

    currentCompanionStartPage = { mode: 'custom', customUrl: 'https://gbf.wiki/Main_Page' }
    openCompanion({ sender: mainShellSender })
    expect(companionOpen).toHaveBeenLastCalledWith({
      url: 'https://gbf.wiki/Main_Page',
      dockSide: undefined,
    })

    // Explicit URL is never overridden by companionStartPage
    openCompanion({ sender: mainShellSender }, { url: 'https://game.granbluefantasy.jp/#party/index/0/npc/0' })
    expect(companionOpen).toHaveBeenLastCalledWith({
      url: 'https://game.granbluefantasy.jp/#party/index/0/npc/0',
      dockSide: undefined,
    })
  })

  it('builds TOOLBAR_POPUP_COMPANION_MENU with quick actions, default mode radios, settings jump, and conditional close-all', () => {
    const popupCompanionMenu = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_COMPANION_MENU)!
    expect(popupCompanionMenu).toBeTypeOf('function')

    currentEntry = 'web'
    currentCompanionStartPage = { mode: 'mypage', customUrl: 'https://gbf.wiki/Main_Page' }
    openCompanionWindowsList = [{ id: 1 }]

    popupCompanionMenu({ sender: mainShellSender }, 120)
    expect(popupTargetWinArg).toBe(senderWin)

    const openCurrentItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.companionOpenCurrent'),
    )
    const openMypageItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.companionOpenMypage'),
    )
    const openCustomItem = capturedTemplate.find((item) =>
      item.label?.startsWith(translate('zh', 'menus.toolbar.companionOpenCustom', { target: '' }).split('(')[0]),
    )
    const defaultModeItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.companionDefaultModeMenu'),
    )
    const settingsItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.companionOpenSettings'),
    )
    const closeAllItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'settings.window.closeAllCompanions'),
    )

    expect(openCurrentItem).toBeDefined()
    expect(openMypageItem).toBeDefined()
    expect(openCustomItem).toBeDefined()
    expect(defaultModeItem).toBeDefined()
    expect(settingsItem).toBeDefined()
    expect(closeAllItem).toBeDefined()

    openCurrentItem!.click?.({} as never, undefined, {} as never)
    expect(companionOpen).toHaveBeenLastCalledWith({ url: currentGameUrl })

    openMypageItem!.click?.({} as never, undefined, {} as never)
    expect(companionOpen).toHaveBeenLastCalledWith({ url: 'https://game.granbluefantasy.jp/#mypage' })

    openCustomItem!.click?.({} as never, undefined, {} as never)
    expect(companionOpen).toHaveBeenLastCalledWith({ url: 'https://gbf.wiki/Main_Page' })

    const modeSub = defaultModeItem!.submenu as MenuItemConstructorOptions[]
    expect(modeSub).toHaveLength(3)
    expect(modeSub[1]).toMatchObject({ type: 'radio', checked: true })
    modeSub[2].click?.({} as never, undefined, {} as never)
    expect(setCompanionStartPage).toHaveBeenCalledWith({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })

    settingsItem!.click?.({} as never, undefined, {} as never)
    expect(openCompanionSettings).toHaveBeenCalledTimes(1)

    closeAllItem!.click?.({} as never, undefined, {} as never)
    expect(companionCloseAll).toHaveBeenCalledTimes(1)

    // Escapes '&' as '&&' for Windows menu labels and opens companion settings when switching to empty custom mode
    openCompanionSettings.mockClear()
    currentCompanionStartPage = { mode: 'current', customUrl: '' }
    popupCompanionMenu({ sender: mainShellSender }, 120)
    const emptyCustomModeItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.companionDefaultModeMenu'),
    )
    const emptyModeSub = emptyCustomModeItem!.submenu as MenuItemConstructorOptions[]
    emptyModeSub[2].click?.({} as never, undefined, {} as never)
    expect(openCompanionSettings).toHaveBeenCalledTimes(1)

    currentCompanionStartPage = { mode: 'custom', customUrl: '#quest/a&b' }
    popupCompanionMenu({ sender: mainShellSender }, 120)
    const escapedCustomItem = capturedTemplate.find((item) =>
      item.label?.includes('#quest/a&&b'),
    )
    expect(escapedCustomItem).toBeDefined()
  })

  it('scopes TOOL_PANEL_MINIMIZE to toolPanelWindow WebContents and routes companion titlebar IPCs', () => {
    const onToolPanelMin = ipcOnListeners.get(IPC_CHANNELS.TOOL_PANEL_MINIMIZE)
    const getCompanionState = ipcHandlers.get(IPC_CHANNELS.COMPANION_TITLEBAR_GET_STATE)
    const onCompanionAction = ipcOnListeners.get(IPC_CHANNELS.COMPANION_TITLEBAR_ACTION)
    expect(onToolPanelMin).toBeTypeOf('function')
    expect(getCompanionState).toBeTypeOf('function')
    expect(onCompanionAction).toBeTypeOf('function')

    onToolPanelMin!({ sender: mainShellSender })
    expect(toolPanelMinimize).not.toHaveBeenCalled()

    onToolPanelMin!({ sender: toolPanelSender })
    expect(toolPanelMinimize).toHaveBeenCalledTimes(1)

    const companionSender = { id: 301 }
    const state = getCompanionState!({ sender: companionSender })
    expect(companionGetTitlebarState).toHaveBeenCalledWith(companionSender)
    expect(state).toEqual({ title: 'GBF 伴随窗 · 主账号' })

    onCompanionAction!({ sender: companionSender }, { action: 'reload' })
    expect(companionHandleTitlebarAction).toHaveBeenCalledWith(companionSender, { action: 'reload' })
  })

  it('includes Go to URL item in more menu and wires focusGameView/setAddressBarFocused IPCs', () => {
    const moreHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!
    moreHandler({ sender: mainShellSender }, 100)

    const goToUrlLabel = translate('zh', 'menus.toolbar.goToUrl', {
      shortcut: getAddressBarShortcutLabel(process.platform),
    })
    const goToUrlItem = capturedTemplate.find((item) => item.label === goToUrlLabel)
    expect(goToUrlItem).toBeDefined()
    goToUrlItem!.click?.({} as never, undefined, {} as never)
    expect(focusAddressBar).toHaveBeenCalledTimes(1)

    const alwaysOnTopLabel = translate('zh', 'menus.toolbar.alwaysOnTop', {
      shortcut: getAlwaysOnTopShortcutLabel(process.platform),
    })
    const alwaysOnTopItem = capturedTemplate.find((item) => item.label === alwaysOnTopLabel)
    expect(alwaysOnTopItem).toBeDefined()
    expect(alwaysOnTopItem?.type).toBeUndefined()
    expect(alwaysOnTopItem?.icon).toBeDefined()

    const onFocusGameView = ipcOnListeners.get(IPC_CHANNELS.NAV_FOCUS_GAME_VIEW)!
    const onSetAddressBarFocused = ipcOnListeners.get(IPC_CHANNELS.NAV_SET_ADDRESS_BAR_FOCUSED)!
    onFocusGameView({ sender: toolPanelSender })
    onSetAddressBarFocused({ sender: toolPanelSender }, true)
    expect(focusGameView).not.toHaveBeenCalled()
    expect(setAddressBarFocused).not.toHaveBeenCalled()

    onFocusGameView({ sender: mainShellSender })
    onSetAddressBarFocused({ sender: mainShellSender }, true)
    expect(focusGameView).toHaveBeenCalledTimes(1)
    expect(setAddressBarFocused).toHaveBeenCalledWith(true)
  })

  it('builds Quick Sites submenu in more menu and TOOLBAR_POPUP_QUICK_SITES_MENU routing external URLs to companion and GBF URLs to main view', () => {
    const moreHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!
    moreHandler({ sender: mainShellSender }, 100)

    const quickSitesMenuItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.quickSites.menuLabel'),
    )
    expect(quickSitesMenuItem).toBeDefined()
    const emptySubmenu = quickSitesMenuItem!.submenu as MenuItemConstructorOptions[]
    const fillItem = emptySubmenu.find(
      (item) => item.label === translate('zh', 'menus.quickSites.fillPresets'),
    )
    const manageItem = emptySubmenu.find(
      (item) => item.label === translate('zh', 'menus.quickSites.manage'),
    )
    fillItem!.click?.({} as never, undefined, {} as never)
    manageItem!.click?.({} as never, undefined, {} as never)
    expect(applyAddressBarQuickSitePresets).toHaveBeenCalledTimes(1)
    expect(openQuickSitesSettings).toHaveBeenCalledTimes(1)

    currentQuickSites = [
      { id: 'site-1', title: 'Wiki & Guide', url: 'https://gbf.wiki/' },
      { id: 'site-2', title: 'GBF Top', url: 'https://game.granbluefantasy.jp/#mypage' },
    ]
    const quickSitesHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_QUICK_SITES_MENU)!
    quickSitesHandler({ sender: mainShellSender }, 180)
    expect(popupTargetWinArg).toBe(senderWin)

    const externalItem = capturedTemplate.find((item) => item.label === 'Wiki && Guide')
    const gbfItem = capturedTemplate.find((item) => item.label === 'GBF Top')
    expect(externalItem).toBeDefined()
    expect(gbfItem).toBeDefined()

    // Cached icons are attached; uncached entries stay icon-less so the native menu keeps
    // its own alignment instead of showing a hand-drawn placeholder.
    expect(externalItem!.icon).toEqual({ fakeIcon: true })
    expect('icon' in gbfItem!).toBe(false)
    expect(ensureMissingForSitesMock).toHaveBeenCalledWith(currentQuickSites)

    externalItem!.click?.({} as never, undefined, {} as never)
    expect(companionOpen).toHaveBeenCalledWith({ url: 'https://gbf.wiki/' })
    expect(navigateMainWindow).not.toHaveBeenCalled()

    gbfItem!.click?.({} as never, undefined, {} as never)
    expect(navigateMainWindow).toHaveBeenCalledWith('https://game.granbluefantasy.jp/#mypage')
    expect(focusGameView).toHaveBeenCalled()

    const companionMenuHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_COMPANION_MENU)!
    companionMenuHandler({ sender: mainShellSender }, 90)
    const companionQuickSites = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.quickSites.menuLabel'),
    )
    expect(companionQuickSites).toBeDefined()
    const companionSub = companionQuickSites!.submenu as MenuItemConstructorOptions[]
    const companionExternal = companionSub.find((item) => item.label === 'Wiki && Guide')
    companionExternal!.click?.({} as never, undefined, {} as never)
    expect(companionOpen).toHaveBeenCalledTimes(2)
  })

  it('forwards TOOLBAR_SET_TAB_OVERFLOW_AVAILABLE only for authorized shell senders', () => {
    const setAvailable = ipcOnListeners.get(IPC_CHANNELS.TOOLBAR_SET_TAB_OVERFLOW_AVAILABLE)
    expect(setAvailable).toBeTypeOf('function')

    setAvailable!({ sender: unauthorizedSender }, true)
    expect(tabOverflowSetAvailable).not.toHaveBeenCalled()

    setAvailable!({ sender: toolPanelSender }, true)
    expect(tabOverflowSetAvailable).toHaveBeenLastCalledWith(toolPanelSender, true, senderWin)

    setAvailable!({ sender: toolPanelSender }, false)
    expect(tabOverflowSetAvailable).toHaveBeenLastCalledWith(toolPanelSender, false, senderWin)
  })

  it('includes independent topChromeTierMenu checkboxes and order toggle in More & Bookmark menus', () => {
    const handler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!
    currentTopChromeTier = 1
    currentTopChromeOrder = 'address-first'
    handler({ sender: mainShellSender }, 120)

    const tierItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.topChromeTierMenu'),
    )
    expect(tierItem).toBeDefined()
    const sub = tierItem!.submenu as MenuItemConstructorOptions[]
    expect(sub).toHaveLength(4)
    expect(sub[0]!.label).toBe(translate('zh', 'settings.window.topChromeRowAddress'))
    expect(sub[0]!.type).toBe('checkbox')
    expect(sub[0]!.checked).toBe(true)
    expect(sub[1]!.label).toBe(translate('zh', 'settings.window.topChromeRowBookmarks'))
    expect(sub[1]!.type).toBe('checkbox')
    expect(sub[1]!.checked).toBe(false)
    expect(sub[2]!.type).toBe('separator')
    expect(sub[3]!.label).toBe(translate('zh', 'menus.toolbar.topChromeOrderBookmarksFirst'))
    expect(sub[3]!.checked).toBe(false)
    expect(sub[3]!.enabled).toBe(false)

    // Checking Bookmarks while Address is active expands both rows (tier -> 2)
    sub[1]!.click?.({} as never, undefined, {} as never)
    expect(setTopChromeTier).toHaveBeenCalledWith(2)

    // Reopen More menu at tier 2: both rows checked and order toggle enabled
    handler({ sender: mainShellSender }, 120)
    const tierItem2 = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.topChromeTierMenu'),
    )
    const sub2 = tierItem2!.submenu as MenuItemConstructorOptions[]
    expect(sub2[0]!.checked).toBe(true)
    expect(sub2[1]!.checked).toBe(true)
    expect(sub2[3]!.enabled).toBe(true)

    sub2[3]!.click?.({} as never, undefined, {} as never)
    expect(setTopChromeOrder).toHaveBeenCalledWith('bookmarks-first')

    // When bookmarks-first is active, bookmark menu anchors at 66px and reflects both rows + order
    const bookmarkPopup = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_BOOKMARK_MENU)!
    bookmarkPopup({ sender: mainShellSender }, { mode: 'all', anchorX: 40 })
    expect(capturedAnchorY).toBe(66)
    const bmTierItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.topChromeTierMenu'),
    )
    const bmSub = bmTierItem!.submenu as MenuItemConstructorOptions[]
    expect(bmSub[0]!.label).toBe(translate('zh', 'settings.window.topChromeRowAddress'))
    expect(bmSub[0]!.checked).toBe(true)
    expect(bmSub[1]!.label).toBe(translate('zh', 'settings.window.topChromeRowBookmarks'))
    expect(bmSub[1]!.checked).toBe(true)
    expect(bmSub[3]!.checked).toBe(true)
    expect(bmSub[3]!.enabled).toBe(true)

    // Unchecking Address while bookmarks-first is active collapses to bookmarks-only (tier -> 1)
    bmSub[0]!.click?.({} as never, undefined, {} as never)
    expect(setTopChromeTier).toHaveBeenLastCalledWith(1)

    // Clicking "Manage Bookmarks..." in the top bookmark popup focuses & expands Top Bookmark Bar curation
    const manageBookmarksItem = capturedTemplate.find(
      (item) => item.label === translate('zh', 'menus.toolbar.manageBookmarks'),
    )
    expect(manageBookmarksItem).toBeDefined()
    manageBookmarksItem!.click?.({} as never, undefined, {} as never)
    expect(openBookmarkManager).toHaveBeenCalledWith('top-bar')
  })

  it('shows a high-contrast restore shortcut toast when toolbar opacity preset drops below 30% and dismisses it on restore', () => {
    const handler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!
    handler({ sender: mainShellSender }, 120)

    const findOpacitySubmenu = (): MenuItemConstructorOptions[] => {
      const opacityItem = capturedTemplate.find(
        (item) =>
          item.label === translate('zh', 'menus.toolbar.windowOpacityMenu') ||
          String(item.label ?? '').startsWith(`${translate('zh', 'menus.toolbar.windowOpacityMenu')} (`),
      )
      expect(opacityItem).toBeDefined()
      return opacityItem!.submenu as MenuItemConstructorOptions[]
    }

    // Selecting 50% stays >= 30% -> no reminder toast
    const sub1 = findOpacitySubmenu()
    sub1.find((item) => item.label === '50%')!.click?.({} as never, undefined, {} as never)
    expect(setWindowOpacity).toHaveBeenLastCalledWith(0.5)
    expect(notifyToolbarToast).not.toHaveBeenCalled()

    // Selecting 25% drops below 30% -> shows restore shortcut toast with readability floor
    handler({ sender: mainShellSender }, 120)
    const sub2 = findOpacitySubmenu()
    sub2.find((item) => item.label === '25%')!.click?.({} as never, undefined, {} as never)
    expect(setWindowOpacity).toHaveBeenLastCalledWith(0.25)
    expect(notifyToolbarToast).toHaveBeenCalledTimes(1)
    expect(notifyToolbarToast).toHaveBeenLastCalledWith(
      {
        title: translate('zh', 'menus.toolbar.windowOpacityToastTitle'),
        message: translate('zh', 'menus.toolbar.windowOpacityLowHintToast', {
          shortcut: getResetWindowOpacityShortcutLabel(process.platform, { compact: true }),
        }),
      },
      {
        id: LOW_WINDOW_OPACITY_TOAST_ID,
        durationMs: LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
        minOpacity: LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
        action: {
          id: LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
          label: translate('zh', 'menus.toolbar.windowOpacityRestoreAction'),
          onClick: expect.any(Function),
        },
      },
    )

    // Enabling "Apply Only When Unfocused" restores focused clarity -> dismisses active low-opacity toast
    handler({ sender: mainShellSender }, 120)
    const sub3 = findOpacitySubmenu()
    sub3
      .find((item) => item.label === translate('zh', 'menus.toolbar.windowOpacityOnlyWhenUnfocused'))!
      .click?.({} as never, undefined, {} as never)
    expect(setWindowOpacityOnlyWhenUnfocused).toHaveBeenLastCalledWith(true)
    expect(dismissToolbarToast).toHaveBeenCalledWith(LOW_WINDOW_OPACITY_TOAST_ID)

    // Disabling "Apply Only When Unfocused" while still at 25% immediately dims -> shows reminder again
    handler({ sender: mainShellSender }, 120)
    const sub4 = findOpacitySubmenu()
    sub4
      .find((item) => item.label === translate('zh', 'menus.toolbar.windowOpacityOnlyWhenUnfocused'))!
      .click?.({} as never, undefined, {} as never)
    expect(setWindowOpacityOnlyWhenUnfocused).toHaveBeenLastCalledWith(false)
    expect(notifyToolbarToast).toHaveBeenCalledTimes(2)

    // Selecting 100% Opaque dismisses the reminder
    handler({ sender: mainShellSender }, 120)
    const sub5 = findOpacitySubmenu()
    sub5
      .find(
        (item) =>
          item.label ===
          translate('zh', 'menus.toolbar.windowOpacityOpaque', {
            shortcut: getResetWindowOpacityShortcutLabel(process.platform),
          }),
      )!
      .click?.({} as never, undefined, {} as never)
    expect(setWindowOpacity).toHaveBeenLastCalledWith(1)
    expect(dismissToolbarToast).toHaveBeenCalledTimes(2)
  })

  it('attaches icons to every top-level More menu item and switches toggle items to active labels without checkbox conflicts', () => {
    const handler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!
    const alwaysOnTopShortcut = getAlwaysOnTopShortcutLabel(process.platform)
    const immersiveShortcut = getImmersiveModeShortcutLabel(process.platform)

    handler({ sender: mainShellSender }, 120, {
      overflowIds: ['back', 'reload', 'home', 'companion', 'profile', 'devtools'],
    })
    const inactiveActionItems = capturedTemplate.filter((item) => item.type !== 'separator')
    expect(inactiveActionItems.length).toBeGreaterThanOrEqual(15)
    for (const item of inactiveActionItems) {
      expect(item.type, `item "${item.label}" should not use checkbox`).not.toBe('checkbox')
      expect(item.icon, `item "${item.label}" should have an icon`).toBeDefined()
    }
    const inactiveLabels = inactiveActionItems.map((item) => item.label)
    expect(inactiveLabels).toContain(translate('zh', 'menus.toolbar.mute'))
    expect(inactiveLabels).toContain(
      translate('zh', 'menus.toolbar.alwaysOnTop', { shortcut: alwaysOnTopShortcut }),
    )
    expect(inactiveLabels).toContain(
      translate('zh', 'menus.toolbar.immersiveMode', { shortcut: immersiveShortcut }),
    )
    expect(inactiveLabels).toContain(translate('zh', 'menus.toolbar.showMobageBar'))
    expect(inactiveLabels).toContain(translate('zh', 'menus.toolbar.showGbfSubmenu'))
    expect(inactiveLabels).toContain(translate('zh', 'menus.toolbar.openDevtools'))

    // Flip all toggles to active state and confirm labels & icons switch cleanly
    currentMuted = true
    currentAlwaysOnTop = true
    currentImmersiveMode = true
    currentMobageBarVisible = true
    currentGbfSubmenuVisible = true
    currentDevToolsOpen = true
    currentProfileColor = '#f43f5e'
    handler({ sender: mainShellSender }, 120, {
      overflowIds: ['profile', 'devtools'],
    })
    const activeActionItems = capturedTemplate.filter((item) => item.type !== 'separator')
    for (const item of activeActionItems) {
      expect(item.type, `active item "${item.label}" should not use checkbox`).not.toBe('checkbox')
      expect(item.icon, `active item "${item.label}" should have an icon`).toBeDefined()
    }
    const activeLabels = activeActionItems.map((item) => item.label)
    expect(activeLabels).toContain(translate('zh', 'menus.toolbar.unmute'))
    expect(activeLabels).toContain(
      translate('zh', 'menus.toolbar.unpinAlwaysOnTop', { shortcut: alwaysOnTopShortcut }),
    )
    expect(activeLabels).toContain(
      translate('zh', 'menus.toolbar.exitImmersiveMode', { shortcut: immersiveShortcut }),
    )
    expect(activeLabels).toContain(translate('zh', 'menus.toolbar.hideMobageBar'))
    expect(activeLabels).toContain(translate('zh', 'menus.toolbar.hideGbfSubmenu'))
    expect(activeLabels).toContain(translate('zh', 'menus.toolbar.closeDevtools'))
  })
})
