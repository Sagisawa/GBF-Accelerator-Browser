import 'virtual:platform-fonts'
import type { BookmarkOverlayState } from '@shared/bookmarks'
import { createBookmarkOverlayController } from './lib/bookmarkOverlayController'
import { attachBookmarkOverlayMouseHandlers } from './lib/bookmarkOverlayInput'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    bookmarkOverlay?: {
      getState(): Promise<BookmarkOverlayState>
      onStateChanged(cb: (state: BookmarkOverlayState) => void): () => void
      onCursor?(cb: (event: { type: 'move'; x: number; y: number } | { type: 'leave' }) => void): () => void
      activateIndex(index: number): void
      openInCompanion(index: number): void
      setHoveredIndex(index: number | null): void
      setInteractive(interactive: boolean): void
      openContextMenu(index: number | null): void
      bindHoveredMouse(index: number | null, keymap: string): void
    }
  }
}

const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement | null

if (rootEl) {
  const controller = createBookmarkOverlayController({
    rootEl,
    setInteractive: (interactive) => window.bookmarkOverlay?.setInteractive(interactive),
    setHoveredIndex: (index) => window.bookmarkOverlay?.setHoveredIndex(index),
  })

  document.addEventListener(
    'mousemove',
    (e) => {
      controller.handlePointerAt(e.clientX, e.clientY)
    },
    { passive: true },
  )

  document.documentElement.addEventListener('mouseleave', () => {
    controller.handlePointerLeave()
  })

  window.bookmarkOverlay?.onCursor?.((event) => {
    if (event.type === 'move') {
      controller.handlePointerAt(event.x, event.y)
    } else {
      controller.handlePointerLeave()
    }
  })

  window.addEventListener('blur', () => {
    controller.handlePointerLeave()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      controller.handlePointerLeave()
    }
  })

  attachBookmarkOverlayMouseHandlers({
    rootEl,
    isHoverBindEnabled: () => Boolean(controller.getCurrentState()?.config.hoverBindEnabled),
    activateIndex: (idx) => window.bookmarkOverlay?.activateIndex(idx),
    openInCompanion: (idx) => window.bookmarkOverlay?.openInCompanion(idx),
    openContextMenu: (idx) => window.bookmarkOverlay?.openContextMenu(idx),
    bindHoveredMouse: (idx, keymap) => window.bookmarkOverlay?.bindHoveredMouse(idx, keymap),
  })

  document.addEventListener(
    'wheel',
    (e) => {
      controller.handleWheel(e)
    },
    { passive: false },
  )

  window.addEventListener('resize', () => {
    controller.handleResize()
  })

  let receivedLiveState = false

  window.bookmarkOverlay?.onStateChanged((state) => {
    receivedLiveState = true
    controller.applyState(state)
  })
  void window.bookmarkOverlay?.getState().then((state) => {
    if (!receivedLiveState) {
      controller.applyState(state)
    }
  })
}
