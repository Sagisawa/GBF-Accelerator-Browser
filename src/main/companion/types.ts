import type { BaseWindow, BrowserWindow, NativeImage, Rectangle, View, WebContentsView } from 'electron'
import type {
  AppLanguage,
  AppTheme,
  GameEntryId,
  GamePageMetrics,
  ProfileInfo,
  AddressBarSearchEngine,
  CompanionStartPageConfig,
  QuickSiteItem,
  WindowDockSide,
} from '@shared/types'
import type { BookmarkManager } from '../bookmarkManager'
import type { DiagnosticsSink } from '../diagnostics'
import type { FloatingBallManager } from '../floatingBallManager'
import { MacViewClipper } from '../macClipHelper'
import { MobileScrollbarCssController } from '../mobileScrollbarCss'
import { MobileTouchEmulationController } from '../mobileTouchEmulation'
import { BookmarkOverlay } from '../bookmarkOverlay'
import { FloatingBallOverlay } from '../floatingBallOverlay'
import { GestureOverlay } from '../gestureOverlay'
import { ReloadMetricsGuard } from '../gameViewport'
import type { TrackpadSwipeConfig } from '../macTrackpadSwipeBack'
import { WinSnapMaximizeController } from '../winSnapHelper'
import { type GestureManager } from '../gestureManager'
import type { WindowDockManager } from '../windowDockManager'

export const COMPANION_TITLE_BAR_HEIGHT = 34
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
  getKeepRunningInBackground?: () => boolean
  getOverlayPersistentWhenUnfocused?: () => boolean
  getTrackpadSwipeConfig?: () => TrackpadSwipeConfig
  onNavigateMainWindow?: (url: string) => void
  onOpenBookmarkManager?: (editIndex?: number) => void
  onOpenFloatingBallSettings?: () => void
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

