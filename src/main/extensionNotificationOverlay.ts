import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  EXTENSION_NOTIFICATION_DURATION_MS,
  EXTENSION_NOTIFICATION_ESTIMATED_CARD_HEIGHT,
  EXTENSION_NOTIFICATION_MARGIN_X,
  EXTENSION_NOTIFICATION_MARGIN_Y,
  EXTENSION_NOTIFICATION_RESUME_MS,
  EXTENSION_NOTIFICATION_WINDOW_WIDTH,
  resolveExtensionNotificationMaxItems,
  type ExtensionNotificationItem,
  type ExtensionNotificationOverlaySnapshot,
} from '@shared/extensionNotification'
import type { AppLanguage, AppTheme } from '@shared/types'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

interface ActiveNotificationEntry {
  item: ExtensionNotificationItem
  timer: NodeJS.Timeout | null
}

const EXTENSION_NOTIFICATION_IDLE_DESTROY_MS = 60_000

export class ExtensionNotificationOverlay {
  private readonly getAnchorWindow: () => BaseWindow | null
  private readonly onFocusProfile?: (profileId: string) => void
  private readonly host: TransparentOverlayWindow

  private bossKeyHidden = false
  private disposed = false
  private theme: AppTheme = 'light'
  private language: AppLanguage = 'zh'
  private hoveredId: string | null = null
  private entries: ActiveNotificationEntry[] = []

  constructor(options: {
    preloadDir: string
    rendererDir: string
    getAnchorWindow: () => BaseWindow | null
    onFocusProfile?: (profileId: string) => void
    theme?: AppTheme
    language?: AppLanguage
  }) {
    this.getAnchorWindow = options.getAnchorWindow
    this.onFocusProfile = options.onFocusProfile
    if (options.theme) this.theme = options.theme
    if (options.language) this.language = options.language
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'extensionNotificationPreload.js',
      htmlFile: 'extensionNotification.html',
      forwardMouseEvents: true,
      alwaysOnTop: true,
      alwaysOnTopLevel: 'pop-up-menu',
      visibleOnAllWorkspaces: true,
      idleDestroyMs: EXTENSION_NOTIFICATION_IDLE_DESTROY_MS,
      onReady: () => {
        if (this.entries.length > 0) {
          this.pushSnapshot()
        }
      },
      onClosed: () => {
        this.resetEntries()
      },
    })
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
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

  toManagedOverlayEntry(id = 'extension-notification-overlay'): ManagedOverlayEntry {
    return {
      id,
      policy: 'idle-recycle',
      syncTheme: (theme) => this.setAppearance({ theme }),
      syncLanguage: (language) => this.setAppearance({ language }),
      hideForBossKey: () => this.setBossKeyHidden(true),
      restoreFromBossKey: () => this.setBossKeyHidden(false),
      dispose: () => this.dispose(),
    }
  }

  setInteractive(interactive: boolean): void {
    this.host.setInteractive(interactive)
  }

  setHover(id: string | null): void {
    const nextHover = id || null
    if (this.hoveredId === nextHover) return
    const prevHover = this.hoveredId
    this.hoveredId = nextHover

    if (prevHover) {
      const prevEntry = this.entries.find((e) => e.item.id === prevHover)
      if (prevEntry && !prevEntry.timer) {
        this.scheduleDismiss(prevEntry, EXTENSION_NOTIFICATION_RESUME_MS)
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

  getSnapshot(): ExtensionNotificationOverlaySnapshot {
    return {
      items: this.entries.map((entry) => ({ ...entry.item })),
      theme: this.theme,
      language: this.language,
    }
  }

  push(item: ExtensionNotificationItem): void {
    if (this.disposed || this.bossKeyHidden) return

    this.host.init()

    const workArea = this.resolveTargetWorkArea()
    const maxItems = resolveExtensionNotificationMaxItems(workArea.height)

    const existingIdx = this.entries.findIndex((e) => e.item.id === item.id)
    if (existingIdx !== -1) {
      const existing = this.entries[existingIdx]
      if (existing.timer) {
        clearTimeout(existing.timer)
        existing.timer = null
      }
      existing.item = { ...item }
      if (this.hoveredId !== existing.item.id) {
        this.scheduleDismiss(existing, EXTENSION_NOTIFICATION_DURATION_MS)
      }
      this.evictOldestBeyond(maxItems, existing)
    } else {
      this.evictOldestBeyond(maxItems - 1)
      const entry: ActiveNotificationEntry = {
        item: { ...item },
        timer: null,
      }
      this.entries.push(entry)
      this.scheduleDismiss(entry, EXTENSION_NOTIFICATION_DURATION_MS)
    }

    this.syncBoundsAndShow(workArea)
    this.pushSnapshot()
  }

  private evictOldestBeyond(limit: number, preserve?: ActiveNotificationEntry): void {
    const safeLimit = Math.max(0, limit)
    while (this.entries.length > safeLimit) {
      const idx = preserve ? this.entries.findIndex((e) => e !== preserve) : 0
      if (idx === -1) break
      const [evicted] = this.entries.splice(idx, 1)
      if (evicted?.timer) {
        clearTimeout(evicted.timer)
      }
      if (evicted && this.hoveredId === evicted.item.id) {
        this.hoveredId = null
      }
    }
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
      if (!this.disposed) {
        this.pushSnapshot()
      }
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

  private resetEntries(): void {
    for (const entry of this.entries) {
      if (entry.timer) {
        clearTimeout(entry.timer)
        entry.timer = null
      }
    }
    this.entries = []
    this.hoveredId = null
  }

  clearAll(): void {
    const hadEntries = this.entries.length > 0
    this.resetEntries()
    this.hideImmediate()
    if (hadEntries && !this.disposed) {
      this.pushSnapshot()
    }
  }

  dispose(): void {
    this.disposed = true
    this.clearAll()
    this.host.dispose()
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

  private syncBoundsAndShow(workArea: Rectangle = this.resolveTargetWorkArea()): void {
    if (!this.host.isAlive() || this.entries.length === 0) {
      return
    }

    const width = Math.min(EXTENSION_NOTIFICATION_WINDOW_WIDTH, Math.max(240, workArea.width))
    const neededHeight = Math.min(
      Math.max(160, workArea.height - EXTENSION_NOTIFICATION_MARGIN_Y),
      this.entries.length * EXTENSION_NOTIFICATION_ESTIMATED_CARD_HEIGHT +
        EXTENSION_NOTIFICATION_MARGIN_Y * 2,
    )
    const x = Math.round(workArea.x + workArea.width - width - EXTENSION_NOTIFICATION_MARGIN_X + 12)
    const y = Math.round(workArea.y + workArea.height - neededHeight - EXTENSION_NOTIFICATION_MARGIN_Y + 12)
    const targetBounds: Rectangle = { x, y, width, height: Math.round(neededHeight) }

    this.host.setBoundsIfChanged(targetBounds)

    if (!this.host.isVisible()) {
      this.setInteractive(false)
      this.host.showInactive()
    }
  }

  private hideImmediate(): void {
    if (!this.host.isAlive()) return
    this.setInteractive(false)
    this.host.hide()
  }

  private pushSnapshot(): void {
    if (!this.host.isReady()) return
    this.host.send(IPC_CHANNELS.EXTENSION_NOTIFICATION_SNAPSHOT, this.getSnapshot())
  }
}
