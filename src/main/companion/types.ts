import type { BaseWindow, BrowserWindow, NativeImage, Rectangle, View, WebContentsView } from 'electron'
import type { CompanionToolbarPrefs } from '@shared/toolbar'
import type {
  AppLanguage,
  AppTheme,
  CompanionWindowKind,
  GameEntryId,
  GamePageMetrics,
  GreeTouchEmulationMode,
  ProfileInfo,
  AddressBarSearchEngine,
  CompanionStartPageConfig,
  QuickSiteItem,
  TopChromeOrder,
  TopChromeTier,
  WindowDockSide,
} from '@shared/types'
import type { BookmarkManager } from '../bookmarkManager'
import type { BookmarkOverflowMenuWindow } from '../bookmarkOverflowMenuWindow'
import type { BeforeMouseGestureTracker } from '../beforeMouseGestureTracker'
import type { DiagnosticsSink } from '../diagnostics'
import type { FloatingBallManager } from '../floatingBallManager'
import { MacViewClipper } from '../macClipHelper'
import { MobileScrollbarCssController } from '../mobileScrollbarCss'
import { MobileTouchEmulationController } from '../mobileTouchEmulation'
import { MobileFocusEmulationController } from '../mobileFocusEmulation'
import type { MinimizeKeepAliveHost } from '../minimizeKeepAliveHost'
import { GameSurfaceOverlay } from '../gameSurfaceOverlay'
import { TopToastOverlay } from '../topToastOverlay'
import { MacTilingResizeTracker, ReloadMetricsGuard } from '../gameViewport'
import type { TopChromeMotionController } from '../window/topChromeMotionController'
import type { WindowOverlayCoordinator } from '../window/windowOverlayCoordinator'
import type { OsWindowTitleDeduper, WindowTitleSync } from '../window/windowTitleSync'
import type { TrackpadSwipeConfig } from '../macTrackpadSwipeBack'
import { WinSnapMaximizeController } from '../winSnapHelper'
import { type GestureManager } from '../gestureManager'
import type { WindowDockManager } from '../windowDockManager'

export const COMPANION_TITLE_BAR_HEIGHT = 34
export const COMPANION_EXTERNAL_TAB_BAR_HEIGHT = 32
export const COMPANION_EXTERNAL_CHROME_HEIGHT = 66
export const MAX_EXTERNAL_COMPANION_TABS = 12
export const DEFAULT_COMPANION_HASH = '#quest/assist'
export const DEFAULT_COMPANION_WIDTH = 360
export const DEFAULT_COMPANION_HEIGHT = 780
export const MIN_COMPANION_WIDTH = 320
export const MIN_COMPANION_HEIGHT = 480
export const WORK_AREA_OVERFLOW_TOLERANCE_PX = 8
export const ZOOM_PRESETS = [0.75, 0.9, 1.0, 1.1, 1.25, 1.5] as const

export interface CompanionWindowManagerOptions {
  profile: ProfileInfo
  partition: string
  preloadDir: string
  rendererDir: string
  dockManager: WindowDockManager
  bookmarkManager?: BookmarkManager
  bookmarkOverflowMenu?: BookmarkOverflowMenuWindow
  floatingBallManager?: FloatingBallManager
  gestureManager?: GestureManager
  getLanguage?: () => AppLanguage
  getTheme?: () => AppTheme
  getDefaultGameEntry?: () => GameEntryId
  getAnchorWindow?: () => BaseWindow | null
  getDefaultZoomFactor?: () => number
  getDefaultAlwaysOnTop?: () => boolean
  getDefaultWindowOpacity?: () => number
  onResetWindowOpacity?: () => void
  onWindowFocusChanged?: (focused: boolean) => void
  getDefaultMobageBarVisible?: () => boolean
  getDefaultGbfSubmenuVisible?: () => boolean
  /** Initial mute for new 'game' companions when options.isMuted is omitted. External windows always default to unmuted unless isMuted is passed. */
  getDefaultMuted?: () => boolean
  getDefaultGreeTouchEmulation?: () => GreeTouchEmulationMode | boolean
  getDefaultGreeFocusEmulation?: () => boolean
  getDefaultTopChromeTier?: () => TopChromeTier
  getDefaultTopChromeOrder?: () => TopChromeOrder
  getCompanionToolbarPrefs?: () => CompanionToolbarPrefs
  getCompanionStartPage?: () => CompanionStartPageConfig
  getAddressBarVisible?: () => boolean
  getAddressBarSearchEngine?: () => AddressBarSearchEngine
  getAddressBarQuickSites?: () => QuickSiteItem[]
  toggleAddressBarQuickSite?: (input: { url: string; title?: string }) => { added: boolean }
  applyAddressBarQuickSitePresets?: () => void
  onOpenQuickSitesSettings?: () => void
  /** Synchronous, memory-only quick-site icon lookup (never performs I/O). */
  getQuickSiteIcon?: (url: string) => NativeImage | undefined
  /** Background fill for missing quick-site icons; never blocks the menu popup. */
  ensureQuickSiteFavicons?: (sites: readonly QuickSiteItem[]) => void
  /** Passive `page-favicon-updated` sink; only external pages are reported. */
  onPageFaviconUpdated?: (
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ) => void
  /**
   * Synchronous, memory-only page-icon lookup (saved cache + transient LRU). Never performs I/O,
   * so it is safe inside `open()` before the window is shown.
   */
  getFaviconDataUrl?: (url: string) => string | null
  /**
   * Resolves a live `data:image/png;base64,...` icon for an external page, including sites that
   * are not in the saved quick-site list. Also feeds the passive observation pool.
   */
  resolvePageFavicon?: (
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ) => Promise<string | null>
  getKeepRunningInBackground?: () => boolean
  getOverlayPersistentWhenUnfocused?: () => boolean
  getTrackpadSwipeConfig?: () => TrackpadSwipeConfig
  onNavigateMainWindow?: (url: string) => void
  onOpenBookmarkManager?: (target?: number | 'top-bar') => void
  onOpenFloatingBallSettings?: () => void
  /** Passive Mobage-initiated Google sign-in detected on a `'game'` companion view or its auth popup. */
  onMobageGoogleLoginDetected?: (sourceWindow?: BaseWindow) => void
  /** Opens the primary extension quick panel (Tarou preset keeps using the legacy name). */
  onOpenPrimaryQuickPanel?: () => void
  /** @deprecated use onOpenPrimaryQuickPanel */
  onOpenTarouWindowPanel?: () => void
  diagnosticsSink?: DiagnosticsSink
}

export interface OpenCompanionWindowOptions {
  url?: string
  dockSide?: WindowDockSide
  zoomFactor?: number
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
  /** Explicit initial mute override (e.g. duplicating or detaching a tab). Omitted = policy default for game, unmuted for external. */
  isMuted?: boolean
  forceNewWindow?: boolean
}

export interface ExternalCompanionTab {
  id: string
  view: WebContentsView
  currentUrl: string
  pageTitle: string
  pageFaviconDataUrl: string | null
  isLoading: boolean
  isMuted: boolean
  wasMutedBeforeBossKey: boolean
  zoomFactor: number
  titleSync: WindowTitleSync
  disposeTrackpadSwipe: (() => void) | null
  disposeModifierGesture: (() => void) | null
}

export interface CompanionWindowSummary {
  id: number
  windowKey: string
  url: string
  dockSide: WindowDockSide
  zoomFactor: number
  isMuted: boolean
}

export interface CompanionWindowEntry {
  windowKey: string
  runtimeKey: string
  windowKind: CompanionWindowKind
  topBarHeight: number
  topChromeTierOverride: TopChromeTier | null
  topChromeOrderOverride: TopChromeOrder | null
  resolvedTopChromeTier: TopChromeTier
  topChromeMotion: TopChromeMotionController
  lastPushedBookmarksVersion: number
  lastPushedFloatingBallsVersion: number
  win: BrowserWindow
  gameClipView: View
  gameView: WebContentsView
  tabs: ExternalCompanionTab[]
  activeTabId: string | null
  nextTabSeq: number
  focusAddressBarSeq: number
  leftMaskView: View | null
  rightMaskView: View | null
  macClipper: MacViewClipper
  gameSurfaceOverlay: GameSurfaceOverlay
  topToastOverlay: TopToastOverlay
  overlayCoord: WindowOverlayCoordinator
  winSnapCtrl: WinSnapMaximizeController
  reloadGuard: ReloadMetricsGuard
  mobileScrollbarCssCtrl: MobileScrollbarCssController
  mobileTouchEmulationCtrl: MobileTouchEmulationController
  mobileFocusEmulationCtrl: MobileFocusEmulationController | null
  beforeMouseGestureTracker: BeforeMouseGestureTracker
  minimizeKeepAlive: MinimizeKeepAliveHost | null
  metrics: GamePageMetrics
  stableGbfGameWidth: number
  lastClipBounds: Rectangle | null
  lastGameBounds: Rectangle | null
  clipChangedDuringMotion: boolean
  dockSide: WindowDockSide
  zoomFactor: number
  isMuted: boolean
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  currentUrl: string
  /**
   * Sanitized `<title>` of the external document currently shown; empty while loading, after a
   * navigation, or when the document advertises no title (the host label is used instead).
   */
  pageTitle: string
  /** Normalized `data:image/png;base64,...` icon for the current external page, if any. */
  pageFaviconDataUrl: string | null
  /** Deduplicates OS window title writes so identical updates never reach DWM/WM. */
  titleDeduper: OsWindowTitleDeduper
  /** Leading + trailing 120ms title-sync controller. */
  titleSync: WindowTitleSync
  isProgrammaticResize: boolean
  programmaticResizeUntil: number
  macTilingTracker: MacTilingResizeTracker
  disposeTrackpadSwipe: (() => void) | null
  disposeModifierGesture: (() => void) | null
  wasVisibleBeforeBossKey: boolean
  wasMinimizedBeforeBossKey: boolean
  wasMutedBeforeBossKey: boolean
  externalExpandRestoreSnapshot: {
    preExpandBounds: Rectangle
    expandedBounds: Rectangle
  } | null
}

