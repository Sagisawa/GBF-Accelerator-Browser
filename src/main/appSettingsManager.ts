import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { globalShortcut } from 'electron'
import { mergeQuickSitePresets, toggleQuickSiteInList } from '@shared/addressBar'
import {
  applyAppSettingsFieldPatch,
  areQuickSiteListsEqual,
  cloneAppSettings,
  createDefaultAppSettings,
  pickAppSettingsGroupPatch,
  sanitizeAppSettings,
  sanitizeBossKeyConfig,
  serializePersistedAppSettings,
  type AppSettingsGroupName,
  type AppSettingsGroupPatchMap,
  type AppSettingsPatch,
  type PersistedAppSettings,
} from '@shared/appSettingsSchema'
import { translate } from '@shared/i18n'
import type { TopToolbarConfig } from '@shared/toolbar'
import {
  DEFAULT_BOSS_KEY_CONFIG,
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
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  type CorruptJsonFileReport,
} from './atomicFile'

export {
  defaultDisableDirectComposition,
  defaultTrackpadSwipeEnabled,
  parseWindowsBuildNumber,
  sanitizeAppLanguage,
  sanitizeAppSettings,
  sanitizeAppTheme,
  sanitizeBossKeyConfig,
  sanitizeBossKeyPatch,
  sanitizeDisableDirectComposition,
  sanitizeIgnoredUpdateVersion,
  sanitizeImmersiveDragAreaHeightPx,
  sanitizeImmersiveHandleOpacity,
  sanitizeImmersiveHoverArea,
  sanitizeImmersiveHoverCenterAnchor,
  sanitizeImmersiveHoverDelayMs,
  sanitizeImmersiveToolbarHideDelayMs,
  sanitizeImmersiveToolbarTrigger,
  sanitizePanelFontScale,
  sanitizeToolPanelAttachment,
  sanitizeTrackpadSwipeBackDirection,
  sanitizeTrackpadSwipeEnabled,
  sanitizeWindowOpacity,
} from '@shared/appSettingsSchema'

export type AppSettingsChangeGroup =
  | AppSettingsGroupName
  | 'bossKey'
  | 'onboarding'
  | 'import'
  | 'reset'
  | 'internal'

export interface AppSettingsChangeMeta {
  group: AppSettingsChangeGroup
  /** Changed setting key names only (never contains values, URLs, or accelerators). */
  changedKeys: readonly string[]
}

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

export class AppSettingsManager {
  private readonly userDataDir: string
  private readonly settingsPath: string
  private readonly platform: NodeJS.Platform
  private readonly osRelease: string
  private readonly writer: AtomicJsonWriter<PersistedAppSettings>
  private readonly shortcutAdapter: GlobalShortcutAdapter
  private settings: AppSettings
  private lastChangeMeta: AppSettingsChangeMeta | null = null
  private registeredAccelerator: string | null = null
  private bossKeyHidden = false
  private onBossKeyTriggered?: () => void
  private onSettingsChanged?: (settings: AppSettings) => void
  private onDebugModeChanged?: (enabled: boolean) => void
  private onCorruptStorage?: (report: CorruptJsonFileReport) => void

  constructor(options: {
    userDataDir: string
    platform?: NodeJS.Platform
    osRelease?: string
    shortcutAdapter?: GlobalShortcutAdapter
    onBossKeyTriggered?: () => void
    onSettingsChanged?: (settings: AppSettings) => void
    onDebugModeChanged?: (enabled: boolean) => void
    persistDebounceMs?: number
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.userDataDir = options.userDataDir
    this.platform = options.platform ?? process.platform
    this.osRelease = options.osRelease ?? os.release()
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
        return sanitizeAppSettings(result.value, {
          platform: this.platform,
          osRelease: this.osRelease,
        })
      } catch {
        // Unserializable settings fall back cleanly
      }
    }

    // Smooth migration for existing users who already have layout.json or tarou-host.json
    const hasLegacyLayout = fs.existsSync(path.join(this.userDataDir, 'layout.json'))
    const hasLegacyTarou = fs.existsSync(path.join(this.userDataDir, 'tarou-host.json'))
    const migrated: AppSettings = {
      ...createDefaultAppSettings(this.platform, this.osRelease),
      onboardingCompleted: hasLegacyLayout || hasLegacyTarou,
    }
    if (migrated.onboardingCompleted) {
      this.persist(migrated)
    }
    return migrated
  }

  private persist(target: AppSettings = this.settings, force = false): void {
    this.writer.schedule(
      () => serializePersistedAppSettings(target),
      force ? { force: true } : undefined,
    )
  }

  flush(): void {
    this.writer.flush()
  }

  private emitChanged(meta?: AppSettingsChangeMeta): void {
    this.lastChangeMeta = meta
      ? { group: meta.group, changedKeys: [...meta.changedKeys] }
      : null
    this.onSettingsChanged?.(this.getSettings())
  }

  /**
   * Returns metadata (group & key names only, never values) for the most recent
   * emitted settings change so diagnostics can log provenance without changing the
   * 1-argument `onSettingsChanged(settings)` listener contract.
   */
  getLastChangeMeta(): AppSettingsChangeMeta | null {
    if (!this.lastChangeMeta) return null
    return {
      group: this.lastChangeMeta.group,
      changedKeys: [...this.lastChangeMeta.changedKeys],
    }
  }

  setOnBossKeyTriggered(cb: () => void): void {
    this.onBossKeyTriggered = cb
  }

  setOnSettingsChanged(cb: (settings: AppSettings) => void): void {
    this.onSettingsChanged = cb
  }

  getSettings(): AppSettings {
    return cloneAppSettings(this.settings)
  }

  /**
   * Zero-clone narrow read for single-key lookups on hot paths (e.g. window drag/snap
   * or background-throttling checks). Do not mutate returned objects.
   */
  getSetting<K extends keyof AppSettings>(key: K): Readonly<AppSettings[K]> {
    return this.settings[key]
  }

  isBossKeyHidden(): boolean {
    return this.bossKeyHidden
  }

  setBossKeyHidden(hidden: boolean): void {
    this.bossKeyHidden = Boolean(hidden)
  }

  /**
   * Narrow read for the per-gesture hot path: no full settings clone.
   */
  getTrackpadSwipeConfig(): { enabled: boolean; backDirection: TrackpadSwipeBackDirection } {
    return {
      enabled: this.settings.trackpadSwipeEnabled,
      backDirection: this.settings.trackpadSwipeBackDirection,
    }
  }

  /**
   * Applies an atomic multi-field patch via the declarative schema registry.
   * Skips disk writes and change notifications when all sanitized values are unchanged
   * unless `options.forcePersist` is true (e.g. explicit user import recovering a frozen file).
   */
  patchSettings(
    patch: AppSettingsPatch,
    options?: { forcePersist?: boolean; changeGroup?: AppSettingsChangeGroup },
  ): AppSettings {
    const { bossKey: bossKeyPatch, ...fieldPatch } = patch
    const { next, changedKeys } = applyAppSettingsFieldPatch(this.settings, fieldPatch, {
      platform: this.platform,
      osRelease: this.osRelease,
    })
    const debugChanged = changedKeys.has('debugMode')
    const changeGroup: AppSettingsChangeGroup = options?.changeGroup ?? 'internal'
    if (changedKeys.size > 0) {
      this.settings = next
    }

    if (bossKeyPatch !== undefined) {
      const mergedBossKey = sanitizeBossKeyConfig({
        ...this.settings.bossKey,
        ...bossKeyPatch,
      })
      const baseKeys = Array.from(changedKeys)
      const result = this.applyBossKeyConfig(mergedBossKey, true, {
        forcePersist: Boolean(options?.forcePersist),
        persistOnRollback: changedKeys.size > 0 || Boolean(options?.forcePersist),
        changeGroup,
        extraChangedKeys: baseKeys,
      })
      if (debugChanged) {
        this.onDebugModeChanged?.(this.settings.debugMode)
      }
      return result
    }

    if (changedKeys.size > 0 || options?.forcePersist) {
      this.persist(this.settings, Boolean(options?.forcePersist))
      this.emitChanged({ group: changeGroup, changedKeys: Array.from(changedKeys) })
      if (debugChanged) {
        this.onDebugModeChanged?.(this.settings.debugMode)
      }
    }
    return this.getSettings()
  }

  /**
   * Applies a group-scoped pure-config settings patch with runtime allow-list filtering so
   * cross-group, unknown, or non-patchable command/internal keys are rejected at the boundary.
   */
  patchSettingsGroup<G extends AppSettingsGroupName>(
    group: G,
    rawPatch: AppSettingsGroupPatchMap[G],
  ): AppSettings {
    const filtered = pickAppSettingsGroupPatch(group, rawPatch)
    if (Object.keys(filtered).length === 0) {
      return this.getSettings()
    }
    return this.patchSettings(filtered as AppSettingsPatch, { changeGroup: group })
  }

  completeOnboarding(completed = true): AppSettings {
    return this.patchSettings(
      { onboardingCompleted: Boolean(completed) },
      { changeGroup: 'onboarding' },
    )
  }

  setIgnoredUpdateVersion(version: string | null): AppSettings {
    return this.patchSettings({ ignoredUpdateVersion: version }, { changeGroup: 'internal' })
  }

  // ---------------------------------------------------------------------------
  // Legacy single-field setters retained as 1-line delegates for backward
  // compatibility with existing main-process callers and unit tests.
  // New code should call `patchSettingsGroup(group, patch)` directly.
  // ---------------------------------------------------------------------------

  /** @deprecated Prefer `patchSettingsGroup('general', { theme })`. */
  setTheme(theme: AppTheme): AppSettings {
    return this.patchSettingsGroup('general', { theme })
  }

  /** @deprecated Prefer `patchSettingsGroup('general', { language })`. */
  setLanguage(language: AppLanguage): AppSettings {
    return this.patchSettingsGroup('general', { language })
  }

  /** @deprecated Prefer `patchSettingsGroup('general', { panelFontScale })`. */
  setPanelFontScale(scale: number): AppSettings {
    return this.patchSettingsGroup('general', { panelFontScale: scale })
  }

  /** @deprecated Prefer `patchSettingsGroup('general', { gameEntry })`. */
  setGameEntry(entry: GameEntryId): AppSettings {
    return this.patchSettingsGroup('general', { gameEntry: entry })
  }

  /** @deprecated Prefer `patchSettingsGroup('general', { keepRunningInBackground })`. */
  setKeepRunningInBackground(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('general', { keepRunningInBackground: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('general', { autoCheckUpdates })`. */
  setAutoCheckUpdates(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('general', { autoCheckUpdates: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('general', { debugMode })`. */
  setDebugMode(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('general', { debugMode: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('navigation', { homePage })`. */
  setHomePage(homePage: HomePageConfig): AppSettings {
    return this.patchSettingsGroup('navigation', { homePage })
  }

  /** @deprecated Prefer `patchSettingsGroup('navigation', { companionStartPage })`. */
  setCompanionStartPage(companionStartPage: CompanionStartPageConfig): AppSettings {
    return this.patchSettingsGroup('navigation', { companionStartPage })
  }

  /** @deprecated Prefer `patchSettingsGroup('window', { overlayPersistentWhenUnfocused })`. */
  setOverlayPersistentWhenUnfocused(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('window', {
      overlayPersistentWhenUnfocused: Boolean(enabled),
    })
  }

  /** @deprecated Prefer `patchSettingsGroup('window', { windowAutoSnapEnabled })`. */
  setWindowAutoSnapEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('window', { windowAutoSnapEnabled: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('window', { windowOpacity })`. */
  setWindowOpacity(opacity: number): AppSettings {
    return this.patchSettingsGroup('window', { windowOpacity: opacity })
  }

  /** @deprecated Prefer `patchSettingsGroup('window', { windowOpacityOnlyWhenUnfocused })`. */
  setWindowOpacityOnlyWhenUnfocused(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('window', {
      windowOpacityOnlyWhenUnfocused: Boolean(enabled),
    })
  }

  /** @deprecated Prefer `patchSettingsGroup('window', { toolPanelAttachment })`. */
  setToolPanelAttachment(mode: ToolPanelAttachmentMode): AppSettings {
    return this.patchSettingsGroup('window', { toolPanelAttachment: mode })
  }

  /** @deprecated Prefer `patchSettingsGroup('input', { raidIdAutoPasteEnabled })`. */
  setRaidIdAutoPasteEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('input', { raidIdAutoPasteEnabled: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('input', { trackpadSwipeEnabled })`. */
  setTrackpadSwipeEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('input', { trackpadSwipeEnabled: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('input', { trackpadSwipeBackDirection })`. */
  setTrackpadSwipeBackDirection(direction: TrackpadSwipeBackDirection): AppSettings {
    return this.patchSettingsGroup('input', { trackpadSwipeBackDirection: direction })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveToolbarTrigger })`. */
  setImmersiveToolbarTrigger(mode: ImmersiveToolbarTriggerMode): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveToolbarTrigger: mode })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveHoverDelayMs })`. */
  setImmersiveHoverDelayMs(delayMs: number): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveHoverDelayMs: delayMs })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveHoverArea })`. */
  setImmersiveHoverArea(area: ImmersiveHoverArea): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveHoverArea: area })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveHoverCenterAnchor })`. */
  setImmersiveHoverCenterAnchor(anchor: ImmersiveHoverCenterAnchor): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveHoverCenterAnchor: anchor })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveToolbarHideDelayMs })`. */
  setImmersiveToolbarHideDelayMs(delayMs: number): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveToolbarHideDelayMs: delayMs })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveDragAreaHeightPx })`. */
  setImmersiveDragAreaHeightPx(heightPx: number): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveDragAreaHeightPx: heightPx })
  }

  /** @deprecated Prefer `patchSettingsGroup('immersive', { immersiveHandleOpacity })`. */
  setImmersiveHandleOpacity(opacity: number): AppSettings {
    return this.patchSettingsGroup('immersive', { immersiveHandleOpacity: opacity })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { tarouToolbarButtonEnabled })`. */
  setTarouToolbarButtonEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('topBar', { tarouToolbarButtonEnabled: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { userscriptsToolbarButtonEnabled })`. */
  setUserscriptsToolbarButtonEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('topBar', {
      userscriptsToolbarButtonEnabled: Boolean(enabled),
    })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { customExtensionsToolbarButtonEnabled })`. */
  setCustomExtensionsToolbarButtonEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('topBar', {
      customExtensionsToolbarButtonEnabled: Boolean(enabled),
    })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { topToolbar })`. */
  setTopToolbar(config: TopToolbarConfig): AppSettings {
    return this.patchSettingsGroup('topBar', { topToolbar: config })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { addressBarVisible })`. */
  setAddressBarVisible(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('topBar', { addressBarVisible: Boolean(enabled) })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { addressBarSearchEngine })`. */
  setAddressBarSearchEngine(engine: AddressBarSearchEngine): AppSettings {
    return this.patchSettingsGroup('topBar', { addressBarSearchEngine: engine })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { addressBarQuickSites })`. */
  setAddressBarQuickSites(sites: QuickSiteItem[]): AppSettings {
    return this.patchSettingsGroup('topBar', { addressBarQuickSites: sites })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { topChromeTier })`. */
  setTopChromeTier(tier: TopChromeTier): AppSettings {
    return this.patchSettingsGroup('topBar', { topChromeTier: tier })
  }

  /** @deprecated Prefer `patchSettingsGroup('topBar', { topChromeOrder })`. */
  setTopChromeOrder(order: TopChromeOrder): AppSettings {
    return this.patchSettingsGroup('topBar', { topChromeOrder: order })
  }

  /** @deprecated Prefer `patchSettingsGroup('notifications', { extensionInGameToastEnabled })`. */
  setExtensionInGameToastEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('notifications', {
      extensionInGameToastEnabled: Boolean(enabled),
    })
  }

  /** @deprecated Prefer `patchSettingsGroup('notifications', { extensionDesktopNotificationEnabled })`. */
  setExtensionDesktopNotificationEnabled(enabled: boolean): AppSettings {
    return this.patchSettingsGroup('notifications', {
      extensionDesktopNotificationEnabled: Boolean(enabled),
    })
  }

  toggleAddressBarQuickSite(input: { url: string; title?: string }): {
    settings: AppSettings
    added: boolean
  } {
    const result = toggleQuickSiteInList(this.settings.addressBarQuickSites, input)
    if (!areQuickSiteListsEqual(this.settings.addressBarQuickSites, result.sites)) {
      this.settings = {
        ...this.settings,
        addressBarQuickSites: result.sites,
      }
      this.persist()
      this.emitChanged({ group: 'topBar', changedKeys: ['addressBarQuickSites'] })
    }
    return {
      settings: this.getSettings(),
      added: result.added,
    }
  }

  applyAddressBarQuickSitePresets(): AppSettings {
    const next = mergeQuickSitePresets(this.settings.addressBarQuickSites)
    if (areQuickSiteListsEqual(this.settings.addressBarQuickSites, next)) {
      return this.getSettings()
    }
    this.settings = {
      ...this.settings,
      addressBarQuickSites: next,
    }
    this.persist()
    this.emitChanged({ group: 'topBar', changedKeys: ['addressBarQuickSites'] })
    return this.getSettings()
  }

  applyImportedSettings(input: AppSettingsPatch): AppSettings {
    // Explicit user import must recover a quarantine-frozen settings file even when values match.
    return this.patchSettings(input, { forcePersist: true, changeGroup: 'import' })
  }

  resetToDefaults(options?: { keepOnboardingCompleted?: boolean }): AppSettings {
    const onboardingCompleted = options?.keepOnboardingCompleted
      ? this.settings.onboardingCompleted
      : false
    this.settings = {
      ...createDefaultAppSettings(this.platform, this.osRelease),
      onboardingCompleted,
    }
    return this.applyBossKeyConfig({ ...DEFAULT_BOSS_KEY_CONFIG }, true, {
      forcePersist: true,
      persistOnRollback: true,
      changeGroup: 'reset',
      extraChangedKeys: ['*'],
    })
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
    return this.applyBossKeyConfig(this.settings.bossKey, false, { changeGroup: 'bossKey' })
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
      this.emitChanged({ group: 'bossKey', changedKeys: ['bossKeyError'] })
      return this.getSettings()
    }

    const nextConfig: BossKeyConfig = {
      enabled: nextEnabled,
      accelerator: rawAccel || this.settings.bossKey.accelerator,
      muteOnHide: nextMuteOnHide,
    }

    return this.applyBossKeyConfig(nextConfig, true, { changeGroup: 'bossKey' })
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

  private applyBossKeyConfig(
    nextConfig: BossKeyConfig,
    persistOnSuccess: boolean,
    options?: {
      forcePersist?: boolean
      persistOnRollback?: boolean
      changeGroup?: AppSettingsChangeGroup
      extraChangedKeys?: readonly string[]
    },
  ): AppSettings {
    const forcePersist = Boolean(options?.forcePersist)
    const changeGroup: AppSettingsChangeGroup = options?.changeGroup ?? 'bossKey'
    const extraChangedKeys = options?.extraChangedKeys ?? []
    const prevConfig: BossKeyConfig = { ...this.settings.bossKey }
    const prevRegisteredAccel = this.registeredAccelerator

    this.unregisterCurrentBossKey()

    const withKey = (key: string): string[] =>
      extraChangedKeys.includes('*') ? ['*'] : [...extraChangedKeys, key]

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
      this.emitChanged({ group: changeGroup, changedKeys: withKey('bossKey') })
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
      this.emitChanged({ group: changeGroup, changedKeys: withKey('bossKey') })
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
    if (options?.persistOnRollback) {
      this.persist(this.settings, forcePersist)
    }
    this.emitChanged({ group: changeGroup, changedKeys: withKey('bossKeyError') })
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
