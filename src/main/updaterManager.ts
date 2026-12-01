import fs from 'node:fs'
import path from 'node:path'
import { app, BaseWindow, dialog, shell } from 'electron'
import { translate } from '@shared/i18n'
import {
  APP_REPO_SLUG,
  APP_REPO_URL,
  type AppLanguage,
  type UpdateStatusState,
} from '@shared/types'
import { hasWindowsNsisUninstaller } from './portableUserData'

export interface AutoUpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  autoRunAppAfterInstall: boolean
  forceDevUpdateConfig: boolean
  setFeedURL(options: string | { provider: 'generic'; url: string }): void
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: unknown[]) => void): unknown
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown
}

export interface UpdaterManagerOptions {
  currentVersion: string
  isPackaged?: boolean
  platform?: NodeJS.Platform
  resourcesPath?: string
  execPath?: string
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
  openExternalFn?: (url: string) => Promise<void>
  showPromptDialogFn?: (options: {
    parentWindow: BaseWindow | null
    version: string
    currentVersion: string
    releaseNotes: string | null
    canAutoInstall: boolean
    language: AppLanguage
  }) => Promise<'update' | 'not-now' | 'skip' | 'handled'>
  fetchFn?: typeof fetch
  updaterAdapter?: AutoUpdaterLike
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
}

export function normalizeVersionString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/^v/i, '')
  return cleaned || null
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const parse = (raw: string) => {
    const cleaned = raw.trim().replace(/^v/i, '')
    const [core, pre = ''] = cleaned.split('-', 2)
    const parts = core.split('.').map((part) => {
      const num = Number.parseInt(part, 10)
      return Number.isFinite(num) && num >= 0 ? num : 0
    })
    return {
      major: parts[0] ?? 0,
      minor: parts[1] ?? 0,
      patch: parts[2] ?? 0,
      pre,
    }
  }

  const a = parse(aRaw)
  const b = parse(bRaw)

  if (a.major !== b.major) return a.major > b.major ? 1 : -1
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1

  if (!a.pre && b.pre) return 1
  if (a.pre && !b.pre) return -1
  if (a.pre !== b.pre) return a.pre > b.pre ? 1 : -1
  return 0
}

export function normalizeReleaseNotes(raw: unknown): string | null {
  if (!raw) return null
  let text = ''
  if (typeof raw === 'string') {
    text = raw
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => {
        if (!item || typeof item !== 'object') return ''
        const note = typeof (item as { note?: unknown }).note === 'string' ? (item as { note: string }).note : ''
        return note.trim()
      })
      .filter(Boolean)
      .join('\n')
  }
  if (!text) return null
  const plain = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#([0-9]+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&amp;/gi, '&')
    .replace(/\r?\n{3,}/g, '\n\n')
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
    // fall back to opening the Release page when unsigned.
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

function loadDefaultAutoUpdater(): AutoUpdaterLike {
  // Lazy-require so unit tests in pure Node don't touch Electron internals unless needed
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('electron-updater') as { autoUpdater: AutoUpdaterLike }
  return mod.autoUpdater
}

async function defaultPromptDialog(options: {
  parentWindow: BaseWindow | null
  version: string
  currentVersion: string
  releaseNotes: string | null
  canAutoInstall: boolean
  language: AppLanguage
}): Promise<'update' | 'not-now' | 'skip'> {
  const t = (key: string, params?: Record<string, string | number>) =>
    translate(options.language, key, params)
  const detailLines = [
    options.canAutoInstall ? t('settings.update.promptDetailInstaller') : t('settings.update.promptDetailPortable'),
  ]
  if (options.releaseNotes) {
    detailLines.push('', t('settings.update.promptNotesPrefix'), options.releaseNotes)
  }

  const primaryLabel = options.canAutoInstall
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
  private readonly customFeedUrl: string | null
  private readonly repoSlug: string
  private readonly repoUrl: string
  private readonly canAutoInstall: boolean
  private readonly getAutoCheckUpdates: () => boolean
  private readonly getIgnoredVersion: () => string | null
  private readonly setIgnoredVersion: (version: string | null) => void
  private readonly getLanguage: () => AppLanguage
  private readonly getParentWindow?: () => BaseWindow | null
  private readonly onStateChanged?: (state: UpdateStatusState) => void
  private readonly onBeforeInstallShutdown?: () => Promise<void>
  private readonly openExternalFn: (url: string) => Promise<void>
  private readonly showPromptDialogFn: NonNullable<UpdaterManagerOptions['showPromptDialogFn']>
  private readonly fetchFn: typeof fetch
  private readonly updaterAdapterFactory: () => AutoUpdaterLike

  private updater: AutoUpdaterLike | null = null
  private listenersBound = false
  private boundHandlers: Array<[string, (...args: unknown[]) => void]> = []
  private startupTimer: NodeJS.Timeout | null = null
  private disposed = false
  private lastCheckManual = false
  private promptInFlight = false
  private installInProgress = false
  private releasePageUrl: string
  private state: UpdateStatusState

  constructor(options: UpdaterManagerOptions) {
    this.currentVersion = normalizeVersionString(options.currentVersion) ?? '0.0.0'
    this.isPackaged = options.isPackaged ?? app?.isPackaged ?? false
    this.platform = options.platform ?? process.platform
    const rawCustomUrl = options.customFeedUrl ?? process.env.GBF_UPDATE_FEED_URL ?? null
    this.customFeedUrl = rawCustomUrl && rawCustomUrl.trim() ? rawCustomUrl.trim() : null
    this.repoSlug = options.repoSlug ?? APP_REPO_SLUG
    this.repoUrl = options.repoUrl ?? APP_REPO_URL
    this.releasePageUrl = `${this.repoUrl}/releases`

    this.canAutoInstall = detectCanAutoInstall({
      isPackaged: this.isPackaged,
      platform: this.platform,
      resourcesPath: options.resourcesPath ?? process.resourcesPath,
      execPath: options.execPath ?? process.execPath,
      customFeedUrl: this.customFeedUrl,
      fsExistsSync: options.fsExistsSync,
      fsReaddirSync: options.fsReaddirSync,
    })

    this.getAutoCheckUpdates = options.getAutoCheckUpdates
    this.getIgnoredVersion = options.getIgnoredVersion
    this.setIgnoredVersion = options.setIgnoredVersion
    this.getLanguage = options.getLanguage
    this.getParentWindow = options.getParentWindow
    this.onStateChanged = options.onStateChanged
    this.onBeforeInstallShutdown = options.onBeforeInstallShutdown
    this.openExternalFn = options.openExternalFn ?? ((url) => shell.openExternal(url))
    this.showPromptDialogFn = options.showPromptDialogFn ?? defaultPromptDialog
    this.fetchFn = options.fetchFn ?? fetch
    this.updaterAdapterFactory = options.updaterAdapter
      ? () => options.updaterAdapter!
      : loadDefaultAutoUpdater

    this.state = {
      phase: 'idle',
      currentVersion: this.currentVersion,
      availableVersion: null,
      releaseDate: null,
      releaseNotes: null,
      progress: null,
      canAutoInstall: this.canAutoInstall,
      isPackaged: this.isPackaged,
      dismissed: false,
      lastCheckedAt: null,
      error: null,
    }
  }

  getState(): UpdateStatusState {
    return {
      ...this.state,
      progress: this.state.progress ? { ...this.state.progress } : null,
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
        manual: this.lastCheckManual,
      })
    }
    const onNotAvailable = () => {
      if (this.disposed) return
      this.setState({
        phase: 'not-available',
        availableVersion: null,
        releaseDate: null,
        releaseNotes: null,
        progress: null,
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
      if (this.disposed) return
      this.setState({
        phase: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, Number(info?.percent ?? 0))),
          transferred: Number(info?.transferred ?? 0),
          total: Number(info?.total ?? 0),
          bytesPerSecond: Number(info?.bytesPerSecond ?? 0),
        },
        error: null,
      })
    }
    const onDownloaded = (info: { version?: unknown; releaseDate?: unknown; releaseNotes?: unknown }) => {
      if (this.disposed) return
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
        dismissed: false,
        error: null,
      })
    }
    const onError = (err: unknown) => {
      if (this.disposed) return
      const msg = err instanceof Error ? err.message : String(err)
      this.setState({
        phase: 'error',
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
              releaseDate?: unknown
              releaseNotes?: unknown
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

  private async handleAvailableVersion(params: {
    version: string
    releaseDate: string | null
    releaseNotes: string | null
    manual: boolean
  }): Promise<void> {
    const ignored = normalizeVersionString(this.getIgnoredVersion())
    const shouldSuppressPrompt = !params.manual && Boolean(ignored && ignored === params.version)

    this.setState({
      phase: 'available',
      availableVersion: params.version,
      releaseDate: params.releaseDate,
      releaseNotes: params.releaseNotes,
      progress: null,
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
        language: this.getLanguage(),
      })
      if (this.disposed) return
      if (choice === 'handled') {
        return
      }
      if (choice === 'update') {
        if (this.canAutoInstall) {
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

  private async checkGithubReleaseFallback(manual: boolean): Promise<UpdateStatusState> {
    this.setState({
      phase: 'checking',
      error: null,
    })

    try {
      const resp = await this.fetchFn(
        `https://api.github.com/repos/${this.repoSlug}/releases/latest`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'gbf-accelerator-browser-updater',
          },
          signal: AbortSignal.timeout(15_000),
        },
      )
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`)
      }
      const data = (await resp.json()) as {
        tag_name?: unknown
        published_at?: unknown
        body?: unknown
        html_url?: unknown
      }
      const latestVersion = normalizeVersionString(data.tag_name)
      if (!latestVersion) {
        throw new Error('Release tag_name missing')
      }
      const fallbackPageUrl = `${this.repoUrl}/releases/tag/v${latestVersion}`
      if (typeof data.html_url === 'string' && data.html_url.trim()) {
        const candidateUrl = data.html_url.trim()
        try {
          const parsedUrl = new URL(candidateUrl)
          const isAllowedGithubUrl =
            parsedUrl.protocol === 'https:' &&
            (parsedUrl.hostname.toLowerCase() === 'github.com' ||
              candidateUrl.startsWith(`${this.repoUrl}/`))
          this.releasePageUrl = isAllowedGithubUrl ? parsedUrl.toString() : fallbackPageUrl
        } catch {
          this.releasePageUrl = fallbackPageUrl
        }
      } else {
        this.releasePageUrl = fallbackPageUrl
      }

      if (compareSemver(latestVersion, this.currentVersion) > 0) {
        await this.handleAvailableVersion({
          version: latestVersion,
          releaseDate: typeof data.published_at === 'string' ? data.published_at : null,
          releaseNotes: normalizeReleaseNotes(data.body),
          manual,
        })
      } else {
        this.setState({
          phase: 'not-available',
          availableVersion: null,
          releaseDate: null,
          releaseNotes: null,
          progress: null,
          dismissed: false,
          lastCheckedAt: Date.now(),
          error: null,
        })
      }
    } catch (err) {
      this.setState({
        phase: 'error',
        lastCheckedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      })
    }

    return this.getState()
  }

  async downloadUpdate(): Promise<UpdateStatusState> {
    if (this.disposed) return this.getState()
    if (!this.canAutoInstall) {
      await this.openDownloadPage()
      return this.getState()
    }
    if (this.state.phase === 'downloading' || this.state.phase === 'downloaded') {
      return this.getState()
    }
    if (!this.state.availableVersion) {
      return this.getState()
    }

    const updater = this.ensureAutoUpdater()
    this.setState({
      phase: 'downloading',
      dismissed: false,
      progress: this.state.progress ?? {
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
      },
      error: null,
    })

    try {
      await updater.downloadUpdate()
    } catch (err) {
      this.setState({
        phase: 'error',
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return this.getState()
  }

  async installUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.disposed) return { ok: false, error: 'Updater disposed' }
    if (this.installInProgress) return { ok: false, error: 'Install already in progress' }
    if (!this.canAutoInstall) {
      return this.openDownloadPage()
    }
    if (this.state.phase !== 'downloaded') {
      return { ok: false, error: 'Update has not finished downloading' }
    }

    this.installInProgress = true
    try {
      await this.onBeforeInstallShutdown?.()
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
      return { ok: false, error: msg }
    }
  }

  dismissUpdate(): UpdateStatusState {
    return this.setState({
      dismissed: true,
    })
  }

  skipVersion(version?: string | null): UpdateStatusState {
    const target = normalizeVersionString(version ?? this.state.availableVersion)
    if (target) {
      this.setIgnoredVersion(target)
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
  }
}
