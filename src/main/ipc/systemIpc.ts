import fs from 'node:fs'
import { app, dialog, ipcMain, shell } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  ClearAllDataInput,
  ExportConfigInput,
  ImportConfigInput,
} from '@shared/dataManagement'
import {
  APP_FULL_NAME,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_SHORT_NAME,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppMeta,
  type AppTheme,
  type BossKeyConfig,
  type CompanionStartPageConfig,
  type GameEntryId,
  type HomePageConfig,
  type QuickSiteItem,
  type ImmersiveHoverArea,
  type ImmersiveToolbarTriggerMode,
  type ToolPanelAttachmentMode,
  type TrackpadSwipeBackDirection,
  type UpdateDialogAction,
  type UpdateDialogActionPayload,
} from '@shared/types'
import type { IpcContext } from './context'
import { isSystemSwipeBetweenPagesEnabled } from '../macTrackpadSwipeBack'

export function registerSystemIpc(ctx: IpcContext): void {
  ipcMain.handle(
    IPC_CHANNELS.APP_GET_META,
    (): AppMeta => ({
      name: APP_FULL_NAME,
      shortName: APP_SHORT_NAME,
      version: ctx.readAppVersion(),
      repoSlug: APP_REPO_SLUG,
      repoUrl: APP_REPO_URL,
      platform: process.platform,
    }),
  )
  ipcMain.handle(IPC_CHANNELS.APP_OPEN_REPO, async () => {
    try {
      await shell.openExternal(APP_REPO_URL)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  })
  ipcMain.handle(IPC_CHANNELS.APP_GET_SETTINGS, () => ctx.appSettingsManager.getSettings())
  ipcMain.handle(IPC_CHANNELS.APP_COMPLETE_ONBOARDING, (_event, completed = true) => {
    const next = ctx.appSettingsManager.completeOnboarding(completed)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.windowManager.setOnboardingActive(!next.onboardingCompleted)
    }
    return next
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_GAME_ENTRY, (_event, entry: GameEntryId) =>
    ctx.appSettingsManager.setGameEntry(entry),
  )
  ipcMain.handle(IPC_CHANNELS.APP_SET_THEME, (_event, theme: AppTheme) => {
    const next = ctx.appSettingsManager.setTheme(theme)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
    return next
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_LANGUAGE, (_event, language: AppLanguage) => {
    const next = ctx.appSettingsManager.setLanguage(language)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
    return next
  })
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_KEEP_RUNNING_IN_BACKGROUND,
    (_event, enabled: boolean) => ctx.appSettingsManager.setKeepRunningInBackground(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_OVERLAY_PERSISTENT_WHEN_UNFOCUSED,
    (_event, enabled: boolean) =>
      ctx.appSettingsManager.setOverlayPersistentWhenUnfocused(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_RAID_ID_AUTO_PASTE_ENABLED,
    (_event, enabled: boolean) => ctx.appSettingsManager.setRaidIdAutoPasteEnabled(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_ENABLED,
    (_event, enabled: boolean) => ctx.appSettingsManager.setTrackpadSwipeEnabled(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_BACK_DIRECTION,
    (_event, direction: TrackpadSwipeBackDirection) =>
      ctx.appSettingsManager.setTrackpadSwipeBackDirection(direction),
  )
  ipcMain.handle(IPC_CHANNELS.APP_GET_TRACKPAD_SWIPE_SYSTEM_STATUS, () => ({
    systemSwipeBetweenPages: isSystemSwipeBetweenPagesEnabled(true),
  }))
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TOOL_PANEL_ATTACHMENT,
    (_event, mode: ToolPanelAttachmentMode) =>
      ctx.appSettingsManager.setToolPanelAttachment(mode),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_TRIGGER,
    (_event, mode: ImmersiveToolbarTriggerMode) =>
      ctx.appSettingsManager.setImmersiveToolbarTrigger(mode),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_DELAY_MS,
    (_event, delayMs: number) => ctx.appSettingsManager.setImmersiveHoverDelayMs(delayMs),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_AREA,
    (_event, area: ImmersiveHoverArea) => ctx.appSettingsManager.setImmersiveHoverArea(area),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
    (_event, heightPx: number) => ctx.appSettingsManager.setImmersiveDragAreaHeightPx(heightPx),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_HANDLE_OPACITY,
    (_event, opacity: number) => ctx.appSettingsManager.setImmersiveHandleOpacity(opacity),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_EXTENSION_IN_GAME_TOAST_ENABLED,
    (_event, enabled: boolean) =>
      ctx.appSettingsManager.setExtensionInGameToastEnabled(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_EXTENSION_DESKTOP_NOTIFICATION_ENABLED,
    (_event, enabled: boolean) =>
      ctx.appSettingsManager.setExtensionDesktopNotificationEnabled(Boolean(enabled)),
  )
  ipcMain.handle(IPC_CHANNELS.APP_SET_ADDRESS_BAR_VISIBLE, (_event, enabled: boolean) =>
    ctx.appSettingsManager.setAddressBarVisible(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_ADDRESS_BAR_SEARCH_ENGINE,
    (_event, engine: AddressBarSearchEngine) =>
      ctx.appSettingsManager.setAddressBarSearchEngine(engine),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_ADDRESS_BAR_QUICK_SITES,
    (_event, sites: QuickSiteItem[]) =>
      ctx.appSettingsManager.setAddressBarQuickSites(sites),
  )
  ipcMain.handle(IPC_CHANNELS.APP_UPDATE_BOSS_KEY, (_event, patch: Partial<BossKeyConfig>) =>
    ctx.appSettingsManager.updateBossKey(patch),
  )
  ipcMain.handle(IPC_CHANNELS.APP_SET_AUTO_CHECK_UPDATES, (_event, enabled: boolean) =>
    ctx.appSettingsManager.setAutoCheckUpdates(Boolean(enabled)),
  )
  ipcMain.handle(IPC_CHANNELS.APP_SET_DEBUG_MODE, (_event, enabled: boolean) =>
    ctx.appSettingsManager.setDebugMode(Boolean(enabled)),
  )
  ipcMain.handle(IPC_CHANNELS.APP_SET_HOME_PAGE, (_event, homePage: HomePageConfig) =>
    ctx.appSettingsManager.setHomePage(homePage),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_COMPANION_START_PAGE,
    (_event, config: CompanionStartPageConfig) =>
      ctx.appSettingsManager.setCompanionStartPage(config),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TAROU_TOOLBAR_BUTTON_ENABLED,
    (_event, enabled: boolean) =>
      ctx.appSettingsManager.setTarouToolbarButtonEnabled(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_USERSCRIPTS_TOOLBAR_BUTTON_ENABLED,
    (_event, enabled: boolean) =>
      ctx.appSettingsManager.setUserscriptsToolbarButtonEnabled(Boolean(enabled)),
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_CUSTOM_EXTENSIONS_TOOLBAR_BUTTON_ENABLED,
    (_event, enabled: boolean) =>
      ctx.appSettingsManager.setCustomExtensionsToolbarButtonEnabled(Boolean(enabled)),
  )

  const fallbackUpdateState = () => ({
    phase: 'idle' as const,
    currentVersion: ctx.readAppVersion(),
    availableVersion: null,
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    installMode: 'none' as const,
    selectedAsset: null,
    availableAssets: [],
    platform: process.platform,
    downloadedFilePath: null,
    canOpenDownloadedFile: false,
    stageNote: null,
    isPackaged: app.isPackaged,
    dismissed: false,
    lastCheckedAt: null,
    error: null,
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_GET_STATE, (event) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    return ctx.updaterManager ? ctx.updaterManager.getState() : fallbackUpdateState()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_CHECK, (event) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    return ctx.updaterManager
      ? ctx.updaterManager.checkForUpdates({ manual: true })
      : fallbackUpdateState()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_DOWNLOAD, (event) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    if (!ctx.updaterManager) return fallbackUpdateState()
    void ctx.updaterManager.downloadUpdate().catch(() => {})
    return ctx.updaterManager.getState()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_CANCEL_DOWNLOAD, (event) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    return ctx.updaterManager ? ctx.updaterManager.cancelDownload() : fallbackUpdateState()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_INSTALL, (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.updaterManager
      ? ctx.updaterManager.installUpdate()
      : { ok: false, error: 'UpdaterManager unavailable' }
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_DOWNLOADED, (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.updaterManager
      ? ctx.updaterManager.openDownloadedFile()
      : { ok: false, error: 'UpdaterManager unavailable' }
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_REVEAL_DOWNLOADED, (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.updaterManager
      ? ctx.updaterManager.revealDownloadedFile()
      : { ok: false, error: 'UpdaterManager unavailable' }
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_COPY_DOWNLOAD_URL, (event, assetUrl?: string) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.updaterManager
      ? ctx.updaterManager.copyAssetDownloadUrl(assetUrl)
      : { ok: false, error: 'UpdaterManager unavailable' }
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_ASSET_URL, (event, assetUrl?: string) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.updaterManager
      ? ctx.updaterManager.openAssetDownloadUrl(assetUrl)
      : { ok: false, error: 'UpdaterManager unavailable' }
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_DISMISS, (event) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    return ctx.updaterManager ? ctx.updaterManager.dismissUpdate() : fallbackUpdateState()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_SKIP_VERSION, (event, version?: string | null) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    return ctx.updaterManager ? ctx.updaterManager.skipVersion(version) : fallbackUpdateState()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_DOWNLOAD_PAGE, (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.updaterManager
      ? ctx.updaterManager.openDownloadPage()
      : { ok: false, error: 'UpdaterManager unavailable' }
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_DIALOG, (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false }
    }
    if (!ctx.updateDialogWindow || !ctx.updaterManager) {
      return { ok: false }
    }
    const phase = ctx.updaterManager.getState().phase
    if (
      phase === 'available' ||
      phase === 'downloading' ||
      phase === 'downloaded' ||
      phase === 'error'
    ) {
      ctx.updateDialogWindow.open()
      return { ok: true }
    }
    return { ok: false }
  })
  ipcMain.handle(
    IPC_CHANNELS.UPDATE_DIALOG_GET_SNAPSHOT,
    (event) => ctx.updateDialogWindow?.handleGetSnapshot(event.sender) ?? null,
  )
  ipcMain.handle(
    IPC_CHANNELS.UPDATE_DIALOG_ACTION,
    (event, action: UpdateDialogAction, payload?: UpdateDialogActionPayload) =>
      ctx.updateDialogWindow
        ? ctx.updateDialogWindow.handleAction(event.sender, action, payload)
        : { ok: false, error: 'Update dialog unavailable' },
  )

  ipcMain.handle(
    IPC_CHANNELS.DATA_EXPORT_BROWSER_CONFIG,
    async (event, input?: ExportConfigInput) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      if (!ctx.dataManagementService) {
        return { ok: false, error: 'DataManagementService unavailable' }
      }
      const win = ctx.resolveSenderWindow(event.sender, shellRuntime)
      const opts: Electron.SaveDialogOptions = {
        title: ctx.t('menus.exportBrowserConfigTitle'),
        defaultPath: 'GBF-Browser-Config.json',
        filters: [{ name: ctx.t('menus.jsonFilterName'), extensions: ['json'] }],
      }
      const result = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true }
      }
      try {
        const bundle = await ctx.dataManagementService.exportBrowserConfig(input)
        fs.writeFileSync(result.filePath, JSON.stringify(bundle, null, 2), 'utf8')
        return { ok: true, canceled: false, filePath: result.filePath }
      } catch (err) {
        return {
          ok: false,
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.DATA_IMPORT_BROWSER_CONFIG,
    async (event, input?: ImportConfigInput) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      if (!ctx.dataManagementService) {
        return { ok: false, error: 'DataManagementService unavailable' }
      }
      const win = ctx.resolveSenderWindow(event.sender, shellRuntime)
      const opts: Electron.OpenDialogOptions = {
        title: ctx.t('menus.importBrowserConfigTitle'),
        properties: ['openFile'],
        filters: [{ name: ctx.t('menus.jsonFilterName'), extensions: ['json'] }],
      }
      const result = win
        ? await dialog.showOpenDialog(win, opts)
        : await dialog.showOpenDialog(opts)
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, canceled: true }
      }
      try {
        const content = fs.readFileSync(result.filePaths[0], 'utf8')
        const imported = await ctx.dataManagementService.importBrowserConfigFromJsonText(
          content,
          input,
        )
        return { ...imported, canceled: false, filePath: result.filePaths[0] }
      } catch (err) {
        return {
          ok: false,
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  )
  ipcMain.handle(IPC_CHANNELS.DATA_RESET_BROWSER_SETTINGS, (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    if (!ctx.dataManagementService) {
      return { ok: false, error: 'DataManagementService unavailable' }
    }
    return ctx.dataManagementService.resetBrowserSettings()
  })
  ipcMain.handle(IPC_CHANNELS.DATA_CLEAR_ALL, (event, input?: ClearAllDataInput) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    if (!ctx.dataManagementService) {
      return { ok: false, error: 'DataManagementService unavailable' }
    }
    return ctx.dataManagementService.clearAllData(input)
  })
}
