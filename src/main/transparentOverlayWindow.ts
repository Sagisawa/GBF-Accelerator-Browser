import path from 'node:path'
import { BaseWindow, BrowserWindow, type Rectangle, type WebContents } from 'electron'

export function overlayBoundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export interface TransparentOverlayWindowOptions {
  preloadDir: string
  rendererDir: string
  preloadFile: string
  htmlFile: string
  forwardMouseEvents?: boolean
  alwaysOnTop?: boolean
  alwaysOnTopLevel?: 'floating' | 'pop-up-menu'
  visibleOnAllWorkspaces?: boolean
  onReady?: () => void
  onClosed?: () => void
}

export class TransparentOverlayWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly preloadFile: string
  private readonly htmlFile: string
  private readonly forwardMouseEvents: boolean
  private readonly alwaysOnTop: boolean
  private readonly alwaysOnTopLevel?: 'floating' | 'pop-up-menu'
  private readonly visibleOnAllWorkspaces: boolean
  private readonly onReady?: () => void
  private readonly onClosed?: () => void

  private overlayWindow: BrowserWindow | null = null
  private ready = false
  private lastBounds: Rectangle | null = null
  private interactive = false

  constructor(options: TransparentOverlayWindowOptions) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.preloadFile = options.preloadFile
    this.htmlFile = options.htmlFile
    this.forwardMouseEvents = options.forwardMouseEvents ?? true
    this.alwaysOnTop = options.alwaysOnTop ?? false
    this.alwaysOnTopLevel = options.alwaysOnTopLevel
    this.visibleOnAllWorkspaces = options.visibleOnAllWorkspaces ?? false
    this.onReady = options.onReady
    this.onClosed = options.onClosed
  }

  init(parent?: BaseWindow): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return
    }

    const overlay = new BrowserWindow({
      ...(parent ? { parent } : {}),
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
      ...(this.alwaysOnTop ? { alwaysOnTop: true } : {}),
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.preloadDir, this.preloadFile),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    if (this.alwaysOnTop) {
      overlay.setAlwaysOnTop(true, this.alwaysOnTopLevel ?? 'floating')
    }
    if (this.visibleOnAllWorkspaces && process.platform === 'darwin' && typeof overlay.setVisibleOnAllWorkspaces === 'function') {
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    }
    this.applyIgnoreMouseEvents(overlay, false)
    overlay.setMenuBarVisibility(false)

    overlay.webContents.once('did-finish-load', () => {
      this.ready = true
      this.onReady?.()
    })

    overlay.on('closed', () => {
      this.overlayWindow = null
      this.ready = false
      this.lastBounds = null
      this.interactive = false
      this.onClosed?.()
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const overlayUrl = new URL(this.htmlFile, rendererUrl).toString()
      void overlay.loadURL(overlayUrl)
    } else {
      void overlay.loadFile(path.join(this.rendererDir, this.htmlFile))
    }

    this.overlayWindow = overlay
  }

  isAlive(): boolean {
    return Boolean(this.overlayWindow && !this.overlayWindow.isDestroyed())
  }

  isReady(): boolean {
    return Boolean(
      this.ready &&
        this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        !this.overlayWindow.webContents.isDestroyed(),
    )
  }

  isVisible(): boolean {
    return Boolean(this.overlayWindow && !this.overlayWindow.isDestroyed() && this.overlayWindow.isVisible())
  }

  ownsWebContents(wc: WebContents): boolean {
    return Boolean(
      this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        this.overlayWindow.webContents === wc,
    )
  }

  syncAlwaysOnTop(alwaysOnTop: boolean, level: 'floating' | 'pop-up-menu' = 'floating'): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (alwaysOnTop) {
      this.overlayWindow.setAlwaysOnTop(true, level)
    } else {
      this.overlayWindow.setAlwaysOnTop(false)
    }
  }

  setInteractive(interactive: boolean): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (this.interactive === interactive) return
    this.interactive = interactive
    this.applyIgnoreMouseEvents(this.overlayWindow, interactive)
  }

  setBoundsIfChanged(targetBounds: Rectangle): boolean {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return false
    if (overlayBoundsEqual(this.lastBounds, targetBounds)) {
      return false
    }
    this.overlayWindow.setBounds(targetBounds)
    this.lastBounds = { ...targetBounds }
    return true
  }

  showInactive(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (!this.overlayWindow.isVisible()) {
      this.overlayWindow.showInactive()
    }
  }

  hide(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    if (this.overlayWindow.isVisible()) {
      this.overlayWindow.hide()
    }
  }

  send(channel: string, payload: unknown): boolean {
    if (!this.isReady()) return false
    this.overlayWindow!.webContents.send(channel, payload)
    return true
  }

  dispose(): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.ready = false
    this.lastBounds = null
    this.interactive = false
  }

  private applyIgnoreMouseEvents(overlay: BrowserWindow, interactive: boolean): void {
    if (interactive) {
      overlay.setIgnoreMouseEvents(false)
    } else if (this.forwardMouseEvents) {
      overlay.setIgnoreMouseEvents(true, { forward: true })
    } else {
      overlay.setIgnoreMouseEvents(true)
    }
  }
}
