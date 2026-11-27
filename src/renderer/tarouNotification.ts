import type {
  TarouNotificationItem,
  TarouNotificationOverlaySnapshot,
} from '@shared/tarouNotification'
import type { AppLanguage } from '@shared/types'

declare global {
  interface Window {
    tarouNotificationOverlay?: {
      getSnapshot(): Promise<TarouNotificationOverlaySnapshot | null>
      onSnapshot(cb: (snapshot: TarouNotificationOverlaySnapshot) => void): () => void
      dismiss(id: string): void
      click(id: string): void
      setHover(id: string | null): void
      setInteractive(interactive: boolean): void
    }
  }
}

const rootEl = document.getElementById('toast-root') as HTMLDivElement | null
const cardMap = new Map<string, HTMLDivElement>()
let lastInteractive = false
let hoveredId: string | null = null

function formatJustNowLabel(language: AppLanguage): string {
  if (language === 'en') return 'Just now'
  if (language === 'ja') return 'たった今'
  return '现在'
}

function setInteractiveSafe(interactive: boolean): void {
  if (lastInteractive === interactive) return
  lastInteractive = interactive
  window.tarouNotificationOverlay?.setInteractive(interactive)
}

function setHoveredSafe(id: string | null): void {
  if (hoveredId === id) return
  hoveredId = id
  window.tarouNotificationOverlay?.setHover(id)
}

function hitTestCard(clientX: number, clientY: number): HTMLDivElement | null {
  const el = document.elementFromPoint(clientX, clientY)
  if (!el) return null
  return el.closest('.toast-card') as HTMLDivElement | null
}

function buildCloseIcon(): SVGSVGElement {
  const svgNs = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(svgNs, 'svg')
  svg.setAttribute('width', '12')
  svg.setAttribute('height', '12')
  svg.setAttribute('viewBox', '0 0 12 12')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-hidden', 'true')

  const p1 = document.createElementNS(svgNs, 'path')
  p1.setAttribute('d', 'M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5')
  p1.setAttribute('stroke', 'currentColor')
  p1.setAttribute('stroke-width', '1.4')
  p1.setAttribute('stroke-linecap', 'round')
  svg.appendChild(p1)
  return svg
}

function createCardElement(item: TarouNotificationItem, language: AppLanguage): HTMLDivElement {
  const card = document.createElement('div')
  card.className = 'toast-card'
  card.dataset.notifId = item.id

  const header = document.createElement('div')
  header.className = 'toast-header'

  const source = document.createElement('div')
  source.className = 'toast-source'

  if (item.badgeIconDataUrl) {
    const badgeImg = document.createElement('img')
    badgeImg.className = 'toast-badge-icon'
    badgeImg.src = item.badgeIconDataUrl
    badgeImg.alt = ''
    source.appendChild(badgeImg)
  }

  const sourceName = document.createElement('span')
  sourceName.className = 'toast-source-name'
  sourceName.textContent = item.sourceName || 'Tarou'
  source.appendChild(sourceName)

  const sep = document.createElement('span')
  sep.textContent = '•'
  sep.className = 'toast-time'
  source.appendChild(sep)

  const timeEl = document.createElement('span')
  timeEl.className = 'toast-time'
  timeEl.textContent = formatJustNowLabel(language)
  source.appendChild(timeEl)

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'toast-close'
  closeBtn.title = language === 'en' ? 'Close' : language === 'ja' ? '閉じる' : '关闭'
  closeBtn.appendChild(buildCloseIcon())
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    setHoveredSafe(null)
    window.tarouNotificationOverlay?.dismiss(item.id)
  })

  header.appendChild(source)
  header.appendChild(closeBtn)

  const body = document.createElement('div')
  body.className = 'toast-body'

  const textCol = document.createElement('div')
  textCol.className = 'toast-text'

  const titleEl = document.createElement('div')
  titleEl.className = 'toast-title'
  titleEl.textContent = item.title

  const msgEl = document.createElement('div')
  msgEl.className = 'toast-message'
  msgEl.textContent = item.message

  textCol.appendChild(titleEl)
  textCol.appendChild(msgEl)
  body.appendChild(textCol)

  if (item.iconDataUrl) {
    const thumbWrap = document.createElement('div')
    thumbWrap.className = 'toast-thumb-wrap'
    const thumb = document.createElement('img')
    thumb.className = 'toast-thumb'
    thumb.src = item.iconDataUrl
    thumb.alt = ''
    thumbWrap.appendChild(thumb)
    body.appendChild(thumbWrap)
  }

  card.appendChild(header)
  card.appendChild(body)

  card.addEventListener('click', () => {
    setHoveredSafe(null)
    window.tarouNotificationOverlay?.click(item.id)
  })
  card.addEventListener('mouseenter', () => {
    setInteractiveSafe(true)
    setHoveredSafe(item.id)
  })
  card.addEventListener('mouseleave', () => {
    if (hoveredId === item.id) {
      setHoveredSafe(null)
    }
  })

  return card
}

function applySnapshot(snapshot: TarouNotificationOverlaySnapshot): void {
  document.documentElement.dataset.theme = snapshot.theme
  if (!rootEl) return

  const nextIds = new Set(snapshot.items.map((item) => item.id))
  for (const [id, el] of cardMap.entries()) {
    if (!nextIds.has(id)) {
      el.remove()
      cardMap.delete(id)
      if (hoveredId === id) {
        setHoveredSafe(null)
      }
    }
  }

  for (const item of snapshot.items) {
    const existing = cardMap.get(item.id)
    const nextCard = createCardElement(item, snapshot.language)
    if (existing) {
      existing.replaceWith(nextCard)
    } else {
      rootEl.appendChild(nextCard)
    }
    cardMap.set(item.id, nextCard)
  }

  if (snapshot.items.length === 0) {
    setHoveredSafe(null)
    setInteractiveSafe(false)
  }
}

document.addEventListener(
  'mousemove',
  (e) => {
    const card = hitTestCard(e.clientX, e.clientY)
    setInteractiveSafe(Boolean(card))
    setHoveredSafe(card?.dataset.notifId ?? null)
  },
  { passive: true },
)

document.documentElement.addEventListener('mouseleave', () => {
  setHoveredSafe(null)
  setInteractiveSafe(false)
})

window.addEventListener('blur', () => {
  setHoveredSafe(null)
  setInteractiveSafe(false)
})

window.tarouNotificationOverlay?.onSnapshot(applySnapshot)
void window.tarouNotificationOverlay?.getSnapshot().then((snapshot) => {
  if (snapshot) {
    applySnapshot(snapshot)
  }
})
