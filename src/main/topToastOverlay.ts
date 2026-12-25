import type { BaseWindow, Rectangle, WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  AppLanguage,
  AppTheme,
  TopToastActionPayload,
  TopToastOverlayState,
} from '@shared/types'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

export const TOP_TOAST_DURATION_MS = 3500
export const TOP_TOAST_HOVER_RESUME_MS = 1800
export const TOP_TOAST_STRIP_HEIGHT = 96
const TOP_TOAST_IDLE_DESTROY_MS = 60_000

export interface TopToastActionOption {
  id: string
  label: string
  onClick: () => void
}

export interface TopToastShowOptions {
  /** Optional logical id used to refresh or dismiss a specific toast without affecting others. */
  id?: string
  /** Optional auto-hide duration override in ms. */
  durationMs?: number
  /** Optional temporary minimum OS opacity floor (0.05..1.00) while this toast is displayed. */
  minOpacity?: number
  /** Optional clickable action button rendered inside the toast pill. */
  action?: TopToastActionOption
}

export function dispatchToolbarToast(params: {
  platform: NodeJS.Platform
  payload: { title: string; message: string }
  options?: TopToastShowOptions
  topToastOverlay: Pick<TopToastOverlay, 'show' | 'hideImmediate'> | null
  getAnchorBounds: () => Rectangle | null
  sendDomToast: (payload: { title: string; message: string } | null) => void
}): boolean {
  const hasMinOpacity =
    typeof params.options?.minOpacity === 'number' && Number.isFinite(params.options.minOpacity)
  const hasAction = Boolean(params.options?.action?.id && params.options?.action?.label)
  const useOverlay = params.platform !== 'darwin' || hasMinOpacity || hasAction
  if (useOverlay && params.topToastOverlay) {
    const shown = params.topToastOverlay.show(
      params.payload,
      params.getAnchorBounds(),
      params.options,
    )
    if (shown && params.platform === 'darwin') {
      // Clear any active macOS shell DOM toast so it never peeks behind the opaque overlay.
      params.sendDomToast(null)
    }
    return shown
  }
  params.topToastOverlay?.hideImmediate()
  params.sendDomToast(params.payload)
  return true
}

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
  private activeToast: {
    id?: string
    title: string
    message: string
    action?: TopToastActionOption
  } | null = null
  private pendingState: TopToastOverlayState | null = null
  private hovered = false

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
      idleDestroyMs: TOP_TOAST_IDLE_DESTROY_MS,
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
        this.hovered = false
        this.host.setForwardMouseEvents(false)
      },
    })
  }

  init(parent: BaseWindow): void {
    this.parentWindow = parent
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
  }

  setInteractive(interactive: boolean): void {
    const allow = Boolean(interactive) && Boolean(this.activeToast?.action)
    this.host.setInteractive(allow)
  }

  setHover(hovered: boolean): void {
    const next = Boolean(hovered) && Boolean(this.activeToast?.action)
    if (this.hovered === next) return
    this.hovered = next
    if (next) {
      this.clearHideTimer()
      return
    }
    if (this.activeToast) {
      this.scheduleHide(TOP_TOAST_HOVER_RESUME_MS)
    }
  }

  handleAction(actionId: string): boolean {
    if (!actionId || !this.activeToast?.action || this.activeToast.action.id !== actionId) {
      return false
    }
    const onClick = this.activeToast.action.onClick
    this.hideImmediate()
    onClick()
    return true
  }

  syncOpacity(opacity: number): void {
    this.host.syncOpacity(opacity)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  toManagedOverlayEntry(id = 'top-toast-overlay'): ManagedOverlayEntry {
    return {
      id,
      policy: 'idle-recycle',
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      syncTheme: (theme) => this.setTheme(theme),
      syncLanguage: (language) => this.setLanguage(language),
      hideForBossKey: () => this.hideImmediate(),
      dispose: () => this.dispose(),
    }
  }

  /** @returns true when the toast was actually rendered, so callers can retry a dropped notice. */
  show(
    toast: { title: string; message: string },
    anchorBounds: Rectangle | null,
    options?: TopToastShowOptions,
  ): boolean {
    const stripBounds = resolveTopToastStripBounds(anchorBounds)
    if (!stripBounds) return false

    const minOpacity =
      typeof options?.minOpacity === 'number' && Number.isFinite(options.minOpacity)
        ? options.minOpacity
        : null
    const durationMs =
      typeof options?.durationMs === 'number' &&
      Number.isFinite(options.durationMs) &&
      options.durationMs > 0
        ? options.durationMs
        : this.durationMs
    const toastId = options?.id
    const action =
      options?.action && options.action.id && options.action.label ? options.action : undefined

    if (!this.host.isAlive()) {
      if (!this.parentWindow || this.parentWindow.isDestroyed()) {
        return false
      }
      this.host.setForwardMouseEvents(Boolean(action))
      this.host.setOpacityFloor(minOpacity)
      this.host.init(this.parentWindow)
      if (typeof this.parentWindow.isAlwaysOnTop === 'function' && this.parentWindow.isAlwaysOnTop()) {
        this.host.syncAlwaysOnTop(true)
      }
    } else {
      this.host.setForwardMouseEvents(Boolean(action))
      this.host.setOpacityFloor(minOpacity)
    }

    const isSameActiveToast =
      this.activeToast !== null &&
      Boolean(toastId) &&
      this.activeToast.id === toastId &&
      this.activeToast.title === toast.title &&
      this.activeToast.message === toast.message &&
      this.activeToast.action?.id === action?.id &&
      this.activeToast.action?.label === action?.label

    this.activeToast = { id: toastId, title: toast.title, message: toast.message, action }
    if (!action || !isSameActiveToast) {
      this.hovered = false
      if (action && !isSameActiveToast) {
        this.host.setInteractive(false)
      }
    }
    this.clearHideTimer()
    this.host.setBoundsIfChanged(stripBounds)
    this.host.showInactive()
    if (!isSameActiveToast) {
      this.sendState(this.buildVisibleState(this.activeToast))
    }

    if (!this.hovered) {
      this.scheduleHide(durationMs)
    }
    return true
  }

  isActiveId(id: string): boolean {
    return Boolean(this.activeToast && this.activeToast.id === id)
  }

  hideById(id: string): boolean {
    if (!this.isActiveId(id)) return false
    this.hideImmediate()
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
      this.sendState(this.buildVisibleState(this.activeToast))
    }
  }

  setLanguage(language: AppLanguage): void {
    const next: AppLanguage = language === 'en' || language === 'ja' ? language : 'zh'
    if (this.language === next) return
    this.language = next
    if (this.activeToast && this.host.isAlive()) {
      this.sendState(this.buildVisibleState(this.activeToast))
    }
  }

  hideImmediate(): void {
    this.clearHideTimer()
    this.activeToast = null
    this.pendingState = null
    this.hovered = false
    this.host.setForwardMouseEvents(false)
    if (!this.host.isAlive()) {
      this.host.setOpacityFloor(null)
      return
    }
    this.sendState({
      visible: false,
      title: '',
      message: '',
      theme: this.theme,
      language: this.language,
    })
    this.host.hide()
    this.host.setOpacityFloor(null)
  }

  dispose(): void {
    this.clearHideTimer()
    this.activeToast = null
    this.pendingState = null
    this.hovered = false
    this.parentWindow = null
    this.host.dispose()
  }

  private scheduleHide(delayMs: number): void {
    this.clearHideTimer()
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null
      this.hideImmediate()
    }, delayMs)
  }

  private clearHideTimer(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
  }

  private buildVisibleState(toast: {
    title: string
    message: string
    action?: TopToastActionOption
  }): TopToastOverlayState {
    const actionPayload: TopToastActionPayload | null = toast.action
      ? { id: toast.action.id, label: toast.action.label }
      : null
    return {
      visible: true,
      title: toast.title,
      message: toast.message,
      theme: this.theme,
      language: this.language,
      ...(actionPayload ? { action: actionPayload } : {}),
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
