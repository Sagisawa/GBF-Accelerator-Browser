import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcHandlers, ipcOnListeners } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  ipcOnListeners: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '1.1.0',
  },
  BrowserWindow: class {},
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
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

import { IpcBridge } from '@main/ipc'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { UserscriptMenuCommand } from '@shared/userscripts'

afterEach(() => {
  ipcHandlers.clear()
  ipcOnListeners.clear()
  vi.clearAllMocks()
})

describe('IpcBridge sender authorization (privileged shell IPCs & P0 game metrics)', () => {
  function setupBridge() {
    const shellWc = { id: 10, isDestroyed: () => false }
    const inlineToolPanelWc = { id: 11, isDestroyed: () => false }
    const gameWc = { id: 20, isDestroyed: () => false }
    const companionGameWc = { id: 21, isDestroyed: () => false }
    const handleOverlayWc = { id: 22, isDestroyed: () => false }
    const floatingBallOverlayWc = { id: 23, isDestroyed: () => false }
    const bookmarkOverlayWc = { id: 24, isDestroyed: () => false }
    const unknownWc = { id: 99, isDestroyed: () => false }

    const updateGameMetrics = vi.fn()
    const handleCompanionMetrics = vi.fn((wc: unknown) => wc === companionGameWc)
    const setImmersiveToolbarRevealed = vi.fn()
    const setImmersiveHandleInteractive = vi.fn()
    const beginImmersiveHandleDrag = vi.fn()
    const updateImmersiveHandleDrag = vi.fn()
    const endImmersiveHandleDrag = vi.fn()
    const beginMainWindowDrag = vi.fn()
    const updateMainWindowDrag = vi.fn()
    const endMainWindowDrag = vi.fn()
    const openCompanion = vi.fn()
    const closeAllCompanions = vi.fn()
    const ensureMissingForSites = vi.fn(async () => {})
    const clearFailureForUrls = vi.fn()
    let appSettings: Record<string, unknown> = { language: 'zh' }

    const bookmarkManager = {
      getState: vi.fn(() => ({ items: [], config: {} })),
      updateConfig: vi.fn(() => ({ ok: true })),
      setList: vi.fn(() => ({ ok: true })),
      resetDefaults: vi.fn(() => ({ ok: true })),
      importFromJsonText: vi.fn(() => ({ ok: true })),
      exportPayload: vi.fn(() => ({ items: [] })),
      activateBookmarkByIndex: vi.fn(() => true),
      setHoveredIndex: vi.fn(),
      setOverlayInteractive: vi.fn(),
      showOverlayContextMenu: vi.fn(),
      bindHoveredKeymap: vi.fn(),
      handleMouseKeymap: vi.fn(),
      setGameInputFocused: vi.fn(),
    }
    const gestureManager = {
      getConfig: vi.fn(() => ({ enabled: false })),
      updateConfig: vi.fn(() => ({ ok: true })),
      resetConfig: vi.fn(() => ({ ok: true })),
      handlePointerEvent: vi.fn(),
    }
    const floatingBallManager = {
      syncOverlay: vi.fn(),
      getState: vi.fn(() => ({ balls: [] })),
      getOverlaySnapshot: vi.fn(() => ({ visible: true })),
      updateConfig: vi.fn(() => ({ ok: true })),
      addBall: vi.fn(() => ({ ok: true })),
      updateBall: vi.fn(() => ({ ok: true })),
      removeBall: vi.fn(() => ({ ok: true })),
      saveCurrentUrl: vi.fn(() => ({ ok: true })),
      navigateSaved: vi.fn(() => ({ ok: true, navigated: true })),
      clearSavedUrl: vi.fn(() => ({ ok: true })),
      resetPosition: vi.fn(() => ({ ok: true })),
      commitPosition: vi.fn(),
      setOverlayInteractive: vi.fn(),
      setOverlayInteractionActive: vi.fn(),
      showContextMenu: vi.fn(),
    }

    const runtime = {
      profileId: 'default',
      // Overlay/game senders fall back to the profile id unless a companion window is involved.
      resolveInteractionRuntimeId: () => null,
      getMainWindow: () => null,
      windowManager: {
        getShellWebContents: () => shellWc,
        getInlineToolPanelWebContents: () => inlineToolPanelWc,
        getInlineToolPanelBounds: () => ({ x: 480, y: 0, width: 400, height: 820 }),
        getAliveGameWebContents: () => gameWc,
        updateGameMetrics,
        setImmersiveToolbarRevealed,
        getLayoutState: () => ({
          profileId: 'default',
          profileName: 'Default',
          isMuted: false,
          alwaysOnTop: false,
          rightCollapsed: false,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
        }),
        getGameTabInfo: () => ({ url: 'https://game.granbluefantasy.jp/' }),
        beginMainWindowDrag,
        updateMainWindowDrag,
        endMainWindowDrag,
        popupToolbarMenu: vi.fn(),
      },
      floatingBallManager,
      bookmarkManager,
      gestureManager,
      companionWindows: {
        isAliveGameWebContents: (wc: unknown) => wc === companionGameWc,
        handleGameMetrics: handleCompanionMetrics,
        open: openCompanion,
        closeAll: closeAllCompanions,
        listOpenWindows: () => [],
      },
      immersiveHandleOverlay: {
        ownsWebContents: (wc: unknown) => wc === handleOverlayWc,
        setInteractive: setImmersiveHandleInteractive,
        beginDrag: beginImmersiveHandleDrag,
        updateDrag: updateImmersiveHandleDrag,
        endDrag: endImmersiveHandleDrag,
      },
      tarouHost: {
        getStatus: vi.fn(() => ({ enabled: false, loaded: false })),
        setEnabled: vi.fn(async () => ({ enabled: true, loaded: false, sidePanelUrl: null })),
        reload: vi.fn(async () => ({ enabled: true, loaded: false, sidePanelUrl: null })),
      },
      userscriptHost: {
        getStatus: vi.fn(() => ({
          masterEnabled: false,
          clipboardReadEnabled: false,
          loaded: false,
          extensionId: null,
          scripts: [],
          error: null,
        })),
        setMasterEnabled: vi.fn(async () => ({ ok: true, status: {} })),
        setClipboardReadEnabled: vi.fn(async () => ({ ok: true, status: {} })),
        importFile: vi.fn(async () => ({ ok: true, status: {} })),
        importUrl: vi.fn(async () => ({ ok: true })),
        setScriptEnabled: vi.fn(async () => ({ ok: true })),
        reloadScriptFromSource: vi.fn(async () => ({ ok: true })),
        reloadAllScripts: vi.fn(async () => ({ ok: true, status: {} })),
        clearScriptStorage: vi.fn(async () => ({ ok: true, status: {} })),
        removeScript: vi.fn(async () => ({ ok: true })),
        getMenuCommands: vi.fn((): UserscriptMenuCommand[] => []),
        invokeMenuCommand: vi.fn(() => true),
      },
      downloadManager: {
        getDownloads: vi.fn(() => []),
        cancel: vi.fn(() => true),
        openFile: vi.fn(async () => true),
        showInFolder: vi.fn(() => true),
        clearFinished: vi.fn(() => []),
      },
      setTarouSoundEnabled: vi.fn(() => ({ soundEnabled: false })),
      extensionBridge: { openExtensionPopup: vi.fn() },
      sessionCtrl: { getSession: () => ({}) },
      sendToMainWindow: vi.fn(),
    }

    const bridge = new IpcBridge({
      engineManager: {
        getInfo: () => ({ mode: 'unavailable', proxyPort: 0, controlPort: 0 }),
        getOrLoadPinnedCa: vi.fn(),
      } as never,
      managedProxyManager: {
        getState: vi.fn(() => ({ followSystemProxy: true })),
        setFollowSystemProxy: vi.fn(async () => ({ state: { followSystemProxy: false } })),
        syncIfNeeded: vi.fn(async () => ({ state: { followSystemProxy: true } })),
      } as never,
      appSettingsManager: {
        getSettings: () => appSettings,
        setTheme: vi.fn((theme: string) => ({ ...appSettings, theme })),
        setLanguage: vi.fn((language: string) => ({ ...appSettings, language })),
        setGameEntry: vi.fn((gameEntry: string) => ({ ...appSettings, gameEntry })),
        setDebugMode: vi.fn((debugMode: boolean) => ({ ...appSettings, debugMode })),
        completeOnboarding: vi.fn((completed: boolean) => ({ ...appSettings, onboardingCompleted: completed })),
      } as never,
      profileManager: {
        listProfiles: vi.fn(() => []),
        createProfile: vi.fn(() => ({ ok: true })),
        renameProfile: vi.fn(() => ({ ok: true })),
        setProfileGameEntry: vi.fn(() => ({ ok: true })),
        deleteProfile: vi.fn(async () => ({ ok: true })),
        setGetLanguage: vi.fn(),
      } as never,
      bookmarkManager: bookmarkManager as never,
      gestureManager: gestureManager as never,
      quickSiteFaviconService: {
        ensureMissingForSites,
        clearFailureForUrls,
        getFaviconDataUrlMap: () => ({ 'https://gbf.wiki': 'data:image/png;base64,AAAA' }),
      } as never,
      dataManagementService: {
        exportBrowserConfig: vi.fn(async () => ({})),
        importBrowserConfigFromJsonText: vi.fn(async () => ({ ok: true })),
        resetBrowserSettings: vi.fn(async () => ({ ok: true })),
        clearAllData: vi.fn(async () => ({ ok: true })),
        clearProfileSession: vi.fn(async () => ({ ok: true })),
      } as never,
      updaterManager: {
        getState: vi.fn(() => ({ phase: 'idle' })),
        checkForUpdates: vi.fn(async () => ({ phase: 'idle' })),
        downloadUpdate: vi.fn(async () => ({ phase: 'idle' })),
        installUpdate: vi.fn(async () => ({ ok: true })),
        dismissUpdate: vi.fn(() => ({ phase: 'idle' })),
        skipVersion: vi.fn(() => ({ phase: 'idle' })),
        openDownloadPage: vi.fn(async () => ({ ok: true })),
      } as never,
      coordinator: {
        getPrimaryRuntime: () => runtime as never,
        getRuntime: () => runtime as never,
        listRuntimes: () => [runtime as never],
        resolveRuntimeBySender: (sender: unknown) =>
          sender === shellWc ||
          sender === inlineToolPanelWc ||
          sender === gameWc ||
          sender === companionGameWc ||
          sender === handleOverlayWc ||
          sender === floatingBallOverlayWc ||
          sender === bookmarkOverlayWc
            ? (runtime as never)
            : null,
        openProfile: vi.fn(async () => ({ ok: true })),
        switchProfile: vi.fn(async () => ({ ok: true })),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
    })

    bridge.registerHandlers()
    return {
      bridge,
      runtime,
      bookmarkManager,
      gestureManager,
      floatingBallManager,
      openCompanion,
      closeAllCompanions,
      ensureMissingForSites,
      clearFailureForUrls,
      shellEvent: { sender: shellWc },
      inlineToolPanelEvent: { sender: inlineToolPanelWc },
      gameEvent: { sender: gameWc },
      companionEvent: { sender: companionGameWc },
      handleOverlayEvent: { sender: handleOverlayWc },
      floatingBallOverlayEvent: { sender: floatingBallOverlayWc },
      bookmarkOverlayEvent: { sender: bookmarkOverlayWc },
      unknownEvent: { sender: unknownWc },
      setAppSettings: (next: Record<string, unknown>) => {
        appSettings = next
      },
      beginMainWindowDrag,
      updateMainWindowDrag,
      endMainWindowDrag,
      updateGameMetrics,
      handleCompanionMetrics,
      setImmersiveToolbarRevealed,
      setImmersiveHandleInteractive,
      beginImmersiveHandleDrag,
      updateImmersiveHandleDrag,
      endImmersiveHandleDrag,
    }
  }

  it('rejects non-shell senders across all 7 privileged shell IPC groups', async () => {
    const { bridge, runtime, shellEvent, gameEvent, unknownEvent } = setupBridge()

    for (const badEvent of [gameEvent, unknownEvent]) {
      // 1. Engine privileged
      await expect(ipcHandlers.get(IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY)!(badEvent, true)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.ENGINE_REFRESH_SYSTEM_PROXY)!(badEvent)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(
        ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!(badEvent, { method: 'GET', path: '/api/status' }),
      ).resolves.toMatchObject({ ok: false, status: 403 })
      await expect(ipcHandlers.get(IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR)!(badEvent)).resolves.toEqual({
        canceled: true,
        path: null,
      })
      await expect(ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!(badEvent)).resolves.toMatchObject({
        ok: false,
      })

      // 2. Updater triggers
      expect(() => ipcHandlers.get(IPC_CHANNELS.UPDATE_GET_STATE)!(badEvent)).toThrow('Unauthorized IPC sender')
      expect(() => ipcHandlers.get(IPC_CHANNELS.UPDATE_CHECK)!(badEvent)).toThrow('Unauthorized IPC sender')
      expect(() => ipcHandlers.get(IPC_CHANNELS.UPDATE_DOWNLOAD)!(badEvent)).toThrow('Unauthorized IPC sender')
      expect(() => ipcHandlers.get(IPC_CHANNELS.UPDATE_DISMISS)!(badEvent)).toThrow('Unauthorized IPC sender')
      expect(() => ipcHandlers.get(IPC_CHANNELS.UPDATE_SKIP_VERSION)!(badEvent, '1.0.0')).toThrow(
        'Unauthorized IPC sender',
      )
      expect(ipcHandlers.get(IPC_CHANNELS.UPDATE_INSTALL)!(badEvent)).toMatchObject({ ok: false })
      expect(ipcHandlers.get(IPC_CHANNELS.UPDATE_OPEN_DOWNLOAD_PAGE)!(badEvent)).toMatchObject({ ok: false })
      expect(ipcHandlers.get(IPC_CHANNELS.UPDATE_OPEN_DIALOG)!(badEvent)).toEqual({ ok: false })

      // 3. Profiles
      expect(() => ipcHandlers.get(IPC_CHANNELS.PROFILE_LIST)!(badEvent)).toThrow('Unauthorized IPC sender')
      expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_CREATE)!(badEvent, { name: 'x' })).toMatchObject({ ok: false })
      expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_RENAME)!(badEvent, { id: 'a', name: 'b' })).toMatchObject({
        ok: false,
      })
      expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_SET_GAME_ENTRY)!(badEvent, { id: 'a', gameEntry: 'gbf' })).toMatchObject({
        ok: false,
      })
      await expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_DELETE)!(badEvent, 'a')).resolves.toMatchObject({
        ok: false,
      })
      expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_OPEN)!(badEvent, 'a')).toMatchObject({ ok: false })
      expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_SWITCH)!(badEvent, 'a')).toMatchObject({ ok: false })
      expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_CLEAR_SESSION)!(badEvent, { profileId: 'a' })).toMatchObject({
        ok: false,
      })

      // 4. Data management
      await expect(ipcHandlers.get(IPC_CHANNELS.DATA_EXPORT_BROWSER_CONFIG)!(badEvent)).resolves.toMatchObject({
        ok: false,
      })
      await expect(ipcHandlers.get(IPC_CHANNELS.DATA_IMPORT_BROWSER_CONFIG)!(badEvent)).resolves.toMatchObject({
        ok: false,
      })
      expect(ipcHandlers.get(IPC_CHANNELS.DATA_RESET_BROWSER_SETTINGS)!(badEvent)).toMatchObject({ ok: false })
      expect(ipcHandlers.get(IPC_CHANNELS.DATA_CLEAR_ALL)!(badEvent)).toMatchObject({ ok: false })

      // 5. Tarou host management
      expect(() => ipcHandlers.get(IPC_CHANNELS.TAROU_GET_STATUS)!(badEvent)).toThrow('Unauthorized IPC sender')
      await expect(ipcHandlers.get(IPC_CHANNELS.TAROU_SELECT_DIR)!(badEvent)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.TAROU_SET_ENABLED)!(badEvent, true)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      expect(() => ipcHandlers.get(IPC_CHANNELS.TAROU_SET_SOUND_ENABLED)!(badEvent, true)).toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.TAROU_RELOAD)!(badEvent)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      ipcHandlers.get(IPC_CHANNELS.TAROU_OPEN_VIEW)!(badEvent, 'panel')
      expect(runtime.extensionBridge.openExtensionPopup).not.toHaveBeenCalled()

      // 6. Userscripts host management
      expect(() => ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_GET_STATUS)!(badEvent)).toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED)!(badEvent, true)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(
        ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_CLIPBOARD_READ_ENABLED)!(badEvent, true),
      ).rejects.toThrow('Unauthorized IPC sender')
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_IMPORT_FILE)!(badEvent)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_IMPORT_URL)!(badEvent, 'https://example.com/a.user.js')).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_SCRIPT_ENABLED)!(badEvent, 'id', true)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_RELOAD_SCRIPT)!(badEvent, 'id')).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_RELOAD_ALL)!(badEvent)).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_CLEAR_STORAGE)!(badEvent, 'id')).rejects.toThrow(
        'Unauthorized IPC sender',
      )
      await expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_REMOVE_SCRIPT)!(badEvent, 'id')).rejects.toThrow(
        'Unauthorized IPC sender',
      )

      // 7. Downloads
      expect(ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_GET_LIST)!(badEvent)).toEqual([])
      expect(ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_CANCEL)!(badEvent, 'dl-1')).toBe(false)
      await expect(ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_OPEN_FILE)!(badEvent, 'dl-1')).resolves.toBe(false)
      expect(ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_SHOW_IN_FOLDER)!(badEvent, 'dl-1')).toBe(false)
      expect(ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_CLEAR_FINISHED)!(badEvent)).toEqual([])
      expect(runtime.downloadManager.cancel).not.toHaveBeenCalled()
    }

    // Legitimate shell sender succeeds
    expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_LIST)!(shellEvent)).toEqual([])
    expect(ipcHandlers.get(IPC_CHANNELS.TAROU_GET_STATUS)!(shellEvent)).toMatchObject({ loaded: false })
    expect(ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_GET_STATUS)!(shellEvent)).toMatchObject({ masterEnabled: false })
    expect(ipcHandlers.get(IPC_CHANNELS.DOWNLOADS_CANCEL)!(shellEvent, 'dl-1')).toBe(true)

    // USERSCRIPTS_SET_MASTER_ENABLED forwards riskAcknowledged
    await ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED)!(shellEvent, true, true)
    expect(runtime.userscriptHost.setMasterEnabled).toHaveBeenLastCalledWith(true, {
      riskAcknowledged: true,
    })
    await ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED)!(shellEvent, true)
    expect(runtime.userscriptHost.setMasterEnabled).toHaveBeenLastCalledWith(true, {
      riskAcknowledged: false,
    })

    // When masterEnabled is false, legitimate shell calls to userscript mutations are blocked
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_CLIPBOARD_READ_ENABLED)!(shellEvent, true),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_IMPORT_FILE)!(shellEvent),
    ).resolves.toMatchObject({ ok: false, canceled: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_IMPORT_URL)!(shellEvent, 'https://example.com/a.user.js'),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_SET_SCRIPT_ENABLED)!(shellEvent, 'id', true),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_RELOAD_SCRIPT)!(shellEvent, 'id'),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_RELOAD_ALL)!(shellEvent),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_CLEAR_STORAGE)!(shellEvent, 'id'),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.USERSCRIPTS_REMOVE_SCRIPT)!(shellEvent, 'id'),
    ).resolves.toMatchObject({ ok: false })
    expect(runtime.userscriptHost.setClipboardReadEnabled).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.importFile).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.importUrl).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.setScriptEnabled).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.reloadScriptFromSource).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.reloadAllScripts).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.clearScriptStorage).not.toHaveBeenCalled()
    expect(runtime.userscriptHost.removeScript).not.toHaveBeenCalled()

    bridge.dispose()
  })

  it('routes GAME_METRICS_CHANGED strictly to main gameView or companionWindows without letting shell/unknown update main metrics', () => {
    const { bridge, shellEvent, gameEvent, companionEvent, unknownEvent, updateGameMetrics, handleCompanionMetrics } =
      setupBridge()

    const listener = ipcOnListeners.get(IPC_CHANNELS.GAME_METRICS_CHANGED)!
    listener(shellEvent, { hasGameColumn: true })
    listener(unknownEvent, { hasGameColumn: true })
    expect(updateGameMetrics).not.toHaveBeenCalled()
    expect(handleCompanionMetrics.mock.results.every((r) => r.value === false)).toBe(true)

    listener(companionEvent, { hasGameColumn: true })
    expect(handleCompanionMetrics).toHaveBeenLastCalledWith(companionEvent.sender, { hasGameColumn: true })
    expect(handleCompanionMetrics.mock.results.at(-1)?.value).toBe(true)
    expect(updateGameMetrics).not.toHaveBeenCalled()

    listener(gameEvent, { hasGameColumn: true })
    expect(updateGameMetrics).toHaveBeenCalledTimes(1)
    expect(updateGameMetrics).toHaveBeenCalledWith({ hasGameColumn: true })

    bridge.dispose()
  })

  it('hides userscript commands submenu in More menu when empty and shows grouped commands when present', async () => {
    const { bridge, runtime, shellEvent } = setupBridge()
    const popupMore = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!

    // Empty commands -> no userscript submenu
    await popupMore(shellEvent, 100)
    const emptyTemplate = runtime.windowManager.popupToolbarMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string
      submenu?: unknown[]
    }>
    expect(emptyTemplate.some((item) => item.label === '用户脚本命令')).toBe(false)

    // Single script registering a command with '&'
    runtime.userscriptHost.getMenuCommands.mockReturnValueOnce([
      {
        scriptId: 'aaaaaaaaaaaaaaaa',
        scriptName: 'A & B Script',
        pageId: 'page-1',
        menuId: 'aaaaaaaaaaaaaaaa:menu:1',
        caption: 'Open & Panel',
        title: 'Open control panel',
        accessKey: '',
        updatedAt: 100,
      },
    ])
    await popupMore(shellEvent, 100)
    const singleTemplate = runtime.windowManager.popupToolbarMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string
      submenu?: Array<{ label?: string; enabled?: boolean; click?: () => void }>
    }>
    const usEntry = singleTemplate.find((item) => item.label === '用户脚本命令')
    expect(usEntry).toBeDefined()
    expect(usEntry?.submenu?.[0]).toMatchObject({ label: 'A && B Script', enabled: false })
    const cmdItem = usEntry?.submenu?.[2]
    expect(cmdItem?.label).toBe('Open && Panel')
    cmdItem?.click?.()
    expect(runtime.userscriptHost.invokeMenuCommand).toHaveBeenCalledWith(
      'page-1',
      'aaaaaaaaaaaaaaaa',
      'aaaaaaaaaaaaaaaa:menu:1',
    )

    // Multiple scripts -> nested script submenus
    runtime.userscriptHost.getMenuCommands.mockReturnValueOnce([
      {
        scriptId: 'aaaaaaaaaaaaaaaa',
        scriptName: 'Script One',
        pageId: 'page-1',
        menuId: 'aaaaaaaaaaaaaaaa:menu:1',
        caption: 'Panel One',
        title: '',
        accessKey: '',
        updatedAt: 100,
      },
      {
        scriptId: 'bbbbbbbbbbbbbbbb',
        scriptName: 'Script Two',
        pageId: 'page-1',
        menuId: 'bbbbbbbbbbbbbbbb:menu:1',
        caption: 'Panel Two',
        title: '',
        accessKey: '',
        updatedAt: 200,
      },
    ])
    await popupMore(shellEvent, 100)
    const multiTemplate = runtime.windowManager.popupToolbarMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string
      submenu?: Array<{ label?: string; submenu?: Array<{ label?: string; click?: () => void }> }>
    }>
    const multiEntry = multiTemplate.find((item) => item.label === '用户脚本命令')
    expect(multiEntry?.submenu).toHaveLength(2)
    expect(multiEntry?.submenu?.[0]?.label).toBe('Script One')
    expect(multiEntry?.submenu?.[1]?.label).toBe('Script Two')
    multiEntry?.submenu?.[1]?.submenu?.[0]?.click?.()
    expect(runtime.userscriptHost.invokeMenuCommand).toHaveBeenLastCalledWith(
      'page-1',
      'bbbbbbbbbbbbbbbb',
      'bbbbbbbbbbbbbbbb:menu:1',
    )

    bridge.dispose()
  })

  it('reveals immersive toolbar, toggles interactive, and handles top drag only from immersiveHandleOverlay', () => {
    const {
      bridge,
      shellEvent,
      gameEvent,
      handleOverlayEvent,
      unknownEvent,
      setImmersiveToolbarRevealed,
      setImmersiveHandleInteractive,
      beginImmersiveHandleDrag,
      updateImmersiveHandleDrag,
      endImmersiveHandleDrag,
    } = setupBridge()

    const clickListener = ipcOnListeners.get(IPC_CHANNELS.IMMERSIVE_HANDLE_CLICK)!
    const interactiveListener = ipcOnListeners.get(IPC_CHANNELS.IMMERSIVE_HANDLE_SET_INTERACTIVE)!
    const dragStartListener = ipcOnListeners.get(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_START)!
    const dragMoveListener = ipcOnListeners.get(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_MOVE)!
    const dragEndListener = ipcOnListeners.get(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_END)!
    expect(clickListener).toBeTypeOf('function')
    expect(interactiveListener).toBeTypeOf('function')
    expect(dragStartListener).toBeTypeOf('function')
    expect(dragMoveListener).toBeTypeOf('function')
    expect(dragEndListener).toBeTypeOf('function')

    for (const badEvent of [shellEvent, gameEvent, unknownEvent]) {
      clickListener(badEvent)
      interactiveListener(badEvent, true)
      dragStartListener(badEvent, 'strip')
      dragMoveListener(badEvent)
      dragEndListener(badEvent, false)
    }
    expect(setImmersiveToolbarRevealed).not.toHaveBeenCalled()
    expect(setImmersiveHandleInteractive).not.toHaveBeenCalled()
    expect(beginImmersiveHandleDrag).not.toHaveBeenCalled()
    expect(updateImmersiveHandleDrag).not.toHaveBeenCalled()
    expect(endImmersiveHandleDrag).not.toHaveBeenCalled()

    interactiveListener(handleOverlayEvent, true)
    interactiveListener(handleOverlayEvent, false)
    expect(setImmersiveHandleInteractive).toHaveBeenNthCalledWith(1, true)
    expect(setImmersiveHandleInteractive).toHaveBeenNthCalledWith(2, false)

    dragStartListener(handleOverlayEvent, 'handle')
    dragMoveListener(handleOverlayEvent)
    dragEndListener(handleOverlayEvent, false)
    expect(beginImmersiveHandleDrag).toHaveBeenCalledWith('handle')
    expect(updateImmersiveHandleDrag).toHaveBeenCalledTimes(1)
    expect(endImmersiveHandleDrag).toHaveBeenCalledWith(false)

    clickListener(handleOverlayEvent)
    expect(setImmersiveToolbarRevealed).toHaveBeenCalledTimes(1)
    expect(setImmersiveToolbarRevealed).toHaveBeenCalledWith(true)

    bridge.dispose()
  })

  it('authorizes inlineToolPanelView.webContents as a shell sender across privileged shell IPCs', async () => {
    const { bridge, inlineToolPanelEvent } = setupBridge()

    expect(ipcHandlers.get(IPC_CHANNELS.PROFILE_LIST)!(inlineToolPanelEvent)).toEqual([])
    expect(ipcHandlers.get(IPC_CHANNELS.TAROU_GET_STATUS)!(inlineToolPanelEvent)).toMatchObject({
      enabled: false,
      loaded: false,
    })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY)!(inlineToolPanelEvent, true),
    ).resolves.toMatchObject({ followSystemProxy: false })

    bridge.dispose()
  })

  it('authorizes window drag IPC only for main shell and inline tool panel and respects dragAreaHeight > 0', () => {
    const detachedPanelWc = { id: 33, isDestroyed: () => false }
    const {
      bridge,
      shellEvent,
      inlineToolPanelEvent,
      gameEvent,
      handleOverlayEvent,
      unknownEvent,
      setAppSettings,
      beginMainWindowDrag,
      updateMainWindowDrag,
      endMainWindowDrag,
    } = setupBridge()

    const dragStart = ipcOnListeners.get(IPC_CHANNELS.WINDOW_DRAG_START)!
    const dragMove = ipcOnListeners.get(IPC_CHANNELS.WINDOW_DRAG_MOVE)!
    const dragEnd = ipcOnListeners.get(IPC_CHANNELS.WINDOW_DRAG_END)!
    expect(dragStart).toBeTypeOf('function')
    expect(dragMove).toBeTypeOf('function')
    expect(dragEnd).toBeTypeOf('function')

    for (const badEvent of [
      gameEvent,
      handleOverlayEvent,
      unknownEvent,
      { sender: detachedPanelWc },
    ]) {
      dragStart(badEvent)
      dragMove(badEvent)
      dragEnd(badEvent)
    }
    expect(beginMainWindowDrag).not.toHaveBeenCalled()
    expect(updateMainWindowDrag).not.toHaveBeenCalled()
    expect(endMainWindowDrag).not.toHaveBeenCalled()

    dragStart(shellEvent)
    dragMove(shellEvent)
    dragEnd(shellEvent)
    expect(beginMainWindowDrag).toHaveBeenCalledTimes(1)
    expect(updateMainWindowDrag).toHaveBeenCalledTimes(1)
    expect(endMainWindowDrag).toHaveBeenCalledTimes(1)

    dragStart(inlineToolPanelEvent)
    dragMove(inlineToolPanelEvent)
    dragEnd(inlineToolPanelEvent)
    expect(beginMainWindowDrag).toHaveBeenCalledTimes(2)
    expect(updateMainWindowDrag).toHaveBeenCalledTimes(2)
    expect(endMainWindowDrag).toHaveBeenCalledTimes(2)

    setAppSettings({ language: 'zh', immersiveDragAreaHeightPx: 0 })
    dragStart(inlineToolPanelEvent)
    expect(beginMainWindowDrag).toHaveBeenCalledTimes(2)

    bridge.dispose()
  })

  it('rejects non-shell senders on shell-only app settings, gesture, bookmark, companion and floating-ball management channels', async () => {
    const { bridge, shellEvent, gameEvent, handleOverlayEvent, unknownEvent, floatingBallOverlayEvent } =
      setupBridge()

    const shellOnlyHandles: Array<[string, () => unknown[]]> = [
      [IPC_CHANNELS.APP_SET_GAME_ENTRY, () => ['web']],
      [IPC_CHANNELS.APP_SET_THEME, () => ['dark']],
      [IPC_CHANNELS.APP_SET_LANGUAGE, () => ['ja']],
      [IPC_CHANNELS.APP_SET_DEBUG_MODE, () => [true]],
      [IPC_CHANNELS.APP_COMPLETE_ONBOARDING, () => [true]],
      [IPC_CHANNELS.GESTURE_UPDATE_CONFIG, () => [{ enabled: true }]],
      [IPC_CHANNELS.BOOKMARK_SET_LIST, () => [[]]],
      [IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, () => [{ enabled: false }]],
      [IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL, () => ['ball-1', { label: 'x' }]],
    ]

    for (const badEvent of [gameEvent, handleOverlayEvent, unknownEvent]) {
      for (const [channel, buildArgs] of shellOnlyHandles) {
        const handler = ipcHandlers.get(channel)!
        expect(handler, channel).toBeTypeOf('function')
        expect(() => handler(badEvent, ...buildArgs()), channel).toThrow(
          'Unauthorized IPC sender',
        )
      }

      expect(() => ipcHandlers.get(IPC_CHANNELS.APP_OPEN_REPO)!(badEvent)).not.toThrow()
      await expect(ipcHandlers.get(IPC_CHANNELS.APP_OPEN_REPO)!(badEvent)).resolves.toEqual({
        ok: false,
        error: 'Unauthorized IPC sender',
      })
      await expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_IMPORT_JSON)!(badEvent)).resolves.toEqual({
        canceled: true,
        error: 'Unauthorized IPC sender',
      })
      await expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_EXPORT_JSON)!(badEvent)).resolves.toEqual({
        canceled: true,
        error: 'Unauthorized IPC sender',
      })
      expect(
        ipcHandlers.get(IPC_CHANNELS.COMPANION_OPEN_URL)!(badEvent, { url: 'https://example.org' }),
      ).toBeUndefined()
    }

    // Floating-ball overlay senders may not mutate the ball configuration through shell APIs.
    expect(() =>
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL)!(
        floatingBallOverlayEvent,
        'ball-1',
        { label: 'x' },
      ),
    ).toThrow('Unauthorized IPC sender')

    // Legitimate shell surfaces still work.
    expect(ipcHandlers.get(IPC_CHANNELS.APP_SET_GAME_ENTRY)!(shellEvent, 'web')).toMatchObject({
      gameEntry: 'web',
    })
    expect(ipcHandlers.get(IPC_CHANNELS.APP_SET_THEME)!(shellEvent, 'dark')).toMatchObject({
      theme: 'dark',
    })
    expect(ipcHandlers.get(IPC_CHANNELS.GESTURE_UPDATE_CONFIG)!(shellEvent, { enabled: true })).toEqual({
      ok: true,
    })
    expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_SET_LIST)!(shellEvent, [])).toEqual({ ok: true })
    await expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_IMPORT_JSON)!(shellEvent)).resolves.toEqual({
      canceled: true,
    })

    bridge.dispose()
  })

  it('keeps overlay and game-view channels working for their own non-shell senders', async () => {
    const {
      bridge,
      shellEvent,
      gameEvent,
      floatingBallOverlayEvent,
      bookmarkOverlayEvent,
      unknownEvent,
      bookmarkManager,
      gestureManager,
      floatingBallManager,
      openCompanion,
      closeAllCompanions,
    } = setupBridge()

    // Floating ball overlay: save current url / navigate saved / snapshot must stay permitted.
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL)!(floatingBallOverlayEvent, 'ball-1'),
    ).toEqual({ ok: true })
    expect(floatingBallManager.saveCurrentUrl).toHaveBeenCalledWith('ball-1', 'default')
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(floatingBallOverlayEvent, 'ball-1'),
    ).toEqual({ ok: true, navigated: true })
    expect(floatingBallManager.navigateSaved).toHaveBeenCalledWith('ball-1', 'default')
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT)!(floatingBallOverlayEvent),
    ).toEqual({ visible: true })
    ipcOnListeners.get(IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION)!(
      floatingBallOverlayEvent,
      'ball-1',
      { x: 12, y: 34 },
    )
    expect(floatingBallManager.commitPosition).toHaveBeenCalledWith('ball-1', { x: 12, y: 34 }, 'default')

    // Bookmark overlay: state / activation / hover stay permitted.
    expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_GET_STATE)!(bookmarkOverlayEvent)).toEqual({
      items: [],
      config: {},
    })
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX)!(bookmarkOverlayEvent, 2)
    expect(bookmarkManager.activateBookmarkByIndex).toHaveBeenCalledWith(2, 'default')
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX)!(bookmarkOverlayEvent, 1)
    expect(bookmarkManager.setHoveredIndex).toHaveBeenCalledWith(1, 'default')

    // Game view: gesture pointer & mouse keymap & input focus stay permitted.
    ipcOnListeners.get(IPC_CHANNELS.GESTURE_POINTER_EVENT)!(gameEvent, 'down')
    expect(gestureManager.handlePointerEvent).toHaveBeenCalledWith('down', 'default')
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_MOUSE_INPUT)!(gameEvent, {
      button: 1,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    })
    expect(bookmarkManager.handleMouseKeymap).toHaveBeenCalled()
    ipcOnListeners.get(IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED)!(gameEvent, true)
    expect(bookmarkManager.setGameInputFocused).toHaveBeenCalledWith(true, 'default')

    // Unknown senders gain nothing from those overlay/game channels.
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_MOUSE_INPUT)!(unknownEvent, { button: 1 })
    expect(bookmarkManager.handleMouseKeymap).toHaveBeenCalledTimes(1)
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(unknownEvent, 'ball-1'),
    ).toEqual({ ok: false, navigated: false, reason: 'noRuntime' })

    // Companion windows remain shell-only.
    await ipcHandlers.get(IPC_CHANNELS.COMPANION_OPEN_URL)!(shellEvent, { url: 'https://example.org' })
    expect(openCompanion).toHaveBeenCalledTimes(1)
    await ipcHandlers.get(IPC_CHANNELS.COMPANION_OPEN_URL)!(gameEvent, { url: 'https://example.org' })
    await ipcHandlers.get(IPC_CHANNELS.COMPANION_OPEN_URL)!(unknownEvent, {
      url: 'https://example.org',
    })
    expect(openCompanion).toHaveBeenCalledTimes(1)
    await ipcHandlers.get(IPC_CHANNELS.COMPANION_CLOSE_ALL)!(shellEvent)
    expect(closeAllCompanions).toHaveBeenCalledTimes(1)
    await ipcHandlers.get(IPC_CHANNELS.COMPANION_CLOSE_ALL)!(unknownEvent)
    expect(closeAllCompanions).toHaveBeenCalledTimes(1)

    bridge.dispose()
  })

  it('guards QUICK_SITE_FAVICONS_GET behind the shell sender and only retries saved origins', () => {
    const {
      bridge,
      shellEvent,
      gameEvent,
      unknownEvent,
      ensureMissingForSites,
      clearFailureForUrls,
      setAppSettings,
    } = setupBridge()
    const handler = ipcHandlers.get(IPC_CHANNELS.QUICK_SITE_FAVICONS_GET)!
    expect(handler).toBeTypeOf('function')

    for (const badEvent of [gameEvent, unknownEvent]) {
      expect(() => handler(badEvent)).toThrow('Unauthorized IPC sender')
    }
    expect(clearFailureForUrls).not.toHaveBeenCalled()

    // Nothing saved yet: a retry URL for an arbitrary host must not reach the service.
    expect(handler(shellEvent, { retryUrls: ['https://evil.test/x'] })).toEqual({
      'https://gbf.wiki': 'data:image/png;base64,AAAA',
    })
    expect(clearFailureForUrls).not.toHaveBeenCalled()

    setAppSettings({
      language: 'zh',
      addressBarQuickSites: [{ id: 'site-1', title: 'Wiki', url: 'https://gbf.wiki/' }],
    })
    handler(shellEvent, { retryUrls: ['https://gbf.wiki/Some/Page', 'not a url', 42] })

    // Only the saved, normalizable URL survives the sanitize step.
    expect(clearFailureForUrls).toHaveBeenCalledWith(['https://gbf.wiki/Some/Page'])
    expect(ensureMissingForSites).toHaveBeenCalled()

    bridge.dispose()
  })
})

