import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { Socket } from 'node:net'
import path from 'node:path'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  unfreezeStoragePath,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import {
  buildWsHandshakeResponse,
  consumeWsFrames,
  DEFAULT_MAX_WS_BUFFER_BYTES,
  DEFAULT_MAX_WS_FRAME_BYTES,
  encodeWsFrame,
  encodeWsTextFrame,
} from './wsCodec'
import type { Extension, Session } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'
import {
  EXCLUDED_USERSCRIPT_AUTH_PATTERNS,
  type CachedUserscriptRequire,
  type ImportUserscriptResult,
  type UserscriptActionResult,
  type UserscriptHostStatus,
  type UserscriptItem,
  type UserscriptMenuCommand,
} from '@shared/userscripts'
import {
  buildConnectHostPermissions,
  mapRunAtToMv3,
  matchesUserscriptPattern,
  parseUserscriptMetadata,
  resolveUserscriptGbfScope,
} from './userscripts/metadata'
import {
  buildBackgroundScript,
  buildIsolatedBridgeScript,
  buildUserscriptRunner,
  type UserscriptRequireSource,
} from './userscripts/mv3Templates'
import { pickSafePort } from './extensionBridge/netPorts'
import { createElectronSessionFetch } from './electronFetch'
import {
  fetchWithSafeRedirects,
  type SafeRedirectLookup,
  type SafeRedirectProxyResolver,
  getElectronDefaultSessionProxyResolver,
  getElectronNetFetch,
  getElectronUserscriptRelayFetch,
  getElectronUserscriptRelayProxyResolver,
  isBlockedRemoteHostname,
  parseUserscriptRequireSpec,
  readResponseBytesLimited,
  REMOTE_FETCH_TIMEOUT_MS,
  sanitizeUserscriptSourceUrl,
  verifyRequireIntegrity,
} from './userscripts/remoteFetch'

export {
  isBlockedRemoteHostname,
  matchesUserscriptPattern,
  parseUserscriptMetadata,
  parseUserscriptRequireSpec,
  resolveUserscriptGbfScope,
  sanitizeUserscriptSourceUrl,
  verifyRequireIntegrity,
}

export const MAX_USERSCRIPT_BYTES = 10 * 1024 * 1024
export const MAX_REQUIRE_BYTES = 5 * 1024 * 1024
export const MAX_TOTAL_REQUIRES_BYTES = 10 * 1024 * 1024
export const MAX_USERSCRIPT_REQUIRES = 16
export const MAX_RELAY_REQUEST_BYTES = 8 * 1024 * 1024
export const MAX_RELAY_RESPONSE_BYTES = 20 * 1024 * 1024
const MAX_FORM_DATA_ENTRIES = 256
const SAFE_SCRIPT_ID_RE = /^[a-f0-9]{16}$/
const SAFE_REQUIRE_FILE_RE = /^\d+\.js$/
const MAX_MENU_COMMANDS_PER_SOCKET = 64
const USERSCRIPTS_CONFIG_SCHEMA_VERSION = 2

interface PersistedUserscriptsConfig {
  schemaVersion?: number
  masterEnabled: boolean
  riskAcknowledgedAt?: number
  clipboardReadEnabled?: boolean
  scripts: UserscriptItem[]
}
export class UserscriptHost {
  private readonly configPath: string
  private readonly scriptsDir: string
  private readonly stagedDir: string
  private readonly customFetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  private readonly lookupFn?: SafeRedirectLookup
  private readonly resolveProxyFn?: SafeRedirectProxyResolver
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private gameSession: Session | null = null
  private loadedExtension: Extension | null = null
  private relayServer: http.Server | null = null
  private relayPort = 0
  private relayStartPromise: Promise<number> | null = null
  private syncChain: Promise<UserscriptHostStatus> = Promise.resolve({
    masterEnabled: false,
    clipboardReadEnabled: false,
    loaded: false,
    extensionId: null,
    scripts: [],
    error: null,
  })
  private readonly relayToken = crypto.randomBytes(24).toString('hex')
  private getLanguage: () => AppLanguage
  private config: PersistedUserscriptsConfig = {
    schemaVersion: USERSCRIPTS_CONFIG_SCHEMA_VERSION,
    masterEnabled: false,
    clipboardReadEnabled: false,
    scripts: [],
  }
  private status: UserscriptHostStatus = {
    masterEnabled: false,
    clipboardReadEnabled: false,
    loaded: false,
    extensionId: null,
    scripts: [],
    error: null,
  }
  private onStatusChange?: (status: UserscriptHostStatus) => void
  private menuSockets = new Set<Socket>()
  private menuCommandsBySocket = new Map<Socket, Map<string, UserscriptMenuCommand>>()

  constructor(options: {
    userDataDir: string
    getLanguage?: () => AppLanguage
    fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
    lookupFn?: SafeRedirectLookup
    resolveProxyFn?: SafeRedirectProxyResolver
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.onCorruptStorage = options.onCorruptStorage
    this.configPath = path.join(options.userDataDir, 'userscripts-host.json')
    this.scriptsDir = path.join(options.userDataDir, 'userscripts')
    this.stagedDir = path.join(options.userDataDir, 'userscripts-staged')
    this.customFetchFn = options.fetchFn
    this.lookupFn = options.lookupFn
    this.resolveProxyFn = options.resolveProxyFn
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.loadConfig()
  }

  setGetLanguage(cb: () => AppLanguage): void {
    this.getLanguage = cb
  }

  setOnStatusChange(cb: (status: UserscriptHostStatus) => void): void {
    this.onStatusChange = cb
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  getStatus(): UserscriptHostStatus {
    return {
      ...this.status,
      scripts: this.status.scripts.map((s) => ({
        ...s,
        meta: { ...s.meta },
        effectiveMatches: [...s.effectiveMatches],
        warnings: [...s.warnings],
        ...(s.cachedRequires
          ? { cachedRequires: s.cachedRequires.map((r) => ({ ...r })) }
          : {}),
      })),
    }
  }

  /**
   * Returns whether initial game navigation should briefly wait for userscript extension
   * registration. Avoids blocking startup when the master switch is off or no scripts
   * are enabled.
   */
  shouldGateStartupNavigation(): boolean {
    return this.config.masterEnabled && this.config.scripts.some((script) => script.enabled)
  }

  private resolveSafeScriptFilePath(scriptId: string): string | null {
    if (typeof scriptId !== 'string' || !SAFE_SCRIPT_ID_RE.test(scriptId)) {
      return null
    }
    const baseDir = path.resolve(this.scriptsDir)
    const candidate = path.resolve(baseDir, `${scriptId}.user.js`)
    if (!candidate.startsWith(baseDir + path.sep)) {
      return null
    }
    return candidate
  }

  private resolveSafeRequiresDirPath(scriptId: string): string | null {
    if (typeof scriptId !== 'string' || !SAFE_SCRIPT_ID_RE.test(scriptId)) {
      return null
    }
    const baseDir = path.resolve(this.scriptsDir)
    const candidate = path.resolve(baseDir, `${scriptId}.requires`)
    if (!candidate.startsWith(baseDir + path.sep)) {
      return null
    }
    return candidate
  }

  private loadConfig(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedUserscriptsConfig>>(
      this.configPath,
      { isValid: isPlainJsonObject },
    )
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      this.config = {
        schemaVersion: USERSCRIPTS_CONFIG_SCHEMA_VERSION,
        masterEnabled: false,
        clipboardReadEnabled: false,
        scripts: [],
      }
      return
    }
    if (result.status !== 'ok') return
    try {
      const raw = result.value
      const acknowledgedAt =
        typeof raw.riskAcknowledgedAt === 'number' &&
        Number.isFinite(raw.riskAcknowledgedAt) &&
        raw.riskAcknowledgedAt > 0
          ? raw.riskAcknowledgedAt
          : null
      // Preserve enabled state for users upgrading from pre-schemaVersion (v1.2.0) configs
      // while failing closed for v2+ configs or malformed riskAcknowledgedAt values.
      const isLegacyEnabled =
        raw.schemaVersion === undefined &&
        raw.riskAcknowledgedAt === undefined &&
        raw.masterEnabled === true
      const effectiveAcknowledgedAt = isLegacyEnabled ? Date.now() : acknowledgedAt
      const enabled = isLegacyEnabled || (Boolean(raw.masterEnabled) && effectiveAcknowledgedAt !== null)
      const scripts = Array.isArray(raw.scripts)
        ? raw.scripts
            .filter(
              (item): item is UserscriptItem =>
                Boolean(item && typeof item.id === 'string' && SAFE_SCRIPT_ID_RE.test(item.id)),
            )
            .map((item) => {
              const gen =
                typeof item.storageGeneration === 'number' &&
                Number.isSafeInteger(item.storageGeneration) &&
                item.storageGeneration > 0
                  ? item.storageGeneration
                  : undefined
              if (gen !== undefined) {
                return { ...item, storageGeneration: gen }
              }
              const copy = { ...item }
              delete copy.storageGeneration
              return copy
            })
        : []
      this.config = {
        schemaVersion: USERSCRIPTS_CONFIG_SCHEMA_VERSION,
        masterEnabled: enabled,
        ...(effectiveAcknowledgedAt !== null ? { riskAcknowledgedAt: effectiveAcknowledgedAt } : {}),
        clipboardReadEnabled: Boolean(raw.clipboardReadEnabled),
        scripts,
      }
      if (isLegacyEnabled || (raw.masterEnabled === true && !enabled)) {
        this.saveConfig()
      }
      this.status = {
        masterEnabled: this.config.masterEnabled,
        clipboardReadEnabled: Boolean(this.config.clipboardReadEnabled),
        loaded: false,
        extensionId: null,
        scripts: this.config.scripts,
        error: null,
      }
    } catch {
      this.config = {
        schemaVersion: USERSCRIPTS_CONFIG_SCHEMA_VERSION,
        masterEnabled: false,
        clipboardReadEnabled: false,
        scripts: [],
      }
    }
  }

  private saveConfig(force = false): void {
    try {
      writeJsonAtomicSync(this.configPath, this.config, 2, force ? { force: true } : undefined)
    } catch {
      // Ignore write error
    }
  }

  private emitStatus(error: string | null = this.status.error): UserscriptHostStatus {
    this.status = {
      masterEnabled: this.config.masterEnabled,
      clipboardReadEnabled: Boolean(this.config.clipboardReadEnabled),
      loaded: Boolean(this.loadedExtension),
      extensionId: this.loadedExtension?.id ?? null,
      scripts: this.config.scripts,
      error,
    }
    const snap = this.getStatus()
    this.onStatusChange?.(snap)
    return snap
  }

  async init(gameSession: Session): Promise<UserscriptHostStatus> {
    this.gameSession = gameSession
    return this.syncExtension()
  }

  async setMasterEnabled(
    enabled: boolean,
    options?: { riskAcknowledged?: boolean },
  ): Promise<UserscriptActionResult> {
    if (enabled && options?.riskAcknowledged !== true) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errRiskNotAcknowledged'),
      }
    }
    this.config.schemaVersion = USERSCRIPTS_CONFIG_SCHEMA_VERSION
    this.config.masterEnabled = Boolean(enabled)
    if (enabled) {
      this.config.riskAcknowledgedAt = Date.now()
    }
    this.saveConfig()
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async setClipboardReadEnabled(enabled: boolean): Promise<UserscriptActionResult> {
    this.config.clipboardReadEnabled = Boolean(enabled)
    this.saveConfig()
    const status = this.emitStatus(this.status.error)
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  canAllowClipboardAccess(
    rawUrl: string,
    details?: { embeddingOrigin?: string; isMainFrame?: boolean },
  ): boolean {
    if (!this.config.masterEnabled || !this.config.clipboardReadEnabled || !this.loadedExtension) {
      return false
    }
    if (details?.isMainFrame === false) {
      return false
    }
    let parsed: URL
    try {
      parsed = new URL(String(rawUrl || ''))
    } catch {
      return false
    }
    if (parsed.protocol !== 'https:') {
      return false
    }
    if (details?.embeddingOrigin) {
      try {
        const embedParsed = new URL(details.embeddingOrigin)
        if (embedParsed.protocol !== 'https:' || embedParsed.origin !== parsed.origin) {
          return false
        }
      } catch {
        return false
      }
    }
    const originHome = `${parsed.origin}/`
    return this.config.scripts.some(
      (script) =>
        script.enabled &&
        script.effectiveMatches.some((pattern) => matchesUserscriptPattern(pattern, originHome)),
    )
  }

  private isHtmlLikeResponse(contentType: string, text: string): boolean {
    const headSnippet = text.trimStart().slice(0, 64).toLowerCase()
    return (
      contentType.includes('text/html') ||
      headSnippet.startsWith('<!doctype html') ||
      headSnippet.startsWith('<html')
    )
  }

  private safeRedirectOptions(
    allowHttp: boolean,
    resolveProxy?: SafeRedirectProxyResolver,
  ) {
    const effectiveResolveProxy = this.resolveProxyFn ?? resolveProxy
    return {
      allowHttp,
      ...(this.lookupFn ? { lookup: this.lookupFn } : {}),
      ...(effectiveResolveProxy ? { resolveProxy: effectiveResolveProxy } : {}),
    }
  }

  private async fetchTextWithTimeout(
    fetcher: (url: string, init?: RequestInit) => Promise<Response>,
    url: string,
    maxBytes: number = MAX_USERSCRIPT_BYTES,
    resolveProxy?: SafeRedirectProxyResolver,
  ): Promise<
    | { ok: true; status: number; contentType: string; text: string; buf: Buffer }
    | { ok: false; error: string }
  > {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, REMOTE_FETCH_TIMEOUT_MS)

    try {
      const resp = await fetchWithSafeRedirects(
        fetcher,
        url,
        {
          method: 'GET',
          signal: controller.signal,
        },
        this.safeRedirectOptions(false, resolveProxy),
      )
      if (!resp.ok) {
        return {
          ok: false,
          error: this.t('settings.userscripts.errDownloadFailed', {
            detail: `HTTP ${resp.status}`,
          }),
        }
      }
      const lenHeader = Number(resp.headers?.get?.('content-length') ?? 0)
      if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
        return { ok: false, error: this.t('settings.userscripts.errFileTooLarge') }
      }
      const contentType = String(resp.headers?.get?.('content-type') ?? '').toLowerCase()
      const buf = await readResponseBytesLimited(resp, maxBytes)
      const text = buf.toString('utf8')
      return { ok: true, status: resp.status, contentType, text, buf }
    } catch (err) {
      if (timedOut) {
        return {
          ok: false,
          error: this.t('settings.userscripts.errDownloadFailed', { detail: 'Timeout (30s)' }),
        }
      }
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        error: this.t('settings.userscripts.errDownloadFailed', { detail: msg }),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private async fetchRemoteScript(
    url: string,
    maxBytes: number = MAX_USERSCRIPT_BYTES,
  ): Promise<
    | { ok: true; status: number; contentType: string; text: string; buf: Buffer }
    | { ok: false; error: string }
  > {
    if (this.customFetchFn) {
      return this.fetchTextWithTimeout(this.customFetchFn, url, maxBytes)
    }

    const candidates: Array<{
      fetcher: (u: string, init?: RequestInit) => Promise<Response>
      resolveProxy?: SafeRedirectProxyResolver
    }> = []
    const electronNetFetch = getElectronNetFetch()
    if (electronNetFetch) {
      candidates.push({
        fetcher: electronNetFetch,
        resolveProxy: getElectronDefaultSessionProxyResolver(),
      })
    }
    const gameSessionFetch = createElectronSessionFetch(this.gameSession)
    if (this.gameSession && gameSessionFetch) {
      const ses = this.gameSession
      candidates.push({
        fetcher: gameSessionFetch,
        resolveProxy:
          typeof ses.resolveProxy === 'function' ? (u) => ses.resolveProxy(u) : undefined,
      })
    }
    if (candidates.length === 0) {
      candidates.push({ fetcher: (u, init) => fetch(u, init) })
    }

    let lastError = 'Network request failed'
    for (const candidate of candidates) {
      const res = await this.fetchTextWithTimeout(
        candidate.fetcher,
        url,
        maxBytes,
        candidate.resolveProxy,
      )
      if (res.ok) return res
      lastError = res.error
    }
    return { ok: false, error: lastError }
  }

  private async cacheScriptRequires(
    scriptId: string,
    rawRequires: readonly string[],
  ): Promise<{ cachedRequires: CachedUserscriptRequire[]; allSucceeded: boolean }> {
    const requiresDir = this.resolveSafeRequiresDirPath(scriptId)
    if (requiresDir) {
      try {
        fs.rmSync(requiresDir, { recursive: true, force: true })
      } catch {
        // Ignore cleanup errors
      }
    }
    if (rawRequires.length === 0 || !requiresDir) {
      return { cachedRequires: [], allSucceeded: true }
    }

    const cachedRequires: CachedUserscriptRequire[] = []
    let failed = rawRequires.length > MAX_USERSCRIPT_REQUIRES
    let totalBytes = 0
    const slice = rawRequires.slice(0, MAX_USERSCRIPT_REQUIRES)

    for (const rawReq of slice) {
      const spec = parseUserscriptRequireSpec(rawReq)
      if (!spec) {
        failed = true
        continue
      }
      const fetched = await this.fetchRemoteScript(spec.url, MAX_REQUIRE_BYTES)
      if (!fetched.ok) {
        failed = true
        continue
      }
      if (this.isHtmlLikeResponse(fetched.contentType, fetched.text)) {
        failed = true
        continue
      }
      const sizeBytes = fetched.buf.byteLength
      if (sizeBytes <= 0 || totalBytes + sizeBytes > MAX_TOTAL_REQUIRES_BYTES) {
        failed = true
        continue
      }
      if (!verifyRequireIntegrity(fetched.buf, spec.hashes)) {
        failed = true
        continue
      }
      const fileName = `${cachedRequires.length}.js`
      fs.mkdirSync(requiresDir, { recursive: true })
      fs.writeFileSync(path.join(requiresDir, fileName), fetched.text, 'utf8')
      totalBytes += sizeBytes
      cachedRequires.push({
        url: spec.url,
        fileName,
        sizeBytes,
      })
    }

    return { cachedRequires, allSucceeded: !failed }
  }

  private async importSourceText(params: {
    sourceText: string
    fileName: string
    sourcePath: string | null
    sourceUrl: string | null
    skipSync?: boolean
  }): Promise<ImportUserscriptResult> {
    const { sourceText, fileName, sourcePath, sourceUrl, skipSync } = params
    const sizeBytes = Buffer.byteLength(sourceText, 'utf8')
    if (sizeBytes <= 0) {
      return { ok: false, status: this.getStatus(), error: this.t('settings.userscripts.errEmptyFile') }
    }
    if (sizeBytes > MAX_USERSCRIPT_BYTES) {
      return { ok: false, status: this.getStatus(), error: this.t('settings.userscripts.errFileTooLarge') }
    }

    const meta = parseUserscriptMetadata(sourceText, fileName.replace(/\.user\.js$/i, ''))
    const { effectiveMatches, warnings: baseWarnings } = resolveUserscriptGbfScope(meta)
    if (effectiveMatches.length === 0) {
      return { ok: false, status: this.getStatus(), error: this.t('settings.userscripts.errNotTargetGbf') }
    }

    const existing = this.config.scripts.find(
      (s) =>
        (sourcePath && s.sourcePath && path.resolve(s.sourcePath) === path.resolve(sourcePath)) ||
        (sourceUrl && s.sourceUrl && s.sourceUrl === sourceUrl),
    )
    const id = existing?.id ?? crypto.randomBytes(8).toString('hex')
    fs.mkdirSync(this.scriptsDir, { recursive: true })
    fs.writeFileSync(path.join(this.scriptsDir, `${id}.user.js`), sourceText, 'utf8')

    const { cachedRequires, allSucceeded } = await this.cacheScriptRequires(id, meta.requires)
    const warnings = baseWarnings.filter((w) => w !== 'remoteRequireIgnored')
    if (meta.requires.length > 0 && !allSucceeded) {
      warnings.push('remoteRequireFailed')
    }

    const existingGeneration =
      typeof existing?.storageGeneration === 'number' &&
      Number.isSafeInteger(existing.storageGeneration) &&
      existing.storageGeneration > 0
        ? existing.storageGeneration
        : undefined

    const item: UserscriptItem = {
      id,
      fileName,
      sourcePath: sourcePath ? path.resolve(sourcePath) : null,
      sourceUrl,
      enabled: existing ? existing.enabled : true,
      meta,
      effectiveMatches,
      warnings,
      ...(cachedRequires.length > 0 ? { cachedRequires } : {}),
      ...(existingGeneration !== undefined ? { storageGeneration: existingGeneration } : {}),
      sizeBytes,
      updatedAt: Date.now(),
    }

    if (existing) {
      this.config.scripts = this.config.scripts.map((s) => (s.id === id ? item : s))
    } else {
      this.config.scripts = [...this.config.scripts, item]
    }
    this.saveConfig()

    if (skipSync) {
      const status = this.emitStatus(this.status.error)
      return { ok: true, item, status }
    }

    const status = await this.syncExtension()
    return {
      ok: !status.error,
      item,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async importFile(
    filePath: string,
    options?: { skipSync?: boolean },
  ): Promise<ImportUserscriptResult> {
    try {
      if (!filePath || !fs.existsSync(filePath)) {
        const err = this.t('settings.userscripts.errFileNotFound')
        return { ok: false, status: this.getStatus(), error: err }
      }
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size <= 0) {
        const err = this.t('settings.userscripts.errEmptyFile')
        return { ok: false, status: this.getStatus(), error: err }
      }
      if (stat.size > MAX_USERSCRIPT_BYTES) {
        const err = this.t('settings.userscripts.errFileTooLarge')
        return { ok: false, status: this.getStatus(), error: err }
      }

      const sourceText = fs.readFileSync(filePath, 'utf8')
      return this.importSourceText({
        sourceText,
        fileName: path.basename(filePath),
        sourcePath: path.resolve(filePath),
        sourceUrl: null,
        skipSync: options?.skipSync,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, status: this.getStatus(), error: msg }
    }
  }

  async importUrl(
    rawUrl: string,
    options?: { skipSync?: boolean },
  ): Promise<ImportUserscriptResult> {
    const normalizedUrl = sanitizeUserscriptSourceUrl(rawUrl)
    if (!normalizedUrl) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errInvalidUrl'),
      }
    }

    try {
      const fetched = await this.fetchRemoteScript(normalizedUrl)
      if (!fetched.ok) {
        return {
          ok: false,
          status: this.getStatus(),
          error: fetched.error,
        }
      }

      const contentType = fetched.contentType
      const sourceText = fetched.text
      const headSnippet = sourceText.trimStart().slice(0, 64).toLowerCase()
      if (
        contentType.includes('text/html') ||
        headSnippet.startsWith('<!doctype html') ||
        headSnippet.startsWith('<html')
      ) {
        return {
          ok: false,
          status: this.getStatus(),
          error: this.t('settings.userscripts.errNotScriptContent'),
        }
      }

      const parsedPathName = path.posix.basename(new URL(normalizedUrl).pathname || '')
      const fileName =
        parsedPathName && parsedPathName !== '/'
          ? parsedPathName
          : 'remote.user.js'

      return this.importSourceText({
        sourceText,
        fileName,
        sourcePath: null,
        sourceUrl: normalizedUrl,
        skipSync: options?.skipSync,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errDownloadFailed', { detail: msg }),
      }
    }
  }

  async setScriptEnabled(scriptId: string, enabled: boolean): Promise<UserscriptActionResult> {
    const found = this.config.scripts.find((s) => s.id === scriptId)
    if (!found) {
      return { ok: false, status: this.getStatus(), error: 'Script not found' }
    }
    this.config.scripts = this.config.scripts.map((s) =>
      s.id === scriptId ? { ...s, enabled: Boolean(enabled) } : s,
    )
    this.saveConfig()
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async reloadScriptFromSource(
    scriptId: string,
    options?: { skipSync?: boolean },
  ): Promise<UserscriptActionResult> {
    const found = this.config.scripts.find((s) => s.id === scriptId)
    if (!found || (!found.sourcePath && !found.sourceUrl)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errSourceMissing'),
      }
    }
    const res = found.sourcePath
      ? await this.importFile(found.sourcePath, options)
      : await this.importUrl(found.sourceUrl!, options)
    return {
      ok: res.ok,
      status: res.status,
      ...(res.error ? { error: res.error } : {}),
    }
  }

  async reloadAllScripts(): Promise<UserscriptActionResult> {
    const reloadable = this.config.scripts.filter((s) => Boolean(s.sourcePath || s.sourceUrl))
    if (reloadable.length === 0) {
      return { ok: true, status: this.getStatus() }
    }
    const errors: string[] = []
    for (const script of reloadable) {
      const res = await this.reloadScriptFromSource(script.id, { skipSync: true })
      if (!res.ok) {
        const label = script.meta.name || script.fileName || script.id
        errors.push(`${label}: ${res.error || this.t('common.unknownError')}`)
      }
    }
    const status = await this.syncExtension()
    const combinedError = errors.length > 0 ? errors.join('; ') : status.error ?? undefined
    return {
      ok: errors.length === 0 && !status.error,
      status,
      ...(combinedError ? { error: combinedError } : {}),
    }
  }

  async clearScriptStorage(scriptId: string): Promise<UserscriptActionResult> {
    const found = this.config.scripts.find((s) => s.id === scriptId)
    if (!found) {
      return { ok: false, status: this.getStatus(), error: 'Script not found' }
    }
    const nextGen =
      (typeof found.storageGeneration === 'number' &&
      Number.isSafeInteger(found.storageGeneration) &&
      found.storageGeneration > 0
        ? found.storageGeneration
        : 0) + 1
    this.config.scripts = this.config.scripts.map((s) =>
      s.id === scriptId ? { ...s, storageGeneration: nextGen } : s,
    )
    this.saveConfig()
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async reloadExtension(): Promise<UserscriptHostStatus> {
    return this.syncExtension()
  }

  async removeScript(scriptId: string): Promise<UserscriptActionResult> {
    const safePath = this.resolveSafeScriptFilePath(scriptId)
    if (!safePath) {
      return { ok: false, status: this.getStatus(), error: 'Invalid script id' }
    }
    this.config.scripts = this.config.scripts.filter((s) => s.id !== scriptId)
    this.saveConfig()
    try {
      fs.rmSync(safePath, { force: true })
      const safeRequiresDir = this.resolveSafeRequiresDirPath(scriptId)
      if (safeRequiresDir) {
        fs.rmSync(safeRequiresDir, { recursive: true, force: true })
      }
    } catch {
      // Ignore cleanup errors
    }
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async resetConfig(): Promise<UserscriptHostStatus> {
    this.unloadExtension()
    this.stopRelayServer()
    this.cleanStagedDir()
    try {
      fs.rmSync(this.scriptsDir, { recursive: true, force: true })
      fs.rmSync(this.configPath, { force: true })
    } catch {
      // Ignore cleanup errors
    }
    // The explicit reset removed the unreadable file; let later saves work again.
    unfreezeStoragePath(this.configPath)
    this.config = {
      schemaVersion: USERSCRIPTS_CONFIG_SCHEMA_VERSION,
      masterEnabled: false,
      clipboardReadEnabled: false,
      scripts: [],
    }
    return this.emitStatus(null)
  }

  dispose(): void {
    this.unloadExtension()
    this.stopRelayServer()
    this.gameSession = null
  }

  getRelayInfo(): { port: number; token: string } {
    return { port: this.relayPort, token: this.relayToken }
  }

  getMenuCommands(): UserscriptMenuCommand[] {
    if (!this.config.masterEnabled) return []
    const enabledOrder = new Map<string, number>()
    this.config.scripts.forEach((script, idx) => {
      if (script.enabled) {
        enabledOrder.set(script.id, idx)
      }
    })
    if (enabledOrder.size === 0) return []

    const commands: UserscriptMenuCommand[] = []
    for (const socketMap of this.menuCommandsBySocket.values()) {
      for (const cmd of socketMap.values()) {
        if (enabledOrder.has(cmd.scriptId)) {
          commands.push({ ...cmd })
        }
      }
    }
    commands.sort((a, b) => {
      const orderDiff = (enabledOrder.get(a.scriptId) ?? 0) - (enabledOrder.get(b.scriptId) ?? 0)
      if (orderDiff !== 0) return orderDiff
      return a.updatedAt - b.updatedAt
    })
    return commands
  }

  invokeMenuCommand(pageId: string, scriptId: string, menuId: string): boolean {
    if (!this.config.masterEnabled) return false
    const key = this.makeMenuKey(pageId, scriptId, menuId)
    for (const [socket, socketMap] of this.menuCommandsBySocket.entries()) {
      if (!socketMap.has(key)) continue
      if (socket.destroyed || !socket.writable) return false
      try {
        socket.write(
          encodeWsTextFrame(
            JSON.stringify({
              type: 'menu.invoke',
              pageId,
              scriptId,
              menuId,
            }),
          ),
        )
        return true
      } catch {
        return false
      }
    }
    return false
  }

  private makeMenuKey(pageId: string, scriptId: string, menuId: string): string {
    return `${pageId}\0${scriptId}\0${menuId}`
  }

  private closeAllMenuSockets(): void {
    for (const socket of this.menuSockets) {
      try {
        socket.destroy()
      } catch {
        // Ignore socket destroy error
      }
    }
    this.menuSockets.clear()
    this.menuCommandsBySocket.clear()
  }

  private upsertMenuCommandForSocket(
    socket: Socket,
    rawPageId: unknown,
    rawItem: unknown,
  ): void {
    if (!this.config.masterEnabled) return
    if (!rawItem || typeof rawItem !== 'object') return
    const item = rawItem as Record<string, unknown>
    const pageId = typeof rawPageId === 'string' ? rawPageId.trim().slice(0, 128) : ''
    const scriptId = typeof item.scriptId === 'string' ? item.scriptId.trim() : ''
    const menuId = typeof item.menuId === 'string' ? item.menuId.trim().slice(0, 128) : ''
    const caption = typeof item.caption === 'string' ? item.caption.slice(0, 120) : ''
    if (!pageId || !scriptId || !menuId || !caption.trim()) return

    const script = this.config.scripts.find((s) => s.id === scriptId && s.enabled)
    if (!script) return

    let socketMap = this.menuCommandsBySocket.get(socket)
    if (!socketMap) {
      socketMap = new Map()
      this.menuCommandsBySocket.set(socket, socketMap)
    }

    const key = this.makeMenuKey(pageId, scriptId, menuId)
    const existing = socketMap.get(key)
    if (!existing && socketMap.size >= MAX_MENU_COMMANDS_PER_SOCKET) {
      return
    }

    socketMap.set(key, {
      scriptId,
      scriptName: script.meta.name || String(item.scriptName || scriptId),
      pageId,
      menuId,
      caption,
      title: typeof item.title === 'string' ? item.title.slice(0, 240) : '',
      accessKey: typeof item.accessKey === 'string' ? item.accessKey.slice(0, 16) : '',
      updatedAt: existing?.updatedAt ?? Date.now(),
    })
  }

  private handleMenuWsMessage(socket: Socket, rawText: string): void {
    let parsed: Record<string, unknown>
    try {
      const obj = JSON.parse(rawText) as unknown
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return
      parsed = obj as Record<string, unknown>
    } catch {
      return
    }

    const msgType = parsed.type
    if (msgType === 'menu.ping') return

    const socketMap = this.menuCommandsBySocket.get(socket)
    if (!socketMap) return

    if (msgType === 'menu.syncAll') {
      socketMap.clear()
      const pages = Array.isArray(parsed.pages) ? parsed.pages : []
      for (const page of pages) {
        if (!page || typeof page !== 'object') continue
        const p = page as { pageId?: unknown; menus?: unknown }
        const menus = Array.isArray(p.menus) ? p.menus : []
        for (const item of menus) {
          this.upsertMenuCommandForSocket(socket, p.pageId, item)
        }
      }
      return
    }

    if (msgType === 'menu.register') {
      this.upsertMenuCommandForSocket(socket, parsed.pageId, parsed.item)
      return
    }

    if (msgType === 'menu.unregister') {
      const pageId = typeof parsed.pageId === 'string' ? parsed.pageId.trim() : ''
      const scriptId = typeof parsed.scriptId === 'string' ? parsed.scriptId.trim() : ''
      const menuId = typeof parsed.menuId === 'string' ? parsed.menuId.trim() : ''
      if (pageId && scriptId && menuId) {
        socketMap.delete(this.makeMenuKey(pageId, scriptId, menuId))
      }
      return
    }

    if (msgType === 'menu.clearPage') {
      const pageId = typeof parsed.pageId === 'string' ? parsed.pageId.trim() : ''
      if (!pageId) return
      for (const [key, cmd] of socketMap.entries()) {
        if (cmd.pageId === pageId) {
          socketMap.delete(key)
        }
      }
    }
  }

  private handleRelayUpgrade(req: http.IncomingMessage, socket: Socket): void {
    let reqUrl: URL
    try {
      reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      socket.destroy()
      return
    }
    if (reqUrl.pathname !== '/menu-ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key']
    if (
      !this.verifyRelayToken(reqUrl.searchParams.get('token') ?? undefined) ||
      typeof key !== 'string'
    ) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }

    socket.write(buildWsHandshakeResponse(key))
    this.menuSockets.add(socket)
    this.menuCommandsBySocket.set(socket, new Map())

    let buf: Buffer = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      const parsed = consumeWsFrames(buf, chunk, {
        maxFrameBytes: DEFAULT_MAX_WS_FRAME_BYTES,
        maxBufferBytes: DEFAULT_MAX_WS_BUFFER_BYTES,
      })
      buf = parsed.nextBuffer
      if (parsed.overflow || parsed.closed) {
        buf = Buffer.alloc(0)
        socket.destroy()
        return
      }
      for (const pingPayload of parsed.pingPayloads) {
        socket.write(encodeWsFrame(0xA, pingPayload))
      }
      for (const text of parsed.textMessages) {
        this.handleMenuWsMessage(socket, text)
      }
    })

    const cleanup = () => {
      buf = Buffer.alloc(0)
      this.menuSockets.delete(socket)
      this.menuCommandsBySocket.delete(socket)
    }
    socket.on('close', cleanup)
    socket.on('error', cleanup)
  }

  private async ensureRelayServer(): Promise<number> {
    if (this.relayServer && this.relayPort > 0) {
      return this.relayPort
    }
    if (this.relayStartPromise) {
      return this.relayStartPromise
    }
    this.relayStartPromise = (async () => {
      const server = http.createServer((req, res) => {
        void this.handleRelayRequest(req, res)
      })
      server.on('upgrade', (req, socket) => {
        this.handleRelayUpgrade(req, socket as Socket)
      })
      server.unref()
      const port = await pickSafePort({
        listenOnce: () =>
          new Promise<number>((resolve, reject) => {
            const onError = (err: Error): void => reject(err)
            server.once('error', onError)
            server.listen(0, '127.0.0.1', () => {
              server.off('error', onError)
              const addr = server.address()
              if (!addr || typeof addr === 'string') {
                reject(new Error('Userscript relay failed to bind a TCP port'))
                return
              }
              resolve(addr.port)
            })
          }),
        close: () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
          }),
      })
      this.relayServer = server
      this.relayPort = port
      return this.relayPort
    })()
    try {
      return await this.relayStartPromise
    } finally {
      this.relayStartPromise = null
    }
  }

  private stopRelayServer(): void {
    this.closeAllMenuSockets()
    const srv = this.relayServer
    this.relayServer = null
    this.relayPort = 0
    if (srv) {
      try {
        srv.closeAllConnections?.()
        srv.close()
      } catch {
        // Ignore close error
      }
    }
  }

  private verifyRelayToken(headerVal: string | string[] | undefined): boolean {
    const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal
    if (typeof provided !== 'string' || !provided) return false
    const a = Buffer.from(provided, 'utf8')
    const b = Buffer.from(this.relayToken, 'utf8')
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  private async handleRelayRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const writeJson = (statusCode: number, body: unknown) => {
      if (res.writableEnded) return
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }

    if (req.method !== 'POST' || req.url !== '/fetch') {
      writeJson(404, { ok: false, error: 'Not found' })
      return
    }
    if (!this.verifyRelayToken(req.headers['x-userscript-token'])) {
      writeJson(401, { ok: false, error: 'Unauthorized' })
      return
    }

    const chunks: Buffer[] = []
    let totalBytes = 0
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        totalBytes += buf.length
        if (totalBytes > MAX_RELAY_REQUEST_BYTES) {
          writeJson(413, { ok: false, error: 'Payload too large' })
          return
        }
        chunks.push(buf)
      }
    } catch (err) {
      writeJson(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
      return
    }

    let parsed: {
      url?: unknown
      method?: unknown
      headers?: unknown
      data?: unknown
      dataBase64?: unknown
      dataMimeType?: unknown
      formData?: unknown
      timeout?: unknown
      responseType?: unknown
      anonymous?: unknown
    }
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof parsed
    } catch {
      writeJson(400, { ok: false, error: 'Invalid JSON' })
      return
    }

    const rawUrl = typeof parsed.url === 'string' ? parsed.url.trim() : ''
    let targetUrl: URL
    try {
      targetUrl = new URL(rawUrl)
    } catch {
      writeJson(400, { ok: false, error: 'Invalid URL' })
      return
    }
    if (
      (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') ||
      isBlockedRemoteHostname(targetUrl.hostname)
    ) {
      writeJson(403, { ok: false, error: 'Blocked URL' })
      return
    }

    const method =
      typeof parsed.method === 'string' && parsed.method.trim()
        ? parsed.method.trim().toUpperCase()
        : 'GET'
    const timeoutMs =
      typeof parsed.timeout === 'number' && parsed.timeout > 0
        ? Math.min(60_000, parsed.timeout)
        : REMOTE_FETCH_TIMEOUT_MS
    const responseType =
      typeof parsed.responseType === 'string' ? parsed.responseType.toLowerCase() : 'text'

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    try {
      const fetchInit: RequestInit = {
        method,
        signal: controller.signal,
        credentials: parsed.anonymous ? 'omit' : 'include',
      }
      const cleanHeaders: Record<string, string> = {}
      if (parsed.headers && typeof parsed.headers === 'object' && !Array.isArray(parsed.headers)) {
        for (const [k, v] of Object.entries(parsed.headers as Record<string, unknown>)) {
          if (typeof v === 'string' || typeof v === 'number') {
            cleanHeaders[k] = String(v)
          }
        }
      }
      const hasBodyMethod = method !== 'GET' && method !== 'HEAD'
      if (hasBodyMethod && Array.isArray(parsed.formData)) {
        const fd = new FormData()
        const entries = parsed.formData.slice(0, MAX_FORM_DATA_ENTRIES)
        for (const rawEntry of entries) {
          if (!rawEntry || typeof rawEntry !== 'object') continue
          const entry = rawEntry as {
            name?: unknown
            kind?: unknown
            value?: unknown
            base64?: unknown
            type?: unknown
            filename?: unknown
          }
          const name = typeof entry.name === 'string' ? entry.name : ''
          if (!name) continue
          if (entry.kind === 'blob' && typeof entry.base64 === 'string') {
            const bytes = Buffer.from(entry.base64, 'base64')
            const mimeType = typeof entry.type === 'string' && entry.type ? entry.type : 'application/octet-stream'
            const filename = typeof entry.filename === 'string' && entry.filename ? entry.filename : 'blob'
            fd.append(name, new Blob([bytes], { type: mimeType }), filename)
          } else {
            fd.append(name, typeof entry.value === 'string' ? entry.value : String(entry.value ?? ''))
          }
        }
        // Let the HTTP stack emit the matching multipart/form-data boundary header.
        for (const headerKey of Object.keys(cleanHeaders)) {
          if (headerKey.toLowerCase() === 'content-type') {
            delete cleanHeaders[headerKey]
          }
        }
        fetchInit.body = fd
      } else if (hasBodyMethod && typeof parsed.dataBase64 === 'string') {
        const bytes = Buffer.from(parsed.dataBase64, 'base64')
        fetchInit.body = bytes
        const hasContentType = Object.keys(cleanHeaders).some((k) => k.toLowerCase() === 'content-type')
        if (!hasContentType && typeof parsed.dataMimeType === 'string' && parsed.dataMimeType.trim()) {
          cleanHeaders['Content-Type'] = parsed.dataMimeType.trim()
        }
      } else if (hasBodyMethod && parsed.data !== undefined && parsed.data !== null) {
        fetchInit.body = String(parsed.data)
      }
      if (Object.keys(cleanHeaders).length > 0) {
        fetchInit.headers = cleanHeaders
      }

      let fetcher: (url: string, init?: RequestInit) => Promise<Response>
      let relayResolveProxy: SafeRedirectProxyResolver | undefined
      if (this.customFetchFn) {
        fetcher = this.customFetchFn
      } else {
        const relayFetch = getElectronUserscriptRelayFetch()
        if (relayFetch) {
          fetcher = relayFetch
          relayResolveProxy = getElectronUserscriptRelayProxyResolver()
        } else {
          const netFetch = getElectronNetFetch()
          if (netFetch) {
            fetcher = netFetch
            relayResolveProxy = getElectronDefaultSessionProxyResolver()
          } else {
            const gameSessionFetch = createElectronSessionFetch(this.gameSession)
            if (this.gameSession && gameSessionFetch) {
              const ses = this.gameSession
              fetcher = gameSessionFetch
              relayResolveProxy =
                typeof ses.resolveProxy === 'function' ? (u) => ses.resolveProxy(u) : undefined
            } else {
              fetcher = fetch
            }
          }
        }
      }

      const resp = await fetchWithSafeRedirects(
        fetcher,
        targetUrl.toString(),
        fetchInit,
        this.safeRedirectOptions(true, relayResolveProxy),
      )
      const responseHeadersArray: Array<[string, string]> = []
      const headerLines: string[] = []
      resp.headers.forEach((value, name) => {
        responseHeadersArray.push([name, value])
        headerLines.push(`${name}: ${value}`)
      })

      const bodyBuf = await readResponseBytesLimited(resp, MAX_RELAY_RESPONSE_BYTES)
      let responseText = ''
      let responseBase64: string | null = null
      if (responseType === 'arraybuffer' || responseType === 'blob') {
        responseBase64 = bodyBuf.toString('base64')
      } else {
        responseText = bodyBuf.toString('utf8')
      }

      writeJson(200, {
        ok: true,
        result: {
          finalUrl: resp.url || targetUrl.toString(),
          status: resp.status,
          statusText: resp.statusText || '',
          responseHeaders: headerLines.join('\r\n'),
          responseHeadersArray,
          responseText,
          responseBase64,
          mimeType: resp.headers.get('content-type') || '',
          responseType,
        },
      })
    } catch (err) {
      writeJson(200, {
        ok: false,
        timedOut,
        error: timedOut ? 'Timeout' : err instanceof Error ? err.message : String(err),
      })
    } finally {
      clearTimeout(timer)
    }
  }

  private unloadExtension(): void {
    this.closeAllMenuSockets()
    if (this.gameSession && this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error
      }
    }
    this.loadedExtension = null
  }

  private cleanStagedDir(): void {
    try {
      fs.rmSync(this.stagedDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  }

  private syncExtension(): Promise<UserscriptHostStatus> {
    const run = this.syncChain.then(() => this.syncExtensionSerialized())
    this.syncChain = run.catch(() => this.getStatus())
    return run
  }

  private async syncExtensionSerialized(): Promise<UserscriptHostStatus> {
    this.unloadExtension()
    this.cleanStagedDir()

    if (!this.config.masterEnabled) {
      this.stopRelayServer()
      return this.emitStatus(null)
    }

    const activeScripts = this.config.scripts.filter((s) => {
      if (!s.enabled || s.effectiveMatches.length === 0) return false
      const safePath = this.resolveSafeScriptFilePath(s.id)
      return Boolean(safePath && fs.existsSync(safePath))
    })
    if (activeScripts.length === 0 || !this.gameSession) {
      this.stopRelayServer()
      return this.emitStatus(null)
    }

    try {
      await this.ensureRelayServer()
      this.stageExtensionFiles(activeScripts)
      const ext = await this.gameSession.extensions.loadExtension(this.stagedDir, {
        allowFileAccess: false,
      })
      if (!this.gameSession || !this.config.masterEnabled) {
        try {
          this.gameSession?.extensions.removeExtension(ext.id)
        } catch {
          // Ignore
        }
        this.stopRelayServer()
        return this.emitStatus(null)
      }
      this.loadedExtension = ext
      return this.emitStatus(null)
    } catch (err) {
      this.stopRelayServer()
      const msg = err instanceof Error ? err.message : String(err)
      return this.emitStatus(msg)
    }
  }

  private stageExtensionFiles(activeScripts: UserscriptItem[]): void {
    fs.mkdirSync(path.join(this.stagedDir, 'scripts'), { recursive: true })

    const channelSecret = crypto.randomBytes(12).toString('hex')
    const reqEvent = `__gbf_us_req_${channelSecret}`
    const resEvent = `__gbf_us_res_${channelSecret}`

    const allMatches = Array.from(
      new Set(activeScripts.flatMap((s) => s.effectiveMatches)),
    )

    const contentScripts: Array<{
      matches: string[]
      exclude_matches: string[]
      js: string[]
      run_at: 'document_start' | 'document_end' | 'document_idle'
      world: 'ISOLATED' | 'MAIN'
      all_frames: boolean
    }> = [
      {
        matches: allMatches,
        exclude_matches: [...EXCLUDED_USERSCRIPT_AUTH_PATTERNS],
        js: ['bridge.js'],
        run_at: 'document_start',
        world: 'ISOLATED',
        all_frames: false,
      },
    ]

    for (const item of activeScripts) {
      const scriptFile = this.resolveSafeScriptFilePath(item.id)
      if (!scriptFile) continue
      const sourceText = fs.readFileSync(scriptFile, 'utf8')
      const requireSources: UserscriptRequireSource[] = []
      const requiresDir = this.resolveSafeRequiresDirPath(item.id)
      if (requiresDir && Array.isArray(item.cachedRequires) && item.cachedRequires.length > 0) {
        for (const reqMeta of item.cachedRequires) {
          if (!reqMeta || typeof reqMeta.fileName !== 'string' || !SAFE_REQUIRE_FILE_RE.test(reqMeta.fileName)) {
            continue
          }
          const reqPath = path.resolve(requiresDir, reqMeta.fileName)
          if (!reqPath.startsWith(requiresDir + path.sep) || !fs.existsSync(reqPath)) {
            continue
          }
          try {
            requireSources.push({
              url: reqMeta.url,
              code: fs.readFileSync(reqPath, 'utf8'),
            })
          } catch {
            // Skip unreadable cached require file
          }
        }
      }
      const relRunner = `scripts/${item.id}.runner.js`
      fs.writeFileSync(
        path.join(this.stagedDir, relRunner),
        buildUserscriptRunner({ item, sourceText, requireSources, reqEvent, resEvent }),
        'utf8',
      )
      contentScripts.push({
        matches: [...item.effectiveMatches],
        exclude_matches: [...EXCLUDED_USERSCRIPT_AUTH_PATTERNS],
        js: [relRunner],
        run_at: mapRunAtToMv3(item.meta.runAt),
        world: 'MAIN',
        all_frames: false,
      })
    }

    const scriptStorageGenerations: Record<string, number> = {}
    const validStorageKeys: string[] = []
    for (const s of this.config.scripts) {
      const gen =
        typeof s.storageGeneration === 'number' &&
        Number.isSafeInteger(s.storageGeneration) &&
        s.storageGeneration > 0
          ? s.storageGeneration
          : 0
      validStorageKeys.push(`us_gm:${s.id}${gen > 0 ? `:g${gen}` : ''}`)
      if (gen > 0) {
        scriptStorageGenerations[s.id] = gen
      }
    }

    fs.writeFileSync(
      path.join(this.stagedDir, 'background.js'),
      buildBackgroundScript(this.relayPort, this.relayToken, {
        scriptStorageGenerations,
        validStorageKeys,
      }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(this.stagedDir, 'bridge.js'),
      buildIsolatedBridgeScript(reqEvent, resEvent),
      'utf8',
    )
    fs.writeFileSync(
      path.join(this.stagedDir, 'manifest.json'),
      JSON.stringify(
        {
          manifest_version: 3,
          name: 'GBF Experimental Userscript Host',
          version: '1.0.0',
          permissions: ['storage'],
          host_permissions: buildConnectHostPermissions(activeScripts),
          background: { service_worker: 'background.js' },
          content_scripts: contentScripts,
        },
        null,
        2,
      ),
      'utf8',
    )
  }
}
