import path from 'node:path'
import { screen, type Rectangle } from 'electron'
import {
  DEFAULT_GESTURE_BINDINGS,
  DEFAULT_GESTURE_CONFIG,
  formatGestureArrows,
  GestureRecognizer,
  resolveGestureAction,
  resolveGestureActionTargetUrl,
  sanitizeGestureConfig,
  type GestureActionId,
  type GestureConfig,
  type GestureOverlayFrame,
  type GesturePoint,
  type GesturePointerPhase,
} from '@shared/gestures'
import { translate } from '@shared/i18n'
import { DEFAULT_GAME_ENTRY, type AppLanguage, type GameEntryId } from '@shared/types'
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  type CorruptJsonFileReport,
} from './atomicFile'
import type { DiagnosticsSink } from './diagnostics'
import type { GestureOverlayPort } from './gameSurfaceOverlay'

export type { GesturePointerPhase }

/**
 * Which input produced the pointer event. `mouse` is the in-page right-button drag;
 * `modifier` is the macOS modifier + trackpad glide. They must never overlap: the
 * modifier path skips context-menu deferral/suppression entirely so native menus and
 * `Ctrl+click` keep working.
 */
export type GesturePointerSource = 'mouse' | 'modifier'

export interface GestureActionHandlers {
  getOverlayBounds: () => Rectangle | null
  getCurrentGameUrl?: () => string
  getFallbackGameEntry?: () => GameEntryId
  goBack: () => void
  goForward: () => void
  reload: () => void
  navigate: (url: string) => void
  toggleMute: () => void
  toggleRightCollapse: () => void
  toggleMobageBar: () => void
  toggleGbfSubmenu: () => void
  toggleAlwaysOnTop?: () => void
  openTarouWindowPanel: () => void
  openCompanionWindow?: () => void
  onConfigChanged?: (config: GestureConfig) => void
}

const DEFAULT_OVERLAY_PREWARM_DELAY_MS = 1500

interface RuntimeGestureContext {
  runtimeId: string
  overlay: GestureOverlayPort
  handlers: GestureActionHandlers
  recognizer: GestureRecognizer
  activeBounds: Rectangle | null
  suppressContextMenuUntil: number
  pendingContextMenu: (() => void) | null
  activeSource: GesturePointerSource | null
  prewarmTimer: NodeJS.Timeout | null
}

export class GestureManager {
  private readonly configPath: string
  private readonly writer: AtomicJsonWriter<GestureConfig>
  private readonly runtimes = new Map<string, RuntimeGestureContext>()
  private readonly configListeners = new Set<(config: GestureConfig) => void>()
  private readonly globalOnConfigChanged?: (config: GestureConfig) => void
  private readonly getLanguage: () => AppLanguage
  private readonly platform: NodeJS.Platform
  private readonly prewarmDelayMs: number
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly diagnosticsSink?: DiagnosticsSink
  private config: GestureConfig

  constructor(options: {
    userDataDir: string
    overlay?: GestureOverlayPort
    handlers?: GestureActionHandlers
    onConfigChanged?: (config: GestureConfig) => void
    getLanguage?: () => AppLanguage
    persistDebounceMs?: number
    prewarmDelayMs?: number
    platform?: NodeJS.Platform
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
    diagnosticsSink?: DiagnosticsSink
  }) {
    this.configPath = path.join(options.userDataDir, 'gestures.json')
    this.writer = new AtomicJsonWriter<GestureConfig>(this.configPath, {
      debounceMs: options.persistDebounceMs ?? 150,
    })
    this.globalOnConfigChanged = options.onConfigChanged
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.platform = options.platform ?? process.platform
    this.prewarmDelayMs =
      typeof options.prewarmDelayMs === 'number' &&
      Number.isFinite(options.prewarmDelayMs) &&
      options.prewarmDelayMs >= 0
        ? options.prewarmDelayMs
        : DEFAULT_OVERLAY_PREWARM_DELAY_MS
    this.onCorruptStorage = options.onCorruptStorage
    this.diagnosticsSink = options.diagnosticsSink
    this.config = this.loadConfig()
    if (options.overlay && options.handlers) {
      this.registerRuntime('default', options.overlay, options.handlers)
    }
  }

  private shouldPrewarmOverlay(): boolean {
    return this.config.enabled && (this.config.showTrail || this.config.showHint)
  }

  private clearPrewarmTimer(ctx: RuntimeGestureContext): void {
    if (ctx.prewarmTimer) {
      clearTimeout(ctx.prewarmTimer)
      ctx.prewarmTimer = null
    }
  }

  private scheduleOverlayPrewarm(ctx: RuntimeGestureContext): void {
    this.clearPrewarmTimer(ctx)
    if (!this.shouldPrewarmOverlay()) return
    const timer = setTimeout(() => {
      ctx.prewarmTimer = null
      if (this.runtimes.get(ctx.runtimeId) !== ctx || !this.shouldPrewarmOverlay()) return
      ctx.overlay.prewarm?.()
    }, this.prewarmDelayMs)
    timer.unref?.()
    ctx.prewarmTimer = timer
  }

  registerRuntime(
    runtimeId: string,
    overlay: GestureOverlayPort,
    handlers: GestureActionHandlers,
  ): void {
    const existing = this.runtimes.get(runtimeId)
    if (existing) {
      this.clearPrewarmTimer(existing)
    }
    const ctx: RuntimeGestureContext = {
      runtimeId,
      overlay,
      handlers,
      recognizer: new GestureRecognizer({
        activationDistancePx: 10,
        stepDistancePx: 20,
      }),
      activeBounds: null,
      suppressContextMenuUntil: 0,
      pendingContextMenu: null,
      activeSource: null,
      prewarmTimer: null,
    }
    this.runtimes.set(runtimeId, ctx)
    this.scheduleOverlayPrewarm(ctx)
  }

  unregisterRuntime(runtimeId: string): void {
    const ctx = this.runtimes.get(runtimeId)
    if (!ctx) return
    this.clearPrewarmTimer(ctx)
    ctx.recognizer.reset()
    ctx.activeBounds = null
    ctx.suppressContextMenuUntil = 0
    ctx.pendingContextMenu = null
    ctx.activeSource = null
    this.runtimes.delete(runtimeId)
  }

  private resolveContext(runtimeId?: string): RuntimeGestureContext | null {
    if (runtimeId) {
      return this.runtimes.get(runtimeId) ?? null
    }
    return this.runtimes.get('default') ?? this.runtimes.values().next().value ?? null
  }

  private loadConfig(): GestureConfig {
    const result = readJsonFileWithQuarantine(this.configPath, { isValid: isPlainJsonObject })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
    } else if (result.status === 'ok') {
      try {
        return sanitizeGestureConfig(result.value)
      } catch {
        // Ignore unserializable gesture payloads
      }
    }
    return {
      ...DEFAULT_GESTURE_CONFIG,
      bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
    }
  }

  private saveConfig(force = false): void {
    this.writer.schedule(() => this.config, force ? { force: true } : undefined)
  }

  flush(): void {
    this.writer.flush()
  }

  isEnabled(): boolean {
    return this.config.enabled
  }

  isTracking(runtimeId?: string): boolean {
    if (runtimeId) {
      return this.runtimes.get(runtimeId)?.recognizer.isTracking() ?? false
    }
    for (const ctx of this.runtimes.values()) {
      if (ctx.recognizer.isTracking()) return true
    }
    return false
  }

  getConfig(): GestureConfig {
    return {
      ...this.config,
      bindings: this.config.bindings.map((b) => ({ ...b })),
    }
  }

  /**
   * Subscribe to configuration changes (persisted updates, resets, imports).
   * Returns an unsubscribe function; callers such as the macOS modifier router use it
   * to attach/detach the native monitor only while the feature is actually on.
   */
  subscribeConfigChanged(listener: (config: GestureConfig) => void): () => void {
    this.configListeners.add(listener)
    return () => {
      this.configListeners.delete(listener)
    }
  }

  private emitConfigChanged(): void {
    this.globalOnConfigChanged?.(this.getConfig())
    for (const ctx of this.runtimes.values()) {
      ctx.handlers.onConfigChanged?.(this.getConfig())
    }
    for (const listener of Array.from(this.configListeners)) {
      try {
        listener(this.getConfig())
      } catch {
        // A broken subscriber must never break config propagation
      }
    }
  }

  updateConfig(patch: Partial<GestureConfig>): GestureConfig {
    const wasPrewarmEligible = this.shouldPrewarmOverlay()
    this.config = sanitizeGestureConfig({
      ...this.config,
      ...patch,
      bindings: patch.bindings !== undefined ? patch.bindings : this.config.bindings,
    })
    if (!this.config.enabled) {
      this.cancelActiveGesture()
    }
    this.syncPrewarmTimers(wasPrewarmEligible)
    this.saveConfig()
    this.emitConfigChanged()
    return this.getConfig()
  }

  resetConfig(): GestureConfig {
    const wasPrewarmEligible = this.shouldPrewarmOverlay()
    this.config = {
      ...DEFAULT_GESTURE_CONFIG,
      bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
    }
    this.syncPrewarmTimers(wasPrewarmEligible)
    this.saveConfig(true)
    this.emitConfigChanged()
    return this.getConfig()
  }

  private syncPrewarmTimers(wasPrewarmEligible: boolean): void {
    const isEligible = this.shouldPrewarmOverlay()
    if (!isEligible) {
      for (const ctx of this.runtimes.values()) {
        this.clearPrewarmTimer(ctx)
        ctx.overlay.releaseIfHidden?.()
      }
      return
    }
    if (!wasPrewarmEligible) {
      for (const ctx of this.runtimes.values()) {
        this.scheduleOverlayPrewarm(ctx)
      }
    }
  }

  handlePointerEvent(
    phase: GesturePointerPhase,
    runtimeId?: string,
    source: GesturePointerSource = 'mouse',
  ): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return

    if (!this.config.enabled) {
      if (ctx.recognizer.isTracking()) {
        this.cancelActiveGesture(ctx.runtimeId)
      }
      return
    }

    if (phase === 'cancel') {
      // A modifier abort must never tear down an unrelated right-button drag.
      if (source === 'modifier' && ctx.activeSource !== 'modifier') return
      this.cancelActiveGesture(ctx.runtimeId)
      return
    }

    const cursor = screen.getCursorScreenPoint()

    if (phase === 'down') {
      // Right-button drag and modifier glide are mutually exclusive: whoever starts
      // second takes over, so neither can draw a trail for the other's pointer.
      if (ctx.recognizer.isTracking() && ctx.activeSource !== null && ctx.activeSource !== source) {
        this.cancelActiveGesture(ctx.runtimeId)
      }
      // Fallback if the user starts a gesture before the deferred idle prewarm fires:
      // warm immediately while still below the activation threshold, skipped when both
      // trail and hint rendering are off.
      if (this.shouldPrewarmOverlay()) {
        this.clearPrewarmTimer(ctx)
        ctx.overlay.prewarm?.()
      }
      ctx.activeSource = source
      ctx.suppressContextMenuUntil = 0
      ctx.pendingContextMenu = null
      ctx.activeBounds = ctx.handlers.getOverlayBounds()
      ctx.recognizer.start(cursor)
      return
    }

    if (phase === 'move') {
      if (!ctx.recognizer.isTracking()) return
      if (ctx.activeSource !== source) return
      const res = ctx.recognizer.move(cursor)
      if (!res.active) return

      // Only the in-page drag owns context-menu state; a glide must leave it alone.
      if (source === 'mouse') {
        ctx.pendingContextMenu = null
        ctx.suppressContextMenuUntil = Date.now() + 600
      }
      this.renderOverlay(ctx, res.pattern, res.points)
      return
    }

    if (phase === 'up') {
      if (!ctx.recognizer.isTracking()) {
        if (ctx.activeSource === source) ctx.activeSource = null
        return
      }
      if (ctx.activeSource !== source) return
      this.finishGestureAt(ctx, cursor, source)
    }
  }

  /**
   * On macOS — and on Windows/Linux while Chromium CDP touch emulation is applied — Chromium
   * dispatches `context-menu` on right-button `mousedown` before dragging begins. Deferring
   * the menu callback until `up` prevents cancelling gestures; if the drag has already crossed
   * the activation threshold before the IPC lands, suppress the menu without cutting the drag.
   */
  deferContextMenuIfTracking(
    cb: () => void,
    runtimeId?: string,
    options?: { deferOnMouseDown?: boolean },
  ): boolean {
    if (this.platform !== 'darwin' && !options?.deferOnMouseDown) {
      return false
    }
    const ctx = this.resolveContext(runtimeId)
    if (!ctx || !this.config.enabled) {
      return false
    }
    // A modifier glide is not a right-button drag: the native menu must open as usual.
    if (ctx.activeSource === 'modifier') {
      return false
    }
    if (ctx.recognizer.isTracking()) {
      if (!ctx.recognizer.isActive()) {
        ctx.pendingContextMenu = cb
      } else {
        ctx.pendingContextMenu = null
      }
      return true
    }
    return false
  }

  shouldSuppressContextMenu(runtimeId?: string): boolean {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx || !this.config.enabled) {
      return false
    }

    if (ctx.activeSource === 'modifier') {
      this.cancelActiveGesture(ctx.runtimeId)
      return false
    }

    if (ctx.recognizer.isTracking()) {
      const cursor = screen.getCursorScreenPoint()
      const res = ctx.recognizer.move(cursor)
      if (res.active) {
        this.finishGestureAt(ctx, cursor)
        ctx.suppressContextMenuUntil = 0
        return true
      }
      this.cancelActiveGesture(ctx.runtimeId)
      return false
    }

    if (Date.now() <= ctx.suppressContextMenuUntil) {
      ctx.suppressContextMenuUntil = 0
      return true
    }
    return false
  }

  cancelActiveGesture(runtimeId?: string): void {
    const targets = runtimeId
      ? [this.runtimes.get(runtimeId)].filter((c): c is RuntimeGestureContext => Boolean(c))
      : Array.from(this.runtimes.values())
    for (const ctx of targets) {
      ctx.recognizer.reset()
      ctx.activeBounds = null
      ctx.suppressContextMenuUntil = 0
      ctx.pendingContextMenu = null
      ctx.activeSource = null
      ctx.overlay.hideImmediate()
    }
  }

  private finishGestureAt(
    ctx: RuntimeGestureContext,
    cursor: GesturePoint,
    source: GesturePointerSource = 'mouse',
  ): void {
    const res = ctx.recognizer.finish(cursor)
    const frameForFade = this.buildOverlayFrame(ctx, res.pattern, res.points)
    const deferredPopup = ctx.pendingContextMenu
    ctx.pendingContextMenu = null
    ctx.activeBounds = null
    ctx.activeSource = null

    if (!res.active) {
      ctx.overlay.hideImmediate()
      deferredPopup?.()
      return
    }

    // A glide never suppresses the native context menu; only the mouse drag does.
    if (source === 'mouse') {
      ctx.suppressContextMenuUntil = Date.now() + 450
    }
    if (this.config.showTrail || this.config.showHint) {
      ctx.overlay.fadeOut(frameForFade)
    } else {
      ctx.overlay.hideImmediate()
    }

    const meta = resolveGestureAction(this.config.bindings, res.pattern)
    if (this.diagnosticsSink?.isEnabled()) {
      this.diagnosticsSink({
        category: 'app',
        event: 'gesture-finish',
        data: {
          runtimeId: ctx.runtimeId,
          pattern: res.pattern,
          action: meta?.id ?? null,
          source,
          showTrail: this.config.showTrail,
          showHint: this.config.showHint,
          overlayReady: typeof ctx.overlay.isReady === 'function' ? ctx.overlay.isReady() : null,
          overlayVisible: typeof ctx.overlay.isVisible === 'function' ? ctx.overlay.isVisible() : null,
        },
      })
    }
    if (meta) {
      this.executeAction(ctx, meta.id, meta.url)
    }
  }

  private renderOverlay(
    ctx: RuntimeGestureContext,
    pattern: string,
    screenPoints: readonly GesturePoint[],
  ): void {
    const bounds = ctx.activeBounds ?? ctx.handlers.getOverlayBounds()
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      if (this.diagnosticsSink?.isEnabled()) {
        this.diagnosticsSink({
          category: 'viewport',
          event: 'gesture-bounds-invalid',
          data: {
            runtimeId: ctx.runtimeId,
            bounds: bounds ?? null,
          },
        })
      }
      return
    }
    ctx.activeBounds = bounds

    if (!this.config.showTrail && !this.config.showHint) {
      return
    }

    const frame = this.buildOverlayFrame(ctx, pattern, screenPoints, bounds)
    ctx.overlay.showFrame(bounds, frame)
  }

  private buildOverlayFrame(
    ctx: RuntimeGestureContext,
    pattern: string,
    screenPoints: readonly GesturePoint[],
    boundsOverride?: Rectangle | null,
  ): GestureOverlayFrame {
    const bounds = boundsOverride ?? ctx.activeBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    const localPoints = screenPoints.map((p) => ({
      x: Math.max(0, Math.min(bounds.width, p.x - bounds.x)),
      y: Math.max(0, Math.min(bounds.height, p.y - bounds.y)),
    }))
    const language = this.getLanguage()
    const matchedMeta = resolveGestureAction(this.config.bindings, pattern, language)
    return {
      visible: true,
      points: localPoints,
      pattern,
      arrowsText: formatGestureArrows(pattern),
      actionLabel: matchedMeta ? matchedMeta.label : null,
      unmatchedLabel: translate(language, 'gestures.unmatchedHint'),
      matched: Boolean(matchedMeta),
      trailColor: this.config.trailColor,
      trailWidth: this.config.trailWidth,
      showTrail: this.config.showTrail,
      showHint: this.config.showHint,
    }
  }

  private executeAction(
    ctx: RuntimeGestureContext,
    actionId: GestureActionId,
    url?: string,
  ): void {
    switch (actionId) {
      case 'goBack':
        ctx.handlers.goBack()
        break
      case 'goForward':
        ctx.handlers.goForward()
        break
      case 'reload':
        ctx.handlers.reload()
        break
      case 'navHome':
      case 'navAssist':
      case 'navParty':
      case 'navCoop':
      case 'navList': {
        const targetUrl = resolveGestureActionTargetUrl(
          actionId,
          url,
          ctx.handlers.getCurrentGameUrl?.() ?? '',
          ctx.handlers.getFallbackGameEntry?.() ?? DEFAULT_GAME_ENTRY,
        )
        if (targetUrl) ctx.handlers.navigate(targetUrl)
        break
      }
      case 'navCustom':
        if (url) ctx.handlers.navigate(url)
        break
      case 'toggleMute':
        ctx.handlers.toggleMute()
        break
      case 'toggleRightCollapse':
        ctx.handlers.toggleRightCollapse()
        break
      case 'toggleMobageBar':
        ctx.handlers.toggleMobageBar()
        break
      case 'toggleGbfSubmenu':
        ctx.handlers.toggleGbfSubmenu()
        break
      case 'toggleAlwaysOnTop':
        ctx.handlers.toggleAlwaysOnTop?.()
        break
      case 'openTarouWindowPanel':
        ctx.handlers.openTarouWindowPanel()
        break
      case 'openCompanionWindow':
        ctx.handlers.openCompanionWindow?.()
        break
      case 'none':
      default:
        break
    }
  }

  dispose(): void {
    for (const ctx of this.runtimes.values()) {
      this.clearPrewarmTimer(ctx)
      ctx.recognizer.reset()
      ctx.activeBounds = null
      ctx.suppressContextMenuUntil = 0
      ctx.activeSource = null
    }
    this.runtimes.clear()
    this.configListeners.clear()
    this.writer.dispose()
  }
}
