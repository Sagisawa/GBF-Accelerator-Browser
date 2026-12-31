import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { redactDiagnosticsText } from '@shared/diagnostics'
import type { CacheDirRiskInfo, EngineInfo } from '@shared/types'
import { writeJsonAtomic } from './atomicFile'
import { assessCacheDirRisk, isCacheDirBlockedRisk } from './cacheDirSafety'
import { discoverEngineBootstrapConfigAsync } from './cacheDiscovery'
import { loadAndVerifyLocalCa, type LocalCaBundle } from './certVerifier'
import type { DiagnosticsSink } from './diagnostics'

interface GoStatusSnippet {
  engine?: string
  version?: string
  managed?: boolean
  listen_port?: number
  control_port?: number
  cache?: {
    cache_dir?: string
  }
}

export async function probeRunningEngine(controlPort: number): Promise<GoStatusSnippet | null> {
  try {
    const resp = await fetch(`http://127.0.0.1:${controlPort}/api/status`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as GoStatusSnippet
    if (data.engine === 'go' && typeof data.listen_port === 'number') {
      return data
    }
    return null
  } catch {
    return null
  }
}

export async function isTcpPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    socket.setTimeout(500)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
    socket.once('timeout', () => {
      socket.destroy()
      resolve(false)
    })
  })
}

async function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', () => resolve(false))
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolve(true))
    })
  })
}

async function allocateFreePort(preferred: number, exclude?: number): Promise<number> {
  if (preferred !== exclude && (await isPortAvailable(preferred))) {
    return preferred
  }
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => {
        if (port && port !== exclude) {
          resolve(port)
        } else {
          reject(new Error('Failed to allocate free loopback port'))
        }
      })
    })
  })
}

class WatchStdinUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WatchStdinUnsupportedError'
  }
}

class ManagedFlagUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ManagedFlagUnsupportedError'
  }
}

export function isUnsupportedWatchStdinStderr(stderr: string): boolean {
  return /flag provided but not defined:\s*-watch-stdin/i.test(stderr)
}

export function isUnsupportedManagedFlagStderr(stderr: string): boolean {
  return /flag provided but not defined:\s*-managed/i.test(stderr)
}

export interface FastProbeResult {
  ok: true
  sha256?: string
}

/**
 * Lightweight liveness probe that reads the in-memory Go config endpoint
 * (~5 ms) and avoids both macOS `networksetup` (`/api/status`) and macOS
 * Keychain `security` CLI (`/api/cert/status`).
 */
export async function probeConfigReady(
  controlPort: number,
  timeoutMs = 1000,
): Promise<FastProbeResult | null> {
  try {
    const resp = await fetch(`http://127.0.0.1:${controlPort}/api/config`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!resp.ok) return null
    const body = (await resp.json()) as { ok?: unknown; config?: unknown }
    if (
      body &&
      typeof body.config === 'object' &&
      body.config !== null &&
      !Array.isArray(body.config)
    ) {
      return { ok: true }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Lightweight liveness probe that does not touch the system proxy
 * (unlike /api/status, which calls networksetup on macOS).
 */
export async function probeCertStatus(
  controlPort: number,
  timeoutMs = 1000,
): Promise<FastProbeResult | null> {
  try {
    const resp = await fetch(`http://127.0.0.1:${controlPort}/api/cert/status`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!resp.ok) return null
    const body = (await resp.json()) as { ok?: unknown; sha256?: unknown }
    if (body?.ok === false || typeof body?.sha256 !== 'string' || !body.sha256.trim()) {
      return null
    }
    return { ok: true, sha256: body.sha256 }
  } catch {
    return null
  }
}

export interface InitialUpstreamSeed {
  directMode: boolean
  upstreamProxy: string
  /** Optional check so EngineManager can verify against dynamically allocated ports. */
  isSelfLoopForPorts?: (ports: readonly number[]) => boolean
  /** Called only after the spawned Go sidecar boots successfully with this seeded config. */
  onApplied?: (ports: { proxyPort: number; controlPort: number }) => void
}

export interface EngineManagerDeps {
  spawnFn?: typeof spawn
  probeFn?: typeof probeRunningEngine
  allocateFreePortFn?: typeof allocateFreePort
  loadCaFn?: typeof loadAndVerifyLocalCa
  isTcpPortOpenFn?: typeof isTcpPortOpen
  /** Opt-in TCP check before the initial attach probe on port 8125. */
  attachPortCheckFn?: typeof isTcpPortOpen
  readyTimeoutMs?: number
  /** Grace window before falling back from fastProbeFn to /api/status while port is still closed. */
  fastProbeFallbackDelayMs?: number
  /** Opt-in fast probe; when omitted the manager keeps the legacy probe only. */
  fastProbeFn?: typeof probeCertStatus
  /** Optional background status fetch used to fill in details the fast probe lacks. */
  statusDetailFn?: typeof probeRunningEngine
  /** Optional pre-spawn OS upstream proxy resolver to seed `engine/config.json` before boot. */
  resolveInitialUpstreamFn?: (selfPorts: readonly number[]) => Promise<InitialUpstreamSeed | null>
  /** Timeout guard (ms) so slow WPAD/PAC proxy resolution never stalls engine spawn. */
  initialUpstreamTimeoutMs?: number
}

export interface EngineManagerRuntimeEnv {
  isPackaged?: boolean
  platform?: NodeJS.Platform
  execPath?: string
  fsReaddirSync?: (p: string) => string[]
  fsRealpathSync?: (p: string) => string
  fsExistsSync?: (p: string) => boolean
  fsStatSync?: (p: string) => { isDirectory(): boolean; isFile(): boolean }
}

function hasChildExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

export class EngineManager {
  private child: ChildProcess | null = null
  private info: EngineInfo
  private readonly userDataDir: string
  private readonly resourcesPath?: string
  private readonly appRootDir?: string
  private readonly runtimeEnv?: EngineManagerRuntimeEnv
  private readonly spawnFn: typeof spawn
  private readonly probeFn: typeof probeRunningEngine
  private readonly allocateFreePortFn: typeof allocateFreePort
  private readonly loadCaFn: typeof loadAndVerifyLocalCa
  private readonly isTcpPortOpenFn: typeof isTcpPortOpen
  private readonly attachPortCheckFn?: typeof isTcpPortOpen
  private readonly readyTimeoutMs: number
  private readonly fastProbeFallbackDelayMs: number
  private readonly fastProbeFn?: typeof probeCertStatus
  private readonly statusDetailFn?: typeof probeRunningEngine
  private readonly resolveInitialUpstreamFn?: (
    selfPorts: readonly number[],
  ) => Promise<InitialUpstreamSeed | null>
  private readonly initialUpstreamTimeoutMs: number
  private readonly diagnosticsSink?: DiagnosticsSink
  private cachedCaBundle: { key: string; bundle: LocalCaBundle } | null = null
  private caFetchInFlight: { key: string; promise: Promise<LocalCaBundle> } | null = null
  private startPromise: Promise<EngineInfo> | null = null
  private bootstrapDispatchedPromise: Promise<void> | null = null
  private resolveBootstrapDispatched: (() => void) | null = null
  private spawnedControlPort: number | null = null
  private stopping = false
  private lifecycleEpoch = 0
  private startSeq = 0
  private readonly exitedChildren = new WeakSet<ChildProcess>()
  /** Memoized teardown so concurrent stop() callers await the real child exit. */
  private stopPromise: Promise<void> | null = null
  private unexpectedExitHandler:
    | ((details: { code: number | null; signal: string | null }) => void)
    | null = null
  private infoChangedHandler: ((info: EngineInfo) => void) | null = null

  constructor(options: {
    userDataDir: string
    resourcesPath?: string
    appRootDir?: string
    runtimeEnv?: EngineManagerRuntimeEnv
    diagnosticsSink?: DiagnosticsSink
    deps?: EngineManagerDeps
  }) {
    this.userDataDir = options.userDataDir
    this.resourcesPath = options.resourcesPath
    this.appRootDir = options.appRootDir
    this.runtimeEnv = options.runtimeEnv
    this.spawnFn = options.deps?.spawnFn ?? spawn
    this.probeFn = options.deps?.probeFn ?? probeRunningEngine
    this.allocateFreePortFn = options.deps?.allocateFreePortFn ?? allocateFreePort
    this.loadCaFn = options.deps?.loadCaFn ?? loadAndVerifyLocalCa
    this.isTcpPortOpenFn = options.deps?.isTcpPortOpenFn ?? isTcpPortOpen
    this.attachPortCheckFn = options.deps?.attachPortCheckFn
    this.readyTimeoutMs = options.deps?.readyTimeoutMs ?? 12_000
    this.fastProbeFallbackDelayMs = options.deps?.fastProbeFallbackDelayMs ?? 1_500
    this.fastProbeFn = options.deps?.fastProbeFn
    this.statusDetailFn = options.deps?.statusDetailFn
    this.resolveInitialUpstreamFn = options.deps?.resolveInitialUpstreamFn
    this.initialUpstreamTimeoutMs = options.deps?.initialUpstreamTimeoutMs ?? 300
    this.diagnosticsSink = options.diagnosticsSink
    this.info = {
      mode: 'unavailable',
      managed: false,
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: null,
      baseDir: path.join(this.userDataDir, 'engine'),
      detectedCacheDir: '',
      cacheSource: '',
      caFingerprint256: null,
      error: null,
    }
  }

  getInfo(): EngineInfo {
    return { ...this.info }
  }

  setOnInfoChanged(handler: ((info: EngineInfo) => void) | null): void {
    this.infoChangedHandler = handler
  }

  private emitInfoChanged(): void {
    this.infoChangedHandler?.(this.getInfo())
  }

  setCaFingerprint(sha256: string | null): void {
    if (this.info.caFingerprint256 === sha256) return
    this.info.caFingerprint256 = sha256
    this.emitInfoChanged()
  }

  updateDetectedCacheDir(cacheDir: string): void {
    const trimmed = cacheDir.trim()
    if (!trimmed || this.info.detectedCacheDir === trimmed) return
    this.info.detectedCacheDir = trimmed
    this.emitInfoChanged()
  }

  private assessCacheDirRisk(cacheDir: string): CacheDirRiskInfo | null {
    if (!this.runtimeEnv?.isPackaged || !this.runtimeEnv.execPath) {
      return null
    }
    return assessCacheDirRisk({
      cacheDir,
      isPackaged: true,
      platform: this.runtimeEnv.platform ?? process.platform,
      execPath: this.runtimeEnv.execPath,
      userDataDir: this.userDataDir,
      fsReaddirSync: this.runtimeEnv.fsReaddirSync,
      fsRealpathSync: this.runtimeEnv.fsRealpathSync,
      fsExistsSync: this.runtimeEnv.fsExistsSync,
      fsStatSync: this.runtimeEnv.fsStatSync,
    })
  }

  async getOrLoadPinnedCa(options?: {
    forceRefresh?: boolean
    proxyPort?: number
    controlPort?: number
  }): Promise<LocalCaBundle> {
    const proxyPort = options?.proxyPort ?? this.info.proxyPort
    const controlPort = options?.controlPort ?? this.info.controlPort
    const key = `${proxyPort}:${controlPort}`

    if (!options?.forceRefresh) {
      if (this.cachedCaBundle?.key === key) {
        return this.cachedCaBundle.bundle
      }
      if (this.caFetchInFlight?.key === key) {
        return this.caFetchInFlight.promise
      }
    }

    const promise = this.loadCaFn(proxyPort, controlPort).then((bundle) => {
      if (this.caFetchInFlight === entry && !this.stopping) {
        this.cachedCaBundle = { key, bundle }
        const changed = this.info.caFingerprint256 !== bundle.sha256
        this.info.caFingerprint256 = bundle.sha256
        if (changed) {
          this.emitInfoChanged()
        }
      }
      return bundle
    })

    const entry = { key, promise }
    this.caFetchInFlight = entry
    try {
      return await promise
    } finally {
      if (this.caFetchInFlight === entry) {
        this.caFetchInFlight = null
      }
    }
  }

  private async readExistingConfig(cfgPath: string): Promise<Record<string, unknown>> {
    try {
      const raw = await fs.promises.readFile(cfgPath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
      return {}
    } catch {
      return {}
    }
  }

  private markBootstrapDispatched(): void {
    const resolve = this.resolveBootstrapDispatched
    this.resolveBootstrapDispatched = null
    resolve?.()
  }

  /**
   * Waits briefly for the initial engine dispatch decision (either sidecar
   * `spawn()` fired, an external control port was detected, or startup settled)
   * so Go warm-up overlaps window creation without delaying attached mode.
   */
  async waitForBootstrapDispatch(timeoutMs = 150): Promise<void> {
    const pending = this.bootstrapDispatchedPromise
    if (!pending) return
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      await Promise.race([
        pending,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) {
        clearTimeout(timer)
      }
    }
  }

  /**
   * Memoized start so callers can await the same boot attempt from different
   * places (bootstrap, profile runtime) without spawning twice.
   */
  start(): Promise<EngineInfo> {
    if (!this.startPromise) {
      const startId = ++this.startSeq
      const expectedEpoch = this.lifecycleEpoch
      this.bootstrapDispatchedPromise = new Promise<void>((resolve) => {
        this.resolveBootstrapDispatched = resolve
      })
      const promise = this.startInternal(startId, expectedEpoch).catch((err) => {
        if (this.startSeq === startId) {
          this.markBootstrapDispatched()
          this.bootstrapDispatchedPromise = null
        }
        // Allow an explicit retry after a failed attempt without clearing a newer start().
        if (this.startPromise === promise) {
          this.startPromise = null
        }
        throw err
      })
      this.startPromise = promise
    }
    return this.startPromise
  }

  /** Notified when a spawned engine exits without an explicit stop(). */
  setOnUnexpectedExit(
    handler: (details: { code: number | null; signal: string | null }) => void,
  ): void {
    this.unexpectedExitHandler = handler
  }

  /** Resolves with the final engine info even when startup failed. */
  async ready(): Promise<EngineInfo> {
    try {
      return await this.start()
    } catch {
      return this.getInfo()
    }
  }

  private isStartSuperseded(expectedEpoch: number): boolean {
    return this.stopping || this.lifecycleEpoch !== expectedEpoch
  }

  private assertStartActive(expectedEpoch: number, message = 'Engine stopped during startup'): void {
    if (this.isStartSuperseded(expectedEpoch)) {
      throw new Error(message)
    }
  }

  private async startInternal(startId: number, expectedEpoch: number): Promise<EngineInfo> {
    while (this.stopPromise) {
      await this.stopPromise
      if (this.lifecycleEpoch !== expectedEpoch) {
        throw new Error('Engine stopped during startup')
      }
    }
    if (this.lifecycleEpoch !== expectedEpoch) {
      throw new Error('Engine stopped during startup')
    }
    this.stopping = false
    this.cachedCaBundle = null
    this.caFetchInFlight = null
    let cancelInitialUpstream: () => void = () => {}
    try {
      const engineBaseDir = path.join(this.userDataDir, 'engine')
      const cfgPath = path.join(engineBaseDir, 'config.json')

      // Probe running instance and read persisted engine config before any drive scan
      let running: GoStatusSnippet | null
      let existingCfg: Record<string, unknown>
      if (this.attachPortCheckFn) {
        const [controlPortOccupied, cfg] = await Promise.all([
          this.attachPortCheckFn(8125),
          this.readExistingConfig(cfgPath),
        ])
        existingCfg = cfg
        this.assertStartActive(expectedEpoch)
        if (controlPortOccupied) {
          // Attached mode may call /api/status (slow networksetup on macOS),
          // so unblock window creation before running the attach probe.
          this.markBootstrapDispatched()
          running = await this.probeFn(8125)
        } else {
          running = null
        }
      } else {
        ;[running, existingCfg] = await Promise.all([
          this.probeFn(8125),
          this.readExistingConfig(cfgPath),
        ])
      }

      // 1. Check if a standalone GBF-Accelerator instance is already running on 8125
      if (running && typeof running.listen_port === 'number') {
        this.assertStartActive(expectedEpoch)
        const attachedCacheDir = running.cache?.cache_dir
        const bootstrap = await discoverEngineBootstrapConfigAsync({
          userDataDir: this.userDataDir,
          resourcesPath: this.resourcesPath,
          appRootDir: this.appRootDir,
          skipHeuristicScan: Boolean(attachedCacheDir),
        })
        this.assertStartActive(expectedEpoch)
        this.info = {
          mode: 'attached',
          managed: false,
          proxyPort: running.listen_port,
          controlPort: running.control_port ?? 8125,
          binaryPath: bootstrap.binaryPath,
          baseDir: engineBaseDir,
          detectedCacheDir: attachedCacheDir ?? bootstrap.cacheDir,
          cacheSource: 'attached-instance',
          caFingerprint256: null,
          error: null,
        }
        this.emitInfoChanged()
        if (this.diagnosticsSink?.isEnabled()) {
          const attachedRisk = this.assessCacheDirRisk(this.info.detectedCacheDir)
          if (attachedRisk) {
            this.diagnosticsSink({
              category: 'engine',
              event: 'cache-dir-install-risk',
              data: {
                mode: 'attached',
                riskKind: attachedRisk.kind,
                persistedConfig: false,
              },
            })
          }
        }
        this.diagnosticsSink?.({
          category: 'engine',
          event: 'engine-ready',
          data: {
            mode: 'attached',
            version: running.version ?? null,
            proxyPort: running.listen_port,
            controlPort: running.control_port ?? 8125,
          },
        })
        return this.getInfo()
      }

      const persistedCacheDir =
        typeof existingCfg.cache_dir === 'string' && existingCfg.cache_dir.trim().length > 0
          ? existingCfg.cache_dir.trim()
          : null

      // Start OS proxy pre-resolution concurrently with cache discovery and port allocation
      // so Go boots directly with the active system proxy without an extra config/apply rebuild.
      const initialUpstreamPromise: Promise<InitialUpstreamSeed | null> =
        this.resolveInitialUpstreamFn
          ? new Promise<InitialUpstreamSeed | null>((resolve) => {
              let settled = false
              const finish = (value: InitialUpstreamSeed | null) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                resolve(value)
              }
              cancelInitialUpstream = () => finish(null)
              const timer = setTimeout(() => finish(null), this.initialUpstreamTimeoutMs)
              timer.unref?.()
              void Promise.resolve()
                .then(() => this.resolveInitialUpstreamFn!([8124, 8125]))
                .then((seed) => finish(seed ?? null))
                .catch(() => finish(null))
            })
          : Promise.resolve(null)

      const bootstrap = await discoverEngineBootstrapConfigAsync({
        userDataDir: this.userDataDir,
        resourcesPath: this.resourcesPath,
        appRootDir: this.appRootDir,
        skipHeuristicScan: Boolean(persistedCacheDir),
      })
      let effectiveCacheDir = persistedCacheDir ?? bootstrap.cacheDir
      let effectiveCacheSource = persistedCacheDir ? 'persisted-config' : bootstrap.cacheSource
      if (!persistedCacheDir) {
        const discoveredRisk = this.assessCacheDirRisk(effectiveCacheDir)
        if (discoveredRisk && isCacheDirBlockedRisk(discoveredRisk)) {
          effectiveCacheDir = path.join(this.userDataDir, 'cache', 'gbf', 'https')
          effectiveCacheSource = 'default-userdata'
          this.diagnosticsSink?.({
            category: 'engine',
            event: 'cache-dir-discovery-fallback',
            data: {
              riskKind: discoveredRisk.kind,
              originalSource: bootstrap.cacheSource,
            },
          })
        }
      }
      if (this.diagnosticsSink?.isEnabled()) {
        const activeRisk = this.assessCacheDirRisk(effectiveCacheDir)
        if (activeRisk) {
          this.diagnosticsSink({
            category: 'engine',
            event: 'cache-dir-install-risk',
            data: {
              mode: 'spawned',
              riskKind: activeRisk.kind,
              persistedConfig: Boolean(persistedCacheDir),
            },
          })
        }
      }

      this.diagnosticsSink?.({
        category: 'engine',
        event: 'bootstrap-summary',
        data: {
          binary: bootstrap.binaryPath ? path.basename(bootstrap.binaryPath) : null,
          binaryExists: Boolean(bootstrap.binaryPath && fs.existsSync(bootstrap.binaryPath)),
          baseDir: path.basename(engineBaseDir),
          cacheDir: path.basename(effectiveCacheDir),
          cacheSource: effectiveCacheSource,
          persistedConfig: Boolean(persistedCacheDir),
          attachedInstance: Boolean(running),
        },
      })

      // 2. Spawn managed Go Sidecar (prefer -watch-stdin, fallback without it for v2.6.0)
      if (!bootstrap.binaryPath) {
        if (this.startSeq === startId) {
          this.startPromise = null
          this.info = {
            ...this.info,
            mode: 'unavailable',
            managed: false,
            detectedCacheDir: effectiveCacheDir,
            cacheSource: effectiveCacheSource,
            error: 'GBF_Accelerator binary not found; please start it manually or set GBF_ACCELERATOR_BIN',
          }
          this.emitInfoChanged()
        }
        return this.getInfo()
      }

      this.assertStartActive(expectedEpoch, 'Engine stopped before spawning sidecar')

      this.info = {
        ...this.info,
        mode: 'unavailable',
        managed: false,
        binaryPath: bootstrap.binaryPath,
        baseDir: engineBaseDir,
        detectedCacheDir: effectiveCacheDir,
        cacheSource: effectiveCacheSource,
        error: null,
      }

      try {
        const proxyPort = await this.allocateFreePortFn(8124)
        const controlPort = await this.allocateFreePortFn(8125, proxyPort)
        const [rawInitialUpstream] = await Promise.all([
          initialUpstreamPromise,
          fs.promises.mkdir(engineBaseDir, { recursive: true }),
          fs.promises.mkdir(effectiveCacheDir, { recursive: true }),
        ])
        const initialUpstream =
          rawInitialUpstream && !rawInitialUpstream.isSelfLoopForPorts?.([proxyPort, controlPort])
            ? rawInitialUpstream
            : null

        // Seed initial settings on first launch, and ALWAYS disable system-global side effects
        const mergedCfg: Record<string, unknown> = {
          listen_host: '127.0.0.1',
          allow_lan: false,
          upstream_proxy: bootstrap.upstreamProxy,
          direct_mode: bootstrap.directMode,
          cache_dir: effectiveCacheDir,
          enable_ram_cache: bootstrap.enableRamCache,
          ram_cache_max_mb: bootstrap.ramCacheMaxMb,
          enable_browser_cache: true,
          enable_auto_repair: true,
          enable_prefetch: bootstrap.enablePrefetch,
          enable_ram_warmup: bootstrap.enableRamWarmup,
          ram_warmup_max_items: bootstrap.ramWarmupMaxItems,
          verify_upstream_tls: bootstrap.verifyUpstreamTls,
          shimakaze_mode: bootstrap.shimakazeMode,
          enable_api_telemetry: true,
          ...existingCfg,
          ...(initialUpstream
            ? {
                direct_mode: initialUpstream.directMode,
                upstream_proxy: initialUpstream.upstreamProxy,
              }
            : {}),
          // Managed sidecar invariants
          listen_port: proxyPort,
          control_port: controlPort,
          clean_zombies: false,
          auto_system_proxy: false,
          auto_start: false,
        }
        this.assertStartActive(expectedEpoch, 'Engine stopped before writing engine config')
        await writeJsonAtomic(cfgPath, mergedCfg)

        this.diagnosticsSink?.({
          category: 'engine',
          event: 'config-written',
          data: {
            config: path.basename(cfgPath),
            proxyPort,
            controlPort,
            cacheDir: path.basename(effectiveCacheDir),
            hasUpstreamProxy: Boolean(mergedCfg.upstream_proxy),
            seededInitialUpstream: Boolean(initialUpstream),
            cleanZombies: false,
            autoSystemProxy: false,
            autoStart: false,
          },
        })

        let readyStatus: GoStatusSnippet
        let launchedWithManaged = true
        try {
          readyStatus = await this.spawnSidecarAndWait(
            bootstrap.binaryPath,
            engineBaseDir,
            proxyPort,
            controlPort,
            { useWatchStdin: true, useManaged: true },
            expectedEpoch,
          )
        } catch (err) {
          if (!this.isStartSuperseded(expectedEpoch) && err instanceof ManagedFlagUnsupportedError) {
            console.warn('[EngineManager] Binary does not support -managed; retrying without it')
            launchedWithManaged = false
            try {
              readyStatus = await this.spawnSidecarAndWait(
                bootstrap.binaryPath,
                engineBaseDir,
                proxyPort,
                controlPort,
                { useWatchStdin: true, useManaged: false },
                expectedEpoch,
              )
            } catch (retryErr) {
              if (
                !this.isStartSuperseded(expectedEpoch) &&
                retryErr instanceof WatchStdinUnsupportedError
              ) {
                console.warn(
                  '[EngineManager] Binary does not support -watch-stdin; retrying without it',
                )
                readyStatus = await this.spawnSidecarAndWait(
                  bootstrap.binaryPath,
                  engineBaseDir,
                  proxyPort,
                  controlPort,
                  { useWatchStdin: false, useManaged: false },
                  expectedEpoch,
                )
              } else {
                throw retryErr
              }
            }
          } else if (
            !this.isStartSuperseded(expectedEpoch) &&
            err instanceof WatchStdinUnsupportedError
          ) {
            console.warn('[EngineManager] Binary does not support -watch-stdin; retrying without it')
            launchedWithManaged = false
            readyStatus = await this.spawnSidecarAndWait(
              bootstrap.binaryPath,
              engineBaseDir,
              proxyPort,
              controlPort,
              { useWatchStdin: false, useManaged: false },
              expectedEpoch,
            )
          } else {
            throw err
          }
        }

        this.assertStartActive(expectedEpoch)

        const isManagedSidecar = launchedWithManaged && readyStatus.managed !== false
        this.info = {
          mode: 'spawned',
          managed: isManagedSidecar,
          proxyPort,
          controlPort,
          binaryPath: bootstrap.binaryPath,
          baseDir: engineBaseDir,
          detectedCacheDir: readyStatus.cache?.cache_dir ?? effectiveCacheDir,
          cacheSource: effectiveCacheSource,
          caFingerprint256: null,
          error: null,
        }
        initialUpstream?.onApplied?.({ proxyPort, controlPort })
        this.emitInfoChanged()
        this.diagnosticsSink?.({
          category: 'engine',
          event: 'engine-ready',
          data: {
            mode: 'spawned',
            managed: isManagedSidecar,
            version: readyStatus.version ?? null,
            proxyPort,
            controlPort,
          },
        })
        return this.getInfo()
      } catch (err) {
        if (this.startSeq === startId) {
          this.info = {
            ...this.info,
            mode: 'unavailable',
            managed: false,
            error: err instanceof Error ? err.message : String(err),
          }
          this.emitInfoChanged()
        }
        throw err
      }
    } finally {
      cancelInitialUpstream()
      if (this.startSeq === startId) {
        this.markBootstrapDispatched()
      }
    }
  }

  private async spawnSidecarAndWait(
    binaryPath: string,
    engineBaseDir: string,
    proxyPort: number,
    controlPort: number,
    flags: { useWatchStdin: boolean; useManaged: boolean },
    expectedEpoch: number,
  ): Promise<GoStatusSnippet> {
    const { useWatchStdin, useManaged } = flags
    const args = ['-nogui']
    if (useWatchStdin) {
      args.push('-watch-stdin')
    }
    if (useManaged) {
      args.push('-managed')
    }
    args.push(
      '-base-dir',
      engineBaseDir,
      '-proxy-port',
      String(proxyPort),
      '-control-port',
      String(controlPort),
    )

    let binaryExists = false
    let binaryMode: string | null = null
    try {
      const stat = fs.statSync(binaryPath)
      binaryExists = stat.isFile()
      binaryMode = `0o${(stat.mode & 0o777).toString(8)}`
    } catch {
      binaryExists = false
    }

    this.diagnosticsSink?.({
      category: 'engine',
      event: 'spawn-attempt',
      data: {
        binary: path.basename(binaryPath),
        cwd: path.basename(path.dirname(binaryPath)),
        binaryExists,
        binaryMode,
        args: args.map((arg) => (arg === engineBaseDir ? '<base-dir>' : arg)),
        proxyPort,
        controlPort,
        useWatchStdin,
        useManaged,
      },
    })

    // A port that is already open belongs to some other engine; the fast probe
    // must not attribute it to the child we are about to spawn.
    const portWasFreeBeforeSpawn = this.fastProbeFn
      ? !(await this.isTcpPortOpenFn(controlPort))
      : true

    this.assertStartActive(expectedEpoch, 'Engine stopped before spawning sidecar')

    this.spawnedControlPort = controlPort
    const child = this.spawnFn(binaryPath, args, {
      cwd: path.dirname(binaryPath),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.child = child
    let startupSettled = false
    this.diagnosticsSink?.({
      category: 'engine',
      event: 'spawn-started',
      data: { pid: child.pid ?? null, useWatchStdin, useManaged },
    })
    this.markBootstrapDispatched()

    let stderrTail = ''
    let stdoutTail = ''
    let spawnError = ''
    let stderrClosed = !child.stderr
    let childClosed = false
    let childExited = false
    const exitWaiters = new Set<() => void>()
    const markChildExited = () => {
      childExited = true
      for (const resolve of exitWaiters) resolve()
      exitWaiters.clear()
    }
    const stderrFlushWaiters = new Set<() => void>()
    const markStderrFlushed = () => {
      stderrClosed = true
      for (const resolve of stderrFlushWaiters) resolve()
      stderrFlushWaiters.clear()
    }
    child.stderr?.once('end', markStderrFlushed)
    child.stderr?.once('close', markStderrFlushed)
    child.once('close', () => {
      this.exitedChildren.add(child)
      childClosed = true
      markChildExited()
      markStderrFlushed()
    })
    child.once('error', (error) => {
      spawnError = error instanceof Error ? error.message : String(error)
      this.diagnosticsSink?.({
        category: 'error',
        event: 'engine-spawn-error',
        message: spawnError,
      })
    })
    child.once('exit', (code, signal) => {
      this.exitedChildren.add(child)
      markChildExited()
      this.diagnosticsSink?.({
        category: 'engine',
        event: 'engine-exit',
        data: {
          code,
          signal,
          stdoutTail: stdoutTail ? redactDiagnosticsText(stdoutTail) : '',
        },
      })
      if (
        this.stopping ||
        this.lifecycleEpoch !== expectedEpoch ||
        this.child !== child ||
        !startupSettled
      ) {
        return
      }
      // Unexpected exit: drop the memoized start so recovery can respawn.
      this.child = null
      this.spawnedControlPort = null
      this.startPromise = null
      this.markBootstrapDispatched()
      this.bootstrapDispatchedPromise = null
      this.cachedCaBundle = null
      this.caFetchInFlight = null
      this.info = {
        ...this.info,
        mode: 'unavailable',
        managed: false,
        caFingerprint256: null,
        error: `engine exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'})`,
      }
      this.emitInfoChanged()
      this.diagnosticsSink?.({
        category: 'error',
        event: 'engine-crashed',
        message: this.info.error ?? 'engine exited unexpectedly',
        data: { code, signal },
      })
      this.unexpectedExitHandler?.({ code, signal })
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000)
    })
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutTail = (stdoutTail + chunk.toString('utf8')).slice(-2000)
    })

    const probeDelaysMs = [25, 35, 50, 75, 100, 150]
    let probeAttempt = 0
    const probeStartedAtMs = Date.now()
    const deadline = probeStartedAtMs + this.readyTimeoutMs
    let readyStatus: GoStatusSnippet | null = null
    let probeAttempts = 0
    let lastProbeError = ''
    let openPortFastProbeMisses = 0
    while (Date.now() < deadline) {
      if (this.isStartSuperseded(expectedEpoch)) {
        if (this.child === child) {
          await this.stop()
        }
        throw new Error('Engine stopped during startup probe')
      }
      if (hasChildExited(child) || childExited) {
        if (!stderrClosed && !childClosed) {
          await new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(timer)
              stderrFlushWaiters.delete(finish)
              resolve()
            }
            const timer = setTimeout(finish, 100)
            stderrFlushWaiters.add(finish)
          })
        } else {
          await new Promise<void>((r) => setImmediate(r))
        }
        const stderrText = stderrTail ? redactDiagnosticsText(stderrTail) : '<empty>'
        const stdoutText = stdoutTail ? redactDiagnosticsText(stdoutTail) : '<empty>'
        const exitDesc =
          child.exitCode !== null
            ? `code ${child.exitCode}`
            : child.signalCode !== null
              ? `signal ${child.signalCode}`
              : 'unknown exit'
        const msg = `Go sidecar exited prematurely with ${exitDesc}: stderr: ${stderrText}; stdout: ${stdoutText}${spawnError ? `; spawnError: ${spawnError}` : ''}`
        if (this.child === child) {
          this.child = null
          this.spawnedControlPort = null
        }
        if (useWatchStdin && isUnsupportedWatchStdinStderr(stderrTail)) {
          throw new WatchStdinUnsupportedError(msg)
        }
        if (useManaged && isUnsupportedManagedFlagStderr(stderrTail)) {
          throw new ManagedFlagUnsupportedError(msg)
        }
        throw new Error(msg)
      }
      let shouldRunLegacyProbe = true
      if (this.fastProbeFn && portWasFreeBeforeSpawn) {
        const fast = await this.fastProbeFn(controlPort)
        if (fast) {
          openPortFastProbeMisses = 0
          if (await this.isTcpPortOpenFn(proxyPort)) {
            readyStatus = { engine: 'go', listen_port: proxyPort, control_port: controlPort }
            this.diagnosticsSink?.({
              category: 'engine',
              event: 'ready-by-fast-probe',
              data: { controlPort, proxyPort, elapsedMs: Date.now() - probeStartedAtMs },
            })
            if (this.statusDetailFn) {
              // Off the critical path: fill in version/cache details that
              // the fast probe does not expose.
              void this.statusDetailFn(controlPort)
                .then((detail) => {
                  if (!detail?.version) return
                  this.diagnosticsSink?.({
                    category: 'engine',
                    event: 'engine-version',
                    data: { version: detail.version, source: 'fast-probe' },
                  })
                })
                .catch(() => {})
            }
            break
          }
          // Control plane answered the fast probe; wait for the proxy port instead of calling /api/status.
          shouldRunLegacyProbe = false
        } else {
          const elapsedMs = Date.now() - probeStartedAtMs
          const controlPortOpen = await this.isTcpPortOpenFn(controlPort)
          openPortFastProbeMisses = controlPortOpen ? openPortFastProbeMisses + 1 : 0
          shouldRunLegacyProbe =
            openPortFastProbeMisses >= 2 || elapsedMs >= this.fastProbeFallbackDelayMs
        }
      }
      if (shouldRunLegacyProbe) {
        probeAttempts += 1
        try {
          readyStatus = await this.probeFn(controlPort)
        } catch (error) {
          lastProbeError = error instanceof Error ? error.message : String(error)
          readyStatus = null
        }
        if (readyStatus) break
      }
      const waitMs = probeDelaysMs[Math.min(probeAttempt, probeDelaysMs.length - 1)]
      probeAttempt += 1
      if (!childExited && !hasChildExited(child)) {
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer)
            exitWaiters.delete(finish)
            resolve()
          }
          const timer = setTimeout(finish, waitMs)
          exitWaiters.add(finish)
        })
      }
    }

    if (!readyStatus) {
      const tcpOpen = await this.isTcpPortOpenFn(controlPort)
      this.diagnosticsSink?.({
        category: 'engine',
        event: 'probe-summary',
        data: {
          attempts: probeAttempts,
          elapsedMs: Date.now() - probeStartedAtMs,
          readyTimeoutMs: this.readyTimeoutMs,
          controlPort,
          tcpOpen,
          lastError: lastProbeError ? redactDiagnosticsText(lastProbeError) : '',
          stderrTail: stderrTail ? redactDiagnosticsText(stderrTail) : '',
          stdoutTail: stdoutTail ? redactDiagnosticsText(stdoutTail) : '',
        },
      })
      if (tcpOpen && !hasChildExited(child) && !childExited && !this.isStartSuperseded(expectedEpoch)) {
        readyStatus = {
          engine: 'go',
          listen_port: proxyPort,
          control_port: controlPort,
        }
        this.diagnosticsSink?.({
          category: 'engine',
          event: 'ready-by-tcp',
          data: {
            proxyPort,
            controlPort,
            attempts: probeAttempts,
            elapsedMs: Date.now() - probeStartedAtMs,
          },
        })
      } else {
        if (this.lifecycleEpoch === expectedEpoch || this.child === child) {
          await this.stop()
        }
        const stderrText = stderrTail ? redactDiagnosticsText(stderrTail) : '<empty>'
        const stdoutText = stdoutTail ? redactDiagnosticsText(stdoutTail) : '<empty>'
        throw new Error(
          `Go sidecar did not become ready on 127.0.0.1:${controlPort} within ${this.readyTimeoutMs}ms; tcpOpen: ${tcpOpen}; stderr: ${stderrText}; stdout: ${stdoutText}${spawnError ? `; spawnError: ${spawnError}` : ''}${lastProbeError ? `; probeError: ${redactDiagnosticsText(lastProbeError)}` : ''}`,
        )
      }
    }
    startupSettled = true
    return readyStatus
  }

  async stop(): Promise<void> {
    // Always bump lifecycleEpoch & clear pending startPromise even when joining an
    // in-flight stopPromise, so a queued start() waiting on stopPromise is cancelled
    // instead of spawning after shutdown finishes awaiting stop().
    this.lifecycleEpoch += 1
    this.stopping = true
    this.cachedCaBundle = null
    this.caFetchInFlight = null
    this.startPromise = null
    this.markBootstrapDispatched()
    this.bootstrapDispatchedPromise = null
    if (this.stopPromise) return this.stopPromise
    this.stopPromise = this.performStop().finally(() => {
      this.stopPromise = null
    })
    return this.stopPromise
  }

  private async performStop(): Promise<void> {
    const quitControlPort = this.spawnedControlPort ?? this.info.controlPort
    this.spawnedControlPort = null
    if (!this.child) {
      return
    }
    const child = this.child
    this.child = null

    if (hasChildExited(child) || this.exitedChildren.has(child)) {
      return
    }

    // Best-effort control plane shutdown + stdin EOF signal
    try {
      await fetch(`http://127.0.0.1:${quitControlPort}/api/app/quit`, {
        method: 'POST',
        signal: AbortSignal.timeout(800),
      })
    } catch {
      // Ignore if control plane is already shutting down
    }

    try {
      child.stdin?.end()
    } catch {
      // Ignore
    }

    await new Promise<void>((resolve) => {
      if (hasChildExited(child) || this.exitedChildren.has(child)) {
        resolve()
        return
      }
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // Ignore
        }
        if (process.platform === 'win32') {
          resolve()
          return
        }
        // POSIX: escalate if the sidecar ignored SIGTERM.
        const killTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {
            // Ignore
          }
          resolve()
        }, 1500)
        killTimer.unref?.()
        child.once('exit', () => {
          clearTimeout(killTimer)
          resolve()
        })
      }, 2500)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}
