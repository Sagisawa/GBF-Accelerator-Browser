import 'virtual:platform-fonts'
import type { TopToastOverlayState } from '@shared/types'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    topToastOverlay?: {
      onState(cb: (state: TopToastOverlayState) => void): () => void
    }
  }
}

const pill = document.getElementById('pill') as HTMLDivElement | null
const titleEl = document.getElementById('title') as HTMLSpanElement | null
const messageEl = document.getElementById('message') as HTMLSpanElement | null

function renderState(state: TopToastOverlayState): void {
  document.documentElement.classList.toggle('dark', state.theme === 'dark')
  if (!pill || !titleEl || !messageEl) return

  if (!state.visible) {
    pill.style.display = 'none'
    titleEl.textContent = ''
    messageEl.textContent = ''
    return
  }

  const sep = state.language === 'en' ? ': ' : '：'
  titleEl.textContent = state.title ? `${state.title}${sep}` : ''
  messageEl.textContent = state.message
  // Restart fade-in animation smoothly on consecutive notifications.
  pill.style.animation = 'none'
  void pill.offsetWidth
  pill.style.animation = ''
  pill.style.display = 'inline-block'
}

window.topToastOverlay?.onState(renderState)
