import 'virtual:platform-fonts'
import type { BookmarkOverlayState } from '@shared/bookmarks'
import type {
  FloatingBallNativeDragEvent,
  FloatingBallNavigateResult,
  FloatingBallOverlaySnapshot,
  FloatingBallPosition,
  FloatingBallSaveResult,
} from '@shared/floatingBall'
import type { GestureOverlayFrame } from '@shared/gestures'
import { createBookmarkOverlayController } from './lib/bookmarkOverlayController'
import { attachBookmarkOverlayMouseHandlers } from './lib/bookmarkOverlayInput'
import { createFloatingBallOverlayController } from './lib/floatingBallOverlayController'
import { createGestureOverlayController } from './lib/gestureOverlayController'
import { applyPlatformClass } from './lib/platformClass'

declare global {
  interface Window {
    gameSurfaceOverlay?: {
      platform?: NodeJS.Platform
      bookmark: {
        getState(): Promise<BookmarkOverlayState>
        onStateChanged(cb: (state: BookmarkOverlayState) => void): () => void
        onCursor(
          cb: (event: { type: 'move'; x: number; y: number } | { type: 'leave' }) => void,
        ): () => void
        activateIndex(index: number): void
        openInCompanion(index: number): void
        setHoveredIndex(index: number | null): void
        setInteractive(interactive: boolean): void
        openContextMenu(index: number | null): void
        bindHoveredMouse(index: number | null, keymap: string): void
      }
      floatingBall: {
        getSnapshot(): Promise<FloatingBallOverlaySnapshot | null>
        onSnapshot(cb: (snapshot: FloatingBallOverlaySnapshot) => void): () => void
        onNativeDrag(cb: (event: FloatingBallNativeDragEvent) => void): () => void
        saveCurrentUrl(ballId: string): Promise<FloatingBallSaveResult>
        navigateSaved(ballId: string): Promise<FloatingBallNavigateResult>
        commitPosition(ballId: string, position: FloatingBallPosition): void
        setInteractive(interactive: boolean): void
        setInteractionActive(active: boolean): void
        openContextMenu(ballId: string): void
      }
      gesture: {
        onFrame(cb: (frame: GestureOverlayFrame) => void): () => void
      }
    }
  }
}

const api = window.gameSurfaceOverlay
applyPlatformClass(api?.platform)

const bookmarkViewportEl = document.getElementById('bookmark-viewport') as HTMLDivElement | null
const bookmarkRootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement | null
const ballRootEl = document.getElementById('floating-ball-root') as HTMLDivElement | null
const ballLayerEl = document.getElementById('floating-ball-layer') as HTMLDivElement | null
const ballToastEl = document.getElementById('floating-ball-toast') as HTMLDivElement | null
const gestureRootEl = document.getElementById('gesture-root') as HTMLDivElement | null
const gestureCanvasEl = document.getElementById('trail') as HTMLCanvasElement | null
const gestureHudEl = document.getElementById('hud') as HTMLDivElement | null
const gestureArrowsEl = document.getElementById('arrows') as HTMLDivElement | null
const gestureLabelEl = document.getElementById('label') as HTMLDivElement | null

// Buffer per-layer interactive updates during a single ordered mousemove so any layer turning
// `true` flushes BEFORE a sibling layer turning `false`, preventing a 1-frame click-through drop.
let bufferingInteractive = false
let pendingBallInteractive: boolean | null = null
let pendingBookmarkInteractive: boolean | null = null

function emitBallInteractive(interactive: boolean): void {
  if (bufferingInteractive) {
    pendingBallInteractive = interactive
    return
  }
  api?.floatingBall.setInteractive(interactive)
}

function emitBookmarkInteractive(interactive: boolean): void {
  if (bufferingInteractive) {
    pendingBookmarkInteractive = interactive
    return
  }
  api?.bookmark.setInteractive(interactive)
}

function flushInteractiveBuffer(): void {
  const ballNext = pendingBallInteractive
  const bookmarkNext = pendingBookmarkInteractive
  pendingBallInteractive = null
  pendingBookmarkInteractive = null
  if (ballNext === true) api?.floatingBall.setInteractive(true)
  if (bookmarkNext === true) api?.bookmark.setInteractive(true)
  if (ballNext === false) api?.floatingBall.setInteractive(false)
  if (bookmarkNext === false) api?.bookmark.setInteractive(false)
}

const bookmarkController = bookmarkRootEl
  ? createBookmarkOverlayController({
      rootEl: bookmarkRootEl,
      viewportEl: bookmarkViewportEl,
      setInteractive: emitBookmarkInteractive,
      setHoveredIndex: (index) => api?.bookmark.setHoveredIndex(index),
    })
  : null

let recoveringMissingFloatingBallImages = false

const floatingBallController =
  ballRootEl && ballLayerEl && ballToastEl
    ? createFloatingBallOverlayController({
        rootEl: ballRootEl,
        layerEl: ballLayerEl,
        toastEl: ballToastEl,
        isDarwin: api?.platform === 'darwin',
        saveCurrentUrl: (ballId) => api?.floatingBall.saveCurrentUrl(ballId),
        navigateSaved: (ballId) => api?.floatingBall.navigateSaved(ballId),
        commitPosition: (ballId, position) => api?.floatingBall.commitPosition(ballId, position),
        setInteractive: emitBallInteractive,
        setInteractionActive: (active) => api?.floatingBall.setInteractionActive(active),
        openContextMenu: (ballId) => api?.floatingBall.openContextMenu(ballId),
        onInteractionStateChanged: (active) => {
          if (active) {
            // Suppress bookmark hover/expansion while pressing or dragging a ball near the edge.
            bookmarkController?.handlePointerLeave()
          }
        },
        onMissingIconImage: () => {
          if (recoveringMissingFloatingBallImages) return
          recoveringMissingFloatingBallImages = true
          void api?.floatingBall
            .getSnapshot()
            .then((full) => {
              if (full?.iconImages) {
                floatingBallController?.mergeIconImages(full.iconImages)
              }
            })
            .catch(() => {})
            .finally(() => {
              recoveringMissingFloatingBallImages = false
            })
        },
      })
    : null

const gestureController =
  gestureRootEl && gestureCanvasEl && gestureHudEl && gestureArrowsEl && gestureLabelEl
    ? createGestureOverlayController({
        rootEl: gestureRootEl,
        canvasEl: gestureCanvasEl,
        hudEl: gestureHudEl,
        arrowsEl: gestureArrowsEl,
        labelEl: gestureLabelEl,
      })
    : null

// Single ordered mousemove entry: evaluate higher z-index floating ball before bookmarks.
document.addEventListener(
  'mousemove',
  (e) => {
    bufferingInteractive = true
    try {
      floatingBallController?.handlePointerAt(e.clientX, e.clientY, e.buttons)
      if (floatingBallController?.isInteracting()) {
        bookmarkController?.handlePointerLeave()
      } else {
        bookmarkController?.handlePointerAt(e.clientX, e.clientY)
      }
    } finally {
      bufferingInteractive = false
      flushInteractiveBuffer()
    }
  },
  { passive: true },
)

document.documentElement.addEventListener('mouseleave', () => {
  floatingBallController?.handlePointerLeave()
  bookmarkController?.handlePointerLeave()
})

window.addEventListener('blur', () => {
  floatingBallController?.handleBlurOrHidden()
  bookmarkController?.handlePointerLeave()
})

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return
  floatingBallController?.handleBlurOrHidden()
  bookmarkController?.handlePointerLeave()
  gestureController?.reset()
})

window.addEventListener('pointermove', (e) => {
  floatingBallController?.handleWindowPointerMove(e)
})

window.addEventListener('pointerup', (e) => {
  floatingBallController?.handleWindowPointerUp(e)
})

window.addEventListener('pointercancel', (e) => {
  floatingBallController?.handleWindowPointerCancel(e)
})

if (bookmarkRootEl && bookmarkController) {
  attachBookmarkOverlayMouseHandlers({
    rootEl: bookmarkRootEl,
    isHoverBindEnabled: () => Boolean(bookmarkController.getCurrentState()?.config.hoverBindEnabled),
    activateIndex: (idx) => api?.bookmark.activateIndex(idx),
    openInCompanion: (idx) => api?.bookmark.openInCompanion(idx),
    openContextMenu: (idx) => api?.bookmark.openContextMenu(idx),
    bindHoveredMouse: (idx, keymap) => api?.bookmark.bindHoveredMouse(idx, keymap),
  })

  document.addEventListener(
    'wheel',
    (e) => {
      bookmarkController.handleWheel(e)
    },
    { passive: false },
  )

  api?.bookmark.onCursor((event) => {
    if (event.type === 'move') {
      if (floatingBallController?.isInteracting()) {
        bookmarkController.handlePointerLeave()
        return
      }
      bookmarkController.handlePointerAt(event.x, event.y)
    } else {
      bookmarkController.handlePointerLeave()
    }
  })

  let receivedLiveBookmarkState = false
  api?.bookmark.onStateChanged((state) => {
    receivedLiveBookmarkState = true
    bookmarkController.applyState(state)
  })
  void api?.bookmark.getState().then((state) => {
    // Fail closed on initial pull: only apply if explicitly marked visible by the main host.
    if (!receivedLiveBookmarkState && state?.overlayVisible === true) {
      bookmarkController.applyState(state)
    }
  })
}

if (floatingBallController) {
  api?.floatingBall.onNativeDrag((ev) => {
    floatingBallController.handleNativeDrag(ev)
  })

  let receivedPushSnapshot = false
  api?.floatingBall.onSnapshot((snapshot) => {
    receivedPushSnapshot = true
    floatingBallController.applySnapshot(snapshot)
  })
  void api?.floatingBall.getSnapshot().then((snapshot) => {
    if (!snapshot) return
    if (!receivedPushSnapshot && snapshot.overlayVisible === true) {
      floatingBallController.applySnapshot(snapshot)
    } else if (receivedPushSnapshot && snapshot.iconImages) {
      floatingBallController.mergeIconImages(snapshot.iconImages)
    }
  })
}

if (gestureController) {
  api?.gesture.onFrame((frame) => {
    if (frame.visible && !frame.fading) {
      // Mirror main-process active-gesture disarm so controller interactive caches & long-press
      // timers never stay stuck out of sync after a gesture interrupts hover or press state.
      floatingBallController?.handleBlurOrHidden()
      bookmarkController?.handlePointerLeave()
    }
    gestureController.renderFrame(frame)
  })
}

window.addEventListener('resize', () => {
  bookmarkController?.handleResize()
  gestureController?.handleResize()
})
