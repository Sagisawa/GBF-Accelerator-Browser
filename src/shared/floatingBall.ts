import type { AppLanguage, AppTheme } from './types'

export const FLOATING_BALL_SIZE_PX = 46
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

import { isUnsupportedMouseKeymap, normalizeLegacyNumpadDigitKeymap } from './bookmarks'
import { isGBFGamePageHost } from './types'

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
  keymap: string
  savedUrl: string | null
  savedAt: number | null
  position: FloatingBallPosition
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
  keymap?: string
  position?: FloatingBallPosition
}

export interface FloatingBallItemPatch {
  name?: string
  enabled?: boolean
  displayMode?: FloatingBallDisplayMode
  color?: string
  opacity?: number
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

  return {
    id,
    name: sanitizeFloatingBallName(obj.name, `#${fallbackIndex}`),
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    displayMode: sanitizeFloatingBallDisplayMode(obj.displayMode, fallbackDisplayMode),
    color: sanitizeFloatingBallColor(obj.color),
    opacity: sanitizeFloatingBallOpacity(obj.opacity),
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
