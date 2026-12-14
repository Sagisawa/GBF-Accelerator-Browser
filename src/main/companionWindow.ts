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
import {
  clampGameZoomFactor,
  DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_PROFILE_NAME,
  isMobileGameEntry,
  resolveCompanionStartPageUrl,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppTheme,
  type CompanionStartPageConfig,
  type CompanionTitlebarActionPayload,
  type CompanionTitlebarState,
  type GameEntryId,
  type ProfileInfo,
  type QuickSiteItem,
  type WindowDockSide,
} from '@shared/types'
import { translate } from '@shared/i18n'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  isAlwaysOnTopShortcut,
  isFocusAddressBarShortcut,
  isWindowsF5ReloadShortcut,
} from '@shared/platform'
import type { BookmarkManager } from './bookmarkManager'
import { applyWindowIconForTheme, resolveAppIconPath } from './appIcon'
import { BookmarkOverlay } from './bookmarkOverlay'
import type { DiagnosticsSink } from './diagnostics'
import type { FloatingBallManager } from './floatingBallManager'
import { FloatingBallOverlay } from './floatingBallOverlay'
import {
  clampWindowBoundsToWorkArea,
  computeDefaultWindowHeight,
  computeDesiredClipWidth,
  computeGameViewportLayout,
  computeGameViewportScale,
  computeWindowFitPlan,
  DEFAULT_GAME_METRICS,
  EXTERNAL_PAGE_MIN_CONTENT_WIDTH,
  isWindowSnappedToWorkArea,
  MacTilingResizeTracker,
  ReloadMetricsGuard,
  sanitizeGamePageMetrics,
  WINDOW_FIT_WIDTH_TOLERANCE_PX,
} from './gameViewport'
import {
  isAllowedPopupUrl,
  isExternalBrowsingUrl,
  isGBFGameApiHost,
  shouldIgnoreGameMetricsForUrls,
  shouldResetGameMetricsForUrl,
} from './gbfDomains'
import type { GestureManager } from './gestureManager'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import { GestureOverlay } from './gestureOverlay'
import {
  isMacPrimaryMouseButtonPressed,
  MacViewClipper,
  queryMacWindowInLiveResize,
} from './macClipHelper'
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
  isGreeTouchEmulationTargetUrl,
  MobileTouchEmulationController,
} from './mobileTouchEmulation'
import { MobileScrollbarCssController } from './mobileScrollbarCss'
import {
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
  COMPANION_TITLE_BAR_HEIGHT,
  DEFAULT_COMPANION_HEIGHT,
  DEFAULT_COMPANION_WIDTH,
  MIN_COMPANION_HEIGHT,
  MIN_COMPANION_WIDTH,
  WORK_AREA_OVERFLOW_TOLERANCE_PX,
  type CompanionWindowEntry,
  type CompanionWindowManagerOptions,
  type CompanionWindowSummary,
  type OpenCompanionWindowOptions,
} from './companion/types'

export { COMPANION_TITLE_BAR_HEIGHT } from './companion/types'
export { resolveCompanionEntryReloadAction } from './companion/geometry'

/**
 * Leading + trailing throttle for OS window titles.
 *
 * Countdown / marquee pages rewrite `<title>` several times per second; forwarding each one
 * would push an IPC payload and a `setTitle` (which DWM treats as a taskbar change) at that
 * rate. The first update of a burst is applied immediately so the title never feels laggy.
 */
const COMPANION_TITLE_SYNC_THROTTLE_MS = 120

export class CompanionWindowManager {
  private profile: ProfileInfo
  private readonly partition: string
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly dockManager: WindowDockManager
  private readonly bookmarkManager?: BookmarkManager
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
  private readonly getDefaultGreeTouchEmulation?: () => boolean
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
  private readonly onNavigateMainWindow?: (url: string) => void
  private readonly onOpenBookmarkManager?: (editIndex?: number) => void
  private readonly onOpenFloatingBallSettings?: () => void
  private readonly onOpenPrimaryQuickPanel?: () => void
  private readonly windows = new Map<string, CompanionWindowEntry>()
  private readonly wcToKey = new Map<number, string>()
  private readonly winWcToKey = new Map<number, string>()

  constructor(options: CompanionWindowManagerOptions) {
    this.profile = options.profile
    this.partition = options.partition
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.dockManager = options.dockManager
    this.bookmarkManager = options.bookmarkManager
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
    this.getDefaultGreeTouchEmulation = options.getDefaultGreeTouchEmulation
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
    this.onNavigateMainWindow = options.onNavigateMainWindow
    this.onOpenBookmarkManager = options.onOpenBookmarkManager
    this.onOpenFloatingBallSettings = options.onOpenFloatingBallSettings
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
    if (entry.win.isDestroyed()) return
    const nextTitle = this.buildEntryOsWindowTitle(
      this.getEntryCurrentUrl(entry),
      entry.pageTitle,
    )
    if (nextTitle === entry.lastAppliedWindowTitle) return
    entry.lastAppliedWindowTitle = nextTitle
    entry.win.setTitle(nextTitle)
  }

  /** Applies the current title to the OS window and the titlebar renderer right away. */
  private applyEntryTitleSync(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    this.syncEntryWindowTitle(entry)
    this.pushEntryTitlebarState(entry)
  }

  /** Leading + trailing throttled title sync (see `COMPANION_TITLE_SYNC_THROTTLE_MS`). */
  private scheduleEntryTitleSync(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    if (entry.titleSyncTimer) {
      entry.titleSyncPending = true
      return
    }
    this.applyEntryTitleSync(entry)
    entry.titleSyncTimer = setTimeout(() => {
      entry.titleSyncTimer = null
      if (entry.titleSyncPending) {
        entry.titleSyncPending = false
        this.scheduleEntryTitleSync(entry)
      }
    }, COMPANION_TITLE_SYNC_THROTTLE_MS)
    entry.titleSyncTimer.unref?.()
  }

  private clearEntryTitleSyncTimer(entry: CompanionWindowEntry): void {
    if (entry.titleSyncTimer) {
      clearTimeout(entry.titleSyncTimer)
      entry.titleSyncTimer = null
    }
    entry.titleSyncPending = false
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
   * Companion-window counterpart of `GameViewController.setMobileTouchEmulationEnabled`:
   * GREE only, and only while the view sits on a document whose interaction is drawn on a
   * createjs canvas (gacha result, battle result, uncap, Vyrn's stroll, login bonus). Those
   * pages park their timeline on a canvas click and the canvas accepts touch events only, so
   * a mouse can never advance them.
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
    // Same short-circuit as the main view: nothing requested and no override in effect *or
    // in flight* means this call has nothing to do. `isApplied()` alone would skip the cancel
    // while `apply()` is parked on its CDP commands, and the parked apply would then install
    // the override after the switch (or the entry) already moved away from GREE.
    if (
      !this.resolveGreeTouchEmulationRequested() &&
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
    const shouldEnable =
      this.resolveGreeTouchEmulationRequested() && isGreeTouchEmulationTargetUrl(url)
    if (!shouldEnable && options?.allowDisable === false) return
    await entry.mobileTouchEmulationCtrl.setEnabled(shouldEnable, wc)
  }

  private resolveGreeTouchEmulationRequested(): boolean {
    const requested = this.getDefaultGreeTouchEmulation?.() ?? true
    return requested && isMobileGameEntry(this.getDefaultGameEntry())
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
      if (entry.win.isDestroyed()) continue
      const wasApplied = entry.mobileTouchEmulationCtrl.isApplied()
      await this.applyEntryTouchEmulation(entry, undefined, { allowDisable: true })
      if (reloadOnDisable && wasApplied && !entry.mobileTouchEmulationCtrl.isApplied()) {
        this.reloadEntry(entry)
      }
    }
  }

  syncLanguage(): void {
    for (const entry of this.windows.values()) {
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

  syncTheme(theme: AppTheme = this.getTheme()): void {
    const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light'
    if (this.lastSyncedTheme === normalized) return
    this.lastSyncedTheme = normalized
    const bg = getCompanionBgForTheme(normalized)
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        if (typeof entry.win.setBackgroundColor === 'function') {
          entry.win.setBackgroundColor(bg)
        }
        applyWindowIconForTheme(entry.win, normalized)
        this.pushEntryTitlebarState(entry)
      }
      if (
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
      for (const popup of entry.childPopups.keys()) {
        if (!popup.isDestroyed()) {
          if (typeof popup.setBackgroundColor === 'function') {
            popup.setBackgroundColor(bg)
          }
          applyWindowIconForTheme(popup, normalized)
        }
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

  open(options?: OpenCompanionWindowOptions): CompanionWindowSummary | null {
    const targetUrl = normalizeCompanionUrl(options?.url, this.getDefaultGameEntry())
    const windowKey = this.allocateWindowKey()
    const runtimeKey = `${this.profile.id}::${windowKey}`
    const anchorWin = this.getAnchorWindow?.()
    const isExternalInitialUrl = isExternalBrowsingUrl(targetUrl)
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
      })
      if (isExternalInitialUrl) {
        const workArea = screen.getDisplayMatching(initial.bounds).workArea
        const targetWidth = Math.max(
          MIN_COMPANION_WIDTH,
          Math.min(workArea.width, EXTERNAL_PAGE_MIN_CONTENT_WIDTH + estFrameExtraW),
        )
        if (initial.bounds.width < targetWidth) {
          initial.bounds = clampWindowBoundsToWorkArea(
            { ...initial.bounds, width: targetWidth },
            workArea,
            { width: MIN_COMPANION_WIDTH, height: MIN_COMPANION_HEIGHT },
          )
        }
      }
    }

    const initialZoom = clampGameZoomFactor(
      options?.zoomFactor ??
        (isExternalInitialUrl
          ? DEFAULT_GAME_ZOOM_FACTOR
          : (this.getDefaultZoomFactor?.() ?? DEFAULT_GAME_ZOOM_FACTOR)),
    )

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

    const gameClipView = new View()
    win.contentView.addChildView(gameClipView, 0)

    const keepRunningInBackground = this.getKeepRunningInBackground?.() ?? true
    const gameView = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        preload: path.join(this.preloadDir, 'gamePreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !keepRunningInBackground,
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

    const bookmarkOverlay = new BookmarkOverlay({
      preloadDir: this.preloadDir,
      rendererDir: this.rendererDir,
      topSafeInsetPx: 0,
      onInteractiveReset: () => this.bookmarkManager?.setHoveredIndex(null, runtimeKey),
    })
    const floatingBallOverlay = new FloatingBallOverlay({
      preloadDir: this.preloadDir,
      rendererDir: this.rendererDir,
    })
    const gestureOverlay = new GestureOverlay({
      preloadDir: this.preloadDir,
      rendererDir: this.rendererDir,
    })

    const wc = gameView.webContents
    const wcId = wc.id
    wc.setBackgroundThrottling(!keepRunningInBackground)
    wc.setZoomFactor(initialZoom)

    const entry: CompanionWindowEntry = {
      windowKey,
      runtimeKey,
      win,
      gameClipView,
      gameView,
      leftMaskView,
      rightMaskView,
      macClipper,
      bookmarkOverlay,
      floatingBallOverlay,
      gestureOverlay,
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
      mobileTouchEmulationCtrl: new MobileTouchEmulationController(false, this.diagnosticsSink),
      metrics: { ...DEFAULT_GAME_METRICS },
      stableGbfGameWidth: 0,
      lastClipBounds: null,
      lastGameBounds: null,
      dockSide: initial.dockSide,
      zoomFactor: initialZoom,
      isMuted: false,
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
      lastAppliedWindowTitle: initialWindowTitle,
      titleSyncTimer: null,
      titleSyncPending: false,
      isProgrammaticResize: false,
      disposeTrackpadSwipe: null,
      disposeModifierGesture: null,
      childPopups: new Map(),
      wasVisibleBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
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
        if (
          isWindowsF5ReloadShortcut(input, process.platform) &&
          !this.bookmarkManager?.hasNonReloadBookmarkForKey('F5')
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

    gestureOverlay.init(win)
    bookmarkOverlay.init(win)
    floatingBallOverlay.init(win)
    this.syncEntryChildAlwaysOnTop(entry, alwaysOnTop)

    this.registerOverlayManagers(entry)
    this.configureWindowOpenHandler(wc, entry)
    this.attachWebContentsListeners(entry)
    this.applyWindowMenu(entry)

    win.on('resize', () => {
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
      entry.externalExpandRestoreSnapshot = null
      entry.macTilingTracker.reset()
      this.updateEntryViewBounds(entry)
      this.pushEntryTitlebarState(entry)
    })
    win.on('leave-full-screen', () => {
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
    }
    win.on('move', syncEntryOverlaysOnMove)
    if (process.platform !== 'darwin') {
      win.on('moved', syncEntryOverlaysOnMove)
    }
    win.on('restore', () => {
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    })
    win.on('show', () => {
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    win.on('focus', () => {
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    })
    win.on('minimize', () => {
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    })
    win.on('hide', () => {
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
      if (entry.disposeTrackpadSwipe) {
        syncTrackpadSwipeTargetOverlay(`companion:${entry.runtimeKey}`)
      }
    })
    win.on('blur', () => {
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    })
    win.on('close', () => {
      this.clearEntryTitleSyncTimer(entry)
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
      entry.winSnapCtrl.detach(entry.win)
      try {
        if (!entry.gameView.webContents.isDestroyed()) {
          entry.gameView.webContents.setAudioMuted(true)
        }
      } catch {
        // Ignore mute errors during teardown
      }
    })
    win.on('closed', () => {
      this.clearEntryTitleSyncTimer(entry)
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
      entry.winSnapCtrl.detach(entry.win)
      entry.reloadGuard.reset()
      entry.macClipper.reset(entry.win)
      void entry.mobileTouchEmulationCtrl.release(entry.gameView.webContents)
      this.destroyEntryGameView(entry)
      this.closeEntryPopups(entry)
      this.gestureManager?.unregisterRuntime(entry.runtimeKey)
      this.bookmarkManager?.unregisterRuntime(entry.runtimeKey)
      this.floatingBallManager?.unregisterRuntime(entry.runtimeKey)
      entry.bookmarkOverlay.dispose()
      entry.floatingBallOverlay.dispose()
      entry.gestureOverlay.dispose()
      if (typeof winWc?.id === 'number') {
        this.winWcToKey.delete(winWc.id)
      }
      this.wcToKey.delete(wcId)
      this.windows.delete(windowKey)
    })
    win.on('app-command', (event, cmd) => {
      if (cmd !== 'browser-backward' && cmd !== 'browser-forward') return
      const baseKey = cmd === 'browser-backward' ? '鼠标侧键1' : '鼠标侧键2'
      if (this.bookmarkManager?.handleAppCommand(baseKey, entry.runtimeKey)) {
        event.preventDefault()
      }
    })

    this.dockManager.registerWindow({
      windowKey,
      kind: 'companion',
      win,
      initialSize: { width: initial.bounds.width, height: initial.bounds.height },
      defaultDockSide: initial.dockSide,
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
    entry.bookmarkOverlay.syncAlwaysOnTop(alwaysOnTop)
    entry.floatingBallOverlay.syncAlwaysOnTop(alwaysOnTop)
    if (entry.win.isDestroyed()) return
    for (const child of entry.win.getChildWindows()) {
      if (!child.isDestroyed()) {
        child.setAlwaysOnTop(alwaysOnTop, 'floating')
      }
    }
    for (const popup of entry.childPopups.keys()) {
      if (!popup.isDestroyed()) {
        popup.setAlwaysOnTop(alwaysOnTop, 'floating')
      }
    }
  }

  private trackEntryPopup(entry: CompanionWindowEntry, popup: BrowserWindow): void {
    if (popup.isDestroyed()) return
    if (entry.win.isDestroyed()) {
      popup.close()
      return
    }
    entry.childPopups.set(popup, {
      wasVisibleBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
    })
    if (entry.win.isAlwaysOnTop()) {
      popup.setAlwaysOnTop(true, 'floating')
    }
    popup.once('closed', () => {
      entry.childPopups.delete(popup)
    })
  }

  private closeEntryPopups(entry: CompanionWindowEntry): void {
    for (const popup of Array.from(entry.childPopups.keys())) {
      if (!popup.isDestroyed()) {
        popup.close()
      }
    }
    entry.childPopups.clear()
  }

  private getEntryClipScreenBounds(entry: CompanionWindowEntry): Rectangle | null {
    if (entry.win.isDestroyed() || entry.win.isMinimized() || !entry.win.isVisible()) {
      return null
    }
    const contentBounds = entry.win.getContentBounds()
    const clip = entry.gameClipView.getBounds() ?? entry.lastClipBounds
    if (!clip || clip.width <= 0 || clip.height <= 0) {
      return null
    }
    return {
      x: contentBounds.x + clip.x,
      y: contentBounds.y + clip.y,
      width: clip.width,
      height: clip.height,
    }
  }

  private shouldHideEntryForFocusLoss(entry: CompanionWindowEntry): boolean {
    if (this.overlayPersistentWhenUnfocused) return false
    return !entry.win.isFocused()
  }

  private shouldShowEntryOverlay(entry: CompanionWindowEntry): boolean {
    if (
      entry.win.isDestroyed() ||
      entry.win.isMinimized() ||
      !entry.win.isVisible() ||
      this.shouldHideEntryForFocusLoss(entry)
    ) {
      return false
    }
    if (!entry.metrics.hasGameColumn || entry.metrics.hasModalOverlay) {
      return false
    }
    return this.getEntryClipScreenBounds(entry) !== null
  }

  private shouldShowEntryFloatingBallOverlay(entry: CompanionWindowEntry): boolean {
    if (
      entry.win.isDestroyed() ||
      entry.win.isMinimized() ||
      !entry.win.isVisible() ||
      this.shouldHideEntryForFocusLoss(entry)
    ) {
      return false
    }
    return this.getEntryClipScreenBounds(entry) !== null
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

  private registerOverlayManagers(entry: CompanionWindowEntry): void {
    this.bookmarkManager?.registerRuntime(entry.runtimeKey, entry.bookmarkOverlay, {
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

    this.floatingBallManager?.registerRuntime(entry.runtimeKey, entry.floatingBallOverlay, {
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
    })

    this.gestureManager?.registerRuntime(entry.runtimeKey, entry.gestureOverlay, {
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
    wc.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) {
        return { action: 'deny' }
      }
      try {
        const parsed = new URL(url)
        if (isGBFGameApiHost(parsed.hostname)) {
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
      childWin.webContents.setBackgroundThrottling(!(this.getKeepRunningInBackground?.() ?? true))
      this.trackEntryPopup(entry, childWin)
      this.configureWindowOpenHandler(childWin.webContents, entry)
    })
  }

  private attachWebContentsListeners(entry: CompanionWindowEntry): void {
    const wc = entry.gameView.webContents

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
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      this.bookmarkManager?.setGameInputFocused(false, entry.runtimeKey)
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
      if (errorCode === -3) return
      entry.reloadGuard.onLoadFailed()
    })

    wc.on('before-input-event', (event, input) => {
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
      if (this.bookmarkManager?.handleBeforeInputEvent(input, 'game', entry.runtimeKey)) {
        event.preventDefault()
        return
      }
      if (
        isWindowsF5ReloadShortcut(input, process.platform) &&
        !this.bookmarkManager?.hasNonReloadBookmarkForKey('F5')
      ) {
        event.preventDefault()
        this.reloadEntry(entry)
        return
      }
      if (input.type !== 'keyDown') return
      if (!(input.control || input.meta) || input.alt) return
      if (input.key === '=' || input.key === '+') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, entry.zoomFactor + 0.1)
      } else if (input.key === '-' || input.key === '_') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, entry.zoomFactor - 0.1)
      } else if (input.key === '0') {
        event.preventDefault()
        this.setEntryZoomFactor(entry, DEFAULT_GAME_ZOOM_FACTOR)
      }
    })
    wc.on('before-mouse-event', (event, mouse) => {
      if (this.bookmarkManager?.handleBeforeMouseEvent(mouse, 'game', entry.runtimeKey)) {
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

  private menuModel(entry: CompanionWindowEntry): CompanionMenuModel {
    const wc = entry.gameView.webContents
    const currentUrl = this.getEntryCurrentUrl(entry)
    const quickSites = this.getAddressBarQuickSites?.() ?? []
    return {
      entry,
      t: (key, params) => this.t(key, params),
      language: this.getLanguage(),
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
      canOpenExternalLink: (url) => isAllowedPopupUrl(url),
      onFocusAddressBar: () => this.focusEntryAddressBar(entry),
      onCopy: (text) => clipboard.writeText(text),
      onInspect: (x, y) => {
        const target = entry.gameView.webContents
        if (!target.isDestroyed()) target.inspectElement(x, y)
      },
      onClose: () => {
        if (!entry.win.isDestroyed()) entry.win.close()
      },
      onBack: () => this.goBackEntry(entry),
      onForward: () => this.goForwardEntry(entry),
      onReload: () => this.reloadEntry(entry),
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
      ensureQuickSiteFavicons: this.ensureQuickSiteFavicons,
      setZoomFactor: (rawZoom) => this.setEntryZoomFactor(entry, rawZoom),
      setDockSide: (side) => this.dockManager.setWindowDockSide(entry.windowKey, side),
      toggleMobageBar: () => this.toggleEntryMobageBar(entry),
      toggleGbfSubmenu: () => this.toggleEntryGbfSubmenu(entry),
      toggleMute: () => this.toggleEntryMute(entry),
    }
  }

  private applyWindowMenu(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed() || process.platform === 'darwin') return
    const menu = Menu.buildFromTemplate(buildWindowMenuTemplate(this.menuModel(entry)))
    entry.win.setMenu(menu)
    entry.win.setMenuBarVisibility(false)
  }

  private buildEntryTitlebarState(entry: CompanionWindowEntry): CompanionTitlebarState {
    const currentUrl = this.getEntryCurrentUrl(entry)
    const quickSites = this.getAddressBarQuickSites?.() ?? []
    const title = this.buildEntryTitlebarTitle(currentUrl, entry.pageTitle)
    return buildCompanionTitlebarState({
      win: entry.win,
      isMuted: entry.isMuted,
      mobageBarVisible: entry.mobageBarVisible,
      gbfSubmenuVisible: entry.gbfSubmenuVisible,
      platform: process.platform,
      theme: this.getTheme() === 'dark' ? 'dark' : 'light',
      language: this.getLanguage(),
      title,
      titleTooltip: this.buildEntryTitleTooltip(currentUrl, title),
      pageFaviconDataUrl: isExternalBrowsingUrl(currentUrl) ? entry.pageFaviconDataUrl : null,
      profileColor: this.profile.color || '#38bdf8',
      currentUrl,
      mobileViewportMode: isMobileGameEntry(this.getDefaultGameEntry()),
      addressBarVisible: Boolean(this.getAddressBarVisible?.()),
      addressBarSearchEngine:
        this.getAddressBarSearchEngine?.() ?? DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
      isCurrentUrlQuickSite: Boolean(findQuickSiteByUrl(quickSites, currentUrl)),
      gameEntry: this.getDefaultGameEntry(),
    })
  }

  private pushEntryTitlebarState(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    const wc = entry.win.webContents
    if (!wc || wc.isDestroyed()) return
    wc.send(IPC_CHANNELS.COMPANION_TITLEBAR_STATE, this.buildEntryTitlebarState(entry))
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
    return entry ? this.buildEntryTitlebarState(entry) : null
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
      reload: () => this.reloadEntry(entry),
      toggleMute: () => this.toggleEntryMute(entry),
      toggleAlwaysOnTop: () => this.toggleEntryAlwaysOnTop(entry),
      popupMenu: (anchorX) => this.popupEntryToolbarMenu(entry, anchorX),
      popupQuickSites: (anchorX) => this.popupEntryQuickSitesMenu(entry, anchorX),
      toggleQuickSite: () => this.toggleEntryQuickSite(entry),
      navigate: (url) => this.navigateEntry(entry, url),
      focusGame: () => this.focusEntryGameView(entry),
      minimize: () => {
        if (!entry.win.isDestroyed()) entry.win.minimize()
      },
      toggleMaximize: () => this.toggleMaximizeEntry(entry),
      close: () => {
        if (!entry.win.isDestroyed()) entry.win.close()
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
      popupOptions.y = COMPANION_TITLE_BAR_HEIGHT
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
      popupOptions.y = COMPANION_TITLE_BAR_HEIGHT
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
    this.applyWindowMenu(entry)
    this.pushEntryTitlebarState(entry)
  }

  private setEntryZoomFactor(entry: CompanionWindowEntry, rawZoom: number): void {
    entry.externalExpandRestoreSnapshot = null
    const nextZoom = clampGameZoomFactor(rawZoom)
    entry.zoomFactor = nextZoom
    const wc = entry.gameView.webContents
    if (!wc.isDestroyed()) {
      wc.setZoomFactor(nextZoom)
    }
    this.syncWindowFitWidth(entry)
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
    } finally {
      entry.isProgrammaticResize = false
      entry.programmaticResizeUntil = Date.now() + 80
    }
    // Width-only programmatic adjustment: never feed raw `getBounds().height` back into
    // `desiredSize.height`, avoiding fractional-DPI height creep on future dock syncs.
    this.dockManager.syncWindowSize(entry.windowKey, {
      width: target.width,
    })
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

    if (!entry.win.isMaximized() && !entry.win.isFullScreen() && !this.isEntrySnapped(entry)) {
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

  private updateEntryViewBounds(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed()) return
    const wc = entry.gameView.webContents
    if (wc.isDestroyed()) return

    const [contentWidth, contentHeight] = entry.win.getContentSize()
    const mobileViewportMode = isMobileGameEntry(this.getDefaultGameEntry())
    const layout = computeGameViewportLayout({
      contentWidth,
      contentHeight,
      topBarHeight: COMPANION_TITLE_BAR_HEIGHT,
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

    if (clipChanged) {
      entry.gameClipView.setBounds(layout.clipBounds)
    }
    if (gameChanged) {
      entry.gameView.setBounds(layout.gameBounds)
    } else if (clipSizeChanged && process.platform !== 'darwin') {
      entry.gameView.setBounds({ ...layout.gameBounds, x: layout.gameBounds.x - 1 })
      entry.gameView.setBounds(layout.gameBounds)
    }

    entry.lastClipBounds = { ...layout.clipBounds }
    entry.lastGameBounds = { ...layout.gameBounds }
    entry.macClipper.sync(entry.win, layout.clipBounds, true)
    if (clipChanged && entry.disposeTrackpadSwipe) {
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
    entry.winSnapCtrl.syncRect(entry.win, {
      contentWidth,
      topBarHeight: COMPANION_TITLE_BAR_HEIGHT,
      isFullScreen: entry.win.isFullScreen(),
    })
    this.bookmarkManager?.syncOverlay(entry.runtimeKey)
    this.floatingBallManager?.syncOverlay(entry.runtimeKey)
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
        !entry.win.isDestroyed() &&
        !entry.gameView.webContents.isDestroyed() &&
        entry.gameView.webContents === wc,
    )
  }

  hasGameWebContents(wc: WebContents): boolean {
    return this.isAliveGameWebContents(wc)
  }

  ownsWebContents(wc: WebContents): boolean {
    if (this.isAliveGameWebContents(wc)) return true
    if (this.resolveEntryByWindowWebContents(wc) !== null) return true
    for (const entry of this.windows.values()) {
      if (
        !entry.win.isDestroyed() &&
        (entry.bookmarkOverlay.ownsWebContents(wc) || entry.floatingBallOverlay.ownsWebContents(wc))
      ) {
        return true
      }
    }
    return false
  }

  /** Bookmark overlay senders owned by any companion window. */
  ownsBookmarkOverlayWebContents(wc: WebContents): boolean {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.bookmarkOverlay.ownsWebContents(wc)) {
        return true
      }
    }
    return false
  }

  /** Floating-ball overlay senders owned by any companion window. */
  ownsFloatingBallOverlayWebContents(wc: WebContents): boolean {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.floatingBallOverlay.ownsWebContents(wc)) {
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
        entry.bookmarkOverlay.ownsWebContents(wc) ||
        entry.floatingBallOverlay.ownsWebContents(wc)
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
      else if (cmd === 'focusAddressBar') this.focusEntryAddressBar(entry)
      else if (cmd === 'toggleAlwaysOnTop') this.toggleEntryAlwaysOnTop(entry)
      else if (cmd === 'zoomIn') this.setEntryZoomFactor(entry, entry.zoomFactor + 0.1)
      else if (cmd === 'zoomOut') this.setEntryZoomFactor(entry, entry.zoomFactor - 0.1)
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

  setKeepRunningInBackground(enabled: boolean): void {
    const allowThrottling = !enabled
    for (const entry of this.windows.values()) {
      if (!entry.gameView.webContents.isDestroyed()) {
        entry.gameView.webContents.setBackgroundThrottling(allowThrottling)
      }
      for (const popup of entry.childPopups.keys()) {
        if (!popup.isDestroyed() && !popup.webContents.isDestroyed()) {
          popup.webContents.setBackgroundThrottling(allowThrottling)
        }
      }
    }
  }

  hideForBossKey(muteOnHide = true): void {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      this.gestureManager?.cancelActiveGesture(entry.runtimeKey)
      cancelModifierGesture(entry.runtimeKey)
      entry.bookmarkOverlay.hideImmediate()
      entry.floatingBallOverlay.hideImmediate()
      for (const [popup, state] of Array.from(entry.childPopups.entries())) {
        if (popup.isDestroyed()) {
          entry.childPopups.delete(popup)
          continue
        }
        state.wasVisibleBeforeBossKey = popup.isVisible()
        const pWc = popup.webContents
        state.wasMutedBeforeBossKey = !pWc.isDestroyed() ? pWc.isAudioMuted() : false
        if (muteOnHide && !pWc.isDestroyed()) {
          pWc.setAudioMuted(true)
        }
        if (state.wasVisibleBeforeBossKey) {
          popup.hide()
        }
      }
      entry.wasVisibleBeforeBossKey = entry.win.isVisible()
      const wc = entry.gameView.webContents
      entry.wasMutedBeforeBossKey = !wc.isDestroyed() ? wc.isAudioMuted() : entry.isMuted
      if (muteOnHide && !wc.isDestroyed()) {
        wc.setAudioMuted(true)
        entry.isMuted = true
        this.pushEntryTitlebarState(entry)
      }
      if (entry.wasVisibleBeforeBossKey) {
        entry.win.hide()
      }
    }
  }

  restoreFromBossKey(): void {
    for (const entry of this.windows.values()) {
      if (entry.win.isDestroyed()) continue
      const wc = entry.gameView.webContents
      if (!wc.isDestroyed()) {
        wc.setAudioMuted(entry.wasMutedBeforeBossKey)
      }
      entry.isMuted = entry.wasMutedBeforeBossKey
      this.pushEntryTitlebarState(entry)
      if (entry.wasVisibleBeforeBossKey) {
        entry.win.showInactive()
        this.syncEntryChildAlwaysOnTop(entry, entry.win.isAlwaysOnTop())
      }
      entry.wasVisibleBeforeBossKey = false
      const entryOnTop = entry.win.isAlwaysOnTop()
      for (const [popup, state] of Array.from(entry.childPopups.entries())) {
        if (popup.isDestroyed()) {
          entry.childPopups.delete(popup)
          continue
        }
        const pWc = popup.webContents
        if (!pWc.isDestroyed()) {
          pWc.setAudioMuted(state.wasMutedBeforeBossKey)
        }
        if (state.wasVisibleBeforeBossKey) {
          popup.showInactive()
          if (entryOnTop) {
            popup.setAlwaysOnTop(true, 'floating')
          }
        }
        state.wasVisibleBeforeBossKey = false
      }
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    }
    this.dockManager.syncAllDockedWindows()
  }

  closeAll(): void {
    for (const entry of Array.from(this.windows.values())) {
      this.clearEntryTitleSyncTimer(entry)
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
      entry.macClipper.reset(entry.win)
      entry.winSnapCtrl.detach(entry.win)
      entry.reloadGuard.reset()
      void entry.mobileTouchEmulationCtrl.release(entry.gameView.webContents)
      this.destroyEntryGameView(entry)
      this.closeEntryPopups(entry)
      this.gestureManager?.unregisterRuntime(entry.runtimeKey)
      this.bookmarkManager?.unregisterRuntime(entry.runtimeKey)
      this.floatingBallManager?.unregisterRuntime(entry.runtimeKey)
      entry.bookmarkOverlay.dispose()
      entry.floatingBallOverlay.dispose()
      entry.gestureOverlay.dispose()
      this.dockManager.unregisterWindow(entry.windowKey)
      if (!entry.win.isDestroyed()) {
        entry.win.close()
      }
    }
    this.windows.clear()
    this.wcToKey.clear()
    this.winWcToKey.clear()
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
