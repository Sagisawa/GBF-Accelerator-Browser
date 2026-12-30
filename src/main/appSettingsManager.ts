import fs from 'node:fs'
import path from 'node:path'
import { globalShortcut } from 'electron'
import { mergeQuickSitePresets, toggleQuickSiteInList } from '@shared/addressBar'
import {
  applyLegacyToolbarFlagsToConfig,
  areTopToolbarConfigsEqual,
  cloneTopToolbarConfig,
  createDefaultTopToolbarConfig,
  extractLegacyToolbarFlags,
  sanitizeTopToolbarConfig,
  type TopToolbarConfig,
} from '@shared/toolbar'
import {
  clampImmersiveDragAreaHeightPx,
  clampImmersiveHandleOpacity,
  clampPanelFontScale,
  clampWindowOpacity,
  clampImmersiveHoverDelayMs,
  clampImmersiveToolbarHideDelayMs,
  DEFAULT_APP_SETTINGS,
  DEFAULT_BOSS_KEY_CONFIG,
  DEFAULT_COMPANION_START_PAGE,
  DEFAULT_HOME_PAGE,
  DEFAULT_TOP_CHROME_ORDER,
  DEFAULT_TOP_CHROME_TIER,
  sanitizeAddressBarQuickSites,
  sanitizeCompanionStartPage,
  sanitizeGameEntry,
  sanitizeHomePage,
  sanitizeAddressBarSearchEngine,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppSettings,
  type AppTheme,
  type BossKeyConfig,
  type CompanionStartPageConfig,
  type GameEntryId,
  type HomePageConfig,
  type ImmersiveHoverArea,
  type ImmersiveHoverCenterAnchor,
  type ImmersiveToolbarTriggerMode,
  type QuickSiteItem,
  type ToolPanelAttachmentMode,
  type TopChromeOrder,
  type TopChromeTier,
  type TrackpadSwipeBackDirection,
} from '@shared/types'
import { normalizeAppLanguage, translate } from '@shared/i18n'
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  type CorruptJsonFileReport,
} from './atomicFile'

export interface GlobalShortcutAdapter {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
  unregisterAll(): void
}

const DEFAULT_SHORTCUT_ADAPTER: GlobalShortcutAdapter = {
  register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
  unregister: (accelerator) => globalShortcut.unregister(accelerator),
  unregisterAll: () => globalShortcut.unregisterAll(),
}

interface PersistedAppSettings {
  onboardingCompleted: boolean
  gameEntry?: GameEntryId
  theme?: AppTheme
  language?: AppLanguage
  panelFontScale?: number
  keepRunningInBackground?: boolean
  bossKey: BossKeyConfig
  autoCheckUpdates?: boolean
  ignoredUpdateVersion?: string | null
  debugMode?: boolean
  homePage?: HomePageConfig
  companionStartPage?: CompanionStartPageConfig
  tarouToolbarButtonEnabled?: boolean
  userscriptsToolbarButtonEnabled?: boolean
  customExtensionsToolbarButtonEnabled?: boolean
  overlayPersistentWhenUnfocused?: boolean
  windowAutoSnapEnabled?: boolean
  raidIdAutoPasteEnabled?: boolean
  trackpadSwipeEnabled?: boolean
  trackpadSwipeBackDirection?: TrackpadSwipeBackDirection
  toolPanelAttachment?: ToolPanelAttachmentMode
  immersiveToolbarTrigger?: ImmersiveToolbarTriggerMode
  immersiveHoverDelayMs?: number
  immersiveHoverArea?: ImmersiveHoverArea
  immersiveHoverCenterAnchor?: ImmersiveHoverCenterAnchor
  immersiveToolbarHideDelayMs?: number
  immersiveDragAreaHeightPx?: number
  immersiveHandleOpacity?: number
  windowOpacity?: number
  windowOpacityOnlyWhenUnfocused?: boolean
  extensionInGameToastEnabled?: boolean
  extensionDesktopNotificationEnabled?: boolean
  addressBarVisible?: boolean
  addressBarSearchEngine?: AddressBarSearchEngine
  addressBarQuickSites?: QuickSiteItem[]
  topChromeTier?: TopChromeTier
  topChromeOrder?: TopChromeOrder
  topToolbar?: TopToolbarConfig
}

export function sanitizeToolPanelAttachment(raw: unknown): ToolPanelAttachmentMode {
  return raw === 'inline' ? 'inline' : 'detached'
}

/**
 * macOS ships the gesture enabled: it is the platform the feature exists for, and a
 * default-off toggle means nobody discovers it. Other platforms have no NSEvent monitor,
 * so they stay off and the UI is not even rendered.
 */
export function defaultTrackpadSwipeEnabled(): boolean {
  return process.platform === 'darwin'
}

/**
 * macOS-only feature: the native scroll-swipe monitor is never registered on other
 * platforms and the settings card is not rendered there, so a profile imported from a
 * Mac must not be able to leave `trackpadSwipeEnabled: true` behind elsewhere — it would
 * surface in diagnostics as "enabled" while no monitor exists, and the UI offers no way
 * to turn it off.
 */
export function sanitizeTrackpadSwipeEnabled(raw: unknown): boolean {
  if (process.platform !== 'darwin') return false
  return typeof raw === 'boolean' ? raw : defaultTrackpadSwipeEnabled()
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

export function sanitizeAppSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_APP_SETTINGS,
      trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(),
      bossKey: { ...DEFAULT_BOSS_KEY_CONFIG },
      homePage: { ...DEFAULT_HOME_PAGE },
      companionStartPage: { ...DEFAULT_COMPANION_START_PAGE },
      addressBarQuickSites: [],
      topChromeTier: DEFAULT_TOP_CHROME_TIER,
      topChromeOrder: DEFAULT_TOP_CHROME_ORDER,
      topToolbar: createDefaultTopToolbarConfig(),
    }
  }
  const obj = raw as Record<string, unknown>
  const legacyTarouToolbar =
    typeof obj.tarouToolbarButtonEnabled === 'boolean'
      ? obj.tarouToolbarButtonEnabled
      : DEFAULT_APP_SETTINGS.tarouToolbarButtonEnabled
  const legacyUserscriptsToolbar =
    typeof obj.userscriptsToolbarButtonEnabled === 'boolean'
      ? obj.userscriptsToolbarButtonEnabled
      : DEFAULT_APP_SETTINGS.userscriptsToolbarButtonEnabled
  const legacyCustomExtToolbar =
    typeof obj.customExtensionsToolbarButtonEnabled === 'boolean'
      ? obj.customExtensionsToolbarButtonEnabled
      : DEFAULT_APP_SETTINGS.customExtensionsToolbarButtonEnabled
  const topToolbar = sanitizeTopToolbarConfig(obj.topToolbar, {
    tarouToolbarButtonEnabled: legacyTarouToolbar,
    userscriptsToolbarButtonEnabled: legacyUserscriptsToolbar,
    customExtensionsToolbarButtonEnabled: legacyCustomExtToolbar,
  })
  const syncedLegacyFlags = extractLegacyToolbarFlags(topToolbar)
  return {
    onboardingCompleted:
      typeof obj.onboardingCompleted === 'boolean'
        ? obj.onboardingCompleted
        : DEFAULT_APP_SETTINGS.onboardingCompleted,
    gameEntry: sanitizeGameEntry(obj.gameEntry),
    theme: sanitizeAppTheme(obj.theme),
    language: sanitizeAppLanguage(obj.language),
    panelFontScale: sanitizePanelFontScale(obj.panelFontScale),
    keepRunningInBackground:
      typeof obj.keepRunningInBackground === 'boolean'
        ? obj.keepRunningInBackground
        : DEFAULT_APP_SETTINGS.keepRunningInBackground,
    bossKey: sanitizeBossKeyConfig(obj.bossKey),
    bossKeyRegistered: false,
    bossKeyError: null,
    autoCheckUpdates:
      typeof obj.autoCheckUpdates === 'boolean'
        ? obj.autoCheckUpdates
        : DEFAULT_APP_SETTINGS.autoCheckUpdates,
    ignoredUpdateVersion: sanitizeIgnoredUpdateVersion(obj.ignoredUpdateVersion),
    debugMode: typeof obj.debugMode === 'boolean' ? obj.debugMode : DEFAULT_APP_SETTINGS.debugMode,
    homePage: sanitizeHomePage(obj.homePage),
    companionStartPage: sanitizeCompanionStartPage(obj.companionStartPage),
    tarouToolbarButtonEnabled: syncedLegacyFlags.tarouToolbarButtonEnabled,
    userscriptsToolbarButtonEnabled: syncedLegacyFlags.userscriptsToolbarButtonEnabled,
    customExtensionsToolbarButtonEnabled: syncedLegacyFlags.customExtensionsToolbarButtonEnabled,
    overlayPersistentWhenUnfocused:
      typeof obj.overlayPersistentWhenUnfocused === 'boolean'
        ? obj.overlayPersistentWhenUnfocused
        : DEFAULT_APP_SETTINGS.overlayPersistentWhenUnfocused,
    windowAutoSnapEnabled:
      typeof obj.windowAutoSnapEnabled === 'boolean'
        ? obj.windowAutoSnapEnabled
        : DEFAULT_APP_SETTINGS.windowAutoSnapEnabled,
    raidIdAutoPasteEnabled:
      typeof obj.raidIdAutoPasteEnabled === 'boolean'
        ? obj.raidIdAutoPasteEnabled
        : DEFAULT_APP_SETTINGS.raidIdAutoPasteEnabled,
    trackpadSwipeEnabled: sanitizeTrackpadSwipeEnabled(obj.trackpadSwipeEnabled),
    trackpadSwipeBackDirection: sanitizeTrackpadSwipeBackDirection(
      obj.trackpadSwipeBackDirection,
    ),
    toolPanelAttachment: sanitizeToolPanelAttachment(obj.toolPanelAttachment),
    immersiveToolbarTrigger: sanitizeImmersiveToolbarTrigger(obj.immersiveToolbarTrigger),
    immersiveHoverDelayMs: sanitizeImmersiveHoverDelayMs(obj.immersiveHoverDelayMs),
    immersiveHoverArea: sanitizeImmersiveHoverArea(obj.immersiveHoverArea),
    immersiveHoverCenterAnchor: sanitizeImmersiveHoverCenterAnchor(obj.immersiveHoverCenterAnchor),
    immersiveToolbarHideDelayMs: sanitizeImmersiveToolbarHideDelayMs(obj.immersiveToolbarHideDelayMs),
    immersiveDragAreaHeightPx: sanitizeImmersiveDragAreaHeightPx(obj.immersiveDragAreaHeightPx),
    immersiveHandleOpacity: sanitizeImmersiveHandleOpacity(obj.immersiveHandleOpacity),
    windowOpacity: sanitizeWindowOpacity(obj.windowOpacity),
    windowOpacityOnlyWhenUnfocused:
      typeof obj.windowOpacityOnlyWhenUnfocused === 'boolean'
        ? obj.windowOpacityOnlyWhenUnfocused
        : DEFAULT_APP_SETTINGS.windowOpacityOnlyWhenUnfocused,
    extensionInGameToastEnabled:
      typeof obj.extensionInGameToastEnabled === 'boolean'
        ? obj.extensionInGameToastEnabled
        : DEFAULT_APP_SETTINGS.extensionInGameToastEnabled,
    extensionDesktopNotificationEnabled:
      typeof obj.extensionDesktopNotificationEnabled === 'boolean'
        ? obj.extensionDesktopNotificationEnabled
        : DEFAULT_APP_SETTINGS.extensionDesktopNotificationEnabled,
    addressBarVisible:
      typeof obj.addressBarVisible === 'boolean'
        ? obj.addressBarVisible
        : DEFAULT_APP_SETTINGS.addressBarVisible,
    addressBarSearchEngine: sanitizeAddressBarSearchEngine(obj.addressBarSearchEngine),
    addressBarQuickSites: sanitizeAddressBarQuickSites(obj.addressBarQuickSites),
    topChromeTier: sanitizeTopChromeTier(obj.topChromeTier),
    topChromeOrder: sanitizeTopChromeOrder(obj.topChromeOrder),
    topToolbar,
  }
}

export class AppSettingsManager {
  private readonly userDataDir: string
  private readonly settingsPath: string
  private readonly writer: AtomicJsonWriter<PersistedAppSettings>
  private readonly shortcutAdapter: GlobalShortcutAdapter
  private settings: AppSettings
  private registeredAccelerator: string | null = null
  private bossKeyHidden = false
  private onBossKeyTriggered?: () => void
  private onSettingsChanged?: (settings: AppSettings) => void
  private onDebugModeChanged?: (enabled: boolean) => void
  private onCorruptStorage?: (report: CorruptJsonFileReport) => void

  constructor(options: {
    userDataDir: string
    shortcutAdapter?: GlobalShortcutAdapter
    onBossKeyTriggered?: () => void
    onSettingsChanged?: (settings: AppSettings) => void
    onDebugModeChanged?: (enabled: boolean) => void
    persistDebounceMs?: number
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.userDataDir = options.userDataDir
    this.settingsPath = path.join(options.userDataDir, 'app-settings.json')
    this.writer = new AtomicJsonWriter<PersistedAppSettings>(this.settingsPath, {
      debounceMs: options.persistDebounceMs ?? 0,
    })
    this.shortcutAdapter = options.shortcutAdapter ?? DEFAULT_SHORTCUT_ADAPTER
    this.onBossKeyTriggered = options.onBossKeyTriggered
    this.onSettingsChanged = options.onSettingsChanged
    this.onDebugModeChanged = options.onDebugModeChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.settings = this.loadInitialSettings()
  }

  private loadInitialSettings(): AppSettings {
    const result = readJsonFileWithQuarantine(this.settingsPath, { isValid: isPlainJsonObject })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
    } else if (result.status === 'ok') {
      try {
        return sanitizeAppSettings(result.value)
      } catch {
        // Unserializable settings fall back cleanly
      }
    }

    // Smooth migration for existing users who already have layout.json or tarou-host.json
    const hasLegacyLayout = fs.existsSync(path.join(this.userDataDir, 'layout.json'))
    const hasLegacyTarou = fs.existsSync(path.join(this.userDataDir, 'tarou-host.json'))
    const migrated: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: hasLegacyLayout || hasLegacyTarou,
      // Fresh installs never pass through sanitize, so apply the platform default here too.
      trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(),
      gameEntry: DEFAULT_APP_SETTINGS.gameEntry,
      theme: DEFAULT_APP_SETTINGS.theme,
      language: DEFAULT_APP_SETTINGS.language,
      panelFontScale: DEFAULT_APP_SETTINGS.panelFontScale,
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
    if (migrated.onboardingCompleted) {
      this.persist(migrated)
    }
    return migrated
  }

  private persist(target: AppSettings = this.settings, force = false): void {
    this.writer.schedule(() => ({
      onboardingCompleted: target.onboardingCompleted,
      gameEntry: target.gameEntry,
      theme: target.theme,
      language: target.language,
      panelFontScale: target.panelFontScale,
      keepRunningInBackground: target.keepRunningInBackground,
      bossKey: { ...target.bossKey },
      autoCheckUpdates: target.autoCheckUpdates,
      ignoredUpdateVersion: target.ignoredUpdateVersion,
      debugMode: target.debugMode,
      homePage: { ...target.homePage },
      companionStartPage: { ...target.companionStartPage },
      tarouToolbarButtonEnabled: target.tarouToolbarButtonEnabled,
      userscriptsToolbarButtonEnabled: target.userscriptsToolbarButtonEnabled,
      customExtensionsToolbarButtonEnabled: target.customExtensionsToolbarButtonEnabled,
      overlayPersistentWhenUnfocused: target.overlayPersistentWhenUnfocused,
      windowAutoSnapEnabled: target.windowAutoSnapEnabled,
      raidIdAutoPasteEnabled: target.raidIdAutoPasteEnabled,
      trackpadSwipeEnabled: target.trackpadSwipeEnabled,
      trackpadSwipeBackDirection: target.trackpadSwipeBackDirection,
      toolPanelAttachment: target.toolPanelAttachment,
      immersiveToolbarTrigger: target.immersiveToolbarTrigger,
      immersiveHoverDelayMs: target.immersiveHoverDelayMs,
      immersiveHoverArea: target.immersiveHoverArea,
      immersiveHoverCenterAnchor: target.immersiveHoverCenterAnchor,
      immersiveToolbarHideDelayMs: target.immersiveToolbarHideDelayMs,
      immersiveDragAreaHeightPx: target.immersiveDragAreaHeightPx,
      immersiveHandleOpacity: target.immersiveHandleOpacity,
      windowOpacity: target.windowOpacity,
      windowOpacityOnlyWhenUnfocused: target.windowOpacityOnlyWhenUnfocused,
      extensionInGameToastEnabled: target.extensionInGameToastEnabled,
      extensionDesktopNotificationEnabled: target.extensionDesktopNotificationEnabled,
      addressBarVisible: target.addressBarVisible,
      addressBarSearchEngine: target.addressBarSearchEngine,
      addressBarQuickSites: target.addressBarQuickSites.map((item) => ({ ...item })),
      topChromeTier: target.topChromeTier,
      topChromeOrder: target.topChromeOrder,
      topToolbar: cloneTopToolbarConfig(target.topToolbar),
    }), force ? { force: true } : undefined)
  }

  flush(): void {
    this.writer.flush()
  }

  private cloneSettings(): AppSettings {
    return {
      onboardingCompleted: this.settings.onboardingCompleted,
      gameEntry: this.settings.gameEntry,
      theme: this.settings.theme,
      language: this.settings.language,
      panelFontScale: this.settings.panelFontScale,
      keepRunningInBackground: this.settings.keepRunningInBackground,
      bossKey: { ...this.settings.bossKey },
      bossKeyRegistered: this.settings.bossKeyRegistered,
      bossKeyError: this.settings.bossKeyError,
      autoCheckUpdates: this.settings.autoCheckUpdates,
      ignoredUpdateVersion: this.settings.ignoredUpdateVersion,
      debugMode: this.settings.debugMode,
      homePage: { ...this.settings.homePage },
      companionStartPage: { ...this.settings.companionStartPage },
      tarouToolbarButtonEnabled: this.settings.tarouToolbarButtonEnabled,
      userscriptsToolbarButtonEnabled: this.settings.userscriptsToolbarButtonEnabled,
      customExtensionsToolbarButtonEnabled: this.settings.customExtensionsToolbarButtonEnabled,
      overlayPersistentWhenUnfocused: this.settings.overlayPersistentWhenUnfocused,
      windowAutoSnapEnabled: this.settings.windowAutoSnapEnabled,
      raidIdAutoPasteEnabled: this.settings.raidIdAutoPasteEnabled,
      trackpadSwipeEnabled: this.settings.trackpadSwipeEnabled,
      trackpadSwipeBackDirection: this.settings.trackpadSwipeBackDirection,
      toolPanelAttachment: this.settings.toolPanelAttachment,
      immersiveToolbarTrigger: this.settings.immersiveToolbarTrigger,
      immersiveHoverDelayMs: this.settings.immersiveHoverDelayMs,
      immersiveHoverArea: this.settings.immersiveHoverArea,
      immersiveHoverCenterAnchor: this.settings.immersiveHoverCenterAnchor,
      immersiveToolbarHideDelayMs: this.settings.immersiveToolbarHideDelayMs,
      immersiveDragAreaHeightPx: this.settings.immersiveDragAreaHeightPx,
      immersiveHandleOpacity: this.settings.immersiveHandleOpacity,
      windowOpacity: this.settings.windowOpacity,
      windowOpacityOnlyWhenUnfocused: this.settings.windowOpacityOnlyWhenUnfocused,
      extensionInGameToastEnabled: this.settings.extensionInGameToastEnabled,
      extensionDesktopNotificationEnabled: this.settings.extensionDesktopNotificationEnabled,
      addressBarVisible: this.settings.addressBarVisible,
      addressBarSearchEngine: this.settings.addressBarSearchEngine,
      addressBarQuickSites: this.settings.addressBarQuickSites.map((item) => ({ ...item })),
      topChromeTier: this.settings.topChromeTier,
      topChromeOrder: this.settings.topChromeOrder,
      topToolbar: cloneTopToolbarConfig(this.settings.topToolbar),
    }
  }

  private emitChanged(): void {
    this.onSettingsChanged?.(this.getSettings())
  }

  setOnBossKeyTriggered(cb: () => void): void {
    this.onBossKeyTriggered = cb
  }

  setOnSettingsChanged(cb: (settings: AppSettings) => void): void {
    this.onSettingsChanged = cb
  }

  getSettings(): AppSettings {
    return this.cloneSettings()
  }

  isBossKeyHidden(): boolean {
    return this.bossKeyHidden
  }

  setBossKeyHidden(hidden: boolean): void {
    this.bossKeyHidden = Boolean(hidden)
  }

  completeOnboarding(completed = true): AppSettings {
    const next = Boolean(completed)
    if (this.settings.onboardingCompleted === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      onboardingCompleted: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setTheme(theme: AppTheme): AppSettings {
    const next = sanitizeAppTheme(theme)
    if (this.settings.theme === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      theme: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setLanguage(language: AppLanguage): AppSettings {
    const next = sanitizeAppLanguage(language)
    if (this.settings.language === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      language: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setPanelFontScale(scale: number): AppSettings {
    const next = sanitizePanelFontScale(scale)
    if (this.settings.panelFontScale === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      panelFontScale: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setGameEntry(entry: GameEntryId): AppSettings {
    const next = sanitizeGameEntry(entry)
    if (this.settings.gameEntry === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      gameEntry: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setAutoCheckUpdates(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    if (this.settings.autoCheckUpdates === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      autoCheckUpdates: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setDebugMode(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    if (this.settings.debugMode === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      debugMode: next,
    }
    this.persist()
    this.emitChanged()
    this.onDebugModeChanged?.(next)
    return this.getSettings()
  }

  setHomePage(homePage: HomePageConfig): AppSettings {
    const next = sanitizeHomePage(homePage)
    if (
      this.settings.homePage.mode === next.mode &&
      this.settings.homePage.customUrl === next.customUrl
    ) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      homePage: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setCompanionStartPage(companionStartPage: CompanionStartPageConfig): AppSettings {
    const next = sanitizeCompanionStartPage(companionStartPage)
    if (
      this.settings.companionStartPage.mode === next.mode &&
      this.settings.companionStartPage.customUrl === next.customUrl
    ) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      companionStartPage: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setTarouToolbarButtonEnabled(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    const nextToolbar = applyLegacyToolbarFlagsToConfig(this.settings.topToolbar, {
      tarouToolbarButtonEnabled: next,
    })
    if (
      this.settings.tarouToolbarButtonEnabled === next &&
      areTopToolbarConfigsEqual(this.settings.topToolbar, nextToolbar)
    ) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      tarouToolbarButtonEnabled: next,
      topToolbar: nextToolbar,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setUserscriptsToolbarButtonEnabled(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    const nextToolbar = applyLegacyToolbarFlagsToConfig(this.settings.topToolbar, {
      userscriptsToolbarButtonEnabled: next,
    })
    if (
      this.settings.userscriptsToolbarButtonEnabled === next &&
      areTopToolbarConfigsEqual(this.settings.topToolbar, nextToolbar)
    ) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      userscriptsToolbarButtonEnabled: next,
      topToolbar: nextToolbar,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setCustomExtensionsToolbarButtonEnabled(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    const nextToolbar = applyLegacyToolbarFlagsToConfig(this.settings.topToolbar, {
      customExtensionsToolbarButtonEnabled: next,
    })
    if (
      this.settings.customExtensionsToolbarButtonEnabled === next &&
      areTopToolbarConfigsEqual(this.settings.topToolbar, nextToolbar)
    ) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      customExtensionsToolbarButtonEnabled: next,
      topToolbar: nextToolbar,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setTopToolbar(config: TopToolbarConfig): AppSettings {
    const nextToolbar = sanitizeTopToolbarConfig(config)
    const syncedFlags = extractLegacyToolbarFlags(nextToolbar)
    if (
      areTopToolbarConfigsEqual(this.settings.topToolbar, nextToolbar) &&
      this.settings.tarouToolbarButtonEnabled === syncedFlags.tarouToolbarButtonEnabled &&
      this.settings.userscriptsToolbarButtonEnabled ===
        syncedFlags.userscriptsToolbarButtonEnabled &&
      this.settings.customExtensionsToolbarButtonEnabled ===
        syncedFlags.customExtensionsToolbarButtonEnabled
    ) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      topToolbar: nextToolbar,
      tarouToolbarButtonEnabled: syncedFlags.tarouToolbarButtonEnabled,
      userscriptsToolbarButtonEnabled: syncedFlags.userscriptsToolbarButtonEnabled,
      customExtensionsToolbarButtonEnabled: syncedFlags.customExtensionsToolbarButtonEnabled,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setOverlayPersistentWhenUnfocused(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    if (this.settings.overlayPersistentWhenUnfocused === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      overlayPersistentWhenUnfocused: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  private setBooleanFlag(
    key:
      | 'windowAutoSnapEnabled'
      | 'extensionInGameToastEnabled'
      | 'extensionDesktopNotificationEnabled'
      | 'addressBarVisible',
    enabled: boolean,
  ): AppSettings {
    const next = Boolean(enabled)
    if (this.settings[key] === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      [key]: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setWindowAutoSnapEnabled(enabled: boolean): AppSettings {
    return this.setBooleanFlag('windowAutoSnapEnabled', enabled)
  }

  setExtensionInGameToastEnabled(enabled: boolean): AppSettings {
    return this.setBooleanFlag('extensionInGameToastEnabled', enabled)
  }

  setExtensionDesktopNotificationEnabled(enabled: boolean): AppSettings {
    return this.setBooleanFlag('extensionDesktopNotificationEnabled', enabled)
  }

  setAddressBarVisible(enabled: boolean): AppSettings {
    return this.setBooleanFlag('addressBarVisible', enabled)
  }

  setTopChromeTier(tier: TopChromeTier): AppSettings {
    const next = sanitizeTopChromeTier(tier)
    if (this.settings.topChromeTier === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      topChromeTier: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setTopChromeOrder(order: TopChromeOrder): AppSettings {
    const next = sanitizeTopChromeOrder(order)
    if (this.settings.topChromeOrder === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      topChromeOrder: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setAddressBarSearchEngine(engine: AddressBarSearchEngine): AppSettings {
    const next = sanitizeAddressBarSearchEngine(engine)
    if (this.settings.addressBarSearchEngine === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      addressBarSearchEngine: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  private areQuickSiteListsEqual(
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

  setAddressBarQuickSites(sites: QuickSiteItem[]): AppSettings {
    const next = sanitizeAddressBarQuickSites(sites)
    if (this.areQuickSiteListsEqual(this.settings.addressBarQuickSites, next)) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      addressBarQuickSites: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  toggleAddressBarQuickSite(input: { url: string; title?: string }): {
    settings: AppSettings
    added: boolean
  } {
    const result = toggleQuickSiteInList(this.settings.addressBarQuickSites, input)
    if (!this.areQuickSiteListsEqual(this.settings.addressBarQuickSites, result.sites)) {
      this.settings = {
        ...this.settings,
        addressBarQuickSites: result.sites,
      }
      this.persist()
      this.emitChanged()
    }
    return {
      settings: this.getSettings(),
      added: result.added,
    }
  }

  applyAddressBarQuickSitePresets(): AppSettings {
    const next = mergeQuickSitePresets(this.settings.addressBarQuickSites)
    if (this.areQuickSiteListsEqual(this.settings.addressBarQuickSites, next)) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      addressBarQuickSites: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setRaidIdAutoPasteEnabled(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    if (this.settings.raidIdAutoPasteEnabled === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      raidIdAutoPasteEnabled: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  /** Narrow read for the per-gesture hot path: no full settings clone. */
  getTrackpadSwipeConfig(): { enabled: boolean; backDirection: TrackpadSwipeBackDirection } {
    return {
      enabled: this.settings.trackpadSwipeEnabled,
      backDirection: this.settings.trackpadSwipeBackDirection,
    }
  }

  setTrackpadSwipeEnabled(enabled: boolean): AppSettings {
    // Off-platform the value is pinned to false: no monitor is ever registered there,
    // so an enable would be a stored lie the settings UI cannot even show.
    const next = sanitizeTrackpadSwipeEnabled(Boolean(enabled))
    if (this.settings.trackpadSwipeEnabled === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      trackpadSwipeEnabled: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setTrackpadSwipeBackDirection(direction: TrackpadSwipeBackDirection): AppSettings {
    const next = sanitizeTrackpadSwipeBackDirection(direction)
    if (this.settings.trackpadSwipeBackDirection === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      trackpadSwipeBackDirection: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setToolPanelAttachment(mode: ToolPanelAttachmentMode): AppSettings {
    const next = sanitizeToolPanelAttachment(mode)
    if (this.settings.toolPanelAttachment === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      toolPanelAttachment: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveToolbarTrigger(mode: ImmersiveToolbarTriggerMode): AppSettings {
    const next = sanitizeImmersiveToolbarTrigger(mode)
    if (this.settings.immersiveToolbarTrigger === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveToolbarTrigger: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveHoverDelayMs(delayMs: number): AppSettings {
    const next = sanitizeImmersiveHoverDelayMs(delayMs)
    if (this.settings.immersiveHoverDelayMs === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveHoverDelayMs: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveHoverArea(area: ImmersiveHoverArea): AppSettings {
    const next = sanitizeImmersiveHoverArea(area)
    if (this.settings.immersiveHoverArea === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveHoverArea: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveHoverCenterAnchor(anchor: ImmersiveHoverCenterAnchor): AppSettings {
    const next = sanitizeImmersiveHoverCenterAnchor(anchor)
    if (this.settings.immersiveHoverCenterAnchor === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveHoverCenterAnchor: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveToolbarHideDelayMs(delayMs: number): AppSettings {
    const next = sanitizeImmersiveToolbarHideDelayMs(delayMs)
    if (this.settings.immersiveToolbarHideDelayMs === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveToolbarHideDelayMs: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveDragAreaHeightPx(heightPx: number): AppSettings {
    const next = sanitizeImmersiveDragAreaHeightPx(heightPx)
    if (this.settings.immersiveDragAreaHeightPx === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveDragAreaHeightPx: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setImmersiveHandleOpacity(opacity: number): AppSettings {
    const next = sanitizeImmersiveHandleOpacity(opacity)
    if (this.settings.immersiveHandleOpacity === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      immersiveHandleOpacity: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setWindowOpacity(opacity: number): AppSettings {
    const next = sanitizeWindowOpacity(opacity)
    if (this.settings.windowOpacity === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      windowOpacity: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setWindowOpacityOnlyWhenUnfocused(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    if (this.settings.windowOpacityOnlyWhenUnfocused === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      windowOpacityOnlyWhenUnfocused: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setKeepRunningInBackground(enabled: boolean): AppSettings {
    const next = Boolean(enabled)
    if (this.settings.keepRunningInBackground === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      keepRunningInBackground: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  setIgnoredUpdateVersion(version: string | null): AppSettings {
    const next = sanitizeIgnoredUpdateVersion(version)
    if (this.settings.ignoredUpdateVersion === next) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      ignoredUpdateVersion: next,
    }
    this.persist()
    this.emitChanged()
    return this.getSettings()
  }

  applyImportedSettings(input: {
    onboardingCompleted?: boolean
    gameEntry?: GameEntryId
    theme?: AppTheme
    language?: AppLanguage
    panelFontScale?: number
    keepRunningInBackground?: boolean
    bossKey?: Partial<BossKeyConfig>
    autoCheckUpdates?: boolean
    tarouToolbarButtonEnabled?: boolean
    userscriptsToolbarButtonEnabled?: boolean
    customExtensionsToolbarButtonEnabled?: boolean
    overlayPersistentWhenUnfocused?: boolean
    windowAutoSnapEnabled?: boolean
    raidIdAutoPasteEnabled?: boolean
    trackpadSwipeEnabled?: boolean
    trackpadSwipeBackDirection?: TrackpadSwipeBackDirection
    toolPanelAttachment?: ToolPanelAttachmentMode
    immersiveToolbarTrigger?: ImmersiveToolbarTriggerMode
    immersiveHoverDelayMs?: number
    immersiveHoverArea?: ImmersiveHoverArea
    immersiveHoverCenterAnchor?: ImmersiveHoverCenterAnchor
    immersiveToolbarHideDelayMs?: number
    immersiveDragAreaHeightPx?: number
    immersiveHandleOpacity?: number
    windowOpacity?: number
    windowOpacityOnlyWhenUnfocused?: boolean
    extensionInGameToastEnabled?: boolean
    extensionDesktopNotificationEnabled?: boolean
    addressBarVisible?: boolean
    addressBarSearchEngine?: AddressBarSearchEngine
    addressBarQuickSites?: QuickSiteItem[]
    topChromeTier?: TopChromeTier
    topChromeOrder?: TopChromeOrder
    topToolbar?: TopToolbarConfig
    companionStartPage?: CompanionStartPageConfig
    homePage?: HomePageConfig
  }): AppSettings {
    const nextOnboarding =
      typeof input.onboardingCompleted === 'boolean'
        ? input.onboardingCompleted
        : this.settings.onboardingCompleted
    const nextTopToolbar =
      input.topToolbar !== undefined
        ? sanitizeTopToolbarConfig(input.topToolbar)
        : applyLegacyToolbarFlagsToConfig(this.settings.topToolbar, {
            tarouToolbarButtonEnabled:
              typeof input.tarouToolbarButtonEnabled === 'boolean'
                ? input.tarouToolbarButtonEnabled
                : undefined,
            userscriptsToolbarButtonEnabled:
              typeof input.userscriptsToolbarButtonEnabled === 'boolean'
                ? input.userscriptsToolbarButtonEnabled
                : undefined,
            customExtensionsToolbarButtonEnabled:
              typeof input.customExtensionsToolbarButtonEnabled === 'boolean'
                ? input.customExtensionsToolbarButtonEnabled
                : undefined,
          })
    const syncedLegacyFlags = extractLegacyToolbarFlags(nextTopToolbar)
    this.settings = {
      ...this.settings,
      onboardingCompleted: nextOnboarding,
      gameEntry: input.gameEntry !== undefined ? sanitizeGameEntry(input.gameEntry) : this.settings.gameEntry,
      theme: input.theme !== undefined ? sanitizeAppTheme(input.theme) : this.settings.theme,
      language:
        input.language !== undefined ? sanitizeAppLanguage(input.language) : this.settings.language,
      panelFontScale:
        input.panelFontScale !== undefined
          ? sanitizePanelFontScale(input.panelFontScale)
          : this.settings.panelFontScale,
      keepRunningInBackground:
        typeof input.keepRunningInBackground === 'boolean'
          ? input.keepRunningInBackground
          : this.settings.keepRunningInBackground,
      autoCheckUpdates:
        typeof input.autoCheckUpdates === 'boolean'
          ? input.autoCheckUpdates
          : this.settings.autoCheckUpdates,
      tarouToolbarButtonEnabled: syncedLegacyFlags.tarouToolbarButtonEnabled,
      userscriptsToolbarButtonEnabled: syncedLegacyFlags.userscriptsToolbarButtonEnabled,
      customExtensionsToolbarButtonEnabled: syncedLegacyFlags.customExtensionsToolbarButtonEnabled,
      overlayPersistentWhenUnfocused:
        typeof input.overlayPersistentWhenUnfocused === 'boolean'
          ? input.overlayPersistentWhenUnfocused
          : this.settings.overlayPersistentWhenUnfocused,
      windowAutoSnapEnabled:
        typeof input.windowAutoSnapEnabled === 'boolean'
          ? input.windowAutoSnapEnabled
          : this.settings.windowAutoSnapEnabled,
      raidIdAutoPasteEnabled:
        typeof input.raidIdAutoPasteEnabled === 'boolean'
          ? input.raidIdAutoPasteEnabled
          : this.settings.raidIdAutoPasteEnabled,
      trackpadSwipeEnabled: sanitizeTrackpadSwipeEnabled(
        typeof input.trackpadSwipeEnabled === 'boolean'
          ? input.trackpadSwipeEnabled
          : this.settings.trackpadSwipeEnabled,
      ),
      trackpadSwipeBackDirection:
        input.trackpadSwipeBackDirection !== undefined
          ? sanitizeTrackpadSwipeBackDirection(input.trackpadSwipeBackDirection)
          : this.settings.trackpadSwipeBackDirection,
      toolPanelAttachment:
        input.toolPanelAttachment !== undefined
          ? sanitizeToolPanelAttachment(input.toolPanelAttachment)
          : this.settings.toolPanelAttachment,
      immersiveToolbarTrigger:
        input.immersiveToolbarTrigger !== undefined
          ? sanitizeImmersiveToolbarTrigger(input.immersiveToolbarTrigger)
          : this.settings.immersiveToolbarTrigger,
      immersiveHoverDelayMs:
        input.immersiveHoverDelayMs !== undefined
          ? sanitizeImmersiveHoverDelayMs(input.immersiveHoverDelayMs)
          : this.settings.immersiveHoverDelayMs,
      immersiveHoverArea:
        input.immersiveHoverArea !== undefined
          ? sanitizeImmersiveHoverArea(input.immersiveHoverArea)
          : this.settings.immersiveHoverArea,
      immersiveHoverCenterAnchor:
        input.immersiveHoverCenterAnchor !== undefined
          ? sanitizeImmersiveHoverCenterAnchor(input.immersiveHoverCenterAnchor)
          : this.settings.immersiveHoverCenterAnchor,
      immersiveToolbarHideDelayMs:
        input.immersiveToolbarHideDelayMs !== undefined
          ? sanitizeImmersiveToolbarHideDelayMs(input.immersiveToolbarHideDelayMs)
          : this.settings.immersiveToolbarHideDelayMs,
      immersiveDragAreaHeightPx:
        input.immersiveDragAreaHeightPx !== undefined
          ? sanitizeImmersiveDragAreaHeightPx(input.immersiveDragAreaHeightPx)
          : this.settings.immersiveDragAreaHeightPx,
      immersiveHandleOpacity:
        input.immersiveHandleOpacity !== undefined
          ? sanitizeImmersiveHandleOpacity(input.immersiveHandleOpacity)
          : this.settings.immersiveHandleOpacity,
      windowOpacity:
        input.windowOpacity !== undefined
          ? sanitizeWindowOpacity(input.windowOpacity)
          : this.settings.windowOpacity,
      windowOpacityOnlyWhenUnfocused:
        typeof input.windowOpacityOnlyWhenUnfocused === 'boolean'
          ? input.windowOpacityOnlyWhenUnfocused
          : this.settings.windowOpacityOnlyWhenUnfocused,
      extensionInGameToastEnabled:
        typeof input.extensionInGameToastEnabled === 'boolean'
          ? input.extensionInGameToastEnabled
          : this.settings.extensionInGameToastEnabled,
      extensionDesktopNotificationEnabled:
        typeof input.extensionDesktopNotificationEnabled === 'boolean'
          ? input.extensionDesktopNotificationEnabled
          : this.settings.extensionDesktopNotificationEnabled,
      addressBarVisible:
        typeof input.addressBarVisible === 'boolean'
          ? input.addressBarVisible
          : this.settings.addressBarVisible,
      addressBarSearchEngine:
        input.addressBarSearchEngine !== undefined
          ? sanitizeAddressBarSearchEngine(input.addressBarSearchEngine)
          : this.settings.addressBarSearchEngine,
      addressBarQuickSites:
        input.addressBarQuickSites !== undefined
          ? sanitizeAddressBarQuickSites(input.addressBarQuickSites)
          : this.settings.addressBarQuickSites,
      topChromeTier:
        input.topChromeTier !== undefined
          ? sanitizeTopChromeTier(input.topChromeTier)
          : this.settings.topChromeTier,
      topChromeOrder:
        input.topChromeOrder !== undefined
          ? sanitizeTopChromeOrder(input.topChromeOrder)
          : this.settings.topChromeOrder,
      topToolbar: nextTopToolbar,
      companionStartPage:
        input.companionStartPage !== undefined
          ? sanitizeCompanionStartPage(input.companionStartPage)
          : this.settings.companionStartPage,
      homePage:
        input.homePage !== undefined
          ? sanitizeHomePage(input.homePage)
          : this.settings.homePage,
    }
    if (input.bossKey !== undefined) {
      const mergedBossKey = sanitizeBossKeyConfig({
        ...this.settings.bossKey,
        ...input.bossKey,
      })
      return this.applyBossKeyConfig(mergedBossKey, true, true)
    }
    // Explicit user import must recover a quarantine-frozen settings file.
    this.persist(this.settings, true)
    this.emitChanged()
    return this.getSettings()
  }

  resetToDefaults(options?: { keepOnboardingCompleted?: boolean }): AppSettings {
    const onboardingCompleted = options?.keepOnboardingCompleted ? this.settings.onboardingCompleted : false
    this.settings = {
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted,
      // "Restore defaults" must land on the same value a fresh install would get;
      // DEFAULT_APP_SETTINGS is the cross-platform baseline (false) and would otherwise
      // silently disable the macOS gesture.
      trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(),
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
    return this.applyBossKeyConfig({ ...DEFAULT_BOSS_KEY_CONFIG }, true, true)
  }

  /**
   * Registers the persisted boss key once Electron `app` is ready.
   */
  initBossKey(): AppSettings {
    if (!this.settings.bossKey.enabled) {
      this.unregisterCurrentBossKey()
      this.settings = {
        ...this.settings,
        bossKeyRegistered: false,
        bossKeyError: null,
      }
      return this.getSettings()
    }
    return this.applyBossKeyConfig(this.settings.bossKey, false)
  }

  updateBossKey(patch: Partial<BossKeyConfig>): AppSettings {
    const rawAccel =
      typeof patch.accelerator === 'string'
        ? patch.accelerator.trim()
        : this.settings.bossKey.accelerator

    const nextEnabled =
      typeof patch.enabled === 'boolean' ? patch.enabled : this.settings.bossKey.enabled
    const nextMuteOnHide =
      typeof patch.muteOnHide === 'boolean' ? patch.muteOnHide : this.settings.bossKey.muteOnHide

    if (nextEnabled && (!rawAccel || rawAccel.length > 64)) {
      this.settings = {
        ...this.settings,
        bossKeyRegistered: Boolean(this.registeredAccelerator),
        bossKeyError: translate(this.settings.language, 'settings.bossKey.errorEmptyOrTooLong'),
      }
      this.emitChanged()
      return this.getSettings()
    }

    const nextConfig: BossKeyConfig = {
      enabled: nextEnabled,
      accelerator: rawAccel || this.settings.bossKey.accelerator,
      muteOnHide: nextMuteOnHide,
    }

    return this.applyBossKeyConfig(nextConfig, true)
  }

  private unregisterCurrentBossKey(): void {
    if (!this.registeredAccelerator) return
    try {
      this.shortcutAdapter.unregister(this.registeredAccelerator)
    } catch {
      // Ignore unregister errors
    }
    this.registeredAccelerator = null
  }

  private tryRegister(accelerator: string): { ok: boolean; error: string | null } {
    try {
      const ok = this.shortcutAdapter.register(accelerator, () => {
        this.onBossKeyTriggered?.()
      })
      if (!ok) {
        return {
          ok: false,
          error: translate(this.settings.language, 'settings.bossKey.errorRegisterFailed', {
            accelerator,
          }),
        }
      }
      return { ok: true, error: null }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        error: translate(this.settings.language, 'settings.bossKey.errorRegisterFailedWithReason', {
          accelerator,
          reason,
        }),
      }
    }
  }

  private applyBossKeyConfig(nextConfig: BossKeyConfig, persistOnSuccess: boolean, forcePersist = false): AppSettings {
    const prevConfig: BossKeyConfig = { ...this.settings.bossKey }
    const prevRegisteredAccel = this.registeredAccelerator

    this.unregisterCurrentBossKey()

    if (!nextConfig.enabled) {
      this.settings = {
        ...this.settings,
        bossKey: nextConfig,
        bossKeyRegistered: false,
        bossKeyError: null,
      }
      if (persistOnSuccess) {
        this.persist(this.settings, forcePersist)
      }
      this.emitChanged()
      return this.getSettings()
    }

    const reg = this.tryRegister(nextConfig.accelerator)
    if (reg.ok) {
      this.registeredAccelerator = nextConfig.accelerator
      this.settings = {
        ...this.settings,
        bossKey: nextConfig,
        bossKeyRegistered: true,
        bossKeyError: null,
      }
      if (persistOnSuccess) {
        this.persist(this.settings, forcePersist)
      }
      this.emitChanged()
      return this.getSettings()
    }

    // Roll back to previous active shortcut if registration failed
    let rolledBackRegistered = false
    if (prevConfig.enabled && prevRegisteredAccel) {
      const rollback = this.tryRegister(prevRegisteredAccel)
      if (rollback.ok) {
        this.registeredAccelerator = prevRegisteredAccel
        rolledBackRegistered = true
      }
    }

    this.settings = {
      ...this.settings,
      bossKey: prevConfig,
      bossKeyRegistered: rolledBackRegistered,
      bossKeyError: reg.error,
    }
    this.emitChanged()
    return this.getSettings()
  }

  dispose(): void {
    this.writer.dispose()
    this.unregisterCurrentBossKey()
    try {
      this.shortcutAdapter.unregisterAll()
    } catch {
      // Ignore cleanup error
    }
    this.settings = {
      ...this.settings,
      bossKeyRegistered: false,
    }
  }
}
