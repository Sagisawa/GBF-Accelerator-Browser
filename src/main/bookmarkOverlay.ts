import path from 'node:path'
import { BrowserWindow, type Rectangle } from 'electron'
import type { BookmarkState } from '@shared/bookmarks'
import { IPC_CHANNELS } from '@shared/ipcChannels'

const OVERLAY_STRIP_WIDTH = 150
const TOP_SAFE_INSET_PX = 34

export class BookmarkOverlay {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private overlayWindow: BrowserWindow | null = null
  private ready = false
  private lastBounds: Rectangle | null = null
  private lastSerializedState = ''
  private pendingState: BookmarkState | null = null
  private interactive = false
  private onInteractiveBlurOrHide?: () => void

  constructor(options: {
    preloadDir: string
    rendererDir: string
    onInteractiveReset?: () => void
  }) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.onInteractiveBlurOrHide = options.onInteractiveReset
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
        preload: path.join(this.preloadDir, 'bookmarkOverlayPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    overlay.setIgnoreMouseEvents(true, { forward: true })
    overlay.setMenuBarVisibility(false)

    overlay.webContents.once('did-finish-load', () => {
      this.ready = true
      if (this.pendingState) {
        const next = this.pendingState
        this.pendingState = null
        this.sendState(next, true)
      }
    })

    overlay.on('closed', () => {
      this.overlayWindow = null
      this.ready = false
      this.lastBounds = null
      this.lastSerializedState = ''
      this.pendingState = null
      this.interactive = false
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const overlayUrl = new URL('bookmarkOverlay.html', rendererUrl).toString()
      void overlay.loadURL(overlayUrl)
    } else {
      void overlay.loadFile(path.join(this.rendererDir, 'bookmarkOverlay.html'))
    }

    this.overlayWindow = overlay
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

  syncLayout(params: {
    visible: boolean
    clipBounds: Rectangle | null
    state: BookmarkState
  }): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return

    const { visible, clipBounds, state } = params
    if (
      !visible ||
      !state.config.enabled ||
      !clipBounds ||
      clipBounds.width <= 0 ||
      clipBounds.height <= TOP_SAFE_INSET_PX + 10
    ) {
      this.hideImmediate()
      return
    }

    const width = Math.min(clipBounds.width, OVERLAY_STRIP_WIDTH)
    const height = Math.max(1, clipBounds.height - TOP_SAFE_INSET_PX)
    const x =
      state.config.position === 'right'
        ? clipBounds.x + clipBounds.width - width
        : clipBounds.x
    const y = clipBounds.y + TOP_SAFE_INSET_PX
    const targetBounds: Rectangle = { x, y, width, height }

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

    this.sendState(state)

    if (!this.overlayWindow.isVisible()) {
      this.setInteractive(false)
      this.overlayWindow.showInactive()
    }
  }

  pushState(state: BookmarkState): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    this.sendState(state)
  }

  hideImmediate(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    this.setInteractive(false)
    this.onInteractiveBlurOrHide?.()
    if (this.overlayWindow.isVisible()) {
      this.overlayWindow.hide()
    }
  }

  dispose(): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.ready = false
    this.lastBounds = null
    this.lastSerializedState = ''
    this.pendingState = null
    this.interactive = false
  }

  private sendState(state: BookmarkState, force = false): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (!this.ready || this.overlayWindow.webContents.isDestroyed()) {
      this.pendingState = state
      return
    }
    const serialized = JSON.stringify(state)
    if (!force && serialized === this.lastSerializedState) {
      return
    }
    this.lastSerializedState = serialized
    this.overlayWindow.webContents.send(IPC_CHANNELS.BOOKMARK_STATE_CHANGED, state)
  }
}
