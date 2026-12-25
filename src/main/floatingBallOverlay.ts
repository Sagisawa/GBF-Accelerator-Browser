import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import {
  computeFloatingBallPixelPos,
  FLOATING_BALL_SIZE_PX,
  type FloatingBallFeedback,
  type FloatingBallNativeDragEvent,
  type FloatingBallOverlayBallSnapshot,
  type FloatingBallOverlaySnapshot,
  type FloatingBallState,
} from '@shared/floatingBall'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppLanguage, AppTheme } from '@shared/types'
import { registerMacMouseDragListener } from './macClipHelper'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

const FEEDBACK_DURATION_MS = 1900
export const DEFAULT_FLOATING_BALL_OVERLAY_IDLE_DESTROY_MS = 120_000

export class FloatingBallOverlay {
  private readonly host: TransparentOverlayWindow
  private parentWindow: BaseWindow | null = null
  private lastSerializedSnapshot = ''
  private pendingSnapshot: FloatingBallOverlaySnapshot | null = null
  private lastSnapshot: FloatingBallOverlaySnapshot | null = null
  private activeFeedback: FloatingBallFeedback | null = null
  private feedbackTimer: NodeJS.Timeout | null = null
  private interactionActive = false
  private unregisterMacDragListener: (() => void) | null = null
  private lastLayoutParams: {
    visible: boolean
    clipBounds: Rectangle | null
    state: FloatingBallState
    theme: AppTheme
    language: AppLanguage
  } | null = null

  constructor(options: {
    preloadDir: string
    rendererDir: string
    /** Idle timeout (ms) after hide before recycling the hidden overlay window; 0 disables. */
    idleDestroyMs?: number
  }) {
    const idleDestroyMs =
      options.idleDestroyMs === undefined
        ? DEFAULT_FLOATING_BALL_OVERLAY_IDLE_DESTROY_MS
        : options.idleDestroyMs
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'floatingBallOverlayPreload.js',
      htmlFile: 'floatingBallOverlay.html',
      forwardMouseEvents: true,
      idleDestroyMs: idleDestroyMs > 0 ? idleDestroyMs : undefined,
      preArmInteractiveFromCursorPoll: true,
      winClickThroughCursorMode: { kind: 'main-hit-test' },
      shouldBeInteractiveAt: (pt) => this.isPointOverBall(pt.x, pt.y),
      onInteractiveChanged: (interactive) => this.handleInteractiveChanged(interactive),
      onStaleInteractionEnd: () => this.finishStaleMacInteraction(),
      onReady: () => {
        if (this.pendingSnapshot) {
          const next = this.pendingSnapshot
          this.pendingSnapshot = null
          this.sendSnapshot(next, true)
        } else if (this.lastLayoutParams?.visible) {
          this.syncLayout(this.lastLayoutParams)
        }
      },
      onClosed: () => {
        this.clearFeedbackTimer()
        this.stopMacDragTracking()
        this.interactionActive = false
        this.lastSerializedSnapshot = ''
        this.pendingSnapshot = null
        this.lastSnapshot = null
        this.activeFeedback = null
      },
    })
  }

  /** Records the host window only; the BrowserWindow is created on first real show. */
  init(parent: BaseWindow): void {
    this.parentWindow = parent
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  syncOpacity(opacity: number): void {
    this.host.syncOpacity(opacity)
  }

  releaseIfHidden(): boolean {
    if (this.host.isVisible()) return false
    return this.host.recycleIfHidden()
  }

  toManagedOverlayEntry(id = 'floating-ball-overlay'): ManagedOverlayEntry {
    return {
      id,
      policy: 'idle-recycle',
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      hideForBossKey: () => this.hideImmediate(),
      dispose: () => this.dispose(),
    }
  }

  setInteractive(interactive: boolean): void {
    this.host.setInteractive(interactive)
  }

  setInteractionActive(active: boolean): void {
    this.interactionActive = active
    this.host.setInteractionActive(active)
    if (process.platform === 'darwin' && active) {
      this.startMacDragTracking()
    } else if (process.platform === 'darwin' && !active && !this.host.isInteractive()) {
      this.stopMacDragTracking()
    }
  }

  showFeedback(feedback: FloatingBallFeedback): void {
    this.clearFeedbackTimer()
    this.activeFeedback = feedback
    this.feedbackTimer = setTimeout(() => {
      this.feedbackTimer = null
      this.activeFeedback = null
      if (this.lastLayoutParams) {
        this.syncLayout(this.lastLayoutParams)
      }
    }, FEEDBACK_DURATION_MS)
    if (this.lastLayoutParams) {
      this.syncLayout(this.lastLayoutParams)
    }
  }

  getCurrentSnapshot(): FloatingBallOverlaySnapshot | null {
    return this.pendingSnapshot ?? this.buildSnapshotFromLastLayout()
  }

  syncLayout(params: {
    visible: boolean
    clipBounds: Rectangle | null
    state: FloatingBallState
    theme: AppTheme
    language: AppLanguage
  }): void {
    this.lastLayoutParams = {
      visible: params.visible,
      clipBounds: params.clipBounds ? { ...params.clipBounds } : null,
      state: {
        enabled: params.state.enabled,
        reloadOnSameUrl: params.state.reloadOnSameUrl,
        balls: params.state.balls.map((b) => ({ ...b, position: { ...b.position } })),
      },
      theme: params.theme,
      language: params.language,
    }

    const { visible, clipBounds, state, theme, language } = params
    const activeBalls = state.balls.filter((b) => b.enabled && b.displayMode === 'overlay')
    if (
      !visible ||
      !state.enabled ||
      activeBalls.length === 0 ||
      !clipBounds ||
      clipBounds.width < FLOATING_BALL_SIZE_PX ||
      clipBounds.height < FLOATING_BALL_SIZE_PX
    ) {
      this.hideImmediate()
      return
    }

    if (!this.ensureHostInitialized()) return

    const targetBounds: Rectangle = {
      x: clipBounds.x,
      y: clipBounds.y,
      width: clipBounds.width,
      height: clipBounds.height,
    }

    this.host.setBoundsIfChanged(targetBounds)

    const snapshot = this.buildSnapshot(targetBounds, state, theme, language)
    this.sendSnapshot(snapshot)

    if (!this.host.isVisible()) {
      this.setInteractive(false)
      this.host.showInactive()
    }
  }

  hideImmediate(): void {
    // A pending feedback flush re-runs `syncLayout(lastLayoutParams)` after 1.9s; if the
    // recorded layout still says visible, the ball pops back after a boss-key hide.
    this.clearFeedbackTimer()
    this.activeFeedback = null
    this.stopMacDragTracking()
    this.interactionActive = false
    this.lastSnapshot = null
    if (this.lastLayoutParams) {
      this.lastLayoutParams.visible = false
    }
    if (!this.host.isAlive()) return
    this.setInteractive(false)
    this.host.hide()
  }

  dispose(): void {
    this.clearFeedbackTimer()
    this.stopMacDragTracking()
    this.interactionActive = false
    this.host.dispose()
    this.parentWindow = null
    this.lastSerializedSnapshot = ''
    this.pendingSnapshot = null
    this.lastSnapshot = null
    this.activeFeedback = null
    this.lastLayoutParams = null
  }

  /**
   * Materialises the overlay window on demand so a disabled floating ball costs no renderer
   * process. Returns false when there is no live host window to attach to.
   *
   * Pin state is inherited directly from `parent.isAlwaysOnTop()` inside `TransparentOverlayWindow`
   * (on both `init` and `showInactive`).
   */
  private ensureHostInitialized(): boolean {
    if (this.host.isAlive()) return true
    const parent = this.parentWindow
    if (!parent || parent.isDestroyed()) return false
    this.host.init(parent)
    return this.host.isAlive()
  }

  private isPointOverBall(localX: number, localY: number): boolean {
    const snapshot = this.lastSnapshot ?? this.pendingSnapshot ?? this.buildSnapshotFromLastLayout()
    if (!snapshot) return false
    // .floating-ball-btn is 46x46 plus 1px border (48x48); macOS keeps a 1px tolerance for fast sweeps.
    const minOffset = process.platform === 'darwin' ? -1 : 0
    const maxOffset =
      process.platform === 'darwin' ? FLOATING_BALL_SIZE_PX + 3 : FLOATING_BALL_SIZE_PX + 2
    return snapshot.balls.some(
      (b) =>
        localX >= b.pixelPos.x + minOffset &&
        localX < b.pixelPos.x + maxOffset &&
        localY >= b.pixelPos.y + minOffset &&
        localY < b.pixelPos.y + maxOffset,
    )
  }

  private handleInteractiveChanged(interactive: boolean): void {
    if (process.platform !== 'darwin') return
    if (interactive) {
      this.startMacDragTracking()
    } else if (!this.interactionActive) {
      this.stopMacDragTracking()
    }
  }

  private startMacDragTracking(): void {
    if (this.unregisterMacDragListener) return
    this.unregisterMacDragListener = registerMacMouseDragListener((isMouseUp) => {
      this.handleMacDragEvent(isMouseUp)
    })
  }

  private stopMacDragTracking(): void {
    this.unregisterMacDragListener?.()
    this.unregisterMacDragListener = null
  }

  private handleMacDragEvent(isMouseUp: boolean): void {
    if (!this.host.isReady() || !this.host.isVisible()) return
    if (!this.interactionActive && !this.host.isInteractive()) return
    const bounds = this.host.getBounds()
    if (!bounds) return
    const pt = screen.getCursorScreenPoint()
    const payload: FloatingBallNativeDragEvent = {
      type: isMouseUp ? 'up' : 'move',
      clientX: pt.x - bounds.x,
      clientY: pt.y - bounds.y,
    }
    if (isMouseUp) {
      this.interactionActive = false
      this.host.setInteractionActive(false)
      if (!this.host.isInteractive()) {
        this.stopMacDragTracking()
      }
    }
    this.host.send(IPC_CHANNELS.FLOATING_BALL_NATIVE_DRAG, payload)
  }

  private finishStaleMacInteraction(): void {
    if (!this.interactionActive) return
    this.handleMacDragEvent(true)
  }

  private clearFeedbackTimer(): void {
    if (this.feedbackTimer) {
      clearTimeout(this.feedbackTimer)
      this.feedbackTimer = null
    }
  }

  private buildSnapshot(
    clipBounds: Rectangle,
    state: FloatingBallState,
    theme: AppTheme,
    language: AppLanguage,
  ): FloatingBallOverlaySnapshot {
    const balls: FloatingBallOverlayBallSnapshot[] = state.balls
      .filter((item) => item.enabled && item.displayMode === 'overlay')
      .map((item) => ({
        item: { ...item, position: { ...item.position } },
        pixelPos: computeFloatingBallPixelPos(
          { width: clipBounds.width, height: clipBounds.height },
          item.position,
        ),
      }))

    return {
      state: {
        enabled: state.enabled,
        reloadOnSameUrl: state.reloadOnSameUrl,
        balls: state.balls.map((b) => ({ ...b, position: { ...b.position } })),
      },
      theme,
      language,
      viewportWidth: clipBounds.width,
      viewportHeight: clipBounds.height,
      balls,
      feedback: this.activeFeedback ? { ...this.activeFeedback } : null,
    }
  }

  private buildSnapshotFromLastLayout(): FloatingBallOverlaySnapshot | null {
    const p = this.lastLayoutParams
    if (!p || !p.clipBounds) return null
    return this.buildSnapshot(p.clipBounds, p.state, p.theme, p.language)
  }

  private sendSnapshot(snapshot: FloatingBallOverlaySnapshot, force = false): void {
    if (!this.host.isAlive()) return
    this.lastSnapshot = snapshot
    if (!this.host.isReady()) {
      this.pendingSnapshot = snapshot
      return
    }
    const serialized = JSON.stringify(snapshot)
    if (!force && serialized === this.lastSerializedSnapshot) {
      return
    }
    this.lastSerializedSnapshot = serialized
    this.host.send(IPC_CHANNELS.FLOATING_BALL_OVERLAY_SNAPSHOT, snapshot)
  }
}
