import type { AppLanguage, AppTheme } from './types'
import { isUnsupportedMouseKeymap, normalizeLegacyNumpadDigitKeymap } from './bookmarks'
import {
  DEFAULT_FLOATING_BALL_ICON,
  isFloatingBallIconId,
  type CustomFloatingBallIconId,
  type FloatingBallIconId,
} from './floatingBallIcons'
import { isGBFGamePageHost } from './types'

export {
  DEFAULT_FLOATING_BALL_ICON,
  FLOATING_BALL_ICON_IDS,
  getFloatingBallIconSvgShapes,
  isFloatingBallIconId,
  type CustomFloatingBallIconId,
  type FloatingBallIconId,
} from './floatingBallIcons'

export const FLOATING_BALL_SIZE_PX = 46
export const FLOATING_BALL_MIN_SIZE_PX = 24
export const FLOATING_BALL_MAX_SIZE_PX = 64
export const FLOATING_BALL_SIZE_STEP_PX = 2
export const FLOATING_BALL_ICON_TEXT_MAX_WIDTH = 2
export const FLOATING_BALL_MARGIN_PX = 10
export const FLOATING_BALL_LONG_PRESS_MS = 550
export const FLOATING_BALL_DRAG_THRESHOLD_PX = 5
export const FLOATING_BALL_MAX_COUNT = 12
export const FLOATING_BALL_MIN_OPACITY = 0.45
export const FLOATING_BALL_MAX_OPACITY = 0.95
export const DEFAULT_FLOATING_BALL_COLOR = '#64748b'
export const DEFAULT_FLOATING_BALL_OPACITY = 0.78

export const FLOATING_BALL_PRESET_COLORS: readonly string[] = [
  '#64748b',
  '#38bdf8',
  '#818cf8',
  '#34d399',
  '#fbbf24',
  '#fb7185',
  '#a78bfa',
]

export type FloatingBallDisplayMode = 'overlay' | 'toolbar'

export const DEFAULT_FLOATING_BALL_DISPLAY_MODE: FloatingBallDisplayMode = 'overlay'

export interface FloatingBallPosition {
  xRatio: number
  yRatio: number
}

export interface FloatingBallItem {
  id: string
  name: string
  enabled: boolean
  displayMode: FloatingBallDisplayMode
  color: string
  opacity: number
  /** Optional diameter in px for overlay mode (24..64, step 2). Omitted when equal to default 46. */
  size?: number
  /** Optional preset vector icon id. Omitted when equal to `'default'`. */
  icon?: FloatingBallIconId
  /** Optional short text or emoji badge (visual width <= 2: 1 CJK/emoji or 2 ASCII chars). Omitted when empty. */
  iconText?: string
  keymap: string
  savedUrl: string | null
  savedAt: number | null
  position: FloatingBallPosition
}

export type FloatingBallVisual =
  | { kind: 'default' }
  | { kind: 'icon'; icon: CustomFloatingBallIconId }
  | { kind: 'text'; text: string; isCompactTwoChar: boolean }

export interface FloatingBallState {
  enabled: boolean
  reloadOnSameUrl: boolean
  balls: FloatingBallItem[]
}

export interface FloatingBallConfigPatch {
  enabled?: boolean
  reloadOnSameUrl?: boolean
}

export interface FloatingBallCreateInput {
  name?: string
  displayMode?: FloatingBallDisplayMode
  color?: string
  opacity?: number
  size?: number
  icon?: FloatingBallIconId
  iconText?: string
  keymap?: string
  position?: FloatingBallPosition
}

export interface FloatingBallItemPatch {
  name?: string
  enabled?: boolean
  displayMode?: FloatingBallDisplayMode
  color?: string
  opacity?: number
  size?: number
  icon?: FloatingBallIconId
  iconText?: string
  keymap?: string
}

export type FloatingBallFeedbackKind = 'saved' | 'empty' | 'navigated' | 'sameUrl' | 'error'

export interface FloatingBallFeedback {
  id: number
  ballId: string
  kind: FloatingBallFeedbackKind
  text: string
}

export interface FloatingBallOverlayBallSnapshot {
  item: FloatingBallItem
  pixelPos: { x: number; y: number }
}

export interface FloatingBallOverlaySnapshot {
  state: FloatingBallState
  theme: AppTheme
  language: AppLanguage
  viewportWidth: number
  viewportHeight: number
  balls: FloatingBallOverlayBallSnapshot[]
  feedback: FloatingBallFeedback | null
  overlayVisible?: boolean
}

export interface FloatingBallNavigateResult {
  ok: boolean
  navigated: boolean
  reason?: 'empty' | 'sameUrl' | 'noRuntime' | 'notFound'
}

export interface FloatingBallSaveResult {
  ok: boolean
  state: FloatingBallState
}

export interface FloatingBallNativeDragEvent {
  type: 'move' | 'up'
  clientX: number
  clientY: number
}

export const DEFAULT_FLOATING_BALL_POSITION: FloatingBallPosition = {
  xRatio: 0.96,
  yRatio: 0.72,
}

export function createDefaultFloatingBallItem(
  ordinal = 1,
  existingBalls: readonly FloatingBallItem[] = [],
): FloatingBallItem {
  const usedIds = new Set(existingBalls.map((b) => b.id))
  let idNum = Math.max(1, ordinal)
  while (usedIds.has(`ball-${idNum}`)) {
    idNum += 1
  }
  const color =
    FLOATING_BALL_PRESET_COLORS[(idNum - 1) % FLOATING_BALL_PRESET_COLORS.length] ??
    DEFAULT_FLOATING_BALL_COLOR
  const yStep = ((idNum - 1) % 5) * 0.14
  const yRatio = Math.max(0.12, Math.min(0.88, DEFAULT_FLOATING_BALL_POSITION.yRatio - yStep))

  return {
    id: `ball-${idNum}`,
    name: `#${idNum}`,
    enabled: true,
    displayMode: DEFAULT_FLOATING_BALL_DISPLAY_MODE,
    color,
    opacity: DEFAULT_FLOATING_BALL_OPACITY,
    keymap: '',
    savedUrl: null,
    savedAt: null,
    position: {
      xRatio: DEFAULT_FLOATING_BALL_POSITION.xRatio,
      yRatio: Math.round(yRatio * 10000) / 10000,
    },
  }
}

export function createDefaultFloatingBallState(): FloatingBallState {
  return {
    enabled: true,
    reloadOnSameUrl: false,
    balls: [createDefaultFloatingBallItem(1)],
  }
}

export function sanitizeFloatingBallDisplayMode(
  raw: unknown,
  fallback: FloatingBallDisplayMode = DEFAULT_FLOATING_BALL_DISPLAY_MODE,
): FloatingBallDisplayMode {
  return raw === 'toolbar' || raw === 'overlay' ? raw : fallback
}

export const DEFAULT_FLOATING_BALL_STATE: FloatingBallState = createDefaultFloatingBallState()

function clampRatio(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback
  }
  return Math.min(1, Math.max(0, Math.round(raw * 10000) / 10000))
}

export function sanitizeFloatingBallColor(
  raw: unknown,
  fallback = DEFAULT_FLOATING_BALL_COLOR,
): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  return fallback
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = sanitizeFloatingBallColor(hex).slice(1)
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  }
}

export function sanitizeFloatingBallOpacity(
  raw: unknown,
  fallback = DEFAULT_FLOATING_BALL_OPACITY,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback
  }
  const clamped = Math.min(FLOATING_BALL_MAX_OPACITY, Math.max(FLOATING_BALL_MIN_OPACITY, raw))
  return Math.round(clamped * 100) / 100
}

export function sanitizeFloatingBallSize(
  raw: unknown,
  fallback = FLOATING_BALL_SIZE_PX,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback
  }
  const clamped = Math.min(FLOATING_BALL_MAX_SIZE_PX, Math.max(FLOATING_BALL_MIN_SIZE_PX, raw))
  const stepped =
    Math.round((clamped - FLOATING_BALL_MIN_SIZE_PX) / FLOATING_BALL_SIZE_STEP_PX) *
      FLOATING_BALL_SIZE_STEP_PX +
    FLOATING_BALL_MIN_SIZE_PX
  return Math.min(FLOATING_BALL_MAX_SIZE_PX, Math.max(FLOATING_BALL_MIN_SIZE_PX, stepped))
}

export function resolveFloatingBallSize(size?: number): number {
  return sanitizeFloatingBallSize(size, FLOATING_BALL_SIZE_PX)
}

export function sanitizeFloatingBallIcon(
  raw: unknown,
  fallback: FloatingBallIconId = DEFAULT_FLOATING_BALL_ICON,
): FloatingBallIconId {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  return isFloatingBallIconId(trimmed) ? trimmed : fallback
}

export function resolveFloatingBallIcon(icon?: FloatingBallIconId): FloatingBallIconId {
  return sanitizeFloatingBallIcon(icon, DEFAULT_FLOATING_BALL_ICON)
}

const NARROW_ASCII_RE = /^[\x21-\x7E]$/
const FAST_CLEAN_ASCII_RE = /^[\x21-\x7E]{1,2}$/
const MAX_ICON_TEXT_RAW_LEN = 128
const MAX_ICON_TEXT_GRAPHEME_LEN = 24
const INVISIBLE_GRAPHEME_RE = /^[\p{Cf}\p{Mn}\p{Me}]+$/u

let cachedGraphemeSegmenter: Intl.Segmenter | null | undefined

function getGraphemeSegmenter(): Intl.Segmenter | null {
  if (cachedGraphemeSegmenter === undefined) {
    cachedGraphemeSegmenter =
      typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null
  }
  return cachedGraphemeSegmenter
}

function stripControlChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x034f ||
      code === 0x200b ||
      code === 0x200c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      code === 0x2060 ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      continue
    }
    out += raw[i]
  }
  return out
}

function splitGraphemes(text: string): string[] {
  const segmenter = getGraphemeSegmenter()
  if (segmenter) {
    const out: string[] = []
    for (const part of segmenter.segment(text)) {
      if (part.segment) out.push(part.segment)
    }
    return out
  }
  return Array.from(text)
}

export function sanitizeFloatingBallIconText(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  if (FAST_CLEAN_ASCII_RE.test(raw)) return raw
  const bounded = raw.trim().slice(0, MAX_ICON_TEXT_RAW_LEN)
  if (!bounded) return ''
  if (FAST_CLEAN_ASCII_RE.test(bounded)) return bounded
  const cleaned = stripControlChars(bounded).trim()
  if (!cleaned) return ''
  if (FAST_CLEAN_ASCII_RE.test(cleaned)) return cleaned

  let out = ''
  let usedWidth = 0
  for (const grapheme of splitGraphemes(cleaned)) {
    if (
      !grapheme.trim() ||
      grapheme.length > MAX_ICON_TEXT_GRAPHEME_LEN ||
      INVISIBLE_GRAPHEME_RE.test(grapheme)
    ) {
      continue
    }
    const width = NARROW_ASCII_RE.test(grapheme) ? 1 : 2
    if (usedWidth + width > FLOATING_BALL_ICON_TEXT_MAX_WIDTH) {
      break
    }
    out += grapheme
    usedWidth += width
    if (usedWidth >= FLOATING_BALL_ICON_TEXT_MAX_WIDTH) {
      break
    }
  }
  return out
}

export function resolveFloatingBallVisual(
  item: Pick<FloatingBallItem, 'icon' | 'iconText'>,
): FloatingBallVisual {
  const text = sanitizeFloatingBallIconText(item.iconText)
  if (text) {
    // Since max visual width is 2 and non-ASCII graphemes have width 2, a 2-grapheme badge
    // occurs if and only if it consists of two printable narrow ASCII characters.
    return {
      kind: 'text',
      text,
      isCompactTwoChar: text.length === 2 && FAST_CLEAN_ASCII_RE.test(text),
    }
  }
  const icon = resolveFloatingBallIcon(item.icon)
  if (icon !== DEFAULT_FLOATING_BALL_ICON) {
    return { kind: 'icon', icon }
  }
  return { kind: 'default' }
}

export function sanitizeFloatingBallUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
  } catch {
    return null
  }
  return null
}

export function sanitizeFloatingBallPosition(raw: unknown): FloatingBallPosition {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_FLOATING_BALL_POSITION }
  }
  const obj = raw as Record<string, unknown>
  return {
    xRatio: clampRatio(obj.xRatio, DEFAULT_FLOATING_BALL_POSITION.xRatio),
    yRatio: clampRatio(obj.yRatio, DEFAULT_FLOATING_BALL_POSITION.yRatio),
  }
}

export function sanitizeFloatingBallName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim().slice(0, 24)
  return trimmed || fallback
}

export function sanitizeFloatingBallKeymap(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = normalizeLegacyNumpadDigitKeymap(raw.trim().slice(0, 32))
  if (!trimmed || isUnsupportedMouseKeymap(trimmed, { allowRightClick: true })) return ''
  return trimmed
}

export function deduplicateFloatingBallKeymaps(
  balls: readonly FloatingBallItem[],
): FloatingBallItem[] {
  const seen = new Set<string>()
  return balls.map((ball) => {
    const cleaned = sanitizeFloatingBallKeymap(ball.keymap)
    if (!cleaned || seen.has(cleaned)) {
      return {
        ...ball,
        position: { ...ball.position },
        keymap: '',
      }
    }
    seen.add(cleaned)
    return {
      ...ball,
      position: { ...ball.position },
      keymap: cleaned,
    }
  })
}

export function assignFloatingBallKeymap(
  balls: readonly FloatingBallItem[],
  targetBallId: string,
  rawKeymap: string,
): FloatingBallItem[] {
  const cleaned = sanitizeFloatingBallKeymap(rawKeymap)
  return balls.map((ball) => {
    if (ball.id === targetBallId) {
      return {
        ...ball,
        position: { ...ball.position },
        keymap: cleaned,
      }
    }
    if (cleaned && sanitizeFloatingBallKeymap(ball.keymap) === cleaned) {
      return {
        ...ball,
        position: { ...ball.position },
        keymap: '',
      }
    }
    return {
      ...ball,
      position: { ...ball.position },
    }
  })
}

export function sanitizeFloatingBallItem(
  raw: unknown,
  fallbackIndex = 1,
  fallbackDisplayMode: FloatingBallDisplayMode = DEFAULT_FLOATING_BALL_DISPLAY_MODE,
): FloatingBallItem | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const rawId = typeof obj.id === 'string' ? obj.id.trim() : ''
  const id = rawId && rawId.length <= 48 ? rawId : `ball-${fallbackIndex}`
  const savedUrl = sanitizeFloatingBallUrl(obj.savedUrl)
  const rawSavedAt =
    typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) && obj.savedAt > 0
      ? Math.round(obj.savedAt)
      : null

  const size = sanitizeFloatingBallSize(obj.size)
  const iconText = sanitizeFloatingBallIconText(obj.iconText)
  const icon = iconText ? DEFAULT_FLOATING_BALL_ICON : sanitizeFloatingBallIcon(obj.icon)

  return {
    id,
    name: sanitizeFloatingBallName(obj.name, `#${fallbackIndex}`),
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    displayMode: sanitizeFloatingBallDisplayMode(obj.displayMode, fallbackDisplayMode),
    color: sanitizeFloatingBallColor(obj.color),
    opacity: sanitizeFloatingBallOpacity(obj.opacity),
    ...(size !== FLOATING_BALL_SIZE_PX ? { size } : {}),
    ...(icon !== DEFAULT_FLOATING_BALL_ICON ? { icon } : {}),
    ...(iconText ? { iconText } : {}),
    keymap: sanitizeFloatingBallKeymap(obj.keymap),
    savedUrl,
    savedAt: savedUrl ? rawSavedAt : null,
    position: sanitizeFloatingBallPosition(obj.position),
  }
}

export function sanitizeFloatingBallState(raw: unknown): FloatingBallState {
  if (!raw || typeof raw !== 'object') {
    return createDefaultFloatingBallState()
  }
  const obj = raw as Record<string, unknown>
  const masterEnabled = typeof obj.enabled === 'boolean' ? obj.enabled : true
  const legacyDisplayMode = sanitizeFloatingBallDisplayMode(obj.displayMode)
  const reloadOnSameUrl = typeof obj.reloadOnSameUrl === 'boolean' ? obj.reloadOnSameUrl : false

  if (Array.isArray(obj.balls)) {
    const balls: FloatingBallItem[] = []
    const seenIds = new Set<string>()
    for (let i = 0; i < obj.balls.length && balls.length < FLOATING_BALL_MAX_COUNT; i += 1) {
      const item = sanitizeFloatingBallItem(obj.balls[i], i + 1, legacyDisplayMode)
      if (!item) continue
      let uniqueId = item.id
      let suffix = 2
      while (seenIds.has(uniqueId)) {
        uniqueId = `${item.id}-${suffix++}`
      }
      seenIds.add(uniqueId)
      balls.push({ ...item, id: uniqueId })
    }
    return {
      enabled: masterEnabled,
      reloadOnSameUrl,
      balls: deduplicateFloatingBallKeymaps(balls),
    }
  }

  // Migrate v1 single-ball persisted format
  if ('savedUrl' in obj || 'position' in obj) {
    const savedUrl = sanitizeFloatingBallUrl(obj.savedUrl)
    const rawSavedAt =
      typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) && obj.savedAt > 0
        ? Math.round(obj.savedAt)
        : null
    const base = createDefaultFloatingBallItem(1)
    return {
      enabled: masterEnabled,
      reloadOnSameUrl,
      balls: [
        {
          ...base,
          displayMode: legacyDisplayMode,
          savedUrl,
          savedAt: savedUrl ? rawSavedAt : null,
          position: sanitizeFloatingBallPosition(obj.position),
        },
      ],
    }
  }

  return createDefaultFloatingBallState()
}

export function formatFloatingBallUrlLabel(url: string | null): string {
  if (!url) return ''
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (
      isGBFGamePageHost(host) &&
      parsed.hash &&
      parsed.hash.length > 1
    ) {
      return parsed.hash
    }
    const suffix = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
    return `${parsed.host}${suffix}`
  } catch {
    return url
  }
}

export function computeFloatingBallPixelPos(
  viewport: { width: number; height: number },
  position: FloatingBallPosition,
  ballSize = FLOATING_BALL_SIZE_PX,
  margin = FLOATING_BALL_MARGIN_PX,
): { x: number; y: number } {
  const safeWidth = Math.max(0, Math.round(viewport.width))
  const safeHeight = Math.max(0, Math.round(viewport.height))
  const minX =
    safeWidth > ballSize + margin * 2 ? margin : Math.max(0, Math.floor((safeWidth - ballSize) / 2))
  const minY =
    safeHeight > ballSize + margin * 2 ? margin : Math.max(0, Math.floor((safeHeight - ballSize) / 2))
  const maxX = Math.max(minX, safeWidth - ballSize - margin)
  const maxY = Math.max(minY, safeHeight - ballSize - margin)
  const xRatio = clampRatio(position.xRatio, DEFAULT_FLOATING_BALL_POSITION.xRatio)
  const yRatio = clampRatio(position.yRatio, DEFAULT_FLOATING_BALL_POSITION.yRatio)

  return {
    x: Math.round(minX + (maxX - minX) * xRatio),
    y: Math.round(minY + (maxY - minY) * yRatio),
  }
}

export function pixelPosToFloatingBallRatio(
  viewport: { width: number; height: number },
  x: number,
  y: number,
  ballSize = FLOATING_BALL_SIZE_PX,
  margin = FLOATING_BALL_MARGIN_PX,
): FloatingBallPosition {
  const safeWidth = Math.max(0, Math.round(viewport.width))
  const safeHeight = Math.max(0, Math.round(viewport.height))
  const minX =
    safeWidth > ballSize + margin * 2 ? margin : Math.max(0, Math.floor((safeWidth - ballSize) / 2))
  const minY =
    safeHeight > ballSize + margin * 2 ? margin : Math.max(0, Math.floor((safeHeight - ballSize) / 2))
  const maxX = Math.max(minX, safeWidth - ballSize - margin)
  const maxY = Math.max(minY, safeHeight - ballSize - margin)

  const xSpan = maxX - minX
  const ySpan = maxY - minY
  const xRatio =
    xSpan > 0 ? clampRatio((x - minX) / xSpan, DEFAULT_FLOATING_BALL_POSITION.xRatio) : 0.5
  const yRatio =
    ySpan > 0 ? clampRatio((y - minY) / ySpan, DEFAULT_FLOATING_BALL_POSITION.yRatio) : 0.5
  return { xRatio, yRatio }
}
