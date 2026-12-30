import fs from 'node:fs'
import path from 'node:path'
import { writeJsonAtomicSync } from './atomicFile'
import { sanitizeFloatingBallState } from '@shared/floatingBall'
import { cloneTopToolbarConfig, sanitizeTopToolbarConfig } from '@shared/toolbar'
import { translate } from '@shared/i18n'
import {
  ACCOUNTS_CONFIG_BUNDLE_FORMAT,
  BROWSER_CONFIG_BUNDLE_FORMAT,
  DATA_BUNDLE_VERSION,
  type AccountProfileConfigEntry,
  type AccountProfileLayoutSnapshot,
  type BrowserConfigBundle,
  type BrowserLayoutSnapshot,
  type ClearAllDataInput,
  type ClearAllDataResult,
  type ClearProfileSessionInput,
  type ClearProfileSessionResult,
  type DataFileActionResult,
  type EnginePolicySnapshot,
  type ExportConfigInput,
  type ImportConfigInput,
  type ResetBrowserSettingsResult,
} from '@shared/dataManagement'
import {
  clampGameZoomFactor,
  DEFAULT_DOCK_STATE,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_GREE_FOCUS_EMULATION,
  DEFAULT_PROFILE_ID,
  isGreeTouchEmulationInput,
  normalizeGreeTouchEmulationMode,
  sanitizeAddressBarQuickSites,
  sanitizeCompanionStartPage,
  sanitizeGameEntry,
  sanitizeHomePage,
  sanitizeOptionalGameEntry,
  sanitizeAddressBarSearchEngine,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type ActiveRightTab,
  type AppLanguage,
  type AppTheme,
  type DockState,
  type EngineInfo,
  type GreeTouchEmulationMode,
  type ProfileInfo,
  type SetProfileDockModeInput,
  type WindowDockSide,
} from '@shared/types'
import {
  sanitizeImmersiveDragAreaHeightPx,
  sanitizeImmersiveHandleOpacity,
  sanitizeImmersiveHoverArea,
  sanitizeImmersiveHoverCenterAnchor,
  sanitizeImmersiveHoverDelayMs,
  sanitizeImmersiveToolbarHideDelayMs,
  sanitizeImmersiveToolbarTrigger,
  sanitizePanelFontScale,
  sanitizeToolPanelAttachment,
  sanitizeWindowOpacity,
  type AppSettingsManager,
} from './appSettingsManager'
import type { BookmarkManager } from './bookmarkManager'
import { sanitizeFloatingBallStateIconBytes } from './floatingBallImageBytes'
import { normalizeFloatingBallStateImages } from './floatingBallImageNormalizer'
import type { GestureManager } from './gestureManager'
import type { ProfileManager } from './profileManager'
import { cleanStagedDirectorySafely } from './tarouExtensionHost'
import { sanitizeDockState } from './windowDockManager'

const MAX_AUTO_BACKUPS = 5
const ALLOWED_RIGHT_TABS = new Set<ActiveRightTab>([
  'tarou',
  'accelerator',
  'bookmarks',
  'floatingBall',
  'accounts',
  'settings',
  'experimental',
])

export interface DataManagementRuntimeLike {
  profileId: string
  windowManager: {
    getLayoutState(): {
      rightWidth: number
      activeTab: ActiveRightTab
      rightCollapsed: boolean
      mobageBarVisible: boolean
      gbfSubmenuVisible: boolean
      isMuted?: boolean
      skipRaidAnimCss: boolean
      greeTouchEmulation: GreeTouchEmulationMode
      greeFocusEmulation: boolean
      gameZoomFactor: number
      alwaysOnTop: boolean
      immersiveMode?: boolean
    }
    getPersistedMuteState?(): boolean
    getGameTabInfo(): { id: number }
    applyLayoutPreferences(
      prefs: Partial<BrowserLayoutSnapshot>,
      options?: { force?: boolean },
    ): Promise<unknown>
    resetLayoutPreferences(options?: { clearWindowBounds?: boolean }): Promise<unknown>
    mountPrimarySidePanel?(sidePanelUrl: string | null, gameSession: unknown): void
    /** @deprecated use mountPrimarySidePanel */
    mountTarouSidePanel?(sidePanelUrl: string | null, gameSession: unknown): void
    navigateToEntryHome(): void
    setOnboardingActive(active: boolean): void
  }
  floatingBallManager: {
    getState(): ReturnType<typeof sanitizeFloatingBallState>
    replaceState(raw: unknown): unknown
    resetDefaults(): unknown
  }
  windowDockManager: {
    getState(): DockState
    setModes(modes: {
      toolPanelMode?: WindowDockSide
      tarouPopupMode?: WindowDockSide
      profileWindowMode?: WindowDockSide
      companionMode?: WindowDockSide
    }): DockState
    resetDefaults(options?: { clearPlacements?: boolean }): DockState
  }
  tarouHost: {
    isSoundEnabled(): boolean
    setSoundEnabled(enabled: boolean): unknown
    isAutoScaleEnabled?(): boolean
    setAutoScaleEnabled?(enabled: boolean): unknown
    reload(initialGameTabId: number): Promise<unknown>
    resetConfig(initialGameTabId: number): Promise<unknown>
  }
  userscriptHost?: {
    setMasterEnabled(enabled: boolean): Promise<unknown>
    setClipboardReadEnabled?(enabled: boolean): Promise<unknown>
    reloadExtension?(): Promise<unknown>
    resetConfig(): Promise<unknown>
  }
  customExtensionHost?: {
    setMasterEnabled(enabled: boolean, initialGameTabId: number): Promise<unknown>
    reloadAll?(initialGameTabId: number): Promise<unknown>
    resetConfig(): Promise<unknown>
  }
  sessionCtrl: {
    getSession(): unknown
  }
  companionWindows: {
    closeAll(): void
  }
  setTarouSoundEnabled(enabled: boolean): unknown
  setTarouAutoScaleEnabled?(enabled: boolean): unknown
  updateProfileInfo(profile: ProfileInfo, options?: { navigateIfEntryChanged?: boolean }): void
  syncGameEntry(options?: { navigateIfChanged?: boolean }): void
  dispose(): Promise<void>
}

export interface DataManagementCoordinator {
  getPrimaryRuntime: () => DataManagementRuntimeLike | null
  getRuntime: (profileId: string) => DataManagementRuntimeLike | null
  listRuntimes: () => DataManagementRuntimeLike[]
  openProfile?: (profileId: string) => Promise<unknown>
  setProfileDockMode: (
    input: SetProfileDockModeInput,
    senderRuntime: null,
  ) => DockState
}

export interface DataManagementServiceDeps {
  userDataDir: string
  appSettingsManager: AppSettingsManager
  bookmarkManager: BookmarkManager
  gestureManager: GestureManager
  profileManager: ProfileManager
  managedProxyManager: {
    getState(): { followSystemProxy: boolean }
    setFollowSystemProxy(enabled: boolean): Promise<unknown>
    invalidateAppliedCache?: () => void
  }
  engineManager: {
    getInfo(): EngineInfo
  }
  coordinator: DataManagementCoordinator
  /**
   * Quick-site favicon cache. Optional so tests can build the service without one; when
   * absent the reset paths fall back to deleting the cache directory directly.
   */
  quickSiteFaviconService?: { clearCache(): void } | null
  fetchFn?: typeof fetch
}

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw)
}

function readJsonFileSafe<T = unknown>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

function writeJsonFileSafe(filePath: string, value: unknown): void {
  // Every caller here is an explicit user action (import / reset / backup), which
  // must win even when an earlier read froze the path as unreadable.
  writeJsonAtomicSync(filePath, value, 2, { force: true })
}

/**
 * `engine/config.json` belongs to the Go sidecar. It is written in place instead of
 * via temp-file rename because Windows refuses to replace a file the sidecar may
 * still hold open, and this path is only reached when the control API is down.
 */
function writeEngineConfigInPlace(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8')
}

function sanitizeDockSide(raw: unknown, fallback: WindowDockSide = 'none'): WindowDockSide {
  if (raw === 'left' || raw === 'right' || raw === 'none') return raw
  return fallback
}

function sanitizeLayoutPrefs(raw: unknown): BrowserLayoutSnapshot {
  const obj = isPlainObject(raw) ? raw : {}
  const rightWidth =
    typeof obj.rightWidth === 'number' && Number.isFinite(obj.rightWidth)
      ? Math.round(Math.min(760, Math.max(280, obj.rightWidth)))
      : 400
  const activeTab: ActiveRightTab =
    typeof obj.activeTab === 'string' && ALLOWED_RIGHT_TABS.has(obj.activeTab as ActiveRightTab)
      ? (obj.activeTab as ActiveRightTab)
      : 'tarou'
  return {
    rightWidth,
    activeTab,
    rightCollapsed: typeof obj.rightCollapsed === 'boolean' ? obj.rightCollapsed : false,
    mobageBarVisible: typeof obj.mobageBarVisible === 'boolean' ? obj.mobageBarVisible : false,
    gbfSubmenuVisible: typeof obj.gbfSubmenuVisible === 'boolean' ? obj.gbfSubmenuVisible : false,
    isMuted: typeof obj.isMuted === 'boolean' ? obj.isMuted : false,
    skipRaidAnimCss: typeof obj.skipRaidAnimCss === 'boolean' ? obj.skipRaidAnimCss : false,
    greeTouchEmulation: normalizeGreeTouchEmulationMode(obj.greeTouchEmulation),
    greeFocusEmulation:
      typeof obj.greeFocusEmulation === 'boolean'
        ? obj.greeFocusEmulation
        : DEFAULT_GREE_FOCUS_EMULATION,
    gameZoomFactor: clampGameZoomFactor(obj.gameZoomFactor ?? DEFAULT_GAME_ZOOM_FACTOR),
    alwaysOnTop: typeof obj.alwaysOnTop === 'boolean' ? obj.alwaysOnTop : false,
    immersiveMode: typeof obj.immersiveMode === 'boolean' ? obj.immersiveMode : false,
  }
}

function sanitizeOptionalAccountLayout(raw: unknown): AccountProfileLayoutSnapshot | undefined {
  if (!isPlainObject(raw)) return undefined
  const out: AccountProfileLayoutSnapshot = {}
  if (typeof raw.rightWidth === 'number' && Number.isFinite(raw.rightWidth)) {
    out.rightWidth = Math.round(Math.min(760, Math.max(280, raw.rightWidth)))
  }
  if (
    typeof raw.activeTab === 'string' &&
    ALLOWED_RIGHT_TABS.has(raw.activeTab as ActiveRightTab)
  ) {
    out.activeTab = raw.activeTab as ActiveRightTab
  }
  if (typeof raw.rightCollapsed === 'boolean') {
    out.rightCollapsed = raw.rightCollapsed
  }
  if (typeof raw.mobageBarVisible === 'boolean') {
    out.mobageBarVisible = raw.mobageBarVisible
  }
  if (typeof raw.gbfSubmenuVisible === 'boolean') {
    out.gbfSubmenuVisible = raw.gbfSubmenuVisible
  }
  if (typeof raw.isMuted === 'boolean') {
    out.isMuted = raw.isMuted
  }
  if (typeof raw.skipRaidAnimCss === 'boolean') {
    out.skipRaidAnimCss = raw.skipRaidAnimCss
  }
  if (isGreeTouchEmulationInput(raw.greeTouchEmulation)) {
    out.greeTouchEmulation = normalizeGreeTouchEmulationMode(raw.greeTouchEmulation)
  }
  if (typeof raw.greeFocusEmulation === 'boolean') {
    out.greeFocusEmulation = raw.greeFocusEmulation
  }
  if (typeof raw.gameZoomFactor === 'number' && Number.isFinite(raw.gameZoomFactor)) {
    out.gameZoomFactor = clampGameZoomFactor(raw.gameZoomFactor)
  }
  if (typeof raw.alwaysOnTop === 'boolean') {
    out.alwaysOnTop = raw.alwaysOnTop
  }
  if (typeof raw.immersiveMode === 'boolean') {
    out.immersiveMode = raw.immersiveMode
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function sanitizeEnginePolicy(raw: unknown): EnginePolicySnapshot | undefined {
  if (!isPlainObject(raw)) return undefined
  const out: EnginePolicySnapshot = {}
  if (typeof raw.upstream_proxy === 'string') {
    out.upstream_proxy = raw.upstream_proxy.trim().slice(0, 256)
  }
  if (typeof raw.direct_mode === 'boolean') {
    out.direct_mode = raw.direct_mode
  }
  if (typeof raw.enable_ram_cache === 'boolean') {
    out.enable_ram_cache = raw.enable_ram_cache
  }
  const ramMaxRaw =
    typeof raw.ram_cache_max_mb === 'number' && Number.isFinite(raw.ram_cache_max_mb)
      ? raw.ram_cache_max_mb
      : typeof raw.ram_limit_mb === 'number' && Number.isFinite(raw.ram_limit_mb)
        ? raw.ram_limit_mb
        : null
  if (ramMaxRaw !== null) {
    out.ram_cache_max_mb = Math.round(Math.min(16384, Math.max(64, ramMaxRaw)))
  }
  if (typeof raw.enable_prefetch === 'boolean') {
    out.enable_prefetch = raw.enable_prefetch
  }
  const warmupRaw =
    typeof raw.enable_ram_warmup === 'boolean'
      ? raw.enable_ram_warmup
      : typeof raw.warmup_on_start === 'boolean'
        ? raw.warmup_on_start
        : null
  if (warmupRaw !== null) {
    out.enable_ram_warmup = warmupRaw
  }
  const shimakazeRaw =
    typeof raw.shimakaze_mode === 'boolean'
      ? raw.shimakaze_mode
      : typeof raw.shimakaze_compat === 'boolean'
        ? raw.shimakaze_compat
        : null
  if (shimakazeRaw !== null) {
    out.shimakaze_mode = shimakazeRaw
  }
  if (typeof raw.verify_upstream_tls === 'boolean') {
    out.verify_upstream_tls = raw.verify_upstream_tls
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export class DataManagementService {
  private readonly userDataDir: string
  private readonly backupsDir: string
  private readonly deps: DataManagementServiceDeps
  private readonly fetchFn: typeof fetch

  constructor(deps: DataManagementServiceDeps) {
    this.userDataDir = path.resolve(deps.userDataDir)
    this.backupsDir = path.join(this.userDataDir, 'backups')
    this.deps = deps
    this.fetchFn = deps.fetchFn ?? fetch
  }

  private getLanguage(): AppLanguage {
    return this.deps.appSettingsManager.getSettings().language
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  private async readEnginePolicySnapshot(): Promise<EnginePolicySnapshot | undefined> {
    const info = this.deps.engineManager.getInfo()
    if (info.mode !== 'unavailable' && info.controlPort > 0) {
      try {
        const resp = await this.fetchFn(`http://127.0.0.1:${info.controlPort}/api/config`, {
          signal: AbortSignal.timeout(1500),
        })
        if (resp.ok) {
          const data = (await resp.json()) as unknown
          const rawConfig = isPlainObject(data) && isPlainObject(data.config) ? data.config : data
          const sanitized = sanitizeEnginePolicy(rawConfig)
          if (sanitized) return sanitized
        }
      } catch {
        // Fall back to disk config
      }
    }
    const diskRaw = readJsonFileSafe(path.join(this.userDataDir, 'engine', 'config.json'))
    return sanitizeEnginePolicy(diskRaw)
  }

  private async applyEnginePolicySnapshot(policy: EnginePolicySnapshot): Promise<void> {
    if ('upstream_proxy' in policy || 'direct_mode' in policy) {
      this.deps.managedProxyManager.invalidateAppliedCache?.()
    }
    const info = this.deps.engineManager.getInfo()
    if (info.mode !== 'unavailable' && info.controlPort > 0) {
      try {
        const resp = await this.fetchFn(`http://127.0.0.1:${info.controlPort}/api/config/apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(policy),
          signal: AbortSignal.timeout(2000),
        })
        if (resp.ok) return
      } catch {
        // Fall back to updating local engine config file
      }
    }
    const configPath = path.join(this.userDataDir, 'engine', 'config.json')
    const existing = readJsonFileSafe<Record<string, unknown>>(configPath)
    if (existing && isPlainObject(existing)) {
      writeEngineConfigInPlace(configPath, {
        ...existing,
        ...policy,
      })
    }
  }

  private readDefaultProfileLayoutSnapshot(): BrowserLayoutSnapshot {
    const defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
    if (defaultRuntime) {
      const s = defaultRuntime.windowManager.getLayoutState()
      return {
        rightWidth: s.rightWidth,
        activeTab: s.activeTab,
        rightCollapsed: s.rightCollapsed,
        mobageBarVisible: s.mobageBarVisible,
        gbfSubmenuVisible: s.gbfSubmenuVisible,
        isMuted:
          defaultRuntime.windowManager.getPersistedMuteState?.() ?? Boolean(s.isMuted),
        skipRaidAnimCss: s.skipRaidAnimCss,
        greeTouchEmulation: s.greeTouchEmulation,
        greeFocusEmulation: s.greeFocusEmulation,
        gameZoomFactor: s.gameZoomFactor,
        alwaysOnTop: s.alwaysOnTop,
        immersiveMode: Boolean(s.immersiveMode),
      }
    }
    return sanitizeLayoutPrefs(readJsonFileSafe(path.join(this.userDataDir, 'layout.json')))
  }

  private readDefaultFloatingBallState() {
    const defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
    if (defaultRuntime) {
      return defaultRuntime.floatingBallManager.getState()
    }
    return sanitizeFloatingBallStateIconBytes(
      sanitizeFloatingBallState(
        readJsonFileSafe(path.join(this.userDataDir, 'floating-ball.json')),
      ),
    )
  }

  private readEffectiveDockModes(): BrowserConfigBundle['dockModes'] {
    const primary = this.deps.coordinator.getPrimaryRuntime()
    if (primary) {
      const dock = primary.windowDockManager.getState()
      return {
        toolPanelMode: dock.toolPanelMode,
        tarouPopupMode: dock.tarouPopupMode,
        profileWindowMode: dock.profileWindowMode,
        companionMode: dock.companionMode,
      }
    }
    const dock = sanitizeDockState(readJsonFileSafe(path.join(this.userDataDir, 'dock-state.json')))
    return {
      toolPanelMode: dock.toolPanelMode,
      tarouPopupMode: dock.tarouPopupMode,
      profileWindowMode: dock.profileWindowMode,
      companionMode: dock.companionMode,
    }
  }

  private collectAccountsSnapshot(): AccountProfileConfigEntry[] {
    const profiles = this.deps.profileManager.listProfiles()
    const primary = this.deps.coordinator.getPrimaryRuntime()
    const primaryDock =
      primary?.windowDockManager.getState() ??
      sanitizeDockState(readJsonFileSafe(path.join(this.userDataDir, 'dock-state.json')))

    return profiles.map((p) => {
      const running = this.deps.coordinator.getRuntime(p.id)
      const dataDir = this.deps.profileManager.resolveProfileDataDir(p.id)

      const rawLayout = running
        ? {
            ...running.windowManager.getLayoutState(),
            ...(running.windowManager.getPersistedMuteState
              ? { isMuted: running.windowManager.getPersistedMuteState() }
              : {}),
          }
        : readJsonFileSafe(path.join(dataDir, 'layout.json'))
      const layout = sanitizeOptionalAccountLayout(rawLayout)

      const floatingBall = running
        ? running.floatingBallManager.getState()
        : sanitizeFloatingBallStateIconBytes(
            sanitizeFloatingBallState(readJsonFileSafe(path.join(dataDir, 'floating-ball.json'))),
          )

      const rawTarou = readJsonFileSafe<{ soundEnabled?: unknown; autoScaleEnabled?: unknown }>(
        path.join(dataDir, 'tarou-host.json'),
      )
      const tarouSoundEnabled = running
        ? running.tarouHost.isSoundEnabled()
        : Boolean(rawTarou?.soundEnabled)
      const tarouAutoScaleEnabled = running?.tarouHost.isAutoScaleEnabled
        ? running.tarouHost.isAutoScaleEnabled()
        : Boolean(rawTarou?.autoScaleEnabled)

      const dockPlacement =
        primaryDock.placements[`profile:${p.id}`] ??
        primaryDock.placements[`profileWindow:${p.id}`] ??
        primaryDock.placements[p.id]

      return {
        id: p.id,
        isDefault: p.isDefault,
        name: p.name,
        color: p.color,
        ...(p.gameEntry ? { gameEntry: p.gameEntry } : {}),
        ...((primary ? p.id !== primary.profileId : !p.isDefault) && dockPlacement
          ? { dockSide: dockPlacement.dockSide }
          : {}),
        tarouSoundEnabled,
        tarouAutoScaleEnabled,
        floatingBall,
        ...(layout ? { layout } : {}),
      }
    })
  }

  private async applyAccountsEntries(rawAccounts: readonly unknown[]): Promise<{
    addedCount: number
    updatedCount: number
    skippedCount: number
  }> {
    let addedCount = 0
    let updatedCount = 0
    let skippedCount = 0
    // A hostile or corrupted bundle must not be able to create thousands of profiles
    // (each one owns a Chromium partition directory).
    const MAX_IMPORTED_ACCOUNTS = 50
    const accountsToApply = rawAccounts.slice(0, MAX_IMPORTED_ACCOUNTS)
    skippedCount += Math.max(0, rawAccounts.length - accountsToApply.length)

    for (const rawItem of accountsToApply) {
      if (!isPlainObject(rawItem)) {
        skippedCount++
        continue
      }
      const id = typeof rawItem.id === 'string' ? rawItem.id.trim() : ''
      const isDefault = Boolean(rawItem.isDefault) || id === DEFAULT_PROFILE_ID
      const name = typeof rawItem.name === 'string' ? rawItem.name.trim() : ''
      const color = typeof rawItem.color === 'string' ? rawItem.color.trim() : ''
      const gameEntry = sanitizeOptionalGameEntry(rawItem.gameEntry)

      const upsert = this.deps.profileManager.upsertImportedProfile({
        id,
        isDefault,
        name,
        color,
        ...(gameEntry ? { gameEntry } : {}),
      })

      if (upsert.status === 'skipped' || !upsert.profile) {
        skippedCount++
        continue
      }
      if (upsert.status === 'added') {
        addedCount++
      } else {
        updatedCount++
      }

      const profile = upsert.profile
      const dataDir = this.deps.profileManager.resolveProfileDataDir(profile.id)
      const running = this.deps.coordinator.getRuntime(profile.id)

      if (running) {
        running.updateProfileInfo(profile, { navigateIfEntryChanged: true })
      }

      if (isPlainObject(rawItem.floatingBall)) {
        const nextBall = sanitizeFloatingBallState(rawItem.floatingBall)
        if (running) {
          running.floatingBallManager.replaceState(nextBall)
        } else {
          writeJsonFileSafe(
            path.join(dataDir, 'floating-ball.json'),
            normalizeFloatingBallStateImages(nextBall),
          )
        }
      }

      const layoutPrefs = sanitizeOptionalAccountLayout(rawItem.layout)
      if (layoutPrefs) {
        if (running) {
          await running.windowManager.applyLayoutPreferences(layoutPrefs)
        } else {
          const layoutPath = path.join(dataDir, 'layout.json')
          const rawExisting = readJsonFileSafe<unknown>(layoutPath)
          const existing = isPlainObject(rawExisting) ? rawExisting : {}
          writeJsonFileSafe(layoutPath, {
            ...existing,
            ...layoutPrefs,
            ...(layoutPrefs.greeTouchEmulation !== undefined
              ? { greeTouchOffDefaultMigrated: true }
              : {}),
          })
        }
      }

      const hasTarouSound = typeof rawItem.tarouSoundEnabled === 'boolean'
      const hasTarouAutoScale = typeof rawItem.tarouAutoScaleEnabled === 'boolean'
      if (hasTarouSound || hasTarouAutoScale) {
        if (running) {
          if (hasTarouSound) {
            running.setTarouSoundEnabled(rawItem.tarouSoundEnabled as boolean)
          }
          if (hasTarouAutoScale) {
            if (running.setTarouAutoScaleEnabled) {
              running.setTarouAutoScaleEnabled(rawItem.tarouAutoScaleEnabled as boolean)
            } else {
              running.tarouHost.setAutoScaleEnabled?.(rawItem.tarouAutoScaleEnabled as boolean)
            }
          }
        } else {
          const tarouPath = path.join(dataDir, 'tarou-host.json')
          const rawExistingTarou = readJsonFileSafe<unknown>(tarouPath)
          const existingTarou = isPlainObject(rawExistingTarou) ? rawExistingTarou : {}
          writeJsonFileSafe(tarouPath, {
            ...existingTarou,
            ...(hasTarouSound ? { soundEnabled: rawItem.tarouSoundEnabled } : {}),
            ...(hasTarouAutoScale ? { autoScaleEnabled: rawItem.tarouAutoScaleEnabled } : {}),
          })
        }
      }

      const primaryId = this.deps.coordinator.getPrimaryRuntime()?.profileId
      if (
        (primaryId ? profile.id !== primaryId : !profile.isDefault) &&
        (rawItem.dockSide === 'none' || rawItem.dockSide === 'left' || rawItem.dockSide === 'right')
      ) {
        this.deps.coordinator.setProfileDockMode(
          { profileId: profile.id, dockSide: rawItem.dockSide },
          null,
        )
      }
    }

    return { addedCount, updatedCount, skippedCount }
  }

  private async createAutoBackup(label: string): Promise<string | undefined> {
    try {
      const fullBundle = await this.exportBrowserConfig({ includeAccounts: true })
      fs.mkdirSync(this.backupsDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const filePath = path.join(this.backupsDir, `${stamp}-${label}.json`)
      writeJsonFileSafe(filePath, {
        createdAt: new Date().toISOString(),
        label,
        bundle: fullBundle,
      })

      const files = fs
        .readdirSync(this.backupsDir)
        .filter((name) => name.endsWith('.json'))
        .sort()
      while (files.length > MAX_AUTO_BACKUPS) {
        const oldest = files.shift()
        if (oldest) {
          fs.rmSync(path.join(this.backupsDir, oldest), { force: true })
        }
      }
      return filePath
    } catch {
      return undefined
    }
  }

  async exportBrowserConfig(options?: ExportConfigInput): Promise<BrowserConfigBundle> {
    const includeAccounts = options?.includeAccounts !== false
    const settings = this.deps.appSettingsManager.getSettings()
    const enginePolicy = await this.readEnginePolicySnapshot()
    return {
      format: BROWSER_CONFIG_BUNDLE_FORMAT,
      version: DATA_BUNDLE_VERSION,
      exportedAt: new Date().toISOString(),
      appSettings: {
        gameEntry: settings.gameEntry,
        theme: settings.theme,
        language: settings.language,
        panelFontScale: settings.panelFontScale,
        keepRunningInBackground: settings.keepRunningInBackground,
        bossKey: { ...settings.bossKey },
        autoCheckUpdates: settings.autoCheckUpdates,
        tarouToolbarButtonEnabled: settings.tarouToolbarButtonEnabled,
        userscriptsToolbarButtonEnabled: settings.userscriptsToolbarButtonEnabled,
        customExtensionsToolbarButtonEnabled: settings.customExtensionsToolbarButtonEnabled,
        topToolbar: cloneTopToolbarConfig(settings.topToolbar),
        overlayPersistentWhenUnfocused: settings.overlayPersistentWhenUnfocused,
        windowAutoSnapEnabled: settings.windowAutoSnapEnabled,
        raidIdAutoPasteEnabled: settings.raidIdAutoPasteEnabled,
        trackpadSwipeEnabled: settings.trackpadSwipeEnabled,
        trackpadSwipeBackDirection: settings.trackpadSwipeBackDirection,
        toolPanelAttachment: settings.toolPanelAttachment,
        immersiveToolbarTrigger: settings.immersiveToolbarTrigger,
        immersiveHoverDelayMs: settings.immersiveHoverDelayMs,
        immersiveHoverArea: settings.immersiveHoverArea,
        immersiveHoverCenterAnchor: settings.immersiveHoverCenterAnchor,
        immersiveToolbarHideDelayMs: settings.immersiveToolbarHideDelayMs,
        immersiveDragAreaHeightPx: settings.immersiveDragAreaHeightPx,
        immersiveHandleOpacity: settings.immersiveHandleOpacity,
        windowOpacity: settings.windowOpacity,
        windowOpacityOnlyWhenUnfocused: settings.windowOpacityOnlyWhenUnfocused,
        extensionInGameToastEnabled: settings.extensionInGameToastEnabled,
        extensionDesktopNotificationEnabled: settings.extensionDesktopNotificationEnabled,
        addressBarVisible: settings.addressBarVisible,
        addressBarSearchEngine: settings.addressBarSearchEngine,
        addressBarQuickSites: settings.addressBarQuickSites.map((item) => ({ ...item })),
        topChromeTier: settings.topChromeTier,
        topChromeOrder: settings.topChromeOrder,
        companionStartPage: { ...settings.companionStartPage },
        homePage: { ...settings.homePage },
      },
      bookmarks: this.deps.bookmarkManager.exportPayload(),
      gestures: this.deps.gestureManager.getConfig(),
      dockModes: this.readEffectiveDockModes(),
      primaryLayout: this.readDefaultProfileLayoutSnapshot(),
      floatingBall: this.readDefaultFloatingBallState(),
      managedProxy: {
        followSystemProxy: this.deps.managedProxyManager.getState().followSystemProxy,
      },
      ...(enginePolicy ? { enginePolicy } : {}),
      ...(includeAccounts ? { accounts: this.collectAccountsSnapshot() } : {}),
    }
  }

  async importBrowserConfigFromJsonText(
    jsonText: string,
    options?: ImportConfigInput,
  ): Promise<DataFileActionResult> {
    let parsed: unknown
    try {
      parsed = JSON.parse(jsonText) as unknown
    } catch {
      return { ok: false, error: this.t('settings.dataManagement.errInvalidJson') }
    }

    if (!isPlainObject(parsed)) {
      return { ok: false, error: this.t('settings.dataManagement.errInvalidBundle') }
    }

    const includeAccounts = options?.includeAccounts !== false
    const isUnifiedBundle =
      parsed.format === BROWSER_CONFIG_BUNDLE_FORMAT && parsed.version === DATA_BUNDLE_VERSION
    const isLegacyAccountsBundle =
      parsed.format === ACCOUNTS_CONFIG_BUNDLE_FORMAT &&
      parsed.version === DATA_BUNDLE_VERSION &&
      Array.isArray(parsed.accounts)

    if (!isUnifiedBundle && !isLegacyAccountsBundle) {
      return { ok: false, error: this.t('settings.dataManagement.errWrongBrowserFormat') }
    }

    if (isLegacyAccountsBundle) {
      if (!includeAccounts) {
        return { ok: false, error: this.t('settings.dataManagement.errAccountsDisabledForImport') }
      }
      const backupPath = await this.createAutoBackup('accounts-import')
      try {
        const counts = await this.applyAccountsEntries(parsed.accounts as unknown[])
        return {
          ok: true,
          ...(backupPath ? { backupPath } : {}),
          accountsAdded: counts.addedCount,
          accountsUpdated: counts.updatedCount,
          accountsSkipped: counts.skippedCount,
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        return {
          ok: false,
          ...(backupPath ? { backupPath } : {}),
          error: backupPath ? `${detail} (backup: ${backupPath})` : detail,
        }
      }
    }

    const warnings: string[] = []
    const backupPath = await this.createAutoBackup('config-import')

    try {
      if (isPlainObject(parsed.appSettings)) {
      const s = parsed.appSettings
      const theme: AppTheme | undefined =
        s.theme === 'light' || s.theme === 'dark' ? s.theme : undefined
      const language: AppLanguage | undefined =
        s.language === 'zh' || s.language === 'ja' || s.language === 'en'
          ? s.language
          : undefined
      const bossKey = isPlainObject(s.bossKey) ? s.bossKey : undefined
      this.deps.appSettingsManager.applyImportedSettings({
        onboardingCompleted: true,
        ...(s.gameEntry !== undefined ? { gameEntry: sanitizeGameEntry(s.gameEntry) } : {}),
        ...(theme ? { theme } : {}),
        ...(language ? { language } : {}),
        ...(s.panelFontScale !== undefined
          ? { panelFontScale: sanitizePanelFontScale(s.panelFontScale) }
          : {}),
        ...(typeof s.keepRunningInBackground === 'boolean'
          ? { keepRunningInBackground: s.keepRunningInBackground }
          : {}),
        ...(typeof s.autoCheckUpdates === 'boolean'
          ? { autoCheckUpdates: s.autoCheckUpdates }
          : {}),
        ...(typeof s.tarouToolbarButtonEnabled === 'boolean'
          ? { tarouToolbarButtonEnabled: s.tarouToolbarButtonEnabled }
          : {}),
        ...(typeof s.userscriptsToolbarButtonEnabled === 'boolean'
          ? { userscriptsToolbarButtonEnabled: s.userscriptsToolbarButtonEnabled }
          : {}),
        ...(typeof s.customExtensionsToolbarButtonEnabled === 'boolean'
          ? { customExtensionsToolbarButtonEnabled: s.customExtensionsToolbarButtonEnabled }
          : {}),
        ...(s.topToolbar !== undefined
          ? {
              topToolbar: sanitizeTopToolbarConfig(s.topToolbar, {
                tarouToolbarButtonEnabled:
                  typeof s.tarouToolbarButtonEnabled === 'boolean'
                    ? s.tarouToolbarButtonEnabled
                    : undefined,
                userscriptsToolbarButtonEnabled:
                  typeof s.userscriptsToolbarButtonEnabled === 'boolean'
                    ? s.userscriptsToolbarButtonEnabled
                    : undefined,
                customExtensionsToolbarButtonEnabled:
                  typeof s.customExtensionsToolbarButtonEnabled === 'boolean'
                    ? s.customExtensionsToolbarButtonEnabled
                    : undefined,
              }),
            }
          : {}),
        ...(typeof s.overlayPersistentWhenUnfocused === 'boolean'
          ? { overlayPersistentWhenUnfocused: s.overlayPersistentWhenUnfocused }
          : {}),
        ...(typeof s.windowAutoSnapEnabled === 'boolean'
          ? { windowAutoSnapEnabled: s.windowAutoSnapEnabled }
          : {}),
        ...(typeof s.raidIdAutoPasteEnabled === 'boolean'
          ? { raidIdAutoPasteEnabled: s.raidIdAutoPasteEnabled }
          : {}),
        ...(typeof s.trackpadSwipeEnabled === 'boolean'
          ? { trackpadSwipeEnabled: s.trackpadSwipeEnabled }
          : {}),
        ...(s.trackpadSwipeBackDirection === 'left' || s.trackpadSwipeBackDirection === 'right'
          ? { trackpadSwipeBackDirection: s.trackpadSwipeBackDirection }
          : {}),
        ...(s.toolPanelAttachment !== undefined
          ? { toolPanelAttachment: sanitizeToolPanelAttachment(s.toolPanelAttachment) }
          : {}),
        ...(s.immersiveToolbarTrigger !== undefined
          ? { immersiveToolbarTrigger: sanitizeImmersiveToolbarTrigger(s.immersiveToolbarTrigger) }
          : {}),
        ...(s.immersiveHoverDelayMs !== undefined
          ? { immersiveHoverDelayMs: sanitizeImmersiveHoverDelayMs(s.immersiveHoverDelayMs) }
          : {}),
        ...(s.immersiveHoverArea !== undefined
          ? { immersiveHoverArea: sanitizeImmersiveHoverArea(s.immersiveHoverArea) }
          : {}),
        ...(s.immersiveHoverCenterAnchor !== undefined
          ? {
              immersiveHoverCenterAnchor: sanitizeImmersiveHoverCenterAnchor(
                s.immersiveHoverCenterAnchor,
              ),
            }
          : {}),
        ...(s.immersiveToolbarHideDelayMs !== undefined
          ? {
              immersiveToolbarHideDelayMs: sanitizeImmersiveToolbarHideDelayMs(
                s.immersiveToolbarHideDelayMs,
              ),
            }
          : {}),
        ...(s.immersiveDragAreaHeightPx !== undefined
          ? {
              immersiveDragAreaHeightPx: sanitizeImmersiveDragAreaHeightPx(
                s.immersiveDragAreaHeightPx,
              ),
            }
          : {}),
        ...(s.immersiveHandleOpacity !== undefined
          ? {
              immersiveHandleOpacity: sanitizeImmersiveHandleOpacity(s.immersiveHandleOpacity),
            }
          : {}),
        ...(s.windowOpacity !== undefined
          ? {
              windowOpacity: sanitizeWindowOpacity(s.windowOpacity),
            }
          : {}),
        ...(typeof s.windowOpacityOnlyWhenUnfocused === 'boolean'
          ? {
              windowOpacityOnlyWhenUnfocused: s.windowOpacityOnlyWhenUnfocused,
            }
          : {}),
        ...(typeof s.extensionInGameToastEnabled === 'boolean'
          ? { extensionInGameToastEnabled: s.extensionInGameToastEnabled }
          : {}),
        ...(typeof s.extensionDesktopNotificationEnabled === 'boolean'
          ? { extensionDesktopNotificationEnabled: s.extensionDesktopNotificationEnabled }
          : {}),
        ...(typeof s.addressBarVisible === 'boolean'
          ? { addressBarVisible: s.addressBarVisible }
          : {}),
        ...(s.addressBarSearchEngine !== undefined
          ? { addressBarSearchEngine: sanitizeAddressBarSearchEngine(s.addressBarSearchEngine) }
          : {}),
        ...(Array.isArray(s.addressBarQuickSites)
          ? {
              addressBarQuickSites:
                typeof this.deps.bookmarkManager.migrateLegacyQuickSites === 'function'
                  ? []
                  : sanitizeAddressBarQuickSites(s.addressBarQuickSites),
            }
          : {}),
        ...(s.topChromeTier !== undefined
          ? { topChromeTier: sanitizeTopChromeTier(s.topChromeTier) }
          : {}),
        ...(s.topChromeOrder !== undefined
          ? { topChromeOrder: sanitizeTopChromeOrder(s.topChromeOrder) }
          : {}),
        ...(s.companionStartPage !== undefined
          ? {
              companionStartPage: sanitizeCompanionStartPage(s.companionStartPage),
            }
          : {}),
        ...(s.homePage !== undefined ? { homePage: sanitizeHomePage(s.homePage) } : {}),
        ...(bossKey
          ? {
              bossKey: {
                ...(typeof bossKey.enabled === 'boolean' ? { enabled: bossKey.enabled } : {}),
                ...(typeof bossKey.accelerator === 'string'
                  ? { accelerator: bossKey.accelerator }
                  : {}),
                ...(typeof bossKey.muteOnHide === 'boolean'
                  ? { muteOnHide: bossKey.muteOnHide }
                  : {}),
              },
            }
          : {}),
      })
    }

    if (isPlainObject(parsed.bookmarks)) {
      const bookmarkRes = this.deps.bookmarkManager.importFromJsonText(
        JSON.stringify(parsed.bookmarks),
      )
      if (bookmarkRes.warnings.length > 0) {
        warnings.push(...bookmarkRes.warnings)
      }
      if (!bookmarkRes.ok && bookmarkRes.error) {
        warnings.push(bookmarkRes.error)
      }
    }

    if (isPlainObject(parsed.appSettings) && Array.isArray(parsed.appSettings.addressBarQuickSites)) {
      const legacyQuickSites = sanitizeAddressBarQuickSites(parsed.appSettings.addressBarQuickSites)
      if (legacyQuickSites.length > 0) {
        // Explicit user backup import: force-write into `bookmarks.json` and keep
        // `app-settings.json` cleared above so deleted bookmarks never resurrect on restart.
        this.deps.bookmarkManager.migrateLegacyQuickSites?.(legacyQuickSites, { force: true })
      }
    }

    if (isPlainObject(parsed.gestures)) {
      this.deps.gestureManager.updateConfig(parsed.gestures)
    }

    if (isPlainObject(parsed.dockModes)) {
      const dm = parsed.dockModes
      const modes = {
        toolPanelMode: sanitizeDockSide(dm.toolPanelMode, DEFAULT_DOCK_STATE.toolPanelMode),
        tarouPopupMode: sanitizeDockSide(dm.tarouPopupMode, DEFAULT_DOCK_STATE.tarouPopupMode),
        profileWindowMode: sanitizeDockSide(
          dm.profileWindowMode,
          DEFAULT_DOCK_STATE.profileWindowMode,
        ),
        companionMode: sanitizeDockSide(dm.companionMode, DEFAULT_DOCK_STATE.companionMode),
      }
      const primary = this.deps.coordinator.getPrimaryRuntime()
      if (primary) {
        primary.windowDockManager.setModes(modes)
      }
      const dockPath = path.join(this.userDataDir, 'dock-state.json')
      const diskDock = sanitizeDockState(readJsonFileSafe(dockPath))
      writeJsonFileSafe(dockPath, {
        ...diskDock,
        ...modes,
      })
    }

    if (isPlainObject(parsed.primaryLayout)) {
      const layoutPrefs = sanitizeLayoutPrefs(parsed.primaryLayout)
      // Imports always target the default profile, never whichever account is active.
      const defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
      if (defaultRuntime) {
        await defaultRuntime.windowManager.applyLayoutPreferences(layoutPrefs, { force: true })
      }
      const defaultLayoutPath = path.join(this.userDataDir, 'layout.json')
      const rawExistingLayout = readJsonFileSafe<unknown>(defaultLayoutPath)
      const existingLayout = isPlainObject(rawExistingLayout) ? rawExistingLayout : {}
      writeJsonFileSafe(defaultLayoutPath, {
        ...existingLayout,
        ...layoutPrefs,
        greeTouchOffDefaultMigrated: true,
      })
    }

    if (isPlainObject(parsed.floatingBall)) {
      const nextBalls = sanitizeFloatingBallState(parsed.floatingBall)
      const defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
      if (defaultRuntime) {
        defaultRuntime.floatingBallManager.replaceState(nextBalls)
      } else {
        writeJsonFileSafe(
          path.join(this.userDataDir, 'floating-ball.json'),
          normalizeFloatingBallStateImages(nextBalls),
        )
      }
    }

    if (isPlainObject(parsed.enginePolicy)) {
      const policy = sanitizeEnginePolicy(parsed.enginePolicy)
      if (policy) {
        await this.applyEnginePolicySnapshot(policy)
      }
    }

    if (isPlainObject(parsed.managedProxy) && typeof parsed.managedProxy.followSystemProxy === 'boolean') {
      await this.deps.managedProxyManager.setFollowSystemProxy(parsed.managedProxy.followSystemProxy)
    }

    let accountCounts: { addedCount: number; updatedCount: number; skippedCount: number } | null =
      null
    if (includeAccounts && Array.isArray(parsed.accounts)) {
      accountCounts = await this.applyAccountsEntries(parsed.accounts)
    }

    return {
      ok: true,
      ...(backupPath ? { backupPath } : {}),
      ...(accountCounts
        ? {
            accountsAdded: accountCounts.addedCount,
            accountsUpdated: accountCounts.updatedCount,
            accountsSkipped: accountCounts.skippedCount,
          }
        : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        ...(backupPath ? { backupPath } : {}),
        error: backupPath ? `${detail} (backup: ${backupPath})` : detail,
      }
    }
  }

  async resetBrowserSettings(): Promise<ResetBrowserSettingsResult> {
    const backupPath = await this.createAutoBackup('browser-reset')
    this.deps.appSettingsManager.resetToDefaults({ keepOnboardingCompleted: true })
    this.deps.bookmarkManager.resetDefaults()
    this.deps.gestureManager.resetConfig()

    // Never reset the layout/overlays of a secondary account that happens to be active.
    const defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
    if (defaultRuntime) {
      await defaultRuntime.windowManager.resetLayoutPreferences()
      await defaultRuntime.userscriptHost?.setClipboardReadEnabled?.(false).catch(() => {})
      await defaultRuntime.userscriptHost?.setMasterEnabled(false).catch(() => {})
      const defaultTabId = defaultRuntime.windowManager.getGameTabInfo().id
      await defaultRuntime.customExtensionHost?.setMasterEnabled(false, defaultTabId).catch(() => {})
      defaultRuntime.floatingBallManager.resetDefaults()
      defaultRuntime.windowDockManager.resetDefaults()
    } else {
      try {
        fs.rmSync(path.join(this.userDataDir, 'layout.json'), { force: true })
        fs.rmSync(path.join(this.userDataDir, 'floating-ball.json'), { force: true })
        fs.rmSync(path.join(this.userDataDir, 'dock-state.json'), { force: true })
      } catch {
        // Ignore cleanup errors
      }
    }

    await this.deps.managedProxyManager.setFollowSystemProxy(true).catch(() => {})
    this.clearQuickSiteFavicons()

    return {
      ok: true,
      ...(backupPath ? { backupPath } : {}),
    }
  }

  /** Drops cached quick-site favicons; the reset also removes the saved list itself. */
  private clearQuickSiteFavicons(): void {
    if (this.deps.quickSiteFaviconService) {
      this.deps.quickSiteFaviconService.clearCache()
      return
    }
    try {
      fs.rmSync(path.join(this.userDataDir, 'quick-site-favicons'), {
        recursive: true,
        force: true,
      })
    } catch {
      // Ignore cleanup errors
    }
  }

  async clearProfileSession(
    input: ClearProfileSessionInput,
  ): Promise<ClearProfileSessionResult> {
    const profileId = String(input.profileId || '')
    const res = await this.deps.profileManager.clearProfileSession(profileId, {
      includeExtensionData: Boolean(input.includeExtensionData),
    })
    if (!res.ok) {
      return {
        ok: false,
        profileId,
        error: res.error,
      }
    }

    let reloaded = false
    const running = this.deps.coordinator.getRuntime(profileId)
    if (running) {
      running.companionWindows.closeAll()
      if (input.includeExtensionData) {
        const gameTabId = running.windowManager.getGameTabInfo().id
        await running.tarouHost.reload(gameTabId).catch(() => {})
        await running.customExtensionHost?.reloadAll?.(gameTabId).catch(() => {})
        await running.userscriptHost?.reloadExtension?.().catch(() => {})
      }
      running.windowManager.navigateToEntryHome()
      reloaded = true
    }

    return {
      ok: true,
      profileId,
      reloaded,
    }
  }

  async clearAllData(input?: ClearAllDataInput): Promise<ClearAllDataResult> {
    const clearEngineDiskCache = Boolean(input?.clearEngineDiskCache)
    const resetTarouHost = input?.resetTarouHost !== false
    const backupPath = await this.createAutoBackup('factory-reset')
    const warnings: string[] = []

    let defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
    if (!defaultRuntime && this.deps.coordinator.listRuntimes().length > 0 && this.deps.coordinator.openProfile) {
      try {
        await this.deps.coordinator.openProfile(DEFAULT_PROFILE_ID)
      } catch {
        // Never fall back to a secondary profile: resetAllProfilesToDefault() below deletes the
        // surviving profile's directory/partition, which would leave the app on a wiped account.
        return {
          ok: false,
          ...(backupPath ? { backupPath } : {}),
          error: this.t('settings.dataManagement.errDefaultProfileUnavailable'),
        }
      }
      defaultRuntime = this.deps.coordinator.getRuntime(DEFAULT_PROFILE_ID)
      if (!defaultRuntime) {
        return {
          ok: false,
          ...(backupPath ? { backupPath } : {}),
          error: this.t('settings.dataManagement.errDefaultProfileUnavailable'),
        }
      }
    }

    const survivor = defaultRuntime
    for (const rt of [...this.deps.coordinator.listRuntimes()]) {
      if (rt !== survivor) {
        await rt.dispose().catch(() => {})
      }
    }

    if (survivor) {
      survivor.companionWindows.closeAll()
      await survivor.userscriptHost?.resetConfig().catch(() => {})
      await survivor.customExtensionHost?.resetConfig().catch(() => {})
      if (resetTarouHost) {
        const gameTabId = survivor.windowManager.getGameTabInfo().id
        await survivor.tarouHost.resetConfig(gameTabId).catch(() => {})
        const mountFn =
          survivor.windowManager.mountPrimarySidePanel ??
          survivor.windowManager.mountTarouSidePanel
        mountFn?.call(
          survivor.windowManager,
          null,
          survivor.sessionCtrl.getSession() as never,
        )
      }
    } else {
      try {
        fs.rmSync(path.join(this.userDataDir, 'userscripts-staged'), { recursive: true, force: true })
        fs.rmSync(path.join(this.userDataDir, 'userscripts'), { recursive: true, force: true })
        fs.rmSync(path.join(this.userDataDir, 'userscripts-host.json'), { force: true })
      } catch {
        // Ignore userscript cleanup failure
      }
      cleanStagedDirectorySafely(path.join(this.userDataDir, 'custom-extensions-staged'))
      try {
        fs.rmSync(path.join(this.userDataDir, 'custom-extensions-host.json'), { force: true })
      } catch {
        // Ignore custom-extensions-host cleanup failure
      }
      if (resetTarouHost) {
        cleanStagedDirectorySafely(path.join(this.userDataDir, 'tarou-staged'))
        try {
          fs.rmSync(path.join(this.userDataDir, 'tarou-host.json'), { force: true })
        } catch {
          // Ignore tarou-host cleanup failure
        }
      }
    }

    await this.deps.profileManager.resetAllProfilesToDefault()

    this.deps.bookmarkManager.resetDefaults()
    this.deps.gestureManager.resetConfig()
    this.deps.appSettingsManager.resetToDefaults({ keepOnboardingCompleted: false })
    await this.deps.managedProxyManager.setFollowSystemProxy(true).catch(() => {})
    this.clearQuickSiteFavicons()

    const defaultProfile = this.deps.profileManager.getDefaultProfile()
    if (survivor) {
      survivor.updateProfileInfo(defaultProfile, { navigateIfEntryChanged: true })
      survivor.windowManager.setOnboardingActive(true)
      await survivor.windowManager.resetLayoutPreferences({ clearWindowBounds: true })
      survivor.floatingBallManager.resetDefaults()
      survivor.windowDockManager.resetDefaults({ clearPlacements: true })
      survivor.windowManager.navigateToEntryHome()
    } else {
      for (const fileName of ['layout.json', 'floating-ball.json', 'dock-state.json']) {
        try {
          fs.rmSync(path.join(this.userDataDir, fileName), { force: true })
        } catch {
          // Ignore file removal error
        }
      }
    }

    let engineCacheCleared = false
    if (clearEngineDiskCache) {
      const info = this.deps.engineManager.getInfo()
      if (info.mode !== 'unavailable' && info.controlPort > 0) {
        try {
          const resp = await this.fetchFn(
            `http://127.0.0.1:${info.controlPort}/api/cache/clear?ram_only=false`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(10_000),
            },
          )
          if (resp.ok) {
            engineCacheCleared = true
          } else {
            warnings.push(this.t('accelerator.clearCacheFailed'))
          }
        } catch {
          warnings.push(this.t('accelerator.clearCacheFailed'))
        }
      } else {
        warnings.push(this.t('accelerator.consoleNotConnected'))
      }
    }

    return {
      ok: true,
      ...(backupPath ? { backupPath } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      engineCacheCleared,
    }
  }
}
