import 'virtual:platform-fonts'
import type { ImmersiveHandleDragSource, ImmersiveHandleOverlayState } from '@shared/types'
import { applyPlatformClass } from './lib/platformClass'

declare global {
  interface Window {
    immersiveHandleOverlay?: {
      platform?: NodeJS.Platform
      onState(cb: (state: ImmersiveHandleOverlayState) => void): () => void
      requestReveal(): void
      setInteractive(interactive: boolean): void
      startDrag(source: ImmersiveHandleDragSource): void
      moveDrag(): void
      endDrag(canceled?: boolean): void
      onDragEnded?(cb: () => void): () => void
    }
  }
}

const DEFAULT_DRAG_AREA_HEIGHT_PX = 12
const DEFAULT_HANDLE_OPACITY = 0.5
const MIN_HANDLE_OPACITY = 0
const MAX_HANDLE_OPACITY = 1

const dragStrip = document.getElementById('drag-strip') as HTMLDivElement | null
const handleBtn = document.getElementById('handle-btn') as HTMLButtonElement | null
applyPlatformClass(window.immersiveHandleOverlay?.platform)
const isDarwin = window.immersiveHandleOverlay?.platform === 'darwin'
let currentVisible = false
let dragAreaHeight = DEFAULT_DRAG_AREA_HEIGHT_PX
let lastInteractive = false
let activeDragSource: ImmersiveHandleDragSource | null = null
let activePointerId: number | null = null
let activeCaptureEl: HTMLElement | null = null

function setInteractiveSafe(interactive: boolean): void {
  if (isDarwin) return
  if (lastInteractive === interactive) return
  lastInteractive = interactive
  window.immersiveHandleOverlay?.setInteractive(interactive)
}

function isPointInsideInteractive(clientX: number, clientY: number): boolean {
  if (!currentVisible) return false
  if (
    dragAreaHeight > 0 &&
    clientX >= 0 &&
    clientX <= window.innerWidth &&
    clientY >= 0 &&
    clientY <= dragAreaHeight
  ) {
    return true
  }
  if (!handleBtn || handleBtn.style.display === 'none') return false
  const rect = handleBtn.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  return (
    clientX >= rect.left - 1 &&
    clientX <= rect.right + 1 &&
    clientY >= 0 &&
    clientY <= Math.max(13, rect.bottom)
  )
}

function clearLocalDragState(): void {
  const captureEl = activeCaptureEl
  const pointerId = activePointerId
  activeDragSource = null
  activePointerId = null
  activeCaptureEl = null
  document.body.classList.remove('is-dragging')

  if (captureEl && pointerId !== null) {
    try {
      if (captureEl.hasPointerCapture(pointerId)) {
        captureEl.releasePointerCapture(pointerId)
      }
    } catch {
      // Ignore pointer capture release errors
    }
  }
}

function finishDrag(canceled: boolean, clientX?: number, clientY?: number): void {
  if (activeDragSource === null) return
  clearLocalDragState()

  window.immersiveHandleOverlay?.endDrag(canceled)
  if (typeof clientX === 'number' && typeof clientY === 'number') {
    setInteractiveSafe(isPointInsideInteractive(clientX, clientY))
  } else {
    setInteractiveSafe(false)
  }
}

function startPointerDrag(
  source: ImmersiveHandleDragSource,
  target: HTMLElement,
  event: PointerEvent,
): void {
  if (event.button !== 0 || !currentVisible) return
  event.preventDefault()
  event.stopPropagation()

  if (activeDragSource !== null) {
    clearLocalDragState()
  }

  activeDragSource = source
  activePointerId = event.pointerId
  activeCaptureEl = target
  document.body.classList.add('is-dragging')
  setInteractiveSafe(true)

  if (!isDarwin) {
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      // Ignore pointer capture errors
    }
  }

  window.immersiveHandleOverlay?.startDrag(source)
}

function renderState(state: ImmersiveHandleOverlayState): void {
  document.documentElement.classList.toggle('dark', state.theme === 'dark')
  currentVisible = Boolean(state.visible)
  if (!state.visible) {
    finishDrag(true)
    setInteractiveSafe(false)
    if (dragStrip) dragStrip.style.display = 'none'
    if (handleBtn) {
      handleBtn.style.display = 'none'
      handleBtn.removeAttribute('title')
      handleBtn.removeAttribute('aria-label')
    }
    return
  }

  if (dragStrip) {
    const nextHeight =
      typeof state.dragAreaHeight === 'number' && Number.isFinite(state.dragAreaHeight)
        ? Math.max(0, Math.round(state.dragAreaHeight))
        : DEFAULT_DRAG_AREA_HEIGHT_PX
    dragAreaHeight = nextHeight
    dragStrip.style.height = `${nextHeight}px`
    dragStrip.style.display = nextHeight > 0 ? 'block' : 'none'
  }
  if (handleBtn) {
    const rawOpacity = state.handleOpacity
    const nextOpacity =
      typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)
        ? Math.min(MAX_HANDLE_OPACITY, Math.max(MIN_HANDLE_OPACITY, rawOpacity))
        : DEFAULT_HANDLE_OPACITY
    handleBtn.style.setProperty('--handle-opacity', String(nextOpacity))
    if (state.showHandlePill) {
      handleBtn.style.display = 'flex'
      if (state.title) {
        handleBtn.title = state.title
        handleBtn.setAttribute('aria-label', state.title)
      }
    } else {
      handleBtn.style.display = 'none'
      handleBtn.removeAttribute('title')
      handleBtn.removeAttribute('aria-label')
    }
  }
}

dragStrip?.addEventListener('pointerdown', (event) => {
  startPointerDrag('strip', dragStrip, event)
})

handleBtn?.addEventListener('pointerdown', (event) => {
  startPointerDrag('handle', handleBtn, event)
})

// Allow keyboard or synthetic click (detail === 0) on the handle pill without duplicating mouse pointerup
handleBtn?.addEventListener('click', (event) => {
  if (event.detail !== 0) return
  event.preventDefault()
  event.stopPropagation()
  setInteractiveSafe(false)
  window.immersiveHandleOverlay?.requestReveal()
})

window.addEventListener('pointermove', (event) => {
  if (activeDragSource === null) return
  if (activePointerId !== null && event.pointerId !== activePointerId) return
  if (!isDarwin && event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
    finishDrag(true, event.clientX, event.clientY)
    return
  }
  window.immersiveHandleOverlay?.moveDrag()
})

window.addEventListener('pointerup', (event) => {
  if (activeDragSource === null) return
  if (activePointerId !== null && event.pointerId !== activePointerId) return
  finishDrag(false, event.clientX, event.clientY)
})

window.addEventListener('pointercancel', (event) => {
  if (isDarwin || activeDragSource === null) return
  if (activePointerId !== null && event.pointerId !== activePointerId) return
  finishDrag(true, event.clientX, event.clientY)
})

window.addEventListener('lostpointercapture', (event) => {
  if (isDarwin || activeDragSource === null) return
  if (activePointerId !== null && event.pointerId !== activePointerId) return
  finishDrag(true, event.clientX, event.clientY)
})

document.addEventListener('mousemove', (event) => {
  if (activeDragSource !== null) {
    if (isDarwin && (event.buttons & 1) === 0) {
      clearLocalDragState()
      return
    }
    setInteractiveSafe(true)
    return
  }
  setInteractiveSafe(isPointInsideInteractive(event.clientX, event.clientY))
})

document.addEventListener('mouseleave', () => {
  if (activeDragSource === null) {
    lastInteractive = false
    if (!isDarwin) {
      window.immersiveHandleOverlay?.setInteractive(false)
    }
  }
})

window.addEventListener('blur', () => {
  if (activeDragSource !== null) {
    finishDrag(true)
    return
  }
  setInteractiveSafe(false)
})

window.immersiveHandleOverlay?.onState(renderState)
window.immersiveHandleOverlay?.onDragEnded?.(() => {
  clearLocalDragState()
})
