import path from 'node:path'
import { app, dialog, shell, type WebContents } from 'electron'
import { redactDiagnosticsText } from '@shared/diagnostics'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  CacheDirAccessStatus,
  CacheDirMigrationPreview,
  CacheDirMigrationResult,
  CacheDirRiskInfo,
  EngineControlResponse,
  EngineReconnectResult,
} from '@shared/types'
import {
  assessCacheDirRisk,
  getCacheDirRiskValidationCode,
  isCacheDirBlockedRisk,
  probeCacheDirAccess,
  validateCacheDirReadWrite,
} from '../cacheDirSafety'
import {
  AuditHttpCacheSyncTracker,
  clearGamePartitionsHttpCache,
} from '../browserHttpCache'
import { normalizeCacheDir } from '../cacheDiscovery'
import { CaPinningRecoveryController } from '../caPinningRecovery'
import type { DiagnosticsSink } from '../diagnostics'
import type { EngineManager } from '../engineManager'
import type { ProfileRuntime } from '../profileRuntime'
import type { IpcContext, RuntimeCoordinator } from './context'
import { handleTypedIpc, onTypedIpc } from './typedRegister'

const ALLOWED_ENGINE_CONTROL_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'HEAD',
  'OPTIONS',
])

/** Coalesce SSE log frames into one IPC message per window. */
const SSE_LOG_FLUSH_MS = 32
/** Hard cap so a stalled flush can never grow the queue without bound. */
const MAX_PENDING_SSE_LOGS = 150
/** Debounce before aborting `/api/events` once no shell needs live telemetry. */
const DEFAULT_SSE_IDLE_DISCONNECT_MS = 1500

export class SseStreamController {
  private readonly engineManager: EngineManager
  private readonly coordinator: RuntimeCoordinator
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly onStatusPayload?: (payload: unknown) => void
  private readonly idleDisconnectMs: number
  private sseAbort: AbortController | null = null
  private sseRetryTimer: NodeJS.Timeout | null = null
  private sseRetryResolve: (() => void) | null = null
  private sseIdleTimer: NodeJS.Timeout | null = null
  private sseDemandResolve: (() => void) | null = null
  private sseStarted = false
  private readonly senderStatesByRuntime = new Map<string, Map<WebContents, boolean>>()
  private readonly managedRuntimeIds = new Set<string>()
  private readonly trackedDestroySenders = new WeakSet<WebContents>()
  private pendingSseLogs: unknown[] = []
  private logFlushTimer: NodeJS.Timeout | null = null
  private disposed = false

  constructor(options: {
    engineManager: EngineManager
    coordinator: RuntimeCoordinator
    diagnosticsSink?: DiagnosticsSink
    onStatusPayload?: (payload: unknown) => void
    idleDisconnectMs?: number
  }) {
    this.engineManager = options.engineManager
    this.coordinator = options.coordinator
    this.diagnosticsSink = options.diagnosticsSink
    this.onStatusPayload = options.onStatusPayload
    this.idleDisconnectMs =
      typeof options.idleDisconnectMs === 'number' &&
      Number.isFinite(options.idleDisconnectMs) &&
      options.idleDisconnectMs >= 0
        ? options.idleDisconnectMs
        : DEFAULT_SSE_IDLE_DISCONNECT_MS
  }

  setLogStreamActive(sender: WebContents, active: unknown): void {
    const runtime = this.coordinator.resolveRuntimeBySender(sender)
    if (!runtime) return
    this.managedRuntimeIds.add(runtime.profileId)
    let map = this.senderStatesByRuntime.get(runtime.profileId)
    if (!map) {
      map = new Map<WebContents, boolean>()
      this.senderStatesByRuntime.set(runtime.profileId, map)
    }
    map.set(sender, active !== false)
    if (
      !this.trackedDestroySenders.has(sender) &&
      typeof (sender as Partial<WebContents>).once === 'function'
    ) {
      this.trackedDestroySenders.add(sender)
      sender.once('destroyed', () => {
        const entry = this.senderStatesByRuntime.get(runtime.profileId)
        if (!entry) return
        entry.delete(sender)
        if (entry.size === 0) {
          this.senderStatesByRuntime.delete(runtime.profileId)
        }
        this.syncSseDemand()
      })
    }
    this.syncSseDemand()
  }

  private clearIdleDisconnectTimer(): void {
    if (this.sseIdleTimer) {
      clearTimeout(this.sseIdleTimer)
      this.sseIdleTimer = null
    }
  }

  private hasActiveSseConsumer(runtimes: ProfileRuntime[]): boolean {
    return runtimes.some((runtime) => {
      const map = this.senderStatesByRuntime.get(runtime.profileId)
      if (!map || map.size === 0) {
        // Legacy/unmanaged runtimes (e.g. unit test stubs that never send setLogStreamActive)
        // stay open by default; once a runtime explicitly reports its shell state, destroying
        // its last shell keeps it inactive instead of triggering a spurious reconnect.
        return !this.managedRuntimeIds.has(runtime.profileId)
      }
      for (const active of map.values()) {
        if (active) return true
      }
      return false
    })
  }

  private shouldKeepSseConnected(): boolean {
    if (this.diagnosticsSink?.isEnabled()) {
      return true
    }
    const runtimes = this.coordinator.listRuntimes()
    if (runtimes.length === 0) {
      return false
    }
    return this.hasActiveSseConsumer(runtimes)
  }

  private waitUntilSseNeeded(): Promise<void> {
    if (this.disposed || this.shouldKeepSseConnected()) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      this.sseDemandResolve = () => {
        this.sseDemandResolve = null
        resolve()
      }
    })
  }

  private clearRetryWait(): void {
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer)
      this.sseRetryTimer = null
    }
    this.sseRetryResolve?.()
  }

  private syncSseDemand(): void {
    if (this.disposed) return
    if (this.shouldKeepSseConnected()) {
      this.clearIdleDisconnectTimer()
      this.sseDemandResolve?.()
      this.clearRetryWait()
      return
    }
    if (this.sseIdleTimer || !this.sseAbort) {
      return
    }
    this.sseIdleTimer = setTimeout(() => {
      this.sseIdleTimer = null
      if (this.disposed || this.shouldKeepSseConnected()) return
      this.sseAbort?.abort()
    }, this.idleDisconnectMs)
    this.sseIdleTimer.unref?.()
  }

  waitSseRetry(ms: number): Promise<void> {
    if (this.disposed) return Promise.resolve()
    return new Promise((resolve) => {
      this.sseRetryResolve = () => {
        this.sseRetryTimer = null
        this.sseRetryResolve = null
        resolve()
      }
      this.sseRetryTimer = setTimeout(() => {
        this.sseRetryResolve?.()
      }, ms)
    })
  }

  wakeSseBridge(): void {
    if (this.disposed) return
    this.syncSseDemand()
    this.clearRetryWait()
  }

  startSseBridge(): void {
    if (this.disposed || this.sseStarted) return
    this.sseStarted = true

    const connect = async () => {
      while (!this.disposed) {
        if (!this.shouldKeepSseConnected()) {
          await this.waitUntilSseNeeded()
          continue
        }
        const info = this.engineManager.getInfo()
        if (
          info.mode === 'unavailable' ||
          !Number.isInteger(info.controlPort) ||
          info.controlPort <= 0
        ) {
          await this.waitSseRetry(2000)
          continue
        }

        const controller = new AbortController()
        this.sseAbort = controller
        try {
          const resp = await fetch(`http://127.0.0.1:${info.controlPort}/api/events`, {
            signal: controller.signal,
            headers: { Accept: 'text/event-stream' },
          })
          if (!resp.ok || !resp.body) {
            throw new Error(`SSE HTTP ${resp.status}`)
          }
          const reader = resp.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''

          while (!this.disposed) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const frames = buffer.split(/\r?\n\r?\n/)
            buffer = frames.pop() ?? ''

            for (const frame of frames) {
              this.dispatchSseFrame(frame)
            }
          }
        } catch {
          // Reconnect after brief backoff unless disposed or idle-paused
        } finally {
          if (this.sseAbort === controller) {
            this.sseAbort = null
          }
          this.clearIdleDisconnectTimer()
        }
        if (!this.disposed && this.shouldKeepSseConnected()) {
          await this.waitSseRetry(2000)
        }
      }
    }

    void connect()
  }

  dispatchSseFrame(frame: string): void {
    const runtimes = this.coordinator.listRuntimes()
    if (runtimes.length === 0) return

    let eventType = 'message'
    const dataLines: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return
    const rawData = dataLines.join('\n')

    if (eventType === 'log') {
      // Diagnostics keep the raw (redacted) text, so they never need the parsed object.
      if (this.diagnosticsSink?.isEnabled()) {
        this.diagnosticsSink({
          category: 'engine',
          event: 'sse-log',
          message: redactDiagnosticsText(rawData, 600),
        })
      }
      // Shells that are not showing the accelerator drop these anyway. Bail out before
      // JSON.parse so a closed log pane costs one string scan instead of a parse + GC
      // per frame on the raid/battle hot path.
      if (!this.hasActiveLogStream(runtimes)) return
      try {
        this.queueSseLog(JSON.parse(rawData) as unknown)
      } catch {
        // Ignore malformed SSE JSON payload
      }
      return
    }

    if (eventType !== 'status') return

    try {
      const parsed = JSON.parse(rawData) as unknown
      if (this.diagnosticsSink?.isEnabled()) {
        this.diagnosticsSink({
          category: 'engine',
          event: 'sse-status',
          message: redactDiagnosticsText(rawData, 600),
        })
      }
      this.onStatusPayload?.(parsed)
      if (parsed && typeof parsed === 'object') {
        const cacheObj = (parsed as { cache?: { cache_dir?: unknown } }).cache
        if (typeof cacheObj?.cache_dir === 'string' && cacheObj.cache_dir.trim()) {
          this.engineManager.updateDetectedCacheDir?.(cacheObj.cache_dir)
        }
      }
      for (const runtime of runtimes) {
        const rtWithShell = runtime as ProfileRuntime & {
          sendToShell?: (channel: string, payload: unknown) => void
        }
        if (typeof rtWithShell.sendToShell === 'function') {
          rtWithShell.sendToShell(IPC_CHANNELS.ENGINE_SSE_STATUS, parsed)
        } else {
          runtime.sendToMainWindow(IPC_CHANNELS.ENGINE_SSE_STATUS, parsed)
        }
      }
    } catch {
      // Ignore malformed SSE JSON payload
    }
  }

  private hasActiveLogStream(runtimes: ProfileRuntime[]): boolean {
    return runtimes.some((runtime) => {
      const map = this.senderStatesByRuntime.get(runtime.profileId)
      if (!map || map.size === 0) return true
      for (const active of map.values()) {
        if (active) return true
      }
      return false
    })
  }

  private queueSseLog(payload: unknown): void {
    this.pendingSseLogs.push(payload)
    if (this.pendingSseLogs.length > MAX_PENDING_SSE_LOGS) {
      this.pendingSseLogs.splice(0, this.pendingSseLogs.length - MAX_PENDING_SSE_LOGS)
    }
    if (this.logFlushTimer) return
    this.logFlushTimer = setTimeout(() => {
      this.logFlushTimer = null
      this.flushSseLogs()
    }, SSE_LOG_FLUSH_MS)
    this.logFlushTimer.unref?.()
  }

  private flushSseLogs(): void {
    if (this.pendingSseLogs.length === 0) return
    const batch = this.pendingSseLogs.splice(0, this.pendingSseLogs.length)
    for (const runtime of this.coordinator.listRuntimes()) {
      const map = this.senderStatesByRuntime.get(runtime.profileId)
      if (!map || map.size === 0) {
        const rtWithShell = runtime as ProfileRuntime & {
          sendToShell?: (channel: string, payload: unknown) => void
        }
        if (typeof rtWithShell.sendToShell === 'function') {
          rtWithShell.sendToShell(IPC_CHANNELS.ENGINE_SSE_LOGS, batch)
        } else {
          runtime.sendToMainWindow(IPC_CHANNELS.ENGINE_SSE_LOGS, batch)
        }
        continue
      }

      const activeSenders: WebContents[] = []
      for (const [wc, active] of map.entries()) {
        if (active) activeSenders.push(wc)
      }
      if (activeSenders.length === 0) continue

      const canSendDirectly = activeSenders.every(
        (wc) => typeof (wc as Partial<WebContents>).send === 'function',
      )
      if (!canSendDirectly) {
        runtime.sendToMainWindow(IPC_CHANNELS.ENGINE_SSE_LOGS, batch)
        continue
      }

      for (const wc of activeSenders) {
        if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
          map.delete(wc)
          continue
        }
        wc.send(IPC_CHANNELS.ENGINE_SSE_LOGS, batch)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    this.clearIdleDisconnectTimer()
    this.sseAbort?.abort()
    this.sseAbort = null
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer)
      this.sseRetryTimer = null
    }
    if (this.logFlushTimer) {
      clearTimeout(this.logFlushTimer)
      this.logFlushTimer = null
    }
    this.pendingSseLogs = []
    this.senderStatesByRuntime.clear()
    this.managedRuntimeIds.clear()
    this.sseRetryResolve?.()
    this.sseDemandResolve?.()
  }
}

function resolveDefaultCacheDirRisk(
  dirPath: string,
  relativeBaseDir?: string,
): CacheDirRiskInfo | null {
  if (!app?.isPackaged || process.platform !== 'win32' || typeof app.getPath !== 'function') {
    return null
  }
  let userDataDir = ''
  try {
    userDataDir = app.getPath('userData')
  } catch {
    return null
  }
  return assessCacheDirRisk({
    cacheDir: dirPath,
    isPackaged: true,
    platform: process.platform,
    execPath: process.execPath,
    userDataDir,
    ...(relativeBaseDir ? { relativeBaseDir } : {}),
  })
}

function resolveCandidateCacheDirPath(rawCacheDir: string, engineCwd?: string): string {
  const trimmed = rawCacheDir.trim()
  if (!trimmed) return ''
  if (path.isAbsolute(trimmed)) return trimmed
  if (engineCwd) {
    return path.resolve(engineCwd, trimmed)
  }
  return path.resolve(trimmed)
}

export function registerEngineIpc(ctx: IpcContext): void {
  const resolveCacheDirRisk = (dirPath: string, relativeBaseDir?: string): CacheDirRiskInfo | null =>
    ctx.assessCacheDirRisk
      ? ctx.assessCacheDirRisk(dirPath)
      : resolveDefaultCacheDirRisk(dirPath, relativeBaseDir)
  const checkCacheDirReadWrite =
    ctx.validateCacheDirReadWrite ?? ((dirPath: string) => validateCacheDirReadWrite(dirPath))
  const probeAccess =
    ctx.probeCacheDirAccess ?? ((dirPath: string) => probeCacheDirAccess(dirPath))
  const auditHttpCacheTracker = ctx.auditHttpCacheTracker ?? new AuditHttpCacheSyncTracker()
  const clearBrowserHttpCache = (reason: string): Promise<unknown> =>
    ctx.clearGamePartitionsHttpCache
      ? ctx.clearGamePartitionsHttpCache(reason)
      : clearGamePartitionsHttpCache({
          runtimes: ctx.coordinator.listRuntimes(),
          profiles: ctx.profileManager?.listProfiles?.() ?? [],
          diagnosticsSink: ctx.diagnosticsSink,
          reason,
        })

  handleTypedIpc(ctx, IPC_CHANNELS.ENGINE_GET_INFO, () => ctx.engineManager.getInfo())

  const fallbackRecovery = ctx.reconnectEngineAndRepin
    ? null
    : new CaPinningRecoveryController({
        engineManager: {
          getInfo: () => ctx.engineManager.getInfo(),
          ready: () =>
            typeof ctx.engineManager.ready === 'function'
              ? ctx.engineManager.ready()
              : Promise.resolve(ctx.engineManager.getInfo()),
          getOrLoadPinnedCa: (opts) => ctx.engineManager.getOrLoadPinnedCa(opts),
          setCaFingerprint: (sha) => ctx.engineManager.setCaFingerprint?.(sha),
        },
        listRuntimes: () => ctx.coordinator.listRuntimes(),
        diagnosticsSink: ctx.diagnosticsSink,
      })

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_RECONNECT_AND_REPIN,
    (): Promise<EngineReconnectResult> =>
      ctx.reconnectEngineAndRepin
        ? ctx.reconnectEngineAndRepin('manual-ipc')
        : fallbackRecovery!.reconnectAndRepin({ reason: 'manual-ipc' }),
    {
      unauthorizedReturn: () => ({
        ok: false,
        info: ctx.engineManager.getInfo(),
        error: 'Unauthorized IPC sender',
      }),
    },
  )

  handleTypedIpc(ctx, IPC_CHANNELS.ENGINE_GET_MANAGED_PROXY_STATE, () =>
    ctx.managedProxyManager.getState(),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY, async (_event, enabled) => {
    const res = await ctx.managedProxyManager.setFollowSystemProxy(Boolean(enabled))
    return res.state
  })
  handleTypedIpc(ctx, IPC_CHANNELS.ENGINE_REFRESH_SYSTEM_PROXY, async () => {
    const res = await ctx.managedProxyManager.syncIfNeeded({ force: true })
    return res.state
  })

  onTypedIpc(ctx, IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE, (event, active) => {
    ctx.setLogStreamActive(event.sender, Boolean(active))
  })

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_CONTROL_REQUEST,
    async (_event, req): Promise<EngineControlResponse> => {
      if (!req || typeof req !== 'object') {
        return { ok: false, status: 400, data: null, error: 'Invalid control request' }
      }
      const method = typeof req.method === 'string' ? req.method.trim().toUpperCase() : ''
      if (!ALLOWED_ENGINE_CONTROL_METHODS.has(method)) {
        return { ok: false, status: 400, data: null, error: 'Invalid HTTP method' }
      }
      if (typeof req.path !== 'string' || !req.path.trim()) {
        return { ok: false, status: 400, data: null, error: 'Invalid control path' }
      }
      const rawPath = req.path.trim()
      const safePath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`
      if (
        safePath.startsWith('//') ||
        !safePath.startsWith('/api/') ||
        safePath.includes('\\') ||
        /[\r\n]/.test(safePath)
      ) {
        return { ok: false, status: 400, data: null, error: 'Invalid control path' }
      }

      const info = ctx.engineManager.getInfo()
      if (
        info.mode === 'unavailable' ||
        !Number.isInteger(info.controlPort) ||
        info.controlPort <= 0
      ) {
        return { ok: false, status: 503, data: null, error: info.error ?? 'Engine unavailable' }
      }

      const expectedOrigin = `http://127.0.0.1:${info.controlPort}`
      let targetUrl: URL
      try {
        targetUrl = new URL(safePath, expectedOrigin)
      } catch {
        return { ok: false, status: 400, data: null, error: 'Invalid control path' }
      }
      if (targetUrl.origin !== expectedOrigin || !targetUrl.pathname.startsWith('/api/')) {
        return { ok: false, status: 400, data: null, error: 'Invalid control path' }
      }

      const normalizedPathname = targetUrl.pathname.replace(/\/+$/, '')
      if (
        method === 'POST' &&
        ctx.cacheDirMigrationService?.isRunning() &&
        (normalizedPathname === '/api/config/apply' || normalizedPathname.startsWith('/api/cache/'))
      ) {
        return {
          ok: false,
          status: 409,
          data: {
            ok: false,
            code: 'MIGRATION_IN_PROGRESS',
            error: 'A cache migration is already in progress',
          },
        }
      }
      let pendingValidatedCacheDir: string | null = null
      let outboundBody: unknown = req.body
      if (
        method === 'POST' &&
        normalizedPathname === '/api/config/apply' &&
        req.body &&
        typeof req.body === 'object' &&
        !Array.isArray(req.body)
      ) {
        const rawCacheDir = (req.body as { cache_dir?: unknown }).cache_dir
        if (typeof rawCacheDir === 'string' && rawCacheDir.trim()) {
          const trimmedCacheDir = rawCacheDir.trim()
          // Resolve relative cache_dir against the Go sidecar's working directory
          // (`path.dirname(binaryPath)`) so Electron guards and Go operate on the exact same path.
          const engineCwd = info.binaryPath ? path.dirname(info.binaryPath) : undefined
          const absoluteCandidate = resolveCandidateCacheDirPath(trimmedCacheDir, engineCwd)
          const risk = resolveCacheDirRisk(absoluteCandidate, engineCwd)
          if (risk && isCacheDirBlockedRisk(risk)) {
            const code = getCacheDirRiskValidationCode(risk)
            return {
              ok: false,
              status: 400,
              data: {
                ok: false,
                code,
                validation_code: code,
                install_dir: risk.installDir,
                recommended_dir: risk.recommendedDir,
                error:
                  'Cache directory cannot be placed inside the application installation directory',
              },
            }
          }
          const normalized = normalizeCacheDir(absoluteCandidate)
          const rwCheck = checkCacheDirReadWrite(normalized)
          if (!rwCheck.ok && rwCheck.code) {
            return {
              ok: false,
              status: 400,
              data: {
                ok: false,
                code: rwCheck.code,
                validation_code: rwCheck.code,
                error: rwCheck.error ?? 'Cache directory is not readable or writable',
              },
            }
          }
          pendingValidatedCacheDir = normalized
          if (!path.isAbsolute(trimmedCacheDir)) {
            outboundBody = {
              ...(req.body as Record<string, unknown>),
              cache_dir: normalized,
            }
          }
        }
      }

      try {
        const timeoutMs = targetUrl.pathname.startsWith('/api/cache/migrate-standard')
          ? 120000
          : targetUrl.pathname.startsWith('/api/latency-test') ||
              targetUrl.pathname.startsWith('/api/cache/clear')
            ? 15000
            : 8000
        const resp = await fetch(targetUrl.toString(), {
          method,
          headers: outboundBody !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: outboundBody !== undefined ? JSON.stringify(outboundBody) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        })
        const text = await resp.text()
        let parsed: unknown = null
        try {
          parsed = text ? JSON.parse(text) : null
        } catch {
          parsed = text
        }
        if (resp.ok) {
          if (
            method === 'POST' &&
            normalizedPathname === '/api/config/apply' &&
            outboundBody &&
            typeof outboundBody === 'object' &&
            !Array.isArray(outboundBody) &&
            ('upstream_proxy' in outboundBody || 'direct_mode' in outboundBody)
          ) {
            ctx.managedProxyManager.invalidateAppliedCache?.()
          }
          if (pendingValidatedCacheDir) {
            ctx.engineManager.updateDetectedCacheDir?.(pendingValidatedCacheDir)
            await clearBrowserHttpCache('cache-dir-changed')
          } else if (
            normalizedPathname === '/api/cache/migrate-standard' &&
            parsed &&
            typeof parsed === 'object'
          ) {
            const migratedDir = (parsed as { new_dir?: unknown }).new_dir
            if (typeof migratedDir === 'string' && migratedDir.trim()) {
              ctx.engineManager.updateDetectedCacheDir?.(migratedDir)
            }
            await clearBrowserHttpCache('cache-dir-migrated')
          } else if (method === 'POST' && normalizedPathname === '/api/cache/clear') {
            const ramOnly = targetUrl.searchParams.get('ram_only') === 'true'
            await clearBrowserHttpCache(ramOnly ? 'cache-clear-ram' : 'cache-clear-all')
          } else if (method === 'POST' && normalizedPathname === '/api/cache/audit') {
            auditHttpCacheTracker.markAuditStarted()
          } else if (method === 'POST' && normalizedPathname === '/api/cache/clear-category') {
            auditHttpCacheTracker.markClearCategoryStarted()
          } else if (method === 'GET' && normalizedPathname === '/api/cache/task-status') {
            const decision = auditHttpCacheTracker.onTaskStatus(parsed)
            if (decision.shouldClear) {
              await clearBrowserHttpCache(decision.reason)
            }
          }
        }
        if (targetUrl.pathname === '/api/health/repair' && resp.ok) {
          try {
            const bundle = await ctx.engineManager.getOrLoadPinnedCa({
              forceRefresh: true,
              proxyPort: info.proxyPort,
              controlPort: info.controlPort,
            })
            await Promise.all(
              ctx.coordinator
                .listRuntimes()
                .map((runtime) =>
                  runtime.refreshPinnedCa(info.proxyPort, info.controlPort, bundle).catch(() => {}),
                ),
            )
          } catch {
            // Ignore CA refresh failure after repair
          }
        }
        return { ok: resp.ok, status: resp.status, data: parsed }
      } catch (err) {
        return {
          ok: false,
          status: 502,
          data: null,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
    {
      unauthorizedReturn: () => ({
        ok: false,
        status: 403,
        data: null,
        error: 'Unauthorized IPC sender',
      }),
    },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR,
    async (event) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return { canceled: true, path: null }
      }
      const win = shellRuntime.getMainWindow() ?? null
      const title = ctx.t('menus.selectCacheDirTitle')
      const result = win
        ? await dialog.showOpenDialog(win, {
            title,
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog({
            title,
            properties: ['openDirectory', 'createDirectory'],
          })

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true, path: null }
      }
      return { canceled: false, path: normalizeCacheDir(result.filePaths[0]) }
    },
    { unauthorizedReturn: () => ({ canceled: true, path: null }) },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_CHECK_CACHE_DIR_ACCESS,
    (_event, dirPath): CacheDirAccessStatus => {
      const raw =
        typeof dirPath === 'string' && dirPath.trim()
          ? dirPath.trim()
          : (ctx.engineManager.getInfo().detectedCacheDir ?? '').trim()
      const normalized = raw ? normalizeCacheDir(raw) : ''
      if (!normalized) {
        return {
          path: '',
          exists: false,
          readable: false,
          writable: false,
          error: 'Cache directory path is empty',
        }
      }
      const risk = resolveCacheDirRisk(normalized)
      const access = probeAccess(normalized)
      return {
        path: normalized,
        exists: access.exists,
        readable: access.readable,
        writable: access.writable,
        ...(risk ? { risk } : {}),
        ...(access.error ? { error: access.error } : {}),
      }
    },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_PREVIEW_CACHE_MIGRATION,
    async (_event, targetDir): Promise<CacheDirMigrationPreview> => {
      if (!ctx.cacheDirMigrationService) {
        return {
          ok: false,
          canMigrate: false,
          reasonCode: 'ENGINE_NOT_SPAWNED',
          sourceDir: '',
          targetDir: typeof targetDir === 'string' ? targetDir.trim() : '',
          entries: [],
          totalFiles: 0,
          totalBytes: 0,
          sameVolume: false,
          targetHasExistingCache: false,
          error: 'Cache migration service unavailable',
        }
      }
      return ctx.cacheDirMigrationService.preview(typeof targetDir === 'string' ? targetDir : '')
    },
    {
      unauthorizedReturn: () => ({
        ok: false,
        canMigrate: false,
        sourceDir: '',
        targetDir: '',
        entries: [],
        totalFiles: 0,
        totalBytes: 0,
        sameVolume: false,
        targetHasExistingCache: false,
        error: 'Unauthorized IPC sender',
      }),
    },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_MIGRATE_CACHE_DIR,
    async (_event, input): Promise<CacheDirMigrationResult> => {
      const mode =
        input && (input.mode === 'overwrite' || input.mode === 'switch_only')
          ? input.mode
          : 'migrate'
      if (!ctx.cacheDirMigrationService) {
        return {
          ok: false,
          mode,
          code: 'ENGINE_NOT_SPAWNED',
          error: 'Cache migration service unavailable',
        }
      }
      const result = await ctx.cacheDirMigrationService.migrate({
        targetDir: typeof input?.targetDir === 'string' ? input.targetDir : '',
        mode,
      })
      if (result.ok && !result.cancelled && !result.conflict) {
        await clearBrowserHttpCache('cache-dir-migrated')
      }
      return result
    },
    {
      unauthorizedReturn: () => ({
        ok: false,
        mode: 'migrate',
        error: 'Unauthorized IPC sender',
      }),
    },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_CANCEL_CACHE_MIGRATION,
    () => ({ ok: ctx.cacheDirMigrationService?.cancel() ?? false }),
    {
      unauthorizedReturn: () => ({ ok: false }),
    },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.ENGINE_OPEN_CONSOLE,
    async () => {
      const info = ctx.engineManager.getInfo()
      if (
        (info.mode !== 'attached' && info.mode !== 'spawned') ||
        !Number.isInteger(info.controlPort) ||
        info.controlPort <= 0 ||
        info.controlPort > 65535
      ) {
        return { ok: false, error: ctx.t('accelerator.consoleNotConnected') }
      }
      if (info.mode === 'spawned' && info.managed === false) {
        return { ok: false, error: ctx.t('accelerator.consoleManagedRequired') }
      }
      if (info.mode === 'spawned' && ctx.cacheDirMigrationService?.isRunning()) {
        return { ok: false, error: ctx.t('accelerator.consoleMigrationInProgress') }
      }
      const consoleUrl = `http://127.0.0.1:${info.controlPort}/`
      try {
        await shell.openExternal(consoleUrl)
        if (info.mode === 'spawned') {
          ctx.managedProxyManager.invalidateAppliedCache?.()
        }
        return { ok: true }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        return {
          ok: false,
          error: ctx.t('accelerator.consoleOpenFailed', { url: consoleUrl, error: detail }),
        }
      }
    },
    { unauthorizedReturn: () => ({ ok: false, error: 'Unauthorized IPC sender' }) },
  )
}
