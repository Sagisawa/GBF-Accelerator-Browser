import path from 'node:path'
import { BrowserWindow, screen, type BaseWindow, type WebContents } from 'electron'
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

const MENU_WIDTH = 176
const ITEM_HEIGHT = 32
const MENU_PADDING = 10
const EDGE_MARGIN = 4
// Transparent margin so the CSS drop shadow is not clipped by the window edge.
const SHADOW_PAD = 10

/**
 * A tiny frameless window used as the tab overflow menu.
 *
 * A DOM popup cannot be used here: the Tarou side panel is a WebContentsView
 * covering everything below the 44px header, and DOM layers are always painted
 * underneath native views. A separate window sits above them and can match the
 * app's visual language.
 */
export class TabOverflowMenuWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private win: BrowserWindow | null = null
  private parent: BaseWindow | null = null
  private onSelect: ((id: string) => void) | null = null
  private openSeq = 0

  constructor(options: { preloadDir: string; rendererDir: string }) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
  }

  open(options: TabOverflowMenuOpenOptions): void {
    if (options.parent.isDestroyed()) return
    const seq = ++this.openSeq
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

    const win = this.ensureWindow()
    win.setBounds({ x, y, width, height })

    const query = {
      items: JSON.stringify(options.items),
      theme: options.theme,
    }
    const baseUrl = process.env.ELECTRON_RENDERER_URL
    win.webContents.removeAllListeners('did-finish-load')
    win.webContents.once('did-finish-load', () => {
      if (seq !== this.openSeq || this.win !== win || win.isDestroyed()) return
      const parent = this.parent
      if (
        !parent ||
        parent.isDestroyed() ||
        (typeof parent.isVisible === 'function' && !parent.isVisible()) ||
        (typeof parent.isMinimized === 'function' && parent.isMinimized())
      ) {
        this.close({ focusParent: false })
        return
      }
      win.show()
      win.focus()
    })
    if (baseUrl) {
      const url = new URL('tabOverflowMenu.html', baseUrl)
      url.searchParams.set('items', query.items)
      url.searchParams.set('theme', query.theme)
      void win.loadURL(url.toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'tabOverflowMenu.html'), { query })
    }
  }

  close(options?: { focusParent?: boolean }): void {
    const win = this.win
    const parent = this.parent
    this.parent = null
    this.onSelect = null
    if (!win || win.isDestroyed()) return
    this.win = null
    win.destroy()
    if (
      options?.focusParent !== false &&
      parent &&
      !parent.isDestroyed() &&
      (typeof parent.isVisible !== 'function' || parent.isVisible()) &&
      (typeof parent.isMinimized !== 'function' || !parent.isMinimized())
    ) {
      parent.focus()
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
    this.onSelect = null
    this.parent = null
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy()
    }
    this.win = null
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }
    const win = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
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
      this.close({ focusParent: false })
    })
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null
        this.parent = null
        this.onSelect = null
      }
    })
    this.win = win
    return win
  }
}
