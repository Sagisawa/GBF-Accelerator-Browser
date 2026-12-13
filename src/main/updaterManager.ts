import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BaseWindow, clipboard, dialog, shell } from 'electron'
import { translate } from '@shared/i18n'
import { compareSemver, normalizeVersionString } from '@shared/semver'
import {
  APP_REPO_SLUG,
  APP_REPO_URL,
  type AppLanguage,
  type UpdateInstallMode,
  type UpdateReleaseAssetInfo,
  type UpdateStatusState,
} from '@shared/types'
import {
  allocateUniqueFilePath,
  buildWindowsPortableSwapScript,
  classifyReleaseAssets,
  downloadAssetToFile,
  fetchTrustedWithManualRedirects,
  isTrustedGithubDownloadUrl,
  launchWindowsPortableSwapper,
  parseSha256SumsFile,
  pickPreferredAsset,
  stageWindowsPortableZip,
} from './portableUpdater'
import {
  hasWindowsNsisUninstaller,
  isDirectoryWritable,
} from './portableUserData'

export interface AutoUpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  autoRunAppAfterInstall: boolean
  forceDevUpdateConfig: boolean
  setFeedURL(options: string | { provider: 'generic'; url: string }): void
  checkForUpdates(): Promise<unknown>
  downloadUpdate(cancellationToken?: unknown): Promise<unknown>
  createCancellationToken?(): unknown
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: unknown[]) => void): unknown
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown
}

export interface UpdaterManagerOptions {
  currentVersion: string
  isPackaged?: boolean
  platform?: NodeJS.Platform
  arch?: string
  resourcesPath?: string
  execPath?: string
  downloadsPath?: string
  userDataPath?: string
  customFeedUrl?: string | null
  repoSlug?: string
  repoUrl?: string
  getAutoCheckUpdates: () => boolean
  getIgnoredVersion: () => string | null
  setIgnoredVersion: (version: string | null) => void
  getLanguage: () => AppLanguage
  getParentWindow?: () => BaseWindow | null
  onStateChanged?: (state: UpdateStatusState) => void
  onBeforeInstallShutdown?: () => Promise<void>
  onAfterDetachedLaunch?: () => void
  openExternalFn?: (url: string) => Promise<void>
  openPathFn?: (targetPath: string) => Promise<string>
  showItemInFolderFn?: (targetPath: string) => void
  copyTextFn?: (text: string) => void
  showPromptDialogFn?: (options: {
    parentWindow: BaseWindow | null
    version: string
    currentVersion: string
    releaseNotes: string | null
    canAutoInstall: boolean
    installMode: UpdateInstallMode
    language: AppLanguage
  }) => Promise<'update' | 'not-now' | 'skip' | 'handled'>
  fetchFn?: typeof fetch
  updaterAdapter?: AutoUpdaterLike
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
  isDirWritableFn?: (dirPath: string) => boolean
  stagePortableZipFn?: typeof stageWindowsPortableZip
  launchPortableSwapperFn?: typeof launchWindowsPortableSwapper
}

export { compareSemver, normalizeVersionString }

export function normalizeReleaseNotes(raw: unknown): string | null {
  if (!raw) return null
  let text = ''
  if (typeof raw === 'string') {
    text = raw
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => {
        if (!item || typeof item !== 'object') return ''
        const note =
          typeof (item as { note?: unknown }).note === 'string'
            ? (item as { note: string }).note
            : ''
        return note.trim()
      })
      .filter(Boolean)
      .join('\n')
  }
  if (!text) return null
  const plain = text
    .replace(/\r\n?/g, '\n')
    .replace(/<pre(?=\s|>)[^>]*>\s*<code(?=\s|>)[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, '\n$1\n')
    .replace(/<code(?=\s|>)[^>]*>([\s\S]*?)<\/code>/gi, (_, inner: string) => {
      const cleaned = inner.replace(/<[^>]+>/g, '').trim()
      if (!cleaned) return ''
      if (!cleaned.includes('\n') && !cleaned.includes('`')) {
        return `\`${cleaned}\``
      }
      return cleaned
    })
    .replace(/<(strong|b)(?=\s|>)[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag: string, inner: string) => {
      const stripped = inner.replace(/<[^>]+>/g, '')
      const edgeMatch = /^(\s*)([\s\S]*?)(\s*)$/.exec(stripped)
      const lead = edgeMatch?.[1] ?? ''
      const content = (edgeMatch?.[2] ?? '').replace(/\n+/g, ' ')
      const trail = edgeMatch?.[3] ?? ''
      if (!content) return `${lead}${trail}`
      if (!content.includes('**')) {
        return `${lead}**${content}**${trail}`
      }
      return `${lead}${content}${trail}`
    })
    .replace(/<h([1-6])(?=\s|>)[^>]*>([\s\S]*?)<\/h\1>/gi, (_, levelRaw: string, inner: string) => {
      const level = Math.min(3, Math.max(1, Number.parseInt(levelRaw, 10) || 1))
      const headingText = inner
        .replace(/<[^>]+>/g, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
      return headingText ? `\n\n${'#'.repeat(level)} ${headingText}\n\n` : '\n'
    })
    .replace(/\s*(?:<\/p>\s*)?<\/li>\s*<li(?=\s|>)[^>]*>(?:\s*<p(?=\s|>)[^>]*>)?\s*/gi, '\n- ')
    .replace(/<li(?=\s|>)[^>]*>(?:\s*<p(?=\s|>)[^>]*>)?\s*/gi, '\n- ')
    .replace(/\s*(?:<\/p>\s*)?<\/li>/gi, '\n')
    .replace(/<\/?(?:ul|ol)(?=\s|>)[^>]*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&#([0-9]+);/gi, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&amp;/gi, '&')
    .replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!plain) return null
  return plain.length > 4000 ? `${plain.slice(0, 3997)}...` : plain
}

export function detectCanAutoInstall(params: {
  isPackaged: boolean
  platform: NodeJS.Platform
  resourcesPath?: string
  execPath?: string
  customFeedUrl?: string | null
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
}): boolean {
  if (params.customFeedUrl && params.customFeedUrl.trim()) {
    return true
  }
  if (!params.isPackaged) {
    return false
  }
  if (params.platform !== 'win32') {
    // macOS Squirrel.Mac requires valid Apple Developer signing + notarization;
    // fall back to in-app download + manual drag/replace when unsigned.
    return false
  }
  const existsFn = params.fsExistsSync ?? fs.existsSync
  const readdirFn = params.fsReaddirSync ?? fs.readdirSync
  if (!params.resourcesPath || !existsFn(path.join(params.resourcesPath, 'app-update.yml'))) {
    return false
  }
  if (!params.execPath) return false
  return hasWindowsNsisUninstaller(path.dirname(params.execPath), readdirFn)
}

export function detectUpdateInstallMode(params: {
  isPackaged: boolean
  platform: NodeJS.Platform
  resourcesPath?: string
  execPath?: string
  customFeedUrl?: string | null
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
  isDirWritableFn?: (dirPath: string) => boolean
}): UpdateInstallMode {
  if (detectCanAutoInstall(params)) {
    return 'nsis'
  }
  if (!params.isPackaged) {
    return 'none'
  }
  if (params.platform === 'win32') {
    const execDir = params.execPath ? path.dirname(params.execPath) : ''
    const checkWritable = params.isDirWritableFn ?? isDirectoryWritable
    if (execDir && checkWritable(execDir)) {
      return 'portable'
    }
    return 'download-only'
  }
  if (params.platform === 'darwin') {
    return 'download-only'
  }
  return 'none'
}

function loadDefaultAutoUpdater(): AutoUpdaterLike {
  // Lazy-require so unit tests in pure Node don't touch Electron internals unless needed
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('electron-updater') as { autoUpdater: AutoUpdaterLike }
  return mod.autoUpdater
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  return (err as { name?: unknown }).name === 'AbortError'
}

async function defaultPromptDialog(options: {
  parentWindow: BaseWindow | null
  version: string
  currentVersion: string
  releaseNotes: string | null
  canAutoInstall: boolean
  installMode: UpdateInstallMode
  language: AppLanguage
}): Promise<'update' | 'not-now' | 'skip'> {
  const t = (key: string, params?: Record<string, string | number>) =>
    translate(options.language, key, params)
  const canDownload = options.installMode !== 'none'
  const detailLines = [
    canDownload ? t('settings.update.promptDetailInstaller') : t('settings.update.promptDetailPortable'),
  ]
  if (options.releaseNotes) {
    detailLines.push('', t('settings.update.promptNotesPrefix'), options.releaseNotes)
  }

  const primaryLabel = canDownload
    ? t('settings.update.promptUpdateBtn')
    : t('settings.update.promptOpenPageBtn')
  const notNowLabel = t('settings.update.promptNotNowBtn')
  const skipLabel = t('settings.update.promptSkipBtn')

  const dialogOpts: Electron.MessageBoxOptions = {
    type: 'info',
    title: t('settings.update.promptTitle', { version: options.version }),
    message: t('settings.update.promptMessage', {
      nextVersion: options.version,
      currentVersion: options.currentVersion,
    }),
    detail: detailLines.join('\n'),
    buttons: [primaryLabel, notNowLabel, skipLabel],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  }

  const res =
    options.parentWindow && !options.parentWindow.isDestroyed()
      ? await dialog.showMessageBox(options.parentWindow, dialogOpts)
      : await dialog.showMessageBox(dialogOpts)

  if (res.response === 0) return 'update'
  if (res.response === 2) return 'skip'
  return 'not-now'
}

export class UpdaterManager {
  private readonly currentVersion: string
  private readonly isPackaged: boolean
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly execPath: string
  private readonly downloadsPath: string
  private readonly userDataPath: string
  private readonly customFeedUrl: string | null
  private readonly repoSlug: string
  private readonly repoUrl: string
  private readonly canAutoInstall: boolean
  private readonly installMode: UpdateInstallMode
  private readonly getAutoCheckUpdates: () => boolean
  private readonly getIgnoredVersion: () => string | null
  private readonly setIgnoredVersion: (version: string | null) => void
  private readonly getLanguage: () => AppLanguage
  private readonly getParentWindow?: () => BaseWindow | null
  private readonly onStateChanged?: (state: UpdateStatusState) => void
  private readonly onBeforeInstallShutdown?: () => Promise<void>
  private readonly onAfterDetachedLaunch?: () => void
  private readonly openExternalFn: (url: string) => Promise<void>
  private readonly openPathFn: (targetPath: string) => Promise<string>
  private readonly showItemInFolderFn: (targetPath: string) => void
  private readonly copyTextFn: (text: string) => void
  private readonly showPromptDialogFn: NonNullable<UpdaterManagerOptions['showPromptDialogFn']>
  private readonly fetchFn: typeof fetch
  private readonly updaterAdapterFactory: () => AutoUpdaterLike
  private readonly fsExistsSyncFn: (p: string) => boolean
  private readonly stagePortableZipFn: typeof stageWindowsPortableZip
  private readonly launchPortableSwapperFn: typeof launchWindowsPortableSwapper

  private updater: AutoUpdaterLike | null = null
  private listenersBound = false
  private boundHandlers: Array<[string, (...args: unknown[]) => void]> = []
  private startupTimer: NodeJS.Timeout | null = null
  private disposed = false
  private lastCheckManual = false
  private promptInFlight = false
  private installInProgress = false
  private releasePageUrl: string
  private downloadAbortController: AbortController | null = null
  /** Monotonic id of the active download; late events from older runs are ignored. */
  private downloadRun = 0
  private cancelledRun: number | null = null
  private activeDownloadCancel: (() => void) | null = null
  private stagedPortable: {
    targetDir: string
    unpackedDir: string
    stagingDir: string
    exeName: string
  } | null = null
  private state: UpdateStatusState

  constructor(options: UpdaterManagerOptions) {
    this.currentVersion = normalizeVersionString(options.currentVersion) ?? '0.0.0'
    this.isPackaged = options.isPackaged ?? app?.isPackaged ?? false
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.execPath = options.execPath ?? process.execPath ?? ''
    this.downloadsPath = options.downloadsPath ?? os.tmpdir()
    this.userDataPath = options.userDataPath ?? os.tmpdir()
    const rawCustomUrl = options.customFeedUrl ?? process.env.GBF_UPDATE_FEED_URL ?? null
    this.customFeedUrl = rawCustomUrl && rawCustomUrl.trim() ? rawCustomUrl.trim() : null
    this.repoSlug = options.repoSlug ?? APP_REPO_SLUG
    this.repoUrl = options.repoUrl ?? APP_REPO_URL
    this.releasePageUrl = `${this.repoUrl}/releases`

    this.fsExistsSyncFn = options.fsExistsSync ?? fs.existsSync
    this.canAutoInstall = detectCanAutoInstall({
      isPackaged: this.isPackaged,
      platform: this.platform,
      resourcesPath: options.resourcesPath ?? process.resourcesPath,
      execPath: this.execPath,
      customFeedUrl: this.customFeedUrl,
      fsExistsSync: this.fsExistsSyncFn,
      fsReaddirSync: options.fsReaddirSync,
    })
    this.installMode = detectUpdateInstallMode({
      isPackaged: this.isPackaged,
      platform: this.platform,
      resourcesPath: options.resourcesPath ?? process.resourcesPath,
      execPath: this.execPath,
      customFeedUrl: this.customFeedUrl,
      fsExistsSync: this.fsExistsSyncFn,
      fsReaddirSync: options.fsReaddirSync,
      isDirWritableFn: options.isDirWritableFn,
    })

    this.getAutoCheckUpdates = options.getAutoCheckUpdates
    this.getIgnoredVersion = options.getIgnoredVersion
    this.setIgnoredVersion = options.setIgnoredVersion
    this.getLanguage = options.getLanguage
    this.getParentWindow = options.getParentWindow
    this.onStateChanged = options.onStateChanged
    this.onBeforeInstallShutdown = options.onBeforeInstallShutdown
    this.onAfterDetachedLaunch = options.onAfterDetachedLaunch
    this.openExternalFn = options.openExternalFn ?? ((url) => shell.openExternal(url))
    this.openPathFn = options.openPathFn ?? ((targetPath) => shell.openPath(targetPath))
    this.showItemInFolderFn =
      options.showItemInFolderFn ?? ((targetPath) => shell.showItemInFolder(targetPath))
    this.copyTextFn = options.copyTextFn ?? ((text) => clipboard.writeText(text))
    this.showPromptDialogFn = options.showPromptDialogFn ?? defaultPromptDialog
    this.fetchFn = options.fetchFn ?? fetch
    this.updaterAdapterFactory = options.updaterAdapter
      ? () => options.updaterAdapter!
      : loadDefaultAutoUpdater
    this.stagePortableZipFn = options.stagePortableZipFn ?? stageWindowsPortableZip
    this.launchPortableSwapperFn = options.launchPortableSwapperFn ?? launchWindowsPortableSwapper

    this.state = {
      phase: 'idle',
      currentVersion: this.currentVersion,
      availableVersion: null,
      releaseDate: null,
      releaseNotes: null,
      progress: null,
      canAutoInstall: this.canAutoInstall,
      installMode: this.installMode,
      selectedAsset: null,
      availableAssets: [],
      platform: this.platform,
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      isPackaged: this.isPackaged,
      dismissed: false,
      lastCheckedAt: null,
      error: null,
    }

    this.clearStaleIgnoredVersion()
  }

  /**
   * Clears any persisted skipped version that is already reached or surpassed by currentVersion.
   */
  private clearStaleIgnoredVersion(): void {
    const ignored = normalizeVersionString(this.getIgnoredVersion())
    if (!ignored) return
    if (compareSemver(this.currentVersion, ignored) >= 0) {
      try {
        this.setIgnoredVersion(null)
      } catch {
        // Ignore persistence failures when settings storage is read-only
      }
    }
  }

  getState(): UpdateStatusState {
    return {
      ...this.state,
      progress: this.state.progress ? { ...this.state.progress } : null,
      selectedAsset: this.state.selectedAsset ? { ...this.state.selectedAsset } : null,
      availableAssets: this.state.availableAssets.map((a) => ({ ...a })),
    }
  }

  private setState(patch: Partial<UpdateStatusState>): UpdateStatusState {
    this.state = {
      ...this.state,
      ...patch,
    }
    const snapshot = this.getState()
    this.onStateChanged?.(snapshot)
    return snapshot
  }

  private pickSelectedAsset(assets: readonly UpdateReleaseAssetInfo[]): UpdateReleaseAssetInfo | null {
    return pickPreferredAsset(assets, {
      platform: this.platform,
      arch: this.arch,
      installMode: this.installMode,
    })
  }

  /**
   * Resolves the archive SHA-256 from the release asset `digest` or the sibling
   * `SHA256SUMS.txt` asset. Returns null when neither is available or verifiable.
   */
  private async resolveAssetSha256(
    asset: UpdateReleaseAssetInfo,
    parentSignal?: AbortSignal,
  ): Promise<string | null> {
    if (asset.sha256) return asset.sha256
    if (parentSignal?.aborted) return null
    let sumsUrl: string
    try {
      sumsUrl = new URL('SHA256SUMS.txt', asset.url).toString()
    } catch {
      return null
    }
    if (!isTrustedGithubDownloadUrl(sumsUrl, this.customFeedUrl)) return null
    const timeoutSignal = AbortSignal.timeout(10_000)
    const signal =
      parentSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([parentSignal, timeoutSignal])
        : (parentSignal ?? timeoutSignal)
    try {
      const resp = await fetchTrustedWithManualRedirects({
        url: sumsUrl,
        fetchFn: this.fetchFn,
        accept: 'text/plain',
        signal,
        validateFinalUrl: (hopUrl) => isTrustedGithubDownloadUrl(hopUrl, this.customFeedUrl),
      })
      if (!resp.ok) {
        void resp.body?.cancel().catch(() => {})
        return null
      }
      const text = await resp.text()
      if (!text || text.length > 256 * 1024) return null
      return parseSha256SumsFile(text, path.basename(asset.name))
    } catch {
      return null
    }
  }

  private removePortableStaging(stagingDir: string): void {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true })
    } catch {
      // Staging cleanup is best effort; a leftover directory is removed on the next update.
    }
  }

  private ensureAutoUpdater(): AutoUpdaterLike {
    if (!this.updater) {
      this.updater = this.updaterAdapterFactory()
      this.updater.autoDownload = false
      this.updater.autoInstallOnAppQuit = false
      this.updater.autoRunAppAfterInstall = true
      if (this.customFeedUrl) {
        this.updater.forceDevUpdateConfig = true
        this.updater.setFeedURL({ provider: 'generic', url: this.customFeedUrl })
      }
    }
    if (!this.listenersBound) {
      this.bindUpdaterEvents(this.updater)
      this.listenersBound = true
    }
    return this.updater
  }

  /** Whether the currently finishing run was explicitly cancelled by the user. */
  private isCancelledRun(): boolean {
    return this.cancelledRun !== null && this.cancelledRun === this.downloadRun
  }

  private clearCancelledRun(): void {
    this.cancelledRun = null
  }

  private bindUpdaterEvents(updater: AutoUpdaterLike): void {
    const onChecking = () => {
      if (this.disposed) return
      this.setState({
        phase: 'checking',
        error: null,
      })
    }
    const onAvailable = (info: { version?: unknown; releaseDate?: unknown; releaseNotes?: unknown }) => {
      if (this.disposed) return
      const nextVersion = normalizeVersionString(info?.version) ?? String(info?.version ?? '')
      const notes = normalizeReleaseNotes(info?.releaseNotes)
      const releaseDate = typeof info?.releaseDate === 'string' ? info.releaseDate : null
      this.releasePageUrl = nextVersion
        ? `${this.repoUrl}/releases/tag/v${nextVersion}`
        : `${this.repoUrl}/releases`

      void this.handleAvailableVersion({
        version: nextVersion,
        releaseDate,
        releaseNotes: notes,
        assets: [],
        manual: this.lastCheckManual,
      })
      if (!this.customFeedUrl && nextVersion) {
        void this.populateReleaseAssetsBestEffort(nextVersion)
      }
    }
    const onNotAvailable = () => {
      if (this.disposed) return
      this.resetReleaseAssetsState()
      this.setState({
        phase: 'not-available',
        availableVersion: null,
        releaseDate: null,
        releaseNotes: null,
        progress: null,
        selectedAsset: null,
        availableAssets: [],
        downloadedFilePath: null,
        canOpenDownloadedFile: false,
        stageNote: null,
        dismissed: false,
        lastCheckedAt: Date.now(),
        error: null,
      })
    }
    const onProgress = (info: {
      percent?: number
      transferred?: number
      total?: number
      bytesPerSecond?: number
    }) => {
      if (this.disposed || this.isCancelledRun()) return
      this.setState({
        phase: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, Number(info?.percent ?? 0))),
          transferred: Number(info?.transferred ?? 0),
          total: Number(info?.total ?? 0),
          bytesPerSecond: Number(info?.bytesPerSecond ?? 0),
        },
        stageNote: null,
        error: null,
      })
    }
    const onDownloaded = (info: { version?: unknown }) => {
      if (this.disposed || this.isCancelledRun()) return
      const downloadedVer =
        normalizeVersionString(info?.version) ?? this.state.availableVersion ?? this.currentVersion
      this.setState({
        phase: 'downloaded',
        availableVersion: downloadedVer,
        progress: {
          percent: 100,
          transferred: this.state.progress?.total ?? 0,
          total: this.state.progress?.total ?? 0,
          bytesPerSecond: 0,
        },
        downloadedFilePath: null,
        canOpenDownloadedFile: false,
        stageNote: null,
        dismissed: false,
        error: null,
      })
    }
    const onError = (err: unknown) => {
      if (this.disposed || this.isCancelledRun()) return
      const msg = err instanceof Error ? err.message : String(err)
      this.setState({
        phase: 'error',
        stageNote: null,
        lastCheckedAt: Date.now(),
        error: msg,
      })
    }

    const pairs: Array<[string, (...args: unknown[]) => void]> = [
      ['checking-for-update', () => onChecking()],
      [
        'update-available',
        (info: unknown) =>
          onAvailable(
            (info && typeof info === 'object' ? info : {}) as {
              version?: unknown
              releaseDate?: unknown
              releaseNotes?: unknown
            },
          ),
      ],
      ['update-not-available', () => onNotAvailable()],
      [
        'download-progress',
        (info: unknown) =>
          onProgress(
            (info && typeof info === 'object' ? info : {}) as {
              percent?: number
              transferred?: number
              total?: number
              bytesPerSecond?: number
            },
          ),
      ],
      [
        'update-downloaded',
        (info: unknown) =>
          onDownloaded(
            (info && typeof info === 'object' ? info : {}) as {
              version?: unknown
            },
          ),
      ],
      ['error', (err: unknown) => onError(err)],
    ]
    for (const [event, handler] of pairs) {
      updater.on(event, handler)
      this.boundHandlers.push([event, handler])
    }
  }

  private resetReleaseAssetsState(): void {
    this.stagedPortable = null
  }

  private async populateReleaseAssetsBestEffort(version: string): Promise<void> {
    try {
      const resp = await this.fetchFn(
        `https://api.github.com/repos/${this.repoSlug}/releases/tags/v${encodeURIComponent(version)}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'gbf-accelerator-browser-updater',
          },
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (!resp.ok || this.disposed) return
      const data = (await resp.json()) as { assets?: unknown }
      const assets = classifyReleaseAssets(data.assets, this.customFeedUrl)
      if (this.disposed || assets.length === 0) return
      if (this.state.availableVersion !== version) return
      this.setState({
        availableAssets: assets,
        selectedAsset: this.pickSelectedAsset(assets),
      })
    } catch {
      // Best-effort metadata enrichment for NSIS direct link drawer
    }
  }

  private async handleAvailableVersion(params: {
    version: string
    releaseDate: string | null
    releaseNotes: string | null
    assets: UpdateReleaseAssetInfo[]
    manual: boolean
  }): Promise<void> {
    const ignored = normalizeVersionString(this.getIgnoredVersion())
    const shouldSuppressPrompt = !params.manual && Boolean(ignored && ignored === params.version)
    const selectedAsset = this.pickSelectedAsset(params.assets)
    this.resetReleaseAssetsState()

    this.setState({
      phase: 'available',
      availableVersion: params.version,
      releaseDate: params.releaseDate,
      releaseNotes: params.releaseNotes,
      progress: null,
      selectedAsset,
      availableAssets: [...params.assets],
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      dismissed: shouldSuppressPrompt,
      lastCheckedAt: Date.now(),
      error: null,
    })

    if (shouldSuppressPrompt) {
      return
    }
    await this.promptUserForAvailableUpdate()
  }

  private async promptUserForAvailableUpdate(): Promise<void> {
    if (this.disposed || this.promptInFlight || this.state.phase !== 'available') return
    const version = this.state.availableVersion
    if (!version) return

    this.promptInFlight = true
    try {
      const choice = await this.showPromptDialogFn({
        parentWindow: this.getParentWindow?.() ?? null,
        version,
        currentVersion: this.currentVersion,
        releaseNotes: this.state.releaseNotes,
        canAutoInstall: this.canAutoInstall,
        installMode: this.installMode,
        language: this.getLanguage(),
      })
      if (this.disposed) return
      if (choice === 'handled') {
        return
      }
      if (choice === 'update') {
        if (this.canAutoInstall || this.state.selectedAsset) {
          await this.downloadUpdate()
        } else {
          await this.openDownloadPage()
        }
      } else if (choice === 'skip') {
        this.skipVersion(version)
      } else {
        this.dismissUpdate()
      }
    } finally {
      this.promptInFlight = false
    }
  }

  scheduleStartupCheck(delayMs = 5000): void {
    if (this.disposed || this.startupTimer) return
    if (!this.getAutoCheckUpdates()) return
    if (!this.isPackaged && !this.customFeedUrl) return

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null
      if (this.disposed || !this.getAutoCheckUpdates()) return
      void this.checkForUpdates({ manual: false })
    }, delayMs)
    this.startupTimer.unref?.()
  }

  async checkForUpdates(options?: { manual?: boolean }): Promise<UpdateStatusState> {
    if (this.disposed) return this.getState()
    this.clearStaleIgnoredVersion()
    const manual = options?.manual !== false
    if (
      this.state.phase === 'checking' ||
      this.state.phase === 'downloading' ||
      this.state.phase === 'downloaded'
    ) {
      return this.getState()
    }

    this.lastCheckManual = manual

    if (this.canAutoInstall) {
      const updater = this.ensureAutoUpdater()
      this.setState({
        phase: 'checking',
        error: null,
      })
      try {
        await updater.checkForUpdates()
      } catch (err) {
        if (this.getState().phase === 'checking') {
          this.setState({
            phase: 'error',
            lastCheckedAt: Date.now(),
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
      return this.getState()
    }

    return this.checkGithubReleaseFallback(manual)
  }

  private isAllowedGithubReleaseUrl(candidateUrl: string): boolean {
    try {
      const parsedUrl = new URL(candidateUrl)
      return (
        parsedUrl.protocol === 'https:' &&
        (parsedUrl.hostname.toLowerCase() === 'github.com' ||
          candidateUrl.startsWith(`${this.repoUrl}/`))
      )
    } catch {
      return false
    }
  }

  private extractReleaseTagFromUrl(rawUrl: string): string | null {
    const trimmed = rawUrl.trim()
    if (!trimmed || !this.isAllowedGithubReleaseUrl(trimmed)) {
      return null
    }
    let parsedUrl: URL
    let repoParsed: URL
    try {
      parsedUrl = new URL(trimmed)
      repoParsed = new URL(this.repoUrl)
    } catch {
      return null
    }
    if (parsedUrl.origin.toLowerCase() !== repoParsed.origin.toLowerCase()) {
      return null
    }
    const repoBasePath = repoParsed.pathname.replace(/\/+$/, '').toLowerCase()
    const tagPrefix = `${repoBasePath}/releases/tag/`
    if (!parsedUrl.pathname.toLowerCase().startsWith(tagPrefix)) {
      return null
    }
    const segmentMatch = /^([^/?#]+)/.exec(parsedUrl.pathname.slice(tagPrefix.length))
    if (!segmentMatch?.[1]) return null
    try {
      const decoded = decodeURIComponent(segmentMatch[1])
      return normalizeVersionString(decoded) ? decoded : null
    } catch {
      return normalizeVersionString(segmentMatch[1]) ? segmentMatch[1] : null
    }
  }

  private formatGithubHttpError(resp: Response): string {
    const remaining = resp.headers.get('x-ratelimit-remaining')?.trim()
    const retryAfterRaw = resp.headers.get('retry-after')?.trim() ?? ''
    const isRateLimited =
      resp.status === 429 || (resp.status === 403 && (remaining === '0' || Boolean(retryAfterRaw)))
    if (!isRateLimited) {
      return `HTTP ${resp.status}`
    }

    let resetDate: Date | null = null
    const resetHeader = resp.headers.get('x-ratelimit-reset')?.trim() ?? ''
    if (/^\d+$/.test(resetHeader)) {
      const epochSec = Number(resetHeader)
      if (Number.isSafeInteger(epochSec) && epochSec > 0) {
        const candidate = new Date(epochSec * 1000)
        if (Number.isFinite(candidate.getTime())) {
          resetDate = candidate
        }
      }
    }
    if (!resetDate && /^\d+$/.test(retryAfterRaw)) {
      const delaySec = Number(retryAfterRaw)
      if (Number.isSafeInteger(delaySec) && delaySec > 0) {
        const candidate = new Date(Date.now() + delaySec * 1000)
        if (Number.isFinite(candidate.getTime())) {
          resetDate = candidate
        }
      }
    }

    if (resetDate) {
      const resetAt = resetDate.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      return translate(this.getLanguage(), 'settings.update.rateLimitErrorWithReset', {
        status: resp.status,
        resetAt,
      })
    }
    return translate(this.getLanguage(), 'settings.update.rateLimitError', {
      status: resp.status,
    })
  }

  private async fetchLatestReleaseFromWebFallback(): Promise<{
    tag_name?: unknown
    published_at?: unknown
    body?: unknown
    html_url?: unknown
    assets?: unknown
  } | null> {
    if (this.disposed) return null
    try {
      const webResp = await this.fetchFn(`${this.repoUrl}/releases/latest`, {
        cache: 'no-cache',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'gbf-accelerator-browser-updater',
        },
        signal: AbortSignal.timeout(15_000),
      })
      if (this.disposed || !webResp.ok) {
        return null
      }

      try {
        const parsed = (await webResp.json()) as {
          tag_name?: unknown
          published_at?: unknown
          body?: unknown
          html_url?: unknown
        }
        if (this.disposed) return null
        if (parsed && typeof parsed === 'object' && normalizeVersionString(parsed.tag_name)) {
          return {
            tag_name: parsed.tag_name,
            published_at: parsed.published_at,
            body: parsed.body,
            html_url: parsed.html_url,
            assets: [],
          }
        }
      } catch {
        // Intermediary proxy may strip Accept header and return HTML; fall back to final URL tag.
      }

      const tagFromUrl = webResp.url ? this.extractReleaseTagFromUrl(webResp.url) : null
      if (!tagFromUrl) {
        return null
      }
      return {
        tag_name: tagFromUrl,
        html_url: webResp.url,
        assets: [],
      }
    } catch {
      return null
    }
  }

  private async checkGithubReleaseFallback(manual: boolean): Promise<UpdateStatusState> {
    this.setState({
      phase: 'checking',
      error: null,
    })

    try {
      const resp = await this.fetchFn(
        `https://api.github.com/repos/${this.repoSlug}/releases/latest`,
        {
          cache: 'no-cache',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'gbf-accelerator-browser-updater',
          },
          signal: AbortSignal.timeout(15_000),
        },
      )
      if (this.disposed) return this.getState()
      let data: {
        tag_name?: unknown
        published_at?: unknown
        body?: unknown
        html_url?: unknown
        assets?: unknown
      }
      if (resp.ok) {
        data = (await resp.json()) as typeof data
        if (this.disposed) return this.getState()
      } else if (resp.status === 403 || resp.status === 429) {
        void resp.body?.cancel().catch(() => {})
        const webData = await this.fetchLatestReleaseFromWebFallback()
        if (this.disposed) return this.getState()
        if (!webData) {
          throw new Error(this.formatGithubHttpError(resp))
        }
        data = webData
      } else {
        throw new Error(`HTTP ${resp.status}`)
      }
      const latestVersion = normalizeVersionString(data.tag_name)
      if (!latestVersion) {
        throw new Error('Release tag_name missing')
      }
      const fallbackPageUrl = `${this.repoUrl}/releases/tag/v${latestVersion}`
      if (typeof data.html_url === 'string' && data.html_url.trim()) {
        const candidateUrl = data.html_url.trim()
        this.releasePageUrl = this.isAllowedGithubReleaseUrl(candidateUrl)
          ? new URL(candidateUrl).toString()
          : fallbackPageUrl
      } else {
        this.releasePageUrl = fallbackPageUrl
      }

      if (compareSemver(latestVersion, this.currentVersion) > 0) {
        const assets = classifyReleaseAssets(data.assets, this.customFeedUrl)
        await this.handleAvailableVersion({
          version: latestVersion,
          releaseDate: typeof data.published_at === 'string' ? data.published_at : null,
          releaseNotes: normalizeReleaseNotes(data.body),
          assets,
          manual,
        })
      } else {
        this.resetReleaseAssetsState()
        this.setState({
          phase: 'not-available',
          availableVersion: null,
          releaseDate: null,
          releaseNotes: null,
          progress: null,
          selectedAsset: null,
          availableAssets: [],
          downloadedFilePath: null,
          canOpenDownloadedFile: false,
          stageNote: null,
          dismissed: false,
          lastCheckedAt: Date.now(),
          error: null,
        })
      }
    } catch (err) {
      if (this.disposed) return this.getState()
      this.setState({
        phase: 'error',
        stageNote: null,
        lastCheckedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      })
    }

    return this.getState()
  }

  async downloadUpdate(): Promise<UpdateStatusState> {
    if (this.disposed) return this.getState()
    if (this.state.phase === 'downloading' || this.state.phase === 'downloaded') {
      return this.getState()
    }
    if (!this.state.availableVersion) {
      return this.getState()
    }

    if (this.canAutoInstall) {
      const updater = this.ensureAutoUpdater()
      this.setState({
        phase: 'downloading',
        dismissed: false,
        stageNote: null,
        progress: this.state.progress ?? {
          percent: 0,
          transferred: 0,
          total: 0,
          bytesPerSecond: 0,
        },
        error: null,
      })

      this.downloadRun += 1
      this.clearCancelledRun()
      const token = updater.createCancellationToken?.()
      let cancelledLocally = false
      this.activeDownloadCancel = () => {
        cancelledLocally = true
        // electron-updater's CancellationToken exposes `cancel()`; anything else is ignored.
        const maybeCancel = token as { cancel?: () => void } | undefined
        try {
          maybeCancel?.cancel?.()
        } catch {
          // Ignore cancellation errors from the adapter
        }
      }
      try {
        await updater.downloadUpdate(token)
      } catch (err) {
        if (!cancelledLocally && !this.isCancelledRun()) {
          this.setState({
            phase: 'error',
            stageNote: null,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      } finally {
        if (this.activeDownloadCancel) this.activeDownloadCancel = null
      }
      return this.getState()
    }

    const asset = this.state.selectedAsset
    if (!asset) {
      await this.openDownloadPage()
      return this.getState()
    }

    if (!isTrustedGithubDownloadUrl(asset.url, this.customFeedUrl)) {
      return this.setState({
        phase: 'error',
        stageNote: null,
        error: 'Untrusted release asset download URL',
      })
    }

    const isPortableSelfUpdate = this.installMode === 'portable'
    const stagingDir = path.join(this.userDataPath || os.tmpdir(), '_update_staging')
    const destPath = isPortableSelfUpdate
      ? path.join(stagingDir, path.basename(asset.name))
      : allocateUniqueFilePath(
          this.downloadsPath || os.tmpdir(),
          path.basename(asset.name),
          this.fsExistsSyncFn,
        )

    // Advance the run generation and move to `downloading` before any async work (including
    // SHA256SUMS.txt resolution) so duplicate clicks cannot re-enter and a prior cancel never
    // masks a real error on a retry.
    this.downloadRun += 1
    this.clearCancelledRun()
    const controller = new AbortController()
    this.downloadAbortController = controller
    this.resetReleaseAssetsState()

    this.setState({
      phase: 'downloading',
      dismissed: false,
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      progress: {
        percent: 0,
        transferred: 0,
        total: asset.size,
        bytesPerSecond: 0,
      },
      error: null,
    })

    try {
      // A portable self-update replaces the installed binaries in place, so it must always be
      // digest-verified. A plain download-only archive may fall back to the release metadata.
      const expectedSha256 = isPortableSelfUpdate
        ? await this.resolveAssetSha256(asset, controller.signal)
        : asset.sha256
      if (
        this.disposed ||
        this.downloadAbortController !== controller ||
        controller.signal.aborted
      ) {
        return this.getState()
      }
      if (isPortableSelfUpdate && !expectedSha256) {
        return this.setState({
          phase: 'error',
          progress: null,
          stageNote: null,
          error: 'Update integrity metadata (SHA-256) is unavailable; refusing to install',
        })
      }

      const downloaded = await downloadAssetToFile({
        url: asset.url,
        destPath,
        expectedSize: asset.size,
        expectedSha256,
        fetchFn: this.fetchFn,
        signal: controller.signal,
        validateFinalUrl: (finalUrl) => isTrustedGithubDownloadUrl(finalUrl, this.customFeedUrl),
        onProgress: (progress) => {
          if (this.disposed || this.downloadAbortController !== controller) return
          this.setState({
            phase: 'downloading',
            progress,
            error: null,
          })
        },
      })

      if (this.disposed || this.downloadAbortController !== controller) {
        return this.getState()
      }

      if (isPortableSelfUpdate) {
        this.setState({
          phase: 'downloading',
          stageNote: 'extracting',
          progress: {
            percent: 100,
            transferred: downloaded.size,
            total: downloaded.size,
            bytesPerSecond: 0,
          },
          error: null,
        })

        const expectedExeName =
          path.basename(this.execPath) || 'GBF Accelerator Browser.exe'
        const staged = await this.stagePortableZipFn({
          zipPath: downloaded.filePath,
          stagingDir,
          expectedExeName,
          signal: controller.signal,
        })
        if (this.disposed || this.downloadAbortController !== controller) {
          return this.getState()
        }
        this.stagedPortable = {
          targetDir: path.dirname(this.execPath),
          unpackedDir: staged.unpackedRootDir,
          stagingDir,
          exeName: staged.exeName,
        }
      }

      this.setState({
        phase: 'downloaded',
        progress: {
          percent: 100,
          transferred: downloaded.size,
          total: downloaded.size,
          bytesPerSecond: 0,
        },
        downloadedFilePath: downloaded.filePath,
        canOpenDownloadedFile: this.installMode === 'download-only',
        stageNote: null,
        dismissed: false,
        error: null,
      })
    } catch (err) {
      if (isPortableSelfUpdate) {
        this.stagedPortable = null
        this.removePortableStaging(stagingDir)
      }
      if (this.disposed || this.downloadAbortController !== controller) return this.getState()
      if (isAbortError(err) || controller.signal.aborted || this.isCancelledRun()) {
        this.setState({
          phase: 'available',
          progress: null,
          stageNote: null,
          error: null,
        })
      } else {
        this.setState({
          phase: 'error',
          stageNote: null,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      if (this.downloadAbortController === controller) {
        this.downloadAbortController = null
      }
    }

    return this.getState()
  }

  cancelDownload(): UpdateStatusState {
    if (this.disposed || this.state.phase !== 'downloading') {
      return this.getState()
    }
    // Invalidate the current run so late `download-progress` / `update-downloaded` events from
    // electron-updater cannot resurrect a cancelled download.
    this.cancelledRun = this.downloadRun
    const activeCancel = this.activeDownloadCancel
    this.activeDownloadCancel = null
    try {
      activeCancel?.()
    } catch {
      // Cancellation is best effort; the generation guard above is authoritative.
    }
    if (this.downloadAbortController) {
      this.downloadAbortController.abort()
      this.downloadAbortController = null
    }
    if (this.installMode === 'portable') {
      this.stagedPortable = null
      this.removePortableStaging(path.join(this.userDataPath || os.tmpdir(), '_update_staging'))
    }
    return this.setState({
      phase: 'available',
      progress: null,
      stageNote: null,
      error: null,
    })
  }

  async installUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.disposed) return { ok: false, error: 'Updater disposed' }
    if (this.installInProgress) return { ok: false, error: 'Install already in progress' }
    if (this.state.phase !== 'downloaded') {
      return { ok: false, error: 'Update has not finished downloading' }
    }

    if (this.installMode === 'download-only') {
      return this.openDownloadedFile()
    }

    if (this.installMode === 'portable') {
      const staged = this.stagedPortable
      if (!staged) {
        return { ok: false, error: 'Portable staging directory unavailable' }
      }
      this.installInProgress = true
      let tornDown = false
      try {
        // Validate every swapper input while the app is still alive: a bad path must not
        // surface only after windows have been torn down.
        buildWindowsPortableSwapScript({
          pid: process.pid,
          targetDir: staged.targetDir,
          unpackedDir: staged.unpackedDir,
          stagingDir: staged.stagingDir,
          exeName: staged.exeName,
        })
        await this.onBeforeInstallShutdown?.()
        tornDown = true
        this.launchPortableSwapperFn({
          pid: process.pid,
          targetDir: staged.targetDir,
          unpackedDir: staged.unpackedDir,
          stagingDir: staged.stagingDir,
          exeName: staged.exeName,
        })
        this.onAfterDetachedLaunch?.()
        return { ok: true }
      } catch (err) {
        this.installInProgress = false
        const msg = err instanceof Error ? err.message : String(err)
        this.setState({ phase: 'error', error: msg })
        if (tornDown) this.showPostShutdownError(msg)
        return { ok: false, error: msg }
      }
    }

    if (!this.canAutoInstall) {
      return this.openDownloadPage()
    }

    this.installInProgress = true
    let tornDown = false
    try {
      await this.onBeforeInstallShutdown?.()
      tornDown = true
      const updater = this.ensureAutoUpdater()
      updater.quitAndInstall(false, true)
      return { ok: true }
    } catch (err) {
      this.installInProgress = false
      const msg = err instanceof Error ? err.message : String(err)
      this.setState({
        phase: 'error',
        error: msg,
      })
      // Windows are gone at this point, so a dialog is the only way to surface the failure.
      if (tornDown) this.showPostShutdownError(msg)
      return { ok: false, error: msg }
    }
  }

  private showPostShutdownError(message: string): void {
    try {
      dialog.showErrorBox('GBF Accelerator Browser', message)
    } catch {
      // Dialog availability differs in headless/unit environments.
    }
  }

  async openDownloadedFile(): Promise<{ ok: boolean; error?: string }> {
    const target = this.state.downloadedFilePath
    if (!target || !this.fsExistsSyncFn(target)) {
      return { ok: false, error: 'Downloaded file not found' }
    }
    try {
      const errMsg = await this.openPathFn(target)
      if (errMsg) {
        return { ok: false, error: errMsg }
      }
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  revealDownloadedFile(): { ok: boolean; error?: string } {
    const target = this.state.downloadedFilePath
    if (!target || !this.fsExistsSyncFn(target)) {
      return { ok: false, error: 'Downloaded file not found' }
    }
    try {
      this.showItemInFolderFn(target)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  getAssetDownloadUrl(rawAssetUrl?: string): { ok: boolean; url?: string; error?: string } {
    const candidate = rawAssetUrl?.trim() || this.state.selectedAsset?.url || ''
    if (!candidate) {
      return { ok: true, url: this.releasePageUrl }
    }
    if (!isTrustedGithubDownloadUrl(candidate, this.customFeedUrl)) {
      return { ok: false, error: 'Untrusted release asset download URL' }
    }
    return { ok: true, url: candidate }
  }

  copyAssetDownloadUrl(rawAssetUrl?: string): { ok: boolean; url?: string; error?: string } {
    const resolved = this.getAssetDownloadUrl(rawAssetUrl)
    if (!resolved.ok || !resolved.url) {
      return resolved
    }
    try {
      this.copyTextFn(resolved.url)
      return { ok: true, url: resolved.url }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async openAssetDownloadUrl(rawAssetUrl?: string): Promise<{ ok: boolean; error?: string }> {
    const resolved = this.getAssetDownloadUrl(rawAssetUrl)
    if (!resolved.ok || !resolved.url) {
      return { ok: false, error: resolved.error }
    }
    try {
      await this.openExternalFn(resolved.url)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  dismissUpdate(): UpdateStatusState {
    return this.setState({
      dismissed: true,
    })
  }

  skipVersion(version?: string | null): UpdateStatusState {
    const target = normalizeVersionString(version ?? this.state.availableVersion)
    if (target && compareSemver(target, this.currentVersion) > 0) {
      this.setIgnoredVersion(target)
    } else {
      this.clearStaleIgnoredVersion()
    }
    return this.setState({
      dismissed: true,
    })
  }

  async openDownloadPage(): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.openExternalFn(this.releasePageUrl)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.downloadAbortController) {
      this.downloadAbortController.abort()
      this.downloadAbortController = null
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
    if (this.updater?.removeListener) {
      for (const [event, handler] of this.boundHandlers) {
        this.updater.removeListener(event, handler)
      }
    }
    this.boundHandlers = []
    this.activeDownloadCancel = null
    this.stagedPortable = null
    this.removePortableStaging(path.join(this.userDataPath || os.tmpdir(), '_update_staging'))
  }
}
