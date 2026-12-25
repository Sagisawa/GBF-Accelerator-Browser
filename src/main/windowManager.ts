import path from 'node:path'
import {
  BaseWindow,
  BrowserWindow,
  Menu,
  screen,
  systemPreferences,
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
  ExperimentalSectionId,
  GameEntryId,
  GreeTouchEmulationMode,
  ImmersiveHoverArea,
  ImmersiveToolbarTriggerMode,
  LayoutState,
  PersistedWindowBounds,
  ProfileInfo,
  ToolPanelAttachmentMode,
  TopChromeOrder,
  TopChromeTier,
} from '@shared/types'
import {
  emitDiagnosticsIfEnabled,
  isDiagnosticsSinkEnabled,
  redactUrlForDiagnostics,
} from '@shared/diagnostics'
import { isExternalBrowsingUrl, resolveExternalPageDisplayTitle, sanitizeExternalPageTitle } from '@shared/addressBar'
import { translate } from '@shared/i18n'
import {
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
  isAlwaysOnTopShortcut,
  isFocusAddressBarShortcut,
  isImmersiveModeShortcut,
  isResetWindowOpacityShortcut,
  isWindowsF5ReloadShortcut,
} from '@shared/platform'
import type { DiagnosticsSink } from './diagnostics'
import type { GesturePointerPhase } from './gestureManager'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import { captureWindowBossKeyVisibility } from './lifecycle'
import {
  clampImmersiveHoverDelayMs,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_GREE_FOCUS_EMULATION,
  DEFAULT_GREE_TOUCH_EMULATION_MODE,
  DEFAULT_HOME_PAGE,
  DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  DEFAULT_TOP_CHROME_ORDER,
  DEFAULT_TOP_CHROME_TIER,
  DEFAULT_WINDOW_OPACITY,
  isGreeTouchEmulationInput,
  isMobileGameEntry,
  isTopChromeAddressRowVisible,
  normalizeGreeTouchEmulationMode,
  resolveHomePageUrl,
  sanitizeGameEntry,
  sanitizeHomePage,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type HomePageConfig,
} from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppSettingsManager } from './appSettingsManager'
import { applyWindowIconForTheme, resolveAppIconPath } from './appIcon'
import { applyOpacityToWindow } from './windowOpacityController'
import { MinimizeKeepAliveHost } from './minimizeKeepAliveHost'
import { isPlainJsonObject, readJsonFileWithQuarantine, writeJsonAtomicSync } from './atomicFile'
import { GAME_PARTITION } from './gameSession'
import {
  clampWindowBoundsToWorkArea,
  computeDefaultWindowHeight,
  computeEffectiveTopChromeTier,
  computeGameViewportLayout,
  computeTopChromeExtraHeight,
  LOGIN_FALLBACK_CENTER_WIDTH,
  TOP_ADDRESS_BAR_HEIGHT,
  TOP_BOOKMARK_BAR_HEIGHT,
  TOP_CHROME_MIN_REMAINING_GAME_HEIGHT,
} from './gameViewport'
import { IMMERSIVE_HANDLE_EDGE_MARGIN } from './immersiveHandleOverlay'
import {
  enableMacWindowDragMonitor,
  isMacMouseMoveMonitorActive,
  isMacPrimaryMouseButtonPressed,
  MacViewClipper,
  moveMacWindowByDelta,
  performMacWindowDrag,
  registerMacMouseDragListener,
  registerMacMouseMoveListener,
} from './macClipHelper'
import {
  moveWinWindowByDelta,
  performWinWindowDrag,
  registerWinCursorMoveListener,
  WinSnapMaximizeController,
  type WinMaxButtonState,
} from './winSnapHelper'
import type { ExtensionCompatProfile, ExtensionContextMenuItem } from './extensionCompatProfile'
import { createExtensionSidePanelView } from './extensionSidePanelView'
import {
  TOOL_PANEL_DEFAULT_WIDTH,
  TOOL_PANEL_MAX_WIDTH,
  TOOL_PANEL_MIN_WIDTH,
} from './toolPanelWindow'
import { GameViewController } from './window/gameViewController'
import { TopChromeHeightAnimator } from './window/topChromeAnimator'
import {
  MIN_WINDOW_HEIGHT,
  WindowBoundsController,
  type BoundsControllerHost,
} from './window/windowBoundsController'
import { WindowOverlayCoordinator } from './window/windowOverlayCoordinator'

const LEFT_SIDEBAR_WIDTH = 0
const TITLE_BAR_HEIGHT = 34
const RIGHT_HEADER_HEIGHT = 44
const RIGHT_SPLITTER_INSET = 4
const SPLITTER_WIDTH = 0
const MIN_RIGHT_WIDTH = TOOL_PANEL_MIN_WIDTH
const MAX_RIGHT_WIDTH = TOOL_PANEL_MAX_WIDTH
const MIN_CENTER_WIDTH = 320
const MIN_PERSISTED_WINDOW_SIZE = 200
const DEFAULT_GAME_COLUMN_ESTIMATE = 480
const IMMERSIVE_HOVER_POLL_MS = 100
const IMMERSIVE_TOOLBAR_HIDE_DELAY_MS = 200
const IMMERSIVE_HOVER_HOTZONE_MIN_WIDTH = 140
const IMMERSIVE_HOVER_HOTZONE_MAX_WIDTH = 320
const IMMERSIVE_HOVER_HOTZONE_RATIO = 0.4
const IMMERSIVE_HOVER_TOP_OUTER_TOLERANCE_PX = 8
const IMMERSIVE_HOVER_TOP_INNER_PX = 4
const MAIN_WINDOW_DRAG_THRESHOLD_PX = 4
// Ignore Windows DWM invisible resize border overhang (<= 8 DIP per edge; <= 16 DIP
// across both edges for full-width/full-height snaps) when checking whether a restored
// snapped window was meaningfully clamped by a display change.
const RESTORED_SNAPPED_CLAMP_TOLERANCE_PX = 8
const RESTORED_SNAPPED_SIZE_CLAMP_TOLERANCE_PX = RESTORED_SNAPPED_CLAMP_TOLERANCE_PX * 2

function isRestoredSnapSignificantlyClamped(saved: Rectangle, restored: Rectangle): boolean {
  return (
    Math.abs(saved.x - restored.x) > RESTORED_SNAPPED_CLAMP_TOLERANCE_PX ||
    Math.abs(saved.y - restored.y) > RESTORED_SNAPPED_CLAMP_TOLERANCE_PX ||
    Math.abs(saved.width - restored.width) > RESTORED_SNAPPED_SIZE_CLAMP_TOLERANCE_PX ||
    Math.abs(saved.height - restored.height) > RESTORED_SNAPPED_SIZE_CLAMP_TOLERANCE_PX
  )
}
/**
 * Leading + trailing throttle for the main window's OS title. Countdown / marquee pages rewrite
 * `<title>` several times per second; the first update of a burst applies immediately.
 */
const WINDOW_TITLE_SYNC_THROTTLE_MS = 120

function getWindowBgForTheme(theme: AppTheme): string {
  return theme === 'light' ? '#eef2f7' : '#0a101c'
}

interface PersistedLayout {
  rightWidth: number
  activeTab: ActiveRightTab
  rightCollapsed: boolean
  detachedPanelMigrated?: boolean
  greeTouchOffDefaultMigrated?: boolean
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
  isMuted?: boolean
  skipRaidAnimCss?: boolean
  greeTouchEmulation?: GreeTouchEmulationMode | boolean
  greeFocusEmulation?: boolean
  windowBounds?: PersistedWindowBounds
  gameZoomFactor?: number
  alwaysOnTop?: boolean
  immersiveMode?: boolean
}

export interface ToolPanelDelegate {
  getWindow(): BaseWindow | null
  getWebContents(): WebContents | null
  getPrimarySidePanelWebContents?(): WebContents | null
  /** @deprecated use getPrimarySidePanelWebContents */
  getTarouSidePanelWebContents?(): WebContents | null
  getSidePanelInfo(): { mounted: boolean; url: string | null }
  show(options?: { focus?: boolean }): void
  hide(): void
  setPanelWidth(width: number): void
  setActiveTabState(tab: ActiveRightTab, sidePanelManageOpen: boolean): void
  mountPrimarySidePanel?(sidePanelUrl: string | null, gameSession: Session): void
  /** @deprecated use mountPrimarySidePanel */
  mountTarouSidePanel?(sidePanelUrl: string | null, gameSession: Session): void
  unmountPrimarySidePanel?(keepUrl?: boolean): void
  /** @deprecated use unmountPrimarySidePanel */
  unmountTarouSidePanel?(keepUrl?: boolean): void
  setPrimarySidePanelAudioEnabled?(enabled: boolean): void
  /** @deprecated use setPrimarySidePanelAudioEnabled */
  setTarouSoundEnabled?(enabled: boolean): void
  syncGameMuted(muted: boolean): void
  playAudioInSidePanel(audioUrl: string, volume?: number): void
  setKeepRunningInBackground(enabled: boolean): void
  syncAlwaysOnTop(alwaysOnTop: boolean): void
  syncOpacity?(opacity: number): void
  setTheme(theme: AppTheme): void
  setLanguage(language: AppLanguage): void
  setProfile(profile: ProfileInfo): void
  setGameEntry(entry: GameEntryId): void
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
  getExtensionCompatProfile?: () => ExtensionCompatProfile | null
  onCompanionOpenRequested?: (url?: string) => void
  onAlwaysOnTopChanged?: (alwaysOnTop: boolean) => void
  initialWindowOpacity?: number
  onWindowFocusChanged?: (focused: boolean) => void
  onDisplayMetricsChanged?: () => void
  onGreeAuthPreconnectRequested?: () => void
  /** Passive favicon capture for external pages opened in the main game view. */
  onPageFaviconUpdated?: (
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ) => void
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
  if (obj.width < MIN_PERSISTED_WINDOW_SIZE || obj.height < MIN_PERSISTED_WINDOW_SIZE) {
    return undefined
  }
  return {
    x: Math.round(obj.x),
    y: Math.round(obj.y),
    width: Math.round(obj.width),
    height: Math.round(obj.height),
    isMaximized: Boolean(obj.isMaximized),
    ...(obj.wasSnapped === true ? { wasSnapped: true } : {}),
  }
}

export class WindowManager {
  private mainWindow: BaseWindow | null = null
  private shellView: WebContentsView | null = null
  private toolPanelDelegate: ToolPanelDelegate | null = null
  private inlineToolPanelView: WebContentsView | null = null
  private lastInlineToolPanelBounds: Rectangle | null = null
  private inlinePrimarySidePanelView: WebContentsView | null = null
  private inlinePrimarySidePanelUrl: string | null = null
  private primarySidePanelUrl: string | null = null
  private sidePanelSession: Session | null = null
  private lastInlineSidePanelBounds: Rectangle | null = null
  private draggingPreviewRightWidth: number | null = null
  private toolPanelAttachment: ToolPanelAttachmentMode = 'detached'
  private readonly profileDataDir: string
  private readonly layoutPath: string
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly partition: string
  private readonly macShellHoleClipper = new MacViewClipper('main-shell', { isHole: true })
  private readonly winSnapCtrl = new WinSnapMaximizeController()
  private readonly overlayCoord = new WindowOverlayCoordinator()
  private readonly boundsCtrl: WindowBoundsController
  private readonly gameViewCtrl: GameViewController
  private readonly minimizeKeepAlive: MinimizeKeepAliveHost

  private profile: ProfileInfo
  private rightWidth = TOOL_PANEL_DEFAULT_WIDTH
  private activeTab: ActiveRightTab = 'tarou'
  private rightCollapsed = false
  private detachedPanelMigrated = false
  private greeTouchOffDefaultMigrated = false
  private mobageBarVisible = false
  private gbfSubmenuVisible = false
  /** GREE SP only: controls when mouse input is translated into touch events (see MobileTouchEmulationController). */
  private greeTouchEmulation: GreeTouchEmulationMode = DEFAULT_GREE_TOUCH_EMULATION_MODE
  /** Companion windows own their own controllers; they are told to re-derive on every change. */
  private companionTouchEmulationSync:
    | ((options?: { reloadOnDisable?: boolean }) => void)
    | null = null
  /** GREE SP only: CDP focus emulation so audio keeps playing while unfocused/minimized. */
  private greeFocusEmulation = DEFAULT_GREE_FOCUS_EMULATION
  private companionFocusEmulationSync: (() => void) | null = null
  private isClosing = false
  private isDisposed = false
  private isDragging = false
  private onboardingActive = false
  private theme: AppTheme = 'light'
  private readonly appSettingsManager?: AppSettingsManager
  private language: AppLanguage = 'zh'
  private primarySidePanelAudioEnabled = false
  private gameEntry: GameEntryId = DEFAULT_GAME_ENTRY
  private homePage: HomePageConfig = { ...DEFAULT_HOME_PAGE }
  private startupShownAtMs: number | null = null
  private startupShellLoadedAtMs: number | null = null
  private sidePanelManageOpen = false
  private alwaysOnTop = false
  private windowOpacity = 1
  private keepRunningInBackground = true
  private overlayPersistentWhenUnfocused = true
  private wasVisibleBeforeBossKey = false
  private wasMinimizedBeforeBossKey = false
  private wasFullScreenHideViaAppBeforeBossKey = false
  private wasMutedBeforeBossKey = false
  private bossKeyMutedOverride = false
  private isFullScreen = false
  private isMaximized = false
  private immersiveMode = false
  private immersiveToolbarRevealed = false
  private immersiveToolbarTrigger: ImmersiveToolbarTriggerMode = 'handle'
  private immersiveHoverDelayMs = DEFAULT_IMMERSIVE_HOVER_DELAY_MS
  private immersiveHoverArea: ImmersiveHoverArea = 'center'
  private topChromeTier: TopChromeTier = DEFAULT_TOP_CHROME_TIER
  private resolvedTopChromeTier: TopChromeTier = DEFAULT_TOP_CHROME_TIER
  private topChromeOrder: TopChromeOrder = DEFAULT_TOP_CHROME_ORDER
  private readonly topChromeAnimator: TopChromeHeightAnimator
  private topChromeOverrideExtraHeight: number | null = null
  private topChromeDragActive = false
  private topChromePinnedGameHeight: number | null = null
  private immersiveHandleDragging = false
  private activeMainWindowDrag: {
    startCursor: { x: number; y: number }
    startBounds: Rectangle
    startContentHeight: number
    canMove: boolean
    moved: boolean
    nativeDrag: boolean
  } | null = null
  private unregisterMacWindowDragListener: (() => void) | null = null
  private macNativeWindowDragWatchTimer: NodeJS.Timeout | null = null
  private isToolbarMenuOpen = false
  private addressBarFocused = false
  private shellHoverActive = false
  private inlineToolPanelHoverActive = false
  private lastMacTrafficLightsVisible: boolean | null = null
  private immersiveHoverTimer: NodeJS.Timeout | null = null
  private immersiveHoverDwellTimer: NodeJS.Timeout | null = null
  private immersiveToolbarHideTimer: NodeJS.Timeout | null = null
  private unregisterImmersiveCursorListener: (() => void) | null = null
  private immersiveHoverEnterAt: number | null = null
  private immersiveToolbarLeaveAt: number | null = null
  private lastEffectiveRightWidth = 0

  private onGameWebContentsCreated?: (wc: WebContents) => void
  private onShouldSuppressContextMenu?: () => boolean
  private onDeferContextMenu?: (
    showMenu: () => void,
    options?: { deferOnMouseDown?: boolean },
  ) => boolean
  private onIsGestureEnabled?: () => boolean
  private onGesturePointerEvent?: (phase: GesturePointerPhase) => void
  private onGestureCancel?: () => void
  private onOverlayBoundsChanged?: () => void
  private onNativeDragEnded?: () => void
  private onBeforeInputEvent?: (input: Electron.Input, source: 'game' | 'shell') => boolean
  private isBuiltInF5ReloadDisabled?: () => boolean
  private onBeforeMouseEvent?: (mouse: Electron.MouseInputEvent, source: 'game' | 'shell') => boolean
  private onBookmarkAppCommand?: (baseKey: '鼠标侧键1' | '鼠标侧键2') => boolean
  private onGameInputFocusReset?: () => void
  private onContextMenuAction?: (
    menuItemId: string,
    extra: { srcUrl?: string; pageUrl?: string },
    extensionId?: string,
  ) => void
  private onCompanionOpenRequested?: (url?: string) => void
  private onAlwaysOnTopChanged?: (alwaysOnTop: boolean) => void
  private onWindowFocusChanged?: (focused: boolean) => void
  private onDisplayMetricsChanged?: () => void
  private cleanupScreenDisplayListeners: (() => void) | null = null
  private onGreeAuthPreconnectRequested?: () => void
  private onPageFaviconUpdated?: (
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ) => void
  private onToastNotification?: (payload: { title: string; message: string }) => void
  private getExtensionCompatProfile?: () => ExtensionCompatProfile | null
  private diagnosticsSink?: DiagnosticsSink
  /**
   * `<title>` of the external document shown in the game view. Empty on GBF-family pages, which
   * always use the branded window title.
   */
  private externalPageTitle = ''
  /** Last OS window title actually applied, so identical updates never reach DWM/WM. */
  private lastAppliedWindowTitle = ''
  private windowTitleSyncTimer: NodeJS.Timeout | null = null
  private windowTitleSyncPending = false

  private readonly boundsHost: BoundsControllerHost = {
    getMainWindow: () => this.mainWindow,
    getLayoutInputs: () => {
      const inline = this.toolPanelAttachment === 'inline'
      return {
        titleBarHeight: this.getEffectiveTopBarHeight(),
        leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
        rightWidth: inline ? this.rightWidth : 0,
        minRightWidth: inline ? MIN_RIGHT_WIDTH : 0,
        maxRightWidth: inline ? MAX_RIGHT_WIDTH : 0,
        rightCollapsed: inline ? this.rightCollapsed : true,
        splitterWidth: SPLITTER_WIDTH,
        minCenterWidth: MIN_CENTER_WIDTH,
        mobageBarVisible: this.mobageBarVisible,
        gbfSubmenuVisible: this.gbfSubmenuVisible,
        gameZoomFactor: this.gameViewCtrl.getGameZoomFactor(),
        stableGbfGameWidth: this.gameViewCtrl.getStableGbfGameWidth(),
        mobileViewportMode: isMobileGameEntry(this.gameEntry),
        metrics: this.gameViewCtrl.getGameMetrics(),
        isDragging: this.isDragging,
        onboardingActive: this.onboardingActive,
      }
    },
    isClosingOrDisposed: () => this.isClosing || this.isDisposed,
    onRightWidthDragged: (nextWidth) => {
      if (this.toolPanelAttachment !== 'inline') return
      this.rightWidth = nextWidth
      this.emitLayoutState()
    },
    onNativeSizeMoveEnd: () => {
      if (!this.immersiveHoverTimer) {
        this.evaluateImmersiveHover()
      }
    },
    saveLayout: () => this.savePersistedLayout(),
    updateViewBounds: () => this.updateViewBounds(),
  }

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
    this.onboardingActive = options.appSettingsManager
      ? !options.appSettingsManager.getSettings().onboardingCompleted
      : false
    this.appSettingsManager = options.appSettingsManager
    this.theme = options.appSettingsManager?.getSettings().theme ?? 'light'
    this.language = options.appSettingsManager?.getSettings().language ?? 'zh'
    this.keepRunningInBackground =
      options.appSettingsManager?.getSettings().keepRunningInBackground ?? true
    this.overlayPersistentWhenUnfocused =
      options.appSettingsManager?.getSettings().overlayPersistentWhenUnfocused ?? true
    this.toolPanelAttachment =
      options.appSettingsManager?.getSettings().toolPanelAttachment ?? 'detached'
    this.immersiveToolbarTrigger =
      options.appSettingsManager?.getSettings().immersiveToolbarTrigger ?? 'handle'
    this.immersiveHoverDelayMs = clampImmersiveHoverDelayMs(
      options.appSettingsManager?.getSettings().immersiveHoverDelayMs,
    )
    this.immersiveHoverArea =
      options.appSettingsManager?.getSettings().immersiveHoverArea === 'full' ? 'full' : 'center'
    this.topChromeTier = sanitizeTopChromeTier(
      options.appSettingsManager?.getSettings().topChromeTier,
    )
    this.topChromeOrder = sanitizeTopChromeOrder(
      options.appSettingsManager?.getSettings().topChromeOrder,
    )
    this.onCompanionOpenRequested = options.onCompanionOpenRequested
    this.onAlwaysOnTopChanged = options.onAlwaysOnTopChanged
    if (typeof options.initialWindowOpacity === 'number' && Number.isFinite(options.initialWindowOpacity)) {
      this.windowOpacity = options.initialWindowOpacity
    }
    this.onWindowFocusChanged = options.onWindowFocusChanged
    this.onDisplayMetricsChanged = options.onDisplayMetricsChanged
    this.getExtensionCompatProfile = options.getExtensionCompatProfile
    this.onGreeAuthPreconnectRequested = options.onGreeAuthPreconnectRequested
    this.onPageFaviconUpdated = options.onPageFaviconUpdated
    this.diagnosticsSink = options.diagnosticsSink
    this.minimizeKeepAlive = new MinimizeKeepAliveHost({
      label: 'main',
      diagnosticsSink: this.diagnosticsSink,
    })

    this.boundsCtrl = new WindowBoundsController({
      diagnosticsSink: this.diagnosticsSink,
      syncDirectResizeMinContentWidth: (win, minContentWidthDip) =>
        this.winSnapCtrl.syncDirectResizeMinContentWidth(win, minContentWidthDip),
    })
    this.topChromeAnimator = new TopChromeHeightAnimator({
      onFrame: (extraHeight) => this.applyTopChromeMotionFrame(extraHeight, true),
      onComplete: () => {
        this.topChromeOverrideExtraHeight = null
        this.topChromeDragActive = false
        this.topChromePinnedGameHeight = null
        if (this.isClosing || this.isDisposed) return
        this.updateViewBounds()
        this.sendTopChromeMotion(null, false)
      },
    })
    this.gameViewCtrl = new GameViewController({
      partition: this.partition,
      preloadDir: this.preloadDir,
      initialUrl: resolveHomePageUrl(this.homePage, this.gameEntry),
      diagnosticsSink: this.diagnosticsSink,
      callbacks: {
        getMainWindow: () => this.mainWindow,
        getDefaultEntryUrl: () => this.getDefaultEntryUrl(),
        isClosingOrDisposed: () => this.isClosing || this.isDisposed,
        getTheme: () => this.theme,
        getLanguage: () => this.language,
        getTrackpadSwipeConfig: () =>
          this.appSettingsManager?.getTrackpadSwipeConfig?.() ?? {
            enabled: false,
            backDirection: 'left',
          },
        getAlwaysOnTop: () => this.alwaysOnTop,
        getKeepRunningInBackground: () => this.keepRunningInBackground,
        getTarouAudioMuted: () => this.gameViewCtrl.isMutedState() || !this.primarySidePanelAudioEnabled,
        setTarouSidePanelMuted: (muted) => {
          const sideWc = this.getPrimarySidePanelWebContents()
          if (sideWc) sideWc.setAudioMuted(muted)
        },
        trackPopupWindow: (popup, opts) =>
          this.overlayCoord.trackPopupWindow(popup, {
            isClosingOrDisposed: this.isClosing || this.isDisposed,
            alwaysOnTop: this.alwaysOnTop,
            windowOpacity: this.windowOpacity,
            usesAppIcon: opts?.usesAppIcon,
          }),
        onBeforeInputEvent: (input, source) => {
          if (this.handleBuiltInShortcut(input)) return true
          if (this.onBeforeInputEvent?.(input, source)) return true
          if (source === 'game' && this.handleGameF5ReloadShortcut(input)) return true
          return false
        },
        onBeforeMouseEvent: (mouse, source) => {
          if (source === 'game' && mouse.type === 'mouseDown') {
            this.addressBarFocused = false
          }
          if (
            source === 'game' &&
            (this.shellHoverActive || this.inlineToolPanelHoverActive) &&
            (mouse.type === 'mouseMove' ||
              mouse.type === 'mouseEnter' ||
              mouse.type === 'mouseDown')
          ) {
            this.clearShellHoverState({ includeInlinePanel: true })
          }
          return this.onBeforeMouseEvent?.(mouse, source) ?? false
        },
        onShouldSuppressContextMenu: () => this.onShouldSuppressContextMenu?.() ?? false,
        onDeferContextMenu: (showMenu, options) =>
          this.onDeferContextMenu?.(showMenu, options) ?? false,
        isGestureEnabled: () => this.onIsGestureEnabled?.() ?? true,
        onGesturePointerEvent: (phase) => this.onGesturePointerEvent?.(phase),
        onGestureCancel: () => this.onGestureCancel?.(),
        onGameInputFocusReset: () => this.onGameInputFocusReset?.(),
        onOverlayBoundsChanged: () => this.onOverlayBoundsChanged?.(),
        onGameWebContentsCreated: (wc) => {
          wc.on('focus', () => {
            this.addressBarFocused = false
          })
          this.onGameWebContentsCreated?.(wc)
        },
        onContextMenuAction: (id, extra, extensionId) =>
          this.onContextMenuAction?.(id, extra, extensionId),
        onCompanionOpenRequested: (url) => this.onCompanionOpenRequested?.(url),
        onToastNotification: (payload) => this.onToastNotification?.(payload),
        onGameMetricsChanged: (_prevHasGameColumn, prevHoleWidth, options) => {
          const suppressShrink = Boolean(options?.suppressShrink)
          this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
            allowShrink: !suppressShrink && !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow),
          })
          if (this.getGameHoleWidth() !== prevHoleWidth) {
            this.emitLayoutState()
          }
        },
        getMobageBarVisible: () => this.mobageBarVisible,
        getGbfSubmenuVisible: () => this.gbfSubmenuVisible,
        getMobileViewportMode: () => isMobileGameEntry(this.gameEntry),
        onGreeAuthPreconnectRequested: () => this.onGreeAuthPreconnectRequested?.(),
        onPageFaviconUpdated: (pageUrl, favicons, session) =>
          this.onPageFaviconUpdated?.(pageUrl, favicons, session),
        onPageTitleUpdated: (title, explicitSet) => {
          const currentUrl = this.gameViewCtrl.getCurrentUrl()
          if (!isExternalBrowsingUrl(currentUrl)) return
          // `explicitSet === false` means the title was inferred from the URL; treat it as empty
          // so the host label is used, exactly like the companion window does.
          const nextTitle = explicitSet ? sanitizeExternalPageTitle(title) : ''
          if (nextTitle === this.externalPageTitle) return
          this.externalPageTitle = nextTitle
          this.scheduleMainWindowTitleSync()
        },
        onMainFrameNavigated: (_url, restoredTitle) => {
          // The committed document owns its own title from here on; cancel any queued trailing
          // sync from the outgoing document so the new page's first title applies immediately.
          this.clearMainWindowTitleSyncTimer()
          this.externalPageTitle = restoredTitle
          this.syncMainWindowTitle()
        },
        onReloadMetricsSettled: (committedMetrics) => {
          if (committedMetrics) {
            this.updateGameMetrics(committedMetrics)
            return
          }
          this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
            allowShrink: !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow),
          })
        },
        onStateChanged: () => this.emitLayoutState(),
        onSyncVisibility: () => this.syncCenterSlotVisibility(),
        onUpdateViewBounds: () => this.updateViewBounds(),
        onZoomCommitted: () => this.commitZoomLayout(),
      },
    })

    this.loadPersistedLayout()
  }

  setToolPanelDelegate(delegate: ToolPanelDelegate | null): void {
    this.toolPanelDelegate = delegate
    if (delegate) {
      delegate.setProfile(this.profile)
      delegate.setTheme(this.theme)
      delegate.setLanguage(this.language)
      delegate.setGameEntry(this.gameEntry)
      delegate.setKeepRunningInBackground(this.keepRunningInBackground)
      delegate.syncAlwaysOnTop(this.alwaysOnTop)
      delegate.syncOpacity?.(this.windowOpacity)
      this.setDelegatePrimarySidePanelAudioEnabled(this.primarySidePanelAudioEnabled, delegate)
      delegate.setActiveTabState(this.activeTab, this.sidePanelManageOpen)
    }
  }

  private getDelegatePrimarySidePanelWebContents(
    delegate = this.toolPanelDelegate,
  ): WebContents | null {
    const fn = delegate?.getPrimarySidePanelWebContents ?? delegate?.getTarouSidePanelWebContents
    return fn ? fn.call(delegate) : null
  }

  private mountDelegatePrimarySidePanel(
    sidePanelUrl: string | null,
    gameSession: Session,
    delegate = this.toolPanelDelegate,
  ): void {
    const fn = delegate?.mountPrimarySidePanel ?? delegate?.mountTarouSidePanel
    fn?.call(delegate, sidePanelUrl, gameSession)
  }

  private unmountDelegatePrimarySidePanel(
    keepUrl = false,
    delegate = this.toolPanelDelegate,
  ): void {
    const fn = delegate?.unmountPrimarySidePanel ?? delegate?.unmountTarouSidePanel
    fn?.call(delegate, keepUrl)
  }

  private setDelegatePrimarySidePanelAudioEnabled(
    enabled: boolean,
    delegate = this.toolPanelDelegate,
  ): void {
    const fn = delegate?.setPrimarySidePanelAudioEnabled ?? delegate?.setTarouSoundEnabled
    fn?.call(delegate, enabled)
  }

  trackPopupWindow(popup: BrowserWindow, options?: { usesAppIcon?: boolean }): void {
    this.overlayCoord.trackPopupWindow(popup, {
      isClosingOrDisposed: this.isClosing || this.isDisposed,
      alwaysOnTop: this.alwaysOnTop,
      windowOpacity: this.windowOpacity,
      usesAppIcon: options?.usesAppIcon,
    })
  }

  setOnGameWebContentsCreated(cb: (wc: WebContents) => void): void {
    this.onGameWebContentsCreated = cb
  }
  setOnShouldSuppressContextMenu(cb: () => boolean): void {
    this.onShouldSuppressContextMenu = cb
  }
  setOnDeferContextMenu(
    cb: (showMenu: () => void, options?: { deferOnMouseDown?: boolean }) => boolean,
  ): void {
    this.onDeferContextMenu = cb
  }
  setOnIsGestureEnabled(cb: () => boolean): void {
    this.onIsGestureEnabled = cb
  }
  setOnGesturePointerEvent(cb: (phase: GesturePointerPhase) => void): void {
    this.onGesturePointerEvent = cb
  }
  setOnGestureCancel(cb: () => void): void {
    this.onGestureCancel = cb
  }

  private cancelActiveGesture(): void {
    this.gameViewCtrl.resetBeforeMouseGesture()
    this.onGestureCancel?.()
  }
  setOnOverlayBoundsChanged(cb: () => void): void {
    this.onOverlayBoundsChanged = cb
  }
  setOnNativeDragEnded(cb: () => void): void {
    this.onNativeDragEnded = cb
  }
  setOnBeforeInputEvent(cb: (input: Electron.Input, source: 'game' | 'shell') => boolean): void {
    this.onBeforeInputEvent = cb
  }
  setIsBuiltInF5ReloadDisabled(cb: () => boolean): void {
    this.isBuiltInF5ReloadDisabled = cb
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
    cb: (
      menuItemId: string,
      extra: { srcUrl?: string; pageUrl?: string },
      extensionId?: string,
    ) => void,
  ): void {
    this.onContextMenuAction = cb
  }
  setOnToastNotification(cb: (payload: { title: string; message: string }) => void): void {
    this.onToastNotification = cb
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.language, key, params)
  }
  setOnCompanionOpenRequested(cb: (url?: string) => void): void {
    this.onCompanionOpenRequested = cb
  }
  setOnAlwaysOnTopChanged(cb: (alwaysOnTop: boolean) => void): void {
    this.onAlwaysOnTopChanged = cb
  }

  setExtensionContextMenuItems(
    extensionId: string | undefined,
    items: ExtensionContextMenuItem[],
    extensionName?: string,
  ): void {
    this.gameViewCtrl.setExtensionContextMenuItems(extensionId, items, extensionName)
  }

  /** @deprecated use setExtensionContextMenuItems */
  setTarouContextMenuItems(items: ExtensionContextMenuItem[], extensionName?: string): void {
    this.gameViewCtrl.setExtensionContextMenuItems(undefined, items, extensionName)
  }

  private buildWindowTitle(): string {
    return this.profile.isDefault
      ? 'GBF Accelerator Browser'
      : `GBF Accel Browser · ${this.profile.name}`
  }

  /**
   * OS title actually applied to the main window.
   *
   * External pages are rare here (they only appear via "open in main window"), but when they do
   * the taskbar / Alt+Tab entry should name the page, matching Chrome's
   * `<page title> - Google Chrome`. GBF-family pages keep the branded title untouched.
   */
  private buildEffectiveWindowTitle(): string {
    const base = this.buildWindowTitle()
    const currentUrl = this.gameViewCtrl.getCurrentUrl()
    if (!isExternalBrowsingUrl(currentUrl)) return base
    const pageLabel = resolveExternalPageDisplayTitle({
      currentUrl,
      pageTitle: this.externalPageTitle,
      fallbackTitle: '',
    })
    return pageLabel ? `${pageLabel} - ${base}` : base
  }

  private syncMainWindowTitle(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    const nextTitle = this.buildEffectiveWindowTitle()
    if (nextTitle === this.lastAppliedWindowTitle) return
    this.lastAppliedWindowTitle = nextTitle
    this.mainWindow.setTitle(nextTitle)
  }

  /** Leading + trailing throttled title sync (see `WINDOW_TITLE_SYNC_THROTTLE_MS`). */
  private scheduleMainWindowTitleSync(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (this.windowTitleSyncTimer) {
      this.windowTitleSyncPending = true
      return
    }
    this.syncMainWindowTitle()
    this.windowTitleSyncTimer = setTimeout(() => {
      this.windowTitleSyncTimer = null
      if (!this.windowTitleSyncPending) return
      this.windowTitleSyncPending = false
      this.scheduleMainWindowTitleSync()
    }, WINDOW_TITLE_SYNC_THROTTLE_MS)
    this.windowTitleSyncTimer.unref?.()
  }

  private clearMainWindowTitleSyncTimer(): void {
    if (this.windowTitleSyncTimer) {
      clearTimeout(this.windowTitleSyncTimer)
      this.windowTitleSyncTimer = null
    }
    this.windowTitleSyncPending = false
  }

  setProfile(profile: ProfileInfo): void {
    this.profile = { ...profile }
    this.syncMainWindowTitle()
    this.toolPanelDelegate?.setProfile(this.profile)
    this.emitLayoutState()
  }

  private loadPersistedLayout(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedLayout>>(this.layoutPath, {
      isValid: isPlainJsonObject,
    })
    if (result.status === 'corrupt') {
      emitDiagnosticsIfEnabled(this.diagnosticsSink, {
        category: 'app',
        event: 'layout-storage-corrupt',
        message: `${result.report.filePath} (${result.report.reason})`,
        data: { quarantinedPath: result.report.quarantinedPath },
      })
      emitDiagnosticsIfEnabled(this.diagnosticsSink, {
        category: 'viewport',
        event: 'layout-loaded',
        data: {
          profileId: this.profile.id,
          status: result.status,
          savedBounds: null,
        },
      })
      this.detachedPanelMigrated = true
      this.greeTouchOffDefaultMigrated = true
      return
    }
    if (result.status !== 'ok') {
      this.detachedPanelMigrated = true
      this.greeTouchOffDefaultMigrated = true
      emitDiagnosticsIfEnabled(this.diagnosticsSink, {
        category: 'viewport',
        event: 'layout-loaded',
        data: {
          profileId: this.profile.id,
          status: result.status,
          savedBounds: null,
        },
      })
      return
    }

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
      if (typeof data.isMuted === 'boolean') {
        this.gameViewCtrl.setMutedState(data.isMuted)
      }
      if (typeof data.skipRaidAnimCss === 'boolean') {
        void this.gameViewCtrl.setSkipRaidAnimCss(data.skipRaidAnimCss)
      }
      const needsGreeTouchOffMigration = data.greeTouchOffDefaultMigrated !== true
      if (needsGreeTouchOffMigration) {
        // One-time upgrade migration: GREE game views now pass `--blink-settings=maxTouchPoints=0`
        // so native mouse works directly; move existing layouts once to the `'off'` default,
        // then persist any subsequent user choice verbatim.
        this.greeTouchEmulation = DEFAULT_GREE_TOUCH_EMULATION_MODE
      } else if (isGreeTouchEmulationInput(data.greeTouchEmulation)) {
        this.greeTouchEmulation = normalizeGreeTouchEmulationMode(data.greeTouchEmulation)
      }
      this.greeTouchOffDefaultMigrated = true
      this.applyGreeTouchEmulation()
      if (typeof data.greeFocusEmulation === 'boolean') {
        this.greeFocusEmulation = data.greeFocusEmulation
      }
      this.applyGreeFocusEmulation()
      const rawWindowBounds = sanitizePersistedWindowBounds(data.windowBounds)
      const restoredBounds = rawWindowBounds ? { ...rawWindowBounds } : undefined
      const needsDetachedPanelMigration = data.detachedPanelMigrated !== true
      if (
        needsDetachedPanelMigration &&
        this.toolPanelAttachment !== 'inline' &&
        restoredBounds &&
        !restoredBounds.isMaximized &&
        !this.rightCollapsed
      ) {
        restoredBounds.width = Math.max(420, restoredBounds.width - this.rightWidth)
      }
      this.detachedPanelMigrated = true
      this.boundsCtrl.setPersistedWindowBounds(restoredBounds)
      this.gameViewCtrl.setGameZoomFactorValue(data.gameZoomFactor ?? DEFAULT_GAME_ZOOM_FACTOR)
      this.alwaysOnTop = typeof data.alwaysOnTop === 'boolean' ? data.alwaysOnTop : false
      this.immersiveMode = typeof data.immersiveMode === 'boolean' ? data.immersiveMode : false
      if (isDiagnosticsSinkEnabled(this.diagnosticsSink)) {
        emitDiagnosticsIfEnabled(this.diagnosticsSink, {
          category: 'viewport',
          event: 'layout-loaded',
          data: {
            profileId: this.profile.id,
            status: 'ok',
            rightWidth: this.rightWidth,
            activeTab: this.activeTab,
            rightCollapsed: this.rightCollapsed,
            toolPanelAttachment: this.toolPanelAttachment,
            mobageBarVisible: this.mobageBarVisible,
            gbfSubmenuVisible: this.gbfSubmenuVisible,
            isMuted: this.gameViewCtrl.isMutedState(),
            skipRaidAnimCss: this.gameViewCtrl.isSkipRaidAnimEnabled(),
            greeTouchEmulation: this.greeTouchEmulation,
            greeFocusEmulation: this.greeFocusEmulation,
            gameZoomFactor: this.gameViewCtrl.getGameZoomFactor(),
            alwaysOnTop: this.alwaysOnTop,
            immersiveMode: this.immersiveMode,
            ...(needsDetachedPanelMigration ? { rawWindowBounds: rawWindowBounds ?? null } : {}),
            savedBounds: restoredBounds ? { ...restoredBounds } : null,
            windowBoundsRejected: data.windowBounds !== undefined && rawWindowBounds === undefined,
            detachedPanelMigrationApplied: needsDetachedPanelMigration,
            greeTouchOffMigrationApplied: needsGreeTouchOffMigration,
          },
        })
      }
      if (needsDetachedPanelMigration || needsGreeTouchOffMigration) {
        this.savePersistedLayout()
      }
    } catch (err) {
      this.detachedPanelMigrated = true
      this.greeTouchOffDefaultMigrated = true
      this.diagnosticsSink?.({
        category: 'app',
        event: 'layout-restore-failed',
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private savePersistedLayout(force = false): void {
    try {
      const persistedBounds = this.boundsCtrl.getPersistedWindowBounds()
      const payload: PersistedLayout = {
        rightWidth: this.rightWidth,
        activeTab: this.activeTab,
        rightCollapsed: this.rightCollapsed,
        detachedPanelMigrated: this.detachedPanelMigrated,
        greeTouchOffDefaultMigrated: this.greeTouchOffDefaultMigrated,
        mobageBarVisible: this.mobageBarVisible,
        gbfSubmenuVisible: this.gbfSubmenuVisible,
        isMuted: this.getPersistedMuteState(),
        skipRaidAnimCss: this.gameViewCtrl.isSkipRaidAnimEnabled(),
        greeTouchEmulation: this.greeTouchEmulation,
        greeFocusEmulation: this.greeFocusEmulation,
        gameZoomFactor: this.gameViewCtrl.getGameZoomFactor(),
        alwaysOnTop: this.alwaysOnTop,
        immersiveMode: this.immersiveMode,
        ...(persistedBounds ? { windowBounds: persistedBounds } : {}),
      }
      writeJsonAtomicSync(this.layoutPath, payload, 2, force ? { force: true } : undefined)
    } catch (err) {
      this.diagnosticsSink?.({
        category: 'error',
        event: 'layout-save-failed',
        message: err instanceof Error ? err.message : String(err),
      })
    }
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

  private usesInlineToolPanelView(): boolean {
    return process.platform !== 'darwin'
  }

  getInlineToolPanelWebContents(): WebContents | null {
    const wc = this.inlineToolPanelView?.webContents
    return wc && !wc.isDestroyed() ? wc : null
  }

  getInlineToolPanelBounds(): Rectangle | null {
    if (!this.inlineToolPanelView || this.inlineToolPanelView.webContents.isDestroyed()) {
      return null
    }
    return this.lastInlineToolPanelBounds ? { ...this.lastInlineToolPanelBounds } : null
  }

  isInlineToolPanel(): boolean {
    return this.toolPanelAttachment === 'inline'
  }

  getGameView(): WebContentsView | null {
    return this.gameViewCtrl.getGameView()
  }

  getPrimarySidePanelWebContents(): WebContents | null {
    if (this.toolPanelAttachment === 'inline') {
      const wc = this.inlinePrimarySidePanelView?.webContents
      return wc && !wc.isDestroyed() ? wc : null
    }
    return this.getDelegatePrimarySidePanelWebContents()
  }

  /** @deprecated use getPrimarySidePanelWebContents */
  getTarouSidePanelWebContents(): WebContents | null {
    return this.getPrimarySidePanelWebContents()
  }

  ownsWebContents(wc: WebContents): boolean {
    const shellWc = this.getShellWebContents()
    if (shellWc && shellWc === wc) return true
    const inlinePanelWc = this.getInlineToolPanelWebContents()
    if (inlinePanelWc && inlinePanelWc === wc) return true
    const gameView = this.gameViewCtrl.getGameView()
    if (gameView && !gameView.webContents.isDestroyed() && gameView.webContents === wc) {
      return true
    }
    const inlineSideWc = this.inlinePrimarySidePanelView?.webContents
    if (inlineSideWc && !inlineSideWc.isDestroyed() && inlineSideWc === wc) {
      return true
    }
    return false
  }

  /** Re-evaluates the trackpad-swipe setting so no native monitor runs while it is off. */
  setTrackpadSwipeEnabled(): void {
    this.gameViewCtrl.setTrackpadSwipeEnabled()
  }

  getAliveGameWebContents(): WebContents | null {
    return this.gameViewCtrl.getAliveGameWebContents()
  }

  getGameTabInfo(): { id: number; windowId: number; url: string; title: string } {
    return this.gameViewCtrl.getGameTabInfo()
  }

  getGameClipScreenBounds(): Rectangle | null {
    const clip = this.gameViewCtrl.getGameClipView()?.getBounds() ?? this.gameViewCtrl.getLastClipBounds()
    return WindowOverlayCoordinator.getGameClipScreenBounds(this.mainWindow, clip)
  }

  getImmersiveToolbarTrigger(): ImmersiveToolbarTriggerMode {
    return this.immersiveToolbarTrigger
  }

  setImmersiveToolbarTrigger(mode: ImmersiveToolbarTriggerMode): void {
    const next: ImmersiveToolbarTriggerMode =
      mode === 'hover' || mode === 'shortcut' ? mode : 'handle'
    if (this.immersiveToolbarTrigger === next) return
    this.immersiveToolbarTrigger = next
    this.immersiveHoverEnterAt = null
    this.syncImmersiveHoverWatch()
    this.onOverlayBoundsChanged?.()
  }

  setImmersiveHoverDelayMs(delayMs: number): void {
    const next = clampImmersiveHoverDelayMs(delayMs)
    if (this.immersiveHoverDelayMs === next) return
    this.immersiveHoverDelayMs = next
    this.immersiveHoverEnterAt = null
    this.clearImmersiveHoverDwellTimer()
    if (!this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
  }

  setImmersiveHoverArea(area: ImmersiveHoverArea): void {
    const next: ImmersiveHoverArea = area === 'full' ? 'full' : 'center'
    if (this.immersiveHoverArea === next) return
    this.immersiveHoverArea = next
    this.immersiveHoverEnterAt = null
    this.clearImmersiveHoverDwellTimer()
    if (!this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
  }

  setImmersiveHandleDragging(dragging: boolean): void {
    this.immersiveHandleDragging = Boolean(dragging)
    this.immersiveHoverEnterAt = null
    this.clearImmersiveHoverDwellTimer()
    if (!this.immersiveHandleDragging && !this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
  }

  private shouldReduceTopChromeMotion(): boolean {
    try {
      return Boolean(systemPreferences?.getAnimationSettings?.()?.prefersReducedMotion)
    } catch {
      return false
    }
  }

  private sendTopChromeMotion(extraHeight: number | null, animating: boolean): void {
    const shellWc = this.getShellWebContents()
    if (shellWc && !shellWc.isDestroyed()) {
      shellWc.send(IPC_CHANNELS.LAYOUT_TOP_CHROME_MOTION, { extraHeight, animating })
    }
  }

  private computeMaxAllowedTopChromeExtraHeight(
    contentHeight: number,
    titleBarHeight: number,
  ): number {
    if (
      this.onboardingActive ||
      titleBarHeight <= 0 ||
      !Number.isFinite(contentHeight) ||
      contentHeight <= 0
    ) {
      return 0
    }
    const maxByHeight = Math.max(
      0,
      contentHeight - titleBarHeight - TOP_CHROME_MIN_REMAINING_GAME_HEIGHT,
    )
    return Math.min(TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT, maxByHeight)
  }

  private hasActiveTopChromeMotion(): boolean {
    return (
      this.topChromeAnimator.isAnimating() ||
      this.topChromeDragActive ||
      this.topChromeOverrideExtraHeight !== null ||
      this.topChromePinnedGameHeight !== null
    )
  }

  private stopTopChromeMotion(options?: { notifyRenderer?: boolean }): void {
    const hadActive = this.hasActiveTopChromeMotion()
    this.topChromeAnimator.cancel()
    this.topChromeOverrideExtraHeight = null
    this.topChromeDragActive = false
    this.topChromePinnedGameHeight = null
    if (hadActive && options?.notifyRenderer !== false) {
      this.sendTopChromeMotion(null, false)
    }
  }

  private applyTopChromeMotionFrame(rawExtraHeight: number, notifyRenderer: boolean): void {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      this.isDragging ||
      this.isClosing ||
      this.isDisposed
    ) {
      return
    }
    const [, contentHeight] = this.mainWindow.getContentSize()
    const titleBarHeight = this.getEffectiveTitleBarHeight()
    const maxExtra = this.computeMaxAllowedTopChromeExtraHeight(contentHeight, titleBarHeight)
    const clamped = Math.min(maxExtra, Math.max(0, rawExtraHeight))
    const prevRounded =
      this.topChromeOverrideExtraHeight !== null
        ? Math.round(this.topChromeOverrideExtraHeight)
        : null
    const nextRounded = Math.round(clamped)
    this.topChromeOverrideExtraHeight = clamped
    if (prevRounded !== nextRounded) {
      this.updateViewBounds({ motionTick: true })
    }
    if (notifyRenderer) {
      this.sendTopChromeMotion(clamped, true)
    }
  }

  private applyTopChromeTransition(prevExtra: number, options?: { animate?: boolean }): void {
    const canAnimate =
      Boolean(options?.animate) &&
      !this.shouldReduceTopChromeMotion() &&
      !this.onboardingActive &&
      !this.isDragging &&
      !this.isClosing &&
      !this.isDisposed &&
      Boolean(
        this.mainWindow && !this.mainWindow.isDestroyed() && !this.mainWindow.isMinimized(),
      ) &&
      this.getEffectiveTitleBarHeight() > 0

    if (!canAnimate) {
      const hadActive = this.hasActiveTopChromeMotion()
      this.stopTopChromeMotion({ notifyRenderer: false })
      this.updateViewBounds()
      this.emitLayoutState()
      if (hadActive) {
        this.sendTopChromeMotion(null, false)
      }
      return
    }

    const [, contentHeight] = this.mainWindow!.getContentSize()
    const resolved = this.resolveTopChromeLayout(contentHeight)
    this.resolvedTopChromeTier = resolved.topChromeTier
    const targetExtra = computeTopChromeExtraHeight(resolved.topChromeTier, this.topChromeOrder)
    this.topChromeDragActive = false
    // Skip animating sub-4px height deltas (e.g. swapping 34px address-first <-> 32px
    // bookmarks-first at Tier 1), which would otherwise mount a 2px sliver of the hidden row.
    if (Math.abs(targetExtra - prevExtra) < 4) {
      const hadActive = this.hasActiveTopChromeMotion()
      this.stopTopChromeMotion({ notifyRenderer: false })
      this.updateViewBounds()
      this.emitLayoutState()
      if (hadActive) {
        this.sendTopChromeMotion(null, false)
      }
      return
    }

    const minExtra = Math.round(Math.min(prevExtra, targetExtra))
    this.topChromePinnedGameHeight = Math.max(
      1,
      contentHeight - (resolved.titleBarHeight + minExtra),
    )
    this.topChromeAnimator.animate(prevExtra, targetExtra)
    this.emitLayoutState()
  }

  syncTopChromeLayout(
    order: TopChromeOrder,
    tier: TopChromeTier,
    options?: { animate?: boolean },
  ): void {
    const nextOrder = sanitizeTopChromeOrder(order)
    const nextTier = sanitizeTopChromeTier(tier)
    const unchanged = this.topChromeOrder === nextOrder && this.topChromeTier === nextTier
    const hasPendingOverride =
      this.topChromeDragActive ||
      this.topChromeOverrideExtraHeight !== null ||
      this.topChromeAnimator.isAnimating()
    if (unchanged && !hasPendingOverride) {
      return
    }
    const prevExtra =
      this.topChromeOverrideExtraHeight ??
      computeTopChromeExtraHeight(this.resolvedTopChromeTier, this.topChromeOrder)
    this.topChromeOrder = nextOrder
    this.topChromeTier = nextTier
    this.applyTopChromeTransition(prevExtra, options)
  }

  setTopChromeTier(tier: TopChromeTier, options?: { animate?: boolean }): void {
    this.syncTopChromeLayout(this.topChromeOrder, tier, options)
  }

  setTopChromeOrder(order: TopChromeOrder, options?: { animate?: boolean }): void {
    this.syncTopChromeLayout(order, this.topChromeTier, options)
  }

  setTopChromeDragPreview(extraHeight: number | null, options?: { animateBack?: boolean }): void {
    if (extraHeight === null) {
      if (!this.topChromeDragActive && this.topChromeOverrideExtraHeight === null) {
        return
      }
      this.topChromeDragActive = false
      if (this.topChromeAnimator.isAnimating()) {
        return
      }
      if (
        !this.mainWindow ||
        this.mainWindow.isDestroyed() ||
        this.onboardingActive ||
        this.getEffectiveTitleBarHeight() === 0
      ) {
        this.stopTopChromeMotion()
        this.updateViewBounds()
        return
      }
      const fromPx =
        this.topChromeOverrideExtraHeight ??
        computeTopChromeExtraHeight(this.resolvedTopChromeTier, this.topChromeOrder)
      const targetPx = computeTopChromeExtraHeight(this.resolvedTopChromeTier, this.topChromeOrder)
      if (
        options?.animateBack &&
        !this.shouldReduceTopChromeMotion() &&
        Math.abs(targetPx - fromPx) >= 0.5
      ) {
        const [, contentHeight] = this.mainWindow.getContentSize()
        const titleBarHeight = this.getEffectiveTitleBarHeight()
        const minExtra = Math.round(Math.min(fromPx, targetPx))
        this.topChromePinnedGameHeight = Math.max(1, contentHeight - (titleBarHeight + minExtra))
        this.topChromeAnimator.animate(fromPx, targetPx)
        return
      }
      this.stopTopChromeMotion()
      this.updateViewBounds()
      return
    }

    if (
      typeof extraHeight !== 'number' ||
      !Number.isFinite(extraHeight) ||
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.onboardingActive ||
      this.isDragging ||
      this.isClosing ||
      this.isDisposed
    ) {
      return
    }
    const titleBarHeight = this.getEffectiveTitleBarHeight()
    if (titleBarHeight === 0) {
      return
    }
    this.topChromeAnimator.cancel()
    this.topChromeDragActive = true
    if (this.topChromePinnedGameHeight === null) {
      const [, contentHeight] = this.mainWindow.getContentSize()
      this.topChromePinnedGameHeight = Math.max(1, contentHeight - titleBarHeight)
    }
    this.applyTopChromeMotionFrame(extraHeight, false)
  }

  private getImmersiveTopZoneBounds(contentBounds: Rectangle): Rectangle {
    if (this.toolPanelAttachment !== 'inline' || this.rightCollapsed) {
      return contentBounds
    }
    const reservedRight =
      this.lastEffectiveRightWidth > 0
        ? this.lastEffectiveRightWidth
        : Math.min(this.rightWidth, Math.max(0, contentBounds.width - MIN_CENTER_WIDTH))
    const width = Math.max(1, contentBounds.width - reservedRight)
    return {
      x: contentBounds.x,
      y: contentBounds.y,
      width,
      height: contentBounds.height,
    }
  }

  getImmersiveHandleAnchorBounds(): Rectangle | null {
    if (
      !this.immersiveMode ||
      this.immersiveToolbarRevealed ||
      this.onboardingActive ||
      this.isDragging ||
      this.isClosing ||
      this.isDisposed
    ) {
      return null
    }
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      !this.mainWindow.isVisible()
    ) {
      return null
    }
    if (
      this.immersiveToolbarTrigger !== 'handle' &&
      (this.mainWindow.isMaximized() || this.mainWindow.isFullScreen())
    ) {
      return null
    }
    return this.getImmersiveTopZoneBounds(this.mainWindow.getContentBounds())
  }

  syncWinNativeTopDragBand(dragAreaHeightPx: number): boolean {
    if (!this.winSnapCtrl.supportsTopDragBand()) return false
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return false

    const [contentWidth] = this.mainWindow.getContentSize()
    const isMaximized =
      typeof this.mainWindow.isMaximized === 'function' ? this.mainWindow.isMaximized() : false
    const active =
      this.immersiveMode &&
      !this.immersiveToolbarRevealed &&
      !this.onboardingActive &&
      !this.isFullScreen &&
      !isMaximized &&
      dragAreaHeightPx > 0
    const zone = this.getImmersiveTopZoneBounds(this.mainWindow.getContentBounds())
    const edgeMargin = zone.width >= 160 ? IMMERSIVE_HANDLE_EDGE_MARGIN : 0
    const reservedRight = Math.max(0, contentWidth - zone.width)

    this.winSnapCtrl.syncTopDragBand(this.mainWindow, {
      contentWidth,
      dragAreaHeight: active ? dragAreaHeightPx : 0,
      leftMargin: active ? edgeMargin : 0,
      rightMargin: active ? reservedRight + edgeMargin : 0,
      enabled: active,
    })
    return true
  }

  getTopToastAnchorBounds(): Rectangle | null {
    const clipBounds = this.getGameClipScreenBounds()
    if (clipBounds) {
      return clipBounds
    }
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      !this.mainWindow.isVisible()
    ) {
      return null
    }
    const content = this.mainWindow.getContentBounds()
    const topOffset = this.getEffectiveTopBarHeight()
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

  setOverlayPersistentWhenUnfocused(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.overlayPersistentWhenUnfocused === next) return
    this.overlayPersistentWhenUnfocused = next
    this.onOverlayBoundsChanged?.()
  }

  shouldShowGameOverlay(): boolean {
    return WindowOverlayCoordinator.shouldShowOverlay({
      mainWindow: this.mainWindow,
      overlayPersistentWhenUnfocused: this.overlayPersistentWhenUnfocused,
      isDragging: this.isDragging,
      onboardingActive: this.onboardingActive,
      hasGameLoadError: this.gameViewCtrl.getGameLoadError() !== null,
      clipScreenBounds: this.getGameClipScreenBounds(),
      metrics: this.gameViewCtrl.getGameMetrics(),
      requireGameColumn: true,
    })
  }

  shouldShowFloatingBallOverlay(): boolean {
    return WindowOverlayCoordinator.shouldShowOverlay({
      mainWindow: this.mainWindow,
      overlayPersistentWhenUnfocused: this.overlayPersistentWhenUnfocused,
      isDragging: this.isDragging,
      onboardingActive: this.onboardingActive,
      hasGameLoadError: this.gameViewCtrl.getGameLoadError() !== null,
      clipScreenBounds: this.getGameClipScreenBounds(),
      requireGameColumn: false,
    })
  }

  getEffectiveGameScale(): number {
    return this.gameViewCtrl.getEffectiveGameScale()
  }

  private focusToolPanelWindow(): void {
    if (this.toolPanelAttachment !== 'inline') {
      const panelWin = this.toolPanelDelegate?.getWindow()
      if (panelWin && !panelWin.isDestroyed()) {
        if (panelWin.isMinimized()) {
          panelWin.restore()
        }
        panelWin.focus()
        return
      }
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore()
      }
      this.mainWindow.focus()
    }
    if (this.toolPanelAttachment === 'inline') {
      const inlinePanelWc = this.getInlineToolPanelWebContents()
      if (inlinePanelWc && typeof inlinePanelWc.focus === 'function') {
        inlinePanelWc.focus()
      }
    }
  }

  private sendToToolPanel(channel: string, payload?: unknown): void {
    const targetWc =
      this.toolPanelAttachment === 'inline'
        ? this.getInlineToolPanelWebContents() ?? this.getShellWebContents()
        : this.toolPanelDelegate?.getWebContents() ?? this.getShellWebContents()
    if (!targetWc || (typeof targetWc.isDestroyed === 'function' && targetWc.isDestroyed())) return
    // A freshly created detached or inline panel may still be loading; deliver once its renderer is ready.
    if (typeof targetWc.isLoading === 'function' && targetWc.isLoading()) {
      targetWc.once('did-finish-load', () => {
        if (!targetWc.isDestroyed()) targetWc.send(channel, payload)
      })
      return
    }
    targetWc.send(channel, payload)
  }

  openBookmarkManager(target?: number | 'top-bar'): void {
    this.setActiveTab('bookmarks')
    this.focusToolPanelWindow()
    this.sendToToolPanel(IPC_CHANNELS.BOOKMARK_OPEN_MANAGER, target)
  }

  openFloatingBallSettings(): void {
    this.setActiveTab('floatingBall')
    this.focusToolPanelWindow()
  }

  openImmersiveSettings(): void {
    this.openExperimentalSection('immersive')
  }

  openCompanionSettings(): void {
    this.openExperimentalSection('companion')
  }

  openQuickSitesSettings(): void {
    this.openBookmarkManager('top-bar')
  }

  openExperimentalSection(section: ExperimentalSectionId): void {
    this.setActiveTab('experimental')
    this.focusToolPanelWindow()
    this.sendToToolPanel(IPC_CHANNELS.EXPERIMENTAL_FOCUS_SECTION, section)
  }

  getSidePanelInfo(): { mounted: boolean; url: string | null } {
    if (this.toolPanelAttachment === 'inline') {
      const wc = this.inlinePrimarySidePanelView?.webContents
      // In inline mode, collapsing or switching tabs hides the side panel view via
      // `setVisible(false)` without destroying it; keep reporting it as mounted while its
      // WebContents is alive so extensions querying `runtime.getContexts()` do not assume
      // the panel closed and discard persisted tab bindings.
      const mounted = Boolean(
        !this.isDisposed &&
          !this.isClosing &&
          wc &&
          !wc.isDestroyed() &&
          this.primarySidePanelUrl,
      )
      return {
        mounted,
        url: mounted ? this.primarySidePanelUrl : null,
      }
    }
    return this.toolPanelDelegate?.getSidePanelInfo() ?? { mounted: false, url: null }
  }

  setPrimarySidePanelAudioEnabled(enabled: boolean): void {
    this.primarySidePanelAudioEnabled = Boolean(enabled)
    const inlineWc = this.inlinePrimarySidePanelView?.webContents
    if (inlineWc && !inlineWc.isDestroyed()) {
      inlineWc.setAudioMuted(this.gameViewCtrl.isMutedState() || !this.primarySidePanelAudioEnabled)
    }
    this.setDelegatePrimarySidePanelAudioEnabled(this.primarySidePanelAudioEnabled)
  }

  /** @deprecated use setPrimarySidePanelAudioEnabled */
  setTarouSoundEnabled(enabled: boolean): void {
    this.setPrimarySidePanelAudioEnabled(enabled)
  }

  playAudioFallback(audioUrl: string, volume = 1): void {
    if (!this.primarySidePanelAudioEnabled || this.gameViewCtrl.isMutedState()) return
    const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
    if (safeVolume <= 0) return
    const wc = this.getShellWebContents()
    if (!wc || wc.isDestroyed()) return
    void wc
      .executeJavaScript(
        `(() => { const a = new Audio(${JSON.stringify(audioUrl)}); a.volume = ${safeVolume}; void a.play().catch(() => {}); })()`,
      )
      .catch(() => {})
  }

  playAudioInSidePanel(audioUrl: string, volume = 1): void {
    if (!this.primarySidePanelAudioEnabled || this.gameViewCtrl.isMutedState()) return
    if (this.toolPanelAttachment === 'inline') {
      const inlineWc = this.inlinePrimarySidePanelView?.webContents
      if (inlineWc && !inlineWc.isDestroyed()) {
        const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
        if (safeVolume <= 0) return
        void inlineWc
          .executeJavaScript(
            `(() => { const a = new Audio(${JSON.stringify(audioUrl)}); a.volume = ${safeVolume}; void a.play().catch(() => {}); })()`,
          )
          .catch(() => {})
        return
      }
      this.playAudioFallback(audioUrl, volume)
      return
    }
    if (this.toolPanelDelegate) {
      this.toolPanelDelegate.playAudioInSidePanel(audioUrl, volume)
      return
    }
    this.playAudioFallback(audioUrl, volume)
  }

  private getDefaultEntryUrl(): string {
    return resolveHomePageUrl(this.homePage, this.gameEntry)
  }

  private getGameHoleWidth(): number | null {
    return this.gameViewCtrl.getGameHoleWidth(
      this.mobageBarVisible,
      this.gbfSubmenuVisible,
      isMobileGameEntry(this.gameEntry),
    )
  }

  private isScrollXAnomaly(): boolean {
    const metrics = this.gameViewCtrl.getGameMetrics()
    return Boolean(metrics.hasGameColumn && (metrics.scrollX ?? 0) > 2)
  }

  private getEffectiveTitleBarHeight(): number {
    if (this.onboardingActive) return TITLE_BAR_HEIGHT
    return this.immersiveMode && !this.immersiveToolbarRevealed ? 0 : TITLE_BAR_HEIGHT
  }

  getEffectiveTopBarHeight(): number {
    const titleBarHeight = this.getEffectiveTitleBarHeight()
    if (titleBarHeight === 0) return 0
    const extra =
      this.topChromeOverrideExtraHeight !== null
        ? Math.round(this.topChromeOverrideExtraHeight)
        : computeTopChromeExtraHeight(this.resolvedTopChromeTier, this.topChromeOrder)
    return titleBarHeight + extra
  }

  getTopBookmarkBarBottomY(): number {
    const titleBarHeight = this.getEffectiveTitleBarHeight()
    if (titleBarHeight === 0) return 0
    if (
      this.topChromeOrder === 'bookmarks-first' &&
      this.resolvedTopChromeTier >= 1 &&
      this.topChromeOverrideExtraHeight === null
    ) {
      return titleBarHeight + TOP_BOOKMARK_BAR_HEIGHT
    }
    return this.getEffectiveTopBarHeight()
  }

  getTopAddressBarBottomY(): number {
    const titleBarHeight = this.getEffectiveTitleBarHeight()
    if (titleBarHeight === 0) return 0
    if (!isTopChromeAddressRowVisible(this.resolvedTopChromeTier, this.topChromeOrder)) {
      return titleBarHeight
    }
    if (this.topChromeOrder === 'address-first' && this.topChromeOverrideExtraHeight === null) {
      return titleBarHeight + TOP_ADDRESS_BAR_HEIGHT
    }
    return this.getEffectiveTopBarHeight()
  }

  private resolveTopChromeLayout(contentHeight: number): {
    titleBarHeight: number
    topChromeTier: TopChromeTier
    topBarHeight: number
  } {
    const titleBarHeight = this.getEffectiveTitleBarHeight()
    const immersiveHidden = !this.onboardingActive && titleBarHeight === 0
    const minimizedOrEmpty =
      Boolean(this.mainWindow?.isMinimized()) || !Number.isFinite(contentHeight) || contentHeight <= 0
    if (minimizedOrEmpty) {
      const preservedTier: TopChromeTier =
        this.onboardingActive || immersiveHidden ? 0 : this.resolvedTopChromeTier
      return {
        titleBarHeight,
        topChromeTier: preservedTier,
        topBarHeight:
          titleBarHeight + computeTopChromeExtraHeight(preservedTier, this.topChromeOrder),
      }
    }

    const topChromeTier = computeEffectiveTopChromeTier({
      tier: this.topChromeTier,
      order: this.topChromeOrder,
      contentHeight,
      titleBarHeight,
      onboardingActive: this.onboardingActive,
      immersiveHidden,
    })

    return {
      titleBarHeight,
      topChromeTier,
      topBarHeight:
        titleBarHeight + computeTopChromeExtraHeight(topChromeTier, this.topChromeOrder),
    }
  }

  private handleBuiltInShortcut(input: Electron.Input): boolean {
    if (isImmersiveModeShortcut(input, process.platform)) {
      this.toggleImmersiveMode()
      return true
    }
    if (isResetWindowOpacityShortcut(input, process.platform)) {
      this.resetWindowOpacity({ fromShortcut: true })
      return true
    }
    if (!this.onboardingActive && isAlwaysOnTopShortcut(input, process.platform)) {
      this.toggleAlwaysOnTop({ fromShortcut: true })
      return true
    }
    if (!this.onboardingActive && isFocusAddressBarShortcut(input, process.platform)) {
      this.focusAddressBar()
      return true
    }
    return false
  }

  private handleGameF5ReloadShortcut(input: Electron.Input): boolean {
    if (!isWindowsF5ReloadShortcut(input, process.platform)) return false
    if (this.onboardingActive || this.isBuiltInF5ReloadDisabled?.()) return false
    this.reload()
    return true
  }

  getLayoutState(): LayoutState {
    return {
      rightWidth: this.rightWidth,
      activeTab: this.activeTab,
      rightCollapsed: this.rightCollapsed,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      isMuted: this.gameViewCtrl.isMutedState(),
      isDevToolsOpen: this.gameViewCtrl.isDevToolsOpenState(),
      currentUrl: this.gameViewCtrl.getCurrentUrl(),
      tarouManageOpen: this.sidePanelManageOpen,
      skipRaidAnimCss: this.gameViewCtrl.isSkipRaidAnimEnabled(),
      greeTouchEmulation: this.greeTouchEmulation,
      greeFocusEmulation: this.greeFocusEmulation,
      gameZoomFactor: this.gameViewCtrl.getGameZoomFactor(),
      alwaysOnTop: this.alwaysOnTop,
      isFullScreen: this.isFullScreen,
      isMaximized: this.isMaximized,
      immersiveMode: this.immersiveMode,
      immersiveToolbarRevealed: this.immersiveToolbarRevealed,
      topChromeTier: this.resolvedTopChromeTier,
      topChromeOrder: this.topChromeOrder,
      scrollXAnomaly: this.isScrollXAnomaly(),
      gameHoleWidth: this.getGameHoleWidth(),
      isDragging: this.isDragging,
      gameEntry: this.gameEntry,
      profileId: this.profile.id,
      profileName: this.profile.name,
      profileColor: this.profile.color,
      gameLoadError: this.gameViewCtrl.getGameLoadError(),
      isStarting: this.gameViewCtrl.isStartupPending(),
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

  private clearInlineToolPanelHoverState(): void {
    if (!this.inlineToolPanelHoverActive) return
    this.inlineToolPanelHoverActive = false
    const shellWc = this.getShellWebContents()
    const inlinePanelWc = this.getInlineToolPanelWebContents()
    if (
      inlinePanelWc &&
      inlinePanelWc !== shellWc &&
      typeof inlinePanelWc.sendInputEvent === 'function'
    ) {
      inlinePanelWc.sendInputEvent({ type: 'mouseMove', x: -1, y: -1 })
      inlinePanelWc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
    }
  }

  private clearShellHoverState(options?: { includeInlinePanel?: boolean }): void {
    this.shellHoverActive = false
    const wc = this.getShellWebContents()
    if (wc && typeof wc.sendInputEvent === 'function') {
      wc.sendInputEvent({ type: 'mouseMove', x: -1, y: -1 })
      wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
    }
    if (options?.includeInlinePanel) {
      this.clearInlineToolPanelHoverState()
    }
  }

  private attachShellWebContents(wc: Electron.WebContents, label: 'mac-shell' | 'shell'): void {
    wc.on('before-input-event', (event, input) => {
      if (this.handleBuiltInShortcut(input) || this.onBeforeInputEvent?.(input, 'shell')) {
        event.preventDefault()
      }
    })
    wc.on('before-mouse-event', (_event, mouse) => {
      if (mouse.x < 0 || mouse.y < 0) return
      if (mouse.type === 'mouseMove' || mouse.type === 'mouseEnter') {
        this.shellHoverActive = true
        this.clearInlineToolPanelHoverState()
      } else if (mouse.type === 'mouseLeave') {
        this.shellHoverActive = false
      }
    })
    this.attachDiagnosticsToShellWebContents(wc, label)
    wc.once('did-finish-load', () => this.recordStartupMark('shell-loaded'))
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

  private syncMacTrafficLightVisibility(): void {
    if (process.platform !== 'darwin') return
    const win = this.mainWindow
    if (!win || win.isDestroyed() || typeof win.setWindowButtonVisibility !== 'function') {
      return
    }
    // Keep window buttons enabled in macOS fullscreen (AppKit auto-hides them with the menu bar).
    const shouldShow =
      this.isFullScreen || !this.immersiveMode || this.immersiveToolbarRevealed || this.onboardingActive
    if (this.lastMacTrafficLightsVisible === shouldShow) {
      return
    }
    this.lastMacTrafficLightsVisible = shouldShow
    win.setWindowButtonVisibility(shouldShow)
  }

  private emitLayoutState(): void {
    const state = this.getLayoutState()
    const shellWc = this.getShellWebContents()
    if (shellWc) {
      shellWc.send(IPC_CHANNELS.GAME_STATE_CHANGED, state)
    }
    const inlinePanelWc = this.getInlineToolPanelWebContents()
    if (inlinePanelWc && inlinePanelWc !== shellWc) {
      inlinePanelWc.send(IPC_CHANNELS.GAME_STATE_CHANGED, state)
    }
    const panelWc = this.toolPanelDelegate?.getWebContents()
    if (panelWc && panelWc !== shellWc && panelWc !== inlinePanelWc) {
      panelWc.send(IPC_CHANNELS.GAME_STATE_CHANGED, state)
    }
  }

  private emitWinMaxButtonState(state: WinMaxButtonState): void {
    const shellWc = this.getShellWebContents()
    if (shellWc) {
      shellWc.send(IPC_CHANNELS.WINDOW_MAX_BUTTON_STATE, state)
    }
  }

  syncOverlaysAlwaysOnTop(): void {
    this.overlayCoord.syncAlwaysOnTop(this.mainWindow, this.alwaysOnTop)
    this.toolPanelDelegate?.syncAlwaysOnTop(this.alwaysOnTop)
  }

  setWindowOpacity(opacity: number): void {
    this.windowOpacity = opacity
    applyOpacityToWindow(this.mainWindow, opacity)
    this.overlayCoord.syncOpacity(this.mainWindow, opacity)
    this.toolPanelDelegate?.syncOpacity?.(opacity)
  }

  resetWindowOpacity(options?: { fromShortcut?: boolean }): boolean {
    if (this.isClosing || this.isDisposed) return false
    const currentOpacity =
      this.appSettingsManager?.getSettings().windowOpacity ?? this.windowOpacity
    if (currentOpacity >= DEFAULT_WINDOW_OPACITY - 0.001) {
      return false
    }
    if (this.appSettingsManager) {
      this.appSettingsManager.setWindowOpacity(DEFAULT_WINDOW_OPACITY)
    }
    this.setWindowOpacity(DEFAULT_WINDOW_OPACITY)
    if (options?.fromShortcut) {
      this.onToastNotification?.({
        title: this.t('menus.toolbar.windowOpacityToastTitle'),
        message: this.t('menus.toolbar.windowOpacityRestoredToast'),
      })
    }
    return true
  }

  isOnboardingActive(): boolean {
    return this.onboardingActive
  }

  setOnboardingActive(active: boolean): void {
    const next = Boolean(active)
    if (this.onboardingActive === next) return
    this.stopTopChromeMotion()
    this.onboardingActive = next
    if (next) {
      this.boundsCtrl.clearInlineExpandSnapshot()
      this.boundsCtrl.clearRestoredSnappedHold()
      const wasRevealed = this.immersiveToolbarRevealed
      this.immersiveToolbarRevealed = false
      this.endMainWindowDrag({ force: true })
      this.cancelActiveGesture()
      if (this.toolPanelAttachment !== 'inline') {
        this.toolPanelDelegate?.hide()
      }
      this.syncCenterSlotVisibility()
      this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink: false })
      this.updateViewBounds()
      this.syncMacTrafficLightVisibility()
      this.syncImmersiveHoverWatch()
      if (wasRevealed) {
        this.emitLayoutState()
      }
    } else {
      this.syncCenterSlotVisibility()
      this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
        allowShrink: !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow),
      })
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
      this.updateViewBounds()
      this.syncMacTrafficLightVisibility()
      this.syncImmersiveHoverWatch()
      if (this.toolPanelAttachment !== 'inline' && !this.rightCollapsed) {
        this.toolPanelDelegate?.show({ focus: false })
      }
    }
    this.onOverlayBoundsChanged?.()
  }

  setTheme(theme: AppTheme): void {
    const next: AppTheme = theme === 'light' ? 'light' : 'dark'
    if (this.theme === next) return
    this.theme = next
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setBackgroundColor(getWindowBgForTheme(next))
      applyWindowIconForTheme(this.mainWindow, next)
    }
    if (this.inlineToolPanelView && !this.inlineToolPanelView.webContents.isDestroyed()) {
      this.inlineToolPanelView.setBackgroundColor(getWindowBgForTheme(next))
    }
    this.overlayCoord.setTheme(next)
    this.toolPanelDelegate?.setTheme(next)
    this.gameViewCtrl.syncTrackpadSwipeOverlay()
  }

  setLanguage(language: AppLanguage): void {
    this.language = language === 'ja' || language === 'en' ? language : 'zh'
    this.toolPanelDelegate?.setLanguage(this.language)
  }

  setHomePage(homePage: HomePageConfig): void {
    this.homePage = sanitizeHomePage(homePage)
    this.gameViewCtrl.setCurrentUrl(this.getDefaultEntryUrl())
  }

  syncGameUserAgent(ua: string): void {
    this.gameViewCtrl.setUserAgent(ua)
  }

  setGameEntry(entry: GameEntryId, options?: { navigateIfChanged?: boolean }): void {
    const prevEntry = this.gameEntry
    const next = sanitizeGameEntry(entry)
    const changed = prevEntry !== next
    const mobileChanged = isMobileGameEntry(prevEntry) !== isMobileGameEntry(next)
    this.gameEntry = next
    this.toolPanelDelegate?.setGameEntry(next)
    if (changed) {
      this.boundsCtrl.clearInlineExpandSnapshot()
      if (mobileChanged) {
        this.gameViewCtrl.resetStableViewportWidth()
        void this.gameViewCtrl.setMobileScrollbarHidden(isMobileGameEntry(next))
        this.applyGreeTouchEmulation({ entrySwitch: true })
        this.applyGreeFocusEmulation()
        this.updateViewBounds()
      }
      this.emitLayoutState()
      if (options?.navigateIfChanged) {
        const targetUrl = this.getDefaultEntryUrl()
        if (this.gameViewCtrl.isGameNavigationCommitted()) {
          const currentUrl = this.gameViewCtrl.getCurrentUrl()
          let sameOriginAndPath = currentUrl === targetUrl
          if (!sameOriginAndPath && mobileChanged) {
            try {
              const curParsed = new URL(currentUrl)
              const tgtParsed = new URL(targetUrl)
              sameOriginAndPath =
                curParsed.origin === tgtParsed.origin && curParsed.pathname === tgtParsed.pathname
            } catch {
              sameOriginAndPath = false
            }
          }
          if (sameOriginAndPath) {
            this.reload()
          } else {
            this.navigate(targetUrl)
          }
        } else {
          this.gameViewCtrl.setPendingNavigation(targetUrl)
        }
      }
    }
  }

  setGameZoomFactor(rawZoom: number): LayoutState {
    // A menu / IPC zoom change supersedes a wheel burst still waiting for its deferred
    // commit, otherwise the old debounce would re-persist and re-fit 220ms later.
    this.gameViewCtrl.cancelPendingZoomSync()
    this.gameViewCtrl.setGameZoomFactorValue(rawZoom)
    this.commitZoomLayout()
    return this.getLayoutState()
  }

  /**
   * Persists and applies an already-chosen `gameZoomFactor`: writes `layout.json`, re-fits
   * the window width for the new game column and broadcasts the change.
   */
  private commitZoomLayout(): void {
    this.boundsCtrl.clearInlineExpandSnapshot()
    this.savePersistedLayout()
    if (this.isClosing || this.isDisposed) return
    const allowShrink = !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow)
    this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink })
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
  }

  toggleAlwaysOnTop(options?: { fromShortcut?: boolean }): LayoutState {
    if (options?.fromShortcut && (this.onboardingActive || this.isClosing || this.isDisposed)) {
      return this.getLayoutState()
    }
    this.alwaysOnTop = !this.alwaysOnTop
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setAlwaysOnTop(this.alwaysOnTop, 'floating')
    }
    this.syncOverlaysAlwaysOnTop()
    this.onAlwaysOnTopChanged?.(this.alwaysOnTop)
    this.savePersistedLayout()
    this.emitLayoutState()
    if (options?.fromShortcut) {
      this.onToastNotification?.({
        title: this.t('menus.toolbar.alwaysOnTopToastTitle'),
        message: this.alwaysOnTop
          ? this.t('menus.toolbar.alwaysOnTopEnabledToast', {
              shortcut: getAlwaysOnTopShortcutLabel(process.platform, { compact: true }),
            })
          : this.t('menus.toolbar.alwaysOnTopDisabledToast'),
      })
    }
    return this.getLayoutState()
  }

  getPersistedMuteState(): boolean {
    return this.bossKeyMutedOverride ? this.wasMutedBeforeBossKey : this.gameViewCtrl.isMutedState()
  }

  hideForBossKey(muteOnHide = true): void {
    this.endMainWindowDrag({ force: true })
    const { wasVisible, wasMinimized } = captureWindowBossKeyVisibility(this.mainWindow)
    this.wasMinimizedBeforeBossKey = wasMinimized
    this.wasVisibleBeforeBossKey = wasVisible
    if (!this.bossKeyMutedOverride) {
      const wc = this.getAliveGameWebContents()
      this.wasMutedBeforeBossKey = wc ? wc.isAudioMuted() : this.gameViewCtrl.isMutedState()
    }

    if (muteOnHide) {
      this.bossKeyMutedOverride = true
      this.gameViewCtrl.setMutedState(true)
      const sideWc = this.getPrimarySidePanelWebContents()
      if (sideWc) sideWc.setAudioMuted(true)
      this.emitLayoutState()
    }

    this.overlayCoord.hidePopupsForBossKey(muteOnHide)
    this.cancelActiveGesture()
    this.wasFullScreenHideViaAppBeforeBossKey =
      this.overlayCoord.hideMainWindowForBossKey(this.mainWindow)
    this.onOverlayBoundsChanged?.()
  }

  restoreFromBossKey(): void {
    if (this.bossKeyMutedOverride) {
      this.bossKeyMutedOverride = false
      this.gameViewCtrl.setMutedState(this.wasMutedBeforeBossKey)
      const sideWc = this.getPrimarySidePanelWebContents()
      if (sideWc) {
        sideWc.setAudioMuted(this.wasMutedBeforeBossKey || !this.primarySidePanelAudioEnabled)
      }
      this.emitLayoutState()
    }

    this.overlayCoord.restoreMainWindowFromBossKey(this.mainWindow, {
      wasFullScreenHideViaApp: this.wasFullScreenHideViaAppBeforeBossKey,
      wasVisible: this.wasVisibleBeforeBossKey,
      wasMinimized: this.wasMinimizedBeforeBossKey,
      alwaysOnTop: this.alwaysOnTop,
    })
    this.wasFullScreenHideViaAppBeforeBossKey = false
    this.overlayCoord.restorePopupsFromBossKey(this.alwaysOnTop)
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    this.updateViewBounds()
  }

  private syncCenterSlotVisibility(): void {
    const hideCenter =
      this.isDragging ||
      this.onboardingActive ||
      this.gameViewCtrl.isStartupPending() ||
      this.gameViewCtrl.getGameLoadError() !== null ||
      this.gameViewCtrl.isStartupPending()
    this.gameViewCtrl.syncVisibility(hideCenter)
    if (
      hideCenter &&
      this.inlinePrimarySidePanelView &&
      !this.inlinePrimarySidePanelView.webContents.isDestroyed()
    ) {
      this.inlinePrimarySidePanelView.setVisible(false)
      this.lastInlineSidePanelBounds = null
    }
    if (
      this.onboardingActive &&
      this.inlineToolPanelView &&
      !this.inlineToolPanelView.webContents.isDestroyed()
    ) {
      this.inlineToolPanelView.setVisible(false)
      this.lastInlineToolPanelBounds = null
    }
    if (this.shellView) {
      this.macShellHoleClipper.sync(
        this.mainWindow,
        this.gameViewCtrl.getLastClipBounds(),
        !hideCenter,
      )
    }
  }

  private clearPendingLifecycleTasks(): void {
    this.stopImmersiveHoverWatch()
    this.clearMainWindowTitleSyncTimer()
    this.boundsCtrl.clearPendingLifecycleTasks()
    this.gameViewCtrl.clearPendingTasks()
  }

  private clearImmersiveHoverDwellTimer(): void {
    if (this.immersiveHoverDwellTimer) {
      clearTimeout(this.immersiveHoverDwellTimer)
      this.immersiveHoverDwellTimer = null
    }
  }

  private clearImmersiveToolbarHideTimer(): void {
    if (this.immersiveToolbarHideTimer) {
      clearTimeout(this.immersiveToolbarHideTimer)
      this.immersiveToolbarHideTimer = null
    }
  }

  private stopImmersiveHoverPollTimer(): void {
    if (this.immersiveHoverTimer) {
      clearInterval(this.immersiveHoverTimer)
      this.immersiveHoverTimer = null
    }
  }

  private stopImmersiveHoverWatch(): void {
    this.immersiveHoverEnterAt = null
    this.immersiveToolbarLeaveAt = null
    this.clearImmersiveHoverDwellTimer()
    this.clearImmersiveToolbarHideTimer()
    this.stopImmersiveHoverPollTimer()
    this.unregisterImmersiveCursorListener?.()
    this.unregisterImmersiveCursorListener = null
  }

  private isImmersiveHoverWatchRequired(): boolean {
    return Boolean(
      this.immersiveMode &&
        !this.isDisposed &&
        !this.isClosing &&
        !this.onboardingActive &&
        (this.immersiveToolbarTrigger === 'hover' || this.immersiveToolbarRevealed),
    )
  }

  private syncImmersiveHoverWatch(): void {
    if (!this.isImmersiveHoverWatchRequired()) {
      this.stopImmersiveHoverWatch()
      return
    }
    if (typeof screen.getCursorScreenPoint !== 'function') return

    let hasNativeEventSource = false
    if (process.platform === 'win32') {
      if (!this.unregisterImmersiveCursorListener) {
        this.unregisterImmersiveCursorListener = registerWinCursorMoveListener(
          this.mainWindow,
          () => this.evaluateImmersiveHover(),
        )
      }
      hasNativeEventSource = this.unregisterImmersiveCursorListener !== null
    } else if (process.platform === 'darwin') {
      if (!this.unregisterImmersiveCursorListener) {
        this.unregisterImmersiveCursorListener = registerMacMouseMoveListener(() =>
          this.evaluateImmersiveHover(),
        )
      }
      const win = this.mainWindow
      const isFocused = Boolean(
        win && !win.isDestroyed() && (typeof win.isFocused !== 'function' || win.isFocused()),
      )
      // macOS local NSEvent monitors only deliver mouseMoved while the app is focused; keep
      // event-driven zero-poll tracking while focused and fall back to polling when unfocused.
      hasNativeEventSource = isMacMouseMoveMonitorActive() && isFocused
    }

    if (hasNativeEventSource) {
      this.stopImmersiveHoverPollTimer()
      this.evaluateImmersiveHover()
      return
    }

    if (this.immersiveHoverTimer) return
    this.immersiveHoverTimer = setInterval(() => {
      this.evaluateImmersiveHover()
    }, IMMERSIVE_HOVER_POLL_MS)
    this.immersiveHoverTimer.unref?.()
  }

  private evaluateImmersiveHover(): void {
    if (!this.isImmersiveHoverWatchRequired()) {
      this.stopImmersiveHoverWatch()
      return
    }
    if (this.isToolbarMenuOpen || this.onboardingActive) {
      this.immersiveHoverEnterAt = null
      this.immersiveToolbarLeaveAt = null
      this.clearImmersiveHoverDwellTimer()
      this.clearImmersiveToolbarHideTimer()
      return
    }
    const win = this.mainWindow
    if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) {
      this.immersiveHoverEnterAt = null
      this.immersiveToolbarLeaveAt = null
      this.clearImmersiveHoverDwellTimer()
      this.clearImmersiveToolbarHideTimer()
      return
    }
    if (typeof screen.getCursorScreenPoint !== 'function') return
    const pt = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()

    if (this.immersiveToolbarRevealed) {
      this.immersiveHoverEnterAt = null
      this.clearImmersiveHoverDwellTimer()
      if (
        this.isDragging ||
        this.activeMainWindowDrag !== null ||
        this.addressBarFocused ||
        this.boundsCtrl.isUserResizingOrMoving()
      ) {
        this.immersiveToolbarLeaveAt = null
        this.clearImmersiveToolbarHideTimer()
        return
      }
      const withinX = pt.x >= bounds.x && pt.x <= bounds.x + bounds.width
      const withinRevealedBand =
        withinX &&
        pt.y >= bounds.y - 4 &&
        pt.y <= bounds.y + Math.max(TITLE_BAR_HEIGHT, this.getEffectiveTopBarHeight()) + 8
      if (withinRevealedBand) {
        this.immersiveToolbarLeaveAt = null
        this.clearImmersiveToolbarHideTimer()
        return
      }
      const now = Date.now()
      if (this.immersiveToolbarLeaveAt === null) {
        this.immersiveToolbarLeaveAt = now
        if (!this.immersiveHoverTimer && !this.immersiveToolbarHideTimer) {
          this.immersiveToolbarHideTimer = setTimeout(() => {
            this.immersiveToolbarHideTimer = null
            this.evaluateImmersiveHover()
          }, IMMERSIVE_TOOLBAR_HIDE_DELAY_MS)
          this.immersiveToolbarHideTimer.unref?.()
        }
        return
      }
      const elapsed = now - this.immersiveToolbarLeaveAt
      if (elapsed >= IMMERSIVE_TOOLBAR_HIDE_DELAY_MS) {
        this.immersiveToolbarLeaveAt = null
        this.clearImmersiveToolbarHideTimer()
        this.setImmersiveToolbarRevealed(false)
      } else if (!this.immersiveHoverTimer && !this.immersiveToolbarHideTimer) {
        this.immersiveToolbarHideTimer = setTimeout(() => {
          this.immersiveToolbarHideTimer = null
          this.evaluateImmersiveHover()
        }, Math.max(1, IMMERSIVE_TOOLBAR_HIDE_DELAY_MS - elapsed))
        this.immersiveToolbarHideTimer.unref?.()
      }
      return
    }

    this.immersiveToolbarLeaveAt = null
    this.clearImmersiveToolbarHideTimer()
    if (this.immersiveToolbarTrigger !== 'hover') {
      this.immersiveHoverEnterAt = null
      this.clearImmersiveHoverDwellTimer()
      return
    }

    if (
      this.isDragging ||
      this.immersiveHandleDragging ||
      this.activeMainWindowDrag !== null ||
      this.boundsCtrl.isUserResizingOrMoving()
    ) {
      this.immersiveHoverEnterAt = null
      this.clearImmersiveHoverDwellTimer()
      return
    }

    const hoverBounds = bounds
    let inHotzoneX: boolean
    if (this.immersiveHoverArea === 'full') {
      inHotzoneX = pt.x >= hoverBounds.x && pt.x <= hoverBounds.x + hoverBounds.width
    } else {
      const hotWidth = Math.min(
        hoverBounds.width,
        Math.max(
          IMMERSIVE_HOVER_HOTZONE_MIN_WIDTH,
          Math.min(
            IMMERSIVE_HOVER_HOTZONE_MAX_WIDTH,
            Math.round(hoverBounds.width * IMMERSIVE_HOVER_HOTZONE_RATIO),
          ),
        ),
      )
      const hotLeft = hoverBounds.x + Math.floor((hoverBounds.width - hotWidth) / 2)
      inHotzoneX = pt.x >= hotLeft && pt.x <= hotLeft + hotWidth
    }
    const inHotzoneY =
      pt.y >= hoverBounds.y - IMMERSIVE_HOVER_TOP_OUTER_TOLERANCE_PX &&
      pt.y <= hoverBounds.y + IMMERSIVE_HOVER_TOP_INNER_PX

    if (!inHotzoneX || !inHotzoneY) {
      this.immersiveHoverEnterAt = null
      this.clearImmersiveHoverDwellTimer()
      return
    }

    if (this.immersiveHoverDelayMs <= 0) {
      this.immersiveHoverEnterAt = null
      this.clearImmersiveHoverDwellTimer()
      this.setImmersiveToolbarRevealed(true)
      return
    }

    const now = Date.now()
    if (this.immersiveHoverEnterAt === null) {
      this.immersiveHoverEnterAt = now
      if (!this.immersiveHoverTimer && !this.immersiveHoverDwellTimer) {
        this.immersiveHoverDwellTimer = setTimeout(() => {
          this.immersiveHoverDwellTimer = null
          this.evaluateImmersiveHover()
        }, this.immersiveHoverDelayMs)
        this.immersiveHoverDwellTimer.unref?.()
      }
      return
    }
    const elapsed = now - this.immersiveHoverEnterAt
    if (elapsed >= this.immersiveHoverDelayMs) {
      this.immersiveHoverEnterAt = null
      this.clearImmersiveHoverDwellTimer()
      this.setImmersiveToolbarRevealed(true)
    } else if (!this.immersiveHoverTimer && !this.immersiveHoverDwellTimer) {
      this.immersiveHoverDwellTimer = setTimeout(() => {
        this.immersiveHoverDwellTimer = null
        this.evaluateImmersiveHover()
      }, Math.max(1, this.immersiveHoverDelayMs - elapsed))
      this.immersiveHoverDwellTimer.unref?.()
    }
  }

  private attachDisplayMetricsListeners(): void {
    this.detachDisplayMetricsListeners()
    if (
      typeof screen?.on !== 'function' ||
      typeof screen?.removeListener !== 'function'
    ) {
      return
    }
    const handleDisplayChange = (): void => {
      if (this.isClosing || this.isDisposed) return
      this.boundsCtrl.refreshMinimumWindowSize(this.mainWindow, this.boundsHost)
      this.updateViewBounds()
      this.onDisplayMetricsChanged?.()
      this.onOverlayBoundsChanged?.()
    }
    screen.on('display-metrics-changed', handleDisplayChange)
    screen.on('display-removed', handleDisplayChange)
    this.cleanupScreenDisplayListeners = () => {
      screen.removeListener('display-metrics-changed', handleDisplayChange)
      screen.removeListener('display-removed', handleDisplayChange)
    }
  }

  private detachDisplayMetricsListeners(): void {
    this.cleanupScreenDisplayListeners?.()
    this.cleanupScreenDisplayListeners = null
  }

  dispose(): void {
    this.isDisposed = true
    this.topChromeAnimator.dispose()
    this.topChromeOverrideExtraHeight = null
    this.topChromeDragActive = false
    this.topChromePinnedGameHeight = null
    this.detachDisplayMetricsListeners()
    this.endMainWindowDrag({ force: true })
    this.clearPendingLifecycleTasks()
    this.gameViewCtrl.releaseTrackpadSwipe()
    this.unmountInlinePrimarySidePanel(false)
    this.unmountInlineToolPanelView()
    this.primarySidePanelUrl = null
    this.sidePanelSession = null
    this.draggingPreviewRightWidth = null
    this.gameViewCtrl.resetMacClipper(this.mainWindow)
    this.minimizeKeepAlive.dispose()
    this.gameViewCtrl.dispose()
    this.macShellHoleClipper.reset(this.mainWindow)
    this.winSnapCtrl.detach(this.mainWindow)
    const shellView = this.shellView
    this.shellView = null
    if (shellView) {
      try {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.contentView.removeChildView(shellView)
        }
        if (!shellView.webContents.isDestroyed()) {
          shellView.webContents.close()
        }
      } catch {
        // Ignore teardown errors
      }
    }
    this.shellHoverActive = false
    this.inlineToolPanelHoverActive = false
    this.isMaximized = false
    this.immersiveToolbarRevealed = false
    this.lastMacTrafficLightsVisible = null
    this.lastEffectiveRightWidth = 0
    this.overlayCoord.closeAllPopups()
  }

  popupToolbarMenu(
    template: MenuItemConstructorOptions[],
    anchorX?: number,
    anchorY?: number,
    targetWindow?: BaseWindow | null,
  ): void {
    const win =
      targetWindow && !targetWindow.isDestroyed() ? targetWindow : this.mainWindow
    if (!win || win.isDestroyed()) return
    const [contentWidth, contentHeight] = win.getContentSize()
    const clampedX =
      typeof anchorX === 'number' && Number.isFinite(anchorX)
        ? Math.max(0, Math.min(Math.max(0, contentWidth - 1), Math.round(anchorX)))
        : undefined
    const popupOptions: {
      window: BaseWindow
      x?: number
      y?: number
      callback?: () => void
    } = {
      window: win,
      callback: () => {
        this.isToolbarMenuOpen = false
        if (!this.immersiveHoverTimer) {
          this.evaluateImmersiveHover()
        }
      },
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
    this.isToolbarMenuOpen = true
    Menu.buildFromTemplate(template).popup(popupOptions)
  }

  createWindows(options?: {
    deferGameNavigation?: boolean
  }): { mainWindow: BaseWindow; gameView: WebContentsView } {
    this.minimizeKeepAlive.dispose()
    this.isClosing = false
    this.isDisposed = false
    this.topChromeAnimator.reset()
    const inlineRight =
      this.toolPanelAttachment === 'inline' && !this.rightCollapsed
        ? this.rightWidth + SPLITTER_WIDTH
        : 0
    const estimatedWidth = LEFT_SIDEBAR_WIDTH + DEFAULT_GAME_COLUMN_ESTIMATE + inlineRight
    const primaryWorkArea = screen.getPrimaryDisplay().workArea
    const initialContentWidth = this.onboardingActive
      ? Math.min(primaryWorkArea.width, Math.max(LOGIN_FALLBACK_CENTER_WIDTH, estimatedWidth))
      : estimatedWidth

    const minStartupWidth = Math.max(
      MIN_PERSISTED_WINDOW_SIZE,
      Math.min(
        MIN_CENTER_WIDTH,
        Math.round(MIN_CENTER_WIDTH * this.gameViewCtrl.getGameZoomFactor()),
      ),
    )
    const savedBounds = this.boundsCtrl.getPersistedWindowBounds()
    const matchedWorkArea = savedBounds ? screen.getDisplayMatching(savedBounds).workArea : null
    const restoredBounds =
      savedBounds && matchedWorkArea
        ? clampWindowBoundsToWorkArea(savedBounds, matchedWorkArea, {
            width: minStartupWidth,
            height: MIN_WINDOW_HEIGHT,
          })
        : null

    const defaultHeight = restoredBounds
      ? 920
      : computeDefaultWindowHeight(primaryWorkArea.height, 640)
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
      minWidth: minStartupWidth,
      minHeight: MIN_WINDOW_HEIGHT,
      ...(iconPath ? { icon: iconPath } : {}),
      backgroundColor: getWindowBgForTheme(this.theme),
      title: this.buildWindowTitle(),
      titleBarStyle: 'hidden' as const,
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 12, y: 10 } } : {}),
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
    this.lastAppliedWindowTitle = baseWindowOptions.title
    this.externalPageTitle = ''
    this.shellView = null
    this.inlineToolPanelView = null
    this.lastInlineToolPanelBounds = null
    this.draggingPreviewRightWidth = null
    this.shellHoverActive = false
    this.inlineToolPanelHoverActive = false
    this.isMaximized = false
    this.immersiveToolbarRevealed = false
    this.lastMacTrafficLightsVisible = null
    this.lastEffectiveRightWidth = 0
    this.boundsCtrl.resetForNewWindow()
    this.gameViewCtrl.resetForNewWindow()
    if (isMacOverlayMode) {
      enableMacWindowDragMonitor()
    } else {
      this.winSnapCtrl.attach(mainWindow, {
        onHoverActiveChanged: (state) => this.emitWinMaxButtonState(state),
        onClick: () => this.toggleMaximizeMainWindow(),
        onNativeDragEnded: () => {
          this.finishNativeMainWindowDrag()
          this.onNativeDragEnded?.()
        },
      })
    }

    if (savedBounds?.isMaximized) {
      mainWindow.maximize()
    }
    this.isMaximized =
      typeof mainWindow.isMaximized === 'function'
        ? mainWindow.isMaximized()
        : Boolean(savedBounds?.isMaximized)
    const boundsClamped = Boolean(
      savedBounds &&
        restoredBounds &&
        (savedBounds.x !== restoredBounds.x ||
          savedBounds.y !== restoredBounds.y ||
          savedBounds.width !== restoredBounds.width ||
          savedBounds.height !== restoredBounds.height),
    )
    const boundsSignificantlyClamped = Boolean(
      savedBounds &&
        restoredBounds &&
        isRestoredSnapSignificantlyClamped(savedBounds, restoredBounds),
    )
    const restoredSnappedHold =
      Boolean(savedBounds?.wasSnapped) &&
      !boundsSignificantlyClamped &&
      !this.isMaximized &&
      !this.onboardingActive
        ? this.boundsCtrl.armRestoredSnappedHold(mainWindow)
        : false
    if (isDiagnosticsSinkEnabled(this.diagnosticsSink)) {
      emitDiagnosticsIfEnabled(this.diagnosticsSink, {
        category: 'viewport',
        event: 'window-bounds-restored',
        data: {
          profileId: this.profile.id,
          savedBounds: savedBounds ? { ...savedBounds } : null,
          matchedWorkArea: matchedWorkArea ? { ...matchedWorkArea } : null,
          primaryWorkArea: { ...primaryWorkArea },
          minStartupWidth,
          minWindowHeight: MIN_WINDOW_HEIGHT,
          restoredBounds: restoredBounds ? { ...restoredBounds } : null,
          isMaximizedRequested: Boolean(savedBounds?.isMaximized),
          isMaximizedActual: this.isMaximized,
          restoredSnappedHold,
          actualWindowBounds:
            !mainWindow.isDestroyed() && typeof mainWindow.getBounds === 'function'
              ? mainWindow.getBounds()
              : null,
          boundsClamped,
        },
      })
    }
    if (this.alwaysOnTop) {
      mainWindow.setAlwaysOnTop(true, 'floating')
    }
    if (this.windowOpacity < 1) {
      applyOpacityToWindow(mainWindow, this.windowOpacity)
    }

    mainWindow.on('resize', () => {
      this.stopTopChromeMotion()
    })
    this.boundsCtrl.attachToWindow(mainWindow, this.boundsHost)
    this.attachDisplayMetricsListeners()

    const isMainWindowMinimized = (): boolean =>
      typeof mainWindow.isMinimized === 'function' && mainWindow.isMinimized()

    mainWindow.on('maximize', () => {
      if (
        !mainWindow.isDestroyed() &&
        !isMainWindowMinimized() &&
        this.unparkGameViewFromMinimize()
      ) {
        this.updateViewBounds()
      }
      if (!this.isMaximized) {
        this.isMaximized = true
        this.emitLayoutState()
      }
    })
    mainWindow.on('unmaximize', () => {
      if (this.isMaximized) {
        this.isMaximized = false
        this.emitLayoutState()
      }
    })

    mainWindow.on('move', () => {
      this.onOverlayBoundsChanged?.()
    })
    if (process.platform !== 'darwin') {
      mainWindow.on('moved', () => {
        this.onOverlayBoundsChanged?.()
      })
    }
    mainWindow.on('enter-full-screen', () => {
      this.stopTopChromeMotion()
      this.boundsCtrl.clearInlineExpandSnapshot()
      this.isFullScreen = true
      this.syncMacTrafficLightVisibility()
      this.updateViewBounds()
      this.emitLayoutState()
    })
    mainWindow.on('leave-full-screen', () => {
      this.stopTopChromeMotion()
      this.isFullScreen = false
      this.syncMacTrafficLightVisibility()
      this.updateViewBounds()
      this.emitLayoutState()
    })
    const syncMainWindowOnPresent = (options?: { forceUnpark?: boolean }): void => {
      if (options?.forceUnpark || (!mainWindow.isDestroyed() && !isMainWindowMinimized())) {
        this.unparkGameViewFromMinimize()
      }
      if (!this.updateViewBounds()) {
        this.onOverlayBoundsChanged?.()
      }
    }
    mainWindow.on('restore', () => syncMainWindowOnPresent({ forceUnpark: true }))
    mainWindow.on('show', () => syncMainWindowOnPresent())
    mainWindow.once('show', () => this.recordStartupMark('window-shown'))
    mainWindow.on('focus', () => {
      if (
        !mainWindow.isDestroyed() &&
        !isMainWindowMinimized() &&
        this.unparkGameViewFromMinimize()
      ) {
        this.updateViewBounds()
      }
      this.onOverlayBoundsChanged?.()
      if (this.isImmersiveHoverWatchRequired()) {
        this.syncImmersiveHoverWatch()
      }
      this.onWindowFocusChanged?.(true)
    })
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
      this.stopTopChromeMotion()
      if (this.shellHoverActive || this.inlineToolPanelHoverActive) {
        this.clearShellHoverState({ includeInlinePanel: true })
      }
      this.parkGameViewForMinimize()
      this.cancelActiveGesture()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('hide', () => {
      this.stopTopChromeMotion()
      if (this.shellHoverActive || this.inlineToolPanelHoverActive) {
        this.clearShellHoverState({ includeInlinePanel: true })
      }
      this.cancelActiveGesture()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('blur', () => {
      this.addressBarFocused = false
      if (this.shellHoverActive || this.inlineToolPanelHoverActive) {
        this.clearShellHoverState({ includeInlinePanel: true })
      }
      this.cancelActiveGesture()
      this.onOverlayBoundsChanged?.()
      if (this.isImmersiveHoverWatchRequired()) {
        this.syncImmersiveHoverWatch()
      }
      this.onWindowFocusChanged?.(false)
    })
    mainWindow.on('close', () => {
      this.isClosing = true
      this.unparkGameViewFromMinimize({ destroyHost: true })
      this.stopTopChromeMotion({ notifyRenderer: false })
      this.winSnapCtrl.detach(mainWindow)
      this.clearPendingLifecycleTasks()
      this.boundsCtrl.captureCurrentWindowBounds(mainWindow, this.boundsHost, true)
    })
    mainWindow.on('closed', () => {
      this.cancelActiveGesture()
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
    // The shell only ever shows the app's own renderer document; links never navigate it.
    // In dev the shell loads the bare server URL (which serves index.html).
    const shellDocumentUrl = rendererUrl || resolveLocalRendererUrl(this.rendererDir, 'index.html')
    let gameView: WebContentsView
    if (isMacOverlayMode) {
      gameView = this.gameViewCtrl.mountGameView(this.getDefaultEntryUrl(), {
        deferNavigation: options?.deferGameNavigation,
      })

      const shellView = new WebContentsView({ webPreferences: shellWebPreferences })
      shellView.setBackgroundColor('#00000000')
      this.macShellHoleClipper.captureBeforeMount(mainWindow)
      mainWindow.contentView.addChildView(shellView)
      const [cw, ch] = mainWindow.getContentSize()
      shellView.setBounds({ x: 0, y: 0, width: Math.max(1, cw), height: Math.max(1, ch) })
      this.shellView = shellView
      this.attachShellWebContents(shellView.webContents, 'mac-shell')
      applyLocalWindowNavigationGuards(shellView.webContents, shellDocumentUrl)
      if (rendererUrl) {
        void shellView.webContents.loadURL(rendererUrl)
      } else {
        void shellView.webContents.loadFile(path.join(this.rendererDir, 'index.html'))
      }
      this.updateViewBounds()
    } else {
      const browserWin = mainWindow as BrowserWindow
      this.attachShellWebContents(browserWin.webContents, 'shell')
      applyLocalWindowNavigationGuards(browserWin.webContents, shellDocumentUrl)
      if (rendererUrl) {
        void browserWin.loadURL(rendererUrl)
      } else {
        void browserWin.loadFile(path.join(this.rendererDir, 'index.html'))
      }
      gameView = this.gameViewCtrl.mountGameView(this.getDefaultEntryUrl(), {
        deferNavigation: options?.deferGameNavigation,
      })
      this.syncInlineToolPanelView()
      this.updateViewBounds()
    }

    if (this.onboardingActive && restoredBounds && !savedBounds?.isMaximized) {
      this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink: false })
    }

    this.syncCenterSlotVisibility()
    this.syncMacTrafficLightVisibility()
    this.syncImmersiveHoverWatch()
    this.emitLayoutState()
    return { mainWindow, gameView }
  }

  private unmountInlineToolPanelView(): void {
    this.inlineToolPanelHoverActive = false
    this.draggingPreviewRightWidth = null
    const view = this.inlineToolPanelView
    if (!view) {
      this.lastInlineToolPanelBounds = null
      if (!this.isDisposed && !this.isClosing && this.isDragging) {
        this.setDragging(false)
      }
      return
    }
    this.inlineToolPanelView = null
    this.lastInlineToolPanelBounds = null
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
    if (!this.isDisposed && !this.isClosing && this.isDragging) {
      this.setDragging(false)
    }
  }

  private syncInlineToolPanelView(): void {
    if (
      !this.usesInlineToolPanelView() ||
      this.toolPanelAttachment !== 'inline' ||
      this.isDisposed ||
      this.isClosing ||
      this.rightCollapsed ||
      this.onboardingActive
    ) {
      return
    }
    const win = this.mainWindow
    if (!win || win.isDestroyed()) return
    if (this.inlineToolPanelView && !this.inlineToolPanelView.webContents.isDestroyed()) {
      return
    }
    this.unmountInlineToolPanelView()

    const panelView = new WebContentsView({
      webPreferences: {
        preload: path.join(this.preloadDir, 'shellPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !this.keepRunningInBackground,
      },
    })
    panelView.setBackgroundColor(getWindowBgForTheme(this.theme))
    win.contentView.addChildView(panelView)
    if (this.inlinePrimarySidePanelView && !this.inlinePrimarySidePanelView.webContents.isDestroyed()) {
      // Keep the native Tarou side panel stacked above the inline tool panel header/content host.
      win.contentView.addChildView(this.inlinePrimarySidePanelView)
    }

    const wc = panelView.webContents
    wc.on('page-title-updated', (event) => {
      event.preventDefault()
    })
    wc.on('before-input-event', (event, input) => {
      if (this.handleBuiltInShortcut(input) || this.onBeforeInputEvent?.(input, 'shell')) {
        event.preventDefault()
      }
    })
    wc.on('before-mouse-event', (_event, mouse) => {
      if (mouse.x < 0 || mouse.y < 0) return
      if (
        mouse.type === 'mouseMove' ||
        mouse.type === 'mouseEnter' ||
        mouse.type === 'mouseDown'
      ) {
        if (this.shellHoverActive) {
          this.clearShellHoverState()
        }
        if (mouse.type === 'mouseMove' || mouse.type === 'mouseEnter') {
          this.inlineToolPanelHoverActive = true
        }
      } else if (mouse.type === 'mouseLeave') {
        this.inlineToolPanelHoverActive = false
      }
    })
    this.attachDiagnosticsToShellWebContents(wc, 'inline-tool-panel')
    this.inlineToolPanelView = panelView
    applyLocalWindowNavigationGuards(
      wc,
      resolveLocalRendererUrl(this.rendererDir, 'toolPanel.html'),
    )

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const targetUrl = new URL(
        'toolPanel.html',
        rendererUrl.endsWith('/') ? rendererUrl : `${rendererUrl}/`,
      )
      targetUrl.searchParams.set('mode', 'inline')
      void wc.loadURL(targetUrl.toString())
    } else {
      void wc.loadFile(path.join(this.rendererDir, 'toolPanel.html'), {
        query: { mode: 'inline' },
      })
    }
  }

  private updateInlineToolPanelBounds(
    contentWidth: number,
    contentHeight: number,
    topBarHeight: number,
    effectiveRightWidth: number,
  ): void {
    const view = this.inlineToolPanelView
    if (!view || view.webContents.isDestroyed()) return
    const shouldShow =
      !this.isDisposed &&
      !this.isClosing &&
      !this.onboardingActive &&
      this.toolPanelAttachment === 'inline' &&
      !this.rightCollapsed &&
      effectiveRightWidth > 0 &&
      contentHeight > topBarHeight
    if (!shouldShow) {
      view.setVisible(false)
      this.lastInlineToolPanelBounds = null
      return
    }
    const target: Rectangle = {
      x: Math.max(0, contentWidth - effectiveRightWidth),
      y: topBarHeight,
      width: effectiveRightWidth,
      height: Math.max(0, contentHeight - topBarHeight),
    }
    view.setVisible(true)
    if (
      !this.lastInlineToolPanelBounds ||
      this.lastInlineToolPanelBounds.x !== target.x ||
      this.lastInlineToolPanelBounds.y !== target.y ||
      this.lastInlineToolPanelBounds.width !== target.width ||
      this.lastInlineToolPanelBounds.height !== target.height
    ) {
      view.setBounds(target)
      this.lastInlineToolPanelBounds = target
    }
  }

  private isInlinePrimarySidePanelActiveMode(): boolean {
    return (
      !this.isDisposed &&
      !this.isClosing &&
      this.toolPanelAttachment === 'inline' &&
      !this.rightCollapsed &&
      this.activeTab === 'tarou' &&
      !this.sidePanelManageOpen &&
      Boolean(this.mainWindow && !this.mainWindow.isDestroyed())
    )
  }

  private unmountInlinePrimarySidePanel(keepUrl = false): void {
    if (!keepUrl) {
      this.inlinePrimarySidePanelUrl = null
    }
    const view = this.inlinePrimarySidePanelView
    if (!view) return
    this.inlinePrimarySidePanelView = null
    this.lastInlineSidePanelBounds = null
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
  }

  private syncInlinePrimarySidePanel(): void {
    if (this.toolPanelAttachment !== 'inline') return
    const url = this.primarySidePanelUrl
    const session = this.sidePanelSession
    if (!url || !session) {
      this.unmountInlinePrimarySidePanel(false)
      return
    }
    if (!this.isInlinePrimarySidePanelActiveMode()) {
      return
    }
    const win = this.mainWindow
    if (!win || win.isDestroyed()) return

    if (this.inlinePrimarySidePanelView && !this.inlinePrimarySidePanelView.webContents.isDestroyed()) {
      if (this.inlinePrimarySidePanelUrl !== url) {
        this.inlinePrimarySidePanelUrl = url
        void this.inlinePrimarySidePanelView.webContents.loadURL(url)
      }
      return
    }
    this.unmountInlinePrimarySidePanel(true)

    const panelView = createExtensionSidePanelView({
      gameSession: session,
      getMenuWindow: () => this.mainWindow,
      getTheme: () => this.theme,
      getLanguage: () => this.language,
      getGameEntry: () => this.gameEntry,
      getKeepRunningInBackground: () => this.keepRunningInBackground,
      getAudioMuted: () => this.gameViewCtrl.isMutedState() || !this.primarySidePanelAudioEnabled,
      getGameTabInfo: () => this.getGameTabInfo(),
      navigateGame: (targetUrl) => this.navigate(targetUrl),
      getCompatProfile: this.getExtensionCompatProfile,
      onCompanionOpenRequested: this.onCompanionOpenRequested,
      onResetWindowOpacity: () => {
        this.resetWindowOpacity({ fromShortcut: true })
      },
      trackPopupWindow: (popup, opts) => this.trackPopupWindow(popup, opts),
    })
    win.contentView.addChildView(panelView)
    this.inlinePrimarySidePanelView = panelView
    this.inlinePrimarySidePanelUrl = url
    void panelView.webContents.loadURL(url)
  }

  setToolPanelAttachmentMode(mode: ToolPanelAttachmentMode): void {
    const next: ToolPanelAttachmentMode = mode === 'inline' ? 'inline' : 'detached'
    if (this.toolPanelAttachment === next) return
    this.boundsCtrl.clearInlineExpandSnapshot()
    this.toolPanelAttachment = next

    if (next === 'inline') {
      this.unmountDelegatePrimarySidePanel(true)
      this.toolPanelDelegate?.hide()
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink: false })
      }
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
      this.updateViewBounds()
    } else {
      this.endMainWindowDrag({ force: true })
      this.unmountInlinePrimarySidePanel(true)
      this.unmountInlineToolPanelView()
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
          allowShrink: !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow),
        })
      }
      if (this.primarySidePanelUrl && this.sidePanelSession) {
        this.mountDelegatePrimarySidePanel(this.primarySidePanelUrl, this.sidePanelSession)
      }
      this.toolPanelDelegate?.setActiveTabState(this.activeTab, this.sidePanelManageOpen)
      this.toolPanelDelegate?.setPanelWidth(this.rightWidth)
      if (!this.onboardingActive && !this.rightCollapsed) {
        this.toolPanelDelegate?.show({ focus: true })
      }
      this.updateViewBounds()
    }
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
  }

  mountPrimarySidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    this.primarySidePanelUrl = sidePanelUrl
    this.sidePanelSession = sidePanelUrl ? gameSession : null
    if (this.toolPanelAttachment === 'inline') {
      this.unmountDelegatePrimarySidePanel(false)
      if (!sidePanelUrl) {
        this.unmountInlinePrimarySidePanel(false)
      } else {
        this.syncInlinePrimarySidePanel()
        this.updateViewBounds()
      }
      return
    }
    this.unmountInlinePrimarySidePanel(true)
    this.mountDelegatePrimarySidePanel(sidePanelUrl, gameSession)
  }

  /** @deprecated use mountPrimarySidePanel */
  mountTarouSidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    this.mountPrimarySidePanel(sidePanelUrl, gameSession)
  }

  unmountPrimarySidePanel(keepUrl = false): void {
    if (!keepUrl) {
      this.primarySidePanelUrl = null
      this.sidePanelSession = null
    }
    this.unmountInlinePrimarySidePanel(keepUrl)
    this.unmountDelegatePrimarySidePanel(keepUrl)
  }

  /** @deprecated use unmountPrimarySidePanel */
  unmountTarouSidePanel(keepUrl = false): void {
    this.unmountPrimarySidePanel(keepUrl)
  }

  closeSidePanelForWindowPanel(): void {
    if (!this.rightCollapsed) {
      this.rightCollapsed = true
      if (this.toolPanelAttachment === 'inline') {
        this.boundsCtrl.syncWindowForInlinePanelToggle(this.boundsHost, 'collapse')
        this.updateViewBounds()
      }
      this.savePersistedLayout()
      this.emitLayoutState()
    }
    if (this.toolPanelAttachment !== 'inline') {
      this.toolPanelDelegate?.hide()
    }
  }

  markUserHiddenToolPanel(): void {
    if (this.rightCollapsed) return
    this.rightCollapsed = true
    this.savePersistedLayout()
    this.emitLayoutState()
  }

  openSidePanel(): void {
    let changed = false
    const wasCollapsed = this.rightCollapsed
    if (this.activeTab !== 'tarou') {
      this.activeTab = 'tarou'
      changed = true
    }
    if (this.rightCollapsed) {
      this.rightCollapsed = false
      changed = true
    }
    if (this.sidePanelManageOpen) {
      this.sidePanelManageOpen = false
      changed = true
    }
    if (this.toolPanelAttachment === 'inline') {
      if (wasCollapsed) {
        this.boundsCtrl.syncWindowForInlinePanelToggle(this.boundsHost, 'expand')
      } else {
        this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink: false })
      }
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
      this.updateViewBounds()
    } else {
      this.toolPanelDelegate?.setActiveTabState('tarou', false)
      this.toolPanelDelegate?.show({ focus: true })
    }
    if (changed) {
      this.savePersistedLayout()
      this.emitLayoutState()
    }
  }

  setKeepRunningInBackground(enabled: boolean): void {
    const next = Boolean(enabled)
    this.keepRunningInBackground = next
    const allowThrottling = !next
    if (!next) {
      this.unparkGameViewFromMinimize({ destroyHost: true })
    }
    const wc = this.getAliveGameWebContents()
    if (wc) wc.setBackgroundThrottling(allowThrottling)
    const inlinePanelWc = this.getInlineToolPanelWebContents()
    if (inlinePanelWc) {
      inlinePanelWc.setBackgroundThrottling(allowThrottling)
    }
    const inlineWc = this.inlinePrimarySidePanelView?.webContents
    if (inlineWc && !inlineWc.isDestroyed()) {
      inlineWc.setBackgroundThrottling(allowThrottling)
    }
    this.toolPanelDelegate?.setKeepRunningInBackground(next)
    this.overlayCoord.setKeepRunningInBackground(next)
    if (
      next &&
      this.mainWindow &&
      !this.mainWindow.isDestroyed() &&
      typeof this.mainWindow.isMinimized === 'function' &&
      this.mainWindow.isMinimized()
    ) {
      this.parkGameViewForMinimize()
    }
  }

  private shouldParkGameViewOnMinimize(): boolean {
    if (process.platform !== 'win32') return false
    if (!this.keepRunningInBackground || this.isClosing || this.isDisposed) return false
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return false
    if (
      this.onboardingActive ||
      this.gameViewCtrl.isStartupPending() ||
      this.gameViewCtrl.getGameLoadError() !== null
    ) {
      return false
    }
    return Boolean(
      this.gameViewCtrl.getGameClipView() && this.gameViewCtrl.getAliveGameWebContents(),
    )
  }

  private parkGameViewForMinimize(): void {
    if (!this.shouldParkGameViewOnMinimize()) return
    const mainWindow = this.mainWindow
    const clipView = this.gameViewCtrl.getGameClipView()
    if (!mainWindow || !clipView) return
    this.minimizeKeepAlive.park({
      ownerWindow: mainWindow,
      clipView,
      clipBounds: this.gameViewCtrl.getLastClipBounds() ?? clipView.getBounds?.(),
    })
  }

  private unparkGameViewFromMinimize(options?: { destroyHost?: boolean }): boolean {
    return this.minimizeKeepAlive.unpark(options)
  }

  setRightWidth(
    width: number,
    options?: { dragging?: boolean; fromPanelWindow?: boolean },
  ): LayoutState {
    if (options?.dragging === true) {
      if (!this.isDragging) {
        this.setDragging(true)
      }
      if (
        this.toolPanelAttachment === 'inline' &&
        this.usesInlineToolPanelView() &&
        this.mainWindow &&
        !this.mainWindow.isDestroyed() &&
        !this.rightCollapsed
      ) {
        const previewWidth = Math.round(
          Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, width)),
        )
        if (this.draggingPreviewRightWidth === previewWidth) {
          return this.getLayoutState()
        }
        this.draggingPreviewRightWidth = previewWidth
        const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
        const topBarHeight = this.getEffectiveTopBarHeight()
        const holeWidth = this.getGameHoleWidth()
        const minPreviewCenter =
          typeof holeWidth === 'number' && holeWidth > 0
            ? Math.min(MIN_CENTER_WIDTH, Math.round(holeWidth))
            : MIN_CENTER_WIDTH
        const maxPreviewRight = Math.max(
          0,
          contentWidth - LEFT_SIDEBAR_WIDTH - SPLITTER_WIDTH - minPreviewCenter,
        )
        const effectivePreviewWidth = Math.min(previewWidth, maxPreviewRight)
        this.updateInlineToolPanelBounds(
          contentWidth,
          contentHeight,
          topBarHeight,
          effectivePreviewWidth,
        )
      }
      return this.getLayoutState()
    }
    this.draggingPreviewRightWidth = null
    this.rightWidth = Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, width)))
    if (options?.dragging === false) {
      this.isDragging = false
    }
    if (this.toolPanelAttachment === 'inline') {
      const allowShrink = !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow)
      this.savePersistedLayout()
      this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
        allowShrink,
        preserveInlineExpandSnapshot: true,
      })
      this.syncCenterSlotVisibility()
      this.updateViewBounds()
      this.emitLayoutState()
      if (options?.dragging === false) {
        this.onOverlayBoundsChanged?.()
      }
      return this.getLayoutState()
    }
    if (options?.dragging === false) {
      this.syncCenterSlotVisibility()
    }
    if (!options?.fromPanelWindow) {
      this.toolPanelDelegate?.setPanelWidth(this.rightWidth)
    }
    this.savePersistedLayout()
    this.emitLayoutState()
    if (options?.dragging === false) {
      this.onOverlayBoundsChanged?.()
    }
    return this.getLayoutState()
  }

  setDragging(dragging: boolean): void {
    this.isDragging = dragging
    if (dragging) {
      this.stopTopChromeMotion()
      this.cancelActiveGesture()
    } else {
      this.draggingPreviewRightWidth = null
    }
    this.syncCenterSlotVisibility()
    if (!dragging && this.toolPanelAttachment === 'inline') {
      this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
        allowShrink: !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow),
      })
    }
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
    if (!dragging && !this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
  }

  minimizeMainWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this.mainWindow.minimize()
  }

  toggleMaximizeMainWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (this.mainWindow.isMaximized()) {
      this.mainWindow.unmaximize()
    } else {
      this.mainWindow.maximize()
    }
  }

  closeMainWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this.mainWindow.close()
  }

  beginMainWindowDrag(): void {
    if (
      this.isDisposed ||
      this.isClosing ||
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      typeof screen.getCursorScreenPoint !== 'function'
    ) {
      return
    }
    if (
      !this.immersiveMode ||
      this.immersiveToolbarRevealed ||
      this.onboardingActive ||
      this.toolPanelAttachment !== 'inline' ||
      this.rightCollapsed
    ) {
      return
    }

    this.endMainWindowDrag({ force: true })
    const startCursor = screen.getCursorScreenPoint()
    const startBounds = this.mainWindow.getBounds()
    const startContentHeight =
      typeof this.mainWindow.getContentSize === 'function'
        ? this.mainWindow.getContentSize()[1]
        : startBounds.height
    const isMaximized =
      typeof this.mainWindow.isMaximized === 'function' ? this.mainWindow.isMaximized() : false
    const isFullScreen =
      typeof this.mainWindow.isFullScreen === 'function' ? this.mainWindow.isFullScreen() : false

    this.activeMainWindowDrag = {
      startCursor: { x: startCursor.x, y: startCursor.y },
      startBounds: { ...startBounds },
      startContentHeight,
      canMove: !isMaximized && !isFullScreen,
      moved: false,
      nativeDrag: false,
    }
    this.immersiveHoverEnterAt = null
    this.clearImmersiveHoverDwellTimer()

    if (process.platform === 'darwin') {
      if (this.activeMainWindowDrag.canMove && performMacWindowDrag(this.mainWindow)) {
        this.activeMainWindowDrag.nativeDrag = true
        this.activeMainWindowDrag.moved = true
        this.startMacNativeWindowDragWatch()
      }
      this.unregisterMacWindowDragListener = registerMacMouseDragListener((isMouseUp) => {
        if (!this.activeMainWindowDrag) {
          this.stopMacWindowDragTracking()
          return
        }
        if (isMouseUp) {
          this.endMainWindowDrag({ fromNative: true })
        } else if (!this.activeMainWindowDrag.nativeDrag) {
          this.updateMainWindowDrag()
        }
      })
    } else if (process.platform === 'win32') {
      if (this.activeMainWindowDrag.canMove && performWinWindowDrag(this.mainWindow)) {
        this.activeMainWindowDrag.nativeDrag = true
        this.activeMainWindowDrag.moved = true
      }
    }
  }

  updateMainWindowDrag(): void {
    const drag = this.activeMainWindowDrag
    if (!drag || drag.nativeDrag) return
    const win = this.mainWindow
    if (!win || win.isDestroyed() || typeof screen.getCursorScreenPoint !== 'function') {
      this.endMainWindowDrag()
      return
    }
    const pt = screen.getCursorScreenPoint()
    const dx = pt.x - drag.startCursor.x
    const dy = pt.y - drag.startCursor.y
    if (!drag.moved && Math.hypot(dx, dy) < MAIN_WINDOW_DRAG_THRESHOLD_PX) {
      return
    }
    drag.moved = true
    if (!drag.canMove) return

    const nextX = Math.round(drag.startBounds.x + dx)
    const nextY = Math.round(drag.startBounds.y + dy)
    const currentBounds = typeof win.getBounds === 'function' ? win.getBounds() : drag.startBounds
    const deltaDipX = Math.round(nextX - currentBounds.x)
    const deltaDipY = Math.round(nextY - currentBounds.y)
    if (deltaDipX === 0 && deltaDipY === 0) {
      return
    }
    if (process.platform === 'win32') {
      if (typeof screen.dipToScreenRect === 'function') {
        try {
          const targetBounds = {
            ...currentBounds,
            x: nextX,
            y: nextY,
          }
          const sameScaleFactor = (() => {
            if (typeof screen.getDisplayMatching !== 'function') return true
            const curDisplay = screen.getDisplayMatching(currentBounds)
            const tgtDisplay = screen.getDisplayMatching(targetBounds)
            const curScale = curDisplay?.scaleFactor
            const tgtScale = tgtDisplay?.scaleFactor
            if (typeof curScale !== 'number' || typeof tgtScale !== 'number') return true
            return Number.isFinite(curScale) && curScale > 0 && curScale === tgtScale
          })()
          const curPhys = sameScaleFactor ? screen.dipToScreenRect(null, currentBounds) : null
          const tgtPhys = sameScaleFactor ? screen.dipToScreenRect(null, targetBounds) : null
          if (
            curPhys &&
            tgtPhys &&
            Number.isFinite(curPhys.x) &&
            Number.isFinite(curPhys.y) &&
            Number.isFinite(tgtPhys.x) &&
            Number.isFinite(tgtPhys.y) &&
            moveWinWindowByDelta(
              win,
              Math.round(tgtPhys.x - curPhys.x),
              Math.round(tgtPhys.y - curPhys.y),
            )
          ) {
            return
          }
        } catch {
          // Fall back to setBounds
        }
      }
    } else if (process.platform === 'darwin') {
      if (moveMacWindowByDelta(win, deltaDipX, deltaDipY)) {
        return
      }
    }
    if (typeof win.setBounds === 'function') {
      // Lock width/height to the drag-start dimensions so fractional-DPI getBounds() -> setBounds()
      // round-trips never inflate the window across consecutive drag ticks.
      if (process.platform === 'win32' && typeof win.getContentSize === 'function') {
        const targetContentH = drag.startContentHeight
        const baseHeight = Math.max(MIN_WINDOW_HEIGHT, targetContentH)
        win.setBounds({
          x: nextX,
          y: nextY,
          width: drag.startBounds.width,
          height: baseHeight,
        })
        const [, afterCH] = win.getContentSize()
        const drift = afterCH - targetContentH
        if (drift !== 0) {
          const compensated = Math.max(MIN_WINDOW_HEIGHT, baseHeight - drift)
          if (compensated !== baseHeight) {
            win.setBounds({
              x: nextX,
              y: nextY,
              width: drag.startBounds.width,
              height: compensated,
            })
          }
        }
      } else {
        win.setBounds({
          x: nextX,
          y: nextY,
          width: drag.startBounds.width,
          height: drag.startBounds.height,
        })
      }
    } else if (typeof win.setPosition === 'function') {
      // eslint-disable-next-line no-restricted-syntax -- fallback only when setBounds is unavailable
      win.setPosition(nextX, nextY)
    }
  }

  finishNativeMainWindowDrag(): void {
    if (!this.activeMainWindowDrag?.nativeDrag) return
    this.endMainWindowDrag({ fromNative: true })
  }

  endMainWindowDrag(options?: { fromNative?: boolean; force?: boolean }): void {
    if (
      this.activeMainWindowDrag?.nativeDrag &&
      process.platform === 'win32' &&
      !options?.fromNative &&
      !options?.force
    ) {
      // ReleaseCapture() during Windows native drag handoff triggers lostpointercapture/blur in
      // ToolPanelWorkspace; wait for native-drag-end from win_snap.node.
      return
    }
    this.stopMacWindowDragTracking()
    if (!this.activeMainWindowDrag) return
    this.activeMainWindowDrag = null
    this.immersiveHoverEnterAt = null
    this.clearImmersiveHoverDwellTimer()
    if (!this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
  }

  private startMacNativeWindowDragWatch(): void {
    if (this.macNativeWindowDragWatchTimer) return
    this.macNativeWindowDragWatchTimer = setInterval(() => {
      if (!this.activeMainWindowDrag?.nativeDrag) {
        this.stopMacNativeWindowDragWatch()
        return
      }
      if (!isMacPrimaryMouseButtonPressed()) {
        this.endMainWindowDrag()
      }
    }, 40)
    this.macNativeWindowDragWatchTimer.unref?.()
  }

  private stopMacNativeWindowDragWatch(): void {
    if (this.macNativeWindowDragWatchTimer) {
      clearInterval(this.macNativeWindowDragWatchTimer)
      this.macNativeWindowDragWatchTimer = null
    }
  }

  private stopMacWindowDragTracking(): void {
    this.stopMacNativeWindowDragWatch()
    this.unregisterMacWindowDragListener?.()
    this.unregisterMacWindowDragListener = null
  }

  toggleImmersiveMode(): LayoutState {
    this.stopTopChromeMotion()
    this.immersiveMode = !this.immersiveMode
    this.immersiveToolbarRevealed = false
    this.endMainWindowDrag({ force: true })
    if (this.immersiveMode) {
      this.clearShellHoverState()
    }
    this.savePersistedLayout()
    this.diagnosticsSink?.({
      category: 'viewport',
      event: 'immersive-mode-toggle',
      data: { immersiveMode: this.immersiveMode },
    })
    this.syncImmersiveHoverWatch()
    this.syncMacTrafficLightVisibility()
    this.updateViewBounds()
    this.emitLayoutState()
    this.onToastNotification?.({
      title: this.t('menus.toolbar.immersiveModeToastTitle'),
      message: this.immersiveMode
        ? this.t(
            this.immersiveToolbarTrigger === 'handle'
              ? 'menus.toolbar.immersiveModeEnteredHandleToast'
              : this.immersiveToolbarTrigger === 'shortcut'
                ? 'menus.toolbar.immersiveModeEnteredShortcutToast'
                : 'menus.toolbar.immersiveModeEnteredToast',
            {
              shortcut: getImmersiveModeShortcutLabel(process.platform, { compact: true }),
            },
          )
        : this.t('menus.toolbar.immersiveModeExitedToast'),
    })
    return this.getLayoutState()
  }

  setImmersiveToolbarRevealed(revealed: boolean): LayoutState {
    const next = this.immersiveMode && Boolean(revealed)
    if (this.immersiveToolbarRevealed === next) {
      return this.getLayoutState()
    }
    this.stopTopChromeMotion()
    this.immersiveToolbarRevealed = next
    this.immersiveHoverEnterAt = null
    this.immersiveToolbarLeaveAt = null
    if (next) {
      this.endMainWindowDrag({ force: true })
    } else {
      this.addressBarFocused = false
      this.clearShellHoverState()
    }
    this.diagnosticsSink?.({
      category: 'viewport',
      event: 'immersive-toolbar-reveal',
      data: { revealed: next },
    })
    this.syncImmersiveHoverWatch()
    this.syncMacTrafficLightVisibility()
    this.updateViewBounds()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  updateGameMetrics(raw: unknown): void {
    const prevScrollXAnomaly = this.isScrollXAnomaly()
    this.gameViewCtrl.updateGameMetrics(raw, this.mobageBarVisible, this.gbfSubmenuVisible, {
      mobileViewportMode: isMobileGameEntry(this.gameEntry),
    })
    if (this.isScrollXAnomaly() !== prevScrollXAnomaly) {
      this.emitLayoutState()
    }
  }

  toggleMobageBar(): LayoutState {
    this.boundsCtrl.clearInlineExpandSnapshot()
    const allowShrink = !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow)
    this.mobageBarVisible = !this.mobageBarVisible
    this.savePersistedLayout()
    this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink })
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleGbfSubmenu(): LayoutState {
    this.boundsCtrl.clearInlineExpandSnapshot()
    const allowShrink = !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow)
    this.gbfSubmenuVisible = !this.gbfSubmenuVisible
    this.savePersistedLayout()
    this.boundsCtrl.syncWindowToLayout(this.boundsHost, { allowShrink })
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setActiveTab(tab: ActiveRightTab): LayoutState {
    const wasCollapsed = this.rightCollapsed
    this.activeTab = tab
    this.sidePanelManageOpen = false
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    if (this.toolPanelAttachment === 'inline') {
      if (wasCollapsed) {
        this.boundsCtrl.syncWindowForInlinePanelToggle(this.boundsHost, 'expand')
      }
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
      this.updateViewBounds()
    } else {
      this.toolPanelDelegate?.setActiveTabState(this.activeTab, false)
      this.toolPanelDelegate?.show({ focus: true })
    }
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setPrimaryManageOpen(open: boolean): LayoutState {
    const wasCollapsed = this.rightCollapsed
    this.sidePanelManageOpen = Boolean(open)
    if (this.activeTab !== 'tarou') {
      this.activeTab = 'tarou'
    }
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    if (this.toolPanelAttachment === 'inline') {
      if (wasCollapsed) {
        this.boundsCtrl.syncWindowForInlinePanelToggle(this.boundsHost, 'expand')
      }
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
      this.updateViewBounds()
    } else {
      this.toolPanelDelegate?.setActiveTabState('tarou', this.sidePanelManageOpen)
      this.toolPanelDelegate?.show({ focus: true })
    }
    this.emitLayoutState()
    return this.getLayoutState()
  }

  /** @deprecated use setPrimaryManageOpen */
  setTarouManageOpen(open: boolean): LayoutState {
    return this.setPrimaryManageOpen(open)
  }

  toggleRightCollapse(): LayoutState {
    this.rightCollapsed = !this.rightCollapsed
    if (this.rightCollapsed) {
      this.endMainWindowDrag({ force: true })
    }
    if (this.toolPanelAttachment === 'inline') {
      this.savePersistedLayout()
      this.boundsCtrl.syncWindowForInlinePanelToggle(
        this.boundsHost,
        this.rightCollapsed ? 'collapse' : 'expand',
      )
      if (!this.rightCollapsed) {
        this.syncInlineToolPanelView()
        this.syncInlinePrimarySidePanel()
      }
      this.updateViewBounds()
      this.emitLayoutState()
      this.onOverlayBoundsChanged?.()
      return this.getLayoutState()
    }
    if (this.rightCollapsed) {
      this.toolPanelDelegate?.hide()
    } else {
      this.toolPanelDelegate?.setActiveTabState(this.activeTab, this.sidePanelManageOpen)
      this.toolPanelDelegate?.show({ focus: true })
    }
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  /**
   * GREE-only fallback mode for mouse-to-touch translation (`'off'` default because GREE game
   * views pass `--blink-settings=maxTouchPoints=0`, `'auto'` for canvas scenes, or `'always'`
   * across GBF game pages excluding `#authentication`).
   * Accepts legacy boolean values (`true` -> `'always'`, `false` -> `'off'`).
   */
  async setGreeTouchEmulation(mode: GreeTouchEmulationMode | boolean): Promise<LayoutState> {
    await this.applyGreeTouchEmulationPreference(normalizeGreeTouchEmulationMode(mode))
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  /**
   * Writes the preference through to the live view and every companion window.
   *
   * Turning the override ON mid-document is harmless; turning it OFF is not, because the
   * document may have bound touch listeners at load. Only that direction needs a reload, and
   * only for the window that actually had the override applied.
   */
  private async applyGreeTouchEmulationPreference(mode: GreeTouchEmulationMode): Promise<void> {
    this.greeTouchEmulation = mode
    const wasApplied = this.gameViewCtrl.isMobileTouchEmulationApplied()
    await this.gameViewCtrl.setMobileTouchEmulationMode(
      isMobileGameEntry(this.gameEntry) ? mode : 'off',
    )
    if (wasApplied && !this.gameViewCtrl.isMobileTouchEmulationApplied()) {
      this.reload()
    }
    this.companionTouchEmulationSync?.()
  }

  /**
   * Applies the persisted preference, combined with the current entry.
   *
   * `entrySwitch` marks the call that follows a `setGameEntry`: that path already navigates
   * every companion window through `syncUserAgent` (reload for same-origin, `loadURL` across
   * origins), so the touch sync must not reload them again — that would abort the in-flight
   * navigation and bounce the window back to the entry it was just leaving.
   */
  private applyGreeTouchEmulation(options?: { entrySwitch?: boolean }): void {
    void this.gameViewCtrl.setMobileTouchEmulationMode(
      isMobileGameEntry(this.gameEntry) ? this.greeTouchEmulation : 'off',
    )
    this.companionTouchEmulationSync?.(
      options?.entrySwitch ? { reloadOnDisable: false } : undefined,
    )
  }

  /**
   * Registered by the profile runtime once companion windows exist: they keep their own
   * `MobileTouchEmulationController` per window, so a preference or entry change has to be
   * pushed to them instead of being read at apply time.
   */
  setCompanionTouchEmulationSync(
    sync: ((options?: { reloadOnDisable?: boolean }) => void) | null,
  ): void {
    this.companionTouchEmulationSync = sync
  }

  /**
   * True while GREE touch emulation holds (or is installing) the shared CDP session on the
   * main game view. Consumers that share the debugger (the extension bridge) must not detach.
   */
  isMobileTouchEmulationHoldingCdp(): boolean {
    return this.gameViewCtrl.isMobileTouchEmulationActive()
  }

  /** Whether CDP touch emulation is currently applied on the live main game document. */
  isMobileTouchEmulationApplied(): boolean {
    return this.gameViewCtrl.isMobileTouchEmulationApplied()
  }

  /**
   * GREE-only CDP focus emulation (`Emulation.setFocusEmulationEnabled`, default `true`).
   * Toggles without reloading the document.
   */
  async setGreeFocusEmulation(enabled: boolean): Promise<LayoutState> {
    await this.applyGreeFocusEmulationPreference(Boolean(enabled))
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  private async applyGreeFocusEmulationPreference(enabled: boolean): Promise<void> {
    this.greeFocusEmulation = enabled
    await this.gameViewCtrl.setMobileFocusEmulationEnabled(
      isMobileGameEntry(this.gameEntry) ? enabled : false,
    )
    this.companionFocusEmulationSync?.()
  }

  private applyGreeFocusEmulation(): void {
    void this.gameViewCtrl.setMobileFocusEmulationEnabled(
      isMobileGameEntry(this.gameEntry) ? this.greeFocusEmulation : false,
    )
    this.companionFocusEmulationSync?.()
  }

  setCompanionFocusEmulationSync(sync: (() => void) | null): void {
    this.companionFocusEmulationSync = sync
  }

  /**
   * True while GREE focus emulation holds (or is installing) the shared CDP session on the
   * main game view. Consumers sharing the debugger must not detach while this is true.
   */
  isMobileFocusEmulationHoldingCdp(): boolean {
    return this.gameViewCtrl.isMobileFocusEmulationActive()
  }

  /** Whether CDP focus emulation is currently applied on the live main game document. */
  isMobileFocusEmulationApplied(): boolean {
    return this.gameViewCtrl.isMobileFocusEmulationApplied()
  }

  async setSkipRaidAnimCss(enabled: boolean): Promise<LayoutState> {
    await this.gameViewCtrl.setSkipRaidAnimCss(enabled)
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
    isMuted?: boolean
    skipRaidAnimCss?: boolean
    greeTouchEmulation?: GreeTouchEmulationMode | boolean
    greeFocusEmulation?: boolean
    gameZoomFactor?: number
    alwaysOnTop?: boolean
    immersiveMode?: boolean
  }, options?: { force?: boolean }): Promise<LayoutState> {
    this.boundsCtrl.clearInlineExpandSnapshot()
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
    if (typeof prefs.isMuted === 'boolean') {
      if (this.bossKeyMutedOverride) {
        this.wasMutedBeforeBossKey = prefs.isMuted
      } else {
        this.gameViewCtrl.setMutedState(prefs.isMuted)
        const sideWc = this.getPrimarySidePanelWebContents()
        if (sideWc) sideWc.setAudioMuted(prefs.isMuted || !this.primarySidePanelAudioEnabled)
      }
    }
    if (typeof prefs.skipRaidAnimCss === 'boolean') {
      await this.gameViewCtrl.setSkipRaidAnimCss(prefs.skipRaidAnimCss)
    }
    if (isGreeTouchEmulationInput(prefs.greeTouchEmulation)) {
      const nextMode = normalizeGreeTouchEmulationMode(prefs.greeTouchEmulation)
      if (this.greeTouchEmulation !== nextMode) {
        await this.applyGreeTouchEmulationPreference(nextMode)
      }
    }
    if (
      typeof prefs.greeFocusEmulation === 'boolean' &&
      this.greeFocusEmulation !== prefs.greeFocusEmulation
    ) {
      await this.applyGreeFocusEmulationPreference(prefs.greeFocusEmulation)
    }
    if (prefs.gameZoomFactor !== undefined) {
      this.gameViewCtrl.setGameZoomFactorValue(prefs.gameZoomFactor)
    }
    if (typeof prefs.alwaysOnTop === 'boolean' && this.alwaysOnTop !== prefs.alwaysOnTop) {
      this.alwaysOnTop = prefs.alwaysOnTop
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.setAlwaysOnTop(this.alwaysOnTop, 'floating')
      }
      this.syncOverlaysAlwaysOnTop()
      this.onAlwaysOnTopChanged?.(this.alwaysOnTop)
    }
    let immersiveModeChanged = false
    if (typeof prefs.immersiveMode === 'boolean' && this.immersiveMode !== prefs.immersiveMode) {
      this.immersiveMode = prefs.immersiveMode
      this.immersiveToolbarRevealed = false
      if (this.immersiveMode) {
        this.clearShellHoverState()
      }
      this.syncImmersiveHoverWatch()
      this.syncMacTrafficLightVisibility()
      immersiveModeChanged = true
    }
    if (this.toolPanelAttachment === 'inline') {
      this.toolPanelDelegate?.hide()
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
    } else {
      this.toolPanelDelegate?.setActiveTabState(this.activeTab, this.sidePanelManageOpen)
      this.toolPanelDelegate?.setPanelWidth(this.rightWidth)
      if (this.rightCollapsed || this.onboardingActive) {
        this.toolPanelDelegate?.hide()
      } else {
        this.toolPanelDelegate?.show({ focus: false })
      }
    }
    this.savePersistedLayout(options?.force === true)
    this.boundsCtrl.syncWindowToLayout(this.boundsHost, {
      allowShrink: !this.boundsCtrl.shouldPreserveSnappedWidth(this.mainWindow),
    })
    if (immersiveModeChanged || this.toolPanelAttachment === 'inline') {
      this.updateViewBounds()
    }
    this.emitLayoutState()
    this.onOverlayBoundsChanged?.()
    return this.getLayoutState()
  }

  async resetLayoutPreferences(options?: { clearWindowBounds?: boolean }): Promise<LayoutState> {
    this.boundsCtrl.clearRestoredSnappedHold()
    if (options?.clearWindowBounds) {
      this.boundsCtrl.setPersistedWindowBounds(undefined)
    }
    return this.applyLayoutPreferences({
      rightWidth: TOOL_PANEL_DEFAULT_WIDTH,
      activeTab: 'tarou',
      rightCollapsed: false,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      isMuted: false,
      skipRaidAnimCss: false,
      greeTouchEmulation: DEFAULT_GREE_TOUCH_EMULATION_MODE,
      greeFocusEmulation: DEFAULT_GREE_FOCUS_EMULATION,
      gameZoomFactor: DEFAULT_GAME_ZOOM_FACTOR,
      alwaysOnTop: false,
      immersiveMode: false,
    }, { force: true })
  }

  commitGameNavigation(url?: string): void {
    this.gameViewCtrl.commitGameNavigation(url)
    if (this.toolPanelAttachment === 'inline') {
      this.syncInlineToolPanelView()
      this.syncInlinePrimarySidePanel()
      this.updateViewBounds()
    }
  }

  isGameNavigationCommitted(): boolean {
    return this.gameViewCtrl.isGameNavigationCommitted()
  }

  navigateToEntryHome(): void {
    this.navigate(this.getDefaultEntryUrl())
  }

  setAddressBarFocused(focused: boolean): void {
    const next = Boolean(focused)
    this.addressBarFocused = next
    if (next) {
      this.immersiveToolbarLeaveAt = null
      this.clearImmersiveToolbarHideTimer()
    } else if (!this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
  }

  focusGameView(): void {
    this.addressBarFocused = false
    if (!this.immersiveHoverTimer) {
      this.evaluateImmersiveHover()
    }
    const wc = this.gameViewCtrl.getAliveGameWebContents()
    if (wc && !wc.isDestroyed()) {
      wc.focus()
    }
  }

  focusAddressBar(): void {
    if (this.onboardingActive || this.isClosing || this.isDisposed) return
    if (this.immersiveMode && !this.immersiveToolbarRevealed) {
      this.setImmersiveToolbarRevealed(true)
    }
    const win = this.mainWindow
    if (win && !win.isDestroyed()) {
      if (typeof win.isMinimized === 'function' && win.isMinimized()) {
        win.restore?.()
      }
      if (typeof win.isVisible === 'function' && !win.isVisible()) {
        win.show?.()
      }
      if (typeof win.isFocused === 'function' && !win.isFocused()) {
        win.focus?.()
      }
    }
    const shellWc = this.getShellWebContents()
    if (!shellWc || shellWc.isDestroyed()) return
    shellWc.focus()
    shellWc.send(IPC_CHANNELS.NAV_FOCUS_ADDRESS_BAR)
  }

  navigate(url: string): void {
    this.gameViewCtrl.navigate(url)
  }

  goBack(): void {
    this.gameViewCtrl.goBack()
  }

  goForward(): void {
    this.gameViewCtrl.goForward()
  }

  copyCurrentUrl(): string {
    return this.gameViewCtrl.copyCurrentUrl()
  }

  reload(): void {
    this.gameViewCtrl.reload()
  }

  toggleMute(): LayoutState {
    this.bossKeyMutedOverride = false
    this.gameViewCtrl.toggleMute()
    this.savePersistedLayout()
    return this.getLayoutState()
  }

  toggleDevTools(): LayoutState {
    this.gameViewCtrl.toggleDevTools()
    return this.getLayoutState()
  }

  showDevTools(): boolean {
    return this.gameViewCtrl.showDevTools()
  }

  updateViewBounds(options?: { motionTick?: boolean }): boolean {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.isDragging ||
      (typeof this.mainWindow.isMinimized === 'function' && this.mainWindow.isMinimized())
    ) {
      return false
    }
    if (this.minimizeKeepAlive.isParked()) {
      this.unparkGameViewFromMinimize()
    }
    const motionTick = Boolean(options?.motionTick)
    if (
      !motionTick &&
      (this.topChromeAnimator.isAnimating() ||
        (this.topChromeDragActive &&
          (this.onboardingActive || this.getEffectiveTitleBarHeight() === 0 || this.isDragging)))
    ) {
      this.stopTopChromeMotion()
    }
    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    if (contentWidth <= 0 || contentHeight <= 0) {
      return false
    }
    const inline = this.toolPanelAttachment === 'inline'
    const resolvedTop = this.resolveTopChromeLayout(contentHeight)
    const chromeStateChanged =
      !motionTick && resolvedTop.topChromeTier !== this.resolvedTopChromeTier
    if (!motionTick) {
      this.resolvedTopChromeTier = resolvedTop.topChromeTier
    }
    const activeMotion =
      motionTick || (this.topChromeDragActive && this.topChromeOverrideExtraHeight !== null)
    const topBarHeight =
      activeMotion && this.topChromeOverrideExtraHeight !== null && resolvedTop.titleBarHeight > 0
        ? resolvedTop.titleBarHeight + Math.round(this.topChromeOverrideExtraHeight)
        : resolvedTop.topBarHeight
    const mobileViewportMode = isMobileGameEntry(this.gameEntry)
    const layout = computeGameViewportLayout({
      contentWidth,
      contentHeight,
      topBarHeight,
      pinnedGameHeight: activeMotion ? (this.topChromePinnedGameHeight ?? undefined) : undefined,
      leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
      rightWidth: inline ? this.rightWidth : 0,
      rightCollapsed: inline ? this.rightCollapsed : true,
      splitterWidth: SPLITTER_WIDTH,
      minCenterWidth: MIN_CENTER_WIDTH,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      webZoomFactor: this.gameViewCtrl.getGameZoomFactor(),
      minStableGameWidth: this.gameViewCtrl.getStableGbfGameWidth(),
      mobileViewportMode,
      metrics: this.gameViewCtrl.getGameMetrics(),
    })
    this.lastEffectiveRightWidth = layout.effectiveRightWidth

    const hideCenter =
      this.isDragging ||
      this.onboardingActive ||
      this.gameViewCtrl.isStartupPending() ||
      this.gameViewCtrl.getGameLoadError() !== null
    this.gameViewCtrl.applyLayoutBounds(
      this.mainWindow,
      layout.clipBounds,
      layout.gameBounds,
      hideCenter,
      { mobileViewportMode, motionTick: activeMotion },
    )

    if (this.shellView && !this.shellView.webContents.isDestroyed()) {
      if (!motionTick) {
        this.shellView.setBounds({
          x: 0,
          y: 0,
          width: Math.max(1, contentWidth),
          height: Math.max(1, contentHeight),
        })
      }
      this.macShellHoleClipper.sync(this.mainWindow, layout.clipBounds, !hideCenter)
    }

    this.updateInlineToolPanelBounds(
      contentWidth,
      contentHeight,
      topBarHeight,
      layout.effectiveRightWidth,
    )

    if (this.inlinePrimarySidePanelView && !this.inlinePrimarySidePanelView.webContents.isDestroyed()) {
      const shouldShowSidePanel =
        !hideCenter &&
        !this.gameViewCtrl.isStartupPending() &&
        this.isInlinePrimarySidePanelActiveMode() &&
        Boolean(this.primarySidePanelUrl) &&
        layout.effectiveRightWidth > 0
      if (shouldShowSidePanel) {
        const topOffset = topBarHeight + RIGHT_HEADER_HEIGHT
        const sidePanelBounds: Rectangle = {
          x: Math.max(0, contentWidth - layout.effectiveRightWidth + RIGHT_SPLITTER_INSET),
          y: topOffset,
          width: Math.max(1, layout.effectiveRightWidth - RIGHT_SPLITTER_INSET),
          height: Math.max(0, contentHeight - topOffset),
        }
        this.inlinePrimarySidePanelView.setVisible(true)
        if (
          !this.lastInlineSidePanelBounds ||
          this.lastInlineSidePanelBounds.x !== sidePanelBounds.x ||
          this.lastInlineSidePanelBounds.y !== sidePanelBounds.y ||
          this.lastInlineSidePanelBounds.width !== sidePanelBounds.width ||
          this.lastInlineSidePanelBounds.height !== sidePanelBounds.height
        ) {
          this.inlinePrimarySidePanelView.setBounds(sidePanelBounds)
          this.lastInlineSidePanelBounds = sidePanelBounds
        }
      } else {
        this.inlinePrimarySidePanelView.setVisible(false)
        this.lastInlineSidePanelBounds = null
      }
    }

    if (motionTick) {
      return false
    }

    this.winSnapCtrl.syncRect(this.mainWindow, {
      contentWidth,
      topBarHeight: resolvedTop.titleBarHeight,
      isFullScreen: this.isFullScreen,
    })
    if (resolvedTop.titleBarHeight > 0 || this.isFullScreen || this.onboardingActive) {
      this.winSnapCtrl.syncTopDragBand(this.mainWindow, {
        contentWidth,
        dragAreaHeight: 0,
        leftMargin: 0,
        rightMargin: 0,
        enabled: false,
      })
    }

    this.syncCenterSlotVisibility()
    if (chromeStateChanged) {
      this.emitLayoutState()
    }
    this.onOverlayBoundsChanged?.()
    return true
  }
}
