import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  unfreezeStoragePath,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import { type Session } from 'electron'
import { cloneCapabilityGaps } from '@shared/extensionCapability'
import { translate } from '@shared/i18n'
import type { AppLanguage, TarouHostStatus } from '@shared/types'
import {
  createTarouCompatProfile,
  isTarouExtensionMeta,
  resolveExtensionCompatProfile,
} from './extensionCompatProfile'
import { diagnoseExtensionLoadFailure, readLoadFailure } from './extensionLoadDiagnostics'
import type { TarouContextMenuItem, ExtensionHostBridge } from './extensionHostBridge'
import { ExtensionRegistry } from './extensionRegistry'
import {
  createTarouSidePanelStyleController,
  type TarouSidePanelStyleController,
} from './tarouPanelStyle'
import {
  buildElectronShimScript,
  cleanStagedDirectorySafely,
  EXTENSION_SHIM_VERSION,
  isMacTccProtectedPath,
  readStagedSourceDir,
  stageMv3Extension,
  validateMv3ExtensionDir,
  validateMv3ExtensionDirAsync,
  type ExtensionValidationResult,
} from './extensionStaging'

export const TAROU_SHIM_VERSION = EXTENSION_SHIM_VERSION
export const TAROU_EXTENSION_SLOT_ID = 'tarou'
export { buildElectronShimScript, cleanStagedDirectorySafely }

export interface TarouValidationResult {
  valid: boolean
  name: string | null
  version: string | null
  error: string | null
}

interface PersistedHostConfig {
  sourceDir: string | null
  enabled: boolean
  soundEnabled?: boolean
  autoScaleEnabled?: boolean
  shimVersion?: number
  preferCopyStaging?: boolean
  contextMenus?: TarouContextMenuItem[]
}

function mapTarouValidationResult(
  res: ExtensionValidationResult,
  language: AppLanguage,
): TarouValidationResult {
  if (
    !res.valid &&
    (res.errorCode === 'MISSING_MANIFEST' || res.errorCode === 'MISSING_BACKGROUND_JS')
  ) {
    return {
      valid: false,
      name: res.name,
      version: res.version,
      error: translate(language, 'tarou.errMissingManifestOrBg'),
    }
  }
  return {
    valid: res.valid,
    name: res.name,
    version: res.version,
    error: res.error,
  }
}

export function validateTarouDir(dir: string, language: AppLanguage = 'zh'): TarouValidationResult {
  return mapTarouValidationResult(
    validateMv3ExtensionDir(dir, { requireBackgroundJs: true, language }),
    language,
  )
}

export async function validateTarouDirAsync(
  dir: string,
  language: AppLanguage = 'zh',
): Promise<TarouValidationResult> {
  return mapTarouValidationResult(
    await validateMv3ExtensionDirAsync(dir, { requireBackgroundJs: true, language }),
    language,
  )
}

function buildTarouSourceCandidates(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
}): Array<{ resolved: string; label: string; isDriveScan: boolean }> {
  const candidates: Array<{ dir: string; label: string; isDriveScan: boolean }> = []
  const platform = options.platform ?? process.platform
  const homeDir = options.homeDir ?? os.homedir()

  if (options.persistedDir) {
    candidates.push({ dir: options.persistedDir, label: 'saved-config', isDriveScan: false })
  }
  if (options.envDir) {
    candidates.push({ dir: options.envDir, label: 'env:TAROU_EXTENSION_DIR', isDriveScan: false })
  }

  if (options.drives !== undefined) {
    for (const drive of options.drives) {
      const normalizedDrive = drive.replace(/[:\\/]+$/, '')
      if (!normalizedDrive) continue
      candidates.push({
        dir: `${normalizedDrive}:\\Chrome-Extension-Tarou`,
        label: `scan:${normalizedDrive}`,
        isDriveScan: true,
      })
    }
  } else if (platform === 'win32') {
    candidates.push({ dir: 'D:\\Chrome-Extension-Tarou', label: 'default-drive-d', isDriveScan: false })
    for (let code = 67; code <= 90; code++) {
      const drive = String.fromCharCode(code)
      if (drive === 'D') continue
      candidates.push({ dir: `${drive}:\\Chrome-Extension-Tarou`, label: `scan:${drive}`, isDriveScan: true })
    }
  } else if (platform === 'darwin' && homeDir) {
    // Intentionally exclude ~/Downloads, ~/Documents, and ~/Desktop from blind auto-discovery:
    // probing paths inside macOS TCC-protected folders triggers system permission prompts on
    // startup even when Tarou is absent or disabled. Users who keep Tarou there can still select
    // it explicitly via the folder picker (saved-config).
    candidates.push(
      { dir: path.join(homeDir, 'Chrome-Extension-Tarou'), label: 'default-mac-home', isDriveScan: false },
      {
        dir: path.join(homeDir, 'Library', 'Application Support', 'GBF Accelerator Browser', 'extensions', 'tarou'),
        label: 'mac-app-support',
        isDriveScan: false,
      },
    )
  }
  candidates.push({
    dir: path.join(options.appRootDir, 'extensions', 'tarou'),
    label: 'bundled-extensions',
    isDriveScan: false,
  })

  const checked = new Set<string>()
  const out: Array<{ resolved: string; label: string; isDriveScan: boolean }> = []
  for (const item of candidates) {
    const resolved = path.resolve(item.dir)
    if (checked.has(resolved)) continue
    checked.add(resolved)
    out.push({ resolved, label: item.label, isDriveScan: item.isDriveScan })
  }
  return out
}

export function discoverTarouSourceDir(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
}): { path: string | null; source: string } {
  const candidates = buildTarouSourceCandidates(options)
  for (const item of candidates) {
    const isExplicit = item.label === 'saved-config' || item.label === 'env:TAROU_EXTENSION_DIR'
    const ok = isExplicit
      ? validateMv3ExtensionDir(item.resolved).valid
      : validateTarouDir(item.resolved).valid
    if (ok) {
      return { path: item.resolved, source: item.label }
    }
  }

  return { path: null, source: 'not-found' }
}

const DEFAULT_DEFERRED_DISCOVERY_GRACE_MS = 150
const DEFAULT_DRIVE_SCAN_PROBE_TIMEOUT_MS = 1500

interface TarouSourceCandidate {
  resolved: string
  label: string
  isDriveScan: boolean
}

function resolveDriveProbeTimeoutMs(raw?: number): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? Math.round(raw)
    : DEFAULT_DRIVE_SCAN_PROBE_TIMEOUT_MS
}

async function probeCandidateWithTimeoutAsync(
  run: () => Promise<boolean>,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    timer.unref?.()
    void Promise.resolve()
      .then(run)
      .then(
        (ok) => finish(Boolean(ok)),
        () => finish(false),
      )
  })
}

async function resolveFirstValidDeferredCandidateAsync(
  candidates: readonly TarouSourceCandidate[],
  validateCandidate: (resolvedDir: string) => Promise<boolean>,
  options?: {
    earlierGraceMs?: number
    driveProbeTimeoutMs?: number
  },
): Promise<TarouSourceCandidate | null> {
  if (candidates.length === 0) return null
  const earlierGraceMs =
    typeof options?.earlierGraceMs === 'number' &&
    Number.isFinite(options.earlierGraceMs) &&
    options.earlierGraceMs >= 0
      ? Math.round(options.earlierGraceMs)
      : DEFAULT_DEFERRED_DISCOVERY_GRACE_MS
  const driveProbeTimeoutMs = resolveDriveProbeTimeoutMs(options?.driveProbeTimeoutMs)

  return new Promise<TarouSourceCandidate | null>((resolve) => {
    const states: Array<'pending' | 'valid' | 'invalid'> = new Array(candidates.length).fill('pending')
    const probeTimers: Array<NodeJS.Timeout | null> = new Array(candidates.length).fill(null)
    let graceTimer: NodeJS.Timeout | null = null
    let settled = false

    const finish = (matchedIdx: number | null): void => {
      if (settled) return
      settled = true
      if (graceTimer) {
        clearTimeout(graceTimer)
        graceTimer = null
      }
      for (let i = 0; i < probeTimers.length; i += 1) {
        const timer = probeTimers[i]
        if (timer) {
          clearTimeout(timer)
          probeTimers[i] = null
        }
      }
      resolve(matchedIdx === null ? null : candidates[matchedIdx])
    }

    const tryResolve = (): void => {
      if (settled) return
      for (let i = 0; i < states.length; i += 1) {
        if (states[i] === 'valid') {
          finish(i)
          return
        }
        if (states[i] === 'pending') {
          const laterValidIdx = states.indexOf('valid', i + 1)
          if (laterValidIdx !== -1 && !graceTimer) {
            if (earlierGraceMs === 0) {
              finish(laterValidIdx)
              return
            }
            graceTimer = setTimeout(() => {
              graceTimer = null
              const bestIdx = states.indexOf('valid')
              finish(bestIdx === -1 ? null : bestIdx)
            }, earlierGraceMs)
            graceTimer.unref?.()
          }
          return
        }
      }
      finish(null)
    }

    const markCandidate = (idx: number, valid: boolean): void => {
      if (settled || states[idx] !== 'pending') return
      const timer = probeTimers[idx]
      if (timer) {
        clearTimeout(timer)
        probeTimers[idx] = null
      }
      states[idx] = valid ? 'valid' : 'invalid'
      tryResolve()
    }

    candidates.forEach((item, idx) => {
      if (item.isDriveScan) {
        const timer = setTimeout(() => {
          probeTimers[idx] = null
          markCandidate(idx, false)
        }, driveProbeTimeoutMs)
        timer.unref?.()
        probeTimers[idx] = timer
      }
      void Promise.resolve()
        .then(() => validateCandidate(item.resolved))
        .then(
          (ok) => markCandidate(idx, Boolean(ok)),
          () => markCandidate(idx, false),
        )
    })
  })
}

export async function discoverTarouSourceDirAsync(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
  /** Optional validator override (primarily for deterministic unit testing). */
  validateCandidateAsync?: (resolvedDir: string) => Promise<boolean>
  /** Optional grace window (ms) to let higher-precedence drives finish after a later drive hits. */
  earlierGraceMs?: number
  /** Optional per-drive probe timeout (ms) bounding slow/unresponsive drives during discovery. */
  driveProbeTimeoutMs?: number
}): Promise<{ path: string | null; source: string }> {
  const candidates = buildTarouSourceCandidates(options)
  const priorityEnd = candidates.findIndex((item) => item.isDriveScan)
  const priorityCandidates = priorityEnd === -1 ? candidates : candidates.slice(0, priorityEnd)
  const deferredCandidates = priorityEnd === -1 ? [] : candidates.slice(priorityEnd)
  const validateDeferred =
    options.validateCandidateAsync ??
    (async (resolvedDir: string) => (await validateTarouDirAsync(resolvedDir)).valid)

  const driveProbeTimeoutMs = resolveDriveProbeTimeoutMs(options.driveProbeTimeoutMs)

  for (const item of priorityCandidates) {
    const isExplicit = item.label === 'saved-config' || item.label === 'env:TAROU_EXTENSION_DIR'
    const runValidate = async (): Promise<boolean> =>
      options.validateCandidateAsync
        ? Boolean(await options.validateCandidateAsync(item.resolved))
        : isExplicit
          ? (await validateMv3ExtensionDirAsync(item.resolved)).valid
          : (await validateTarouDirAsync(item.resolved)).valid
    const ok =
      item.label === 'default-drive-d'
        ? await probeCandidateWithTimeoutAsync(runValidate, driveProbeTimeoutMs)
        : await runValidate().catch(() => false)
    if (ok) {
      return { path: item.resolved, source: item.label }
    }
  }

  if (deferredCandidates.length > 0) {
    const matched = await resolveFirstValidDeferredCandidateAsync(
      deferredCandidates,
      validateDeferred,
      {
        earlierGraceMs: options.earlierGraceMs,
        driveProbeTimeoutMs: options.driveProbeTimeoutMs,
      },
    )
    if (matched) {
      return { path: matched.resolved, source: matched.label }
    }
  }

  return { path: null, source: 'not-found' }
}

export function stageTarouExtension(options: {
  sourceDir: string
  stagedDir: string
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
  copyResourceDirs?: boolean
}): { name: string; version: string; stagedDir: string; reused?: boolean; usedLinks?: boolean } {
  const result = stageMv3Extension({
    ...options,
    requireBackgroundJs: true,
    wakeupPortName: '__tarou_host_wakeup__',
  })
  return {
    name: result.name,
    version: result.version,
    stagedDir: result.stagedDir,
    reused: result.reused,
    usedLinks: result.usedLinks,
  }
}

export class TarouExtensionHost {
  private readonly configPath: string
  private readonly stagedDir: string
  private readonly appRootDir: string
  private readonly platform: NodeJS.Platform
  private readonly homeDir: string
  private readonly bridge: ExtensionHostBridge
  private readonly registry: ExtensionRegistry
  private readonly ownsRegistry: boolean
  private readonly styleController: TarouSidePanelStyleController =
    createTarouSidePanelStyleController(false)
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private gameSession: Session | null = null
  private loadedExtensionId: string | null = null
  private contextMenuFallbackTimer: NodeJS.Timeout | null = null
  private wakeWorkerTimer: NodeJS.Timeout | null = null
  private getLanguage: () => AppLanguage
  private config: PersistedHostConfig = {
    sourceDir: null,
    enabled: true,
    soundEnabled: false,
    autoScaleEnabled: false,
  }
  private status: TarouHostStatus = {
    enabled: true,
    soundEnabled: false,
    autoScaleEnabled: false,
    loaded: false,
    sourceDir: null,
    sourceSource: 'not-found',
    extensionId: null,
    name: null,
    version: null,
    sidePanelUrl: null,
    badgeText: '',
    error: null,
    capabilityGaps: [],
  }
  private onStatusChange?: (status: TarouHostStatus) => void
  private reloadChain: Promise<TarouHostStatus> = Promise.resolve({ ...this.status })

  constructor(options: {
    userDataDir: string
    appRootDir: string
    bridge: ExtensionHostBridge
    registry?: ExtensionRegistry
    getLanguage?: () => AppLanguage
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
    platform?: NodeJS.Platform
    homeDir?: string
  }) {
    this.onCorruptStorage = options.onCorruptStorage
    this.configPath = path.join(options.userDataDir, 'tarou-host.json')
    this.stagedDir = path.join(options.userDataDir, 'tarou-staged')
    this.appRootDir = options.appRootDir
    this.platform = options.platform ?? process.platform
    this.homeDir = options.homeDir ?? os.homedir()
    this.bridge = options.bridge
    this.ownsRegistry = !options.registry
    this.registry = options.registry ?? new ExtensionRegistry({ bridge: options.bridge })
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.loadConfig()
    this.status.enabled = this.config.enabled
    this.status.sourceDir = this.config.sourceDir
    this.status.soundEnabled = this.isSoundEnabled()
    this.status.autoScaleEnabled = this.isAutoScaleEnabled()
    this.styleController.setAutoScaleEnabled(this.isAutoScaleEnabled())
  }

  setGetLanguage(cb: () => AppLanguage): void {
    this.getLanguage = cb
  }

  private t(key: string): string {
    return translate(this.getLanguage(), key)
  }

  private clearPendingTimers(): void {
    if (this.contextMenuFallbackTimer) {
      clearTimeout(this.contextMenuFallbackTimer)
      this.contextMenuFallbackTimer = null
    }
    if (this.wakeWorkerTimer) {
      clearTimeout(this.wakeWorkerTimer)
      this.wakeWorkerTimer = null
    }
  }

  setOnStatusChange(cb: (status: TarouHostStatus) => void): void {
    this.onStatusChange = cb
  }

  setBadgeText(badgeText: string): void {
    if (this.status.badgeText === badgeText) return
    this.status = { ...this.status, badgeText }
    this.onStatusChange?.(this.getStatus())
  }

  saveContextMenuItems(items: TarouContextMenuItem[]): void {
    if (!this.status.loaded || !this.config.enabled) return
    this.config.contextMenus = items.map((item) => ({
      id: item.id,
      title: item.title,
      contexts: [...item.contexts],
    }))
    this.saveConfig()
  }

  isSoundEnabled(): boolean {
    return Boolean(this.config.soundEnabled)
  }

  setSoundEnabled(enabled: boolean): TarouHostStatus {
    const next = Boolean(enabled)
    if (this.isSoundEnabled() === next && this.status.soundEnabled === next) {
      return this.getStatus()
    }
    this.config.soundEnabled = next
    this.saveConfig()
    this.registry.setAudioEnabled(TAROU_EXTENSION_SLOT_ID, next)
    this.status = { ...this.status, soundEnabled: next }
    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  isAutoScaleEnabled(): boolean {
    return Boolean(this.config.autoScaleEnabled)
  }

  setAutoScaleEnabled(enabled: boolean): TarouHostStatus {
    const next = Boolean(enabled)
    if (this.isAutoScaleEnabled() === next && this.status.autoScaleEnabled === next) {
      return this.getStatus()
    }
    this.config.autoScaleEnabled = next
    this.saveConfig()
    this.styleController.setAutoScaleEnabled(next)
    this.status = { ...this.status, autoScaleEnabled: next }
    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  getStatus(): TarouHostStatus {
    return { ...this.status }
  }

  /**
   * Returns whether initial game navigation should briefly wait for Tarou registration.
   * Avoids stalling fresh non-Tarou installs (where `enabled` defaults to `true` with no
   * configured or previously staged directory) behind blind multi-drive discovery.
   */
  shouldGateStartupNavigation(): boolean {
    if (!this.config.enabled) return false
    if (this.config.sourceDir) return true
    if (
      typeof process.env.TAROU_EXTENSION_DIR === 'string' &&
      process.env.TAROU_EXTENSION_DIR.trim()
    ) {
      return true
    }
    return Boolean(readStagedSourceDir(this.stagedDir))
  }

  async init(gameSession: Session, initialGameTabId: number): Promise<TarouHostStatus> {
    this.gameSession = gameSession
    this.registry.setSession(gameSession)
    return this.loadOrReload(initialGameTabId)
  }

  async setEnabled(enabled: boolean, initialGameTabId: number): Promise<TarouHostStatus> {
    this.config.enabled = Boolean(enabled)
    this.saveConfig()
    return this.loadOrReload(initialGameTabId)
  }

  async setSourceDir(dir: string, initialGameTabId: number): Promise<TarouHostStatus> {
    const lang = this.getLanguage()
    const check = mapTarouValidationResult(
      validateMv3ExtensionDir(dir, { language: lang }),
      lang,
    )
    if (!check.valid) {
      this.status = {
        ...this.status,
        error: check.error ?? this.t('tarou.errInvalidDir'),
        // Directory validation replaced the previous outcome: drop any stale
        // load-failure attribution so the panel never mixes two causes.
        loadFailure: null,
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }
    const nextDir = path.resolve(dir)
    if (this.config.sourceDir !== nextDir) {
      this.config.contextMenus = undefined
      this.config.preferCopyStaging = undefined
    }
    this.config.sourceDir = nextDir
    this.config.enabled = true
    this.saveConfig()
    return this.loadOrReload(initialGameTabId)
  }

  async reload(initialGameTabId: number): Promise<TarouHostStatus> {
    return this.loadOrReload(initialGameTabId)
  }

  async resetConfig(initialGameTabId: number): Promise<TarouHostStatus> {
    this.clearPendingTimers()
    const prevExtId = this.loadedExtensionId
    this.registry.unloadExtension(TAROU_EXTENSION_SLOT_ID)
    this.loadedExtensionId = null
    if (prevExtId) {
      this.bridge.setWakeExtensionWorker(null, prevExtId)
      this.bridge.closeExtensionPopups(prevExtId)
    } else if (this.ownsRegistry) {
      this.bridge.setWakeExtensionWorker(null)
      this.bridge.closeAllPopups()
      this.bridge.clearExtensionRegistrationState()
      this.bridge.setExtensionMeta(null)
    }

    cleanStagedDirectorySafely(this.stagedDir)
    this.config = { sourceDir: null, enabled: false, soundEnabled: false, autoScaleEnabled: false }
    this.styleController.setAutoScaleEnabled(false)
    try {
      if (fs.existsSync(this.configPath)) {
        fs.rmSync(this.configPath, { force: true })
      }
      unfreezeStoragePath(this.configPath)
    } catch {
      this.saveConfig(true)
    }
    this.status = {
      enabled: false,
      soundEnabled: false,
      autoScaleEnabled: false,
      loaded: false,
      sourceDir: null,
      sourceSource: 'not-found',
      extensionId: null,
      name: null,
      version: null,
      sidePanelUrl: null,
      badgeText: '',
      error: null,
      capabilityGaps: [],
    }
    this.onStatusChange?.(this.getStatus())
    void initialGameTabId
    return this.getStatus()
  }

  dispose(): void {
    this.clearPendingTimers()
    this.styleController.dispose()
    const prevExtId = this.loadedExtensionId
    this.registry.unloadExtension(TAROU_EXTENSION_SLOT_ID)
    if (this.ownsRegistry) {
      this.registry.unloadAll()
      this.registry.setSession(null)
    }
    this.loadedExtensionId = null
    this.gameSession = null
    if (prevExtId) {
      this.bridge.setWakeExtensionWorker(null, prevExtId)
      this.bridge.closeExtensionPopups(prevExtId)
    }
    if (this.ownsRegistry) {
      this.bridge.setWakeExtensionWorker(null)
      this.bridge.closeAllPopups()
      this.bridge.clearExtensionRegistrationState()
      this.bridge.setExtensionMeta(null)
    }
  }

  private loadOrReload(initialGameTabId: number): Promise<TarouHostStatus> {
    const run = this.reloadChain.then(() => this.loadOrReloadSerialized(initialGameTabId))
    this.reloadChain = run.catch(() => this.getStatus())
    return run
  }

  private async loadOrReloadSerialized(initialGameTabId: number): Promise<TarouHostStatus> {
    this.clearPendingTimers()
    if (!this.gameSession) {
      return this.getStatus()
    }

    const prevExtId = this.loadedExtensionId
    this.registry.unloadExtension(TAROU_EXTENSION_SLOT_ID)
    this.loadedExtensionId = null
    if (prevExtId) {
      this.bridge.setWakeExtensionWorker(null, prevExtId)
      this.bridge.closeExtensionPopups(prevExtId)
    } else if (this.ownsRegistry) {
      this.bridge.setWakeExtensionWorker(null)
      this.bridge.closeAllPopups()
      this.bridge.clearExtensionRegistrationState()
      this.bridge.setExtensionMeta(null)
    }

    let discovered = await discoverTarouSourceDirAsync({
      persistedDir: this.config.sourceDir,
      envDir: process.env.TAROU_EXTENSION_DIR,
      appRootDir: this.appRootDir,
      platform: this.platform,
      homeDir: this.homeDir,
    })

    if (!this.gameSession) {
      return this.getStatus()
    }

    // One-time seamless migration for existing macOS users who previously relied on blind
    // auto-discovery of ~/Downloads or ~/Documents (sourceDir: null). We only inspect our
    // own userData `.stage-meta.json`, so brand-new / non-Tarou macOS users never touch TCC folders.
    if (
      this.config.enabled &&
      !discovered.path &&
      !this.config.sourceDir &&
      !process.env.TAROU_EXTENSION_DIR &&
      this.platform === 'darwin'
    ) {
      const priorStagedSource = readStagedSourceDir(this.stagedDir)
      if (
        priorStagedSource &&
        isMacTccProtectedPath(priorStagedSource, {
          platform: this.platform,
          homeDir: this.homeDir,
        })
      ) {
        const migratedCheck = await validateTarouDirAsync(priorStagedSource)
        if (!this.gameSession) {
          return this.getStatus()
        }
        if (migratedCheck.valid) {
          this.config.sourceDir = priorStagedSource
          this.saveConfig()
          discovered = { path: priorStagedSource, source: 'saved-config' }
        } else {
          // If the old TCC folder was genuinely removed (ENOENT), clear stale staging so future
          // launches never probe it again; preserve staging on EPERM/EACCES (temporary TCC deny).
          try {
            await fs.promises.access(priorStagedSource)
          } catch (err) {
            if ((err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
              try {
                cleanStagedDirectorySafely(this.stagedDir)
              } catch {
                // Ignore cleanup error
              }
            }
          }
        }
      }
    }

    if (!this.config.enabled) {
      this.status = {
        enabled: false,
        soundEnabled: this.isSoundEnabled(),
        autoScaleEnabled: this.isAutoScaleEnabled(),
        loaded: false,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: null,
        capabilityGaps: [],
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }

    if (!discovered.path) {
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        autoScaleEnabled: this.isAutoScaleEnabled(),
        loaded: false,
        sourceDir: null,
        sourceSource: 'not-found',
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: this.t('tarou.errAutoDetectFailed'),
        capabilityGaps: [],
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }

    try {
      const needWorkerCachePurge = this.config.shimVersion !== TAROU_SHIM_VERSION
      const { record, usedCopyFallback } = await this.registry.loadExtension({
        slotId: TAROU_EXTENSION_SLOT_ID,
        sourceDir: discovered.path,
        stagedDir: this.stagedDir,
        initialGameTabId,
        copyResourceDirs: Boolean(this.config.preferCopyStaging),
        interceptScriptingApi: true,
        wakeupPortName: '__tarou_host_wakeup__',
        audioEnabled: this.isSoundEnabled(),
        primary: true,
        forceReloadWorkerCache: needWorkerCachePurge,
        compatProfile: (meta) =>
          isTarouExtensionMeta(meta)
            ? createTarouCompatProfile({
                styleController: this.styleController,
                isAutoScaleEnabled: () => this.isAutoScaleEnabled(),
                onToggleAutoScale: (enabled) => {
                  this.setAutoScaleEnabled(enabled)
                },
              })
            : resolveExtensionCompatProfile(meta),
      })
      if (!this.gameSession || !record) {
        return this.getStatus()
      }

      if (usedCopyFallback && !this.config.preferCopyStaging) {
        this.config.preferCopyStaging = true
        this.saveConfig()
      }
      if (needWorkerCachePurge) {
        this.config.shimVersion = TAROU_SHIM_VERSION
        this.saveConfig()
      }

      this.loadedExtensionId = record.extensionId
      this.bridge.setWakeExtensionWorker(() => this.wakeServiceWorker(), record.extensionId)

      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        autoScaleEnabled: this.isAutoScaleEnabled(),
        loaded: true,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: record.extensionId,
        name: record.name,
        version: record.version,
        sidePanelUrl: record.sidePanelUrl,
        badgeText: '',
        error: null,
        capabilityGaps: cloneCapabilityGaps(record.manifest.capabilityGaps),
      }

      if (Array.isArray(this.config.contextMenus) && this.config.contextMenus.length > 0) {
        this.bridge.restoreContextMenuItems(this.config.contextMenus, record.extensionId)
      } else {
        const defaultMenus = record.compatProfile.getDefaultContextMenus?.(this.getLanguage())
        if (defaultMenus && defaultMenus.length > 0) {
          // Already-installed extensions do not re-emit chrome.runtime.onInstalled across restarts;
          // allow a brief window for fresh-install SW registration, then fall back to profile defaults.
          this.contextMenuFallbackTimer = setTimeout(() => {
            this.contextMenuFallbackTimer = null
            if (
              this.status.loaded &&
              this.bridge.getContextMenuItems(record.extensionId).length === 0
            ) {
              const defaults = record.compatProfile.getDefaultContextMenus?.(this.getLanguage()) ?? []
              if (defaults.length > 0) {
                this.bridge.restoreContextMenuItems(defaults, record.extensionId)
                this.saveContextMenuItems(defaults)
              }
            }
          }, 700)
        }
      }

      if (record.serviceWorker) {
        this.wakeWorkerTimer = setTimeout(() => {
          this.wakeWorkerTimer = null
          if (
            this.status.loaded &&
            !this.bridge.hasBackgroundWorkerClient(record.extensionId)
          ) {
            void this.wakeServiceWorker().catch(() => {})
          }
        }, 400)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // The generic registry already annotated the rejection; only fall back to
      // a local diagnosis if it did not (defensive, keeps the panel informative).
      const failure =
        readLoadFailure(err) ?? diagnoseExtensionLoadFailure(message, discovered.path)
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        autoScaleEnabled: this.isAutoScaleEnabled(),
        loaded: false,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: message,
        loadFailure: failure,
        capabilityGaps: [],
      }
    }

    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  async wakeServiceWorker(): Promise<void> {
    if (!this.gameSession || !this.loadedExtensionId || !this.status.loaded) return
    return this.registry.wakeServiceWorker(TAROU_EXTENSION_SLOT_ID)
  }

  private loadConfig(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedHostConfig>>(this.configPath, {
      isValid: isPlainJsonObject,
    })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      return
    }
    if (result.status !== 'ok') return
    try {
      const parsed = result.value
      if (typeof parsed.sourceDir === 'string') {
        this.config.sourceDir = parsed.sourceDir
      }
      if (typeof parsed.enabled === 'boolean') {
        this.config.enabled = parsed.enabled
      }
      if (typeof parsed.soundEnabled === 'boolean') {
        this.config.soundEnabled = parsed.soundEnabled
      }
      if (typeof parsed.autoScaleEnabled === 'boolean') {
        this.config.autoScaleEnabled = parsed.autoScaleEnabled
      }
      if (typeof parsed.shimVersion === 'number' && Number.isInteger(parsed.shimVersion)) {
        this.config.shimVersion = parsed.shimVersion
      }
      if (typeof parsed.preferCopyStaging === 'boolean') {
        this.config.preferCopyStaging = parsed.preferCopyStaging
      }
      if (Array.isArray(parsed.contextMenus)) {
        this.config.contextMenus = parsed.contextMenus.filter(
          (item): item is TarouContextMenuItem =>
            Boolean(item) && typeof item.id === 'string' && typeof item.title === 'string',
        )
      }
    } catch {
      // Ignore corrupt config
    }
  }

  private saveConfig(force = false): void {
    try {
      writeJsonAtomicSync(this.configPath, this.config, 2, force ? { force: true } : undefined)
    } catch {
      // Ignore write error
    }
  }
}
