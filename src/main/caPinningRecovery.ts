import { redactDiagnosticsText } from '@shared/diagnostics'
import type { EngineInfo, EngineReconnectResult } from '@shared/types'
import { normalizeFingerprint, type LocalCaBundle } from './certVerifier'
import type { DiagnosticsSink } from './diagnostics'

export const DEFAULT_AUTO_REPIN_DELAYS_MS: readonly number[] = [3_000, 10_000, 30_000]

export interface CaPinningRecoveryEngine {
  getInfo(): EngineInfo
  ready(): Promise<EngineInfo>
  getOrLoadPinnedCa(options: {
    forceRefresh?: boolean
    proxyPort?: number
    controlPort?: number
  }): Promise<LocalCaBundle>
  setCaFingerprint(sha256: string | null): void
}

export interface CaPinningRecoveryRuntime {
  handleEngineRecovered(): Promise<boolean | void>
  refreshPinnedCa(proxyPort: number, controlPort: number, bundle?: LocalCaBundle): Promise<void>
}

export interface CaPinningRecoveryOptions {
  engineManager: CaPinningRecoveryEngine
  listRuntimes: () => CaPinningRecoveryRuntime[]
  onEngineAvailable?: () => Promise<void> | void
  diagnosticsSink?: DiagnosticsSink
  retryDelaysMs?: readonly number[]
}

/**
 * Coordinates bounded automatic CA re-pinning after transient startup failures,
 * zero-polling CA drift refresh from observed `/api/status` payloads, and
 * explicit shell-triggered reconnect/repin requests.
 *
 * Performance & safety invariants:
 * - Zero timers and zero extra HTTP requests on the normal healthy startup path.
 * - Single-flight serialization prevents duplicate spawns or overlapping repins.
 * - Transient failures while a session is already pinned never drop existing
 *   pinning or fall back to the system proxy.
 */
export class CaPinningRecoveryController {
  private readonly engineManager: CaPinningRecoveryEngine
  private readonly listRuntimes: () => CaPinningRecoveryRuntime[]
  private readonly onEngineAvailable?: () => Promise<void> | void
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly retryDelaysMs: readonly number[]

  private inFlightPromise: Promise<EngineReconnectResult> | null = null
  private autoTimer: NodeJS.Timeout | null = null
  private autoAttempts = 0
  private lastDriftFailedFp: string | null = null
  private disposed = false

  constructor(options: CaPinningRecoveryOptions) {
    this.engineManager = options.engineManager
    this.listRuntimes = options.listRuntimes
    this.onEngineAvailable = options.onEngineAvailable
    this.diagnosticsSink = options.diagnosticsSink
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_AUTO_REPIN_DELAYS_MS
  }

  private clearAutoTimer(): void {
    if (this.autoTimer) {
      clearTimeout(this.autoTimer)
      this.autoTimer = null
    }
  }

  /**
   * Schedules a bounded exponential backoff retry ONLY when initial session
   * CA pinning fails while the engine is otherwise online. No-op once pinned,
   * disposed, or after the retry budget is exhausted.
   */
  scheduleAutoRepin(reason: string): void {
    if (this.disposed || this.autoTimer) return
    if (this.autoAttempts >= this.retryDelaysMs.length) return
    const info = this.engineManager.getInfo()
    if (info.mode === 'unavailable' || Boolean(info.caFingerprint256)) return

    const attemptNumber = this.autoAttempts + 1
    const delayMs = this.retryDelaysMs[this.autoAttempts]
    this.diagnosticsSink?.({
      category: 'session',
      event: 'ca-auto-repin-scheduled',
      data: { reason, attempt: attemptNumber, delayMs },
    })

    this.autoTimer = setTimeout(() => {
      this.autoTimer = null
      if (this.disposed) return
      const currentInfo = this.engineManager.getInfo()
      if (currentInfo.mode === 'unavailable' || Boolean(currentInfo.caFingerprint256)) {
        this.autoAttempts = 0
        return
      }
      this.autoAttempts += 1
      void this.reconnectAndRepin({
        reason: `auto-repin-${attemptNumber}`,
        reconnectIfUnavailable: false,
      }).then((res) => {
        if (this.disposed) return
        if (res.ok) {
          this.autoAttempts = 0
          return
        }
        if (
          this.autoAttempts < this.retryDelaysMs.length &&
          this.engineManager.getInfo().mode !== 'unavailable' &&
          !this.engineManager.getInfo().caFingerprint256
        ) {
          this.scheduleAutoRepin('auto-repin-retry')
        }
      })
    }, delayMs)
    this.autoTimer.unref?.()
  }

  /**
   * Zero-polling hook for incoming SSE `/api/status` payloads:
   * - If the engine advertises a valid CA fingerprint that matches current pinning,
   *   bails out immediately after one normalized string comparison.
   * - If the CA was regenerated in-place (fingerprint drifted), performs a
   *   non-destructive refresh without dropping the active proxy on transient errors.
   * - Dedupes failed fingerprints so repeated SSE ticks never spin in a retry loop.
   */
  handleObservedStatusPayload(payload: unknown): void {
    if (this.disposed || this.inFlightPromise || !payload || typeof payload !== 'object') return
    const record = payload as { ca_fingerprint?: unknown; ca_thumbprint?: unknown }
    const rawFp =
      typeof record.ca_fingerprint === 'string' && record.ca_fingerprint.trim()
        ? record.ca_fingerprint
        : typeof record.ca_thumbprint === 'string' && record.ca_thumbprint.trim()
          ? record.ca_thumbprint
          : ''
    if (!rawFp) return

    const normalized = normalizeFingerprint(rawFp)
    if (!normalized) return

    const info = this.engineManager.getInfo()
    if (info.mode === 'unavailable') return

    const current = info.caFingerprint256 ? normalizeFingerprint(info.caFingerprint256) : ''
    if (current && current === normalized) {
      this.lastDriftFailedFp = null
      return
    }
    if (this.lastDriftFailedFp === normalized) {
      return
    }

    if (!current) {
      // Do not let an immediate SSE tick preempt or cancel an active/attempted startup backoff ladder.
      if (this.autoTimer !== null || this.autoAttempts > 0) {
        return
      }
      void this.reconnectAndRepin({
        reason: 'sse-status-unpinned',
        reconnectIfUnavailable: false,
      }).then((res) => {
        if (!res.ok) {
          this.lastDriftFailedFp = normalized
        }
      })
      return
    }

    // Current session is already pinned with a different CA (e.g. regenerated via 8125).
    // Refresh pinned CA in-place only after the new CA bundle is verified.
    void this.refreshDriftedCaInPlace(normalized)
  }

  private refreshDriftedCaInPlace(expectedNormalizedFp: string): Promise<EngineReconnectResult> {
    if (this.inFlightPromise) {
      return this.inFlightPromise
    }
    const run = (async (): Promise<EngineReconnectResult> => {
      const info = this.engineManager.getInfo()
      if (this.disposed || info.mode === 'unavailable') {
        return { ok: false, info, error: 'Engine unavailable' }
      }
      try {
        const bundle = await this.engineManager.getOrLoadPinnedCa({
          forceRefresh: true,
          proxyPort: info.proxyPort,
          controlPort: info.controlPort,
        })
        if (this.disposed) {
          return { ok: false, info: this.engineManager.getInfo(), error: 'Application is shutting down' }
        }
        await Promise.all(
          this.listRuntimes().map((runtime) =>
            runtime.refreshPinnedCa(info.proxyPort, info.controlPort, bundle).catch(() => {}),
          ),
        )
        this.engineManager.setCaFingerprint(bundle.sha256)
        this.lastDriftFailedFp = null
        this.diagnosticsSink?.({
          category: 'session',
          event: 'ca-drift-repinned',
          data: { sha256: bundle.sha256, proxyPort: info.proxyPort, controlPort: info.controlPort },
        })
        return { ok: true, info: this.engineManager.getInfo(), error: null }
      } catch (err) {
        this.lastDriftFailedFp = expectedNormalizedFp
        const rawErr = err instanceof Error ? err.message : String(err)
        const error = redactDiagnosticsText(rawErr, 300)
        this.diagnosticsSink?.({
          category: 'error',
          event: 'ca-drift-repin-failed',
          message: error,
        })
        return { ok: false, info: this.engineManager.getInfo(), error }
      }
    })().finally(() => {
      if (this.inFlightPromise === run) {
        this.inFlightPromise = null
      }
    })

    this.inFlightPromise = run
    return run
  }

  /**
   * Single-flight reconnect (when engine is offline) + forced CA load/verification +
   * session proxy/pinning re-apply across all active ProfileRuntimes.
   */
  reconnectAndRepin(options?: {
    reason?: string
    reconnectIfUnavailable?: boolean
  }): Promise<EngineReconnectResult> {
    if (this.inFlightPromise) {
      return this.inFlightPromise
    }

    const reason = options?.reason ?? 'manual'
    const reconnectIfUnavailable = options?.reconnectIfUnavailable !== false
    this.clearAutoTimer()

    if (this.disposed) {
      return Promise.resolve({
        ok: false,
        info: this.engineManager.getInfo(),
        error: 'Application is shutting down',
      })
    }

    const run = (async (): Promise<EngineReconnectResult> => {
      let info = this.engineManager.getInfo()
      if (info.mode === 'unavailable' && reconnectIfUnavailable) {
        info = await this.engineManager.ready()
        if (this.disposed) {
          return { ok: false, info: this.engineManager.getInfo(), error: 'Application is shutting down' }
        }
        if (info.mode !== 'unavailable') {
          await Promise.resolve(this.onEngineAvailable?.()).catch(() => {})
        }
      }

      if (info.mode === 'unavailable') {
        const error = info.error ? redactDiagnosticsText(info.error, 300) : 'Engine unavailable'
        this.diagnosticsSink?.({
          category: 'error',
          event: 'ca-repin-failed',
          message: error,
          data: { reason, mode: info.mode },
        })
        return { ok: false, info, error }
      }

      try {
        const bundle = await this.engineManager.getOrLoadPinnedCa({
          forceRefresh: true,
          proxyPort: info.proxyPort,
          controlPort: info.controlPort,
        })
        if (this.disposed) {
          return { ok: false, info: this.engineManager.getInfo(), error: 'Application is shutting down' }
        }
        const runtimeResults = await Promise.all(
          this.listRuntimes().map((runtime) => runtime.handleEngineRecovered()),
        )
        if (runtimeResults.some((configured) => configured === false)) {
          this.engineManager.setCaFingerprint(null)
          const error = 'Failed to apply pinned CA and proxy to active game session'
          this.diagnosticsSink?.({
            category: 'error',
            event: 'ca-repin-failed',
            message: error,
            data: {
              reason,
              mode: info.mode,
              proxyPort: info.proxyPort,
              controlPort: info.controlPort,
            },
          })
          return { ok: false, info: this.engineManager.getInfo(), error }
        }
        this.engineManager.setCaFingerprint(bundle.sha256)
        this.autoAttempts = 0
        this.lastDriftFailedFp = null
        this.diagnosticsSink?.({
          category: 'session',
          event: 'ca-repin-succeeded',
          data: {
            reason,
            mode: info.mode,
            proxyPort: info.proxyPort,
            controlPort: info.controlPort,
            sha256: bundle.sha256,
          },
        })
        return { ok: true, info: this.engineManager.getInfo(), error: null }
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err)
        const error = redactDiagnosticsText(rawErr, 300)
        this.diagnosticsSink?.({
          category: 'error',
          event: 'ca-repin-failed',
          message: error,
          data: { reason, mode: info.mode, proxyPort: info.proxyPort, controlPort: info.controlPort },
        })
        return { ok: false, info: this.engineManager.getInfo(), error }
      }
    })().finally(() => {
      if (this.inFlightPromise === run) {
        this.inFlightPromise = null
      }
    })

    this.inFlightPromise = run
    return run
  }

  dispose(): void {
    this.disposed = true
    this.clearAutoTimer()
  }
}
