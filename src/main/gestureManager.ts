import fs from 'node:fs'
import path from 'node:path'
import { screen, type Rectangle } from 'electron'
import {
  DEFAULT_GESTURE_BINDINGS,
  DEFAULT_GESTURE_CONFIG,
  formatGestureArrows,
  GestureRecognizer,
  resolveGestureAction,
  sanitizeGestureConfig,
  type GestureActionId,
  type GestureConfig,
  type GestureOverlayFrame,
  type GesturePoint,
} from '@shared/gestures'
import type { GestureOverlay } from './gestureOverlay'

export type GesturePointerPhase = 'down' | 'move' | 'up' | 'cancel'

export interface GestureActionHandlers {
  getOverlayBounds: () => Rectangle | null
  goBack: () => void
  goForward: () => void
  reload: () => void
  navigate: (url: string) => void
  toggleMute: () => void
  toggleRightCollapse: () => void
  toggleMobageBar: () => void
  toggleGbfSubmenu: () => void
  openTarouWindowPanel: () => void
  onConfigChanged?: (config: GestureConfig) => void
}

export class GestureManager {
  private readonly configPath: string
  private readonly overlay: GestureOverlay
  private readonly handlers: GestureActionHandlers
  private readonly recognizer = new GestureRecognizer({
    activationDistancePx: 12,
    stepDistancePx: 24,
  })

  private config: GestureConfig
  private activeBounds: Rectangle | null = null
  private suppressContextMenuUntil = 0

  constructor(options: {
    userDataDir: string
    overlay: GestureOverlay
    handlers: GestureActionHandlers
  }) {
    this.configPath = path.join(options.userDataDir, 'gestures.json')
    this.overlay = options.overlay
    this.handlers = options.handlers
    this.config = this.loadConfig()
  }

  private loadConfig(): GestureConfig {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as unknown
        return sanitizeGestureConfig(raw)
      }
    } catch {
      // Ignore corrupt gesture config file
    }
    return {
      ...DEFAULT_GESTURE_CONFIG,
      bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
    }
  }

  private saveConfig(): void {
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8')
    } catch {
      // Ignore config write failure
    }
  }

  isTracking(): boolean {
    return this.recognizer.isTracking()
  }

  getConfig(): GestureConfig {
    return {
      ...this.config,
      bindings: this.config.bindings.map((b) => ({ ...b })),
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
    const next = this.getConfig()
    this.handlers.onConfigChanged?.(next)
    return next
  }

  resetConfig(): GestureConfig {
    this.config = {
      ...DEFAULT_GESTURE_CONFIG,
      bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
    }
    this.saveConfig()
    const next = this.getConfig()
    this.handlers.onConfigChanged?.(next)
    return next
  }

  handlePointerEvent(phase: GesturePointerPhase): void {
    if (!this.config.enabled) {
      if (this.recognizer.isTracking()) {
        this.cancelActiveGesture()
      }
      return
    }

    if (phase === 'cancel') {
      this.cancelActiveGesture()
      return
    }

    const cursor = screen.getCursorScreenPoint()

    if (phase === 'down') {
      this.suppressContextMenuUntil = 0
      this.activeBounds = this.handlers.getOverlayBounds()
      this.recognizer.start(cursor)
      return
    }

    if (phase === 'move') {
      if (!this.recognizer.isTracking()) return
      const res = this.recognizer.move(cursor)
      if (!res.active) return

      this.suppressContextMenuUntil = Date.now() + 600
      this.renderOverlay(res.pattern, res.points)
      return
    }

    if (phase === 'up') {
      if (!this.recognizer.isTracking()) return
      this.finishGestureAt(cursor)
    }
  }

  shouldSuppressContextMenu(): boolean {
    if (!this.config.enabled) {
      return false
    }

    if (this.recognizer.isTracking()) {
      const cursor = screen.getCursorScreenPoint()
      const res = this.recognizer.move(cursor)
      if (res.active) {
        this.finishGestureAt(cursor)
        this.suppressContextMenuUntil = 0
        return true
      }
      this.cancelActiveGesture()
      return false
    }

    if (Date.now() <= this.suppressContextMenuUntil) {
      this.suppressContextMenuUntil = 0
      return true
    }
    return false
  }

  cancelActiveGesture(): void {
    this.recognizer.reset()
    this.activeBounds = null
    this.suppressContextMenuUntil = 0
    this.overlay.hideImmediate()
  }

  private finishGestureAt(cursor: GesturePoint): void {
    const res = this.recognizer.finish(cursor)
    const frameForFade = this.buildOverlayFrame(res.pattern, res.points)
    this.activeBounds = null

    if (!res.active) {
      this.overlay.hideImmediate()
      return
    }

    this.suppressContextMenuUntil = Date.now() + 450
    if (this.config.showTrail || this.config.showHint) {
      this.overlay.fadeOut(frameForFade)
    } else {
      this.overlay.hideImmediate()
    }

    const meta = resolveGestureAction(this.config.bindings, res.pattern)
    if (meta) {
      this.executeAction(meta.id, meta.url)
    }
  }

  private renderOverlay(pattern: string, screenPoints: readonly GesturePoint[]): void {
    const bounds = this.activeBounds ?? this.handlers.getOverlayBounds()
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return
    this.activeBounds = bounds

    if (!this.config.showTrail && !this.config.showHint) {
      return
    }

    const frame = this.buildOverlayFrame(pattern, screenPoints, bounds)
    this.overlay.showFrame(bounds, frame)
  }

  private buildOverlayFrame(
    pattern: string,
    screenPoints: readonly GesturePoint[],
    boundsOverride?: Rectangle | null,
  ): GestureOverlayFrame {
    const bounds = boundsOverride ?? this.activeBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    const localPoints = screenPoints.map((p) => ({
      x: Math.max(0, Math.min(bounds.width, p.x - bounds.x)),
      y: Math.max(0, Math.min(bounds.height, p.y - bounds.y)),
    }))
    const matchedMeta = resolveGestureAction(this.config.bindings, pattern)
    return {
      visible: true,
      points: localPoints,
      pattern,
      arrowsText: formatGestureArrows(pattern),
      actionLabel: matchedMeta ? matchedMeta.label : null,
      matched: Boolean(matchedMeta),
      trailColor: this.config.trailColor,
      trailWidth: this.config.trailWidth,
      showTrail: this.config.showTrail,
      showHint: this.config.showHint,
    }
  }

  private executeAction(actionId: GestureActionId, url?: string): void {
    switch (actionId) {
      case 'goBack':
        this.handlers.goBack()
        break
      case 'goForward':
        this.handlers.goForward()
        break
      case 'reload':
        this.handlers.reload()
        break
      case 'navHome':
      case 'navAssist':
      case 'navParty':
      case 'navCoop':
      case 'navList':
      case 'navCustom':
        if (url) this.handlers.navigate(url)
        break
      case 'toggleMute':
        this.handlers.toggleMute()
        break
      case 'toggleRightCollapse':
        this.handlers.toggleRightCollapse()
        break
      case 'toggleMobageBar':
        this.handlers.toggleMobageBar()
        break
      case 'toggleGbfSubmenu':
        this.handlers.toggleGbfSubmenu()
        break
      case 'openTarouWindowPanel':
        this.handlers.openTarouWindowPanel()
        break
      case 'none':
      default:
        break
    }
  }
}
