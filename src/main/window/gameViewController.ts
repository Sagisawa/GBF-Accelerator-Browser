import path from 'node:path'
import {
  BrowserWindow,
  clipboard,
  Menu,
  View,
  WebContentsView,
  type BaseWindow,
  type MenuItemConstructorOptions,
  type Rectangle,
  type WebContents,
} from 'electron'
import { redactUrlForDiagnostics } from '@shared/diagnostics'
import { translate } from '@shared/i18n'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_GREE_FOCUS_EMULATION,
  DEFAULT_GREE_TOUCH_EMULATION_MODE,
  normalizeGreeTouchEmulationMode,
  stepGameZoomFactor,
  type AppLanguage,
  type AppTheme,
  type GameLoadError,
  type GamePageMetrics,
  type GreeTouchEmulationMode,
} from '@shared/types'
import { resolveAppIconPath } from '../appIcon'
import { BeforeMouseGestureTracker } from '../beforeMouseGestureTracker'
import type { DiagnosticsSink } from '../diagnostics'
import { attachGameWebContentsDiagnostics } from '../webContentsDiagnostics'
import type { ExtensionContextMenuItem } from '../extensionCompatProfile'
import type { GesturePointerPhase } from '../gestureManager'
import { queryWinSecondaryMouseButtonPressed } from '../winSnapHelper'
import {
  computeDesiredClipWidth,
  computeGameViewportScale,
  DEFAULT_GAME_METRICS,
  ReloadMetricsGuard,
  sanitizeGamePageMetrics,
} from '../gameViewport'
import {
  isAllowedPopupUrl,
  shouldIgnoreGameMetricsForUrls,
  shouldOpenPopupUrlInCompanion,
  shouldResetGameMetricsForUrl,
} from '../gbfDomains'
import { MacViewClipper } from '../macClipHelper'
import {
  attachMobageGoogleLoginObserver,
  safeGetWebContentsUrl,
} from '../mobageGoogleLoginHint'
import {
  registerTrackpadSwipeTarget,
  resolveActiveSwipeMode,
  syncTrackpadSwipeMonitor,
  syncTrackpadSwipeTargetOverlay,
} from '../macTrackpadSwipeBack'
import { GreeAuthReadinessTracker } from '../greeAuthReadiness'
import { MobileScrollbarCssController } from '../mobileScrollbarCss'
import {
  buildGameViewAdditionalArguments,
  isGreeTouchEmulationTargetUrl,
  MobileTouchEmulationController,
} from '../mobileTouchEmulation'
import {
  isGreeFocusEmulationTargetUrl,
  MobileFocusEmulationController,
} from '../mobileFocusEmulation'
import { RaidNoAnimCssController } from '../raidNoAnimCss'
import {
  canNavigateHistoryBack,
  canNavigateHistoryForward,
  getCommittedExternalNavigationTitle,
  navigateHistoryBack,
  navigateHistoryForward,
} from './historyNavigation'
import { DeferredSyncScheduler } from './deferredSyncScheduler'
import { inspectElementDetached } from './devToolsInspect'

export interface GameViewCallbacks {
  getMainWindow(): BaseWindow | null
  getDefaultEntryUrl(): string
  isClosingOrDisposed(): boolean
  getTheme(): AppTheme
  /** macOS trackpad swipe config; absent on unsupported platforms. */
  getTrackpadSwipeConfig?(): { enabled: boolean; backDirection: 'left' | 'right' }
  getLanguage(): AppLanguage
  getAlwaysOnTop(): boolean
  getKeepRunningInBackground(): boolean
  getTarouAudioMuted(): boolean
  /** @deprecated unused; kept optional only for legacy test callbacks */
  getTarouSidePanelWebContents?(): WebContents | null
  setTarouSidePanelMuted(muted: boolean): void
  trackPopupWindow(popup: BrowserWindow, options?: { usesAppIcon?: boolean }): void
  onBeforeInputEvent?(input: Electron.Input, source: 'game' | 'shell'): boolean
  onBeforeMouseEvent?(mouse: Electron.MouseInputEvent, source: 'game' | 'shell'): boolean
  onNativeRightButtonEvent?(phase: 'down' | 'up'): void
  onShouldSuppressContextMenu?(): boolean
  onDeferContextMenu?(showMenu: () => void, options?: { deferOnMouseDown?: boolean }): boolean
  isGestureEnabled?(): boolean
  onGesturePointerEvent?(phase: GesturePointerPhase): void
  onGestureCancel?(): void
  onGameInputFocusReset?(): void
  onGameWebContentsBlur?(): void
  onOverlayBoundsChanged?(): void
  onGameWebContentsCreated?(wc: WebContents): void
  onContextMenuAction?(
    menuItemId: string,
    extra: { srcUrl?: string; pageUrl?: string },
    extensionId?: string,
  ): void
  onCompanionOpenRequested?(url?: string): void
  onToastNotification?(payload: { title: string; message: string }): void
  onGameMetricsChanged(
    prevHasGameColumn: boolean,
    prevHoleWidth: number | null,
    options?: { suppressShrink?: boolean },
  ): void
  getMobageBarVisible?(): boolean
  getGbfSubmenuVisible?(): boolean
  getMobileViewportMode?(): boolean
  onGreeAuthPreconnectRequested?(): void
  /** Passive Mobage-initiated Google sign-in detected on the game view or an auth popup. */
  onMobageGoogleLoginDetected?(sourceWindow?: BaseWindow): void
  onReloadMetricsSettled?(committedMetrics: GamePageMetrics | null): void
  /** Passive favicon capture for external pages opened in the main game view. */
  onPageFaviconUpdated?(
    pageUrl: string,
    favicons: readonly string[],
    session?: Electron.Session | null,
  ): void
  /** Main-frame `<title>` of the document in the game view (external pages only matter). */
  onPageTitleUpdated?(title: string, explicitSet: boolean): void
  /** A main-frame navigation committed; `restoredTitle` is non-empty for BFCache history restores. */
  onMainFrameNavigated?(url: string, restoredTitle: string): void
  onStateChanged(): void
  onSyncVisibility(): void
  onUpdateViewBounds(): void
  /**
   * Commits a zoom that has already been applied and clipped: persists the layout, re-fits
   * the window width and broadcasts the new state. `onUpdateViewBounds` alone is not enough
   * (it only recomputes the in-window clip), so without this the zoom never survives restart.
   */
  onZoomCommitted?(): void
}

function boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

let nextSwipeTargetSeq = 0

/** Wheel-driven zoom settles this long after the last step before persisting / resizing. */
const ZOOM_SYNC_DEBOUNCE_MS = 220

export class GameViewController {
  private readonly partition: string
  private readonly preloadDir: string
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly callbacks: GameViewCallbacks
  private readonly raidNoAnimCtrl = new RaidNoAnimCssController(false)
  private readonly mobileScrollbarCssCtrl: MobileScrollbarCssController
  private readonly mobileTouchEmulationCtrl: MobileTouchEmulationController
  private readonly mobileFocusEmulationCtrl: MobileFocusEmulationController
  private readonly beforeMouseGestureTracker: BeforeMouseGestureTracker
  /** Entry-level mode; the URL gate decides whether emulation is actually applied. */
  private greeTouchEmulationMode: GreeTouchEmulationMode = 'off'
  /** Entry-level flag; the URL gate decides whether focus emulation is actually applied. */
  private greeFocusEmulationEnabled = false
  private readonly greeAuthReadiness: GreeAuthReadinessTracker
  private readonly macClipper = new MacViewClipper('main-game')
  private readonly reloadMetricsGuard: ReloadMetricsGuard

  private gameClipView: View | null = null
  private gameView: WebContentsView | null = null
  private gameMetrics: GamePageMetrics = { ...DEFAULT_GAME_METRICS }
  private stableGbfGameWidth = 0
  private lastClipBounds: Rectangle | null = null
  private lastGameBounds: Rectangle | null = null
  private clipChangedDuringMotion = false
  private recreateGameViewImmediate: NodeJS.Immediate | null = null
  private gameLoadError: GameLoadError | null = null
  private isMuted = false
  private isDevToolsOpen = false
  private currentUrl = ''
  private currentTitle = 'Granblue Fantasy'
  private pendingNavigation: string | null = null
  private gameNavigationCommitted = false
  private startupPending = false
  private gameZoomFactor = DEFAULT_GAME_ZOOM_FACTOR
  /**
   * Ctrl+wheel steps arrive in bursts, and each commit either rewrites `layout.json`
   * (`writeJsonAtomicSync`) or resizes the window (`setBounds`). Coalesce the burst and
   * commit once the wheel settles; keyboard zoom stays synchronous.
   */
  private readonly zoomSync: DeferredSyncScheduler
  private isGameVisible = true
  private hardReloadInFlight: Promise<void> | null = null
  private lastHardReloadAt = 0
  private readonly swipeTargetId: string
  private disposeTrackpadSwipe: (() => void) | null = null
  private extensionContextMenuGroups = new Map<
    string,
    { extensionId?: string; title: string; items: ExtensionContextMenuItem[] }
  >()

  constructor(options: {
    partition: string
    preloadDir: string
    initialUrl: string
    diagnosticsSink?: DiagnosticsSink
    callbacks: GameViewCallbacks
  }) {
    this.partition = options.partition
    this.preloadDir = options.preloadDir
    this.currentUrl = options.initialUrl
    this.diagnosticsSink = options.diagnosticsSink
    this.callbacks = options.callbacks
    this.zoomSync = new DeferredSyncScheduler(() => {
      this.callbacks.onZoomCommitted?.()
    }, ZOOM_SYNC_DEBOUNCE_MS)
    this.swipeTargetId = `main:${options.partition}:${++nextSwipeTargetSeq}`
    this.mobileScrollbarCssCtrl = new MobileScrollbarCssController(
      Boolean(options.callbacks.getMobileViewportMode?.()),
    )
    this.greeTouchEmulationMode = options.callbacks.getMobileViewportMode?.()
      ? DEFAULT_GREE_TOUCH_EMULATION_MODE
      : 'off'
    this.greeFocusEmulationEnabled = options.callbacks.getMobileViewportMode?.()
      ? DEFAULT_GREE_FOCUS_EMULATION
      : false
    this.mobileTouchEmulationCtrl = new MobileTouchEmulationController(
      false,
      options.diagnosticsSink,
    )
    this.mobileFocusEmulationCtrl = new MobileFocusEmulationController(
      false,
      options.diagnosticsSink,
    )
    this.beforeMouseGestureTracker = new BeforeMouseGestureTracker({
      isActive: () =>
        this.mobileTouchEmulationCtrl.isApplied() && (this.callbacks.isGestureEnabled?.() ?? true),
      onPointerPhase: (phase) => this.callbacks.onGesturePointerEvent?.(phase),
      isSecondaryButtonPressed: () => queryWinSecondaryMouseButtonPressed(),
    })
    this.greeAuthReadiness = new GreeAuthReadinessTracker({
      onEnterAuthPage: () => {
        this.callbacks.onGreeAuthPreconnectRequested?.()
      },
      onStateChanged: (event) => {
        if (this.callbacks.isClosingOrDisposed()) return
        this.callbacks.onToastNotification?.({
          title: this.t('greeAuth.toastTitle'),
          message: this.t(event === 'loading' ? 'greeAuth.initializing' : 'greeAuth.ready'),
        })
      },
    })
    this.reloadMetricsGuard = new ReloadMetricsGuard({
      onSettled: (committedMetrics) => {
        if (this.callbacks.isClosingOrDisposed()) return
        this.callbacks.onReloadMetricsSettled?.(committedMetrics)
      },
    })

    // Trackpad swipe navigation. The gesture source is AppKit's NSEvent monitor, so it
    // only exists on macOS. The monitor is installed only while the feature is actually
    // live — an off switch must cost nothing — and `setTrackpadSwipeEnabled` re-evaluates
    // on every settings change, so toggling does not need a restart.
    if (process.platform === 'darwin') {
      this.setTrackpadSwipeEnabled()
    } else if (this.callbacks.getTrackpadSwipeConfig?.().enabled) {
      console.warn(
        `[swipe-back] trackpad swipe is macOS-only; setting ignored on ${process.platform}`,
      )
    }
  }

  /**
   * Turns the native gesture monitor on or off at runtime (macOS).
   *
   * Registration follows the setting instead of being unconditional: while the feature
   * is off, no monitor is installed at all, so scrolling costs exactly what it did
   * before the feature existed. Called from the settings-changed handler, and safe to
   * call repeatedly.
   */
  setTrackpadSwipeEnabled(): void {
    if (process.platform !== 'darwin') return
    // A settings change can reach a controller whose window is already closing; detaching
    // ensures a listener never outlives the view it serves.
    if (this.callbacks.isClosingOrDisposed()) {
      this.releaseTrackpadSwipe()
      return
    }
    const config = this.callbacks.getTrackpadSwipeConfig?.() ?? null
    if (resolveActiveSwipeMode(config) !== 'off') {
      this.attachTrackpadSwipe()
      syncTrackpadSwipeMonitor()
    } else {
      this.releaseTrackpadSwipe()
    }
  }

  /** Registers this game view as a swipe target; no-op when already registered. */
  private attachTrackpadSwipe(): void {
    if (process.platform !== 'darwin' || this.disposeTrackpadSwipe) return
    this.disposeTrackpadSwipe = registerTrackpadSwipeTarget({
      id: this.swipeTargetId,
      getWindow: () => this.callbacks.getMainWindow(),
      getWebContents: () => this.getAliveGameWebContents(),
      getGameBounds: () => this.gameClipView?.getBounds?.() ?? this.lastClipBounds,
      isGameVisible: () => this.isGameVisible,
      getConfig: () => this.callbacks.getTrackpadSwipeConfig?.() ?? null,
      getTheme: () => this.callbacks.getTheme(),
      getDiagnostics: () => this.diagnosticsSink ?? null,
    })
  }

  /** Pushes updated bounds/visibility/history/theme to the native swipe indicator. */
  syncTrackpadSwipeOverlay(): void {
    if (process.platform !== 'darwin' || !this.disposeTrackpadSwipe) return
    syncTrackpadSwipeTargetOverlay(this.swipeTargetId)
  }

  /** Detaches the trackpad swipe listener (macOS). Safe to call more than once. */
  releaseTrackpadSwipe(): void {
    const dispose = this.disposeTrackpadSwipe
    this.disposeTrackpadSwipe = null
    dispose?.()
  }

  getGameView(): WebContentsView | null {
    return this.gameView
  }

  getGameClipView(): View | null {
    return this.gameClipView
  }

  getGameMetrics(): GamePageMetrics {
    return this.gameMetrics
  }

  getStableGbfGameWidth(): number {
    return this.stableGbfGameWidth
  }

  getLastClipBounds(): Rectangle | null {
    return this.lastClipBounds
  }

  getGameZoomFactor(): number {
    return this.gameZoomFactor
  }

  setGameZoomFactorValue(zoom: number): void {
    // Any direct zoom write (restore, menu, IPC) supersedes a wheel burst still awaiting
    // its deferred commit; the deferred path re-arms right after this call.
    this.zoomSync.cancel()
    this.gameZoomFactor = clampGameZoomFactor(zoom)
    const wc = this.getAliveGameWebContents()
    if (wc) {
      wc.setZoomFactor(this.gameZoomFactor)
    }
  }

  isSkipRaidAnimEnabled(): boolean {
    return this.raidNoAnimCtrl.isEnabled()
  }

  async setSkipRaidAnimCss(enabled: boolean): Promise<void> {
    await this.raidNoAnimCtrl.setEnabled(enabled, this.getAliveGameWebContents())
  }

  async setMobileScrollbarHidden(enabled: boolean): Promise<void> {
    await this.mobileScrollbarCssCtrl.setEnabled(enabled, this.getAliveGameWebContents())
  }

  /**
   * Mirrors `setMobileScrollbarHidden` for the GREE SP touch emulation. A live entry switch
   * (web / gree) reaches this without recreating the view, so it must be able to turn the
   * override off again.
   */
  async setMobileTouchEmulationMode(mode: GreeTouchEmulationMode): Promise<void> {
    this.greeTouchEmulationMode = normalizeGreeTouchEmulationMode(mode)
    await this.applyMobileTouchEmulation()
  }

  /**
   * Compatibility wrapper accepting either a mode string or legacy boolean (`true` -> `'always'`,
   * `false` -> `'off'`).
   */
  async setMobileTouchEmulationEnabled(
    modeOrEnabled: GreeTouchEmulationMode | boolean,
  ): Promise<void> {
    await this.setMobileTouchEmulationMode(normalizeGreeTouchEmulationMode(modeOrEnabled))
  }

  /** Clears any in-flight before-mouse gesture tracker state without re-emitting cancel. */
  resetBeforeMouseGesture(): void {
    this.beforeMouseGestureTracker.reset()
  }

  /** Whether the override is currently in effect on the live document. */
  isMobileTouchEmulationApplied(): boolean {
    return this.mobileTouchEmulationCtrl.isApplied()
  }

  /**
   * True while an override is installed or still being installed. The extension bridge must
   * not detach the shared CDP session while this is true (docs/p0-exceptions.md ⑤).
   */
  isMobileTouchEmulationActive(): boolean {
    return this.mobileTouchEmulationCtrl.hasActiveOrPendingOverride()
  }

  /**
   * Enables or disables GREE CDP focus emulation without reloading the document.
   */
  async setMobileFocusEmulationEnabled(enabled: boolean): Promise<void> {
    this.greeFocusEmulationEnabled = Boolean(enabled)
    await this.applyMobileFocusEmulation()
  }

  /** Whether CDP focus emulation is currently in effect on the live document. */
  isMobileFocusEmulationApplied(): boolean {
    return this.mobileFocusEmulationCtrl.isApplied()
  }

  /**
   * True while CDP focus emulation is installed or still being installed. The extension
   * bridge must not detach the shared CDP session while this is true (docs/p0-exceptions.md ⑤).
   */
  isMobileFocusEmulationActive(): boolean {
    return this.mobileFocusEmulationCtrl.hasActiveOrPendingOverride()
  }

  private async applyMobileFocusEmulation(targetUrl?: string): Promise<void> {
    if (
      !this.greeFocusEmulationEnabled &&
      !this.mobileFocusEmulationCtrl.hasActiveOrPendingOverride()
    ) {
      return
    }
    const wc = this.getAliveGameWebContents()
    const url = targetUrl ?? wc?.getURL() ?? this.currentUrl
    const shouldEnable = this.greeFocusEmulationEnabled && isGreeFocusEmulationTargetUrl(url)
    await this.mobileFocusEmulationCtrl.setEnabled(shouldEnable, wc)
  }

  /**
   * Applies optional CDP touch emulation according to `greeTouchEmulationMode` (`'off'` default
   * since GREE game views pass `--blink-settings=maxTouchPoints=0`, `'auto'` for known createjs
   * canvas production routes, `'always'` across GBF game pages excluding `#authentication`).
   * `targetUrl` lets a navigation handler pass the URL it is about to commit, since `getURL()`
   * still reports the outgoing document at that point.
   *
   * `allowDisable` must stay false for in-document (hash) navigations: a document that
   * loaded with emulation on has already bound touch listeners, and taking them away
   * mid-document would leave its DOM unclickable.
   */
  private async applyMobileTouchEmulation(
    targetUrl?: string,
    options?: { allowDisable?: boolean },
  ): Promise<void> {
    // Every navigation on every platform lands here. Mode `'off'` and no override in
    // effect *or in flight* means there is nothing this call could do: the only way it turns
    // something OFF is when the controller still owns the switch or an override. Checking
    // `isApplied()` alone would skip the cancel while `apply()` is parked on its CDP
    // commands, and the parked apply would then install the override after the switch (or the
    // entry) already moved away from GREE.
    if (
      this.greeTouchEmulationMode === 'off' &&
      !this.mobileTouchEmulationCtrl.hasActiveOrPendingOverride()
    ) {
      return
    }
    const wc = this.getAliveGameWebContents()
    const url = targetUrl ?? wc?.getURL() ?? this.currentUrl
    const shouldEnable = isGreeTouchEmulationTargetUrl(url, this.greeTouchEmulationMode)
    if (!shouldEnable && options?.allowDisable === false) return
    const wasApplied = this.mobileTouchEmulationCtrl.isApplied()
    await this.mobileTouchEmulationCtrl.setEnabled(shouldEnable, wc)
    if (wasApplied !== this.mobileTouchEmulationCtrl.isApplied()) {
      this.beforeMouseGestureTracker.reset()
      this.callbacks.onGestureCancel?.()
    }
  }

  isMutedState(): boolean {
    return this.isMuted
  }

  setMutedState(muted: boolean): void {
    this.isMuted = muted
    const wc = this.getAliveGameWebContents()
    if (wc) {
      wc.setAudioMuted(muted)
    }
  }

  isDevToolsOpenState(): boolean {
    return this.isDevToolsOpen
  }

  getCurrentUrl(): string {
    return this.currentUrl
  }

  setCurrentUrl(url: string): void {
    this.currentUrl = url
    if (!this.gameNavigationCommitted) {
      this.pendingNavigation = url
    }
  }

  setPendingNavigation(url: string): void {
    if (!this.gameNavigationCommitted) {
      this.pendingNavigation = url
    }
  }

  isGameNavigationCommitted(): boolean {
    return this.gameNavigationCommitted
  }

  isStartupPending(): boolean {
    return this.startupPending
  }

  getGameLoadError(): GameLoadError | null {
    return this.gameLoadError ? { ...this.gameLoadError } : null
  }

  setExtensionContextMenuItems(
    extensionId: string | undefined,
    items: ExtensionContextMenuItem[],
    extensionName?: string,
  ): void {
    const key = extensionId || '__default__'
    if (!items || items.length === 0) {
      this.extensionContextMenuGroups.delete(key)
      return
    }
    const prevTitle = this.extensionContextMenuGroups.get(key)?.title
    const trimmed = extensionName?.trim()
    this.extensionContextMenuGroups.set(key, {
      extensionId,
      title: trimmed || prevTitle || 'Extension',
      items,
    })
  }

  /** @deprecated use setExtensionContextMenuItems */
  setTarouContextMenuItems(items: ExtensionContextMenuItem[], extensionName?: string): void {
    this.setExtensionContextMenuItems(undefined, items, extensionName)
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
    const mainWindow = this.callbacks.getMainWindow()
    return {
      id: wc ? wc.id : 1,
      windowId: mainWindow && !mainWindow.isDestroyed() ? mainWindow.id : 1,
      url: wc ? wc.getURL() || this.currentUrl : this.currentUrl,
      title: wc ? wc.getTitle() || this.currentTitle : this.currentTitle,
    }
  }

  getEffectiveGameScale(): number {
    return computeGameViewportScale(this.gameMetrics, this.gameZoomFactor)
  }

  getGameHoleWidth(
    mobageBarVisible: boolean,
    gbfSubmenuVisible: boolean,
    mobileViewportMode = false,
  ): number | null {
    if (!this.gameMetrics.hasGameColumn || this.gameMetrics.hasModalOverlay) {
      return null
    }
    return computeDesiredClipWidth(
      mobageBarVisible,
      gbfSubmenuVisible,
      this.gameMetrics,
      this.gameZoomFactor,
      mobileViewportMode,
    )
  }

  setUserAgent(ua: string): void {
    const wc = this.getAliveGameWebContents()
    if (wc && ua) {
      wc.setUserAgent(ua)
    }
  }

  resetStableViewportWidth(): void {
    this.stableGbfGameWidth = 0
    this.gameMetrics = { ...DEFAULT_GAME_METRICS }
    this.reloadMetricsGuard.reset()
  }

  resetForNewWindow(): void {
    this.stableGbfGameWidth = 0
    this.reloadMetricsGuard.reset()
  }

  resetMacClipper(mainWindow: BaseWindow | null): void {
    this.macClipper.reset(mainWindow)
  }

  syncMacClipper(mainWindow: BaseWindow | null, clipBounds: Rectangle | null, visible: boolean): void {
    this.macClipper.sync(mainWindow, clipBounds, visible)
  }

  syncVisibility(hideCenter: boolean): void {
    const nextVisible = !hideCenter
    const changed = this.isGameVisible !== nextVisible
    this.isGameVisible = nextVisible
    this.macClipper.sync(this.callbacks.getMainWindow(), this.lastClipBounds, !hideCenter)
    if (this.gameClipView) {
      this.gameClipView.setVisible(!hideCenter)
    }
    if (this.gameView && this.getAliveGameWebContents()) {
      this.gameView.setVisible(!hideCenter)
    }
    if (changed) {
      this.syncTrackpadSwipeOverlay()
    }
  }

  applyLayoutBounds(
    mainWindow: BaseWindow,
    clipBounds: Rectangle,
    gameBounds: Rectangle,
    hideCenter: boolean,
    options?: { mobileViewportMode?: boolean; motionTick?: boolean },
  ): void {
    const motionTick = Boolean(options?.motionTick)
    const nextVisible = !hideCenter
    const visibilityChanged = this.isGameVisible !== nextVisible
    this.isGameVisible = nextVisible
    if (
      !options?.mobileViewportMode &&
      this.gameMetrics.hasGameColumn &&
      !this.gameMetrics.hasModalOverlay
    ) {
      this.stableGbfGameWidth = Math.max(this.stableGbfGameWidth, gameBounds.width)
    }
    const clipChanged = !boundsEqual(this.lastClipBounds, clipBounds)
    const clipSizeChanged =
      !this.lastClipBounds ||
      this.lastClipBounds.width !== clipBounds.width ||
      this.lastClipBounds.height !== clipBounds.height
    const gameChanged = !boundsEqual(this.lastGameBounds, gameBounds)

    if (motionTick) {
      if (clipChanged) this.clipChangedDuringMotion = true
    }
    const effectiveClipChanged = clipChanged || (!motionTick && this.clipChangedDuringMotion)
    if (!motionTick) {
      this.clipChangedDuringMotion = false
    }

    if (this.gameClipView && clipChanged) {
      this.gameClipView.setBounds(clipBounds)
    }
    if (this.gameView && this.getAliveGameWebContents()) {
      if (gameChanged) {
        this.gameView.setBounds(gameBounds)
      } else if (!motionTick && clipSizeChanged && process.platform !== 'darwin') {
        this.gameView.setBounds({ ...gameBounds, x: gameBounds.x - 1 })
        this.gameView.setBounds(gameBounds)
      }
    }

    this.lastClipBounds = { ...clipBounds }
    this.lastGameBounds = { ...gameBounds }
    this.macClipper.sync(mainWindow, clipBounds, !hideCenter)
    if (!motionTick && (effectiveClipChanged || visibilityChanged)) {
      this.syncTrackpadSwipeOverlay()
    }
  }

  updateGameMetrics(
    raw: unknown,
    mobageBarVisible: boolean,
    gbfSubmenuVisible: boolean,
    options?: { mobileViewportMode?: boolean },
  ): void {
    const liveUrl = this.getAliveGameWebContents()?.getURL() || ''
    if (shouldIgnoreGameMetricsForUrls(this.currentUrl, liveUrl)) {
      return
    }
    const nextMetrics = sanitizeGamePageMetrics(raw)
    const mobileViewportMode = Boolean(options?.mobileViewportMode)
    const decision = this.reloadMetricsGuard.evaluateIncomingMetrics(
      nextMetrics,
      mobageBarVisible,
      gbfSubmenuVisible,
      this.gameZoomFactor,
      { mobileViewportMode },
    )
    if (!decision.applyNow) {
      this.diagnosticsSink?.({
        category: 'viewport',
        event: 'game-metrics-reload-deferred',
        data: {
          hasGameColumn: nextMetrics.hasGameColumn,
          gameWidthPx: nextMetrics.gameWidthPx,
          leftOffsetPx: nextMetrics.leftOffsetPx,
          hasMobageBar: nextMetrics.hasMobageBar,
          zoom: nextMetrics.zoom,
        },
      })
      return
    }
    const prevHasGameColumn = this.gameMetrics.hasGameColumn
    const prevHoleWidth = this.getGameHoleWidth(
      mobageBarVisible,
      gbfSubmenuVisible,
      mobileViewportMode,
    )
    this.gameMetrics = nextMetrics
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
    this.callbacks.onGameMetricsChanged(prevHasGameColumn, prevHoleWidth, {
      suppressShrink: decision.suppressShrink,
    })
  }

  mountGameView(
    initialUrl: string,
    options?: { deferNavigation?: boolean },
  ): WebContentsView {
    const mainWindow = this.callbacks.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('Cannot mount gameView without an active mainWindow')
    }

    const keepRunning = this.callbacks.getKeepRunningInBackground()
    const additionalArguments = buildGameViewAdditionalArguments(
      Boolean(this.callbacks.getMobileViewportMode?.()),
    )
    const gameView = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        preload: path.join(this.preloadDir, 'gamePreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !keepRunning,
        ...(additionalArguments.length > 0 ? { additionalArguments } : {}),
      },
    })
    gameView.setBackgroundColor('#0a101c')
    if (!this.gameClipView) {
      this.gameClipView = new View()
      mainWindow.contentView.addChildView(this.gameClipView, 0)
    }
    this.macClipper.captureBeforeMount(mainWindow)
    this.gameClipView.addChildView(gameView)
    this.gameView = gameView
    this.mobileScrollbarCssCtrl.onMainFrameNavigationStart()

    const wc = gameView.webContents
    wc.setBackgroundThrottling(!keepRunning)
    wc.setAudioMuted(this.isMuted)
    wc.setZoomFactor(this.gameZoomFactor)
    this.configureWindowOpenHandler(wc)
    this.attachDiagnosticsToGameWebContents(wc)
    this.attachMobageGoogleLoginObserverForWc(wc, {
      sourceWindow: this.callbacks.getMainWindow(),
    })

    wc.on('before-input-event', (event, input) => {
      if (this.handleGameZoomKeyInput(input)) {
        event.preventDefault()
        return
      }
      if (this.callbacks.onBeforeInputEvent?.(input, 'game')) {
        event.preventDefault()
      }
    })
    wc.on('before-mouse-event', (event, mouse) => {
      if (
        (mouse.button as string | undefined) === 'right' &&
        (mouse.type === 'mouseDown' || mouse.type === 'mouseUp')
      ) {
        this.callbacks.onNativeRightButtonEvent?.(mouse.type === 'mouseDown' ? 'down' : 'up')
      }
      this.beforeMouseGestureTracker.handleBeforeMouseEvent(mouse)
      if (this.callbacks.onBeforeMouseEvent?.(mouse, 'game')) {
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
        this.setGameZoomFactorDeferred(
          stepGameZoomFactor(this.gameZoomFactor, wheel.deltaY > 0 ? 1 : -1),
        )
      }
    })

    wc.on('did-start-navigation', (_e, url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      this.reloadMetricsGuard.onNavigationStart(this.gameMetrics)
      if (this.gameLoadError) {
        this.gameLoadError = null
        this.callbacks.onSyncVisibility()
        this.callbacks.onStateChanged()
      }
      this.raidNoAnimCtrl.onMainFrameNavigationStart()
      this.mobileScrollbarCssCtrl.onMainFrameNavigationStart()
      // The outgoing document still owns getURL(), so pass the URL being committed.
      void this.applyMobileTouchEmulation(url, { allowDisable: true })
      void this.applyMobileFocusEmulation(url)
      this.beforeMouseGestureTracker.reset()
      this.callbacks.onGestureCancel?.()
      this.callbacks.onGameInputFocusReset?.()
      this.callbacks.onOverlayBoundsChanged?.()
    })

    wc.on('did-navigate', (_e, url) => {
      this.currentUrl = url
      this.callbacks.onMainFrameNavigated?.(url, getCommittedExternalNavigationTitle(wc, url))
      const resetMetrics = shouldResetGameMetricsForUrl(url)
      this.reloadMetricsGuard.onNavigationCommitted(resetMetrics)
      if (resetMetrics) {
        this.gameMetrics = { ...DEFAULT_GAME_METRICS }
        this.stableGbfGameWidth = 0
        this.callbacks.onUpdateViewBounds()
      }
      this.callbacks.onOverlayBoundsChanged?.()
      this.callbacks.onStateChanged()
      if (!wc.isDestroyed()) {
        void this.mobileScrollbarCssCtrl.sync(wc)
      }
      void this.applyMobileTouchEmulation(url, { allowDisable: true })
      void this.applyMobileFocusEmulation(url)
      this.greeAuthReadiness.onMainFrameUrl(
        url,
        Boolean(this.callbacks.getMobileViewportMode?.()),
      )
      this.syncTrackpadSwipeOverlay()
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      // A subframe hash change never changes what the main document is showing.
      if (!isMainFrame) return
      this.currentUrl = url
      // Hash navigation keeps the same document: enabling is safe, disabling is not.
      void this.applyMobileTouchEmulation(url, { allowDisable: false })
      // Focus emulation can safely turn off mid-document (e.g. entering `#authentication`).
      void this.applyMobileFocusEmulation(url)
      this.callbacks.onStateChanged()
      this.greeAuthReadiness.onMainFrameUrl(
        url,
        Boolean(this.callbacks.getMobileViewportMode?.()),
      )
      this.syncTrackpadSwipeOverlay()
    })
    wc.on('did-frame-navigate', (_e, url, _httpResponseCode, _httpStatusText, isMainFrame) => {
      if (isMainFrame) return
      this.greeAuthReadiness.onSubFrameNavigate(
        url,
        Boolean(this.callbacks.getMobileViewportMode?.()),
      )
    })
    wc.on('dom-ready', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(this.gameZoomFactor)
        void this.raidNoAnimCtrl.sync(wc)
        void this.mobileScrollbarCssCtrl.sync(wc)
        // Enable-only: by DOMContentLoaded the document has already bound its input model,
        // so dropping the override here could leave it with listeners it can never feed.
        void this.applyMobileTouchEmulation(undefined, { allowDisable: false })
        void this.applyMobileFocusEmulation(undefined)
      }
    })
    const handleMainFrameLoadDone = (allowUncommitted = false): void => {
      this.reloadMetricsGuard.onLoadFinished(
        this.gameMetrics,
        this.callbacks.getMobageBarVisible?.() ?? false,
        this.callbacks.getGbfSubmenuVisible?.() ?? false,
        this.gameZoomFactor,
        {
          allowUncommitted,
          mobileViewportMode: this.callbacks.getMobileViewportMode?.() ?? false,
        },
      )
    }
    wc.on('did-finish-load', () => {
      if (!wc.isDestroyed()) {
        wc.setZoomFactor(this.gameZoomFactor)
      }
      handleMainFrameLoadDone(false)
      if (this.gameLoadError) {
        this.gameLoadError = null
        this.callbacks.onSyncVisibility()
        this.callbacks.onOverlayBoundsChanged?.()
        this.callbacks.onStateChanged()
      }
      this.syncTrackpadSwipeOverlay()
    })
    wc.on('did-stop-loading', () => {
      handleMainFrameLoadDone(true)
    })
    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return
      // A failed or aborted navigation leaves the previous document on screen, but
      // `did-start-navigation` already dropped the override for the URL it was about to
      // commit. Re-derive the state from what is actually committed. Handled before the -3
      // early return because ERR_ABORTED is precisely the case that needs it, and never from
      // `did-stop-loading`, which also fires for in-document (hash) navigation where dropping
      // the override would break the live document.
      void this.applyMobileTouchEmulation(undefined, { allowDisable: true })
      void this.applyMobileFocusEmulation(undefined)
      if (errorCode === -3) return
      this.reloadMetricsGuard.onLoadFailed()
      this.greeAuthReadiness.reset()
      this.gameLoadError = {
        errorCode,
        errorDescription: errorDescription || this.t('gameError.fallbackDesc'),
        validatedUrl: validatedURL || this.currentUrl,
        isMainFrame: true,
        timestamp: Date.now(),
      }
      this.callbacks.onSyncVisibility()
      this.callbacks.onOverlayBoundsChanged?.()
      this.callbacks.onStateChanged()
    })
    wc.on('page-title-updated', (_e, title, explicitSet) => {
      if (title) this.currentTitle = title
      this.callbacks.onPageTitleUpdated?.(typeof title === 'string' ? title : '', explicitSet !== false)
    })
    // External pages opened in the main view feed the quick-site favicon pool; GBF pages
    // are filtered out by the handler itself, so this costs one string compare per load.
    wc.on('page-favicon-updated', (_e, favicons) => {
      const onFaviconUpdated = this.callbacks.onPageFaviconUpdated
      if (!onFaviconUpdated || wc.isDestroyed()) return
      onFaviconUpdated(wc.getURL(), favicons, wc.session)
    })
    wc.on('devtools-opened', () => {
      this.isDevToolsOpen = true
      this.callbacks.onStateChanged()
    })
    wc.on('devtools-closed', () => {
      this.isDevToolsOpen = false
      this.callbacks.onStateChanged()
    })
    wc.on('focus', () => {
      this.syncTrackpadSwipeOverlay()
    })
    wc.on('blur', () => {
      this.beforeMouseGestureTracker.cancel()
      this.callbacks.onGameWebContentsBlur?.()
      this.syncTrackpadSwipeOverlay()
    })

    this.attachContextMenu(wc)

    wc.on('destroyed', () => {
      // Detach before the early return below: closing a window takes that path, and the
      // listener must not outlive the view it serves.
      this.releaseTrackpadSwipe()
      this.beforeMouseGestureTracker.dispose()
      this.callbacks.onGestureCancel?.()
      void this.mobileTouchEmulationCtrl.release(wc)
      void this.mobileFocusEmulationCtrl.release(wc)
      const currentMain = this.callbacks.getMainWindow()
      if (this.callbacks.isClosingOrDisposed() || !currentMain || currentMain.isDestroyed()) {
        return
      }
      if (this.gameView === gameView) {
        try {
          this.gameClipView?.removeChildView(gameView)
        } catch {
          // Ignore if already removed
        }
        this.gameView = null
        this.macClipper.reset(currentMain)
        this.isDevToolsOpen = false
        this.gameMetrics = { ...DEFAULT_GAME_METRICS }
        this.stableGbfGameWidth = 0
        this.reloadMetricsGuard.reset()
        this.lastClipBounds = null
        this.lastGameBounds = null
        this.clipChangedDuringMotion = false
        this.callbacks.onStateChanged()
        if (this.recreateGameViewImmediate) {
          clearImmediate(this.recreateGameViewImmediate)
        }
        this.recreateGameViewImmediate = setImmediate(() => {
          this.recreateGameViewImmediate = null
          if (this.callbacks.isClosingOrDisposed()) return
          this.ensureGameView(this.currentUrl || this.callbacks.getDefaultEntryUrl())
        })
      }
    })

    this.callbacks.onUpdateViewBounds()
    this.callbacks.onGameWebContentsCreated?.(wc)
    if (options?.deferNavigation) {
      this.pendingNavigation = initialUrl
      this.gameNavigationCommitted = false
      this.startupPending = true
    } else {
      this.pendingNavigation = null
      this.gameNavigationCommitted = true
      void wc.loadURL(initialUrl)
    }
    this.setTrackpadSwipeEnabled()
    return gameView
  }

  private setGameZoomFactorWithSync(rawZoom: number): void {
    // A keyboard step supersedes any wheel burst still waiting for its deferred commit.
    this.zoomSync.cancel()
    this.setGameZoomFactorValue(rawZoom)
    this.callbacks.onUpdateViewBounds()
    this.callbacks.onZoomCommitted?.()
  }

  /**
   * Applies the zoom and the in-window clip immediately (no visible lag while the wheel
   * spins) and defers only the persist + window re-fit commit.
   */
  private setGameZoomFactorDeferred(rawZoom: number): void {
    this.setGameZoomFactorValue(rawZoom)
    this.callbacks.onUpdateViewBounds()
    this.zoomSync.schedule()
  }

  /** Drops a wheel-burst commit that another zoom entry point has just superseded. */
  cancelPendingZoomSync(): void {
    this.zoomSync.cancel()
  }

  commitGameNavigation(url?: string): void {
    const target = url ?? this.pendingNavigation ?? this.callbacks.getDefaultEntryUrl()
    this.pendingNavigation = null
    this.gameNavigationCommitted = true
    if (this.startupPending) {
      this.startupPending = false
      this.callbacks.onSyncVisibility()
      this.callbacks.onStateChanged()
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(target)
      return
    }
    void wc.loadURL(target)
  }

  ensureGameView(initialUrl: string = this.callbacks.getDefaultEntryUrl()): WebContents | null {
    if (this.callbacks.isClosingOrDisposed()) {
      return null
    }
    const alive = this.getAliveGameWebContents()
    if (alive) {
      return alive
    }
    const mainWindow = this.callbacks.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) {
      return null
    }
    const newView = this.mountGameView(initialUrl, {
      deferNavigation: !this.gameNavigationCommitted,
    })
    return newView.webContents
  }

  navigate(url: string): void {
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      return
    }
    if (!this.gameNavigationCommitted) {
      this.pendingNavigation = url
      return
    }
    if (this.gameLoadError) {
      this.gameLoadError = null
      this.callbacks.onSyncVisibility()
      this.callbacks.onStateChanged()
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
    if (wc) {
      navigateHistoryBack(wc)
    }
  }

  goForward(): void {
    const wc = this.getAliveGameWebContents()
    if (wc) {
      navigateHistoryForward(wc)
    }
  }

  copyCurrentUrl(): string {
    const url = this.getGameTabInfo().url
    if (url) {
      clipboard.writeText(url)
      this.callbacks.onToastNotification?.({
        title: this.t('menus.toolbar.copyToastTitle'),
        message: this.t('menus.toolbar.copiedCurrentUrlToast'),
      })
    }
    return url
  }

  reload(): void {
    if (this.gameLoadError) {
      this.gameLoadError = null
      this.callbacks.onSyncVisibility()
      this.callbacks.onStateChanged()
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(this.currentUrl || this.callbacks.getDefaultEntryUrl())
      return
    }
    wc.reload()
  }

  reloadIgnoringCache(): Promise<void> {
    const now = Date.now()
    if (this.hardReloadInFlight) {
      return this.hardReloadInFlight
    }
    if (this.lastHardReloadAt > 0 && now - this.lastHardReloadAt < 250) {
      return Promise.resolve()
    }
    this.lastHardReloadAt = now
    if (this.gameLoadError) {
      this.gameLoadError = null
      this.callbacks.onSyncVisibility()
      this.callbacks.onStateChanged()
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(this.currentUrl || this.callbacks.getDefaultEntryUrl())
      return Promise.resolve()
    }
    this.diagnosticsSink?.({
      category: 'nav',
      event: 'game-hard-reload',
      data: { clearHttpCache: true },
    })
    const task = (async () => {
      try {
        await wc.session?.clearCache?.()
      } catch {
        // Best-effort HTTP cache eviction; still proceed with hard reload.
      }
      if (!wc.isDestroyed()) {
        wc.reloadIgnoringCache()
      }
    })().finally(() => {
      this.hardReloadInFlight = null
      this.lastHardReloadAt = Date.now()
    })
    this.hardReloadInFlight = task
    return task
  }

  toggleMute(): void {
    const wc = this.getAliveGameWebContents()
    if (wc) {
      this.isMuted = !wc.isAudioMuted()
      wc.setAudioMuted(this.isMuted)
    } else {
      this.isMuted = !this.isMuted
    }
    this.callbacks.setTarouSidePanelMuted(this.callbacks.getTarouAudioMuted())
    this.callbacks.onStateChanged()
  }

  toggleDevTools(): void {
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
    this.callbacks.onStateChanged()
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
      this.callbacks.onStateChanged()
    }
    return true
  }

  clearPendingTasks(): void {
    this.reloadMetricsGuard.reset()
    this.greeAuthReadiness.reset()
    // Commit any wheel-burst zoom before teardown so the last step is not lost.
    this.zoomSync.flush()
    if (this.recreateGameViewImmediate) {
      clearImmediate(this.recreateGameViewImmediate)
      this.recreateGameViewImmediate = null
    }
  }

  dispose(): void {
    this.clearPendingTasks()
    this.releaseTrackpadSwipe()
    this.beforeMouseGestureTracker.dispose()
    const view = this.gameView
    const clip = this.gameClipView
    this.gameView = null
    this.gameClipView = null
    this.lastClipBounds = null
    this.lastGameBounds = null
    this.clipChangedDuringMotion = false
    if (!view) return

    void this.mobileTouchEmulationCtrl.release(view.webContents)
    void this.mobileFocusEmulationCtrl.release(view.webContents)
    try {
      clip?.removeChildView(view)
    } catch {
      // Ignore if already detached
    }
    try {
      const mainWin = this.callbacks.getMainWindow()
      if (clip && mainWin && !mainWin.isDestroyed()) {
        mainWin.contentView.removeChildView(clip)
      }
    } catch {
      // Ignore if already detached
    }
    const wc = view.webContents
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

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.callbacks.getLanguage(), key, params)
  }

  private handleGameZoomKeyInput(input: Electron.Input): boolean {
    if (input.type !== 'keyDown') return false
    if (!(input.control || input.meta) || input.alt) return false
    if (input.key === '=' || input.key === '+') {
      this.setGameZoomFactorWithSync(stepGameZoomFactor(this.gameZoomFactor, 1))
      return true
    }
    if (input.key === '-' || input.key === '_') {
      this.setGameZoomFactorWithSync(stepGameZoomFactor(this.gameZoomFactor, -1))
      return true
    }
    if (input.key === '0') {
      this.setGameZoomFactorWithSync(DEFAULT_GAME_ZOOM_FACTOR)
      return true
    }
    return false
  }

  private configureWindowOpenHandler(wc: WebContents): void {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isAllowedPopupUrl(url)) {
        this.diagnosticsSink?.({
          category: 'nav',
          event: 'window-open-blocked',
          data: { url: redactUrlForDiagnostics(url) },
        })
        return { action: 'deny' }
      }
      if (
        this.callbacks.onCompanionOpenRequested &&
        shouldOpenPopupUrlInCompanion(url, disposition)
      ) {
        this.diagnosticsSink?.({
          category: 'nav',
          event: 'window-open-companion',
          data: { url: redactUrlForDiagnostics(url), disposition },
        })
        this.callbacks.onCompanionOpenRequested(url)
        return { action: 'deny' }
      }
      this.diagnosticsSink?.({
        category: 'nav',
        event: 'window-open-requested',
        data: { url: redactUrlForDiagnostics(url) },
      })
      this.greeAuthReadiness.onAuthPopupOpened()
      const iconPath = resolveAppIconPath(this.callbacks.getTheme())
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
      const parentUa = typeof wc.getUserAgent === 'function' ? wc.getUserAgent() : ''
      if (parentUa) {
        childWin.webContents.setUserAgent(parentUa)
      }
      childWin.setMenuBarVisibility(false)
      childWin.webContents.setBackgroundThrottling(!this.callbacks.getKeepRunningInBackground())
      this.callbacks.trackPopupWindow(childWin)
      this.configureWindowOpenHandler(childWin.webContents)
      this.attachDiagnosticsToGameWebContents(childWin.webContents, 'main:popup')
      this.attachMobageGoogleLoginObserverForWc(childWin.webContents, {
        openerUrl: safeGetWebContentsUrl(wc),
        sourceWindow: childWin,
      })
      if (this.diagnosticsSink?.isEnabled()) {
        const childUrl =
          typeof childWin.webContents.getURL === 'function' ? childWin.webContents.getURL() : ''
        this.diagnosticsSink({
          category: 'nav',
          event: 'window-open-created',
          data: { source: 'main', url: redactUrlForDiagnostics(childUrl) },
        })
      }
    })
  }

  private openUrlInPopup(url: string): void {
    if (this.callbacks.isClosingOrDisposed() || !isAllowedPopupUrl(url)) return
    const iconPath = resolveAppIconPath(this.callbacks.getTheme())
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
        backgroundThrottling: !this.callbacks.getKeepRunningInBackground(),
      },
    })
    popup.setMenuBarVisibility(false)
    const parentWc = this.getAliveGameWebContents()
    const parentUa = parentWc && typeof parentWc.getUserAgent === 'function' ? parentWc.getUserAgent() : ''
    if (parentUa) {
      popup.webContents.setUserAgent(parentUa)
    }
    popup.webContents.setBackgroundThrottling(!this.callbacks.getKeepRunningInBackground())
    this.callbacks.trackPopupWindow(popup)
    this.configureWindowOpenHandler(popup.webContents)
    void popup.loadURL(url)
  }

  private attachContextMenu(wc: WebContents): void {
    wc.on('context-menu', (_e, params) => {
      const showMenu = () => {
        const mainWindow = this.callbacks.getMainWindow()
        if (!mainWindow || mainWindow.isDestroyed() || wc.isDestroyed()) return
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
              enabled: isAllowedPopupUrl(linkUrl) && Boolean(this.callbacks.onCompanionOpenRequested),
              click: () => this.callbacks.onCompanionOpenRequested?.(linkUrl),
            },
            {
              label: this.t('menus.gameMenu.copyLinkUrl'),
              click: () => {
                clipboard.writeText(linkUrl)
                this.callbacks.onToastNotification?.({
                  title: this.t('menus.toolbar.copyToastTitle'),
                  message: this.t('menus.toolbar.copiedLinkUrlToast'),
                })
              },
            },
            { type: 'separator' },
          )
        } else if (this.callbacks.onCompanionOpenRequested) {
          template.push(
            {
              label: this.t('menus.gameMenu.openSameAccountCompanion'),
              click: () => this.callbacks.onCompanionOpenRequested?.(),
            },
            { type: 'separator' },
          )
        }

        template.push(
          {
            label: this.t('menus.gameMenu.back'),
            enabled: canNavigateHistoryBack(wc),
            click: () => this.goBack(),
          },
          {
            label: this.t('menus.gameMenu.forward'),
            enabled: canNavigateHistoryForward(wc),
            click: () => this.goForward(),
          },
          { label: this.t('menus.gameMenu.reload'), click: () => this.reload() },
          {
            label: this.t('menus.gameMenu.hardReload'),
            click: () => {
              void this.reloadIgnoringCache()
            },
          },
          { type: 'separator' },
        )

        if (params.isEditable) {
          template.push(
            { role: 'cut', label: this.t('menus.gameMenu.cut'), enabled: params.editFlags.canCut },
            { role: 'copy', label: this.t('menus.gameMenu.copy'), enabled: params.editFlags.canCopy },
            { role: 'paste', label: this.t('menus.gameMenu.paste'), enabled: params.editFlags.canPaste },
          )
        } else if (params.selectionText) {
          template.push({
            role: 'copy',
            label: this.t('menus.gameMenu.copy'),
            enabled: params.editFlags.canCopy,
          })
        }
        template.push({
          role: 'selectAll',
          label: this.t('menus.gameMenu.selectAll'),
          enabled: params.editFlags.canSelectAll,
        })

        const matchingGroups: Array<{
          extensionId?: string
          title: string
          items: ExtensionContextMenuItem[]
        }> = []
        for (const group of this.extensionContextMenuGroups.values()) {
          const matched = group.items.filter((item) => {
            if (item.contexts.includes('all') || item.contexts.includes('page')) return true
            if (item.contexts.includes('image') && params.mediaType === 'image' && Boolean(params.srcURL)) {
              return true
            }
            if (item.contexts.includes('link') && Boolean(params.linkURL)) return true
            if (item.contexts.includes('selection') && Boolean(params.selectionText)) return true
            return false
          })
          if (matched.length > 0) {
            matchingGroups.push({
              extensionId: group.extensionId,
              title: group.title,
              items: matched,
            })
          }
        }

        if (matchingGroups.length > 0) {
          template.push({ type: 'separator' })
          for (const group of matchingGroups) {
            template.push({
              label: group.title,
              submenu: group.items.map((item) => ({
                label: item.title,
                click: () => {
                  this.callbacks.onContextMenuAction?.(
                    item.id,
                    {
                      srcUrl: params.srcURL || undefined,
                      pageUrl: params.pageURL || wc.getURL(),
                    },
                    group.extensionId,
                  )
                },
              })),
            })
          }
        }

        template.push(
          { type: 'separator' },
          {
            label: this.t('menus.gameMenu.inspect'),
            click: () => {
              inspectElementDetached(wc, params.x, params.y)
            },
          },
        )

        Menu.buildFromTemplate(template).popup({ window: mainWindow })
      }

      if (
        this.callbacks.onDeferContextMenu?.(showMenu, {
          deferOnMouseDown: this.mobileTouchEmulationCtrl.isApplied(),
        })
      ) {
        return
      }
      if (this.callbacks.onShouldSuppressContextMenu?.()) return
      showMenu()
    })
  }

  private attachDiagnosticsToGameWebContents(wc: WebContents, source = 'main'): void {
    attachGameWebContentsDiagnostics(wc, this.diagnosticsSink, { source })
  }

  private attachMobageGoogleLoginObserverForWc(
    wc: WebContents,
    options: { openerUrl?: string; sourceWindow?: BaseWindow | null } = {},
  ): void {
    attachMobageGoogleLoginObserver(wc, {
      ...(options.openerUrl !== undefined ? { openerUrl: options.openerUrl } : {}),
      onDetected: () => {
        if (this.callbacks.isClosingOrDisposed()) return
        this.callbacks.onMobageGoogleLoginDetected?.(options.sourceWindow ?? undefined)
      },
      shouldObserve: () => !this.callbacks.isClosingOrDisposed(),
    })
  }
}
