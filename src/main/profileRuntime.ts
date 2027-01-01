import fs from 'node:fs'
import {
  BrowserWindow,
  dialog,
  shell,
  type BaseWindow,
  type MessageBoxOptions,
  type WebContents,
} from 'electron'
import type { FeedbackRuntimeSummary } from '@shared/feedback'
import { translate } from '@shared/i18n'
import { getImmersiveModeShortcutLabel } from '@shared/platform'
import { extractCompanionToolbarPrefs } from '@shared/toolbar'
import {
  isMobileGameEntry,
  resolveCompanionStartPageUrl,
  type AppLanguage,
  type AppTheme,
  type DownloadItemInfo,
  type GameEntryId,
  type ImmersiveToolbarTriggerMode,
  type ProfileInfo,
} from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppSettingsManager } from './appSettingsManager'
import type { BookmarkManager } from './bookmarkManager'
import type { BookmarkOverflowMenuWindow } from './bookmarkOverflowMenuWindow'
import type { StartupTimingSummary } from './benchProbe'
import { CompanionWindowManager } from './companionWindow'
import type { LocalCaBundle } from './certVerifier'
import { DownloadManager } from './downloadManager'
import type { EngineManager } from './engineManager'
import { GENERIC_EXTENSION_COMPAT_PROFILE } from './extensionCompatProfile'
import {
  CapabilityNoticeTracker,
  formatCapabilityNotice,
  type CapabilityNoticeTarget,
} from './extensionCapabilityNotice'
import { ExtensionHostBridge } from './extensionHostBridge'
import { ExtensionRegistry } from './extensionRegistry'
import {
  DEFAULT_EXTENSION_STARTUP_NAVIGATION_GATE_MS,
  prepareGatedExtensionTasks,
  runExtensionHostInitialization,
  waitForExtensionStartupBeforeNavigation,
} from './extensionHostStartup'
import { isGBFGamePageUrl } from './gbfDomains'
import {
  MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID,
  MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS,
  MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID,
  MobageGoogleLoginHintCoordinator,
  resolvePopupToastAnchorBounds,
} from './mobageGoogleLoginHint'
import { FloatingBallManager } from './floatingBallManager'
import { GameSurfaceOverlay } from './gameSurfaceOverlay'
import { GameSessionController } from './gameSession'
import type { GestureManager } from './gestureManager'
import {
  cancelModifierGesture,
  registerModifierGestureTarget,
  setModifierGestureInputFocused,
} from './macModifierGesture'
import {
  dispatchToolbarToast,
  TopToastOverlay,
  type TopToastShowOptions,
} from './topToastOverlay'
import { ImmersiveHandleOverlay } from './immersiveHandleOverlay'
import { TarouExtensionHost } from './tarouExtensionHost'
import type { ExtensionNotificationOverlay } from './extensionNotificationOverlay'
import { CustomExtensionHost } from './customExtensionHost'
import type { DiagnosticsSink } from './diagnostics'
import type { CorruptJsonFileReport } from './atomicFile'
import type { QuickSiteFaviconService } from './quickSiteFaviconService'
import { UserscriptHost } from './userscriptHost'
import { ToolPanelWindow } from './toolPanelWindow'
import { WindowDockManager } from './windowDockManager'
import { WindowManager } from './windowManager'
import { toManagedOverlayEntry } from './window/overlayLifecyclePool'
import { PopupToastOverlayPool } from './window/popupToastOverlayPool'
import { configureGameSession } from './sessionStartup'
import { dispatchBeforeMouseKeymap } from './mouseKeymapHelper'

export const TAROU_RELOAD_NEEDED_TOAST_ID = 'tarou-reload-required'
export const TAROU_RELOAD_NEEDED_ACTION_ID = 'reload-gbf-for-tarou'
const TAROU_RELOAD_NEEDED_TOAST_DURATION_MS = 7000

export interface ProfileRuntimeFactories {
  createSessionController: (...args: ConstructorParameters<typeof GameSessionController>) => GameSessionController
  createDownloadManager: (...args: ConstructorParameters<typeof DownloadManager>) => DownloadManager
  createWindowDockManager: (...args: ConstructorParameters<typeof WindowDockManager>) => WindowDockManager
  createWindowManager: (...args: ConstructorParameters<typeof WindowManager>) => WindowManager
  createToolPanelWindow: (...args: ConstructorParameters<typeof ToolPanelWindow>) => ToolPanelWindow
  createFloatingBallManager: (...args: ConstructorParameters<typeof FloatingBallManager>) => FloatingBallManager
  createCompanionWindows: (...args: ConstructorParameters<typeof CompanionWindowManager>) => CompanionWindowManager
  createExtensionBridge: (...args: ConstructorParameters<typeof ExtensionHostBridge>) => ExtensionHostBridge
  createExtensionRegistry: (...args: ConstructorParameters<typeof ExtensionRegistry>) => ExtensionRegistry
  createTarouHost: (...args: ConstructorParameters<typeof TarouExtensionHost>) => TarouExtensionHost
  createCustomExtensionHost: (...args: ConstructorParameters<typeof CustomExtensionHost>) => CustomExtensionHost
  createUserscriptHost: (...args: ConstructorParameters<typeof UserscriptHost>) => UserscriptHost
  createGameSurfaceOverlay: (...args: ConstructorParameters<typeof GameSurfaceOverlay>) => GameSurfaceOverlay
  createTopToastOverlay: (...args: ConstructorParameters<typeof TopToastOverlay>) => TopToastOverlay
  createImmersiveHandleOverlay: (...args: ConstructorParameters<typeof ImmersiveHandleOverlay>) => ImmersiveHandleOverlay
}

export interface ProfileRuntimeOptions {
  profile: ProfileInfo
  profileDataDir: string
  appRootDir: string
  preloadDir: string
  rendererDir: string
  engineManager: EngineManager
  appSettingsManager: AppSettingsManager
  bookmarkManager: BookmarkManager
  bookmarkOverflowMenu?: BookmarkOverflowMenuWindow
  gestureManager: GestureManager
  extensionNotificationOverlay?: ExtensionNotificationOverlay
  /**
   * App-level quick-site favicon cache. Optional so headless tests can build a runtime
   * without touching the user data directory.
   */
  quickSiteFaviconService?: QuickSiteFaviconService
  onClosed?: (profileId: string, closedByDispose: boolean) => void
  onToolPanelShown?: (win: BrowserWindow) => void
  onToolPanelHidden?: (win: BrowserWindow) => void
  getEffectiveWindowOpacity?: () => number
  onWindowFocusChanged?: (focused: boolean) => void
  onSessionConfigureFailed?: (error: unknown) => void
  diagnosticsSink?: DiagnosticsSink
  /**
   * Resolves once the engine is settled and startup proxies are applied.
   * The shell is created before this resolves; game navigation waits for it.
   */
  engineReadyForSession?: Promise<void>
  /**
   * Optional loopback URL override used exclusively by unpackaged local benchmark runs
   * so startup/multi-window benchmarks never navigate to external game hosts.
   */
  startupNavigationUrl?: string
  /** Optional observer invoked once when initial game document `did-finish-load` fires. */
  onStartupSummary?: (summary: StartupTimingSummary) => void
  /**
   * Optional dependency factories for behavioural lifecycle tests without changing
   * production instantiation order or defaults.
   */
  factories?: Partial<ProfileRuntimeFactories>
}

export class ProfileRuntime {
  readonly profileId: string
  profile: ProfileInfo
  readonly profileDataDir: string
  readonly sessionCtrl: GameSessionController
  readonly windowDockManager: WindowDockManager
  readonly windowManager: WindowManager
  readonly toolPanelWindow: ToolPanelWindow
  readonly companionWindows: CompanionWindowManager
  readonly extensionBridge: ExtensionHostBridge
  readonly extensionRegistry: ExtensionRegistry
  readonly tarouHost: TarouExtensionHost
  readonly customExtensionHost: CustomExtensionHost
  readonly userscriptHost: UserscriptHost
  readonly floatingBallManager: FloatingBallManager
  readonly gameSurfaceOverlay: GameSurfaceOverlay
  readonly topToastOverlay: TopToastOverlay
  readonly immersiveHandleOverlay: ImmersiveHandleOverlay
  readonly downloadManager: DownloadManager

  private readonly engineManager: EngineManager
  private readonly appSettingsManager: AppSettingsManager
  private readonly bookmarkManager: BookmarkManager
  private readonly gestureManager: GestureManager
  private readonly extensionNotificationOverlay?: ExtensionNotificationOverlay
  private readonly onClosed?: (profileId: string, closedByDispose: boolean) => void
  private readonly getEffectiveWindowOpacity?: () => number
  private readonly onWindowFocusChanged?: (focused: boolean) => void
  private readonly onSessionConfigureFailed?: (error: unknown) => void
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly engineReadyForSession?: Promise<void>
  private readonly startupNavigationUrl?: string
  private readonly onStartupSummary?: (summary: StartupTimingSummary) => void
  private readonly reportCorruptStorage = (report: CorruptJsonFileReport): void => {
    this.diagnosticsSink?.({
      category: 'app',
      event: 'storage-corrupt-quarantined',
      message: `${report.filePath} (${report.reason})`,
      data: { quarantinedPath: report.quarantinedPath, profileId: this.profileId },
    })
  }
  private readonly capabilityNoticeTracker = new CapabilityNoticeTracker()
  private readonly mobageGoogleLoginHint: MobageGoogleLoginHintCoordinator
  private readonly popupToastPool: PopupToastOverlayPool
  private readonly startupAbortController = new AbortController()
  private started = false
  private startupEngineWaitMs = 0
  private startupWindowsCreatedMs = 0
  private disposed = false
  private disposePromise: Promise<void> | null = null
  private closeInitiatedByDispose = false
  private taskbarDownloadProgressActive = false
  private disposeModifierGesture: (() => void) | null = null

  constructor(options: ProfileRuntimeOptions) {
    this.profile = { ...options.profile }
    this.profileId = options.profile.id
    this.profileDataDir = options.profileDataDir
    this.engineManager = options.engineManager
    this.appSettingsManager = options.appSettingsManager
    this.bookmarkManager = options.bookmarkManager
    this.gestureManager = options.gestureManager
    this.extensionNotificationOverlay = options.extensionNotificationOverlay
    this.onClosed = options.onClosed
    this.getEffectiveWindowOpacity = options.getEffectiveWindowOpacity
    this.onWindowFocusChanged = options.onWindowFocusChanged
    this.onSessionConfigureFailed = options.onSessionConfigureFailed
    this.diagnosticsSink = options.diagnosticsSink
    this.mobageGoogleLoginHint = new MobageGoogleLoginHintCoordinator({
      onDiagnostic: options.diagnosticsSink,
    })
    this.engineReadyForSession = options.engineReadyForSession
    this.startupNavigationUrl = options.startupNavigationUrl
    this.onStartupSummary = options.onStartupSummary

    fs.mkdirSync(this.profileDataDir, { recursive: true })
    const f = options.factories

    const initialGameEntry = this.getEffectiveGameEntry()
    const sessionCtrlOpts = {
      onDiagnostics: options.diagnosticsSink,
      canAllowUserscriptClipboard: (
        targetUrl: string,
        details?: { embeddingOrigin?: string; isMainFrame?: boolean },
      ) => this.userscriptHost?.canAllowClipboardAccess(targetUrl, details) ?? false,
      initialGameEntry,
      initialMobileUaMode: isMobileGameEntry(initialGameEntry),
    }
    this.sessionCtrl = f?.createSessionController
      ? f.createSessionController(this.profile.partition, sessionCtrlOpts)
      : new GameSessionController(this.profile.partition, sessionCtrlOpts)

    const downloadManagerOpts = {
      onChanged: (items: DownloadItemInfo[]) => {
        this.sendToShell(IPC_CHANNELS.DOWNLOADS_CHANGED, items)
        this.syncDownloadTaskbarProgress(items)
      },
      onLifecycleEvent: ({
        type,
        item,
      }: {
        type: 'started' | 'completed' | 'interrupted'
        item: DownloadItemInfo
      }) => {
        const lang = this.appSettingsManager.getSettings().language
        const key =
          type === 'started'
            ? 'menus.downloads.toastStarted'
            : type === 'completed'
              ? 'menus.downloads.toastCompleted'
              : 'menus.downloads.toastInterrupted'
        this.notifyToolbarToast({
          title: translate(lang, 'menus.downloads.toastTitle'),
          message: translate(lang, key, { name: item.filename }),
        })
      },
      onOriginResolved: (sourceWc: unknown) => {
        if (!sourceWc || typeof sourceWc !== 'object') return
        const wc = sourceWc as WebContents
        if (wc.isDestroyed()) return
        const win = BrowserWindow.fromWebContents(wc)
        if (!win || win.isDestroyed()) return
        if (win === this.windowManager.getMainWindow()) return
        if (win.webContents !== wc) return
        const currentUrl = wc.getURL()
        if (currentUrl && currentUrl !== 'about:blank') return
        if (wc.navigationHistory?.canGoBack()) return
        win.close()
      },
    }
    this.downloadManager = f?.createDownloadManager
      ? f.createDownloadManager(downloadManagerOpts)
      : new DownloadManager(downloadManagerOpts)
    this.downloadManager.attachSession(this.sessionCtrl.getSession())

    const dockManagerOpts = {
      profileDataDir: this.profileDataDir,
      diagnosticsSink: options.diagnosticsSink,
      onCorruptStorage: this.reportCorruptStorage,
      isAutoSnapEnabled: () =>
        this.appSettingsManager.getSetting?.('windowAutoSnapEnabled') ??
        this.appSettingsManager.getSettings().windowAutoSnapEnabled,
    }
    this.windowDockManager = f?.createWindowDockManager
      ? f.createWindowDockManager(dockManagerOpts)
      : new WindowDockManager(dockManagerOpts)

    const windowManagerOpts: ConstructorParameters<typeof WindowManager>[0] = {
      profileDataDir: this.profileDataDir,
      profile: this.profile,
      partition: this.profile.partition,
      gameEntry: this.getEffectiveGameEntry(),
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      appSettingsManager: this.appSettingsManager,
      diagnosticsSink: options.diagnosticsSink,
      getExtensionCompatProfile: () => this.extensionBridge.getCompatProfile(),
      getGameSession: () => this.sessionCtrl.getSession(),
      onCompanionOpenRequested: (url) => {
        if (url) {
          this.companionWindows.open({ url })
          return
        }
        this.openDefaultCompanionWindow()
      },
      onAlwaysOnTopChanged: (alwaysOnTop) => {
        this.windowDockManager.syncAlwaysOnTop(alwaysOnTop)
        this.extensionBridge.syncPopupsAlwaysOnTop(alwaysOnTop)
        this.companionWindows.syncAlwaysOnTop(alwaysOnTop)
      },
      initialWindowOpacity: this.getEffectiveWindowOpacity?.() ?? 1,
      onWindowFocusChanged: (focused) => {
        this.onWindowFocusChanged?.(focused)
      },
      onDisplayMetricsChanged: () => {
        this.windowDockManager.handleDisplayMetricsChanged()
      },
      onGreeAuthPreconnectRequested: () => {
        this.sessionCtrl.preconnectGreeAuthOrigins()
      },
      onPageFaviconUpdated: (pageUrl, favicons, session) => {
        options.quickSiteFaviconService?.observePageFavicons(pageUrl, favicons, session)
      },
    }
    this.windowManager = f?.createWindowManager
      ? f.createWindowManager(windowManagerOpts)
      : new WindowManager(windowManagerOpts)

    const initialLayout = this.windowManager.getLayoutState()
    const initialSettings = this.appSettingsManager.getSettings()
    const toolPanelOpts = {
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      dockManager: this.windowDockManager,
      profile: this.profile,
      theme: initialSettings.theme,
      language: initialSettings.language,
      gameEntry: this.getEffectiveGameEntry(),
      initialWidth: initialLayout.rightWidth,
      initialActiveTab: initialLayout.activeTab,
      initialPrimaryManageOpen: initialLayout.tarouManageOpen,
      initialVisible: !initialLayout.rightCollapsed,
      alwaysOnTop: initialLayout.alwaysOnTop,
      windowOpacity: this.getEffectiveWindowOpacity?.() ?? 1,
      keepRunningInBackground: initialSettings.keepRunningInBackground,
      primarySidePanelAudioEnabled: false,
      getGameMuted: () => this.windowManager.getLayoutState().isMuted,
      getGameTabInfo: () => this.windowManager.getGameTabInfo(),
      navigateGame: (url: string) => this.windowManager.navigate(url),
      getExtensionCompatProfile: () => this.extensionBridge.getCompatProfile(),
      onCompanionOpenRequested: (url?: string) => {
        if (url) {
          this.companionWindows.open({ url })
          return
        }
        this.openDefaultCompanionWindow()
      },
      onUserHidden: () => {
        this.windowManager.markUserHiddenToolPanel()
      },
      onShown: options.onToolPanelShown,
      onHidden: options.onToolPanelHidden,
      onPanelWidthCommitted: (width: number) => {
        this.windowManager.setRightWidth(width, { fromPanelWindow: true })
      },
      onBeforeSidePanelExpand: () => {
        this.extensionBridge.closeWindowPanelPopups()
      },
      onToggleImmersiveMode: () => {
        this.windowManager.toggleImmersiveMode()
      },
      onToggleAlwaysOnTop: () => {
        this.windowManager.toggleAlwaysOnTop({ fromShortcut: true })
      },
      onResetWindowOpacity: () => {
        this.windowManager.resetWindowOpacity({ fromShortcut: true })
      },
      onFocusAddressBar: () => {
        this.windowManager.focusAddressBar()
      },
      onHardReloadGame: () => {
        this.windowManager.reloadIgnoringCache()
      },
      onBeforeInputEvent: (input: Electron.Input, source: 'game' | 'shell') =>
        this.bookmarkManager.handleBeforeInputEvent(input, source, this.profileId) ||
        this.floatingBallManager.handleBeforeInputEvent(input, source, this.profileId),
      onWindowFocusChanged: (focused: boolean) => {
        this.onWindowFocusChanged?.(focused)
      },
      trackPopupWindow: (popup: BrowserWindow, opts?: { usesAppIcon?: boolean }) => {
        this.windowManager.trackPopupWindow(popup, opts)
      },
      playAudioFallback: (audioUrl: string, volume?: number) => {
        this.windowManager.playAudioFallback(audioUrl, volume)
      },
      diagnosticsSink: options.diagnosticsSink,
    }
    this.toolPanelWindow = f?.createToolPanelWindow
      ? f.createToolPanelWindow(toolPanelOpts)
      : new ToolPanelWindow(toolPanelOpts)
    this.windowManager.setToolPanelDelegate(this.toolPanelWindow)

    const floatingBallOpts = {
      profileDataDir: this.profileDataDir,
      persistDebounceMs: 150,
      getLanguage: () => this.appSettingsManager.getSettings().language,
      getTheme: () => this.appSettingsManager.getSettings().theme,
      onCorruptStorage: this.reportCorruptStorage,
      onStateChanged: (state: ReturnType<FloatingBallManager['getState']>) => {
        this.sendToShell(IPC_CHANNELS.FLOATING_BALL_STATE_CHANGED, state)
        this.companionWindows?.syncFloatingBalls()
      },
    }
    this.floatingBallManager = f?.createFloatingBallManager
      ? f.createFloatingBallManager(floatingBallOpts)
      : new FloatingBallManager(floatingBallOpts)

    const companionOpts: ConstructorParameters<typeof CompanionWindowManager>[0] = {
      profile: this.profile,
      partition: this.profile.partition,
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      dockManager: this.windowDockManager,
      bookmarkManager: this.bookmarkManager,
      bookmarkOverflowMenu: options.bookmarkOverflowMenu,
      floatingBallManager: this.floatingBallManager,
      gestureManager: this.gestureManager,
      getLanguage: () => this.appSettingsManager.getSettings().language,
      getTheme: () => this.appSettingsManager.getSettings().theme,
      getDefaultGameEntry: () => this.getEffectiveGameEntry(),
      getAnchorWindow: () => this.windowManager.getMainWindow(),
      getDefaultZoomFactor: () => this.windowManager.getLayoutState().gameZoomFactor,
      getDefaultAlwaysOnTop: () => this.windowManager.getLayoutState().alwaysOnTop,
      getDefaultWindowOpacity: () => this.getEffectiveWindowOpacity?.() ?? 1,
      onResetWindowOpacity: () => {
        this.windowManager.resetWindowOpacity({ fromShortcut: true })
      },
      onWindowFocusChanged: (focused) => {
        this.onWindowFocusChanged?.(focused)
      },
      getDefaultMobageBarVisible: () => this.windowManager.getLayoutState().mobageBarVisible,
      getDefaultGbfSubmenuVisible: () => this.windowManager.getLayoutState().gbfSubmenuVisible,
      getDefaultMuted: () => {
        const mode =
          this.appSettingsManager.getSetting?.('companionAudioMode') ??
          this.appSettingsManager.getSettings().companionAudioMode
        switch (mode) {
          case 'muted':
            return true
          case 'unmuted':
            return false
          case 'follow-main':
          default:
            return this.windowManager.getPersistedMuteState()
        }
      },
      getDefaultGreeTouchEmulation: () => this.windowManager.getLayoutState().greeTouchEmulation,
      getDefaultGreeFocusEmulation: () => this.windowManager.getLayoutState().greeFocusEmulation,
      getDefaultTopChromeTier: () => this.appSettingsManager.getSettings().topChromeTier,
      getDefaultTopChromeOrder: () => this.appSettingsManager.getSettings().topChromeOrder,
      getCompanionToolbarPrefs: () =>
        extractCompanionToolbarPrefs(this.appSettingsManager.getSettings().topToolbar),
      getCompanionStartPage: () => this.appSettingsManager.getSettings().companionStartPage,
      getAddressBarVisible: () => this.appSettingsManager.getSettings().addressBarVisible,
      getAddressBarSearchEngine: () =>
        this.appSettingsManager.getSettings().addressBarSearchEngine,
      getAddressBarQuickSites: () => this.bookmarkManager.getExternalQuickSites(),
      toggleAddressBarQuickSite: (input) => {
        const res = this.bookmarkManager.toggleExternalQuickSite(input)
        if (res.saved) {
          void options.quickSiteFaviconService?.ensureMissingForSites(
            this.bookmarkManager.getExternalQuickSites(),
          )
        }
        return { added: res.saved }
      },
      applyAddressBarQuickSitePresets: () => {
        this.bookmarkManager.applyExternalQuickSitePresets()
        void options.quickSiteFaviconService?.ensureMissingForSites(
          this.bookmarkManager.getExternalQuickSites(),
        )
      },
      onOpenQuickSitesSettings: () => this.windowManager.openQuickSitesSettings(),
      getQuickSiteIcon: (url) => options.quickSiteFaviconService?.getMenuIcon(url),
      ensureQuickSiteFavicons: (sites) => {
        void options.quickSiteFaviconService?.ensureMissingForSites(sites)
      },
      onPageFaviconUpdated: (pageUrl, favicons, session) => {
        options.quickSiteFaviconService?.observePageFavicons(pageUrl, favicons, session)
      },
      getFaviconDataUrl: (url) =>
        options.quickSiteFaviconService?.getCachedFaviconDataUrl(url) ?? null,
      resolvePageFavicon: (pageUrl, favicons, session) =>
        options.quickSiteFaviconService?.resolvePageFavicon(pageUrl, favicons, session) ??
        Promise.resolve(null),
      getKeepRunningInBackground: () =>
        this.appSettingsManager.getSetting?.('keepRunningInBackground') ??
        this.appSettingsManager.getSettings().keepRunningInBackground,
      getOverlayPersistentWhenUnfocused: () =>
        this.appSettingsManager.getSetting?.('overlayPersistentWhenUnfocused') ??
        this.appSettingsManager.getSettings().overlayPersistentWhenUnfocused,
      getTrackpadSwipeConfig: () => this.appSettingsManager.getTrackpadSwipeConfig(),
      onNavigateMainWindow: (url) => this.windowManager.navigate(url),
      onOpenBookmarkManager: (target) => this.windowManager.openBookmarkManager(target),
      onOpenFloatingBallSettings: () => this.windowManager.openFloatingBallSettings(),
      onMobageGoogleLoginDetected: (sourceWindow) => {
        this.notifyMobageGoogleLoginHint(sourceWindow)
      },
      onOpenPrimaryQuickPanel: () => {
        const status = this.tarouHost.getStatus()
        if (!status.loaded) return
        const gameTabId = this.windowManager.getGameTabInfo().id
        const viewPath = this.extensionBridge.resolveQuickViewPath('WindowPanel', gameTabId)
        if (viewPath) {
          this.extensionBridge.openExtensionPopup(viewPath)
        }
      },
      diagnosticsSink: options.diagnosticsSink,
    }
    this.companionWindows = f?.createCompanionWindows
      ? f.createCompanionWindows(companionOpts)
      : new CompanionWindowManager(companionOpts)
    this.windowManager.setCompanionTouchEmulationSync((syncOptions) => {
      void this.companionWindows.syncGreeTouchEmulation(syncOptions)
    })
    this.windowManager.setCompanionFocusEmulationSync(() => {
      void this.companionWindows.syncGreeFocusEmulation()
    })

    const bridgeOpts = {
      getMainWindow: () => this.windowManager.getMainWindow(),
      getGameSession: () => this.sessionCtrl.getSession(),
      getGameWebContents: () => this.windowManager.getAliveGameWebContents(),
      getGameTabInfo: () => this.windowManager.getGameTabInfo(),
      navigateGame: (url: string) => this.windowManager.navigate(url),
      openCompanionWindow: (url: string) => {
        this.companionWindows.open({ url })
      },
      getDefaultGameEntry: () => this.getEffectiveGameEntry(),
      getSidePanelInfo: () => this.windowManager.getSidePanelInfo(),
      openSidePanel: () => this.windowManager.openSidePanel(),
      onExclusivePopupOpening: () => this.windowManager.closeSidePanelForWindowPanel(),
      playAudioInExtension: (audioUrl: string, volume?: number) => this.windowManager.playAudioInSidePanel(audioUrl, volume),
      getDockManager: () => this.windowDockManager,
      getLanguage: () =>
        this.appSettingsManager.getSetting?.('language') ??
        this.appSettingsManager.getSettings().language,
      getKeepRunningInBackground: () =>
        this.appSettingsManager.getSetting?.('keepRunningInBackground') ??
        this.appSettingsManager.getSettings().keepRunningInBackground,
      // GREE touch/focus emulation shares the same CDP debugger; never detach it out from under them.
      canDetachDebugger: () =>
        !this.windowManager.isMobileTouchEmulationHoldingCdp() &&
        !this.windowManager.isMobileFocusEmulationHoldingCdp(),
      compatProfile: GENERIC_EXTENSION_COMPAT_PROFILE,
      onBadgeChanged: (badgeText: string, extensionId?: string) => {
        if (extensionId && this.customExtensionHost.ownsExtensionId(extensionId)) {
          this.customExtensionHost.setBadgeText(badgeText, extensionId)
          return
        }
        if (!extensionId || extensionId === this.tarouHost.getStatus().extensionId) {
          this.tarouHost.setBadgeText(badgeText)
        }
      },
      onContextMenuItemsChanged: (
        items: Parameters<WindowManager['setExtensionContextMenuItems']>[1],
        extensionName?: string,
        extensionId?: string,
      ) => {
        if (extensionId && this.customExtensionHost.ownsExtensionId(extensionId)) {
          this.windowManager.setExtensionContextMenuItems(extensionId, items, extensionName)
          return
        }
        this.windowManager.setExtensionContextMenuItems(
          extensionId ?? '__tarou__',
          items,
          extensionName,
        )
        const tarouExtId = this.tarouHost.getStatus().extensionId
        if (!extensionId || extensionId === tarouExtId) {
          this.tarouHost.saveContextMenuItems(items)
        }
      },
      onSidePanelOptionsChanged: (extensionId: string) => {
        if (this.customExtensionHost.ownsExtensionId(extensionId)) {
          this.customExtensionHost.refreshRuntimeState(extensionId)
        }
      },
      onNotification: (payload: { title: string; message: string }) => {
        this.notifyToolbarToast(payload)
      },
      showDesktopNotification: (payload: Omit<Parameters<ExtensionNotificationOverlay['push']>[0], 'profileId'>) => {
        this.extensionNotificationOverlay?.push({
          ...payload,
          profileId: this.profileId,
        })
      },
      getNotificationPreferences: () => {
        const settings = this.appSettingsManager.getSettings()
        return {
          inGameToastEnabled: settings.extensionInGameToastEnabled,
          desktopNotificationEnabled: settings.extensionDesktopNotificationEnabled,
        }
      },
    }
    this.extensionBridge = f?.createExtensionBridge
      ? f.createExtensionBridge(bridgeOpts)
      : new ExtensionHostBridge(bridgeOpts)
    this.extensionBridge.setDockManager(this.windowDockManager)

    const registryOpts = {
      bridge: this.extensionBridge,
    }
    this.extensionRegistry = f?.createExtensionRegistry
      ? f.createExtensionRegistry(registryOpts)
      : new ExtensionRegistry(registryOpts)

    const tarouHostOpts = {
      userDataDir: this.profileDataDir,
      appRootDir: options.appRootDir,
      bridge: this.extensionBridge,
      registry: this.extensionRegistry,
      getLanguage: () => this.appSettingsManager.getSettings().language,
      onCorruptStorage: this.reportCorruptStorage,
    }
    this.tarouHost = f?.createTarouHost
      ? f.createTarouHost(tarouHostOpts)
      : new TarouExtensionHost(tarouHostOpts)

    const customExtHostOpts = {
      userDataDir: this.profileDataDir,
      bridge: this.extensionBridge,
      registry: this.extensionRegistry,
      getLanguage: () => this.appSettingsManager.getSettings().language,
      getTarouSourceDir: () => this.tarouHost.getStatus().sourceDir,
      onCorruptStorage: this.reportCorruptStorage,
    }
    this.customExtensionHost = f?.createCustomExtensionHost
      ? f.createCustomExtensionHost(customExtHostOpts)
      : new CustomExtensionHost(customExtHostOpts)

    const userscriptHostOpts = {
      userDataDir: this.profileDataDir,
      getLanguage: () => this.appSettingsManager.getSettings().language,
      onCorruptStorage: this.reportCorruptStorage,
    }
    this.userscriptHost = f?.createUserscriptHost
      ? f.createUserscriptHost(userscriptHostOpts)
      : new UserscriptHost(userscriptHostOpts)
    const initialTarouSound = this.tarouHost.isSoundEnabled()
    this.windowManager.setPrimarySidePanelAudioEnabled(initialTarouSound)
    this.extensionBridge.setPrimaryExtensionAudioEnabled(initialTarouSound)

    const gameSurfaceOverlayOpts = {
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      topSafeInsetPx: 34,
      onBookmarkInteractiveReset: () => this.bookmarkManager.setHoveredIndex(null, this.profileId),
      diagnosticsSink: options.diagnosticsSink,
      diagnosticsLabel: `game-surface-overlay:${this.profileId}`,
    }
    this.gameSurfaceOverlay = f?.createGameSurfaceOverlay
      ? f.createGameSurfaceOverlay(gameSurfaceOverlayOpts)
      : new GameSurfaceOverlay(gameSurfaceOverlayOpts)

    const topToastOverlayOpts = {
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      theme: this.appSettingsManager.getSettings().theme,
      language: this.appSettingsManager.getSettings().language,
    }
    this.topToastOverlay = f?.createTopToastOverlay
      ? f.createTopToastOverlay(topToastOverlayOpts)
      : new TopToastOverlay(topToastOverlayOpts)

    const immersiveHandleOverlayOpts = {
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      onDragStateChanged: (dragging: boolean) => {
        this.windowManager.setImmersiveHandleDragging(dragging)
      },
      onRequestReveal: () => {
        this.windowManager.setImmersiveToolbarRevealed(true)
      },
    }
    this.immersiveHandleOverlay = f?.createImmersiveHandleOverlay
      ? f.createImmersiveHandleOverlay(immersiveHandleOverlayOpts)
      : new ImmersiveHandleOverlay(immersiveHandleOverlayOpts)

    this.popupToastPool = new PopupToastOverlayPool({
      createOverlay: () => {
        const overlayOpts = {
          preloadDir: options.preloadDir,
          rendererDir: options.rendererDir,
          theme: this.getAppThemeFast(),
          language: this.getAppLanguageFast(),
        }
        return f?.createTopToastOverlay
          ? f.createTopToastOverlay(overlayOpts)
          : new TopToastOverlay(overlayOpts)
      },
      getTheme: () => this.getAppThemeFast(),
      getLanguage: () => this.getAppLanguageFast(),
      getOpacity: () => this.getEffectiveWindowOpacity?.() ?? 1,
      getAlwaysOnTop: () => this.windowManager.getLayoutState().alwaysOnTop,
    })

    // Register all profile overlays in the main window's overlay coordinator pool so opacity,
    // always-on-top, theme, language, Boss Key, and teardown stay synchronized from one place.
    this.windowManager.registerOverlay(
      toManagedOverlayEntry('top-toast-overlay', this.topToastOverlay),
    )
    this.windowManager.registerOverlay(this.popupToastPool.toManagedOverlayEntry())
    this.windowManager.registerOverlay(
      toManagedOverlayEntry('game-surface-overlay', this.gameSurfaceOverlay),
    )
    this.windowManager.registerOverlay(
      toManagedOverlayEntry('immersive-handle-overlay', this.immersiveHandleOverlay),
    )
  }

  private async configureSession(
    navigate?: () => void,
    options?: { notifyFailure?: boolean },
  ): Promise<boolean> {
    const result = await configureGameSession({
      sessionCtrl: this.sessionCtrl,
      engineManager: this.engineManager,
      navigate,
      onError: (error) => {
        console.error(`[ProfileRuntime:${this.profileId}] Session configure failed:`, error)
        if (!this.disposed && options?.notifyFailure !== false) {
          this.onSessionConfigureFailed?.(error)
        }
      },
      onDiagnostics: (event, data) => {
        this.diagnosticsSink?.({
          category: 'error',
          event,
          data,
        })
      },
    })
    return result.configured
  }

  /** Called after the engine was restarted: re-apply proxy and CA in place. */
  async handleEngineRecovered(): Promise<boolean> {
    if (this.disposed) return false
    const configured = await this.configureSession(undefined, { notifyFailure: false })
    this.diagnosticsSink?.({
      category: 'engine',
      event: 'session-recovered',
      data: { engineMode: this.engineManager.getInfo().mode, configured },
    })
    return configured
  }

  /** Called when the engine cannot be recovered: fall back to the system network. */
  async handleEngineLost(reason: string): Promise<void> {
    if (this.disposed) return
    await this.sessionCtrl.resetToSystemProxy(reason)
  }

  async start(): Promise<void> {
    if (this.started || this.disposed) return
    this.started = true
    this.diagnosticsSink?.({
      category: 'app',
      event: 'profile-runtime-start',
      data: {
        profileId: this.profileId,
        partition: this.profile.partition,
        gameEntry: this.getEffectiveGameEntry(),
      },
    })

    await this.extensionBridge.start()

    // `dispose()` can run while the bridge is starting (hibernate / account switch).
    // Bail out before touching windows or global registrations for a dead runtime.
    if (this.disposed) return

    this.windowManager.setOnContextMenuAction((menuItemId, extra, extensionId) => {
      this.extensionBridge.dispatchContextMenuClick(menuItemId, extra, extensionId)
    })
    this.windowManager.setOnToastNotification((payload) => {
      this.notifyToolbarToast(payload)
    })
    // Optional call: lifecycle unit tests may supply a partial WindowManager test double.
    this.windowManager.setOnMobageGoogleLoginDetected?.((sourceWindow) => {
      this.notifyMobageGoogleLoginHint(sourceWindow)
    })
    this.windowManager.setOnShouldSuppressContextMenu(
      () =>
        this.gestureManager.shouldSuppressContextMenu(this.profileId) ||
        this.floatingBallManager.shouldSuppressContextMenu(this.profileId),
    )
    this.windowManager.setOnDeferContextMenu((showMenu, options) =>
      this.gestureManager.deferContextMenuIfTracking(showMenu, this.profileId, options),
    )
    this.windowManager.setOnIsGestureEnabled(() => this.gestureManager.isEnabled())
    this.windowManager.setOnGesturePointerEvent((phase) => {
      this.gestureManager.handlePointerEvent(phase, this.profileId, 'mouse')
    })
    this.windowManager.setOnGestureCancel(() => {
      this.gestureManager.cancelActiveGesture(this.profileId)
      this.floatingBallManager.resetInputTracking(this.profileId)
      // Keep the modifier router's in-flight runtime in sync as well (blur / hide /
      // minimize / navigation all funnel through this callback).
      cancelModifierGesture(this.profileId)
    })
    this.windowManager.setOnOverlayBoundsChanged(() => {
      this.bookmarkManager.syncOverlay(this.profileId)
      this.floatingBallManager.syncOverlay(this.profileId)
      this.topToastOverlay.syncBounds(this.windowManager.getTopToastAnchorBounds())
      this.syncImmersiveHandleOverlay()
    })
    this.windowManager.setOnNativeDragEnded(() => {
      this.immersiveHandleOverlay.finishNativeDrag()
    })
    this.windowManager.setOnBeforeInputEvent(
      (input, source) =>
        this.bookmarkManager.handleBeforeInputEvent(input, source, this.profileId) ||
        this.floatingBallManager.handleBeforeInputEvent(input, source, this.profileId),
    )
    this.windowManager.setIsBuiltInF5ReloadDisabled(
      () =>
        this.bookmarkManager.hasNonReloadBookmarkForKey('F5') ||
        this.floatingBallManager.hasActiveKeymap('F5'),
    )
    this.windowManager.setOnBeforeMouseEvent((mouse, source) => {
      if (mouse.type !== 'mouseDown' && mouse.type !== 'mouseUp') {
        return false
      }
      return dispatchBeforeMouseKeymap({
        mouse,
        source,
        runtimeId: this.profileId,
        bookmarkManager: this.bookmarkManager,
        floatingBallManager: this.floatingBallManager,
        deferRightClickToGesture: this.gestureManager.isEnabled(),
      })
    })
    this.windowManager.setOnNativeRightButtonEvent((phase) => {
      this.gestureManager.noteNativeRightButtonEvent(phase, this.profileId)
    })
    this.windowManager.setOnBookmarkAppCommand(
      (baseKey) =>
        this.bookmarkManager.handleAppCommand(baseKey, this.profileId) ||
        this.floatingBallManager.handleAppCommand(baseKey, this.profileId),
    )
    this.windowManager.setOnGameInputFocusReset(() => {
      this.bookmarkManager.setGameInputFocused(false, this.profileId)
      this.floatingBallManager.setGameInputFocused(false, this.profileId)
      this.floatingBallManager.resetInputTracking(this.profileId)
      setModifierGestureInputFocused(this.profileId, false)
    })
    this.windowManager.setOnGameWebContentsBlur(() => {
      this.floatingBallManager.resetInputTracking(this.profileId)
    })
    this.windowManager.setOnGameWebContentsCreated((wc) => {
      this.extensionBridge.attachToGameWebContents(wc)
      wc.on('did-navigate', () => {
        if (!this.companionWindows.hasOpenGbfGameWindow()) {
          this.dismissToolbarToast(TAROU_RELOAD_NEEDED_TOAST_ID)
        }
      })
    })

    this.tarouHost.setOnStatusChange((status) => {
      this.sendToShell(IPC_CHANNELS.TAROU_STATUS_CHANGED, status)
      if (status.loaded) {
        this.announceCapabilityGaps([
          {
            extensionId: status.extensionId,
            extensionName: status.name,
            version: status.version,
            gaps: status.capabilityGaps,
          },
        ])
      }
    })
    this.customExtensionHost.setOnStatusChange((status) => {
      this.sendToShell(IPC_CHANNELS.CUSTOM_EXTENSIONS_STATUS_CHANGED, status)
      this.announceCapabilityGaps(
        status.extensions
          .filter((item) => item.loaded)
          .map((item) => ({
            extensionId: item.extensionId,
            extensionName: item.manifest.name,
            version: item.manifest.version,
            gaps: item.manifest.capabilityGaps,
          })),
      )
    })
    this.userscriptHost.setOnStatusChange((status) => {
      this.sendToShell(IPC_CHANNELS.USERSCRIPTS_STATUS_CHANGED, status)
    })

    this.windowDockManager.setOnStateChanged((dockState) => {
      this.sendToShell(IPC_CHANNELS.DOCK_STATE_CHANGED, dockState)
    })

    // Show the shell immediately; the game view stays on a blank page until the
    // session (proxy + pinned CA) is ready, so login timing stays unchanged.
    const { mainWindow, gameView } = this.windowManager.createWindows({
      deferGameNavigation: true,
    })
    this.windowDockManager.setAnchorWindow(mainWindow)
    if (
      !this.windowManager.isOnboardingActive() &&
      !this.windowManager.getLayoutState().rightCollapsed &&
      !this.windowManager.isInlineToolPanel()
    ) {
      this.toolPanelWindow.show({ focus: false })
    }
    const windowsCreatedAtMs = Math.round(process.uptime() * 1000)
    this.startupWindowsCreatedMs = windowsCreatedAtMs

    this.gameSurfaceOverlay.init(mainWindow)
    this.topToastOverlay.init(mainWindow)
    this.immersiveHandleOverlay.init(mainWindow)
    if (this.windowManager.getLayoutState().alwaysOnTop) {
      this.windowManager.syncOverlaysAlwaysOnTop()
    }
    const initialOpacity = this.getEffectiveWindowOpacity?.() ?? 1
    if (initialOpacity < 1) {
      this.syncWindowOpacity(initialOpacity)
    }

    this.bookmarkManager.registerRuntime(this.profileId, this.gameSurfaceOverlay.bookmarks, {
      getMainWindow: () => this.windowManager.getMainWindow(),
      getOverlayBounds: () => this.windowManager.getGameClipScreenBounds(),
      shouldShowOverlay: () => this.windowManager.shouldShowGameOverlay(),
      getGameScale: () => this.windowManager.getEffectiveGameScale(),
      getCurrentGameUrl: () => this.windowManager.getGameTabInfo().url,
      getFallbackGameEntry: () => this.getEffectiveGameEntry(),
      navigate: (url) => this.windowManager.navigate(url),
      goBack: () => this.windowManager.goBack(),
      goForward: () => this.windowManager.goForward(),
      reload: () => this.windowManager.reload(),
      openBookmarkManager: (editIndex) => this.windowManager.openBookmarkManager(editIndex),
      openInCompanionWindow: (url) => {
        this.companionWindows.open({ url })
      },
      onStateChanged: (state) => {
        this.sendToShell(IPC_CHANNELS.BOOKMARK_STATE_CHANGED, state)
        this.companionWindows.syncBookmarks()
        this.companionWindows.syncAddressBarSettings()
      },
    })

    this.floatingBallManager.registerRuntime(this.profileId, this.gameSurfaceOverlay.floatingBall, {
      getHostWindow: () => this.windowManager.getMainWindow(),
      getOverlayBounds: () => this.windowManager.getGameClipScreenBounds(),
      shouldShowOverlay: () => this.windowManager.shouldShowFloatingBallOverlay(),
      getCurrentGameUrl: () => this.windowManager.getGameTabInfo().url,
      navigate: (url) => this.windowManager.navigate(url),
      reload: () => this.windowManager.reload(),
      openInCompanionWindow: (url) => {
        this.companionWindows.open({ url })
      },
      openFloatingBallSettings: () => this.windowManager.openFloatingBallSettings(),
      showToastFeedback: (payload) => {
        this.notifyToolbarToast(payload)
      },
      popupToolbarMenu: (template, anchorX, anchorY) => {
        this.windowManager.popupToolbarMenu(template, anchorX, anchorY)
      },
    })

    this.gestureManager.registerRuntime(this.profileId, this.gameSurfaceOverlay.gesture, {
      getOverlayBounds: () => this.windowManager.getGameClipScreenBounds(),
      getCurrentGameUrl: () => this.windowManager.getGameTabInfo().url,
      getFallbackGameEntry: () => this.getEffectiveGameEntry(),
      goBack: () => this.windowManager.goBack(),
      goForward: () => this.windowManager.goForward(),
      reload: () => this.windowManager.reload(),
      navigate: (url) => this.windowManager.navigate(url),
      toggleMute: () => {
        this.windowManager.toggleMute()
      },
      toggleRightCollapse: () => {
        this.windowManager.toggleRightCollapse()
      },
      toggleMobageBar: () => {
        this.windowManager.toggleMobageBar()
      },
      toggleGbfSubmenu: () => {
        this.windowManager.toggleGbfSubmenu()
      },
      toggleAlwaysOnTop: () => {
        this.windowManager.toggleAlwaysOnTop()
      },
      openTarouWindowPanel: () => {
        const status = this.tarouHost.getStatus()
        if (!status.loaded) return
        const gameTabId = this.windowManager.getGameTabInfo().id
        const windowPanelPath =
          this.extensionBridge.resolveQuickViewPath('WindowPanel', gameTabId) ??
          `src/views/popup/main.html?WindowPanel${gameTabId}`
        this.extensionBridge.openExtensionPopup(windowPanelPath)
      },
      openCompanionWindow: () => {
        this.openDefaultCompanionWindow()
      },
      onConfigChanged: (config) => {
        this.sendToShell(IPC_CHANNELS.GESTURE_CONFIG_CHANGED, config)
      },
      rightClickTap: {
        getState: () => this.floatingBallManager.getRightClickGestureState(this.profileId),
        onTap: () => this.floatingBallManager.tryHandleRightClickTap(this.profileId),
      },
    })

    // macOS modifier + trackpad glide target for the main game view. Only registered on
    // macOS; the router attaches the native monitor only while the feature is enabled.
    if (process.platform === 'darwin') {
      this.disposeModifierGesture?.()
      this.disposeModifierGesture = registerModifierGestureTarget({
        runtimeId: this.profileId,
        getWindow: () => this.windowManager.getMainWindow(),
        getWebContents: () => this.windowManager.getAliveGameWebContents(),
        getGameBounds: () => this.windowManager.getGameClipScreenBounds(),
        isGameVisible: () => this.windowManager.shouldShowFloatingBallOverlay(),
        getDiagnostics: () => this.diagnosticsSink ?? null,
      })
    }

    this.bookmarkManager.syncOverlay(this.profileId)
    this.floatingBallManager.syncOverlay(this.profileId)
    this.syncImmersiveHandleOverlay()
    this.extensionBridge.attachToGameWebContents(gameView.webContents)

    mainWindow.once('closed', () => {
      void this.dispose({ fromWindowClose: true }).finally(() => {
        this.onClosed?.(this.profileId, this.closeInitiatedByDispose)
      })
    })

    // Gate both extension startup and the first game navigation on the session
    // being ready. configureBaseline() must still run when the engine is
    // unavailable so Mobage login keeps working, and MV3 service workers/panels
    // must inherit the pinned CA, proxy, and permission handlers from the start.
    const engineWaitStartMs = Date.now()
    await (this.engineReadyForSession ?? this.engineManager.ready().then(() => undefined))
    if (this.disposed) return
    const engineWaitMs = Date.now() - engineWaitStartMs
    this.startupEngineWaitMs = engineWaitMs

    await this.configureSession()
    if (this.disposed || gameView.webContents.isDestroyed()) return

    // Start MV3 extension hosts concurrently and wait briefly before committing the
    // initial GBF navigation so static content scripts (e.g. Tarou's AJAX capture
    // bridge) are registered in Chromium before the first document commits.
    const gameSession = this.sessionCtrl.getSession()
    const gameTabId = gameView.webContents.id
    this.extensionRegistry.setSession(gameSession)

    let startupNavigationCommitted = false
    const { tasks: startupTasks, gatedReady } = prepareGatedExtensionTasks([
      {
        name: 'tarou',
        gateNavigation: this.tarouHost.shouldGateStartupNavigation(),
        run: async () => {
          const tarouStatus = await this.tarouHost.init(gameSession, gameTabId)
          if (this.disposed) return
          if (tarouStatus.sidePanelUrl) {
            this.windowManager.mountPrimarySidePanel(tarouStatus.sidePanelUrl, gameSession)
          }
          if (tarouStatus.loaded && startupNavigationCommitted) {
            this.notifyTarouReloadNeeded()
          }
        },
      },
      {
        name: 'custom-extensions',
        gateNavigation: this.customExtensionHost.shouldGateStartupNavigation(),
        run: async () => {
          if (this.disposed) return
          await this.customExtensionHost.init(gameSession, gameTabId)
        },
      },
      {
        name: 'userscripts',
        gateNavigation: this.userscriptHost.shouldGateStartupNavigation(),
        run: async () => {
          if (this.disposed) return
          await this.userscriptHost.init(gameSession)
        },
      },
    ])

    const extInitPromise = runExtensionHostInitialization({
      tasks: startupTasks,
      diagnosticsSink: this.diagnosticsSink,
    })

    if (gatedReady) {
      const gate = await waitForExtensionStartupBeforeNavigation(
        gatedReady,
        DEFAULT_EXTENSION_STARTUP_NAVIGATION_GATE_MS,
        { signal: this.startupAbortController.signal },
      )
      if (this.disposed || gameView.webContents.isDestroyed()) return
      if (gate.timedOut) {
        this.diagnosticsSink?.({
          category: 'app',
          event: 'extension-startup-gate-timeout',
          data: { tarouLoaded: this.tarouHost.getStatus().loaded },
        })
      }
    }

    startupNavigationCommitted = true
    this.commitStartupNavigation()

    await extInitPromise
  }

  private commitStartupNavigation(): void {
    if (this.disposed) return
    const engineMode = this.engineManager.getInfo().mode
    let navigationCommittedMs = 0
    const wc = this.windowManager.getAliveGameWebContents()
    wc?.once('did-finish-load', () => {
      const marks = this.windowManager.getStartupMarks()
      const gameLoadedAtMs = Math.round(process.uptime() * 1000)
      const summary: StartupTimingSummary = {
        engineMode,
        engineWaitMs: this.startupEngineWaitMs,
        windowShownMs: marks.shownAtMs,
        shellLoadedMs: marks.shellLoadedAtMs,
        windowsCreatedMs: this.startupWindowsCreatedMs,
        navigationCommittedMs,
        gameLoadedMs: gameLoadedAtMs,
      }
      this.diagnosticsSink?.({
        category: 'app',
        event: 'startup-timing',
        data: { phase: 'game-loaded', atMs: gameLoadedAtMs },
      })
      this.diagnosticsSink?.({
        category: 'app',
        event: 'startup-summary',
        data: { ...summary },
      })
      this.onStartupSummary?.(summary)
    })
    this.windowManager.syncGameUserAgent(this.sessionCtrl.getEffectiveUserAgent())
    this.windowManager.commitGameNavigation(this.startupNavigationUrl)
    navigationCommittedMs = Math.round(process.uptime() * 1000)
    this.diagnosticsSink?.({
      category: 'app',
      event: 'startup-timing',
      data: {
        phase: 'navigation-committed',
        windowsCreatedAtMs: this.startupWindowsCreatedMs,
        engineWaitMs: this.startupEngineWaitMs,
        engineMode,
        atMs: navigationCommittedMs,
      },
    })
  }

  setTarouSoundEnabled(enabled: boolean): ReturnType<TarouExtensionHost['getStatus']> {
    const status = this.tarouHost.setSoundEnabled(enabled)
    this.windowManager.setPrimarySidePanelAudioEnabled(status.soundEnabled)
    this.extensionBridge.setPrimaryExtensionAudioEnabled(status.soundEnabled)
    return status
  }

  setTarouAutoScaleEnabled(enabled: boolean): ReturnType<TarouExtensionHost['getStatus']> {
    return this.tarouHost.setAutoScaleEnabled(enabled)
  }

  getMainWindow(): BaseWindow | null {
    return this.windowManager.getMainWindow()
  }

  focus(): void {
    const win = this.windowManager.getMainWindow()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) {
      win.restore()
    }
    if (!win.isVisible()) {
      win.show()
    }
    win.focus()
  }

  getEffectiveGameEntry(): GameEntryId {
    return this.profile.gameEntry ?? this.appSettingsManager.getSettings().gameEntry
  }

  /**
   * Read-only summary of this profile's effective entry and active add-on counts for
   * feedback prefill, keeping internal host details encapsulated.
   */
  getFeedbackRuntimeSummary(): FeedbackRuntimeSummary {
    const tarouStatus = this.tarouHost.getStatus()
    const customExtStatus = this.customExtensionHost.getStatus()
    const userscriptStatus = this.userscriptHost.getStatus()
    return {
      gameEntry: this.getEffectiveGameEntry(),
      tarouLoaded: Boolean(tarouStatus.loaded),
      customExtensionsLoadedCount: customExtStatus.extensions.filter((item) => item.loaded).length,
      userscriptsEnabledCount: userscriptStatus.scripts.filter((item) => item.enabled).length,
    }
  }

  openDefaultCompanionWindow(fallbackCurrentUrl?: string): void {
    const currentUrl = fallbackCurrentUrl ?? this.windowManager.getGameTabInfo().url
    const url = resolveCompanionStartPageUrl(
      this.appSettingsManager.getSettings().companionStartPage,
      {
        currentUrl,
        entry: this.getEffectiveGameEntry(),
      },
    )
    this.companionWindows.open({ url })
  }

  syncGameEntry(options?: { navigateIfChanged?: boolean }): void {
    const nextEntry = this.getEffectiveGameEntry()
    this.sessionCtrl.setGameEntry(nextEntry)
    const targetUa = this.sessionCtrl.setMobileUaMode(isMobileGameEntry(nextEntry))
    this.windowManager.syncGameUserAgent(targetUa)
    this.companionWindows.syncUserAgent(targetUa)
    this.windowManager.setGameEntry(nextEntry, options)
  }

  syncKeepRunningInBackground(enabled: boolean): void {
    this.windowManager.setKeepRunningInBackground(enabled)
    this.companionWindows.setKeepRunningInBackground(enabled)
    this.extensionBridge.setKeepRunningInBackground(enabled)
  }

  syncCompanionBookmarks(): void {
    this.companionWindows.syncBookmarks()
  }

  updateProfileInfo(
    profile: ProfileInfo,
    options?: { navigateIfEntryChanged?: boolean },
  ): void {
    this.profile = { ...profile }
    this.windowManager.setProfile(this.profile)
    this.companionWindows.setProfile(this.profile)
    this.syncGameEntry({ navigateIfChanged: options?.navigateIfEntryChanged })
  }

  ownsWebContents(wc: WebContents): boolean {
    return (
      this.windowManager.ownsWebContents(wc) ||
      this.toolPanelWindow.ownsWebContents(wc) ||
      this.resolveTopToastOverlayForSender(wc) !== null ||
      this.immersiveHandleOverlay.ownsWebContents(wc) ||
      this.gameSurfaceOverlay.ownsWebContents(wc) ||
      this.companionWindows.ownsWebContents(wc)
    )
  }

  /**
   * Resolves the TopToastOverlay instance that owns a toast renderer sender: either the
   * shared main-window toast or a temporary popup/companion-window toast overlay.
   */
  resolveTopToastOverlayForSender(wc: WebContents): TopToastOverlay | null {
    if (!wc) return null
    if (
      typeof this.topToastOverlay.ownsWebContents === 'function' &&
      this.topToastOverlay.ownsWebContents(wc)
    ) {
      return this.topToastOverlay
    }
    const popupOverlay = this.popupToastPool.resolveOverlayForSender(wc)
    if (popupOverlay) return popupOverlay
    if (typeof this.companionWindows.resolveTopToastOverlayForSender === 'function') {
      const companionOverlay = this.companionWindows.resolveTopToastOverlayForSender(wc)
      if (companionOverlay) return companionOverlay
    }
    return null
  }

  /** Any unified game-surface overlay (main window or companion) that this profile owns. */
  ownsGameSurfaceOverlayWebContents(wc: WebContents): boolean {
    return (
      this.gameSurfaceOverlay.ownsWebContents(wc) ||
      this.companionWindows.ownsGameSurfaceOverlayWebContents(wc)
    )
  }

  /** True when CDP touch emulation is applied on `wc` (main or companion game view). */
  isTouchEmulationAppliedForWebContents(wc: WebContents): boolean {
    if (wc === this.windowManager.getAliveGameWebContents()) {
      return this.windowManager.isMobileTouchEmulationApplied()
    }
    return this.companionWindows.isMobileTouchEmulationAppliedForWebContents(wc)
  }

  resolveInteractionRuntimeId(sender: WebContents): string | null {
    return (
      this.companionWindows.getInteractionKeyBySender(sender) ??
      (this.windowManager.ownsWebContents(sender) ||
      this.toolPanelWindow.ownsWebContents(sender) ||
      this.gameSurfaceOverlay.ownsWebContents(sender)
        ? this.profileId
        : null)
    )
  }

  sendToMainWindow(channel: string, payload: unknown): void {
    const wc = this.windowManager.getShellWebContents()
    if (wc && !wc.isDestroyed()) {
      wc.send(channel, payload)
    }
  }

  sendToShell(channel: string, payload: unknown): void {
    const targets = new Set<WebContents>()
    const mainWc = this.windowManager.getShellWebContents()
    if (mainWc && !mainWc.isDestroyed()) targets.add(mainWc)
    const inlinePanelWc = this.windowManager.getInlineToolPanelWebContents?.()
    if (inlinePanelWc && !inlinePanelWc.isDestroyed()) targets.add(inlinePanelWc)
    const panelWc = this.toolPanelWindow.getWebContents()
    if (panelWc && !panelWc.isDestroyed()) targets.add(panelWc)
    for (const wc of targets) {
      wc.send(channel, payload)
    }
  }

  notifyToolbarToast(
    payload: { title: string; message: string },
    options?: TopToastShowOptions,
  ): boolean {
    return dispatchToolbarToast({
      platform: process.platform,
      payload,
      options,
      topToastOverlay: this.topToastOverlay,
      getAnchorBounds: () => this.windowManager.getTopToastAnchorBounds(),
      sendDomToast: (note) => this.sendToMainWindow(IPC_CHANNELS.TAROU_NOTIFICATION, note),
    })
  }

  dismissToolbarToast(toastId: string): boolean {
    return this.topToastOverlay.hideById(toastId)
  }

  isToolbarToastActive(toastId: string): boolean {
    return this.topToastOverlay.isActiveId(toastId)
  }

  /**
   * Prompts the user with a non-blocking reload action whenever Tarou finishes loading or
   * reloading while a GBF game document is already open (Chromium does not retroactively
   * inject static MV3 content_scripts into an already-loaded SPA document).
   */
  notifyTarouReloadNeeded(): boolean {
    if (this.disposed || this.windowManager.isOnboardingActive()) return false
    const mainWc = this.windowManager.getAliveGameWebContents()
    const mainOnGbf = isGBFGamePageUrl(mainWc?.getURL() ?? '')
    const hasCompanionOnGbf = this.companionWindows.hasOpenGbfGameWindow()
    if (!mainOnGbf && !hasCompanionOnGbf) return false

    const lang = this.appSettingsManager.getSettings().language
    return this.notifyToolbarToast(
      {
        title: translate(lang, 'tarou.reloadNeededTitle'),
        message: translate(lang, 'tarou.reloadNeededMessage'),
      },
      {
        id: TAROU_RELOAD_NEEDED_TOAST_ID,
        durationMs: TAROU_RELOAD_NEEDED_TOAST_DURATION_MS,
        action: {
          id: TAROU_RELOAD_NEEDED_ACTION_ID,
          label: translate(lang, 'tarou.reloadNeededAction'),
          onClick: () => {
            if (this.disposed) return
            const liveMainWc = this.windowManager.getAliveGameWebContents()
            if (isGBFGamePageUrl(liveMainWc?.getURL() ?? '')) {
              this.windowManager.reload()
            }
            this.companionWindows.reloadOpenGbfGameWindows()
          },
        },
      },
    )
  }

  /**
   * Non-blocking Mobage Google sign-in hint. Uses a `showInactive` top toast so it never
   * steals focus from the login popup or a Windows Security WebAuthn modal.
   *
   * - `'game'` companion window source: reuses `entry.topToastOverlay` (custom-titlebar-aware).
   * - Native-titlebar login popup source: per-window `TopToastOverlay` below its title bar.
   * - Main-window source (or unknown/destroyed window): main window `topToastOverlay`.
   */
  notifyMobageGoogleLoginHint(sourceWindow?: BaseWindow | null): boolean {
    if (
      this.disposed ||
      this.windowManager.isOnboardingActive() ||
      !this.mobageGoogleLoginHint.canNotify()
    ) {
      return false
    }
    const lang = this.getAppLanguageFast()
    const mainWindow = this.windowManager.getMainWindow()
    const toastContent = {
      title: translate(lang, 'mobageGoogleLoginHint.toastTitle'),
      message: translate(lang, 'mobageGoogleLoginHint.toastMessage'),
    }

    const isAuxWindow = Boolean(
      sourceWindow && sourceWindow !== mainWindow && !sourceWindow.isDestroyed(),
    )

    // Companion windows already own an entry-level TopToastOverlay synced with theme,
    // opacity, language, boss key, and custom top-bar offset via their overlayCoord.
    if (sourceWindow && isAuxWindow) {
      if (this.companionWindows.hasGameEntryWindow?.(sourceWindow)) {
        const toastOptions = this.buildMobageGoogleLoginHintToastOptions(sourceWindow, lang)
        return this.mobageGoogleLoginHint.notifyDetected(() => {
          const shown =
            typeof this.companionWindows.showEntryTopToast === 'function'
              ? this.companionWindows.showEntryTopToast(sourceWindow, toastContent, toastOptions)
              : false
          if (shown) {
            // Never leave a duplicate hint pill on the main window behind the companion.
            this.topToastOverlay.hideById?.(MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID)
          }
          return shown
        })
      }

      // Popup window created by window.open may not be visible at the first navigation
      // event; defer to `show` (or the next redirect/navigation) without consuming cooldown.
      if (typeof sourceWindow.isVisible === 'function' && !sourceWindow.isVisible()) {
        this.popupToastPool.deferUntilShown(sourceWindow, () => {
          if (!this.disposed) this.notifyMobageGoogleLoginHint(sourceWindow)
        })
        return false
      }

      const popupAnchorBounds = resolvePopupToastAnchorBounds(sourceWindow)
      if (popupAnchorBounds !== null) {
        const toastOptions = this.buildMobageGoogleLoginHintToastOptions(sourceWindow, lang)
        return this.mobageGoogleLoginHint.notifyDetected(() => {
          const shown = this.popupToastPool.showOnPopup(
            sourceWindow,
            toastContent,
            toastOptions,
            popupAnchorBounds,
          )
          if (shown) {
            this.topToastOverlay.hideById?.(MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID)
          }
          return shown
        })
      }
    }

    return this.mobageGoogleLoginHint.notifyDetected(() =>
      this.notifyToolbarToast(
        toastContent,
        this.buildMobageGoogleLoginHintToastOptions(mainWindow, lang),
      ),
    )
  }

  private getAppLanguageFast(): AppLanguage {
    return (
      this.appSettingsManager.getSetting?.('language') ??
      this.appSettingsManager.getSettings().language
    )
  }

  private getAppThemeFast(): AppTheme {
    return (
      this.appSettingsManager.getSetting?.('theme') ??
      this.appSettingsManager.getSettings().theme
    )
  }

  private buildMobageGoogleLoginHintToastOptions(
    dialogParent: BaseWindow | null,
    lang: AppLanguage,
  ): TopToastShowOptions {
    return {
      id: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID,
      durationMs: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS,
      action: {
        id: MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID,
        label: translate(lang, 'mobageGoogleLoginHint.toastAction'),
        onClick: () => {
          if (this.disposed) return
          this.openMobageGoogleLoginHelpDialog(dialogParent)
        },
      },
    }
  }

  private openMobageGoogleLoginHelpDialog(dialogParent: BaseWindow | null): void {
    const lang = this.getAppLanguageFast()
    void this.mobageGoogleLoginHint.openHelpDialog({
      parentWindow: this.resolveAliveDialogParent(dialogParent),
      text: {
        title: translate(lang, 'mobageGoogleLoginHint.dialogTitle'),
        message: translate(lang, 'mobageGoogleLoginHint.dialogMessage'),
        detail: translate(lang, 'mobageGoogleLoginHint.dialogDetail'),
        openSettingsBtn: translate(lang, 'mobageGoogleLoginHint.openSettingsBtn'),
        closeBtn: translate(lang, 'mobageGoogleLoginHint.closeBtn'),
      },
      showDialogFn: (parentOrOptions, maybeOptions) =>
        maybeOptions
          ? dialog.showMessageBox(parentOrOptions as BaseWindow, maybeOptions)
          : dialog.showMessageBox(parentOrOptions as MessageBoxOptions),
      openExternalFn: (url) => shell.openExternal(url),
    })
  }

  private resolveAliveDialogParent(preferred: BaseWindow | null): BaseWindow | null {
    try {
      if (preferred && !preferred.isDestroyed()) return preferred
    } catch {
      // Fall through to main window below.
    }
    const mainWindow = this.windowManager.getMainWindow()
    try {
      if (mainWindow && !mainWindow.isDestroyed()) return mainWindow
    } catch {
      // Fall through to unparented dialog.
    }
    return null
  }

  /**
   * Peripheral only: announce a loaded extension whose declared APIs this host cannot honour.
   * Never gates loading and never runs for extensions without gaps, so other extensions keep
   * their current behaviour untouched. One toast per status change, de-duplicated by
   * extension id + version inside the tracker.
   */
  private announceCapabilityGaps(targets: readonly CapabilityNoticeTarget[]): void {
    const target = this.capabilityNoticeTracker.pick(targets)
    if (!target) return
    const notice = formatCapabilityNotice(
      this.appSettingsManager.getSettings().language,
      target,
    )
    if (!notice) return
    // Mark only on delivery: a toast dropped before the overlay is laid out must be retried.
    if (this.notifyToolbarToast(notice)) {
      this.capabilityNoticeTracker.mark(target)
    }
  }

  setTheme(theme: AppTheme): void {
    this.windowManager.setTheme(theme)
  }

  setLanguage(language: AppLanguage): void {
    this.windowManager.setLanguage(language)
  }

  syncWindowOpacity(opacity: number): void {
    if (this.disposed) return
    this.windowManager.setWindowOpacity(opacity)
    this.companionWindows.syncWindowOpacity(opacity)
    this.extensionBridge.syncPopupsOpacity(opacity)
  }

  setImmersiveToolbarTrigger(mode: ImmersiveToolbarTriggerMode): void {
    this.windowManager.setImmersiveToolbarTrigger(mode)
  }

  syncImmersiveHandleOverlay(): void {
    if (this.disposed) return
    const anchorBounds = this.windowManager.getImmersiveHandleAnchorBounds()
    if (!anchorBounds) {
      this.windowManager.syncWinNativeTopDragBand(0)
      this.immersiveHandleOverlay.hideImmediate()
      return
    }
    const settings = this.appSettingsManager.getSettings()
    const showHandlePill = this.windowManager.getImmersiveToolbarTrigger() === 'handle'
    const mainWindow = this.windowManager.getMainWindow()
    const canDragWindow = Boolean(
      mainWindow &&
        !mainWindow.isDestroyed() &&
        !mainWindow.isMaximized() &&
        !mainWindow.isFullScreen(),
    )
    const desiredDragHeight = canDragWindow ? settings.immersiveDragAreaHeightPx : 0
    const usesNativeTopDrag = this.windowManager.syncWinNativeTopDragBand(desiredDragHeight)
    const shortcut = getImmersiveModeShortcutLabel(process.platform, { compact: true })
    this.immersiveHandleOverlay.syncLayout({
      visible: true,
      showHandlePill,
      dragAreaHeight: usesNativeTopDrag ? 0 : desiredDragHeight,
      handleOpacity: settings.immersiveHandleOpacity,
      anchorBounds,
      theme: settings.theme,
      title: showHandlePill
        ? translate(settings.language, 'menus.toolbar.immersiveHandleTip', { shortcut })
        : '',
    })
  }

  hideForBossKey(muteOnHide: boolean): void {
    // Capture docked popup & companion visibility BEFORE mainWindow.hide() triggers dock hide sync
    this.windowManager.syncWinNativeTopDragBand(0)
    this.extensionBridge.hidePopupsForBossKey(muteOnHide)
    this.companionWindows.hideForBossKey(muteOnHide)
    this.windowManager.hideOverlaysForBossKey(muteOnHide)
    this.toolPanelWindow.hideForBossKey()
    this.windowManager.hideForBossKey(muteOnHide)
  }

  restoreFromBossKey(): void {
    this.windowManager.restoreFromBossKey()
    this.toolPanelWindow.restoreFromBossKey()
    this.companionWindows.restoreFromBossKey()
    this.extensionBridge.restorePopupsFromBossKey()
    this.windowDockManager.syncAllDockedWindows()
    this.bookmarkManager.syncOverlay()
    this.floatingBallManager.syncOverlay()
    this.syncImmersiveHandleOverlay()
  }

  async refreshPinnedCa(
    proxyPort: number,
    controlPort: number,
    bundle?: LocalCaBundle,
  ): Promise<void> {
    const sha256 = await this.sessionCtrl.refreshPinnedCa(
      proxyPort,
      controlPort,
      bundle ??
        (() =>
          this.engineManager.getOrLoadPinnedCa({
            proxyPort,
            controlPort,
          })),
    )
    if (sha256) {
      this.engineManager.setCaFingerprint(sha256)
    }
  }

  private syncDownloadTaskbarProgress(items: DownloadItemInfo[]): void {
    const progressing = items.filter((item) => item.state === 'progressing')
    if (progressing.length === 0) {
      if (!this.taskbarDownloadProgressActive) return
      this.applyTaskbarProgress(-1)
      this.taskbarDownloadProgressActive = false
      return
    }
    const allHaveKnownTotal = progressing.every((item) => item.totalBytes > 0)
    if (allHaveKnownTotal) {
      const totalBytes = progressing.reduce((sum, item) => sum + item.totalBytes, 0)
      const receivedBytes = progressing.reduce((sum, item) => sum + item.receivedBytes, 0)
      const ratio = totalBytes > 0 ? Math.min(1, Math.max(0.01, receivedBytes / totalBytes)) : 0.01
      this.applyTaskbarProgress(ratio, 'normal')
    } else {
      this.applyTaskbarProgress(2, 'indeterminate')
    }
    this.taskbarDownloadProgressActive = true
  }

  private applyTaskbarProgress(progress: number, mode?: 'normal' | 'indeterminate'): void {
    const windows = [
      this.windowManager?.getMainWindow?.(),
      this.toolPanelWindow?.getWindow?.(),
    ]
    for (const win of windows) {
      if (!win || win.isDestroyed() || typeof win.setProgressBar !== 'function') continue
      try {
        if (mode && progress >= 0) {
          win.setProgressBar(progress, { mode })
        } else {
          win.setProgressBar(progress)
        }
      } catch {
        // Ignore progress bar errors on unsupported or closing windows
      }
    }
  }

  dispose(options?: { fromWindowClose?: boolean }): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise
    }
    if (this.disposed) {
      return Promise.resolve()
    }
    this.disposed = true
    this.startupAbortController.abort()
    this.closeInitiatedByDispose = !options?.fromWindowClose

    try {
      this.disposeSyncResources()
    } catch (err) {
      const failed = Promise.reject(err)
      this.disposePromise = failed
      return failed
    }
    const run = this.disposeAsyncTail()
    this.disposePromise = run
    return run
  }

  private disposeSyncResources(): void {
    this.bookmarkManager.unregisterRuntime(this.profileId)
    this.floatingBallManager.unregisterRuntime(this.profileId)
    this.gestureManager.unregisterRuntime(this.profileId)
    cancelModifierGesture(this.profileId)
    const disposeModifierGesture = this.disposeModifierGesture
    this.disposeModifierGesture = null
    disposeModifierGesture?.()
    this.popupToastPool.dispose()
    this.windowManager.disposeManagedOverlays()
    this.floatingBallManager.dispose()
    this.syncDownloadTaskbarProgress([])
    this.companionWindows.dispose()
    this.toolPanelWindow.dispose()
    this.windowDockManager.dispose()
    this.windowManager.dispose()
    this.downloadManager.dispose()
    this.tarouHost.dispose()
    this.customExtensionHost.dispose()
    this.extensionRegistry.unloadAll()
    this.userscriptHost.dispose()
  }

  private async disposeAsyncTail(): Promise<void> {
    await this.extensionBridge.stop().catch(() => {})

    const win = this.windowManager.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.close()
    }
  }
}
