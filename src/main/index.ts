import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  dialog,
  nativeTheme,
  net,
  screen,
  shell,
  webContents,
  type WebContents,
} from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  DiagnosticsEnvironment,
  DiagnosticsGpuDeviceInfo,
} from '@shared/diagnostics'
import {
  buildGitHubBugReportUrl,
  resolveFeedbackDistribution,
  type FeedbackEnvironmentInput,
} from '@shared/feedback'
import { translate } from '@shared/i18n'
import {
  DEFAULT_DOCK_STATE,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_WINDOW_OPACITY,
  stepGameZoomFactor,
  type AppLanguage,
  type AppSettings,
  type AppTheme,
  type CacheDirRiskInfo,
  type DockState,
  type ProfileActionResult,
  type QuickSiteItem,
  type SetProfileDockModeInput,
  type UpdateDialogSnapshot,
} from '@shared/types'
import { AppSettingsManager } from './appSettingsManager'
import { readCachedAppVersion } from './appVersion'
import type { CorruptJsonFileReport } from './atomicFile'
import {
  APP_DISPLAY_NAME,
  APP_USER_MODEL_ID,
  applyMacDockIcon,
  ensureWindowsAppUserModelRegistration,
} from './appIcon'
import { installMacApplicationMenu } from './appMenu'
import { BackgroundPowerBlocker } from './backgroundPowerBlocker'
import {
  createBenchProbeSession,
  resolveBenchUserDataDir,
  summarizeBenchProcessMetrics,
} from './benchProbe'
import { BookmarkManager } from './bookmarkManager'
import { CacheDirMigrationService } from './cacheDirMigration'
import { assessCacheDirRisk } from './cacheDirSafety'
import { CaPinningRecoveryController } from './caPinningRecovery'
import { isCrashDumpTriggerReason, LocalCrashDumpController } from './crashDumps'
import { DataManagementService } from './dataManagementService'
import { DiagnosticsController } from './diagnostics'
import {
  collectDiagnosticsProcessRoles,
  collectDiagnosticsRuntimeFeatures,
  extractGpuFeatureStatus,
  parseBasicGpuDevices,
} from './diagnosticsSnapshotHelpers'
import { EngineManager, isTcpPortOpen, probeConfigReady, probeRunningEngine } from './engineManager'
import { GestureManager } from './gestureManager'
import { GpuStatusCollector } from './gpuStatus'
import { bindModifierGestureDispatcher } from './macModifierGesture'
import { buildCleanChromeUserAgent } from './gbfDomains'
import {
  isStaleRuntimeClose,
  orderRuntimesForBossKey,
  shouldQuitAfterWindowClose,
  stripDevRendererUrlForRelaunch,
} from './lifecycle'
import { IpcBridge, type RuntimeCoordinator } from './ipc'
import { openAllowedFeedbackExternalUrl } from './ipc/feedbackIpc'
import { ManagedProxyManager } from './managedProxyManager'
import {
  hasWindowsNsisUninstaller,
  resolvePortableUserDataDir,
} from './portableUserData'
import { ProfileManager } from './profileManager'
import { ProfileRuntime } from './profileRuntime'
import { ExtensionNotificationOverlay } from './extensionNotificationOverlay'
import { QuickSiteFaviconService } from './quickSiteFaviconService'
import { diffAppSettingsChanges, shouldResyncImmersiveHandle } from './settingsSyncDiff'
import {
  ANGLE_OPENGL_BACKEND,
  ANGLE_SWITCH_NAME,
  readPersistedUseAngleOpenGL,
  resolveStartupUseAngleOpenGL,
} from './startupDisplaySwitches'
import { UpdateDialogWindow } from './updateDialogWindow'
import { createElectronManualRedirectFetch } from './electronFetch'
import { UpdaterManager } from './updaterManager'
import { isMacScrollSwipeMonitorActive } from './macClipHelper'
import { isSystemSwipeBetweenPagesEnabled } from './macTrackpadSwipeBack'
import {
  isLowWindowOpacity,
  LOW_WINDOW_OPACITY_TOAST_ID,
  WindowOpacityController,
} from './windowOpacityController'
import { OverlayLifecyclePool } from './window/overlayLifecyclePool'

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID)
}

const benchUserDataDir = resolveBenchUserDataDir(app.isPackaged)
const portableDataDir = benchUserDataDir
  ? null
  : resolvePortableUserDataDir({
      isPackaged: app.isPackaged,
      platform: process.platform,
      execPath: process.execPath,
    })
const overriddenUserDataDir = benchUserDataDir ?? portableDataDir
if (overriddenUserDataDir) {
  app.setPath('userData', overriddenUserDataDir)
  app.setPath('sessionData', overriddenUserDataDir)
}
const isWindowsPortableBuild =
  process.platform === 'win32' &&
  app.isPackaged &&
  (Boolean(portableDataDir) || !hasWindowsNsisUninstaller(path.dirname(process.execPath)))
const benchProbe = createBenchProbeSession({ isPackaged: app.isPackaged })

const angleOpenGLStartupState = resolveStartupUseAngleOpenGL({
  platform: process.platform,
  cliHasSwitch: app.commandLine.hasSwitch(ANGLE_SWITCH_NAME),
  cliSwitchValue: app.commandLine.getSwitchValue(ANGLE_SWITCH_NAME),
  persistedSetting: readPersistedUseAngleOpenGL(app.getPath('userData')),
})
if (angleOpenGLStartupState.shouldAppendSwitch) {
  app.commandLine.appendSwitch(ANGLE_SWITCH_NAME, ANGLE_OPENGL_BACKEND)
}

app.commandLine.appendSwitch('silent-debugger-extension-api')
app.commandLine.appendSwitch('overscroll-history-navigation', '0')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch(
  'disable-features',
  'FedCm,FedCmWithStorageAccessAPI,ThirdPartyStoragePartitioning,TrackingProtection3pcd,BlockThirdPartyCookies,CookieDeprecationFacilitatedTesting,CalculateNativeWinOcclusion',
)

const crashDumpController = new LocalCrashDumpController({
  isPackaged: app.isPackaged,
  getUserDataDir: () => app.getPath('userData'),
  appVersion: readCachedAppVersion(app.getAppPath(), app.getVersion()),
  productName: APP_DISPLAY_NAME,
  platform: process.platform,
  arch: process.arch,
  isPortable: Boolean(portableDataDir),
  onStartFailed: (error) => {
    console.warn(`[CrashDumps] Failed to start local crash reporter: ${error}`)
  },
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  crashDumpController.start()
}

let engineManager: EngineManager | null = null
let managedProxyManager: ManagedProxyManager | null = null
let caPinningRecovery: CaPinningRecoveryController | null = null
let cacheDirMigrationService: CacheDirMigrationService | null = null
/**
 * Resolves when the engine is settled and startup proxies are applied.
 * Profile runtimes await this before configuring the session and navigating.
 */
let engineSessionReady: Promise<void> = Promise.resolve()
let appSettingsManager: AppSettingsManager | null = null
/** Last snapshot handed to `onSettingsChanged`, so single-field edits skip unrelated syncs. */
let prevSettings: AppSettings | null = null
let profileManager: ProfileManager | null = null
let bookmarkManager: BookmarkManager | null = null
let gestureManager: GestureManager | null = null
let disposeModifierGestureBinding: (() => void) | null = null
let extensionNotificationOverlay: ExtensionNotificationOverlay | null = null
let quickSiteFaviconService: QuickSiteFaviconService | null = null
let updateDialogWindow: UpdateDialogWindow | null = null
let updaterManager: UpdaterManager | null = null
let backgroundPowerBlocker: BackgroundPowerBlocker | null = null
let windowOpacityController: WindowOpacityController | null = null
let ipcBridge: IpcBridge | null = null

const runtimes = new Map<string, ProfileRuntime>()
const appOverlayPool = new OverlayLifecyclePool()
/**
 * In-flight `dispose()` per profile id. Hibernate / account switch removes the runtime from
 * `runtimes` before awaiting teardown, so a re-launch for the same id must wait here first:
 * two live instances would share one `profileDataDir`.
 */
const disposingRuntimes = new Map<string, Promise<void>>()
const hibernatedProfiles = new Set<string>()
let primaryProfileId: string | null = null
let switchingProfile = false
let isQuitting = false
/** Set once shutdown() finishes; `before-quit` stops suppressing the quit from then on. */
let shutdownCompleted = false
let shutdownPromise: Promise<void> | null = null
let bootstrapCompleted = false
let isRestarting = false
let engineFallbackDialogOpen = false
let isInstallingUpdate = false

const PRELOAD_DIR = path.join(__dirname, '../preload')
const RENDERER_DIR = path.join(__dirname, '../renderer')

let cachedGpuDevices: DiagnosticsGpuDeviceInfo[] | null = null
let gpuInfoRefreshInFlight = false
let lastRecordedGpuFeatureStatusJson: string | null = null
// Constructed at module top-level before `app.whenReady()` (lazy-sampling only) so early GPU
// crashes emitted before bootstrap finishes are still counted accurately.
const gpuStatusCollector = new GpuStatusCollector()

function safeGetGpuFeatureStatus(): Record<string, string> | null {
  try {
    if (typeof app.getGPUFeatureStatus !== 'function') return null
    return extractGpuFeatureStatus(app.getGPUFeatureStatus())
  } catch {
    return null
  }
}

function refreshBasicGpuInfo(): void {
  if (!diagnostics.isEnabled() || gpuInfoRefreshInFlight || typeof app.getGPUInfo !== 'function') {
    return
  }
  gpuInfoRefreshInFlight = true
  void app
    .getGPUInfo('basic')
    .then((info) => {
      if (!diagnostics.isEnabled()) return
      const parsed = parseBasicGpuDevices(info)
      if (parsed) {
        cachedGpuDevices = parsed
      }
    })
    .catch(() => {})
    .finally(() => {
      gpuInfoRefreshInFlight = false
    })
}

function redactHomePrefix(targetPath: string | null, homePath: string): string | null {
  if (!targetPath) return targetPath
  const normalizedHome = homePath.replace(/[\\/]+$/, '')
  if (!normalizedHome) return targetPath
  if (targetPath === normalizedHome) return '<home>'
  if (targetPath.startsWith(normalizedHome)) {
    const nextChar = targetPath[normalizedHome.length]
    if (nextChar === '/' || nextChar === '\\') {
      return `<home>${targetPath.slice(normalizedHome.length)}`
    }
  }
  return targetPath
}

function buildDiagnosticsEnvironment(): DiagnosticsEnvironment {
  const engineInfo = engineManager?.getInfo() ?? null
  const proxyState = managedProxyManager?.getState() ?? null
  const settings = appSettingsManager?.getSettings() ?? null
  const runtime = getPrimaryRuntime()
  const homePath = app.getPath('home')
  const safeUserDataPath = redactHomePrefix(app.getPath('userData'), homePath)
  const crashDumpSummary = crashDumpController.getDiagnosticsSummary()
  const safeCrashDumpsPath = redactHomePrefix(crashDumpSummary.dirPath, homePath)
  return {
    appVersion: readCachedAppVersion(app.getAppPath(), app.getVersion()),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    electronVersion: process.versions.electron ?? 'unknown',
    chromiumVersion: process.versions.chrome ?? 'unknown',
    isPackaged: app.isPackaged,
    debugMarker: diagnostics.isEnabled(),
    userDataPath: safeUserDataPath,
    gameEntry: settings?.gameEntry ?? runtime?.getEffectiveGameEntry() ?? null,
    profileId: runtime?.profileId ?? null,
    engineMode: engineInfo?.mode ?? null,
    engineError: engineInfo?.error ?? null,
    engineBinary: engineInfo?.binaryPath ? path.basename(engineInfo.binaryPath) : null,
    proxyPort: engineInfo?.proxyPort ?? null,
    controlPort: engineInfo?.controlPort ?? null,
    caFingerprint256: engineInfo?.caFingerprint256 ?? null,
    managedProxyMode: proxyState?.appliedMode ?? null,
    upstreamProxy: proxyState?.appliedUpstreamProxy ?? null,
    followSystemProxy: proxyState?.followSystemProxy ?? null,
    theme: settings?.theme ?? null,
    language: settings?.language ?? null,
    cpuCount: os.cpus().length,
    totalMemoryMB: Math.round(os.totalmem() / (1024 * 1024)),
    gpuFeatureStatus: safeGetGpuFeatureStatus(),
    gpuDevices: cachedGpuDevices ? cachedGpuDevices.map((d) => ({ ...d })) : null,
    runtimeFeatures: collectDiagnosticsRuntimeFeatures({
      runtimes: runtimes.values(),
      runtimeCount: runtimes.size,
      primary: runtime,
      settings,
      bookmarkOverlayEnabled: bookmarkManager?.getState().config.enabled,
      gestureEnabled: gestureManager?.isEnabled(),
    }),
    trackpadSwipeEnabled: settings?.trackpadSwipeEnabled ?? null,
    trackpadSwipeBackDirection: settings?.trackpadSwipeBackDirection ?? null,
    swipeMonitorActive: isMacScrollSwipeMonitorActive(),
    systemSwipeBetweenPages: isSystemSwipeBetweenPagesEnabled(),
    directCompositionDisabled: app.commandLine.hasSwitch('disable-direct-composition'),
    angleOpenGLEnabled: angleOpenGLStartupState.effectiveEnabled,
    angleOpenGLSetting: settings?.useAngleOpenGL ?? null,
    angleCliBackend: angleOpenGLStartupState.cliBackend,
    crashReporterEnabled: crashDumpSummary.enabled,
    crashDumpsPath: safeCrashDumpsPath,
    crashDumpCount: crashDumpSummary.count,
    crashReporterError: crashDumpSummary.startError,
  }
}

function resolveDisplayScaleFactor(
  targetWindow?: BaseWindow | null,
  fallbackRuntime?: ProfileRuntime | null,
): number | null {
  try {
    const win =
      targetWindow && !targetWindow.isDestroyed()
        ? targetWindow
        : (fallbackRuntime ?? getPrimaryRuntime())?.getMainWindow() ?? null
    if (win && !win.isDestroyed()) {
      const display = screen.getDisplayMatching(win.getBounds())
      if (display && Number.isFinite(display.scaleFactor) && display.scaleFactor > 0) {
        return display.scaleFactor
      }
    }
    const primary = screen.getPrimaryDisplay()
    return primary && Number.isFinite(primary.scaleFactor) && primary.scaleFactor > 0
      ? primary.scaleFactor
      : null
  } catch {
    return null
  }
}

function buildFeedbackEnvironmentInput(
  senderWindow?: BaseWindow | null,
  senderRuntime?: ProfileRuntime | null,
): FeedbackEnvironmentInput {
  const targetRuntime = senderRuntime ?? getPrimaryRuntime()
  const settings = appSettingsManager?.getSettings() ?? null
  const engineInfo = engineManager?.getInfo() ?? null
  const proxyState = managedProxyManager?.getState() ?? null
  const runtimeSummary = targetRuntime?.getFeedbackRuntimeSummary() ?? null
  return {
    appVersion: readCachedAppVersion(app.getAppPath(), app.getVersion()),
    distribution: resolveFeedbackDistribution({
      isPackaged: app.isPackaged,
      platform: process.platform,
      arch: process.arch,
      isWindowsPortable: isWindowsPortableBuild,
    }),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osVersion:
      typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : null,
    displayScaleFactor: resolveDisplayScaleFactor(senderWindow, targetRuntime),
    electronVersion: process.versions.electron || 'unknown',
    chromiumVersion: process.versions.chrome || 'unknown',
    gameEntry: runtimeSummary?.gameEntry ?? settings?.gameEntry ?? null,
    engineMode: engineInfo?.mode ?? null,
    managedProxyMode: proxyState?.appliedMode ?? null,
    tarouLoaded: runtimeSummary?.tarouLoaded ?? false,
    customExtensionsLoadedCount: runtimeSummary?.customExtensionsLoadedCount ?? 0,
    userscriptsEnabledCount: runtimeSummary?.userscriptsEnabledCount ?? 0,
    recentCrashCount: diagnostics.getPassiveCrashCount(),
    debugModeEnabled: diagnostics.isEnabled(),
  }
}

const diagnostics: DiagnosticsController = new DiagnosticsController({
  preloadDir: PRELOAD_DIR,
  rendererDir: RENDERER_DIR,
  getEnvironment: buildDiagnosticsEnvironment,
  openGameDevTools: () => Boolean(getPrimaryRuntime()?.windowManager.showDevTools()),
  openBugReport: () =>
    openAllowedFeedbackExternalUrl(
      buildGitHubBugReportUrl(buildFeedbackEnvironmentInput(null)),
    ),
  getProcessRoles: () => {
    try {
      const all =
        typeof webContents?.getAllWebContents === 'function' ? webContents.getAllWebContents() : []
      return collectDiagnosticsProcessRoles(all, {
        runtimes: Array.from(runtimes.values()),
        ownsDiagnosticsWebContents: (wc) => diagnostics.ownsWebContents(wc),
        ownsExtensionNotificationWebContents: (wc) =>
          Boolean(extensionNotificationOverlay?.ownsWebContents(wc)),
      })
    } catch {
      return new Map<number, string[]>()
    }
  },
  onEnabledChanged: (enabled) => {
    lastRecordedGpuFeatureStatusJson = null
    if (enabled) {
      refreshBasicGpuInfo()
    } else {
      cachedGpuDevices = null
    }
  },
})
appOverlayPool.register(diagnostics.toManagedOverlayEntry())

// Observe main-process failures without changing crash semantics.
process.on('uncaughtExceptionMonitor', (error, origin) => {
  diagnostics.record({
    category: 'error',
    event: 'main-uncaught-exception',
    message: error instanceof Error ? error.stack ?? error.message : String(error),
    data: { origin },
  })
})
process.on('unhandledRejection', (reason) => {
  diagnostics.record({
    category: 'error',
    event: 'main-unhandled-rejection',
    message: reason instanceof Error ? reason.stack ?? reason.message : String(reason),
  })
})
app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU') {
    gpuStatusCollector.onGpuProcessGone(details.reason)
    // Allow the next post-restart `gpu-info-update` to be recorded even if feature flags match.
    lastRecordedGpuFeatureStatusJson = null
  }
  if (isCrashDumpTriggerReason(details.reason)) {
    crashDumpController.notifyChildProcessCrashed()
  }
  diagnostics.record({
    category: 'error',
    event: 'child-process-gone',
    message: `${details.type} exited (${details.reason}) code=${details.exitCode}`,
    data: {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      ...(details.serviceName ? { serviceName: details.serviceName } : {}),
    },
  })
})
app.on('render-process-gone', (_event, _webContents, details) => {
  if (isCrashDumpTriggerReason(details.reason)) {
    crashDumpController.notifyChildProcessCrashed()
  }
})
app.on('gpu-info-update', () => {
  gpuStatusCollector.onGpuInfoUpdated()
  if (!diagnostics.isEnabled()) return
  refreshBasicGpuInfo()
  const gpuFeatureStatus = safeGetGpuFeatureStatus()
  const serialized = JSON.stringify(gpuFeatureStatus)
  if (serialized === lastRecordedGpuFeatureStatusJson) return
  lastRecordedGpuFeatureStatusJson = serialized
  diagnostics.record({
    category: 'app',
    event: 'gpu-info-update',
    ...(gpuFeatureStatus ? { data: { gpuFeatureStatus } } : {}),
  })
})

function getPrimaryRuntime(): ProfileRuntime | null {
  if (primaryProfileId) {
    const found = runtimes.get(primaryProfileId)
    if (found) return found
  }
  const first = runtimes.values().next().value ?? null
  primaryProfileId = first ? first.profileId : null
  return first
}

function reportCorruptStorage(report: CorruptJsonFileReport): void {
  diagnostics.record({
    category: 'app',
    event: 'storage-corrupt-quarantined',
    message: `${report.filePath} (${report.reason})`,
    data: { quarantinedPath: report.quarantinedPath },
  })
  console.warn(
    `[Storage] Corrupt file ${report.filePath} (${report.reason}); quarantined to ${report.quarantinedPath ?? '<rename failed>'}`,
  )
}

function broadcastToAllShells(channel: string, payload: unknown): void {
  for (const runtime of runtimes.values()) {
    runtime.sendToShell(channel, payload)
  }
}

function registerSecondaryWindowDock(runtime: ProfileRuntime): void {
  const primary = getPrimaryRuntime()
  if (!primary || primary === runtime) return
  const secondaryWin = runtime.getMainWindow()
  if (!secondaryWin || secondaryWin.isDestroyed()) return
  const windowKey = `profile:${runtime.profileId}`

  primary.windowDockManager.registerWindow({
    windowKey,
    kind: 'profileWindow',
    win: secondaryWin,
    onDockSideChanged: () => {
      runtime.sendToShell(IPC_CHANNELS.DOCK_STATE_CHANGED, getEffectiveDockState(runtime))
    },
  })
}

function broadcastEffectiveDockStates(): void {
  for (const runtime of runtimes.values()) {
    runtime.sendToShell(IPC_CHANNELS.DOCK_STATE_CHANGED, getEffectiveDockState(runtime))
  }
}

function promoteNextPrimaryAndRedock(): void {
  const nextPrimary = runtimes.values().next().value ?? null
  primaryProfileId = nextPrimary ? nextPrimary.profileId : null
  if (!nextPrimary) return
  for (const runtime of runtimes.values()) {
    if (runtime !== nextPrimary) {
      registerSecondaryWindowDock(runtime)
    }
  }
  broadcastEffectiveDockStates()
}

function getEffectiveDockState(senderRuntime: ProfileRuntime | null): DockState {
  const primary = getPrimaryRuntime()
  const base =
    senderRuntime?.windowDockManager.getState() ??
    primary?.windowDockManager.getState() ?? {
      ...DEFAULT_DOCK_STATE,
      placements: {},
    }
  if (!primary || !senderRuntime || senderRuntime === primary) {
    return base
  }
  const primaryState = primary.windowDockManager.getState()
  const mergedPlacements = { ...base.placements }
  for (const [k, v] of Object.entries(primaryState.placements)) {
    if (v.kind === 'profileWindow') {
      mergedPlacements[k] = { ...v, ...(v.bounds ? { bounds: { ...v.bounds } } : {}) }
    }
  }
  return {
    ...base,
    profileWindowMode: primaryState.profileWindowMode,
    placements: mergedPlacements,
  }
}

function resolveRuntimeBySender(sender: WebContents): ProfileRuntime | null {
  for (const runtime of runtimes.values()) {
    if (runtime.ownsWebContents(sender)) {
      return runtime
    }
  }
  const win = BrowserWindow.fromWebContents(sender)
  if (win && !win.isDestroyed()) {
    const parent = win.getParentWindow()
    for (const runtime of runtimes.values()) {
      const mainWin = runtime.getMainWindow()
      if (mainWin && (win === mainWin || parent === mainWin)) {
        return runtime
      }
    }
  }
  // No runtime owns this sender. Never fall back to the primary runtime: an overlay, update
  // dialog or unknown renderer must not be able to act as any profile's shell.
  return null
}

/**
 * Tears one profile runtime down while keeping `disposingRuntimes` accurate, so a re-launch
 * of the same profile serializes behind the previous instance instead of opening a second
 * window on the same `profileDataDir`.
 */
async function disposeRuntimeForProfile(
  profileId: string,
  runtime: ProfileRuntime,
): Promise<void> {
  if (runtimes.get(profileId) === runtime) {
    runtimes.delete(profileId)
  }
  const teardown = runtime.dispose()
  const tracked = teardown.catch(() => {})
  disposingRuntimes.set(profileId, tracked)
  try {
    await teardown
  } finally {
    if (disposingRuntimes.get(profileId) === tracked) {
      disposingRuntimes.delete(profileId)
    }
  }
}

function getReadyLaunchManagers() {
  if (
    isQuitting ||
    !engineManager ||
    !appSettingsManager ||
    !profileManager ||
    !bookmarkManager ||
    !gestureManager
  ) {
    return null
  }
  return {
    engineManager,
    appSettingsManager,
    profileManager,
    bookmarkManager,
    gestureManager,
  }
}

async function launchProfileRuntime(
  profileId: string,
  options?: { skipSecondaryDock?: boolean },
): Promise<ProfileRuntime | null> {
  let managers = getReadyLaunchManagers()
  if (!managers) {
    return null
  }
  const existing = runtimes.get(profileId)
  if (existing) {
    existing.focus()
    return existing
  }

  // A hibernate / account-switch teardown for this id may still be running.
  const pendingDispose = disposingRuntimes.get(profileId)
  if (pendingDispose) {
    await pendingDispose
    managers = getReadyLaunchManagers()
    if (!managers) {
      return null
    }
    const relaunched = runtimes.get(profileId)
    if (relaunched) {
      relaunched.focus()
      return relaunched
    }
  }

  const profile = managers.profileManager.getProfile(profileId)
  if (!profile) return null
  hibernatedProfiles.delete(profileId)

  const profileDataDir = managers.profileManager.ensureProfileDataDir(profile.id)
  const preloadDir = path.join(__dirname, '../preload')
  const rendererDir = path.join(__dirname, '../renderer')

  const runtime = new ProfileRuntime({
    profile,
    profileDataDir,
    appRootDir: app.getAppPath(),
    preloadDir,
    rendererDir,
    engineManager: managers.engineManager,
    appSettingsManager: managers.appSettingsManager,
    bookmarkManager: managers.bookmarkManager,
    bookmarkOverflowMenu: ipcBridge?.getBookmarkOverflowMenu(),
    gestureManager: managers.gestureManager,
    extensionNotificationOverlay: extensionNotificationOverlay ?? undefined,
    quickSiteFaviconService: quickSiteFaviconService ?? undefined,
    diagnosticsSink: diagnostics.getSink(),
    engineReadyForSession: engineSessionReady,
    startupNavigationUrl: benchProbe?.startUrl ?? undefined,
    onStartupSummary: benchProbe ? (summary) => benchProbe.onStartupSummary(summary) : undefined,
    onToolPanelShown: (win) => {
      ipcBridge?.prewarmTabOverflowMenuForWindow(win)
    },
    onToolPanelHidden: (win) => {
      ipcBridge?.closeTabOverflowMenuForParent(win)
    },
    getEffectiveWindowOpacity: () => windowOpacityController?.getEffectiveOpacity() ?? 1,
    onWindowFocusChanged: (focused) => {
      if (focused) {
        windowOpacityController?.handleWindowFocus()
      } else {
        windowOpacityController?.handleWindowBlur()
      }
    },
    onSessionConfigureFailed: () => {
      caPinningRecovery?.scheduleAutoRepin('session-configure-failed')
    },
    onClosed: (closedId, closedByDispose) => {
      // Hibernate / account switch deletes the runtime from `runtimes` *before* awaiting
      // `dispose()`, so a re-launch for the same id can already own the slot when this stale
      // callback lands. Only the instance that still owns the slot may evict it, rotate the
      // primary id, unregister its dock window or drive the quit decision.
      const current = runtimes.get(closedId)
      if (isStaleRuntimeClose(current, runtime)) {
        diagnostics.record({
          category: 'app',
          event: 'stale-runtime-closed',
          data: { closedId, closedByDispose, remainingRuntimes: runtimes.size },
        })
        return
      }
      runtimes.delete(closedId)
      if (primaryProfileId === closedId) {
        primaryProfileId = null
        promoteNextPrimaryAndRedock()
      } else {
        getPrimaryRuntime()?.windowDockManager.unregisterWindow(`profile:${closedId}`)
      }
      profileManager?.notifyProfilesChanged()
      // Hidden transparent overlays stay alive for reuse and prevent
      // `window-all-closed` from firing. Only a user-initiated close of the
      // last visible window should drive the process down; programmatic
      // closes (profile switch, factory reset, shutdown) manage it themselves.
      // Do not gate this on bootstrap: the shell is shown before the engine
      // settles, so an early close would otherwise leave a resident process.
      diagnostics.record({
        category: 'app',
        event: 'window-close-decision',
        data: {
          closedByDispose,
          switchingProfile,
          installingUpdate: isInstallingUpdate,
          quitting: isQuitting,
          restarting: isRestarting,
          remainingRuntimes: runtimes.size,
          platform: process.platform,
        },
      })
      if (
        process.platform !== 'darwin' &&
        shouldQuitAfterWindowClose({
          closedByDispose,
          switchingProfile,
          installingUpdate: isInstallingUpdate,
          quitting: isQuitting,
          restarting: isRestarting,
          remainingRuntimes: runtimes.size,
        })
      ) {
        app.quit()
      }
    },
  })

  runtimes.set(profile.id, runtime)
  if (!primaryProfileId) {
    primaryProfileId = profile.id
  }

  try {
    await runtime.start()
  } catch (err) {
    runtimes.delete(profile.id)
    if (primaryProfileId === profile.id) {
      primaryProfileId = null
      promoteNextPrimaryAndRedock()
    }
    await runtime.dispose().catch(() => {})
    managers.profileManager.notifyProfilesChanged()
    throw err
  }

  if (isQuitting) {
    return null
  }

  if (primaryProfileId !== runtime.profileId && !options?.skipSecondaryDock) {
    registerSecondaryWindowDock(runtime)
  }

  managers.profileManager.notifyProfilesChanged()
  return runtime
}

function handleBossKeyTriggered(): void {
  if (!appSettingsManager) return
  const settings = appSettingsManager.getSettings()
  const muteOnHide = settings.bossKey.muteOnHide
  const shouldHide = !appSettingsManager.isBossKeyHidden()
  appSettingsManager.setBossKeyHidden(shouldHide)

  if (shouldHide) {
    ipcBridge?.closeTabOverflowMenu()
    ipcBridge?.closeBookmarkOverflowMenu()
    appOverlayPool.hideForBossKey(muteOnHide)
    // Hide secondary runtimes before primary so docked secondary windows capture
    // their own visibility before the primary dock manager's onHide runs.
    const hideOrder = orderRuntimesForBossKey(
      Array.from(runtimes.values()),
      primaryProfileId,
      'hide',
    )
    for (const runtime of hideOrder) {
      runtime.hideForBossKey(muteOnHide)
    }
  } else {
    const restoreOrder = orderRuntimesForBossKey(
      Array.from(runtimes.values()),
      primaryProfileId,
      'restore',
    )
    for (const runtime of restoreOrder) {
      runtime.restoreFromBossKey()
    }
    getPrimaryRuntime()?.windowDockManager.syncAllDockedWindows()
    appOverlayPool.restoreFromBossKey()
    windowOpacityController?.resync()
  }
}

let engineRecovering = false

/**
 * Engine self-healing ladder: respawn first, only fall back to the system
 * network when every restart attempt fails.
 */
async function recoverEngine(reason: string): Promise<void> {
  // Startup failures are handled by the normal boot path, not by recovery.
  if (!bootstrapCompleted || engineRecovering || isQuitting || !engineManager) return
  engineRecovering = true
  try {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      diagnostics.record({
        category: 'engine',
        event: 'engine-recovery-attempt',
        data: { attempt, reason },
      })
      const info = await engineManager.ready()
      if (info.mode !== 'unavailable') {
        await Promise.all(
          Array.from(runtimes.values()).map((runtime) => runtime.handleEngineRecovered()),
        )
        diagnostics.record({
          category: 'engine',
          event: 'engine-recovery-succeeded',
          data: { attempt, mode: info.mode, proxyPort: info.proxyPort },
        })
        return
      }
      if (attempt < 2) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1500))
      }
    }
    diagnostics.record({
      category: 'error',
      event: 'engine-recovery-failed',
      message: 'engine could not be restarted; falling back to the system network',
    })
    await Promise.all(
      Array.from(runtimes.values()).map((runtime) =>
        runtime.handleEngineLost('engine-recovery-failed'),
      ),
    )
    void showEngineFallbackDialog()
  } finally {
    engineRecovering = false
  }
}

async function openProfile(profileId: string): Promise<ProfileActionResult> {
  if (!profileManager) {
    return { ok: false, error: 'ProfileManager unavailable' }
  }
  const lang = appSettingsManager?.getSettings().language ?? 'zh'
  const target = profileManager.getProfile(profileId)
  if (!target) {
    return {
      ok: false,
      profiles: profileManager.listProfiles(),
      error: translate(lang, 'accounts.errNotFound'),
    }
  }
  const runtime = await launchProfileRuntime(profileId)
  if (!runtime) {
    return {
      ok: false,
      profiles: profileManager.listProfiles(),
      error: translate(lang, 'accounts.errLaunchFailed'),
    }
  }
  runtime.focus()
  return {
    ok: true,
    profile: profileManager.getProfile(profileId) ?? target,
    profiles: profileManager.listProfiles(),
  }
}

async function switchProfile(
  profileId: string,
  senderRuntime: ProfileRuntime | null,
): Promise<ProfileActionResult> {
  if (!profileManager) {
    return { ok: false, error: 'ProfileManager unavailable' }
  }
  const lang = appSettingsManager?.getSettings().language ?? 'zh'
  if (switchingProfile) {
    return {
      ok: false,
      profiles: profileManager.listProfiles(),
      error: translate(lang, 'accounts.errTargetLaunchFailed'),
    }
  }
  const target = profileManager.getProfile(profileId)
  if (!target) {
    return {
      ok: false,
      profiles: profileManager.listProfiles(),
      error: translate(lang, 'accounts.errNotFound'),
    }
  }

  const current = senderRuntime ?? getPrimaryRuntime()
  if (current && current.profileId === profileId) {
    current.focus()
    return {
      ok: true,
      profile: profileManager.getProfile(profileId) ?? target,
      profiles: profileManager.listProfiles(),
    }
  }

  const alreadyRunning = runtimes.get(profileId)
  if (alreadyRunning) {
    alreadyRunning.focus()
    return {
      ok: true,
      profile: profileManager.getProfile(profileId) ?? target,
      profiles: profileManager.listProfiles(),
    }
  }

  const wasPrimary = Boolean(current && primaryProfileId === current.profileId)
  switchingProfile = true
  try {
    const nextRuntime = await launchProfileRuntime(profileId, { skipSecondaryDock: wasPrimary })
    if (!nextRuntime) {
      return {
        ok: false,
        profiles: profileManager.listProfiles(),
        error: translate(lang, 'accounts.errTargetLaunchFailed'),
      }
    }

    if (current) {
      const oldId = current.profileId
      if (wasPrimary) {
        for (const rt of runtimes.values()) {
          if (rt !== current && rt !== nextRuntime) {
            current.windowDockManager.unregisterWindow(`profile:${rt.profileId}`)
          }
        }
        primaryProfileId = nextRuntime.profileId
        for (const rt of runtimes.values()) {
          if (rt !== nextRuntime && rt !== current) {
            registerSecondaryWindowDock(rt)
          }
        }
      } else {
        getPrimaryRuntime()?.windowDockManager.unregisterWindow(`profile:${oldId}`)
      }
      await disposeRuntimeForProfile(oldId, current)
    }

    nextRuntime.focus()
    if (wasPrimary) {
      broadcastEffectiveDockStates()
    }
    profileManager.notifyProfilesChanged()
    return {
      ok: true,
      profile: profileManager.getProfile(profileId) ?? target,
      profiles: profileManager.listProfiles(),
    }
  } finally {
    switchingProfile = false
  }
}

function setProfileDockMode(
  input: SetProfileDockModeInput,
  senderRuntime: ProfileRuntime | null,
): DockState {
  const primary = getPrimaryRuntime()
  if (!primary) {
    return { ...DEFAULT_DOCK_STATE, placements: {} }
  }
  const targetId = input.profileId ?? senderRuntime?.profileId
  const state =
    targetId && targetId !== primary.profileId
      ? primary.windowDockManager.setProfileWindowMode(input.dockSide, `profile:${targetId}`)
      : primary.windowDockManager.setProfileWindowMode(input.dockSide)

  for (const runtime of runtimes.values()) {
    runtime.sendToShell(IPC_CHANNELS.DOCK_STATE_CHANGED, getEffectiveDockState(runtime))
  }
  return getEffectiveDockState(senderRuntime) ?? state
}

async function hibernateProfile(
  profileId: string,
  senderRuntime: ProfileRuntime | null,
): Promise<ProfileActionResult> {
  if (!profileManager) {
    return { ok: false, error: 'ProfileManager unavailable' }
  }
  const lang = appSettingsManager?.getSettings().language ?? 'zh'
  const target = profileManager.getProfile(profileId)
  if (!target) {
    return {
      ok: false,
      profiles: profileManager.listProfiles(),
      error: translate(lang, 'accounts.errNotFound'),
    }
  }
  if (
    profileId === primaryProfileId ||
    (senderRuntime && senderRuntime.profileId === profileId && runtimes.size <= 1)
  ) {
    return {
      ok: false,
      profiles: profileManager.listProfiles(),
      error: translate(lang, 'accounts.errHibernatePrimary'),
    }
  }
  const runtime = runtimes.get(profileId)
  if (!runtime) {
    return {
      ok: true,
      profile: profileManager.getProfile(profileId) ?? target,
      profiles: profileManager.listProfiles(),
    }
  }

  hibernatedProfiles.add(profileId)
  getPrimaryRuntime()?.windowDockManager.unregisterWindow(`profile:${profileId}`)
  await disposeRuntimeForProfile(profileId, runtime)
  profileManager.notifyProfilesChanged()
  return {
    ok: true,
    profile: profileManager.getProfile(profileId) ?? target,
    profiles: profileManager.listProfiles(),
  }
}

function resolveAppVersion(appRootDir: string): string {
  return readCachedAppVersion(appRootDir, app.getVersion())
}

function resolveFocusedOrPrimaryRuntime(): ProfileRuntime | null {
  const focusedWin = BaseWindow.getFocusedWindow()
  if (focusedWin && !focusedWin.isDestroyed()) {
    for (const runtime of runtimes.values()) {
      if (
        runtime.getMainWindow() === focusedWin ||
        runtime.toolPanelWindow.getWindow() === focusedWin
      ) {
        return runtime
      }
    }
  }
  return getPrimaryRuntime()
}

function syncMacApplicationMenu(language: AppLanguage): void {
  const dispatchMenuCommand = (
    cmd:
      | 'back'
      | 'forward'
      | 'reload'
      | 'hardReload'
      | 'focusAddressBar'
      | 'toggleAlwaysOnTop'
      | 'zoomIn'
      | 'zoomOut'
      | 'zoomReset'
      | 'toggleDevTools',
  ): void => {
    const focusedWin = BaseWindow.getFocusedWindow()
    if (focusedWin && !focusedWin.isDestroyed() && focusedWin instanceof BrowserWindow) {
      for (const runtime of runtimes.values()) {
        if (runtime.companionWindows.handleFocusedWindowCommand(focusedWin, cmd)) {
          return
        }
      }
    }
    const rt = resolveFocusedOrPrimaryRuntime()
    if (!rt) return
    if (cmd === 'back') rt.windowManager.goBack()
    else if (cmd === 'forward') rt.windowManager.goForward()
    else if (cmd === 'reload') rt.windowManager.reload()
    else if (cmd === 'hardReload') rt.windowManager.reloadIgnoringCache()
    else if (cmd === 'focusAddressBar') rt.windowManager.focusAddressBar()
    else if (cmd === 'toggleAlwaysOnTop') {
      rt.windowManager.toggleAlwaysOnTop({ fromShortcut: true })
    } else if (cmd === 'zoomIn') {
      rt.windowManager.setGameZoomFactor(
        stepGameZoomFactor(rt.windowManager.getLayoutState().gameZoomFactor, 1),
      )
    } else if (cmd === 'zoomOut') {
      rt.windowManager.setGameZoomFactor(
        stepGameZoomFactor(rt.windowManager.getLayoutState().gameZoomFactor, -1),
      )
    } else if (cmd === 'zoomReset') {
      rt.windowManager.setGameZoomFactor(DEFAULT_GAME_ZOOM_FACTOR)
    } else if (cmd === 'toggleDevTools') {
      rt.windowManager.toggleDevTools()
    }
  }

  installMacApplicationMenu({
    appName: APP_DISPLAY_NAME,
    language,
    onNavigateBack: () => dispatchMenuCommand('back'),
    onNavigateForward: () => dispatchMenuCommand('forward'),
    onReloadGame: () => dispatchMenuCommand('reload'),
    onHardReloadGame: () => dispatchMenuCommand('hardReload'),
    onFocusAddressBar: () => dispatchMenuCommand('focusAddressBar'),
    onToggleAlwaysOnTop: () => dispatchMenuCommand('toggleAlwaysOnTop'),
    onResetWindowOpacity: () => {
      const rt = resolveFocusedOrPrimaryRuntime()
      if (rt) {
        rt.windowManager.resetWindowOpacity({ fromShortcut: true })
      } else {
        appSettingsManager?.setWindowOpacity(DEFAULT_WINDOW_OPACITY)
      }
    },
    onZoomIn: () => dispatchMenuCommand('zoomIn'),
    onZoomOut: () => dispatchMenuCommand('zoomOut'),
    onZoomReset: () => dispatchMenuCommand('zoomReset'),
    onToggleDevTools: () => dispatchMenuCommand('toggleDevTools'),
  })
}

function syncNativeTheme(theme: AppTheme): void {
  const next: AppTheme = theme === 'dark' ? 'dark' : 'light'
  if (nativeTheme && nativeTheme.themeSource !== next) {
    nativeTheme.themeSource = next
  }
}

async function bootstrap(): Promise<void> {
  benchProbe?.mark('bootstrapStart')
  const cleanFallbackUa = buildCleanChromeUserAgent(app.userAgentFallback)
  if (cleanFallbackUa) {
    app.userAgentFallback = cleanFallbackUa
  }

  const userDataDir = app.getPath('userData')
  const appRootDir = app.getAppPath()

  appSettingsManager = new AppSettingsManager({
    userDataDir,
    onCorruptStorage: reportCorruptStorage,
    onBossKeyTriggered: handleBossKeyTriggered,
    onDebugModeChanged: (enabled) => {
      diagnostics.setEnabled(enabled)
      ipcBridge?.wakeSseBridge()
    },
    onSettingsChanged: (settings) => {
      const changeMeta = appSettingsManager?.getLastChangeMeta()
      diagnostics.record({
        category: 'app',
        event: 'app-settings-changed',
        data: {
          ...(changeMeta
            ? { group: changeMeta.group, changedKeys: [...changeMeta.changedKeys] }
            : {}),
          language: settings.language,
          gameEntry: settings.gameEntry,
          onboardingCompleted: settings.onboardingCompleted,
          debugMode: settings.debugMode,
        },
      })
      broadcastToAllShells(IPC_CHANNELS.APP_SETTINGS_CHANGED, settings)
      const changes = diffAppSettingsChanges(prevSettings, settings)
      prevSettings = settings
      // Shell UIs always receive the full snapshot; only the native side effects are gated.
      if (changes.theme) {
        appOverlayPool.syncTheme(settings.theme)
      }
      if (changes.language) {
        appOverlayPool.syncLanguage(settings.language)
      }
      if ((changes.theme || changes.language) && updaterManager) {
        updateDialogWindow?.pushSnapshot(buildUpdateDialogSnapshot())
      }
      if (changes.extensionDesktopNotificationDisabled) {
        extensionNotificationOverlay?.clearAll()
      }
      // Only non-empty saved-list edits may start favicon fetches; clearing legacy
      // `addressBarQuickSites` to `[]` (startup migration / factory reset) and unrelated
      // settings must stay completely free of disk/network work.
      if (changes.addressBarQuickSites && settings.addressBarQuickSites.length > 0) {
        quickSiteFaviconService?.handleQuickSitesChanged(getAllSavedFaviconSites())
      }
      for (const runtime of runtimes.values()) {
        // Attach/detach the native swipe monitor so an off switch costs nothing.
        if (changes.trackpadSwipe) {
          runtime.windowManager.setTrackpadSwipeEnabled()
          runtime.companionWindows.setTrackpadSwipeEnabled()
        }
        if (changes.onboarding) {
          runtime.windowManager.setOnboardingActive(!settings.onboardingCompleted)
        }
        if (changes.theme) {
          runtime.setTheme(settings.theme)
          runtime.companionWindows.syncTheme(settings.theme)
          // No runtime id: companion windows host their own floating ball and need the
          // same theme / language refresh.
          runtime.floatingBallManager.syncOverlay()
        }
        if (changes.language) {
          runtime.setLanguage(settings.language)
          runtime.companionWindows.syncLanguage()
          runtime.floatingBallManager.syncOverlay()
        }
        if (changes.keepRunningInBackground) {
          runtime.syncKeepRunningInBackground(settings.keepRunningInBackground)
        }
        if (changes.overlayPersistentWhenUnfocused) {
          runtime.windowManager.setOverlayPersistentWhenUnfocused(
            settings.overlayPersistentWhenUnfocused,
          )
          runtime.companionWindows.setOverlayPersistentWhenUnfocused(
            settings.overlayPersistentWhenUnfocused,
          )
        }
        if (changes.toolPanelAttachment) {
          runtime.windowManager.setToolPanelAttachmentMode(settings.toolPanelAttachment)
        }
        if (changes.immersiveToolbarTrigger) {
          runtime.setImmersiveToolbarTrigger(settings.immersiveToolbarTrigger)
        }
        if (changes.immersiveHoverDelayMs) {
          runtime.windowManager.setImmersiveHoverDelayMs(settings.immersiveHoverDelayMs)
        }
        if (changes.immersiveHoverArea) {
          runtime.windowManager.setImmersiveHoverArea(settings.immersiveHoverArea)
        }
        if (changes.immersiveHoverCenterAnchor) {
          runtime.windowManager.setImmersiveHoverCenterAnchor(settings.immersiveHoverCenterAnchor)
        }
        if (changes.immersiveToolbarHideDelayMs) {
          runtime.windowManager.setImmersiveToolbarHideDelayMs(settings.immersiveToolbarHideDelayMs)
        }
        // The handle overlay bakes in the current theme (pill colour), the localised shortcut
        // tip and the onboarding-gated anchor, and none of setTheme / setLanguage /
        // setOnboardingActive re-syncs it — see shouldResyncImmersiveHandle().
        if (shouldResyncImmersiveHandle(changes)) {
          runtime.syncImmersiveHandleOverlay()
        }
        if (changes.homePage) {
          runtime.windowManager.setHomePage(settings.homePage)
        }
        if (changes.gameEntry) {
          runtime.syncGameEntry({ navigateIfChanged: true })
        }
        if (changes.addressBar) {
          runtime.companionWindows.syncAddressBarSettings()
        }
        if (changes.topChromeLayout) {
          runtime.windowManager.syncTopChromeLayout(
            settings.topChromeOrder,
            settings.topChromeTier,
            { animate: true },
          )
          runtime.companionWindows.syncTopChromeSettings({ animate: true })
        }
        if (changes.companionToolbarPrefs) {
          runtime.companionWindows.syncToolbarPrefs()
        }
      }
      if (changes.theme) {
        applyMacDockIcon(settings.theme)
        syncNativeTheme(settings.theme)
      }
      if (changes.keepRunningInBackground) {
        backgroundPowerBlocker?.sync(settings.keepRunningInBackground)
      }
      if (changes.windowOpacity) {
        windowOpacityController?.updateConfig({
          windowOpacity: settings.windowOpacity,
          onlyWhenUnfocused: settings.windowOpacityOnlyWhenUnfocused,
        })
      }
      if (changes.language) {
        bookmarkManager?.syncLanguage()
        syncMacApplicationMenu(settings.language)
      }
    },
  })
  appSettingsManager.initBossKey()

  const initialSettings = appSettingsManager.getSettings()
  prevSettings = initialSettings
  applyMacDockIcon(initialSettings.theme)
  syncNativeTheme(initialSettings.theme)
  diagnostics.setSettingEnabled(initialSettings.debugMode)

  function getAllSavedFaviconSites(): QuickSiteItem[] {
    const bookmarkSites = bookmarkManager?.getExternalQuickSites() ?? []
    const legacyQuickSites = appSettingsManager?.getSettings().addressBarQuickSites ?? []
    return [...bookmarkSites, ...legacyQuickSites]
  }

  // Lazy by construction: no disk or network work until the first cache access, and the
  // shell broadcast is debounced so one warm-up batch produces a single renderer update.
  quickSiteFaviconService = new QuickSiteFaviconService({
    userDataDir,
    getQuickSites: getAllSavedFaviconSites,
    onCorruptStorage: reportCorruptStorage,
    onChanged: (map) => {
      broadcastToAllShells(IPC_CHANNELS.QUICK_SITE_FAVICONS_CHANGED, map)
      for (const runtime of runtimes.values()) {
        runtime.syncCompanionBookmarks()
      }
    },
  })

  function getCurrentCacheDirRisk(): CacheDirRiskInfo | null {
    const activeDir = engineManager?.getInfo().detectedCacheDir ?? ''
    if (!activeDir) return null
    return assessCacheDirRisk({
      cacheDir: activeDir,
      isPackaged: app.isPackaged,
      platform: process.platform,
      execPath: process.execPath,
      userDataDir,
    })
  }

  function buildUpdateDialogSnapshot(): UpdateDialogSnapshot {
    const settings = appSettingsManager?.getSettings()
    return {
      state: updaterManager
        ? updaterManager.getState()
        : {
            phase: 'idle',
            currentVersion: resolveAppVersion(appRootDir),
            availableVersion: null,
            releaseDate: null,
            releaseNotes: null,
            progress: null,
            canAutoInstall: false,
            installMode: 'none',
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
          },
      theme: settings?.theme ?? 'light',
      language: settings?.language ?? 'zh',
      cacheDirRisk: getCurrentCacheDirRisk(),
    }
  }

  // Initialize before EngineManager.start() so upgrade detection reads existing
  // engine/config.json cleanly and pre-spawn OS proxy resolution can seed Go's boot config.
  managedProxyManager = new ManagedProxyManager({
    userDataDir,
    getEngineInfo: () => engineManager!.getInfo(),
    onCorruptStorage: reportCorruptStorage,
    onStateChanged: (state) => {
      diagnostics.record({
        category: 'engine',
        event: 'managed-proxy-changed',
        data: {
          appliedMode: state.appliedMode,
          appliedUpstreamProxy: state.appliedUpstreamProxy,
          appliedDirectMode: state.appliedDirectMode,
          followSystemProxy: state.followSystemProxy,
          noteCode: state.noteCode,
        },
      })
      broadcastToAllShells(IPC_CHANNELS.ENGINE_MANAGED_PROXY_CHANGED, state)
    },
  })

  engineManager = new EngineManager({
    userDataDir,
    resourcesPath: process.resourcesPath,
    appRootDir,
    runtimeEnv: {
      isPackaged: app.isPackaged,
      platform: process.platform,
      execPath: process.execPath,
    },
    diagnosticsSink: diagnostics.getSink(),
    deps: {
      attachPortCheckFn: benchProbe?.disableAttach ? async () => false : isTcpPortOpen,
      fastProbeFn: probeConfigReady,
      statusDetailFn: probeRunningEngine,
      resolveInitialUpstreamFn: (selfPorts) =>
        managedProxyManager?.resolveInitialUpstreamForSpawn(selfPorts) ?? Promise.resolve(null),
    },
  })
  engineManager.setOnUnexpectedExit(() => {
    void recoverEngine('unexpected-exit')
  })
  engineManager.setOnInfoChanged((info) => {
    broadcastToAllShells(IPC_CHANNELS.ENGINE_INFO_CHANGED, info)
    if (updaterManager && updateDialogWindow?.isOpen()) {
      updateDialogWindow.pushSnapshot(buildUpdateDialogSnapshot())
    }
  })

  const engineStartPromise = engineManager.start().catch((err) => {
    // Allow shell UI to launch so user can inspect engine diagnostics
    diagnostics.record({
      category: 'error',
      event: 'engine-bootstrap-failed',
      message: err instanceof Error ? err.message : String(err),
    })
    console.error('[EngineBootstrap] Failed:', err)
    return engineManager!.getInfo()
  })

  backgroundPowerBlocker = new BackgroundPowerBlocker()
  backgroundPowerBlocker.sync(initialSettings.keepRunningInBackground)
  windowOpacityController = new WindowOpacityController({
    windowOpacity: initialSettings.windowOpacity,
    onlyWhenUnfocused: initialSettings.windowOpacityOnlyWhenUnfocused,
    onEffectiveOpacityChanged: (opacity) => {
      const shouldDismissLowOpacityHint = !isLowWindowOpacity(opacity)
      for (const runtime of runtimes.values()) {
        runtime.syncWindowOpacity(opacity)
        if (shouldDismissLowOpacityHint) {
          runtime.dismissToolbarToast(LOW_WINDOW_OPACITY_TOAST_ID)
        }
      }
    },
  })
  syncMacApplicationMenu(initialSettings.language)
  extensionNotificationOverlay = new ExtensionNotificationOverlay({
    preloadDir: path.join(__dirname, '../preload'),
    rendererDir: path.join(__dirname, '../renderer'),
    getAnchorWindow: () => getPrimaryRuntime()?.getMainWindow() ?? null,
    onFocusProfile: (profileId) => {
      runtimes.get(profileId)?.focus()
    },
    theme: initialSettings.theme,
    language: initialSettings.language,
  })
  appOverlayPool.register(extensionNotificationOverlay.toManagedOverlayEntry())

  profileManager = new ProfileManager({
    userDataDir,
    isPrimaryChecker: (id) => id === primaryProfileId,
    // A profile being torn down still owns its directory/partition until dispose() settles.
    isRunningChecker: (id) => runtimes.has(id) || disposingRuntimes.has(id),
    onCorruptStorage: reportCorruptStorage,
    onProfilesChanged: (profiles) => {
      broadcastToAllShells(IPC_CHANNELS.PROFILE_LIST_CHANGED, profiles)
    },
  })
  profileManager.setHibernatedChecker((id) => hibernatedProfiles.has(id) && !runtimes.has(id))

  const getLanguage = () => appSettingsManager?.getSettings().language ?? 'zh'
  bookmarkManager = new BookmarkManager({
    userDataDir,
    getLanguage,
    onCorruptStorage: reportCorruptStorage,
  })
  // One-time lossless migration: move any legacy `addressBarQuickSites` saved in
  // `app-settings.json` into unified top-bar-only bookmarks in `bookmarks.json`.
  // Skip when `bookmarks.json` is frozen (corrupt + quarantine failed) so we neither
  // overwrite the unquarantined file nor drop the legacy quick sites from `app-settings.json`.
  const legacyQuickSites = appSettingsManager.getSettings().addressBarQuickSites
  if (legacyQuickSites.length > 0 && !bookmarkManager.isStorageFrozen()) {
    bookmarkManager.migrateLegacyQuickSites(legacyQuickSites)
    appSettingsManager.setAddressBarQuickSites([])
  }
  gestureManager = new GestureManager({
    userDataDir,
    getLanguage,
    onCorruptStorage: reportCorruptStorage,
    diagnosticsSink: diagnostics.getSink(),
  })
  // macOS trackpad modifier glide: the native monitor is attached only while gestures
  // are enabled and a modifier trigger is selected (see macModifierGesture.ts).
  disposeModifierGestureBinding = bindModifierGestureDispatcher(gestureManager)

  // Shell/window creation must not wait for the engine. The first managed-proxy
  // sync is chained here because syncIfNeeded() is a no-op until mode=spawned.
  engineSessionReady = engineStartPromise.then(async (info) => {
    benchProbe?.markEngineReady(info.mode)
    if (info.mode !== 'unavailable') {
      void engineManager
        ?.getOrLoadPinnedCa({ proxyPort: info.proxyPort, controlPort: info.controlPort })
        .catch(() => {})
      ipcBridge?.wakeSseBridge()
    }
    await managedProxyManager
      ?.syncIfNeeded({ force: true, acceptSeededStartup: true })
      .catch((err) => {
        console.warn('[ManagedProxy] Initial sync failed:', err)
      })
    benchProbe?.mark('sessionReady')
  })

  const coordinator: RuntimeCoordinator = {
    getPrimaryRuntime,
    getRuntime: (id) => runtimes.get(id) ?? null,
    listRuntimes: () => Array.from(runtimes.values()),
    resolveRuntimeBySender,
    openProfile,
    switchProfile,
    setProfileDockMode,
    getEffectiveDockState,
    hibernateProfile,
  }

  caPinningRecovery = new CaPinningRecoveryController({
    engineManager,
    listRuntimes: () => Array.from(runtimes.values()),
    onEngineAvailable: async () => {
      ipcBridge?.wakeSseBridge()
      await managedProxyManager?.syncIfNeeded({ force: true }).catch(() => {})
    },
    diagnosticsSink: diagnostics.getSink(),
  })

  cacheDirMigrationService = new CacheDirMigrationService({
    userDataDir,
    platform: process.platform,
    engineManager,
    assessCacheDirRisk: (dirPath) =>
      assessCacheDirRisk({
        cacheDir: dirPath,
        isPackaged: app.isPackaged,
        platform: process.platform,
        execPath: process.execPath,
        userDataDir,
      }),
    onEngineRestarted: async () => {
      ipcBridge?.wakeSseBridge()
      await managedProxyManager?.syncIfNeeded({ force: true }).catch(() => {})
      const repinRes = await caPinningRecovery?.reconnectAndRepin({
        reason: 'cache-migration',
        reconnectIfUnavailable: false,
      })
      if (repinRes && !repinRes.ok) {
        caPinningRecovery?.scheduleAutoRepin('cache-migration-retry')
      }
    },
    onProgress: (progress) => {
      broadcastToAllShells(IPC_CHANNELS.ENGINE_CACHE_MIGRATION_PROGRESS, progress)
    },
    diagnosticsSink: diagnostics.getSink(),
  })

  const dataManagementService = new DataManagementService({
    userDataDir,
    appSettingsManager,
    bookmarkManager,
    gestureManager,
    profileManager,
    managedProxyManager,
    engineManager,
    quickSiteFaviconService,
    coordinator: {
      getPrimaryRuntime,
      getRuntime: (id) => runtimes.get(id) ?? null,
      listRuntimes: () => Array.from(runtimes.values()),
      openProfile,
      setProfileDockMode: (input) => setProfileDockMode(input, null),
    },
  })

  updateDialogWindow = new UpdateDialogWindow({
    preloadDir: PRELOAD_DIR,
    rendererDir: RENDERER_DIR,
    getParentWindow: () => getPrimaryRuntime()?.getMainWindow() ?? null,
    getSnapshot: () => buildUpdateDialogSnapshot(),
    onAction: async (action, payload) => {
      if (!updaterManager) {
        return { ok: false, error: 'UpdaterManager unavailable' }
      }
      const state = updaterManager.getState()
      switch (action) {
        case 'download': {
          if (state.canAutoInstall || state.selectedAsset) {
            void updaterManager.downloadUpdate().catch(() => {})
            return { ok: true }
          }
          return updaterManager.openDownloadPage()
        }
        case 'cancel-download':
          updaterManager.cancelDownload()
          return { ok: true }
        case 'open-page':
          return updaterManager.openDownloadPage()
        case 'not-now':
          updaterManager.dismissUpdate()
          return { ok: true }
        case 'skip':
          updaterManager.skipVersion()
          return { ok: true }
        case 'install':
          if (cacheDirMigrationService?.isRunning()) {
            return { ok: false, error: 'A cache migration is currently in progress' }
          }
          return updaterManager.installUpdate()
        case 'open-downloaded':
          return updaterManager.openDownloadedFile()
        case 'reveal-downloaded':
          return updaterManager.revealDownloadedFile()
        case 'copy-asset-url': {
          const res = updaterManager.copyAssetDownloadUrl(payload?.assetUrl)
          return { ok: res.ok, error: res.error }
        }
        case 'open-asset-url':
          return updaterManager.openAssetDownloadUrl(payload?.assetUrl)
        case 'retry': {
          if (state.availableVersion && (state.canAutoInstall || state.selectedAsset)) {
            void updaterManager.downloadUpdate().catch(() => {})
          } else {
            void updaterManager.checkForUpdates({ manual: true }).catch(() => {})
          }
          return { ok: true }
        }
        case 'close':
          if (state.phase === 'available') {
            updaterManager.dismissUpdate()
          }
          return { ok: true }
      }
    },
  })
  appOverlayPool.register(updateDialogWindow.toManagedOverlayEntry())

  updaterManager = new UpdaterManager({
    currentVersion: resolveAppVersion(appRootDir),
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    execPath: process.execPath,
    downloadsPath: app.getPath('downloads'),
    userDataPath: userDataDir,
    getAutoCheckUpdates: () => appSettingsManager?.getSettings().autoCheckUpdates ?? true,
    getIgnoredVersion: () => appSettingsManager?.getSettings().ignoredUpdateVersion ?? null,
    setIgnoredVersion: (version) => {
      appSettingsManager?.setIgnoredUpdateVersion(version)
    },
    getLanguage,
    getParentWindow: () => getPrimaryRuntime()?.getMainWindow() ?? null,
    getCacheDirRisk: getCurrentCacheDirRisk,
    fetchFn: createElectronManualRedirectFetch({
      fallbackFetch: net.fetch.bind(net),
      netRequest: net.request.bind(net),
    }) as typeof fetch,
    copyTextFn: (text) => clipboard.writeText(text),
    openPathFn: (targetPath) => shell.openPath(targetPath),
    showItemInFolderFn: (targetPath) => shell.showItemInFolder(targetPath),
    showPromptDialogFn: () =>
      appSettingsManager?.isBossKeyHidden()
        ? Promise.resolve('not-now')
        : updateDialogWindow
          ? updateDialogWindow.prompt()
          : Promise.resolve('not-now'),
    onStateChanged: (state) => {
      broadcastToAllShells(IPC_CHANNELS.UPDATE_STATE_CHANGED, state)
      updateDialogWindow?.pushSnapshot(buildUpdateDialogSnapshot())
    },
    onBeforeInstallShutdown: async () => {
      isInstallingUpdate = true
      await shutdown({ keepUpdaterAlive: true })
      const fallbackQuitTimer = setTimeout(() => {
        if (isInstallingUpdate && runtimes.size === 0) {
          app.quit()
        }
      }, 5000)
      fallbackQuitTimer.unref?.()
    },
    onAfterDetachedLaunch: () => {
      app.exit(0)
    },
  })

  ipcBridge = new IpcBridge({
    engineManager,
    managedProxyManager,
    appSettingsManager,
    profileManager,
    bookmarkManager,
    gestureManager,
    quickSiteFaviconService,
    dataManagementService,
    cacheDirMigrationService,
    extensionNotificationOverlay,
    updateDialogWindow,
    updaterManager,
    coordinator,
    diagnosticsSink: diagnostics.getSink(),
    getFeedbackEnvironment: (senderWindow, senderRuntime) =>
      buildFeedbackEnvironmentInput(senderWindow, senderRuntime),
    exportDiagnosticsReport: (senderWindow) => diagnostics.saveReportToDialog(senderWindow),
    getGpuStatus: (options) => gpuStatusCollector.getStatus(options),
    getAngleOpenGLStartupState: () => angleOpenGLStartupState,
    onRestartApp: () => {
      void restartApplication()
    },
    reconnectEngineAndRepin: (reason) => {
      if (!caPinningRecovery) {
        const fallbackInfo = engineManager?.getInfo() ?? {
          mode: 'unavailable' as const,
          proxyPort: 8124,
          controlPort: 8125,
          binaryPath: null,
          baseDir: '',
          detectedCacheDir: '',
          cacheSource: '',
          caFingerprint256: null,
          error: 'Application is shutting down',
        }
        return Promise.resolve({
          ok: false,
          info: fallbackInfo,
          error: 'Application is shutting down',
        })
      }
      return caPinningRecovery.reconnectAndRepin({ reason })
    },
    onSseStatusObserved: (payload) => caPinningRecovery?.handleObservedStatusPayload(payload),
  })
  ipcBridge.registerHandlers()
  ipcBridge.startSseBridge()

  await engineManager.waitForBootstrapDispatch(150)
  if (isQuitting || !profileManager) return
  const startupProfile = profileManager.getStartupProfile()
  await launchProfileRuntime(startupProfile.id)
  if (isQuitting) return
  benchProbe?.mark('bootstrapDone')
  diagnostics.record({
    category: 'app',
    event: 'startup-timing',
    data: { phase: 'bootstrap-done', atMs: Math.round(process.uptime() * 1000) },
  })
  diagnostics.start()
  if (benchProbe) {
    benchProbe.attachRunner({
      getPrimaryRuntime,
      getRuntimeCount: () => runtimes.size,
      createSecondaryProfile: (name) =>
        profileManager
          ? profileManager.createProfile({ name })
          : { ok: false, profiles: [], error: 'ProfileManager unavailable' },
      openProfile,
      hibernateProfile: (profileId) => hibernateProfile(profileId, null),
      collectProcessMetrics: () => summarizeBenchProcessMetrics(app.getAppMetrics()),
      shutdownAndExit: async (code) => {
        try {
          await shutdown()
        } finally {
          app.exit(code)
        }
      },
    })
  } else {
    updaterManager?.scheduleStartupCheck()
  }

  app.on('browser-window-focus', () => {
    windowOpacityController?.handleWindowFocus()
    void managedProxyManager?.syncIfNeeded().catch(() => {})
  })
  app.on('browser-window-blur', () => {
    windowOpacityController?.handleWindowBlur()
  })

}

async function showEngineFallbackDialog(): Promise<void> {
  if (engineFallbackDialogOpen || isQuitting || isRestarting) return
  engineFallbackDialogOpen = true
  const language = appSettingsManager?.getSettings().language ?? 'zh'
  const parent = getPrimaryRuntime()?.getMainWindow()
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    title: translate(language, 'engineFallback.title'),
    message: translate(language, 'engineFallback.title'),
    detail: translate(language, 'engineFallback.desc'),
    buttons: [
      translate(language, 'engineFallback.keep'),
      translate(language, 'engineFallback.restart'),
    ],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  try {
    const { response } = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options)
    if (response === 1) {
      await restartApplication()
    }
  } finally {
    engineFallbackDialogOpen = false
  }
}

async function restartApplication(): Promise<void> {
  if (isRestarting || isQuitting) return
  isRestarting = true
  diagnostics.record({ category: 'app', event: 'app-restart-requested' })
  try {
    await shutdown({ keepUpdaterAlive: true })
  } finally {
    stripDevRendererUrlForRelaunch({
      isPackaged: app.isPackaged,
      env: process.env,
      hasBuiltRendererIndex: fs.existsSync(path.join(RENDERER_DIR, 'index.html')),
    })
    app.relaunch()
    app.exit(0)
  }
}

async function shutdown(options?: { keepUpdaterAlive?: boolean }): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise
  }
  if (isQuitting) return
  isQuitting = true

  shutdownPromise = (async () => {
    try {
    appSettingsManager?.dispose()
    appSettingsManager = null

    ipcBridge?.dispose()
    ipcBridge = null

    caPinningRecovery?.dispose()
    caPinningRecovery = null

    await cacheDirMigrationService?.dispose()
    cacheDirMigrationService = null

    const activeRuntimes = Array.from(runtimes.values())
    runtimes.clear()
    primaryProfileId = null
    for (const runtime of activeRuntimes) {
      await runtime.dispose().catch(() => {})
    }

    bookmarkManager?.dispose()
    bookmarkManager = null
    // Detach the modifier router before the manager it points at goes away, so no
    // config listener or native monitor can outlive the GestureManager instance.
    disposeModifierGestureBinding?.()
    disposeModifierGestureBinding = null
    gestureManager?.dispose()
    gestureManager = null
    quickSiteFaviconService?.dispose()
    quickSiteFaviconService = null
    if (!options?.keepUpdaterAlive) {
      updaterManager?.dispose()
      updaterManager = null
    }
    backgroundPowerBlocker?.dispose()
    backgroundPowerBlocker = null
    crashDumpController.dispose()
    windowOpacityController?.dispose()
    windowOpacityController = null
    appOverlayPool.disposeAll()
    extensionNotificationOverlay = null
    updateDialogWindow = null

    if (engineManager) {
      await engineManager.stop()
      engineManager = null
    }
    managedProxyManager = null
    } finally {
      shutdownCompleted = true
    }
  })()

  return shutdownPromise
}

if (gotLock) {
  void app.whenReady().then(async () => {
    if (!gotLock) return
    benchProbe?.mark('appReady')
    crashDumpController.schedulePruning()
    applyMacDockIcon()
    void ensureWindowsAppUserModelRegistration(APP_USER_MODEL_ID, APP_DISPLAY_NAME)

    // Register lifecycle hooks before the engine wait so Dock/second-launch
    // events are handled from the very first moment the process is ready.
    app.on('activate', () => {
      if (!bootstrapCompleted) return
      if (runtimes.size === 0 && !switchingProfile && profileManager) {
        void launchProfileRuntime(profileManager.getStartupProfile().id)
      } else if (runtimes.size > 0 && !appSettingsManager?.isBossKeyHidden()) {
        getPrimaryRuntime()?.focus()
      }
    })
    app.on('second-instance', () => {
      if (!bootstrapCompleted) return
      if (appSettingsManager?.isBossKeyHidden()) {
        handleBossKeyTriggered()
      }
      getPrimaryRuntime()?.focus()
    })

    await bootstrap()
    bootstrapCompleted = true
  })

  app.on('will-quit', () => {
    updateDialogWindow?.dispose()
    updateDialogWindow = null
    updaterManager?.dispose()
    updaterManager = null
    backgroundPowerBlocker?.dispose()
    backgroundPowerBlocker = null
    crashDumpController.dispose()
    windowOpacityController?.dispose()
    windowOpacityController = null
    appSettingsManager?.dispose()
    bookmarkManager?.dispose()
    gestureManager?.dispose()
  })

  app.on('before-quit', (event) => {
    // An update installer owns the quit sequence; never intercept it there.
    if (isInstallingUpdate) return
    // Suppress the quit until asynchronous teardown has actually finished. A second quit request
    // (window close, second-instance, menu) must not abort the in-flight cleanup.
    if (!shutdownCompleted) {
      event.preventDefault()
    }
    if (shutdownPromise) return
    // If any teardown await hangs (extension bridge, engine sidecar), make
    // sure the process still exits instead of leaving an orphaned instance
    // holding the single-instance lock.
    const forceQuitTimer = setTimeout(() => app.exit(0), 8000)
    forceQuitTimer.unref?.()
    void shutdown().finally(() => {
      clearTimeout(forceQuitTimer)
      app.exit(0)
    })
  })

  app.on('window-all-closed', () => {
    // During update installation, shutdown() closes windows to release locks before
    // electron-updater's quitAndInstall() spawns the installer and calls app.quit().
    // Skip re-entrant quits while shutdown/restart is already tearing down.
    if (switchingProfile || isInstallingUpdate || isQuitting || isRestarting) return
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
