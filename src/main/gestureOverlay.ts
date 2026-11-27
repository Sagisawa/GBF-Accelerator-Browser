import path from 'node:path'
import { BrowserWindow, type Rectangle } from 'electron'
import type { GestureOverlayFrame } from '@shared/gestures'
import { IPC_CHANNELS } from '@shared/ipcChannels'

export class GestureOverlay {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private overlayWindow: BrowserWindow | null = null
  private ready = false
  private lastBounds: Rectangle | null = null
  private fadeTimer: NodeJS.Timeout | null = null
  private pendingFrame: GestureOverlayFrame | null = null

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
        preload: path.join(this.preloadDir, 'gestureOverlayPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    overlay.setIgnoreMouseEvents(true)
    overlay.setMenuBarVisibility(false)
    overlay.webContents.once('did-finish-load', () => {
      this.ready = true
      if (this.pendingFrame) {
        const frame = this.pendingFrame
        this.pendingFrame = null
        this.sendFrame(frame)
      }
    })
    overlay.on('closed', () => {
      this.overlayWindow = null
      this.ready = false
      this.lastBounds = null
      this.pendingFrame = null
      this.clearFadeTimer()
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const overlayUrl = new URL('gestureOverlay.html', rendererUrl).toString()
      void overlay.loadURL(overlayUrl)
    } else {
      void overlay.loadFile(path.join(this.rendererDir, 'gestureOverlay.html'))
    }

    this.overlayWindow = overlay
  }

  showFrame(bounds: Rectangle, frame: GestureOverlayFrame): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (bounds.width <= 0 || bounds.height <= 0) return

    this.clearFadeTimer()

    if (
      !this.lastBounds ||
      this.lastBounds.x !== bounds.x ||
      this.lastBounds.y !== bounds.y ||
      this.lastBounds.width !== bounds.width ||
      this.lastBounds.height !== bounds.height
    ) {
      this.overlayWindow.setBounds(bounds)
      this.lastBounds = { ...bounds }
    }

    if (!this.overlayWindow.isVisible()) {
      this.overlayWindow.showInactive()
    }

    this.sendFrame(frame)
  }

  fadeOut(lastFrame: GestureOverlayFrame): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    this.clearFadeTimer()
    if (!this.overlayWindow.isVisible()) return

    this.sendFrame({ ...lastFrame, visible: true, fading: true })
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null
      this.hideImmediate()
    }, 135)
  }

  hideImmediate(): void {
    this.clearFadeTimer()
    this.pendingFrame = null
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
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
    if (this.overlayWindow.isVisible()) {
      this.overlayWindow.hide()
    }
  }

  dispose(): void {
    this.clearFadeTimer()
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.ready = false
    this.lastBounds = null
    this.pendingFrame = null
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer)
      this.fadeTimer = null
    }
  }

  private sendFrame(frame: GestureOverlayFrame): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (!this.ready || this.overlayWindow.webContents.isDestroyed()) {
      this.pendingFrame = frame
      return
    }
    this.overlayWindow.webContents.send(IPC_CHANNELS.GESTURE_OVERLAY_FRAME, frame)
  }
}
