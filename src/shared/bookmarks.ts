export type BookmarkPosition = 'left' | 'right'
export type BookmarkAlign = 'left' | 'center' | 'right'
export type BookmarkMixed = 'yes' | 'no'
export type BookmarkSize = 1 | 2 | 3

export interface BookmarkItem {
  name: string
  url: string
  background: string
  color?: string
  index: number
  parent: number
  keymap: string
}

export interface BookmarkConfig {
  enabled: boolean
  position: BookmarkPosition
  hideDelay: number
  animation: boolean
  margin: number
  size: BookmarkSize
  align: BookmarkAlign
  mixed: BookmarkMixed
  opacity: number
  keymapEnabled: boolean
  hoverBindEnabled: boolean
}

export interface BookmarkState {
  list: BookmarkItem[]
  config: BookmarkConfig
}

export interface BookmarkImportResult {
  ok: boolean
  state: BookmarkState
  warnings: string[]
  error?: string
}

export interface BookmarkExportPayload {
  data: BookmarkItem[]
  config: BookmarkConfig
}

export interface BookmarkOverlayVisibilityState {
  visible: boolean
  topInsetPx: number
}

export const BOOKMARK_PRESET_COLORS: readonly string[] = [
  '#ff972d',
  '#297fc8',
  '#5fc829',
  '#FFEB3B',
  '#c96883',
  '#8dc3dd',
  '#ffffff',
  '#eee3c8',
  '#009688',
  '#4CAF50',
  '#8BC34A',
  '#CDDC39',
  '#FFC107',
  '#FF9800',
  '#FF5722',
  '#607D8B',
]

export const DEFAULT_BOOKMARK_CONFIG: BookmarkConfig = {
  enabled: true,
  position: 'left',
  hideDelay: 0,
  animation: true,
  margin: 100,
  size: 3,
  align: 'left',
  mixed: 'no',
  opacity: 1,
  keymapEnabled: false,
  hoverBindEnabled: false,
}

export const DEFAULT_BOOKMARK_LIST: BookmarkItem[] = [
  { url: '#mypage', name: '首页', index: 3, parent: 0, background: '#297fc8', keymap: '' },
  { url: '#coopraid/offer/null/0/1', name: '共斗', index: 4, parent: 0, background: '#ffeb3b', keymap: '' },
  { url: '#quest/assist/unclaimed', name: '未确认', index: 5, parent: 0, background: '#8dc3dd', keymap: '' },
  { url: '#quest/assist', name: '副本列表', index: 7, parent: 0, background: '#c96883', keymap: '' },
  { url: '#quest/assist_entry_id/0', name: '输入房间', index: 8, parent: 0, background: '#297fc8', keymap: '' },
  { url: '#setting/battle', name: '通知設定', index: 9, parent: 0, background: '#efb983', keymap: '' },
  { url: '#trial_battle', name: '木桩', index: 10, parent: 0, background: '#eee3c8', keymap: '' },
  { url: '#arcarum2', name: '塔罗首页', index: 11, parent: 0, background: '#259a80', keymap: '' },
  { url: '#arcarum3', name: '贤者肉鸽', index: 12, parent: 0, background: '#cddc39', keymap: '' },
  { url: '#shop/exchange/trajectory', name: '水滴', index: 14, parent: 0, background: '#f1dfe4', keymap: '' },
  { url: '#quest/assist/history/1/0/0', name: '履歴', index: 15, parent: 0, background: '#c96883', keymap: '' },
  { url: 'back', name: '后退', index: 17, parent: 0, background: '#ffeb3b', keymap: '' },
  { url: 'reload', name: '刷新', index: 18, parent: 0, background: '#bb1155', keymap: '' },
  { url: '#coopraid', name: '房间', index: 19, parent: 0, background: '#297fc8', keymap: '' },
  { url: '#result/quest/', name: '跳过剧情', index: 20, parent: 0, background: '#ffeb3b', keymap: '' },
]

export const SPECIAL_BOOKMARK_URLS = new Set([
  'reload',
  'back',
  'forward',
  'back&forward',
  'none',
])

const MOUSE_KEYMAP_RE = /^鼠标/

const KEY_SYMBOL_MAP: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  ' ': 'Space',
  Spacebar: 'Space',
}

const NUMPAD_SYMBOL_MAP: Record<string, string> = {
  NumpadAdd: 'Num+',
  NumpadSubtract: 'Num-',
  NumpadMultiply: 'Num*',
  NumpadDivide: 'Num/',
  NumpadDecimal: 'Num.',
  NumpadEnter: 'NumEnter',
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS'])

export interface KeyboardKeyInput {
  key: string
  code?: string
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}

export function describeKeyboardKey(input: KeyboardKeyInput): string {
  const rawKey = typeof input.key === 'string' ? input.key : ''
  const code = typeof input.code === 'string' ? input.code : ''
  if (!rawKey && !code) return ''
  if (MODIFIER_KEYS.has(rawKey)) return ''

  let base = ''
  if (KEY_SYMBOL_MAP[rawKey]) {
    base = KEY_SYMBOL_MAP[rawKey]
  } else if (/^Numpad/.test(code)) {
    base = NUMPAD_SYMBOL_MAP[code] ?? `Num${code.slice('Numpad'.length)}`
  } else if (/^Key[A-Z]$/.test(code)) {
    base = code.slice(3)
  } else if (/^Digit[0-9]$/.test(code)) {
    base = code.slice(5)
  } else if (/^F\d{1,2}$/.test(rawKey)) {
    base = rawKey
  } else if (rawKey.length === 1) {
    base = rawKey.toUpperCase()
  } else {
    base = rawKey || code
  }

  if (!base) return ''

  const parts: string[] = []
  if (input.ctrlKey) parts.push('Ctrl')
  if (input.altKey) parts.push('Alt')
  if (input.shiftKey) parts.push('Shift')
  if (input.metaKey) parts.push('Meta')
  parts.push(base)
  return parts.join('+')
}

export function isUnsupportedMouseKeymap(keymap: string): boolean {
  return MOUSE_KEYMAP_RE.test(keymap.trim())
}

export function sanitizeBookmarkColor(raw: unknown, fallback = '#297fc8'): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed) || /^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return trimmed
  }
  return fallback
}

export function getBookmarkFontColor(hex: string): '#000' | '#fff' {
  const valid = sanitizeBookmarkColor(hex, '#297fc8').slice(1)
  let r: number
  let g: number
  let b: number
  if (valid.length === 6) {
    r = Number.parseInt(valid.slice(0, 2), 16)
    g = Number.parseInt(valid.slice(2, 4), 16)
    b = Number.parseInt(valid.slice(4, 6), 16)
  } else {
    r = Number.parseInt(valid[0] + valid[0], 16)
    g = Number.parseInt(valid[1] + valid[1], 16)
    b = Number.parseInt(valid[2] + valid[2], 16)
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.7 ? '#000' : '#fff'
}

export function sanitizeBookmarkUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (SPECIAL_BOOKMARK_URLS.has(trimmed)) {
    return trimmed
  }
  if (trimmed.startsWith('#')) {
    return trimmed.length > 1 ? trimmed : null
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString()
      }
    } catch {
      return null
    }
  }
  return null
}

export function sortBookmarkList(list: readonly BookmarkItem[]): BookmarkItem[] {
  return [...list].sort((prev, next) => {
    const prevParent = (prev.parent | 0) * 100
    const nextParent = (next.parent | 0) * 100
    return prev.index + prevParent - (next.index + nextParent)
  })
}

export function sanitizeBookmarkItem(
  raw: unknown,
  warnings?: string[],
): BookmarkItem | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const url = sanitizeBookmarkUrl(rec.url)
  if (!url) return null

  const rawName = typeof rec.name === 'string' ? rec.name.trim() : ''
  const name = rawName || url.replace(/^#/, '') || 'NoName'
  const background = sanitizeBookmarkColor(rec.background, '#297fc8')
  const color =
    typeof rec.color === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(rec.color.trim())
      ? rec.color.trim()
      : undefined

  const rawIndex = typeof rec.index === 'number' ? rec.index : Number.parseInt(String(rec.index ?? '1'), 10)
  const index = Number.isFinite(rawIndex) ? Math.max(1, Math.min(100, Math.trunc(rawIndex))) : 1

  const rawParent = typeof rec.parent === 'number' ? rec.parent : Number.parseInt(String(rec.parent ?? '0'), 10)
  const parent = Number.isFinite(rawParent) ? Math.max(0, Math.min(100, Math.trunc(rawParent))) : 0

  let keymap = typeof rec.keymap === 'string' ? rec.keymap.trim() : ''
  if (keymap && isUnsupportedMouseKeymap(keymap)) {
    warnings?.push(`已忽略书签「${name}」的鼠标快捷键「${keymap}」（仅支持键盘快捷键）`)
    keymap = ''
  }

  return color
    ? { name, url, background, color, index, parent, keymap }
    : { name, url, background, index, parent, keymap }
}

export function sanitizeBookmarkConfig(
  raw: unknown,
  warnings?: string[],
): BookmarkConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  if (typeof src.leftClickKey === 'string' && src.leftClickKey.trim()) {
    warnings?.push(`已自动移除违规配置 leftClickKey（${src.leftClickKey.trim()}）：项目严禁模拟点击游戏页面`)
  }

  const enabled = typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_BOOKMARK_CONFIG.enabled
  const position: BookmarkPosition = src.position === 'right' ? 'right' : 'left'

  const rawHideDelay =
    typeof src.hideDelay === 'number'
      ? src.hideDelay
      : Number.parseInt(String(src.hideDelay ?? DEFAULT_BOOKMARK_CONFIG.hideDelay), 10)
  const hideDelay = Number.isFinite(rawHideDelay)
    ? Math.max(-2, Math.min(60, Math.trunc(rawHideDelay)))
    : DEFAULT_BOOKMARK_CONFIG.hideDelay

  const animation =
    typeof src.animation === 'boolean' ? src.animation : DEFAULT_BOOKMARK_CONFIG.animation

  const rawMargin =
    typeof src.margin === 'number'
      ? src.margin
      : Number.parseInt(String(src.margin ?? DEFAULT_BOOKMARK_CONFIG.margin), 10)
  const margin = Number.isFinite(rawMargin)
    ? Math.max(0, Math.min(100, Math.trunc(rawMargin)))
    : DEFAULT_BOOKMARK_CONFIG.margin

  const rawSize =
    typeof src.size === 'number'
      ? src.size
      : Number.parseInt(String(src.size ?? DEFAULT_BOOKMARK_CONFIG.size), 10)
  const size: BookmarkSize =
    rawSize === 1 || rawSize === 2 || rawSize === 3 ? rawSize : DEFAULT_BOOKMARK_CONFIG.size

  const align: BookmarkAlign =
    src.align === 'center' || src.align === 'right' ? src.align : DEFAULT_BOOKMARK_CONFIG.align
  const mixed: BookmarkMixed =
    src.mixed === 'yes' || src.mixed === 'no' ? src.mixed : DEFAULT_BOOKMARK_CONFIG.mixed
  const rawOpacity =
    typeof src.opacity === 'number'
      ? src.opacity
      : Number.parseFloat(String(src.opacity ?? DEFAULT_BOOKMARK_CONFIG.opacity))
  const opacity = Number.isFinite(rawOpacity)
    ? Math.round(Math.max(0.3, Math.min(1, rawOpacity)) * 100) / 100
    : DEFAULT_BOOKMARK_CONFIG.opacity
  const keymapEnabled =
    typeof src.keymapEnabled === 'boolean'
      ? src.keymapEnabled
      : DEFAULT_BOOKMARK_CONFIG.keymapEnabled
  const hoverBindEnabled =
    typeof src.hoverBindEnabled === 'boolean'
      ? src.hoverBindEnabled
      : DEFAULT_BOOKMARK_CONFIG.hoverBindEnabled

  return {
    enabled,
    position,
    hideDelay,
    animation,
    margin,
    size,
    align,
    mixed,
    opacity,
    keymapEnabled,
    hoverBindEnabled,
  }
}

export function sanitizeBookmarkState(
  raw: unknown,
  options?: { fallbackToDefaultsOnEmpty?: boolean; warnings?: string[] },
): BookmarkState {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawList = Array.isArray(src.list)
    ? src.list
    : Array.isArray(src.data)
      ? src.data
      : null

  const list: BookmarkItem[] = []
  if (rawList) {
    for (const entry of rawList) {
      const sanitized = sanitizeBookmarkItem(entry, options?.warnings)
      if (sanitized) list.push(sanitized)
    }
  }

  const finalList =
    rawList === null || (options?.fallbackToDefaultsOnEmpty && list.length === 0)
      ? DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item }))
      : sortBookmarkList(list)

  const config = sanitizeBookmarkConfig(src.config, options?.warnings)

  return {
    list: finalList,
    config,
  }
}

export function resolveBookmarkNavigationUrl(
  bookmarkUrl: string,
  currentPageUrl: string,
): { kind: 'action'; action: 'reload' | 'back' | 'forward' | 'back&forward' | 'none' } | { kind: 'url'; url: string } | null {
  const cleaned = sanitizeBookmarkUrl(bookmarkUrl)
  if (!cleaned) return null

  if (
    cleaned === 'reload' ||
    cleaned === 'back' ||
    cleaned === 'forward' ||
    cleaned === 'back&forward' ||
    cleaned === 'none'
  ) {
    return { kind: 'action', action: cleaned }
  }

  if (cleaned.startsWith('#')) {
    let origin = 'https://game.granbluefantasy.jp'
    try {
      const parsed = new URL(currentPageUrl)
      const host = parsed.hostname.toLowerCase()
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        (host === 'game.granbluefantasy.jp' ||
          host.endsWith('.granbluefantasy.jp') ||
          host === 'gbf.game.mbga.jp')
      ) {
        origin = parsed.origin
      }
    } catch {
      // Fall back to default GBF origin
    }
    return { kind: 'url', url: `${origin}/${cleaned}` }
  }

  return { kind: 'url', url: cleaned }
}

export function getBookmarkItemOuterWidth(size: BookmarkSize): number {
  if (size === 1) return 74
  if (size === 3) return 56
  return 62
}
