import path from 'node:path'
import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  Menu,
  screen,
  View,
  WebContentsView,
  type MenuItemConstructorOptions,
  type Rectangle,
  type Session,
  type WebContents,
} from 'electron'
import type {
  ActiveRightTab,
  AppLanguage,
  AppTheme,
  GameEntryId,
  GameLoadError,
  GamePageMetrics,
  LayoutState,
  PersistedWindowBounds,
  ProfileInfo,
} from '@shared/types'
import { redactDiagnosticsText, redactUrlForDiagnostics } from '@shared/diagnostics'
import type { DiagnosticsSink } from './diagnostics'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_HOME_PAGE,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  getGameEntryUrl,
  resolveHomePageUrl,
  sanitizeGameEntry,
  sanitizeHomePage,
  type HomePageConfig,
} from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { translate } from '@shared/i18n'
import type { AppSettingsManager } from './appSettingsManager'
import { applyWindowIconForTheme, resolveAppIconPath, resolveExtensionWindowIconPath } from './appIcon'
import { isPlainJsonObject, readJsonFileWithQuarantine, writeJsonAtomicSync } from './atomicFile'
import type { TarouContextMenuItem } from './extensionHostBridge'
import { GAME_PARTITION } from './gameSession'
import {
  applyWebZoomToMetrics,
  clampWindowBoundsToWorkArea,
  computeDefaultWindowHeight,
  computeDesiredClipWidth,
  computeGameViewportLayout,
  computeGameViewportScale,
  computeWindowFitPlan,
  DEFAULT_GAME_METRICS,
  isWindowSnappedToWorkArea,
  sanitizeGamePageMetrics,
  WINDOW_FIT_WIDTH_TOLERANCE_PX,
} from './gameViewport'
import {
  isAllowedPopupUrl,
  resolveTarouGbfWindowOpenUrl,
  shouldResetGameMetricsForUrl,
} from './gbfDomains'
import { MacViewClipper } from './macClipHelper'
import { RaidNoAnimCssController } from './raidNoAnimCss'
import { attachTarouSidePanelNormalization } from './tarouPanelStyle'

const LEFT_SIDEBAR_WIDTH = 0
const TITLE_BAR_HEIGHT = 34
const SPLITTER_WIDTH = 0
const RIGHT_SPLITTER_INSET = 4
const RIGHT_HEADER_HEIGHT = 44
const MIN_RIGHT_WIDTH = 280
const MAX_RIGHT_WIDTH = 760
/**
 * Chromium reports a transient, inflated content size right after a minimize→restore. Without a
 * guard, `handleWindowResize` derives `rightWidth` from it, clamps to `MAX_RIGHT_WIDTH`, and the
 * 160ms settle timer then resizes + persists the inflated layout.
 */
const RESTORE_TRANSITION_MS = 800
const RESTORE_TRANSITION_GRACE_MS = 300
const RESTORE_BOUNDS_TOLERANCE_PX = 2
/**
 * Caps how many layout syncs one resize storm may trigger. Even with the width tolerance in
 * `computeWindowFitPlan`, a persistent disagreement between the requested and achieved width
 * would keep re-arming the 160ms settle timer forever.
 */
const RESIZE_SYNC_BURST_WINDOW_MS = 2000
const RESIZE_SYNC_BURST_LIMIT = 6
/**
 * How far outside the work area a window may already sit before an automatic width fit is still
 * allowed to move it. Growing a window that the user parked past the screen edge used to shift
 * `x` so the right edge snapped back to the work area, which reads as the window teleporting the
 * moment the drag ends. Inside the tolerance the clamp still keeps an on-screen window visible.
 */
const WORK_AREA_OVERFLOW_TOLERANCE_PX = 8
/**
 * Automatic fits stay off for this long after a window is restored from maximize. The restored
 * geometry (including a Windows Snap width) is what the user just chose; re-fitting it here both
 * resizes and can relocate the window under the cursor.
 */
const AUTO_FIT_SUPPRESS_AFTER_UNMAXIMIZE_MS = 800
/** A single move event this large is a jump, not a drag, so it is always logged. */
const WINDOW_MOVE_JUMP_PX = 48
/** Throttles routine move logging so a drag cannot flood the diagnostics ring buffer. */
const WINDOW_MOVE_LOG_INTERVAL_MS = 400
/** Throttles the "size did not change" resize note. */
const IGNORED_RESIZE_LOG_INTERVAL_MS = 500
/**
 * How long the window has to stay put before a deferred auto-fit may write bounds. Restoring from
 * maximize can start a title-bar drag that lasts well over a second, so a fixed delay is not
 * enough: the fit has to wait for the geometry to go quiet or it resizes the window under the
 * cursor, which is the relocation this guard exists to prevent.
 */
const WINDOW_GEOMETRY_QUIET_MS = 400
/** Short echo suppression window after a programmatic bounds write so async OS echoes are ignored. */
const PROGRAMMATIC_RESIZE_ECHO_MS = 80
const PROGRAMMATIC_RESIZE_ECHO_TOLERANCE_PX = 2
/** Upper bound on deferring the post-unmaximize grow fit so continuous moves cannot starve it forever. */
const POST_RESTORE_FIT_MAX_WAIT_MS = 10_000
const WM_ENTERSIZEMOVE = 0x0231
const WM_EXITSIZEMOVE = 0x0232
const MIN_WINDOW_HEIGHT = 640

interface WindowFitContext {
  plan: ReturnType<typeof computeWindowFitPlan>
  contentW: number
  contentH: number
  frameExtraW: number
  currentBounds: Rectangle
  workArea: Rectangle
}
const MIN_CENTER_WIDTH = 320
const DEFAULT_GAME_COLUMN_ESTIMATE = 480

function getWindowBgForTheme(theme: AppTheme): string {
  return theme === 'light' ? '#eef2f7' : '#0a101c'
}

function getTitleBarOverlayForTheme(theme: AppTheme): Electron.TitleBarOverlayOptions {
  return {
    color: '#00000000',
    symbolColor: theme === 'light' ? '#334155' : '#cbd5e1',
    height: TITLE_BAR_HEIGHT - 1,
  }
}

interface PersistedLayout {
  rightWidth: number
  activeTab: ActiveRightTab
  rightCollapsed: boolean
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
  skipRaidAnimCss?: boolean
  windowBounds?: PersistedWindowBounds
  gameZoomFactor?: number
  alwaysOnTop?: boolean
}

export interface WindowManagerOptions {
  userDataDir?: string
  profileDataDir?: string
  preloadDir: string
  rendererDir: string
  profile?: ProfileInfo
  partition?: string
  gameEntry?: GameEntryId
  appSettingsManager?: AppSettingsManager
  onCompanionOpenRequested?: (url?: string) => void
  onAlwaysOnTopChanged?: (alwaysOnTop: boolean) => void
  diagnosticsSink?: DiagnosticsSink
}

function sanitizePersistedWindowBounds(raw: unknown): PersistedWindowBounds | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.x !== 'number' ||
    !Number.isFinite(obj.x) ||
    typeof obj.y !== 'number' ||
    !Number.isFinite(obj.y) ||
    typeof obj.width !== 'number' ||
    !Number.isFinite(obj.width) ||
    typeof obj.height !== 'number' ||
    !Number.isFinite(obj.height)
  ) {
    return undefined
  }
  if (obj.width < 200 || obj.height < 200) return undefined
  return {
    x: Math.round(obj.x),
    y: Math.round(obj.y),
    width: Math.round(obj.width),
    height: Math.round(obj.height),
    isMaximized: Boolean(obj.isMaximized),
  }
}

export class WindowManager {
  private mainWindow: BaseWindow | null = null
  private shellView: WebContentsView | null = null
  private gameClipView: View | null = null
  private gameView: WebContentsView | null = null
  private tarouSidePanelView: WebContentsView | null = null
  private readonly profileDataDir: string
  private readonly layoutPath: string
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly partition: string
  private readonly raidNoAnimCtrl = new RaidNoAnimCssController(false)
  private readonly macClipper = new MacViewClipper('main-game')
  private readonly macShellHoleClipper = new MacViewClipper('main-shell', { isHole: true })

  private profile: ProfileInfo
  private rightWidth = 400
  private activeTab: ActiveRightTab = 'tarou'
  private rightCollapsed = false
  // Default hidden when no persisted layout exists; restored per profile via loadPersistedLayout
  private mobageBarVisible = false
  private gbfSubmenuVisible = false
  private gameMetrics: GamePageMetrics = { ...DEFAULT_GAME_METRICS }
  private stableGbfGameWidth = 0
  private lastClipBounds: Rectangle | null = null
  private lastGameBounds: Rectangle | null = null
  private lastSidePanelBounds: Rectangle | null = null
  private isProgrammaticResize = false
  private programmaticResizeEcho: { width: number; height: number; expiresAt: number } | null = null
  private programmaticNonSnappedBounds: Rectangle | null = null
  private nonConvergentFit: { targetContentWidth: number; observedContentWidth: number } | null = null
  private isNativeSizeMoveActive = false
  private pendingSettleAfterSizeMove = false
  private resizeSettleTimer: NodeJS.Timeout | null = null
  private boundsSaveTimer: NodeJS.Timeout | null = null
  private lastAppliedMinimumSize: { width: number; height: number } | null = null
  private resizeSyncBurst = 0
  private lastResizeSyncAt = 0
  private lastObservedWindowSize: { width: number; height: number } | null = null
  private autoFitSuppressedUntil = 0
  private unmaximizeFitTimer: NodeJS.Timeout | null = null
  private lastUserGeometryAt = 0
  private lastIgnoredResizeLogAt = 0
  private lastMoveBounds: Rectangle | null = null
  private lastMoveLogAt = 0
  private pendingRestoreBounds: Rectangle | null = null
  private restoreTransition:
    | { bounds: Rectangle; activatedAt: number; deadline: number; sawInflation: boolean }
    | null = null
  private recreateGameViewImmediate: NodeJS.Immediate | null = null
  private isClosing = false
  private isDisposed = false
  private isDragging = false
  private readonly popupWindows = new Map<
    BrowserWindow,
    { wasVisibleBeforeBossKey: boolean; wasMutedBeforeBossKey: boolean; usesAppIcon: boolean }
  >()
  private onboardingActive = false
  private theme: AppTheme = 'light'
  private language: AppLanguage = 'zh'
  private gameLoadError: GameLoadError | null = null
  private isMuted = false
  private tarouSoundEnabled = false
  private isDevToolsOpen = false
  private gameEntry: GameEntryId = DEFAULT_GAME_ENTRY
  private homePage: HomePageConfig = { ...DEFAULT_HOME_PAGE }
  private pendingNavigation: string | null = null
  private gameNavigationCommitted = false
  private startupPending = false
  private startupShownAtMs: number | null = null
  private startupShellLoadedAtMs: number | null = null
  private currentUrl = getGameEntryUrl(DEFAULT_GAME_ENTRY)
  private currentTitle = 'Granblue Fantasy'
  private tarouManageOpen = false
  private tarouSidePanelUrl: string | null = null
  private sidePanelSession: Session | null = null
  private tarouContextMenuItems: TarouContextMenuItem[] = []
  private extensionContextMenuTitle = 'Extension'
  private persistedWindowBounds: PersistedWindowBounds | undefined
  private gameZoomFactor = DEFAULT_GAME_ZOOM_FACTOR
  private alwaysOnTop = false
  private keepRunningInBackground = true
  private overlayPersistentWhenUnfocused = true
  private wasVisibleBeforeBossKey = false
  private wasMinimizedBeforeBossKey = false
  private wasFullScreenHideViaAppBeforeBossKey = false
  private wasMutedBeforeBossKey = false
  private isFullScreen = false
  private onGameWebContentsCreated?: (wc: WebContents) => void
  private onBeforeSidePanelExpand?: () => void
  private onShouldSuppressContextMenu?: () => boolean
  private onDeferContextMenu?: (showMenu: () => void) => boolean
  private onGestureCancel?: () => void
  private onOverlayBoundsChanged?: () => void
  private onBeforeInputEvent?: (input: Electron.Input, source: 'game' | 'shell') => boolean
  private onBeforeMouseEvent?: (mouse: Electron.MouseInputEvent, source: 'game' | 'shell') => boolean
  private onBookmarkAppCommand?: (baseKey: '鼠标侧键1' | '鼠标侧键2') => boolean
  private onGameInputFocusReset?: () => void
  private onContextMenuAction?: (
    menuItemId: string,
    extra: { srcUrl?: string; pageUrl?: string },
  ) => void
  private onCompanionOpenRequested?: (url?: string) => void
  private onAlwaysOnTopChanged?: (alwaysOnTop: boolean) => void
  private diagnosticsSink?: DiagnosticsSink

  constructor(options: WindowManagerOptions) {
    this.profileDataDir = options.profileDataDir ?? options.userDataDir ?? ''
    this.layoutPath = path.join(this.profileDataDir, 'layout.json')
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.profile = options.profile ?? {
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
      partition: DEFAULT_PROFILE_PARTITION,
      color: DEFAULT_PROFILE_COLOR,
      isDefault: true,
      isRunning: true,
      createdAt: 0,
    }
    this.partition = options.partition ?? this.profile.partition ?? GAME_PARTITION
    this.gameEntry = sanitizeGameEntry(
      options.gameEntry ??
        this.profile.gameEntry ??
        options.appSettingsManager?.getSettings().gameEntry,
    )
    this.homePage = options.appSettingsManager?.getSettings().homePage ?? { ...DEFAULT_HOME_PAGE }
    this.currentUrl = resolveHomePageUrl(this.homePage, this.gameEntry)
    this.onboardingActive = options.appSettingsManager
      ? !options.appSettingsManager.getSettings().onboardingCompleted
      : false
    this.theme = options.appSettingsManager?.getSettings().theme ?? 'light'
    this.language = options.appSettingsManager?.getSettings().language ?? 'zh'
    this.keepRunningInBackground =
      options.appSettingsManager?.getSettings().keepRunningInBackground ?? true
    this.overlayPersistentWhenUnfocused =
      options.appSettingsManager?.getSettings().overlayPersistentWhenUnfocused ?? true
    this.onCompanionOpenRequested = options.onCompanionOpenRequested
    this.onAlwaysOnTopChanged = options.onAlwaysOnTopChanged
    this.diagnosticsSink = options.diagnosticsSink
    this.loadPersistedLayout()
  }

  setOnGameWebContentsCreated(cb: (wc: WebContents) => void): void {
    this.onGameWebContentsCreated = cb
  }

  setOnBeforeSidePanelExpand(cb: () => void): void {
    this.onBeforeSidePanelExpand = cb
  }

  setOnShouldSuppressContextMenu(cb: () => boolean): void {
    this.onShouldSuppressContextMenu = cb
  }

  setOnDeferContextMenu(cb: (showMenu: () => void) => boolean): void {
    this.onDeferContextMenu = cb
  }

  setOnGestureCancel(cb: () => void): void {
    this.onGestureCancel = cb
  }

  setOnOverlayBoundsChanged(cb: () => void): void {
    this.onOverlayBoundsChanged = cb
  }

  setOnBeforeInputEvent(cb: (input: Electron.Input, source: 'game' | 'shell') => boolean): void {
    this.onBeforeInputEvent = cb
  }

  setOnBeforeMouseEvent(
    cb: (mouse: Electron.MouseInputEvent, source: 'game' | 'shell') => boolean,
  ): void {
    this.onBeforeMouseEvent = cb
  }

  setOnBookmarkAppCommand(cb: (baseKey: '鼠标侧键1' | '鼠标侧键2') => boolean): void {
    this.onBookmarkAppCommand = cb
  }

  setOnGameInputFocusReset(cb: () => void): void {
    this.onGameInputFocusReset = cb
  }

  setOnContextMenuAction(
    cb: (menuItemId: string, extra: { srcUrl?: string; pageUrl?: string }) => void,
  ): void {
    this.onContextMenuAction = cb
  }

  setOnCompanionOpenRequested(cb: (url?: string) => void): void {
    this.onCompanionOpenRequested = cb
  }

  setOnAlwaysOnTopChanged(cb: (alwaysOnTop: boolean) => void): void {
    this.onAlwaysOnTopChanged = cb
  }

  setTarouContextMenuItems(items: TarouContextMenuItem[], extensionName?: string): void {
    this.tarouContextMenuItems = items
    const trimmed = extensionName?.trim()
    if (trimmed) {
      this.extensionContextMenuTitle = trimmed
    }
  }

  private buildWindowTitle(): string {
    return this.profile.isDefault
      ? 'GBF Accelerator Browser'
      : `GBF Accel Browser · ${this.profile.name}`
  }

  setProfile(profile: ProfileInfo): void {
    this.profile = { ...profile }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setTitle(this.buildWindowTitle())
    }
    this.emitLayoutState()
  }

  private loadPersistedLayout(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedLayout>>(this.layoutPath, {
      isValid: isPlainJsonObject,
    })
    if (result.status === 'corrupt') {
      this.diagnosticsSink?.({
        category: 'app',
        event: 'layout-storage-corrupt',
        message: `${result.report.filePath} (${result.report.reason})`,
        data: { quarantinedPath: result.report.quarantinedPath },
      })
      return
    }
    if (result.status !== 'ok') return

    try {
      const data = result.value
      if (typeof data.rightWidth === 'number') {
        this.rightWidth = Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, data.rightWidth))
      }
      if (
        data.activeTab === 'tarou' ||
        data.activeTab === 'accelerator' ||
        data.activeTab === 'bookmarks' ||
        data.activeTab === 'floatingBall' ||
        data.activeTab === 'accounts' ||
        data.activeTab === 'settings' ||
        data.activeTab === 'experimental'
      ) {
        this.activeTab = data.activeTab
      }
      if (typeof data.rightCollapsed === 'boolean') {
        this.rightCollapsed = data.rightCollapsed
      }
      if (typeof data.mobageBarVisible === 'boolean') {
        this.mobageBarVisible = data.mobageBarVisible
      }
      if (typeof data.gbfSubmenuVisible === 'boolean') {
        this.gbfSubmenuVisible = data.gbfSubmenuVisible
      }
      if (typeof data.skipRaidAnimCss === 'boolean') {
        void this.raidNoAnimCtrl.setEnabled(data.skipRaidAnimCss, null)
      }
      this.persistedWindowBounds = sanitizePersistedWindowBounds(data.windowBounds)
      this.gameZoomFactor = clampGameZoomFactor(data.gameZoomFactor)
      this.alwaysOnTop = typeof data.alwaysOnTop === 'boolean' ? data.alwaysOnTop : false
    } catch (err) {
      this.diagnosticsSink?.({
        category: 'app',
        event: 'layout-restore-failed',
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private savePersistedLayout(): void {
    try {
      const payload: PersistedLayout = {
        rightWidth: this.rightWidth,
        activeTab: this.activeTab,
        rightCollapsed: this.rightCollapsed,
        mobageBarVisible: this.mobageBarVisible,
        gbfSubmenuVisible: this.gbfSubmenuVisible,
        skipRaidAnimCss: this.raidNoAnimCtrl.isEnabled(),
        gameZoomFactor: this.gameZoomFactor,
        alwaysOnTop: this.alwaysOnTop,
        ...(this.persistedWindowBounds ? { windowBounds: this.persistedWindowBounds } : {}),
      }
      writeJsonAtomicSync(this.layoutPath, payload)
    } catch {
      // Ignore write error
    }
  }

  private captureCurrentWindowBounds(saveNow = false): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || this.isProgrammaticResize) {
      return
    }
    if (
      this.mainWindow.isMinimized() ||
      this.mainWindow.isFullScreen() ||
      this.isRestoreTransitionActive()
    ) {
      return
    }
    if (this.mainWindow.isMaximized()) {
      this.persistedWindowBounds = {
        ...(this.persistedWindowBounds ?? this.mainWindow.getBounds()),
        isMaximized: true,
      }
    } else {
      const b = this.mainWindow.getBounds()
      this.persistedWindowBounds = {
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        isMaximized: false,
      }
    }
    if (saveNow) {
      this.savePersistedLayout()
    }
  }

  private scheduleBoundsPersist(): void {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.isProgrammaticResize ||
      this.mainWindow.isMaximized() ||
      this.mainWindow.isMinimized() ||
      this.mainWindow.isFullScreen() ||
      this.isRestoreTransitionActive()
    ) {
      return
    }
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer)
    }
    this.boundsSaveTimer = setTimeout(() => {
      this.boundsSaveTimer = null
      this.captureCurrentWindowBounds(true)
    }, 250)
  }

  getMainWindow(): BaseWindow | null {
    return this.mainWindow
  }

  getShellWebContents(): WebContents | null {
    if (this.shellView) {
      const wc = this.shellView.webContents
      return !wc.isDestroyed() ? wc : null
    }
    if (this.mainWindow instanceof BrowserWindow && !this.mainWindow.isDestroyed()) {
      const wc = this.mainWindow.webContents
      return !wc.isDestroyed() ? wc : null
    }
    return null
  }

  getGameView(): WebContentsView | null {
    return this.gameView
  }

  getTarouSidePanelWebContents(): WebContents | null {
    const wc = this.tarouSidePanelView?.webContents
    return wc && !wc.isDestroyed() ? wc : null
  }

  ownsWebContents(wc: WebContents): boolean {
    const shellWc = this.getShellWebContents()
    if (shellWc && shellWc === wc) {
      return true
    }
    if (this.gameView && !this.gameView.webContents.isDestroyed() && this.gameView.webContents === wc) {
      return true
    }
    if (
      this.tarouSidePanelView &&
      !this.tarouSidePanelView.webContents.isDestroyed() &&
      this.tarouSidePanelView.webContents === wc
    ) {
      return true
    }
    return false
  }

  getAliveGameWebContents(): WebContents | null {
    const wc = this.gameView?.webContents
    if (!wc || wc.isDestroyed()) {
      return null
    }
    return wc
  }

  getGameTabInfo(): { id: number; windowId: number; url: string; title: string } {
    const wc = this.getAliveGameWebContents()
    return {
      id: wc ? wc.id : 1,
      windowId: this.mainWindow && !this.mainWindow.isDestroyed() ? this.mainWindow.id : 1,
      url: wc ? wc.getURL() || this.currentUrl : this.currentUrl,
      title: wc ? wc.getTitle() || this.currentTitle : this.currentTitle,
    }
  }

  getGameClipScreenBounds(): Rectangle | null {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      !this.mainWindow.isVisible()
    ) {
      return null
    }
    const contentBounds = this.mainWindow.getContentBounds()
    const clip = this.gameClipView?.getBounds() ?? this.lastClipBounds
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

  private shouldHideForFocusLoss(): boolean {
    if (this.overlayPersistentWhenUnfocused) return false
    return !this.mainWindow?.isFocused()
  }

  setOverlayPersistentWhenUnfocused(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.overlayPersistentWhenUnfocused === next) return
    this.overlayPersistentWhenUnfocused = next
    this.onOverlayBoundsChanged?.()
  }

  shouldShowGameOverlay(): boolean {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      !this.mainWindow.isVisible() ||
      this.shouldHideForFocusLoss() ||
      this.isDragging ||
      this.onboardingActive ||
      this.gameLoadError !== null
    ) {
      return false
    }
    if (!this.gameMetrics.hasGameColumn || this.gameMetrics.hasModalOverlay) {
      return false
    }
    return this.getGameClipScreenBounds() !== null
  }

  shouldShowFloatingBallOverlay(): boolean {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      !this.mainWindow.isVisible() ||
      this.shouldHideForFocusLoss() ||
      this.isDragging ||
      this.onboardingActive ||
      this.gameLoadError !== null
    ) {
      return false
    }
    return this.getGameClipScreenBounds() !== null
  }

  getEffectiveGameScale(): number {
    return computeGameViewportScale(this.gameMetrics, this.gameZoomFactor)
  }

  openBookmarkManager(editIndex?: number): void {
    this.setActiveTab('bookmarks')
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore()
      }
      this.mainWindow.focus()
      this.getShellWebContents()?.send(IPC_CHANNELS.BOOKMARK_OPEN_MANAGER, editIndex)
    }
  }

  openFloatingBallSettings(): void {
    this.setActiveTab('floatingBall')
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore()
      }
      this.mainWindow.focus()
    }
  }

  getSidePanelInfo(): { mounted: boolean; url: string | null } {
    const wc = this.tarouSidePanelView?.webContents
    const isVisibleMode = !this.rightCollapsed && this.activeTab === 'tarou'
    const mounted = Boolean(isVisibleMode && wc && !wc.isDestroyed() && this.tarouSidePanelUrl)
    return {
      mounted,
      url: mounted ? this.tarouSidePanelUrl : null,
    }
  }

  setTarouSoundEnabled(enabled: boolean): void {
    this.tarouSoundEnabled = Boolean(enabled)
    const sideWc = this.getTarouSidePanelWebContents()
    if (sideWc) {
      sideWc.setAudioMuted(this.isMuted || !this.tarouSoundEnabled)
    }
  }

  playAudioInSidePanel(audioUrl: string, volume = 1): void {
    if (!this.tarouSoundEnabled) return
    const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
    if (safeVolume <= 0) return
    const wc =
      this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()
        ? this.tarouSidePanelView.webContents
        : this.getShellWebContents()
    if (!wc || wc.isDestroyed() || this.isMuted) return
    void wc
      .executeJavaScript(
        `(() => { const a = new Audio(${JSON.stringify(audioUrl)}); a.volume = ${safeVolume}; void a.play().catch(() => {}); })()`,
      )
      .catch(() => {})
  }

  private getDefaultEntryUrl(): string {
    return resolveHomePageUrl(this.homePage, this.gameEntry)
  }

  private getGameHoleWidth(): number | null {
    if (!this.gameMetrics.hasGameColumn || this.gameMetrics.hasModalOverlay) {
      return null
    }
    return computeDesiredClipWidth(
      this.mobageBarVisible,
      this.gbfSubmenuVisible,
      applyWebZoomToMetrics(this.gameMetrics, this.gameZoomFactor),
    )
  }

  getLayoutState(): LayoutState {
    return {
      rightWidth: this.rightWidth,
      activeTab: this.activeTab,
      rightCollapsed: this.rightCollapsed,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      isMuted: this.isMuted,
      isDevToolsOpen: this.isDevToolsOpen,
      currentUrl: this.currentUrl,
      tarouManageOpen: this.tarouManageOpen,
      skipRaidAnimCss: this.raidNoAnimCtrl.isEnabled(),
      gameZoomFactor: this.gameZoomFactor,
      alwaysOnTop: this.alwaysOnTop,
      isFullScreen: this.isFullScreen,
      gameHoleWidth: this.getGameHoleWidth(),
      isDragging: this.isDragging,
      gameEntry: this.gameEntry,
      profileId: this.profile.id,
      profileName: this.profile.name,
      profileColor: this.profile.color,
      gameLoadError: this.gameLoadError ? { ...this.gameLoadError } : null,
      isStarting: this.startupPending,
    }
  }

  private recordStartupMark(phase: string): void {
    const atMs = Math.round(process.uptime() * 1000)
    if (phase === 'window-shown') this.startupShownAtMs = atMs
    if (phase === 'shell-loaded') this.startupShellLoadedAtMs = atMs
    this.diagnosticsSink?.({
      category: 'app',
      event: 'startup-timing',
      data: { phase, atMs },
    })
  }

  getStartupMarks(): { shownAtMs: number | null; shellLoadedAtMs: number | null } {
    return { shownAtMs: this.startupShownAtMs, shellLoadedAtMs: this.startupShellLoadedAtMs }
  }

  private attachDiagnosticsToShellWebContents(wc: Electron.WebContents, label: string): void {
    wc.on('render-process-gone', (_event, details) => {
      this.diagnosticsSink?.({
        category: 'error',
        event: 'shell-render-process-gone',
        message: `${label} renderer gone: ${details.reason} (exitCode=${details.exitCode})`,
      })
    })
    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return
      this.diagnosticsSink?.({
        category: 'error',
        event: 'shell-did-fail-load',
        message: `${label} failed: ${errorCode} ${errorDescription}`,
        data: { url: redactUrlForDiagnostics(validatedURL) },
      })
    })
  }

  private emitLayoutState(): void {
    const state = this.getLayoutState()
    const shellWc = this.getShellWebContents()
    if (shellWc) {
      shellWc.send(IPC_CHANNELS.GAME_STATE_CHANGED, state)
    }
  }

  syncOverlaysAlwaysOnTop(): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      for (const child of this.mainWindow.getChildWindows()) {
        if (!child.isDestroyed()) {
          child.setAlwaysOnTop(this.alwaysOnTop, 'floating')
        }
      }
    }
    for (const popup of this.popupWindows.keys()) {
      if (!popup.isDestroyed()) {
        popup.setAlwaysOnTop(this.alwaysOnTop, 'floating')
      }
    }
  }

  setOnboardingActive(active: boolean): void {
    const next = Boolean(active)
    if (this.onboardingActive === next) return
    this.onboardingActive = next
    if (next) {
      this.onGestureCancel?.()
    }
    this.syncCenterSlotVisibility()
    if (!next) {
      this.updateViewBounds()
    }
    this.onOverlayBoundsChanged?.()
  }

  setTheme(theme: AppTheme): void {
    const next: AppTheme = theme === 'light' ? 'light' : 'dark'
    if (this.theme === next) return
    this.theme = next
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setBackgroundColor(getWindowBgForTheme(next))
      if (
        process.platform !== 'darwin' &&
        this.mainWindow instanceof BrowserWindow &&
        typeof this.mainWindow.setTitleBarOverlay === 'function'
      ) {
        this.mainWindow.setTitleBarOverlay(getTitleBarOverlayForTheme(next))
      }
      applyWindowIconForTheme(this.mainWindow, next)
    }
    for (const [popup, state] of this.popupWindows.entries()) {
      if (state.usesAppIcon) {
        applyWindowIconForTheme(popup, next)
      }
    }
  }

  setLanguage(language: AppLanguage): void {
    this.language = language === 'ja' || language === 'en' ? language : 'zh'
  }

  setHomePage(homePage: HomePageConfig): void {
    this.homePage = sanitizeHomePage(homePage)
    this.currentUrl = this.getDefaultEntryUrl()
    if (!this.gameNavigationCommitted) {
      this.pendingNavigation = this.currentUrl
    }
  }

  setGameEntry(entry: GameEntryId, options?: { navigateIfChanged?: boolean }): void {
    const next = sanitizeGameEntry(entry)
    const changed = this.gameEntry !== next
    this.gameEntry = next
    if (changed) {
      this.emitLayoutState()
      if (options?.navigateIfChanged) {
        if (this.gameNavigationCommitted) {
          this.navigate(this.getDefaultEntryUrl())
        } else {
          this.pendingNavigation = this.getDefaultEntryUrl()
        }
      }
    }
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.language, key, params)
  }

  setGameZoomFactor(rawZoom: number): LayoutState {
    const allowShrink = !this.isWindowSnapped()
    const next = clampGameZoomFactor(rawZoom)
    this.gameZoomFactor = next
    const wc = this.getAliveGameWebContents()
    if (wc) {
      wc.setZoomFactor(next)
    }
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink })
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
    return this.getLayoutState()
  }

  toggleAlwaysOnTop(): LayoutState {
    this.alwaysOnTop = !this.alwaysOnTop
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setAlwaysOnTop(this.alwaysOnTop, 'floating')
    }
    this.syncOverlaysAlwaysOnTop()
    this.onAlwaysOnTopChanged?.(this.alwaysOnTop)
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  hideForBossKey(muteOnHide = true): void {
    this.wasVisibleBeforeBossKey = Boolean(
      this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isVisible(),
    )
    this.wasMinimizedBeforeBossKey = Boolean(
      this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isMinimized(),
    )
    const wc = this.getAliveGameWebContents()
    this.wasMutedBeforeBossKey = wc ? wc.isAudioMuted() : this.isMuted

    if (muteOnHide) {
      this.isMuted = true
      if (wc) wc.setAudioMuted(true)
      const sideWc = this.getTarouSidePanelWebContents()
      if (sideWc) sideWc.setAudioMuted(true)
      this.emitLayoutState()
    }

    for (const [popup, state] of Array.from(this.popupWindows.entries())) {
      if (popup.isDestroyed()) {
        this.popupWindows.delete(popup)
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

    this.onGestureCancel?.()
    if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isVisible()) {
      if (process.platform === 'darwin' && this.mainWindow.isFullScreen() && typeof app?.hide === 'function') {
        this.wasFullScreenHideViaAppBeforeBossKey = true
        app.hide()
      } else {
        this.wasFullScreenHideViaAppBeforeBossKey = false
        this.mainWindow.hide()
      }
    }
    this.onOverlayBoundsChanged?.()
  }

  restoreFromBossKey(): void {
    this.isMuted = this.wasMutedBeforeBossKey
    const wc = this.getAliveGameWebContents()
    if (wc) wc.setAudioMuted(this.wasMutedBeforeBossKey)
    const sideWc = this.getTarouSidePanelWebContents()
    if (sideWc) sideWc.setAudioMuted(this.wasMutedBeforeBossKey || !this.tarouSoundEnabled)
    this.emitLayoutState()

    if (this.wasFullScreenHideViaAppBeforeBossKey && process.platform === 'darwin' && typeof app?.show === 'function') {
      app.show()
    }
    this.wasFullScreenHideViaAppBeforeBossKey = false

    if (this.mainWindow && !this.mainWindow.isDestroyed() && this.wasVisibleBeforeBossKey) {
      if (this.wasMinimizedBeforeBossKey) {
        this.mainWindow.showInactive()
      } else {
        this.mainWindow.show()
      }
      if (this.alwaysOnTop) {
        this.mainWindow.setAlwaysOnTop(true, 'floating')
        this.syncOverlaysAlwaysOnTop()
      }
    }
    for (const [popup, state] of Array.from(this.popupWindows.entries())) {
      if (popup.isDestroyed()) {
        this.popupWindows.delete(popup)
        continue
      }
      const pWc = popup.webContents
      if (!pWc.isDestroyed()) {
        pWc.setAudioMuted(state.wasMutedBeforeBossKey)
      }
      if (state.wasVisibleBeforeBossKey) {
        popup.showInactive()
        if (this.alwaysOnTop) {
          popup.setAlwaysOnTop(true, 'floating')
        }
      }
      state.wasVisibleBeforeBossKey = false
    }
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    this.updateViewBounds()
  }

  private syncCenterSlotVisibility(): void {
    const hideCenter =
      this.isDragging ||
      this.onboardingActive ||
      this.gameLoadError !== null ||
      this.startupPending
    this.macClipper.sync(this.mainWindow, this.lastClipBounds, !hideCenter)
    if (this.shellView) {
      this.macShellHoleClipper.sync(this.mainWindow, this.lastClipBounds, !hideCenter)
    }
    if (this.gameClipView) {
      this.gameClipView.setVisible(!hideCenter)
    }
    if (this.gameView && this.getAliveGameWebContents()) {
      this.gameView.setVisible(!hideCenter)
    }
    if (this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()) {
      this.tarouSidePanelView.setVisible(
        !this.isDragging &&
          !this.onboardingActive &&
          !this.tarouManageOpen &&
          !this.rightCollapsed &&
          this.activeTab === 'tarou' &&
          Boolean(this.tarouSidePanelUrl),
      )
    }
  }

  private clearPendingLifecycleTasks(): void {
    this.pendingRestoreBounds = null
    this.restoreTransition = null
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
      this.resizeSettleTimer = null
    }
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer)
      this.boundsSaveTimer = null
    }
    if (this.recreateGameViewImmediate) {
      clearImmediate(this.recreateGameViewImmediate)
      this.recreateGameViewImmediate = null
    }
    this.isProgrammaticResize = false
    this.programmaticResizeEcho = null
    this.programmaticNonSnappedBounds = null
    this.nonConvergentFit = null
    this.isNativeSizeMoveActive = false
    this.pendingSettleAfterSizeMove = false
    if (this.unmaximizeFitTimer) {
      clearTimeout(this.unmaximizeFitTimer)
      this.unmaximizeFitTimer = null
    }
  }

  dispose(): void {
    this.isDisposed = true
    this.clearPendingLifecycleTasks()
    this.macClipper.reset(this.mainWindow)
    this.macShellHoleClipper.reset(this.mainWindow)
    this.shellView = null
    for (const popup of Array.from(this.popupWindows.keys())) {
      if (!popup.isDestroyed()) {
        popup.close()
      }
    }
    this.popupWindows.clear()
  }

  popupToolbarMenu(
    template: MenuItemConstructorOptions[],
    anchorX?: number,
    anchorY?: number,
  ): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    const clampedX =
      typeof anchorX === 'number' && Number.isFinite(anchorX)
        ? Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(anchorX)))
        : undefined
    const popupOptions: { window: BaseWindow; x?: number; y?: number } = {
      window: this.mainWindow,
    }
    if (clampedX !== undefined) popupOptions.x = clampedX
    if (typeof anchorY === 'number' && Number.isFinite(anchorY)) {
      popupOptions.y = Math.max(
        0,
        Math.min(Math.max(0, contentHeight - 1), Math.round(anchorY)),
      )
    } else if (clampedX !== undefined) {
      popupOptions.y = TITLE_BAR_HEIGHT
    }
    const menu = Menu.buildFromTemplate(template)
    menu.popup(popupOptions)
  }

  createWindows(options?: {
    deferGameNavigation?: boolean
  }): { mainWindow: BaseWindow; gameView: WebContentsView } {
    this.isClosing = false
    this.isDisposed = false
    const initialContentWidth =
      LEFT_SIDEBAR_WIDTH +
      DEFAULT_GAME_COLUMN_ESTIMATE +
      (this.rightCollapsed ? 0 : SPLITTER_WIDTH + this.rightWidth)

    const savedBounds = this.persistedWindowBounds
    const restoredBounds = savedBounds
      ? clampWindowBoundsToWorkArea(
          savedBounds,
          screen.getDisplayMatching(savedBounds).workArea,
          { width: 420, height: 640 },
        )
      : null

    const defaultHeight = restoredBounds
      ? 920
      : computeDefaultWindowHeight(screen.getPrimaryDisplay().workArea.height, 640)
    const iconPath = resolveAppIconPath(this.theme)
    const baseWindowOptions = {
      ...(restoredBounds
        ? {
            x: restoredBounds.x,
            y: restoredBounds.y,
            width: restoredBounds.width,
            height: restoredBounds.height,
            useContentSize: false,
          }
        : {
            width: initialContentWidth,
            height: defaultHeight,
            useContentSize: true,
          }),
      minWidth: 420,
      minHeight: 640,
      ...(iconPath ? { icon: iconPath } : {}),
      backgroundColor: getWindowBgForTheme(this.theme),
      title: this.buildWindowTitle(),
      titleBarStyle: 'hidden' as const,
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 12, y: 10 } }
        : { titleBarOverlay: getTitleBarOverlayForTheme(this.theme) }),
      autoHideMenuBar: true,
    }
    const shellWebPreferences: Electron.WebPreferences = {
      preload: path.join(this.preloadDir, 'shellPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    }
    const isMacOverlayMode = process.platform === 'darwin'
    const mainWindow: BaseWindow = isMacOverlayMode
      ? new BaseWindow(baseWindowOptions)
      : new BrowserWindow({ ...baseWindowOptions, webPreferences: shellWebPreferences })

    this.mainWindow = mainWindow
    this.shellView = null
    // A fresh native window has its own minimum size, so the cached value must not short-circuit.
    this.lastAppliedMinimumSize = null
    this.resizeSyncBurst = 0
    this.lastResizeSyncAt = 0
    // Geometry trackers belong to the previous native window; a fresh one must re-seed them.
    this.stableGbfGameWidth = 0
    this.lastObservedWindowSize = null
    this.autoFitSuppressedUntil = 0
    this.lastUserGeometryAt = 0
    this.programmaticResizeEcho = null
    this.programmaticNonSnappedBounds = null
    this.nonConvergentFit = null
    this.isNativeSizeMoveActive = false
    this.pendingSettleAfterSizeMove = false
    if (this.unmaximizeFitTimer) {
      clearTimeout(this.unmaximizeFitTimer)
      this.unmaximizeFitTimer = null
    }
    this.lastMoveBounds = null
    this.lastMoveLogAt = 0

    if (savedBounds?.isMaximized) {
      mainWindow.maximize()
    }
    if (this.alwaysOnTop) {
      mainWindow.setAlwaysOnTop(true, 'floating')
    }

    mainWindow.on('resize', () => {
      this.trackUserGeometryChange()
      this.handleWindowResize()
      this.scheduleBoundsPersist()
    })
    mainWindow.on('move', () => {
      this.trackUserGeometryChange()
      this.onOverlayBoundsChanged?.()
      this.scheduleBoundsPersist()
      this.logWindowMove()
    })
    mainWindow.on('maximize', () => {
      if (this.unmaximizeFitTimer) {
        clearTimeout(this.unmaximizeFitTimer)
        this.unmaximizeFitTimer = null
      }
      this.autoFitSuppressedUntil = 0
      this.captureCurrentWindowBounds(true)
      this.updateViewBounds()
    })
    mainWindow.on('unmaximize', () => {
      this.captureCurrentWindowBounds(true)
      // Do not re-fit synchronously here. A restore from maximize is the one path that only ever
      // grows the window (`allowShrink: false`), and doing it while the restore resize storm is
      // still running both fights the OS and can shift `x` under the cursor. The suppression
      // absorbs the storm; the grow-only pass scheduled below runs once it has settled.
      this.autoFitSuppressedUntil = Date.now() + AUTO_FIT_SUPPRESS_AFTER_UNMAXIMIZE_MS
      this.updateViewBounds()
      this.schedulePostRestoreGrowFit()
    })
    if (
      process.platform === 'win32' &&
      'hookWindowMessage' in mainWindow &&
      typeof mainWindow.hookWindowMessage === 'function'
    ) {
      mainWindow.hookWindowMessage(WM_ENTERSIZEMOVE, () => {
        this.isNativeSizeMoveActive = true
      })
      mainWindow.hookWindowMessage(WM_EXITSIZEMOVE, () => {
        this.isNativeSizeMoveActive = false
        this.lastUserGeometryAt = Date.now()
        if (this.pendingSettleAfterSizeMove) {
          this.pendingSettleAfterSizeMove = false
          this.scheduleResizeSettle()
        }
      })
    }
    mainWindow.on('enter-full-screen', () => {
      this.isFullScreen = true
      this.updateViewBounds()
      this.emitLayoutState()
    })
    mainWindow.on('leave-full-screen', () => {
      this.isFullScreen = false
      this.updateViewBounds()
      this.emitLayoutState()
    })
    mainWindow.on('restore', () => {
      this.activateRestoreTransition()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('show', () => this.onOverlayBoundsChanged?.())
    mainWindow.once('show', () => this.recordStartupMark('window-shown'))
    mainWindow.on('focus', () => this.onOverlayBoundsChanged?.())
    mainWindow.on('always-on-top-changed', (_e, isOnTop) => {
      if (this.alwaysOnTop !== isOnTop) {
        this.alwaysOnTop = isOnTop
        this.savePersistedLayout()
        this.emitLayoutState()
      }
      this.syncOverlaysAlwaysOnTop()
      this.onAlwaysOnTopChanged?.(isOnTop)
    })
    mainWindow.on('minimize', () => {
      this.recordBoundsBeforeMinimize()
      this.onGestureCancel?.()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('hide', () => {
      this.onGestureCancel?.()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('blur', () => {
      this.onGestureCancel?.()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('close', () => {
      this.isClosing = true
      this.clearPendingLifecycleTasks()
      this.captureCurrentWindowBounds(true)
    })
    mainWindow.on('closed', () => {
      this.onGestureCancel?.()
      this.onOverlayBoundsChanged?.()
      this.dispose()
    })
    mainWindow.on('app-command', (event, cmd) => {
      if (cmd !== 'browser-backward' && cmd !== 'browser-forward') return
      const baseKey = cmd === 'browser-backward' ? '鼠标侧键1' : '鼠标侧键2'
      if (this.onBookmarkAppCommand?.(baseKey)) {
        event.preventDefault()
      }
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    let gameView: WebContentsView
    if (isMacOverlayMode) {
      gameView = this.mountGameView(this.getDefaultEntryUrl(), {
        deferNavigation: options?.deferGameNavigation,
      })

      const shellView = new WebContentsView({ webPreferences: shellWebPreferences })
      shellView.setBackgroundColor('#00000000')
      this.macShellHoleClipper.captureBeforeMount(mainWindow)
      mainWindow.contentView.addChildView(shellView)
      const [cw, ch] = mainWindow.getContentSize()
      shellView.setBounds({ x: 0, y: 0, width: Math.max(1, cw), height: Math.max(1, ch) })
      this.shellView = shellView
      shellView.webContents.on('before-input-event', (event, input) => {
        if (this.onBeforeInputEvent?.(input, 'shell')) {
          event.preventDefault()
        }
      })
      this.attachDiagnosticsToShellWebContents(shellView.webContents, 'mac-shell')
      shellView.webContents.once('did-finish-load', () => this.recordStartupMark('shell-loaded'))
      if (rendererUrl) {
        void shellView.webContents.loadURL(rendererUrl)
      } else {
        void shellView.webContents.loadFile(path.join(this.rendererDir, 'index.html'))
      }
      this.updateViewBounds()
    } else {
      const browserWin = mainWindow as BrowserWindow
      browserWin.webContents.on('before-input-event', (event, input) => {
        if (this.onBeforeInputEvent?.(input, 'shell')) {
          event.preventDefault()
        }
      })
      this.attachDiagnosticsToShellWebContents(browserWin.webContents, 'shell')
      browserWin.webContents.once('did-finish-load', () =>
        this.recordStartupMark('shell-loaded'),
      )
      if (rendererUrl) {
        void browserWin.loadURL(rendererUrl)
      } else {
        void browserWin.loadFile(path.join(this.rendererDir, 'index.html'))
      }
      gameView = this.mountGameView(this.getDefaultEntryUrl(), {
        deferNavigation: options?.deferGameNavigation,
      })
    }

    this.syncCenterSlotVisibility()
    this.emitLayoutState()
    return { mainWindow, gameView }
  }

  mountTarouSidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return

    if (!sidePanelUrl) {
      this.sidePanelSession = null
      this.unmountTarouSidePanel(false)
      return
    }

    this.tarouSidePanelUrl = sidePanelUrl
    this.sidePanelSession = gameSession

    // Defer mounting embedded sidePanel WebContentsView while collapsed/on accelerator tab
    // so floating WindowPanel will not trigger Tarou's "only one sidePanel" guard.
    if (this.rightCollapsed || this.activeTab !== 'tarou') {
      this.unmountTarouSidePanel(true)
      return
    }

    this.onBeforeSidePanelExpand?.()

    if (this.tarouSidePanelView) {
      const wc = this.tarouSidePanelView.webContents
      if (!wc.isDestroyed()) {
        void wc.loadURL(sidePanelUrl)
        this.updateViewBounds()
        return
      }
      this.unmountTarouSidePanel(true)
    }

    const panelView = new WebContentsView({
      webPreferences: {
        session: gameSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !this.keepRunningInBackground,
      },
    })
    panelView.setBackgroundColor('#0f1623')
    panelView.webContents.setBackgroundThrottling(!this.keepRunningInBackground)
    panelView.webContents.setAudioMuted(this.isMuted || !this.tarouSoundEnabled)
    attachTarouSidePanelNormalization(panelView.webContents)
    this.mainWindow.contentView.addChildView(panelView)
    this.tarouSidePanelView = panelView
    this.tarouSidePanelUrl = sidePanelUrl

    panelView.webContents.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) return { action: 'deny' }
      const targetGbfUrl = resolveTarouGbfWindowOpenUrl(
        url,
        this.getGameTabInfo().url,
        this.gameEntry,
      )
      if (targetGbfUrl) {
        if (this.onCompanionOpenRequested) {
          this.onCompanionOpenRequested(targetGbfUrl)
        } else {
          this.navigate(targetGbfUrl)
        }
        return { action: 'deny' }
      }
      const extensionIconPath = resolveExtensionWindowIconPath({
        url,
        session: this.sidePanelSession,
      })
      const childIconPath = extensionIconPath ?? resolveAppIconPath(this.theme)
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 900,
          height: 760,
          ...(childIconPath ? { icon: childIconPath } : {}),
          autoHideMenuBar: true,
          backgroundColor: '#0b0f17',
        },
      }
    })

    panelView.webContents.on('did-create-window', (childWin) => {
      childWin.setMenuBarVisibility(false)
      childWin.webContents.setBackgroundThrottling(!this.keepRunningInBackground)
      const isExtensionUrl = childWin.webContents.getURL().startsWith('chrome-extension://')
      this.trackPopupWindow(childWin, { usesAppIcon: !isExtensionUrl })
    })

    panelView.webContents.on('context-menu', (_e, params) => {
      const menu = Menu.buildFromTemplate([
        { label: this.t('menus.tarouPanelMenu.reloadPanel'), click: () => panelView.webContents.reload() },
        {
          label: this.t('menus.tarouPanelMenu.openDevTools'),
          click: () => panelView.webContents.openDevTools({ mode: 'detach' }),
        },
        { type: 'separator' },
        { role: 'copy', label: this.t('menus.tarouPanelMenu.copy'), enabled: Boolean(params.selectionText) },
        { role: 'paste', label: this.t('menus.tarouPanelMenu.paste'), enabled: params.isEditable },
      ])
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        menu.popup({ window: this.mainWindow })
      }
    })

    this.updateViewBounds()
    void panelView.webContents.loadURL(sidePanelUrl)
  }

  unmountTarouSidePanel(keepUrl = false): void {
    if (!keepUrl) {
      this.tarouSidePanelUrl = null
    }
    if (!this.tarouSidePanelView) return
    const view = this.tarouSidePanelView
    this.tarouSidePanelView = null
    this.lastSidePanelBounds = null
    try {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.contentView.removeChildView(view)
      }
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch {
      // Ignore teardown errors
    }
    this.updateViewBounds()
  }

  closeSidePanelForWindowPanel(): void {
    const allowShrink = !this.isWindowSnapped()
    let changed = false
    if (!this.rightCollapsed) {
      this.rightCollapsed = true
      changed = true
    }
    if (this.tarouSidePanelView) {
      this.unmountTarouSidePanel(true)
    }
    if (changed) {
      this.savePersistedLayout()
      this.syncWindowToLayout({ allowShrink })
      this.emitLayoutState()
    }
  }

  private ensureSidePanelMountedWhenVisible(): void {
    if (this.rightCollapsed || this.activeTab !== 'tarou') return
    this.onBeforeSidePanelExpand?.()
    if (!this.tarouSidePanelView && this.tarouSidePanelUrl && this.sidePanelSession) {
      this.mountTarouSidePanel(this.tarouSidePanelUrl, this.sidePanelSession)
    }
  }

  openSidePanel(): void {
    let changed = false
    if (this.activeTab !== 'tarou') {
      this.activeTab = 'tarou'
      changed = true
    }
    if (this.rightCollapsed) {
      this.rightCollapsed = false
      changed = true
    }
    if (this.tarouManageOpen) {
      this.tarouManageOpen = false
      changed = true
    }
    if (changed) {
      this.savePersistedLayout()
      this.syncWindowToLayout({ allowShrink: false })
      this.emitLayoutState()
    }
    this.ensureSidePanelMountedWhenVisible()
    this.updateViewBounds()
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.focus()
    }
  }

  private trackPopupWindow(popup: BrowserWindow, options?: { usesAppIcon?: boolean }): void {
    if (popup.isDestroyed()) return
    if (this.isClosing || this.isDisposed) {
      popup.close()
      return
    }
    this.popupWindows.set(popup, {
      wasVisibleBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
      usesAppIcon: options?.usesAppIcon ?? true,
    })
    if (this.alwaysOnTop) {
      popup.setAlwaysOnTop(true, 'floating')
    }
    popup.once('closed', () => {
      this.popupWindows.delete(popup)
    })
  }

  private configureWindowOpenHandler(wc: WebContents): void {
    wc.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) {
        this.diagnosticsSink?.({
          category: 'nav',
          event: 'window-open-blocked',
          data: { url: redactUrlForDiagnostics(url) },
        })
        return { action: 'deny' }
      }
      this.diagnosticsSink?.({
        category: 'nav',
        event: 'window-open-requested',
        data: { url: redactUrlForDiagnostics(url) },
      })
      const iconPath = resolveAppIconPath(this.theme)
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 740,
          ...(iconPath ? { icon: iconPath } : {}),
          autoHideMenuBar: true,
          backgroundColor: '#0b0f17',
        },
      }
    })

    wc.on('did-create-window', (childWin) => {
      childWin.setMenuBarVisibility(false)
      childWin.webContents.setBackgroundThrottling(!this.keepRunningInBackground)
      this.trackPopupWindow(childWin)
      this.configureWindowOpenHandler(childWin.webContents)
      this.attachDiagnosticsToGameWebContents(childWin.webContents)
      this.diagnosticsSink?.({
        category: 'nav',
        event: 'window-open-created',
        data: { url: redactUrlForDiagnostics(childWin.webContents.getURL()) },
      })
    })
  }

  setKeepRunningInBackground(enabled: boolean): void {
    const next = Boolean(enabled)
    this.keepRunningInBackground = next
    const allowThrottling = !next
    const wc = this.getAliveGameWebContents()
    if (wc) {
      wc.setBackgroundThrottling(allowThrottling)
    }
    const sideWc = this.getTarouSidePanelWebContents()
    if (sideWc) {
      sideWc.setBackgroundThrottling(allowThrottling)
    }
    for (const popup of this.popupWindows.keys()) {
      if (!popup.isDestroyed() && !popup.webContents.isDestroyed()) {
        popup.webContents.setBackgroundThrottling(allowThrottling)
      }
    }
  }

  private attachDiagnosticsToGameWebContents(wc: WebContents): void {
    const sink = this.diagnosticsSink
    if (!sink) return

    wc.on('did-start-navigation', (details) => {
      if (!sink.isEnabled() || !details.isMainFrame) return
      sink({
        category: 'nav',
        event: 'did-start-navigation',
        data: {
          url: redactUrlForDiagnostics(details.url),
          isSameDocument: details.isSameDocument,
        },
      })
    })
    wc.on('did-redirect-navigation', (details) => {
      if (!sink.isEnabled() || !details.isMainFrame) return
      sink({
        category: 'nav',
        event: 'did-redirect-navigation',
        data: { url: redactUrlForDiagnostics(details.url) },
      })
    })
    wc.on('did-navigate', (_event, url, httpResponseCode) => {
      if (!sink.isEnabled()) return
      sink({
        category: 'nav',
        event: 'did-navigate',
        data: {
          url: redactUrlForDiagnostics(url),
          status: httpResponseCode,
        },
      })
    })
    wc.on('did-navigate-in-page', (_event, url) => {
      if (!sink.isEnabled()) return
      sink({
        category: 'nav',
        event: 'did-navigate-in-page',
        data: { url: redactUrlForDiagnostics(url) },
      })
    })
    wc.on('did-finish-load', () => {
      if (!sink.isEnabled()) return
      sink({ category: 'nav', event: 'did-finish-load', data: { url: redactUrlForDiagnostics(wc.getURL()) } })
    })
    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!sink.isEnabled() || !isMainFrame) return
      sink({
        category: 'error',
        event: 'did-fail-load',
        data: {
          errorCode,
          errorDescription,
          url: redactUrlForDiagnostics(validatedURL),
        },
      })
    })
    wc.on('console-message', (details) => {
      if (!sink.isEnabled()) return
      sink({
        category: 'console',
        event: 'console-message',
        data: {
          level: details.level,
          message: redactDiagnosticsText(details.message),
          sourceId: redactUrlForDiagnostics(details.sourceId),
        },
      })
    })
    wc.on('did-frame-navigate', (_event, url, httpResponseCode, _httpStatusText, isMainFrame) => {
      if (!sink.isEnabled() || isMainFrame) return
      sink({
        category: 'nav',
        event: 'did-frame-navigate',
        data: {
          url: redactUrlForDiagnostics(url),
          status: httpResponseCode,
        },
      })
    })
    wc.on('render-process-gone', (_event, details) => {
      if (!sink.isEnabled()) return
      sink({
        category: 'error',
        event: 'render-process-gone',
        data: { reason: details.reason, exitCode: details.exitCode },
      })
    })
    wc.on('preload-error', (_event, preloadPath, error) => {
      if (!sink.isEnabled()) return
      sink({
        category: 'error',
        event: 'preload-error',
        data: {
          preload: path.basename(preloadPath),
          message: error instanceof Error ? error.message : String(error),
        },
      })
    })
  }

  private mountGameView(
    initialUrl: string,
    options?: { deferNavigation?: boolean },
  ): WebContentsView {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      throw new Error('Cannot mount gameView without an active mainWindow')
    }

    const gameView = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        preload: path.join(this.preloadDir, 'gamePreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !this.keepRunningInBackground,
      },
    })
    gameView.setBackgroundColor('#0a101c')
    if (!this.gameClipView) {
      this.gameClipView = new View()
      this.mainWindow.contentView.addChildView(this.gameClipView, 0)
    }
    this.macClipper.captureBeforeMount(this.mainWindow)
    this.gameClipView.addChildView(gameView)
    this.gameView = gameView

    const wc = gameView.webContents
    wc.setBackgroundThrottling(!this.keepRunningInBackground)
    wc.setAudioMuted(this.isMuted)
    wc.setZoomFactor(this.gameZoomFactor)
    this.configureWindowOpenHandler(wc)
    this.attachDiagnosticsToGameWebContents(wc)

    wc.on('before-input-event', (event, input) => {
      if (this.handleGameZoomKeyInput(input)) {
        event.preventDefault()
        return
      }
      if (this.onBeforeInputEvent?.(input, 'game')) {
        event.preventDefault()
      }
    })
    wc.on('before-mouse-event', (event, mouse) => {
      if (this.onBeforeMouseEvent?.(mouse, 'game')) {
        event.preventDefault()
      }
    })

    wc.on('input-event', (event, inputEvent) => {
      if (inputEvent.type !== 'mouseWheel') return
      const mods = inputEvent.modifiers ?? []
      const hasCtrl = mods.includes('control') || mods.includes('ctrl') || mods.includes('meta')
      if (!hasCtrl || mods.includes('alt')) return
      const wheel = inputEvent as Electron.MouseWheelInputEvent
      if (typeof wheel.deltaY === 'number' && wheel.deltaY !== 0) {
        event.preventDefault()
        this.setGameZoomFactor(this.gameZoomFactor + (wheel.deltaY > 0 ? 0.1 : -0.1))
      }
    })

    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      if (this.gameLoadError) {
        this.gameLoadError = null
        this.syncCenterSlotVisibility()
        this.emitLayoutState()
      }
      this.raidNoAnimCtrl.onMainFrameNavigationStart()
      this.onGestureCancel?.()
      this.onGameInputFocusReset?.()
      this.onOverlayBoundsChanged?.()
    })

    wc.on('did-navigate', (_e, url) => {
      this.currentUrl = url
      // Reset game viewport clipping only AFTER navigation commits so resizing
      // gameView never triggers GBF's outgoing window.onresize reload handler.
      if (shouldResetGameMetricsForUrl(url)) {
        const prevHoleWidth = this.getGameHoleWidth()
        this.gameMetrics = { ...DEFAULT_GAME_METRICS }
        this.stableGbfGameWidth = 0
        this.updateViewBounds()
        if (this.getGameHoleWidth() !== prevHoleWidth) {
          this.emitLayoutState()
        }
      }
      this.onOverlayBoundsChanged?.()
      this.emitLayoutState()
    })
    wc.on('did-navigate-in-page', (_e, url) => {
      this.currentUrl = url
      this.emitLayoutState()
    })
    wc.on('dom-ready', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(this.gameZoomFactor)
        void this.raidNoAnimCtrl.sync(wc)
      }
    })
    wc.on('did-finish-load', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(this.gameZoomFactor)
      }
      if (this.gameLoadError) {
        this.gameLoadError = null
        this.syncCenterSlotVisibility()
        this.onOverlayBoundsChanged?.()
        this.emitLayoutState()
      }
    })
    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return
      this.gameLoadError = {
        errorCode,
        errorDescription: errorDescription || this.t('gameError.fallbackDesc'),
        validatedUrl: validatedURL || this.currentUrl,
        isMainFrame: true,
        timestamp: Date.now(),
      }
      this.syncCenterSlotVisibility()
      this.onOverlayBoundsChanged?.()
      this.emitLayoutState()
    })
    wc.on('page-title-updated', (_e, title) => {
      if (title) this.currentTitle = title
    })
    wc.on('devtools-opened', () => {
      this.isDevToolsOpen = true
      this.emitLayoutState()
    })
    wc.on('devtools-closed', () => {
      this.isDevToolsOpen = false
      this.emitLayoutState()
    })

    wc.on('context-menu', (_e, params) => {
      const showMenu = () => {
        if (!this.mainWindow || this.mainWindow.isDestroyed() || wc.isDestroyed()) return
        const template: MenuItemConstructorOptions[] = []

        if (params.mediaType === 'image' && params.srcURL) {
          const imgUrl = params.srcURL
          template.push(
            {
              label: this.t('menus.gameMenu.openImage'),
              enabled: isAllowedPopupUrl(imgUrl),
              click: () => this.openUrlInPopup(imgUrl),
            },
            {
              label: this.t('menus.gameMenu.saveImage'),
              click: () => wc.downloadURL(imgUrl),
            },
            {
              label: this.t('menus.gameMenu.copyImage'),
              click: () => wc.copyImageAt(params.x, params.y),
            },
            {
              label: this.t('menus.gameMenu.copyImageUrl'),
              click: () => clipboard.writeText(imgUrl),
            },
            { type: 'separator' },
          )
        }

        if (params.linkURL) {
          const linkUrl = params.linkURL
          template.push(
            {
              label: this.t('menus.gameMenu.openInCompanion'),
              enabled: isAllowedPopupUrl(linkUrl) && Boolean(this.onCompanionOpenRequested),
              click: () => this.onCompanionOpenRequested?.(linkUrl),
            },
            {
              label: this.t('menus.gameMenu.copyLinkUrl'),
              click: () => clipboard.writeText(linkUrl),
            },
            { type: 'separator' },
          )
        } else if (this.onCompanionOpenRequested) {
          const pageUrl = params.pageURL || wc.getURL() || this.currentUrl
          template.push(
            {
              label: this.t('menus.gameMenu.openSameAccountCompanion'),
              click: () => this.onCompanionOpenRequested?.(pageUrl),
            },
            { type: 'separator' },
          )
        }

        template.push(
          { label: this.t('menus.gameMenu.back'), enabled: wc.navigationHistory.canGoBack(), click: () => this.goBack() },
          {
            label: this.t('menus.gameMenu.forward'),
            enabled: wc.navigationHistory.canGoForward(),
            click: () => wc.navigationHistory.goForward(),
          },
          { label: this.t('menus.gameMenu.reload'), click: () => this.reload() },
          { type: 'separator' },
        )

        if (params.isEditable) {
          template.push(
            { role: 'cut', label: this.t('menus.gameMenu.cut'), enabled: params.editFlags.canCut },
            { role: 'copy', label: this.t('menus.gameMenu.copy'), enabled: params.editFlags.canCopy },
            { role: 'paste', label: this.t('menus.gameMenu.paste'), enabled: params.editFlags.canPaste },
          )
        } else if (params.selectionText) {
          template.push({ role: 'copy', label: this.t('menus.gameMenu.copy'), enabled: params.editFlags.canCopy })
        }
        template.push({ role: 'selectAll', label: this.t('menus.gameMenu.selectAll'), enabled: params.editFlags.canSelectAll })

        const matchingTarouItems = this.tarouContextMenuItems.filter((item) => {
          if (item.contexts.includes('all') || item.contexts.includes('page')) {
            return true
          }
          if (item.contexts.includes('image') && params.mediaType === 'image' && Boolean(params.srcURL)) {
            return true
          }
          if (item.contexts.includes('link') && Boolean(params.linkURL)) {
            return true
          }
          if (item.contexts.includes('selection') && Boolean(params.selectionText)) {
            return true
          }
          return false
        })

        if (matchingTarouItems.length > 0) {
          template.push(
            { type: 'separator' },
            {
              label: this.extensionContextMenuTitle,
              submenu: matchingTarouItems.map((item) => ({
                label: item.title,
                click: () => {
                  this.onContextMenuAction?.(item.id, {
                    srcUrl: params.srcURL || undefined,
                    pageUrl: params.pageURL || wc.getURL(),
                  })
                },
              })),
            },
          )
        }

        template.push(
          { type: 'separator' },
          { label: this.t('menus.gameMenu.inspect'), click: () => wc.inspectElement(params.x, params.y) },
        )

        Menu.buildFromTemplate(template).popup({ window: this.mainWindow })
      }

      if (this.onDeferContextMenu?.(showMenu)) return
      if (this.onShouldSuppressContextMenu?.()) return
      showMenu()
    })

    wc.on('destroyed', () => {
      if (this.isClosing || this.isDisposed || !this.mainWindow || this.mainWindow.isDestroyed()) {
        return
      }
      if (this.gameView === gameView) {
        try {
          this.gameClipView?.removeChildView(gameView)
        } catch {
          // Ignore if already removed
        }
        this.gameView = null
        this.macClipper.reset(this.mainWindow)
        this.isDevToolsOpen = false
        this.gameMetrics = { ...DEFAULT_GAME_METRICS }
        this.stableGbfGameWidth = 0
        this.lastClipBounds = null
        this.lastGameBounds = null
        this.emitLayoutState()
        if (this.recreateGameViewImmediate) {
          clearImmediate(this.recreateGameViewImmediate)
        }
        this.recreateGameViewImmediate = setImmediate(() => {
          this.recreateGameViewImmediate = null
          if (this.isClosing || this.isDisposed) return
          this.ensureGameView(this.currentUrl || this.getDefaultEntryUrl())
        })
      }
    })

    this.updateViewBounds()
    this.onGameWebContentsCreated?.(wc)
    if (options?.deferNavigation) {
      // Shell can be shown before the engine/proxy is ready; navigation is
      // committed later by commitGameNavigation().
      this.pendingNavigation = initialUrl
      this.gameNavigationCommitted = false
      this.startupPending = true
    } else {
      this.pendingNavigation = null
      this.gameNavigationCommitted = true
      void wc.loadURL(initialUrl)
    }
    return gameView
  }

  /**
   * Commits the first game navigation. Must only be called after the session
   * (proxy + pinned CA) is configured, otherwise GBF would load against an
   * unprepared network stack.
   */
  commitGameNavigation(url?: string): void {
    const target = url ?? this.pendingNavigation ?? this.getDefaultEntryUrl()
    this.pendingNavigation = null
    this.gameNavigationCommitted = true
    if (this.startupPending) {
      this.startupPending = false
      this.syncCenterSlotVisibility()
      this.emitLayoutState()
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(target)
      return
    }
    void wc.loadURL(target)
  }

  isGameNavigationCommitted(): boolean {
    return this.gameNavigationCommitted
  }

  private ensureGameView(initialUrl: string = this.getDefaultEntryUrl()): WebContents | null {
    if (this.isClosing || this.isDisposed) {
      return null
    }
    const alive = this.getAliveGameWebContents()
    if (alive) {
      return alive
    }
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return null
    }
    const newView = this.mountGameView(initialUrl, {
      deferNavigation: !this.gameNavigationCommitted,
    })
    return newView.webContents
  }

  private handleGameZoomKeyInput(input: Electron.Input): boolean {
    if (input.type !== 'keyDown') return false
    if (!(input.control || input.meta) || input.alt) return false
    if (input.key === '=' || input.key === '+') {
      this.setGameZoomFactor(this.gameZoomFactor + 0.1)
      return true
    }
    if (input.key === '-' || input.key === '_') {
      this.setGameZoomFactor(this.gameZoomFactor - 0.1)
      return true
    }
    if (input.key === '0') {
      this.setGameZoomFactor(DEFAULT_GAME_ZOOM_FACTOR)
      return true
    }
    return false
  }

  setRightWidth(width: number, options?: { dragging?: boolean }): LayoutState {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return this.getLayoutState()
    }
    if (options?.dragging === true) {
      this.setDragging(true)
      return this.getLayoutState()
    }
    const allowShrink = !this.isWindowSnapped()
    this.rightWidth = Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, width)))
    if (options?.dragging === false) {
      this.isDragging = false
    }
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink })
    this.syncCenterSlotVisibility()
    this.emitLayoutState()
    if (options?.dragging === false) {
      this.onOverlayBoundsChanged?.()
    }
    return this.getLayoutState()
  }

  setDragging(dragging: boolean): void {
    this.isDragging = dragging
    if (dragging) {
      this.onGestureCancel?.()
    }
    this.syncCenterSlotVisibility()
    if (!dragging) {
      this.syncWindowToLayout({ allowShrink: !this.isWindowSnapped() })
    }
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
  }

  updateGameMetrics(raw: unknown): void {
    const prevHasGameColumn = this.gameMetrics.hasGameColumn
    const prevHoleWidth = this.getGameHoleWidth()
    this.gameMetrics = sanitizeGamePageMetrics(raw)
    this.diagnosticsSink?.({
      category: 'viewport',
      event: 'game-metrics',
      data: {
        hasGameColumn: this.gameMetrics.hasGameColumn,
        gameWidthPx: this.gameMetrics.gameWidthPx,
        leftOffsetPx: this.gameMetrics.leftOffsetPx,
        hasMobageBar: this.gameMetrics.hasMobageBar,
        hasSubmenu: this.gameMetrics.hasSubmenu,
        submenuWidthPx: this.gameMetrics.submenuWidthPx,
        hasModalOverlay: this.gameMetrics.hasModalOverlay,
        zoom: this.gameMetrics.zoom,
        webZoomFactor: this.gameZoomFactor,
      },
    })
    if (!prevHasGameColumn && this.gameMetrics.hasGameColumn && !this.persistedWindowBounds) {
      this.syncWindowToLayout({ allowShrink: true })
    } else {
      this.syncWindowToLayout({ allowShrink: !this.isWindowSnapped() })
    }
    if (this.getGameHoleWidth() !== prevHoleWidth) {
      this.emitLayoutState()
    }
  }

  toggleMobageBar(): LayoutState {
    const allowShrink = !this.isWindowSnapped()
    this.mobageBarVisible = !this.mobageBarVisible
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink })
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleGbfSubmenu(): LayoutState {
    const allowShrink = !this.isWindowSnapped()
    this.gbfSubmenuVisible = !this.gbfSubmenuVisible
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink })
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setActiveTab(tab: ActiveRightTab): LayoutState {
    this.activeTab = tab
    this.tarouManageOpen = false
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    this.ensureSidePanelMountedWhenVisible()
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink: false })
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setTarouManageOpen(open: boolean): LayoutState {
    this.tarouManageOpen = Boolean(open)
    if (this.activeTab !== 'tarou') {
      this.activeTab = 'tarou'
    }
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    this.ensureSidePanelMountedWhenVisible()
    this.updateViewBounds()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleRightCollapse(): LayoutState {
    const allowShrink = !this.isWindowSnapped()
    this.rightCollapsed = !this.rightCollapsed
    this.ensureSidePanelMountedWhenVisible()
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink })
    this.emitLayoutState()
    return this.getLayoutState()
  }

  async setSkipRaidAnimCss(enabled: boolean): Promise<LayoutState> {
    await this.raidNoAnimCtrl.setEnabled(enabled, this.getAliveGameWebContents())
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  async applyLayoutPreferences(prefs: {
    rightWidth?: number
    activeTab?: ActiveRightTab
    rightCollapsed?: boolean
    mobageBarVisible?: boolean
    gbfSubmenuVisible?: boolean
    skipRaidAnimCss?: boolean
    gameZoomFactor?: number
    alwaysOnTop?: boolean
  }): Promise<LayoutState> {
    if (typeof prefs.rightWidth === 'number' && Number.isFinite(prefs.rightWidth)) {
      this.rightWidth = Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, prefs.rightWidth)))
    }
    if (
      prefs.activeTab === 'tarou' ||
      prefs.activeTab === 'accelerator' ||
      prefs.activeTab === 'bookmarks' ||
      prefs.activeTab === 'floatingBall' ||
      prefs.activeTab === 'accounts' ||
      prefs.activeTab === 'settings' ||
      prefs.activeTab === 'experimental'
    ) {
      this.activeTab = prefs.activeTab
    }
    if (typeof prefs.rightCollapsed === 'boolean') {
      this.rightCollapsed = prefs.rightCollapsed
    }
    if (typeof prefs.mobageBarVisible === 'boolean') {
      this.mobageBarVisible = prefs.mobageBarVisible
    }
    if (typeof prefs.gbfSubmenuVisible === 'boolean') {
      this.gbfSubmenuVisible = prefs.gbfSubmenuVisible
    }
    if (typeof prefs.skipRaidAnimCss === 'boolean') {
      await this.raidNoAnimCtrl.setEnabled(prefs.skipRaidAnimCss, this.getAliveGameWebContents())
    }
    if (prefs.gameZoomFactor !== undefined) {
      this.gameZoomFactor = clampGameZoomFactor(prefs.gameZoomFactor)
      const wc = this.getAliveGameWebContents()
      if (wc) {
        wc.setZoomFactor(this.gameZoomFactor)
      }
    }
    if (typeof prefs.alwaysOnTop === 'boolean' && this.alwaysOnTop !== prefs.alwaysOnTop) {
      this.alwaysOnTop = prefs.alwaysOnTop
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.setAlwaysOnTop(this.alwaysOnTop, 'floating')
      }
      this.syncOverlaysAlwaysOnTop()
      this.onAlwaysOnTopChanged?.(this.alwaysOnTop)
    }
    this.ensureSidePanelMountedWhenVisible()
    this.savePersistedLayout()
    this.syncWindowToLayout({ allowShrink: !this.isWindowSnapped() })
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
    return this.getLayoutState()
  }

  async resetLayoutPreferences(options?: { clearWindowBounds?: boolean }): Promise<LayoutState> {
    if (options?.clearWindowBounds) {
      this.persistedWindowBounds = undefined
    }
    return this.applyLayoutPreferences({
      rightWidth: 400,
      activeTab: 'tarou',
      rightCollapsed: false,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      skipRaidAnimCss: false,
      gameZoomFactor: DEFAULT_GAME_ZOOM_FACTOR,
      alwaysOnTop: false,
    })
  }

  navigateToEntryHome(): void {
    this.navigate(this.getDefaultEntryUrl())
  }

  navigate(url: string): void {
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      return
    }
    if (!this.gameNavigationCommitted) {
      // Session not configured yet: remember the target instead of loading early.
      this.pendingNavigation = url
      return
    }
    if (this.gameLoadError) {
      this.gameLoadError = null
      this.syncCenterSlotVisibility()
      this.emitLayoutState()
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(url)
      return
    }
    void wc.loadURL(url)
  }

  goBack(): void {
    const wc = this.getAliveGameWebContents()
    if (wc?.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack()
    }
  }

  goForward(): void {
    const wc = this.getAliveGameWebContents()
    if (wc?.navigationHistory.canGoForward()) {
      wc.navigationHistory.goForward()
    }
  }

  copyCurrentUrl(): string {
    const url = this.getGameTabInfo().url
    if (url) {
      clipboard.writeText(url)
    }
    return url
  }

  private openUrlInPopup(url: string): void {
    if (this.isClosing || this.isDisposed || !isAllowedPopupUrl(url)) return
    const iconPath = resolveAppIconPath(this.theme)
    const popup = new BrowserWindow({
      width: 680,
      height: 620,
      ...(iconPath ? { icon: iconPath } : {}),
      autoHideMenuBar: true,
      backgroundColor: '#0b0f17',
      webPreferences: {
        partition: this.partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !this.keepRunningInBackground,
      },
    })
    popup.setMenuBarVisibility(false)
    popup.webContents.setBackgroundThrottling(!this.keepRunningInBackground)
    this.trackPopupWindow(popup)
    this.configureWindowOpenHandler(popup.webContents)
    void popup.loadURL(url)
  }

  reload(): void {
    if (this.gameLoadError) {
      this.gameLoadError = null
      this.syncCenterSlotVisibility()
      this.emitLayoutState()
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(this.currentUrl || this.getDefaultEntryUrl())
      return
    }
    wc.reload()
  }

  toggleMute(): LayoutState {
    const wc = this.getAliveGameWebContents()
    if (wc) {
      this.isMuted = !wc.isAudioMuted()
      wc.setAudioMuted(this.isMuted)
    } else {
      this.isMuted = !this.isMuted
    }
    const sideWc = this.getTarouSidePanelWebContents()
    if (sideWc) {
      sideWc.setAudioMuted(this.isMuted || !this.tarouSoundEnabled)
    }
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleDevTools(): LayoutState {
    const wc = this.getAliveGameWebContents()
    if (wc) {
      if (wc.isDevToolsOpened()) {
        wc.closeDevTools()
        this.isDevToolsOpen = false
      } else {
        wc.openDevTools({ mode: 'detach' })
        this.isDevToolsOpen = true
      }
    } else {
      this.isDevToolsOpen = false
    }
    this.emitLayoutState()
    return this.getLayoutState()
  }

  showDevTools(): boolean {
    const wc = this.getAliveGameWebContents()
    if (!wc || wc.isDestroyed()) {
      this.isDevToolsOpen = false
      return false
    }
    if (!wc.isDevToolsOpened()) {
      wc.openDevTools({ mode: 'detach' })
      this.isDevToolsOpen = true
      this.emitLayoutState()
    }
    return true
  }

  private buildWindowFitPlan(allowShrink: boolean): WindowFitContext | null {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return null
    const [outerW] = this.mainWindow.getSize()
    const [contentW, contentH] = this.mainWindow.getContentSize()
    const frameExtraW = Math.max(0, outerW - contentW)
    const currentBounds = this.mainWindow.getBounds()
    const workArea = screen.getDisplayMatching(currentBounds).workArea
    const maxContentWidth = Math.max(420, workArea.width - frameExtraW)

    const plan = computeWindowFitPlan({
      currentContentWidth: contentW,
      maxContentWidth,
      leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
      rightWidth: this.rightWidth,
      minRightWidth: MIN_RIGHT_WIDTH,
      maxRightWidth: MAX_RIGHT_WIDTH,
      rightCollapsed: this.rightCollapsed,
      splitterWidth: SPLITTER_WIDTH,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      webZoomFactor: this.gameZoomFactor,
      allowShrink,
      metrics: this.gameMetrics,
    })

    return { plan, contentW, contentH, frameExtraW, currentBounds, workArea }
  }

  private isWindowSnapped(): boolean {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return false
    if (
      this.mainWindow.isMaximized() ||
      this.mainWindow.isMinimized() ||
      this.mainWindow.isFullScreen()
    ) {
      return false
    }
    const bounds = this.mainWindow.getBounds()
    if (this.programmaticNonSnappedBounds) {
      const p = this.programmaticNonSnappedBounds
      const matchesProgrammatic =
        Math.abs(bounds.x - p.x) <= 4 &&
        Math.abs(bounds.y - p.y) <= 4 &&
        Math.abs(bounds.width - p.width) <= 4 &&
        Math.abs(bounds.height - p.height) <= 4
      if (matchesProgrammatic) {
        return false
      }
      this.programmaticNonSnappedBounds = null
    }
    const contentBounds = this.mainWindow.getContentBounds()
    const normalBounds =
      typeof this.mainWindow.getNormalBounds === 'function'
        ? this.mainWindow.getNormalBounds()
        : null
    const workArea = screen.getDisplayMatching(bounds).workArea
    return isWindowSnappedToWorkArea({
      bounds,
      normalBounds,
      contentBounds,
      workArea,
      platform: process.platform,
    })
  }

  private clearResizeTimers(): void {
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
      this.resizeSettleTimer = null
    }
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer)
      this.boundsSaveTimer = null
    }
  }

  /**
   * Captures the pre-minimize geometry so a restore can be validated against it. Any pending
   * resize/persist timers are dropped here: letting them land while minimized would write the
   * minimized (or transient) geometry to `layout.json`.
   */
  private recordBoundsBeforeMinimize(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this.clearResizeTimers()
    if (this.mainWindow.isMaximized() || this.mainWindow.isFullScreen()) {
      this.pendingRestoreBounds = null
      return
    }
    const bounds =
      typeof this.mainWindow.getNormalBounds === 'function'
        ? this.mainWindow.getNormalBounds()
        : this.mainWindow.getBounds()
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      this.pendingRestoreBounds = null
      return
    }
    this.pendingRestoreBounds = { ...bounds }
  }

  private activateRestoreTransition(): void {
    const bounds = this.pendingRestoreBounds
    if (!bounds) return
    this.pendingRestoreBounds = null
    const now = Date.now()
    this.restoreTransition = {
      bounds,
      activatedAt: now,
      deadline: now + RESTORE_TRANSITION_MS,
      sawInflation: false,
    }
    this.clearResizeTimers()
  }

  private isRestoreTransitionActive(): boolean {
    const transition = this.restoreTransition
    if (!transition) return false
    if (Date.now() > transition.deadline) {
      this.restoreTransition = null
      return false
    }
    return true
  }

  private isMatchingProgrammaticResizeEcho(): boolean {
    const echo = this.programmaticResizeEcho
    if (!echo || !this.mainWindow || this.mainWindow.isDestroyed()) return false
    if (Date.now() > echo.expiresAt) {
      this.programmaticResizeEcho = null
      return false
    }
    const [width, height] = this.mainWindow.getSize()
    return (
      Math.abs(width - echo.width) <= PROGRAMMATIC_RESIZE_ECHO_TOLERANCE_PX &&
      Math.abs(height - echo.height) <= PROGRAMMATIC_RESIZE_ECHO_TOLERANCE_PX
    )
  }

  private runProgrammaticBoundsWrite(
    write: () => void,
    persistAfter = false,
  ): { boundsAfter: Rectangle; contentSizeAfter: [number, number] } {
    const win = this.mainWindow!
    this.isProgrammaticResize = true
    try {
      write()
    } finally {
      this.isProgrammaticResize = false
    }
    const boundsAfter = win.getBounds()
    const contentSizeAfter = win.getContentSize() as [number, number]
    this.programmaticResizeEcho = {
      width: boundsAfter.width,
      height: boundsAfter.height,
      expiresAt: Date.now() + PROGRAMMATIC_RESIZE_ECHO_MS,
    }
    this.lastObservedWindowSize = { width: boundsAfter.width, height: boundsAfter.height }
    if (persistAfter && !this.isClosing && !this.isDisposed) {
      this.captureCurrentWindowBounds(true)
    }
    return { boundsAfter, contentSizeAfter }
  }

  /**
   * Pins the window back to the recorded geometry while the restore transient is in flight.
   * Only inflation is corrected, and the guard lifts as soon as the transient has passed, so a
   * genuine user resize after the storm is handled normally.
   */
  private applyRestoreTransitionBounds(): void {
    const transition = this.restoreTransition
    if (!transition || !this.mainWindow || this.mainWindow.isDestroyed()) return

    const current = this.mainWindow.getBounds()
    const inflated =
      current.width > transition.bounds.width + RESTORE_BOUNDS_TOLERANCE_PX ||
      current.height > transition.bounds.height + RESTORE_BOUNDS_TOLERANCE_PX

    if (inflated) {
      transition.sawInflation = true
      this.runProgrammaticBoundsWrite(() => {
        this.mainWindow?.setBounds(transition.bounds)
      })
      this.updateViewBounds()
      return
    }

    const elapsed = Date.now() - transition.activatedAt
    if (transition.sawInflation || elapsed > RESTORE_TRANSITION_GRACE_MS) {
      this.restoreTransition = null
      this.updateViewBounds()
      return
    }

    this.updateViewBounds()
  }

  private handleWindowResize(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    // Sampled before any early return so the tracker never goes stale behind a programmatic
    // resize; the result is only acted on once the transitions below have had their say.
    const sizeChanged = this.trackObservedWindowSize()
    if (
      this.isProgrammaticResize ||
      this.isMatchingProgrammaticResizeEcho() ||
      this.mainWindow.isMaximized() ||
      this.mainWindow.isFullScreen()
    ) {
      this.updateViewBounds()
      return
    }

    if (this.pendingRestoreBounds) {
      if (this.mainWindow.isMinimized()) {
        // Resizes that land while the window is still minimized carry no useful geometry.
        this.updateViewBounds()
        return
      }
      // A resize arrived before the `restore` event; arm the guard from here.
      this.activateRestoreTransition()
    }
    if (this.isRestoreTransitionActive()) {
      this.applyRestoreTransitionBounds()
      return
    }

    if (!sizeChanged) {
      // Windows emits resize on some drags even though nothing changed. Treating that as a user
      // resize re-derives `rightWidth` from the current content width and re-arms the fit timer,
      // which is how a plain move ends up rewriting the window geometry (and layout.json).
      this.logIgnoredResize()
      this.updateViewBounds()
      return
    }

    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    if (
      !this.rightCollapsed &&
      this.gameMetrics.hasGameColumn &&
      !this.gameMetrics.hasModalOverlay &&
      !this.isDragging
    ) {
      const layout = computeGameViewportLayout({
        contentWidth,
        contentHeight,
        topBarHeight: TITLE_BAR_HEIGHT,
        leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
        rightWidth: this.rightWidth,
        rightCollapsed: this.rightCollapsed,
        splitterWidth: SPLITTER_WIDTH,
        minCenterWidth: MIN_CENTER_WIDTH,
        mobageBarVisible: this.mobageBarVisible,
        gbfSubmenuVisible: this.gbfSubmenuVisible,
        webZoomFactor: this.gameZoomFactor,
        minStableGameWidth: this.stableGbfGameWidth,
        metrics: this.gameMetrics,
      })
      const draggedRight = contentWidth - LEFT_SIDEBAR_WIDTH - layout.desiredClipWidth - SPLITTER_WIDTH
      if (draggedRight >= MIN_RIGHT_WIDTH) {
        const nextRight = Math.min(MAX_RIGHT_WIDTH, Math.round(draggedRight))
        if (nextRight !== this.rightWidth) {
          this.rightWidth = nextRight
          this.emitLayoutState()
        }
      }
    }

    this.updateViewBounds()
    this.scheduleResizeSettle()
  }

  private scheduleResizeSettle(): void {
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
    }
    this.resizeSettleTimer = setTimeout(() => {
      this.resizeSettleTimer = null
      if (
        !this.mainWindow ||
        this.mainWindow.isDestroyed() ||
        this.mainWindow.isMaximized() ||
        this.mainWindow.isFullScreen() ||
        this.mainWindow.isMinimized() ||
        this.isRestoreTransitionActive()
      ) {
        return
      }
      if (this.isNativeSizeMoveActive) {
        this.pendingSettleAfterSizeMove = true
        return
      }
      if (Date.now() < this.autoFitSuppressedUntil) {
        this.diagnosticsSink?.({
          category: 'viewport',
          event: 'window-auto-fit-suppressed',
          data: {
            reason: 'unmaximize',
            remainingMs: this.autoFitSuppressedUntil - Date.now(),
            bounds: this.mainWindow.getBounds(),
          },
        })
        return
      }
      if (this.gameMetrics.hasGameColumn && !this.gameMetrics.hasModalOverlay) {
        this.savePersistedLayout()
        if (!this.tryConsumeResizeSyncBudget()) {
          return
        }
        this.syncWindowToLayout({ allowShrink: !this.isWindowSnapped(), fromResizeSettle: true })
      }
    }, 160)
  }

  /**
   * Records the last native window size and reports whether this resize event actually changed
   * it. A `false` means the event was emitted for a move or for some other geometry-free reason.
   */
  private trackObservedWindowSize(): boolean {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return true
    const [width, height] = this.mainWindow.getSize()
    const previous = this.lastObservedWindowSize
    this.lastObservedWindowSize = { width, height }
    if (!previous) return true
    return previous.width !== width || previous.height !== height
  }

  /**
   * Runs one grow-only fit once a restore from maximize has settled.
   *
   * Suppressing auto-fit for the whole restore left the window permanently narrow whenever the
   * layout target grew while the window was maximised: a zoom change, the side panel opening, or
   * a new GBF column all raise `targetContentWidth`, and after the suppression window there are no
   * resize events left to trigger a fit — the only ones that would have are the ones being
   * dropped. The window then sits below the target, the game column gets clipped, and GBF sees a
   * viewport narrower than its own layout.
   *
   * Growing is safe in a way shrinking is not: the restored geometry is the width the user just
   * chose, so it is only ever widened to reach the layout target and never narrowed below it.
   * That also preserves a Windows Snap width, which is the reason `allowShrink: false` exists.
   */
  private schedulePostRestoreGrowFit(
    delayMs = AUTO_FIT_SUPPRESS_AFTER_UNMAXIMIZE_MS,
    deadlineAt = Date.now() + POST_RESTORE_FIT_MAX_WAIT_MS,
  ): void {
    if (this.unmaximizeFitTimer) {
      clearTimeout(this.unmaximizeFitTimer)
    }
    this.unmaximizeFitTimer = setTimeout(() => {
      this.unmaximizeFitTimer = null
      if (
        !this.mainWindow ||
        this.mainWindow.isDestroyed() ||
        this.isDisposed ||
        this.isClosing ||
        this.isDragging ||
        this.mainWindow.isMaximized() ||
        this.mainWindow.isFullScreen() ||
        this.mainWindow.isMinimized() ||
        this.isRestoreTransitionActive()
      ) {
        return
      }
      if (!this.gameMetrics.hasGameColumn || this.gameMetrics.hasModalOverlay) {
        return
      }
      const now = Date.now()
      if (now >= deadlineAt) {
        return
      }
      if (this.isNativeSizeMoveActive) {
        this.schedulePostRestoreGrowFit(
          Math.min(WINDOW_GEOMETRY_QUIET_MS, Math.max(16, deadlineAt - now)),
          deadlineAt,
        )
        return
      }
      // Restoring from maximize can start a title-bar drag that lasts over a second, so the fixed
      // delay alone would land mid-drag. Writing bounds then resizes the window under the cursor
      // and, on an on-screen window, clamps `x` as well — the relocation this guard exists to
      // prevent, just delayed. Wait for the geometry to go quiet instead.
      const quietFor = now - this.lastUserGeometryAt
      if (quietFor < WINDOW_GEOMETRY_QUIET_MS) {
        this.schedulePostRestoreGrowFit(
          Math.min(WINDOW_GEOMETRY_QUIET_MS - quietFor, Math.max(16, deadlineAt - now)),
          deadlineAt,
        )
        return
      }
      this.syncWindowToLayout({ allowShrink: false })
    }, delayMs)
  }

  /**
   * Remembers when the window last moved or resized on its own, so deferred fits can tell a
   * settled window from one the user is still dragging. Our own `setBounds` writes are ignored:
   * they are not user intent, and counting them would make a fit postpone itself.
   */
  private trackUserGeometryChange(): void {
    if (this.isProgrammaticResize || this.isMatchingProgrammaticResizeEcho()) return
    this.lastUserGeometryAt = Date.now()
  }

  private logIgnoredResize(): void {
    if (!this.diagnosticsSink || !this.mainWindow || this.mainWindow.isDestroyed()) return
    const now = Date.now()
    if (now - this.lastIgnoredResizeLogAt < IGNORED_RESIZE_LOG_INTERVAL_MS) return
    this.lastIgnoredResizeLogAt = now
    const bounds = this.mainWindow.getBounds()
    this.diagnosticsSink({
      category: 'viewport',
      event: 'window-resize-ignored',
      data: { reason: 'size-unchanged', bounds },
    })
  }

  /**
   * Logs main-window moves so a remote report can tell an app-side `setBounds` (which always
   * emits `window-fit`) from something outside the app relocating the window. A jump larger than
   * a drag step is logged regardless of the throttle, because that is the event under suspicion.
   */
  private logWindowMove(): void {
    // This runs on every `move` event, i.e. once per frame while the user drags the window, and
    // diagnostics is off for almost every session. Bail out before the native bounds read so the
    // disabled case costs a boolean check instead of a synchronous call.
    if (!this.diagnosticsSink?.isEnabled()) return
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    const bounds = this.mainWindow.getBounds()
    const previous = this.lastMoveBounds
    this.lastMoveBounds = { ...bounds }
    if (!previous) return
    const dx = bounds.x - previous.x
    const dy = bounds.y - previous.y
    const jump = Math.abs(dx) >= WINDOW_MOVE_JUMP_PX || Math.abs(dy) >= WINDOW_MOVE_JUMP_PX
    const now = Date.now()
    if (!jump && now - this.lastMoveLogAt < WINDOW_MOVE_LOG_INTERVAL_MS) return
    this.lastMoveLogAt = now
    this.diagnosticsSink({
      category: 'viewport',
      event: 'window-move',
      data: { bounds, previous, dx, dy, jump },
    })
  }

  /**
   * Bounds how many layout syncs a single resize storm may trigger. Returns false once the burst
   * budget is exhausted so a self-sustaining setBounds ↔ resize loop cannot creep the window.
   */
  private tryConsumeResizeSyncBudget(): boolean {
    const now = Date.now()
    if (now - this.lastResizeSyncAt > RESIZE_SYNC_BURST_WINDOW_MS) {
      this.resizeSyncBurst = 0
    }
    this.lastResizeSyncAt = now
    this.resizeSyncBurst += 1
    if (this.resizeSyncBurst <= RESIZE_SYNC_BURST_LIMIT) {
      return true
    }
    if (this.resizeSyncBurst === RESIZE_SYNC_BURST_LIMIT + 1) {
      const [contentWidth, contentHeight] = this.mainWindow?.getContentSize() ?? [0, 0]
      this.diagnosticsSink?.({
        category: 'viewport',
        event: 'window-fit-loop-guard',
        data: {
          burst: this.resizeSyncBurst,
          windowMs: RESIZE_SYNC_BURST_WINDOW_MS,
          contentWidth,
          contentHeight,
        },
      })
    }
    return false
  }

  private syncWindowToLayout(options?: { allowShrink?: boolean; fromResizeSettle?: boolean }): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
      this.resizeSettleTimer = null
    }
    if (!options?.fromResizeSettle) {
      this.nonConvergentFit = null
    }

    if (!this.mainWindow.isMaximized() && !this.mainWindow.isFullScreen()) {
      const ctx = this.buildWindowFitPlan(options?.allowShrink ?? true)
      if (ctx) {
        const { plan, frameExtraW, currentBounds, workArea } = ctx
        this.applyMinimumWindowSize(plan.minContentWidth + frameExtraW)

        if (plan.shouldResizeWidth) {
          if (
            this.nonConvergentFit &&
            this.nonConvergentFit.targetContentWidth === plan.targetContentWidth &&
            Math.abs(ctx.contentW - this.nonConvergentFit.observedContentWidth) <=
              WINDOW_FIT_WIDTH_TOLERANCE_PX
          ) {
            this.diagnosticsSink?.({
              category: 'viewport',
              event: 'window-fit-loop-guard',
              data: {
                reason: 'non-convergent',
                targetContentWidth: plan.targetContentWidth,
                contentWidth: ctx.contentW,
                contentHeight: ctx.contentH,
              },
            })
            this.updateViewBounds()
            return
          }
          this.nonConvergentFit = null

          const targetOuterWidth = plan.targetContentWidth + frameExtraW
          const workRight = workArea.x + workArea.width
          const overflowBefore = currentBounds.x + currentBounds.width - workRight
          // Only pull the window back when it was (essentially) inside the work area already. A
          // window parked past the edge keeps its `x`: the fit may change the width, but it must
          // never relocate the window the user just placed.
          const clampedX =
            currentBounds.x + targetOuterWidth > workRight &&
            overflowBefore <= WORK_AREA_OVERFLOW_TOLERANCE_PX
          const targetX = clampedX
            ? Math.max(workArea.x, workRight - targetOuterWidth)
            : currentBounds.x
          // On Windows with `titleBarStyle: 'hidden'`, outer height rounds 1 DIP above contentHeight
          // at fractional DPI (e.g. 1.75x). Passing `currentBounds.height` back into `setBounds`
          // inflates contentHeight by +1 DIP per call; passing `contentH` + 1-shot drift check
          // preserves exact contentHeight across repeated width fits.
          const baseHeight = process.platform === 'win32' ? ctx.contentH : currentBounds.height
          const requestedBounds: Rectangle = {
            x: targetX,
            y: currentBounds.y,
            width: targetOuterWidth,
            height: baseHeight,
          }
          const wasSnappedBeforeFit = this.isWindowSnapped()
          const { boundsAfter, contentSizeAfter } = this.runProgrammaticBoundsWrite(() => {
            this.mainWindow!.setBounds(requestedBounds)
            const [, afterCH] = this.mainWindow!.getContentSize()
            const heightDrift = afterCH - ctx.contentH
            if (heightDrift > 0) {
              const compensatedHeight = Math.max(MIN_WINDOW_HEIGHT, baseHeight - heightDrift)
              if (compensatedHeight < baseHeight) {
                this.mainWindow!.setBounds({
                  ...requestedBounds,
                  height: compensatedHeight,
                })
              }
            }
          }, true)
          this.programmaticNonSnappedBounds = wasSnappedBeforeFit ? null : { ...boundsAfter }
          const distBefore = Math.abs(ctx.contentW - plan.targetContentWidth)
          const distAfter = Math.abs(contentSizeAfter[0] - plan.targetContentWidth)
          if (distAfter > WINDOW_FIT_WIDTH_TOLERANCE_PX && distAfter >= distBefore) {
            this.nonConvergentFit = {
              targetContentWidth: plan.targetContentWidth,
              observedContentWidth: contentSizeAfter[0],
            }
          }
          this.reportWindowFit(ctx, targetOuterWidth, options, {
            requestedBounds,
            boundsAfter,
            contentSizeAfter,
            overflowBefore,
            clampedX,
          })
        }
      }
    }

    this.updateViewBounds()
  }

  /** Only touches the native minimum size when it actually changes, so it cannot re-trigger WM_SIZE. */
  private applyMinimumWindowSize(contentWidth: number): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    const width = Math.max(1, Math.round(contentWidth))
    const height = MIN_WINDOW_HEIGHT
    if (
      this.lastAppliedMinimumSize &&
      this.lastAppliedMinimumSize.width === width &&
      this.lastAppliedMinimumSize.height === height
    ) {
      return
    }
    this.lastAppliedMinimumSize = { width, height }
    this.mainWindow.setMinimumSize(width, height)
  }

  private reportWindowFit(
    ctx: WindowFitContext,
    targetOuterWidth: number,
    options?: { allowShrink?: boolean },
    write?: {
      requestedBounds: Rectangle
      boundsAfter: Rectangle
      contentSizeAfter: [number, number]
      overflowBefore: number
      clampedX: boolean
    },
  ): void {
    if (!this.diagnosticsSink) return
    const display = screen.getDisplayMatching(ctx.currentBounds)
    this.diagnosticsSink({
      category: 'viewport',
      event: 'window-fit',
      data: {
        allowShrink: options?.allowShrink ?? true,
        currentContentWidth: ctx.contentW,
        currentContentHeight: ctx.contentH,
        targetContentWidth: ctx.plan.targetContentWidth,
        currentOuterWidth: ctx.currentBounds.width,
        targetOuterWidth,
        frameExtraW: ctx.frameExtraW,
        outerBounds: ctx.currentBounds,
        requestedBounds: write?.requestedBounds ?? null,
        boundsAfter: write?.boundsAfter ?? null,
        contentSizeAfter: write
          ? { width: write.contentSizeAfter[0], height: write.contentSizeAfter[1] }
          : null,
        heightDelta: write ? write.contentSizeAfter[1] - ctx.contentH : null,
        overflowBefore: write?.overflowBefore ?? null,
        clampedX: write?.clampedX ?? null,
        workArea: ctx.workArea,
        scaleFactor: display.scaleFactor ?? 1,
      },
    })
  }

  private static boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
    if (!a) return false
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  }

  updateViewBounds(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || this.isDragging) {
      return
    }
    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    const layout = computeGameViewportLayout({
      contentWidth,
      contentHeight,
      topBarHeight: TITLE_BAR_HEIGHT,
      leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
      rightWidth: this.rightWidth,
      rightCollapsed: this.rightCollapsed,
      splitterWidth: SPLITTER_WIDTH,
      minCenterWidth: MIN_CENTER_WIDTH,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      webZoomFactor: this.gameZoomFactor,
      minStableGameWidth: this.stableGbfGameWidth,
      metrics: this.gameMetrics,
    })
    if (this.gameMetrics.hasGameColumn && !this.gameMetrics.hasModalOverlay) {
      this.stableGbfGameWidth = Math.max(this.stableGbfGameWidth, layout.gameBounds.width)
    }

    const clipChanged = !WindowManager.boundsEqual(this.lastClipBounds, layout.clipBounds)
    const clipSizeChanged =
      !this.lastClipBounds ||
      this.lastClipBounds.width !== layout.clipBounds.width ||
      this.lastClipBounds.height !== layout.clipBounds.height
    const gameChanged = !WindowManager.boundsEqual(this.lastGameBounds, layout.gameBounds)

    if (clipChanged || gameChanged || clipSizeChanged) {
      this.diagnosticsSink?.({
        category: 'viewport',
        event: 'game-view-bounds',
        data: {
          contentWidth,
          contentHeight,
          rightWidth: this.rightWidth,
          effectiveRightWidth: layout.effectiveRightWidth,
          rightCollapsed: this.rightCollapsed,
          hasGameColumn: this.gameMetrics.hasGameColumn,
          hasModalOverlay: this.gameMetrics.hasModalOverlay,
          previousGameWidth: this.lastGameBounds?.width ?? null,
          nextGameWidth: layout.gameBounds.width,
          gameX: layout.gameBounds.x,
          clipWidth: layout.clipBounds.width,
          clipX: layout.clipBounds.x,
          changed: { clip: clipChanged, game: gameChanged, clipSize: clipSizeChanged },
        },
      })
    }

    if (this.gameClipView && clipChanged) {
      this.gameClipView.setBounds(layout.clipBounds)
    }
    if (this.gameView && this.getAliveGameWebContents()) {
      if (gameChanged) {
        this.gameView.setBounds(layout.gameBounds)
      } else if (clipSizeChanged && process.platform !== 'darwin') {
        // Nudge x by 1px and back so NativeViewHostAura refreshes its clipping_window_ without changing width/height
        this.gameView.setBounds({ ...layout.gameBounds, x: layout.gameBounds.x - 1 })
        this.gameView.setBounds(layout.gameBounds)
      }
    }
    if (this.shellView && !this.shellView.webContents.isDestroyed()) {
      this.shellView.setBounds({
        x: 0,
        y: 0,
        width: Math.max(1, contentWidth),
        height: Math.max(1, contentHeight),
      })
    }

    this.lastClipBounds = { ...layout.clipBounds }
    this.lastGameBounds = { ...layout.gameBounds }
    const hideCenter = this.isDragging || this.onboardingActive || this.gameLoadError !== null
    this.macClipper.sync(this.mainWindow, layout.clipBounds, !hideCenter)
    if (this.shellView) {
      this.macShellHoleClipper.sync(this.mainWindow, layout.clipBounds, !hideCenter)
    }

    if (this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()) {
      const shouldShowSidePanel =
        !this.onboardingActive &&
        !this.rightCollapsed &&
        !this.tarouManageOpen &&
        this.activeTab === 'tarou' &&
        Boolean(this.tarouSidePanelUrl) &&
        layout.effectiveRightWidth > 0
      if (shouldShowSidePanel) {
        this.tarouSidePanelView.setVisible(true)
        const sidePanelBounds: Rectangle = {
          x: Math.max(0, contentWidth - layout.effectiveRightWidth + RIGHT_SPLITTER_INSET),
          y: TITLE_BAR_HEIGHT + RIGHT_HEADER_HEIGHT,
          width: Math.max(1, layout.effectiveRightWidth - RIGHT_SPLITTER_INSET),
          height: Math.max(0, contentHeight - TITLE_BAR_HEIGHT - RIGHT_HEADER_HEIGHT),
        }
        if (!WindowManager.boundsEqual(this.lastSidePanelBounds, sidePanelBounds)) {
          this.tarouSidePanelView.setBounds(sidePanelBounds)
          this.lastSidePanelBounds = sidePanelBounds
        }
      } else {
        this.tarouSidePanelView.setVisible(false)
        this.lastSidePanelBounds = null
      }
    }

    this.syncCenterSlotVisibility()

    this.onOverlayBoundsChanged?.()
  }
}
