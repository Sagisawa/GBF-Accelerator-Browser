import path from 'node:path'
import { BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  TAROU_NOTIFICATION_DURATION_MS,
  TAROU_NOTIFICATION_MARGIN_X,
  TAROU_NOTIFICATION_MARGIN_Y,
  TAROU_NOTIFICATION_MAX_ITEMS,
  TAROU_NOTIFICATION_RESUME_MS,
  TAROU_NOTIFICATION_WINDOW_WIDTH,
  type TarouNotificationItem,
  type TarouNotificationOverlaySnapshot,
} from '@shared/tarouNotification'
import type { AppLanguage, AppTheme } from '@shared/types'

interface ActiveNotificationEntry {
  item: TarouNotificationItem
  timer: NodeJS.Timeout | null
}

const ESTIMATED_CARD_HEIGHT = 136

export class TarouNotificationOverlay {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly getAnchorWindow: () => BrowserWindow | null
  private readonly onFocusProfile?: (profileId: string) => void

  private overlayWindow: BrowserWindow | null = null
  private ready = false
  private interactive = false
  private bossKeyHidden = false
  private disposed = false
  private theme: AppTheme = 'dark'
  private language: AppLanguage = 'zh'
  private hoveredId: string | null = null
  private lastBounds: Rectangle | null = null
  private entries: ActiveNotificationEntry[] = []

  constructor(options: {
    preloadDir: string
    rendererDir: string
    getAnchorWindow: () => BrowserWindow | null
    onFocusProfile?: (profileId: string) => void
    theme?: AppTheme
    language?: AppLanguage
  }) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.getAnchorWindow = options.getAnchorWindow
    this.onFocusProfile = options.onFocusProfile
    if (options.theme) this.theme = options.theme
    if (options.language) this.language = options.language
  }

  ownsWebContents(wc: WebContents): boolean {
    return Boolean(
      this.overlayWindow &&
        !this.overlayWindow.isDestroyed() &&
        this.overlayWindow.webContents === wc,
    )
  }

  setAppearance(appearance: { theme?: AppTheme; language?: AppLanguage }): void {
    let changed = false
    if (appearance.theme && appearance.theme !== this.theme) {
      this.theme = appearance.theme
      changed = true
    }
    if (appearance.language && appearance.language !== this.language) {
      this.language = appearance.language
      changed = true
    }
    if (changed && this.entries.length > 0) {
      this.pushSnapshot()
    }
  }

  setBossKeyHidden(hidden: boolean): void {
    this.bossKeyHidden = Boolean(hidden)
    if (this.bossKeyHidden) {
      this.clearAll()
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

  setHover(id: string | null): void {
    const nextHover = id || null
    if (this.hoveredId === nextHover) return
    const prevHover = this.hoveredId
    this.hoveredId = nextHover

    if (prevHover) {
      const prevEntry = this.entries.find((e) => e.item.id === prevHover)
      if (prevEntry && !prevEntry.timer) {
        this.scheduleDismiss(prevEntry, TAROU_NOTIFICATION_RESUME_MS)
      }
    }
    if (nextHover) {
      const nextEntry = this.entries.find((e) => e.item.id === nextHover)
      if (nextEntry && nextEntry.timer) {
        clearTimeout(nextEntry.timer)
        nextEntry.timer = null
      }
    }
  }

  getSnapshot(): TarouNotificationOverlaySnapshot {
    return {
      items: this.entries.map((entry) => ({ ...entry.item })),
      theme: this.theme,
      language: this.language,
    }
  }

  push(item: TarouNotificationItem): void {
    if (this.disposed || this.bossKeyHidden) return

    this.ensureWindow()

    const existingIdx = this.entries.findIndex((e) => e.item.id === item.id)
    if (existingIdx !== -1) {
      const existing = this.entries[existingIdx]
      if (existing.timer) {
        clearTimeout(existing.timer)
        existing.timer = null
      }
      existing.item = { ...item }
      if (this.hoveredId !== existing.item.id) {
        this.scheduleDismiss(existing, TAROU_NOTIFICATION_DURATION_MS)
      }
    } else {
      while (this.entries.length >= TAROU_NOTIFICATION_MAX_ITEMS) {
        const evicted = this.entries.shift()
        if (evicted?.timer) {
          clearTimeout(evicted.timer)
        }
      }
      const entry: ActiveNotificationEntry = {
        item: { ...item },
        timer: null,
      }
      this.entries.push(entry)
      this.scheduleDismiss(entry, TAROU_NOTIFICATION_DURATION_MS)
    }

    this.syncBoundsAndShow()
    this.pushSnapshot()
  }

  dismiss(id: string): void {
    const idx = this.entries.findIndex((e) => e.item.id === id)
    if (idx === -1) return
    const [removed] = this.entries.splice(idx, 1)
    if (removed.timer) {
      clearTimeout(removed.timer)
      removed.timer = null
    }
    if (this.hoveredId === id) {
      this.hoveredId = null
    }
    if (this.entries.length === 0) {
      this.hideImmediate()
    } else {
      this.syncBoundsAndShow()
      this.pushSnapshot()
    }
  }

  click(id: string): void {
    const entry = this.entries.find((e) => e.item.id === id)
    const profileId = entry?.item.profileId
    this.dismiss(id)
    if (profileId) {
      this.onFocusProfile?.(profileId)
    }
  }

  clearAll(): void {
    for (const entry of this.entries) {
      if (entry.timer) {
        clearTimeout(entry.timer)
        entry.timer = null
      }
    }
    this.entries = []
    this.hoveredId = null
    this.hideImmediate()
  }

  dispose(): void {
    this.disposed = true
    this.clearAll()
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
    }
    this.overlayWindow = null
    this.ready = false
    this.lastBounds = null
    this.interactive = false
  }

  private scheduleDismiss(entry: ActiveNotificationEntry, delayMs: number): void {
    if (entry.timer) {
      clearTimeout(entry.timer)
    }
    entry.timer = setTimeout(() => {
      entry.timer = null
      this.dismiss(entry.item.id)
    }, delayMs)
  }

  private ensureWindow(): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return
    }

    const overlay = new BrowserWindow({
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
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.preloadDir, 'tarouNotificationPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    overlay.setAlwaysOnTop(true, 'pop-up-menu')
    overlay.setIgnoreMouseEvents(true, { forward: true })
    overlay.setMenuBarVisibility(false)

    overlay.webContents.once('did-finish-load', () => {
      this.ready = true
      if (this.entries.length > 0) {
        this.pushSnapshot()
      }
    })

    overlay.on('closed', () => {
      this.overlayWindow = null
      this.ready = false
      this.lastBounds = null
      this.interactive = false
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const overlayUrl = new URL('tarouNotification.html', rendererUrl).toString()
      void overlay.loadURL(overlayUrl)
    } else {
      void overlay.loadFile(path.join(this.rendererDir, 'tarouNotification.html'))
    }

    this.overlayWindow = overlay
  }

  private resolveTargetWorkArea(): Rectangle {
    const anchor = this.getAnchorWindow()
    if (anchor && !anchor.isDestroyed()) {
      try {
        return screen.getDisplayMatching(anchor.getBounds()).workArea
      } catch {
        // Fallback to primary display
      }
    }
    return screen.getPrimaryDisplay().workArea
  }

  private syncBoundsAndShow(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed() || this.entries.length === 0) {
      return
    }

    const workArea = this.resolveTargetWorkArea()
    const width = Math.min(TAROU_NOTIFICATION_WINDOW_WIDTH, Math.max(240, workArea.width))
    const neededHeight = Math.min(
      Math.max(160, workArea.height - TAROU_NOTIFICATION_MARGIN_Y),
      this.entries.length * ESTIMATED_CARD_HEIGHT + TAROU_NOTIFICATION_MARGIN_Y * 2,
    )
    const x = Math.round(workArea.x + workArea.width - width - TAROU_NOTIFICATION_MARGIN_X + 12)
    const y = Math.round(workArea.y + workArea.height - neededHeight - TAROU_NOTIFICATION_MARGIN_Y + 12)
    const targetBounds: Rectangle = { x, y, width, height: Math.round(neededHeight) }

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

    if (!this.overlayWindow.isVisible()) {
      this.setInteractive(false)
      this.overlayWindow.showInactive()
    }
  }

  private hideImmediate(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return
    this.setInteractive(false)
    if (this.overlayWindow.isVisible()) {
      this.overlayWindow.hide()
    }
    this.pushSnapshot()
  }

  private pushSnapshot(): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed() || !this.ready) return
    if (this.overlayWindow.webContents.isDestroyed()) return
    this.overlayWindow.webContents.send(IPC_CHANNELS.TAROU_NOTIFICATION_SNAPSHOT, this.getSnapshot())
  }
}
