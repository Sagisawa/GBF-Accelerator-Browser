import path from 'node:path'
import {
  BaseWindow,
  BrowserWindow,
  clipboard,
  Menu,
  screen,
  View,
  WebContentsView,
  type MenuItemConstructorOptions,
  type NativeImage,
  type Rectangle,
  type WebContents,
} from 'electron'
import {
  findQuickSiteByUrl,
  resolveExternalPageDisplayTitle,
  resolveQuickSiteFaviconKey,
  sanitizeExternalPageTitle,
} from '@shared/addressBar'
import type { CompanionToolbarPrefs } from '@shared/toolbar'
import {
  clampGameZoomFactor,
  DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_PROFILE_NAME,
  DEFAULT_TOP_CHROME_ORDER,
  isMobileGameEntry,
  isTopChromeAddressRowVisible,
  isTopChromeBookmarkRowVisible,
  normalizeGreeTouchEmulationMode,
  resolveCompanionStartPageUrl,
  resolveTopChromeToggleTransition,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  stepGameZoomFactor,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppTheme,
  type CompanionStartPageConfig,
  type CompanionTitlebarActionPayload,
  type CompanionTitlebarState,
  type GameEntryId,
  type GreeTouchEmulationMode,
  type ProfileInfo,
  type QuickSiteFaviconMap,
  type QuickSiteItem,
  type TopChromeOrder,
  type TopChromeTier,
  type WindowDockSide,
} from '@shared/types'
import { redactUrlForDiagnostics } from '@shared/diagnostics'
import { translate } from '@shared/i18n'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  isAlwaysOnTopShortcut,
  isFocusAddressBarShortcut,
  isHardReloadShortcut,
  isResetWindowOpacityShortcut,
  isWindowsF5ReloadShortcut,
} from '@shared/platform'
import {
  isBookmarkShownInTopBar,
  resolveTopBarOverflowMode,
  type TopBookmarkMenuMode,
} from '@shared/bookmarks'
import type { BookmarkManager } from './bookmarkManager'
import type { BookmarkOverflowMenuWindow } from './bookmarkOverflowMenuWindow'
import { applyWindowIconForTheme, resolveAppIconPath } from './appIcon'
import { BeforeMouseGestureTracker } from './beforeMouseGestureTracker'
import { applyOpacityToWindow } from './windowOpacityController'
import { MinimizeKeepAliveHost } from './minimizeKeepAliveHost'
import { dispatchBeforeMouseKeymap } from './mouseKeymapHelper'
import { GameSurfaceOverlay } from './gameSurfaceOverlay'
import type { DiagnosticsSink } from './diagnostics'
import { attachGameWebContentsDiagnostics } from './webContentsDiagnostics'
import type { FloatingBallManager } from './floatingBallManager'
import { TopToastOverlay, type TopToastShowOptions } from './topToastOverlay'
import {
  clampWindowBoundsToWorkArea,
  computeDefaultWindowHeight,
  computeDesiredClipWidth,
  computeEffectiveTopChromeTier,
  computeGameViewportLayout,
  computeGameViewportScale,
  computeTopChromeExtraHeight,
  computeWindowFitPlan,
  DEFAULT_GAME_METRICS,
  EXTERNAL_PAGE_MIN_CONTENT_WIDTH,
  isWindowSnappedToWorkArea,
  MacTilingResizeTracker,
  ReloadMetricsGuard,
  sanitizeGamePageMetrics,
  TOP_ADDRESS_BAR_HEIGHT,
  TOP_BOOKMARK_BAR_HEIGHT,
  WINDOW_FIT_WIDTH_TOLERANCE_PX,
} from './gameViewport'
import {
  isAllowedPopupUrl,
  isExternalBrowsingUrl,
  isGBFGameApiHost,
  isGBFGamePageUrl,
  shouldIgnoreGameMetricsForUrls,
  shouldOpenPopupUrlInCompanion,
  shouldResetGameMetricsForUrl,
} from './gbfDomains'
import type { GestureManager } from './gestureManager'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import {
  captureWindowBossKeyVisibility,
  restoreWindowBossKeyVisibility,
} from './lifecycle'
import {
  isMacPrimaryMouseButtonPressed,
  MacViewClipper,
  queryMacWindowInLiveResize,
} from './macClipHelper'
import {
  attachMobageGoogleLoginObserver,
  safeGetWebContentsUrl,
} from './mobageGoogleLoginHint'
import {
  cancelModifierGesture,
  registerModifierGestureTarget,
  setModifierGestureInputFocused,
} from './macModifierGesture'
import {
  registerTrackpadSwipeTarget,
  resolveActiveSwipeMode,
  syncTrackpadSwipeMonitor,
  syncTrackpadSwipeTargetOverlay,
  type TrackpadSwipeConfig,
} from './macTrackpadSwipeBack'
import {
  buildGameViewAdditionalArguments,
  isGreeTouchEmulationTargetUrl,
  MobileTouchEmulationController,
} from './mobileTouchEmulation'
import {
  isGreeFocusEmulationTargetUrl,
  MobileFocusEmulationController,
} from './mobileFocusEmulation'
import { MobileScrollbarCssController } from './mobileScrollbarCss'
import {
  queryWinSecondaryMouseButtonPressed,
  queryWinWindowArranged,
  WinSnapMaximizeController,
  type WinMaxButtonState,
} from './winSnapHelper'
import {
  canNavigateHistoryBack,
  canNavigateHistoryForward,
  getCommittedExternalNavigationTitle,
  navigateHistoryBack,
  navigateHistoryForward,
} from './window/historyNavigation'
import { inspectElementDetached } from './window/devToolsInspect'
import { getWindowFrameInsets, type WindowDockManager } from './windowDockManager'
import {
  boundsDiffer,
  boundsEqual,
  clampCompanionRestoreBounds,
  getCompanionBgForTheme,
  sizeDiffers,
  normalizeCompanionUrl,
  resolveCompanionEntryReloadAction,
} from './companion/geometry'
import {
  buildQuickSitesItems,
  buildToolbarMenuTemplate,
  buildWebContentsContextMenuTemplate,
  buildWindowMenuTemplate,
  type CompanionMenuModel,
} from './companion/menus'
import {
  buildCompanionTitlebarState,
  dispatchCompanionTitlebarAction,
  type CompanionTitlebarActionHooks,
} from './companion/titlebar'
import {
  COMPANION_EXTERNAL_CHROME_HEIGHT,
  COMPANION_EXTERNAL_TAB_BAR_HEIGHT,
  COMPANION_TITLE_BAR_HEIGHT,
  DEFAULT_COMPANION_HEIGHT,
  DEFAULT_COMPANION_WIDTH,
  MAX_EXTERNAL_COMPANION_TABS,
  MIN_COMPANION_HEIGHT,
  MIN_COMPANION_WIDTH,
  WORK_AREA_OVERFLOW_TOLERANCE_PX,
  type CompanionWindowEntry,
  type CompanionWindowManagerOptions,
  type CompanionWindowSummary,
  type ExternalCompanionTab,
  type OpenCompanionWindowOptions,
} from './companion/types'
import { buildExternalTabContextMenuTemplate } from './companion/menus'
import { getSemanticBookmarkMenuIcon } from './bookmarkMenuIcons'
import { createToolbarMenuIconHelpers, getToolbarMenuIcon } from './toolbarMenuIcons'
import {
  buildBookmarkOverflowMenuPayload,
  buildTopBookmarkPopupMenuTemplate,
  buildTopChromeTierAndOrderSubmenu,
  canAddCurrentPageToTopBar,
} from './topBookmarkMenu'
import { TopChromeMotionController } from './window/topChromeMotionController'
import { toManagedOverlayEntry } from './window/overlayLifecyclePool'
import { WindowOverlayCoordinator } from './window/windowOverlayCoordinator'
import { OsWindowTitleDeduper, WindowTitleSync } from './window/windowTitleSync'
import type { CompanionTabSummary, CompanionWindowKind } from '@shared/types'

export { COMPANION_TITLE_BAR_HEIGHT } from './companion/types'
export { resolveCompanionEntryReloadAction } from './companion/geometry'

export class CompanionWindowManager {
  private profile: ProfileInfo
  private readonly partition: string
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly dockManager: WindowDockManager
  private readonly bookmarkManager?: BookmarkManager
  private readonly bookmarkOverflowMenu?: BookmarkOverflowMenuWindow
  private readonly floatingBallManager?: FloatingBallManager
  private readonly gestureManager?: GestureManager
  private readonly getLanguage: () => AppLanguage
  private readonly getTheme: () => AppTheme
  private lastSyncedTheme: AppTheme | null = null
  private readonly getDefaultGameEntry: () => GameEntryId
  private readonly getAnchorWindow?: () => BaseWindow | null
  private readonly getDefaultZoomFactor?: () => number
  private readonly getDefaultAlwaysOnTop?: () => boolean
  private readonly getDefaultMobageBarVisible?: () => boolean
  private readonly getDefaultGbfSubmenuVisible?: () => boolean
  private readonly getDefaultMuted?: () => boolean
  private readonly getDefaultGreeTouchEmulation?: () => GreeTouchEmulationMode | boolean
  private readonly getDefaultGreeFocusEmulation?: () => boolean
  private readonly getDefaultTopChromeTier?: () => TopChromeTier
  private readonly getDefaultTopChromeOrder?: () => TopChromeOrder
  private readonly getCompanionToolbarPrefs?: () => CompanionToolbarPrefs
  private readonly getCompanionStartPage?: () => CompanionStartPageConfig
  private readonly getAddressBarVisible?: () => boolean
  private readonly getAddressBarSearchEngine?: () => AddressBarSearchEngine
  private readonly getAddressBarQuickSites?: () => QuickSiteItem[]
  private readonly toggleAddressBarQuickSite?: (input: {
    url: string
    title?: string
  }) => { added: boolean }
  private readonly applyAddressBarQuickSitePresets?: () => void
  private readonly onOpenQuickSitesSettings?: () => void
  private readonly getQuickSiteIcon?: (url: string) => NativeImage | undefined
  private readonly ensureQuickSiteFavicons?: (sites: readonly QuickSiteItem[]) => void
  private readonly onPageFaviconUpdated?: (
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ) => void
  private readonly getFaviconDataUrl?: (url: string) => string | null
  private readonly resolvePageFavicon?: (
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ) => Promise<string | null>
  private readonly getKeepRunningInBackground?: () => boolean
  private readonly getTrackpadSwipeConfig?: () => TrackpadSwipeConfig
  private readonly diagnosticsSink?: DiagnosticsSink
  private overlayPersistentWhenUnfocused = true
  private windowOpacity = 1
  private readonly getDefaultWindowOpacity?: () => number
  private readonly onResetWindowOpacity?: () => void
  private readonly onWindowFocusChanged?: (focused: boolean) => void
  private readonly onNavigateMainWindow?: (url: string) => void
  private readonly onOpenBookmarkManager?: (target?: number | 'top-bar') => void
  private readonly onOpenFloatingBallSettings?: () => void
  private readonly onOpenPrimaryQuickPanel?: () => void
  private readonly onMobageGoogleLoginDetected?: (sourceWindow?: BaseWindow) => void
  private readonly windows = new Map<string, CompanionWindowEntry>()
  private readonly wcToKey = new Map<number, string>()
  private readonly winWcToKey = new Map<number, string>()
  private readonly hardReloadStateByWc = new WeakMap<
    Electron.WebContents,
    { inFlight: boolean; lastAt: number }
  >()
  private bookmarksVersion = 1
  private lastEnsuredFaviconsVersion = 0
  private floatingBallsVersion = 1

  constructor(options: CompanionWindowManagerOptions) {
    this.profile = options.profile
    this.partition = options.partition
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.dockManager = options.dockManager
    this.bookmarkManager = options.bookmarkManager
    this.bookmarkOverflowMenu = options.bookmarkOverflowMenu
    this.floatingBallManager = options.floatingBallManager
    this.gestureManager = options.gestureManager
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.getTheme = options.getTheme ?? (() => 'light')
    this.getDefaultGameEntry = options.getDefaultGameEntry ?? (() => DEFAULT_GAME_ENTRY)
    this.getAnchorWindow = options.getAnchorWindow
    this.getDefaultZoomFactor = options.getDefaultZoomFactor
    this.getDefaultAlwaysOnTop = options.getDefaultAlwaysOnTop
    this.getDefaultMobageBarVisible = options.getDefaultMobageBarVisible
    this.getDefaultGbfSubmenuVisible = options.getDefaultGbfSubmenuVisible
    this.getDefaultMuted = options.getDefaultMuted
    this.getDefaultGreeTouchEmulation = options.getDefaultGreeTouchEmulation
    this.getDefaultGreeFocusEmulation = options.getDefaultGreeFocusEmulation
    this.getDefaultTopChromeTier = options.getDefaultTopChromeTier
    this.getDefaultTopChromeOrder = options.getDefaultTopChromeOrder
    this.getCompanionToolbarPrefs = options.getCompanionToolbarPrefs
    this.getCompanionStartPage = options.getCompanionStartPage
    this.getAddressBarVisible = options.getAddressBarVisible
    this.getAddressBarSearchEngine = options.getAddressBarSearchEngine
    this.getAddressBarQuickSites = options.getAddressBarQuickSites
    this.toggleAddressBarQuickSite = options.toggleAddressBarQuickSite
    this.applyAddressBarQuickSitePresets = options.applyAddressBarQuickSitePresets
    this.onOpenQuickSitesSettings = options.onOpenQuickSitesSettings
    this.getQuickSiteIcon = options.getQuickSiteIcon
    this.ensureQuickSiteFavicons = options.ensureQuickSiteFavicons
    this.onPageFaviconUpdated = options.onPageFaviconUpdated
    this.getFaviconDataUrl = options.getFaviconDataUrl
    this.resolvePageFavicon = options.resolvePageFavicon
    this.getKeepRunningInBackground = options.getKeepRunningInBackground
    this.getTrackpadSwipeConfig = options.getTrackpadSwipeConfig
    this.overlayPersistentWhenUnfocused =
      options.getOverlayPersistentWhenUnfocused?.() ?? true
    this.getDefaultWindowOpacity = options.getDefaultWindowOpacity
    this.windowOpacity = options.getDefaultWindowOpacity?.() ?? 1
    this.onResetWindowOpacity = options.onResetWindowOpacity
    this.onWindowFocusChanged = options.onWindowFocusChanged
    this.onNavigateMainWindow = options.onNavigateMainWindow
    this.onOpenBookmarkManager = options.onOpenBookmarkManager
    this.onOpenFloatingBallSettings = options.onOpenFloatingBallSettings
    this.onMobageGoogleLoginDetected = options.onMobageGoogleLoginDetected
    this.diagnosticsSink = options.diagnosticsSink
    this.onOpenPrimaryQuickPanel =
      options.onOpenPrimaryQuickPanel ?? options.onOpenTarouWindowPanel
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  private buildWindowTitle(): string {
    const profileLabel = this.usesDefaultAccountLabel()
      ? this.t('menus.companionWindow.defaultAccount')
      : this.profile.name
    return this.t('menus.companionWindow.title', { name: profileLabel })
  }

  private buildTitlebarTitle(): string {
    return this.buildWindowTitle().replace(/^GBF\s+/i, '')
  }

  /** True when the profile still carries the generic "主账号" label (no account distinction). */
  private usesDefaultAccountLabel(): boolean {
    return this.profile.isDefault && this.profile.name === DEFAULT_PROFILE_NAME
  }

  /**
   * Titlebar text: the page's own title on external sites, the branded companion title
   * everywhere else. Kept account-free on purpose — the account distinction lives in the OS
   * title and the hover tooltip, so a 34px bar does not spend width on ` · 小号`.
   */
  private buildEntryTitlebarTitle(currentUrl: string, pageTitle: string): string {
    return resolveExternalPageDisplayTitle({
      currentUrl,
      pageTitle,
      fallbackTitle: this.buildTitlebarTitle(),
    })
  }

  /**
   * OS window title: `<page title> · <account>` on external sites, the branded title elsewhere.
   *
   * The account suffix is what keeps several companion windows on the same wiki apart in
   * Alt+Tab / the taskbar preview / the macOS Window menu.
   */
  private buildEntryOsWindowTitle(currentUrl: string, pageTitle: string): string {
    const base = this.buildWindowTitle()
    if (!isExternalBrowsingUrl(currentUrl)) return base
    const display = resolveExternalPageDisplayTitle({ currentUrl, pageTitle, fallbackTitle: base })
    return this.usesDefaultAccountLabel() ? display : `${display} · ${this.profile.name}`
  }

  private buildEntryTitleTooltip(currentUrl: string, displayTitle: string): string {
    if (!isExternalBrowsingUrl(currentUrl) || this.usesDefaultAccountLabel()) return displayTitle
    return `${displayTitle} · ${this.profile.name}`
  }

  private syncEntryWindowTitle(entry: CompanionWindowEntry): void {
    entry.titleDeduper.applyTitle(
      entry.win,
      this.buildEntryOsWindowTitle(this.getEntryCurrentUrl(entry), entry.pageTitle),
    )
  }

  /** Applies the current title to the OS window and the titlebar renderer right away. */
  private applyEntryTitleSync(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    this.syncEntryWindowTitle(entry)
    this.pushEntryTitlebarState(entry)
  }

  private scheduleEntryTitleSync(entry: CompanionWindowEntry): void {
    entry.titleSync.schedule()
  }

  private clearEntryTitleSyncTimer(entry: CompanionWindowEntry): void {
    entry.titleSync.clear()
  }

  setProfile(profile: ProfileInfo): void {
    this.profile = profile
    this.syncLanguage()
  }

  syncUserAgent(ua: string): void {
    if (!ua) return
    const targetEntry = this.getDefaultGameEntry()
    const mobileViewportMode = isMobileGameEntry(targetEntry)
    for (const entry of this.windows.values()) {
      if (entry.windowKind === 'external') {
        for (const tab of entry.tabs) {
          const tWc = tab.view.webContents
          if (!tWc.isDestroyed() && tWc.getUserAgent() !== ua) {
            tWc.setUserAgent(ua)
          }
        }
        this.applyWindowMenu(entry)
        this.pushEntryTitlebarState(entry)
        continue
      }
      const wc = entry.gameView.webContents
      if (wc.isDestroyed()) continue
      void entry.mobileScrollbarCssCtrl.setEnabled(mobileViewportMode, wc)
      this.applyWindowMenu(entry)
      this.pushEntryTitlebarState(entry)
      const prevUa = typeof wc.getUserAgent === 'function' ? wc.getUserAgent() : ''
      if (prevUa === ua) continue
      wc.setUserAgent(ua)
      entry.stableGbfGameWidth = 0
      entry.reloadGuard.reset()
      this.syncWindowFitWidth(entry)
      const action = resolveCompanionEntryReloadAction(this.getEntryCurrentUrl(entry), targetEntry)
      if (action.kind === 'reload') {
        wc.reload()
      } else if (action.kind === 'navigate') {
        void wc.loadURL(action.url)
      }
    }
  }

  /**
   * Companion-window counterpart of `GameViewController.setMobileTouchEmulationMode`:
   * GREE game companion windows only (`'off'` default since GREE game views pass
   * `--blink-settings=maxTouchPoints=0`, `'auto'` for known createjs canvas routes, or
   * `'always'` across GBF game pages excluding `#authentication`). External browser-style
   * companion windows are excluded because they do not run the game preload or touch-emulation
   * gesture hooks.
   *
   * The preference and the entry are read live, so both a settings toggle and an entry switch
   * land here. `allowDisable` must stay false for in-document (hash) navigation: the document
   * may have bound touch listeners at load, and taking them away leaves it unclickable.
   */
  private async applyEntryTouchEmulation(
    entry: CompanionWindowEntry,
    targetUrl?: string,
    options?: { allowDisable?: boolean },
  ): Promise<void> {
    if (entry.windowKind === 'external') return
    const mode = this.resolveGreeTouchEmulationMode()
    // Same short-circuit as the main view: mode `'off'` and no override in effect *or
    // in flight* means this call has nothing to do. `isApplied()` alone would skip the cancel
    // while `apply()` is parked on its CDP commands, and the parked apply would then install
    // the override after the switch (or the entry) already moved away from GREE.
    if (
      mode === 'off' &&
      !entry.mobileTouchEmulationCtrl.hasActiveOrPendingOverride()
    ) {
      return
    }
    const wc = entry.gameView.webContents
    if (wc.isDestroyed()) return
    // `entry.currentUrl` is the last *requested* URL, which may never have committed (a
    // failed `loadURL` leaves the previous document on screen); the live `wc.getURL()` is the
    // only trustworthy source when the caller has no target of its own.
    const url = targetUrl ?? wc.getURL()
    const shouldEnable = isGreeTouchEmulationTargetUrl(url, mode)
    if (!shouldEnable && options?.allowDisable === false) return
    const wasApplied = entry.mobileTouchEmulationCtrl.isApplied()
    await entry.mobileTouchEmulationCtrl.setEnabled(shouldEnable, wc)
    if (wasApplied !== entry.mobileTouchEmulationCtrl.isApplied()) {
      entry.beforeMouseGestureTracker.reset()
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
    }
  }

  private resolveGreeTouchEmulationMode(): GreeTouchEmulationMode {
    if (!isMobileGameEntry(this.getDefaultGameEntry())) return 'off'
    return normalizeGreeTouchEmulationMode(this.getDefaultGreeTouchEmulation?.())
  }

  /**
   * Re-derives the override for every companion window after the preference or the entry
   * changed. Dropping it mid-document needs a reload for the same reason the main window
   * reloads: the document bound its touch listeners at load and would otherwise lose them.
   *
   * `reloadOnDisable` must be false when the caller already navigates the windows itself
   * (an entry switch goes through `syncUserAgent`, which reloads same-origin windows and
   * `loadURL`s cross-origin ones). Reloading here as well would abort that in-flight
   * navigation and send the window back to the entry it was just leaving.
   */
  async syncGreeTouchEmulation(options?: { reloadOnDisable?: boolean }): Promise<void> {
    const reloadOnDisable = options?.reloadOnDisable ?? true
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed() || entry.windowKind === 'external') continue
      const wasApplied = entry.mobileTouchEmulationCtrl.isApplied()
      await this.applyEntryTouchEmulation(entry, undefined, { allowDisable: true })
      if (reloadOnDisable && wasApplied && !entry.mobileTouchEmulationCtrl.isApplied()) {
        this.reloadEntry(entry)
      }
    }
  }

  private resolveGreeFocusEmulationEnabled(): boolean {
    if (!isMobileGameEntry(this.getDefaultGameEntry())) return false
    return Boolean(this.getDefaultGreeFocusEmulation?.())
  }

  private async applyEntryFocusEmulation(
    entry: CompanionWindowEntry,
    targetUrl?: string,
  ): Promise<void> {
    if (entry.windowKind === 'external' || !entry.mobileFocusEmulationCtrl) return
    const enabled = this.resolveGreeFocusEmulationEnabled()
    if (!enabled && !entry.mobileFocusEmulationCtrl.hasActiveOrPendingOverride()) {
      return
    }
    const wc = entry.gameView.webContents
    if (wc.isDestroyed()) return
    const url = targetUrl ?? wc.getURL()
    const shouldEnable = enabled && isGreeFocusEmulationTargetUrl(url)
    await entry.mobileFocusEmulationCtrl.setEnabled(shouldEnable, wc)
  }

  /**
   * Re-evaluates CDP focus emulation across game companion windows (no reload needed).
   */
  async syncGreeFocusEmulation(): Promise<void> {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed() || entry.windowKind === 'external') continue
      await this.applyEntryFocusEmulation(entry)
    }
  }

  private isEntryOnGbfGamePage(entry: CompanionWindowEntry): boolean {
    if (entry.win.isDestroyed() || entry.windowKind === 'external') return false
    const wc = entry.gameView.webContents
    if (wc.isDestroyed()) return false
    return isGBFGamePageUrl(wc.getURL())
  }

  hasOpenGbfGameWindow(): boolean {
    for (const entry of this.windows.values()) {
      if (this.isEntryOnGbfGamePage(entry)) return true
    }
    return false
  }

  reloadOpenGbfGameWindows(): number {
    let reloaded = 0
    for (const entry of this.windows.values()) {
      if (!this.isEntryOnGbfGamePage(entry)) continue
      this.reloadEntry(entry)
      reloaded += 1
    }
    return reloaded
  }

  syncLanguage(): void {
    const language = this.getLanguage()
    for (const entry of this.windows.values()) {
      entry.overlayCoord.setLanguage(language)
      if (!entry.win.isDestroyed()) {
        // Re-derives from the live URL: a window sitting on an external wiki must keep its page
        // title instead of being reset to the branded companion title.
        this.syncEntryWindowTitle(entry)
        this.applyWindowMenu(entry)
        this.pushEntryTitlebarState(entry)
      }
    }
  }

  syncAddressBarSettings(): void {
    for (const entry of this.windows.values()) {
      this.pushEntryTitlebarState(entry)
    }
  }

  syncToolbarPrefs(): void {
    for (const entry of this.windows.values()) {
      this.pushEntryTitlebarState(entry)
    }
  }

  private getEntryDesiredTopChromeTier(entry: CompanionWindowEntry): TopChromeTier {
    if (entry.windowKind === 'external') return 0
    return sanitizeTopChromeTier(entry.topChromeTierOverride ?? this.getDefaultTopChromeTier?.())
  }

  private getEntryTopChromeOrder(entry: CompanionWindowEntry): TopChromeOrder {
    return sanitizeTopChromeOrder(
      entry.topChromeOrderOverride ?? this.getDefaultTopChromeOrder?.() ?? DEFAULT_TOP_CHROME_ORDER,
    )
  }

  private resolveEntryTopChromeLayout(
    entry: CompanionWindowEntry,
    contentHeight: number,
  ): {
    titleBarHeight: number
    topChromeTier: TopChromeTier
    topBarHeight: number
  } {
    if (entry.windowKind === 'external') {
      return {
        titleBarHeight: COMPANION_EXTERNAL_CHROME_HEIGHT,
        topChromeTier: 0,
        topBarHeight: COMPANION_EXTERNAL_CHROME_HEIGHT,
      }
    }
    const order = this.getEntryTopChromeOrder(entry)
    const minimizedOrEmpty =
      entry.win.isMinimized() || !Number.isFinite(contentHeight) || contentHeight <= 0
    const topChromeTier = minimizedOrEmpty
      ? entry.resolvedTopChromeTier
      : computeEffectiveTopChromeTier({
          tier: this.getEntryDesiredTopChromeTier(entry),
          order,
          contentHeight,
          titleBarHeight: COMPANION_TITLE_BAR_HEIGHT,
          onboardingActive: false,
          immersiveHidden: false,
        })
    return {
      titleBarHeight: COMPANION_TITLE_BAR_HEIGHT,
      topChromeTier,
      topBarHeight: COMPANION_TITLE_BAR_HEIGHT + computeTopChromeExtraHeight(topChromeTier, order),
    }
  }

  private sendEntryTopChromeMotion(
    entry: CompanionWindowEntry,
    extraHeight: number | null,
    animating: boolean,
  ): void {
    if (entry.win.isDestroyed()) return
    const wc = entry.win.webContents
    if (!wc || wc.isDestroyed()) return
    wc.send(IPC_CHANNELS.COMPANION_TITLEBAR_TOP_CHROME_MOTION, { extraHeight, animating })
  }

  private stopEntryTopChromeMotion(
    entry: CompanionWindowEntry,
    options?: { notifyRenderer?: boolean },
  ): void {
    entry.topChromeMotion.stop(options)
  }

  private animateEntryTopChromeTransition(
    entry: CompanionWindowEntry,
    prevExtra: number,
    options?: { animate?: boolean },
  ): void {
    if (entry.windowKind === 'external' || entry.win.isDestroyed()) return
    entry.topChromeMotion.transition({
      prevExtra,
      animate: options?.animate,
      resolveTarget: (contentHeight) => {
        const resolved = this.resolveEntryTopChromeLayout(entry, contentHeight)
        entry.resolvedTopChromeTier = resolved.topChromeTier
        return {
          targetExtra: computeTopChromeExtraHeight(
            resolved.topChromeTier,
            this.getEntryTopChromeOrder(entry),
          ),
          titleBarHeight: COMPANION_TITLE_BAR_HEIGHT,
        }
      },
      emitState: () => this.pushEntryTitlebarState(entry),
    })
  }

  private setEntryTopChromeTier(
    entry: CompanionWindowEntry,
    tier: TopChromeTier,
    options?: { animate?: boolean },
  ): void {
    if (entry.windowKind === 'external' || entry.win.isDestroyed()) return
    const nextTier = sanitizeTopChromeTier(tier)
    const currentEffective = this.getEntryDesiredTopChromeTier(entry)
    if (currentEffective === nextTier && !entry.topChromeMotion.hasPendingOverride()) return
    const prevExtra =
      entry.topChromeMotion.getOverrideExtraHeight() ??
      computeTopChromeExtraHeight(entry.resolvedTopChromeTier, this.getEntryTopChromeOrder(entry))
    entry.topChromeTierOverride = nextTier
    this.animateEntryTopChromeTransition(entry, prevExtra, options)
  }

  private setEntryTopChromeOrder(
    entry: CompanionWindowEntry,
    order: TopChromeOrder,
    options?: { animate?: boolean },
  ): void {
    if (entry.windowKind === 'external' || entry.win.isDestroyed()) return
    const nextOrder = sanitizeTopChromeOrder(order)
    if (this.getEntryTopChromeOrder(entry) === nextOrder) return
    const prevExtra =
      entry.topChromeMotion.getOverrideExtraHeight() ??
      computeTopChromeExtraHeight(entry.resolvedTopChromeTier, this.getEntryTopChromeOrder(entry))
    entry.topChromeOrderOverride = nextOrder
    this.animateEntryTopChromeTransition(entry, prevExtra, options)
  }

  private setEntryTopChromeDragPreview(
    entry: CompanionWindowEntry,
    extraHeight: number | null,
    options?: { animateBack?: boolean },
  ): void {
    if (entry.windowKind === 'external' || entry.win.isDestroyed()) return
    entry.topChromeMotion.setDragPreview(extraHeight, {
      getTargetExtra: () =>
        computeTopChromeExtraHeight(entry.resolvedTopChromeTier, this.getEntryTopChromeOrder(entry)),
      animateBack: options?.animateBack,
    })
  }

  private getEntryTopBookmarkBarBottomY(entry: CompanionWindowEntry): number {
    if (entry.windowKind === 'external') return entry.topBarHeight
    if (
      this.getEntryTopChromeOrder(entry) === 'bookmarks-first' &&
      entry.resolvedTopChromeTier >= 1 &&
      entry.topChromeMotion.getOverrideExtraHeight() === null
    ) {
      return COMPANION_TITLE_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT
    }
    return entry.topBarHeight
  }

  private getEntryTopAddressBarBottomY(entry: CompanionWindowEntry): number {
    if (entry.windowKind === 'external') return entry.topBarHeight
    const order = this.getEntryTopChromeOrder(entry)
    if (!isTopChromeAddressRowVisible(entry.resolvedTopChromeTier, order)) {
      return COMPANION_TITLE_BAR_HEIGHT
    }
    if (order === 'address-first' && entry.topChromeMotion.getOverrideExtraHeight() === null) {
      return COMPANION_TITLE_BAR_HEIGHT + TOP_ADDRESS_BAR_HEIGHT
    }
    return entry.topBarHeight
  }

  syncTopChromeSettings(options?: { animate?: boolean }): void {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed() || entry.windowKind === 'external') continue
      if (entry.topChromeTierOverride !== null && entry.topChromeOrderOverride !== null) {
        continue
      }
      const prevExtra =
        entry.topChromeMotion.getOverrideExtraHeight() ??
        Math.max(0, entry.topBarHeight - COMPANION_TITLE_BAR_HEIGHT)
      this.animateEntryTopChromeTransition(entry, prevExtra, options)
    }
  }

  syncBookmarks(): void {
    this.bookmarksVersion += 1
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.windowKind === 'game') {
        this.pushEntryTitlebarState(entry)
      }
    }
  }

  syncFloatingBalls(): void {
    this.floatingBallsVersion += 1
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.windowKind === 'game') {
        this.pushEntryTitlebarState(entry)
      }
    }
  }

  syncTheme(theme: AppTheme = this.getTheme()): void {
    const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light'
    if (this.lastSyncedTheme === normalized) return
    this.lastSyncedTheme = normalized
    const bg = getCompanionBgForTheme(normalized)
    for (const entry of this.windows.values()) {
      entry.overlayCoord.setTheme(normalized, { backgroundColor: bg })
      if (!entry.win.isDestroyed()) {
        if (typeof entry.win.setBackgroundColor === 'function') {
          entry.win.setBackgroundColor(bg)
        }
        applyWindowIconForTheme(entry.win, normalized)
        this.pushEntryTitlebarState(entry)
      }
      if (entry.windowKind === 'external') {
        for (const tab of entry.tabs) {
          if (!tab.view.webContents.isDestroyed() && typeof tab.view.setBackgroundColor === 'function') {
            tab.view.setBackgroundColor(bg)
          }
        }
      } else if (
        !entry.gameView.webContents.isDestroyed() &&
        typeof entry.gameView.setBackgroundColor === 'function'
      ) {
        entry.gameView.setBackgroundColor(bg)
      }
      entry.leftMaskView?.setBackgroundColor(bg)
      entry.rightMaskView?.setBackgroundColor(bg)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    }
  }

  private allocateWindowKey(): string {
    let idx = 1
    while (this.windows.has(`companion:${idx}`)) {
      idx += 1
    }
    return `companion:${idx}`
  }

  private findReusableExternalWindow(): CompanionWindowEntry | null {
    for (const entry of this.windows.values()) {
      if (
        !entry.win.isDestroyed() &&
        entry.windowKind === 'external' &&
        entry.tabs.length < MAX_EXTERNAL_COMPANION_TABS
      ) {
        return entry
      }
    }
    return null
  }

  open(options?: OpenCompanionWindowOptions): CompanionWindowSummary | null {
    const targetUrl = normalizeCompanionUrl(options?.url, this.getDefaultGameEntry())
    const isExternalInitialUrl = isExternalBrowsingUrl(targetUrl)
    const windowKind: CompanionWindowKind = isExternalInitialUrl ? 'external' : 'game'
    if (windowKind === 'external' && !options?.forceNewWindow) {
      const existing = this.findReusableExternalWindow()
      if (existing) {
        this.openExternalTab(existing, targetUrl, {
          activate: true,
          ...(typeof options?.isMuted === 'boolean' ? { isMuted: options.isMuted } : {}),
        })
        if (!existing.win.isDestroyed()) {
          if (existing.win.isMinimized()) existing.win.restore()
          existing.win.show()
          existing.win.focus()
        }
        return this.toSummary(existing)
      }
    }

    const windowKey = this.allocateWindowKey()
    const runtimeKey = `${this.profile.id}::${windowKey}`
    const anchorWin = this.getAnchorWindow?.()
    const anchorInsets = getWindowFrameInsets(anchorWin ?? null)
    const estFrameExtraW = anchorInsets.left + anchorInsets.right
    let initial: { bounds: Rectangle; dockSide: WindowDockSide }
    if (isExternalInitialUrl && !options?.dockSide) {
      const activeWorkArea =
        anchorWin && !anchorWin.isDestroyed()
          ? screen.getDisplayMatching(anchorWin.getBounds()).workArea
          : screen.getPrimaryDisplay().workArea
      const width = Math.max(
        MIN_COMPANION_WIDTH,
        Math.min(activeWorkArea.width, EXTERNAL_PAGE_MIN_CONTENT_WIDTH + estFrameExtraW),
      )
      const height = computeDefaultWindowHeight(
        activeWorkArea.height,
        MIN_COMPANION_HEIGHT,
        DEFAULT_COMPANION_HEIGHT,
      )
      const bounds = clampWindowBoundsToWorkArea(
        {
          x: activeWorkArea.x + Math.round((activeWorkArea.width - width) / 2),
          y: activeWorkArea.y + Math.round((activeWorkArea.height - height) / 2),
          width,
          height,
        },
        activeWorkArea,
        { width: MIN_COMPANION_WIDTH, height: MIN_COMPANION_HEIGHT },
      )
      initial = { bounds, dockSide: 'none' }
    } else {
      initial = this.dockManager.resolveInitialBounds({
        windowKey,
        kind: 'companion',
        defaultSize: {
          width: isExternalInitialUrl
            ? EXTERNAL_PAGE_MIN_CONTENT_WIDTH + estFrameExtraW
            : DEFAULT_COMPANION_WIDTH,
          height: DEFAULT_COMPANION_HEIGHT,
        },
        preferredDockSide: options?.dockSide,
        matchAnchorHeightUntilCustom: true,
        minHeight: MIN_COMPANION_HEIGHT,
        autoFlipSideWhenBlocked: true,
      })
      if (isExternalInitialUrl) {
        const workArea = screen.getDisplayMatching(initial.bounds).workArea
        const targetWidth = Math.max(
          MIN_COMPANION_WIDTH,
          Math.min(workArea.width, EXTERNAL_PAGE_MIN_CONTENT_WIDTH + estFrameExtraW),
        )
        if (initial.bounds.width < targetWidth) {
          const widened = clampWindowBoundsToWorkArea(
            { ...initial.bounds, width: targetWidth },
            workArea,
            { width: MIN_COMPANION_WIDTH, height: MIN_COMPANION_HEIGHT },
          )
          initial.bounds = {
            ...initial.bounds,
            x: widened.x,
            width: widened.width,
          }
        }
      }
    }

    const initialZoom = clampGameZoomFactor(
      options?.zoomFactor ??
        (isExternalInitialUrl
          ? DEFAULT_GAME_ZOOM_FACTOR
          : (this.getDefaultZoomFactor?.() ?? DEFAULT_GAME_ZOOM_FACTOR)),
    )
    const initialMuted =
      typeof options?.isMuted === 'boolean'
        ? options.isMuted
        : windowKind === 'game'
          ? Boolean(this.getDefaultMuted?.())
          : false

    // External URLs start with the host label as a placeholder (exactly what Chrome shows while
    // a page loads); the real `<title>` replaces it as soon as the document reports one.
    const initialWindowTitle = isExternalInitialUrl
      ? this.buildEntryOsWindowTitle(targetUrl, '')
      : this.buildWindowTitle()
    const theme = this.getTheme()
    const bg = getCompanionBgForTheme(theme)
    const iconPath = resolveAppIconPath(theme)
    const win = new BrowserWindow({
      x: initial.bounds.x,
      y: initial.bounds.y,
      width: initial.bounds.width,
      height: initial.bounds.height,
      minWidth: MIN_COMPANION_WIDTH,
      minHeight: MIN_COMPANION_HEIGHT,
      ...(iconPath ? { icon: iconPath } : {}),
      autoHideMenuBar: true,
      backgroundColor: bg,
      title: initialWindowTitle,
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 10, y: 8 } } : {}),
      webPreferences: {
        preload: path.join(this.preloadDir, 'companionTitlebarPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    const alwaysOnTop =
      this.getDefaultAlwaysOnTop?.() ??
      Boolean(anchorWin && !anchorWin.isDestroyed() && anchorWin.isAlwaysOnTop())
    if (alwaysOnTop) {
      win.setAlwaysOnTop(true, 'floating')
    }
    const initialOpacity = this.getDefaultWindowOpacity?.() ?? this.windowOpacity
    if (initialOpacity < 1) {
      applyOpacityToWindow(win, initialOpacity)
    }

    const gameClipView = new View()
    win.contentView.addChildView(gameClipView, 0)

    const allowBackgroundThrottling = this.shouldAllowBackgroundThrottling(windowKind)
    const additionalArguments =
      windowKind === 'game'
        ? buildGameViewAdditionalArguments(isMobileGameEntry(this.getDefaultGameEntry()))
        : []
    const gameView = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        ...(windowKind === 'game' ? { preload: path.join(this.preloadDir, 'gamePreload.js') } : {}),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: allowBackgroundThrottling,
        ...(additionalArguments.length > 0 ? { additionalArguments } : {}),
      },
    })
    gameView.setBackgroundColor(bg)
    const macClipper = new MacViewClipper(`companion:${windowKey}`)
    macClipper.captureBeforeMount(win)
    gameClipView.addChildView(gameView)

    let leftMaskView: View | null = null
    let rightMaskView: View | null = null
    if (process.platform === 'darwin') {
      leftMaskView = new View()
      leftMaskView.setBackgroundColor(bg)
      leftMaskView.setVisible(false)
      rightMaskView = new View()
      rightMaskView.setBackgroundColor(bg)
      rightMaskView.setVisible(false)
      win.contentView.addChildView(leftMaskView)
      win.contentView.addChildView(rightMaskView)
    }

    const gameSurfaceOverlay = new GameSurfaceOverlay({
      preloadDir: this.preloadDir,
      rendererDir: this.rendererDir,
      topSafeInsetPx: 0,
      onBookmarkInteractiveReset: () => this.bookmarkManager?.setHoveredIndex(null, runtimeKey),
      diagnosticsSink: this.diagnosticsSink,
      diagnosticsLabel: `game-surface-overlay:${runtimeKey}`,
    })
    const topToastOverlay = new TopToastOverlay({
      preloadDir: this.preloadDir,
      rendererDir: this.rendererDir,
      theme: theme === 'dark' ? 'dark' : 'light',
      language: this.getLanguage(),
    })

    const overlayCoord = new WindowOverlayCoordinator()
    overlayCoord.registerOverlay(
      toManagedOverlayEntry('game-surface-overlay', gameSurfaceOverlay),
    )
    overlayCoord.registerOverlay(
      toManagedOverlayEntry('top-toast-overlay', topToastOverlay),
    )

    const wc = gameView.webContents
    const wcId = wc.id
    wc.setBackgroundThrottling(allowBackgroundThrottling)
    wc.setZoomFactor(initialZoom)
    wc.setAudioMuted(initialMuted)

    const initialTab: ExternalCompanionTab | null =
      windowKind === 'external'
        ? {
            id: 'tab-1',
            view: gameView,
            currentUrl: targetUrl,
            pageTitle: '',
            pageFaviconDataUrl: this.getFaviconDataUrl?.(targetUrl) ?? null,
            isLoading: true,
            isMuted: initialMuted,
            wasMutedBeforeBossKey: initialMuted,
            zoomFactor: initialZoom,
            titleSync: new WindowTitleSync({
              isAlive: () => !entry.win.isDestroyed(),
              apply: () => this.pushEntryTitlebarState(entry),
            }),
            disposeTrackpadSwipe: null,
            disposeModifierGesture: null,
          }
        : null

    const initialOrder = sanitizeTopChromeOrder(this.getDefaultTopChromeOrder?.())
    const initialDesiredTier =
      windowKind === 'game' ? sanitizeTopChromeTier(this.getDefaultTopChromeTier?.()) : 0
    const initialResolvedTier: TopChromeTier =
      windowKind === 'game'
        ? computeEffectiveTopChromeTier({
            tier: initialDesiredTier,
            order: initialOrder,
            contentHeight: Math.max(1, initial.bounds.height),
            titleBarHeight: COMPANION_TITLE_BAR_HEIGHT,
            onboardingActive: false,
            immersiveHidden: false,
          })
        : 0

    const topChromeMotion = new TopChromeMotionController({
      canRunFrame: () =>
        !entry.win.isDestroyed() && !entry.win.isMinimized() && entry.windowKind !== 'external',
      canAnimate: () =>
        !entry.win.isDestroyed() && !entry.win.isMinimized() && entry.windowKind !== 'external',
      canRestoreFromDrag: () => !entry.win.isDestroyed() && entry.windowKind !== 'external',
      canFinishAnimation: () => !entry.win.isDestroyed(),
      getContentHeight: () => entry.win.getContentSize()[1] ?? 0,
      getTitleBarHeight: () => COMPANION_TITLE_BAR_HEIGHT,
      onSendMotion: (extraHeight, animating) =>
        this.sendEntryTopChromeMotion(entry, extraHeight, animating),
      onUpdateBounds: (opts) => {
        this.updateEntryViewBounds(entry, opts)
      },
    })

    const mobileTouchEmulationCtrl = new MobileTouchEmulationController(
      false,
      this.diagnosticsSink,
    )
    const mobileFocusEmulationCtrl =
      windowKind === 'game'
        ? new MobileFocusEmulationController(false, this.diagnosticsSink)
        : null
    const beforeMouseGestureTracker = new BeforeMouseGestureTracker({
      isActive: () =>
        windowKind === 'game' &&
        mobileTouchEmulationCtrl.isApplied() &&
        (this.gestureManager?.isEnabled() ?? true),
      onPointerPhase: (phase) => {
        this.gestureManager?.handlePointerEvent(phase, runtimeKey, 'mouse')
      },
      isSecondaryButtonPressed: () => queryWinSecondaryMouseButtonPressed(),
    })

    const entry: CompanionWindowEntry = {
      windowKey,
      runtimeKey,
      windowKind,
      topBarHeight:
        windowKind === 'external'
          ? COMPANION_EXTERNAL_CHROME_HEIGHT
          : COMPANION_TITLE_BAR_HEIGHT + computeTopChromeExtraHeight(initialResolvedTier, initialOrder),
      topChromeTierOverride: null,
      topChromeOrderOverride: null,
      resolvedTopChromeTier: initialResolvedTier,
      topChromeMotion,
      lastPushedBookmarksVersion: 0,
      lastPushedFloatingBallsVersion: 0,
      win,
      gameClipView,
      gameView,
      tabs: initialTab ? [initialTab] : [],
      activeTabId: initialTab ? initialTab.id : null,
      nextTabSeq: initialTab ? 1 : 0,
      focusAddressBarSeq: 0,
      leftMaskView,
      rightMaskView,
      macClipper,
      gameSurfaceOverlay,
      topToastOverlay,
      overlayCoord,
      winSnapCtrl: new WinSnapMaximizeController(),
      reloadGuard: new ReloadMetricsGuard({
        onSettled: (committedMetrics) => {
          if (entry.win.isDestroyed() || entry.gameView.webContents.isDestroyed()) return
          if (committedMetrics) {
            this.handleGameMetrics(entry.gameView.webContents, committedMetrics)
            return
          }
          this.syncWindowFitWidth(entry)
        },
      }),
      mobileScrollbarCssCtrl: new MobileScrollbarCssController(
        isMobileGameEntry(this.getDefaultGameEntry()),
      ),
      mobileTouchEmulationCtrl,
      mobileFocusEmulationCtrl,
      beforeMouseGestureTracker,
      minimizeKeepAlive:
        windowKind === 'game'
          ? new MinimizeKeepAliveHost({
              label: 'companion',
              diagnosticsSink: this.diagnosticsSink,
            })
          : null,
      metrics: { ...DEFAULT_GAME_METRICS },
      stableGbfGameWidth: 0,
      lastClipBounds: null,
      lastGameBounds: null,
      clipChangedDuringMotion: false,
      dockSide: initial.dockSide,
      zoomFactor: initialZoom,
      isMuted: initialMuted,
      mobageBarVisible: Boolean(
        options?.mobageBarVisible ?? this.getDefaultMobageBarVisible?.() ?? false,
      ),
      gbfSubmenuVisible: Boolean(
        options?.gbfSubmenuVisible ?? this.getDefaultGbfSubmenuVisible?.() ?? false,
      ),
      currentUrl: targetUrl,
      pageTitle: '',
      // Prefill from the memory cache so opening a saved quick site shows its icon on the very
      // first frame instead of flashing the generic companion chrome.
      pageFaviconDataUrl: isExternalInitialUrl
        ? (this.getFaviconDataUrl?.(targetUrl) ?? null)
        : null,
      titleDeduper: new OsWindowTitleDeduper(initialWindowTitle),
      titleSync: new WindowTitleSync({
        isAlive: () => !entry.win.isDestroyed(),
        apply: () => this.applyEntryTitleSync(entry),
      }),
      isProgrammaticResize: false,
      disposeTrackpadSwipe: null,
      disposeModifierGesture: null,
      wasVisibleBeforeBossKey: false,
      wasMinimizedBeforeBossKey: false,
      wasMutedBeforeBossKey: initialMuted,
      externalExpandRestoreSnapshot: null,
      programmaticResizeUntil: 0,
      macTilingTracker: new MacTilingResizeTracker(),
    }

    this.windows.set(windowKey, entry)
    this.wcToKey.set(wcId, windowKey)
    this.syncEntryTrackpadSwipe(entry)
    const winWc = win.webContents
    if (typeof winWc?.id === 'number') {
      this.winWcToKey.set(winWc.id, windowKey)
    }

    if (process.platform !== 'darwin') {
      entry.winSnapCtrl.attach(win, {
        onHoverActiveChanged: (state) => this.emitWinMaxButtonState(entry, state),
        onClick: () => this.toggleMaximizeEntry(entry),
      })
    }

    if (winWc) {
      winWc.on('page-title-updated', (event) => {
        event.preventDefault()
      })
      winWc.on('before-input-event', (event, input) => {
        if (isResetWindowOpacityShortcut(input, process.platform)) {
          event.preventDefault()
          this.onResetWindowOpacity?.()
          return
        }
        if (isAlwaysOnTopShortcut(input, process.platform)) {
          event.preventDefault()
          this.toggleEntryAlwaysOnTop(entry)
          return
        }
        if (this.handleExternalTabShortcut(entry, input)) {
          event.preventDefault()
          return
        }
        if (isFocusAddressBarShortcut(input, process.platform)) {
          event.preventDefault()
          this.focusEntryAddressBar(entry)
          return
        }
        if (isHardReloadShortcut(input, process.platform)) {
          event.preventDefault()
          this.reloadEntryIgnoringCache(entry)
          return
        }
        if (
          isWindowsF5ReloadShortcut(input, process.platform) &&
          !this.bookmarkManager?.hasNonReloadBookmarkForKey('F5') &&
          !this.floatingBallManager?.hasActiveKeymap('F5')
        ) {
          event.preventDefault()
          this.reloadEntry(entry)
        }
      })
      winWc.on('did-finish-load', () => {
        this.pushEntryTitlebarState(entry)
      })
    }

    const initialTheme: AppTheme = theme === 'dark' ? 'dark' : 'light'
    const initialLang: AppLanguage = this.getLanguage()
    // The companion window body is the local titlebar document; game content lives in its own
    // WebContents view below and is never navigated by the titlebar itself.
    applyLocalWindowNavigationGuards(
      win.webContents,
      resolveLocalRendererUrl(this.rendererDir, 'companionTitlebar.html'),
    )
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const titlebarUrl = new URL(
        'companionTitlebar.html',
        rendererUrl.endsWith('/') ? rendererUrl : `${rendererUrl}/`,
      )
      titlebarUrl.searchParams.set('theme', initialTheme)
      titlebarUrl.searchParams.set('lang', initialLang)
      void win.loadURL(titlebarUrl.toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'companionTitlebar.html'), {
        query: { theme: initialTheme, lang: initialLang },
      })
    }

    gameSurfaceOverlay.init(win)
    topToastOverlay.init(win)
    this.syncEntryChildAlwaysOnTop(entry, alwaysOnTop)
    if (initialOpacity < 1) {
      entry.overlayCoord.syncOpacity(win, initialOpacity)
    }

    this.registerOverlayManagers(entry)
    this.configureWindowOpenHandler(wc, entry)
    if (entry.windowKind === 'game') {
      this.attachMobageGoogleLoginObserverForWc(wc, entry, entry.win)
    }
    if (entry.windowKind === 'external' && initialTab) {
      this.attachExternalTabListeners(entry, initialTab)
    } else {
      this.attachWebContentsListeners(entry)
    }
    this.applyWindowMenu(entry)

    win.on('resize', () => {
      this.stopEntryTopChromeMotion(entry)
      if (
        !entry.isProgrammaticResize &&
        Date.now() >= entry.programmaticResizeUntil &&
        !this.dockManager.isSyncingBounds()
      ) {
        if (process.platform === 'darwin') {
          const macInLiveResize = queryMacWindowInLiveResize(entry.win)
          entry.macTilingTracker.onResize(
            macInLiveResize,
            macInLiveResize === true ? isMacPrimaryMouseButtonPressed() : false,
            () => this.isEntrySnapped(entry),
          )
        }
        if (
          entry.externalExpandRestoreSnapshot &&
          sizeDiffers(entry.win.getBounds(), entry.externalExpandRestoreSnapshot.expandedBounds, 4)
        ) {
          entry.externalExpandRestoreSnapshot = null
        }
      }
      this.updateEntryViewBounds(entry)
    })
    win.on('maximize', () => {
      entry.externalExpandRestoreSnapshot = null
      entry.macTilingTracker.reset()
      this.updateEntryViewBounds(entry)
      this.pushEntryTitlebarState(entry)
    })
    win.on('unmaximize', () => {
      entry.macTilingTracker.reset()
      this.syncWindowFitWidth(entry, { allowShrink: false })
      this.pushEntryTitlebarState(entry)
    })
    win.on('enter-full-screen', () => {
      this.stopEntryTopChromeMotion(entry)
      entry.externalExpandRestoreSnapshot = null
      entry.macTilingTracker.reset()
      this.updateEntryViewBounds(entry)
      this.pushEntryTitlebarState(entry)
    })
    win.on('leave-full-screen', () => {
      this.stopEntryTopChromeMotion(entry)
      this.updateEntryViewBounds(entry)
      this.pushEntryTitlebarState(entry)
    })
    win.on('always-on-top-changed', (_e, isOnTop) => {
      this.syncEntryChildAlwaysOnTop(entry, isOnTop)
      this.pushEntryTitlebarState(entry)
    })
    const syncEntryOverlaysOnMove = (): void => {
      if (
        !entry.isProgrammaticResize &&
        Date.now() >= entry.programmaticResizeUntil &&
        !this.dockManager.isSyncingBounds()
      ) {
        entry.macTilingTracker.onMove(() => this.isEntrySnapped(entry))
        if (
          entry.dockSide === 'none' &&
          entry.externalExpandRestoreSnapshot &&
          boundsDiffer(entry.win.getBounds(), entry.externalExpandRestoreSnapshot.expandedBounds, 4)
        ) {
          entry.externalExpandRestoreSnapshot = null
        }
      }
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      entry.topToastOverlay.syncBounds(this.getEntryTopToastAnchorBounds(entry))
    }
    win.on('move', syncEntryOverlaysOnMove)
    if (process.platform !== 'darwin') {
      win.on('moved', syncEntryOverlaysOnMove)
    }
    const isEntryMinimized = (): boolean =>
      typeof entry.win.isMinimized === 'function' && entry.win.isMinimized()
    const syncEntryOnPresent = (options?: { forceUnpark?: boolean }): void => {
      if (options?.forceUnpark || (!entry.win.isDestroyed() && !isEntryMinimized())) {
        this.unparkEntryGameViewFromMinimize(entry)
      }
      if (!this.updateEntryViewBounds(entry)) {
        this.bookmarkManager?.syncOverlay(entry.runtimeKey)
        this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      }
    }
    win.on('restore', () => syncEntryOnPresent({ forceUnpark: true }))
    win.on('show', () => {
      syncEntryOnPresent()
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    win.on('focus', () => {
      if (
        !entry.win.isDestroyed() &&
        !isEntryMinimized() &&
        this.unparkEntryGameViewFromMinimize(entry)
      ) {
        this.updateEntryViewBounds(entry)
      }
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      this.onWindowFocusChanged?.(true)
    })
    win.on('minimize', () => {
      this.stopEntryTopChromeMotion(entry)
      this.parkEntryGameViewForMinimize(entry)
      entry.beforeMouseGestureTracker.reset()
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      entry.topToastOverlay.hideImmediate()
    })
    win.on('hide', () => {
      this.bookmarkOverflowMenu?.closeIfParent(entry.win)
      this.stopEntryTopChromeMotion(entry)
      entry.beforeMouseGestureTracker.reset()
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      entry.topToastOverlay.hideImmediate()
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    win.on('blur', () => {
      entry.beforeMouseGestureTracker.reset()
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      this.onWindowFocusChanged?.(false)
    })
    win.on('close', () => {
      this.bookmarkOverflowMenu?.closeIfParent(entry.win)
      this.unparkEntryGameViewFromMinimize(entry, { destroyHost: true })
      this.stopEntryTopChromeMotion(entry, { notifyRenderer: false })
      this.clearEntryTitleSyncTimer(entry)
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
      entry.winSnapCtrl.detach(entry.win)
      try {
        if (entry.windowKind === 'external') {
          for (const tab of entry.tabs) {
            this.clearTabTitleSyncTimer(tab)
            if (!tab.view.webContents.isDestroyed()) {
              tab.view.webContents.setAudioMuted(true)
            }
          }
        } else if (!entry.gameView.webContents.isDestroyed()) {
          entry.gameView.webContents.setAudioMuted(true)
        }
      } catch {
        // Ignore mute errors during teardown
      }
    })
    win.on('closed', () => {
      this.clearEntryTitleSyncTimer(entry)
      entry.topChromeMotion.dispose()
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
      entry.winSnapCtrl.detach(entry.win)
      entry.reloadGuard.reset()
      entry.macClipper.reset(entry.win)
      entry.minimizeKeepAlive?.dispose()
      entry.beforeMouseGestureTracker.dispose()
      this.destroyAllEntryViews(entry)
      entry.overlayCoord.closeAllPopups()
      this.gestureManager?.unregisterRuntime(entry.runtimeKey)
      this.bookmarkManager?.unregisterRuntime(entry.runtimeKey)
      this.floatingBallManager?.unregisterRuntime(entry.runtimeKey)
      entry.overlayCoord.disposeManagedOverlays()
      if (typeof winWc?.id === 'number') {
        this.winWcToKey.delete(winWc.id)
      }
      this.wcToKey.delete(wcId)
      this.windows.delete(windowKey)
    })
    win.on('app-command', (event, cmd) => {
      if (cmd !== 'browser-backward' && cmd !== 'browser-forward') return
      const baseKey = cmd === 'browser-backward' ? '鼠标侧键1' : '鼠标侧键2'
      if (
        this.bookmarkManager?.handleAppCommand(baseKey, entry.runtimeKey) ||
        this.floatingBallManager?.handleAppCommand(baseKey, entry.runtimeKey)
      ) {
        event.preventDefault()
      }
    })

    this.dockManager.registerWindow({
      windowKey,
      kind: 'companion',
      win,
      initialSize: { width: initial.bounds.width, height: initial.bounds.height },
      defaultDockSide: initial.dockSide,
      matchAnchorHeightUntilCustom: true,
      minHeight: MIN_COMPANION_HEIGHT,
      autoFlipSideWhenBlocked: true,
      shouldPersistPlacement: () =>
        !entry.externalExpandRestoreSnapshot &&
        !isExternalBrowsingUrl(entry.currentUrl) &&
        !isExternalBrowsingUrl(this.getEntryCurrentUrl(entry)),
      onDockSideChanged: (side) => {
        entry.dockSide = side
        this.applyWindowMenu(entry)
      },
    })

    this.updateEntryViewBounds(entry)
    this.bookmarkManager?.syncOverlay(entry.runtimeKey)
    this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    void wc.loadURL(targetUrl)

    return this.toSummary(entry)
  }

  private syncEntryChildAlwaysOnTop(entry: CompanionWindowEntry, alwaysOnTop: boolean): void {
    entry.overlayCoord.syncAlwaysOnTop(entry.win, alwaysOnTop)
  }

  private trackEntryPopup(entry: CompanionWindowEntry, popup: BrowserWindow): void {
    entry.overlayCoord.trackPopupWindow(popup, {
      isClosingOrDisposed: entry.win.isDestroyed(),
      alwaysOnTop: !entry.win.isDestroyed() && entry.win.isAlwaysOnTop(),
      windowOpacity: this.windowOpacity,
    })
  }

  private getEntryClipScreenBounds(entry: CompanionWindowEntry): Rectangle | null {
    const clip = entry.gameClipView.getBounds() ?? entry.lastClipBounds
    return WindowOverlayCoordinator.getGameClipScreenBounds(entry.win, clip)
  }

  private shouldShowEntryOverlay(entry: CompanionWindowEntry): boolean {
    return WindowOverlayCoordinator.shouldShowOverlay({
      mainWindow: entry.win,
      overlayPersistentWhenUnfocused: this.overlayPersistentWhenUnfocused,
      isDragging: false,
      onboardingActive: false,
      hasGameLoadError: false,
      clipScreenBounds: this.getEntryClipScreenBounds(entry),
      metrics: entry.metrics,
      requireGameColumn: true,
    })
  }

  private getEntryTopToastAnchorBounds(entry: CompanionWindowEntry): Rectangle | null {
    const clipBounds = this.getEntryClipScreenBounds(entry)
    if (clipBounds) {
      return clipBounds
    }
    if (
      entry.win.isDestroyed() ||
      entry.win.isMinimized() ||
      !entry.win.isVisible()
    ) {
      return null
    }
    const content = entry.win.getContentBounds()
    const topOffset = Math.max(0, entry.topBarHeight)
    const height = content.height - topOffset
    if (content.width <= 0 || height <= 0) {
      return null
    }
    return {
      x: content.x,
      y: content.y + topOffset,
      width: content.width,
      height,
    }
  }

  private popupEntryToolbarMenuTemplate(
    entry: CompanionWindowEntry,
    template: MenuItemConstructorOptions[],
    anchorX?: number,
    anchorY?: number,
  ): void {
    if (entry.win.isDestroyed()) return
    const [contentWidth, contentHeight] = entry.win.getContentSize()
    const popupOptions: { window: BrowserWindow; x?: number; y?: number } = { window: entry.win }
    if (typeof anchorX === 'number' && Number.isFinite(anchorX)) {
      popupOptions.x = Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(anchorX)))
      const targetY =
        typeof anchorY === 'number' && Number.isFinite(anchorY)
          ? anchorY
          : COMPANION_TITLE_BAR_HEIGHT
      popupOptions.y = Math.max(0, Math.min(Math.max(0, contentHeight - 1), Math.round(targetY)))
    }
    Menu.buildFromTemplate(template).popup(popupOptions)
  }

  private shouldShowEntryFloatingBallOverlay(entry: CompanionWindowEntry): boolean {
    return WindowOverlayCoordinator.shouldShowOverlay({
      mainWindow: entry.win,
      overlayPersistentWhenUnfocused: this.overlayPersistentWhenUnfocused,
      isDragging: false,
      onboardingActive: false,
      hasGameLoadError: false,
      clipScreenBounds: this.getEntryClipScreenBounds(entry),
      requireGameColumn: false,
    })
  }

  private getEntryCurrentUrl(entry: CompanionWindowEntry): string {
    const wc = entry.gameView.webContents
    return !wc.isDestroyed() ? wc.getURL() || entry.currentUrl : entry.currentUrl
  }

  private navigateEntry(entry: CompanionWindowEntry, url: string): void {
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      return
    }
    const wc = entry.gameView.webContents
    if (!wc.isDestroyed()) {
      void wc.loadURL(url)
    }
  }

  private goBackEntry(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    navigateHistoryBack(wc)
  }

  private goForwardEntry(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    navigateHistoryForward(wc)
  }

  private reloadEntry(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    if (!wc.isDestroyed()) {
      wc.reload()
    }
  }

  private reloadEntryIgnoringCache(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    if (wc.isDestroyed()) return
    const now = Date.now()
    const prev = this.hardReloadStateByWc.get(wc)
    if (prev?.inFlight || (prev && prev.lastAt > 0 && now - prev.lastAt < 250)) {
      return
    }
    if (entry.windowKind === 'external') {
      this.hardReloadStateByWc.set(wc, { inFlight: false, lastAt: now })
      wc.reloadIgnoringCache()
      return
    }
    const state = { inFlight: true, lastAt: now }
    this.hardReloadStateByWc.set(wc, state)
    void (async () => {
      try {
        await wc.session?.clearCache?.()
      } catch {
        // Best-effort HTTP cache eviction; still proceed with hard reload.
      }
      if (!wc.isDestroyed()) {
        wc.reloadIgnoringCache()
      }
    })().finally(() => {
      state.inFlight = false
      state.lastAt = Date.now()
    })
  }

  private registerOverlayManagers(entry: CompanionWindowEntry): void {
    this.bookmarkManager?.registerRuntime(entry.runtimeKey, entry.gameSurfaceOverlay.bookmarks, {
      getMainWindow: () => (entry.win.isDestroyed() ? null : entry.win),
      getOverlayBounds: () => this.getEntryClipScreenBounds(entry),
      shouldShowOverlay: () => this.shouldShowEntryOverlay(entry),
      getGameScale: () => computeGameViewportScale(entry.metrics, entry.zoomFactor),
      getCurrentGameUrl: () => this.getEntryCurrentUrl(entry),
      getFallbackGameEntry: () => this.getDefaultGameEntry(),
      navigate: (url) => this.navigateEntry(entry, url),
      goBack: () => this.goBackEntry(entry),
      goForward: () => this.goForwardEntry(entry),
      reload: () => this.reloadEntry(entry),
      openBookmarkManager: (editIndex) => this.onOpenBookmarkManager?.(editIndex),
      openInCompanionWindow: (url) => {
        this.open({ url })
      },
    })

    this.floatingBallManager?.registerRuntime(entry.runtimeKey, entry.gameSurfaceOverlay.floatingBall, {
      getHostWindow: () => (entry.win.isDestroyed() ? null : entry.win),
      getOverlayBounds: () => this.getEntryClipScreenBounds(entry),
      shouldShowOverlay: () => this.shouldShowEntryFloatingBallOverlay(entry),
      getCurrentGameUrl: () => this.getEntryCurrentUrl(entry),
      navigate: (url) => this.navigateEntry(entry, url),
      reload: () => this.reloadEntry(entry),
      openInCompanionWindow: (url) => {
        this.open({ url })
      },
      openFloatingBallSettings: () => this.onOpenFloatingBallSettings?.(),
      showToastFeedback: (payload) => {
        entry.topToastOverlay.show(payload, this.getEntryTopToastAnchorBounds(entry))
      },
      popupToolbarMenu: (template, anchorX, anchorY) => {
        this.popupEntryToolbarMenuTemplate(entry, template, anchorX, anchorY)
      },
    })

    this.gestureManager?.registerRuntime(entry.runtimeKey, entry.gameSurfaceOverlay.gesture, {
      getOverlayBounds: () => this.getEntryClipScreenBounds(entry),
      getCurrentGameUrl: () => this.getEntryCurrentUrl(entry),
      getFallbackGameEntry: () => this.getDefaultGameEntry(),
      goBack: () => this.goBackEntry(entry),
      goForward: () => this.goForwardEntry(entry),
      reload: () => this.reloadEntry(entry),
      navigate: (url) => this.navigateEntry(entry, url),
      toggleMute: () => {
        this.toggleEntryMute(entry)
      },
      toggleRightCollapse: () => {},
      toggleMobageBar: () => {
        this.toggleEntryMobageBar(entry)
      },
      toggleGbfSubmenu: () => {
        this.toggleEntryGbfSubmenu(entry)
      },
      toggleAlwaysOnTop: () => {
        this.toggleEntryAlwaysOnTop(entry)
      },
      openTarouWindowPanel: () => {
        this.onOpenPrimaryQuickPanel?.()
      },
      openCompanionWindow: () => {
        const targetUrl = resolveCompanionStartPageUrl(this.getCompanionStartPage?.(), {
          currentUrl: this.getEntryCurrentUrl(entry),
          entry: this.getDefaultGameEntry(),
        })
        this.open({ url: targetUrl })
      },
      rightClickTap: {
        getState: () =>
          this.floatingBallManager?.getRightClickGestureState(entry.runtimeKey) ?? 'inactive',
        onTap: () => this.floatingBallManager?.tryHandleRightClickTap(entry.runtimeKey) ?? false,
      },
    })

    if (process.platform === 'darwin') {
      entry.disposeModifierGesture?.()
      entry.disposeModifierGesture = registerModifierGestureTarget({
        runtimeId: entry.runtimeKey,
        getWindow: () => (entry.win.isDestroyed() ? null : entry.win),
        getWebContents: () =>
          entry.gameView.webContents.isDestroyed() ? null : entry.gameView.webContents,
        getGameBounds: () => this.getEntryClipScreenBounds(entry),
        isGameVisible: () => !entry.win.isDestroyed() && (entry.win.isVisible?.() ?? true),
        getDiagnostics: () => this.diagnosticsSink ?? null,
      })
    }
  }

  private configureWindowOpenHandler(wc: WebContents, entry: CompanionWindowEntry): void {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isAllowedPopupUrl(url)) {
        return { action: 'deny' }
      }
      if (
        entry.windowKind === 'external' &&
        (disposition === 'foreground-tab' || disposition === 'background-tab') &&
        isExternalBrowsingUrl(url)
      ) {
        if (entry.tabs.length < MAX_EXTERNAL_COMPANION_TABS) {
          this.openExternalTab(entry, url, { activate: disposition === 'foreground-tab' })
        } else {
          this.open({ url })
        }
        return { action: 'deny' }
      }
      if (shouldOpenPopupUrlInCompanion(url, disposition)) {
        this.open({ url })
        return { action: 'deny' }
      }
      try {
        const parsed = new URL(url)
        if (entry.windowKind === 'game' && isGBFGameApiHost(parsed.hostname)) {
          if (!entry.gameView.webContents.isDestroyed()) {
            void entry.gameView.webContents.loadURL(url)
          }
          return { action: 'deny' }
        }
      } catch {
        // Ignore malformed URL
      }
      const theme = this.getTheme()
      const iconPath = resolveAppIconPath(theme)
      const allowPopupThrottling = this.shouldAllowBackgroundThrottling(entry.windowKind)
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 740,
          ...(iconPath ? { icon: iconPath } : {}),
          autoHideMenuBar: true,
          backgroundColor: getCompanionBgForTheme(theme),
          webPreferences: {
            partition: this.partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: allowPopupThrottling,
          },
        },
      }
    })

    wc.on('did-create-window', (childWin) => {
      const parentUa = typeof wc.getUserAgent === 'function' ? wc.getUserAgent() : ''
      if (parentUa) {
        childWin.webContents.setUserAgent(parentUa)
      }
      childWin.setMenuBarVisibility(false)
      childWin.webContents.setBackgroundThrottling(
        this.shouldAllowBackgroundThrottling(entry.windowKind),
      )
      this.trackEntryPopup(entry, childWin)
      this.configureWindowOpenHandler(childWin.webContents, entry)
      if (entry.windowKind === 'game') {
        this.attachMobageGoogleLoginObserverForWc(
          childWin.webContents,
          entry,
          childWin,
          safeGetWebContentsUrl(wc),
        )
        attachGameWebContentsDiagnostics(childWin.webContents, this.diagnosticsSink, {
          source: `${entry.windowKey}:popup`,
        })
        if (this.diagnosticsSink?.isEnabled()) {
          const childUrl =
            typeof childWin.webContents.getURL === 'function' ? childWin.webContents.getURL() : ''
          this.diagnosticsSink({
            category: 'nav',
            event: 'window-open-created',
            data: {
              source: entry.windowKey,
              url: redactUrlForDiagnostics(childUrl),
            },
          })
        }
      }
    })
  }

  private attachMobageGoogleLoginObserverForWc(
    wc: WebContents,
    entry: CompanionWindowEntry,
    sourceWindow: BaseWindow,
    openerUrl?: string,
  ): void {
    attachMobageGoogleLoginObserver(wc, {
      ...(openerUrl !== undefined ? { openerUrl } : {}),
      onDetected: () => {
        if (entry.windowKind !== 'game') return
        this.onMobageGoogleLoginDetected?.(sourceWindow)
      },
      shouldObserve: () =>
        entry.windowKind === 'game' && Boolean(this.onMobageGoogleLoginDetected),
    })
  }

  private clearTabTitleSyncTimer(tab: ExternalCompanionTab): void {
    tab.titleSync.clear()
  }

  private scheduleTabTitleSync(entry: CompanionWindowEntry, tab: ExternalCompanionTab): void {
    if (entry.win.isDestroyed()) return
    if (tab.id === entry.activeTabId) {
      entry.pageTitle = tab.pageTitle
      this.scheduleEntryTitleSync(entry)
      return
    }
    tab.titleSync.schedule()
  }

  private getActiveExternalTab(entry: CompanionWindowEntry): ExternalCompanionTab | null {
    if (entry.windowKind !== 'external') return null
    return (
      entry.tabs.find((t) => t.id === entry.activeTabId) ??
      entry.tabs[0] ??
      null
    )
  }

  private buildExternalTabDisplayTitle(tab: ExternalCompanionTab): string {
    const url =
      !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL()
        ? tab.view.webContents.getURL()
        : tab.currentUrl
    if (!url || url === 'about:blank') {
      return this.t('menus.companionWindow.newTabTitle')
    }
    return resolveExternalPageDisplayTitle({
      currentUrl: url,
      pageTitle: tab.pageTitle,
      fallbackTitle: this.t('menus.companionWindow.newTabTitle'),
    })
  }

  private handleExternalTabShortcut(
    entry: CompanionWindowEntry,
    input: Electron.Input,
  ): boolean {
    if (entry.windowKind !== 'external' || input.type !== 'keyDown') return false
    const key = input.key.toLowerCase()
    if (input.key === 'Tab' && input.control && !input.alt && !input.meta) {
      this.cycleExternalTab(entry, input.shift ? -1 : 1)
      return true
    }
    const primaryMod =
      process.platform === 'darwin'
        ? input.meta && !input.control && !input.alt && !input.shift
        : input.control && !input.meta && !input.alt && !input.shift
    if (!primaryMod) return false
    // macOS reserves Cmd+T globally for Always on Top (see appMenu.ts / platform.ts).
    if (key === 't' && process.platform !== 'darwin') {
      this.openNewBlankExternalTab(entry)
      return true
    }
    if (key === 'w') {
      const active = this.getActiveExternalTab(entry)
      if (active) {
        this.closeExternalTab(entry, active.id)
      } else if (!entry.win.isDestroyed()) {
        entry.win.close()
      }
      return true
    }
    if (/^[1-9]$/.test(key) && entry.tabs.length > 0) {
      const idx = key === '9' ? entry.tabs.length - 1 : Math.min(Number(key) - 1, entry.tabs.length - 1)
      const target = entry.tabs[idx]
      if (target) this.activateExternalTab(entry, target.id)
      return true
    }
    return false
  }

  private openExternalTab(
    entry: CompanionWindowEntry,
    rawUrl: string,
    options?: { activate?: boolean; focusAddressBar?: boolean; isMuted?: boolean },
  ): ExternalCompanionTab | null {
    if (entry.windowKind !== 'external' || entry.win.isDestroyed()) return null
    if (entry.tabs.length >= MAX_EXTERNAL_COMPANION_TABS) return null

    const targetUrl = rawUrl === 'about:blank' ? 'about:blank' : normalizeCompanionUrl(rawUrl, this.getDefaultGameEntry())
    const bg = getCompanionBgForTheme(this.getTheme())
    const tabId = `tab-${++entry.nextTabSeq}`

    const view = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: true,
      },
    })
    view.setBackgroundColor(bg)
    entry.gameClipView.addChildView(view)

    const wc = view.webContents
    const initialTabMuted = Boolean(options?.isMuted)
    wc.setBackgroundThrottling(true)
    wc.setZoomFactor(entry.zoomFactor)
    wc.setAudioMuted(initialTabMuted)
    this.wcToKey.set(wc.id, entry.windowKey)

    const tab: ExternalCompanionTab = {
      id: tabId,
      view,
      currentUrl: targetUrl,
      pageTitle: '',
      pageFaviconDataUrl:
        targetUrl === 'about:blank' ? null : (this.getFaviconDataUrl?.(targetUrl) ?? null),
      isLoading: targetUrl !== 'about:blank',
      isMuted: initialTabMuted,
      wasMutedBeforeBossKey: initialTabMuted,
      zoomFactor: entry.zoomFactor,
      titleSync: new WindowTitleSync({
        isAlive: () => !entry.win.isDestroyed(),
        apply: () => this.pushEntryTitlebarState(entry),
      }),
      disposeTrackpadSwipe: null,
      disposeModifierGesture: null,
    }
    entry.tabs.push(tab)

    this.configureWindowOpenHandler(wc, entry)
    this.attachExternalTabListeners(entry, tab)

    if (options?.activate !== false) {
      if (options?.focusAddressBar) {
        entry.focusAddressBarSeq += 1
      }
      this.activateExternalTab(entry, tab.id)
    } else {
      view.setVisible(false)
      this.pushEntryTitlebarState(entry)
    }

    if (targetUrl === 'about:blank') {
      void wc.loadURL('about:blank')
    } else {
      void wc.loadURL(targetUrl)
    }
    return tab
  }

  private openNewBlankExternalTab(entry: CompanionWindowEntry): void {
    const tab = this.openExternalTab(entry, 'about:blank', {
      activate: true,
      focusAddressBar: true,
    })
    if (tab && !entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
      entry.win.webContents.focus()
    }
  }

  private activateExternalTab(entry: CompanionWindowEntry, tabId: string): void {
    if (entry.windowKind !== 'external') return
    const target = entry.tabs.find((t) => t.id === tabId)
    if (!target) return

    entry.activeTabId = target.id
    entry.gameView = target.view
    entry.currentUrl =
      !target.view.webContents.isDestroyed() && target.view.webContents.getURL()
        ? target.view.webContents.getURL()
        : target.currentUrl
    entry.pageTitle = target.pageTitle
    entry.pageFaviconDataUrl = target.pageFaviconDataUrl
    entry.isMuted = target.isMuted
    entry.zoomFactor = target.zoomFactor

    for (const tab of entry.tabs) {
      const isActive = tab.id === target.id
      try {
        tab.view.setVisible(isActive)
      } catch {
        // Ignore destroyed view visibility toggle
      }
    }
    if (!target.view.webContents.isDestroyed()) {
      target.view.webContents.setZoomFactor(target.zoomFactor)
    }
    this.updateEntryViewBounds(entry)
    this.syncEntryWindowTitle(entry)
    this.applyWindowMenu(entry)
    this.pushEntryTitlebarState(entry)
    if (entry.disposeTrackpadSwipe) {
      this.releaseEntryTrackpadSwipe(entry)
      this.syncEntryTrackpadSwipe(entry)
    }
  }

  private cycleExternalTab(entry: CompanionWindowEntry, delta: 1 | -1): void {
    if (entry.windowKind !== 'external' || entry.tabs.length <= 1) return
    const currentIdx = entry.tabs.findIndex((t) => t.id === entry.activeTabId)
    const baseIdx = currentIdx >= 0 ? currentIdx : 0
    const nextIdx = (baseIdx + delta + entry.tabs.length) % entry.tabs.length
    const target = entry.tabs[nextIdx]
    if (target) {
      this.activateExternalTab(entry, target.id)
    }
  }

  private destroyExternalTabView(entry: CompanionWindowEntry, tab: ExternalCompanionTab): void {
    this.clearTabTitleSyncTimer(tab)
    try {
      entry.gameClipView.removeChildView(tab.view)
    } catch {
      // Ignore if already detached
    }
    const wc = tab.view.webContents
    if (wc) {
      this.wcToKey.delete(wc.id)
      if (!wc.isDestroyed()) {
        try {
          wc.setAudioMuted(true)
        } catch {
          // Ignore mute error
        }
        try {
          wc.close()
        } catch {
          // Ignore close error
        }
      }
    }
  }

  private closeExternalTab(entry: CompanionWindowEntry, tabId: string): void {
    if (entry.windowKind !== 'external') return
    const idx = entry.tabs.findIndex((t) => t.id === tabId)
    if (idx === -1) return
    const [removed] = entry.tabs.splice(idx, 1)
    if (removed) {
      this.destroyExternalTabView(entry, removed)
    }
    if (entry.tabs.length === 0) {
      if (!entry.win.isDestroyed()) entry.win.close()
      return
    }
    if (entry.activeTabId === tabId) {
      const next = entry.tabs[Math.min(idx, entry.tabs.length - 1)]
      if (next) {
        this.activateExternalTab(entry, next.id)
        return
      }
    }
    this.pushEntryTitlebarState(entry)
  }

  private closeOtherExternalTabs(entry: CompanionWindowEntry, keepTabId: string): void {
    if (entry.windowKind !== 'external') return
    const keeper = entry.tabs.find((t) => t.id === keepTabId)
    if (!keeper) return
    const others = entry.tabs.filter((t) => t.id !== keepTabId)
    entry.tabs = [keeper]
    for (const tab of others) {
      this.destroyExternalTabView(entry, tab)
    }
    this.activateExternalTab(entry, keeper.id)
  }

  private closeExternalTabsToRight(entry: CompanionWindowEntry, tabId: string): void {
    if (entry.windowKind !== 'external') return
    const idx = entry.tabs.findIndex((t) => t.id === tabId)
    if (idx === -1 || idx >= entry.tabs.length - 1) return
    const toRemove = entry.tabs.splice(idx + 1)
    const activeRemoved = toRemove.some((t) => t.id === entry.activeTabId)
    for (const tab of toRemove) {
      this.destroyExternalTabView(entry, tab)
    }
    if (activeRemoved) {
      const fallback = entry.tabs[idx] ?? entry.tabs[entry.tabs.length - 1]
      if (fallback) {
        this.activateExternalTab(entry, fallback.id)
        return
      }
    }
    this.pushEntryTitlebarState(entry)
  }

  private duplicateExternalTab(entry: CompanionWindowEntry, tabId: string): void {
    const tab = entry.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const url =
      !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL()
        ? tab.view.webContents.getURL()
        : tab.currentUrl
    this.openExternalTab(entry, url || 'about:blank', {
      activate: true,
      isMuted: tab.isMuted,
    })
  }

  private openExternalTabInNewWindow(entry: CompanionWindowEntry, tabId: string): void {
    const tab = entry.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const url =
      !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL()
        ? tab.view.webContents.getURL()
        : tab.currentUrl
    if (!isExternalBrowsingUrl(url)) return
    this.open({ url, forceNewWindow: true, isMuted: tab.isMuted })
  }

  private popupExternalTabContextMenu(
    entry: CompanionWindowEntry,
    tabId: string,
    anchorX?: number,
  ): void {
    if (entry.win.isDestroyed() || entry.windowKind !== 'external') return
    const idx = entry.tabs.findIndex((t) => t.id === tabId)
    if (idx === -1) return
    const tab = entry.tabs[idx]!
    const url =
      !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL()
        ? tab.view.webContents.getURL()
        : tab.currentUrl
    const template = buildExternalTabContextMenuTemplate({
      t: (key, params) => this.t(key, params),
      canDuplicate: entry.tabs.length < MAX_EXTERNAL_COMPANION_TABS,
      hasOtherTabs: entry.tabs.length > 1,
      hasTabsToRight: idx < entry.tabs.length - 1,
      canOpenInNewWindow: isExternalBrowsingUrl(url),
      onReloadTab: () => {
        if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reload()
      },
      onHardReloadTab: () => {
        if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reloadIgnoringCache()
      },
      onDuplicateTab: () => this.duplicateExternalTab(entry, tabId),
      onCloseTab: () => this.closeExternalTab(entry, tabId),
      onCloseOtherTabs: () => this.closeOtherExternalTabs(entry, tabId),
      onCloseTabsToRight: () => this.closeExternalTabsToRight(entry, tabId),
      onOpenTabInNewWindow: () => this.openExternalTabInNewWindow(entry, tabId),
    })
    const [contentWidth] = entry.win.getContentSize()
    const popupOptions: { window: BrowserWindow; x?: number; y?: number } = { window: entry.win }
    if (typeof anchorX === 'number' && Number.isFinite(anchorX)) {
      popupOptions.x = Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(anchorX)))
      popupOptions.y = COMPANION_EXTERNAL_TAB_BAR_HEIGHT
    }
    Menu.buildFromTemplate(template).popup(popupOptions)
  }

  private attachExternalTabListeners(
    entry: CompanionWindowEntry,
    tab: ExternalCompanionTab,
  ): void {
    const wc = tab.view.webContents
    const isActiveTab = () => entry.activeTabId === tab.id

    wc.on('page-title-updated', (_e, title, explicitSet) => {
      if (wc.isDestroyed()) return
      const nextTitle = explicitSet === false ? '' : sanitizeExternalPageTitle(title)
      if (nextTitle === tab.pageTitle) return
      tab.pageTitle = nextTitle
      this.scheduleTabTitleSync(entry, tab)
    })

    wc.on('page-favicon-updated', (_e, favicons) => {
      if (wc.isDestroyed()) return
      const pageUrl = wc.getURL()
      if (!isExternalBrowsingUrl(pageUrl)) return
      const resolver = this.resolvePageFavicon
      if (!resolver) {
        this.onPageFaviconUpdated?.(pageUrl, favicons, wc.session)
        return
      }
      const targetOrigin = resolveQuickSiteFaviconKey(pageUrl)
      void resolver(pageUrl, favicons, wc.session)
        .then((dataUrl) => {
          if (!dataUrl || entry.win.isDestroyed() || wc.isDestroyed()) return
          const liveUrl = wc.getURL()
          if (!isExternalBrowsingUrl(liveUrl)) return
          if (!targetOrigin || resolveQuickSiteFaviconKey(liveUrl) !== targetOrigin) return
          if (tab.pageFaviconDataUrl === dataUrl) return
          tab.pageFaviconDataUrl = dataUrl
          if (isActiveTab()) {
            entry.pageFaviconDataUrl = dataUrl
          }
          this.pushEntryTitlebarState(entry)
        })
        .catch(() => {})
    })

    wc.on('did-start-loading', () => {
      tab.isLoading = true
      this.pushEntryTitlebarState(entry)
    })

    wc.on('did-stop-loading', () => {
      tab.isLoading = false
      this.pushEntryTitlebarState(entry)
    })

    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
    })

    wc.on('did-navigate', (_e, url) => {
      const previousUrl = tab.currentUrl
      tab.currentUrl = url
      this.clearTabTitleSyncTimer(tab)
      tab.pageTitle = url === 'about:blank' ? '' : getCommittedExternalNavigationTitle(wc, url)
      const previousOrigin = resolveQuickSiteFaviconKey(previousUrl)
      const nextOrigin = resolveQuickSiteFaviconKey(url)
      if (!isExternalBrowsingUrl(url)) {
        tab.pageFaviconDataUrl = null
      } else if (!(nextOrigin && nextOrigin === previousOrigin && tab.pageFaviconDataUrl)) {
        tab.pageFaviconDataUrl = this.getFaviconDataUrl?.(url) ?? null
      }
      if (isActiveTab()) {
        entry.currentUrl = url
        entry.pageTitle = tab.pageTitle
        entry.pageFaviconDataUrl = tab.pageFaviconDataUrl
        this.syncEntryWindowTitle(entry)
      }
      this.pushEntryTitlebarState(entry)
      if (isActiveTab() && entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })

    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return
      tab.currentUrl = url
      if (isActiveTab()) {
        entry.currentUrl = url
        this.syncEntryWindowTitle(entry)
      }
      this.pushEntryTitlebarState(entry)
    })

    wc.on('dom-ready', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(tab.zoomFactor)
      }
    })

    wc.on('before-input-event', (event, input) => {
      if (isResetWindowOpacityShortcut(input, process.platform)) {
        event.preventDefault()
        this.onResetWindowOpacity?.()
        return
      }
      if (isAlwaysOnTopShortcut(input, process.platform)) {
        event.preventDefault()
        this.toggleEntryAlwaysOnTop(entry)
        return
      }
      if (this.handleExternalTabShortcut(entry, input)) {
        event.preventDefault()
        return
      }
      if (isFocusAddressBarShortcut(input, process.platform)) {
        event.preventDefault()
        this.focusEntryAddressBar(entry)
        return
      }
      if (isHardReloadShortcut(input, process.platform)) {
        event.preventDefault()
        this.reloadEntryIgnoringCache(entry)
        return
      }
      if (
        this.bookmarkManager?.handleBeforeInputEvent(input, 'game', entry.runtimeKey) ||
        this.floatingBallManager?.handleBeforeInputEvent(input, 'game', entry.runtimeKey)
      ) {
        event.preventDefault()
        return
      }
      if (
        isWindowsF5ReloadShortcut(input, process.platform) &&
        !this.bookmarkManager?.hasNonReloadBookmarkForKey('F5') &&
        !this.floatingBallManager?.hasActiveKeymap('F5')
      ) {
        event.preventDefault()
        this.reloadEntry(entry)
        return
      }
      if (input.type !== 'keyDown') return
      if (!(input.control || input.meta) || input.alt) return
      if (input.key === '=' || input.key === '+') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, stepGameZoomFactor(entry.zoomFactor, 1))
      } else if (input.key === '-' || input.key === '_') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, stepGameZoomFactor(entry.zoomFactor, -1))
      } else if (input.key === '0') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, DEFAULT_GAME_ZOOM_FACTOR)
      }
    })

    wc.on('before-mouse-event', (event, mouse) => {
      if (
        (mouse.type === 'mouseDown' || mouse.type === 'mouseUp') &&
        dispatchBeforeMouseKeymap({
          mouse,
          source: 'game',
          runtimeId: entry.runtimeKey,
          bookmarkManager: this.bookmarkManager,
          floatingBallManager: this.floatingBallManager,
          disableRightClick: true,
        })
      ) {
        event.preventDefault()
      }
    })

    wc.on('context-menu', (_e, params) => {
      const showMenu = () => {
        if (entry.win.isDestroyed() || wc.isDestroyed()) return
        const template = buildWebContentsContextMenuTemplate(this.menuModel(entry), params)
        Menu.buildFromTemplate(template).popup({ window: entry.win })
      }
      if (this.gestureManager?.deferContextMenuIfTracking(showMenu, entry.runtimeKey)) return
      if (this.gestureManager?.shouldSuppressContextMenu(entry.runtimeKey)) return
      showMenu()
    })
  }

  private attachWebContentsListeners(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    attachGameWebContentsDiagnostics(wc, this.diagnosticsSink, { source: entry.windowKey })

    // Chrome-style title: only external documents contribute their own `<title>`. GBF-family
    // pages keep the branded, account-labelled companion title.
    wc.on('page-title-updated', (_e, title, explicitSet) => {
      if (wc.isDestroyed()) return
      if (!isExternalBrowsingUrl(this.getEntryCurrentUrl(entry))) return
      // `explicitSet === false` means the title was inferred from the URL/file name; Chrome
      // shows the host label in that case, which `resolveExternalPageDisplayTitle` does for ''.
      const nextTitle = explicitSet === false ? '' : sanitizeExternalPageTitle(title)
      if (nextTitle === entry.pageTitle) return
      entry.pageTitle = nextTitle
      this.scheduleEntryTitleSync(entry)
    })

    // Passive favicon capture plus live titlebar icon: only external pages are reported, and the
    // resolver never blocks the caller (see `QuickSiteFaviconService.resolvePageFavicon`).
    wc.on('page-favicon-updated', (_e, favicons) => {
      if (wc.isDestroyed()) return
      const pageUrl = wc.getURL()
      if (!isExternalBrowsingUrl(pageUrl)) return
      const resolver = this.resolvePageFavicon
      if (!resolver) {
        this.onPageFaviconUpdated?.(pageUrl, favicons, wc.session)
        return
      }
      const targetOrigin = resolveQuickSiteFaviconKey(pageUrl)
      void resolver(pageUrl, favicons, wc.session)
        .then((dataUrl) => {
          if (!dataUrl) return
          // Race guard: the window may have navigated away (or been closed) while the icon was
          // in flight, in which case the result belongs to a page that is no longer on screen.
          if (entry.win.isDestroyed() || wc.isDestroyed()) return
          const liveUrl = wc.getURL()
          if (!isExternalBrowsingUrl(liveUrl)) return
          if (!targetOrigin || resolveQuickSiteFaviconKey(liveUrl) !== targetOrigin) return
          if (entry.pageFaviconDataUrl === dataUrl) return
          entry.pageFaviconDataUrl = dataUrl
          this.pushEntryTitlebarState(entry)
        })
        .catch(() => {})
    })

    wc.on('did-start-navigation', (_e, url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      entry.reloadGuard.onNavigationStart(entry.metrics)
      entry.mobileScrollbarCssCtrl.onMainFrameNavigationStart()
      // The outgoing document still owns the view, so pass the URL being committed.
      void this.applyEntryTouchEmulation(entry, url, { allowDisable: true })
      void this.applyEntryFocusEmulation(entry, url)
      entry.beforeMouseGestureTracker.reset()
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.setGameInputFocused(false, entry.runtimeKey)
      this.floatingBallManager?.setGameInputFocused(false, entry.runtimeKey)
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      setModifierGestureInputFocused(entry.runtimeKey, false)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    wc.on('focus', () => {
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    wc.on('blur', () => {
      entry.beforeMouseGestureTracker.cancel()
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })

    wc.on('did-navigate', (_e, url) => {
      const previousUrl = entry.currentUrl
      entry.currentUrl = url
      // A committed navigation owns its own title/icon from now on: drop any queued sync for the
      // outgoing document before it can overwrite the new state, and recover any saved title
      // immediately for BFCache back/forward restores that may not re-emit `page-title-updated`.
      this.clearEntryTitleSyncTimer(entry)
      entry.pageTitle = getCommittedExternalNavigationTitle(wc, url)
      const previousOrigin = resolveQuickSiteFaviconKey(previousUrl)
      const nextOrigin = resolveQuickSiteFaviconKey(url)
      if (!isExternalBrowsingUrl(url)) {
        entry.pageFaviconDataUrl = null
      } else if (!(nextOrigin && nextOrigin === previousOrigin && entry.pageFaviconDataUrl)) {
        // Same-origin navigation keeps the current icon (no flicker between wiki pages);
        // a cross-origin hop asks the cache synchronously and otherwise waits for the page's
        // own `page-favicon-updated`.
        entry.pageFaviconDataUrl = this.getFaviconDataUrl?.(url) ?? null
      }
      const resetMetrics = shouldResetGameMetricsForUrl(url)
      entry.reloadGuard.onNavigationCommitted(resetMetrics)
      // Reset game viewport clipping only AFTER navigation commits so resizing
      // gameView never triggers GBF's outgoing window.onresize reload handler.
      if (resetMetrics) {
        entry.metrics = { ...DEFAULT_GAME_METRICS }
        entry.stableGbfGameWidth = 0
        if (isExternalBrowsingUrl(url)) {
          this.expandEntryForExternalBrowsing(entry)
        } else {
          this.updateEntryViewBounds(entry)
        }
      } else {
        this.restoreEntryFromExternalBrowsing(entry)
      }
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      this.syncEntryWindowTitle(entry)
      this.pushEntryTitlebarState(entry)
      if (!wc.isDestroyed()) {
        void entry.mobileScrollbarCssCtrl.sync(wc)
      }
      void this.applyEntryTouchEmulation(entry, url, { allowDisable: true })
      void this.applyEntryFocusEmulation(entry, url)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      // A subframe hash change never changes what the main document is showing.
      if (!isMainFrame) return
      entry.currentUrl = url
      // SPA route changes keep the document (and therefore its title / icon): the page's own
      // `page-title-updated` drives the update. Re-derive anyway so a hash change that the app
      // handles by swapping the document cannot leave a stale OS title behind.
      this.syncEntryWindowTitle(entry)
      this.pushEntryTitlebarState(entry)
      // Hash navigation keeps the same document: enabling is safe, disabling is not.
      void this.applyEntryTouchEmulation(entry, url, { allowDisable: false })
      void this.applyEntryFocusEmulation(entry, url)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    wc.on('dom-ready', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(entry.zoomFactor)
        void entry.mobileScrollbarCssCtrl.sync(wc)
        // Enable-only: the document has already bound its input model by DOMContentLoaded.
        void this.applyEntryTouchEmulation(entry, undefined, { allowDisable: false })
        void this.applyEntryFocusEmulation(entry, undefined)
      }
    })
    const handleMainFrameLoadDone = (allowUncommitted = false): void => {
      entry.reloadGuard.onLoadFinished(
        entry.metrics,
        entry.mobageBarVisible,
        entry.gbfSubmenuVisible,
        entry.zoomFactor,
        {
          allowUncommitted,
          mobileViewportMode: isMobileGameEntry(this.getDefaultGameEntry()),
        },
      )
    }
    wc.on('did-finish-load', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(entry.zoomFactor)
      }
      handleMainFrameLoadDone(false)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    wc.on('did-stop-loading', () => {
      handleMainFrameLoadDone(true)
    })
    wc.on('did-fail-load', (_e, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame) return
      // A failed or aborted navigation leaves the previous document on screen, but
      // `did-start-navigation` already dropped the override for the URL it was about to
      // commit. Re-derive it from what is actually committed, before the -3 early return
      // because ERR_ABORTED is precisely the case that needs it.
      void this.applyEntryTouchEmulation(entry, undefined, { allowDisable: true })
      void this.applyEntryFocusEmulation(entry, undefined)
      if (errorCode === -3) return
      entry.reloadGuard.onLoadFailed()
    })

    wc.on('before-input-event', (event, input) => {
      if (isResetWindowOpacityShortcut(input, process.platform)) {
        event.preventDefault()
        this.onResetWindowOpacity?.()
        return
      }
      if (isAlwaysOnTopShortcut(input, process.platform)) {
        event.preventDefault()
        this.toggleEntryAlwaysOnTop(entry)
        return
      }
      if (isFocusAddressBarShortcut(input, process.platform)) {
        event.preventDefault()
        this.focusEntryAddressBar(entry)
        return
      }
      if (isHardReloadShortcut(input, process.platform)) {
        event.preventDefault()
        this.reloadEntryIgnoringCache(entry)
        return
      }
      if (
        this.bookmarkManager?.handleBeforeInputEvent(input, 'game', entry.runtimeKey) ||
        this.floatingBallManager?.handleBeforeInputEvent(input, 'game', entry.runtimeKey)
      ) {
        event.preventDefault()
        return
      }
      if (
        isWindowsF5ReloadShortcut(input, process.platform) &&
        !this.bookmarkManager?.hasNonReloadBookmarkForKey('F5') &&
        !this.floatingBallManager?.hasActiveKeymap('F5')
      ) {
        event.preventDefault()
        this.reloadEntry(entry)
        return
      }
      if (input.type !== 'keyDown') return
      if (!(input.control || input.meta) || input.alt) return
      if (input.key === '=' || input.key === '+') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, stepGameZoomFactor(entry.zoomFactor, 1))
      } else if (input.key === '-' || input.key === '_') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, stepGameZoomFactor(entry.zoomFactor, -1))
      } else if (input.key === '0') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, DEFAULT_GAME_ZOOM_FACTOR)
      }
    })
    wc.on('before-mouse-event', (event, mouse) => {
      const isButtonPressOrRelease = mouse.type === 'mouseDown' || mouse.type === 'mouseUp'
      if (isButtonPressOrRelease && (mouse.button as string | undefined) === 'right') {
        this.gestureManager?.noteNativeRightButtonEvent(
          mouse.type === 'mouseDown' ? 'down' : 'up',
          entry.runtimeKey,
        )
      }
      entry.beforeMouseGestureTracker.handleBeforeMouseEvent(mouse)
      if (
        isButtonPressOrRelease &&
        dispatchBeforeMouseKeymap({
          mouse,
          source: 'game',
          runtimeId: entry.runtimeKey,
          bookmarkManager: this.bookmarkManager,
          floatingBallManager: this.floatingBallManager,
          deferRightClickToGesture: this.gestureManager?.isEnabled() ?? false,
        })
      ) {
        event.preventDefault()
      }
    })

    wc.on('context-menu', (_e, params) => {
      const showMenu = () => {
        if (entry.win.isDestroyed() || wc.isDestroyed()) return
        const template = buildWebContentsContextMenuTemplate(this.menuModel(entry), params)
        Menu.buildFromTemplate(template).popup({ window: entry.win })
      }

      if (
        this.gestureManager?.deferContextMenuIfTracking(showMenu, entry.runtimeKey, {
          deferOnMouseDown: entry.mobileTouchEmulationCtrl.isApplied(),
        })
      ) {
        return
      }
      if (
        this.gestureManager?.shouldSuppressContextMenu(entry.runtimeKey) ||
        this.floatingBallManager?.shouldSuppressContextMenu(entry.runtimeKey)
      ) {
        return
      }
      showMenu()
    })
  }

  private menuModel(entry: CompanionWindowEntry): CompanionMenuModel {
    const wc = entry.gameView.webContents
    const currentUrl = this.getEntryCurrentUrl(entry)
    const quickSites = this.getAddressBarQuickSites?.() ?? []
    const newWindowTarget =
      entry.windowKind === 'external'
        ? isExternalBrowsingUrl(currentUrl)
          ? currentUrl
          : entry.tabs.find((t) => isExternalBrowsingUrl(t.currentUrl))?.currentUrl
        : undefined
    return {
      entry,
      t: (key, params) => this.t(key, params),
      language: this.getLanguage(),
      windowKind: entry.windowKind,
      canOpenNewTab:
        entry.windowKind === 'external' ? entry.tabs.length < MAX_EXTERNAL_COMPANION_TABS : false,
      currentUrl,
      getCurrentUrl: () => this.getEntryCurrentUrl(entry),
      quickSites,
      canSaveQuickSite:
        isExternalBrowsingUrl(currentUrl) && Boolean(this.toggleAddressBarQuickSite),
      isCurrentUrlQuickSite: Boolean(findQuickSiteByUrl(quickSites, currentUrl)),
      isMobileEntry: isMobileGameEntry(this.getDefaultGameEntry()),
      canGoBack: !wc.isDestroyed() && canNavigateHistoryBack(wc),
      canGoForward: !wc.isDestroyed() && canNavigateHistoryForward(wc),
      alwaysOnTop: !entry.win.isDestroyed() && entry.win.isAlwaysOnTop(),
      shortcutAlwaysOnTop: getAlwaysOnTopShortcutLabel(process.platform),
      shortcutFocusAddressBar: getAddressBarShortcutLabel(process.platform),
      onNavigateMain: this.onNavigateMainWindow,
      onOpenNewTab:
        entry.windowKind === 'external'
          ? (url) => {
              this.openExternalTab(entry, url, { activate: true })
            }
          : undefined,
      onOpenNewExternalWindow:
        newWindowTarget
          ? () => {
              this.open({ url: newWindowTarget, forceNewWindow: true })
            }
          : undefined,
      canOpenExternalLink: (url) => isAllowedPopupUrl(url),
      onFocusAddressBar: () => this.focusEntryAddressBar(entry),
      onCopy: (text) => clipboard.writeText(text),
      onInspect: (x, y) => {
        inspectElementDetached(entry.gameView.webContents, x, y)
      },
      onClose: () => {
        if (!entry.win.isDestroyed()) entry.win.close()
      },
      onBack: () => this.goBackEntry(entry),
      onForward: () => this.goForwardEntry(entry),
      onReload: () => this.reloadEntry(entry),
      onHardReload: () => this.reloadEntryIgnoringCache(entry),
      onToggleAlwaysOnTop: () => this.toggleEntryAlwaysOnTop(entry),
      onToggleQuickSite: () => this.toggleEntryQuickSite(entry),
      onOpenQuickSite: (url) => {
        this.navigateEntry(entry, url)
        this.focusEntryGameView(entry)
      },
      onApplyQuickSitePresets: this.applyAddressBarQuickSitePresets
        ? () => {
            this.applyAddressBarQuickSitePresets?.()
            this.syncAddressBarSettings()
          }
        : undefined,
      onOpenQuickSitesSettings: this.onOpenQuickSitesSettings
        ? () => {
            this.onOpenQuickSitesSettings?.()
          }
        : undefined,
      getQuickSiteIcon: this.getQuickSiteIcon,
      getToolbarMenuIcon: (kind, tone) => getToolbarMenuIcon(kind, this.getTheme(), { tone }),
      ensureQuickSiteFavicons: this.ensureQuickSiteFavicons,
      setZoomFactor: (rawZoom) => this.setEntryZoomFactor(entry, rawZoom),
      setDockSide: (side) => this.dockManager.setWindowDockSide(entry.windowKey, side),
      toggleMobageBar: () => this.toggleEntryMobageBar(entry),
      toggleGbfSubmenu: () => this.toggleEntryGbfSubmenu(entry),
      toggleMute: () => this.toggleEntryMute(entry),
      ...(entry.windowKind === 'game'
        ? {
            topChromeSubmenu: buildTopChromeTierAndOrderSubmenu({
              currentTier: entry.resolvedTopChromeTier,
              currentOrder: this.getEntryTopChromeOrder(entry),
              t: (key) => this.t(key),
              onSelectTier: (tier) => this.setEntryTopChromeTier(entry, tier, { animate: true }),
              onSelectOrder: (order) => this.setEntryTopChromeOrder(entry, order, { animate: true }),
            }),
          }
        : {}),
    }
  }

  private applyWindowMenu(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed() || process.platform === 'darwin') return
    const menu = Menu.buildFromTemplate(buildWindowMenuTemplate(this.menuModel(entry)))
    entry.win.setMenu(menu)
    entry.win.setMenuBarVisibility(false)
  }

  private buildCompanionFloatingBallState() {
    if (!this.floatingBallManager) return undefined
    const raw = this.floatingBallManager.getState()
    return {
      ...raw,
      balls: raw.balls.map((ball) => {
        if (ball.enabled && ball.displayMode === 'toolbar') {
          return ball
        }
        const { iconImage: _omitOverlayImage, ...rest } = ball
        return rest
      }),
    }
  }

  private buildEntryTitlebarState(
    entry: CompanionWindowEntry,
    options?: { includeBookmarks?: boolean; includeFloatingBalls?: boolean },
  ): CompanionTitlebarState {
    const rawCurrentUrl = this.getEntryCurrentUrl(entry)
    const currentUrl =
      entry.windowKind === 'external' && rawCurrentUrl === 'about:blank' ? '' : rawCurrentUrl
    const quickSites = this.getAddressBarQuickSites?.() ?? []
    const title = this.buildEntryTitlebarTitle(rawCurrentUrl, entry.pageTitle)
    const wc = entry.gameView.webContents
    const canGoForward = !wc.isDestroyed() && canNavigateHistoryForward(wc)
    const externalTabSummaries: CompanionTabSummary[] | undefined =
      entry.windowKind === 'external'
        ? entry.tabs.map((tab) => {
            const tabLiveUrl = !tab.view.webContents.isDestroyed()
              ? tab.view.webContents.getURL() || tab.currentUrl
              : tab.currentUrl
            return {
              id: tab.id,
              title: this.buildExternalTabDisplayTitle(tab),
              url: tabLiveUrl === 'about:blank' ? '' : tabLiveUrl,
              ...(tab.pageFaviconDataUrl ? { faviconUrl: tab.pageFaviconDataUrl } : {}),
              isLoading: tab.isLoading,
              isActive: tab.id === entry.activeTabId,
            }
          })
        : undefined
    return buildCompanionTitlebarState({
      win: entry.win,
      windowKind: entry.windowKind,
      isMuted: entry.isMuted,
      mobageBarVisible: entry.mobageBarVisible,
      gbfSubmenuVisible: entry.gbfSubmenuVisible,
      platform: process.platform,
      theme: this.getTheme() === 'dark' ? 'dark' : 'light',
      language: this.getLanguage(),
      title,
      titleTooltip: this.buildEntryTitleTooltip(rawCurrentUrl, title),
      pageFaviconDataUrl: isExternalBrowsingUrl(rawCurrentUrl) ? entry.pageFaviconDataUrl : null,
      profileColor: this.profile.color || '#38bdf8',
      currentUrl,
      mobileViewportMode: isMobileGameEntry(this.getDefaultGameEntry()),
      addressBarVisible:
        entry.windowKind === 'external' ? true : Boolean(this.getAddressBarVisible?.()),
      addressBarSearchEngine:
        this.getAddressBarSearchEngine?.() ?? DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
      isCurrentUrlQuickSite: Boolean(findQuickSiteByUrl(quickSites, rawCurrentUrl)),
      gameEntry: this.getDefaultGameEntry(),
      ...(this.getCompanionToolbarPrefs
        ? { toolbarPrefs: this.getCompanionToolbarPrefs() }
        : {}),
      ...(entry.windowKind === 'external'
        ? {
            canGoForward,
            tabs: externalTabSummaries,
            activeTabId: entry.activeTabId ?? undefined,
            canOpenNewTab: entry.tabs.length < MAX_EXTERNAL_COMPANION_TABS,
            focusAddressBarSeq: entry.focusAddressBarSeq,
          }
        : {
            topChromeTier: entry.resolvedTopChromeTier,
            topChromeOrder: this.getEntryTopChromeOrder(entry),
            ...(options?.includeFloatingBalls && this.floatingBallManager
              ? { floatingBallState: this.buildCompanionFloatingBallState() }
              : {}),
            ...(options?.includeBookmarks
              ? (() => {
                  const bmState = this.bookmarkManager?.getState()
                  const list = bmState?.list ?? []
                  const bookmarkFavicons: QuickSiteFaviconMap = {}
                  if (this.getFaviconDataUrl) {
                    for (const item of list) {
                      if (!item?.url || !isExternalBrowsingUrl(item.url)) continue
                      const origin = resolveQuickSiteFaviconKey(item.url)
                      if (!origin || origin in bookmarkFavicons) continue
                      const dataUrl = this.getFaviconDataUrl(item.url)
                      if (dataUrl) bookmarkFavicons[origin] = dataUrl
                    }
                  }
                  return {
                    bookmarks: list,
                    bookmarkTopBarOrder: bmState?.config?.topBarOrder ?? [],
                    bookmarkTopBarOverflowMode: resolveTopBarOverflowMode(bmState?.config),
                    bookmarkFavicons,
                  }
                })()
              : {}),
          }),
    })
  }

  private ensureVisibleTopBarFaviconsForEntry(entry: CompanionWindowEntry): void {
    if (
      entry.windowKind !== 'game' ||
      this.lastEnsuredFaviconsVersion === this.bookmarksVersion ||
      !this.ensureQuickSiteFavicons ||
      !this.bookmarkManager ||
      !isTopChromeBookmarkRowVisible(entry.resolvedTopChromeTier, this.getEntryTopChromeOrder(entry))
    ) {
      return
    }
    this.lastEnsuredFaviconsVersion = this.bookmarksVersion
    const list = this.bookmarkManager.getState().list
    const hasMissingExternalFavicon = list.some(
      (item) =>
        Boolean(item?.url) &&
        isBookmarkShownInTopBar(item) &&
        isExternalBrowsingUrl(item.url) &&
        !this.getFaviconDataUrl?.(item.url),
    )
    if (!hasMissingExternalFavicon) return
    const sites = this.bookmarkManager.getExternalQuickSites()
    if (sites.length > 0) {
      this.ensureQuickSiteFavicons(sites)
    }
  }

  private pushEntryTitlebarState(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    const wc = entry.win.webContents
    if (!wc || wc.isDestroyed()) return
    const isStillLoading = typeof wc.isLoading === 'function' && wc.isLoading()
    const includeBookmarks =
      entry.windowKind === 'game' &&
      !isStillLoading &&
      entry.lastPushedBookmarksVersion !== this.bookmarksVersion
    if (includeBookmarks) {
      entry.lastPushedBookmarksVersion = this.bookmarksVersion
    }
    const includeFloatingBalls =
      entry.windowKind === 'game' &&
      !isStillLoading &&
      entry.lastPushedFloatingBallsVersion !== this.floatingBallsVersion
    if (includeFloatingBalls) {
      entry.lastPushedFloatingBallsVersion = this.floatingBallsVersion
    }
    if (!isStillLoading) {
      this.ensureVisibleTopBarFaviconsForEntry(entry)
    }
    wc.send(
      IPC_CHANNELS.COMPANION_TITLEBAR_STATE,
      this.buildEntryTitlebarState(entry, { includeBookmarks, includeFloatingBalls }),
    )
  }

  private emitWinMaxButtonState(entry: CompanionWindowEntry, state: WinMaxButtonState): void {
    if (entry.win.isDestroyed()) return
    const wc = entry.win.webContents
    if (!wc || wc.isDestroyed()) return
    wc.send(IPC_CHANNELS.COMPANION_TITLEBAR_MAX_BUTTON_STATE, state)
  }

  private resolveEntryByWindowWebContents(sender: WebContents): CompanionWindowEntry | null {
    const key = this.winWcToKey.get(sender.id)
    if (!key) return null
    const entry = this.windows.get(key)
    if (!entry || entry.win.isDestroyed() || entry.win.webContents !== sender) {
      return null
    }
    return entry
  }

  getTitlebarStateBySender(sender: WebContents): CompanionTitlebarState | null {
    const entry = this.resolveEntryByWindowWebContents(sender)
    if (!entry) return null
    if (entry.windowKind === 'game') {
      entry.lastPushedBookmarksVersion = this.bookmarksVersion
      entry.lastPushedFloatingBallsVersion = this.floatingBallsVersion
      this.ensureVisibleTopBarFaviconsForEntry(entry)
    }
    return this.buildEntryTitlebarState(entry, {
      includeBookmarks: entry.windowKind === 'game',
      includeFloatingBalls: entry.windowKind === 'game',
    })
  }

  private focusEntryAddressBar(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    const wc = entry.win.webContents
    if (!wc || wc.isDestroyed()) return
    wc.focus()
    wc.send(IPC_CHANNELS.COMPANION_TITLEBAR_FOCUS_ADDRESS_BAR)
  }

  private focusEntryGameView(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    if (!wc.isDestroyed()) {
      wc.focus()
    }
  }

  handleTitlebarAction(sender: WebContents, payload: CompanionTitlebarActionPayload): void {
    const entry = this.resolveEntryByWindowWebContents(sender)
    if (!entry) return
    const hooks: CompanionTitlebarActionHooks = {
      back: () => this.goBackEntry(entry),
      forward: () => this.goForwardEntry(entry),
      reload: () => this.reloadEntry(entry),
      hardReload: () => this.reloadEntryIgnoringCache(entry),
      toggleMute: () => this.toggleEntryMute(entry),
      toggleAlwaysOnTop: () => this.toggleEntryAlwaysOnTop(entry),
      popupMenu: (anchorX) => this.popupEntryToolbarMenu(entry, anchorX),
      popupQuickSites: (anchorX) => this.popupEntryQuickSitesMenu(entry, anchorX),
      toggleQuickSite: () => this.toggleEntryQuickSite(entry),
      navigate: (url) => this.navigateEntry(entry, url),
      focusGame: () => this.focusEntryGameView(entry),
      newTab: () => this.openNewBlankExternalTab(entry),
      activateTab: (tabId) => this.activateExternalTab(entry, tabId),
      closeTab: (tabId) => this.closeExternalTab(entry, tabId),
      popupTabContextMenu: (tabId, anchorX) => this.popupExternalTabContextMenu(entry, tabId, anchorX),
      minimize: () => {
        if (!entry.win.isDestroyed()) entry.win.minimize()
      },
      toggleMaximize: () => this.toggleMaximizeEntry(entry),
      close: () => {
        if (!entry.win.isDestroyed()) entry.win.close()
      },
      setTopChromeTier: (tier) => this.setEntryTopChromeTier(entry, tier, { animate: true }),
      setTopChromeOrder: (order) => this.setEntryTopChromeOrder(entry, order, { animate: true }),
      topChromeDragPreview: (extraHeight, animateBack) =>
        this.setEntryTopChromeDragPreview(entry, extraHeight, { animateBack }),
      activateBookmark: (index) => {
        this.bookmarkManager?.activateBookmarkByIndex(index, entry.runtimeKey)
      },
      openBookmarkInCompanion: (index) => {
        this.bookmarkManager?.openBookmarkInCompanion(index, entry.runtimeKey)
      },
      popupBookmarkMenu: (menuPayload) => this.popupEntryBookmarkMenu(entry, menuPayload),
      prewarmBookmarkOverflow: () => this.bookmarkOverflowMenu?.prewarm(),
      syncBookmarkOverflow: (indices) =>
        this.bookmarkOverflowMenu?.syncOverflowIndices(entry.win, indices),
      openBookmarkManager: () => this.onOpenBookmarkManager?.('top-bar'),
      reorderTopBarBookmark: (fromIndex, toPosition) => {
        this.bookmarkManager?.reorderTopBarBookmark(fromIndex, toPosition)
      },
      floatingBallNavigate: (ballId) => {
        this.floatingBallManager?.navigateSaved(ballId, entry.runtimeKey)
        this.focusEntryGameView(entry)
      },
      floatingBallSave: (ballId) => {
        this.floatingBallManager?.saveCurrentUrl(ballId, entry.runtimeKey)
        this.focusEntryGameView(entry)
      },
      floatingBallContextMenu: (ballId, anchorX) => {
        this.floatingBallManager?.showContextMenu(ballId, entry.runtimeKey, {
          anchorX,
          fromToolbar: true,
        })
      },
      floatingBallOverflowMenu: (ballIds, anchorX) => {
        this.floatingBallManager?.showToolbarOverflowMenu(ballIds, entry.runtimeKey, {
          anchorX,
        })
      },
    }
    dispatchCompanionTitlebarAction(payload, hooks)
  }

  private toggleEntryAlwaysOnTop(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    const next = !entry.win.isAlwaysOnTop()
    entry.win.setAlwaysOnTop(next, 'floating')
    this.syncEntryChildAlwaysOnTop(entry, next)
    this.pushEntryTitlebarState(entry)
  }

  private toggleMaximizeEntry(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    if (entry.win.isMaximized()) {
      entry.win.unmaximize()
    } else {
      entry.win.maximize()
    }
  }

  private popupEntryToolbarMenu(entry: CompanionWindowEntry, anchorX?: number): void {
    if (entry.win.isDestroyed()) return
    const template = buildToolbarMenuTemplate(this.menuModel(entry))

    const [contentWidth] = entry.win.getContentSize()
    const popupOptions: { window: BrowserWindow; x?: number; y?: number } = { window: entry.win }
    if (typeof anchorX === 'number' && Number.isFinite(anchorX)) {
      popupOptions.x = Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(anchorX)))
      popupOptions.y =
        entry.windowKind === 'external'
          ? COMPANION_EXTERNAL_CHROME_HEIGHT
          : COMPANION_TITLE_BAR_HEIGHT
    }
    Menu.buildFromTemplate(template).popup(popupOptions)
  }

  private popupEntryBookmarkMenu(
    entry: CompanionWindowEntry,
    payload: {
      mode: TopBookmarkMenuMode
      anchorX?: number
      bookmarkIndex?: number
      parentId?: number
      overflowBookmarkIndices?: number[]
    },
  ): void {
    if (entry.win.isDestroyed() || entry.windowKind === 'external') return
    const externalSites = this.bookmarkManager?.getExternalQuickSites?.() ?? []
    if (externalSites.length > 0) {
      this.ensureQuickSiteFavicons?.(externalSites)
    }

    const buildNativeTemplate = (
      templateMode: TopBookmarkMenuMode,
      overrideBookmarkIndex?: number,
    ): MenuItemConstructorOptions[] => {
      const latestBmState = this.bookmarkManager?.getState()
      const latestList = latestBmState?.list ?? []
      const { topBookmarkActionIcon } = createToolbarMenuIconHelpers(this.getTheme())
      return buildTopBookmarkPopupMenuTemplate({
        mode: templateMode,
        list: latestList,
        topBarOrder: latestBmState?.config?.topBarOrder,
        bookmarkIndex: overrideBookmarkIndex ?? payload.bookmarkIndex,
        parentId: payload.parentId,
        overflowBookmarkIndices: payload.overflowBookmarkIndices,
        currentTier: entry.resolvedTopChromeTier,
        currentOrder: this.getEntryTopChromeOrder(entry),
        language: this.getLanguage(),
        canAddCurrentPage: canAddCurrentPageToTopBar(latestList, this.getEntryCurrentUrl(entry)),
        getSiteIcon: this.getQuickSiteIcon,
        getSemanticIcon: (url, hasChildren, customIcon) =>
          getSemanticBookmarkMenuIcon(url, hasChildren, this.getTheme(), { customIcon }),
        getActionIcon: topBookmarkActionIcon,
        t: (key, params) => this.t(key, params),
        onActivateBookmark: (index) => {
          this.bookmarkManager?.activateBookmarkByIndex(index, entry.runtimeKey)
        },
        onOpenInCompanion: (index) => {
          this.bookmarkManager?.openBookmarkInCompanion(index, entry.runtimeKey)
        },
        onEditBookmark: (index) => this.onOpenBookmarkManager?.(index),
        onMoveTopBarBookmark: (index, direction) => {
          this.bookmarkManager?.moveTopBarBookmark(index, direction)
        },
        onSetTopBarVisible: (index, visible) => {
          this.bookmarkManager?.setBookmarkTopBarVisible(index, visible)
        },
        onAddCurrentPageToTopBar: () => {
          this.bookmarkManager?.addCurrentPageToTopBar(entry.runtimeKey)
        },
        onOpenBookmarkManager: () => this.onOpenBookmarkManager?.('top-bar'),
        onSelectTier: (tier) => this.setEntryTopChromeTier(entry, tier, { animate: true }),
        onSelectOrder: (order) => this.setEntryTopChromeOrder(entry, order, { animate: true }),
      })
    }

    const useCustomOverflowPopup =
      Boolean(this.bookmarkOverflowMenu) &&
      (payload.mode === 'overflow' || payload.mode === 'all' || payload.mode === 'folder')

    if (useCustomOverflowPopup && this.bookmarkOverflowMenu) {
      let currentOverflowIndices = payload.overflowBookmarkIndices
      const popupMode = payload.mode as 'overflow' | 'all' | 'folder'
      const buildOverflowPayload = () => {
        const latestBmState = this.bookmarkManager?.getState()
        const latestList = latestBmState?.list ?? []
        return buildBookmarkOverflowMenuPayload({
          mode: popupMode,
          list: latestList,
          topBarOrder: latestBmState?.config?.topBarOrder,
          parentId: payload.parentId,
          overflowBookmarkIndices: currentOverflowIndices,
          currentTier: entry.resolvedTopChromeTier,
          currentOrder: this.getEntryTopChromeOrder(entry),
          theme: this.getTheme() === 'dark' ? 'dark' : 'light',
          language: this.getLanguage(),
          canAddCurrentPage: canAddCurrentPageToTopBar(latestList, this.getEntryCurrentUrl(entry)),
          getFaviconDataUrl: (url) => this.getFaviconDataUrl?.(url) ?? null,
          t: (key, params) => this.t(key, params),
        })
      }
      const overflowPayload = buildOverflowPayload()
      const [contentWidth] = entry.win.getContentSize()
      const anchorX =
        typeof payload.anchorX === 'number' && Number.isFinite(payload.anchorX)
          ? Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(payload.anchorX)))
          : undefined
      this.bookmarkOverflowMenu.open({
        parent: entry.win,
        payload: overflowPayload,
        anchorX,
        anchorY: this.getEntryTopBookmarkBarBottomY(entry),
        alignRight: popupMode === 'overflow' || popupMode === 'all',
        callbacks: {
          onActivateBookmark: (index) => {
            this.bookmarkManager?.activateBookmarkByIndex(index, entry.runtimeKey)
          },
          onOpenInCompanion: (index) => {
            this.bookmarkManager?.openBookmarkInCompanion(index, entry.runtimeKey)
          },
          onContextMenu: (bookmarkIndex) => {
            this.bookmarkOverflowMenu?.popupContextMenu(
              buildNativeTemplate('context', bookmarkIndex),
            )
          },
          onReorderTopBarBookmark:
            popupMode === 'overflow' || popupMode === 'all'
              ? (bookmarkIndex, targetPosition) => {
                  this.bookmarkManager?.reorderTopBarBookmark(bookmarkIndex, targetPosition)
                  return buildOverflowPayload()
                }
              : undefined,
          onSyncOverflowIndices:
            popupMode === 'overflow'
              ? (nextIndices) => {
                  currentOverflowIndices = [...nextIndices]
                  return buildOverflowPayload()
                }
              : undefined,
          onAddCurrentPageToTopBar: () => {
            this.bookmarkManager?.addCurrentPageToTopBar(entry.runtimeKey)
          },
          onOpenBookmarkManager: () => this.onOpenBookmarkManager?.('top-bar'),
          onToggleLayoutRow: (row) => {
            const tierNow = entry.resolvedTopChromeTier
            const orderNow = this.getEntryTopChromeOrder(entry)
            const { nextTier, nextOrder } = resolveTopChromeToggleTransition(
              tierNow,
              orderNow,
              row,
            )
            if (nextOrder !== orderNow) {
              this.setEntryTopChromeOrder(entry, nextOrder, { animate: true })
            }
            if (nextTier !== tierNow) {
              this.setEntryTopChromeTier(entry, nextTier, { animate: true })
            }
          },
          onToggleLayoutOrder: () => {
            const orderNow = this.getEntryTopChromeOrder(entry)
            this.setEntryTopChromeOrder(
              entry,
              orderNow === 'bookmarks-first' ? 'address-first' : 'bookmarks-first',
              { animate: true },
            )
          },
        },
      })
      return
    }

    const template = buildNativeTemplate(payload.mode)

    const [contentWidth] = entry.win.getContentSize()
    const popupOptions: { window: BrowserWindow; x?: number; y?: number } = { window: entry.win }
    if (typeof payload.anchorX === 'number' && Number.isFinite(payload.anchorX)) {
      popupOptions.x = Math.max(
        0,
        Math.min(Math.max(0, contentWidth - 1), Math.round(payload.anchorX)),
      )
      popupOptions.y = this.getEntryTopBookmarkBarBottomY(entry)
    }
    Menu.buildFromTemplate(template).popup(popupOptions)
  }

  private toggleEntryQuickSite(entry: CompanionWindowEntry): void {
    const currentUrl = this.getEntryCurrentUrl(entry)
    if (!isExternalBrowsingUrl(currentUrl) || !this.toggleAddressBarQuickSite) return
    const wc = entry.gameView.webContents
    const title = !wc.isDestroyed() ? wc.getTitle() : ''
    this.toggleAddressBarQuickSite({ url: currentUrl, title })
    this.syncAddressBarSettings()
  }

  private buildEntryQuickSitesMenuItems(
    entry: CompanionWindowEntry,
  ): MenuItemConstructorOptions[] {
    return buildQuickSitesItems(this.menuModel(entry))
  }

  private popupEntryQuickSitesMenu(entry: CompanionWindowEntry, anchorX?: number): void {
    if (entry.win.isDestroyed()) return
    const template = this.buildEntryQuickSitesMenuItems(entry)
    const [contentWidth] = entry.win.getContentSize()
    const popupOptions: { window: BrowserWindow; x?: number; y?: number } = { window: entry.win }
    if (typeof anchorX === 'number' && Number.isFinite(anchorX)) {
      popupOptions.x = Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(anchorX)))
      popupOptions.y = this.getEntryTopAddressBarBottomY(entry)
    }
    Menu.buildFromTemplate(template).popup(popupOptions)
  }

  private toggleEntryMobageBar(entry: CompanionWindowEntry): void {
    entry.externalExpandRestoreSnapshot = null
    entry.mobageBarVisible = !entry.mobageBarVisible
    this.syncWindowFitWidth(entry)
    this.applyWindowMenu(entry)
    this.pushEntryTitlebarState(entry)
  }

  private toggleEntryGbfSubmenu(entry: CompanionWindowEntry): void {
    entry.externalExpandRestoreSnapshot = null
    entry.gbfSubmenuVisible = !entry.gbfSubmenuVisible
    this.syncWindowFitWidth(entry)
    this.applyWindowMenu(entry)
    this.pushEntryTitlebarState(entry)
  }

  private toggleEntryMute(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents
    if (!wc.isDestroyed()) {
      entry.isMuted = !wc.isAudioMuted()
      wc.setAudioMuted(entry.isMuted)
    } else {
      entry.isMuted = !entry.isMuted
    }
    const activeTab = this.getActiveExternalTab(entry)
    if (activeTab) {
      activeTab.isMuted = entry.isMuted
    }
    this.applyWindowMenu(entry)
    this.pushEntryTitlebarState(entry)
  }

  private setEntryZoomFactor(entry: CompanionWindowEntry, rawZoom: number): void {
    entry.externalExpandRestoreSnapshot = null
    const nextZoom = clampGameZoomFactor(rawZoom)
    entry.zoomFactor = nextZoom
    const activeTab = this.getActiveExternalTab(entry)
    if (activeTab) {
      activeTab.zoomFactor = nextZoom
    }
    const wc = entry.gameView.webContents
    if (!wc.isDestroyed()) {
      wc.setZoomFactor(nextZoom)
    }
    if (entry.windowKind === 'game') {
      this.syncWindowFitWidth(entry)
    }
    this.applyWindowMenu(entry)
  }

  private isEntrySnapped(entry: CompanionWindowEntry): boolean {
    if (
      entry.win.isDestroyed() ||
      entry.win.isMaximized() ||
      entry.win.isFullScreen() ||
      entry.win.isMinimized()
    ) {
      return false
    }
    const nativeArranged = queryWinWindowArranged(entry.win)
    if (nativeArranged !== null) {
      return nativeArranged
    }
    if (entry.dockSide !== 'none') {
      return false
    }
    const bounds = entry.win.getBounds()
    const contentBounds =
      typeof entry.win.getContentBounds === 'function' ? entry.win.getContentBounds() : bounds
    const normalBounds =
      typeof entry.win.getNormalBounds === 'function' ? entry.win.getNormalBounds() : null
    const workArea = screen.getDisplayMatching(bounds).workArea
    return isWindowSnappedToWorkArea({
      bounds,
      normalBounds,
      contentBounds,
      workArea,
      platform: process.platform,
      allowDarwinEdgeTiling: entry.macTilingTracker.shouldAllowEdgeTiling(process.platform),
    })
  }

  private applyEntryProgrammaticBounds(
    entry: CompanionWindowEntry,
    target: { x: number; y: number; width: number },
    currentBounds: Rectangle,
    currentContentHeight: number,
  ): Rectangle {
    const baseHeight =
      process.platform === 'win32'
        ? Math.max(MIN_COMPANION_HEIGHT, currentContentHeight)
        : currentBounds.height
    entry.isProgrammaticResize = true
    try {
      // Width-only programmatic adjustment: suppress WindowDockManager's resize tracking so
      // Windows fractional-DPI height drift never pollutes `desiredSize.height` or `customHeight`.
      this.dockManager.runProgrammaticBoundsUpdate(
        entry.windowKey,
        () => {
          entry.win.setBounds({
            x: target.x,
            y: target.y,
            width: target.width,
            height: baseHeight,
          })
          const [, afterCH] = entry.win.getContentSize()
          const heightDrift = afterCH - currentContentHeight
          if (heightDrift !== 0) {
            const compensatedHeight = Math.max(
              MIN_COMPANION_HEIGHT,
              baseHeight - heightDrift,
            )
            if (compensatedHeight !== baseHeight) {
              entry.win.setBounds({
                x: target.x,
                y: target.y,
                width: target.width,
                height: compensatedHeight,
              })
            }
          }
        },
        { width: target.width },
      )
    } finally {
      entry.isProgrammaticResize = false
      entry.programmaticResizeUntil = Date.now() + 80
    }
    if (entry.dockSide !== 'none') {
      this.dockManager.syncAllDockedWindows()
    }
    return entry.win.getBounds()
  }

  private expandEntryForExternalBrowsing(entry: CompanionWindowEntry): void {
    if (
      entry.win.isDestroyed() ||
      entry.win.isMaximized() ||
      entry.win.isFullScreen() ||
      entry.win.isMinimized() ||
      (entry.dockSide === 'none' && this.isEntrySnapped(entry))
    ) {
      this.updateEntryViewBounds(entry)
      return
    }
    const [outerW] = entry.win.getSize()
    const [contentW, contentH] = entry.win.getContentSize()
    const frameExtraW = Math.max(0, outerW - contentW)
    const currentBounds = entry.win.getBounds()
    const workArea = screen.getDisplayMatching(currentBounds).workArea
    const maxContentWidth = Math.max(MIN_COMPANION_WIDTH - frameExtraW, workArea.width - frameExtraW)
    const targetContentWidth = Math.min(maxContentWidth, EXTERNAL_PAGE_MIN_CONTENT_WIDTH)
    if (contentW >= targetContentWidth - WINDOW_FIT_WIDTH_TOLERANCE_PX) {
      this.updateEntryViewBounds(entry)
      return
    }

    const targetOuterWidth = Math.max(
      MIN_COMPANION_WIDTH,
      Math.min(workArea.width, targetContentWidth + frameExtraW),
    )
    const workRight = workArea.x + workArea.width
    const overflowBefore = currentBounds.x + currentBounds.width - workRight
    const clampedX =
      currentBounds.x + targetOuterWidth > workRight &&
      overflowBefore <= WORK_AREA_OVERFLOW_TOLERANCE_PX
    const targetX = clampedX ? Math.max(workArea.x, workRight - targetOuterWidth) : currentBounds.x
    const preExpandBounds = entry.externalExpandRestoreSnapshot?.preExpandBounds ?? {
      ...currentBounds,
    }

    const boundsAfter = this.applyEntryProgrammaticBounds(
      entry,
      { x: targetX, y: currentBounds.y, width: targetOuterWidth },
      currentBounds,
      contentH,
    )
    entry.externalExpandRestoreSnapshot = {
      preExpandBounds,
      expandedBounds: { ...boundsAfter },
    }
    this.updateEntryViewBounds(entry)
  }

  private restoreEntryFromExternalBrowsing(entry: CompanionWindowEntry): void {
    const snapshot = entry.externalExpandRestoreSnapshot
    entry.externalExpandRestoreSnapshot = null
    if (
      !snapshot ||
      entry.win.isDestroyed() ||
      entry.win.isMaximized() ||
      entry.win.isFullScreen() ||
      entry.win.isMinimized()
    ) {
      return
    }
    const currentBounds = entry.win.getBounds()
    if (
      sizeDiffers(currentBounds, snapshot.expandedBounds, 4) ||
      (entry.dockSide === 'none' && boundsDiffer(currentBounds, snapshot.expandedBounds, 4))
    ) {
      return
    }
    const [outerW] = entry.win.getSize()
    const [contentW, contentH] = entry.win.getContentSize()
    const frameExtraW = Math.max(0, outerW - contentW)
    const targetWorkArea = screen.getDisplayMatching(snapshot.preExpandBounds).workArea
    const restored = clampCompanionRestoreBounds(snapshot.preExpandBounds, targetWorkArea, frameExtraW)
    this.applyEntryProgrammaticBounds(
      entry,
      restored,
      currentBounds,
      contentH,
    )
    this.updateEntryViewBounds(entry)
  }

  private syncWindowFitWidth(
    entry: CompanionWindowEntry,
    options?: { allowShrink?: boolean },
  ): void {
    if (entry.win.isDestroyed()) return
    if (this.dockManager.isWindowDragging(entry.windowKey)) {
      this.updateEntryViewBounds(entry)
      return
    }

    if (
      !entry.win.isMaximized() &&
      !entry.win.isFullScreen() &&
      !entry.win.isMinimized() &&
      !this.isEntrySnapped(entry)
    ) {
      const [outerW] = entry.win.getSize()
      const [contentW, contentH] = entry.win.getContentSize()
      const frameExtraW = Math.max(0, outerW - contentW)
      const currentBounds = entry.win.getBounds()
      const workArea = screen.getDisplayMatching(currentBounds).workArea
      const maxContentWidth = Math.max(MIN_COMPANION_WIDTH - frameExtraW, workArea.width - frameExtraW)

      const mobileViewportMode = isMobileGameEntry(this.getDefaultGameEntry())
      const plan = computeWindowFitPlan({
        currentContentWidth: contentW,
        maxContentWidth,
        leftSidebarWidth: 0,
        rightWidth: 0,
        minRightWidth: 0,
        maxRightWidth: 0,
        rightCollapsed: true,
        splitterWidth: 0,
        mobageBarVisible: entry.mobageBarVisible,
        gbfSubmenuVisible: entry.gbfSubmenuVisible,
        webZoomFactor: entry.zoomFactor,
        allowShrink: options?.allowShrink,
        mobileViewportMode,
        metrics: entry.metrics,
      })

      if (plan.shouldResizeWidth) {
        const targetOuterWidth = Math.max(
          MIN_COMPANION_WIDTH,
          Math.min(workArea.width, plan.targetContentWidth + frameExtraW),
        )
        const workRight = workArea.x + workArea.width
        const overflowBefore = currentBounds.x + currentBounds.width - workRight
        const clampedX =
          currentBounds.x + targetOuterWidth > workRight &&
          overflowBefore <= WORK_AREA_OVERFLOW_TOLERANCE_PX
        const targetX = clampedX
          ? Math.max(workArea.x, workRight - targetOuterWidth)
          : currentBounds.x
        this.applyEntryProgrammaticBounds(
          entry,
          { x: targetX, y: currentBounds.y, width: targetOuterWidth },
          currentBounds,
          contentH,
        )
      }
    }

    this.updateEntryViewBounds(entry)
  }

  private updateEntryViewBounds(
    entry: CompanionWindowEntry,
    options?: { motionTick?: boolean },
  ): boolean {
    if (entry.win.isDestroyed()) return false
    if (typeof entry.win.isMinimized === 'function' && entry.win.isMinimized()) return false
    if (entry.minimizeKeepAlive?.isParked()) {
      this.unparkEntryGameViewFromMinimize(entry)
    }
    const wc = entry.gameView.webContents
    if (wc.isDestroyed()) return false
    const motionTick = Boolean(options?.motionTick)

    const [contentWidth, contentHeight] = entry.win.getContentSize()
    if (contentWidth <= 0 || contentHeight <= 0) return false
    if (entry.windowKind === 'external') {
      const clipBounds: Rectangle = {
        x: 0,
        y: COMPANION_EXTERNAL_CHROME_HEIGHT,
        width: Math.max(1, contentWidth),
        height: Math.max(1, contentHeight - COMPANION_EXTERNAL_CHROME_HEIGHT),
      }
      const gameBounds: Rectangle = {
        x: 0,
        y: 0,
        width: clipBounds.width,
        height: clipBounds.height,
      }
      const clipChanged = !boundsEqual(entry.lastClipBounds, clipBounds)
      if (clipChanged) {
        entry.gameClipView.setBounds(clipBounds)
      }
      entry.gameView.setBounds(gameBounds)
      entry.lastClipBounds = { ...clipBounds }
      entry.lastGameBounds = { ...gameBounds }
      entry.macClipper.sync(entry.win, clipBounds, true)
      if (clipChanged && entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
      entry.leftMaskView?.setVisible(false)
      entry.rightMaskView?.setVisible(false)
      entry.winSnapCtrl.syncRect(entry.win, {
        contentWidth,
        topBarHeight: COMPANION_EXTERNAL_TAB_BAR_HEIGHT,
        isFullScreen: entry.win.isFullScreen(),
      })
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      return true
    }

    if (!motionTick && entry.topChromeMotion.isAnimating()) {
      this.stopEntryTopChromeMotion(entry)
    }

    const resolvedTop = this.resolveEntryTopChromeLayout(entry, contentHeight)
    const chromeTierChanged = !motionTick && resolvedTop.topChromeTier !== entry.resolvedTopChromeTier
    if (!motionTick) {
      entry.resolvedTopChromeTier = resolvedTop.topChromeTier
    }
    const overrideExtra = entry.topChromeMotion.getOverrideExtraHeight()
    const activeMotion =
      motionTick || (entry.topChromeMotion.isDragActive() && overrideExtra !== null)
    const effectiveTopBarHeight =
      activeMotion && overrideExtra !== null
        ? COMPANION_TITLE_BAR_HEIGHT + Math.round(overrideExtra)
        : resolvedTop.topBarHeight
    entry.topBarHeight = effectiveTopBarHeight

    const mobileViewportMode = isMobileGameEntry(this.getDefaultGameEntry())
    const layout = computeGameViewportLayout({
      contentWidth,
      contentHeight,
      topBarHeight: effectiveTopBarHeight,
      pinnedGameHeight: activeMotion
        ? (entry.topChromeMotion.getPinnedGameHeight() ?? undefined)
        : undefined,
      leftSidebarWidth: 0,
      rightWidth: 0,
      rightCollapsed: true,
      splitterWidth: 0,
      minCenterWidth: 1,
      mobageBarVisible: entry.mobageBarVisible,
      gbfSubmenuVisible: entry.gbfSubmenuVisible,
      webZoomFactor: entry.zoomFactor,
      minStableGameWidth: entry.stableGbfGameWidth,
      mobileViewportMode,
      metrics: entry.metrics,
    })
    if (!mobileViewportMode && entry.metrics.hasGameColumn && !entry.metrics.hasModalOverlay) {
      entry.stableGbfGameWidth = Math.max(entry.stableGbfGameWidth, layout.gameBounds.width)
    }

    const clipChanged = !boundsEqual(entry.lastClipBounds, layout.clipBounds)
    const clipSizeChanged =
      !entry.lastClipBounds ||
      entry.lastClipBounds.width !== layout.clipBounds.width ||
      entry.lastClipBounds.height !== layout.clipBounds.height
    const gameChanged = !boundsEqual(entry.lastGameBounds, layout.gameBounds)

    if (activeMotion) {
      if (clipChanged) entry.clipChangedDuringMotion = true
    }
    const effectiveClipChanged = clipChanged || (!activeMotion && entry.clipChangedDuringMotion)
    if (!activeMotion) {
      entry.clipChangedDuringMotion = false
    }

    if (clipChanged) {
      entry.gameClipView.setBounds(layout.clipBounds)
    }
    if (gameChanged) {
      entry.gameView.setBounds(layout.gameBounds)
    } else if (!activeMotion && clipSizeChanged && process.platform !== 'darwin') {
      entry.gameView.setBounds({ ...layout.gameBounds, x: layout.gameBounds.x - 1 })
      entry.gameView.setBounds(layout.gameBounds)
    }

    entry.lastClipBounds = { ...layout.clipBounds }
    entry.lastGameBounds = { ...layout.gameBounds }
    entry.macClipper.sync(entry.win, layout.clipBounds, true)
    if (!activeMotion && effectiveClipChanged && entry.disposeTrackpadSwipe) {
      syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
    }
    if (entry.leftMaskView) {
      const lw = Math.max(0, layout.clipBounds.x)
      entry.leftMaskView.setVisible(lw > 0)
      if (lw > 0) {
        entry.leftMaskView.setBounds({
          x: 0,
          y: layout.clipBounds.y,
          width: lw,
          height: layout.clipBounds.height,
        })
      }
    }
    if (entry.rightMaskView) {
      const rx = layout.clipBounds.x + layout.clipBounds.width
      const rw = Math.max(0, contentWidth - rx)
      entry.rightMaskView.setVisible(rw > 0)
      if (rw > 0) {
        entry.rightMaskView.setBounds({
          x: rx,
          y: layout.clipBounds.y,
          width: rw,
          height: layout.clipBounds.height,
        })
      }
    }
    if (motionTick) {
      return false
    }
    entry.winSnapCtrl.syncRect(entry.win, {
      contentWidth,
      topBarHeight: COMPANION_TITLE_BAR_HEIGHT,
      isFullScreen: entry.win.isFullScreen(),
    })
    if (chromeTierChanged) {
      this.pushEntryTitlebarState(entry)
    }
    this.bookmarkManager?.syncOverlay(entry.runtimeKey)
    this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    entry.topToastOverlay.syncBounds(this.getEntryTopToastAnchorBounds(entry))
    return true
  }

  handleGameMetrics(sender: WebContents, rawMetrics: unknown): boolean {
    const windowKey = this.wcToKey.get(sender.id)
    if (!windowKey) return false
    const entry = this.windows.get(windowKey)
    if (!entry || entry.win.isDestroyed() || entry.gameView.webContents !== sender) {
      return false
    }

    const liveUrl = sender.isDestroyed() ? '' : sender.getURL() || ''
    if (shouldIgnoreGameMetricsForUrls(entry.currentUrl, liveUrl)) {
      return true
    }

    const mobileViewportMode = isMobileGameEntry(this.getDefaultGameEntry())
    const nextMetrics = sanitizeGamePageMetrics(rawMetrics)
    const decision = entry.reloadGuard.evaluateIncomingMetrics(
      nextMetrics,
      entry.mobageBarVisible,
      entry.gbfSubmenuVisible,
      entry.zoomFactor,
      { mobileViewportMode },
    )
    if (!decision.applyNow) {
      return true
    }

    const prevHasGameColumn = entry.metrics.hasGameColumn
    const prevHasModalOverlay = entry.metrics.hasModalOverlay
    const prevDesiredClipWidth = computeDesiredClipWidth(
      entry.mobageBarVisible,
      entry.gbfSubmenuVisible,
      entry.metrics,
      entry.zoomFactor,
      mobileViewportMode,
    )
    entry.metrics = nextMetrics
    const nextDesiredClipWidth = computeDesiredClipWidth(
      entry.mobageBarVisible,
      entry.gbfSubmenuVisible,
      entry.metrics,
      entry.zoomFactor,
      mobileViewportMode,
    )
    if (
      (!prevHasGameColumn && entry.metrics.hasGameColumn) ||
      prevHasModalOverlay !== entry.metrics.hasModalOverlay ||
      (entry.metrics.hasGameColumn && prevDesiredClipWidth !== nextDesiredClipWidth)
    ) {
      this.syncWindowFitWidth(entry, { allowShrink: !decision.suppressShrink })
    } else {
      this.updateEntryViewBounds(entry)
    }
    return true
  }

  isAliveGameWebContents(wc: WebContents): boolean {
    const key = this.wcToKey.get(wc.id)
    if (!key) return false
    const entry = this.windows.get(key)
    return Boolean(
      entry &&
        entry.windowKind === 'game' &&
        !entry.win.isDestroyed() &&
        !entry.gameView.webContents.isDestroyed() &&
        entry.gameView.webContents === wc,
    )
  }

  hasGameWebContents(wc: WebContents): boolean {
    return this.isAliveGameWebContents(wc)
  }

  isMobileTouchEmulationAppliedForWebContents(wc: WebContents): boolean {
    const key = this.wcToKey.get(wc.id)
    if (!key) return false
    const entry = this.windows.get(key)
    return Boolean(
      entry &&
        entry.windowKind === 'game' &&
        !entry.win.isDestroyed() &&
        !entry.gameView.webContents.isDestroyed() &&
        entry.gameView.webContents === wc &&
        entry.mobileTouchEmulationCtrl.isApplied(),
    )
  }

  /**
   * Returns true when `targetWin` is the main window of an alive `'game'` companion entry.
   * Keeps the entry's internal `TopToastOverlay` encapsulated behind `showEntryTopToast`.
   */
  hasGameEntryWindow(targetWin: BaseWindow | null | undefined): boolean {
    return this.findGameEntryByWindow(targetWin) !== null
  }

  /**
   * Shows a toast on an alive `'game'` companion window using its own `topBarHeight`-adjusted
   * anchor (or game clip bounds) so custom title-bar chrome is never covered.
   */
  showEntryTopToast(
    targetWin: BaseWindow,
    payload: { title: string; message: string },
    options?: TopToastShowOptions,
  ): boolean {
    const entry = this.findGameEntryByWindow(targetWin)
    if (!entry) return false
    const theme = this.getTheme?.()
    if (theme) entry.topToastOverlay.setTheme?.(theme)
    const language = this.getLanguage?.()
    if (language) entry.topToastOverlay.setLanguage?.(language)
    return entry.topToastOverlay.show(
      payload,
      this.getEntryTopToastAnchorBounds(entry),
      options,
    )
  }

  /** Resolves the companion-owned `TopToastOverlay` that renders `wc`, if any. */
  resolveTopToastOverlayForSender(wc: WebContents): TopToastOverlay | null {
    if (!wc) return null
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      if (entry.topToastOverlay?.ownsWebContents?.(wc)) return entry.topToastOverlay
    }
    return null
  }

  private findGameEntryByWindow(targetWin: BaseWindow | null | undefined): CompanionWindowEntry | null {
    if (!targetWin || targetWin.isDestroyed()) return null
    for (const entry of this.windows.values()) {
      if (entry.windowKind !== 'game' || entry.win !== targetWin) continue
      if (entry.win.isDestroyed()) return null
      return entry
    }
    return null
  }

  ownsWebContents(wc: WebContents): boolean {
    const tabKey = this.wcToKey.get(wc.id)
    if (tabKey) {
      const tabEntry = this.windows.get(tabKey)
      if (tabEntry && !tabEntry.win.isDestroyed()) {
        return true
      }
    }
    if (this.resolveEntryByWindowWebContents(wc) !== null) return true
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.gameSurfaceOverlay.ownsWebContents(wc)) {
        return true
      }
    }
    return false
  }

  /** Unified game-surface overlay senders owned by any companion window. */
  ownsGameSurfaceOverlayWebContents(wc: WebContents): boolean {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.gameSurfaceOverlay.ownsWebContents(wc)) {
        return true
      }
    }
    return false
  }

  getInteractionKeyBySender(wc: WebContents): string | null {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      if (
        (!entry.gameView.webContents.isDestroyed() && entry.gameView.webContents === wc) ||
        entry.gameSurfaceOverlay.ownsWebContents(wc)
      ) {
        return entry.runtimeKey
      }
    }
    return null
  }

  handleFocusedWindowCommand(
    win: BrowserWindow,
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
  ): boolean {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed() || entry.win !== win) continue
      const wc = entry.gameView.webContents
      if (cmd === 'back') this.goBackEntry(entry)
      else if (cmd === 'forward') this.goForwardEntry(entry)
      else if (cmd === 'reload') this.reloadEntry(entry)
      else if (cmd === 'hardReload') this.reloadEntryIgnoringCache(entry)
      else if (cmd === 'focusAddressBar') this.focusEntryAddressBar(entry)
      else if (cmd === 'toggleAlwaysOnTop') this.toggleEntryAlwaysOnTop(entry)
      else if (cmd === 'zoomIn')
        this.setEntryZoomFactor(entry, stepGameZoomFactor(entry.zoomFactor, 1))
      else if (cmd === 'zoomOut')
        this.setEntryZoomFactor(entry, stepGameZoomFactor(entry.zoomFactor, -1))
      else if (cmd === 'zoomReset') this.setEntryZoomFactor(entry, DEFAULT_GAME_ZOOM_FACTOR)
      else if (cmd === 'toggleDevTools' && !wc.isDestroyed()) {
        if (wc.isDevToolsOpened()) wc.closeDevTools()
        else wc.openDevTools({ mode: 'detach' })
      }
      return true
    }
    return false
  }

  getOpenWindows(): BrowserWindow[] {
    const out: BrowserWindow[] = []
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        out.push(entry.win)
      }
    }
    return out
  }

  listOpenWindows(): CompanionWindowSummary[] {
    const out: CompanionWindowSummary[] = []
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        out.push(this.toSummary(entry))
      }
    }
    return out
  }

  private toSummary(entry: CompanionWindowEntry): CompanionWindowSummary {
    return {
      id: entry.win.id,
      windowKey: entry.windowKey,
      url: this.getEntryCurrentUrl(entry),
      dockSide: entry.dockSide,
      zoomFactor: entry.zoomFactor,
      isMuted: entry.isMuted,
    }
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        entry.win.setAlwaysOnTop(alwaysOnTop, 'floating')
        this.syncEntryChildAlwaysOnTop(entry, alwaysOnTop)
        this.pushEntryTitlebarState(entry)
      }
    }
  }

  syncWindowOpacity(opacity: number): void {
    this.windowOpacity = opacity
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        applyOpacityToWindow(entry.win, opacity)
      }
      entry.overlayCoord.syncOpacity(entry.win, opacity)
    }
  }

  setOverlayPersistentWhenUnfocused(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.overlayPersistentWhenUnfocused === next) return
    this.overlayPersistentWhenUnfocused = next
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    }
  }

  private shouldAllowBackgroundThrottling(windowKind: CompanionWindowKind): boolean {
    // Whitelist game companions (scoped by container kind rather than navigated URL so
    // OAuth/about:blank popups spawned from a game companion stay exempt from throttling).
    return windowKind === 'game' ? !(this.getKeepRunningInBackground?.() ?? true) : true
  }

  setKeepRunningInBackground(enabled: boolean): void {
    const next = Boolean(enabled)
    const allowThrottling = !next
    for (const entry of this.windows.values()) {
      if (entry.windowKind !== 'game') {
        // Non-game companion tabs and any popups tracked under entry.overlayCoord always stay throttled.
        continue
      }
      if (!entry.gameView.webContents.isDestroyed()) {
        if (!next) {
          this.unparkEntryGameViewFromMinimize(entry, { destroyHost: true })
          entry.gameView.webContents.setBackgroundThrottling(allowThrottling)
        } else {
          entry.gameView.webContents.setBackgroundThrottling(allowThrottling)
          if (
            !entry.win.isDestroyed() &&
            typeof entry.win.isMinimized === 'function' &&
            entry.win.isMinimized()
          ) {
            this.parkEntryGameViewForMinimize(entry)
          }
        }
      }
      entry.overlayCoord.setKeepRunningInBackground(next)
    }
  }

  private parkEntryGameViewForMinimize(entry: CompanionWindowEntry): void {
    if (process.platform !== 'win32') return
    if (entry.windowKind !== 'game' || !entry.minimizeKeepAlive) return
    if (!(this.getKeepRunningInBackground?.() ?? true)) return
    if (entry.win.isDestroyed() || entry.gameView.webContents.isDestroyed()) return
    entry.minimizeKeepAlive.park({
      ownerWindow: entry.win,
      clipView: entry.gameClipView,
      clipBounds: entry.lastClipBounds ?? entry.gameClipView.getBounds?.(),
    })
  }

  private unparkEntryGameViewFromMinimize(
    entry: CompanionWindowEntry,
    options?: { destroyHost?: boolean },
  ): boolean {
    return Boolean(entry.minimizeKeepAlive?.unpark(options))
  }

  hideForBossKey(muteOnHide = true): void {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      entry.beforeMouseGestureTracker.reset()
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      this.floatingBallManager?.resetInputTracking(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      entry.overlayCoord.hideOverlaysForBossKey(muteOnHide)
      entry.overlayCoord.hidePopupsForBossKey(muteOnHide)
      const entryVis = captureWindowBossKeyVisibility(entry.win)
      entry.wasMinimizedBeforeBossKey = entryVis.wasMinimized
      entry.wasVisibleBeforeBossKey = entryVis.wasVisible
      if (entry.windowKind === 'external') {
        for (const tab of entry.tabs) {
          const tWc = tab.view.webContents
          tab.wasMutedBeforeBossKey = !tWc.isDestroyed() ? tWc.isAudioMuted() : tab.isMuted
          if (muteOnHide && !tWc.isDestroyed()) {
            tWc.setAudioMuted(true)
            tab.isMuted = true
          }
        }
        const activeTab = this.getActiveExternalTab(entry)
        entry.wasMutedBeforeBossKey = activeTab ? activeTab.wasMutedBeforeBossKey : entry.isMuted
        if (muteOnHide) {
          entry.isMuted = true
          this.pushEntryTitlebarState(entry)
        }
      } else {
        const wc = entry.gameView.webContents
        entry.wasMutedBeforeBossKey = !wc.isDestroyed() ? wc.isAudioMuted() : entry.isMuted
        if (muteOnHide && !wc.isDestroyed()) {
          wc.setAudioMuted(true)
          entry.isMuted = true
          this.pushEntryTitlebarState(entry)
        }
      }
      if (entry.wasVisibleBeforeBossKey) {
        entry.win.hide()
      }
    }
  }

  restoreFromBossKey(): void {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      if (entry.windowKind === 'external') {
        for (const tab of entry.tabs) {
          if (!tab.view.webContents.isDestroyed()) {
            tab.view.webContents.setAudioMuted(tab.wasMutedBeforeBossKey)
          }
          tab.isMuted = tab.wasMutedBeforeBossKey
        }
        const activeTab = this.getActiveExternalTab(entry)
        entry.isMuted = activeTab ? activeTab.isMuted : entry.wasMutedBeforeBossKey
      } else {
        const wc = entry.gameView.webContents
        if (!wc.isDestroyed()) {
          wc.setAudioMuted(entry.wasMutedBeforeBossKey)
        }
        entry.isMuted = entry.wasMutedBeforeBossKey
      }
      this.pushEntryTitlebarState(entry)
      const wasVisible = entry.wasVisibleBeforeBossKey
      const wasMinimized = entry.wasMinimizedBeforeBossKey
      entry.wasVisibleBeforeBossKey = false
      entry.wasMinimizedBeforeBossKey = false
      restoreWindowBossKeyVisibility(entry.win, {
        wasVisible,
        wasMinimized,
        onBeforeShow: () => {
          this.dockManager.prepareWindowForShow(entry.windowKey)
        },
        onAfterShow: () => {
          this.syncEntryChildAlwaysOnTop(entry, entry.win.isAlwaysOnTop())
        },
      })
      const entryOnTop = entry.win.isAlwaysOnTop()
      entry.overlayCoord.restorePopupsFromBossKey(entryOnTop)
      entry.overlayCoord.restoreOverlaysFromBossKey(entryOnTop)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    }
    this.dockManager.syncAllDockedWindows()
  }

  closeAll(): void {
    for (const entry of Array.from(this.windows.values())) {
      this.clearEntryTitleSyncTimer(entry)
      entry.topChromeMotion.dispose()
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
      entry.macClipper.reset(entry.win)
      entry.winSnapCtrl.detach(entry.win)
      entry.reloadGuard.reset()
      entry.minimizeKeepAlive?.dispose()
      entry.beforeMouseGestureTracker.dispose()
      this.destroyAllEntryViews(entry)
      entry.overlayCoord.closeAllPopups()
      this.gestureManager?.unregisterRuntime(entry.runtimeKey)
      this.bookmarkManager?.unregisterRuntime(entry.runtimeKey)
      this.floatingBallManager?.unregisterRuntime(entry.runtimeKey)
      entry.overlayCoord.disposeManagedOverlays()
      this.dockManager.unregisterWindow(entry.windowKey)
      if (!entry.win.isDestroyed()) {
        entry.win.close()
      }
    }
    this.windows.clear()
    this.wcToKey.clear()
    this.winWcToKey.clear()
  }

  private destroyAllEntryViews(entry: CompanionWindowEntry): void {
    if (entry.windowKind === 'external') {
      const tabs = [...entry.tabs]
      entry.tabs = []
      for (const tab of tabs) {
        this.destroyExternalTabView(entry, tab)
      }
      return
    }
    void entry.mobileTouchEmulationCtrl.release(entry.gameView.webContents)
    void entry.mobileFocusEmulationCtrl?.release(entry.gameView.webContents)
    this.destroyEntryGameView(entry)
  }

  private destroyEntryGameView(entry: CompanionWindowEntry): void {
    try {
      entry.gameClipView.removeChildView(entry.gameView)
    } catch {
      // Ignore if already detached
    }
    const wc = entry.gameView.webContents
    if (!wc || wc.isDestroyed()) return
    try {
      wc.setAudioMuted(true)
    } catch {
      // Ignore mute errors during teardown
    }
    try {
      wc.close()
    } catch {
      // Ignore close errors during teardown
    }
  }

  /** Re-evaluates macOS trackpad swipe registration for all open companion windows. */
  setTrackpadSwipeEnabled(): void {
    if (process.platform !== 'darwin') return
    for (const entry of this.windows.values()) {
      this.syncEntryTrackpadSwipe(entry)
    }
  }

  private syncEntryTrackpadSwipe(entry: CompanionWindowEntry): void {
    if (process.platform !== 'darwin') return
    if (entry.win.isDestroyed()) {
      this.releaseEntryTrackpadSwipe(entry)
      return
    }
    const config = this.getTrackpadSwipeConfig?.() ?? null
    if (resolveActiveSwipeMode(config) !== 'off') {
      if (!entry.disposeTrackpadSwipe) {
        entry.disposeTrackpadSwipe = registerTrackpadSwipeTarget({
          id: `companion:${entry.runtimeKey}`,
          getWindow: () => (entry.win.isDestroyed() ? null : entry.win),
          getWebContents: () =>
            entry.gameView.webContents.isDestroyed() ? null : entry.gameView.webContents,
          getGameBounds: () => entry.gameClipView.getBounds?.() ?? entry.lastClipBounds,
          isGameVisible: () => !entry.win.isDestroyed() && (entry.win.isVisible?.() ?? true),
          getConfig: () => this.getTrackpadSwipeConfig?.() ?? null,
          getTheme: () => this.getTheme(),
          getDiagnostics: () => this.diagnosticsSink ?? null,
        })
      } else {
        syncTrackpadSwipeMonitor()
      }
    } else {
      this.releaseEntryTrackpadSwipe(entry)
    }
  }

  private releaseEntryTrackpadSwipe(entry: CompanionWindowEntry): void {
    const dispose = entry.disposeTrackpadSwipe
    entry.disposeTrackpadSwipe = null
    dispose?.()
  }

  private releaseEntryModifierGesture(entry: CompanionWindowEntry): void {
    cancelModifierGesture(entry.runtimeKey)
    setModifierGestureInputFocused(entry.runtimeKey, false)
    const dispose = entry.disposeModifierGesture
    entry.disposeModifierGesture = null
    dispose?.()
  }

  dispose(): void {
    this.closeAll()
  }
}
