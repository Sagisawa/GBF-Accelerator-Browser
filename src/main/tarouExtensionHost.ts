import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import { BrowserWindow, type Extension, type Session } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, TarouHostStatus } from '@shared/types'
import { resolveExtensionCompatProfile } from './extensionCompatProfile'
import type { TarouContextMenuItem, ExtensionHostBridge } from './extensionHostBridge'
import {
  buildElectronShimScript,
  cleanStagedDirectorySafely,
  EXTENSION_SHIM_VERSION,
  stageMv3Extension,
  validateMv3ExtensionDir,
  validateMv3ExtensionDirAsync,
} from './extensionStaging'

export const TAROU_SHIM_VERSION = EXTENSION_SHIM_VERSION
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
  shimVersion?: number
  preferCopyStaging?: boolean
  contextMenus?: TarouContextMenuItem[]
}

export function validateTarouDir(dir: string, language: AppLanguage = 'zh'): TarouValidationResult {
  const res = validateMv3ExtensionDir(dir, { requireBackgroundJs: true, language })
  return {
    valid: res.valid,
    name: res.name,
    version: res.version,
    error: res.error,
  }
}

export async function validateTarouDirAsync(
  dir: string,
  language: AppLanguage = 'zh',
): Promise<TarouValidationResult> {
  const res = await validateMv3ExtensionDirAsync(dir, { requireBackgroundJs: true, language })
  return {
    valid: res.valid,
    name: res.name,
    version: res.version,
    error: res.error,
  }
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
    candidates.push(
      { dir: path.join(homeDir, 'Chrome-Extension-Tarou'), label: 'default-mac-home', isDriveScan: false },
      { dir: path.join(homeDir, 'Downloads', 'Chrome-Extension-Tarou'), label: 'mac-downloads', isDriveScan: false },
      { dir: path.join(homeDir, 'Documents', 'Chrome-Extension-Tarou'), label: 'mac-documents', isDriveScan: false },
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

export async function discoverTarouSourceDirAsync(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
}): Promise<{ path: string | null; source: string }> {
  const candidates = buildTarouSourceCandidates(options)
  const priorityEnd = candidates.findIndex((item) => item.isDriveScan)
  const priorityCandidates = priorityEnd === -1 ? candidates : candidates.slice(0, priorityEnd)
  const deferredCandidates = priorityEnd === -1 ? [] : candidates.slice(priorityEnd)

  for (const item of priorityCandidates) {
    const isExplicit = item.label === 'saved-config' || item.label === 'env:TAROU_EXTENSION_DIR'
    const ok = isExplicit
      ? (await validateMv3ExtensionDirAsync(item.resolved)).valid
      : (await validateTarouDirAsync(item.resolved)).valid
    if (ok) {
      return { path: item.resolved, source: item.label }
    }
  }

  if (deferredCandidates.length > 0) {
    const results = await Promise.all(
      deferredCandidates.map(async (item) => (await validateTarouDirAsync(item.resolved)).valid),
    )
    const matchedIdx = results.indexOf(true)
    if (matchedIdx !== -1) {
      const matched = deferredCandidates[matchedIdx]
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
  private readonly bridge: ExtensionHostBridge
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private gameSession: Session | null = null
  private loadedExtension: Extension | null = null
  private wakePromise: Promise<void> | null = null
  private contextMenuFallbackTimer: NodeJS.Timeout | null = null
  private wakeWorkerTimer: NodeJS.Timeout | null = null
  private getLanguage: () => AppLanguage
  private config: PersistedHostConfig = { sourceDir: null, enabled: true, soundEnabled: false }
  private status: TarouHostStatus = {
    enabled: true,
    soundEnabled: false,
    loaded: false,
    sourceDir: null,
    sourceSource: 'not-found',
    extensionId: null,
    name: null,
    version: null,
    sidePanelUrl: null,
    badgeText: '',
    error: null,
  }
  private onStatusChange?: (status: TarouHostStatus) => void
  private reloadChain: Promise<TarouHostStatus> = Promise.resolve({ ...this.status })

  constructor(options: {
    userDataDir: string
    appRootDir: string
    bridge: ExtensionHostBridge
    getLanguage?: () => AppLanguage
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.onCorruptStorage = options.onCorruptStorage
    this.configPath = path.join(options.userDataDir, 'tarou-host.json')
    this.stagedDir = path.join(options.userDataDir, 'tarou-staged')
    this.appRootDir = options.appRootDir
    this.bridge = options.bridge
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.loadConfig()
    this.status.soundEnabled = this.isSoundEnabled()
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
    this.status = { ...this.status, soundEnabled: next }
    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  getStatus(): TarouHostStatus {
    return { ...this.status }
  }

  async init(gameSession: Session, initialGameTabId: number): Promise<TarouHostStatus> {
    this.gameSession = gameSession
    return this.loadOrReload(initialGameTabId)
  }

  async setEnabled(enabled: boolean, initialGameTabId: number): Promise<TarouHostStatus> {
    this.config.enabled = Boolean(enabled)
    this.saveConfig()
    return this.loadOrReload(initialGameTabId)
  }

  async setSourceDir(dir: string, initialGameTabId: number): Promise<TarouHostStatus> {
    const check = validateMv3ExtensionDir(dir, { language: this.getLanguage() })
    if (!check.valid) {
      this.status = {
        ...this.status,
        error: check.error ?? this.t('tarou.errInvalidDir'),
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
    if (this.gameSession && this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error during reset
      }
      this.loadedExtension = null
    }
    this.bridge.setWakeExtensionWorker(null)
    this.bridge.closeAllPopups()
    this.bridge.clearExtensionRegistrationState()
    this.bridge.setExtensionMeta(null)

    cleanStagedDirectorySafely(this.stagedDir)
    this.config = { sourceDir: null, enabled: false, soundEnabled: false }
    try {
      if (fs.existsSync(this.configPath)) {
        fs.rmSync(this.configPath, { force: true })
      }
    } catch {
      this.saveConfig()
    }
    this.status = {
      enabled: false,
      soundEnabled: false,
      loaded: false,
      sourceDir: null,
      sourceSource: 'not-found',
      extensionId: null,
      name: null,
      version: null,
      sidePanelUrl: null,
      badgeText: '',
      error: null,
    }
    this.onStatusChange?.(this.getStatus())
    void initialGameTabId
    return this.getStatus()
  }

  dispose(): void {
    this.clearPendingTimers()
    if (this.gameSession && this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error during shutdown
      }
    }
    this.loadedExtension = null
    this.gameSession = null
    this.bridge.setWakeExtensionWorker(null)
    this.bridge.closeAllPopups()
    this.bridge.clearExtensionRegistrationState()
    this.bridge.setExtensionMeta(null)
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

    if (this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error
      }
      this.loadedExtension = null
    }
    this.bridge.setWakeExtensionWorker(null)
    this.bridge.closeAllPopups()
    this.bridge.clearExtensionRegistrationState()
    this.bridge.setExtensionMeta(null)

    const discovered = await discoverTarouSourceDirAsync({
      persistedDir: this.config.sourceDir,
      envDir: process.env.TAROU_EXTENSION_DIR,
      appRootDir: this.appRootDir,
    })

    if (!this.gameSession) {
      return this.getStatus()
    }

    if (!this.config.enabled) {
      this.status = {
        enabled: false,
        soundEnabled: this.isSoundEnabled(),
        loaded: false,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: null,
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }

    if (!discovered.path) {
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        loaded: false,
        sourceDir: null,
        sourceSource: 'not-found',
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: this.t('tarou.errAutoDetectFailed'),
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }

    try {
      const { staged, ext: loadedExt } = await this.stageAndLoadExtension(
        discovered.path,
        initialGameTabId,
      )
      if (!this.gameSession || !loadedExt) {
        return this.getStatus()
      }
      let ext = loadedExt
      if (this.config.shimVersion !== TAROU_SHIM_VERSION) {
        // Purge legacy Service Worker ScriptCache holding hardcoded port/token while keeping chrome.storage.local intact
        try {
          this.gameSession.extensions.removeExtension(ext.id)
        } catch {
          // Ignore removal error during one-time shim migration
        }
        ext = await this.gameSession.extensions.loadExtension(staged.stagedDir, {
          allowFileAccess: true,
        })
        if (!this.gameSession) {
          return this.getStatus()
        }
        this.config.shimVersion = TAROU_SHIM_VERSION
        this.saveConfig()
      }
      this.loadedExtension = ext
      const extName = ext.name || staged.name
      const compatProfile = resolveExtensionCompatProfile({
        name: extName,
        url: ext.url,
        dir: discovered.path,
      })
      this.bridge.setCompatProfile(compatProfile)

      const sidePanelPath = staged.manifest.sidePanelPath ?? compatProfile.fallbackSidePanelPath
      const sidePanelUrl = sidePanelPath ? `${ext.url}${sidePanelPath}` : null

      this.bridge.setExtensionMeta(ext.url, {
        extensionDir: staged.stagedDir,
        extensionName: extName,
        actionPopupPath: staged.manifest.actionPopupPath,
        sidePanelPath,
      })
      this.bridge.setWakeExtensionWorker(() => this.wakeServiceWorker())

      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        loaded: true,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: ext.id,
        name: extName,
        version: ext.version || staged.version,
        sidePanelUrl,
        badgeText: '',
        error: null,
      }

      if (Array.isArray(this.config.contextMenus) && this.config.contextMenus.length > 0) {
        this.bridge.restoreContextMenuItems(this.config.contextMenus)
      } else {
        const defaultMenus = compatProfile.getDefaultContextMenus?.(this.getLanguage())
        if (defaultMenus && defaultMenus.length > 0) {
          // Already-installed extensions do not re-emit chrome.runtime.onInstalled across restarts;
          // allow a brief window for fresh-install SW registration, then fall back to profile defaults.
          this.contextMenuFallbackTimer = setTimeout(() => {
            this.contextMenuFallbackTimer = null
            if (this.status.loaded && this.bridge.getContextMenuItems().length === 0) {
              const defaults = compatProfile.getDefaultContextMenus?.(this.getLanguage()) ?? []
              if (defaults.length > 0) {
                this.bridge.restoreContextMenuItems(defaults)
                this.saveContextMenuItems(defaults)
              }
            }
          }, 700)
        }
      }

      if (staged.manifest.serviceWorker) {
        this.wakeWorkerTimer = setTimeout(() => {
          this.wakeWorkerTimer = null
          if (this.status.loaded && !this.bridge.hasBackgroundWorkerClient()) {
            void this.wakeServiceWorker().catch(() => {})
          }
        }, 400)
      }
    } catch (err) {
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        loaded: false,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: err instanceof Error ? err.message : String(err),
      }
    }

    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  private async stageAndLoadExtension(
    sourceDir: string,
    initialGameTabId: number,
  ): Promise<{ staged: ReturnType<typeof stageMv3Extension>; ext: Extension | null }> {
    const preferCopy = Boolean(this.config.preferCopyStaging)
    let staged = stageMv3Extension({
      sourceDir,
      stagedDir: this.stagedDir,
      bridgePort: this.bridge.getPort(),
      bridgeToken: this.bridge.getToken(),
      initialGameTabId,
      copyResourceDirs: preferCopy,
    })

    if (!this.gameSession) {
      return { staged, ext: null }
    }

    try {
      const ext = await this.gameSession.extensions.loadExtension(staged.stagedDir, {
        allowFileAccess: true,
      })
      return { staged, ext }
    } catch (firstErr) {
      // Retry without junctions/symlinks when Chromium fails to resolve linked resource dirs (e.g. cross-volume/reparse limits)
      if (!this.gameSession || !staged.usedLinks || preferCopy) {
        throw firstErr
      }
      staged = stageMv3Extension({
        sourceDir,
        stagedDir: this.stagedDir,
        bridgePort: this.bridge.getPort(),
        bridgeToken: this.bridge.getToken(),
        initialGameTabId,
        copyResourceDirs: true,
      })
      if (!this.gameSession) {
        return { staged, ext: null }
      }
      const ext = await this.gameSession.extensions.loadExtension(staged.stagedDir, {
        allowFileAccess: true,
      })
      this.config.preferCopyStaging = true
      this.saveConfig()
      return { staged, ext }
    }
  }

  async wakeServiceWorker(): Promise<void> {
    if (!this.gameSession || !this.loadedExtension || !this.status.loaded) return
    if (this.bridge.hasBackgroundWorkerClient()) return
    if (this.wakePromise) return this.wakePromise

    const session = this.gameSession
    const wakeupUrl = `${this.loadedExtension.url}host-wakeup.html`

    const p = (async () => {
      const wakeWin = new BrowserWindow({
        show: false,
        width: 16,
        height: 16,
        webPreferences: {
          session,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      try {
        await wakeWin.loadURL(wakeupUrl).catch(() => {})
        await this.bridge.waitForBackgroundWorkerClient(1500)
      } finally {
        if (!wakeWin.isDestroyed()) {
          wakeWin.destroy()
        }
      }
    })().finally(() => {
      if (this.wakePromise === p) {
        this.wakePromise = null
      }
    })

    this.wakePromise = p
    return p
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

  private saveConfig(): void {
    try {
      writeJsonAtomicSync(this.configPath, this.config)
    } catch {
      // Ignore write error
    }
  }
}
