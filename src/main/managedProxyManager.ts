import fs from 'node:fs'
import path from 'node:path'
import { session } from 'electron'
import type {
  EngineInfo,
  ManagedProxyAppliedMode,
  ManagedProxyNoteCode,
  ManagedProxyState,
} from '@shared/types'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import type { InitialUpstreamSeed } from './engineManager'

const SYSTEM_PROXY_PROBE_URLS = [
  'https://game.granbluefantasy.jp/',
  'https://prd-game-a-granbluefantasy.akamaized.net/',
] as const

const DEFAULT_SYNC_COOLDOWN_MS = 3000
const DEFAULT_DETECT_COOLDOWN_MS = 60_000
const SEEDED_STARTUP_MAX_AGE_MS = 15_000

export interface ResolvedSystemProxy {
  found: boolean
  proxyUrl: string | null
  rawRule: string
  skippedSelfLoop: boolean
  unsupportedScheme: string | null
}

interface PersistedManagedProxyConfig {
  followSystemProxy: boolean
}

interface GoConfigSnippet {
  upstream_proxy?: string
  direct_mode?: boolean
}

interface GoUpstreamDetectSnippet {
  ok?: boolean
  found?: boolean
  primary?: string
}

export interface ManagedProxySyncResult {
  state: ManagedProxyState
  changed: boolean
}

export interface ManagedProxyManagerOptions {
  userDataDir: string
  getEngineInfo: () => EngineInfo
  resolveProxyFn?: (url: string) => Promise<string>
  fetchFn?: typeof fetch
  nowFn?: () => number
  cooldownMs?: number
  detectCooldownMs?: number
  onStateChanged?: (state: ManagedProxyState) => void
  onCorruptStorage?: (report: CorruptJsonFileReport) => void
}

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1' || clean === '0.0.0.0'
}

function parseHostPort(rawAuthority: string): { host: string; port: number | null; authority: string } | null {
  const trimmed = rawAuthority.trim().replace(/\/+$/, '')
  if (!trimmed) return null

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']')
    if (closeIdx <= 1) return null
    const host = trimmed.slice(1, closeIdx)
    const rest = trimmed.slice(closeIdx + 1)
    if (!rest) {
      return { host, port: null, authority: `[${host}]` }
    }
    if (!rest.startsWith(':')) return null
    const portNum = Number(rest.slice(1))
    if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return null
    return { host, port: portNum, authority: `[${host}]:${portNum}` }
  }

  const lastColon = trimmed.lastIndexOf(':')
  if (lastColon <= 0) {
    return { host: trimmed, port: null, authority: trimmed }
  }
  const hostPart = trimmed.slice(0, lastColon)
  const portPart = trimmed.slice(lastColon + 1)
  if (hostPart.includes(':')) {
    // Bare IPv6 without brackets and no explicit port
    return { host: trimmed, port: null, authority: `[${trimmed}]` }
  }
  const portNum = Number(portPart)
  if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return null
  return { host: hostPart, port: portNum, authority: `${hostPart}:${portNum}` }
}

/**
 * Parses a Chromium `session.resolveProxy()` directive string (e.g. "PROXY 127.0.0.1:7897; DIRECT")
 * into a Go-compatible upstream proxy URL, filtering out self-loop references to our own ports.
 */
export function parseChromiumProxyResolution(
  rawRule: string,
  selfPorts: readonly number[] = [],
): ResolvedSystemProxy {
  const normalizedRaw = (rawRule ?? '').trim()
  if (!normalizedRaw) {
    return {
      found: false,
      proxyUrl: null,
      rawRule: '',
      skippedSelfLoop: false,
      unsupportedScheme: null,
    }
  }

  const portSet = new Set(selfPorts.filter((p) => Number.isInteger(p) && p > 0))
  let skippedSelfLoop = false
  let unsupportedScheme: string | null = null

  for (const part of normalizedRaw.split(';')) {
    const token = part.trim()
    if (!token) continue
    const spaceIdx = token.search(/\s/)
    const directive = (spaceIdx === -1 ? token : token.slice(0, spaceIdx)).toUpperCase()
    const target = spaceIdx === -1 ? '' : token.slice(spaceIdx + 1).trim()

    if (directive === 'DIRECT') {
      break
    }

    let scheme: string | null = null
    if (directive === 'PROXY' || directive === 'HTTP') {
      scheme = 'http'
    } else if (directive === 'HTTPS') {
      scheme = 'https'
    } else if (directive === 'SOCKS5' || directive === 'SOCKS') {
      scheme = 'socks5'
    } else if (directive === 'SOCKS4') {
      unsupportedScheme = 'socks4'
      continue
    } else {
      continue
    }

    const parsed = parseHostPort(target)
    if (!parsed) continue

    if (parsed.port !== null && portSet.has(parsed.port) && isLoopbackHost(parsed.host)) {
      skippedSelfLoop = true
      continue
    }

    return {
      found: true,
      proxyUrl: `${scheme}://${parsed.authority}`,
      rawRule: normalizedRaw,
      skippedSelfLoop,
      unsupportedScheme,
    }
  }

  return {
    found: false,
    proxyUrl: null,
    rawRule: normalizedRaw,
    skippedSelfLoop,
    unsupportedScheme,
  }
}

export class ManagedProxyManager {
  private readonly statePath: string
  private readonly engineConfigPath: string
  private readonly getEngineInfo: () => EngineInfo
  private readonly resolveProxyFn: (url: string) => Promise<string>
  private readonly fetchFn: typeof fetch
  private readonly nowFn: () => number
  private readonly cooldownMs: number
  private readonly detectCooldownMs: number
  private readonly onStateChanged?: (state: ManagedProxyState) => void
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void

  private followSystemProxy: boolean
  private resolvedProxyUrl: string | null = null
  private appliedMode: ManagedProxyAppliedMode = 'none'
  private appliedUpstreamProxy = ''
  private appliedDirectMode = false
  private appliedCacheDirty = false
  private lastCheckedAt: number | null = null
  private lastDetectAt: number | null = null
  private noteCode: ManagedProxyNoteCode | null = null
  private noteDetail: string | null = null
  private seededSpawnState: {
    generation: number
    proxyPort: number
    controlPort: number
    proxyUrl: string
    checkedAt: number
  } | null = null
  private inFlightSync: Promise<ManagedProxySyncResult> | null = null
  /** Bumped by explicit follow-mode changes; stale in-flight syncs must not apply. */
  private syncGeneration = 0

  constructor(options: ManagedProxyManagerOptions) {
    this.statePath = path.join(options.userDataDir, 'engine', 'managed-proxy.json')
    this.engineConfigPath = path.join(options.userDataDir, 'engine', 'config.json')
    this.getEngineInfo = options.getEngineInfo
    this.resolveProxyFn = options.resolveProxyFn ?? ((url) => session.defaultSession.resolveProxy(url))
    this.fetchFn = options.fetchFn ?? fetch
    this.nowFn = options.nowFn ?? Date.now
    this.cooldownMs = options.cooldownMs ?? DEFAULT_SYNC_COOLDOWN_MS
    this.detectCooldownMs = options.detectCooldownMs ?? DEFAULT_DETECT_COOLDOWN_MS
    this.onStateChanged = options.onStateChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.followSystemProxy = this.loadInitialFollowSetting()
  }

  private loadInitialFollowSetting(): boolean {
    const result = readJsonFileWithQuarantine<Partial<PersistedManagedProxyConfig>>(
      this.statePath,
      { isValid: isPlainJsonObject },
    )
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
    } else if (result.status === 'ok') {
      if (typeof result.value.followSystemProxy === 'boolean') {
        return result.value.followSystemProxy
      }
    }

    // Preserve explicit custom/direct configuration for existing users upgrading from older versions.
    let defaultFollow = true
    if (fs.existsSync(this.engineConfigPath)) {
      try {
        const engineCfg = JSON.parse(fs.readFileSync(this.engineConfigPath, 'utf8')) as GoConfigSnippet
        const upstream = typeof engineCfg.upstream_proxy === 'string' ? engineCfg.upstream_proxy.trim() : ''
        const hasExplicitCustom = upstream.length > 0 && upstream.toLowerCase() !== 'auto'
        if (engineCfg.direct_mode === true || hasExplicitCustom) {
          defaultFollow = false
        }
      } catch {
        // Malformed config falls back to recommended default
      }
    }

    this.persistFollowSetting(defaultFollow)
    return defaultFollow
  }

  private persistFollowSetting(value: boolean, force = false): void {
    try {
      const payload: PersistedManagedProxyConfig = { followSystemProxy: value }
      writeJsonAtomicSync(this.statePath, payload, 2, force ? { force: true } : undefined)
    } catch {
      // Ignore persistence write errors
    }
  }

  getState(): ManagedProxyState {
    const info = this.getEngineInfo()
    const supported = info.mode === 'spawned'
    return {
      supported,
      followSystemProxy: supported ? this.followSystemProxy : false,
      resolvedProxyUrl: supported ? this.resolvedProxyUrl : null,
      appliedMode: supported ? this.appliedMode : 'none',
      appliedUpstreamProxy: supported ? this.appliedUpstreamProxy : '',
      appliedDirectMode: supported ? this.appliedDirectMode : false,
      lastCheckedAt: supported ? this.lastCheckedAt : null,
      noteCode: supported ? this.noteCode : null,
      noteDetail: supported ? this.noteDetail : null,
    }
  }

  private emitChanged(): void {
    this.onStateChanged?.(this.getState())
  }

  /**
   * Marks the cached Go proxy snapshot dirty when Go's `upstream_proxy` or
   * `direct_mode` is modified out-of-band (e.g., via IPC `/api/config/apply` or
   * settings import) so the next focus check reconciles against `/api/config`.
   */
  invalidateAppliedCache(): void {
    this.appliedCacheDirty = true
    this.seededSpawnState = null
  }

  /**
   * Pre-resolves the OS system proxy before Go sidecar startup so `engine/config.json`
   * can be seeded directly before `spawn()`, avoiding Go's cold auto-detect scan and
   * a redundant post-boot `POST /api/config/apply` client rebuild.
   *
   * Returns `null` when `followSystemProxy` is disabled or no OS system proxy is set
   * (post-boot `syncIfNeeded` handles `/api/upstream/detect` and `direct_mode` fallback).
   */
  async resolveInitialUpstreamForSpawn(
    selfPorts: readonly number[] = [8124, 8125],
  ): Promise<InitialUpstreamSeed | null> {
    if (!this.followSystemProxy) {
      return null
    }
    const generation = this.syncGeneration
    const resolved = await this.resolveForGameTargets([...selfPorts])
    if (generation !== this.syncGeneration || !this.followSystemProxy) {
      return null
    }
    if (!resolved.found || !resolved.proxyUrl) {
      return null
    }
    const proxyUrl = resolved.proxyUrl
    const rawRule = resolved.rawRule
    const checkedAt = this.nowFn()
    return {
      directMode: false,
      upstreamProxy: proxyUrl,
      isSelfLoopForPorts: (ports) => {
        const reparsed = parseChromiumProxyResolution(rawRule, ports)
        return !reparsed.found || reparsed.proxyUrl !== proxyUrl
      },
      onApplied: ({ proxyPort, controlPort }) => {
        if (generation !== this.syncGeneration || !this.followSystemProxy) {
          return
        }
        this.seededSpawnState = {
          generation,
          proxyPort,
          controlPort,
          proxyUrl,
          checkedAt,
        }
      },
    }
  }

  async setFollowSystemProxy(enabled: boolean): Promise<ManagedProxySyncResult> {
    return this.applyFollowSystemProxy(enabled, false)
  }

  /** Explicit user config import: allowed to overwrite and unfreeze a quarantined file. */
  async importFollowSystemProxy(enabled: boolean): Promise<ManagedProxySyncResult> {
    return this.applyFollowSystemProxy(enabled, true)
  }

  /** Explicit user browser/factory reset: restores default `true` and unfreezes if needed. */
  async resetFollowSystemProxy(): Promise<ManagedProxySyncResult> {
    return this.applyFollowSystemProxy(true, true)
  }

  private async applyFollowSystemProxy(
    enabled: boolean,
    force: boolean,
  ): Promise<ManagedProxySyncResult> {
    const info = this.getEngineInfo()
    if (info.mode !== 'spawned') {
      return { state: this.getState(), changed: false }
    }

    // Any sync that started before this toggle now reports against stale settings.
    this.syncGeneration += 1
    this.seededSpawnState = null
    this.appliedCacheDirty = false
    this.lastDetectAt = null
    const next = Boolean(enabled)
    const toggled = this.followSystemProxy !== next
    this.followSystemProxy = next
    this.persistFollowSetting(next, force)

    if (!next) {
      this.noteCode = null
      this.noteDetail = null
      await this.refreshAppliedSnapshotFromEngine(info.controlPort)
      this.emitChanged()
      return { state: this.getState(), changed: toggled }
    }

    return this.syncIfNeeded({ force: true })
  }

  async syncIfNeeded(options?: {
    force?: boolean
    acceptSeededStartup?: boolean
  }): Promise<ManagedProxySyncResult> {
    const generation = this.syncGeneration
    const previous = this.inFlightSync
    if (previous && !options?.force) {
      // Background polls coalesce onto the run already in flight.
      return previous
    }
    if (previous) {
      // A forced refresh chains a fresh run after the older one settles, so toggling during a
      // live sync never gets swallowed by the previous run's early return.
      await previous.catch(() => {})
      if (generation !== this.syncGeneration) {
        return { state: this.getState(), changed: false }
      }
    }

    const run = async (): Promise<ManagedProxySyncResult> => {
      if (generation !== this.syncGeneration) {
        return { state: this.getState(), changed: false }
      }
      const info = this.getEngineInfo()
      if (info.mode !== 'spawned') {
        return { state: this.getState(), changed: false }
      }

      if (!this.followSystemProxy) {
        this.seededSpawnState = null
        if (options?.force || this.appliedMode === 'none') {
          await this.refreshAppliedSnapshotFromEngine(info.controlPort)
          this.emitChanged()
        }
        return { state: this.getState(), changed: false }
      }

      const now = this.nowFn()
      if (options?.acceptSeededStartup) {
        const seededResult = this.tryConsumeSeededStartup(generation, info, now)
        if (seededResult) {
          return seededResult
        }
      }

      if (!options?.force && this.lastCheckedAt !== null && now - this.lastCheckedAt < this.cooldownMs) {
        return { state: this.getState(), changed: false }
      }
      // Proceeding past cooldown into a live probe supersedes any unused spawn seed.
      this.seededSpawnState = null

      const resolved = await this.resolveForGameTargets([info.proxyPort, info.controlPort])
      if (generation !== this.syncGeneration) {
        return { state: this.getState(), changed: false }
      }
      const checkedNow = this.nowFn()
      const prevNoteCode = this.noteCode
      const prevNoteDetail = this.noteDetail
      this.lastCheckedAt = checkedNow
      this.resolvedProxyUrl = resolved.proxyUrl

      const nextNoteCode = this.resolveProxyNoteCode(resolved)
      const nextNoteDetail: string | null = null
      const canUseFastPath =
        !options?.force && !this.appliedCacheDirty && prevNoteCode !== 'syncFailed'

      // Fast path A/B: non-forced focus check with unchanged active OS system proxy
      // (skip `GET /api/config`), or steady DIRECT/auto within `detectCooldownMs`
      // (throttle Go's multi-port `/api/upstream/detect` scan).
      const steadySystemProxy =
        resolved.found &&
        Boolean(resolved.proxyUrl) &&
        this.appliedMode === 'system' &&
        this.appliedUpstreamProxy === resolved.proxyUrl &&
        !this.appliedDirectMode
      const steadyDirectWithinDetectCooldown =
        !resolved.found &&
        (this.appliedMode === 'direct' || this.appliedMode === 'auto') &&
        this.lastDetectAt !== null &&
        checkedNow - this.lastDetectAt < this.detectCooldownMs
      if (canUseFastPath && (steadySystemProxy || steadyDirectWithinDetectCooldown)) {
        return this.commitFastPathUnchanged(prevNoteCode, prevNoteDetail, nextNoteCode, nextNoteDetail)
      }

      this.noteCode = nextNoteCode
      this.noteDetail = nextNoteDetail

      let targetDirectMode = false
      let targetUpstreamProxy = ''
      let displayUpstreamProxy = ''
      let nextMode: ManagedProxyAppliedMode = 'direct'

      if (resolved.found && resolved.proxyUrl) {
        targetDirectMode = false
        targetUpstreamProxy = resolved.proxyUrl
        displayUpstreamProxy = resolved.proxyUrl
        nextMode = 'system'
      } else {
        const detected = await this.detectCommonUpstreamProxy(info.controlPort)
        if (generation !== this.syncGeneration) {
          return { state: this.getState(), changed: false }
        }
        this.lastDetectAt = this.nowFn()
        if (detected.found && detected.primary) {
          targetDirectMode = false
          targetUpstreamProxy = 'auto'
          displayUpstreamProxy = detected.primary
          nextMode = 'auto'
        } else {
          targetDirectMode = true
          targetUpstreamProxy = ''
          displayUpstreamProxy = ''
          nextMode = 'direct'
        }
      }

      if (generation !== this.syncGeneration) {
        return { state: this.getState(), changed: false }
      }

      // If a periodic non-forced probe confirmed the exact same already-applied mode, skip `/api/config`.
      if (
        canUseFastPath &&
        this.appliedMode === nextMode &&
        this.appliedUpstreamProxy === displayUpstreamProxy &&
        this.appliedDirectMode === targetDirectMode
      ) {
        return this.commitFastPathUnchanged(prevNoteCode, prevNoteDetail, nextNoteCode, nextNoteDetail)
      }

      const currentCfg = await this.fetchGoConfig(info.controlPort)
      const currentDirect = Boolean(currentCfg?.direct_mode)
      const currentUpstream = (currentCfg?.upstream_proxy ?? '').trim()

      let changed = false
      if (!currentCfg || currentDirect !== targetDirectMode || currentUpstream !== targetUpstreamProxy) {
        const applyRes = await this.applyGoConfig(info.controlPort, {
          direct_mode: targetDirectMode,
          upstream_proxy: targetUpstreamProxy,
        })
        if (!applyRes.ok) {
          this.noteCode = 'syncFailed'
          this.noteDetail = applyRes.error ?? 'Failed to apply upstream proxy config'
          this.emitChanged()
          return { state: this.getState(), changed: false }
        }
        changed = true
      }

      if (generation !== this.syncGeneration) {
        return { state: this.getState(), changed: false }
      }
      const prevMode = this.appliedMode
      const prevUpstream = this.appliedUpstreamProxy
      const prevDirect = this.appliedDirectMode
      this.appliedMode = nextMode
      this.appliedUpstreamProxy = displayUpstreamProxy
      this.appliedDirectMode = targetDirectMode
      this.appliedCacheDirty = false

      if (
        changed ||
        prevMode !== nextMode ||
        prevUpstream !== displayUpstreamProxy ||
        prevDirect !== targetDirectMode ||
        prevNoteCode !== this.noteCode ||
        prevNoteDetail !== this.noteDetail
      ) {
        this.emitChanged()
      }
      return { state: this.getState(), changed }
    }

    const promise = run().finally(() => {
      if (this.inFlightSync === promise) {
        this.inFlightSync = null
      }
    })
    this.inFlightSync = promise
    return promise
  }

  private tryConsumeSeededStartup(
    generation: number,
    info: EngineInfo,
    now: number,
  ): ManagedProxySyncResult | null {
    const seeded = this.seededSpawnState
    this.seededSpawnState = null
    if (
      !seeded ||
      seeded.generation !== generation ||
      seeded.proxyPort !== info.proxyPort ||
      seeded.controlPort !== info.controlPort ||
      now - seeded.checkedAt > SEEDED_STARTUP_MAX_AGE_MS
    ) {
      return null
    }
    this.lastCheckedAt = seeded.checkedAt
    this.resolvedProxyUrl = seeded.proxyUrl
    this.noteCode = null
    this.noteDetail = null
    this.appliedMode = 'system'
    this.appliedUpstreamProxy = seeded.proxyUrl
    this.appliedDirectMode = false
    this.appliedCacheDirty = false
    this.emitChanged()
    return { state: this.getState(), changed: false }
  }

  private resolveProxyNoteCode(resolved: ResolvedSystemProxy): ManagedProxyNoteCode | null {
    if (resolved.skippedSelfLoop && !resolved.found) {
      return 'selfLoopSkipped'
    }
    if (resolved.unsupportedScheme === 'socks4' && !resolved.found) {
      return 'unsupportedSocks4'
    }
    return null
  }

  private commitFastPathUnchanged(
    prevNoteCode: ManagedProxyNoteCode | null,
    prevNoteDetail: string | null,
    nextNoteCode: ManagedProxyNoteCode | null,
    nextNoteDetail: string | null,
  ): ManagedProxySyncResult {
    this.noteCode = nextNoteCode
    this.noteDetail = nextNoteDetail
    if (prevNoteCode !== nextNoteCode || prevNoteDetail !== nextNoteDetail) {
      this.emitChanged()
    }
    return { state: this.getState(), changed: false }
  }

  private async resolveForGameTargets(selfPorts: number[]): Promise<ResolvedSystemProxy> {
    let lastSkippedSelf = false
    let lastUnsupported: string | null = null
    let lastRaw = ''

    for (const targetUrl of SYSTEM_PROXY_PROBE_URLS) {
      try {
        const raw = await this.resolveProxyFn(targetUrl)
        const parsed = parseChromiumProxyResolution(raw, selfPorts)
        lastRaw = parsed.rawRule
        if (parsed.skippedSelfLoop) lastSkippedSelf = true
        if (parsed.unsupportedScheme) lastUnsupported = parsed.unsupportedScheme
        if (parsed.found && parsed.proxyUrl) {
          return {
            ...parsed,
            skippedSelfLoop: parsed.skippedSelfLoop || lastSkippedSelf,
          }
        }
      } catch {
        // Try next probe URL
      }
    }

    return {
      found: false,
      proxyUrl: null,
      rawRule: lastRaw,
      skippedSelfLoop: lastSkippedSelf,
      unsupportedScheme: lastUnsupported,
    }
  }

  private async fetchGoConfig(controlPort: number): Promise<GoConfigSnippet | null> {
    try {
      const resp = await this.fetchFn(`http://127.0.0.1:${controlPort}/api/config`, {
        signal: AbortSignal.timeout(3000),
      })
      if (!resp.ok) return null
      const json = (await resp.json()) as { config?: GoConfigSnippet }
      return json?.config ?? null
    } catch {
      return null
    }
  }

  private async detectCommonUpstreamProxy(controlPort: number): Promise<{ found: boolean; primary: string }> {
    try {
      const resp = await this.fetchFn(`http://127.0.0.1:${controlPort}/api/upstream/detect`, {
        signal: AbortSignal.timeout(4000),
      })
      if (!resp.ok) return { found: false, primary: '' }
      const json = (await resp.json()) as GoUpstreamDetectSnippet
      const primary = typeof json?.primary === 'string' ? json.primary.trim() : ''
      return {
        found: Boolean(json?.found) && primary.length > 0,
        primary,
      }
    } catch {
      return { found: false, primary: '' }
    }
  }

  private async applyGoConfig(
    controlPort: number,
    patch: { direct_mode: boolean; upstream_proxy: string },
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const resp = await this.fetchFn(`http://127.0.0.1:${controlPort}/api/config/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(5000),
      })
      if (!resp.ok) {
        const text = await resp.text().catch(() => '')
        return { ok: false, error: text || `HTTP ${resp.status}` }
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private async refreshAppliedSnapshotFromEngine(controlPort: number): Promise<void> {
    const cfg = await this.fetchGoConfig(controlPort)
    if (!cfg) return
    const direct = Boolean(cfg.direct_mode)
    const upstream = (cfg.upstream_proxy ?? '').trim()
    this.appliedDirectMode = direct
    this.appliedUpstreamProxy = upstream
    if (direct) {
      this.appliedMode = 'direct'
    } else if (!upstream || upstream.toLowerCase() === 'auto') {
      this.appliedMode = 'auto'
    } else {
      this.appliedMode = 'custom'
    }
  }
}
