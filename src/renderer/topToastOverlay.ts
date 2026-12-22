import 'virtual:platform-fonts'
import type { TopToastOverlayState } from '@shared/types'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    topToastOverlay?: {
      onState(cb: (state: TopToastOverlayState) => void): () => void
      setInteractive(interactive: boolean): void
      setHover(hovered: boolean): void
      triggerAction(actionId: string): void
    }
  }
}

const pill = document.getElementById('pill') as HTMLDivElement | null
const titleEl = document.getElementById('title') as HTMLSpanElement | null
const messageEl = document.getElementById('message') as HTMLSpanElement | null
const actionBtn = document.getElementById('action-btn') as HTMLButtonElement | null

let activeActionId = ''
let lastInteractive = false
let lastHovered = false

function setInteractiveSafe(interactive: boolean): void {
  const next = Boolean(activeActionId) && interactive
  if (lastInteractive === next) return
  lastInteractive = next
  window.topToastOverlay?.setInteractive(next)
}

function setHoveredSafe(hovered: boolean): void {
  const next = Boolean(activeActionId) && hovered
  if (lastHovered === next) return
  lastHovered = next
  window.topToastOverlay?.setHover(next)
}

function isPointOverActionButton(clientX: number, clientY: number): boolean {
  if (!activeActionId || !actionBtn || actionBtn.hidden) return false
  const rect = actionBtn.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  )
}

function renderState(state: TopToastOverlayState): void {
  document.documentElement.classList.toggle('dark', state.theme === 'dark')
  if (!pill || !titleEl || !messageEl || !actionBtn) return

  if (!state.visible) {
    activeActionId = ''
    setHoveredSafe(false)
    setInteractiveSafe(false)
    pill.style.display = 'none'
    titleEl.textContent = ''
    messageEl.textContent = ''
    actionBtn.textContent = ''
    actionBtn.hidden = true
    return
  }

  const sep = state.language === 'en' ? ': ' : '：'
  titleEl.textContent = state.title ? `${state.title}${sep}` : ''
  messageEl.textContent = state.message

  const action = state.action && state.action.id && state.action.label ? state.action : null
  if (action) {
    activeActionId = action.id
    actionBtn.textContent = action.label
    actionBtn.hidden = false
  } else {
    activeActionId = ''
    setHoveredSafe(false)
    setInteractiveSafe(false)
    actionBtn.textContent = ''
    actionBtn.hidden = true
  }

  // Restart fade-in animation smoothly on consecutive notifications.
  pill.style.animation = 'none'
  void pill.offsetWidth
  pill.style.animation = ''
  pill.style.display = 'inline-flex'
}

actionBtn?.addEventListener('click', (e) => {
  e.preventDefault()
  e.stopPropagation()
  if (!activeActionId) return
  const id = activeActionId
  activeActionId = ''
  setHoveredSafe(false)
  setInteractiveSafe(false)
  window.topToastOverlay?.triggerAction(id)
})

document.addEventListener(
  'mousemove',
  (e) => {
    if (!activeActionId) return
    const overButton = isPointOverActionButton(e.clientX, e.clientY)
    setInteractiveSafe(overButton)
    setHoveredSafe(overButton)
  },
  { passive: true },
)

document.documentElement.addEventListener('mouseleave', () => {
  setHoveredSafe(false)
  setInteractiveSafe(false)
})

window.addEventListener('blur', () => {
  setHoveredSafe(false)
  setInteractiveSafe(false)
})

window.topToastOverlay?.onState(renderState)
