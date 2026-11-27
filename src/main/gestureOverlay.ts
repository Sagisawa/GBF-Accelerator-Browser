import type { BrowserWindow, Rectangle } from 'electron'
import type { GestureOverlayFrame } from '@shared/gestures'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { TransparentOverlayWindow } from './transparentOverlayWindow'

export class GestureOverlay {
  private readonly host: TransparentOverlayWindow
  private fadeTimer: NodeJS.Timeout | null = null
  private pendingFrame: GestureOverlayFrame | null = null

  constructor(options: { preloadDir: string; rendererDir: string }) {
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'gestureOverlayPreload.js',
      htmlFile: 'gestureOverlay.html',
      forwardMouseEvents: false,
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

  init(parent: BrowserWindow): void {
    this.host.init(parent)
  }

  showFrame(bounds: Rectangle, frame: GestureOverlayFrame): void {
    if (!this.host.isAlive()) return
    if (bounds.width <= 0 || bounds.height <= 0) return

    this.clearFadeTimer()
    this.host.setBoundsIfChanged(bounds)
    this.host.showInactive()
    this.sendFrame(frame)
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
    this.clearFadeTimer()
    this.host.dispose()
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
