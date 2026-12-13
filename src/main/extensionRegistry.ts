import { BrowserWindow, type Extension, type Session } from 'electron'
import {
  GENERIC_EXTENSION_COMPAT_PROFILE,
  type ExtensionCompatProfile,
} from './extensionCompatProfile'
import type { ExtensionHostBridge } from './extensionHostBridge'
import { attachLoadFailure } from './extensionLoadDiagnostics'
import {
  stageMv3Extension,
  type Mv3ManifestMetadata,
} from './extensionStaging'

export interface RegisteredExtensionRecord {
  slotId: string
  extensionId: string
  sourceDir: string
  stagedDir: string
  name: string
  version: string
  extUrl: string
  sidePanelPath: string | null
  sidePanelUrl: string | null
  actionPopupPath: string | null
  optionsPath: string | null
  serviceWorker: string | null
  manifest: Mv3ManifestMetadata
  audioEnabled: boolean
  compatProfile: ExtensionCompatProfile
  usedLinks: boolean
  extension: Extension
}

export interface LoadRegistryExtensionOptions {
  slotId: string
  sourceDir: string
  stagedDir: string
  initialGameTabId: number
  copyResourceDirs?: boolean
  requireBackgroundJs?: boolean
  allowMv2?: boolean
  interceptScriptingApi?: boolean
  forceRestage?: boolean
  wakeupPortName?: string
  audioEnabled?: boolean
  primary?: boolean
  forceReloadWorkerCache?: boolean
  compatProfile?:
    | ExtensionCompatProfile
    | ((meta: { name: string; url: string; dir: string }) => ExtensionCompatProfile)
  /** Replayed through `chrome.runtime.onInstalled`, which Electron never fires natively. */
  onInstalledReason?: 'install' | 'update' | null
  previousVersion?: string | null
}

export interface LoadRegistryExtensionResult {
  record: RegisteredExtensionRecord | null
  usedCopyFallback: boolean
}

/**
 * Generic MV3 multi-extension registry managing staging, Chromium session loading,
 * Service Worker wakeups, and per-extension bridge registration without extension-specific coupling.
 */
export class ExtensionRegistry {
  private readonly bridge: ExtensionHostBridge
  private gameSession: Session | null = null
  private readonly records = new Map<string, RegisteredExtensionRecord>()
  private readonly wakePromises = new Map<string, Promise<void>>()

  constructor(options: { bridge: ExtensionHostBridge; gameSession?: Session | null }) {
    this.bridge = options.bridge
    this.gameSession = options.gameSession ?? null
  }

  setSession(session: Session | null): void {
    this.gameSession = session
  }

  getSession(): Session | null {
    return this.gameSession
  }

  getExtension(slotOrExtId: string): RegisteredExtensionRecord | null {
    const bySlot = this.records.get(slotOrExtId)
    if (bySlot) return bySlot
    for (const rec of this.records.values()) {
      if (rec.extensionId === slotOrExtId) return rec
    }
    return null
  }

  listExtensions(): RegisteredExtensionRecord[] {
    return Array.from(this.records.values())
  }

  /**
   * Single generic entry point for Chromium loads. Failure-path only: annotates
   * the rejected error with a structured attribution so any host (Tarou or a
   * custom extension) can describe the failure without re-parsing messages.
   */
  private async loadChromiumExtension(stagedDir: string, sourceDir: string): Promise<Extension> {
    const session = this.gameSession
    if (!session) {
      throw new Error('Extension session is not available')
    }
    try {
      return await session.extensions.loadExtension(stagedDir, { allowFileAccess: false })
    } catch (err) {
      throw attachLoadFailure(err, sourceDir)
    }
  }

  async loadExtension(options: LoadRegistryExtensionOptions): Promise<LoadRegistryExtensionResult> {
    if (!this.gameSession) {
      return { record: null, usedCopyFallback: false }
    }

    // The bridge token is issued before staging so the staged `bridge-config.json` and the
    // bridge's per-extension registration agree: this token authenticates only this extension.
    const bridgeToken = this.bridge.issueBridgeToken()
    const preferCopy = Boolean(options.copyResourceDirs)
    let usedCopyFallback = false
    let staged = stageMv3Extension({
      sourceDir: options.sourceDir,
      stagedDir: options.stagedDir,
      bridgePort: this.bridge.getPort(),
      bridgeToken,
      initialGameTabId: options.initialGameTabId,
      requireBackgroundJs: options.requireBackgroundJs,
      allowMv2: options.allowMv2,
      interceptScriptingApi: options.interceptScriptingApi,
      copyResourceDirs: preferCopy,
      forceRestage: options.forceRestage,
      wakeupPortName: options.wakeupPortName,
    })

    if (!this.gameSession) {
      return { record: null, usedCopyFallback: false }
    }

    let ext: Extension
    try {
      ext = await this.loadChromiumExtension(staged.stagedDir, options.sourceDir)
    } catch (firstErr) {
      // Retry without junctions/symlinks when Chromium fails to resolve linked resource dirs
      if (!this.gameSession || !staged.usedLinks || preferCopy) {
        throw firstErr
      }
      staged = stageMv3Extension({
        sourceDir: options.sourceDir,
        stagedDir: options.stagedDir,
        bridgePort: this.bridge.getPort(),
        bridgeToken,
        initialGameTabId: options.initialGameTabId,
        requireBackgroundJs: options.requireBackgroundJs,
        allowMv2: options.allowMv2,
        interceptScriptingApi: options.interceptScriptingApi,
        copyResourceDirs: true,
        forceRestage: true,
        wakeupPortName: options.wakeupPortName,
      })
      if (!this.gameSession) {
        return { record: null, usedCopyFallback: false }
      }
      ext = await this.loadChromiumExtension(staged.stagedDir, options.sourceDir)
      usedCopyFallback = true
    }

    if (!this.gameSession) {
      return { record: null, usedCopyFallback }
    }

    if (options.forceReloadWorkerCache) {
      try {
        this.gameSession.extensions.removeExtension(ext.id)
      } catch {
        // Ignore removal error during one-time shim migration
      }
      ext = await this.loadChromiumExtension(staged.stagedDir, options.sourceDir)
      if (!this.gameSession) {
        return { record: null, usedCopyFallback }
      }
    }

    const extName = staged.name || ext.name
    const compatProfile =
      typeof options.compatProfile === 'function'
        ? options.compatProfile({ name: extName, url: ext.url, dir: options.sourceDir })
        : (options.compatProfile ?? GENERIC_EXTENSION_COMPAT_PROFILE)

    const sidePanelPath = staged.manifest.sidePanelPath ?? compatProfile.fallbackSidePanelPath
    const sidePanelUrl = sidePanelPath ? `${ext.url}${sidePanelPath}` : null
    const audioEnabled = options.audioEnabled ?? true

    const record: RegisteredExtensionRecord = {
      slotId: options.slotId,
      extensionId: ext.id,
      sourceDir: options.sourceDir,
      stagedDir: staged.stagedDir,
      name: extName,
      version: ext.version || staged.version,
      extUrl: ext.url,
      sidePanelPath,
      sidePanelUrl,
      actionPopupPath: staged.manifest.actionPopupPath,
      optionsPath: staged.manifest.optionsPath,
      serviceWorker: staged.manifest.serviceWorker,
      manifest: staged.manifest,
      audioEnabled,
      compatProfile,
      usedLinks: Boolean(staged.usedLinks),
      extension: ext,
    }

    this.records.set(options.slotId, record)
    this.bridge.registerExtension(
      {
        extensionId: ext.id,
        extBaseUrl: ext.url,
        extensionDir: staged.stagedDir,
        extensionSourceDir: options.sourceDir,
        extensionName: extName,
        actionPopupPath: staged.manifest.actionPopupPath,
        sidePanelPath,
        optionsPath: staged.manifest.optionsPath,
        compatProfile,
        audioEnabled,
        permissions: staged.manifest.permissions,
        hostPermissions: staged.manifest.hostPermissions,
        bridgeToken,
        onInstalledReason: options.onInstalledReason ?? null,
        previousVersion: options.previousVersion ?? null,
        wakeWorker: staged.manifest.serviceWorker
          ? () => this.wakeServiceWorker(options.slotId)
          : null,
      },
      { primary: options.primary },
    )

    return { record, usedCopyFallback }
  }

  unloadExtension(slotOrExtId: string): boolean {
    const rec = this.getExtension(slotOrExtId)
    if (!rec) return false
    this.records.delete(rec.slotId)
    if (this.gameSession) {
      try {
        this.gameSession.extensions.removeExtension(rec.extensionId)
      } catch {
        // Ignore removal error
      }
    }
    this.bridge.unregisterExtension(rec.extensionId)
    return true
  }

  unloadAll(): void {
    for (const rec of Array.from(this.records.values())) {
      this.unloadExtension(rec.slotId)
    }
    this.wakePromises.clear()
  }

  setAudioEnabled(slotOrExtId: string, enabled: boolean): void {
    const rec = this.getExtension(slotOrExtId)
    if (!rec) return
    rec.audioEnabled = Boolean(enabled)
    this.bridge.setExtensionAudioEnabled(rec.extensionId, rec.audioEnabled)
  }

  async wakeServiceWorker(slotOrExtId: string): Promise<void> {
    const rec = this.getExtension(slotOrExtId)
    if (!this.gameSession || !rec || !rec.serviceWorker) return
    if (this.bridge.hasBackgroundWorkerClient(rec.extensionId)) return
    const existing = this.wakePromises.get(rec.extensionId)
    if (existing) return existing

    const session = this.gameSession
    const wakeupUrl = `${rec.extUrl}host-wakeup.html`
    const extId = rec.extensionId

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
        await this.bridge.waitForBackgroundWorkerClient(1500, extId)
      } finally {
        if (!wakeWin.isDestroyed()) {
          wakeWin.destroy()
        }
      }
    })().finally(() => {
      if (this.wakePromises.get(extId) === p) {
        this.wakePromises.delete(extId)
      }
    })

    this.wakePromises.set(extId, p)
    return p
  }
}
