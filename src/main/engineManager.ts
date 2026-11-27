import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { EngineInfo } from '@shared/types'
import { discoverEngineBootstrapConfig } from './cacheDiscovery'
import { loadAndVerifyLocalCa, type LocalCaBundle } from './certVerifier'

interface GoStatusSnippet {
  engine?: string
  listen_port?: number
  control_port?: number
  cache?: {
    cache_dir?: string
  }
}

async function probeRunningEngine(controlPort: number): Promise<GoStatusSnippet | null> {
  try {
    const resp = await fetch(`http://127.0.0.1:${controlPort}/api/status`, {
      signal: AbortSignal.timeout(500),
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

export function isUnsupportedWatchStdinStderr(stderr: string): boolean {
  return /flag provided but not defined:\s*-watch-stdin/i.test(stderr)
}

export interface EngineManagerDeps {
  spawnFn?: typeof spawn
  probeFn?: typeof probeRunningEngine
  allocateFreePortFn?: typeof allocateFreePort
  loadCaFn?: typeof loadAndVerifyLocalCa
}

export class EngineManager {
  private child: ChildProcess | null = null
  private info: EngineInfo
  private readonly userDataDir: string
  private readonly resourcesPath?: string
  private readonly appRootDir?: string
  private readonly spawnFn: typeof spawn
  private readonly probeFn: typeof probeRunningEngine
  private readonly allocateFreePortFn: typeof allocateFreePort
  private readonly loadCaFn: typeof loadAndVerifyLocalCa
  private cachedCaBundle: { key: string; bundle: LocalCaBundle } | null = null
  private caFetchInFlight: { key: string; promise: Promise<LocalCaBundle> } | null = null

  constructor(options: {
    userDataDir: string
    resourcesPath?: string
    appRootDir?: string
    deps?: EngineManagerDeps
  }) {
    this.userDataDir = options.userDataDir
    this.resourcesPath = options.resourcesPath
    this.appRootDir = options.appRootDir
    this.spawnFn = options.deps?.spawnFn ?? spawn
    this.probeFn = options.deps?.probeFn ?? probeRunningEngine
    this.allocateFreePortFn = options.deps?.allocateFreePortFn ?? allocateFreePort
    this.loadCaFn = options.deps?.loadCaFn ?? loadAndVerifyLocalCa
    this.info = {
      mode: 'unavailable',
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

  setCaFingerprint(sha256: string | null): void {
    this.info.caFingerprint256 = sha256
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
      this.cachedCaBundle = { key, bundle }
      this.info.caFingerprint256 = bundle.sha256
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

  async start(): Promise<EngineInfo> {
    this.cachedCaBundle = null
    this.caFetchInFlight = null
    const bootstrap = discoverEngineBootstrapConfig({
      userDataDir: this.userDataDir,
      resourcesPath: this.resourcesPath,
      appRootDir: this.appRootDir,
    })

    // 1. Check if a standalone GBF-Accelerator instance is already running on 8125
    const running = await this.probeFn(8125)
    if (running && typeof running.listen_port === 'number') {
      this.info = {
        mode: 'attached',
        proxyPort: running.listen_port,
        controlPort: running.control_port ?? 8125,
        binaryPath: bootstrap.binaryPath,
        baseDir: path.join(this.userDataDir, 'engine'),
        detectedCacheDir: running.cache?.cache_dir ?? bootstrap.cacheDir,
        cacheSource: 'attached-instance',
        caFingerprint256: null,
        error: null,
      }
      return this.getInfo()
    }

    // 2. Spawn managed Go Sidecar (prefer -watch-stdin, fallback without it for v2.6.0)
    if (!bootstrap.binaryPath) {
      this.info = {
        ...this.info,
        mode: 'unavailable',
        detectedCacheDir: bootstrap.cacheDir,
        cacheSource: bootstrap.cacheSource,
        error: 'GBF_Accelerator binary not found; please start it manually or set GBF_ACCELERATOR_BIN',
      }
      return this.getInfo()
    }

    const engineBaseDir = path.join(this.userDataDir, 'engine')
    this.info = {
      ...this.info,
      mode: 'unavailable',
      binaryPath: bootstrap.binaryPath,
      baseDir: engineBaseDir,
      detectedCacheDir: bootstrap.cacheDir,
      cacheSource: bootstrap.cacheSource,
      error: null,
    }

    try {
      const proxyPort = await this.allocateFreePortFn(8124)
      const controlPort = await this.allocateFreePortFn(8125, proxyPort)
      fs.mkdirSync(engineBaseDir, { recursive: true })
      fs.mkdirSync(bootstrap.cacheDir, { recursive: true })

      const cfgPath = path.join(engineBaseDir, 'config.json')
      let existingCfg: Record<string, unknown> = {}
      if (fs.existsSync(cfgPath)) {
        try {
          existingCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>
        } catch {
          existingCfg = {}
        }
      }

      // Seed initial settings on first launch, and ALWAYS disable system-global side effects
      const mergedCfg: Record<string, unknown> = {
        listen_host: '127.0.0.1',
        allow_lan: false,
        upstream_proxy: bootstrap.upstreamProxy,
        direct_mode: bootstrap.directMode,
        cache_dir: bootstrap.cacheDir,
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
        // Managed sidecar invariants
        listen_port: proxyPort,
        control_port: controlPort,
        clean_zombies: false,
        auto_system_proxy: false,
        auto_start: false,
      }
      fs.writeFileSync(cfgPath, JSON.stringify(mergedCfg, null, 2), 'utf8')

      let readyStatus: GoStatusSnippet
      try {
        readyStatus = await this.spawnSidecarAndWait(
          bootstrap.binaryPath,
          engineBaseDir,
          proxyPort,
          controlPort,
          true,
        )
      } catch (err) {
        if (err instanceof WatchStdinUnsupportedError) {
          console.warn('[EngineManager] Binary does not support -watch-stdin; retrying without it')
          readyStatus = await this.spawnSidecarAndWait(
            bootstrap.binaryPath,
            engineBaseDir,
            proxyPort,
            controlPort,
            false,
          )
        } else {
          throw err
        }
      }

      this.info = {
        mode: 'spawned',
        proxyPort,
        controlPort,
        binaryPath: bootstrap.binaryPath,
        baseDir: engineBaseDir,
        detectedCacheDir: readyStatus.cache?.cache_dir ?? bootstrap.cacheDir,
        cacheSource: bootstrap.cacheSource,
        caFingerprint256: null,
        error: null,
      }
      return this.getInfo()
    } catch (err) {
      this.info = {
        ...this.info,
        mode: 'unavailable',
        error: err instanceof Error ? err.message : String(err),
      }
      throw err
    }
  }

  private async spawnSidecarAndWait(
    binaryPath: string,
    engineBaseDir: string,
    proxyPort: number,
    controlPort: number,
    useWatchStdin: boolean,
  ): Promise<GoStatusSnippet> {
    const args = ['-nogui']
    if (useWatchStdin) {
      args.push('-watch-stdin')
    }
    args.push(
      '-base-dir',
      engineBaseDir,
      '-proxy-port',
      String(proxyPort),
      '-control-port',
      String(controlPort),
    )

    const child = this.spawnFn(binaryPath, args, {
      cwd: path.dirname(binaryPath),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.child = child

    let stderrTail = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000)
    })

    const probeDelaysMs = [25, 35, 50, 75, 100, 150]
    let probeAttempt = 0
    const deadline = Date.now() + 12_000
    let readyStatus: GoStatusSnippet | null = null
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        await new Promise<void>((r) => setImmediate(r))
        const msg = `Go sidecar exited prematurely with code ${child.exitCode}: ${stderrTail}`
        this.child = null
        if (useWatchStdin && isUnsupportedWatchStdinStderr(stderrTail)) {
          throw new WatchStdinUnsupportedError(msg)
        }
        throw new Error(msg)
      }
      readyStatus = await this.probeFn(controlPort)
      if (readyStatus) break
      const waitMs = probeDelaysMs[Math.min(probeAttempt, probeDelaysMs.length - 1)]
      probeAttempt += 1
      await new Promise((r) => setTimeout(r, waitMs))
    }

    if (!readyStatus) {
      await this.stop()
      throw new Error(`Go sidecar did not become ready on 127.0.0.1:${controlPort} within 12s`)
    }
    return readyStatus
  }

  async stop(): Promise<void> {
    this.cachedCaBundle = null
    this.caFetchInFlight = null
    if (!this.child) {
      return
    }
    const child = this.child
    this.child = null

    if (child.exitCode !== null) {
      return
    }

    // Best-effort control plane shutdown + stdin EOF signal
    try {
      await fetch(`http://127.0.0.1:${this.info.controlPort}/api/app/quit`, {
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
      if (child.exitCode !== null) {
        resolve()
        return
      }
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // Ignore
        }
        resolve()
      }, 2500)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}
