import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Session } from 'electron'
import type {
  CustomExtensionActionResult,
  CustomExtensionItem,
  CustomExtensionManifestSummary,
  CustomExtensionsHostStatus,
  CustomExtensionViewTarget,
  CustomExtensionWarningCode,
  ImportCustomExtensionResult,
} from '@shared/customExtensions'
import { cloneCapabilityGaps } from '@shared/extensionCapability'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'
import {
  DEFAULT_EXTENSION_BADGE_ICON_SIZES,
  resolveExtensionIconFromDir,
} from './appIcon'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  unfreezeStoragePath,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import { GENERIC_EXTENSION_COMPAT_PROFILE } from './extensionCompatProfile'
import type { ExtensionHostBridge } from './extensionHostBridge'
import { ExtensionRegistry } from './extensionRegistry'
import {
  cleanStagedDirectorySafely,
  EXTENSION_SHIM_VERSION,
  validateMv3ExtensionDirAsync,
  type Mv3ManifestMetadata,
} from './extensionStaging'

const SAFE_ENTRY_ID_RE = /^[a-f0-9]{16}$/
const MAX_ICON_PREVIEW_BYTES = 256 * 1024

interface PersistedCustomExtensionEntry {
  id: string
  sourceDir: string
  enabled: boolean
  preferCopyStaging?: boolean
  shimVersion?: number
  /** Version last reported through `chrome.runtime.onInstalled`, so the event fires once. */
  lastInstalledVersion?: string
  addedAt: number
  updatedAt: number
}

interface PersistedCustomExtensionsConfig {
  masterEnabled: boolean
  /**
   * When the user last acknowledged the developer-mode risk dialog (main-process record).
   * Enabling the feature is refused unless the caller states the acknowledgement, so a silent
   * enable path cannot exist; an enabled config without this stamp is treated as disabled.
   */
  riskAcknowledgedAt?: number
  extensions: PersistedCustomExtensionEntry[]
}

function getCustomSlotId(id: string): string {
  return `custom:${id}`
}

function buildEmptyManifestSummary(sourceDir: string): CustomExtensionManifestSummary {
  return {
    manifestVersion: 3,
    name: path.basename(sourceDir) || 'Extension',
    version: '0.0.0',
    description: '',
    permissions: [],
    hostPermissions: [],
    unsupportedPermissions: [],
    capabilityGaps: [],
    hasServiceWorker: false,
    hasContentScripts: false,
    actionPopupPath: null,
    sidePanelPath: null,
    optionsPath: null,
    devtoolsPage: null,
  }
}

function summarizeManifest(meta: Mv3ManifestMetadata): CustomExtensionManifestSummary {
  return {
    manifestVersion: meta.manifestVersion,
    name: meta.name,
    version: meta.version,
    description: meta.description,
    permissions: [...meta.permissions],
    hostPermissions: [...meta.hostPermissions],
    unsupportedPermissions: [...meta.unsupportedPermissions],
    capabilityGaps: cloneCapabilityGaps(meta.capabilityGaps),
    hasServiceWorker: Boolean(
      meta.serviceWorker || meta.backgroundScripts.length > 0 || meta.backgroundPage,
    ),
    hasContentScripts: meta.hasContentScripts,
    actionPopupPath: meta.actionPopupPath,
    sidePanelPath: meta.sidePanelPath,
    optionsPath: meta.optionsPath,
    devtoolsPage: meta.devtoolsPage,
  }
}

function computeWarnings(summary: CustomExtensionManifestSummary): CustomExtensionWarningCode[] {
  const out: CustomExtensionWarningCode[] = []
  if (summary.manifestVersion === 2) {
    out.push('mv2Deprecated')
  }
  if (summary.unsupportedPermissions.length > 0) {
    out.push('unsupportedPermissions')
  }
  if (summary.capabilityGaps.length > 0) {
    out.push('capabilityGaps')
  }
  return out
}

function inferMimeType(filePath: string): string {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.ico')) return 'image/x-icon'
  return 'image/png'
}

function readIconDataUrl(sourceDir: string): string | null {
  try {
    const iconPath = resolveExtensionIconFromDir(sourceDir, {
      preferredSizes: DEFAULT_EXTENSION_BADGE_ICON_SIZES,
    })
    if (!iconPath) return null
    const stat = fs.statSync(iconPath)
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_ICON_PREVIEW_BYTES) {
      return null
    }
    const bytes = fs.readFileSync(iconPath)
    return `data:${inferMimeType(iconPath)};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

function cloneExtensionItem(item: CustomExtensionItem): CustomExtensionItem {
  return {
    ...item,
    manifest: {
      ...item.manifest,
      permissions: [...item.manifest.permissions],
      hostPermissions: [...item.manifest.hostPermissions],
      unsupportedPermissions: [...item.manifest.unsupportedPermissions],
      capabilityGaps: cloneCapabilityGaps(item.manifest.capabilityGaps),
    },
    warnings: [...item.warnings],
  }
}

function cloneStatus(status: CustomExtensionsHostStatus): CustomExtensionsHostStatus {
  return {
    masterEnabled: status.masterEnabled,
    extensions: status.extensions.map(cloneExtensionItem),
    error: status.error,
  }
}

function normalizePathKey(rawDir: string): string {
  const resolved = path.resolve(rawDir)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export class CustomExtensionHost {
  private readonly configPath: string
  private readonly stagedRootDir: string
  private readonly bridge: ExtensionHostBridge
  private readonly registry: ExtensionRegistry
  private readonly ownsRegistry: boolean
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly getTarouSourceDir?: () => string | null
  private getLanguage: () => AppLanguage
  private gameSession: Session | null = null
  private wakeTimers = new Map<string, NodeJS.Timeout>()
  private config: PersistedCustomExtensionsConfig = {
    masterEnabled: false,
    extensions: [],
  }
  private status: CustomExtensionsHostStatus = {
    masterEnabled: false,
    extensions: [],
    error: null,
  }
  private onStatusChange?: (status: CustomExtensionsHostStatus) => void
  private opChain: Promise<unknown> = Promise.resolve()

  constructor(options: {
    userDataDir: string
    bridge: ExtensionHostBridge
    registry?: ExtensionRegistry
    getLanguage?: () => AppLanguage
    getTarouSourceDir?: () => string | null
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.configPath = path.join(options.userDataDir, 'custom-extensions-host.json')
    this.stagedRootDir = path.join(options.userDataDir, 'custom-extensions-staged')
    this.bridge = options.bridge
    this.ownsRegistry = !options.registry
    this.registry = options.registry ?? new ExtensionRegistry({ bridge: options.bridge })
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.getTarouSourceDir = options.getTarouSourceDir
    this.onCorruptStorage = options.onCorruptStorage
    this.loadConfig()
    this.status = {
      masterEnabled: this.config.masterEnabled,
      extensions: this.config.extensions.map((entry) => this.buildInitialItem(entry)),
      error: null,
    }
  }

  setGetLanguage(cb: () => AppLanguage): void {
    this.getLanguage = cb
  }

  setOnStatusChange(cb: (status: CustomExtensionsHostStatus) => void): void {
    this.onStatusChange = cb
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  private resolveSafeStagedDir(id: string): string | null {
    if (!SAFE_ENTRY_ID_RE.test(id)) return null
    const base = path.resolve(this.stagedRootDir)
    const target = path.resolve(base, id)
    if (!target.startsWith(base + path.sep)) return null
    return target
  }

  private clearWakeTimer(id: string): void {
    const timer = this.wakeTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      this.wakeTimers.delete(id)
    }
  }

  private clearAllWakeTimers(): void {
    for (const timer of this.wakeTimers.values()) {
      clearTimeout(timer)
    }
    this.wakeTimers.clear()
  }

  private buildInitialItem(entry: PersistedCustomExtensionEntry): CustomExtensionItem {
    const manifest = buildEmptyManifestSummary(entry.sourceDir)
    return {
      id: entry.id,
      sourceDir: entry.sourceDir,
      enabled: entry.enabled,
      loaded: false,
      extensionId: null,
      badgeText: '',
      iconDataUrl: readIconDataUrl(entry.sourceDir),
      manifest,
      warnings: computeWarnings(manifest),
      error: null,
      addedAt: entry.addedAt,
      updatedAt: entry.updatedAt,
    }
  }

  getStatus(): CustomExtensionsHostStatus {
    return cloneStatus(this.status)
  }

  /**
   * Returns whether initial game navigation should briefly wait for custom extension
   * registration. Avoids blocking startup when the master switch is off or no extensions
   * are enabled.
   */
  shouldGateStartupNavigation(): boolean {
    return this.config.masterEnabled && this.config.extensions.some((entry) => entry.enabled)
  }

  ownsExtensionId(extensionId: string | null | undefined): boolean {
    if (!extensionId) return false
    if (this.status.extensions.some((item) => item.extensionId === extensionId)) {
      return true
    }
    // `registry.loadExtension()` resolves (and the service worker may already call
    // chrome.action.setBadgeText) before the status item is upserted. Treat registered
    // custom slots as ours so those early badge events are routed here instead of Tarou.
    return this.registry
      .listExtensions()
      .some((rec) => rec.slotId.startsWith('custom:') && rec.extensionId === extensionId)
  }

  setBadgeText(badgeText: string, extensionId?: string): void {
    if (!extensionId) return
    let changed = false
    const nextExtensions = this.status.extensions.map((item) => {
      if (item.extensionId === extensionId && item.badgeText !== badgeText) {
        changed = true
        return { ...item, badgeText }
      }
      return item
    })
    if (!changed) return
    this.status = {
      ...this.status,
      extensions: nextExtensions,
    }
    this.emitStatus()
  }

  /**
   * Re-reads bridge runtime state for an already loaded extension and pushes a status
   * update when it changed. Used for late `chrome.sidePanel.setOptions` calls so the
   * settings card / toolbar entry exposes the side panel without waiting for a reload.
   */
  refreshRuntimeState(extensionId: string): void {
    const idx = this.status.extensions.findIndex((item) => item.extensionId === extensionId)
    if (idx === -1) return
    const current = this.status.extensions[idx]
    const next = this.applyBridgeRuntimeState(current)
    if (
      next.badgeText === current.badgeText &&
      (next.resolvedSidePanelPath ?? null) === (current.resolvedSidePanelPath ?? null)
    ) {
      return
    }
    const nextList = [...this.status.extensions]
    nextList[idx] = next
    this.status = {
      ...this.status,
      extensions: nextList,
    }
    this.emitStatus()
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus())
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(task, task)
    this.opChain = run.catch(() => undefined)
    return run
  }

  async init(gameSession: Session, initialGameTabId: number): Promise<CustomExtensionsHostStatus> {
    return this.enqueue(async () => {
      this.gameSession = gameSession
      this.registry.setSession(gameSession)
      await this.syncAllSerialized(initialGameTabId)
      return this.getStatus()
    })
  }

  async setMasterEnabled(
    enabled: boolean,
    initialGameTabId: number,
    options?: { riskAcknowledged?: boolean },
  ): Promise<CustomExtensionActionResult> {
    return this.enqueue(async () => {
      if (enabled && options?.riskAcknowledged !== true) {
        return {
          ok: false,
          status: this.getStatus(),
          error: this.t('settings.customExtensions.errRiskNotAcknowledged'),
        }
      }
      this.config.masterEnabled = Boolean(enabled)
      if (enabled) {
        this.config.riskAcknowledgedAt = Date.now()
      }
      this.saveConfig()
      await this.syncAllSerialized(initialGameTabId)
      return {
        ok: true,
        status: this.getStatus(),
      }
    })
  }

  async importDirectory(
    dir: string,
    initialGameTabId: number,
    options?: { tarouSourceDir?: string | null },
  ): Promise<ImportCustomExtensionResult> {
    return this.enqueue(async () => {
      const lang = this.getLanguage()
      const resolvedDir = path.resolve(dir)
      const tarouDir = options?.tarouSourceDir ?? this.getTarouSourceDir?.() ?? null
      if (tarouDir && normalizePathKey(tarouDir) === normalizePathKey(resolvedDir)) {
        const error = this.t('settings.customExtensions.errTarouConflict')
        return { ok: false, status: this.getStatus(), error }
      }

      if (
        this.config.extensions.some(
          (entry) => normalizePathKey(entry.sourceDir) === normalizePathKey(resolvedDir),
        )
      ) {
        const error = this.t('settings.customExtensions.errAlreadyImported')
        return { ok: false, status: this.getStatus(), error }
      }

      const check = await validateMv3ExtensionDirAsync(resolvedDir, {
        allowMv2: true,
        language: lang,
      })
      if (!check.valid || !check.manifest) {
        const error = check.error ?? this.t('settings.customExtensions.errInvalidDir')
        return { ok: false, status: this.getStatus(), error }
      }

      const now = Date.now()
      const id = this.generateUniqueEntryId()
      const entry: PersistedCustomExtensionEntry = {
        id,
        sourceDir: resolvedDir,
        enabled: true,
        addedAt: now,
        updatedAt: now,
      }
      this.config.extensions.push(entry)
      // Explicit user import must recover a quarantine-frozen config file.
      this.saveConfig({ force: true })

      await this.syncEntrySerialized(entry, initialGameTabId, { forceRestage: true })
      this.emitStatus()

      const item = this.status.extensions.find((ext) => ext.id === id)
      if (item?.error) {
        return {
          ok: false,
          status: this.getStatus(),
          item: cloneExtensionItem(item),
          error: item.error,
        }
      }
      return {
        ok: true,
        status: this.getStatus(),
        ...(item ? { item: cloneExtensionItem(item) } : {}),
      }
    })
  }

  async setExtensionEnabled(
    id: string,
    enabled: boolean,
    initialGameTabId: number,
  ): Promise<CustomExtensionActionResult> {
    return this.enqueue(async () => {
      const entry = this.config.extensions.find((item) => item.id === id)
      if (!entry) {
        return {
          ok: false,
          status: this.getStatus(),
          error: this.t('settings.customExtensions.errNotFound'),
        }
      }
      entry.enabled = Boolean(enabled)
      entry.updatedAt = Date.now()
      this.saveConfig()

      await this.syncEntrySerialized(entry, initialGameTabId)
      this.emitStatus()

      const updated = this.status.extensions.find((item) => item.id === id)
      if (updated?.error) {
        return {
          ok: false,
          status: this.getStatus(),
          item: cloneExtensionItem(updated),
          error: updated.error,
        }
      }
      return {
        ok: true,
        status: this.getStatus(),
        ...(updated ? { item: cloneExtensionItem(updated) } : {}),
      }
    })
  }

  async reloadExtension(
    id: string,
    initialGameTabId: number,
  ): Promise<CustomExtensionActionResult> {
    return this.enqueue(async () => {
      const entry = this.config.extensions.find((item) => item.id === id)
      if (!entry) {
        return {
          ok: false,
          status: this.getStatus(),
          error: this.t('settings.customExtensions.errNotFound'),
        }
      }
      entry.updatedAt = Date.now()
      this.saveConfig()

      await this.syncEntrySerialized(entry, initialGameTabId, { forceRestage: true })
      this.emitStatus()

      const updated = this.status.extensions.find((item) => item.id === id)
      if (updated?.error) {
        return {
          ok: false,
          status: this.getStatus(),
          item: cloneExtensionItem(updated),
          error: updated.error,
        }
      }
      return {
        ok: true,
        status: this.getStatus(),
        ...(updated ? { item: cloneExtensionItem(updated) } : {}),
      }
    })
  }

  async reloadAll(initialGameTabId: number): Promise<CustomExtensionActionResult> {
    return this.enqueue(async () => {
      await this.syncAllSerialized(initialGameTabId, { forceRestage: true })
      const failed = this.status.extensions.find((item) => item.enabled && item.error)
      if (failed?.error) {
        return {
          ok: false,
          status: this.getStatus(),
          item: cloneExtensionItem(failed),
          error: failed.error,
        }
      }
      return {
        ok: true,
        status: this.getStatus(),
      }
    })
  }

  async removeExtension(id: string): Promise<CustomExtensionActionResult> {
    return this.enqueue(async () => {
      const idx = this.config.extensions.findIndex((item) => item.id === id)
      if (idx === -1) {
        return {
          ok: false,
          status: this.getStatus(),
          error: this.t('settings.customExtensions.errNotFound'),
        }
      }
      this.config.extensions.splice(idx, 1)
      this.saveConfig()

      this.unloadEntryRuntime(id)
      const stagedDir = this.resolveSafeStagedDir(id)
      if (stagedDir) {
        cleanStagedDirectorySafely(stagedDir)
      }

      this.status = {
        ...this.status,
        extensions: this.status.extensions.filter((item) => item.id !== id),
        error: null,
      }
      this.emitStatus()
      return {
        ok: true,
        status: this.getStatus(),
      }
    })
  }

  triggerAction(id: string): CustomExtensionActionResult {
    const item = this.status.extensions.find((ext) => ext.id === id)
    if (!item || !item.loaded || !item.extensionId) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.customExtensions.errNotFound'),
      }
    }
    this.bridge.dispatchActionClicked(item.extensionId, { userGesture: true })
    return {
      ok: true,
      status: this.getStatus(),
      item: cloneExtensionItem(item),
    }
  }

  openView(id: string, target: CustomExtensionViewTarget): CustomExtensionActionResult {
    const item = this.status.extensions.find((ext) => ext.id === id)
    if (!item || !item.loaded || !item.extensionId) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.customExtensions.errNotFound'),
      }
    }
    const loadedItem = cloneExtensionItem(item)

    if (target === 'popup') {
      if (item.manifest.actionPopupPath) {
        this.bridge.openExtensionPopup(item.manifest.actionPopupPath, item.extensionId, {
          userGesture: true,
        })
      } else {
        this.bridge.dispatchActionClicked(item.extensionId, { userGesture: true })
      }
      return { ok: true, status: this.getStatus(), item: loadedItem }
    }

    if (target === 'sidePanel') {
      // The bridge resolves the runtime `chrome.sidePanel.setOptions` path first and falls
      // back to the manifest default, so dynamic-only side panels are openable too.
      const opened = this.bridge.openSidePanelWindow(item.extensionId)
      if (!opened) {
        return {
          ok: false,
          status: this.getStatus(),
          item: loadedItem,
          error: this.t('settings.customExtensions.errViewUnavailable'),
        }
      }
      return { ok: true, status: this.getStatus(), item: loadedItem }
    }

    const opened = this.bridge.openOptionsPage(item.extensionId)
    if (!opened) {
      return {
        ok: false,
        status: this.getStatus(),
        item: loadedItem,
        error: this.t('settings.customExtensions.errViewUnavailable'),
      }
    }
    return { ok: true, status: this.getStatus(), item: loadedItem }
  }

  async resetConfig(): Promise<CustomExtensionsHostStatus> {
    return this.enqueue(async () => {
      this.clearAllWakeTimers()
      for (const entry of this.config.extensions) {
        this.unloadEntryRuntime(entry.id)
      }
      cleanStagedDirectorySafely(this.stagedRootDir)
      this.config = { masterEnabled: false, extensions: [] }
      try {
        if (fs.existsSync(this.configPath)) {
          fs.rmSync(this.configPath, { force: true })
        }
        // Explicit user reset removed the unreadable file; clear any quarantine freeze.
        unfreezeStoragePath(this.configPath)
      } catch {
        // Explicit user reset must bypass the quarantine freeze (AGENTS.md force exemption).
        this.saveConfig({ force: true })
      }
      this.status = {
        masterEnabled: false,
        extensions: [],
        error: null,
      }
      this.emitStatus()
      return this.getStatus()
    })
  }

  dispose(): void {
    this.clearAllWakeTimers()
    for (const entry of this.config.extensions) {
      this.unloadEntryRuntime(entry.id)
    }
    if (this.ownsRegistry) {
      this.registry.unloadAll()
      this.registry.setSession(null)
    }
    this.gameSession = null
  }

  private generateUniqueEntryId(): string {
    const existing = new Set(this.config.extensions.map((e) => e.id))
    let candidate = crypto.randomBytes(8).toString('hex')
    while (existing.has(candidate)) {
      candidate = crypto.randomBytes(8).toString('hex')
    }
    return candidate
  }

  private unloadEntryRuntime(id: string): void {
    this.clearWakeTimer(id)
    const slotId = getCustomSlotId(id)
    const rec = this.registry.getExtension(slotId)
    if (rec) {
      this.bridge.setWakeExtensionWorker(null, rec.extensionId)
      this.bridge.closeExtensionPopups(rec.extensionId)
    }
    this.registry.unloadExtension(slotId)
  }

  private upsertStatusItem(nextItem: CustomExtensionItem): void {
    const item = this.applyBridgeRuntimeState(nextItem)
    const idx = this.status.extensions.findIndex((existing) => existing.id === item.id)
    const nextList = [...this.status.extensions]
    if (idx === -1) {
      nextList.push(item)
    } else {
      nextList[idx] = item
    }
    this.status = {
      masterEnabled: this.config.masterEnabled,
      extensions: nextList,
      error: null,
    }
  }

  /**
   * Merges live bridge state into a freshly built status item. This closes two gaps:
   * a badge set by the service worker before the item existed is recovered, and a side
   * panel path registered through `chrome.sidePanel.setOptions` becomes openable.
   */
  private applyBridgeRuntimeState(item: CustomExtensionItem): CustomExtensionItem {
    if (!item.extensionId) return item
    const runtime = this.bridge.getRegisteredExtensionRuntimeInfo(item.extensionId)
    if (!runtime) return item
    return {
      ...item,
      badgeText: runtime.badgeText,
      resolvedSidePanelPath: runtime.sidePanelPath ?? item.manifest.sidePanelPath,
    }
  }

  private async syncAllSerialized(
    initialGameTabId: number,
    options?: { forceRestage?: boolean },
  ): Promise<void> {
    if (!this.config.masterEnabled || !this.gameSession) {
      for (const entry of this.config.extensions) {
        this.unloadEntryRuntime(entry.id)
      }
      this.status = {
        masterEnabled: this.config.masterEnabled,
        extensions: this.config.extensions.map((entry) => {
          const prev = this.status.extensions.find((item) => item.id === entry.id)
          const manifest = prev?.manifest ?? buildEmptyManifestSummary(entry.sourceDir)
          return {
            id: entry.id,
            sourceDir: entry.sourceDir,
            enabled: entry.enabled,
            loaded: false,
            extensionId: null,
            badgeText: '',
            iconDataUrl: prev?.iconDataUrl ?? readIconDataUrl(entry.sourceDir),
            manifest,
            warnings: computeWarnings(manifest),
            error: null,
            addedAt: entry.addedAt,
            updatedAt: entry.updatedAt,
          }
        }),
        error: null,
      }
      this.emitStatus()
      return
    }

    for (const entry of this.config.extensions) {
      await this.syncEntrySerialized(entry, initialGameTabId, options)
    }
    this.status = {
      masterEnabled: this.config.masterEnabled,
      extensions: this.config.extensions
        .map((entry) => this.status.extensions.find((item) => item.id === entry.id))
        .filter((item): item is CustomExtensionItem => Boolean(item)),
      error: null,
    }
    this.emitStatus()
  }

  private async syncEntrySerialized(
    entry: PersistedCustomExtensionEntry,
    initialGameTabId: number,
    options?: { forceRestage?: boolean },
  ): Promise<void> {
    this.unloadEntryRuntime(entry.id)
    const lang = this.getLanguage()
    const prev = this.status.extensions.find((item) => item.id === entry.id)
    const check = await validateMv3ExtensionDirAsync(entry.sourceDir, {
      allowMv2: true,
      language: lang,
    })

    const manifest = check.valid && check.manifest
      ? summarizeManifest(check.manifest)
      : (prev?.manifest ?? buildEmptyManifestSummary(entry.sourceDir))
    const warnings = computeWarnings(manifest)
    const iconDataUrl = readIconDataUrl(entry.sourceDir) ?? prev?.iconDataUrl ?? null

    if (!this.config.masterEnabled || !this.gameSession || !entry.enabled) {
      this.upsertStatusItem({
        id: entry.id,
        sourceDir: entry.sourceDir,
        enabled: entry.enabled,
        loaded: false,
        extensionId: null,
        badgeText: '',
        iconDataUrl,
        manifest,
        warnings,
        error: check.valid ? null : check.error,
        addedAt: entry.addedAt,
        updatedAt: entry.updatedAt,
      })
      return
    }

    if (!check.valid || !check.manifest) {
      this.upsertStatusItem({
        id: entry.id,
        sourceDir: entry.sourceDir,
        enabled: entry.enabled,
        loaded: false,
        extensionId: null,
        badgeText: '',
        iconDataUrl,
        manifest,
        warnings,
        error: check.error ?? this.t('settings.customExtensions.errInvalidDir'),
        addedAt: entry.addedAt,
        updatedAt: entry.updatedAt,
      })
      return
    }

    const stagedDir = this.resolveSafeStagedDir(entry.id)
    if (!stagedDir) {
      this.upsertStatusItem({
        id: entry.id,
        sourceDir: entry.sourceDir,
        enabled: entry.enabled,
        loaded: false,
        extensionId: null,
        badgeText: '',
        iconDataUrl,
        manifest,
        warnings,
        error: this.t('settings.customExtensions.errInvalidDir'),
        addedAt: entry.addedAt,
        updatedAt: entry.updatedAt,
      })
      return
    }

    try {
      const needWorkerCachePurge = entry.shimVersion !== EXTENSION_SHIM_VERSION
      // Chrome fires runtime.onInstalled once per install and once per version change.
      const installedVersion = manifest.version
      const previousVersion = entry.lastInstalledVersion ?? null
      const onInstalledReason =
        previousVersion === null
          ? 'install'
          : previousVersion !== installedVersion
            ? 'update'
            : null
      const { record, usedCopyFallback } = await this.registry.loadExtension({
        slotId: getCustomSlotId(entry.id),
        sourceDir: entry.sourceDir,
        stagedDir,
        initialGameTabId,
        allowMv2: true,
        // Custom extensions get Chrome-like `chrome.scripting` (scripts and styles) through the
        // host executor, permission-gated — never through native main-world injection.
        interceptScriptingApi: true,
        copyResourceDirs: Boolean(entry.preferCopyStaging),
        forceRestage: Boolean(options?.forceRestage),
        wakeupPortName: `__custom_ext_wakeup_${entry.id}__`,
        audioEnabled: true,
        primary: false,
        forceReloadWorkerCache: needWorkerCachePurge,
        compatProfile: GENERIC_EXTENSION_COMPAT_PROFILE,
        onInstalledReason,
        previousVersion,
      })

      if (!this.gameSession || !record) {
        this.upsertStatusItem({
          id: entry.id,
          sourceDir: entry.sourceDir,
          enabled: entry.enabled,
          loaded: false,
          extensionId: null,
          badgeText: '',
          iconDataUrl,
          manifest,
          warnings,
          error: null,
          addedAt: entry.addedAt,
          updatedAt: entry.updatedAt,
        })
        return
      }

      let dirtyConfig = false
      if (usedCopyFallback && !entry.preferCopyStaging) {
        entry.preferCopyStaging = true
        dirtyConfig = true
      }
      if (needWorkerCachePurge) {
        entry.shimVersion = EXTENSION_SHIM_VERSION
        dirtyConfig = true
      }
      if (installedVersion && entry.lastInstalledVersion !== installedVersion) {
        // Recorded only after a successful load, so a failed attempt retries onInstalled later.
        entry.lastInstalledVersion = installedVersion
        dirtyConfig = true
      }
      if (dirtyConfig) {
        this.saveConfig()
      }

      const loadedSummary = summarizeManifest(record.manifest)
      this.upsertStatusItem({
        id: entry.id,
        sourceDir: entry.sourceDir,
        enabled: entry.enabled,
        loaded: true,
        extensionId: record.extensionId,
        badgeText: '',
        iconDataUrl,
        manifest: loadedSummary,
        warnings: computeWarnings(loadedSummary),
        error: null,
        addedAt: entry.addedAt,
        updatedAt: entry.updatedAt,
      })

      if (record.serviceWorker) {
        const slotId = getCustomSlotId(entry.id)
        const timer = setTimeout(() => {
          this.wakeTimers.delete(entry.id)
          if (
            this.config.masterEnabled &&
            entry.enabled &&
            this.gameSession &&
            !this.bridge.hasBackgroundWorkerClient(record.extensionId)
          ) {
            void this.registry.wakeServiceWorker(slotId).catch(() => {})
          }
        }, 400)
        this.wakeTimers.set(entry.id, timer)
      }
    } catch (err) {
      this.upsertStatusItem({
        id: entry.id,
        sourceDir: entry.sourceDir,
        enabled: entry.enabled,
        loaded: false,
        extensionId: null,
        badgeText: '',
        iconDataUrl,
        manifest,
        warnings,
        error: err instanceof Error ? err.message : String(err),
        addedAt: entry.addedAt,
        updatedAt: entry.updatedAt,
      })
    }
  }

  private loadConfig(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedCustomExtensionsConfig>>(
      this.configPath,
      { isValid: isPlainJsonObject },
    )
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      this.config = { masterEnabled: false, extensions: [] }
      return
    }
    if (result.status !== 'ok') return

    try {
      const parsed = result.value
      const nextEntries: PersistedCustomExtensionEntry[] = []
      const seenIds = new Set<string>()
      const seenDirs = new Set<string>()

      if (Array.isArray(parsed.extensions)) {
        for (const raw of parsed.extensions) {
          if (!isPlainJsonObject(raw)) continue
          const id = typeof raw.id === 'string' ? raw.id.trim() : ''
          const sourceDir = typeof raw.sourceDir === 'string' ? raw.sourceDir.trim() : ''
          if (!SAFE_ENTRY_ID_RE.test(id) || !sourceDir || seenIds.has(id)) continue
          const dirKey = normalizePathKey(sourceDir)
          if (seenDirs.has(dirKey)) continue
          seenIds.add(id)
          seenDirs.add(dirKey)
          nextEntries.push({
            id,
            sourceDir: path.resolve(sourceDir),
            enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
            ...(typeof raw.preferCopyStaging === 'boolean'
              ? { preferCopyStaging: raw.preferCopyStaging }
              : {}),
            ...(typeof raw.shimVersion === 'number' && Number.isInteger(raw.shimVersion)
              ? { shimVersion: raw.shimVersion }
              : {}),
            ...(typeof raw.lastInstalledVersion === 'string' && raw.lastInstalledVersion.trim()
              ? { lastInstalledVersion: raw.lastInstalledVersion.trim() }
              : {}),
            addedAt: typeof raw.addedAt === 'number' && Number.isFinite(raw.addedAt) ? raw.addedAt : Date.now(),
            updatedAt:
              typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
                ? raw.updatedAt
                : Date.now(),
          })
        }
      }

      // Fail closed: an enabled config without a recorded risk acknowledgement (hand-edited file,
      // restored backup, or a build that predates this field) must be re-confirmed by the user.
      const acknowledgedAt =
        typeof parsed.riskAcknowledgedAt === 'number' && Number.isFinite(parsed.riskAcknowledgedAt)
          ? parsed.riskAcknowledgedAt
          : null
      const enabled = Boolean(parsed.masterEnabled) && acknowledgedAt !== null
      this.config = {
        masterEnabled: enabled,
        ...(acknowledgedAt !== null ? { riskAcknowledgedAt: acknowledgedAt } : {}),
        extensions: nextEntries,
      }
      // Persist the correction so the on-disk state matches what the user actually sees.
      if (parsed.masterEnabled === true && !enabled) {
        this.saveConfig()
      }
    } catch {
      this.config = { masterEnabled: false, extensions: [] }
    }
  }

  private saveConfig(options?: { force?: boolean }): void {
    try {
      writeJsonAtomicSync(
        this.configPath,
        this.config,
        2,
        options?.force ? { force: true } : undefined,
      )
    } catch {
      // Ignore write error (StorageReadOnlyError when path is quarantined)
    }
  }
}
