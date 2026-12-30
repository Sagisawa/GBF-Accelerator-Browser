import { isExternalBrowsingUrl } from './addressBar'
import { sanitizeBookmarkCustomIcon, type CustomBookmarkIconKind } from './bookmarkIcons'
import {
  DEFAULT_GAME_ENTRY,
  isGBFGamePageHost,
  resolveGBFGameOrigin,
  type AppLanguage,
  type GameEntryId,
} from './types'

export type BookmarkPosition = 'left' | 'right'
export type BookmarkAlign = 'left' | 'center' | 'right'
export type BookmarkMixed = 'yes' | 'no'
export type BookmarkSize = 1 | 2 | 3 | 4

export type TopBarMoveDirection = 'left' | 'right' | 'start' | 'end'
export type TopBarOverflowMode = 'collapse' | 'scroll'
export type TopBookmarkMenuMode = 'all' | 'overflow' | 'bar' | 'folder' | 'context'

export const DEFAULT_TOP_BAR_OVERFLOW_MODE: TopBarOverflowMode = 'collapse'

export interface BookmarkItem {
  /** Stable identifier used for independent top-bar ordering; optional for legacy JSON compatibility. */
  id?: string
  name: string
  url: string
  background: string
  color?: string
  index: number
  parent: number
  keymap: string
  /** Optional custom vector icon override for non-external bookmarks; omitted means auto-match by URL. */
  icon?: CustomBookmarkIconKind
  /** Whether to show in the floating side overlay (default: true when omitted). */
  showInOverlay?: boolean
  /** Whether to show in the top bookmark bar (default: true for parent===0, false for child items). */
  showInTopBar?: boolean
}

export interface TopBarBookmarkEntry {
  item: BookmarkItem
  originalIndex: number
  hasChildren: boolean
  key: string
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
  /**
   * Optional custom display order for the top bookmark bar, storing stable `BookmarkItem.id`s.
   * Omitted when empty or matching the default order.
   */
  topBarOrder?: string[]
  /**
   * How the top bookmark bar handles items that exceed the available horizontal width:
   * - `'collapse'` (default): Chrome-style whole-item folding into the `>>` overflow menu.
   * - `'scroll'`: legacy horizontal wheel scrolling with an always-visible all-bookmarks `>>` menu.
   * Omitted when equal to the default `'collapse'`.
   */
  topBarOverflowMode?: TopBarOverflowMode
  /**
   * Whether to show semantic icons on floating overlay bookmarks (default: false when omitted).
   */
  showIcons?: boolean
  /**
   * Whether to show corner shortcut badges on floating overlay bookmarks (default: true when omitted).
   */
  showKeymapBadges?: boolean
}

export interface BookmarkState {
  list: BookmarkItem[]
  config: BookmarkConfig
}

export interface BookmarkOverlayState extends BookmarkState {
  effectiveScale?: number
  language?: AppLanguage
  overlayVisible?: boolean
  topSafeInsetPx?: number
  stripWidthPx?: number
}

export interface BookmarkImportOptions {
  /**
   * Controls whether the existing top bookmark bar is kept intact during import:
   * - `false` (default): replace the entire bookmark list & config (used by full backup restore).
   * - `'auto'`: keep the existing top bookmark bar when importing legacy overlay-only exports
   *   (which lack `showInOverlay` / `showInTopBar` / `topBarOrder`), while full exports restore both bars.
   * - `true`: always keep the existing top bookmark bar and only replace floating overlay items & config.
   */
  preserveTopBar?: boolean | 'auto'
}

export interface BookmarkImportResult {
  ok: boolean
  state: BookmarkState
  warnings: string[]
  error?: string
  /** Number of bookmarks loaded from the imported payload (excluding preserved top-bar items). */
  importedCount?: number
  /** True when the existing top bookmark bar was preserved instead of replaced. */
  preservedTopBar?: boolean
}

export const BOOKMARK_EXPORT_SCHEMA_VERSION = 2

export interface BookmarkExportPayload {
  /** Schema version for modern dual-bar exports (2+); omitted in legacy overlay-only exports. */
  schemaVersion?: number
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
export const MIN_BOOKMARK_CUSTOM_WIDTH = 16
export const MAX_BOOKMARK_CUSTOM_WIDTH = 240
export const MIN_BOOKMARK_CUSTOM_HEIGHT = 10
export const MAX_BOOKMARK_CUSTOM_HEIGHT = 96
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
  showInOverlay?: boolean
  showInTopBar?: boolean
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
    showInTopBar: false,
    names: { zh: '首页', ja: 'ホーム', en: 'Home' },
    aliases: ['マイページ'],
  },
  {
    url: '#coopraid/offer/null/0/1',
    index: 4,
    parent: 0,
    background: '#ffeb3b',
    keymap: '',
    showInTopBar: false,
    names: { zh: '共斗', ja: '共闘', en: 'Co-op' },
  },
  {
    url: '#quest/assist/unclaimed',
    index: 5,
    parent: 0,
    background: '#8dc3dd',
    keymap: '',
    showInTopBar: false,
    names: { zh: '未确认', ja: '未確認', en: 'Pending' },
    aliases: ['Unclaimed'],
  },
  {
    url: '#quest/assist',
    index: 7,
    parent: 0,
    background: '#c96883',
    keymap: 'Z',
    showInTopBar: false,
    names: { zh: '副本列表', ja: '救援', en: 'Raids' },
    aliases: ['マルチ'],
  },
  {
    url: '#quest/assist_entry_id/0',
    index: 8,
    parent: 0,
    background: '#297fc8',
    keymap: '',
    showInTopBar: false,
    names: { zh: '输入房间', ja: 'ID参戦', en: 'Raid ID' },
  },
  {
    url: '#setting/battle',
    index: 9,
    parent: 0,
    background: '#efb983',
    keymap: '',
    showInTopBar: false,
    names: { zh: '通知设置', ja: '通知設定', en: 'Settings' },
  },
  {
    url: '#trial_battle',
    index: 10,
    parent: 0,
    background: '#eee3c8',
    keymap: '',
    showInTopBar: false,
    names: { zh: '木桩', ja: '木人', en: 'Trial' },
    aliases: ['トライアル'],
  },
  {
    url: '#arcarum2',
    index: 11,
    parent: 0,
    background: '#259a80',
    keymap: '',
    showInTopBar: false,
    names: { zh: '塔罗首页', ja: '転世', en: 'Arcarum' },
    aliases: ['アーカルム'],
  },
  {
    url: '#arcarum3',
    index: 12,
    parent: 0,
    background: '#cddc39',
    keymap: '',
    showInTopBar: false,
    names: { zh: '贤者肉鸽', ja: '砂箱', en: 'Sandbox' },
  },
  {
    url: '#shop/exchange/trajectory',
    index: 14,
    parent: 0,
    background: '#f1dfe4',
    keymap: '',
    showInTopBar: false,
    names: { zh: '水滴', ja: '軌跡の雫', en: 'Drops' },
  },
  {
    url: '#quest/assist/history/1/0/0',
    index: 15,
    parent: 0,
    background: '#c96883',
    keymap: '',
    showInTopBar: false,
    names: { zh: '履历', ja: '履歴', en: 'History' },
  },
  {
    url: 'back',
    index: 17,
    parent: 0,
    background: '#ffeb3b',
    keymap: '',
    showInTopBar: false,
    names: { zh: '后退', ja: '戻る', en: 'Back' },
  },
  {
    url: 'reload',
    index: 18,
    parent: 0,
    background: '#bb1155',
    keymap: '',
    showInTopBar: false,
    names: { zh: '刷新', ja: 'リロード', en: 'Reload' },
    aliases: ['更新'],
  },
  {
    url: '#coopraid',
    index: 19,
    parent: 0,
    background: '#297fc8',
    keymap: '',
    showInTopBar: false,
    names: { zh: '房间', ja: 'ルーム', en: 'Room' },
  },
  {
    url: '#result/quest/',
    index: 20,
    parent: 0,
    background: '#ffeb3b',
    keymap: '',
    showInTopBar: false,
    names: { zh: '跳过剧情', ja: 'スキップ', en: 'Skip' },
  },
  {
    url: 'https://gbf.wiki/',
    index: 21,
    parent: 0,
    background: '#297fc8',
    keymap: '',
    showInOverlay: false,
    names: { zh: 'GBF Wiki', ja: 'GBF Wiki', en: 'GBF Wiki' },
  },
  {
    url: 'https://gbf.huijiwiki.com/',
    index: 22,
    parent: 0,
    background: '#259a80',
    keymap: '',
    showInOverlay: false,
    names: { zh: 'Huiji Wiki', ja: 'Huiji Wiki', en: 'Huiji Wiki' },
  },
  {
    url: 'https://xn--bck3aza1a2if6kra4ee0hf.gamewith.jp/',
    index: 23,
    parent: 0,
    background: '#ff972d',
    keymap: '',
    showInOverlay: false,
    names: { zh: 'GameWith GBF', ja: 'GameWith GBF', en: 'GameWith GBF' },
  },
  {
    url: 'https://kamigame.jp/%E3%82%B0%E3%83%A9%E3%83%96%E3%83%AB/',
    index: 24,
    parent: 0,
    background: '#c96883',
    keymap: '',
    showInOverlay: false,
    names: { zh: 'Kamigame GBF', ja: 'Kamigame GBF', en: 'Kamigame GBF' },
  },
  {
    url: 'https://bbs.nga.cn/thread.php?fid=560',
    index: 25,
    parent: 0,
    background: '#8dc3dd',
    keymap: '',
    showInOverlay: false,
    names: { zh: 'NGA GBF', ja: 'NGA GBF', en: 'NGA GBF' },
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
    ...(preset.showInOverlay === false ? { showInOverlay: false } : {}),
    ...(preset.showInTopBar === false ? { showInTopBar: false } : {}),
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

const BOOKMARK_ID_RE = /^[a-zA-Z0-9._:-]{1,64}$/
const MAX_TOP_BAR_ORDER_LEN = 200

export function sanitizeBookmarkId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return BOOKMARK_ID_RE.test(trimmed) ? trimmed : undefined
}

export function isBookmarkShownInOverlay(item: Pick<BookmarkItem, 'showInOverlay'>): boolean {
  return item.showInOverlay !== false
}

export function isBookmarkShownInTopBar(
  item: Pick<BookmarkItem, 'parent' | 'showInTopBar'>,
): boolean {
  return typeof item.showInTopBar === 'boolean' ? item.showInTopBar : (item.parent | 0) === 0
}

export function isBookmarkActionUrl(url: string): boolean {
  return url === 'reload' || url === 'back' || url === 'forward' || url === 'back&forward'
}

export function isBookmarkOverlayIconsEnabled(
  config?: Pick<BookmarkConfig, 'showIcons'> | null,
): boolean {
  return config?.showIcons === true
}

export function isBookmarkOverlayKeymapBadgesEnabled(
  config?: Pick<BookmarkConfig, 'showKeymapBadges'> | null,
): boolean {
  return config?.showKeymapBadges !== false
}

export function sanitizeTopBarOverflowMode(raw: unknown): TopBarOverflowMode {
  return raw === 'scroll' ? 'scroll' : DEFAULT_TOP_BAR_OVERFLOW_MODE
}

export function resolveTopBarOverflowMode(
  config?: Pick<BookmarkConfig, 'topBarOverflowMode'> | null,
): TopBarOverflowMode {
  return sanitizeTopBarOverflowMode(config?.topBarOverflowMode)
}

export function sanitizeTopBookmarkMenuMode(raw: unknown): TopBookmarkMenuMode {
  if (
    raw === 'overflow' ||
    raw === 'bar' ||
    raw === 'folder' ||
    raw === 'context' ||
    raw === 'all'
  ) {
    return raw
  }
  return 'all'
}

export function sanitizeOverflowBookmarkIndices(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: number[] = []
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0) continue
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= MAX_TOP_BAR_ORDER_LEN) break
  }
  return out
}

export function sanitizeTopBarOrder(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of raw) {
    const id = sanitizeBookmarkId(entry)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_TOP_BAR_ORDER_LEN) break
  }
  return out.length > 0 ? out : undefined
}

export function ensureBookmarkIds(list: readonly BookmarkItem[]): BookmarkItem[] {
  const used = new Set<string>()
  const next = list.map((item) => {
    const validId = sanitizeBookmarkId(item.id)
    if (validId && !used.has(validId)) {
      used.add(validId)
      return { ...item, id: validId }
    }
    return { ...item, id: undefined }
  })
  return next.map((item) => {
    if (item.id) return item
    const base = `bm-p${item.parent | 0}-i${item.index | 0}`
    let candidate = base
    let seq = 2
    while (used.has(candidate)) {
      candidate = `${base}-${seq}`
      seq += 1
    }
    used.add(candidate)
    return { ...item, id: candidate }
  })
}

export function allocateBookmarkId(list: readonly BookmarkItem[]): string {
  const used = new Set<string>()
  for (const item of list) {
    const id = sanitizeBookmarkId(item.id)
    if (id) used.add(id)
  }
  let seq = 1
  while (used.has(`bm-u${seq}`)) {
    seq += 1
  }
  return `bm-u${seq}`
}

/**
 * Allocates a top-level `index` (1..100) that appends after existing top-level bookmarks
 * rather than filling low gaps (`1`, `2`, `6`, ...), so newly added top-bar-only items
 * appear at the end in insertion order and never hijack low floating-overlay slots.
 */
export function allocateAppendedTopBookmarkIndex(list: readonly BookmarkItem[]): number {
  const used = new Set<number>()
  let maxTop = 0
  for (const item of list) {
    const pid = item.parent | 0
    if (pid !== 0) {
      if (pid >= 1 && pid <= 100) {
        used.add(pid)
      }
      continue
    }
    const idx = Math.trunc(item.index)
    if (idx >= 1 && idx <= 100) {
      used.add(idx)
      if (idx > maxTop) maxTop = idx
    }
  }
  if (maxTop < 100) {
    let candidate = maxTop + 1
    while (candidate <= 100 && used.has(candidate)) {
      candidate += 1
    }
    if (candidate <= 100) return candidate
  }
  for (let i = 1; i <= 100; i += 1) {
    if (!used.has(i)) return i
  }
  return 100
}

/**
 * Keeps the first occurrence of each valid `id` and drops duplicate `id`s on later items
 * (without synthesizing `id`s for legacy items that omit it).
 */
export function deduplicateBookmarkIds(list: readonly BookmarkItem[]): BookmarkItem[] {
  const seen = new Set<string>()
  return list.map((item) => {
    const validId = sanitizeBookmarkId(item.id)
    if (!validId) {
      if (item.id === undefined) return { ...item }
      const next = { ...item }
      delete next.id
      return next
    }
    if (seen.has(validId)) {
      const next = { ...item }
      delete next.id
      return next
    }
    seen.add(validId)
    return item.id === validId ? { ...item } : { ...item, id: validId }
  })
}

export function pruneTopBarOrder(
  list: readonly BookmarkItem[],
  topBarOrder?: readonly string[],
): string[] | undefined {
  if (!Array.isArray(topBarOrder) || topBarOrder.length === 0) return undefined
  const visibleIds = new Set<string>()
  for (const item of list) {
    if (item.id && isBookmarkShownInTopBar(item)) {
      visibleIds.add(item.id)
    }
  }
  const seen = new Set<string>()
  const pruned: string[] = []
  for (const rawId of topBarOrder) {
    const id = sanitizeBookmarkId(rawId)
    if (!id || seen.has(id) || !visibleIds.has(id)) continue
    seen.add(id)
    pruned.push(id)
  }
  return pruned.length > 0 ? pruned : undefined
}

function compareDefaultTopBarEntries(a: TopBarBookmarkEntry, b: TopBarBookmarkEntry): number {
  const aIsChild = (a.item.parent | 0) > 0 ? 1 : 0
  const bIsChild = (b.item.parent | 0) > 0 ? 1 : 0
  if (aIsChild !== bIsChild) return aIsChild - bIsChild
  const aKey = (a.item.parent | 0) * 100 + (a.item.index | 0)
  const bKey = (b.item.parent | 0) * 100 + (b.item.index | 0)
  if (aKey !== bKey) return aKey - bKey
  return a.originalIndex - b.originalIndex
}

export function resolveTopBarBookmarks(
  list: readonly BookmarkItem[],
  topBarOrder?: readonly string[],
): TopBarBookmarkEntry[] {
  const childParents = new Set<number>()
  for (const item of list) {
    if ((item.parent | 0) > 0) {
      childParents.add(item.parent | 0)
    }
  }

  const orderRank = new Map<string, number>()
  if (Array.isArray(topBarOrder)) {
    for (const rawId of topBarOrder) {
      const id = sanitizeBookmarkId(rawId)
      if (id && !orderRank.has(id)) {
        orderRank.set(id, orderRank.size)
      }
    }
  }

  const entries: TopBarBookmarkEntry[] = []
  list.forEach((item, originalIndex) => {
    if (!isBookmarkShownInTopBar(item)) return
    const validId = sanitizeBookmarkId(item.id)
    entries.push({
      item,
      originalIndex,
      hasChildren: (item.parent | 0) === 0 && (item.index | 0) > 0 && childParents.has(item.index | 0),
      key: validId ?? `idx:${originalIndex}`,
    })
  })

  entries.sort((a, b) => {
    const rankA = a.item.id ? orderRank.get(a.item.id) : undefined
    const rankB = b.item.id ? orderRank.get(b.item.id) : undefined
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB
    if (rankA !== undefined) return -1
    if (rankB !== undefined) return 1
    return compareDefaultTopBarEntries(a, b)
  })

  return entries
}

export function isTopBarOrderCustomized(
  list: readonly BookmarkItem[],
  topBarOrder?: readonly string[],
): boolean {
  if (!Array.isArray(topBarOrder) || topBarOrder.length === 0) return false
  const custom = resolveTopBarBookmarks(list, topBarOrder)
  const fallback = resolveTopBarBookmarks(list)
  if (custom.length !== fallback.length) return false
  for (let i = 0; i < custom.length; i += 1) {
    if (custom[i]!.originalIndex !== fallback[i]!.originalIndex) {
      return true
    }
  }
  return false
}

export function extractBookmarkUrlFromPageUrl(rawPageUrl: string): string | null {
  if (typeof rawPageUrl !== 'string') return null
  const trimmed = rawPageUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (isGBFGamePageHost(parsed.hostname)) {
      const hash = parsed.hash && parsed.hash.length > 1 ? parsed.hash : '#mypage'
      return sanitizeBookmarkUrl(hash)
    }
  } catch {
    // Fall through to generic bookmark URL sanitization (e.g. direct #hash input)
  }
  return sanitizeBookmarkUrl(trimmed)
}

export function buildDefaultBookmarkNameForUrl(
  bookmarkUrl: string,
  language: AppLanguage = 'zh',
  pageTitle?: string,
): string {
  const preset = PRESET_LOOKUP_BY_URL.get(bookmarkUrl)
  if (preset) {
    return preset.names[language] ?? preset.names.zh
  }
  const cleanTitle = typeof pageTitle === 'string' ? pageTitle.trim().replace(/\s+/g, ' ') : ''
  if (cleanTitle) {
    return cleanTitle.length > 24 ? cleanTitle.slice(0, 24).trim() : cleanTitle
  }
  if (bookmarkUrl.startsWith('#')) {
    const body = bookmarkUrl.slice(1).replace(/\/+$/, '')
    if (!body) return 'GBF'
    const segments = body.split('/').filter(Boolean)
    const compact = segments.slice(0, 2).join('/')
    return compact.length > 24 ? compact.slice(0, 24) : compact
  }
  try {
    const parsed = new URL(bookmarkUrl)
    const host = parsed.hostname.replace(/^www\./i, '')
    return host || bookmarkUrl
  } catch {
    return bookmarkUrl || 'NoName'
  }
}

const MOUSE_KEYMAP_RE = /(?:^|\+)鼠标/
const SUPPORTED_MOUSE_KEYMAP_RE =
  /^(?:(?:Ctrl|Alt|Shift|Meta)\+)*(?:鼠标中键|鼠标侧键1|鼠标侧键2)$/

export const RIGHT_CLICK_KEYMAP = '鼠标右键'

export interface MouseKeymapOptions {
  allowRightClick?: boolean
}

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
const NUMPAD_NAVIGATION_KEYS = new Set([
  'Insert',
  'End',
  'PageDown',
  'Clear',
  'Home',
  'PageUp',
])

export interface KeyboardKeyInput {
  key: string
  code?: string
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}

const LEGACY_NUMPAD_DIGIT_KEYMAP_RE = /^((?:(?:Ctrl|Alt|Shift|Meta)\+)*)Num([0-9])$/

export function normalizeLegacyNumpadDigitKeymap(keymap: string): string {
  const trimmed = keymap.trim()
  if (!trimmed) return ''
  return trimmed.replace(LEGACY_NUMPAD_DIGIT_KEYMAP_RE, '$1$2')
}

export function describeKeyboardKey(input: KeyboardKeyInput): string {
  const rawKey = typeof input.key === 'string' ? input.key : ''
  const code = typeof input.code === 'string' ? input.code : ''
  if (!rawKey && !code) return ''
  if (MODIFIER_KEYS.has(rawKey)) return ''

  let base = ''
  if (KEY_SYMBOL_MAP[rawKey]) {
    base = KEY_SYMBOL_MAP[rawKey]
  } else if (/^Numpad[0-9]$/.test(code)) {
    base = NUMPAD_NAVIGATION_KEYS.has(rawKey) ? rawKey : code.slice('Numpad'.length)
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

export function describeMouseButton(
  input: MouseButtonInput,
  options?: MouseKeymapOptions,
): string {
  if (input.button === 2) {
    if (
      !options?.allowRightClick ||
      input.ctrlKey ||
      input.altKey ||
      input.shiftKey ||
      input.metaKey
    ) {
      return ''
    }
    return RIGHT_CLICK_KEYMAP
  }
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

export function isSupportedMouseKeymap(
  keymap: string,
  options?: MouseKeymapOptions,
): boolean {
  const trimmed = keymap.trim()
  if (options?.allowRightClick && trimmed === RIGHT_CLICK_KEYMAP) {
    return true
  }
  return SUPPORTED_MOUSE_KEYMAP_RE.test(trimmed)
}

export function isUnsupportedMouseKeymap(
  keymap: string,
  options?: MouseKeymapOptions,
): boolean {
  const trimmed = keymap.trim()
  return MOUSE_KEYMAP_RE.test(trimmed) && !isSupportedMouseKeymap(trimmed, options)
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
      .replace(/鼠标右键/g, 'Mouse Right')
      .replace(/鼠标侧键1/g, 'Mouse Lower Side')
      .replace(/鼠标侧键2/g, 'Mouse Upper Side')
  }
  if (language === 'ja') {
    return trimmed
      .replace(/鼠标中键/g, 'マウス中ボタン')
      .replace(/鼠标右键/g, 'マウス右ボタン')
      .replace(/鼠标侧键1/g, 'マウス下側ボタン')
      .replace(/鼠标侧键2/g, 'マウス上側ボタン')
  }
  return trimmed
    .replace(/鼠标中键/g, '鼠标中键')
    .replace(/鼠标右键/g, '鼠标右键')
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
      .replace(/鼠标右键/g, 'Right')
      .replace(/鼠标侧键1/g, 'Side↓')
      .replace(/鼠标侧键2/g, 'Side↑')
  }
  if (language === 'ja') {
    return trimmed
      .replace(/鼠标中键/g, '中')
      .replace(/鼠标右键/g, '右')
      .replace(/鼠标侧键1/g, '下側')
      .replace(/鼠标侧键2/g, '上側')
  }
  return trimmed
    .replace(/鼠标中键/g, '中键')
    .replace(/鼠标右键/g, '右键')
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
  const cleaned = normalizeLegacyNumpadDigitKeymap(keymap)
  return list.map((item, idx) => {
    if (idx === targetIndex) {
      return { ...item, keymap: cleaned }
    }
    if (cleaned && normalizeLegacyNumpadDigitKeymap(item.keymap) === cleaned) {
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
    const cleaned = normalizeLegacyNumpadDigitKeymap(item.keymap)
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
  keymap = normalizeLegacyNumpadDigitKeymap(
    keymap
      .replace(/鼠标下侧键/g, '鼠标侧键1')
      .replace(/鼠标上侧键/g, '鼠标侧键2'),
  )
  if (keymap && isUnsupportedMouseKeymap(keymap)) {
    warnings?.push(formatUnsupportedMouseKeymapWarning(name, keymap, language))
    keymap = ''
  }

  const id = sanitizeBookmarkId(rec.id)
  const icon = isExternalBrowsingUrl(url) ? undefined : sanitizeBookmarkCustomIcon(rec.icon)
  const showInOverlay = rec.showInOverlay === false ? false : undefined
  const defaultTopBar = parent === 0
  const showInTopBar =
    typeof rec.showInTopBar === 'boolean' && rec.showInTopBar !== defaultTopBar
      ? rec.showInTopBar
      : undefined

  const sanitized: BookmarkItem = {
    ...(id ? { id } : {}),
    name,
    url,
    background,
    ...(color ? { color } : {}),
    index,
    parent,
    keymap,
    ...(icon ? { icon } : {}),
    ...(showInOverlay === false ? { showInOverlay: false } : {}),
    ...(showInTopBar !== undefined ? { showInTopBar } : {}),
  }
  return sanitized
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
  const topBarOrder = sanitizeTopBarOrder(src.topBarOrder)
  const topBarOverflowMode = sanitizeTopBarOverflowMode(src.topBarOverflowMode)
  const showIcons = src.showIcons === true ? true : undefined
  const showKeymapBadges = src.showKeymapBadges === false ? false : undefined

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
    ...(topBarOrder ? { topBarOrder } : {}),
    ...(topBarOverflowMode === 'scroll' ? { topBarOverflowMode: 'scroll' } : {}),
    ...(showIcons === true ? { showIcons: true } : {}),
    ...(showKeymapBadges === false ? { showKeymapBadges: false } : {}),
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
    ...(patch.topBarOrder !== undefined
      ? { topBarOrder: sanitizeTopBarOrder(patch.topBarOrder) ?? [] }
      : {}),
    ...(patch.topBarOverflowMode !== undefined
      ? { topBarOverflowMode: sanitizeTopBarOverflowMode(patch.topBarOverflowMode) }
      : {}),
    ...(patch.showIcons !== undefined ? { showIcons: Boolean(patch.showIcons) } : {}),
    ...(patch.showKeymapBadges !== undefined
      ? { showKeymapBadges: Boolean(patch.showKeymapBadges) }
      : {}),
  }
}

export function reorderTopBarBookmarkList(
  state: BookmarkState,
  fromOriginalIndex: number,
  toTopBarPosition: number,
): BookmarkState {
  const listWithIds = ensureBookmarkIds(state.list)
  const entries = resolveTopBarBookmarks(listWithIds, state.config.topBarOrder)
  const fromPos = entries.findIndex((entry) => entry.originalIndex === fromOriginalIndex)
  if (fromPos === -1 || entries.length <= 1) {
    return {
      list: listWithIds,
      config: { ...state.config, ...(state.config.topBarOrder ? { topBarOrder: [...state.config.topBarOrder] } : {}) },
    }
  }
  const clampedTarget = Math.max(
    0,
    Math.min(entries.length - 1, Math.trunc(Number(toTopBarPosition) || 0)),
  )
  const nextEntries = [...entries]
  const [moved] = nextEntries.splice(fromPos, 1)
  if (moved) {
    nextEntries.splice(clampedTarget, 0, moved)
  }
  const candidateOrder = nextEntries
    .map((entry) => entry.item.id)
    .filter((id): id is string => Boolean(id))
  const nextOrder = isTopBarOrderCustomized(listWithIds, candidateOrder) ? candidateOrder : []
  return {
    list: listWithIds,
    config: sanitizeBookmarkConfig({
      ...state.config,
      topBarOrder: nextOrder,
    }),
  }
}

export function moveTopBarBookmarkInState(
  state: BookmarkState,
  originalIndex: number,
  direction: TopBarMoveDirection,
): BookmarkState {
  const entries = resolveTopBarBookmarks(state.list, state.config.topBarOrder)
  const currentPos = entries.findIndex((entry) => entry.originalIndex === originalIndex)
  if (currentPos === -1 || entries.length <= 1) {
    return {
      list: state.list.map((item) => ({ ...item })),
      config: { ...state.config, ...(state.config.topBarOrder ? { topBarOrder: [...state.config.topBarOrder] } : {}) },
    }
  }
  let targetPos = currentPos
  if (direction === 'left') targetPos = currentPos - 1
  else if (direction === 'right') targetPos = currentPos + 1
  else if (direction === 'start') targetPos = 0
  else if (direction === 'end') targetPos = entries.length - 1
  return reorderTopBarBookmarkList(state, originalIndex, targetPos)
}

export function setBookmarkTopBarVisibleInState(
  state: BookmarkState,
  originalIndex: number,
  visible: boolean,
): BookmarkState {
  if (!Number.isInteger(originalIndex) || originalIndex < 0 || originalIndex >= state.list.length) {
    return {
      list: state.list.map((item) => ({ ...item })),
      config: { ...state.config, ...(state.config.topBarOrder ? { topBarOrder: [...state.config.topBarOrder] } : {}) },
    }
  }
  const listWithIds = ensureBookmarkIds(state.list)
  const target = listWithIds[originalIndex]!
  const defaultVisible = (target.parent | 0) === 0
  const nextTarget: BookmarkItem = { ...target }
  if (visible === defaultVisible) {
    delete nextTarget.showInTopBar
  } else {
    nextTarget.showInTopBar = visible
  }
  listWithIds[originalIndex] = nextTarget

  const hadCustomOrder = Array.isArray(state.config.topBarOrder) && state.config.topBarOrder.length > 0
  let candidateOrder = pruneTopBarOrder(listWithIds, state.config.topBarOrder) ?? []
  if (visible && hadCustomOrder && nextTarget.id && !candidateOrder.includes(nextTarget.id)) {
    candidateOrder = [...candidateOrder, nextTarget.id]
  }
  const nextOrder = isTopBarOrderCustomized(listWithIds, candidateOrder) ? candidateOrder : []
  return {
    list: listWithIds,
    config: sanitizeBookmarkConfig({
      ...state.config,
      topBarOrder: nextOrder,
    }),
  }
}

export function hideTopBarActionBookmarksInState(state: BookmarkState): BookmarkState {
  const nextList = state.list.map((item) => {
    if (!isBookmarkShownInTopBar(item) || !isBookmarkActionUrl(item.url)) {
      return { ...item }
    }
    const nextItem: BookmarkItem = { ...item }
    if ((nextItem.parent | 0) === 0) {
      nextItem.showInTopBar = false
    } else {
      delete nextItem.showInTopBar
    }
    return nextItem
  })
  const pruned = pruneTopBarOrder(nextList, state.config.topBarOrder) ?? []
  const nextOrder = isTopBarOrderCustomized(nextList, pruned) ? pruned : []
  return {
    list: nextList,
    config: sanitizeBookmarkConfig({
      ...state.config,
      topBarOrder: nextOrder,
    }),
  }
}

/**
 * Detects legacy overlay-only bookmark exports (such as the classic GBF bookmark userscript's
 * `GBF-Bookmark-Config.json` or pre-top-bar exports) that carry no top-bar visibility or ordering
 * metadata (`showInOverlay`, `showInTopBar`, `config.topBarOrder`).
 */
export function isLegacyOverlayOnlyBookmarkPayload(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false
  const rec = raw as Record<string, unknown>
  if (
    typeof rec.schemaVersion === 'number' &&
    Number.isFinite(rec.schemaVersion) &&
    rec.schemaVersion >= BOOKMARK_EXPORT_SCHEMA_VERSION
  ) {
    return false
  }
  const rawList = Array.isArray(rec.list)
    ? rec.list
    : Array.isArray(rec.data)
      ? rec.data
      : null
  if (!rawList) return false

  if (rec.config && typeof rec.config === 'object') {
    const cfg = rec.config as Record<string, unknown>
    if (
      Array.isArray(cfg.topBarOrder) ||
      cfg.topBarOverflowMode === 'collapse' ||
      cfg.topBarOverflowMode === 'scroll'
    ) {
      return false
    }
  }

  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    if (typeof item.showInOverlay === 'boolean' || typeof item.showInTopBar === 'boolean') {
      return false
    }
  }
  return true
}

/**
 * Config keys originating from the classic GBF bookmark userscript (`GBF-Bookmark-Config.json`).
 * Any other `BookmarkConfig` fields (except `topBarOrder`, which is managed separately) are
 * browser-specific extensions automatically preserved when importing a legacy overlay export.
 */
const LEGACY_BOOKMARK_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'position',
  'hideDelay',
  'animation',
  'margin',
  'size',
  'align',
  'mixed',
  'keymapEnabled',
  'hoverBindEnabled',
])

/**
 * Merges browser-specific extension settings from `currentConfig` underneath a legacy overlay
 * export's raw `config` object so omitted extension settings stay intact while every setting
 * explicitly present in the imported file takes precedence.
 */
export function mergeLegacyBookmarkRawConfig(
  currentConfig: BookmarkConfig,
  rawImportedConfig: unknown,
): Record<string, unknown> {
  const preservedExtensions: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(currentConfig)) {
    if (key === 'topBarOrder' || LEGACY_BOOKMARK_CONFIG_KEYS.has(key) || value === undefined) {
      continue
    }
    preservedExtensions[key] = value
  }
  const imported =
    rawImportedConfig && typeof rawImportedConfig === 'object' && !Array.isArray(rawImportedConfig)
      ? (rawImportedConfig as Record<string, unknown>)
      : {}
  return {
    ...preservedExtensions,
    ...imported,
  }
}

/**
 * Replaces floating overlay bookmarks and appearance config with `incomingOverlayItems` /
 * `incomingConfig` while keeping the existing top bookmark bar curation and custom order intact.
 */
export function mergeOverlayBookmarkStatePreservingTopBar(
  currentState: BookmarkState,
  incomingOverlayItems: readonly BookmarkItem[],
  incomingConfig: BookmarkConfig,
): BookmarkState {
  const currentWithIds = ensureBookmarkIds(currentState.list)
  const prevTopBarEntries = resolveTopBarBookmarks(
    currentWithIds,
    currentState.config.topBarOrder,
  )
  const prevTopBarOrderIds = prevTopBarEntries
    .map((entry) => entry.item.id)
    .filter((id): id is string => Boolean(id))
  const reservedTopBarIds = new Set(prevTopBarOrderIds)

  const overlayItems = incomingOverlayItems.filter((item) => isBookmarkShownInOverlay(item))
  const overlayUrlSet = new Set(
    overlayItems.map((item) => item.url).filter((url) => url !== 'none'),
  )

  const pinnedOverlayByUrl = new Map<string, BookmarkItem>()
  for (const entry of prevTopBarEntries) {
    const { item } = entry
    if (
      item.url !== 'none' &&
      isBookmarkShownInOverlay(item) &&
      overlayUrlSet.has(item.url) &&
      !pinnedOverlayByUrl.has(item.url)
    ) {
      pinnedOverlayByUrl.set(item.url, item)
    }
  }

  const consumedPinnedIds = new Set<string>()
  const nextOverlayItems: BookmarkItem[] = overlayItems.map((item) => {
    const pinned = item.url !== 'none' ? pinnedOverlayByUrl.get(item.url) : undefined
    const isTopLevel = (item.parent | 0) === 0
    if (pinned) {
      pinnedOverlayByUrl.delete(item.url)
      if (pinned.id) consumedPinnedIds.add(pinned.id)
      const next: BookmarkItem = {
        ...item,
        ...(pinned.id ? { id: pinned.id } : {}),
        ...(!item.icon && pinned.icon ? { icon: pinned.icon } : {}),
      }
      if (isTopLevel) {
        delete next.showInTopBar
      } else {
        next.showInTopBar = true
      }
      return next
    }

    const next: BookmarkItem = { ...item }
    // Never let an unpinned incoming overlay item steal an ID belonging to a preserved top-bar
    // entry, which would otherwise cause deduplicateBookmarkIds + pruneTopBarOrder to drop it.
    if (next.id && reservedTopBarIds.has(next.id)) {
      delete next.id
    }
    if (isTopLevel) {
      next.showInTopBar = false
    } else {
      delete next.showInTopBar
    }
    return next
  })

  const incomingKeymaps = new Set(
    nextOverlayItems
      .map((item) => normalizeLegacyNumpadDigitKeymap(item.keymap))
      .filter(Boolean),
  )
  const accumulated: BookmarkItem[] = [...nextOverlayItems]
  const preservedTopBarOnly: BookmarkItem[] = []
  for (const entry of prevTopBarEntries) {
    if (entry.item.id && consumedPinnedIds.has(entry.item.id)) {
      continue
    }
    // Re-allocate a non-colliding index after incoming overlay slots so preserved top-bar
    // items neither share folder parent IDs with overlay items nor steal incoming keymaps.
    const cleanedKeymap = normalizeLegacyNumpadDigitKeymap(entry.item.keymap)
    const next: BookmarkItem = {
      ...entry.item,
      index: allocateAppendedTopBookmarkIndex(accumulated),
      parent: 0,
      keymap: cleanedKeymap && incomingKeymaps.has(cleanedKeymap) ? '' : cleanedKeymap,
      showInOverlay: false,
    }
    delete next.showInTopBar
    accumulated.push(next)
    preservedTopBarOnly.push(next)
  }

  const combined = deduplicateBookmarkIds(
    deduplicateBookmarkKeymaps(sortBookmarkList([...nextOverlayItems, ...preservedTopBarOnly])),
  )
  const prunedOrder = pruneTopBarOrder(combined, prevTopBarOrderIds)
  const nextOrder =
    prunedOrder && isTopBarOrderCustomized(combined, prunedOrder) ? prunedOrder : undefined
  const nextConfig: BookmarkConfig = {
    ...incomingConfig,
  }
  if (nextOrder) {
    nextConfig.topBarOrder = nextOrder
  } else {
    delete nextConfig.topBarOrder
  }
  if (resolveTopBarOverflowMode(currentState.config) === 'scroll') {
    nextConfig.topBarOverflowMode = 'scroll'
  } else {
    delete nextConfig.topBarOverflowMode
  }

  return {
    list: combined,
    config: nextConfig,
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
      : deduplicateBookmarkIds(
          deduplicateBookmarkKeymaps(sortBookmarkList(list), options?.warnings, language),
        )

  const rawConfig = sanitizeBookmarkConfig(src.config, options?.warnings, language)
  const prunedOrder = pruneTopBarOrder(finalList, rawConfig.topBarOrder)
  const config: BookmarkConfig = prunedOrder
    ? { ...rawConfig, topBarOrder: prunedOrder }
    : (() => {
        const next = { ...rawConfig }
        delete next.topBarOrder
        return next
      })()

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
  return Math.max(6, Math.min(32, Math.round(4 + (safeHeight * 2) / 7)))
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
