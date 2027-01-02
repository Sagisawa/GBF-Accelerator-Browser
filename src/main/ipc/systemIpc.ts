import fs from 'node:fs'
import { app, dialog, shell } from 'electron'
import { isExternalBrowsingUrl, resolveQuickSiteFaviconKey } from '@shared/addressBar'
import {
  isAppSettingsGroupName,
  pickAppSettingsGroupPatch,
  sanitizeBossKeyPatch,
  type AppSettingsGroupPatchMap,
  type AppSettingsGroupPatchPayload,
} from '@shared/appSettingsSchema'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  APP_FEEDBACK_EMAIL,
  APP_FULL_NAME,
  APP_NGA_THREAD_URL,
  APP_QQ_GROUP_NUMBER,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_SHORT_NAME,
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

function handleGeneralSettingsPatch(
  ctx: IpcContext,
  patch: AppSettingsGroupPatchMap['general'],
) {
  const next = ctx.appSettingsManager.patchSettingsGroup('general', patch)
  if (patch.theme !== undefined || patch.language !== undefined) {
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.floatingBallManager.syncOverlay()
    }
  }
  return next
}

function handleWindowSettingsPatch(
  ctx: IpcContext,
  sender: Electron.WebContents,
  patch: AppSettingsGroupPatchMap['window'],
) {
  if (
    patch.windowOpacity !== undefined ||
    patch.windowOpacityOnlyWhenUnfocused !== undefined
  ) {
    return (
      applyUserWindowOpacityChange({
        t: ctx.t,
        runtime: ctx.resolveShellRuntime(sender),
        getSettings: () =>
          typeof ctx.appSettingsManager.getSetting === 'function'
            ? {
                windowOpacity: ctx.appSettingsManager.getSetting('windowOpacity'),
                windowOpacityOnlyWhenUnfocused: ctx.appSettingsManager.getSetting(
                  'windowOpacityOnlyWhenUnfocused',
                ),
              }
            : ctx.appSettingsManager.getSettings(),
        mutate: () => ctx.appSettingsManager.patchSettingsGroup('window', patch),
      }) ?? ctx.appSettingsManager.getSettings()
    )
  }
  return ctx.appSettingsManager.patchSettingsGroup('window', patch)
}

function handleTopBarSettingsPatch(
  ctx: IpcContext,
  sender: Electron.WebContents,
  patch: AppSettingsGroupPatchMap['topBar'],
) {
  const prevTier =
    patch.topChromeTier !== undefined
      ? (ctx.appSettingsManager.getSetting?.('topChromeTier') ??
        ctx.appSettingsManager.getSettings?.()?.topChromeTier)
      : undefined
  const next = ctx.appSettingsManager.patchSettingsGroup('topBar', patch)
  if (
    patch.topChromeTier !== undefined &&
    prevTier !== undefined &&
    next.topChromeTier === prevTier
  ) {
    ctx.resolveShellRuntime?.(sender)?.windowManager?.setTopChromeTier?.(next.topChromeTier, {
      animate: true,
    })
  }
  return next
}

function handleAppSettingsGroupPatch(
  ctx: IpcContext,
  sender: Electron.WebContents,
  payload: AppSettingsGroupPatchPayload | undefined,
) {
  if (!payload || typeof payload !== 'object' || !isAppSettingsGroupName(payload.group)) {
    return ctx.appSettingsManager.getSettings()
  }
  const { group, patch } = payload
  const safePatch = pickAppSettingsGroupPatch(group, patch)
  if (Object.keys(safePatch).length === 0) {
    return ctx.appSettingsManager.getSettings()
  }
  switch (group) {
    case 'general':
      return handleGeneralSettingsPatch(ctx, safePatch as AppSettingsGroupPatchMap['general'])
    case 'window':
      return handleWindowSettingsPatch(
        ctx,
        sender,
        safePatch as AppSettingsGroupPatchMap['window'],
      )
    case 'topBar':
      return handleTopBarSettingsPatch(
        ctx,
        sender,
        safePatch as AppSettingsGroupPatchMap['topBar'],
      )
    default:
      return ctx.appSettingsManager.patchSettingsGroup(group, safePatch as never)
  }
}

export function registerSystemIpc(ctx: IpcContext): void {
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.APP_GET_META,
    (): AppMeta => {
      const angleState = ctx.getAngleOpenGLStartupState?.()
      return {
        name: APP_FULL_NAME,
        shortName: APP_SHORT_NAME,
        version: ctx.readAppVersion(),
        repoSlug: APP_REPO_SLUG,
        repoUrl: APP_REPO_URL,
        feedbackEmail: APP_FEEDBACK_EMAIL,
        qqGroupNumber: APP_QQ_GROUP_NUMBER,
        ngaThreadUrl: APP_NGA_THREAD_URL,
        platform: process.platform,
        ...(angleState
          ? {
              angleOpenGLEnabled: angleState.effectiveEnabled,
              angleOpenGLOverriddenByCli: angleState.overriddenByCli,
              angleCliFlag: angleState.cliFlag,
            }
          : {}),
      }
    },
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
  handleTypedIpc(ctx, IPC_CHANNELS.APP_RESTART, () => {
    void ctx.onRestartApp?.()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_GET_SETTINGS, () => ctx.appSettingsManager.getSettings())
  handleTypedIpc(ctx, IPC_CHANNELS.APP_PATCH_SETTINGS, (event, payload) =>
    handleAppSettingsGroupPatch(ctx, event.sender, payload),
  )
  // Command channels kept separate from pure data-config patches:
  // - onboarding drives cross-runtime onboarding overlay lifecycle
  // - bossKey performs OS global shortcut registration & conflict rollback
  handleTypedIpc(ctx, IPC_CHANNELS.APP_COMPLETE_ONBOARDING, (_event, completed) => {
    const next = ctx.appSettingsManager.completeOnboarding(completed !== false)
    for (const runtime of ctx.coordinator.listRuntimes()) {
      runtime.windowManager.setOnboardingActive?.(!next.onboardingCompleted)
    }
    return next
  })
  handleTypedIpc(ctx, IPC_CHANNELS.APP_UPDATE_BOSS_KEY, (_event, rawPatch) =>
    ctx.appSettingsManager.updateBossKey(sanitizeBossKeyPatch(rawPatch)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.APP_GET_TRACKPAD_SWIPE_SYSTEM_STATUS, () => ({
    systemSwipeBetweenPages: isSystemSwipeBetweenPagesEnabled(true),
  }))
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
