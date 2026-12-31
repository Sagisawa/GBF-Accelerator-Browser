import type { BaseWindow, Rectangle, WebContents } from 'electron'
import type { AppLanguage, AppTheme } from '@shared/types'
import { resolvePopupToastAnchorBounds } from '../mobageGoogleLoginHint'
import type { TopToastOverlay, TopToastShowOptions } from '../topToastOverlay'
import type { ManagedOverlayEntry } from './overlayLifecyclePool'

export const MAX_POPUP_TOAST_SESSIONS = 16

interface PopupToastSession {
  win: BaseWindow
  overlay: TopToastOverlay
  dispose: () => void
}

export interface PopupToastOverlayPoolOptions {
  createOverlay: () => TopToastOverlay
  getTheme: () => AppTheme
  getLanguage: () => AppLanguage
  getOpacity: () => number
  getAlwaysOnTop?: () => boolean
  maxSessions?: number
}

/**
 * Manages transient `TopToastOverlay` instances attached to native-titlebar auxiliary
 * popup windows (`childWin`), along with one-shot `show` retries for popups that fire
 * navigation before becoming visible.
 *
 * Implements `ManagedOverlayEntry` so theme, language, opacity, always-on-top, display
 * metrics, Boss Key hiding, and shutdown teardown are driven centrally by
 * `WindowOverlayCoordinator` rather than duplicated across `ProfileRuntime`.
 */
export class PopupToastOverlayPool {
  private readonly createOverlay: () => TopToastOverlay
  private readonly getTheme: () => AppTheme
  private readonly getLanguage: () => AppLanguage
  private readonly getOpacity: () => number
  private readonly getAlwaysOnTop?: () => boolean
  private readonly maxSessions: number
  private readonly sessions = new Map<BaseWindow, PopupToastSession>()
  private readonly pendingShowRetries = new Map<BaseWindow, () => void>()
  private disposed = false

  constructor(options: PopupToastOverlayPoolOptions) {
    this.createOverlay = options.createOverlay
    this.getTheme = options.getTheme
    this.getLanguage = options.getLanguage
    this.getOpacity = options.getOpacity
    this.getAlwaysOnTop = options.getAlwaysOnTop
    this.maxSessions = Math.max(1, options.maxSessions ?? MAX_POPUP_TOAST_SESSIONS)
  }

  /**
   * Shows a toast strip anchored below a native-titlebar popup window's title bar.
   * Reuses an existing session for `win` or allocates one (evicting the oldest past
   * `maxSessions`). Accepts optional pre-resolved `anchorBounds` to avoid double queries.
   */
  showOnPopup(
    win: BaseWindow,
    content: { title: string; message: string },
    options?: TopToastShowOptions,
    anchorBounds?: Rectangle | null,
  ): boolean {
    if (this.disposed) return false
    const resolvedBounds =
      anchorBounds !== undefined ? anchorBounds : resolvePopupToastAnchorBounds(win)
    if (!resolvedBounds) return false
    const session = this.ensureSession(win)
    return session.overlay.show(content, resolvedBounds, options)
  }

  /**
   * Defers a callback until a newly opened popup emits `show` (once per window).
   * Cleans up automatically on `show`, `closed`, `hideForBossKey`, or `dispose`.
   */
  deferUntilShown(win: BaseWindow, onShown: () => void): void {
    if (this.disposed || this.pendingShowRetries.has(win)) return

    const cancelRetry = (): void => {
      if (!this.pendingShowRetries.has(win)) return
      this.pendingShowRetries.delete(win)
      if (typeof win.removeListener === 'function') {
        win.removeListener('show', handleShow)
        win.removeListener('closed', handleClosed)
      }
    }
    const handleShow = (): void => {
      cancelRetry()
      if (this.disposed) return
      onShown()
    }
    const handleClosed = (): void => {
      cancelRetry()
    }

    this.pendingShowRetries.set(win, cancelRetry)
    win.on('show', handleShow)
    win.on('closed', handleClosed)
  }

  resolveOverlayForSender(wc: WebContents): TopToastOverlay | null {
    if (!wc) return null
    for (const session of this.sessions.values()) {
      if (session.overlay.ownsWebContents?.(wc)) return session.overlay
    }
    return null
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.resolveOverlayForSender(wc) !== null
  }

  syncTheme(theme: AppTheme): void {
    for (const session of this.sessions.values()) {
      session.overlay.setTheme?.(theme)
    }
  }

  syncLanguage(language: AppLanguage): void {
    for (const session of this.sessions.values()) {
      session.overlay.setLanguage?.(language)
    }
  }

  syncOpacity(opacity: number): void {
    for (const session of this.sessions.values()) {
      session.overlay.syncOpacity?.(opacity)
    }
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    for (const session of this.sessions.values()) {
      session.overlay.syncAlwaysOnTop?.(alwaysOnTop)
    }
  }

  syncDisplayMetrics(): void {
    for (const session of this.sessions.values()) {
      session.overlay.syncBounds(resolvePopupToastAnchorBounds(session.win))
    }
  }

  hideForBossKey(): void {
    this.cancelPendingShowRetries()
    for (const session of this.sessions.values()) {
      session.overlay.hideImmediate?.()
    }
  }

  dispose(): void {
    this.disposed = true
    this.cancelPendingShowRetries()
    for (const session of Array.from(this.sessions.values())) {
      session.dispose()
    }
    this.sessions.clear()
  }

  toManagedOverlayEntry(id = 'popup-toast-overlays'): ManagedOverlayEntry {
    return {
      id,
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      syncTheme: (theme) => this.syncTheme(theme),
      syncLanguage: (language) => this.syncLanguage(language),
      syncDisplayMetrics: () => this.syncDisplayMetrics(),
      hideForBossKey: () => this.hideForBossKey(),
      dispose: () => this.dispose(),
    }
  }

  private cancelPendingShowRetries(): void {
    for (const cancel of Array.from(this.pendingShowRetries.values())) {
      cancel()
    }
    this.pendingShowRetries.clear()
  }

  private ensureSession(win: BaseWindow): PopupToastSession {
    const theme = this.getTheme()
    const language = this.getLanguage()
    const opacity = this.getOpacity()
    const alwaysOnTop = this.getAlwaysOnTop?.()

    const existing = this.sessions.get(win)
    if (existing) {
      existing.overlay.setTheme?.(theme)
      existing.overlay.setLanguage?.(language)
      existing.overlay.syncOpacity?.(opacity)
      if (typeof alwaysOnTop === 'boolean') {
        existing.overlay.syncAlwaysOnTop?.(alwaysOnTop)
      }
      return existing
    }

    while (this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value
      const oldest = oldestKey !== undefined ? this.sessions.get(oldestKey) : undefined
      if (!oldest) break
      oldest.dispose()
    }

    const overlay = this.createOverlay()
    overlay.init(win)
    overlay.setTheme?.(theme)
    overlay.setLanguage?.(language)
    overlay.syncOpacity?.(opacity)
    if (typeof alwaysOnTop === 'boolean') {
      overlay.syncAlwaysOnTop?.(alwaysOnTop)
    }

    let sessionDisposed = false
    const syncBounds = (): void => {
      if (sessionDisposed) return
      overlay.syncBounds(resolvePopupToastAnchorBounds(win))
    }
    const hideOverlay = (): void => {
      if (sessionDisposed) return
      overlay.hideImmediate()
    }
    const onClosed = (): void => session.dispose()

    const session: PopupToastSession = {
      win,
      overlay,
      dispose: () => {
        if (sessionDisposed) return
        sessionDisposed = true
        if (this.sessions.get(win) === session) {
          this.sessions.delete(win)
        }
        if (typeof win.removeListener === 'function') {
          win.removeListener('move', syncBounds)
          win.removeListener('resize', syncBounds)
          win.removeListener('minimize', hideOverlay)
          win.removeListener('hide', hideOverlay)
          win.removeListener('closed', onClosed)
        }
        overlay.dispose()
      },
    }

    win.on('move', syncBounds)
    win.on('resize', syncBounds)
    win.on('minimize', hideOverlay)
    win.on('hide', hideOverlay)
    win.on('closed', onClosed)

    this.sessions.set(win, session)
    return session
  }
}
