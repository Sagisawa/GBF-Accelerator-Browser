import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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
    showItemInFolder: vi.fn(),
  },
}))

import { clipboard, dialog, shell } from 'electron'
import { IpcBridge } from '@main/ipc'
import {
  LOW_WINDOW_OPACITY_RESTORE_ACTION_ID,
  LOW_WINDOW_OPACITY_TOAST_DURATION_MS,
  LOW_WINDOW_OPACITY_TOAST_ID,
  LOW_WINDOW_OPACITY_TOAST_MIN_OPACITY,
} from '@main/windowOpacityController'
import { translate } from '@shared/i18n'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { IPC_CHANNEL_SENDER_POLICY } from '@shared/ipcChannelPolicy'
import { getResetWindowOpacityShortcutLabel } from '@shared/platform'
import {
  APP_FEEDBACK_EMAIL,
  APP_NGA_THREAD_URL,
  APP_QQ_GROUP_NUMBER,
  APP_REPO_URL,
  DEFAULT_DOCK_STATE,
  type DockState,
  type ProfileActionResult,
} from '@shared/types'
import type { UserscriptMenuCommand } from '@shared/userscripts'

afterEach(() => {
  ipcHandlers.clear()
  ipcOnListeners.clear()
  vi.clearAllMocks()
})

describe('IpcBridge sender authorization (privileged shell IPCs & P0 game metrics)', () => {
  function setupBridge(overrides?: {
    getGpuStatus?: (options?: { force?: boolean }) => Promise<unknown>
    getAngleOpenGLStartupState?: () => {
      effectiveEnabled: boolean
      overriddenByCli: boolean
      cliFlag: string | null
    }
    onRestartApp?: () => void | Promise<void>
    getFeedbackEnvironment?: (senderWindow: unknown, senderRuntime: unknown) => unknown
    exportDiagnosticsReport?: () => Promise<unknown>
  }) {
    const shellWc = { id: 10, isDestroyed: () => false }
    const inlineToolPanelWc = { id: 11, isDestroyed: () => false }
    const gameWc = { id: 20, isDestroyed: () => false }
    const companionGameWc = { id: 21, isDestroyed: () => false }
    const handleOverlayWc = { id: 22, isDestroyed: () => false }
    const gameSurfaceOverlayWc = { id: 23, isDestroyed: () => false }
    const topToastOverlayWc = { id: 25, isDestroyed: () => false }
    const unknownWc = { id: 99, isDestroyed: () => false }

    const updateGameMetrics = vi.fn()
    const handleCompanionMetrics = vi.fn((wc: unknown) => wc === companionGameWc)
    const setImmersiveToolbarRevealed = vi.fn()
    const setImmersiveHandleInteractive = vi.fn()
    const beginImmersiveHandleDrag = vi.fn()
    const updateImmersiveHandleDrag = vi.fn()
    const endImmersiveHandleDrag = vi.fn()
    const setTopToastInteractive = vi.fn()
    const setTopToastHover = vi.fn()
    const handleTopToastAction = vi.fn()
    const beginMainWindowDrag = vi.fn()
    const updateMainWindowDrag = vi.fn()
    const endMainWindowDrag = vi.fn()
    const setTopChromeDragPreview = vi.fn()
    const openCompanion = vi.fn()
    const closeAllCompanions = vi.fn()
    const ensureMissingForSites = vi.fn(async () => {})
    const clearFailureForUrls = vi.fn()
    let appSettings: Record<string, unknown> = { language: 'zh', topChromeTier: 0 }

    const bookmarkManager = {
      getState: vi.fn(() => ({ items: [], config: {} })),
      updateConfig: vi.fn(() => ({ ok: true })),
      setList: vi.fn(() => ({ ok: true })),
      resetDefaults: vi.fn(() => ({ ok: true })),
      importFromJsonText: vi.fn(() => ({ ok: true })),
      exportPayload: vi.fn(() => ({ items: [] })),
      activateBookmarkByIndex: vi.fn(() => true),
      openBookmarkInCompanion: vi.fn(() => true),
      reorderTopBarBookmark: vi.fn(() => ({ list: [], config: {} })),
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
      setBallIconImage: vi.fn(() => ({ ok: true, state: { balls: [] } })),
      removeBall: vi.fn(() => ({ ok: true })),
      saveCurrentUrl: vi.fn(() => ({ ok: true })),
      navigateSaved: vi.fn(() => ({ ok: true, navigated: true })),
      clearSavedUrl: vi.fn(() => ({ ok: true })),
      resetPosition: vi.fn(() => ({ ok: true })),
      commitPosition: vi.fn(),
      setOverlayInteractive: vi.fn(),
      setOverlayInteractionActive: vi.fn(),
      showContextMenu: vi.fn(),
      showToolbarOverflowMenu: vi.fn(),
      handleMouseKeymap: vi.fn(() => false),
      setGameInputFocused: vi.fn(),
    }

    let touchEmulationApplied = false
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
        getGameTabInfo: () => ({ id: 1, url: 'https://game.granbluefantasy.jp/' }),
        beginMainWindowDrag,
        updateMainWindowDrag,
        endMainWindowDrag,
        setTopChromeDragPreview,
        setTopChromeTier: vi.fn(),
        setOnboardingActive: vi.fn(),
        getEffectiveTopBarHeight: () => 34,
        popupToolbarMenu: vi.fn(),
        setRightWidth: vi.fn(() => ({})),
        setActiveTab: vi.fn(() => ({})),
        openBookmarkManager: vi.fn(),
        toggleRightCollapse: vi.fn(() => ({})),
        toggleMobageBar: vi.fn(() => ({})),
        toggleGbfSubmenu: vi.fn(() => ({})),
        setTarouManageOpen: vi.fn(() => ({})),
        setSkipRaidAnimCss: vi.fn(() => ({})),
        setGreeTouchEmulation: vi.fn(async () => ({})),
        setGreeFocusEmulation: vi.fn(async () => ({})),
        setGameZoomFactor: vi.fn(() => ({})),
        toggleAlwaysOnTop: vi.fn(() => ({})),
        toggleImmersiveMode: vi.fn(() => ({})),
        navigate: vi.fn(),
        goBack: vi.fn(),
        reload: vi.fn(),
        toggleMute: vi.fn(() => ({})),
        toggleDevTools: vi.fn(() => ({})),
        copyCurrentUrl: vi.fn(() => 'https://game.granbluefantasy.jp/'),
        mountPrimarySidePanel: vi.fn(),
      },
      windowDockManager: {
        setToolPanelMode: vi.fn(() => ({})),
        setExtensionPopupMode: vi.fn(() => ({})),
        setCompanionMode: vi.fn(() => ({})),
        getState: vi.fn(() => ({ placements: {} })),
      },
      floatingBallManager,
      bookmarkManager,
      gestureManager,
      // Overlay channels are gated on the owning unified game-surface overlay, not just the runtime.
      ownsGameSurfaceOverlayWebContents: (wc: unknown) => wc === gameSurfaceOverlayWc,
      isTouchEmulationAppliedForWebContents: () => touchEmulationApplied,
      companionWindows: {
        isAliveGameWebContents: (wc: unknown) => wc === companionGameWc,
        handleGameMetrics: handleCompanionMetrics,
        open: openCompanion,
        closeAll: closeAllCompanions,
        listOpenWindows: () => [],
      },
      topToastOverlay: {
        ownsWebContents: (wc: unknown) => wc === topToastOverlayWc,
        setInteractive: setTopToastInteractive,
        setHover: setTopToastHover,
        handleAction: handleTopToastAction,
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
        setSourceDir: vi.fn(async (): Promise<{
          enabled: boolean
          loaded: boolean
          sidePanelUrl: string | null
          error: string | null
        }> => ({ enabled: true, loaded: false, sidePanelUrl: null, error: null })),
        setEnabled: vi.fn(async (): Promise<{
          enabled: boolean
          loaded: boolean
          sidePanelUrl: string | null
          error: string | null
        }> => ({ enabled: true, loaded: false, sidePanelUrl: null, error: null })),
        reload: vi.fn(async (): Promise<{
          enabled: boolean
          loaded: boolean
          sidePanelUrl: string | null
          error: string | null
        }> => ({ enabled: true, loaded: false, sidePanelUrl: null, error: null })),
      },
      notifyTarouReloadNeeded: vi.fn(() => true),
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
      customExtensionHost: {
        getStatus: vi.fn(() => ({
          masterEnabled: true,
          extensions: [],
          error: null,
        })),
        setMasterEnabled: vi.fn(async () => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        importDirectory: vi.fn(async () => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        setExtensionEnabled: vi.fn(async () => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        reloadExtension: vi.fn(async () => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        reloadAll: vi.fn(async () => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        removeExtension: vi.fn(async () => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        triggerAction: vi.fn(() => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
        openView: vi.fn(() => ({ ok: true, status: { masterEnabled: true, extensions: [], error: null } })),
      },
      downloadManager: {
        getDownloads: vi.fn(() => []),
        cancel: vi.fn(() => true),
        openFile: vi.fn(async () => true),
        showInFolder: vi.fn(() => true),
        clearFinished: vi.fn(() => []),
      },
      setTarouSoundEnabled: vi.fn(() => ({ soundEnabled: false })),
      setTarouAutoScaleEnabled: vi.fn((enabled: boolean) => ({ autoScaleEnabled: enabled })),
      extensionBridge: { openExtensionPopup: vi.fn() },
      sessionCtrl: { getSession: () => ({}) },
      sendToMainWindow: vi.fn(),
    }

    const profileManager = {
      listProfiles: vi.fn(() => []),
      createProfile: vi.fn((): ProfileActionResult => ({ ok: true })),
      renameProfile: vi.fn((): ProfileActionResult => ({ ok: true })),
      reorderProfiles: vi.fn((): ProfileActionResult => ({ ok: true })),
      setProfileGameEntry: vi.fn((): ProfileActionResult => ({ ok: true })),
      deleteProfile: vi.fn(async (): Promise<ProfileActionResult> => ({ ok: true })),
      setGetLanguage: vi.fn(),
    }
    const coordinator = {
      getPrimaryRuntime: () => runtime as never,
      getRuntime: () => runtime as never,
      listRuntimes: () => [runtime as never],
      resolveRuntimeBySender: (sender: unknown) =>
        sender === shellWc ||
        sender === inlineToolPanelWc ||
        sender === gameWc ||
        sender === companionGameWc ||
        sender === handleOverlayWc ||
        sender === gameSurfaceOverlayWc ||
        sender === topToastOverlayWc
          ? (runtime as never)
          : null,
      openProfile: vi.fn(async () => ({ ok: true })),
      switchProfile: vi.fn(async () => ({ ok: true })),
      setProfileDockMode: vi.fn((): DockState => ({ ...DEFAULT_DOCK_STATE, placements: {} })),
      getEffectiveDockState: vi.fn(),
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
        getSetting: (key: string) => (appSettings as Record<string, unknown>)[key],
        patchSettingsGroup: vi.fn((_group: string, patch: Record<string, unknown>) => {
          appSettings = { ...appSettings, ...patch }
          return appSettings
        }),
        completeOnboarding: vi.fn((completed: boolean) => {
          appSettings = { ...appSettings, onboardingCompleted: completed }
          return appSettings
        }),
        updateBossKey: vi.fn((patch: Record<string, unknown>) => {
          appSettings = {
            ...appSettings,
            bossKey: { ...((appSettings as { bossKey?: Record<string, unknown> }).bossKey ?? {}), ...patch },
          }
          return appSettings
        }),
      } as never,
      profileManager: profileManager as never,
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
      getGpuStatus: overrides?.getGpuStatus as never,
      getAngleOpenGLStartupState: overrides?.getAngleOpenGLStartupState,
      onRestartApp: overrides?.onRestartApp,
      getFeedbackEnvironment: overrides?.getFeedbackEnvironment as never,
      exportDiagnosticsReport: overrides?.exportDiagnosticsReport as never,
      coordinator,
    })

    bridge.registerHandlers()
    return {
      bridge,
      runtime,
      profileManager,
      coordinator,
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
      gameSurfaceOverlayEvent: { sender: gameSurfaceOverlayWc },
      topToastOverlayEvent: { sender: topToastOverlayWc },
      unknownEvent: { sender: unknownWc },
      setTopToastInteractive,
      setTopToastHover,
      handleTopToastAction,
      setAppSettings: (next: Record<string, unknown>) => {
        appSettings = next
      },
      setTouchEmulationApplied: (next: boolean) => {
        touchEmulationApplied = next
      },
      beginMainWindowDrag,
      updateMainWindowDrag,
      endMainWindowDrag,
      setTopChromeDragPreview,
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
      await expect(
        ipcHandlers.get(IPC_CHANNELS.ENGINE_PREVIEW_CACHE_MIGRATION)!(badEvent, 'D:\\Cache'),
      ).resolves.toMatchObject({ ok: false, canMigrate: false })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.ENGINE_MIGRATE_CACHE_DIR)!(badEvent, {
          targetDir: 'D:\\Cache',
          mode: 'migrate',
        }),
      ).resolves.toMatchObject({ ok: false })
      expect(
        ipcHandlers.get(IPC_CHANNELS.ENGINE_CANCEL_CACHE_MIGRATION)!(badEvent),
      ).toEqual({ ok: false })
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
      expect(
        ipcHandlers.get(IPC_CHANNELS.PROFILE_REORDER)!(badEvent, { orderedIds: ['a', 'default'] }),
      ).toMatchObject({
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
      expect(() =>
        ipcHandlers.get(IPC_CHANNELS.TAROU_SET_AUTO_SCALE_ENABLED)!(badEvent, true),
      ).toThrow('Unauthorized IPC sender')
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
    expect(
      ipcHandlers.get(IPC_CHANNELS.PROFILE_REORDER)!(shellEvent, { orderedIds: ['default'] }),
    ).toMatchObject({ ok: true })
    expect(ipcHandlers.get(IPC_CHANNELS.TAROU_GET_STATUS)!(shellEvent)).toMatchObject({ loaded: false })
    expect(ipcHandlers.get(IPC_CHANNELS.TAROU_SET_AUTO_SCALE_ENABLED)!(shellEvent, true)).toMatchObject({
      autoScaleEnabled: true,
    })
    expect(runtime.setTarouAutoScaleEnabled).toHaveBeenLastCalledWith(true)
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
    expect(
      ipcHandlers.get(IPC_CHANNELS.PROFILE_REORDER)!(inlineToolPanelEvent, {
        orderedIds: ['default'],
      }),
    ).toMatchObject({ ok: true })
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

  it('authorizes LAYOUT_TOP_CHROME_DRAG_PREVIEW only for the main shell WebContents', () => {
    const {
      bridge,
      shellEvent,
      inlineToolPanelEvent,
      gameEvent,
      handleOverlayEvent,
      unknownEvent,
      setTopChromeDragPreview,
    } = setupBridge()

    const listener = ipcOnListeners.get(IPC_CHANNELS.LAYOUT_TOP_CHROME_DRAG_PREVIEW)!
    expect(listener).toBeTypeOf('function')

    for (const badEvent of [inlineToolPanelEvent, gameEvent, handleOverlayEvent, unknownEvent]) {
      listener(badEvent, { extraHeight: 24, animateBack: false })
    }
    expect(setTopChromeDragPreview).not.toHaveBeenCalled()

    listener(shellEvent, { extraHeight: 28, animateBack: false })
    expect(setTopChromeDragPreview).toHaveBeenCalledWith(28, { animateBack: false })

    listener(shellEvent, { extraHeight: null, animateBack: true })
    expect(setTopChromeDragPreview).toHaveBeenLastCalledWith(null, { animateBack: true })

    bridge.dispose()
  })

  it('rejects non-shell senders on shell-only app settings, gesture, bookmark, companion and floating-ball management channels', async () => {
    const { bridge, shellEvent, gameEvent, handleOverlayEvent, unknownEvent, gameSurfaceOverlayEvent } =
      setupBridge()

    const shellOnlyHandles: Array<[string, () => unknown[]]> = [
      [IPC_CHANNELS.APP_PATCH_SETTINGS, () => [{ group: 'general', patch: { gameEntry: 'web' } }]],
      [IPC_CHANNELS.APP_PATCH_SETTINGS, () => [{ group: 'general', patch: { theme: 'dark' } }]],
      [IPC_CHANNELS.APP_PATCH_SETTINGS, () => [{ group: 'window', patch: { windowOpacity: 0.6 } }]],
      [
        IPC_CHANNELS.APP_PATCH_SETTINGS,
        () => [{ group: 'window', patch: { windowOpacityOnlyWhenUnfocused: true } }],
      ],
      [IPC_CHANNELS.APP_PATCH_SETTINGS, () => [{ group: 'general', patch: { language: 'ja' } }]],
      [
        IPC_CHANNELS.APP_PATCH_SETTINGS,
        () => [{ group: 'general', patch: { panelFontScale: 1.3 } }],
      ],
      [IPC_CHANNELS.APP_PATCH_SETTINGS, () => [{ group: 'general', patch: { debugMode: true } }]],
      [
        IPC_CHANNELS.APP_PATCH_SETTINGS,
        () => [{ group: 'window', patch: { windowAutoSnapEnabled: false } }],
      ],
      [
        IPC_CHANNELS.APP_PATCH_SETTINGS,
        () => [{ group: 'immersive', patch: { immersiveHoverCenterAnchor: 'window' } }],
      ],
      [
        IPC_CHANNELS.APP_PATCH_SETTINGS,
        () => [{ group: 'immersive', patch: { immersiveToolbarHideDelayMs: 1200 } }],
      ],
      [IPC_CHANNELS.APP_COMPLETE_ONBOARDING, () => [true]],
      [IPC_CHANNELS.APP_UPDATE_BOSS_KEY, () => [{ enabled: true, accelerator: 'Alt+Q' }]],
      [IPC_CHANNELS.APP_RESTART, () => []],
      [IPC_CHANNELS.GESTURE_UPDATE_CONFIG, () => [{ enabled: true }]],
      [IPC_CHANNELS.BOOKMARK_SET_LIST, () => [[]]],
      [IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, () => [{ enabled: false }]],
      [IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION_FROM_SHELL, () => [0]],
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

    // Game-surface overlay senders may not mutate ball configuration through shell APIs.
    expect(() =>
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL)!(
        gameSurfaceOverlayEvent,
        'ball-1',
        { label: 'x' },
      ),
    ).toThrow('Unauthorized IPC sender')
    expect(() => ipcHandlers.get(IPC_CHANNELS.APP_RESTART)!(gameSurfaceOverlayEvent)).toThrow(
      'Unauthorized IPC sender',
    )

    // Legitimate shell surfaces still work (including runtime cross-group key isolation).
    const patchHandler = ipcHandlers.get(IPC_CHANNELS.APP_PATCH_SETTINGS)!
    expect(patchHandler(shellEvent, { group: 'general', patch: { gameEntry: 'web' } })).toMatchObject({
      gameEntry: 'web',
    })
    expect(patchHandler(shellEvent, { group: 'general', patch: { theme: 'dark' } })).toMatchObject({
      theme: 'dark',
    })
    expect(
      patchHandler(shellEvent, { group: 'window', patch: { windowAutoSnapEnabled: false } }),
    ).toMatchObject({
      windowAutoSnapEnabled: false,
    })
    expect(
      patchHandler(shellEvent, {
        group: 'immersive',
        patch: {
          immersiveHoverCenterAnchor: 'window',
          immersiveToolbarHideDelayMs: 1200,
          // Cross-group & non-patchable command/internal keys must be stripped at the IPC boundary
          debugMode: true,
          onboardingCompleted: true,
          ignoredUpdateVersion: 'v9.9.9',
        },
      }),
    ).toMatchObject({
      immersiveHoverCenterAnchor: 'window',
      immersiveToolbarHideDelayMs: 1200,
    })
    // onboardingCompleted and ignoredUpdateVersion are also blocked on the general group
    expect(
      patchHandler(shellEvent, {
        group: 'general',
        patch: { onboardingCompleted: true, ignoredUpdateVersion: 'v9.9.9' },
      }),
    ).not.toHaveProperty('onboardingCompleted')
    expect(patchHandler(shellEvent, { group: 'general', patch: {} })).not.toHaveProperty('debugMode')
    expect(patchHandler(shellEvent, { group: 'general', patch: {} })).not.toHaveProperty(
      'ignoredUpdateVersion',
    )
    // Dedicated command channels work for shell senders
    expect(ipcHandlers.get(IPC_CHANNELS.APP_COMPLETE_ONBOARDING)!(shellEvent, true)).toMatchObject({
      onboardingCompleted: true,
    })
    expect(
      ipcHandlers.get(IPC_CHANNELS.APP_UPDATE_BOSS_KEY)!(shellEvent, {
        enabled: true,
        accelerator: 'Alt+Q',
        muteOnHide: 'invalid',
      }),
    ).toMatchObject({
      bossKey: { enabled: true, accelerator: 'Alt+Q' },
    })
    expect(ipcHandlers.get(IPC_CHANNELS.GESTURE_UPDATE_CONFIG)!(shellEvent, { enabled: true })).toEqual({
      ok: true,
    })
    expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_SET_LIST)!(shellEvent, [])).toEqual({ ok: true })
    expect(
      ipcHandlers.get(IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION_FROM_SHELL)!(shellEvent, 0),
    ).toEqual({ ok: true })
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
      gameSurfaceOverlayEvent,
      unknownEvent,
      bookmarkManager,
      gestureManager,
      floatingBallManager,
      openCompanion,
      closeAllCompanions,
      setTouchEmulationApplied,
    } = setupBridge()

    // Game-surface overlay (floating ball layer): save current url / navigate saved / snapshot must stay permitted.
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL)!(gameSurfaceOverlayEvent, 'ball-1'),
    ).toEqual({ ok: true })
    expect(floatingBallManager.saveCurrentUrl).toHaveBeenCalledWith('ball-1', 'default')
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(gameSurfaceOverlayEvent, 'ball-1'),
    ).toEqual({ ok: true, navigated: true })
    expect(floatingBallManager.navigateSaved).toHaveBeenCalledWith('ball-1', 'default')
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT)!(gameSurfaceOverlayEvent),
    ).toEqual({ visible: true })
    ipcOnListeners.get(IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION)!(
      gameSurfaceOverlayEvent,
      'ball-1',
      { x: 12, y: 34 },
    )
    expect(floatingBallManager.commitPosition).toHaveBeenCalledWith('ball-1', { x: 12, y: 34 }, 'default')

    // Game-surface overlay (bookmark layer): state / activation / hover stay permitted.
    expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_GET_STATE)!(gameSurfaceOverlayEvent)).toEqual({
      items: [],
      config: {},
    })
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX)!(gameSurfaceOverlayEvent, 2)
    expect(bookmarkManager.activateBookmarkByIndex).toHaveBeenCalledWith(2, 'default')
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX)!(gameSurfaceOverlayEvent, 1)
    expect(bookmarkManager.setHoveredIndex).toHaveBeenCalledWith(1, 'default')

    // Game view: gesture pointer & mouse keymap & input focus stay permitted.
    ipcOnListeners.get(IPC_CHANNELS.GESTURE_POINTER_EVENT)!(gameEvent, 'down')
    expect(gestureManager.handlePointerEvent).toHaveBeenCalledWith('down', 'default')
    // While CDP touch emulation is applied on the sender, renderer gesture IPC is ignored
    // because main-process `before-mouse-event` drives gesture tracking directly.
    setTouchEmulationApplied(true)
    ipcOnListeners.get(IPC_CHANNELS.GESTURE_POINTER_EVENT)!(gameEvent, 'down')
    expect(gestureManager.handlePointerEvent).toHaveBeenCalledTimes(1)
    setTouchEmulationApplied(false)
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_MOUSE_INPUT)!(gameEvent, {
      button: 1,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    })
    expect(bookmarkManager.handleMouseKeymap).toHaveBeenCalled()
    expect(floatingBallManager.handleMouseKeymap).toHaveBeenCalledWith('鼠标中键', 'game', 'default')
    ipcOnListeners.get(IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED)!(gameEvent, true)
    expect(bookmarkManager.setGameInputFocused).toHaveBeenCalledWith(true, 'default')
    expect(floatingBallManager.setGameInputFocused).toHaveBeenCalledWith(true, 'default')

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

  it('gates layout, navigation, toolbar and dock mutations behind shell senders', () => {
    const { bridge, runtime, shellEvent, gameEvent, handleOverlayEvent, unknownEvent } = setupBridge()

    const throwers: Array<[string, () => unknown[]]> = [
      [IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH, () => [320, { dragging: false }]],
      [IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, () => ['tarou']],
      [IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE, () => []],
      [IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR, () => []],
      [IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU, () => []],
      [IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE, () => [true]],
      [IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS, () => [true]],
      [IPC_CHANNELS.LAYOUT_SET_GREE_TOUCH_EMULATION, () => [true]],
      [IPC_CHANNELS.LAYOUT_SET_GREE_FOCUS_EMULATION, () => [true]],
      [IPC_CHANNELS.LAYOUT_SET_GAME_ZOOM, () => [1.5]],
      [IPC_CHANNELS.LAYOUT_TOGGLE_ALWAYS_ON_TOP, () => []],
      [IPC_CHANNELS.LAYOUT_TOGGLE_IMMERSIVE, () => []],
      [IPC_CHANNELS.LAYOUT_SET_IMMERSIVE_TOOLBAR_REVEALED, () => [true]],
      [IPC_CHANNELS.NAV_TOGGLE_MUTE, () => []],
      [IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS, () => []],
      [IPC_CHANNELS.NAV_COPY_CURRENT_URL, () => []],
      [IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU, () => [100]],
      [IPC_CHANNELS.TOOLBAR_POPUP_QUICK_SITES_MENU, () => [100]],
      [IPC_CHANNELS.TOOLBAR_POPUP_WINDOW_OPACITY_MENU, () => [100]],
      [
        IPC_CHANNELS.APP_PATCH_SETTINGS,
        () => [{ group: 'topBar', patch: { topToolbar: { version: 1, items: [] } } }],
      ],
      [IPC_CHANNELS.DOCK_SET_TOOL_PANEL_MODE, () => ['right']],
      [IPC_CHANNELS.DOCK_SET_TAROU_POPUP_MODE, () => ['right']],
      [IPC_CHANNELS.DOCK_SET_COMPANION_MODE, () => ['right']],
      [IPC_CHANNELS.DOCK_SET_PROFILE_WINDOW_MODE, () => [{ profileId: 'x', mode: 'right' }]],
    ]

    for (const badEvent of [gameEvent, handleOverlayEvent, unknownEvent]) {
      for (const [channel, buildArgs] of throwers) {
        const handler = ipcHandlers.get(channel)!
        expect(handler, channel).toBeTypeOf('function')
        expect(() => handler(badEvent, ...buildArgs()), channel).toThrow('Unauthorized IPC sender')
      }
    }

    // Fire-and-forget navigation is silently ignored for non-shell senders.
    ipcOnListeners.get(IPC_CHANNELS.NAV_GO)!(gameEvent, 'https://example.com/')
    ipcOnListeners.get(IPC_CHANNELS.NAV_RELOAD)!(unknownEvent)
    ipcOnListeners.get(IPC_CHANNELS.NAV_BACK)!(handleOverlayEvent)
    expect(runtime.windowManager.navigate).not.toHaveBeenCalled()
    expect(runtime.windowManager.reload).not.toHaveBeenCalled()
    expect(runtime.windowManager.goBack).not.toHaveBeenCalled()

    // The shell still drives all of them.
    expect(() =>
      ipcHandlers.get(IPC_CHANNELS.LAYOUT_SET_GREE_TOUCH_EMULATION)!(shellEvent, true),
    ).not.toThrow()
    expect(runtime.windowManager.setGreeTouchEmulation).toHaveBeenCalledWith(true)
    expect(() =>
      ipcHandlers.get(IPC_CHANNELS.LAYOUT_SET_GREE_FOCUS_EMULATION)!(shellEvent, true),
    ).not.toThrow()
    expect(runtime.windowManager.setGreeFocusEmulation).toHaveBeenCalledWith(true)
    ipcOnListeners.get(IPC_CHANNELS.NAV_GO)!(shellEvent, 'https://game.granbluefantasy.jp/#quest')
    expect(runtime.windowManager.navigate).toHaveBeenCalledWith(
      'https://game.granbluefantasy.jp/#quest',
    )
    expect(ipcHandlers.get(IPC_CHANNELS.DOCK_SET_COMPANION_MODE)!(shellEvent, 'left')).toBeDefined()

    bridge.dispose()
  })

  it('keeps overlay-only bookmark and floating-ball channels bound to gameSurfaceOverlay', () => {
    const {
      bridge,
      shellEvent,
      gameEvent,
      handleOverlayEvent,
      topToastOverlayEvent,
      unknownEvent,
      gameSurfaceOverlayEvent,
      bookmarkManager,
      floatingBallManager,
    } = setupBridge()

    const overlayListeners: Array<[string, unknown[]]> = [
      [IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX, [2]],
      [IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION, [4]],
      [IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX, [1]],
      [IPC_CHANNELS.BOOKMARK_OVERLAY_SET_INTERACTIVE, [true]],
      [IPC_CHANNELS.BOOKMARK_OVERLAY_CONTEXT_MENU, [null]],
      [IPC_CHANNELS.BOOKMARK_HOVER_BIND_MOUSE, [{ index: 1, keymap: 'F1' }]],
      [IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION, ['ball-1', { x: 1, y: 2 }]],
      [IPC_CHANNELS.FLOATING_BALL_SET_INTERACTIVE, [true]],
      [IPC_CHANNELS.FLOATING_BALL_SET_INTERACTION_ACTIVE, [true]],
      [IPC_CHANNELS.FLOATING_BALL_CONTEXT_MENU, ['ball-1']],
    ]

    for (const badEvent of [
      shellEvent,
      gameEvent,
      handleOverlayEvent,
      topToastOverlayEvent,
      unknownEvent,
    ]) {
      for (const [channel, args] of overlayListeners) {
        const listener = ipcOnListeners.get(channel)!
        expect(listener, channel).toBeTypeOf('function')
        listener(badEvent, ...args)
      }
      expect(ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT)!(badEvent)).toBeNull()
    }

    expect(bookmarkManager.activateBookmarkByIndex).not.toHaveBeenCalled()
    expect(bookmarkManager.openBookmarkInCompanion).not.toHaveBeenCalled()
    expect(bookmarkManager.setHoveredIndex).not.toHaveBeenCalled()
    expect(bookmarkManager.setOverlayInteractive).not.toHaveBeenCalled()
    expect(bookmarkManager.showOverlayContextMenu).not.toHaveBeenCalled()
    expect(bookmarkManager.bindHoveredKeymap).not.toHaveBeenCalled()
    expect(floatingBallManager.commitPosition).not.toHaveBeenCalled()
    expect(floatingBallManager.setOverlayInteractive).not.toHaveBeenCalled()
    expect(floatingBallManager.setOverlayInteractionActive).not.toHaveBeenCalled()
    expect(floatingBallManager.showContextMenu).not.toHaveBeenCalled()

    // The owning unified game-surface overlay sender keeps working.
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX)!(gameSurfaceOverlayEvent, 3)
    expect(bookmarkManager.activateBookmarkByIndex).toHaveBeenCalledWith(3, 'default')
    ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION)!(gameSurfaceOverlayEvent, 4)
    expect(bookmarkManager.openBookmarkInCompanion).toHaveBeenCalledWith(4, 'default')
    ipcOnListeners.get(IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION)!(
      gameSurfaceOverlayEvent,
      'ball-1',
      { x: 5, y: 6 },
    )
    expect(floatingBallManager.commitPosition).toHaveBeenCalledWith(
      'ball-1',
      { x: 5, y: 6 },
      'default',
    )
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT)!(gameSurfaceOverlayEvent),
    ).toEqual({ visible: true })

    // BOOKMARK_GET_STATE intentionally keeps serving both shell and overlay senders.
    expect(ipcHandlers.get(IPC_CHANNELS.BOOKMARK_GET_STATE)!(shellEvent)).toEqual({
      items: [],
      config: {},
    })

    bridge.dispose()
  })

  it('restricts floating-ball save/navigate to the shell and gameSurfaceOverlay', () => {
    const {
      bridge,
      shellEvent,
      gameEvent,
      handleOverlayEvent,
      topToastOverlayEvent,
      unknownEvent,
      gameSurfaceOverlayEvent,
      floatingBallManager,
    } = setupBridge()

    for (const badEvent of [gameEvent, handleOverlayEvent, topToastOverlayEvent]) {
      expect(() =>
        ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL)!(badEvent, 'ball-1'),
      ).toThrow('Unauthorized IPC sender')
      expect(() =>
        ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(badEvent, 'ball-1'),
      ).toThrow('Unauthorized IPC sender')
    }
    expect(floatingBallManager.saveCurrentUrl).not.toHaveBeenCalled()
    expect(floatingBallManager.navigateSaved).not.toHaveBeenCalled()

    // Unknown senders own no runtime at all; the existing fallbacks stay unchanged.
    expect(() =>
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL)!(unknownEvent, 'ball-1'),
    ).toThrow('No active profile runtime')
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(unknownEvent, 'ball-1'),
    ).toEqual({ ok: false, navigated: false, reason: 'noRuntime' })

    // Shell surfaces and gameSurfaceOverlay itself keep working.
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL)!(shellEvent, 'ball-1'),
    ).toEqual({ ok: true })
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(shellEvent, 'ball-1'),
    ).toEqual({ ok: true, navigated: true })
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL)!(gameSurfaceOverlayEvent, 'ball-2'),
    ).toEqual({ ok: true })
    expect(
      ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED)!(gameSurfaceOverlayEvent, 'ball-2'),
    ).toEqual({ ok: true, navigated: true })
    expect(floatingBallManager.saveCurrentUrl).toHaveBeenCalledWith('ball-1', 'default')
    expect(floatingBallManager.navigateSaved).toHaveBeenCalledWith('ball-1', 'default')

    // Toolbar floating-ball popup menus are shell-only
    const toolbarCtxHandler = ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_CONTEXT_MENU)!
    const toolbarOverflowHandler = ipcHandlers.get(
      IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_OVERFLOW_MENU,
    )!
    for (const badEvent of [
      gameEvent,
      handleOverlayEvent,
      topToastOverlayEvent,
      gameSurfaceOverlayEvent,
      unknownEvent,
    ]) {
      expect(() => toolbarCtxHandler(badEvent, 'ball-1', 80)).toThrow('Unauthorized IPC sender')
      expect(() => toolbarOverflowHandler(badEvent, ['ball-2'], 120)).toThrow(
        'Unauthorized IPC sender',
      )
    }
    toolbarCtxHandler(shellEvent, 'ball-1', 80)
    expect(floatingBallManager.showContextMenu).toHaveBeenCalledWith('ball-1', 'default', {
      anchorX: 80,
      fromToolbar: true,
    })
    toolbarOverflowHandler(shellEvent, ['ball-2'], 120)
    expect(floatingBallManager.showToolbarOverflowMenu).toHaveBeenCalledWith(['ball-2'], 'default', {
      anchorX: 120,
    })

    // FLOATING_BALL_SET_ICON_IMAGE is shell-only and validates payload bounds
    const setIconImageHandler = ipcHandlers.get(IPC_CHANNELS.FLOATING_BALL_SET_ICON_IMAGE)!
    const validBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    for (const badEvent of [
      gameEvent,
      handleOverlayEvent,
      topToastOverlayEvent,
      gameSurfaceOverlayEvent,
      unknownEvent,
    ]) {
      expect(() => setIconImageHandler(badEvent, 'ball-1', validBytes)).toThrow(
        'Unauthorized IPC sender',
      )
    }
    expect(floatingBallManager.setBallIconImage).not.toHaveBeenCalled()

    expect(setIconImageHandler(shellEvent, '', validBytes)).toMatchObject({
      ok: false,
      errorCode: 'notFound',
    })
    expect(setIconImageHandler(shellEvent, 'ball-1', new Uint8Array(0))).toMatchObject({
      ok: false,
      errorCode: 'invalidImage',
    })
    expect(setIconImageHandler(shellEvent, 'ball-1', new Uint8Array(512 * 1024 + 1))).toMatchObject(
      {
        ok: false,
        errorCode: 'tooLarge',
      },
    )
    expect(setIconImageHandler(shellEvent, 'ball-1', validBytes)).toEqual({
      ok: true,
      state: { balls: [] },
    })
    expect(floatingBallManager.setBallIconImage).toHaveBeenCalledWith('ball-1', validBytes)

    // Optional preserveAspect flag is sanitized and forwarded only when true
    expect(
      setIconImageHandler(shellEvent, 'ball-1', validBytes, { preserveAspect: true }),
    ).toEqual({
      ok: true,
      state: { balls: [] },
    })
    expect(floatingBallManager.setBallIconImage).toHaveBeenLastCalledWith('ball-1', validBytes, {
      preserveAspect: true,
    })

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

  it('guards top chrome tier setting, shell bookmark activation, and bookmark popup menu behind shell senders while keeping BOOKMARK_ACTIVATE_INDEX overlay-only', () => {
    const {
      bridge,
      runtime,
      bookmarkManager,
      shellEvent,
      gameEvent,
      gameSurfaceOverlayEvent,
      unknownEvent,
    } = setupBridge()

    const patchSettingsHandler = ipcHandlers.get(IPC_CHANNELS.APP_PATCH_SETTINGS)!
    const shellActivateHandler = ipcHandlers.get(IPC_CHANNELS.BOOKMARK_ACTIVATE_FROM_SHELL)!
    const reorderTopBarHandler = ipcHandlers.get(IPC_CHANNELS.BOOKMARK_REORDER_TOP_BAR)!
    const openBookmarkManagerHandler = ipcHandlers.get(IPC_CHANNELS.BOOKMARK_OPEN_MANAGER)!
    const popupBookmarkHandler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_BOOKMARK_MENU)!
    const overlayActivateListener = ipcOnListeners.get(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX)!

    for (const badEvent of [gameEvent, gameSurfaceOverlayEvent, unknownEvent]) {
      expect(() =>
        patchSettingsHandler(badEvent, { group: 'topBar', patch: { topChromeTier: 2 } }),
      ).toThrow('Unauthorized IPC sender')
      expect(() =>
        patchSettingsHandler(badEvent, {
          group: 'topBar',
          patch: { topChromeOrder: 'bookmarks-first' },
        }),
      ).toThrow('Unauthorized IPC sender')
      expect(() => shellActivateHandler(badEvent, 0)).toThrow('Unauthorized IPC sender')
      expect(() => reorderTopBarHandler(badEvent, 0, 1)).toThrow('Unauthorized IPC sender')
      expect(() => openBookmarkManagerHandler(badEvent, 'top-bar')).toThrow(
        'Unauthorized IPC sender',
      )
      expect(() => popupBookmarkHandler(badEvent, { mode: 'all' })).toThrow(
        'Unauthorized IPC sender',
      )
    }

    // Calling with the already-persisted tier (default 0) must still ask windowManager to settle any pending drag preview.
    expect(
      patchSettingsHandler(shellEvent, { group: 'topBar', patch: { topChromeTier: 0 } }),
    ).toMatchObject({ topChromeTier: 0 })
    expect(runtime.windowManager.setTopChromeTier).toHaveBeenCalledWith(0, { animate: true })
    expect(
      patchSettingsHandler(shellEvent, { group: 'topBar', patch: { topChromeTier: 2 } }),
    ).toMatchObject({ topChromeTier: 2 })
    expect(
      patchSettingsHandler(shellEvent, {
        group: 'topBar',
        patch: { topChromeOrder: 'bookmarks-first' },
      }),
    ).toMatchObject({
      topChromeOrder: 'bookmarks-first',
    })
    expect(shellActivateHandler(shellEvent, 2)).toEqual({ ok: true })
    expect(bookmarkManager.activateBookmarkByIndex).toHaveBeenCalledWith(2, 'default')
    reorderTopBarHandler(shellEvent, 3, 0)
    expect(bookmarkManager.reorderTopBarBookmark).toHaveBeenCalledWith(3, 0)

    openBookmarkManagerHandler(shellEvent, 'top-bar')
    expect(runtime.windowManager.openBookmarkManager).toHaveBeenLastCalledWith('top-bar')
    openBookmarkManagerHandler(shellEvent, 2)
    expect(runtime.windowManager.openBookmarkManager).toHaveBeenLastCalledWith(2)
    openBookmarkManagerHandler(shellEvent, -1)
    expect(runtime.windowManager.openBookmarkManager).toHaveBeenLastCalledWith(undefined)

    popupBookmarkHandler(shellEvent, { mode: 'all', anchorX: 120 })
    expect(runtime.windowManager.popupToolbarMenu).toHaveBeenCalledWith(
      expect.any(Array),
      120,
      34,
      null,
    )

    // Prewarm channel must ignore non-shell senders and accept shell sender.
    const prewarmListener = ipcOnListeners.get(IPC_CHANNELS.TOOLBAR_PREWARM_BOOKMARK_OVERFLOW)!
    const prewarmSpy = vi.spyOn(bridge.getBookmarkOverflowMenu(), 'prewarm').mockImplementation(() => {})
    for (const badEvent of [gameEvent, gameSurfaceOverlayEvent, unknownEvent]) {
      prewarmListener(badEvent)
    }
    expect(prewarmSpy).not.toHaveBeenCalled()
    prewarmListener(shellEvent)
    expect(prewarmSpy).toHaveBeenCalledTimes(1)

    // Overflow sync channel must ignore non-shell senders and forward sanitized indices for shell sender.
    const syncOverflowListener = ipcOnListeners.get(IPC_CHANNELS.TOOLBAR_SYNC_BOOKMARK_OVERFLOW)!
    const syncOverflowSpy = vi
      .spyOn(bridge.getBookmarkOverflowMenu(), 'syncOverflowIndices')
      .mockImplementation(() => {})
    for (const badEvent of [gameEvent, gameSurfaceOverlayEvent, unknownEvent]) {
      syncOverflowListener(badEvent, [1, 2])
    }
    expect(syncOverflowSpy).not.toHaveBeenCalled()
    syncOverflowListener(shellEvent, [2, -1, 2, 5])
    expect(syncOverflowSpy).toHaveBeenCalledWith(null, [2, 5])

    // Overlay-only channel must ignore shell senders and accept owning gameSurfaceOverlayWc.
    bookmarkManager.activateBookmarkByIndex.mockClear()
    overlayActivateListener(shellEvent, 1)
    expect(bookmarkManager.activateBookmarkByIndex).not.toHaveBeenCalled()
    overlayActivateListener(gameSurfaceOverlayEvent, 1)
    expect(bookmarkManager.activateBookmarkByIndex).toHaveBeenCalledWith(1, 'default')

    bridge.dispose()
  })

  it('guards all CUSTOM_EXTENSIONS_* IPC channels behind shell senders', async () => {
    const {
      bridge,
      runtime,
      shellEvent,
      inlineToolPanelEvent,
      gameEvent,
      companionEvent,
      gameSurfaceOverlayEvent,
      topToastOverlayEvent,
      handleOverlayEvent,
      unknownEvent,
    } = setupBridge()

    const unauthorizedSenders = [
      gameEvent,
      companionEvent,
      gameSurfaceOverlayEvent,
      topToastOverlayEvent,
      handleOverlayEvent,
      unknownEvent,
    ]

    const syncChannels: Array<[string, unknown[]]> = [
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_GET_STATUS, []],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_TRIGGER_ACTION, ['ext-1']],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_OPEN_VIEW, ['ext-1', 'popup']],
    ]
    const asyncChannels: Array<[string, unknown[]]> = [
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED, [true, true]],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_IMPORT_DIR, []],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_ENABLED, ['ext-1', true]],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD, ['ext-1']],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL, []],
      [IPC_CHANNELS.CUSTOM_EXTENSIONS_REMOVE, ['ext-1']],
    ]

    for (const badEvent of unauthorizedSenders) {
      for (const [ch, args] of syncChannels) {
        const handler = ipcHandlers.get(ch)!
        expect(handler, `missing sync handler for ${ch}`).toBeTypeOf('function')
        expect(() => handler(badEvent, ...args)).toThrow('Unauthorized IPC sender')
      }
      for (const [ch, args] of asyncChannels) {
        const handler = ipcHandlers.get(ch)!
        expect(handler, `missing async handler for ${ch}`).toBeTypeOf('function')
        await expect(handler(badEvent, ...args)).rejects.toThrow('Unauthorized IPC sender')
      }
    }

    expect(runtime.customExtensionHost.setMasterEnabled).not.toHaveBeenCalled()
    expect(runtime.customExtensionHost.removeExtension).not.toHaveBeenCalled()
    expect(runtime.customExtensionHost.triggerAction).not.toHaveBeenCalled()
    expect(runtime.customExtensionHost.openView).not.toHaveBeenCalled()

    // Shell and inline tool panel senders are authorized across all 9 channels.
    for (const goodEvent of [shellEvent, inlineToolPanelEvent]) {
      expect(ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_GET_STATUS)!(goodEvent)).toMatchObject({
        masterEnabled: true,
      })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED)!(goodEvent, true, true),
      ).resolves.toMatchObject({ ok: true })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_IMPORT_DIR)!(goodEvent),
      ).resolves.toMatchObject({ ok: false, canceled: true })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_ENABLED)!(goodEvent, 'ext-1', false),
      ).resolves.toMatchObject({ ok: true })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD)!(goodEvent, 'ext-1'),
      ).resolves.toMatchObject({ ok: true })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL)!(goodEvent),
      ).resolves.toMatchObject({ ok: true })
      await expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_REMOVE)!(goodEvent, 'ext-1'),
      ).resolves.toMatchObject({ ok: true })
      expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_TRIGGER_ACTION)!(goodEvent, 'ext-1'),
      ).toMatchObject({ ok: true })
      expect(
        ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_OPEN_VIEW)!(goodEvent, 'ext-1', 'sidePanel'),
      ).toMatchObject({ ok: true })
    }

    expect(runtime.customExtensionHost.setMasterEnabled).toHaveBeenCalledWith(true, 1, {
      riskAcknowledged: true,
    })
    expect(runtime.customExtensionHost.setExtensionEnabled).toHaveBeenCalledWith('ext-1', false, 1)
    expect(runtime.customExtensionHost.openView).toHaveBeenCalledWith('ext-1', 'sidePanel')

    bridge.dispose()
  })

  it('forwards { preserveTopBar: "auto" } on BOOKMARK_IMPORT_JSON for authorized shell senders', async () => {
    const { bridge, shellEvent, bookmarkManager } = setupBridge()
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-ipc-bm-import-'))
    const filePath = path.join(tmpDir, 'GBF-Bookmark-Config.json')
    const jsonPayload = JSON.stringify({ data: [], config: {} })
    fs.writeFileSync(filePath, jsonPayload, 'utf8')

    try {
      vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
        canceled: false,
        filePaths: [filePath],
      } as never)

      const res = await ipcHandlers.get(IPC_CHANNELS.BOOKMARK_IMPORT_JSON)!(shellEvent)
      expect(res).toEqual({ canceled: false, result: { ok: true } })
      expect(bookmarkManager.importFromJsonText).toHaveBeenCalledWith(jsonPayload, {
        preserveTopBar: 'auto',
      })
    } finally {
      bridge.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('triggers and dismisses the low-opacity restore shortcut toast on shell APP_SET_WINDOW_OPACITY changes', () => {
    const { bridge, inlineToolPanelEvent, runtime } = setupBridge()
    let activeToastId: string | null = null
    const notifyToolbarToast = vi.fn((_payload: unknown, options?: { id?: string }) => {
      activeToastId = options?.id ?? null
      return true
    })
    const dismissToolbarToast = vi.fn((id: string) => {
      if (activeToastId === id) {
        activeToastId = null
        return true
      }
      return false
    })
    Object.assign(runtime, {
      notifyToolbarToast,
      dismissToolbarToast,
      isToolbarToastActive: (id: string) => activeToastId === id,
    })

    const patchSettingsHandler = ipcHandlers.get(IPC_CHANNELS.APP_PATCH_SETTINGS)!
    const setOpacity = (opacity: number) =>
      patchSettingsHandler(inlineToolPanelEvent, {
        group: 'window',
        patch: { windowOpacity: opacity },
      })
    const setOnlyWhenUnfocused = (enabled: boolean) =>
      patchSettingsHandler(inlineToolPanelEvent, {
        group: 'window',
        patch: { windowOpacityOnlyWhenUnfocused: enabled },
      })
    // 30% is not below 30% -> no reminder
    setOpacity(0.3)
    expect(notifyToolbarToast).not.toHaveBeenCalled()

    // 25% crosses below 30% -> shows readable restore shortcut hint
    setOpacity(0.25)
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

    // Enabling only-when-unfocused while dimmed dismisses the active hint
    setOnlyWhenUnfocused(true)
    expect(dismissToolbarToast).toHaveBeenCalledWith(LOW_WINDOW_OPACITY_TOAST_ID)

    // Disabling only-when-unfocused while still at 25% re-shows the hint
    setOnlyWhenUnfocused(false)
    expect(notifyToolbarToast).toHaveBeenCalledTimes(2)

    // Returning to 30% dismisses the active hint
    setOpacity(0.3)
    expect(dismissToolbarToast).toHaveBeenCalledTimes(2)

    bridge.dispose()
  })

  it('gates TOP_TOAST_* interactive IPC strictly to topToastOverlay and blocks it from shell IPCs', () => {
    const {
      bridge,
      shellEvent,
      inlineToolPanelEvent,
      gameEvent,
      companionEvent,
      handleOverlayEvent,
      topToastOverlayEvent,
      unknownEvent,
      setTopToastInteractive,
      setTopToastHover,
      handleTopToastAction,
    } = setupBridge()

    // topToastOverlay must never pass privileged shell sender authorization
    expect(() =>
      ipcHandlers.get(IPC_CHANNELS.APP_PATCH_SETTINGS)!(topToastOverlayEvent, {
        group: 'window',
        patch: { windowOpacity: 1 },
      }),
    ).toThrow('Unauthorized IPC sender')

    const setInteractive = ipcOnListeners.get(IPC_CHANNELS.TOP_TOAST_SET_INTERACTIVE)!
    const setHover = ipcOnListeners.get(IPC_CHANNELS.TOP_TOAST_SET_HOVER)!
    const triggerAction = ipcOnListeners.get(IPC_CHANNELS.TOP_TOAST_ACTION)!

    for (const unauthorized of [
      shellEvent,
      inlineToolPanelEvent,
      gameEvent,
      companionEvent,
      handleOverlayEvent,
      unknownEvent,
    ]) {
      setInteractive(unauthorized, true)
      setHover(unauthorized, true)
      triggerAction(unauthorized, LOW_WINDOW_OPACITY_RESTORE_ACTION_ID)
    }
    expect(setTopToastInteractive).not.toHaveBeenCalled()
    expect(setTopToastHover).not.toHaveBeenCalled()
    expect(handleTopToastAction).not.toHaveBeenCalled()

    setInteractive(topToastOverlayEvent, true)
    setHover(topToastOverlayEvent, true)
    triggerAction(topToastOverlayEvent, LOW_WINDOW_OPACITY_RESTORE_ACTION_ID)
    expect(setTopToastInteractive).toHaveBeenCalledWith(true)
    expect(setTopToastHover).toHaveBeenCalledWith(true)
    expect(handleTopToastAction).toHaveBeenCalledWith(LOW_WINDOW_OPACITY_RESTORE_ACTION_ID)

    bridge.dispose()
  })

  it('maintains an exhaustive IPC_CHANNEL_SENDER_POLICY aligned with shell/game/overlay boundaries', async () => {
    const allChannels = Object.values(IPC_CHANNELS)
    const policyKeys = Object.keys(IPC_CHANNEL_SENDER_POLICY)
    expect(policyKeys).toHaveLength(allChannels.length)
    for (const ch of allChannels) {
      expect(IPC_CHANNEL_SENDER_POLICY[ch]).toBeDefined()
    }

    // AGENTS.md protected game & overlay channels must never be marked shell-only.
    const nonShellChannels = [
      IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL,
      IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED,
      IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT,
      IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION,
      IPC_CHANNELS.FLOATING_BALL_SET_INTERACTIVE,
      IPC_CHANNELS.FLOATING_BALL_CONTEXT_MENU,
      IPC_CHANNELS.BOOKMARK_GET_STATE,
      IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX,
      IPC_CHANNELS.GAME_METRICS_CHANGED,
      IPC_CHANNELS.GESTURE_POINTER_EVENT,
      IPC_CHANNELS.BOOKMARK_MOUSE_INPUT,
      IPC_CHANNELS.GAME_RAID_ID_INPUT_CLICKED,
      IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED,
    ] as const
    for (const ch of nonShellChannels) {
      expect(IPC_CHANNEL_SENDER_POLICY[ch]).not.toBe('shell')
    }

    const { bridge, gameEvent, unknownEvent } = setupBridge()

    // Every channel declared as 'shell' policy must be registered on ipcMain.
    const shellPolicyChannels = allChannels.filter(
      (ch) => IPC_CHANNEL_SENDER_POLICY[ch] === 'shell',
    )
    expect(shellPolicyChannels.length).toBeGreaterThan(50)
    for (const ch of shellPolicyChannels) {
      expect(
        ipcHandlers.has(ch) || ipcOnListeners.has(ch),
        `shell-policy channel "${ch}" must have a registered ipcMain handler`,
      ).toBe(true)
    }

    // Representative shell-policy handlers must reject non-shell callers.
    const throwingShellChannels = [
      IPC_CHANNELS.APP_PATCH_SETTINGS,
      IPC_CHANNELS.APP_COMPLETE_ONBOARDING,
      IPC_CHANNELS.APP_UPDATE_BOSS_KEY,
      IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY,
      IPC_CHANNELS.BOOKMARK_SET_LIST,
      IPC_CHANNELS.GESTURE_UPDATE_CONFIG,
      IPC_CHANNELS.UPDATE_CHECK,
    ] as const
    for (const ch of throwingShellChannels) {
      expect(IPC_CHANNEL_SENDER_POLICY[ch]).toBe('shell')
      const handler = ipcHandlers.get(ch)!
      await expect(async () => handler(unknownEvent, true)).rejects.toThrow('Unauthorized IPC sender')
      await expect(async () => handler(gameEvent, true)).rejects.toThrow('Unauthorized IPC sender')
    }

    bridge.dispose()
  })

  it('notifies reload needed on Tarou select/enable/reload only when Tarou loaded cleanly', async () => {
    const { bridge, runtime, shellEvent } = setupBridge()

    const reloadHandler = ipcHandlers.get(IPC_CHANNELS.TAROU_RELOAD)!
    const enableHandler = ipcHandlers.get(IPC_CHANNELS.TAROU_SET_ENABLED)!
    const selectHandler = ipcHandlers.get(IPC_CHANNELS.TAROU_SELECT_DIR)!

    // Failed / unloaded states must not emit a reload prompt.
    await reloadHandler(shellEvent)
    await enableHandler(shellEvent, false)
    expect(runtime.notifyTarouReloadNeeded).not.toHaveBeenCalled()

    // Successful reload prompts reload once.
    runtime.tarouHost.reload.mockResolvedValueOnce({
      enabled: true,
      loaded: true,
      sidePanelUrl: 'chrome-extension://tarou/panel.html',
      error: null,
    })
    await reloadHandler(shellEvent)
    expect(runtime.notifyTarouReloadNeeded).toHaveBeenCalledTimes(1)

    // Successful enable prompts reload.
    runtime.tarouHost.setEnabled.mockResolvedValueOnce({
      enabled: true,
      loaded: true,
      sidePanelUrl: 'chrome-extension://tarou/panel.html',
      error: null,
    })
    await enableHandler(shellEvent, true)
    expect(runtime.notifyTarouReloadNeeded).toHaveBeenCalledTimes(2)

    // Selecting an invalid folder while previously loaded returns loaded=true with error!=null -> no prompt.
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: false,
      filePaths: ['D:\\InvalidDir'],
    })
    runtime.tarouHost.setSourceDir.mockResolvedValueOnce({
      enabled: true,
      loaded: true,
      sidePanelUrl: 'chrome-extension://tarou/panel.html',
      error: 'Invalid dir',
    })
    await selectHandler(shellEvent)
    expect(runtime.notifyTarouReloadNeeded).toHaveBeenCalledTimes(2)

    // Selecting a valid folder that loads cleanly prompts reload.
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: false,
      filePaths: ['D:\\Chrome-Extension-Tarou'],
    })
    runtime.tarouHost.setSourceDir.mockResolvedValueOnce({
      enabled: true,
      loaded: true,
      sidePanelUrl: 'chrome-extension://tarou/panel.html',
      error: null,
    })
    await selectHandler(shellEvent)
    expect(runtime.notifyTarouReloadNeeded).toHaveBeenCalledTimes(3)

    bridge.dispose()
  })

  it('authorizes ENGINE_CHECK_CACHE_DIR_ACCESS and performs read-only permission checks', async () => {
    const { bridge, shellEvent, unknownEvent, gameEvent } = setupBridge()
    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CHECK_CACHE_DIR_ACCESS)!
    expect(handler).toBeTypeOf('function')

    await expect(async () => handler(unknownEvent)).rejects.toThrow('Unauthorized IPC sender')
    await expect(async () => handler(gameEvent)).rejects.toThrow('Unauthorized IPC sender')

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-cache-access-'))
    try {
      const okRes = (await handler(shellEvent, tmpDir)) as {
        exists: boolean
        readable: boolean
        writable: boolean
      }
      expect(okRes.exists).toBe(true)
      expect(okRes.readable).toBe(true)
      expect(okRes.writable).toBe(true)

      const missingRes = (await handler(shellEvent, path.join(tmpDir, 'nonexistent-dir'))) as {
        exists: boolean
        readable: boolean
        writable: boolean
      }
      expect(missingRes.exists).toBe(false)
      expect(missingRes.readable).toBe(false)
      expect(missingRes.writable).toBe(false)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    bridge.dispose()
  })

  it('synchronously applies dockSide on PROFILE_CREATE for authorized shell senders while rejecting non-shell senders', () => {
    const { bridge, runtime, profileManager, coordinator, shellEvent, gameEvent, unknownEvent } =
      setupBridge()
    const handler = ipcHandlers.get(IPC_CHANNELS.PROFILE_CREATE)!

    const nextDockState: DockState = {
      ...DEFAULT_DOCK_STATE,
      placements: {
        'profile:profile_dock1': {
          windowKey: 'profile:profile_dock1',
          kind: 'profileWindow',
          dockSide: 'right',
        },
      },
    }
    profileManager.createProfile.mockReturnValue({
      ok: true,
      profile: {
        id: 'profile_dock1',
        name: 'Steam Alt',
        partition: 'persist:gbf-profile-profile_dock1',
        color: '#fbbf24',
        gameEntry: 'steam',
        isDefault: false,
        isRunning: false,
        createdAt: 1,
      },
      profiles: [],
    })
    coordinator.setProfileDockMode.mockReturnValue(nextDockState)

    // Non-shell senders remain blocked before touching profileManager or coordinator
    for (const badEvent of [gameEvent, unknownEvent]) {
      expect(handler(badEvent, { name: 'Bad', dockSide: 'right' })).toMatchObject({ ok: false })
    }
    expect(profileManager.createProfile).not.toHaveBeenCalled()
    expect(coordinator.setProfileDockMode).not.toHaveBeenCalled()

    // Authorized shell sender with dockSide applies dock preference synchronously and returns dockState
    const res = handler(shellEvent, {
      name: 'Steam Alt',
      color: '#fbbf24',
      gameEntry: 'steam',
      dockSide: 'right',
    })
    expect(coordinator.setProfileDockMode).toHaveBeenCalledWith(
      { profileId: 'profile_dock1', dockSide: 'right' },
      runtime,
    )
    expect(res).toMatchObject({
      ok: true,
      profile: { id: 'profile_dock1', name: 'Steam Alt' },
      dockState: nextDockState,
    })

    // Without dockSide, coordinator.setProfileDockMode is not invoked
    coordinator.setProfileDockMode.mockClear()
    const resNoDock = handler(shellEvent, { name: 'Plain Alt' })
    expect(coordinator.setProfileDockMode).not.toHaveBeenCalled()
    expect(resNoDock).not.toHaveProperty('dockState')

    bridge.dispose()
  })

  it('surfaces overflowed toolbar items at the top of More menu without duplicating native entries and includes customize entry', async () => {
    const { bridge, runtime, shellEvent } = setupBridge()
    const popupMore = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)!

    await popupMore(shellEvent, 120, {
      overflowIds: ['home', 'companion', 'mute', 'profile'],
      floatingBallsOverflowed: true,
    })

    const template = runtime.windowManager.popupToolbarMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string
      submenu?: unknown[]
    }>
    const labels = template.map((item) => item.label).filter(Boolean)

    // Overflowed non-native items appear at top
    expect(labels[0]).toBe(translate('zh', 'toolbar.home'))
    expect(labels[1]).toBe(translate('zh', 'toolbar.companion'))
    expect(labels).toContain(translate('zh', 'tabs.floatingBall'))
    // Mute is NOT duplicated (appears exactly once in its canonical menu slot)
    expect(labels.filter((l) => l === translate('zh', 'menus.toolbar.mute'))).toHaveLength(1)
    // Customize top toolbar entry appears at the bottom
    expect(labels.at(-1)).toBe(translate('zh', 'menus.toolbar.customizeTopToolbar'))

    // Even on wide windows (>= 520px), hiding `profile` from the top toolbar still surfaces Current Account in More menu
    ;(runtime as unknown as { getMainWindow: () => { isDestroyed: () => boolean; getContentSize: () => [number, number] } }).getMainWindow = vi.fn(() => ({
      isDestroyed: () => false,
      getContentSize: () => [900, 700] as [number, number],
    }))
    await ipcHandlers.get(IPC_CHANNELS.APP_PATCH_SETTINGS)!(shellEvent, {
      group: 'topBar',
      patch: {
        topToolbar: {
          version: 1,
          items: [
            { id: 'profile', zone: 'right', visibility: 'hidden' },
            { id: 'reload', zone: 'left', visibility: 'hidden' },
          ],
        },
      },
    })
    // Confirm wide window with hidden profile & reload gets both account submenu and 1-click Reload fallback (without duplicating)
    await popupMore(shellEvent, 120, { overflowIds: ['reload'] })
    const wideTemplate = runtime.windowManager.popupToolbarMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string
    }>
    expect(
      wideTemplate.some((item) => item.label?.startsWith('当前账号：')),
    ).toBe(true)
    expect(
      wideTemplate.filter((item) => item.label === translate('zh', 'toolbar.reload')),
    ).toHaveLength(1)

    // Also surfaces Reload when hidden even without overflowIds
    await popupMore(shellEvent, 120)
    const wideNoOverflowTemplate = runtime.windowManager.popupToolbarMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string
    }>
    expect(
      wideNoOverflowTemplate.filter((item) => item.label === translate('zh', 'toolbar.reload')),
    ).toHaveLength(1)

    bridge.dispose()
  })

  it('authorizes ENGINE_RECONNECT_AND_REPIN only for shell senders and rejects game/unknown senders', async () => {
    const { bridge, shellEvent, inlineToolPanelEvent, gameEvent, unknownEvent } = setupBridge()
    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_RECONNECT_AND_REPIN)!
    expect(handler).toBeDefined()
    expect(IPC_CHANNEL_SENDER_POLICY[IPC_CHANNELS.ENGINE_RECONNECT_AND_REPIN]).toBe('shell')

    const gameRes = (await handler(gameEvent)) as { ok: boolean; error: string | null }
    expect(gameRes.ok).toBe(false)
    expect(gameRes.error).toBe('Unauthorized IPC sender')

    const unknownRes = (await handler(unknownEvent)) as { ok: boolean; error: string | null }
    expect(unknownRes.ok).toBe(false)
    expect(unknownRes.error).toBe('Unauthorized IPC sender')

    const shellRes = (await handler(shellEvent)) as { ok: boolean; error: string | null }
    expect(shellRes.error).not.toBe('Unauthorized IPC sender')

    const panelRes = (await handler(inlineToolPanelEvent)) as { ok: boolean; error: string | null }
    expect(panelRes.error).not.toBe('Unauthorized IPC sender')

    bridge.dispose()
  })

  it('authorizes APP_GET_GPU_STATUS only for shell senders, forwards sanitized options, and provides safe fallback', async () => {
    // 1. Default fallback when getGpuStatus dependency is omitted
    const fallbackSetup = setupBridge()
    const fallbackHandler = ipcHandlers.get(IPC_CHANNELS.APP_GET_GPU_STATUS)!
    expect(fallbackHandler).toBeDefined()
    expect(IPC_CHANNEL_SENDER_POLICY[IPC_CHANNELS.APP_GET_GPU_STATUS]).toBe('shell')

    await expect(fallbackHandler(fallbackSetup.gameEvent)).rejects.toThrow('Unauthorized IPC sender')
    await expect(fallbackHandler(fallbackSetup.unknownEvent)).rejects.toThrow('Unauthorized IPC sender')

    const fallbackSnap = (await fallbackHandler(fallbackSetup.shellEvent)) as {
      infoLevel: string
      featureStatusReady: boolean
      gpuInfoUnavailable: boolean
      gpuProcessCrashCount: number
      acknowledgedCrashCount: number
      sampledAt: number
    }
    expect(fallbackSnap.infoLevel).toBe('unavailable')
    expect(fallbackSnap.featureStatusReady).toBe(false)
    expect(fallbackSnap.gpuInfoUnavailable).toBe(true)
    expect(fallbackSnap.gpuProcessCrashCount).toBe(0)
    expect(fallbackSnap.acknowledgedCrashCount).toBe(0)
    expect(typeof fallbackSnap.sampledAt).toBe('number')
    fallbackSetup.bridge.dispose()

    // 2. Injected getGpuStatus dependency: rejects unauthorized callers and sanitizes options
    const getGpuStatus = vi.fn(
      async (options?: { force?: boolean; maxAgeMs?: number; acknowledgeCrashCount?: number }) => ({
        infoLevel: 'complete' as const,
        featureStatusReady: true,
        featureStatus: { gpu_compositing: 'enabled' },
        glRenderer: 'ANGLE (NVIDIA, RTX 4060 Ti Direct3D11, D3D11)',
        glImplementationParts: '(gl=egl-angle,angle=d3d11)',
        devices: null,
        gpuInfoUnavailable: false,
        gpuProcessCrashCount: 0,
        acknowledgedCrashCount: options?.acknowledgeCrashCount ?? 0,
        sampledAt: options?.force ? 200 : 100,
      }),
    )
    const injected = setupBridge({ getGpuStatus })
    const handler = ipcHandlers.get(IPC_CHANNELS.APP_GET_GPU_STATUS)!

    await expect(handler(injected.gameEvent, { force: true })).rejects.toThrow('Unauthorized IPC sender')
    await expect(handler(injected.unknownEvent, { force: true })).rejects.toThrow('Unauthorized IPC sender')
    expect(getGpuStatus).not.toHaveBeenCalled()

    const forcedSnap = (await handler(injected.shellEvent, {
      force: true,
      maxAgeMs: 999_999,
      acknowledgeCrashCount: 5_000_000,
      extra: 'drop',
    })) as { sampledAt: number }
    expect(forcedSnap.sampledAt).toBe(200)
    expect(getGpuStatus).toHaveBeenLastCalledWith({
      force: true,
      maxAgeMs: 60_000,
      acknowledgeCrashCount: 1_000_000,
    })

    await handler(injected.shellEvent, { maxAgeMs: 5000, acknowledgeCrashCount: 2.9 })
    expect(getGpuStatus).toHaveBeenLastCalledWith({ maxAgeMs: 5000, acknowledgeCrashCount: 2 })

    await handler(injected.shellEvent, { maxAgeMs: -10, acknowledgeCrashCount: 0 })
    expect(getGpuStatus).toHaveBeenLastCalledWith({})

    const panelSnap = (await handler(injected.inlineToolPanelEvent, 'invalid-non-object')) as {
      sampledAt: number
    }
    expect(panelSnap.sampledAt).toBe(100)
    expect(getGpuStatus).toHaveBeenLastCalledWith(undefined)

    injected.bridge.dispose()
  })

  it('guards all FEEDBACK_* channels with isShellSender and restricts reveal to the last exported file', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-feedback-ipc-'))
    const exportedFile = path.join(tmpDir, 'gbf-debug-test.json')
    fs.writeFileSync(exportedFile, '{"ok":true}\n', 'utf8')

    const exportDiagnosticsReport = vi.fn(async () => ({
      ok: true,
      canceled: false,
      path: exportedFile,
    }))
    const getFeedbackEnvironment = vi.fn(
      (_senderWindow: unknown, _senderRuntime: unknown) => ({
        appVersion: '1.10.0',
      distribution: 'win-portable',
      platform: 'win32',
      arch: 'x64',
      osRelease: '10.0.26100',
      osVersion: '10.0.26100',
      displayScaleFactor: 1.5,
      electronVersion: '45.8.3',
      chromiumVersion: '156.0.0.0',
      gameEntry: 'web',
      engineMode: 'spawned',
      managedProxyMode: 'system',
      tarouLoaded: true,
      recentCrashCount: 0,
      debugModeEnabled: false,
    }))
    const setup = setupBridge({
      exportDiagnosticsReport,
      getFeedbackEnvironment,
    })

    try {
      // APP_GET_META exposes feedback contact metadata
      const meta = ipcHandlers.get(IPC_CHANNELS.APP_GET_META)!(setup.shellEvent) as {
        feedbackEmail?: string
        qqGroupNumber?: string
        ngaThreadUrl?: string
      }
      expect(meta.feedbackEmail).toBe(APP_FEEDBACK_EMAIL)
      expect(meta.qqGroupNumber).toBe(APP_QQ_GROUP_NUMBER)
      expect(meta.ngaThreadUrl).toBe(APP_NGA_THREAD_URL)

      // Every FEEDBACK_* channel rejects game, overlay, and unknown senders
      const feedbackChannels = [
        IPC_CHANNELS.FEEDBACK_OPEN_TARGET,
        IPC_CHANNELS.FEEDBACK_COPY_ENV_SUMMARY,
        IPC_CHANNELS.FEEDBACK_COPY_CONTACT,
        IPC_CHANNELS.FEEDBACK_EXPORT_DIAGNOSTICS,
        IPC_CHANNELS.FEEDBACK_REVEAL_DIAGNOSTICS_FILE,
      ] as const
      for (const channel of feedbackChannels) {
        const handler = ipcHandlers.get(channel)!
        expect(await handler(setup.gameEvent, 'email')).toMatchObject({ ok: false })
        expect(await handler(setup.gameSurfaceOverlayEvent, 'email')).toMatchObject({ ok: false })
        expect(await handler(setup.unknownEvent, 'email')).toMatchObject({ ok: false })
      }
      expect(shell.openExternal).not.toHaveBeenCalled()
      expect(shell.showItemInFolder).not.toHaveBeenCalled()
      expect(exportDiagnosticsReport).not.toHaveBeenCalled()

      // Shell & inline tool panel can open allow-listed feedback targets and reject invalid targets
      const openTarget = ipcHandlers.get(IPC_CHANNELS.FEEDBACK_OPEN_TARGET)!
      expect(await openTarget(setup.shellEvent, 'arbitrary')).toMatchObject({ ok: false })
      expect(shell.openExternal).not.toHaveBeenCalled()

      expect(await openTarget(setup.shellEvent, 'github-bug')).toEqual({ ok: true })
      expect(getFeedbackEnvironment).toHaveBeenCalledTimes(1)
      expect(getFeedbackEnvironment.mock.calls[0]?.[1]).toBeTruthy()
      const bugUrl = vi.mocked(shell.openExternal).mock.calls[0]?.[0] ?? ''
      expect(bugUrl.startsWith(`${APP_REPO_URL}/issues/new?`)).toBe(true)
      expect(new URL(bugUrl).searchParams.get('template')).toBe('bug_report.yml')

      expect(await openTarget(setup.inlineToolPanelEvent, 'github-feature')).toEqual({ ok: true })
      // Feature request only needs process.platform and must not invoke full feedback env sampling
      expect(getFeedbackEnvironment).toHaveBeenCalledTimes(1)
      const featureUrl = vi.mocked(shell.openExternal).mock.calls[1]?.[0] ?? ''
      expect(new URL(featureUrl).searchParams.get('template')).toBe('feature_request.yml')

      expect(await openTarget(setup.shellEvent, 'email')).toEqual({ ok: true })
      expect(getFeedbackEnvironment).toHaveBeenCalledTimes(2)
      const mailtoUrl = vi.mocked(shell.openExternal).mock.calls[2]?.[0] ?? ''
      expect(mailtoUrl.startsWith(`mailto:${APP_FEEDBACK_EMAIL}?subject=`)).toBe(true)

      expect(await openTarget(setup.shellEvent, 'nga-thread')).toEqual({ ok: true })
      expect(getFeedbackEnvironment).toHaveBeenCalledTimes(2)
      expect(vi.mocked(shell.openExternal).mock.calls[3]?.[0]).toBe(APP_NGA_THREAD_URL)

      // Copy summary and allow-listed contacts
      const copySummary = ipcHandlers.get(IPC_CHANNELS.FEEDBACK_COPY_ENV_SUMMARY)!
      const summaryRes = (await copySummary(setup.shellEvent)) as { ok: boolean; text?: string }
      expect(summaryRes.ok).toBe(true)
      expect(summaryRes.text).toContain('v1.10.0')
      expect(clipboard.writeText).toHaveBeenCalledWith(summaryRes.text)

      const copyContact = ipcHandlers.get(IPC_CHANNELS.FEEDBACK_COPY_CONTACT)!
      expect(await copyContact(setup.shellEvent, 'email')).toEqual({
        ok: true,
        text: APP_FEEDBACK_EMAIL,
      })
      expect(await copyContact(setup.shellEvent, 'qq-group')).toEqual({
        ok: true,
        text: APP_QQ_GROUP_NUMBER,
      })
      expect(await copyContact(setup.shellEvent, 'nga-thread')).toEqual({
        ok: true,
        text: APP_NGA_THREAD_URL,
      })
      expect(await copyContact(setup.shellEvent, 'arbitrary')).toMatchObject({ ok: false })

      // Reveal fails before any export, then reveals only the last exported file
      const revealHandler = ipcHandlers.get(IPC_CHANNELS.FEEDBACK_REVEAL_DIAGNOSTICS_FILE)!
      expect(await revealHandler(setup.shellEvent)).toMatchObject({ ok: false })
      expect(shell.showItemInFolder).not.toHaveBeenCalled()

      const exportHandler = ipcHandlers.get(IPC_CHANNELS.FEEDBACK_EXPORT_DIAGNOSTICS)!
      expect(await exportHandler(setup.shellEvent)).toEqual({
        ok: true,
        canceled: false,
        path: exportedFile,
      })
      expect(await revealHandler(setup.shellEvent)).toEqual({ ok: true })
      expect(shell.showItemInFolder).toHaveBeenCalledWith(exportedFile)
    } finally {
      setup.bridge.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('exposes ANGLE OpenGL startup state in APP_GET_META and invokes onRestartApp only for shell senders', () => {
    const onRestartApp = vi.fn()
    const setup = setupBridge({
      getAngleOpenGLStartupState: () => ({
        effectiveEnabled: true,
        overriddenByCli: true,
        cliFlag: '--use-angle=gl',
      }),
      onRestartApp,
    })
    try {
      const meta = ipcHandlers.get(IPC_CHANNELS.APP_GET_META)!(setup.shellEvent) as {
        angleOpenGLEnabled?: boolean
        angleOpenGLOverriddenByCli?: boolean
        angleCliFlag?: string | null
      }
      expect(meta.angleOpenGLEnabled).toBe(true)
      expect(meta.angleOpenGLOverriddenByCli).toBe(true)
      expect(meta.angleCliFlag).toBe('--use-angle=gl')

      const restartHandler = ipcHandlers.get(IPC_CHANNELS.APP_RESTART)!
      expect(() => restartHandler(setup.gameEvent)).toThrow('Unauthorized IPC sender')
      expect(() => restartHandler(setup.gameSurfaceOverlayEvent)).toThrow('Unauthorized IPC sender')
      expect(() => restartHandler(setup.unknownEvent)).toThrow('Unauthorized IPC sender')
      expect(onRestartApp).not.toHaveBeenCalled()

      restartHandler(setup.shellEvent)
      restartHandler(setup.inlineToolPanelEvent)
      expect(onRestartApp).toHaveBeenCalledTimes(2)
    } finally {
      setup.bridge.dispose()
    }
  })
})

