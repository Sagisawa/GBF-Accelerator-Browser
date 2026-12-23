import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  clampImmersiveDragAreaHeightPx,
  clampImmersiveHandleOpacity,
  type AppTheme,
  type ImmersiveHandleDragSource,
  type ImmersiveHandleOverlayState,
} from '@shared/types'
import {
  enableMacWindowDragMonitor,
  isMacPrimaryMouseButtonPressed,
  moveMacWindowByDelta,
  performMacWindowDrag,
  registerMacMouseDragListener,
} from './macClipHelper'
import { TransparentOverlayWindow } from './transparentOverlayWindow'
import { moveWinWindowByDelta, performWinWindowDrag } from './winSnapHelper'

export const IMMERSIVE_HANDLE_MIN_WIDTH = 48
export const IMMERSIVE_HANDLE_EDGE_MARGIN = 16
export const IMMERSIVE_HANDLE_HEIGHT = 40
export const IMMERSIVE_HANDLE_PILL_WIDTH = 48
export const IMMERSIVE_HANDLE_HIT_HEIGHT = 13
export const IMMERSIVE_DRAG_THRESHOLD_PX = 4

/**
 * Resolves the screen bounds for the top-edge immersive drag/handle overlay inside `anchorBounds`.
 * Leaves small left/right corner margins on wider windows so OS diagonal corner resize stays native.
 * Returns `null` when the anchor rectangle is unavailable or empty.
 */
export function resolveImmersiveHandleBounds(anchorBounds: Rectangle | null): Rectangle | null {
  if (!anchorBounds || anchorBounds.width <= 0 || anchorBounds.height <= 0) {
    return null
  }
  const roundedWidth = Math.round(anchorBounds.width)
  const edgeMargin = roundedWidth >= 160 ? IMMERSIVE_HANDLE_EDGE_MARGIN : 0
  const width = Math.max(
    Math.min(roundedWidth, IMMERSIVE_HANDLE_MIN_WIDTH),
    roundedWidth - edgeMargin * 2,
  )
  const height = Math.min(IMMERSIVE_HANDLE_HEIGHT, Math.max(10, Math.round(anchorBounds.height)))
  return {
    x: Math.round(anchorBounds.x + Math.floor((anchorBounds.width - width) / 2)),
    y: Math.round(anchorBounds.y),
    width,
    height,
  }
}

interface ActiveDragSession {
  source: ImmersiveHandleDragSource
  startCursor: { x: number; y: number }
  startBounds: Rectangle
  startContentHeight: number
  canMove: boolean
  moved: boolean
  nativeDrag: boolean
  nativeDragAttempted: boolean
}

/**
 * Top-edge transparent overlay shown while immersive mode is collapsed.
 * Provides a configurable top drag band (`dragAreaHeight`, 0 disables it) to move the main window,
 * and additionally renders a minimal clickable top-center handle pill when `showHandlePill` is true
 * (`handle` trigger mode).
 */
export class ImmersiveHandleOverlay {
  private readonly host: TransparentOverlayWindow
  private readonly onDragStateChanged?: (dragging: boolean) => void
  private readonly onRequestReveal?: () => void
  private parentWindow: BaseWindow | null = null
  private visibleState: ImmersiveHandleOverlayState | null = null
  private pendingState: ImmersiveHandleOverlayState | null = null
  private lastLayoutParams: {
    visible: boolean
    showHandlePill: boolean
    dragAreaHeight: number
    handleOpacity?: number
    anchorBounds: Rectangle | null
    theme: AppTheme
    title: string
  } | null = null
  private activeDrag: ActiveDragSession | null = null
  private unregisterMacDragListener: (() => void) | null = null
  private macNativeDragWatchTimer: NodeJS.Timeout | null = null

  constructor(options: {
    preloadDir: string
    rendererDir: string
    onDragStateChanged?: (dragging: boolean) => void
    onRequestReveal?: () => void
  }) {
    this.onDragStateChanged = options.onDragStateChanged
    this.onRequestReveal = options.onRequestReveal
    this.host = new TransparentOverlayWindow({
      preloadDir: options.preloadDir,
      rendererDir: options.rendererDir,
      preloadFile: 'immersiveHandleOverlayPreload.js',
      htmlFile: 'immersiveHandleOverlay.html',
      forwardMouseEvents: true,
      raiseOnShow: true,
      deferShowWhenParentUnfocusedOnMac: true,
      preArmInteractiveFromCursorPoll: true,
      winClickThroughCursorMode: { kind: 'main-hit-test' },
      shouldBeInteractiveAt: (pt) => this.isPointOverHandle(pt.x, pt.y),
      onStaleInteractionEnd: () => {
        this.endDrag(true)
      },
      onReady: () => {
        if (this.pendingState) {
          const next = this.pendingState
          this.pendingState = null
          this.sendState(next)
          return
        }
        if (this.lastLayoutParams?.visible) {
          this.visibleState = null
          this.syncLayout(this.lastLayoutParams)
        }
      },
      onClosed: () => {
        this.cancelActiveDrag(true)
        this.visibleState = null
        this.pendingState = null
      },
    })
  }

  init(parent: BaseWindow): void {
    this.parentWindow = parent
    if (process.platform === 'darwin') {
      enableMacWindowDragMonitor()
    }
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

  setInteractive(interactive: boolean): void {
    this.host.setInteractive(Boolean(interactive) && Boolean(this.visibleState?.visible))
  }

  isDragging(): boolean {
    return this.activeDrag !== null
  }

  isPointOverHandle(localX: number, localY: number): boolean {
    if (!this.visibleState?.visible) return false
    const width = this.host.getBounds()?.width ?? IMMERSIVE_HANDLE_MIN_WIDTH
    if (localX < 0 || localX > width || localY < 0) return false
    if (this.visibleState.dragAreaHeight > 0 && localY <= this.visibleState.dragAreaHeight) {
      return true
    }
    if (!this.visibleState.showHandlePill) {
      return false
    }
    const pillWidth = Math.min(width, IMMERSIVE_HANDLE_PILL_WIDTH)
    const left = Math.floor((width - pillWidth) / 2)
    return (
      localX >= left - 1 &&
      localX <= left + pillWidth + 1 &&
      localY <= IMMERSIVE_HANDLE_HIT_HEIGHT
    )
  }

  beginDrag(source: ImmersiveHandleDragSource): void {
    if (!this.visibleState?.visible) return
    const win = this.parentWindow
    if (!win || win.isDestroyed() || typeof screen.getCursorScreenPoint !== 'function') return
    const safeSource: ImmersiveHandleDragSource = source === 'handle' ? 'handle' : 'strip'
    if (safeSource === 'handle' && !this.visibleState.showHandlePill) return
    if (safeSource === 'strip' && this.visibleState.dragAreaHeight <= 0) return

    this.cancelActiveDrag(false)
    const startCursor = screen.getCursorScreenPoint()
    const startBounds = win.getBounds()
    const startContentHeight =
      typeof win.getContentSize === 'function' ? win.getContentSize()[1] : startBounds.height
    const isMaximized = typeof win.isMaximized === 'function' ? win.isMaximized() : false
    const isFullScreen = typeof win.isFullScreen === 'function' ? win.isFullScreen() : false

    this.activeDrag = {
      source: safeSource,
      startCursor: { x: startCursor.x, y: startCursor.y },
      startBounds: { ...startBounds },
      startContentHeight,
      canMove: !isMaximized && !isFullScreen,
      moved: false,
      nativeDrag: false,
      nativeDragAttempted: false,
    }
    this.host.setInteractionActive(true)
    this.onDragStateChanged?.(true)

    if (process.platform === 'darwin') {
      if (safeSource === 'strip' && this.activeDrag.canMove) {
        this.activeDrag.nativeDragAttempted = true
        if (performMacWindowDrag(win)) {
          this.activeDrag.nativeDrag = true
          this.activeDrag.moved = true
          this.startMacDragTracking()
          this.startMacNativeDragWatch()
          return
        }
      }
      this.startMacDragTracking()
    } else if (process.platform === 'win32') {
      if (safeSource === 'strip' && this.activeDrag.canMove) {
        this.activeDrag.nativeDragAttempted = true
        if (performWinWindowDrag(win)) {
          this.activeDrag.nativeDrag = true
          this.activeDrag.moved = true
          this.host.setInteractive(false)
          return
        }
      }
    }
  }

  updateDrag(): void {
    const drag = this.activeDrag
    if (!drag || drag.nativeDrag) return
    const win = this.parentWindow
    if (!win || win.isDestroyed() || typeof screen.getCursorScreenPoint !== 'function') {
      this.endDrag(true)
      return
    }
    const pt = screen.getCursorScreenPoint()
    const dx = pt.x - drag.startCursor.x
    const dy = pt.y - drag.startCursor.y
    if (!drag.moved && Math.hypot(dx, dy) < IMMERSIVE_DRAG_THRESHOLD_PX) {
      return
    }
    drag.moved = true
    if (!drag.canMove) return

    if (process.platform === 'darwin' && !drag.nativeDragAttempted) {
      drag.nativeDragAttempted = true
      if (performMacWindowDrag(win)) {
        drag.nativeDrag = true
        this.startMacNativeDragWatch()
        return
      }
    } else if (process.platform === 'win32' && !drag.nativeDragAttempted) {
      drag.nativeDragAttempted = true
      if (performWinWindowDrag(win)) {
        drag.nativeDrag = true
        this.host.setInteractive(false)
        return
      }
    }

    const nextX = Math.round(drag.startBounds.x + dx)
    const nextY = Math.round(drag.startBounds.y + dy)
    const currentBounds = typeof win.getBounds === 'function' ? win.getBounds() : drag.startBounds
    const deltaDipX = Math.round(nextX - currentBounds.x)
    const deltaDipY = Math.round(nextY - currentBounds.y)
    if (deltaDipX === 0 && deltaDipY === 0) {
      return
    }
    if (process.platform === 'win32') {
      if (typeof screen.dipToScreenRect === 'function') {
        try {
          const targetBounds = {
            ...currentBounds,
            x: nextX,
            y: nextY,
          }
          const sameScaleFactor = (() => {
            if (typeof screen.getDisplayMatching !== 'function') return true
            const curDisplay = screen.getDisplayMatching(currentBounds)
            const tgtDisplay = screen.getDisplayMatching(targetBounds)
            const curScale = curDisplay?.scaleFactor
            const tgtScale = tgtDisplay?.scaleFactor
            if (typeof curScale !== 'number' || typeof tgtScale !== 'number') return true
            return Number.isFinite(curScale) && curScale > 0 && curScale === tgtScale
          })()
          const curPhys = sameScaleFactor ? screen.dipToScreenRect(null, currentBounds) : null
          const tgtPhys = sameScaleFactor ? screen.dipToScreenRect(null, targetBounds) : null
          if (
            curPhys &&
            tgtPhys &&
            Number.isFinite(curPhys.x) &&
            Number.isFinite(curPhys.y) &&
            Number.isFinite(tgtPhys.x) &&
            Number.isFinite(tgtPhys.y) &&
            moveWinWindowByDelta(
              win,
              Math.round(tgtPhys.x - curPhys.x),
              Math.round(tgtPhys.y - curPhys.y),
            )
          ) {
            return
          }
        } catch {
          // Fall back to setBounds
        }
      }
    } else if (process.platform === 'darwin') {
      if (moveMacWindowByDelta(win, deltaDipX, deltaDipY)) {
        return
      }
    }
    if (typeof win.setBounds === 'function') {
      // Lock width/height to the drag-start dimensions so fractional-DPI getBounds() -> setBounds()
      // round-trips never inflate the window across consecutive drag ticks.
      if (process.platform === 'win32' && typeof win.getContentSize === 'function') {
        const targetContentH = drag.startContentHeight
        win.setBounds({
          x: nextX,
          y: nextY,
          width: drag.startBounds.width,
          height: targetContentH,
        })
        const [, afterCH] = win.getContentSize()
        const drift = afterCH - targetContentH
        if (drift !== 0) {
          const compensated = Math.max(1, targetContentH - drift)
          if (compensated !== targetContentH) {
            win.setBounds({
              x: nextX,
              y: nextY,
              width: drag.startBounds.width,
              height: compensated,
            })
          }
        }
      } else {
        win.setBounds({
          x: nextX,
          y: nextY,
          width: drag.startBounds.width,
          height: drag.startBounds.height,
        })
      }
    } else if (typeof win.setPosition === 'function') {
      // eslint-disable-next-line no-restricted-syntax -- fallback only when setBounds is unavailable
      win.setPosition(nextX, nextY)
    }
  }

  finishNativeDrag(): void {
    if (!this.activeDrag?.nativeDrag) return
    this.endDrag(false, { fromNative: true })
  }

  endDrag(canceled = false, options?: { fromNative?: boolean }): void {
    const drag = this.activeDrag
    if (!drag) return
    if (drag.nativeDrag && process.platform === 'win32' && !options?.fromNative) {
      // ReleaseCapture() during Windows native drag handoff triggers lostpointercapture/blur in
      // the overlay renderer; wait for the authoritative native-drag-end event from win_snap.node.
      return
    }
    const hadNativeDrag = drag.nativeDrag
    this.stopMacDragTracking()
    this.activeDrag = null
    this.host.setInteractionActive(false)
    this.onDragStateChanged?.(false)

    if (hadNativeDrag || process.platform === 'darwin') {
      this.host.send(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_ENDED, undefined)
    }
    if (hadNativeDrag && this.lastLayoutParams?.visible) {
      const nextBounds = resolveImmersiveHandleBounds(this.lastLayoutParams.anchorBounds)
      if (nextBounds) {
        this.host.setBoundsIfChanged(nextBounds)
      }
    }

    if (!canceled && !drag.moved && drag.source === 'handle') {
      this.onRequestReveal?.()
    }
  }

  syncLayout(params: {
    visible: boolean
    showHandlePill: boolean
    dragAreaHeight: number
    handleOpacity?: number
    anchorBounds: Rectangle | null
    theme: AppTheme
    title: string
  }): void {
    const dragAreaHeight = clampImmersiveDragAreaHeightPx(params.dragAreaHeight)
    const handleOpacity = clampImmersiveHandleOpacity(params.handleOpacity)
    const hasContent = Boolean(params.showHandlePill) || dragAreaHeight > 0
    const handleBounds =
      params.visible && hasContent ? resolveImmersiveHandleBounds(params.anchorBounds) : null
    if (!handleBounds) {
      this.hideImmediate()
      return
    }

    if (!this.host.isAlive()) {
      if (!this.parentWindow || this.parentWindow.isDestroyed()) return
      this.host.init(this.parentWindow)
      if (typeof this.parentWindow.isAlwaysOnTop === 'function' && this.parentWindow.isAlwaysOnTop()) {
        this.host.syncAlwaysOnTop(true)
      }
    }

    const nextState: ImmersiveHandleOverlayState = {
      visible: true,
      showHandlePill: Boolean(params.showHandlePill),
      theme: params.theme === 'dark' ? 'dark' : 'light',
      title: params.title,
      dragAreaHeight,
      handleOpacity,
    }
    const stateChanged =
      !this.visibleState ||
      this.visibleState.visible !== nextState.visible ||
      this.visibleState.showHandlePill !== nextState.showHandlePill ||
      this.visibleState.theme !== nextState.theme ||
      this.visibleState.title !== nextState.title ||
      this.visibleState.dragAreaHeight !== nextState.dragAreaHeight ||
      this.visibleState.handleOpacity !== nextState.handleOpacity

    this.lastLayoutParams = {
      visible: true,
      showHandlePill: nextState.showHandlePill,
      dragAreaHeight,
      handleOpacity,
      anchorBounds: params.anchorBounds ? { ...params.anchorBounds } : null,
      theme: nextState.theme,
      title: nextState.title,
    }
    this.visibleState = nextState
    if (this.activeDrag?.nativeDrag && process.platform === 'darwin') {
      const curBounds = this.host.getBounds()
      if (
        !curBounds ||
        curBounds.width !== handleBounds.width ||
        curBounds.height !== handleBounds.height
      ) {
        this.host.setBoundsIfChanged(handleBounds)
      }
    } else {
      this.host.setBoundsIfChanged(handleBounds)
    }
    this.host.showInactive()
    if (stateChanged) {
      this.sendState(nextState)
    }
  }

  hideImmediate(): void {
    this.cancelActiveDrag(true)
    const hadVisible = this.visibleState !== null || this.pendingState !== null
    this.lastLayoutParams = null
    this.visibleState = null
    this.pendingState = null
    if (!this.host.isAlive()) return
    if (hadVisible) {
      this.sendState({
        visible: false,
        showHandlePill: false,
        theme: 'light',
        title: '',
        dragAreaHeight: 0,
        handleOpacity: clampImmersiveHandleOpacity(undefined),
      })
    }
    this.host.setInteractive(false)
    this.host.hide()
  }

  dispose(): void {
    this.cancelActiveDrag(true)
    this.lastLayoutParams = null
    this.visibleState = null
    this.pendingState = null
    this.parentWindow = null
    this.host.dispose()
  }

  private cancelActiveDrag(notify: boolean): void {
    this.stopMacDragTracking()
    if (!this.activeDrag) return
    const hadNativeDrag = this.activeDrag.nativeDrag
    this.activeDrag = null
    this.host.setInteractionActive(false)
    if (notify) {
      this.onDragStateChanged?.(false)
    }
    if (hadNativeDrag || process.platform === 'darwin') {
      this.host.send(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_ENDED, undefined)
    }
  }

  private startMacDragTracking(): void {
    if (this.unregisterMacDragListener) return
    this.unregisterMacDragListener = registerMacMouseDragListener((isMouseUp) => {
      if (!this.activeDrag) {
        this.stopMacDragTracking()
        return
      }
      if (isMouseUp) {
        this.endDrag(false)
      } else if (!this.activeDrag.nativeDrag) {
        this.updateDrag()
      }
    })
  }

  private startMacNativeDragWatch(): void {
    if (this.macNativeDragWatchTimer) return
    this.macNativeDragWatchTimer = setInterval(() => {
      if (!this.activeDrag?.nativeDrag) {
        this.stopMacNativeDragWatch()
        return
      }
      if (!isMacPrimaryMouseButtonPressed()) {
        this.endDrag(false)
      }
    }, 40)
    this.macNativeDragWatchTimer.unref?.()
  }

  private stopMacNativeDragWatch(): void {
    if (this.macNativeDragWatchTimer) {
      clearInterval(this.macNativeDragWatchTimer)
      this.macNativeDragWatchTimer = null
    }
  }

  private stopMacDragTracking(): void {
    this.stopMacNativeDragWatch()
    this.unregisterMacDragListener?.()
    this.unregisterMacDragListener = null
  }

  private sendState(state: ImmersiveHandleOverlayState): void {
    if (!this.host.isAlive()) return
    if (!this.host.isReady()) {
      this.pendingState = state
      return
    }
    this.host.send(IPC_CHANNELS.IMMERSIVE_HANDLE_STATE, state)
  }
}
