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
export const FLOATING_BALL_MAX_SIZE_PX = 200
export const FLOATING_BALL_SIZE_STEP_PX = 2
export const FLOATING_BALL_ICON_TEXT_MAX_WIDTH = 2
export const FLOATING_BALL_ICON_IMAGE_SIZE_PX = 256
export const FLOATING_BALL_ICON_IMAGE_MAX_BYTES = 96 * 1024
export const FLOATING_BALL_ICON_IMAGE_MAX_CHARS = 135_000
export const FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES = 512 * 1024
export const FLOATING_BALL_GIF_MAX_DIMENSION_PX = 512
export const FLOATING_BALL_GIF_MAX_BYTES = 512 * 1024
export const FLOATING_BALL_GIF_MAX_CHARS = 700_000
export const FLOATING_BALL_GIF_MAX_FRAMES = 120
export const FLOATING_BALL_MARGIN_PX = 10
export const FLOATING_BALL_HORIZONTAL_MARGIN_PX = 0
export const FLOATING_BALL_EDGE_TUCK_MAX_RATIO = 0.4
export const FLOATING_BALL_MIN_EXPOSED_PX = 24
export const FLOATING_BALL_EDGE_SNAP_RESISTANCE_PX = 10
export const FLOATING_BALL_MIN_X_RATIO = -1
export const FLOATING_BALL_MAX_X_RATIO = 2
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
  /** Optional diameter in px for overlay mode (24..200, step 2). Omitted when equal to default 46. */
  size?: number
  /** Optional preset vector icon id. Omitted when equal to `'default'`. */
  icon?: FloatingBallIconId
  /** Optional short text or emoji badge (visual width <= 2: 1 CJK/emoji or 2 ASCII chars). Omitted when empty. */
  iconText?: string
  /** Optional normalized inline raster icon (`data:image/png|jpeg|gif;base64,...`). Omitted when empty. */
  iconImage?: string
  keymap: string
  savedUrl: string | null
  savedAt: number | null
  position: FloatingBallPosition
}

export type FloatingBallVisual =
  | { kind: 'default' }
  | { kind: 'icon'; icon: CustomFloatingBallIconId }
  | { kind: 'text'; text: string; isCompactTwoChar: boolean }
  | { kind: 'image'; imageUrl: string; isOpaque: boolean; isAnimated: boolean }

export type FloatingBallIconImageErrorCode =
  | 'tooLarge'
  | 'gifLimitExceeded'
  | 'unsupportedFormat'
  | 'invalidImage'
  | 'encodeFailed'
  | 'notFound'

export interface FloatingBallSetIconImageOptions {
  /** Keep source aspect ratio instead of forcing 1:1 crop; also enables lossless raw PNG pass-through when already within bounds. */
  preserveAspect?: boolean
}

export interface FloatingBallSetIconImageResult {
  ok: boolean
  state: FloatingBallState
  errorCode?: FloatingBallIconImageErrorCode
}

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
  /** Only clearing (`''`) is permitted via `updateBall`; setting an image goes through `FLOATING_BALL_SET_ICON_IMAGE`. */
  iconImage?: ''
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
  /** Short content hash referencing `FloatingBallOverlaySnapshot.iconImages` when this ball uses a custom image. */
  iconImageKey?: string
}

export interface FloatingBallOverlaySnapshot {
  theme: AppTheme
  language: AppLanguage
  viewportWidth: number
  viewportHeight: number
  balls: FloatingBallOverlayBallSnapshot[]
  /** Incremental or full map of `iconImageKey -> data:image/...` for overlay balls. */
  iconImages?: Record<string, string>
  feedback: FloatingBallFeedback | null
  overlayVisible?: boolean
  /** Signals the overlay renderer to evict cached custom images when no overlay balls remain active. */
  clearImageCache?: boolean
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

function clampXRatio(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback
  }
  return Math.min(
    FLOATING_BALL_MAX_X_RATIO,
    Math.max(FLOATING_BALL_MIN_X_RATIO, Math.round(raw * 10000) / 10000),
  )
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

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'
const JPEG_DATA_URL_PREFIX = 'data:image/jpeg;base64,'
const GIF_DATA_URL_PREFIX = 'data:image/gif;base64,'

function isValidBase64Slice(str: string, start: number): boolean {
  const bodyLen = str.length - start
  if (bodyLen < 16 || bodyLen % 4 !== 0) return false
  let end = str.length
  if (str.charCodeAt(end - 1) === 0x3d /* '=' */) {
    end -= 1
    if (str.charCodeAt(end - 1) === 0x3d /* '=' */) {
      end -= 1
    }
  }
  if (end - start < 16) return false
  for (let i = start; i < end; i += 1) {
    const c = str.charCodeAt(i)
    const valid =
      (c >= 0x41 && c <= 0x5a) || // A-Z
      (c >= 0x61 && c <= 0x7a) || // a-z
      (c >= 0x30 && c <= 0x39) || // 0-9
      c === 0x2b || // +
      c === 0x2f // /
    if (!valid) return false
  }
  return true
}

export function sanitizeFloatingBallIconImage(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > FLOATING_BALL_GIF_MAX_CHARS) return ''

  let prefixLen = 0
  if (trimmed.startsWith(PNG_DATA_URL_PREFIX)) {
    if (trimmed.length > FLOATING_BALL_ICON_IMAGE_MAX_CHARS) return ''
    prefixLen = PNG_DATA_URL_PREFIX.length
  } else if (trimmed.startsWith(JPEG_DATA_URL_PREFIX)) {
    if (trimmed.length > FLOATING_BALL_ICON_IMAGE_MAX_CHARS) return ''
    prefixLen = JPEG_DATA_URL_PREFIX.length
  } else if (trimmed.startsWith(GIF_DATA_URL_PREFIX)) {
    prefixLen = GIF_DATA_URL_PREFIX.length
  } else {
    return ''
  }

  return isValidBase64Slice(trimmed, prefixLen) ? trimmed : ''
}

export function resolveFloatingBallVisual(
  item: Pick<FloatingBallItem, 'icon' | 'iconText' | 'iconImage'>,
  resolvedImageUrl?: string,
): FloatingBallVisual {
  const imageUrl = sanitizeFloatingBallIconImage(
    resolvedImageUrl !== undefined ? resolvedImageUrl : item.iconImage,
  )
  if (imageUrl) {
    return {
      kind: 'image',
      imageUrl,
      isOpaque: imageUrl.startsWith('data:image/jpeg;'),
      isAnimated: imageUrl.startsWith('data:image/gif;'),
    }
  }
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
    xRatio: clampXRatio(obj.xRatio, DEFAULT_FLOATING_BALL_POSITION.xRatio),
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
  const iconImage = sanitizeFloatingBallIconImage(obj.iconImage)
  const iconText = iconImage ? '' : sanitizeFloatingBallIconText(obj.iconText)
  const icon = iconImage || iconText ? DEFAULT_FLOATING_BALL_ICON : sanitizeFloatingBallIcon(obj.icon)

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
    ...(iconImage ? { iconImage } : {}),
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

export interface FloatingBallDragBounds {
  flushMinX: number
  flushMaxX: number
  minX: number
  maxX: number
  maxTuckX: number
  minY: number
  maxY: number
}

export function computeFloatingBallMaxHorizontalTuckPx(
  ballSize = FLOATING_BALL_SIZE_PX,
): number {
  const safeSize = resolveFloatingBallSize(ballSize)
  const byRatio = Math.floor(safeSize * FLOATING_BALL_EDGE_TUCK_MAX_RATIO)
  const byMinExposed = Math.max(0, safeSize - FLOATING_BALL_MIN_EXPOSED_PX)
  return Math.max(0, Math.min(byRatio, byMinExposed))
}

function resolveFloatingBallMargins(
  margin?: number | { x?: number; y?: number },
): { marginX: number; marginY: number } {
  if (typeof margin === 'number') {
    if (Number.isFinite(margin)) {
      const safe = Math.max(0, margin)
      return { marginX: safe, marginY: safe }
    }
    return {
      marginX: FLOATING_BALL_HORIZONTAL_MARGIN_PX,
      marginY: FLOATING_BALL_MARGIN_PX,
    }
  }
  return {
    marginX:
      typeof margin?.x === 'number' && Number.isFinite(margin.x)
        ? Math.max(0, margin.x)
        : FLOATING_BALL_HORIZONTAL_MARGIN_PX,
    marginY:
      typeof margin?.y === 'number' && Number.isFinite(margin.y)
        ? Math.max(0, margin.y)
        : FLOATING_BALL_MARGIN_PX,
  }
}

export function computeFloatingBallBounds(
  viewport: { width: number; height: number },
  ballSize = FLOATING_BALL_SIZE_PX,
  margin?: number | { x?: number; y?: number },
): FloatingBallDragBounds {
  const safeWidth = Math.max(0, Math.round(viewport.width))
  const safeHeight = Math.max(0, Math.round(viewport.height))
  const { marginX, marginY } = resolveFloatingBallMargins(margin)

  const flushMinX =
    safeWidth >= ballSize + marginX * 2
      ? marginX
      : Math.max(0, Math.floor((safeWidth - ballSize) / 2))
  const flushMaxX = Math.max(flushMinX, safeWidth - ballSize - marginX)

  const minY =
    safeHeight > ballSize + marginY * 2
      ? marginY
      : Math.max(0, Math.floor((safeHeight - ballSize) / 2))
  const maxY = Math.max(minY, safeHeight - ballSize - marginY)

  const maxTuckX =
    marginX === 0 && safeWidth >= ballSize
      ? computeFloatingBallMaxHorizontalTuckPx(ballSize)
      : 0

  return {
    flushMinX,
    flushMaxX,
    minX: flushMinX - maxTuckX,
    maxX: flushMaxX + maxTuckX,
    maxTuckX,
    minY,
    maxY,
  }
}

export function clampFloatingBallDragPos(
  rawX: number,
  rawY: number,
  viewport: { width: number; height: number },
  ballSize = FLOATING_BALL_SIZE_PX,
  options?: { startX?: number; edgeSnapResistancePx?: number },
): { x: number; y: number } {
  const { flushMinX, flushMaxX, maxTuckX, minY, maxY } = computeFloatingBallBounds(
    viewport,
    ballSize,
  )
  const resistance = Math.max(
    0,
    options?.edgeSnapResistancePx ?? FLOATING_BALL_EDGE_SNAP_RESISTANCE_PX,
  )
  const startX = options?.startX
  const resistLeft = resistance > 0 && (startX === undefined || startX >= flushMinX)
  const resistRight = resistance > 0 && (startX === undefined || startX <= flushMaxX)

  let x: number
  if (rawX < flushMinX) {
    const overshoot = flushMinX - rawX
    const effective = resistLeft ? Math.max(0, overshoot - resistance) : overshoot
    x = flushMinX - Math.min(maxTuckX, effective)
  } else if (rawX > flushMaxX) {
    const overshoot = rawX - flushMaxX
    const effective = resistRight ? Math.max(0, overshoot - resistance) : overshoot
    x = flushMaxX + Math.min(maxTuckX, effective)
  } else {
    x = rawX
  }

  return {
    x: Math.round(x),
    y: Math.round(Math.min(maxY, Math.max(minY, rawY))),
  }
}

export function computeFloatingBallPixelPos(
  viewport: { width: number; height: number },
  position: FloatingBallPosition,
  ballSize = FLOATING_BALL_SIZE_PX,
  margin?: number | { x?: number; y?: number },
): { x: number; y: number } {
  const { flushMinX, flushMaxX, maxTuckX, minY, maxY } = computeFloatingBallBounds(
    viewport,
    ballSize,
    margin,
  )
  const xRatio = clampXRatio(position.xRatio, DEFAULT_FLOATING_BALL_POSITION.xRatio)
  const yRatio = clampRatio(position.yRatio, DEFAULT_FLOATING_BALL_POSITION.yRatio)

  let x: number
  if (xRatio < 0) {
    x = flushMinX + xRatio * maxTuckX
  } else if (xRatio > 1) {
    x = flushMaxX + (xRatio - 1) * maxTuckX
  } else {
    x = flushMinX + (flushMaxX - flushMinX) * xRatio
  }

  return {
    x: Math.round(x),
    y: Math.round(minY + (maxY - minY) * yRatio),
  }
}

export function pixelPosToFloatingBallRatio(
  viewport: { width: number; height: number },
  x: number,
  y: number,
  ballSize = FLOATING_BALL_SIZE_PX,
  margin?: number | { x?: number; y?: number },
): FloatingBallPosition {
  const { flushMinX, flushMaxX, maxTuckX, minY, maxY } = computeFloatingBallBounds(
    viewport,
    ballSize,
    margin,
  )
  const xSpan = flushMaxX - flushMinX
  const ySpan = maxY - minY

  let xRatio: number
  if (x < flushMinX) {
    xRatio = maxTuckX > 0 ? clampXRatio((x - flushMinX) / maxTuckX, 0) : 0
  } else if (x > flushMaxX) {
    xRatio = maxTuckX > 0 ? clampXRatio(1 + (x - flushMaxX) / maxTuckX, 1) : 1
  } else {
    xRatio =
      xSpan > 0
        ? clampRatio((x - flushMinX) / xSpan, DEFAULT_FLOATING_BALL_POSITION.xRatio)
        : 0.5
  }

  const yRatio =
    ySpan > 0 ? clampRatio((y - minY) / ySpan, DEFAULT_FLOATING_BALL_POSITION.yRatio) : 0.5
  return { xRatio, yRatio }
}
