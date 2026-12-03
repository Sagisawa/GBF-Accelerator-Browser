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
import type { GestureOverlay } from './gestureOverlay'

export type GesturePointerPhase = 'down' | 'move' | 'up' | 'cancel'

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

interface RuntimeGestureContext {
  runtimeId: string
  overlay: GestureOverlay
  handlers: GestureActionHandlers
  recognizer: GestureRecognizer
  activeBounds: Rectangle | null
  suppressContextMenuUntil: number
  pendingContextMenu: (() => void) | null
}

export class GestureManager {
  private readonly configPath: string
  private readonly writer: AtomicJsonWriter<GestureConfig>
  private readonly runtimes = new Map<string, RuntimeGestureContext>()
  private readonly globalOnConfigChanged?: (config: GestureConfig) => void
  private readonly getLanguage: () => AppLanguage
  private readonly platform: NodeJS.Platform
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly diagnosticsSink?: DiagnosticsSink
  private config: GestureConfig

  constructor(options: {
    userDataDir: string
    overlay?: GestureOverlay
    handlers?: GestureActionHandlers
    onConfigChanged?: (config: GestureConfig) => void
    getLanguage?: () => AppLanguage
    persistDebounceMs?: number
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
    this.onCorruptStorage = options.onCorruptStorage
    this.diagnosticsSink = options.diagnosticsSink
    this.config = this.loadConfig()
    if (options.overlay && options.handlers) {
      this.registerRuntime('default', options.overlay, options.handlers)
    }
  }

  registerRuntime(
    runtimeId: string,
    overlay: GestureOverlay,
    handlers: GestureActionHandlers,
  ): void {
    this.runtimes.set(runtimeId, {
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
    })
  }

  unregisterRuntime(runtimeId: string): void {
    const ctx = this.runtimes.get(runtimeId)
    if (!ctx) return
    ctx.recognizer.reset()
    ctx.activeBounds = null
    ctx.suppressContextMenuUntil = 0
    ctx.pendingContextMenu = null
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

  private saveConfig(): void {
    this.writer.schedule(() => this.config)
  }

  flush(): void {
    this.writer.flush()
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

  private emitConfigChanged(): void {
    this.globalOnConfigChanged?.(this.getConfig())
    for (const ctx of this.runtimes.values()) {
      ctx.handlers.onConfigChanged?.(this.getConfig())
    }
  }

  updateConfig(patch: Partial<GestureConfig>): GestureConfig {
    this.config = sanitizeGestureConfig({
      ...this.config,
      ...patch,
      bindings: patch.bindings !== undefined ? patch.bindings : this.config.bindings,
    })
    if (!this.config.enabled) {
      this.cancelActiveGesture()
    }
    this.saveConfig()
    this.emitConfigChanged()
    return this.getConfig()
  }

  resetConfig(): GestureConfig {
    this.config = {
      ...DEFAULT_GESTURE_CONFIG,
      bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
    }
    this.saveConfig()
    this.emitConfigChanged()
    return this.getConfig()
  }

  handlePointerEvent(phase: GesturePointerPhase, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return

    if (!this.config.enabled) {
      if (ctx.recognizer.isTracking()) {
        this.cancelActiveGesture(ctx.runtimeId)
      }
      return
    }

    if (phase === 'cancel') {
      this.cancelActiveGesture(ctx.runtimeId)
      return
    }

    const cursor = screen.getCursorScreenPoint()

    if (phase === 'down') {
      ctx.suppressContextMenuUntil = 0
      ctx.pendingContextMenu = null
      ctx.activeBounds = ctx.handlers.getOverlayBounds()
      ctx.recognizer.start(cursor)
      return
    }

    if (phase === 'move') {
      if (!ctx.recognizer.isTracking()) return
      const res = ctx.recognizer.move(cursor)
      if (!res.active) return

      ctx.pendingContextMenu = null
      ctx.suppressContextMenuUntil = Date.now() + 600
      this.renderOverlay(ctx, res.pattern, res.points)
      return
    }

    if (phase === 'up') {
      if (!ctx.recognizer.isTracking()) return
      this.finishGestureAt(ctx, cursor)
    }
  }

  /**
   * On macOS, Chromium dispatches `context-menu` on right-button `mousedown` before
   * dragging begins. Deferring the menu callback until `up` prevents cancelling gestures.
   */
  deferContextMenuIfTracking(cb: () => void, runtimeId?: string): boolean {
    if (this.platform !== 'darwin') {
      return false
    }
    const ctx = this.resolveContext(runtimeId)
    if (!ctx || !this.config.enabled) {
      return false
    }
    if (ctx.recognizer.isTracking() && !ctx.recognizer.isActive()) {
      ctx.pendingContextMenu = cb
      return true
    }
    return false
  }

  shouldSuppressContextMenu(runtimeId?: string): boolean {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx || !this.config.enabled) {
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
      ctx.overlay.hideImmediate()
    }
  }

  private finishGestureAt(ctx: RuntimeGestureContext, cursor: GesturePoint): void {
    const res = ctx.recognizer.finish(cursor)
    const frameForFade = this.buildOverlayFrame(ctx, res.pattern, res.points)
    const deferredPopup = ctx.pendingContextMenu
    ctx.pendingContextMenu = null
    ctx.activeBounds = null

    if (!res.active) {
      ctx.overlay.hideImmediate()
      deferredPopup?.()
      return
    }

    ctx.suppressContextMenuUntil = Date.now() + 450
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
      ctx.recognizer.reset()
      ctx.activeBounds = null
      ctx.suppressContextMenuUntil = 0
    }
    this.runtimes.clear()
    this.writer.dispose()
  }
}
