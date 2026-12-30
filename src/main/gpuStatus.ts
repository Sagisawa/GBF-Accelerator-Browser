import { app } from 'electron'
import { sanitizeGpuScalarString } from '@shared/gpuStatus'
import type {
  GpuStatusInfoLevel,
  GpuStatusQueryOptions,
  GpuStatusSnapshot,
} from '@shared/types'
import { extractGpuFeatureStatus, parseGpuStatusDevices } from './diagnosticsSnapshotHelpers'

const DEFAULT_COMPLETE_TIMEOUT_MS = 1500
const DEFAULT_BASIC_TIMEOUT_MS = 1000
const MAX_GL_RENDERER_LENGTH = 256
const MAX_GL_IMPL_PARTS_LENGTH = 128

export interface GpuStatusCollectorDeps {
  getGPUFeatureStatus?: () => unknown
  getGPUInfo?: (infoType: 'basic' | 'complete') => Promise<unknown>
  now?: () => number
  completeTimeoutMs?: number
  basicTimeoutMs?: number
}

interface TimeoutResult<T> {
  ok: boolean
  value?: T
}

/**
 * Electron's `FetchBasicInfo` (used by `getGPUInfo('basic')` and by Linux `getGPUInfo('complete')`)
 * still emits an `auxAttributes` object with basic flags (`optimus`, `amdSwitchable`,
 * `initializationTime`) and `glImplementationParts: "(gl=none,angle=none)"`, so classify
 * `'complete'` strictly by GL context fields (`glRenderer` / `glVersion` / `glVendor`).
 */
function hasCompleteGpuBackendInfo(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false
  const aux = (raw as { auxAttributes?: unknown }).auxAttributes
  if (!aux || typeof aux !== 'object') return false
  const rec = aux as Record<string, unknown>
  return Boolean(
    sanitizeGpuScalarString(rec.glRenderer, 16) ||
      sanitizeGpuScalarString(rec.glVersion, 16) ||
      sanitizeGpuScalarString(rec.glVendor, 16),
  )
}

function extractAuxString(raw: unknown, key: string, maxLength: number): string | null {
  if (!raw || typeof raw !== 'object') return null
  const aux = (raw as { auxAttributes?: unknown }).auxAttributes
  if (!aux || typeof aux !== 'object') return null
  return sanitizeGpuScalarString((aux as Record<string, unknown>)[key], maxLength) ?? null
}

function cloneSnapshot(snapshot: GpuStatusSnapshot): GpuStatusSnapshot {
  return {
    infoLevel: snapshot.infoLevel,
    featureStatusReady: snapshot.featureStatusReady,
    featureStatus: snapshot.featureStatus ? { ...snapshot.featureStatus } : null,
    glRenderer: snapshot.glRenderer,
    glImplementationParts: snapshot.glImplementationParts,
    devices: snapshot.devices ? snapshot.devices.map((d) => ({ ...d })) : null,
    gpuInfoUnavailable: snapshot.gpuInfoUnavailable,
    gpuProcessCrashCount: snapshot.gpuProcessCrashCount,
    acknowledgedCrashCount: snapshot.acknowledgedCrashCount,
    sampledAt: snapshot.sampledAt,
  }
}

async function resolveWithTimeout<T>(
  factory: () => Promise<T>,
  timeoutMs: number,
): Promise<TimeoutResult<T>> {
  let rawPromise: Promise<T>
  try {
    rawPromise = Promise.resolve(factory())
  } catch {
    return { ok: false }
  }
  // Prevent late rejections after timeout from becoming process-level unhandledRejection events.
  rawPromise.catch(() => {})

  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const safeTimeoutMs = Math.max(0, timeoutMs)
    const timeoutPromise = new Promise<TimeoutResult<T>>((resolve) => {
      timer = setTimeout(() => {
        timer = null
        resolve({ ok: false })
      }, safeTimeoutMs)
      if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
        ;(timer as NodeJS.Timeout).unref()
      }
    })
    const valuePromise = rawPromise.then(
      (value): TimeoutResult<T> => ({ ok: true, value }),
      (): TimeoutResult<T> => ({ ok: false }),
    )
    return await Promise.race([valuePromise, timeoutPromise])
  } finally {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
}

/**
 * On-demand GPU status sampler for the Accelerator health check card.
 *
 * - Never polls in the background and performs zero work during construction (safe to instantiate
 *   at module top-level before `app.whenReady()` so early GPU process crashes are still counted).
 * - Samples `getGPUFeatureStatus()` AFTER `getGPUInfo(...)` settles and only when `featureStatusReady`
 *   is confirmed for the current crash epoch, so pre-init or post-crash transient `disabled_software`
 *   flags are never mistaken for real software fallback.
 * - Maintains process-wide `acknowledgedCrashCount` so crash recovery acknowledgments stay
 *   consistent across main shell, inline panel, and detached tool-panel windows.
 * - Deduplicates concurrent in-flight probes, caches `'complete'` snapshots (invalidated on
 *   `gpu-info-update` / `child-process-gone`), and never pins `'basic'` or `'unavailable'` results.
 */
export class GpuStatusCollector {
  private readonly getGPUFeatureStatusFn: () => unknown
  private readonly getGPUInfoFn: (infoType: 'basic' | 'complete') => Promise<unknown>
  private readonly now: () => number
  private readonly completeTimeoutMs: number
  private readonly basicTimeoutMs: number

  private cached: GpuStatusSnapshot | null = null
  private inFlight: { promise: Promise<GpuStatusSnapshot>; seq: number } | null = null
  private gpuProcessCrashCount = 0
  private acknowledgedCrashCount = 0
  private crashEpoch = 0
  private probeSeq = 0
  private hasGpuInfoUpdated = false

  constructor(deps: GpuStatusCollectorDeps = {}) {
    this.getGPUFeatureStatusFn =
      deps.getGPUFeatureStatus ??
      (() => (typeof app.getGPUFeatureStatus === 'function' ? app.getGPUFeatureStatus() : null))
    this.getGPUInfoFn =
      deps.getGPUInfo ??
      ((infoType) =>
        typeof app.getGPUInfo === 'function'
          ? app.getGPUInfo(infoType)
          : Promise.reject(new Error('app.getGPUInfo unavailable')))
    this.now = deps.now ?? (() => Date.now())
    this.completeTimeoutMs = deps.completeTimeoutMs ?? DEFAULT_COMPLETE_TIMEOUT_MS
    this.basicTimeoutMs = deps.basicTimeoutMs ?? DEFAULT_BASIC_TIMEOUT_MS
  }

  onGpuInfoUpdated(): void {
    this.hasGpuInfoUpdated = true
    this.cached = null
  }

  onGpuProcessGone(reason?: string): void {
    if (reason === 'clean-exit') return
    this.gpuProcessCrashCount += 1
    this.crashEpoch += 1
    this.hasGpuInfoUpdated = false
    this.cached = null
    this.inFlight = null
  }

  private applyCrashAcknowledgment(ackCount: number | undefined): void {
    if (typeof ackCount !== 'number' || !Number.isFinite(ackCount) || ackCount <= 0) {
      return
    }
    const clamped = Math.min(Math.floor(ackCount), this.gpuProcessCrashCount)
    if (clamped > this.acknowledgedCrashCount) {
      this.acknowledgedCrashCount = clamped
      if (this.cached) {
        this.cached = {
          ...this.cached,
          acknowledgedCrashCount: this.acknowledgedCrashCount,
        }
      }
    }
  }

  getStatus(options?: GpuStatusQueryOptions): Promise<GpuStatusSnapshot> {
    this.applyCrashAcknowledgment(options?.acknowledgeCrashCount)

    const force = Boolean(options?.force)
    const maxAgeMs =
      typeof options?.maxAgeMs === 'number' &&
      Number.isFinite(options.maxAgeMs) &&
      options.maxAgeMs >= 0
        ? options.maxAgeMs
        : null

    if (!force && this.cached) {
      if (maxAgeMs === null || this.now() - this.cached.sampledAt <= maxAgeMs) {
        return Promise.resolve(cloneSnapshot(this.cached))
      }
      this.cached = null
    }

    if (force) {
      this.cached = null
      this.inFlight = null
    }

    if (this.inFlight) {
      return this.inFlight.promise.then(cloneSnapshot)
    }

    const startCrashEpoch = this.crashEpoch
    const seq = ++this.probeSeq
    const entry: { promise: Promise<GpuStatusSnapshot>; seq: number } = {
      promise: null as unknown as Promise<GpuStatusSnapshot>,
      seq,
    }
    const promise = this.sample(startCrashEpoch, seq).finally(() => {
      if (this.inFlight === entry) {
        this.inFlight = null
      }
    })
    entry.promise = promise
    this.inFlight = entry
    return promise.then(cloneSnapshot)
  }

  private safeReadFeatureStatus(): Record<string, string> | null {
    try {
      return extractGpuFeatureStatus(this.getGPUFeatureStatusFn())
    } catch {
      return null
    }
  }

  private async sample(startCrashEpoch: number, seq: number): Promise<GpuStatusSnapshot> {
    let rawInfo: unknown = null
    let infoLevel: GpuStatusInfoLevel = 'unavailable'
    let gpuInfoUnavailable = false

    const completeRes = await resolveWithTimeout(
      () => this.getGPUInfoFn('complete'),
      this.completeTimeoutMs,
    )
    if (completeRes.ok) {
      rawInfo = completeRes.value
      infoLevel = hasCompleteGpuBackendInfo(rawInfo) ? 'complete' : 'basic'
    } else {
      // Note: On Windows, Electron's `getGPUInfo('basic')` runs `CollectBasicGraphicsInfo`
      // synchronously on the main thread before returning an already-resolved Promise, so
      // `basicTimeoutMs` only bounds async/mock implementations rather than OS DXGI enumeration.
      const basicRes = await resolveWithTimeout(
        () => this.getGPUInfoFn('basic'),
        this.basicTimeoutMs,
      )
      if (basicRes.ok) {
        rawInfo = basicRes.value
        infoLevel = 'basic'
      } else {
        infoLevel = 'unavailable'
        gpuInfoUnavailable = true
      }
    }

    // Only trust `getGPUFeatureStatus()` when no GPU crash invalidated this probe mid-flight
    // AND either `'complete'` resolved with GL backend details or `gpu-info-update` already fired.
    const epochUnchanged = startCrashEpoch === this.crashEpoch
    const featureStatusReady =
      epochUnchanged && (infoLevel === 'complete' || this.hasGpuInfoUpdated)
    const featureStatus = featureStatusReady ? this.safeReadFeatureStatus() : null
    const snapshot: GpuStatusSnapshot = {
      infoLevel,
      featureStatusReady,
      featureStatus,
      glRenderer: extractAuxString(rawInfo, 'glRenderer', MAX_GL_RENDERER_LENGTH),
      // `FetchBasicInfo` unconditionally emits `(gl=none,angle=none)` even on healthy GPUs,
      // so only expose `glImplementationParts` from true `'complete'` GL backend probes.
      glImplementationParts:
        infoLevel === 'complete'
          ? extractAuxString(rawInfo, 'glImplementationParts', MAX_GL_IMPL_PARTS_LENGTH)
          : null,
      devices: parseGpuStatusDevices(rawInfo),
      gpuInfoUnavailable,
      gpuProcessCrashCount: this.gpuProcessCrashCount,
      acknowledgedCrashCount: this.acknowledgedCrashCount,
      sampledAt: this.now(),
    }

    // Only cache complete snapshots that were not superseded by a GPU crash or a newer probe.
    if (infoLevel === 'complete' && epochUnchanged && seq === this.probeSeq) {
      this.cached = snapshot
    }

    return snapshot
  }
}
