import type { BrowserWindow, Rectangle, WebContents } from 'electron'
import {
  computeFloatingBallPixelPos,
  FLOATING_BALL_SIZE_PX,
  type FloatingBallFeedback,
  type FloatingBallOverlayBallSnapshot,
  type FloatingBallOverlaySnapshot,
  type FloatingBallState,
} from '@shared/floatingBall'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppLanguage, AppTheme } from '@shared/types'
import { TransparentOverlayWindow } from './transparentOverlayWindow'

const FEEDBACK_DURATION_MS = 1900

export class FloatingBallOverlay {
  private readonly host: TransparentOverlayWindow
  private lastSerializedSnapshot = ''
  private pendingSnapshot: FloatingBallOverlaySnapshot | null = null
  private activeFeedback: FloatingBallFeedback | null = null
  private feedbackTimer: NodeJS.Timeout | null = null
  private lastLayoutParams: {
    visible: boolean
    clipBounds: Rectangle | null
    state: FloatingBallState
    theme: AppTheme
    language: AppLanguage
  } | null = null

  constructor(options: { preloadDir: string; rendererDir: string }) {
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'floatingBallOverlayPreload.js',
      htmlFile: 'floatingBallOverlay.html',
      forwardMouseEvents: true,
      onReady: () => {
        if (this.pendingSnapshot) {
          const next = this.pendingSnapshot
          this.pendingSnapshot = null
          this.sendSnapshot(next, true)
        }
      },
      onClosed: () => {
        this.clearFeedbackTimer()
        this.lastSerializedSnapshot = ''
        this.pendingSnapshot = null
        this.activeFeedback = null
      },
    })
  }

  init(parent: BrowserWindow): void {
    this.host.init(parent)
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  setInteractive(interactive: boolean): void {
    this.host.setInteractive(interactive)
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
        balls: params.state.balls.map((b) => ({ ...b, position: { ...b.position } })),
      },
      theme: params.theme,
      language: params.language,
    }

    if (!this.host.isAlive()) return

    const { visible, clipBounds, state, theme, language } = params
    const activeBalls = state.balls.filter((b) => b.enabled)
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
    if (!this.host.isAlive()) return
    this.setInteractive(false)
    this.host.hide()
  }

  dispose(): void {
    this.clearFeedbackTimer()
    this.host.dispose()
    this.lastSerializedSnapshot = ''
    this.pendingSnapshot = null
    this.activeFeedback = null
    this.lastLayoutParams = null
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
      .filter((item) => item.enabled)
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
