import fs from 'node:fs'
import { app, dialog, shell } from 'electron'
import { isExternalBrowsingUrl, resolveQuickSiteFaviconKey } from '@shared/addressBar'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  APP_FULL_NAME,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_SHORT_NAME,
  sanitizeTopChromeOrder,
  type AppMeta,
  type GpuStatusQueryOptions,
  type GpuStatusSnapshot,
  type QuickSiteItem,
} from '@shared/types'
import type { IpcContext } from './context'
import { handleTypedIpc } from './typedRegister'
import { isSystemSwipeBetweenPagesEnabled } from '../macTrackpadSwipeBack'
import { applyUserWindowOpacityChange } from '../windowOpacityController'

const unauthorizedAction = () => ({ ok: false, error: 'Unauthorized IPC sender' })

export function registerSystemIpc(ctx: IpcContext): void {
  handleTypedIpc(
    ctx,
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
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.APP_GET_GPU_STATUS,
    async (_event, rawOptions): Promise<GpuStatusSnapshot> => {
      let options: GpuStatusQueryOptions | undefined
      if (rawOptions && typeof rawOptions === 'object') {
        const rec = rawOptions as {
          force?: unknown
          maxAgeMs?: unknown
          acknowledgeCrashCount?: unknown
        }
        const sanitized: GpuStatusQueryOptions = {}
        if (rec.force !== undefined) {
          sanitized.force = Boolean(rec.force)
        }
        if (
          typeof rec.maxAgeMs === 'number' &&
          Number.isFinite(rec.maxAgeMs) &&
          rec.maxAgeMs >= 0
        ) {
          sanitized.maxAgeMs = Math.min(Math.round(rec.maxAgeMs), 60_000)
        }
        if (
          typeof rec.acknowledgeCrashCount === 'number' &&
          Number.isFinite(rec.acknowledgeCrashCount) &&
          rec.acknowledgeCrashCount > 0
        ) {
          sanitized.acknowledgeCrashCount = Math.min(
            Math.floor(rec.acknowledgeCrashCount),
            1_000_000,
          )
        }
        options = sanitized
      }
      if (ctx.getGpuStatus) {
        return ctx.getGpuStatus(options)
      }
      return {
        infoLevel: 'unavailable',
        featureStatusReady: false,
        featureStatus: null,
        glRenderer: null,
        glImplementationParts: null,
        devices: null,
        gpuInfoUnavailable: true,
        gpuProcessCrashCount: 0,
        acknowledgedCrashCount: 0,
        sampledAt: Date.now(),
      }
    },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.APP_OPEN_REPO,
    async () => {
      try {
        await shell.openExternal(APP_REPO_URL)
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_GET_SETTINGS, () => ctx.appSettingsManager.getSettings())
  handleTypedIpc(ctx, IPC_CHANNELS.APP_COMPLETE_ONBOARDING, (_event, completed = true) => {
    const next = ctx.appSettingsManager.completeOnboarding(completed)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.windowManager.setOnboardingActive(!next.onboardingCompleted)
    }
    return next
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_GAME_ENTRY, (_event, entry) =>
    ctx.appSettingsManager.setGameEntry(entry),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_THEME, (_event, theme) => {
    const next = ctx.appSettingsManager.setTheme(theme)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
    return next
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_LANGUAGE, (_event, language) => {
    const next = ctx.appSettingsManager.setLanguage(language)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
    return next
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_PANEL_FONT_SCALE, (_event, scale) =>
    ctx.appSettingsManager.setPanelFontScale(scale),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_KEEP_RUNNING_IN_BACKGROUND, (_event, enabled) =>
    ctx.appSettingsManager.setKeepRunningInBackground(Boolean(enabled)),
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.APP_SET_OVERLAY_PERSISTENT_WHEN_UNFOCUSED,
    (_event, enabled) => ctx.appSettingsManager.setOverlayPersistentWhenUnfocused(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_WINDOW_AUTO_SNAP_ENABLED, (_event, enabled) =>
    ctx.appSettingsManager.setWindowAutoSnapEnabled(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_RAID_ID_AUTO_PASTE_ENABLED, (_event, enabled) =>
    ctx.appSettingsManager.setRaidIdAutoPasteEnabled(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_ENABLED, (_event, enabled) =>
    ctx.appSettingsManager.setTrackpadSwipeEnabled(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_BACK_DIRECTION, (_event, direction) =>
    ctx.appSettingsManager.setTrackpadSwipeBackDirection(direction),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_GET_TRACKPAD_SWIPE_SYSTEM_STATUS, () => ({
    systemSwipeBetweenPages: isSystemSwipeBetweenPagesEnabled(true),
  }))
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TOOL_PANEL_ATTACHMENT, (_event, mode) =>
    ctx.appSettingsManager.setToolPanelAttachment(mode),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_TRIGGER, (_event, mode) =>
    ctx.appSettingsManager.setImmersiveToolbarTrigger(mode),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_DELAY_MS, (_event, delayMs) =>
    ctx.appSettingsManager.setImmersiveHoverDelayMs(delayMs),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_AREA, (_event, area) =>
    ctx.appSettingsManager.setImmersiveHoverArea(area),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_CENTER_ANCHOR, (_event, anchor) =>
    ctx.appSettingsManager.setImmersiveHoverCenterAnchor(anchor),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS, (_event, delayMs) =>
    ctx.appSettingsManager.setImmersiveToolbarHideDelayMs(delayMs),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_DRAG_AREA_HEIGHT_PX, (_event, heightPx) =>
    ctx.appSettingsManager.setImmersiveDragAreaHeightPx(heightPx),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_IMMERSIVE_HANDLE_OPACITY, (_event, opacity) =>
    ctx.appSettingsManager.setImmersiveHandleOpacity(opacity),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_WINDOW_OPACITY, (event, opacity) =>
    applyUserWindowOpacityChange({
      t: ctx.t,
      runtime: ctx.resolveShellRuntime(event.sender),
      getSettings: () => ctx.appSettingsManager.getSettings(),
      mutate: () => ctx.appSettingsManager.setWindowOpacity(opacity),
    }) ?? ctx.appSettingsManager.getSettings(),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_WINDOW_OPACITY_ONLY_WHEN_UNFOCUSED, (event, enabled) =>
    applyUserWindowOpacityChange({
      t: ctx.t,
      runtime: ctx.resolveShellRuntime(event.sender),
      getSettings: () => ctx.appSettingsManager.getSettings(),
      mutate: () => ctx.appSettingsManager.setWindowOpacityOnlyWhenUnfocused(Boolean(enabled)),
    }) ?? ctx.appSettingsManager.getSettings(),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_EXTENSION_IN_GAME_TOAST_ENABLED, (_event, enabled) =>
    ctx.appSettingsManager.setExtensionInGameToastEnabled(Boolean(enabled)),
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.APP_SET_EXTENSION_DESKTOP_NOTIFICATION_ENABLED,
    (_event, enabled) =>
      ctx.appSettingsManager.setExtensionDesktopNotificationEnabled(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_ADDRESS_BAR_VISIBLE, (_event, enabled) =>
    ctx.appSettingsManager.setAddressBarVisible(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_ADDRESS_BAR_SEARCH_ENGINE, (_event, engine) =>
    ctx.appSettingsManager.setAddressBarSearchEngine(engine),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_ADDRESS_BAR_QUICK_SITES, (_event, sites) =>
    ctx.appSettingsManager.setAddressBarQuickSites(sites),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TOP_CHROME_TIER, (event, tier) => {
    const prevTier = ctx.appSettingsManager.getSettings?.()?.topChromeTier
    const next = ctx.appSettingsManager.setTopChromeTier(tier)
    if (prevTier !== undefined && next.topChromeTier === prevTier) {
      ctx.resolveShellRuntime?.(event.sender)?.windowManager?.setTopChromeTier?.(
        next.topChromeTier,
        { animate: true },
      )
    }
    return next
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TOP_CHROME_ORDER, (_event, order) =>
    ctx.appSettingsManager.setTopChromeOrder(sanitizeTopChromeOrder(order)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TOP_TOOLBAR, (_event, config) =>
    ctx.appSettingsManager.setTopToolbar(config),
  )
  /**
   * Returns the currently cached favicon map immediately, then fills any missing entries in
   * the background. `retryUrls` (settings-page edit/save) clears that origin's failure
   * cooldown first so a previously failed site gets another chance right away.
   */
  handleTypedIpc(ctx, IPC_CHANNELS.QUICK_SITE_FAVICONS_GET, (_event, payload) => {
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
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_UPDATE_BOSS_KEY, (_event, patch) =>
    ctx.appSettingsManager.updateBossKey(patch),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_AUTO_CHECK_UPDATES, (_event, enabled) =>
    ctx.appSettingsManager.setAutoCheckUpdates(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_DEBUG_MODE, (_event, enabled) =>
    ctx.appSettingsManager.setDebugMode(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_HOME_PAGE, (_event, homePage) =>
    ctx.appSettingsManager.setHomePage(homePage),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_COMPANION_START_PAGE, (_event, config) =>
    ctx.appSettingsManager.setCompanionStartPage(config),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_TAROU_TOOLBAR_BUTTON_ENABLED, (_event, enabled) =>
    ctx.appSettingsManager.setTarouToolbarButtonEnabled(Boolean(enabled)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_SET_USERSCRIPTS_TOOLBAR_BUTTON_ENABLED, (_event, enabled) =>
    ctx.appSettingsManager.setUserscriptsToolbarButtonEnabled(Boolean(enabled)),
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.APP_SET_CUSTOM_EXTENSIONS_TOOLBAR_BUTTON_ENABLED,
    (_event, enabled) =>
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
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_GET_STATE, () =>
    ctx.updaterManager ? ctx.updaterManager.getState() : fallbackUpdateState(),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_CHECK, () =>
    ctx.updaterManager ? ctx.updaterManager.checkForUpdates({ manual: true }) : fallbackUpdateState(),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_DOWNLOAD, () => {
    if (!ctx.updaterManager) return fallbackUpdateState()
    void ctx.updaterManager.downloadUpdate().catch(() => {})
    return ctx.updaterManager.getState()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_CANCEL_DOWNLOAD, () =>
    ctx.updaterManager ? ctx.updaterManager.cancelDownload() : fallbackUpdateState(),
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_INSTALL,
    () => {
      if (ctx.cacheDirMigrationService?.isRunning()) {
        return { ok: false, error: 'A cache migration is currently in progress' }
      }
      return ctx.updaterManager
        ? ctx.updaterManager.installUpdate()
        : { ok: false, error: 'UpdaterManager unavailable' }
    },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_OPEN_DOWNLOADED,
    () =>
      ctx.updaterManager
        ? ctx.updaterManager.openDownloadedFile()
        : { ok: false, error: 'UpdaterManager unavailable' },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_REVEAL_DOWNLOADED,
    () =>
      ctx.updaterManager
        ? ctx.updaterManager.revealDownloadedFile()
        : { ok: false, error: 'UpdaterManager unavailable' },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_COPY_DOWNLOAD_URL,
    (_event, assetUrl) =>
      ctx.updaterManager
        ? ctx.updaterManager.copyAssetDownloadUrl(assetUrl)
        : { ok: false, error: 'UpdaterManager unavailable' },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_OPEN_ASSET_URL,
    (_event, assetUrl) =>
      ctx.updaterManager
        ? ctx.updaterManager.openAssetDownloadUrl(assetUrl)
        : { ok: false, error: 'UpdaterManager unavailable' },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_DISMISS, () =>
    ctx.updaterManager ? ctx.updaterManager.dismissUpdate() : fallbackUpdateState(),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_SKIP_VERSION, (_event, version) =>
    ctx.updaterManager ? ctx.updaterManager.skipVersion(version) : fallbackUpdateState(),
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_OPEN_DOWNLOAD_PAGE,
    () =>
      ctx.updaterManager
        ? ctx.updaterManager.openDownloadPage()
        : { ok: false, error: 'UpdaterManager unavailable' },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_OPEN_DIALOG,
    () => {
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
    },
    { unauthorizedReturn: () => ({ ok: false }) },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.UPDATE_DIALOG_GET_SNAPSHOT,
    (event) => ctx.updateDialogWindow?.handleGetSnapshot(event.sender) ?? null,
  )
  handleTypedIpc(ctx, IPC_CHANNELS.UPDATE_DIALOG_ACTION, (event, action, payload) =>
    ctx.updateDialogWindow
      ? ctx.updateDialogWindow.handleAction(event.sender, action, payload)
      : { ok: false, error: 'Update dialog unavailable' },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DATA_EXPORT_BROWSER_CONFIG,
    async (event, input) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return unauthorizedAction()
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
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DATA_IMPORT_BROWSER_CONFIG,
    async (event, input) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return unauthorizedAction()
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
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DATA_RESET_BROWSER_SETTINGS,
    () => {
      if (!ctx.dataManagementService) {
        return { ok: false, error: 'DataManagementService unavailable' }
      }
      return ctx.dataManagementService.resetBrowserSettings()
    },
    { unauthorizedReturn: unauthorizedAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DATA_CLEAR_ALL,
    (_event, input) => {
      if (!ctx.dataManagementService) {
        return { ok: false, error: 'DataManagementService unavailable' }
      }
      return ctx.dataManagementService.clearAllData(input)
    },
    { unauthorizedReturn: unauthorizedAction },
  )
}
