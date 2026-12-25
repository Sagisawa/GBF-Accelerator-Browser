import type { BaseWindow, Rectangle, WebContents } from 'electron'
import {
  computeBookmarkEffectiveScale,
  computeBookmarkOverlayStripWidth,
  type BookmarkOverlayState,
  type BookmarkState,
} from '@shared/bookmarks'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppLanguage } from '@shared/types'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

const DEFAULT_TOP_SAFE_INSET_PX = 34
export const DEFAULT_BOOKMARK_OVERLAY_IDLE_DESTROY_MS = 120_000

export class BookmarkOverlay {
  private readonly topSafeInsetPx: number
  private readonly host: TransparentOverlayWindow
  private parentWindow: BaseWindow | null = null
  private lastSerializedState = ''
  private lastGameScale = 1
  private lastLanguage: AppLanguage = 'zh'
  private pendingState: BookmarkOverlayState | null = null
  private lastRawState: BookmarkState | null = null
  private lastLayoutParams: {
    visible: boolean
    clipBounds: Rectangle | null
    state: BookmarkState
    gameScale?: number
    language?: AppLanguage
  } | null = null
  private onInteractiveBlurOrHide?: () => void

  constructor(options: {
    preloadDir: string
    rendererDir: string
    topSafeInsetPx?: number
    onInteractiveReset?: () => void
    /** Idle timeout (ms) after hide before recycling the hidden overlay window; 0 disables. */
    idleDestroyMs?: number
  }) {
    this.topSafeInsetPx =
      typeof options.topSafeInsetPx === 'number' && Number.isFinite(options.topSafeInsetPx)
        ? Math.max(0, Math.round(options.topSafeInsetPx))
        : DEFAULT_TOP_SAFE_INSET_PX
    this.onInteractiveBlurOrHide = options.onInteractiveReset
    const idleDestroyMs =
      options.idleDestroyMs === undefined
        ? DEFAULT_BOOKMARK_OVERLAY_IDLE_DESTROY_MS
        : options.idleDestroyMs
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'bookmarkOverlayPreload.js',
      htmlFile: 'bookmarkOverlay.html',
      forwardMouseEvents: true,
      idleDestroyMs: idleDestroyMs > 0 ? idleDestroyMs : undefined,
      winClickThroughCursorMode: { kind: 'ipc', channel: IPC_CHANNELS.BOOKMARK_OVERLAY_CURSOR },
      onReady: () => {
        if (this.pendingState) {
          const next = this.pendingState
          this.pendingState = null
          this.sendState(next, true)
        } else if (this.lastLayoutParams?.visible) {
          this.syncLayout(this.lastLayoutParams)
        }
      },
      onClosed: () => {
        this.lastSerializedState = ''
        this.pendingState = null
      },
    })
  }

  /** Records the host window only; the BrowserWindow is created on first real show. */
  init(parent: BaseWindow): void {
    this.parentWindow = parent
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
  }

  syncOpacity(opacity: number): void {
    this.host.syncOpacity(opacity)
  }

  releaseIfHidden(): boolean {
    if (this.host.isVisible()) return false
    return this.host.recycleIfHidden()
  }

  toManagedOverlayEntry(id = 'bookmark-overlay'): ManagedOverlayEntry {
    return {
      id,
      policy: 'idle-recycle',
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      hideForBossKey: () => this.hideImmediate(),
      dispose: () => this.dispose(),
    }
  }

  setInteractive(interactive: boolean): void {
    this.host.setInteractive(interactive)
  }

  syncLayout(params: {
    visible: boolean
    clipBounds: Rectangle | null
    state: BookmarkState
    gameScale?: number
    language?: AppLanguage
  }): void {
    const cachedState =
      params.state === this.lastRawState && this.lastLayoutParams
        ? this.lastLayoutParams.state
        : {
            ...params.state,
            config: { ...params.state.config },
            list: params.state.list.map((item) => ({ ...item })),
          }
    this.lastRawState = params.state
    this.lastLayoutParams = {
      visible: params.visible,
      clipBounds: params.clipBounds ? { ...params.clipBounds } : null,
      state: cachedState,
      gameScale: params.gameScale,
      language: params.language,
    }
    const { visible, clipBounds, state } = params
    const gameScale =
      typeof params.gameScale === 'number' &&
      Number.isFinite(params.gameScale) &&
      params.gameScale > 0
        ? params.gameScale
        : 1
    // Bookkeeping must run even while the overlay is not materialised, so the first lazy
    // show already uses the current scale / language instead of the constructor defaults.
    this.lastGameScale = gameScale
    if (params.language) {
      this.lastLanguage = params.language
    }

    if (
      !visible ||
      !state.config.enabled ||
      !clipBounds ||
      clipBounds.width <= 0 ||
      clipBounds.height <= this.topSafeInsetPx + 10
    ) {
      this.hideImmediate()
      return
    }

    if (!this.ensureHostInitialized()) return

    const effectiveScale = computeBookmarkEffectiveScale(state.config, gameScale)
    const width = computeBookmarkOverlayStripWidth(
      state.config.size,
      effectiveScale,
      clipBounds.width,
      state.config.customWidth,
    )
    const height = Math.max(1, clipBounds.height - this.topSafeInsetPx)
    const x =
      state.config.position === 'right'
        ? clipBounds.x + clipBounds.width - width
        : clipBounds.x
    const y = clipBounds.y + this.topSafeInsetPx
    const targetBounds: Rectangle = { x, y, width, height }

    this.host.setBoundsIfChanged(targetBounds)
    this.sendState({ ...state, effectiveScale, language: this.lastLanguage })

    if (!this.host.isVisible()) {
      this.setInteractive(false)
      this.host.showInactive()
    }
  }

  pushState(state: BookmarkState): void {
    if (!this.host.isAlive()) return
    const effectiveScale = computeBookmarkEffectiveScale(state.config, this.lastGameScale)
    this.sendState({ ...state, effectiveScale, language: this.lastLanguage })
  }

  hideImmediate(): void {
    if (this.lastLayoutParams) {
      this.lastLayoutParams.visible = false
    }
    if (!this.host.isAlive()) return
    this.setInteractive(false)
    this.onInteractiveBlurOrHide?.()
    this.host.hide()
  }

  dispose(): void {
    this.host.dispose()
    this.parentWindow = null
    this.lastSerializedState = ''
    this.pendingState = null
    this.lastRawState = null
    this.lastLayoutParams = null
  }

  /**
   * Materialises the overlay window on demand. Returns false when there is nothing to attach
   * to (no host window yet, or it is already gone), which keeps disabled features at zero
   * renderer processes instead of one hidden Chromium per account window.
   *
   * Pin state is inherited directly from `parent.isAlwaysOnTop()` inside `TransparentOverlayWindow`
   * (on both `init` and `showInactive`).
   */
  private ensureHostInitialized(): boolean {
    if (this.host.isAlive()) return true
    const parent = this.parentWindow
    if (!parent || parent.isDestroyed()) return false
    this.host.init(parent)
    return this.host.isAlive()
  }

  private sendState(state: BookmarkOverlayState, force = false): void {
    if (!this.host.isAlive()) return
    if (!this.host.isReady()) {
      this.pendingState = state
      return
    }
    const serialized = JSON.stringify(state)
    if (!force && serialized === this.lastSerializedState) {
      return
    }
    this.lastSerializedState = serialized
    this.host.send(IPC_CHANNELS.BOOKMARK_STATE_CHANGED, state)
  }
}
