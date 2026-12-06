import 'virtual:platform-fonts'

declare global {
  interface Window {
    tabOverflowMenu?: {
      select(id: string): void
      close(): void
    }
  }
}

interface TabOverflowItem {
  id: string
  label: string
}

const ICONS: Record<string, string> = {
  tarou:
    '<path d="M4 12.2 4.3 5.7c.1-1.4 1.4-1.8 2.4-.8L8.6 6.8a9.8 9.8 0 0 1 6.8 0l1.9-1.9c1-1 2.3-.6 2.4.8L20 12.2c0 4.6-3.4 7.8-8 7.8s-8-3.2-8-7.8Z"/>',
  accelerator:
    '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  bookmarks: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  floatingBall: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>',
  settings:
    '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>',
  accounts:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  experimental:
    '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  reloadTarou:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  manageTarou:
    '<circle cx="18" cy="18" r="3"/><path d="M10.3 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v3.3"/><path d="m21.7 19.4-.9-.3"/><path d="m15.2 16.9-.9-.3"/><path d="m16.6 21.7.3-.9"/><path d="m19.1 15.2.3-.9"/><path d="m19.6 21.7-.4-1"/><path d="m16.8 15.3-.4-1"/><path d="m14.3 19.6 1-.4"/><path d="m20.7 16.8 1-.4"/>',
  backToTarou: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
}

const params = new URLSearchParams(window.location.search)
const theme = params.get('theme')
if (theme === 'dark') {
  document.documentElement.classList.add('dark')
}

let items: TabOverflowItem[] = []
try {
  const parsed: unknown = JSON.parse(params.get('items') ?? '[]')
  if (Array.isArray(parsed)) {
    items = parsed.filter(
      (item): item is TabOverflowItem =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as TabOverflowItem).id === 'string' &&
        typeof (item as TabOverflowItem).label === 'string',
    )
  }
} catch {
  items = []
}

const root = document.getElementById('tab-overflow-menu')

if (root) {
  for (const item of items) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'tab-overflow-item'
    button.setAttribute('role', 'menuitem')
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[item.id] ?? ''}</svg>`

    const label = document.createElement('span')
    label.className = 'label'
    label.textContent = item.label
    button.appendChild(label)

    button.addEventListener('click', () => {
      window.tabOverflowMenu?.select(item.id)
    })
    root.appendChild(button)
  }

}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    window.tabOverflowMenu?.close()
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const buttons = Array.from(root?.querySelectorAll<HTMLButtonElement>('.tab-overflow-item') ?? [])
  if (buttons.length === 0) return
  event.preventDefault()
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const next =
    current < 0
      ? delta > 0
        ? 0
        : buttons.length - 1
      : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus()
})
