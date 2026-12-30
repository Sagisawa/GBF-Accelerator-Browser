import { screen, type BaseWindow, type Rectangle } from 'electron'
import {
  clampImmersiveHoverDelayMs,
  clampImmersiveToolbarHideDelayMs,
  DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  type ImmersiveHoverArea,
  type ImmersiveHoverCenterAnchor,
  type ImmersiveToolbarTriggerMode,
} from '@shared/types'
import {
  isMacMouseMoveMonitorActive,
  registerMacMouseMoveListener,
} from '../macClipHelper'
import { registerWinCursorMoveListener } from '../winSnapHelper'

export const IMMERSIVE_HOVER_POLL_MS = 100
export const IMMERSIVE_TOOLBAR_HIDE_DELAY_MS = DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS
export const IMMERSIVE_HOVER_HOTZONE_MIN_WIDTH = 140
export const IMMERSIVE_HOVER_HOTZONE_MAX_WIDTH = 320
export const IMMERSIVE_HOVER_HOTZONE_RATIO = 0.4
export const IMMERSIVE_HOVER_TOP_OUTER_TOLERANCE_PX = 8
export const IMMERSIVE_HOVER_TOP_INNER_PX = 4
export const IMMERSIVE_REVEALED_BAND_MIN_HEIGHT = 34

export interface ImmersiveHoverControllerHost {
  getWindow: () => BaseWindow | null
  isImmersiveMode: () => boolean
  isToolbarRevealed: () => boolean
  isClosingOrDisposed: () => boolean
  isOnboardingActive: () => boolean
  isToolbarMenuOpen: () => boolean
  isAddressBarFocused: () => boolean
  isDraggingOrResizing: () => boolean
  isHandleDragging: () => boolean
  getRevealedToolbarHeight: () => number
  getMainTopZoneBounds?: (contentBounds: Rectangle) => Rectangle
  setToolbarRevealed: (revealed: boolean) => void
}

export interface ImmersiveHoverControllerDeps {
  getPlatform?: () => NodeJS.Platform
  getCursorScreenPoint?: () => { x: number; y: number } | null
  now?: () => number
  registerWinCursorMove?: typeof registerWinCursorMoveListener
  registerMacMouseMove?: typeof registerMacMouseMoveListener
  isMacMouseMoveActive?: typeof isMacMouseMoveMonitorActive
}

export interface ImmersiveHoverControllerOptions {
  host: ImmersiveHoverControllerHost
  initialTriggerMode?: ImmersiveToolbarTriggerMode
  initialHoverDelayMs?: number
  initialHoverArea?: ImmersiveHoverArea
  initialHoverCenterAnchor?: ImmersiveHoverCenterAnchor
  initialToolbarHideDelayMs?: number
  minRevealedBandHeight?: number
  deps?: ImmersiveHoverControllerDeps
}

/**
 * Self-contained immersive top-edge hover reveal & delayed hide state machine.
 * Uses native cursor listeners on Windows and focused macOS windows (zero polling),
 * falling back to a 100ms timer only when no native event source is active (e.g. unfocused macOS).
 */
export class ImmersiveHoverController {
  private readonly host: ImmersiveHoverControllerHost
  private readonly minRevealedBandHeight: number
  private readonly deps: ImmersiveHoverControllerDeps

  private triggerMode: ImmersiveToolbarTriggerMode
  private hoverDelayMs: number
  private hoverArea: ImmersiveHoverArea
  private hoverCenterAnchor: ImmersiveHoverCenterAnchor
  private toolbarHideDelayMs: number
  private pollTimer: NodeJS.Timeout | null = null
  private dwellTimer: NodeJS.Timeout | null = null
  private hideTimer: NodeJS.Timeout | null = null
  private focusRevealGraceTimer: NodeJS.Timeout | null = null
  private unregisterCursorListener: (() => void) | null = null
  private hoverEnterAt: number | null = null
  private toolbarLeaveAt: number | null = null

  constructor(options: ImmersiveHoverControllerOptions) {
    this.host = options.host
    this.minRevealedBandHeight =
      options.minRevealedBandHeight ?? IMMERSIVE_REVEALED_BAND_MIN_HEIGHT
    this.deps = options.deps ?? {}
    this.triggerMode = this.normalizeTriggerMode(options.initialTriggerMode)
    this.hoverDelayMs = clampImmersiveHoverDelayMs(
      options.initialHoverDelayMs ?? DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
    )
    this.hoverArea = options.initialHoverArea === 'full' ? 'full' : 'center'
    this.hoverCenterAnchor = options.initialHoverCenterAnchor === 'window' ? 'window' : 'main'
    this.toolbarHideDelayMs = clampImmersiveToolbarHideDelayMs(
      options.initialToolbarHideDelayMs ?? DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
    )
  }

  private normalizeTriggerMode(mode?: ImmersiveToolbarTriggerMode): ImmersiveToolbarTriggerMode {
    return mode === 'hover' || mode === 'shortcut' ? mode : 'handle'
  }

  private getPlatform(): NodeJS.Platform {
    return this.deps.getPlatform ? this.deps.getPlatform() : process.platform
  }

  private getCursorScreenPoint(): { x: number; y: number } | null {
    if (this.deps.getCursorScreenPoint) {
      return this.deps.getCursorScreenPoint()
    }
    if (typeof screen?.getCursorScreenPoint !== 'function') {
      return null
    }
    return screen.getCursorScreenPoint()
  }

  private hasCursorReader(): boolean {
    return Boolean(
      this.deps.getCursorScreenPoint || typeof screen?.getCursorScreenPoint === 'function',
    )
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  getTriggerMode(): ImmersiveToolbarTriggerMode {
    return this.triggerMode
  }

  setTriggerMode(mode: ImmersiveToolbarTriggerMode): boolean {
    const next = this.normalizeTriggerMode(mode)
    if (this.triggerMode === next) return false
    this.triggerMode = next
    this.hoverEnterAt = null
    this.clearDwellTimer()
    this.syncWatch()
    return true
  }

  getHoverDelayMs(): number {
    return this.hoverDelayMs
  }

  setHoverDelayMs(delayMs: number): boolean {
    const next = clampImmersiveHoverDelayMs(delayMs)
    if (this.hoverDelayMs === next) return false
    this.hoverDelayMs = next
    this.resetDwell()
    this.evaluateIfEventDriven()
    return true
  }

  getHoverArea(): ImmersiveHoverArea {
    return this.hoverArea
  }

  setHoverArea(area: ImmersiveHoverArea): boolean {
    const next: ImmersiveHoverArea = area === 'full' ? 'full' : 'center'
    if (this.hoverArea === next) return false
    this.hoverArea = next
    this.resetDwell()
    this.evaluateIfEventDriven()
    return true
  }

  getHoverCenterAnchor(): ImmersiveHoverCenterAnchor {
    return this.hoverCenterAnchor
  }

  setHoverCenterAnchor(anchor: ImmersiveHoverCenterAnchor): boolean {
    const next: ImmersiveHoverCenterAnchor = anchor === 'window' ? 'window' : 'main'
    if (this.hoverCenterAnchor === next) return false
    this.hoverCenterAnchor = next
    this.resetDwell()
    this.evaluateIfEventDriven()
    return true
  }

  getToolbarHideDelayMs(): number {
    return this.toolbarHideDelayMs
  }

  setToolbarHideDelayMs(delayMs: number): boolean {
    const next = clampImmersiveToolbarHideDelayMs(delayMs)
    if (this.toolbarHideDelayMs === next) return false
    this.toolbarHideDelayMs = next
    this.resetHide()
    this.evaluateIfEventDriven()
    return true
  }

  getPollTimer(): NodeJS.Timeout | null {
    return this.pollTimer
  }

  isWatchRequired(): boolean {
    return Boolean(
      this.host.isImmersiveMode() &&
        !this.host.isClosingOrDisposed() &&
        !this.host.isOnboardingActive() &&
        (this.triggerMode === 'hover' || this.host.isToolbarRevealed()),
    )
  }

  resetDwell(): void {
    this.hoverEnterAt = null
    this.clearDwellTimer()
  }

  resetHide(): void {
    this.toolbarLeaveAt = null
    this.clearHideTimer()
  }

  /**
   * Temporarily suppresses auto-hide while focus is handed off to a toolbar input
   * (e.g. keyboard address-bar shortcut revealing the toolbar while cursor is over the game).
   */
  armFocusRevealGrace(durationMs: number): void {
    this.clearFocusRevealGrace()
    if (!Number.isFinite(durationMs) || durationMs <= 0) return
    this.focusRevealGraceTimer = setTimeout(() => {
      this.focusRevealGraceTimer = null
      this.evaluateIfEventDriven()
    }, durationMs)
    this.focusRevealGraceTimer.unref?.()
  }

  clearFocusRevealGrace(): void {
    if (this.focusRevealGraceTimer) {
      clearTimeout(this.focusRevealGraceTimer)
      this.focusRevealGraceTimer = null
    }
  }

  resetTransientState(): void {
    this.hoverEnterAt = null
    this.toolbarLeaveAt = null
    this.clearDwellTimer()
    this.clearHideTimer()
  }

  evaluateIfEventDriven(): void {
    if (!this.pollTimer) {
      this.evaluate()
    }
  }

  syncWatch(): void {
    if (!this.isWatchRequired()) {
      this.stop()
      return
    }
    if (!this.hasCursorReader()) return

    const platform = this.getPlatform()
    let hasNativeEventSource = false
    if (platform === 'win32') {
      if (!this.unregisterCursorListener) {
        const registerWin = this.deps.registerWinCursorMove ?? registerWinCursorMoveListener
        this.unregisterCursorListener = registerWin(this.host.getWindow(), () => this.evaluate())
      }
      hasNativeEventSource = this.unregisterCursorListener !== null
    } else if (platform === 'darwin') {
      if (!this.unregisterCursorListener) {
        const registerMac = this.deps.registerMacMouseMove ?? registerMacMouseMoveListener
        this.unregisterCursorListener = registerMac(() => this.evaluate())
      }
      const win = this.host.getWindow()
      const isFocused = Boolean(
        win && !win.isDestroyed() && (typeof win.isFocused !== 'function' || win.isFocused()),
      )
      const isMonitorActive = this.deps.isMacMouseMoveActive ?? isMacMouseMoveMonitorActive
      // macOS local NSEvent monitors only deliver mouseMoved while the app is focused; keep
      // event-driven zero-poll tracking while focused and fall back to polling when unfocused.
      hasNativeEventSource = isMonitorActive() && isFocused
    }

    if (hasNativeEventSource) {
      this.stopPollTimer()
      this.evaluate()
      return
    }

    if (this.pollTimer) return
    this.pollTimer = setInterval(() => {
      this.evaluate()
    }, IMMERSIVE_HOVER_POLL_MS)
    this.pollTimer.unref?.()
  }

  evaluate(): void {
    if (!this.isWatchRequired()) {
      this.stop()
      return
    }
    if (this.host.isToolbarMenuOpen() || this.host.isOnboardingActive()) {
      this.resetTransientState()
      return
    }
    const win = this.host.getWindow()
    if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) {
      this.resetTransientState()
      return
    }
    const pt = this.getCursorScreenPoint()
    if (!pt) return
    const bounds = win.getContentBounds()

    if (this.host.isToolbarRevealed()) {
      this.resetDwell()
      if (
        this.host.isDraggingOrResizing() ||
        this.host.isAddressBarFocused() ||
        this.focusRevealGraceTimer !== null
      ) {
        this.resetHide()
        return
      }
      const withinX = pt.x >= bounds.x && pt.x <= bounds.x + bounds.width
      const withinRevealedBand =
        withinX &&
        pt.y >= bounds.y - IMMERSIVE_HOVER_TOP_OUTER_TOLERANCE_PX &&
        pt.y <= bounds.y + Math.max(this.minRevealedBandHeight, this.host.getRevealedToolbarHeight()) + 8
      if (withinRevealedBand) {
        this.resetHide()
        return
      }
      if (this.toolbarHideDelayMs <= 0) {
        this.resetHide()
        this.host.setToolbarRevealed(false)
        return
      }
      const now = this.now()
      if (this.toolbarLeaveAt === null) {
        this.toolbarLeaveAt = now
        if (!this.pollTimer && !this.hideTimer) {
          this.hideTimer = setTimeout(() => {
            this.hideTimer = null
            this.evaluate()
          }, this.toolbarHideDelayMs)
          this.hideTimer.unref?.()
        }
        return
      }
      const elapsed = now - this.toolbarLeaveAt
      if (elapsed >= this.toolbarHideDelayMs) {
        this.resetHide()
        this.host.setToolbarRevealed(false)
      } else if (!this.pollTimer && !this.hideTimer) {
        this.hideTimer = setTimeout(() => {
          this.hideTimer = null
          this.evaluate()
        }, Math.max(1, this.toolbarHideDelayMs - elapsed))
        this.hideTimer.unref?.()
      }
      return
    }

    this.resetHide()
    if (this.triggerMode !== 'hover') {
      this.resetDwell()
      return
    }

    if (this.host.isDraggingOrResizing() || this.host.isHandleDragging()) {
      this.resetDwell()
      return
    }

    const hoverBounds =
      this.hoverArea === 'center' &&
      this.hoverCenterAnchor === 'main' &&
      this.host.getMainTopZoneBounds
        ? this.host.getMainTopZoneBounds(bounds)
        : bounds
    let inHotzoneX: boolean
    if (this.hoverArea === 'full') {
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
      this.resetDwell()
      return
    }

    if (this.hoverDelayMs <= 0) {
      this.resetDwell()
      this.host.setToolbarRevealed(true)
      return
    }

    const now = this.now()
    if (this.hoverEnterAt === null) {
      this.hoverEnterAt = now
      if (!this.pollTimer && !this.dwellTimer) {
        this.dwellTimer = setTimeout(() => {
          this.dwellTimer = null
          this.evaluate()
        }, this.hoverDelayMs)
        this.dwellTimer.unref?.()
      }
      return
    }
    const elapsed = now - this.hoverEnterAt
    if (elapsed >= this.hoverDelayMs) {
      this.resetDwell()
      this.host.setToolbarRevealed(true)
    } else if (!this.pollTimer && !this.dwellTimer) {
      this.dwellTimer = setTimeout(() => {
        this.dwellTimer = null
        this.evaluate()
      }, Math.max(1, this.hoverDelayMs - elapsed))
      this.dwellTimer.unref?.()
    }
  }

  stop(): void {
    this.clearFocusRevealGrace()
    this.resetTransientState()
    this.stopPollTimer()
    this.unregisterCursorListener?.()
    this.unregisterCursorListener = null
  }

  dispose(): void {
    this.stop()
  }

  private clearDwellTimer(): void {
    if (this.dwellTimer) {
      clearTimeout(this.dwellTimer)
      this.dwellTimer = null
    }
  }

  private clearHideTimer(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
  }

  private stopPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }
}
