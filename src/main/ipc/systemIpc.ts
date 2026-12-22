import fs from 'node:fs'
import { app, dialog, ipcMain, shell } from 'electron'
import { isExternalBrowsingUrl, resolveQuickSiteFaviconKey } from '@shared/addressBar'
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
  sanitizeTopChromeOrder,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppMeta,
  type AppTheme,
  type BossKeyConfig,
  type CompanionStartPageConfig,
  type GameEntryId,
  type HomePageConfig,
  type QuickSiteItem,
  type TopChromeOrder,
  type TopChromeTier,
  type ImmersiveHoverArea,
  type ImmersiveToolbarTriggerMode,
  type ToolPanelAttachmentMode,
  type TrackpadSwipeBackDirection,
  type UpdateDialogAction,
  type UpdateDialogActionPayload,
} from '@shared/types'
import type { IpcContext } from './context'
import { isSystemSwipeBetweenPagesEnabled } from '../macTrackpadSwipeBack'
import { applyUserWindowOpacityChange } from '../windowOpacityController'

export function registerSystemIpc(ctx: IpcContext): void {
  /**
   * App settings & global side effects are shell-only surfaces (main shell, inline tool panel
   * view, detached tool panel window). Game / overlay preloads never expose these channels, so
   * gating them is defense-in-depth only and must not be copied to overlay-owned channels.
   */
  const requireShellSender = (sender: Electron.WebContents): void => {
    if (!ctx.isShellSender(sender)) throw new Error('Unauthorized IPC sender')
  }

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
  ipcMain.handle(IPC_CHANNELS.APP_OPEN_REPO, async (event) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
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
  ipcMain.handle(IPC_CHANNELS.APP_COMPLETE_ONBOARDING, (event, completed = true) => {
    requireShellSender(event.sender)
    const next = ctx.appSettingsManager.completeOnboarding(completed)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.windowManager.setOnboardingActive(!next.onboardingCompleted)
    }
    return next
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_GAME_ENTRY, (event, entry: GameEntryId) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.setGameEntry(entry)
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_THEME, (event, theme: AppTheme) => {
    requireShellSender(event.sender)
    const next = ctx.appSettingsManager.setTheme(theme)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
    return next
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_LANGUAGE, (event, language: AppLanguage) => {
    requireShellSender(event.sender)
    const next = ctx.appSettingsManager.setLanguage(language)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
    return next
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_PANEL_FONT_SCALE, (event, scale: number) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.setPanelFontScale(scale)
  })
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_KEEP_RUNNING_IN_BACKGROUND,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setKeepRunningInBackground(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_OVERLAY_PERSISTENT_WHEN_UNFOCUSED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setOverlayPersistentWhenUnfocused(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_WINDOW_AUTO_SNAP_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setWindowAutoSnapEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_RAID_ID_AUTO_PASTE_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setRaidIdAutoPasteEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setTrackpadSwipeEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_BACK_DIRECTION,
    (event, direction: TrackpadSwipeBackDirection) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setTrackpadSwipeBackDirection(direction)
    },
  )
  ipcMain.handle(IPC_CHANNELS.APP_GET_TRACKPAD_SWIPE_SYSTEM_STATUS, () => ({
    systemSwipeBetweenPages: isSystemSwipeBetweenPagesEnabled(true),
  }))
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TOOL_PANEL_ATTACHMENT,
    (event, mode: ToolPanelAttachmentMode) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setToolPanelAttachment(mode)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_TRIGGER,
    (event, mode: ImmersiveToolbarTriggerMode) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setImmersiveToolbarTrigger(mode)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_DELAY_MS,
    (event, delayMs: number) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setImmersiveHoverDelayMs(delayMs)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_AREA,
    (event, area: ImmersiveHoverArea) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setImmersiveHoverArea(area)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
    (event, heightPx: number) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setImmersiveDragAreaHeightPx(heightPx)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_IMMERSIVE_HANDLE_OPACITY,
    (event, opacity: number) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setImmersiveHandleOpacity(opacity)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_WINDOW_OPACITY,
    (event, opacity: number) => {
      requireShellSender(event.sender)
      return applyUserWindowOpacityChange({
        t: ctx.t,
        runtime: ctx.resolveShellRuntime(event.sender),
        getSettings: () => ctx.appSettingsManager.getSettings(),
        mutate: () => ctx.appSettingsManager.setWindowOpacity(opacity),
      })
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_WINDOW_OPACITY_ONLY_WHEN_UNFOCUSED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return applyUserWindowOpacityChange({
        t: ctx.t,
        runtime: ctx.resolveShellRuntime(event.sender),
        getSettings: () => ctx.appSettingsManager.getSettings(),
        mutate: () => ctx.appSettingsManager.setWindowOpacityOnlyWhenUnfocused(Boolean(enabled)),
      })
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_EXTENSION_IN_GAME_TOAST_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setExtensionInGameToastEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_EXTENSION_DESKTOP_NOTIFICATION_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setExtensionDesktopNotificationEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(IPC_CHANNELS.APP_SET_ADDRESS_BAR_VISIBLE, (event, enabled: boolean) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.setAddressBarVisible(Boolean(enabled))
  })
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_ADDRESS_BAR_SEARCH_ENGINE,
    (event, engine: AddressBarSearchEngine) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setAddressBarSearchEngine(engine)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_ADDRESS_BAR_QUICK_SITES,
    (event, sites: QuickSiteItem[]) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setAddressBarQuickSites(sites)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TOP_CHROME_TIER,
    (event, tier: TopChromeTier) => {
      requireShellSender(event.sender)
      const prevTier = ctx.appSettingsManager.getSettings?.()?.topChromeTier
      const next = ctx.appSettingsManager.setTopChromeTier(tier)
      if (prevTier !== undefined && next.topChromeTier === prevTier) {
        ctx.resolveShellRuntime?.(event.sender)?.windowManager?.setTopChromeTier?.(
          next.topChromeTier,
          { animate: true },
        )
      }
      return next
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TOP_CHROME_ORDER,
    (event, order: TopChromeOrder) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setTopChromeOrder(sanitizeTopChromeOrder(order))
    },
  )
  /**
   * Returns the currently cached favicon map immediately, then fills any missing entries in
   * the background. `retryUrls` (settings-page edit/save) clears that origin's failure
   * cooldown first so a previously failed site gets another chance right away.
   */
  ipcMain.handle(
    IPC_CHANNELS.QUICK_SITE_FAVICONS_GET,
    (event, payload?: { retryUrls?: unknown }) => {
      requireShellSender(event.sender)
      const service = ctx.quickSiteFaviconService
      if (!service) return {}
      const quickSites = ctx.appSettingsManager.getSettings().addressBarQuickSites ?? []
      const externalBookmarkSites: QuickSiteItem[] = (ctx.bookmarkManager.getState().list ?? [])
        .filter((item) => Boolean(item?.url) && isExternalBrowsingUrl(item.url))
        .map((item) => ({
          id: item.id || `bookmark:${item.url}`,
          title: item.name || item.url,
          url: item.url,
        }))
      const sites = [...quickSites, ...externalBookmarkSites]
      const savedOrigins = new Set(
        sites
          .map((site) => resolveQuickSiteFaviconKey(site.url))
          .filter((origin): origin is string => Boolean(origin)),
      )
      const retryUrls = Array.isArray(payload?.retryUrls)
        ? payload.retryUrls.filter((url): url is string => typeof url === 'string').slice(0, 2)
        : []
      // Only origins the user actually saved may be retried: the renderer must not be able to
      // drive requests for arbitrary hosts through this channel.
      const allowedRetries = retryUrls.filter((url) => {
        const origin = resolveQuickSiteFaviconKey(url)
        return Boolean(origin && savedOrigins.has(origin))
      })
      if (allowedRetries.length > 0) service.clearFailureForUrls(allowedRetries)
      void service.ensureMissingForSites(sites)
      return service.getFaviconDataUrlMap()
    },
  )
  ipcMain.handle(IPC_CHANNELS.APP_UPDATE_BOSS_KEY, (event, patch: Partial<BossKeyConfig>) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.updateBossKey(patch)
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_AUTO_CHECK_UPDATES, (event, enabled: boolean) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.setAutoCheckUpdates(Boolean(enabled))
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_DEBUG_MODE, (event, enabled: boolean) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.setDebugMode(Boolean(enabled))
  })
  ipcMain.handle(IPC_CHANNELS.APP_SET_HOME_PAGE, (event, homePage: HomePageConfig) => {
    requireShellSender(event.sender)
    return ctx.appSettingsManager.setHomePage(homePage)
  })
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_COMPANION_START_PAGE,
    (event, config: CompanionStartPageConfig) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setCompanionStartPage(config)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_TAROU_TOOLBAR_BUTTON_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setTarouToolbarButtonEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_USERSCRIPTS_TOOLBAR_BUTTON_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setUserscriptsToolbarButtonEnabled(Boolean(enabled))
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.APP_SET_CUSTOM_EXTENSIONS_TOOLBAR_BUTTON_ENABLED,
    (event, enabled: boolean) => {
      requireShellSender(event.sender)
      return ctx.appSettingsManager.setCustomExtensionsToolbarButtonEnabled(Boolean(enabled))
    },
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
        const MAX_IMPORT_BYTES = 10 * 1024 * 1024
        const stat = fs.statSync(result.filePaths[0])
        if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) {
          return {
            ok: false,
            canceled: false,
            error: ctx.t('settings.dataManagement.errFileTooLarge'),
          }
        }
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
