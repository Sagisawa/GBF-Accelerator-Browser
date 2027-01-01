import path from 'node:path'
import { BrowserWindow, screen, type BaseWindow, type WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import { setMacWindowExcludedFromWindowsMenu } from './macClipHelper'

export interface TabOverflowMenuItem {
  id: string
  label: string
}

export interface TabOverflowMenuAnchor {
  left: number
  top: number
  right: number
  bottom: number
}

export interface TabOverflowMenuOpenOptions {
  parent: BaseWindow
  items: TabOverflowMenuItem[]
  anchor: TabOverflowMenuAnchor
  theme: 'light' | 'dark'
  width?: number
  onSelect: (id: string) => void
}

interface TabOverflowRenderPayload {
  items: TabOverflowMenuItem[]
  theme: 'light' | 'dark'
  visible: boolean
}

const MENU_WIDTH = 176
const ITEM_HEIGHT = 32
const MENU_PADDING = 10
const EDGE_MARGIN = 4
// Transparent margin so the CSS drop shadow is not clipped by the window edge.
const SHADOW_PAD = 10
export const DEFAULT_IDLE_DESTROY_MS = 30_000

/**
 * A tiny frameless window used as the tab overflow menu.
 *
 * A DOM popup cannot be used here: the extension side panel is a WebContentsView
 * covering everything below the 44px header, and DOM layers are always painted
 * underneath native views. A separate window sits above them and can match the
 * app's visual language.
 *
 * To avoid cold-start lag on click without keeping a permanent resident process,
 * the window can be prewarmed when the detached tool panel opens, hidden for
 * instant reuse across clicks, and automatically destroyed after an idle timeout.
 */
export class TabOverflowMenuWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly idleDestroyMs: number
  private win: BrowserWindow | null = null
  private parent: BaseWindow | null = null
  private onSelect: ((id: string) => void) | null = null
  private openSeq = 0
  private isLoaded = false
  private isLoading = false
  private isOpen = false
  private isDisposed = false
  private lastTheme: 'light' | 'dark' = 'light'
  private pendingRender: {
    seq: number
    items: TabOverflowMenuItem[]
    theme: 'light' | 'dark'
  } | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private readonly overflowAvailableSenders = new WeakSet<WebContents>()

  constructor(options: { preloadDir: string; rendererDir: string; idleDestroyMs?: number }) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.idleDestroyMs =
      typeof options.idleDestroyMs === 'number' &&
      Number.isFinite(options.idleDestroyMs) &&
      options.idleDestroyMs >= 0
        ? options.idleDestroyMs
        : DEFAULT_IDLE_DESTROY_MS
  }

  prewarm(): void {
    if (this.isDisposed) return
    if (this.win && !this.win.isDestroyed()) {
      if (!this.isOpen && this.isLoaded) {
        this.scheduleIdleDestroy()
      }
      return
    }
    const win = this.ensureWindow()
    this.startInitialLoad(win)
  }

  setOverflowAvailable(
    sender: WebContents,
    available: boolean,
    parent?: BaseWindow | null,
  ): void {
    if (this.isDisposed) return
    if (!available) {
      this.overflowAvailableSenders.delete(sender)
      return
    }
    this.overflowAvailableSenders.add(sender)
    if (parent && this.isParentPresentable(parent)) {
      this.prewarm()
    }
  }

  prewarmForSenderIfOverflowAvailable(
    sender: WebContents | null | undefined,
    parent?: BaseWindow | null,
  ): void {
    if (this.isDisposed || !sender || sender.isDestroyed()) return
    if (!this.overflowAvailableSenders.has(sender)) return
    if (parent && !this.isParentPresentable(parent)) return
    this.prewarm()
  }

  open(options: TabOverflowMenuOpenOptions): void {
    if (this.isDisposed || options.parent.isDestroyed()) return
    const seq = ++this.openSeq
    this.clearIdleTimer()

    const menuWidth =
      typeof options.width === 'number' && Number.isFinite(options.width)
        ? Math.max(MENU_WIDTH, Math.min(320, Math.round(options.width)))
        : MENU_WIDTH
    const visualHeight = Math.max(
      ITEM_HEIGHT + MENU_PADDING,
      options.items.length * ITEM_HEIGHT + MENU_PADDING,
    )
    const width = menuWidth + SHADOW_PAD * 2
    const height = visualHeight + SHADOW_PAD * 2
    const content = options.parent.getContentBounds()
    let x = content.x + Math.round(options.anchor.right) - menuWidth - SHADOW_PAD
    let y = content.y + Math.round(options.anchor.bottom) + EDGE_MARGIN - SHADOW_PAD

    const area = screen.getDisplayNearestPoint({ x, y }).workArea
    x = Math.max(area.x + EDGE_MARGIN, Math.min(area.x + area.width - width - EDGE_MARGIN, x))
    if (y + height > area.y + area.height - EDGE_MARGIN) {
      y =
        content.y + Math.round(options.anchor.top) - visualHeight - EDGE_MARGIN - SHADOW_PAD
    }
    y = Math.max(area.y + EDGE_MARGIN, y)

    this.parent = options.parent
    this.onSelect = options.onSelect
    this.isOpen = true
    this.lastTheme = options.theme

    const win = this.ensureWindow()
    win.setBounds({ x, y, width, height })

    if (this.isLoaded) {
      this.pendingRender = null
      if (!this.isParentPresentable(this.parent)) {
        this.close({ focusParent: false })
        return
      }
      this.sendRenderPayload(win, {
        items: options.items,
        theme: options.theme,
        visible: true,
      })
      if (
        typeof win.isMinimized === 'function' &&
        win.isMinimized() &&
        typeof win.restore === 'function'
      ) {
        win.restore()
      }
      win.show()
      win.focus()
      return
    }

    this.pendingRender = {
      seq,
      items: options.items,
      theme: options.theme,
    }
    if (!this.isLoading) {
      this.startInitialLoad(win)
    }
  }

  close(options?: { focusParent?: boolean }): void {
    const win = this.win
    const parent = this.parent
    const wasOpen = this.isOpen
    this.openSeq += 1
    this.pendingRender = null
    this.parent = null
    this.onSelect = null
    this.isOpen = false

    if (win && !win.isDestroyed()) {
      if (this.isLoaded) {
        this.sendRenderPayload(win, {
          items: [],
          theme: this.lastTheme,
          visible: false,
        })
      }
      if (typeof win.hide === 'function' && (typeof win.isVisible !== 'function' || win.isVisible())) {
        win.hide()
      }
      this.scheduleIdleDestroy()
    }

    if (wasOpen && options?.focusParent !== false && this.isParentPresentable(parent)) {
      parent.focus()
    }
  }

  closeIfParent(parent: BaseWindow | null): void {
    if (parent && this.isOpen && this.parent === parent) {
      this.close({ focusParent: false })
    }
  }

  owns(webContents: WebContents): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.webContents === webContents)
  }

  handleSelect(webContents: WebContents, id: string): void {
    if (!this.owns(webContents)) return
    const handler = this.onSelect
    this.close()
    handler?.(id)
  }

  dispose(): void {
    this.isDisposed = true
    this.clearIdleTimer()
    this.destroyWindow()
  }

  private isParentPresentable(parent: BaseWindow | null): parent is BaseWindow {
    return Boolean(
      parent &&
        !parent.isDestroyed() &&
        (typeof parent.isVisible !== 'function' || parent.isVisible()) &&
        (typeof parent.isMinimized !== 'function' || !parent.isMinimized()),
    )
  }

  private sendRenderPayload(win: BrowserWindow, payload: TabOverflowRenderPayload): void {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return
    if (typeof win.webContents.send === 'function') {
      win.webContents.send(IPC_CHANNELS.TAB_OVERFLOW_RENDER, payload)
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleDestroy(): void {
    this.clearIdleTimer()
    if (this.isDisposed || this.isOpen || !this.win || this.win.isDestroyed()) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (!this.isOpen) {
        this.destroyWindow()
      }
    }, this.idleDestroyMs)
    this.idleTimer.unref?.()
  }

  private destroyWindow(): void {
    this.clearIdleTimer()
    const win = this.win
    this.win = null
    this.parent = null
    this.onSelect = null
    this.isLoaded = false
    this.isLoading = false
    this.isOpen = false
    this.pendingRender = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }

  private startInitialLoad(win: BrowserWindow): void {
    this.isLoading = true
    win.webContents.removeAllListeners('did-finish-load')
    win.webContents.once('did-finish-load', () => {
      if (this.win !== win || win.isDestroyed() || this.isDisposed) return
      this.isLoading = false
      this.isLoaded = true
      const pending = this.pendingRender
      this.pendingRender = null
      if (!pending || pending.seq !== this.openSeq || !this.isOpen) {
        this.scheduleIdleDestroy()
        return
      }
      if (!this.isParentPresentable(this.parent)) {
        this.close({ focusParent: false })
        return
      }
      this.sendRenderPayload(win, {
        items: pending.items,
        theme: pending.theme,
        visible: true,
      })
      win.show()
      win.focus()
    })

    const baseUrl = process.env.ELECTRON_RENDERER_URL
    if (baseUrl) {
      const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
      const url = new URL('tabOverflowMenu.html', normalizedBase)
      void win.loadURL(url.toString()).catch(() => {})
    } else {
      void win.loadFile(path.join(this.rendererDir, 'tabOverflowMenu.html')).catch(() => {})
    }
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }
    this.isLoaded = false
    this.isLoading = false
    const win = new BrowserWindow({
      width: MENU_WIDTH + SHADOW_PAD * 2,
      height: ITEM_HEIGHT + MENU_PADDING + SHADOW_PAD * 2,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      // Keep `minimizable: true` on Windows: Electron 45.8.3 / Chromium 156 flips the
      // whole process from `gpu_compositing: enabled` to `disabled_software` (`webgl:
      // enabled_readback`) under `--disable-direct-composition` when any frameless
      // transparent window with `alwaysOnTop` (at creation or via `setAlwaysOnTop`)
      // sets `minimizable: false`, regardless of `focusable` or `parent`.
      minimizable: process.platform === 'win32',
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      focusable: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.preloadDir, 'tabOverflowMenuPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    win.setMenuBarVisibility(false)
    applyLocalWindowNavigationGuards(
      win.webContents,
      resolveLocalRendererUrl(this.rendererDir, 'tabOverflowMenu.html'),
    )
    setMacWindowExcludedFromWindowsMenu(win, true)
    win.setAlwaysOnTop(true, 'pop-up-menu')
    win.on('blur', () => {
      if (this.isOpen) {
        this.close({ focusParent: false })
      }
    })
    win.on('minimize', () => {
      if (this.win === win && this.isOpen) {
        this.close({ focusParent: false })
      }
    })
    if (typeof win.webContents.on === 'function') {
      win.webContents.on(
        'did-fail-load',
        (_event, _errorCode, _errorDescription, _validatedURL, isMainFrame) => {
          if (isMainFrame === false) return
          if (this.win === win) {
            this.destroyWindow()
          }
        },
      )
      win.webContents.on('render-process-gone', () => {
        if (this.win === win) {
          this.destroyWindow()
        }
      })
    }
    win.on('closed', () => {
      if (this.win === win) {
        this.clearIdleTimer()
        this.win = null
        this.parent = null
        this.onSelect = null
        this.isLoaded = false
        this.isLoading = false
        this.isOpen = false
        this.pendingRender = null
      }
    })
    this.win = win
    return win
  }
}
