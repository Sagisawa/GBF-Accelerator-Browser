import { normalizeAppLanguage } from './i18n'
import {
  applyLegacyToolbarFlagsToConfig,
  areTopToolbarConfigsEqual,
  cloneTopToolbarConfig,
  createDefaultTopToolbarConfig,
  extractLegacyToolbarFlags,
  sanitizeTopToolbarConfig,
  type TopToolbarConfig,
} from './toolbar'
import {
  clampImmersiveDragAreaHeightPx,
  clampImmersiveHandleOpacity,
  clampImmersiveHoverDelayMs,
  clampImmersiveToolbarHideDelayMs,
  clampPanelFontScale,
  clampWindowOpacity,
  DEFAULT_APP_SETTINGS,
  DEFAULT_BOSS_KEY_CONFIG,
  DEFAULT_COMPANION_START_PAGE,
  DEFAULT_HOME_PAGE,
  DEFAULT_TOP_CHROME_ORDER,
  DEFAULT_TOP_CHROME_TIER,
  isCompanionAudioMode,
  sanitizeAddressBarQuickSites,
  sanitizeAddressBarSearchEngine,
  sanitizeCompanionAudioMode,
  sanitizeCompanionStartPage,
  sanitizeGameEntry,
  sanitizeHomePage,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type AppLanguage,
  type AppSettings,
  type AppTheme,
  type BossKeyConfig,
  type CompanionStartPageConfig,
  type HomePageConfig,
  type ImmersiveHoverArea,
  type ImmersiveHoverCenterAnchor,
  type ImmersiveToolbarTriggerMode,
  type QuickSiteItem,
  type ToolPanelAttachmentMode,
  type TrackpadSwipeBackDirection,
} from './types'

export type AppSettingsPersistedFieldKey = Exclude<
  keyof AppSettings,
  'bossKey' | 'bossKeyRegistered' | 'bossKeyError'
>

export type AppSettingsFieldGroup =
  | 'general'
  | 'navigation'
  | 'window'
  | 'input'
  | 'immersive'
  | 'topBar'
  | 'notifications'

/** Pure data-config settings groups accepted by `APP_PATCH_SETTINGS`. */
export type AppSettingsGroupName = AppSettingsFieldGroup

/** Internal / command-driven fields excluded from generic `APP_PATCH_SETTINGS`. */
export type NonPatchableAppSettingsKey = 'onboardingCompleted' | 'ignoredUpdateVersion'

export type GeneralSettingsKey =
  | 'gameEntry'
  | 'theme'
  | 'language'
  | 'panelFontScale'
  | 'keepRunningInBackground'
  | 'autoCheckUpdates'
  | 'debugMode'

export type NavigationSettingsKey = 'homePage' | 'companionStartPage'

export type WindowSettingsKey =
  | 'overlayPersistentWhenUnfocused'
  | 'windowAutoSnapEnabled'
  | 'companionAudioMode'
  | 'windowOpacity'
  | 'windowOpacityOnlyWhenUnfocused'
  | 'disableDirectComposition'
  | 'toolPanelAttachment'

export type InputSettingsKey =
  | 'raidIdAutoPasteEnabled'
  | 'trackpadSwipeEnabled'
  | 'trackpadSwipeBackDirection'

export type ImmersiveSettingsKey =
  | 'immersiveToolbarTrigger'
  | 'immersiveHoverDelayMs'
  | 'immersiveHoverArea'
  | 'immersiveHoverCenterAnchor'
  | 'immersiveToolbarHideDelayMs'
  | 'immersiveDragAreaHeightPx'
  | 'immersiveHandleOpacity'

export type TopBarSettingsKey =
  | 'topChromeTier'
  | 'topChromeOrder'
  | 'topToolbar'
  | 'addressBarVisible'
  | 'addressBarSearchEngine'
  | 'addressBarQuickSites'
  | 'tarouToolbarButtonEnabled'
  | 'userscriptsToolbarButtonEnabled'
  | 'customExtensionsToolbarButtonEnabled'

export type NotificationSettingsKey =
  | 'extensionInGameToastEnabled'
  | 'extensionDesktopNotificationEnabled'

export type GeneralSettingsPatch = Partial<Pick<AppSettings, GeneralSettingsKey>>
export type NavigationSettingsPatch = Partial<Pick<AppSettings, NavigationSettingsKey>>
export type WindowSettingsPatch = Partial<Pick<AppSettings, WindowSettingsKey>>
export type InputSettingsPatch = Partial<Pick<AppSettings, InputSettingsKey>>
export type ImmersiveSettingsPatch = Partial<Pick<AppSettings, ImmersiveSettingsKey>>
export type TopBarSettingsPatch = Partial<Pick<AppSettings, TopBarSettingsKey>>
export type NotificationSettingsPatch = Partial<Pick<AppSettings, NotificationSettingsKey>>
export type BossKeySettingsPatch = Partial<BossKeyConfig>

export interface AppSettingsGroupPatchMap {
  general: GeneralSettingsPatch
  navigation: NavigationSettingsPatch
  window: WindowSettingsPatch
  input: InputSettingsPatch
  immersive: ImmersiveSettingsPatch
  topBar: TopBarSettingsPatch
  notifications: NotificationSettingsPatch
}

export type AppSettingsGroupPatchPayload = {
  [G in AppSettingsGroupName]: {
    group: G
    patch: AppSettingsGroupPatchMap[G]
  }
}[AppSettingsGroupName]

export type AppSettingsPatch = Partial<Pick<AppSettings, AppSettingsPersistedFieldKey>> & {
  bossKey?: BossKeySettingsPatch
}

export type PersistedAppSettings = Partial<Pick<AppSettings, AppSettingsPersistedFieldKey>> & {
  onboardingCompleted: boolean
  bossKey: BossKeyConfig
}

export const APP_SETTINGS_GROUP_NAMES: readonly AppSettingsGroupName[] = [
  'general',
  'navigation',
  'window',
  'input',
  'immersive',
  'topBar',
  'notifications',
] as const

const APP_SETTINGS_GROUP_SET: ReadonlySet<string> = new Set(APP_SETTINGS_GROUP_NAMES)

export function isAppSettingsGroupName(raw: unknown): raw is AppSettingsGroupName {
  return typeof raw === 'string' && APP_SETTINGS_GROUP_SET.has(raw)
}

function getRuntimePlatform(override?: NodeJS.Platform): NodeJS.Platform {
  if (override) return override
  return typeof process !== 'undefined' && typeof process.platform === 'string'
    ? process.platform
    : 'win32'
}

export function sanitizeToolPanelAttachment(raw: unknown): ToolPanelAttachmentMode {
  return raw === 'inline' ? 'inline' : 'detached'
}

/**
 * macOS ships the gesture enabled: it is the platform the feature exists for, and a
 * default-off toggle means nobody discovers it. Other platforms have no NSEvent monitor,
 * so they stay off and the UI is not even rendered.
 */
export function defaultTrackpadSwipeEnabled(platform?: NodeJS.Platform): boolean {
  return getRuntimePlatform(platform) === 'darwin'
}

/**
 * macOS-only feature: the native scroll-swipe monitor is never registered on other
 * platforms and the settings card is not rendered there, so a profile imported from a
 * Mac must not be able to leave `trackpadSwipeEnabled: true` behind elsewhere — it would
 * surface in diagnostics as "enabled" while no monitor exists, and the UI offers no way
 * to turn it off.
 */
export function sanitizeTrackpadSwipeEnabled(
  raw: unknown,
  platform?: NodeJS.Platform,
): boolean {
  if (getRuntimePlatform(platform) !== 'darwin') return false
  return typeof raw === 'boolean' ? raw : defaultTrackpadSwipeEnabled(platform)
}

export function sanitizeTrackpadSwipeBackDirection(raw: unknown): TrackpadSwipeBackDirection {
  return raw === 'right' ? 'right' : 'left'
}

export function sanitizeImmersiveToolbarTrigger(raw: unknown): ImmersiveToolbarTriggerMode {
  return raw === 'hover' || raw === 'shortcut' ? raw : 'handle'
}

export function sanitizeImmersiveHoverArea(raw: unknown): ImmersiveHoverArea {
  return raw === 'full' ? 'full' : 'center'
}

export function sanitizeImmersiveHoverCenterAnchor(raw: unknown): ImmersiveHoverCenterAnchor {
  return raw === 'window' ? 'window' : 'main'
}

export function sanitizeImmersiveHoverDelayMs(raw: unknown): number {
  return clampImmersiveHoverDelayMs(raw)
}

export function sanitizeImmersiveToolbarHideDelayMs(raw: unknown): number {
  return clampImmersiveToolbarHideDelayMs(raw)
}

export function sanitizeImmersiveDragAreaHeightPx(raw: unknown): number {
  return clampImmersiveDragAreaHeightPx(raw)
}

export function sanitizeImmersiveHandleOpacity(raw: unknown): number {
  return clampImmersiveHandleOpacity(raw)
}

export function sanitizeWindowOpacity(raw: unknown): number {
  return clampWindowOpacity(raw)
}

/**
 * Extracts the Windows build number from `os.release()` (e.g. `10.0.19045` -> `19045`,
 * `10.0.26200` -> `26200`), returning `null` when unavailable or malformed.
 */
export function parseWindowsBuildNumber(osRelease?: string): number | null {
  if (typeof osRelease !== 'string') return null
  const match = /^\d+\.\d+\.(\d+)/.exec(osRelease.trim())
  if (!match) return null
  const build = Number(match[1])
  if (!Number.isInteger(build) || build <= 0) return null
  return build
}

/**
 * Scheme B default: disable DirectComposition out of the box on Windows 10 (build < 22000)
 * where DWM + partial swap drops alpha on transparent overlays, while keeping Windows 11 and
 * non-Windows platforms at their native default (`false`).
 */
export function defaultDisableDirectComposition(
  platform?: NodeJS.Platform,
  osRelease?: string,
): boolean {
  if (getRuntimePlatform(platform) !== 'win32' || typeof osRelease !== 'string') return false
  const majorMatch = /^(\d+)\./.exec(osRelease.trim())
  if (!majorMatch || Number(majorMatch[1]) !== 10) return false
  const build = parseWindowsBuildNumber(osRelease)
  return build !== null && build < 22000
}

/**
 * Windows-only setting: forced `false` outside win32 so imported configs or mocks never leave
 * an inactive compatibility switch enabled on macOS/Linux.
 */
export function sanitizeDisableDirectComposition(
  raw: unknown,
  platform?: NodeJS.Platform,
  osRelease?: string,
): boolean {
  if (getRuntimePlatform(platform) !== 'win32') return false
  return typeof raw === 'boolean' ? raw : defaultDisableDirectComposition(platform, osRelease)
}

export function sanitizeAppTheme(raw: unknown): AppTheme {
  return raw === 'dark' ? 'dark' : 'light'
}

export function sanitizeAppLanguage(raw: unknown): AppLanguage {
  return normalizeAppLanguage(raw)
}

export function sanitizePanelFontScale(raw: unknown): number {
  return clampPanelFontScale(raw)
}

export function sanitizeIgnoredUpdateVersion(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 64) return null
  return trimmed
}

export function sanitizeBossKeyConfig(raw: unknown): BossKeyConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_BOSS_KEY_CONFIG }
  }
  const obj = raw as Record<string, unknown>
  const rawAccel = typeof obj.accelerator === 'string' ? obj.accelerator.trim() : ''
  const accelerator =
    rawAccel.length > 0 && rawAccel.length <= 64 ? rawAccel : DEFAULT_BOSS_KEY_CONFIG.accelerator
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_BOSS_KEY_CONFIG.enabled,
    accelerator,
    muteOnHide:
      typeof obj.muteOnHide === 'boolean' ? obj.muteOnHide : DEFAULT_BOSS_KEY_CONFIG.muteOnHide,
  }
}

/**
 * Runtime allow-list filter for boss-key command payloads (`APP_UPDATE_BOSS_KEY`).
 * Uses strict boolean checks so malformed non-boolean values (e.g. `'false'`) are ignored
 * rather than coerced via `Boolean(...)`.
 */
export function sanitizeBossKeyPatch(raw: unknown): BossKeySettingsPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const src = raw as Record<string, unknown>
  const out: BossKeySettingsPatch = {}
  if (typeof src.enabled === 'boolean') out.enabled = src.enabled
  if (typeof src.accelerator === 'string') out.accelerator = src.accelerator
  if (typeof src.muteOnHide === 'boolean') out.muteOnHide = src.muteOnHide
  return out
}

export function areQuickSiteListsEqual(
  a: ReadonlyArray<QuickSiteItem>,
  b: ReadonlyArray<QuickSiteItem>,
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.id !== b[i]!.id || a[i]!.title !== b[i]!.title || a[i]!.url !== b[i]!.url) {
      return false
    }
  }
  return true
}

function areStartPagesEqual<T extends { mode: string; customUrl: string }>(a: T, b: T): boolean {
  return a.mode === b.mode && a.customUrl === b.customUrl
}

function sanitizeBoolean(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback
}

/**
 * Compile-time mapping tying every persisted key in `APP_SETTINGS_FIELD_SPECS` to its
 * exact `*SettingsKey` group union so compile-time types and runtime allow-lists cannot drift.
 */
type ExpectedFieldGroup<K extends AppSettingsPersistedFieldKey> = K extends
  | GeneralSettingsKey
  | NonPatchableAppSettingsKey
  ? 'general'
  : K extends NavigationSettingsKey
    ? 'navigation'
    : K extends WindowSettingsKey
      ? 'window'
      : K extends InputSettingsKey
        ? 'input'
        : K extends ImmersiveSettingsKey
          ? 'immersive'
          : K extends TopBarSettingsKey
            ? 'topBar'
            : K extends NotificationSettingsKey
              ? 'notifications'
              : never

type ExpectedFieldPatchable<K extends AppSettingsPersistedFieldKey> =
  K extends NonPatchableAppSettingsKey ? false : true | undefined

export interface AppSettingsEnvContext {
  platform?: NodeJS.Platform
  osRelease?: string
}

interface AppSettingsFieldSpec<K extends AppSettingsPersistedFieldKey> {
  group: ExpectedFieldGroup<K>
  /** Allowed in renderer/shell `patchSettingsGroup` IPC payloads (defaults to true). */
  patchable?: ExpectedFieldPatchable<K>
  /** Included in user-facing config backup export/import (defaults to true). */
  exportable?: boolean
  sanitize: (
    raw: unknown,
    fallback: AppSettings[K],
    env?: AppSettingsEnvContext,
  ) => AppSettings[K]
  clone?: (value: AppSettings[K]) => AppSettings[K]
  equal?: (a: AppSettings[K], b: AppSettings[K]) => boolean
  /** Optional predicate restricting which raw backup values may overwrite current settings on import. */
  importAccepts?: (raw: unknown) => boolean
}

function booleanFieldSpec<K extends AppSettingsPersistedFieldKey>(
  group: ExpectedFieldGroup<K>,
  options?: { exportable?: boolean; patchable?: ExpectedFieldPatchable<K> },
): AppSettingsFieldSpec<K> {
  return {
    group,
    exportable: options?.exportable,
    patchable: options?.patchable,
    sanitize: (raw, fallback) => sanitizeBoolean(raw, fallback as boolean) as AppSettings[K],
    importAccepts: (raw) => typeof raw === 'boolean',
  }
}

export const APP_SETTINGS_FIELD_SPECS: {
  [K in AppSettingsPersistedFieldKey]: AppSettingsFieldSpec<K>
} = {
  // general
  onboardingCompleted: booleanFieldSpec('general', { exportable: false, patchable: false }),
  gameEntry: {
    group: 'general',
    sanitize: (raw) => sanitizeGameEntry(raw),
  },
  theme: {
    group: 'general',
    sanitize: (raw) => sanitizeAppTheme(raw),
    importAccepts: (raw) => raw === 'light' || raw === 'dark',
  },
  language: {
    group: 'general',
    sanitize: (raw) => sanitizeAppLanguage(raw),
    importAccepts: (raw) => raw === 'zh' || raw === 'ja' || raw === 'en',
  },
  panelFontScale: {
    group: 'general',
    sanitize: (raw) => sanitizePanelFontScale(raw),
  },
  keepRunningInBackground: booleanFieldSpec('general'),
  autoCheckUpdates: booleanFieldSpec('general'),
  ignoredUpdateVersion: {
    group: 'general',
    patchable: false,
    exportable: false,
    sanitize: (raw) => sanitizeIgnoredUpdateVersion(raw),
  },
  debugMode: booleanFieldSpec('general', { exportable: false }),

  // navigation
  homePage: {
    group: 'navigation',
    sanitize: (raw) => sanitizeHomePage(raw),
    clone: (v: HomePageConfig) => ({ ...v }),
    equal: areStartPagesEqual,
  },
  companionStartPage: {
    group: 'navigation',
    sanitize: (raw) => sanitizeCompanionStartPage(raw),
    clone: (v: CompanionStartPageConfig) => ({ ...v }),
    equal: areStartPagesEqual,
  },

  // window
  overlayPersistentWhenUnfocused: booleanFieldSpec('window'),
  windowAutoSnapEnabled: booleanFieldSpec('window'),
  companionAudioMode: {
    group: 'window',
    sanitize: (raw) => sanitizeCompanionAudioMode(raw),
    importAccepts: isCompanionAudioMode,
  },
  windowOpacity: {
    group: 'window',
    sanitize: (raw) => sanitizeWindowOpacity(raw),
  },
  windowOpacityOnlyWhenUnfocused: booleanFieldSpec('window'),
  disableDirectComposition: {
    group: 'window',
    exportable: false,
    sanitize: (raw, _fallback, env) =>
      sanitizeDisableDirectComposition(raw, env?.platform, env?.osRelease),
  },
  toolPanelAttachment: {
    group: 'window',
    sanitize: (raw) => sanitizeToolPanelAttachment(raw),
  },

  // input
  raidIdAutoPasteEnabled: booleanFieldSpec('input'),
  trackpadSwipeEnabled: {
    group: 'input',
    sanitize: (raw, _fallback, env) => sanitizeTrackpadSwipeEnabled(raw, env?.platform),
    importAccepts: (raw) => typeof raw === 'boolean',
  },
  trackpadSwipeBackDirection: {
    group: 'input',
    sanitize: (raw) => sanitizeTrackpadSwipeBackDirection(raw),
    importAccepts: (raw) => raw === 'left' || raw === 'right',
  },

  // immersive
  immersiveToolbarTrigger: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveToolbarTrigger(raw),
  },
  immersiveHoverDelayMs: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveHoverDelayMs(raw),
  },
  immersiveHoverArea: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveHoverArea(raw),
  },
  immersiveHoverCenterAnchor: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveHoverCenterAnchor(raw),
  },
  immersiveToolbarHideDelayMs: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveToolbarHideDelayMs(raw),
  },
  immersiveDragAreaHeightPx: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveDragAreaHeightPx(raw),
  },
  immersiveHandleOpacity: {
    group: 'immersive',
    sanitize: (raw) => sanitizeImmersiveHandleOpacity(raw),
  },

  // topBar
  tarouToolbarButtonEnabled: booleanFieldSpec('topBar'),
  userscriptsToolbarButtonEnabled: booleanFieldSpec('topBar'),
  customExtensionsToolbarButtonEnabled: booleanFieldSpec('topBar'),
  addressBarVisible: booleanFieldSpec('topBar'),
  addressBarSearchEngine: {
    group: 'topBar',
    sanitize: (raw) => sanitizeAddressBarSearchEngine(raw),
  },
  addressBarQuickSites: {
    group: 'topBar',
    sanitize: (raw) => sanitizeAddressBarQuickSites(raw),
    clone: (list: QuickSiteItem[]) => list.map((item) => ({ ...item })),
    equal: areQuickSiteListsEqual,
    importAccepts: (raw) => Array.isArray(raw),
  },
  topChromeTier: {
    group: 'topBar',
    sanitize: (raw) => sanitizeTopChromeTier(raw),
  },
  topChromeOrder: {
    group: 'topBar',
    sanitize: (raw) => sanitizeTopChromeOrder(raw),
  },
  topToolbar: {
    group: 'topBar',
    sanitize: (raw) => sanitizeTopToolbarConfig(raw),
    clone: (v: TopToolbarConfig) => cloneTopToolbarConfig(v),
    equal: areTopToolbarConfigsEqual,
  },

  // notifications
  extensionInGameToastEnabled: booleanFieldSpec('notifications'),
  extensionDesktopNotificationEnabled: booleanFieldSpec('notifications'),
}

const PERSISTED_FIELD_KEYS = Object.keys(
  APP_SETTINGS_FIELD_SPECS,
) as AppSettingsPersistedFieldKey[]

/** Precomputed subset of fields needing deep cloning (only 4 object/array fields). */
const CLONABLE_FIELD_KEYS = PERSISTED_FIELD_KEYS.filter((key) =>
  Boolean(APP_SETTINGS_FIELD_SPECS[key].clone),
)

const PATCHABLE_KEYS_BY_GROUP: Record<AppSettingsGroupName, readonly AppSettingsPersistedFieldKey[]> =
  {
    general: [],
    navigation: [],
    window: [],
    input: [],
    immersive: [],
    topBar: [],
    notifications: [],
  }

for (const key of PERSISTED_FIELD_KEYS) {
  const spec = APP_SETTINGS_FIELD_SPECS[key]
  if (spec.patchable !== false) {
    ;(PATCHABLE_KEYS_BY_GROUP[spec.group] as AppSettingsPersistedFieldKey[]).push(key)
  }
}

export function createDefaultAppSettings(
  platform?: NodeJS.Platform,
  osRelease?: string,
): AppSettings {
  return {
    ...DEFAULT_APP_SETTINGS,
    trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(platform),
    disableDirectComposition: defaultDisableDirectComposition(platform, osRelease),
    bossKey: { ...DEFAULT_BOSS_KEY_CONFIG },
    bossKeyRegistered: false,
    bossKeyError: null,
    homePage: { ...DEFAULT_HOME_PAGE },
    companionStartPage: { ...DEFAULT_COMPANION_START_PAGE },
    addressBarQuickSites: [],
    topChromeTier: DEFAULT_TOP_CHROME_TIER,
    topChromeOrder: DEFAULT_TOP_CHROME_ORDER,
    topToolbar: createDefaultTopToolbarConfig(),
  }
}

function sanitizeField(
  key: AppSettingsPersistedFieldKey,
  raw: unknown,
  fallback: unknown,
  env?: AppSettingsEnvContext,
): unknown {
  const fn = APP_SETTINGS_FIELD_SPECS[key].sanitize as (
    rawVal: unknown,
    fallbackVal: unknown,
    envOverride?: AppSettingsEnvContext,
  ) => unknown
  return fn(raw, fallback, env)
}

function cloneField(key: AppSettingsPersistedFieldKey, value: unknown): unknown {
  const fn = APP_SETTINGS_FIELD_SPECS[key].clone as ((v: unknown) => unknown) | undefined
  return fn ? fn(value) : value
}

function isFieldEqual(key: AppSettingsPersistedFieldKey, a: unknown, b: unknown): boolean {
  const fn = APP_SETTINGS_FIELD_SPECS[key].equal as ((x: unknown, y: unknown) => boolean) | undefined
  return fn ? fn(a, b) : a === b
}

function clonePersistedFieldProjection(
  settings: AppSettings,
  options?: { exportableOnly?: boolean },
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    bossKey: { ...settings.bossKey },
  }
  for (const key of PERSISTED_FIELD_KEYS) {
    if (options?.exportableOnly && APP_SETTINGS_FIELD_SPECS[key].exportable === false) {
      continue
    }
    out[key] = cloneField(key, settings[key])
  }
  return out
}

export function cloneAppSettings(settings: AppSettings): AppSettings {
  const out = {
    ...settings,
    bossKey: { ...settings.bossKey },
  } as Record<string, unknown>

  for (const key of CLONABLE_FIELD_KEYS) {
    out[key] = cloneField(key, settings[key])
  }
  return out as unknown as AppSettings
}

export function serializePersistedAppSettings(settings: AppSettings): PersistedAppSettings {
  return clonePersistedFieldProjection(settings) as unknown as PersistedAppSettings
}

export function sanitizeAppSettings(
  raw: unknown,
  options?: AppSettingsEnvContext,
): AppSettings {
  const defaults = createDefaultAppSettings(options?.platform, options?.osRelease)
  if (!raw || typeof raw !== 'object') {
    return defaults
  }
  const obj = raw as Record<string, unknown>
  const out = {
    bossKey: sanitizeBossKeyConfig(obj.bossKey),
    bossKeyRegistered: false,
    bossKeyError: null,
  } as Record<string, unknown>

  for (const key of PERSISTED_FIELD_KEYS) {
    out[key] = sanitizeField(key, obj[key], defaults[key], options)
  }

  const topToolbar = sanitizeTopToolbarConfig(obj.topToolbar, {
    tarouToolbarButtonEnabled: out.tarouToolbarButtonEnabled as boolean,
    userscriptsToolbarButtonEnabled: out.userscriptsToolbarButtonEnabled as boolean,
    customExtensionsToolbarButtonEnabled: out.customExtensionsToolbarButtonEnabled as boolean,
  })
  const syncedLegacyFlags = extractLegacyToolbarFlags(topToolbar)
  out.topToolbar = topToolbar
  out.tarouToolbarButtonEnabled = syncedLegacyFlags.tarouToolbarButtonEnabled
  out.userscriptsToolbarButtonEnabled = syncedLegacyFlags.userscriptsToolbarButtonEnabled
  out.customExtensionsToolbarButtonEnabled = syncedLegacyFlags.customExtensionsToolbarButtonEnabled

  return out as unknown as AppSettings
}

const LEGACY_TOOLBAR_FLAG_KEYS = new Set<AppSettingsPersistedFieldKey>([
  'tarouToolbarButtonEnabled',
  'userscriptsToolbarButtonEnabled',
  'customExtensionsToolbarButtonEnabled',
])

/**
 * Applies a partial non-bossKey settings patch using the declarative field registry.
 * Iterates only the keys present in `patch` and allocates a shallow draft lazily on the
 * first real change so no-op patches perform zero object allocations.
 * Synchronizes `topToolbar` and legacy toolbar button flags bidirectionally and reports
 * the exact keys whose sanitized values changed.
 */
export function applyAppSettingsFieldPatch(
  current: AppSettings,
  patch: Partial<Pick<AppSettings, AppSettingsPersistedFieldKey>>,
  options?: AppSettingsEnvContext,
): { next: AppSettings; changedKeys: Set<AppSettingsPersistedFieldKey> } {
  const changedKeys = new Set<AppSettingsPersistedFieldKey>()
  const patchObj = patch as Record<string, unknown>
  let draft: Record<string, unknown> | null = null
  const ensureDraft = (): Record<string, unknown> => {
    if (!draft) {
      draft = { ...current } as Record<string, unknown>
    }
    return draft
  }

  for (const rawKey of Object.keys(patchObj)) {
    if (!Object.prototype.hasOwnProperty.call(APP_SETTINGS_FIELD_SPECS, rawKey)) continue
    const key = rawKey as AppSettingsPersistedFieldKey
    if (key === 'topToolbar' || LEGACY_TOOLBAR_FLAG_KEYS.has(key)) continue
    const rawVal = patchObj[key]
    if (rawVal === undefined) continue
    const prevVal = current[key]
    const nextVal = sanitizeField(key, rawVal, prevVal, options)
    if (!isFieldEqual(key, prevVal, nextVal)) {
      ensureDraft()[key] = nextVal
      changedKeys.add(key)
    }
  }

  const hasTopToolbarPatch = patchObj.topToolbar !== undefined
  const hasAnyLegacyToolbarPatch =
    patchObj.tarouToolbarButtonEnabled !== undefined ||
    patchObj.userscriptsToolbarButtonEnabled !== undefined ||
    patchObj.customExtensionsToolbarButtonEnabled !== undefined

  if (hasTopToolbarPatch || hasAnyLegacyToolbarPatch) {
    const legacyPatch = {
      tarouToolbarButtonEnabled:
        typeof patchObj.tarouToolbarButtonEnabled === 'boolean'
          ? patchObj.tarouToolbarButtonEnabled
          : undefined,
      userscriptsToolbarButtonEnabled:
        typeof patchObj.userscriptsToolbarButtonEnabled === 'boolean'
          ? patchObj.userscriptsToolbarButtonEnabled
          : undefined,
      customExtensionsToolbarButtonEnabled:
        typeof patchObj.customExtensionsToolbarButtonEnabled === 'boolean'
          ? patchObj.customExtensionsToolbarButtonEnabled
          : undefined,
    }
    const nextToolbar = hasTopToolbarPatch
      ? sanitizeTopToolbarConfig(patchObj.topToolbar, legacyPatch)
      : applyLegacyToolbarFlagsToConfig(current.topToolbar, legacyPatch)
    const syncedFlags = extractLegacyToolbarFlags(nextToolbar)

    if (!areTopToolbarConfigsEqual(current.topToolbar, nextToolbar)) {
      ensureDraft().topToolbar = nextToolbar
      changedKeys.add('topToolbar')
    }
    if (current.tarouToolbarButtonEnabled !== syncedFlags.tarouToolbarButtonEnabled) {
      ensureDraft().tarouToolbarButtonEnabled = syncedFlags.tarouToolbarButtonEnabled
      changedKeys.add('tarouToolbarButtonEnabled')
    }
    if (current.userscriptsToolbarButtonEnabled !== syncedFlags.userscriptsToolbarButtonEnabled) {
      ensureDraft().userscriptsToolbarButtonEnabled = syncedFlags.userscriptsToolbarButtonEnabled
      changedKeys.add('userscriptsToolbarButtonEnabled')
    }
    if (
      current.customExtensionsToolbarButtonEnabled !==
      syncedFlags.customExtensionsToolbarButtonEnabled
    ) {
      ensureDraft().customExtensionsToolbarButtonEnabled =
        syncedFlags.customExtensionsToolbarButtonEnabled
      changedKeys.add('customExtensionsToolbarButtonEnabled')
    }
  }

  if (!draft) {
    return { next: current, changedKeys }
  }
  return { next: draft as unknown as AppSettings, changedKeys }
}

/**
 * Runtime allow-list filter for group-scoped patches received over IPC.
 * Strips unknown keys, cross-group keys, and non-patchable internal fields.
 */
export function pickAppSettingsGroupPatch<G extends AppSettingsGroupName>(
  group: G,
  raw: unknown,
): AppSettingsGroupPatchMap[G] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {} as AppSettingsGroupPatchMap[G]
  }
  const src = raw as Record<string, unknown>
  const allowedKeys = PATCHABLE_KEYS_BY_GROUP[group]
  const out: Record<string, unknown> = {}
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(src, key) && src[key] !== undefined) {
      out[key] = src[key]
    }
  }
  return out as AppSettingsGroupPatchMap[G]
}

export type ExportableAppSettings = Omit<
  AppSettings,
  | 'onboardingCompleted'
  | 'ignoredUpdateVersion'
  | 'debugMode'
  | 'disableDirectComposition'
  | 'bossKeyRegistered'
  | 'bossKeyError'
>

/**
 * Extracts the exportable subset of `AppSettings` for `BrowserConfigBundle`.
 */
export function extractExportableAppSettings(
  settings: AppSettings,
): ExportableAppSettings {
  return clonePersistedFieldProjection(settings, {
    exportableOnly: true,
  }) as unknown as ExportableAppSettings
}

/**
 * Converts a raw `BrowserConfigBundle['appSettings']` record into a sanitized,
 * reference-isolated `AppSettingsPatch`. Only accepts keys declared exportable and
 * passing each field's import guard so corrupt backup values never clobber valid
 * current preferences.
 */
export function extractImportedAppSettingsPatch(
  raw: Record<string, unknown>,
  options?: AppSettingsEnvContext,
): AppSettingsPatch {
  const defaults = createDefaultAppSettings(options?.platform, options?.osRelease)
  const patch: Record<string, unknown> = {}
  for (const key of PERSISTED_FIELD_KEYS) {
    if (key === 'topToolbar') continue
    const spec = APP_SETTINGS_FIELD_SPECS[key]
    if (spec.exportable === false) continue
    const val = raw[key]
    if (val === undefined) continue
    if (spec.importAccepts && !spec.importAccepts(val)) continue
    // Sanitizers for all object/array fields already return fresh isolated copies.
    patch[key] = sanitizeField(key, val, defaults[key], options)
  }
  if (raw.topToolbar !== undefined) {
    patch.topToolbar = sanitizeTopToolbarConfig(raw.topToolbar, {
      tarouToolbarButtonEnabled:
        typeof raw.tarouToolbarButtonEnabled === 'boolean'
          ? raw.tarouToolbarButtonEnabled
          : undefined,
      userscriptsToolbarButtonEnabled:
        typeof raw.userscriptsToolbarButtonEnabled === 'boolean'
          ? raw.userscriptsToolbarButtonEnabled
          : undefined,
      customExtensionsToolbarButtonEnabled:
        typeof raw.customExtensionsToolbarButtonEnabled === 'boolean'
          ? raw.customExtensionsToolbarButtonEnabled
          : undefined,
    })
  }
  if (raw.bossKey && typeof raw.bossKey === 'object' && !Array.isArray(raw.bossKey)) {
    patch.bossKey = sanitizeBossKeyPatch(raw.bossKey)
  }
  return patch as AppSettingsPatch
}
