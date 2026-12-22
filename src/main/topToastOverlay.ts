import type { BaseWindow, Rectangle } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppLanguage, AppTheme, TopToastOverlayState } from '@shared/types'
import { TransparentOverlayWindow } from './transparentOverlayWindow'

export const TOP_TOAST_DURATION_MS = 3500
export const TOP_TOAST_STRIP_HEIGHT = 96

export function resolveTopToastStripBounds(anchorBounds: Rectangle | null): Rectangle | null {
  if (!anchorBounds || anchorBounds.width <= 0 || anchorBounds.height <= 0) {
    return null
  }
  return {
    x: Math.round(anchorBounds.x),
    y: Math.round(anchorBounds.y),
    width: Math.max(1, Math.round(anchorBounds.width)),
    height: Math.min(TOP_TOAST_STRIP_HEIGHT, Math.max(44, Math.round(anchorBounds.height))),
  }
}

export class TopToastOverlay {
  private readonly host: TransparentOverlayWindow
  private readonly durationMs: number
  private parentWindow: BaseWindow | null = null
  private theme: AppTheme
  private language: AppLanguage
  private hideTimer: NodeJS.Timeout | null = null
  private activeToast: { title: string; message: string } | null = null
  private pendingState: TopToastOverlayState | null = null

  constructor(options: {
    preloadDir: string
    rendererDir: string
    theme?: AppTheme
    language?: AppLanguage
    durationMs?: number
  }) {
    this.theme = options.theme ?? 'light'
    this.language = options.language ?? 'zh'
    this.durationMs = options.durationMs ?? TOP_TOAST_DURATION_MS
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'topToastOverlayPreload.js',
      htmlFile: 'topToastOverlay.html',
      forwardMouseEvents: false,
      onReady: () => {
        if (this.pendingState) {
          const state = this.pendingState
          this.pendingState = null
          this.sendState(state)
        }
      },
      onClosed: () => {
        this.clearHideTimer()
        this.activeToast = null
        this.pendingState = null
      },
    })
  }

  init(parent: BaseWindow): void {
    this.parentWindow = parent
  }

  syncOpacity(opacity: number): void {
    this.host.syncOpacity(opacity)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  /** @returns true when the toast was actually rendered, so callers can retry a dropped notice. */
  show(toast: { title: string; message: string }, anchorBounds: Rectangle | null): boolean {
    const stripBounds = resolveTopToastStripBounds(anchorBounds)
    if (!stripBounds) return false

    if (!this.host.isAlive()) {
      if (!this.parentWindow || this.parentWindow.isDestroyed()) return false
      this.host.init(this.parentWindow)
      if (typeof this.parentWindow.isAlwaysOnTop === 'function' && this.parentWindow.isAlwaysOnTop()) {
        this.host.syncAlwaysOnTop(true)
      }
    }

    this.activeToast = { title: toast.title, message: toast.message }
    this.clearHideTimer()
    this.host.setBoundsIfChanged(stripBounds)
    this.host.showInactive()
    this.sendState({
      visible: true,
      title: toast.title,
      message: toast.message,
      theme: this.theme,
      language: this.language,
    })

    this.hideTimer = setTimeout(() => {
      this.hideTimer = null
      this.hideImmediate()
    }, this.durationMs)
    return true
  }

  syncBounds(anchorBounds: Rectangle | null): void {
    if (!this.host.isAlive() || !this.activeToast) return
    const stripBounds = resolveTopToastStripBounds(anchorBounds)
    if (!stripBounds) {
      this.hideImmediate()
      return
    }
    this.host.setBoundsIfChanged(stripBounds)
    if (!this.host.isVisible()) {
      this.host.showInactive()
    }
  }

  setTheme(theme: AppTheme): void {
    const next: AppTheme = theme === 'dark' ? 'dark' : 'light'
    if (this.theme === next) return
    this.theme = next
    if (this.activeToast && this.host.isAlive()) {
      this.sendState({
        visible: true,
        title: this.activeToast.title,
        message: this.activeToast.message,
        theme: this.theme,
        language: this.language,
      })
    }
  }

  setLanguage(language: AppLanguage): void {
    const next: AppLanguage = language === 'en' || language === 'ja' ? language : 'zh'
    if (this.language === next) return
    this.language = next
    if (this.activeToast && this.host.isAlive()) {
      this.sendState({
        visible: true,
        title: this.activeToast.title,
        message: this.activeToast.message,
        theme: this.theme,
        language: this.language,
      })
    }
  }

  hideImmediate(): void {
    this.clearHideTimer()
    this.activeToast = null
    this.pendingState = null
    if (!this.host.isAlive()) return
    this.sendState({
      visible: false,
      title: '',
      message: '',
      theme: this.theme,
      language: this.language,
    })
    this.host.hide()
  }

  dispose(): void {
    this.clearHideTimer()
    this.activeToast = null
    this.pendingState = null
    this.parentWindow = null
    this.host.dispose()
  }

  private clearHideTimer(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
  }

  private sendState(state: TopToastOverlayState): void {
    if (!this.host.isAlive()) return
    if (!this.host.isReady()) {
      this.pendingState = state
      return
    }
    this.host.send(IPC_CHANNELS.TOP_TOAST_STATE, state)
  }
}
