import type { BaseWindow, Rectangle } from 'electron'
import type { GestureOverlayFrame } from '@shared/gestures'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { DiagnosticsSink } from './diagnostics'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

export const DEFAULT_GESTURE_OVERLAY_IDLE_DESTROY_MS = 120_000

export class GestureOverlay {
  private readonly host: TransparentOverlayWindow
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly diagnosticsLabel: string
  private parentWindow: BaseWindow | null = null
  private fadeTimer: NodeJS.Timeout | null = null
  private pendingFrame: GestureOverlayFrame | null = null
  private disposed = false

  constructor(options: {
    preloadDir: string
    rendererDir: string
    diagnosticsSink?: DiagnosticsSink
    diagnosticsLabel?: string
    /** Idle timeout (ms) after hide before recycling the hidden overlay window; 0 disables. */
    idleDestroyMs?: number
  }) {
    this.diagnosticsSink = options.diagnosticsSink
    this.diagnosticsLabel = options.diagnosticsLabel ?? 'gesture-overlay'
    const idleDestroyMs =
      options.idleDestroyMs === undefined
        ? DEFAULT_GESTURE_OVERLAY_IDLE_DESTROY_MS
        : options.idleDestroyMs
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'gestureOverlayPreload.js',
      htmlFile: 'gestureOverlay.html',
      forwardMouseEvents: false,
      backgroundThrottling: false,
      raiseOnShow: true,
      idleDestroyMs: idleDestroyMs > 0 ? idleDestroyMs : undefined,
      diagnosticsSink: options.diagnosticsSink,
      diagnosticsLabel: this.diagnosticsLabel,
      onReady: () => {
        if (this.pendingFrame) {
          const frame = this.pendingFrame
          this.pendingFrame = null
          this.sendFrame(frame)
        }
      },
      onClosed: () => {
        this.pendingFrame = null
        this.clearFadeTimer()
      },
    })
  }

  /** Records the host window only; the BrowserWindow is created on the first frame or prewarm. */
  init(parent: BaseWindow): void {
    this.disposed = false
    this.parentWindow = parent
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  syncOpacity(opacity: number): void {
    this.host.syncOpacity(opacity)
  }

  /**
   * Immediately recycles the underlying hidden window (e.g. when gestures or trails are turned off)
   * while preserving `parentWindow` so future gestures recreate it on demand.
   */
  releaseIfHidden(): boolean {
    if (this.disposed || this.host.isVisible()) return false
    this.clearFadeTimer()
    this.pendingFrame = null
    return this.host.recycleIfHidden()
  }

  toManagedOverlayEntry(id = 'gesture-overlay'): ManagedOverlayEntry {
    return {
      id,
      policy: 'idle-recycle',
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      hideForBossKey: () => this.hideImmediate(),
      dispose: () => this.dispose(),
    }
  }

  /**
   * Creates the overlay ahead of the first rendered frame. `GestureManager` schedules this
   * after startup settles (with an immediate fallback on pointer-down) only while gestures
   * and trail/hint rendering are enabled — keeping startup fast, preserving the very first
   * gesture trail, and costing zero windows when gestures or visuals are off.
   */
  prewarm(): void {
    if (this.disposed || this.host.isAlive()) return
    const parent = this.parentWindow
    if (!parent || parent.isDestroyed()) return
    this.host.init(parent)
  }

  isReady(): boolean {
    return this.host.isReady()
  }

  isVisible(): boolean {
    return this.host.isVisible()
  }

  showFrame(bounds: Rectangle, frame: GestureOverlayFrame): void {
    if (this.disposed) return
    if (!this.host.isAlive()) {
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        this.host.init(this.parentWindow)
      }
      if (!this.host.isAlive()) return
    }
    this.host.recoverIfNeeded()
    if (bounds.width <= 0 || bounds.height <= 0) return

    const wasVisible = this.host.isVisible()
    this.clearFadeTimer()
    this.host.setBoundsIfChanged(bounds)
    this.host.showInactive()
    this.sendFrame(frame)
    if (!wasVisible && this.diagnosticsSink?.isEnabled()) {
      this.diagnosticsSink({
        category: 'app',
        event: 'gesture-overlay-show',
        data: {
          overlay: this.diagnosticsLabel,
          ready: this.host.isReady(),
          visible: this.host.isVisible(),
          bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
          showTrail: frame.showTrail,
          showHint: frame.showHint,
        },
      })
    }
  }

  fadeOut(lastFrame: GestureOverlayFrame): void {
    if (!this.host.isAlive()) return
    this.clearFadeTimer()
    if (!this.host.isVisible()) return

    this.sendFrame({ ...lastFrame, visible: true, fading: true })
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null
      this.hideImmediate()
    }, 135)
  }

  hideImmediate(): void {
    this.clearFadeTimer()
    this.pendingFrame = null
    if (!this.host.isAlive()) return
    this.sendFrame({
      visible: false,
      points: [],
      pattern: '',
      arrowsText: '',
      actionLabel: null,
      matched: false,
      trailColor: '#38bdf8',
      trailWidth: 3,
      showTrail: false,
      showHint: false,
    })
    this.host.hide()
  }

  dispose(): void {
    this.disposed = true
    this.clearFadeTimer()
    this.host.dispose()
    this.parentWindow = null
    this.pendingFrame = null
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer)
      this.fadeTimer = null
    }
  }

  private sendFrame(frame: GestureOverlayFrame): void {
    if (!this.host.isAlive()) return
    if (!this.host.isReady()) {
      this.pendingFrame = frame
      return
    }
    this.host.send(IPC_CHANNELS.GESTURE_OVERLAY_FRAME, frame)
  }
}
