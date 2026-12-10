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
  type Rectangle,
  type WebContents,
} from 'electron'
import { findQuickSiteByUrl } from '@shared/addressBar'
import {
  clampGameZoomFactor,
  DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_PROFILE_NAME,
  getGameEntryOrigin,
  getGameEntryUrl,
  isMobileGameEntry,
  resolveCompanionStartPageUrl,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppTheme,
  type CompanionStartPageConfig,
  type CompanionTitlebarActionPayload,
  type CompanionTitlebarState,
  type GameEntryId,
  type GamePageMetrics,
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
  ReloadMetricsGuard,
  sanitizeGamePageMetrics,
  WINDOW_FIT_WIDTH_TOLERANCE_PX,
} from './gameViewport'
import {
  isAllowedPopupUrl,
  isExternalBrowsingUrl,
  isGBFGameApiHost,
  shouldResetGameMetricsForUrl,
} from './gbfDomains'
import type { GestureManager } from './gestureManager'
import { GestureOverlay } from './gestureOverlay'
import { MacViewClipper } from './macClipHelper'
import {
  cancelModifierGesture,
  registerModifierGestureTarget,
  setModifierGestureInputFocused,
} from './macModifierGesture'
import { buildQuickSitesMenuItems } from './quickSitesMenu'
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
  navigateHistoryBack,
  navigateHistoryForward,
} from './window/historyNavigation'
import { getWindowFrameInsets, type WindowDockManager } from './windowDockManager'

export const COMPANION_TITLE_BAR_HEIGHT = 34
const DEFAULT_COMPANION_HASH = '#quest/assist'
const DEFAULT_COMPANION_WIDTH = 360
const DEFAULT_COMPANION_HEIGHT = 780
const MIN_COMPANION_WIDTH = 320
const MIN_COMPANION_HEIGHT = 480
const WORK_AREA_OVERFLOW_TOLERANCE_PX = 8
const ZOOM_PRESETS = [0.75, 0.9, 1.0, 1.1, 1.25, 1.5] as const

export interface CompanionWindowManagerOptions {
  profile: ProfileInfo
  partition: string
  preloadDir: string
  rendererDir: string
  dockManager: WindowDockManager
  bookmarkManager?: BookmarkManager
  floatingBallManager?: FloatingBallManager
  gestureManager?: GestureManager
  getLanguage?: () => AppLanguage
  getTheme?: () => AppTheme
  getDefaultGameEntry?: () => GameEntryId
  getAnchorWindow?: () => BaseWindow | null
  getDefaultZoomFactor?: () => number
  getDefaultAlwaysOnTop?: () => boolean
  getDefaultMobageBarVisible?: () => boolean
  getDefaultGbfSubmenuVisible?: () => boolean
  getDefaultGreeTouchEmulation?: () => boolean
  getCompanionStartPage?: () => CompanionStartPageConfig
  getAddressBarVisible?: () => boolean
  getAddressBarSearchEngine?: () => AddressBarSearchEngine
  getAddressBarQuickSites?: () => QuickSiteItem[]
  toggleAddressBarQuickSite?: (input: { url: string; title?: string }) => { added: boolean }
  applyAddressBarQuickSitePresets?: () => void
  onOpenQuickSitesSettings?: () => void
  getKeepRunningInBackground?: () => boolean
  getOverlayPersistentWhenUnfocused?: () => boolean
  getTrackpadSwipeConfig?: () => TrackpadSwipeConfig
  onNavigateMainWindow?: (url: string) => void
  onOpenBookmarkManager?: (editIndex?: number) => void
  onOpenFloatingBallSettings?: () => void
  onOpenTarouWindowPanel?: () => void
  diagnosticsSink?: DiagnosticsSink
}

export interface OpenCompanionWindowOptions {
  url?: string
  dockSide?: WindowDockSide
  zoomFactor?: number
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
}

export interface CompanionWindowSummary {
  id: number
  windowKey: string
  url: string
  dockSide: WindowDockSide
  zoomFactor: number
  isMuted: boolean
}

interface CompanionWindowEntry {
  windowKey: string
  runtimeKey: string
  win: BrowserWindow
  gameClipView: View
  gameView: WebContentsView
  leftMaskView: View | null
  rightMaskView: View | null
  macClipper: MacViewClipper
  bookmarkOverlay: BookmarkOverlay
  floatingBallOverlay: FloatingBallOverlay
  gestureOverlay: GestureOverlay
  winSnapCtrl: WinSnapMaximizeController
  reloadGuard: ReloadMetricsGuard
  mobileScrollbarCssCtrl: MobileScrollbarCssController
  mobileTouchEmulationCtrl: MobileTouchEmulationController
  metrics: GamePageMetrics
  stableGbfGameWidth: number
  lastClipBounds: Rectangle | null
  lastGameBounds: Rectangle | null
  dockSide: WindowDockSide
  zoomFactor: number
  isMuted: boolean
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  currentUrl: string
  isProgrammaticResize: boolean
  disposeTrackpadSwipe: (() => void) | null
  disposeModifierGesture: (() => void) | null
  childPopups: Map<BrowserWindow, { wasVisibleBeforeBossKey: boolean; wasMutedBeforeBossKey: boolean }>
  wasVisibleBeforeBossKey: boolean
  wasMutedBeforeBossKey: boolean
  externalExpandRestoreSnapshot: {
    preExpandBounds: Rectangle
    expandedBounds: Rectangle
  } | null
}

function normalizeCompanionUrl(
  rawUrl?: string,
  fallbackEntry: GameEntryId = DEFAULT_GAME_ENTRY,
): string {
  if (typeof rawUrl === 'string') {
    const trimmed = rawUrl.trim()
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      return trimmed
    }
  }
  return getGameEntryUrl(fallbackEntry, DEFAULT_COMPANION_HASH)
}

export function resolveCompanionEntryReloadAction(
  currentUrl: string,
  targetEntry: GameEntryId,
): { kind: 'reload' } | { kind: 'navigate'; url: string } | { kind: 'none' } {
  if (!currentUrl) return { kind: 'none' }
  try {
    const parsed = new URL(currentUrl)
    if (!isGBFGameApiHost(parsed.hostname)) {
      return { kind: 'none' }
    }
    const targetOrigin = getGameEntryOrigin(targetEntry)
    if (parsed.origin === targetOrigin) {
      return { kind: 'reload' }
    }
    return {
      kind: 'navigate',
      url: `${targetOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`,
    }
  } catch {
    return { kind: 'none' }
  }
}

function boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function boundsDiffer(a: Rectangle, b: Rectangle, tolerancePx = 4): boolean {
  return (
    Math.abs(a.x - b.x) > tolerancePx ||
    Math.abs(a.y - b.y) > tolerancePx ||
    Math.abs(a.width - b.width) > tolerancePx ||
    Math.abs(a.height - b.height) > tolerancePx
  )
}

function sizeDiffers(a: Rectangle, b: Rectangle, tolerancePx = 4): boolean {
  return Math.abs(a.width - b.width) > tolerancePx || Math.abs(a.height - b.height) > tolerancePx
}

function clampCompanionRestoreBounds(
  target: Rectangle,
  workArea: Rectangle,
  frameExtraW: number,
): { x: number; y: number; width: number } {
  const insetX = Math.ceil(Math.max(0, frameExtraW) / 2)
  const maxOuterWidth = workArea.width + frameExtraW
  const minOuterWidth = Math.min(maxOuterWidth, MIN_COMPANION_WIDTH)
  const width = Math.min(maxOuterWidth, Math.max(minOuterWidth, Math.round(target.width)))

  const rawX = Math.round(target.x)
  const minVisibleX = Math.min(80, width)
  const horizontallyReachable =
    rawX + width >= workArea.x + minVisibleX && rawX <= workArea.x + workArea.width - minVisibleX
  const minX = workArea.x - insetX
  const maxX = workArea.x + Math.max(-insetX, workArea.width - width + insetX)
  const x = horizontallyReachable ? rawX : Math.min(maxX, Math.max(minX, rawX))

  const rawY = Math.round(target.y)
  const minVisibleTop = Math.min(40, Math.max(1, workArea.height))
  const verticallyReachable =
    rawY >= workArea.y - 8 && rawY <= workArea.y + workArea.height - minVisibleTop
  const clampedHeight = Math.min(workArea.height, Math.max(1, Math.round(target.height)))
  const maxY = workArea.y + Math.max(0, workArea.height - clampedHeight)
  const y = verticallyReachable ? rawY : Math.min(maxY, Math.max(workArea.y, rawY))
  return { x, y, width }
}

function getCompanionBgForTheme(theme: AppTheme): string {
  return theme === 'light' ? '#eef2f7' : '#0a101c'
}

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
  private readonly getKeepRunningInBackground?: () => boolean
  private readonly getTrackpadSwipeConfig?: () => TrackpadSwipeConfig
  private readonly diagnosticsSink?: DiagnosticsSink
  private overlayPersistentWhenUnfocused = true
  private readonly onNavigateMainWindow?: (url: string) => void
  private readonly onOpenBookmarkManager?: (editIndex?: number) => void
  private readonly onOpenFloatingBallSettings?: () => void
  private readonly onOpenTarouWindowPanel?: () => void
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
    this.getKeepRunningInBackground = options.getKeepRunningInBackground
    this.getTrackpadSwipeConfig = options.getTrackpadSwipeConfig
    this.overlayPersistentWhenUnfocused =
      options.getOverlayPersistentWhenUnfocused?.() ?? true
    this.onNavigateMainWindow = options.onNavigateMainWindow
    this.onOpenBookmarkManager = options.onOpenBookmarkManager
    this.onOpenFloatingBallSettings = options.onOpenFloatingBallSettings
    this.diagnosticsSink = options.diagnosticsSink
    this.onOpenTarouWindowPanel = options.onOpenTarouWindowPanel
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  private buildWindowTitle(): string {
    const profileLabel =
      this.profile.isDefault && this.profile.name === DEFAULT_PROFILE_NAME
        ? this.t('menus.companionWindow.defaultAccount')
        : this.profile.name
    return this.t('menus.companionWindow.title', { name: profileLabel })
  }

  private buildTitlebarTitle(): string {
    return this.buildWindowTitle().replace(/^GBF\s+/i, '')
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
    const title = this.buildWindowTitle()
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        entry.win.setTitle(title)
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
      title: this.buildWindowTitle(),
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
      isProgrammaticResize: false,
      disposeTrackpadSwipe: null,
      disposeModifierGesture: null,
      childPopups: new Map(),
      wasVisibleBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
      externalExpandRestoreSnapshot: null,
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
        !this.dockManager.isSyncingBounds() &&
        entry.externalExpandRestoreSnapshot &&
        sizeDiffers(entry.win.getBounds(), entry.externalExpandRestoreSnapshot.expandedBounds, 4)
      ) {
        entry.externalExpandRestoreSnapshot = null
      }
      this.updateEntryViewBounds(entry)
    })
    win.on('maximize', () => {
      entry.externalExpandRestoreSnapshot = null
      this.updateEntryViewBounds(entry)
      this.pushEntryTitlebarState(entry)
    })
    win.on('unmaximize', () => {
      this.syncWindowFitWidth(entry, { allowShrink: false })
      this.pushEntryTitlebarState(entry)
    })
    win.on('enter-full-screen', () => {
      entry.externalExpandRestoreSnapshot = null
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
    win.on('move', () => {
      if (
        !entry.isProgrammaticResize &&
        !this.dockManager.isSyncingBounds() &&
        entry.dockSide === 'none' &&
        entry.externalExpandRestoreSnapshot &&
        boundsDiffer(entry.win.getBounds(), entry.externalExpandRestoreSnapshot.expandedBounds, 4)
      ) {
        entry.externalExpandRestoreSnapshot = null
      }
      this.bookmarkManager?.syncOverlay(entry.runtimeKey)
      this.floatingBallManager?.syncOverlay(entry.runtimeKey)
    })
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
        this.onOpenTarouWindowPanel?.()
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

    wc.on('did-navigate', (_e, url) => {
      entry.currentUrl = url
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
        const template: MenuItemConstructorOptions[] = []

        if (params.linkURL) {
          const linkUrl = params.linkURL
          template.push(
            {
              label: this.t('menus.companionWindow.openLinkInMain'),
              enabled: isAllowedPopupUrl(linkUrl) && Boolean(this.onNavigateMainWindow),
              click: () => this.onNavigateMainWindow?.(linkUrl),
            },
            {
              label: this.t('menus.companionWindow.copyLinkUrl'),
              click: () => clipboard.writeText(linkUrl),
            },
            { type: 'separator' },
          )
        }

        template.push(
          {
            label: this.t('menus.companionWindow.back'),
            enabled: canNavigateHistoryBack(wc),
            click: () => this.goBackEntry(entry),
          },
          {
            label: this.t('menus.companionWindow.forward'),
            enabled: canNavigateHistoryForward(wc),
            click: () => this.goForwardEntry(entry),
          },
          { label: this.t('menus.companionWindow.reload'), click: () => this.reloadEntry(entry) },
          {
            label: entry.isMuted
              ? this.t('menus.companionWindow.unmute')
              : this.t('menus.companionWindow.mute'),
            type: 'checkbox',
            checked: entry.isMuted,
            click: () => this.toggleEntryMute(entry),
          },
          { type: 'separator' },
          {
            label: this.t('menus.companionWindow.zoomLabel', {
              percent: Math.round(entry.zoomFactor * 100),
            }),
            submenu: this.buildZoomMenuItems(entry),
          },
          {
            label: this.t('menus.companionWindow.dock'),
            submenu: this.buildDockMenuItems(entry),
          },
          ...(!isMobileGameEntry(this.getDefaultGameEntry())
            ? [
                {
                  label: this.t('menus.companionWindow.pageBars'),
                  submenu: this.buildPageBarsMenuItems(entry),
                },
              ]
            : []),
          { type: 'separator' },
        )

        if (this.onNavigateMainWindow) {
          template.push({
            label: this.t('menus.companionWindow.openCurrentInMain'),
            click: () => {
              const url = this.getEntryCurrentUrl(entry)
              if (url) this.onNavigateMainWindow?.(url)
            },
          })
        }

        if (params.selectionText) {
          template.push({
            role: 'copy',
            label: this.t('menus.companionWindow.copy'),
            enabled: params.editFlags.canCopy,
          })
        }
        template.push(
          {
            label: this.t('menus.companionWindow.copyCurrentUrl'),
            click: () => clipboard.writeText(this.getEntryCurrentUrl(entry)),
          },
          {
            label: this.t('menus.companionWindow.inspect'),
            click: () => wc.inspectElement(params.x, params.y),
          },
        )

        Menu.buildFromTemplate(template).popup({ window: entry.win })
      }

      if (this.gestureManager?.deferContextMenuIfTracking(showMenu, entry.runtimeKey)) return
      if (this.gestureManager?.shouldSuppressContextMenu(entry.runtimeKey)) return
      showMenu()
    })
  }

  private applyWindowMenu(entry: CompanionWindowEntry): void {
    if (entry.win.isDestroyed() || process.platform === 'darwin') return
    const template: MenuItemConstructorOptions[] = [
      {
        label: this.t('menus.companionWindow.nav'),
        submenu: [
          {
            label: this.t('menus.companionWindow.back'),
            click: () => this.goBackEntry(entry),
          },
          {
            label: this.t('menus.companionWindow.reload'),
            click: () => this.reloadEntry(entry),
          },
          {
            label: entry.isMuted
              ? this.t('menus.companionWindow.unmute')
              : this.t('menus.companionWindow.mute'),
            click: () => this.toggleEntryMute(entry),
          },
          { type: 'separator' },
          {
            label: this.t('menus.companionWindow.closeCompanion'),
            click: () => {
              if (!entry.win.isDestroyed()) entry.win.close()
            },
          },
        ],
      },
      {
        label: this.t('menus.companionWindow.zoomLabel', {
          percent: Math.round(entry.zoomFactor * 100),
        }),
        submenu: [
          {
            label: this.t('menus.companionWindow.zoomInShort'),
            click: () => this.setEntryZoomFactor(entry, entry.zoomFactor + 0.1),
          },
          {
            label: this.t('menus.companionWindow.zoomOutShort'),
            click: () => this.setEntryZoomFactor(entry, entry.zoomFactor - 0.1),
          },
          {
            label: this.t('menus.companionWindow.resetZoomShort'),
            click: () => this.setEntryZoomFactor(entry, DEFAULT_GAME_ZOOM_FACTOR),
          },
        ],
      },
      {
        label: this.t('menus.companionWindow.dockShort'),
        submenu: [
          {
            label: this.t('menus.companionWindow.dockLeftShort'),
            type: 'radio',
            checked: entry.dockSide === 'left',
            click: () => this.dockManager.setWindowDockSide(entry.windowKey, 'left'),
          },
          {
            label: this.t('menus.companionWindow.dockRightShort'),
            type: 'radio',
            checked: entry.dockSide === 'right',
            click: () => this.dockManager.setWindowDockSide(entry.windowKey, 'right'),
          },
          {
            label: this.t('menus.companionWindow.dockFree'),
            type: 'radio',
            checked: entry.dockSide === 'none',
            click: () => this.dockManager.setWindowDockSide(entry.windowKey, 'none'),
          },
        ],
      },
      ...(!isMobileGameEntry(this.getDefaultGameEntry())
        ? [
            {
              label: this.t('menus.companionWindow.pageBars'),
              submenu: this.buildPageBarsMenuItems(entry),
            },
          ]
        : []),
    ]
    const menu = Menu.buildFromTemplate(template)
    entry.win.setMenu(menu)
    entry.win.setMenuBarVisibility(false)
  }

  private buildZoomMenuItems(entry: CompanionWindowEntry): MenuItemConstructorOptions[] {
    return [
      {
        label: this.t('menus.companionWindow.zoomIn'),
        click: () => this.setEntryZoomFactor(entry, entry.zoomFactor + 0.1),
      },
      {
        label: this.t('menus.companionWindow.zoomOut'),
        click: () => this.setEntryZoomFactor(entry, entry.zoomFactor - 0.1),
      },
      {
        label: this.t('menus.companionWindow.resetZoom'),
        click: () => this.setEntryZoomFactor(entry, DEFAULT_GAME_ZOOM_FACTOR),
      },
      { type: 'separator' },
      ...ZOOM_PRESETS.map((preset) => ({
        label: `${Math.round(preset * 100)}%`,
        type: 'radio' as const,
        checked: Math.abs(entry.zoomFactor - preset) < 0.01,
        click: () => this.setEntryZoomFactor(entry, preset),
      })),
    ]
  }

  private buildDockMenuItems(entry: CompanionWindowEntry): MenuItemConstructorOptions[] {
    return [
      {
        label: this.t('menus.companionWindow.dockLeft'),
        type: 'radio',
        checked: entry.dockSide === 'left',
        click: () => this.dockManager.setWindowDockSide(entry.windowKey, 'left'),
      },
      {
        label: this.t('menus.companionWindow.dockRight'),
        type: 'radio',
        checked: entry.dockSide === 'right',
        click: () => this.dockManager.setWindowDockSide(entry.windowKey, 'right'),
      },
      {
        label: this.t('menus.companionWindow.dockFree'),
        type: 'radio',
        checked: entry.dockSide === 'none',
        click: () => this.dockManager.setWindowDockSide(entry.windowKey, 'none'),
      },
    ]
  }

  private buildPageBarsMenuItems(entry: CompanionWindowEntry): MenuItemConstructorOptions[] {
    return [
      {
        label: this.t('menus.companionWindow.showMobageBar'),
        type: 'checkbox',
        checked: entry.mobageBarVisible,
        click: () => this.toggleEntryMobageBar(entry),
      },
      {
        label: this.t('menus.companionWindow.showGbfSubmenu'),
        type: 'checkbox',
        checked: entry.gbfSubmenuVisible,
        click: () => this.toggleEntryGbfSubmenu(entry),
      },
    ]
  }

  private buildEntryTitlebarState(entry: CompanionWindowEntry): CompanionTitlebarState {
    const mobileViewportMode = isMobileGameEntry(this.getDefaultGameEntry())
    const currentUrl = this.getEntryCurrentUrl(entry)
    const quickSites = this.getAddressBarQuickSites?.() ?? []
    return {
      platform: process.platform,
      theme: this.getTheme() === 'dark' ? 'dark' : 'light',
      language: this.getLanguage(),
      title: this.buildTitlebarTitle(),
      profileColor: this.profile.color || '#38bdf8',
      isMuted: entry.isMuted,
      alwaysOnTop: !entry.win.isDestroyed() && entry.win.isAlwaysOnTop(),
      isMaximized: !entry.win.isDestroyed() && entry.win.isMaximized(),
      isFullScreen: !entry.win.isDestroyed() && entry.win.isFullScreen(),
      hasDesktopPageBarActive:
        !mobileViewportMode && (entry.mobageBarVisible || entry.gbfSubmenuVisible),
      currentUrl,
      gameEntry: this.getDefaultGameEntry(),
      addressBarVisible: Boolean(this.getAddressBarVisible?.()),
      addressBarSearchEngine: this.getAddressBarSearchEngine?.() ?? DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
      isCurrentUrlQuickSite: Boolean(findQuickSiteByUrl(quickSites, currentUrl)),
    }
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
    if (!entry || !payload || typeof payload.action !== 'string') return
    if (payload.action === 'back') {
      this.goBackEntry(entry)
    } else if (payload.action === 'reload') {
      this.reloadEntry(entry)
    } else if (payload.action === 'toggleMute') {
      this.toggleEntryMute(entry)
    } else if (payload.action === 'toggleAlwaysOnTop') {
      this.toggleEntryAlwaysOnTop(entry)
    } else if (payload.action === 'popupMenu') {
      this.popupEntryToolbarMenu(entry, payload.anchorX)
    } else if (payload.action === 'popupQuickSites') {
      this.popupEntryQuickSitesMenu(entry, payload.anchorX)
    } else if (payload.action === 'toggleQuickSite') {
      this.toggleEntryQuickSite(entry)
    } else if (payload.action === 'navigate') {
      if (typeof payload.url === 'string') {
        this.navigateEntry(entry, payload.url)
      }
    } else if (payload.action === 'focusGame') {
      this.focusEntryGameView(entry)
    } else if (payload.action === 'minimize') {
      if (!entry.win.isDestroyed()) {
        entry.win.minimize()
      }
    } else if (payload.action === 'toggleMaximize') {
      this.toggleMaximizeEntry(entry)
    } else if (payload.action === 'close') {
      if (!entry.win.isDestroyed()) {
        entry.win.close()
      }
    }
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
    const wc = entry.gameView.webContents
    const template: MenuItemConstructorOptions[] = [
      {
        label: this.t('menus.companionWindow.back'),
        enabled: !wc.isDestroyed() && canNavigateHistoryBack(wc),
        click: () => this.goBackEntry(entry),
      },
      {
        label: this.t('menus.companionWindow.forward'),
        enabled: !wc.isDestroyed() && canNavigateHistoryForward(wc),
        click: () => this.goForwardEntry(entry),
      },
      { label: this.t('menus.companionWindow.reload'), click: () => this.reloadEntry(entry) },
      {
        label: entry.isMuted
          ? this.t('menus.companionWindow.unmute')
          : this.t('menus.companionWindow.mute'),
        type: 'checkbox',
        checked: entry.isMuted,
        click: () => this.toggleEntryMute(entry),
      },
      {
        label: this.t('menus.toolbar.alwaysOnTop', {
          shortcut: getAlwaysOnTopShortcutLabel(process.platform),
        }),
        type: 'checkbox',
        checked: entry.win.isAlwaysOnTop(),
        click: () => this.toggleEntryAlwaysOnTop(entry),
      },
      { type: 'separator' },
      {
        label: this.t('menus.companionWindow.zoomLabel', {
          percent: Math.round(entry.zoomFactor * 100),
        }),
        submenu: this.buildZoomMenuItems(entry),
      },
      {
        label: this.t('menus.companionWindow.dock'),
        submenu: this.buildDockMenuItems(entry),
      },
      ...(!isMobileGameEntry(this.getDefaultGameEntry())
        ? [
            {
              label: this.t('menus.companionWindow.pageBars'),
              submenu: this.buildPageBarsMenuItems(entry),
            },
          ]
        : []),
      { type: 'separator' },
      ...(this.onNavigateMainWindow
        ? [
            {
              label: this.t('menus.companionWindow.openCurrentInMain'),
              click: () => {
                const url = this.getEntryCurrentUrl(entry)
                if (url) this.onNavigateMainWindow?.(url)
              },
            } satisfies MenuItemConstructorOptions,
          ]
        : []),
      {
        label: this.t('menus.toolbar.goToUrl', {
          shortcut: getAddressBarShortcutLabel(process.platform),
        }),
        click: () => this.focusEntryAddressBar(entry),
      },
      {
        label: this.t('menus.quickSites.menuLabel'),
        submenu: this.buildEntryQuickSitesMenuItems(entry),
      },
      {
        label: this.t('menus.companionWindow.copyCurrentUrl'),
        click: () => clipboard.writeText(this.getEntryCurrentUrl(entry)),
      },
    ]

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
    const sites = this.getAddressBarQuickSites?.() ?? []
    const currentUrl = this.getEntryCurrentUrl(entry)
    const canSave = isExternalBrowsingUrl(currentUrl) && Boolean(this.toggleAddressBarQuickSite)
    return buildQuickSitesMenuItems({
      sites,
      language: this.getLanguage(),
      currentPageToggle: canSave
        ? {
            canSave: true,
            isSaved: Boolean(findQuickSiteByUrl(sites, currentUrl)),
            onToggle: () => this.toggleEntryQuickSite(entry),
          }
        : undefined,
      onOpenSite: (url) => {
        this.navigateEntry(entry, url)
        this.focusEntryGameView(entry)
      },
      onApplyPresets: this.applyAddressBarQuickSitePresets
        ? () => {
            this.applyAddressBarQuickSitePresets?.()
            this.syncAddressBarSettings()
          }
        : undefined,
      onManageQuickSites: this.onOpenQuickSitesSettings
        ? () => {
            this.onOpenQuickSitesSettings?.()
          }
        : undefined,
    })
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
    })
  }

  private applyEntryProgrammaticBounds(
    entry: CompanionWindowEntry,
    target: { x: number; y: number; width: number },
    currentBounds: Rectangle,
    currentContentHeight: number,
  ): Rectangle {
    entry.isProgrammaticResize = true
    let appliedHeight = currentBounds.height
    try {
      entry.win.setBounds({
        x: target.x,
        y: target.y,
        width: target.width,
        height: currentBounds.height,
      })
      const [, afterCH] = entry.win.getContentSize()
      const heightDrift = afterCH - currentContentHeight
      if (heightDrift > 0) {
        const compensatedHeight = Math.max(
          MIN_COMPANION_HEIGHT,
          currentBounds.height - heightDrift,
        )
        if (compensatedHeight < currentBounds.height) {
          appliedHeight = compensatedHeight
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
    }
    this.dockManager.syncWindowSize(entry.windowKey, {
      width: target.width,
      height: appliedHeight,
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

    if (!entry.win.isMaximized() && !entry.win.isFullScreen()) {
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
      this.releaseEntryTrackpadSwipe(entry)
      this.releaseEntryModifierGesture(entry)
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
