import { DEFAULT_GAME_ENTRY, resolveGBFGameOrigin, type AppLanguage, type GameEntryId } from './types'

export type BookmarkPosition = 'left' | 'right'
export type BookmarkAlign = 'left' | 'center' | 'right'
export type BookmarkMixed = 'yes' | 'no'
export type BookmarkSize = 1 | 2 | 3 | 4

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
  customWidth: number
  customHeight: number
  followGameZoom: boolean
  scale: number
  align: BookmarkAlign
  mixed: BookmarkMixed
  opacity: number
  keymapEnabled: boolean
  hoverBindEnabled: boolean
  reloadOnSameUrl: boolean
}

export interface BookmarkState {
  list: BookmarkItem[]
  config: BookmarkConfig
}

export interface BookmarkOverlayState extends BookmarkState {
  effectiveScale?: number
  language?: AppLanguage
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

export const MIN_BOOKMARK_SCALE = 0.5
export const MAX_BOOKMARK_SCALE = 2.5
export const MIN_BOOKMARK_EFFECTIVE_SCALE = 0.5
export const MAX_BOOKMARK_EFFECTIVE_SCALE = 3.5
export const MIN_BOOKMARK_CUSTOM_WIDTH = 40
export const MAX_BOOKMARK_CUSTOM_WIDTH = 120
export const MIN_BOOKMARK_CUSTOM_HEIGHT = 16
export const MAX_BOOKMARK_CUSTOM_HEIGHT = 48
export const MIN_BOOKMARK_OPACITY = 0
export const MAX_BOOKMARK_OPACITY = 1

export const DEFAULT_BOOKMARK_CONFIG: BookmarkConfig = {
  enabled: true,
  position: 'left',
  hideDelay: -1,
  animation: true,
  margin: 13,
  size: 3,
  customWidth: 62,
  customHeight: 24,
  followGameZoom: true,
  scale: 1,
  align: 'left',
  mixed: 'no',
  opacity: 1,
  keymapEnabled: true,
  hoverBindEnabled: true,
  reloadOnSameUrl: true,
}

interface DefaultBookmarkPreset {
  url: string
  index: number
  parent: number
  background: string
  keymap: string
  names: Record<AppLanguage, string>
  aliases?: readonly string[]
}

const DEFAULT_BOOKMARK_PRESETS: readonly DefaultBookmarkPreset[] = [
  {
    url: '#mypage',
    index: 3,
    parent: 0,
    background: '#297fc8',
    keymap: '',
    names: { zh: '首页', ja: 'ホーム', en: 'Home' },
    aliases: ['マイページ'],
  },
  {
    url: '#coopraid/offer/null/0/1',
    index: 4,
    parent: 0,
    background: '#ffeb3b',
    keymap: '',
    names: { zh: '共斗', ja: '共闘', en: 'Co-op' },
  },
  {
    url: '#quest/assist/unclaimed',
    index: 5,
    parent: 0,
    background: '#8dc3dd',
    keymap: '',
    names: { zh: '未确认', ja: '未確認', en: 'Pending' },
    aliases: ['Unclaimed'],
  },
  {
    url: '#quest/assist',
    index: 7,
    parent: 0,
    background: '#c96883',
    keymap: 'Z',
    names: { zh: '副本列表', ja: '救援', en: 'Raids' },
    aliases: ['マルチ'],
  },
  {
    url: '#quest/assist_entry_id/0',
    index: 8,
    parent: 0,
    background: '#297fc8',
    keymap: '',
    names: { zh: '输入房间', ja: 'ID参戦', en: 'Raid ID' },
  },
  {
    url: '#setting/battle',
    index: 9,
    parent: 0,
    background: '#efb983',
    keymap: '',
    names: { zh: '通知设置', ja: '通知設定', en: 'Settings' },
  },
  {
    url: '#trial_battle',
    index: 10,
    parent: 0,
    background: '#eee3c8',
    keymap: '',
    names: { zh: '木桩', ja: '木人', en: 'Trial' },
    aliases: ['トライアル'],
  },
  {
    url: '#arcarum2',
    index: 11,
    parent: 0,
    background: '#259a80',
    keymap: '',
    names: { zh: '塔罗首页', ja: '転世', en: 'Arcarum' },
    aliases: ['アーカルム'],
  },
  {
    url: '#arcarum3',
    index: 12,
    parent: 0,
    background: '#cddc39',
    keymap: '',
    names: { zh: '贤者肉鸽', ja: '砂箱', en: 'Sandbox' },
  },
  {
    url: '#shop/exchange/trajectory',
    index: 14,
    parent: 0,
    background: '#f1dfe4',
    keymap: '',
    names: { zh: '水滴', ja: '軌跡の雫', en: 'Drops' },
  },
  {
    url: '#quest/assist/history/1/0/0',
    index: 15,
    parent: 0,
    background: '#c96883',
    keymap: '',
    names: { zh: '履历', ja: '履歴', en: 'History' },
  },
  {
    url: 'back',
    index: 17,
    parent: 0,
    background: '#ffeb3b',
    keymap: '',
    names: { zh: '后退', ja: '戻る', en: 'Back' },
  },
  {
    url: 'reload',
    index: 18,
    parent: 0,
    background: '#bb1155',
    keymap: '',
    names: { zh: '刷新', ja: 'リロード', en: 'Reload' },
    aliases: ['更新'],
  },
  {
    url: '#coopraid',
    index: 19,
    parent: 0,
    background: '#297fc8',
    keymap: '',
    names: { zh: '房间', ja: 'ルーム', en: 'Room' },
  },
  {
    url: '#result/quest/',
    index: 20,
    parent: 0,
    background: '#ffeb3b',
    keymap: '',
    names: { zh: '跳过剧情', ja: 'スキップ', en: 'Skip' },
  },
]

const PRESET_LOOKUP_BY_URL = new Map<
  string,
  { names: Record<AppLanguage, string>; knownNames: Set<string> }
>(
  DEFAULT_BOOKMARK_PRESETS.map((preset) => [
    preset.url,
    {
      names: preset.names,
      knownNames: new Set([
        preset.names.zh,
        preset.names.ja,
        preset.names.en,
        ...(preset.aliases ?? []),
      ]),
    },
  ]),
)

export function getDefaultBookmarkList(language: AppLanguage = 'zh'): BookmarkItem[] {
  return DEFAULT_BOOKMARK_PRESETS.map((preset) => ({
    url: preset.url,
    name: preset.names[language] ?? preset.names.zh,
    index: preset.index,
    parent: preset.parent,
    background: preset.background,
    keymap: preset.keymap,
  }))
}

/**
 * Translates preset bookmarks whose names still match any built-in default
 * language entry, while leaving user-renamed or custom bookmarks untouched.
 */
export function localizeDefaultBookmarks(
  list: readonly BookmarkItem[],
  language: AppLanguage,
): { list: BookmarkItem[]; changed: boolean } {
  let changed = false
  const nextList = list.map((item) => {
    const preset = PRESET_LOOKUP_BY_URL.get(item.url)
    if (!preset || !preset.knownNames.has(item.name)) {
      return { ...item }
    }
    const targetName = preset.names[language] ?? preset.names.zh
    if (targetName === item.name) {
      return { ...item }
    }
    changed = true
    return { ...item, name: targetName }
  })
  return { list: nextList, changed }
}

export const DEFAULT_BOOKMARK_LIST: BookmarkItem[] = getDefaultBookmarkList('zh')

export const SPECIAL_BOOKMARK_URLS = new Set([
  'reload',
  'back',
  'forward',
  'back&forward',
  'none',
])

const MOUSE_KEYMAP_RE = /^鼠标/
const SUPPORTED_MOUSE_KEYMAP_RE =
  /^(?:(?:Ctrl|Alt|Shift|Meta)\+)*(?:鼠标中键|鼠标侧键1|鼠标侧键2)$/

export const MOUSE_BUTTON_NAMES: Record<number, string> = {
  1: '鼠标中键',
  3: '鼠标侧键1',
  4: '鼠标侧键2',
}

export interface MouseButtonInput {
  button: number
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}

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

export function describeMouseButton(input: MouseButtonInput): string {
  const base = MOUSE_BUTTON_NAMES[input.button]
  if (!base) return ''

  const parts: string[] = []
  if (input.ctrlKey) parts.push('Ctrl')
  if (input.altKey) parts.push('Alt')
  if (input.shiftKey) parts.push('Shift')
  if (input.metaKey) parts.push('Meta')
  parts.push(base)
  return parts.join('+')
}

export function isSupportedMouseKeymap(keymap: string): boolean {
  return SUPPORTED_MOUSE_KEYMAP_RE.test(keymap.trim())
}

export function isUnsupportedMouseKeymap(keymap: string): boolean {
  const trimmed = keymap.trim()
  return MOUSE_KEYMAP_RE.test(trimmed) && !isSupportedMouseKeymap(trimmed)
}

export function formatBookmarkKeymapLabel(
  keymap: string,
  language: AppLanguage = 'zh',
): string {
  const trimmed = keymap.trim()
  if (!trimmed) return ''
  if (language === 'en') {
    return trimmed
      .replace(/鼠标中键/g, 'Mouse Middle')
      .replace(/鼠标侧键1/g, 'Mouse Lower Side')
      .replace(/鼠标侧键2/g, 'Mouse Upper Side')
  }
  if (language === 'ja') {
    return trimmed
      .replace(/鼠标中键/g, 'マウス中ボタン')
      .replace(/鼠标侧键1/g, 'マウス下側ボタン')
      .replace(/鼠标侧键2/g, 'マウス上側ボタン')
  }
  return trimmed
    .replace(/鼠标中键/g, '鼠标中键')
    .replace(/鼠标侧键1/g, '鼠标下侧键')
    .replace(/鼠标侧键2/g, '鼠标上侧键')
}

export function formatBookmarkKeymapBadge(
  keymap: string,
  language: AppLanguage = 'zh',
): string {
  const trimmed = keymap.trim()
  if (!trimmed) return ''
  if (language === 'en') {
    return trimmed
      .replace(/鼠标中键/g, 'Mid')
      .replace(/鼠标侧键1/g, 'Side↓')
      .replace(/鼠标侧键2/g, 'Side↑')
  }
  if (language === 'ja') {
    return trimmed
      .replace(/鼠标中键/g, '中')
      .replace(/鼠标侧键1/g, '下側')
      .replace(/鼠标侧键2/g, '上側')
  }
  return trimmed
    .replace(/鼠标中键/g, '中键')
    .replace(/鼠标侧键1/g, '下侧')
    .replace(/鼠标侧键2/g, '上侧')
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

/**
 * Assigns a keymap to `targetIndex` and clears the same keymap from any other
 * bookmark in the list so each shortcut maps to at most one bookmark.
 */
export function assignBookmarkKeymap(
  list: readonly BookmarkItem[],
  targetIndex: number,
  keymap: string,
): BookmarkItem[] {
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= list.length) {
    return list.map((item) => ({ ...item }))
  }
  const cleaned = keymap.trim()
  return list.map((item, idx) => {
    if (idx === targetIndex) {
      return { ...item, keymap: cleaned }
    }
    if (cleaned && item.keymap.trim() === cleaned) {
      return { ...item, keymap: '' }
    }
    return { ...item }
  })
}

/**
 * Keeps the first occurrence of each non-empty keymap and clears subsequent
 * duplicates (preserving `.find()` trigger precedence).
 */
function formatDuplicateKeymapWarning(
  name: string,
  keymap: string,
  language: AppLanguage,
): string {
  switch (language) {
    case 'ja':
      return `ブックマーク「${name}」の重複ショートカット「${keymap}」を解除しました`
    case 'en':
      return `Cleared duplicate shortcut "${keymap}" on bookmark "${name}"`
    default:
      return `已清除书签「${name}」的重复快捷键「${keymap}」`
  }
}

function formatUnsupportedMouseKeymapWarning(
  name: string,
  keymap: string,
  language: AppLanguage,
): string {
  switch (language) {
    case 'ja':
      return `ブックマーク「${name}」の非対応マウスボタン「${keymap}」を無視しました（キーボードおよび中クリック・戻る/進むボタンのみ対応）`
    case 'en':
      return `Ignored unsupported mouse shortcut "${keymap}" on bookmark "${name}" (only keyboard keys and middle/side mouse buttons are supported)`
    default:
      return `已忽略书签「${name}」的不支持鼠标按键「${keymap}」（仅支持键盘按键及鼠标中键/上侧键/下侧键）`
  }
}

function formatDisallowedLeftClickKeyWarning(
  leftClickKey: string,
  language: AppLanguage,
): string {
  switch (language) {
    case 'ja':
      return `禁止設定 leftClickKey（${leftClickKey}）を自動削除しました：ゲームページへの疑似クリックは禁止されています`
    case 'en':
      return `Removed disallowed config leftClickKey (${leftClickKey}): simulated clicks on game pages are prohibited`
    default:
      return `已自动移除违规配置 leftClickKey（${leftClickKey}）：项目严禁模拟点击游戏页面`
  }
}

export function deduplicateBookmarkKeymaps(
  list: readonly BookmarkItem[],
  warnings?: string[],
  language: AppLanguage = 'zh',
): BookmarkItem[] {
  const seen = new Set<string>()
  return list.map((item) => {
    const cleaned = item.keymap.trim()
    if (!cleaned) {
      return item.keymap === '' ? { ...item } : { ...item, keymap: '' }
    }
    if (seen.has(cleaned)) {
      warnings?.push(formatDuplicateKeymapWarning(item.name, cleaned, language))
      return { ...item, keymap: '' }
    }
    seen.add(cleaned)
    return item.keymap === cleaned ? { ...item } : { ...item, keymap: cleaned }
  })
}

export function sanitizeBookmarkItem(
  raw: unknown,
  warnings?: string[],
  language: AppLanguage = 'zh',
): BookmarkItem | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const url = sanitizeBookmarkUrl(rec.url)
  if (!url) return null

  const rawName = typeof rec.name === 'string' ? rec.name.trim() : ''
  const name = rawName || url.replace(/^#/, '') || 'NoName'
  const background = sanitizeBookmarkColor(rec.background, '#297fc8')
  const color =
    typeof rec.color === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rec.color.trim())
      ? rec.color.trim()
      : undefined

  const rawIndex = typeof rec.index === 'number' ? rec.index : Number.parseInt(String(rec.index ?? '1'), 10)
  const index = Number.isFinite(rawIndex) ? Math.max(1, Math.min(100, Math.trunc(rawIndex))) : 1

  const rawParent = typeof rec.parent === 'number' ? rec.parent : Number.parseInt(String(rec.parent ?? '0'), 10)
  const parent = Number.isFinite(rawParent) ? Math.max(0, Math.min(100, Math.trunc(rawParent))) : 0

  let keymap = typeof rec.keymap === 'string' ? rec.keymap.trim() : ''
  keymap = keymap
    .replace(/鼠标下侧键/g, '鼠标侧键1')
    .replace(/鼠标上侧键/g, '鼠标侧键2')
  if (keymap && isUnsupportedMouseKeymap(keymap)) {
    warnings?.push(formatUnsupportedMouseKeymapWarning(name, keymap, language))
    keymap = ''
  }

  return color
    ? { name, url, background, color, index, parent, keymap }
    : { name, url, background, index, parent, keymap }
}

export function sanitizeBookmarkConfig(
  raw: unknown,
  warnings?: string[],
  language: AppLanguage = 'zh',
): BookmarkConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  if (typeof src.leftClickKey === 'string' && src.leftClickKey.trim()) {
    warnings?.push(formatDisallowedLeftClickKeyWarning(src.leftClickKey.trim(), language))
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
    rawSize === 1 || rawSize === 2 || rawSize === 3 || rawSize === 4
      ? rawSize
      : DEFAULT_BOOKMARK_CONFIG.size

  const clampCustomDimension = (
    raw: unknown,
    fallback: number,
    min: number,
    max: number,
  ): number => {
    const parsed =
      typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? fallback), 10)
    return Number.isFinite(parsed)
      ? Math.max(min, Math.min(max, Math.trunc(parsed)))
      : fallback
  }
  const customWidth = clampCustomDimension(
    src.customWidth,
    DEFAULT_BOOKMARK_CONFIG.customWidth,
    MIN_BOOKMARK_CUSTOM_WIDTH,
    MAX_BOOKMARK_CUSTOM_WIDTH,
  )
  const customHeight = clampCustomDimension(
    src.customHeight,
    DEFAULT_BOOKMARK_CONFIG.customHeight,
    MIN_BOOKMARK_CUSTOM_HEIGHT,
    MAX_BOOKMARK_CUSTOM_HEIGHT,
  )

  const followGameZoom =
    typeof src.followGameZoom === 'boolean'
      ? src.followGameZoom
      : DEFAULT_BOOKMARK_CONFIG.followGameZoom

  const rawScale =
    typeof src.scale === 'number'
      ? src.scale
      : Number.parseFloat(String(src.scale ?? DEFAULT_BOOKMARK_CONFIG.scale))
  const scale = Number.isFinite(rawScale)
    ? Math.round(Math.max(MIN_BOOKMARK_SCALE, Math.min(MAX_BOOKMARK_SCALE, rawScale)) * 100) / 100
    : DEFAULT_BOOKMARK_CONFIG.scale

  const align: BookmarkAlign =
    src.align === 'center' || src.align === 'right' ? src.align : DEFAULT_BOOKMARK_CONFIG.align
  const mixed: BookmarkMixed =
    src.mixed === 'yes' || src.mixed === 'no' ? src.mixed : DEFAULT_BOOKMARK_CONFIG.mixed
  const rawOpacity =
    typeof src.opacity === 'number'
      ? src.opacity
      : Number.parseFloat(String(src.opacity ?? DEFAULT_BOOKMARK_CONFIG.opacity))
  const opacity = Number.isFinite(rawOpacity)
    ? Math.round(Math.max(MIN_BOOKMARK_OPACITY, Math.min(MAX_BOOKMARK_OPACITY, rawOpacity)) * 100) / 100
    : DEFAULT_BOOKMARK_CONFIG.opacity
  const keymapEnabled =
    typeof src.keymapEnabled === 'boolean'
      ? src.keymapEnabled
      : DEFAULT_BOOKMARK_CONFIG.keymapEnabled
  const hoverBindEnabled =
    typeof src.hoverBindEnabled === 'boolean'
      ? src.hoverBindEnabled
      : DEFAULT_BOOKMARK_CONFIG.hoverBindEnabled
  const reloadOnSameUrl =
    typeof src.reloadOnSameUrl === 'boolean'
      ? src.reloadOnSameUrl
      : DEFAULT_BOOKMARK_CONFIG.reloadOnSameUrl

  return {
    enabled,
    position,
    hideDelay,
    animation,
    margin,
    size,
    customWidth,
    customHeight,
    followGameZoom,
    scale,
    align,
    mixed,
    opacity,
    keymapEnabled,
    hoverBindEnabled,
    reloadOnSameUrl,
  }
}

export function buildBookmarkConfigPatch(
  patch: Partial<BookmarkConfig>,
): Partial<BookmarkConfig> {
  return {
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.position !== undefined ? { position: patch.position } : {}),
    ...(patch.hideDelay !== undefined ? { hideDelay: Number(patch.hideDelay) } : {}),
    ...(patch.animation !== undefined ? { animation: Boolean(patch.animation) } : {}),
    ...(patch.margin !== undefined ? { margin: Number(patch.margin) } : {}),
    ...(patch.size !== undefined ? { size: patch.size } : {}),
    ...(patch.customWidth !== undefined ? { customWidth: Number(patch.customWidth) } : {}),
    ...(patch.customHeight !== undefined ? { customHeight: Number(patch.customHeight) } : {}),
    ...(patch.followGameZoom !== undefined
      ? { followGameZoom: Boolean(patch.followGameZoom) }
      : {}),
    ...(patch.scale !== undefined ? { scale: Number(patch.scale) } : {}),
    ...(patch.align !== undefined ? { align: patch.align } : {}),
    ...(patch.mixed !== undefined ? { mixed: patch.mixed } : {}),
    ...(patch.opacity !== undefined ? { opacity: Number(patch.opacity) } : {}),
    ...(patch.keymapEnabled !== undefined ? { keymapEnabled: Boolean(patch.keymapEnabled) } : {}),
    ...(patch.hoverBindEnabled !== undefined
      ? { hoverBindEnabled: Boolean(patch.hoverBindEnabled) }
      : {}),
    ...(patch.reloadOnSameUrl !== undefined
      ? { reloadOnSameUrl: Boolean(patch.reloadOnSameUrl) }
      : {}),
  }
}

export function sanitizeBookmarkState(
  raw: unknown,
  options?: { fallbackToDefaultsOnEmpty?: boolean; warnings?: string[]; language?: AppLanguage },
): BookmarkState {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawList = Array.isArray(src.list)
    ? src.list
    : Array.isArray(src.data)
      ? src.data
      : null

  const language = options?.language ?? 'zh'
  const list: BookmarkItem[] = []
  if (rawList) {
    for (const entry of rawList) {
      const sanitized = sanitizeBookmarkItem(entry, options?.warnings, language)
      if (sanitized) list.push(sanitized)
    }
  }

  const finalList =
    rawList === null || (options?.fallbackToDefaultsOnEmpty && list.length === 0)
      ? getDefaultBookmarkList(language)
      : deduplicateBookmarkKeymaps(sortBookmarkList(list), options?.warnings, language)

  const config = sanitizeBookmarkConfig(src.config, options?.warnings, language)

  return {
    list: finalList,
    config,
  }
}

export function resolveBookmarkNavigationUrl(
  bookmarkUrl: string,
  currentPageUrl: string,
  fallbackEntry: GameEntryId = DEFAULT_GAME_ENTRY,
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
    const origin = resolveGBFGameOrigin(currentPageUrl, fallbackEntry)
    return { kind: 'url', url: `${origin}/${cleaned}` }
  }

  return { kind: 'url', url: cleaned }
}

/**
 * Returns true if any active bookmark (`url` non-empty and not `'none'`) other
 * than `'reload'` is bound to `keymap`. Used to disable the built-in Windows F5
 * reload when the user assigned F5 to another bookmark.
 */
export function hasNonReloadBookmarkKeymap(
  list: readonly BookmarkItem[],
  keymap: string,
): boolean {
  const target = keymap.trim()
  if (!target) return false
  return list.some((item) => {
    const url = item.url.trim()
    if (!url || url === 'none' || url === 'reload') return false
    return item.keymap.trim() === target
  })
}

export function getBookmarkItemOuterWidth(
  size: BookmarkSize,
  customWidth = DEFAULT_BOOKMARK_CONFIG.customWidth,
): number {
  if (size === 4) {
    return Number.isFinite(customWidth)
      ? customWidth
      : DEFAULT_BOOKMARK_CONFIG.customWidth
  }
  if (size === 1) return 74
  if (size === 3) return 56
  return 62
}

// Keeps custom labels visually consistent with the three presets: 21→10, 24→11, 28→12.
export function getBookmarkCustomFontSize(height: number): number {
  const safeHeight =
    typeof height === 'number' && Number.isFinite(height)
      ? height
      : DEFAULT_BOOKMARK_CONFIG.customHeight
  return Math.max(8, Math.min(16, Math.round(4 + (safeHeight * 2) / 7)))
}

export function computeBookmarkEffectiveScale(
  config: Pick<BookmarkConfig, 'followGameZoom' | 'scale'>,
  gameScale = 1,
): number {
  const safeGameScale =
    typeof gameScale === 'number' && Number.isFinite(gameScale) && gameScale > 0 ? gameScale : 1
  const base = config.followGameZoom ? safeGameScale : 1
  const userScale =
    typeof config.scale === 'number' && Number.isFinite(config.scale)
      ? Math.max(MIN_BOOKMARK_SCALE, Math.min(MAX_BOOKMARK_SCALE, config.scale))
      : DEFAULT_BOOKMARK_CONFIG.scale
  const combined = Math.max(
    MIN_BOOKMARK_EFFECTIVE_SCALE,
    Math.min(MAX_BOOKMARK_EFFECTIVE_SCALE, base * userScale),
  )
  return Math.round(combined * 1000) / 1000
}

export function computeBookmarkOverlayStripWidth(
  size: BookmarkSize,
  effectiveScale: number,
  maxClipWidth: number,
  customWidth?: number,
): number {
  const safeScale =
    typeof effectiveScale === 'number' && Number.isFinite(effectiveScale) && effectiveScale > 0
      ? effectiveScale
      : 1
  const outerWidth = getBookmarkItemOuterWidth(size, customWidth) * safeScale
  const desiredWidth = Math.max(150, Math.ceil(outerWidth + 48 * Math.max(1, safeScale)))
  return Math.min(Math.max(1, Math.round(maxClipWidth)), desiredWidth)
}
