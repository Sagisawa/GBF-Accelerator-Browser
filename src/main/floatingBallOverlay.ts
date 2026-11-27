import path from 'node:path'
import { BrowserWindow, type Rectangle, type WebContents } from 'electron'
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

const FEEDBACK_DURATION_MS = 1900

export class FloatingBallOverlay {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private overlayWindow: BrowserWindow | null = null
  private ready = false
  private lastBounds: Rectangle | null = null
  private lastSerializedSnapshot = ''
  private pendingSnapshot: FloatingBallOverlaySnapshot | null = null
  private interactive = false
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
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
  }

  init(parent: BrowserWindow): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return
    }

    const overlay = new BrowserWindow({
      parent,
      show: false,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.preloadDir, 'floatingBallOverlayPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    overlay.setIgnoreMouseEvents(true, { forward: true })
    overlay.setMenuBarVisibility(false)

    overlay.webContents.once('did-finish-load', () => {
      this.ready = true
      if (this.pendingSnapshot) {
        const next = this.pendingSnapshot
        this.pendingSnapshot = null
        this.sendSnapshot(next, true)
      }
    })

    overlay.on('closed', () => {
      this.clearFeedbackTimer()
      this.overlayWindow = null
      this.ready = false
      this.lastBounds = null
      this.lastSerializedSnapshot = ''
      this.pendingSnapshot = null
      this.interactive = false
      this.activeFeedback = null
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const overlayUrl = new URL('floatingBallOverlay.html', rendererUrl).toString()
      void overlay.loadURL(overlayUrl)
    } else {
      void overlay.loadFile(path.join(this.rendererDir, 'floatingBallOverlay.html'))
    }

    this.overlayWindow = overlay
  }

  ownsWebContents(wc: WebContents): boolean {
    return Boolean(
      this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        this.overlayWindow.webContents === wc,
    )
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (alwaysOnTop) {
      this.overlayWindow.setAlwaysOnTop(true, 'floating')
    } else {
      this.overlayWindow.setAlwaysOnTop(false)
    }
  }

  setInteractive(interactive: boolean): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (this.interactive === interactive) return
    this.interactive = interactive
    if (interactive) {
      this.overlayWindow.setIgnoreMouseEvents(false)
    } else {
      this.overlayWindow.setIgnoreMouseEvents(true, { forward: true })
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
        balls: params.state.balls.map((b) => ({ ...b, position: { ...b.position } })),
      },
      theme: params.theme,
      language: params.language,
    }

    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return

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

    if (
      !this.lastBounds ||
      this.lastBounds.x !== targetBounds.x ||
      this.lastBounds.y !== targetBounds.y ||
      this.lastBounds.width !== targetBounds.width ||
      this.lastBounds.height !== targetBounds.height
    ) {
      this.overlayWindow.setBounds(targetBounds)
      this.lastBounds = targetBounds
    }

    const snapshot = this.buildSnapshot(targetBounds, state, theme, language)
    this.sendSnapshot(snapshot)

    if (!this.overlayWindow.isVisible()) {
      this.setInteractive(false)
      this.overlayWindow.showInactive()
    }
  }

  hideImmediate(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    this.setInteractive(false)
    if (this.overlayWindow.isVisible()) {
      this.overlayWindow.hide()
    }
  }

  dispose(): void {
    this.clearFeedbackTimer()
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.ready = false
    this.lastBounds = null
    this.lastSerializedSnapshot = ''
    this.pendingSnapshot = null
    this.interactive = false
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
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (!this.ready || this.overlayWindow.webContents.isDestroyed()) {
      this.pendingSnapshot = snapshot
      return
    }
    const serialized = JSON.stringify(snapshot)
    if (!force && serialized === this.lastSerializedSnapshot) {
      return
    }
    this.lastSerializedSnapshot = serialized
    this.overlayWindow.webContents.send(IPC_CHANNELS.FLOATING_BALL_OVERLAY_SNAPSHOT, snapshot)
  }
}
