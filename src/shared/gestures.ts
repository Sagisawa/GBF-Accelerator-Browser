import {
  DEFAULT_GAME_ENTRY,
  isGBFGamePageHost,
  resolveGBFGameOrigin,
  type AppLanguage,
  type GameEntryId,
} from './types'
import { translate } from './i18n'

export type GestureDirection = 'U' | 'D' | 'L' | 'R'

export type GesturePointerPhase = 'down' | 'move' | 'up' | 'cancel'

/**
 * macOS-only gesture source: hold a single modifier and glide one finger on the
 * trackpad. `off` keeps the mouse-only behaviour; the setting is inert on other
 * platforms because the native NSEvent monitor is macOS-exclusive.
 *
 * The default is `alt` so the trackpad path works out of the box on macOS; since
 * no other platform ever reads it, a cross-platform default is harmless.
 */
export type GestureModifierTrigger = 'off' | 'alt' | 'control'

export const DEFAULT_GESTURE_MODIFIER_TRIGGER: GestureModifierTrigger = 'alt'

const VALID_MODIFIER_TRIGGERS: ReadonlySet<string> = new Set(['off', 'alt', 'control'])

export type GestureActionId =
  | 'none'
  | 'goBack'
  | 'goForward'
  | 'reload'
  | 'navHome'
  | 'navAssist'
  | 'navParty'
  | 'navCoop'
  | 'navList'
  | 'navCustom'
  | 'toggleMute'
  | 'toggleRightCollapse'
  | 'toggleMobageBar'
  | 'toggleGbfSubmenu'
  | 'toggleAlwaysOnTop'
  | 'openTarouWindowPanel'
  | 'openCompanionWindow'

export interface GestureBinding {
  pattern: string
  action: GestureActionId
  customUrl?: string
}

export interface GestureConfig {
  enabled: boolean
  showTrail: boolean
  showHint: boolean
  trailColor: string
  trailWidth: number
  modifierTrigger: GestureModifierTrigger
  bindings: GestureBinding[]
}

export interface GestureActionMeta {
  id: GestureActionId
  label: string
  description: string
  url?: string
}

export interface GesturePoint {
  x: number
  y: number
}

export interface GestureOverlayFrame {
  visible: boolean
  fading?: boolean
  points: GesturePoint[]
  pattern: string
  arrowsText: string
  actionLabel: string | null
  unmatchedLabel?: string
  matched: boolean
  trailColor: string
  trailWidth: number
  showTrail: boolean
  showHint: boolean
}

export const GESTURE_DIRECTION_ARROWS: Record<GestureDirection, string> = {
  U: '↑',
  D: '↓',
  L: '←',
  R: '→',
}

export const GESTURE_ACTIONS: GestureActionMeta[] = [
  { id: 'goBack', label: '后退', description: '返回上一页' },
  { id: 'goForward', label: '前进', description: '前进到下一页' },
  { id: 'reload', label: '刷新页面', description: '重新加载当前游戏页' },
  {
    id: 'navHome',
    label: '跳转主页',
    description: '打开 GBF 主页 (#mypage)',
    url: 'https://game.granbluefantasy.jp/#mypage',
  },
  {
    id: 'navAssist',
    label: '跳转多人战',
    description: '打开多人战救援列表 (#quest/assist)',
    url: 'https://game.granbluefantasy.jp/#quest/assist',
  },
  {
    id: 'navParty',
    label: '跳转编队',
    description: '打开编队界面 (#party/index/0/npc/0)',
    url: 'https://game.granbluefantasy.jp/#party/index/0/npc/0',
  },
  {
    id: 'navCoop',
    label: '跳转共斗',
    description: '打开共斗房间 (#coopraid)',
    url: 'https://game.granbluefantasy.jp/#coopraid',
  },
  {
    id: 'navList',
    label: '跳转背包',
    description: '打开仓库/背包 (#list)',
    url: 'https://game.granbluefantasy.jp/#list',
  },
  {
    id: 'navCustom',
    label: '自定义跳转 URL / 当前页',
    description: '跳转到自定义网址或设为当前页面',
  },
  { id: 'toggleMute', label: '静音切换', description: '切换游戏标签页静音状态' },
  { id: 'toggleRightCollapse', label: '展开/收起右侧栏', description: '切换太郎/加速/设置侧栏' },
  { id: 'toggleMobageBar', label: '显示/隐藏 M栏', description: '切换 Mobage 左侧栏视口裁切' },
  { id: 'toggleGbfSubmenu', label: '显示/隐藏子栏', description: '切换 GBF 右侧 #submenu 裁切' },
  { id: 'toggleAlwaysOnTop', label: '窗口置顶切换', description: '切换主窗口始终置顶状态' },
  { id: 'openTarouWindowPanel', label: '打开太郎战斗窗', description: '弹出 Tarou WindowPanel 独立窗口' },
  { id: 'openCompanionWindow', label: '打开贴边伴随窗', description: '在同账号贴边伴随窗中打开当前页/多人战' },
  { id: 'none', label: '无操作', description: '仅识别手势但不执行动作' },
]

export const GESTURE_ACTION_MAP: ReadonlyMap<GestureActionId, GestureActionMeta> = new Map(
  GESTURE_ACTIONS.map((a) => [a.id, a]),
)

export const DEFAULT_GESTURE_BINDINGS: GestureBinding[] = [
  { pattern: 'L', action: 'goBack' },
  { pattern: 'R', action: 'goForward' },
  { pattern: 'D', action: 'reload' },
  { pattern: 'UL', action: 'navAssist' },
  { pattern: 'UR', action: 'navHome' },
]

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
  enabled: true,
  showTrail: true,
  showHint: true,
  trailColor: '#38bdf8',
  trailWidth: 3,
  modifierTrigger: DEFAULT_GESTURE_MODIFIER_TRIGGER,
  bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
}

const VALID_DIRECTION_SET = new Set<string>(['U', 'D', 'L', 'R'])
const MAX_PATTERN_LENGTH = 6
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function normalizeGesturePattern(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let out = ''
  for (const ch of raw.trim().toUpperCase()) {
    if (!VALID_DIRECTION_SET.has(ch)) continue
    if (out.length > 0 && out[out.length - 1] === ch) continue
    out += ch
    if (out.length >= MAX_PATTERN_LENGTH) break
  }
  return out
}

export function formatGestureArrows(pattern: string, separator = ' '): string {
  const normalized = normalizeGesturePattern(pattern)
  if (!normalized) return ''
  return Array.from(normalized)
    .map((ch) => GESTURE_DIRECTION_ARROWS[ch as GestureDirection])
    .join(separator)
}

export function sanitizeGestureActionId(raw: unknown): GestureActionId | null {
  if (typeof raw !== 'string') return null
  return GESTURE_ACTION_MAP.has(raw as GestureActionId) ? (raw as GestureActionId) : null
}

/**
 * Legacy `gestures.json` files predate the trackpad modifier trigger. A missing or
 * unrecognised value falls back to the default instead of being treated as corruption,
 * so upgrading never quarantines a user's configuration.
 */
export function sanitizeGestureModifierTrigger(raw: unknown): GestureModifierTrigger {
  if (typeof raw === 'string' && VALID_MODIFIER_TRIGGERS.has(raw)) {
    return raw as GestureModifierTrigger
  }
  return DEFAULT_GESTURE_MODIFIER_TRIGGER
}

export function sanitizeCustomUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined
    }
    return parsed.toString()
  } catch {
    return undefined
  }
}

export function formatCustomUrlLabel(url: string, language: AppLanguage = 'zh'): string {
  try {
    const parsed = new URL(url)
    if (isGBFGamePageHost(parsed.hostname) && parsed.hash) {
      const hashText = parsed.hash.length > 22 ? `${parsed.hash.slice(0, 21)}…` : parsed.hash
      return translate(language, 'gestures.customJumpPrefix', { target: hashText })
    }
    const pathPart = `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.hash}`
    const short = pathPart.length > 24 ? `${pathPart.slice(0, 23)}…` : pathPart
    return translate(language, 'gestures.customJumpPrefix', { target: short })
  } catch {
    return translate(language, 'gestures.customJumpFallback')
  }
}

export function sanitizeGestureConfig(raw: unknown): GestureConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_GESTURE_CONFIG,
      bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
    }
  }
  const obj = raw as Record<string, unknown>

  const trailColor =
    typeof obj.trailColor === 'string' && HEX_COLOR_RE.test(obj.trailColor.trim())
      ? obj.trailColor.trim().toLowerCase()
      : DEFAULT_GESTURE_CONFIG.trailColor

  const rawWidth = typeof obj.trailWidth === 'number' && Number.isFinite(obj.trailWidth)
    ? Math.round(obj.trailWidth)
    : DEFAULT_GESTURE_CONFIG.trailWidth
  const trailWidth = Math.min(8, Math.max(1, rawWidth))

  let bindings: GestureBinding[] = DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b }))
  if (Array.isArray(obj.bindings)) {
    const seen = new Set<string>()
    const nextBindings: GestureBinding[] = []
    for (const item of obj.bindings) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const pattern = normalizeGesturePattern(rec.pattern)
      const action = sanitizeGestureActionId(rec.action)
      if (!pattern || !action || seen.has(pattern)) continue
      seen.add(pattern)
      if (action === 'navCustom') {
        const customUrl = sanitizeCustomUrl(rec.customUrl)
        nextBindings.push(customUrl ? { pattern, action, customUrl } : { pattern, action })
      } else {
        nextBindings.push({ pattern, action })
      }
    }
    bindings = nextBindings
  }

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_GESTURE_CONFIG.enabled,
    showTrail: typeof obj.showTrail === 'boolean' ? obj.showTrail : DEFAULT_GESTURE_CONFIG.showTrail,
    showHint: typeof obj.showHint === 'boolean' ? obj.showHint : DEFAULT_GESTURE_CONFIG.showHint,
    trailColor,
    trailWidth,
    modifierTrigger: sanitizeGestureModifierTrigger(obj.modifierTrigger),
    bindings,
  }
}

export function resolveGestureAction(
  bindings: readonly GestureBinding[],
  pattern: string,
  language: AppLanguage = 'zh',
): GestureActionMeta | null {
  const normalized = normalizeGesturePattern(pattern)
  if (!normalized) return null
  const found = bindings.find((b) => b.pattern === normalized)
  if (!found || found.action === 'none') return null
  const meta = GESTURE_ACTION_MAP.get(found.action)
  if (!meta) return null
  const label = translate(language, `gestures.actions.${found.action}.label`)
  const description = translate(language, `gestures.actions.${found.action}.description`)
  if (found.action === 'navCustom') {
    const customUrl = sanitizeCustomUrl(found.customUrl)
    if (!customUrl) return null
    return {
      ...meta,
      label: formatCustomUrlLabel(customUrl, language),
      description,
      url: customUrl,
    }
  }
  return {
    ...meta,
    label,
    description,
  }
}

export function resolveGestureActionTargetUrl(
  actionId: GestureActionId,
  actionUrl: string | undefined,
  currentPageUrl: string,
  fallbackEntry: GameEntryId = DEFAULT_GAME_ENTRY,
): string | undefined {
  if (!actionUrl) return undefined
  if (actionId === 'navCustom') {
    return actionUrl
  }
  try {
    const parsed = new URL(actionUrl)
    if (parsed.hash) {
      const origin = resolveGBFGameOrigin(currentPageUrl, fallbackEntry)
      return `${origin}/${parsed.hash}`
    }
  } catch {
    // Fall back to static actionUrl
  }
  return actionUrl
}

export interface GestureRecognizerOptions {
  activationDistancePx?: number
  stepDistancePx?: number
  maxPoints?: number
}

export interface GestureUpdateResult {
  active: boolean
  pattern: string
  points: GesturePoint[]
}

export class GestureRecognizer {
  private readonly activationDistancePx: number
  private readonly stepDistancePx: number
  private readonly maxPoints: number

  private tracking = false
  private active = false
  private startPoint: GesturePoint | null = null
  private segmentAnchor: GesturePoint | null = null
  private pattern = ''
  private points: GesturePoint[] = []

  constructor(options: GestureRecognizerOptions = {}) {
    this.activationDistancePx = options.activationDistancePx ?? 10
    this.stepDistancePx = options.stepDistancePx ?? 20
    this.maxPoints = options.maxPoints ?? 512
  }

  isTracking(): boolean {
    return this.tracking
  }

  isActive(): boolean {
    return this.active
  }

  getStartPoint(): GesturePoint | null {
    return this.startPoint ? { ...this.startPoint } : null
  }

  getPattern(): string {
    return this.pattern
  }

  getPoints(): GesturePoint[] {
    return this.points.map((p) => ({ ...p }))
  }

  start(point: GesturePoint): void {
    this.tracking = true
    this.active = false
    this.startPoint = { x: point.x, y: point.y }
    this.segmentAnchor = { x: point.x, y: point.y }
    this.pattern = ''
    this.points = [{ x: point.x, y: point.y }]
  }

  move(point: GesturePoint): GestureUpdateResult {
    if (!this.tracking || !this.startPoint || !this.segmentAnchor) {
      return { active: false, pattern: '', points: [] }
    }

    if (!this.active) {
      const distFromStart = Math.hypot(point.x - this.startPoint.x, point.y - this.startPoint.y)
      if (distFromStart < this.activationDistancePx) {
        return { active: false, pattern: '', points: [] }
      }
      this.active = true
      this.segmentAnchor = { ...this.startPoint }
    }

    const lastPoint = this.points[this.points.length - 1]
    if (!lastPoint || Math.hypot(point.x - lastPoint.x, point.y - lastPoint.y) >= 2) {
      if (this.points.length >= this.maxPoints) {
        this.points.shift()
      }
      this.points.push({ x: point.x, y: point.y })
    }

    const dx = point.x - this.segmentAnchor.x
    const dy = point.y - this.segmentAnchor.y
    const segDist = Math.hypot(dx, dy)
    // Match the first stroke threshold to activationDistancePx so any visible trail already resolves a direction.
    const requiredStepDistance =
      this.pattern.length === 0 ? this.activationDistancePx : this.stepDistancePx
    if (segDist >= requiredStepDistance) {
      const dir: GestureDirection =
        Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U'
      if (
        this.pattern.length < MAX_PATTERN_LENGTH &&
        (this.pattern.length === 0 || this.pattern[this.pattern.length - 1] !== dir)
      ) {
        this.pattern += dir
      }
      this.segmentAnchor = { x: point.x, y: point.y }
    }

    return {
      active: this.active,
      pattern: this.pattern,
      points: this.getPoints(),
    }
  }

  finish(point?: GesturePoint): GestureUpdateResult {
    if (!this.tracking) {
      return { active: false, pattern: '', points: [] }
    }
    if (point) {
      this.move(point)
    }
    const result: GestureUpdateResult = {
      active: this.active,
      pattern: this.pattern,
      points: this.getPoints(),
    }
    this.reset()
    return result
  }

  reset(): void {
    this.tracking = false
    this.active = false
    this.startPoint = null
    this.segmentAnchor = null
    this.pattern = ''
    this.points = []
  }
}
