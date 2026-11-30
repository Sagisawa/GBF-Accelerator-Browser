import path from 'node:path'
import { BaseWindow, BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { registerMacMouseMoveListener, setMacWindowAcceptsMouseMoved } from './macClipHelper'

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
  private macCursorWasInside = false
  private lastMacForwardedLocal: { x: number; y: number } | null = null
  private unregisterMacMouseListener: (() => void) | null = null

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
      ...(process.platform === 'darwin' ? { acceptFirstMouse: true } : {}),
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
      // Plain all-Spaces visibility only. Never pass `visibleOnFullScreen`: macOS Electron
      // implements it by demoting the whole process to the accessory (UIElement) activation
      // policy, which strips the Dock icon for the rest of the session, resets a dev Dock
      // icon to Electron's default, and drops our windows behind other apps. A transient
      // notice only needs to be on top while it is shown, not above full-screen Spaces.
      overlay.setVisibleOnAllWorkspaces(true)
    }
    this.applyIgnoreMouseEvents(overlay, false)
    overlay.setMenuBarVisibility(false)

    overlay.webContents.once('did-finish-load', () => {
      this.ready = true
      this.onReady?.()
    })

    overlay.on('closed', () => {
      this.unregisterMacMouseListener?.()
      this.unregisterMacMouseListener = null
      this.macCursorWasInside = false
      this.lastMacForwardedLocal = null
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
    if (process.platform === 'darwin' && this.forwardMouseEvents) {
      if (parent && !parent.isDestroyed()) {
        setMacWindowAcceptsMouseMoved(parent, true)
      }
      setMacWindowAcceptsMouseMoved(overlay, true)
      this.unregisterMacMouseListener?.()
      this.unregisterMacMouseListener = registerMacMouseMoveListener(() => {
        this.forwardMacCursorAtScreenPoint(screen.getCursorScreenPoint())
      })
    }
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
    this.macCursorWasInside = false
    this.lastMacForwardedLocal = null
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
    this.unregisterMacMouseListener?.()
    this.unregisterMacMouseListener = null
    this.macCursorWasInside = false
    this.lastMacForwardedLocal = null
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.ready = false
    this.lastBounds = null
    this.interactive = false
  }

  private forwardMacCursorAtScreenPoint(pt: Electron.Point): void {
    if (!this.isReady() || !this.isVisible() || !this.overlayWindow || this.overlayWindow.isDestroyed()) {
      this.macCursorWasInside = false
      this.lastMacForwardedLocal = null
      return
    }
    const wc = this.overlayWindow.webContents
    if (wc.isDestroyed()) return
    const bounds = this.lastBounds ?? this.overlayWindow.getBounds()
    const inside =
      pt.x >= bounds.x &&
      pt.x < bounds.x + bounds.width &&
      pt.y >= bounds.y &&
      pt.y < bounds.y + bounds.height

    if (inside) {
      this.macCursorWasInside = true
      const localX = Math.max(0, Math.min(Math.max(0, bounds.width - 1), Math.round(pt.x - bounds.x)))
      const localY = Math.max(0, Math.min(Math.max(0, bounds.height - 1), Math.round(pt.y - bounds.y)))
      if (
        this.lastMacForwardedLocal &&
        this.lastMacForwardedLocal.x === localX &&
        this.lastMacForwardedLocal.y === localY
      ) {
        return
      }
      this.lastMacForwardedLocal = { x: localX, y: localY }
      wc.sendInputEvent({ type: 'mouseMove', x: localX, y: localY })
      return
    }

    if (this.macCursorWasInside) {
      this.macCursorWasInside = false
      this.lastMacForwardedLocal = null
      wc.sendInputEvent({ type: 'mouseMove', x: -1, y: -1 })
      wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
    }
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
