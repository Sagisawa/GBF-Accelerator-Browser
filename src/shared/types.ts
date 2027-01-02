import type { BookmarkItem, TopBarOverflowMode, TopBookmarkMenuMode } from './bookmarks'
import type { ExtensionCapabilityGap } from './extensionCapability'
import type { ExtensionLoadFailure } from './extensionLoadFailure'
import type { FloatingBallState } from './floatingBall'
import {
  DEFAULT_TOP_TOOLBAR_CONFIG,
  type CompanionToolbarPrefs,
  type ToolbarItemId,
  type TopToolbarConfig,
} from './toolbar'

export type AddressBarSearchEngine = 'google' | 'bing' | 'none'

export const DEFAULT_ADDRESS_BAR_SEARCH_ENGINE: AddressBarSearchEngine = 'google'

export interface QuickSiteItem {
  id: string
  title: string
  url: string
}

/**
 * Cached quick-site favicons keyed by `origin` (see `resolveQuickSiteFaviconKey`).
 *
 * Values are always normalized `data:image/png;base64,...` payloads so the renderer can
 * paint them inside the existing CSP (`img-src 'self' data:`) without extra privileges.
 */
export type QuickSiteFaviconMap = Record<string, string>

export const MAX_ADDRESS_BAR_QUICK_SITES = 30

export {
  GBF_QUICK_SITE_PRESETS,
  sanitizeAddressBarQuickSites,
  sanitizeAddressBarSearchEngine,
} from './addressBar'

export type EngineMode = 'attached' | 'spawned' | 'unavailable'

export type ManagedProxyAppliedMode = 'system' | 'auto' | 'direct' | 'custom' | 'none'

export type ManagedProxyNoteCode = 'selfLoopSkipped' | 'unsupportedSocks4' | 'syncFailed'

export interface ManagedProxyState {
  supported: boolean
  followSystemProxy: boolean
  resolvedProxyUrl: string | null
  appliedMode: ManagedProxyAppliedMode
  appliedUpstreamProxy: string
  appliedDirectMode: boolean
  lastCheckedAt: number | null
  noteCode: ManagedProxyNoteCode | null
  noteDetail: string | null
}

export interface EngineInfo {
  mode: EngineMode
  /** True when a spawned sidecar was launched with `-managed` host guards active. */
  managed?: boolean
  proxyPort: number
  controlPort: number
  binaryPath: string | null
  baseDir: string
  detectedCacheDir: string
  cacheSource: string
  caFingerprint256: string | null
  error: string | null
}

export interface EngineControlRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
}

export interface EngineControlResponse<T = unknown> {
  ok: boolean
  status: number
  data: T | null
  error?: string
}

export interface EngineReconnectResult {
  ok: boolean
  info: EngineInfo
  error: string | null
}

export type CacheDirRiskKind =
  | 'inside-nsis-install-dir'
  | 'inside-portable-managed-dir'
  | 'portable-install-root'

export interface CacheDirRiskInfo {
  kind: CacheDirRiskKind
  installDir: string
  recommendedDir: string
}

export interface CacheDirAccessStatus {
  path: string
  exists: boolean
  readable: boolean
  writable: boolean
  risk?: CacheDirRiskInfo | null
  error?: string
}

export const CACHE_MIGRATION_WHITELIST = [
  'assets',
  'assets_en',
  'assets_jp',
  'hosts',
  '.gbf_cache',
  '.gbf_meta_index.v1',
] as const

export type CacheDirMigrationReasonCode =
  | 'ENGINE_NOT_SPAWNED'
  | 'SAME_DIRECTORY'
  | 'SOURCE_NOT_FOUND'
  | 'TARGET_INSIDE_SOURCE'
  | 'SOURCE_INSIDE_TARGET'
  | 'TARGET_RISKY'
  | 'TARGET_NOT_WRITABLE'
  | 'TARGET_NOT_READABLE'
  | 'TARGET_NOT_A_DIRECTORY'
  | 'NOTHING_TO_MIGRATE'
  | 'MIGRATION_IN_PROGRESS'
  | 'INSUFFICIENT_DISK_SPACE'

export interface CacheDirMigrationPreview {
  ok: boolean
  canMigrate: boolean
  reasonCode?: CacheDirMigrationReasonCode
  validationCode?: string
  installDir?: string
  recommendedDir?: string
  sourceDir: string
  targetDir: string
  entries: string[]
  totalFiles: number
  totalBytes: number
  sameVolume: boolean
  targetHasExistingCache: boolean
  targetFreeBytes?: number | null
  error?: string
}

export type CacheDirMigrationMode = 'migrate' | 'switch_only' | 'overwrite'

export type CacheDirMigrationPhase =
  | 'idle'
  | 'stopping-engine'
  | 'moving'
  | 'copying'
  | 'restarting-engine'
  | 'cleaning-source'
  | 'done'
  | 'cancelled'
  | 'error'

export interface CacheDirMigrationProgress {
  active: boolean
  phase: CacheDirMigrationPhase
  sourceDir: string
  targetDir: string
  sameVolume: boolean
  copiedFiles: number
  totalFiles: number
  copiedBytes: number
  totalBytes: number
  currentItem?: string
  error?: string | null
}

export interface CacheDirMigrationInput {
  targetDir: string
  mode: CacheDirMigrationMode
}

export interface CacheDirMigrationResult {
  ok: boolean
  mode: CacheDirMigrationMode
  newDir?: string
  movedItems?: string[]
  cleanupWarning?: string | null
  cancelled?: boolean
  conflict?: boolean
  code?: string
  validationCode?: string
  installDir?: string
  recommendedDir?: string
  requiredBytes?: number
  availableBytes?: number | null
  error?: string
}

export type ActiveRightTab =
  | 'tarou'
  | 'accelerator'
  | 'bookmarks'
  | 'floatingBall'
  | 'accounts'
  | 'settings'
  | 'experimental'

export const EXPERIMENTAL_SECTION_IDS = [
  'userscripts',
  'extensions',
  'immersive',
  'companion',
  'quickSites',
  'topToolbar',
  'update',
] as const

export type ExperimentalSectionId = (typeof EXPERIMENTAL_SECTION_IDS)[number]

const EXPERIMENTAL_SECTION_ID_SET: ReadonlySet<string> = new Set(EXPERIMENTAL_SECTION_IDS)

export function isExperimentalSectionId(value: unknown): value is ExperimentalSectionId {
  return typeof value === 'string' && EXPERIMENTAL_SECTION_ID_SET.has(value)
}

export interface ToolbarMoreMenuOptions {
  overflowIds?: ToolbarItemId[]
  floatingBallsOverflowed?: boolean
}

export interface TopToastActionPayload {
  id: string
  label: string
}

export interface TopToastOverlayState {
  visible: boolean
  title: string
  message: string
  theme: AppTheme
  language?: AppLanguage
  action?: TopToastActionPayload | null
}

export type ImmersiveToolbarTriggerMode = 'handle' | 'hover' | 'shortcut'

export type TopChromeTier = 0 | 1 | 2

export interface TopChromeMotionPayload {
  extraHeight: number | null
  animating: boolean
}

export const DEFAULT_TOP_CHROME_TIER: TopChromeTier = 0

export function sanitizeTopChromeTier(raw: unknown): TopChromeTier {
  if (raw === 1 || raw === 2) return raw
  return 0
}

export type TopChromeOrder = 'address-first' | 'bookmarks-first'

export const DEFAULT_TOP_CHROME_ORDER: TopChromeOrder = 'address-first'

export function sanitizeTopChromeOrder(raw: unknown): TopChromeOrder {
  return raw === 'bookmarks-first' ? 'bookmarks-first' : 'address-first'
}

export function isTopChromeAddressRowVisible(
  tier: TopChromeTier | undefined,
  order: TopChromeOrder | undefined,
): boolean {
  const t = sanitizeTopChromeTier(tier)
  const o = sanitizeTopChromeOrder(order)
  return o === 'bookmarks-first' ? t >= 2 : t >= 1
}

export function isTopChromeBookmarkRowVisible(
  tier: TopChromeTier | undefined,
  order: TopChromeOrder | undefined,
): boolean {
  const t = sanitizeTopChromeTier(tier)
  const o = sanitizeTopChromeOrder(order)
  return o === 'bookmarks-first' ? t >= 1 : t >= 2
}

export type TopChromeRowKind = 'address' | 'bookmarks'

export function resolveTopChromeToggleTransition(
  currentTier: TopChromeTier | undefined,
  currentOrder: TopChromeOrder | undefined,
  row: TopChromeRowKind,
): { nextTier: TopChromeTier; nextOrder: TopChromeOrder } {
  const order = sanitizeTopChromeOrder(currentOrder)
  const hasAddress = isTopChromeAddressRowVisible(currentTier, order)
  const hasBookmarks = isTopChromeBookmarkRowVisible(currentTier, order)

  const nextAddress = row === 'address' ? !hasAddress : hasAddress
  const nextBookmarks = row === 'bookmarks' ? !hasBookmarks : hasBookmarks

  if (!nextAddress && !nextBookmarks) {
    return { nextTier: 0, nextOrder: order }
  }
  if (nextAddress && nextBookmarks) {
    return { nextTier: 2, nextOrder: order }
  }
  return {
    nextTier: 1,
    nextOrder: nextBookmarks ? 'bookmarks-first' : 'address-first',
  }
}

export type ImmersiveHoverArea = 'center' | 'full'
export type ImmersiveHoverCenterAnchor = 'main' | 'window'

function clampSteppedInteger(
  raw: unknown,
  min: number,
  max: number,
  step: number,
  fallback: number,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback
  }
  const clamped = Math.min(max, Math.max(min, raw))
  return Math.round(clamped / step) * step
}

export const DEFAULT_IMMERSIVE_HOVER_DELAY_MS = 200
export const MIN_IMMERSIVE_HOVER_DELAY_MS = 0
export const MAX_IMMERSIVE_HOVER_DELAY_MS = 1000
export const IMMERSIVE_HOVER_DELAY_STEP_MS = 100

export function clampImmersiveHoverDelayMs(raw: unknown): number {
  return clampSteppedInteger(
    raw,
    MIN_IMMERSIVE_HOVER_DELAY_MS,
    MAX_IMMERSIVE_HOVER_DELAY_MS,
    IMMERSIVE_HOVER_DELAY_STEP_MS,
    DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  )
}

/** Auto-hide delay (ms) after cursor leaves the revealed top toolbar in immersive mode (0..3000). */
export const DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS = 200
export const MIN_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS = 0
export const MAX_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS = 3000
export const IMMERSIVE_TOOLBAR_HIDE_DELAY_STEP_MS = 100

export function clampImmersiveToolbarHideDelayMs(raw: unknown): number {
  return clampSteppedInteger(
    raw,
    MIN_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
    MAX_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
    IMMERSIVE_TOOLBAR_HIDE_DELAY_STEP_MS,
    DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  )
}

/** Height (CSS px) of the top-edge window drag band in immersive mode; 0 disables it. */
export const DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX = 12
export const MIN_IMMERSIVE_DRAG_AREA_HEIGHT_PX = 0
export const MAX_IMMERSIVE_DRAG_AREA_HEIGHT_PX = 40
export const IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX = 4

export function clampImmersiveDragAreaHeightPx(raw: unknown): number {
  return clampSteppedInteger(
    raw,
    MIN_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
    MAX_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
    IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX,
    DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  )
}

/** Resting opacity (0.00..1.00) of the immersive top-center handle pill. */
export const DEFAULT_IMMERSIVE_HANDLE_OPACITY = 0.5
export const MIN_IMMERSIVE_HANDLE_OPACITY = 0
export const MAX_IMMERSIVE_HANDLE_OPACITY = 1
export const IMMERSIVE_HANDLE_OPACITY_STEP = 0.05

export function clampImmersiveHandleOpacity(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_IMMERSIVE_HANDLE_OPACITY
  }
  const clamped = Math.min(MAX_IMMERSIVE_HANDLE_OPACITY, Math.max(MIN_IMMERSIVE_HANDLE_OPACITY, raw))
  return (
    Math.round(Math.round(clamped / IMMERSIVE_HANDLE_OPACITY_STEP) * IMMERSIVE_HANDLE_OPACITY_STEP * 100) /
    100
  )
}

/**
 * OS-level window opacity (0.05..1.00). Floor at 5% so users can dim the window
 * heavily without making it completely invisible and losing access to controls.
 */
export const DEFAULT_WINDOW_OPACITY = 1
export const MIN_WINDOW_OPACITY = 0.05
export const MAX_WINDOW_OPACITY = 1
export const WINDOW_OPACITY_STEP = 0.05
export const WINDOW_OPACITY_PRESETS: readonly number[] = [0.05, 0.25, 0.5, 0.75, 1]

export function clampWindowOpacity(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_WINDOW_OPACITY
  }
  const clamped = Math.min(MAX_WINDOW_OPACITY, Math.max(MIN_WINDOW_OPACITY, raw))
  return Math.round(Math.round(clamped / WINDOW_OPACITY_STEP) * WINDOW_OPACITY_STEP * 100) / 100
}

export type ImmersiveHandleDragSource = 'handle' | 'strip'

export interface ImmersiveHandleOverlayState {
  visible: boolean
  showHandlePill: boolean
  theme: AppTheme
  title: string
  /** Top drag band height in CSS px (0 = disabled). */
  dragAreaHeight: number
  /** Handle pill resting opacity (0.00..1.00). */
  handleOpacity: number
}

export interface GamePageMetrics {
  hasGameColumn: boolean
  hasMobageBar: boolean
  leftOffsetPx: number
  gameWidthPx: number
  hasSubmenu: boolean
  submenuOpen: boolean
  submenuWidthPx: number
  hasModalOverlay: boolean
  zoom: number
  scrollX?: number
}

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface PersistedWindowBounds extends WindowBounds {
  isMaximized: boolean
  /** True when the window was snapped via OS Snap / Snap Layouts when persisted. */
  wasSnapped?: boolean
}

export interface GameLoadError {
  errorCode: number
  errorDescription: string
  validatedUrl: string
  isMainFrame: boolean
  timestamp: number
}

export const DEFAULT_GAME_ZOOM_FACTOR = 1.0
export const MIN_GAME_ZOOM_FACTOR = 0.5
export const MAX_GAME_ZOOM_FACTOR = 2.0
export const GAME_ZOOM_STEP = 0.05

export function clampGameZoomFactor(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_GAME_ZOOM_FACTOR
  }
  const clamped = Math.min(MAX_GAME_ZOOM_FACTOR, Math.max(MIN_GAME_ZOOM_FACTOR, raw))
  return Math.round(clamped * 100) / 100
}

/**
 * Steps a zoom factor up or down by `step` (default 5%), snapping arbitrary 1%-precision
 * values onto the next step boundary so `+/-` and `Ctrl+wheel` stay on crisp multiples.
 */
export function stepGameZoomFactor(
  current: unknown,
  direction: 1 | -1,
  step = GAME_ZOOM_STEP,
): number {
  const stepPct = Math.max(1, Math.round(step * 100))
  const currentPct = Math.round(clampGameZoomFactor(current) * 100)
  const nextPct =
    direction > 0
      ? (Math.floor(currentPct / stepPct) + 1) * stepPct
      : (Math.ceil(currentPct / stepPct) - 1) * stepPct
  return clampGameZoomFactor(nextPct / 100)
}

/**
 * Parses a user-entered zoom percentage string (e.g. "135", "135%", "１３５％") into a
 * clamped zoom factor at 1% precision, or returns `null` when the input is not a valid number.
 */
export function parseGameZoomPercentInput(raw: string): number | null {
  const normalized = raw
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/％/g, '%')
    .replace(/．/g, '.')
    .trim()
  const match = /^(\d+(?:\.\d+)?)\s*%?$/.exec(normalized)
  if (!match) return null
  const percent = Number(match[1])
  if (!Number.isFinite(percent)) return null
  return clampGameZoomFactor(percent / 100)
}

/**
 * Font scale factor for the browser's built-in tool panel views (0.9..1.5, step 0.1).
 * Discrete steps map to explicit integer pixel sizes so Windows ClearType stays crisp.
 */
export const DEFAULT_PANEL_FONT_SCALE = 1.0
export const MIN_PANEL_FONT_SCALE = 0.9
export const MAX_PANEL_FONT_SCALE = 1.5
export const PANEL_FONT_SCALE_STEP = 0.1
export const PANEL_FONT_SCALE_PRESETS: readonly number[] = [0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5]

export function clampPanelFontScale(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PANEL_FONT_SCALE
  }
  const clamped = Math.min(MAX_PANEL_FONT_SCALE, Math.max(MIN_PANEL_FONT_SCALE, raw))
  return (
    Math.round(Math.round(clamped / PANEL_FONT_SCALE_STEP) * PANEL_FONT_SCALE_STEP * 100) / 100
  )
}

export type GameEntryId = 'web' | 'steam' | 'gree'

export const DEFAULT_GAME_ENTRY: GameEntryId = 'web'

export const GAME_ENTRY_ORIGINS: Record<GameEntryId, string> = {
  web: 'https://game.granbluefantasy.jp',
  steam: 'https://steam.granbluefantasy.com',
  gree: 'https://game.granbluefantasy.jp',
}

export function sanitizeGameEntry(raw: unknown): GameEntryId {
  if (raw === 'steam') return 'steam'
  if (raw === 'gree') return 'gree'
  return 'web'
}

export function sanitizeOptionalGameEntry(raw: unknown): GameEntryId | undefined {
  if (raw === 'steam' || raw === 'web' || raw === 'gree') return raw
  return undefined
}

export function isMobileGameEntry(entry: GameEntryId | undefined): boolean {
  return entry === 'gree'
}

export function getGameEntryOrigin(entry: GameEntryId = DEFAULT_GAME_ENTRY): string {
  return GAME_ENTRY_ORIGINS[sanitizeGameEntry(entry)]
}

export function getGameEntryUrl(entry: GameEntryId = DEFAULT_GAME_ENTRY, hashPath = ''): string {
  const origin = getGameEntryOrigin(entry)
  if (!hashPath) {
    return `${origin}/`
  }
  const normalizedHash = hashPath.startsWith('#') ? hashPath : `#${hashPath}`
  return `${origin}/${normalizedHash}`
}

export type HomePageMode = 'top' | 'mypage' | 'custom'

export interface HomePageConfig {
  mode: HomePageMode
  customUrl: string
}

export const DEFAULT_HOME_PAGE: HomePageConfig = {
  mode: 'top',
  customUrl: '',
}

export function sanitizeHomePageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_COMPANION_START_URL_LEN || hasControlChar(trimmed)) {
    return ''
  }
  try {
    const parsed = new URL(trimmed)
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && isGBFGamePageHost(parsed.hostname)) {
      return parsed.toString()
    }
  } catch {
    // Invalid URL falls back to the default entry
  }
  return ''
}

export function sanitizeHomePage(raw: unknown): HomePageConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HOME_PAGE }
  const obj = raw as Record<string, unknown>
  const mode: HomePageMode =
    obj.mode === 'mypage' || obj.mode === 'custom' ? obj.mode : 'top'
  return {
    mode,
    customUrl: sanitizeHomePageUrl(obj.customUrl),
  }
}

export function resolveHomePageUrl(
  homePage: HomePageConfig = DEFAULT_HOME_PAGE,
  entry: GameEntryId = DEFAULT_GAME_ENTRY,
): string {
  const config = sanitizeHomePage(homePage)
  if (config.mode === 'mypage') return getGameEntryUrl(entry, '#mypage')
  if (config.mode === 'custom' && config.customUrl) return config.customUrl
  return getGameEntryUrl(entry)
}

export type CompanionAudioMode = 'follow-main' | 'muted' | 'unmuted'

export const DEFAULT_COMPANION_AUDIO_MODE: CompanionAudioMode = 'follow-main'

export function isCompanionAudioMode(raw: unknown): raw is CompanionAudioMode {
  return raw === 'follow-main' || raw === 'muted' || raw === 'unmuted'
}

export function sanitizeCompanionAudioMode(raw: unknown): CompanionAudioMode {
  return isCompanionAudioMode(raw) ? raw : DEFAULT_COMPANION_AUDIO_MODE
}

export type CompanionStartPageMode = 'current' | 'mypage' | 'custom'

export interface CompanionStartPageConfig {
  mode: CompanionStartPageMode
  customUrl: string
}

export const DEFAULT_COMPANION_START_PAGE: CompanionStartPageConfig = {
  mode: 'current',
  customUrl: '',
}

const MAX_COMPANION_START_URL_LEN = 2048

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export function sanitizeCompanionStartPageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_COMPANION_START_URL_LEN || hasControlChar(trimmed)) {
    return ''
  }
  if (trimmed.startsWith('#')) {
    if (trimmed.length <= 1 || /\s/.test(trimmed)) {
      return ''
    }
    return trimmed
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
  } catch {
    // Invalid URL falls back to empty
  }
  return ''
}

export function sanitizeCompanionStartPage(raw: unknown): CompanionStartPageConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_COMPANION_START_PAGE }
  const obj = raw as Record<string, unknown>
  const mode: CompanionStartPageMode =
    obj.mode === 'mypage' || obj.mode === 'custom' ? obj.mode : 'current'
  return {
    mode,
    customUrl: sanitizeCompanionStartPageUrl(obj.customUrl),
  }
}

export function resolveCompanionStartPageUrl(
  config: CompanionStartPageConfig = DEFAULT_COMPANION_START_PAGE,
  options: { currentUrl?: string; entry?: GameEntryId } = {},
): string | undefined {
  const safe = sanitizeCompanionStartPage(config)
  const entry = sanitizeGameEntry(options.entry)
  const rawCurrent = typeof options.currentUrl === 'string' ? options.currentUrl.trim() : ''
  const currentHttpUrl =
    rawCurrent.startsWith('https://') || rawCurrent.startsWith('http://') ? rawCurrent : undefined

  if (safe.mode === 'mypage') {
    return getGameEntryUrl(entry, '#mypage')
  }
  if (safe.mode === 'custom') {
    if (safe.customUrl.startsWith('#')) {
      return getGameEntryUrl(entry, safe.customUrl)
    }
    if (safe.customUrl) {
      return safe.customUrl
    }
    return currentHttpUrl
  }
  return currentHttpUrl
}

export function isGBFGamePageHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase()
  if (!host) return false
  return (
    host === 'granbluefantasy.jp' ||
    host.endsWith('.granbluefantasy.jp') ||
    host === 'gbf.game.mbga.jp' ||
    host === 'steam.granbluefantasy.com'
  )
}

export function resolveGBFGameOrigin(
  currentPageUrl: string,
  fallbackEntry: GameEntryId = DEFAULT_GAME_ENTRY,
): string {
  const fallbackOrigin = getGameEntryOrigin(fallbackEntry)
  try {
    const parsed = new URL(currentPageUrl)
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      isGBFGamePageHost(parsed.hostname)
    ) {
      return parsed.origin
    }
  } catch {
    // Fall back to configured game entry origin
  }
  return fallbackOrigin
}

export type GreeTouchEmulationMode = 'auto' | 'always' | 'off'

export const DEFAULT_GREE_TOUCH_EMULATION_MODE: GreeTouchEmulationMode = 'off'

/** Default value for GREE CDP focus emulation (enabled by default for GREE only). */
export const DEFAULT_GREE_FOCUS_EMULATION = true

/** True for valid three-mode strings or legacy boolean preferences (`true`/`false`). */
export function isGreeTouchEmulationInput(raw: unknown): raw is GreeTouchEmulationMode | boolean {
  return raw === 'auto' || raw === 'always' || raw === 'off' || typeof raw === 'boolean'
}

/**
 * Normalizes persisted/imported GREE touch emulation preferences.
 * Legacy boolean `true` maps to `'always'` and `false` maps to `'off'`.
 */
export function normalizeGreeTouchEmulationMode(
  raw: unknown,
  fallback: GreeTouchEmulationMode = DEFAULT_GREE_TOUCH_EMULATION_MODE,
): GreeTouchEmulationMode {
  if (raw === 'auto' || raw === 'always' || raw === 'off') return raw
  if (raw === true) return 'always'
  if (raw === false) return 'off'
  return fallback
}

export interface LayoutState {
  rightWidth: number
  activeTab: ActiveRightTab
  rightCollapsed: boolean
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  isMuted: boolean
  isDevToolsOpen: boolean
  currentUrl: string
  tarouManageOpen: boolean
  skipRaidAnimCss: boolean
  /**
   * GREE (mobile SP) only: optional CDP fallback controlling when mouse input also emits touch events.
   * GREE game views already pass `--blink-settings=maxTouchPoints=0` so GBF's built-in `util/touch`
   * shim keeps native mouse working on touch-capable Windows hosts.
   * - `'off'` (default): disabled; always uses the stock native mouse cursor.
   * - `'auto'`: only on the known createjs canvas production routes
   *   (`TOUCH_ONLY_SURFACES` in `src/main/mobileTouchEmulation.ts`).
   * - `'always'`: across all GBF game pages (excluding `#authentication` and non-GBF hosts).
   * Ignored for `web`/`steam` entries.
   */
  greeTouchEmulation: GreeTouchEmulationMode
  /**
   * GREE (mobile SP) only: CDP focus emulation (`Emulation.setFocusEmulationEnabled`)
   * so the game keeps playing audio when unfocused/minimized without mutating page JS/DOM.
   * Defaults to `true`. Ignored for `web`/`steam` entries.
   */
  greeFocusEmulation: boolean
  gameZoomFactor: number
  alwaysOnTop: boolean
  isFullScreen?: boolean
  isMaximized?: boolean
  immersiveMode?: boolean
  immersiveToolbarRevealed?: boolean
  topChromeTier?: TopChromeTier
  topChromeOrder?: TopChromeOrder
  scrollXAnomaly?: boolean
  gameHoleWidth?: number | null
  /**
   * Effective main-window content width (DIP px) for TopToolbar live preview.
   * Reflects the pre-expand width when an inline tool panel temporarily expanded the window,
   * otherwise the current main-window content width (covering zoom, sidebars, and snap slots).
   */
  mainToolbarPreviewWidth?: number
  isDragging?: boolean
  gameEntry: GameEntryId
  profileId: string
  profileName: string
  profileColor: string
  gameLoadError: GameLoadError | null
  /** True while the shell is visible but the first game navigation is deferred. */
  isStarting?: boolean
}

export interface LogEntry {
  time?: string
  level?: string
  msg?: string
  message?: string
  raw?: string
}

export type TarouViewTarget = 'WindowPanel' | 'options' | 'panel' | 'ArtifactBox' | 'BuildCompare'

export type TarouMenuActionId = 'reloadTarou' | 'manageTarou' | 'backToTarou'

export interface TarouHostStatus {
  enabled: boolean
  soundEnabled: boolean
  /**
   * When true, allow Tarou's sidePanel/WindowPanel (`src/views/sidePanel/main.html`) to
   * scale proportionally above 360px instead of locking at 1:1. Optional on the type so
   * existing status literals stay valid; `TarouExtensionHost` always populates a boolean.
   */
  autoScaleEnabled?: boolean
  loaded: boolean
  sourceDir: string | null
  sourceSource: string
  extensionId: string | null
  name: string | null
  version: string | null
  sidePanelUrl: string | null
  badgeText: string
  error: string | null
  /**
   * Declared permissions this host cannot honour. Populated on a successful load so the
   * panel can warn about silently dead features instead of reporting a clean mount.
   */
  capabilityGaps: ExtensionCapabilityGap[]
  /**
   * Structured attribution of `error`, produced by the generic extension loader
   * on the failure path only. Optional so existing status literals stay valid,
   * and typed generically so any extension host can carry the same field.
   */
  loadFailure?: ExtensionLoadFailure | null
}

export const DEFAULT_PROFILE_ID = 'default'
export const DEFAULT_PROFILE_NAME = '主账号'
export const DEFAULT_PROFILE_PARTITION = 'persist:gbf-game'
export const DEFAULT_PROFILE_COLOR = '#38bdf8'
export const MAX_PROFILE_NAME_LEN = 32

export const PROFILE_PRESET_COLORS: readonly string[] = [
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
  '#f97316',
]

export interface ProfileInfo {
  id: string
  name: string
  partition: string
  color: string
  gameEntry?: GameEntryId
  isDefault: boolean
  isPrimary?: boolean
  isRunning: boolean
  isHibernated?: boolean
  createdAt: number
}

export interface CreateProfileInput {
  name: string
  color?: string
  gameEntry?: GameEntryId
  dockSide?: WindowDockSide
}

export interface RenameProfileInput {
  id: string
  name: string
  color?: string
}

export interface SetProfileGameEntryInput {
  id: string
  gameEntry: GameEntryId | null
}

export interface ReorderProfilesInput {
  orderedIds: string[]
}

export interface ProfileActionResult {
  ok: boolean
  profile?: ProfileInfo
  profiles?: ProfileInfo[]
  dockState?: DockState
  error?: string
}

export type AppTheme = 'dark' | 'light'

export type AppLanguage = 'zh' | 'ja' | 'en'

export type ToolPanelAttachmentMode = 'detached' | 'inline'

export interface BossKeyConfig {
  enabled: boolean
  accelerator: string
  muteOnHide: boolean
}

export type UpdateInstallMode = 'nsis' | 'portable' | 'download-only' | 'none'

export type UpdateReleaseAssetKind =
  | 'nsis'
  | 'win-zip'
  | 'mac-dmg'
  | 'mac-zip'
  | 'win-portable-manifest'
  | 'mac-portable-manifest'

export interface UpdateReleaseAssetInfo {
  name: string
  url: string
  size: number
  sha256: string | null
  kind: UpdateReleaseAssetKind
  electronVersion?: string | null
}

export type PortableLayerKey = 'code' | 'fonts' | 'deps' | 'engine' | 'static'

export type PortableManifestPlatform = 'win32' | 'darwin'
export type PortableManifestArch = 'x64' | 'universal'

export interface PortableManifestLayerInfo {
  file: string
  size: number
  sha256: string
}

export interface PortableManifestExtraResource {
  path: string
  size: number
  sha256: string
  layer: 'engine' | 'static'
}

export interface PortableUpdateManifest {
  schemaVersion: 1
  appVersion: string
  platform: PortableManifestPlatform
  arch: PortableManifestArch
  electronVersion: string
  asar: {
    sha256: string
    size: number
    headerJsonBase64: string
  }
  extraResources: PortableManifestExtraResource[]
  layers: Partial<Record<PortableLayerKey, PortableManifestLayerInfo>>
}

export interface AppSettings {
  onboardingCompleted: boolean
  gameEntry: GameEntryId
  theme: AppTheme
  language: AppLanguage
  /** Font scale factor for built-in tool panel views (0.9..1.5, step 0.1). */
  panelFontScale: number
  keepRunningInBackground: boolean
  bossKey: BossKeyConfig
  bossKeyRegistered: boolean
  bossKeyError: string | null
  autoCheckUpdates: boolean
  ignoredUpdateVersion: string | null
  debugMode: boolean
  homePage: HomePageConfig
  /** Default start page when opening a companion window without an explicit target URL. */
  companionStartPage: CompanionStartPageConfig
  /** Default mute policy applied when opening a new `'game'` companion window. */
  companionAudioMode: CompanionAudioMode
  /** Show the Tarou shortcut in the top toolbar (opt-in, default off). */
  tarouToolbarButtonEnabled: boolean
  /** Show the Userscripts quick-toggle button in the top toolbar when userscripts are enabled (opt-in, default off). */
  userscriptsToolbarButtonEnabled: boolean
  /** Show the custom extensions button in the top toolbar when custom extensions are enabled (opt-in, default off). */
  customExtensionsToolbarButtonEnabled: boolean
  /**
   * Keep the bookmark strip and floating ball visible (and clickable) while the window is not
   * focused. On by default: hiding them on blur reads as a defect, and the overlays only float
   * above other applications when the window itself is pinned on top.
   */
  overlayPersistentWhenUnfocused: boolean
  /** Auto-snap child windows (companions, tool panel, popups, alt profiles) when dragged near the main window edge. */
  windowAutoSnapEnabled: boolean
  /** Paste a validated raid ID when clicking the empty input on the raid ID page. */
  raidIdAutoPasteEnabled: boolean
  /**
   * macOS only: two-finger trackpad swipe navigates history (back / forward).
   * Enabled by default on macOS (false on other platforms); recognised by a native NSEvent monitor.
   */
  trackpadSwipeEnabled: boolean
  /**
   * macOS only: swipe direction mapping for back / forward navigation.
   * `left` = macOS system default (follows system "Natural scrolling" like Safari / Chrome);
   * `right` = reversed direction. Stored values remain `'left' | 'right'` for config compatibility.
   */
  trackpadSwipeBackDirection: TrackpadSwipeBackDirection
  /** Where the functional tool panel lives: separate dockable window or inline right pane. */
  toolPanelAttachment: ToolPanelAttachmentMode
  /** How the top toolbar is revealed while immersive mode is active. */
  immersiveToolbarTrigger: ImmersiveToolbarTriggerMode
  /** Hover dwell duration in milliseconds before revealing the top toolbar in hover mode (0..1000). */
  immersiveHoverDelayMs: number
  /** Horizontal trigger area for immersive hover mode: top-center or full top edge. */
  immersiveHoverArea: ImmersiveHoverArea
  /** Center anchor for top-center hover hotzone when inline tool panel is expanded. */
  immersiveHoverCenterAnchor: ImmersiveHoverCenterAnchor
  /** Auto-hide delay in milliseconds after cursor leaves the revealed immersive toolbar (0..3000). */
  immersiveToolbarHideDelayMs: number
  /** Top-edge drag band height in immersive mode (0..40 px, 0 disables window dragging). */
  immersiveDragAreaHeightPx: number
  /** Resting opacity of the immersive top-center handle pill (0.00..1.00). */
  immersiveHandleOpacity: number
  /** OS-level opacity applied to browser windows and attached overlays (0.05..1.00). */
  windowOpacity: number
  /** When true, only apply `windowOpacity` while no window of this app is focused. */
  windowOpacityOnlyWhenUnfocused: boolean
  /**
   * Windows only (opt-in, default false): append `--use-angle=gl` before `app.whenReady()` to
   * switch Chromium's ANGLE backend from D3D11 to hardware OpenGL when D3D11 transparent overlays
   * black out or flicker on affected GPU drivers. Takes effect after restarting the app.
   */
  useAngleOpenGL: boolean
  /** Show an in-window top toast when an extension calls chrome.notifications.create/update. */
  extensionInGameToastEnabled: boolean
  /** Show a bottom-right desktop popup card when an extension calls chrome.notifications.create/update. */
  extensionDesktopNotificationEnabled: boolean
  /** Show a persistent compact address bar in the top toolbar (opt-in, default off). */
  addressBarVisible: boolean
  /** Search engine used for non-URL queries in the address bar. */
  addressBarSearchEngine: AddressBarSearchEngine
  /** User-saved quick-access sites shown in the native quick sites menu. */
  addressBarQuickSites: QuickSiteItem[]
  /** Pull-down top chrome expansion tier: 0 = compact (34px), 1 = first extra row, 2 = both rows. */
  topChromeTier: TopChromeTier
  /** Order of the two expandable top chrome rows beneath the compact titlebar. */
  topChromeOrder: TopChromeOrder
  /** Customizable main top toolbar layout (left/right zone ordering and item visibility modes). */
  topToolbar: TopToolbarConfig
}

export const DEFAULT_BOSS_KEY_CONFIG: BossKeyConfig = {
  enabled: false,
  accelerator: 'Alt+Q',
  muteOnHide: true,
}

export type TrackpadSwipeBackDirection = 'left' | 'right'

export const DEFAULT_APP_SETTINGS: AppSettings = {
  onboardingCompleted: false,
  gameEntry: DEFAULT_GAME_ENTRY,
  theme: 'light',
  language: 'zh',
  panelFontScale: DEFAULT_PANEL_FONT_SCALE,
  keepRunningInBackground: true,
  bossKey: { ...DEFAULT_BOSS_KEY_CONFIG },
  bossKeyRegistered: false,
  bossKeyError: null,
  autoCheckUpdates: true,
  ignoredUpdateVersion: null,
  debugMode: false,
  homePage: { ...DEFAULT_HOME_PAGE },
  companionStartPage: { ...DEFAULT_COMPANION_START_PAGE },
  companionAudioMode: DEFAULT_COMPANION_AUDIO_MODE,
  tarouToolbarButtonEnabled: false,
  userscriptsToolbarButtonEnabled: false,
  customExtensionsToolbarButtonEnabled: false,
  overlayPersistentWhenUnfocused: true,
  windowAutoSnapEnabled: true,
  raidIdAutoPasteEnabled: true,
  trackpadSwipeEnabled: false,
  trackpadSwipeBackDirection: 'left',
  toolPanelAttachment: 'detached',
  immersiveToolbarTrigger: 'handle',
  immersiveHoverDelayMs: DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  immersiveHoverArea: 'center',
  immersiveHoverCenterAnchor: 'main',
  immersiveToolbarHideDelayMs: DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  immersiveDragAreaHeightPx: DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  immersiveHandleOpacity: DEFAULT_IMMERSIVE_HANDLE_OPACITY,
  windowOpacity: DEFAULT_WINDOW_OPACITY,
  windowOpacityOnlyWhenUnfocused: false,
  useAngleOpenGL: false,
  extensionInGameToastEnabled: true,
  extensionDesktopNotificationEnabled: true,
  addressBarVisible: false,
  addressBarSearchEngine: DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  addressBarQuickSites: [],
  topChromeTier: DEFAULT_TOP_CHROME_TIER,
  topChromeOrder: DEFAULT_TOP_CHROME_ORDER,
  topToolbar: DEFAULT_TOP_TOOLBAR_CONFIG,
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateProgressInfo {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export interface UpdateStatusState {
  phase: UpdatePhase
  currentVersion: string
  availableVersion: string | null
  releaseDate: string | null
  releaseNotes: string | null
  progress: UpdateProgressInfo | null
  canAutoInstall: boolean
  installMode: UpdateInstallMode
  selectedAsset: UpdateReleaseAssetInfo | null
  availableAssets: UpdateReleaseAssetInfo[]
  platform: NodeJS.Platform
  downloadedFilePath: string | null
  canOpenDownloadedFile: boolean
  stageNote?: 'verifying' | 'extracting' | null
  isPackaged: boolean
  dismissed: boolean
  lastCheckedAt: number | null
  error: string | null
}

export type UpdateDialogAction =
  | 'download'
  | 'cancel-download'
  | 'open-page'
  | 'not-now'
  | 'skip'
  | 'install'
  | 'open-downloaded'
  | 'reveal-downloaded'
  | 'copy-asset-url'
  | 'open-asset-url'
  | 'retry'
  | 'close'

export interface UpdateDialogActionPayload {
  assetUrl?: string
}

export interface UpdateDialogSnapshot {
  state: UpdateStatusState
  theme: AppTheme
  language: AppLanguage
  cacheDirRisk?: CacheDirRiskInfo | null
}

export interface UpdateDialogApi {
  getSnapshot(): Promise<UpdateDialogSnapshot | null>
  onSnapshot(cb: (snapshot: UpdateDialogSnapshot) => void): () => void
  performAction(
    action: UpdateDialogAction,
    payload?: UpdateDialogActionPayload,
  ): Promise<{ ok: boolean; error?: string }>
}

export type WindowDockSide = 'none' | 'left' | 'right'

export type DockWindowKind =
  | 'toolPanel'
  | 'extensionPopup'
  | 'tarouPopup'
  | 'companion'
  | 'profileWindow'

export interface WindowDockPlacement {
  windowKey: string
  kind: DockWindowKind
  dockSide: WindowDockSide
  bounds?: WindowBounds
  updatedAt?: number
}

export interface DockState {
  toolPanelMode: WindowDockSide
  tarouPopupMode: WindowDockSide
  profileWindowMode: WindowDockSide
  companionMode: WindowDockSide
  placements: Record<string, WindowDockPlacement>
}

export const DEFAULT_DOCK_STATE: DockState = {
  toolPanelMode: 'right',
  tarouPopupMode: 'none',
  profileWindowMode: 'none',
  companionMode: 'right',
  placements: {},
}

export interface SetProfileDockModeInput {
  profileId?: string
  dockSide: WindowDockSide
}

export const APP_SHORT_NAME = 'GBF Accel Browser'
export const APP_FULL_NAME = 'GBF Accelerator Browser'
export const APP_REPO_SLUG = 'Sagisawa/GBF-Accelerator-Browser'
export const APP_REPO_URL = 'https://github.com/Sagisawa/GBF-Accelerator-Browser'
export const APP_PATCH_REPO_SLUG = 'Sagisawa/GBF-Accelerator-Assets'
export const APP_PATCH_REPO_URL = 'https://github.com/Sagisawa/GBF-Accelerator-Assets'
export const APP_PATCH_TAG_PREFIX = 'browser-v'
export const APP_FEEDBACK_EMAIL = 'sagisawa_dev@foxmail.com'
export const APP_QQ_GROUP_NUMBER = '1138312871'
export const APP_NGA_THREAD_URL = 'https://ngabbs.com/read.php?tid=48001125'

export interface AppMeta {
  name: string
  shortName: string
  version: string
  repoSlug: string
  repoUrl: string
  feedbackEmail?: string
  qqGroupNumber?: string
  ngaThreadUrl?: string
  platform?: NodeJS.Platform
  angleOpenGLEnabled?: boolean
  angleOpenGLOverriddenByCli?: boolean
  angleCliFlag?: string | null
}

export interface OpenCompanionInput {
  url?: string
  dockSide?: WindowDockSide
  /** Force opening a separate external companion window instead of adding a tab to an existing one. */
  forceNewWindow?: boolean
}

export type CompanionWindowKind = 'game' | 'external'

export interface CompanionTabSummary {
  id: string
  title: string
  url: string
  faviconUrl?: string
  isLoading?: boolean
  isActive: boolean
}

export type CompanionTitlebarAction =
  | 'back'
  | 'forward'
  | 'reload'
  | 'hardReload'
  | 'toggleMute'
  | 'toggleAlwaysOnTop'
  | 'popupMenu'
  | 'popupQuickSites'
  | 'toggleQuickSite'
  | 'navigate'
  | 'focusGame'
  | 'newTab'
  | 'activateTab'
  | 'closeTab'
  | 'popupTabContextMenu'
  | 'minimize'
  | 'toggleMaximize'
  | 'close'
  | 'setTopChromeTier'
  | 'setTopChromeOrder'
  | 'topChromeDragPreview'
  | 'activateBookmark'
  | 'openBookmarkInCompanion'
  | 'popupBookmarkMenu'
  | 'prewarmBookmarkOverflow'
  | 'syncBookmarkOverflow'
  | 'openBookmarkManager'
  | 'reorderTopBarBookmark'
  | 'floatingBallNavigate'
  | 'floatingBallSave'
  | 'floatingBallContextMenu'
  | 'floatingBallOverflowMenu'

export interface CompanionTitlebarActionPayload {
  action: CompanionTitlebarAction
  anchorX?: number
  url?: string
  tabId?: string
  tier?: TopChromeTier
  order?: TopChromeOrder
  extraHeight?: number | null
  animateBack?: boolean
  bookmarkIndex?: number
  targetPosition?: number
  bookmarkMenuMode?: TopBookmarkMenuMode
  parentId?: number
  overflowBookmarkIndices?: number[]
  ballId?: string
  ballIds?: string[]
}

export interface CompanionTitlebarState {
  platform: NodeJS.Platform
  theme: AppTheme
  language: AppLanguage
  windowKind?: CompanionWindowKind
  title: string
  /**
   * Hover tooltip for the title slot; defaults to `title` when omitted.
   *
   * External pages get ` · <account name>` appended here for non-default profiles so several
   * companion windows on the same wiki stay distinguishable without widening the 34px bar.
   */
  titleTooltip?: string
  /**
   * Normalized `data:image/png;base64,...` favicon of the external page being shown.
   *
   * `null` (or absent) on GBF / Mobage / GREE / DMM / Yahoo pages, and whenever no decodable
   * icon could be produced — the renderer then falls back to a `<Globe>` glyph.
   */
  pageFaviconDataUrl?: string | null
  profileColor: string
  isMuted: boolean
  alwaysOnTop?: boolean
  isMaximized: boolean
  isFullScreen: boolean
  hasDesktopPageBarActive: boolean
  currentUrl: string
  gameEntry: GameEntryId
  addressBarVisible: boolean
  addressBarSearchEngine: AddressBarSearchEngine
  isCurrentUrlQuickSite: boolean
  canGoForward?: boolean
  tabs?: CompanionTabSummary[]
  activeTabId?: string
  canOpenNewTab?: boolean
  focusAddressBarSeq?: number
  topChromeTier?: TopChromeTier
  topChromeOrder?: TopChromeOrder
  bookmarks?: BookmarkItem[]
  bookmarkTopBarOrder?: string[]
  bookmarkTopBarOverflowMode?: TopBarOverflowMode
  bookmarkFavicons?: QuickSiteFaviconMap
  floatingBallState?: FloatingBallState
  toolbarPrefs?: CompanionToolbarPrefs
}

export interface CompanionTitlebarMaxButtonState {
  hovered: boolean
  active: boolean
}

export interface CompanionTitlebarApi {
  platform: NodeJS.Platform
  getState(): Promise<CompanionTitlebarState | null>
  onState(cb: (state: CompanionTitlebarState) => void): () => void
  onMaxButtonState(cb: (state: CompanionTitlebarMaxButtonState) => void): () => void
  onFocusAddressBar(cb: () => void): () => void
  onTopChromeMotion?(cb: (payload: TopChromeMotionPayload) => void): () => void
  sendAction(payload: CompanionTitlebarActionPayload): void
}

export type DownloadItemState = 'progressing' | 'completed' | 'cancelled' | 'interrupted'

export interface DownloadItemInfo {
  id: string
  filename: string
  url: string
  savePath: string
  receivedBytes: number
  totalBytes: number
  percent: number | null
  speedBytesPerSec: number
  state: DownloadItemState
  startedAt: number
  updatedAt: number
}

export type GpuStatusInfoLevel = 'complete' | 'basic' | 'unavailable'

export interface GpuStatusQueryOptions {
  force?: boolean
  maxAgeMs?: number
  acknowledgeCrashCount?: number
}

export interface GpuStatusDevice {
  vendorId?: number
  deviceId?: number
  active?: boolean
  deviceString?: string
  driverVendor?: string
  driverVersion?: string
}

export interface GpuStatusSnapshot {
  infoLevel: GpuStatusInfoLevel
  featureStatusReady: boolean
  featureStatus: Record<string, string> | null
  glRenderer: string | null
  glImplementationParts: string | null
  devices: GpuStatusDevice[] | null
  gpuInfoUnavailable: boolean
  gpuProcessCrashCount: number
  acknowledgedCrashCount: number
  sampledAt: number
}
