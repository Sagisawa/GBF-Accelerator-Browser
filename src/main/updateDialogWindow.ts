import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, screen, type BaseWindow, type WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  AppTheme,
  UpdateDialogAction,
  UpdateDialogActionPayload,
  UpdateDialogSnapshot,
} from '@shared/types'
import { applyWindowIconForTheme, resolveAppIconPath } from './appIcon'
import {
  captureWindowBossKeyVisibility,
  restoreWindowBossKeyVisibility,
} from './lifecycle'
import { applyOpacityToWindow } from './windowOpacityController'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

export type UpdateDialogPromptOutcome = 'update' | 'not-now' | 'skip' | 'handled'

export interface UpdateDialogWindowOptions {
  preloadDir: string
  rendererDir: string
  getSnapshot: () => UpdateDialogSnapshot
  getParentWindow: () => BaseWindow | null
  onAction: (
    action: UpdateDialogAction,
    payload?: UpdateDialogActionPayload,
  ) => Promise<{ ok: boolean; error?: string }>
}

const DIALOG_WIDTH = 468
const DIALOG_HEIGHT = 568
const SCREEN_MARGIN = 12

function themeBackgroundColor(theme: UpdateDialogSnapshot['theme']): string {
  return theme === 'dark' ? '#090e18' : '#eef2f7'
}

export class UpdateDialogWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly getSnapshot: () => UpdateDialogSnapshot
  private readonly getParentWindow: () => BaseWindow | null
  private readonly onAction: (
    action: UpdateDialogAction,
    payload?: UpdateDialogActionPayload,
  ) => Promise<{ ok: boolean; error?: string }>

  private win: BrowserWindow | null = null
  private loaded = false
  private disposed = false
  private windowOpacity = 1
  private bossKeyHidden = false
  private wasVisibleBeforeBossKey = false
  private wasMinimizedBeforeBossKey = false
  private lastAppliedTheme: UpdateDialogSnapshot['theme'] | null = null
  private pendingPrompt: {
    promise: Promise<UpdateDialogPromptOutcome>
    resolve: (outcome: UpdateDialogPromptOutcome) => void
  } | null = null

  constructor(options: UpdateDialogWindowOptions) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.getSnapshot = options.getSnapshot
    this.getParentWindow = options.getParentWindow
    this.onAction = options.onAction
  }

  open(): void {
    if (this.disposed) return
    const snapshot = this.getSnapshot()
    const existing = this.win && !this.win.isDestroyed() ? this.win : null
    if (existing) {
      this.pushSnapshot(snapshot)
      if (this.bossKeyHidden) {
        this.wasVisibleBeforeBossKey = true
        this.wasMinimizedBeforeBossKey = false
        return
      }
      if (existing.isMinimized()) existing.restore()
      if (this.loaded) {
        existing.show()
        existing.focus()
      }
      return
    }
    this.createAndLoadWindow(snapshot)
  }

  prompt(): Promise<UpdateDialogPromptOutcome> {
    if (this.disposed) {
      return Promise.resolve('not-now')
    }
    if (this.pendingPrompt) {
      this.open()
      return this.pendingPrompt.promise
    }
    let resolveFn!: (outcome: UpdateDialogPromptOutcome) => void
    const promise = new Promise<UpdateDialogPromptOutcome>((resolve) => {
      resolveFn = resolve
    })
    this.pendingPrompt = { promise, resolve: resolveFn }
    this.open()
    return promise
  }

  pushSnapshot(snapshot: UpdateDialogSnapshot): void {
    if (snapshot.state.phase !== 'available') {
      this.resolvePendingPrompt('handled')
    }
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (this.lastAppliedTheme !== snapshot.theme) {
      win.setBackgroundColor(themeBackgroundColor(snapshot.theme))
      applyWindowIconForTheme(win, snapshot.theme)
      this.lastAppliedTheme = snapshot.theme
    }
    if (this.loaded && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.UPDATE_DIALOG_SNAPSHOT, snapshot)
    }
  }

  owns(webContents: WebContents): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.webContents === webContents)
  }

  handleGetSnapshot(webContents: WebContents): UpdateDialogSnapshot | null {
    if (!this.owns(webContents)) return null
    return this.getSnapshot()
  }

  async handleAction(
    webContents: WebContents,
    action: UpdateDialogAction,
    payload?: UpdateDialogActionPayload,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!this.owns(webContents)) {
      return { ok: false, error: 'Unauthorized' }
    }
    if (action !== 'copy-asset-url') {
      this.resolvePendingPrompt('handled')
    }

    const beforeSnapshot = this.getSnapshot()
    const shouldClose =
      action === 'not-now' ||
      action === 'skip' ||
      action === 'close' ||
      (action === 'open-page' &&
        beforeSnapshot.state.phase === 'available' &&
        beforeSnapshot.state.installMode === 'none' &&
        !beforeSnapshot.state.canAutoInstall)

    const result = await this.onAction(action, payload)
    if (shouldClose) {
      this.close()
    }
    return result
  }

  close(): void {
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    const win = this.win
    if (!win || win.isDestroyed()) {
      this.win = null
      this.loaded = false
      return
    }
    this.win = null
    this.loaded = false
    this.lastAppliedTheme = null
    win.destroy()
  }

  hideForBossKey(): void {
    this.bossKeyHidden = true
    const win = this.win
    const { wasVisible, wasMinimized } = captureWindowBossKeyVisibility(win)
    this.wasMinimizedBeforeBossKey = wasMinimized
    this.wasVisibleBeforeBossKey =
      Boolean(win && !win.isDestroyed()) && (wasVisible || !this.loaded)
    if (win && !win.isDestroyed() && wasVisible) {
      win.hide()
    }
  }

  restoreFromBossKey(): void {
    this.bossKeyHidden = false
    const wasVisible = this.wasVisibleBeforeBossKey
    const wasMinimized = this.wasMinimizedBeforeBossKey
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    if (!this.loaded) return
    restoreWindowBossKeyVisibility(this.win, { wasVisible, wasMinimized })
  }

  syncOpacity(opacity: number): void {
    this.windowOpacity = opacity
    applyOpacityToWindow(this.win, opacity)
  }

  syncTheme(theme: AppTheme): void {
    const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light'
    const win = this.win
    if (!win || win.isDestroyed() || this.lastAppliedTheme === normalized) return
    win.setBackgroundColor(themeBackgroundColor(normalized))
    applyWindowIconForTheme(win, normalized)
    this.lastAppliedTheme = normalized
  }

  toManagedOverlayEntry(id = 'update-dialog'): ManagedOverlayEntry {
    return {
      id,
      policy: 'lazy',
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncTheme: (theme) => this.syncTheme(theme),
      hideForBossKey: () => this.hideForBossKey(),
      restoreFromBossKey: () => this.restoreFromBossKey(),
      dispose: () => this.dispose(),
    }
  }

  dispose(): void {
    this.disposed = true
    this.resolvePendingPrompt('handled')
    this.close()
  }

  private resolvePendingPrompt(outcome: UpdateDialogPromptOutcome): void {
    const pending = this.pendingPrompt
    if (!pending) return
    this.pendingPrompt = null
    pending.resolve(outcome)
  }

  private computeCenteredBounds(parent: BaseWindow | null): Electron.Rectangle {
    let anchorBounds: Electron.Rectangle | null = null
    if (parent && !parent.isDestroyed()) {
      try {
        anchorBounds = parent.getBounds()
      } catch {
        anchorBounds = null
      }
    }

    const display = anchorBounds
      ? screen.getDisplayMatching(anchorBounds)
      : screen.getPrimaryDisplay()
    const area = display.workArea

    const rawX = anchorBounds
      ? Math.round(anchorBounds.x + (anchorBounds.width - DIALOG_WIDTH) / 2)
      : Math.round(area.x + (area.width - DIALOG_WIDTH) / 2)
    const rawY = anchorBounds
      ? Math.round(anchorBounds.y + (anchorBounds.height - DIALOG_HEIGHT) / 2)
      : Math.round(area.y + (area.height - DIALOG_HEIGHT) / 2)

    const minX = area.x + SCREEN_MARGIN
    const maxX = Math.max(minX, area.x + area.width - DIALOG_WIDTH - SCREEN_MARGIN)
    const minY = area.y + SCREEN_MARGIN
    const maxY = Math.max(minY, area.y + area.height - DIALOG_HEIGHT - SCREEN_MARGIN)

    return {
      x: Math.max(minX, Math.min(maxX, rawX)),
      y: Math.max(minY, Math.min(maxY, rawY)),
      width: DIALOG_WIDTH,
      height: DIALOG_HEIGHT,
    }
  }

  private createAndLoadWindow(snapshot: UpdateDialogSnapshot): void {
    const rawParent = this.getParentWindow()
    const parent = rawParent && !rawParent.isDestroyed() ? rawParent : undefined
    const bounds = this.computeCenteredBounds(parent ?? null)

    this.loaded = false
    this.lastAppliedTheme = snapshot.theme
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      parent,
      modal: false,
      frame: false,
      transparent: false,
      resizable: false,
      minimizable: true,
      maximizable: false,
      fullscreenable: false,
      show: false,
      backgroundColor: themeBackgroundColor(snapshot.theme),
      icon: resolveAppIconPath(snapshot.theme),
      webPreferences: {
        preload: path.join(this.preloadDir, 'updateDialogPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    win.setMenuBarVisibility(false)
    if (this.windowOpacity < 1) {
      applyOpacityToWindow(win, this.windowOpacity)
    }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    const baseUrl = process.env.ELECTRON_RENDERER_URL
    const allowedPrefix = baseUrl
      ? new URL('updateDialog.html', baseUrl).toString()
      : pathToFileURL(path.join(this.rendererDir, 'updateDialog.html')).toString()

    win.webContents.on('will-navigate', (event, targetUrl) => {
      if (!targetUrl.startsWith(allowedPrefix)) {
        event.preventDefault()
      }
    })

    let shown = false
    const revealWindow = () => {
      if (shown || this.disposed || this.win !== win || win.isDestroyed()) return
      shown = true
      this.loaded = true
      win.webContents.send(IPC_CHANNELS.UPDATE_DIALOG_SNAPSHOT, this.getSnapshot())
      if (this.bossKeyHidden) {
        this.wasVisibleBeforeBossKey = true
        this.wasMinimizedBeforeBossKey = false
        return
      }
      win.show()
      win.focus()
    }

    win.once('ready-to-show', revealWindow)
    win.webContents.once('did-finish-load', revealWindow)

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null
        this.loaded = false
      }
      if (this.pendingPrompt) {
        const outcome: UpdateDialogPromptOutcome =
          this.getSnapshot().state.phase === 'available' ? 'not-now' : 'handled'
        this.resolvePendingPrompt(outcome)
      }
    })

    this.win = win
    if (baseUrl) {
      const url = new URL('updateDialog.html', baseUrl)
      void win.loadURL(url.toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'updateDialog.html'))
    }
  }
}
