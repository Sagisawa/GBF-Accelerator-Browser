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

const DEFAULT_TOP_SAFE_INSET_PX = 34

export class BookmarkOverlay {
  private readonly topSafeInsetPx: number
  private readonly host: TransparentOverlayWindow
  private lastSerializedState = ''
  private lastGameScale = 1
  private lastLanguage: AppLanguage = 'zh'
  private pendingState: BookmarkOverlayState | null = null
  private onInteractiveBlurOrHide?: () => void

  constructor(options: {
    preloadDir: string
    rendererDir: string
    topSafeInsetPx?: number
    onInteractiveReset?: () => void
  }) {
    this.topSafeInsetPx =
      typeof options.topSafeInsetPx === 'number' && Number.isFinite(options.topSafeInsetPx)
        ? Math.max(0, Math.round(options.topSafeInsetPx))
        : DEFAULT_TOP_SAFE_INSET_PX
    this.onInteractiveBlurOrHide = options.onInteractiveReset
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'bookmarkOverlayPreload.js',
      htmlFile: 'bookmarkOverlay.html',
      forwardMouseEvents: true,
      onReady: () => {
        if (this.pendingState) {
          const next = this.pendingState
          this.pendingState = null
          this.sendState(next, true)
        }
      },
      onClosed: () => {
        this.lastSerializedState = ''
        this.pendingState = null
      },
    })
  }

  init(parent: BaseWindow): void {
    this.host.init(parent)
  }

  ownsWebContents(wc: WebContents): boolean {
    return this.host.ownsWebContents(wc)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.host.syncAlwaysOnTop(alwaysOnTop)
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
    if (!this.host.isAlive()) return

    const { visible, clipBounds, state } = params
    const gameScale =
      typeof params.gameScale === 'number' &&
      Number.isFinite(params.gameScale) &&
      params.gameScale > 0
        ? params.gameScale
        : 1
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
    if (!this.host.isAlive()) return
    this.setInteractive(false)
    this.onInteractiveBlurOrHide?.()
    this.host.hide()
  }

  dispose(): void {
    this.host.dispose()
    this.lastSerializedState = ''
    this.pendingState = null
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
