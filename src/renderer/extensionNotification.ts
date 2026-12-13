import 'virtual:platform-fonts'
import type {
  ExtensionNotificationItem,
  ExtensionNotificationOverlaySnapshot,
} from '@shared/extensionNotification'
import type { AppLanguage } from '@shared/types'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    extensionNotificationOverlay?: {
      getSnapshot(): Promise<ExtensionNotificationOverlaySnapshot | null>
      onSnapshot(cb: (snapshot: ExtensionNotificationOverlaySnapshot) => void): () => void
      dismiss(id: string): void
      click(id: string): void
      setHover(id: string | null): void
      setInteractive(interactive: boolean): void
    }
  }
}

interface CardRefs {
  sourceName: string
  title: string
  message: string
  iconDataUrl: string
  badgeIconDataUrl: string
  language: AppLanguage
  sourceEl: HTMLDivElement
  sourceNameEl: HTMLSpanElement
  timeEl: HTMLSpanElement
  closeBtn: HTMLButtonElement
  bodyEl: HTMLDivElement
  titleEl: HTMLDivElement
  msgEl: HTMLDivElement
  badgeImg: HTMLImageElement | null
  thumbWrap: HTMLDivElement | null
  thumbImg: HTMLImageElement | null
}

const rootEl = document.getElementById('toast-root') as HTMLDivElement | null
const cardMap = new Map<string, HTMLDivElement>()
const cardRefsMap = new WeakMap<HTMLDivElement, CardRefs>()
let lastInteractive = false
let hoveredId: string | null = null

function formatCloseTitle(language: AppLanguage): string {
  if (language === 'en') return 'Close'
  if (language === 'ja') return '閉じる'
  return '关闭'
}

function formatJustNowLabel(language: AppLanguage): string {
  if (language === 'en') return 'Just now'
  if (language === 'ja') return 'たった今'
  return '现在'
}

function setInteractiveSafe(interactive: boolean): void {
  if (lastInteractive === interactive) return
  lastInteractive = interactive
  window.extensionNotificationOverlay?.setInteractive(interactive)
}

function setHoveredSafe(id: string | null): void {
  if (hoveredId === id) return
  hoveredId = id
  window.extensionNotificationOverlay?.setHover(id)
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

function createCardElement(item: ExtensionNotificationItem, language: AppLanguage): HTMLDivElement {
  const card = document.createElement('div')
  card.className = 'toast-card'
  card.dataset.notifId = item.id

  const header = document.createElement('div')
  header.className = 'toast-header'

  const source = document.createElement('div')
  source.className = 'toast-source'

  let badgeImg: HTMLImageElement | null = null
  const badgeIconDataUrl = item.badgeIconDataUrl ?? ''
  if (badgeIconDataUrl) {
    badgeImg = document.createElement('img')
    badgeImg.className = 'toast-badge-icon'
    badgeImg.src = badgeIconDataUrl
    badgeImg.alt = ''
    source.appendChild(badgeImg)
  }

  const sourceNameText = item.sourceName || 'Extension'
  const sourceName = document.createElement('span')
  sourceName.className = 'toast-source-name'
  sourceName.textContent = sourceNameText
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
  closeBtn.title = formatCloseTitle(language)
  closeBtn.appendChild(buildCloseIcon())
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    setHoveredSafe(null)
    window.extensionNotificationOverlay?.dismiss(item.id)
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

  let thumbWrap: HTMLDivElement | null = null
  let thumbImg: HTMLImageElement | null = null
  const iconDataUrl = item.iconDataUrl ?? ''
  if (iconDataUrl) {
    thumbWrap = document.createElement('div')
    thumbWrap.className = 'toast-thumb-wrap'
    thumbImg = document.createElement('img')
    thumbImg.className = 'toast-thumb'
    thumbImg.src = iconDataUrl
    thumbImg.alt = ''
    thumbWrap.appendChild(thumbImg)
    body.appendChild(thumbWrap)
  }

  card.appendChild(header)
  card.appendChild(body)

  card.addEventListener('click', () => {
    setHoveredSafe(null)
    window.extensionNotificationOverlay?.click(item.id)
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

  cardRefsMap.set(card, {
    sourceName: sourceNameText,
    title: item.title,
    message: item.message,
    iconDataUrl,
    badgeIconDataUrl,
    language,
    sourceEl: source,
    sourceNameEl: sourceName,
    timeEl,
    closeBtn,
    bodyEl: body,
    titleEl,
    msgEl,
    badgeImg,
    thumbWrap,
    thumbImg,
  })

  return card
}

function updateCardElement(
  card: HTMLDivElement,
  item: ExtensionNotificationItem,
  language: AppLanguage,
): HTMLDivElement {
  const refs = cardRefsMap.get(card)
  if (!refs) {
    const replacement = createCardElement(item, language)
    card.replaceWith(replacement)
    return replacement
  }

  const nextSourceName = item.sourceName || 'Extension'
  const nextIconDataUrl = item.iconDataUrl ?? ''
  const nextBadgeIconDataUrl = item.badgeIconDataUrl ?? ''

  if (
    refs.sourceName === nextSourceName &&
    refs.title === item.title &&
    refs.message === item.message &&
    refs.iconDataUrl === nextIconDataUrl &&
    refs.badgeIconDataUrl === nextBadgeIconDataUrl &&
    refs.language === language
  ) {
    return card
  }

  if (refs.sourceName !== nextSourceName) {
    refs.sourceNameEl.textContent = nextSourceName
    refs.sourceName = nextSourceName
  }
  if (refs.title !== item.title) {
    refs.titleEl.textContent = item.title
    refs.title = item.title
  }
  if (refs.message !== item.message) {
    refs.msgEl.textContent = item.message
    refs.message = item.message
  }
  if (refs.language !== language) {
    refs.timeEl.textContent = formatJustNowLabel(language)
    refs.closeBtn.title = formatCloseTitle(language)
    refs.language = language
  }
  if (refs.badgeIconDataUrl !== nextBadgeIconDataUrl) {
    if (nextBadgeIconDataUrl) {
      if (!refs.badgeImg) {
        refs.badgeImg = document.createElement('img')
        refs.badgeImg.className = 'toast-badge-icon'
        refs.badgeImg.alt = ''
        refs.sourceEl.insertBefore(refs.badgeImg, refs.sourceNameEl)
      }
      refs.badgeImg.src = nextBadgeIconDataUrl
    } else if (refs.badgeImg) {
      refs.badgeImg.remove()
      refs.badgeImg = null
    }
    refs.badgeIconDataUrl = nextBadgeIconDataUrl
  }
  if (refs.iconDataUrl !== nextIconDataUrl) {
    if (nextIconDataUrl) {
      if (!refs.thumbWrap || !refs.thumbImg) {
        refs.thumbWrap = document.createElement('div')
        refs.thumbWrap.className = 'toast-thumb-wrap'
        refs.thumbImg = document.createElement('img')
        refs.thumbImg.className = 'toast-thumb'
        refs.thumbImg.alt = ''
        refs.thumbWrap.appendChild(refs.thumbImg)
        refs.bodyEl.appendChild(refs.thumbWrap)
      }
      refs.thumbImg.src = nextIconDataUrl
    } else if (refs.thumbWrap) {
      refs.thumbWrap.remove()
      refs.thumbWrap = null
      refs.thumbImg = null
    }
    refs.iconDataUrl = nextIconDataUrl
  }

  return card
}

function applySnapshot(snapshot: ExtensionNotificationOverlaySnapshot): void {
  if (document.documentElement.dataset.theme !== snapshot.theme) {
    document.documentElement.dataset.theme = snapshot.theme
  }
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

  for (let i = 0; i < snapshot.items.length; i++) {
    const item = snapshot.items[i]
    const existing = cardMap.get(item.id)
    const card = existing
      ? updateCardElement(existing, item, snapshot.language)
      : createCardElement(item, snapshot.language)
    cardMap.set(item.id, card)
    const currentChild = rootEl.children[i] ?? null
    if (currentChild !== card) {
      rootEl.insertBefore(card, currentChild)
    }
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

let receivedPushSnapshot = false
window.extensionNotificationOverlay?.onSnapshot((snapshot) => {
  receivedPushSnapshot = true
  applySnapshot(snapshot)
})
void window.extensionNotificationOverlay?.getSnapshot().then((snapshot) => {
  if (!receivedPushSnapshot && snapshot) {
    applySnapshot(snapshot)
  }
})
