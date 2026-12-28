import { session, type Session } from 'electron'
import type { DiagnosticsSink } from './diagnostics'

export interface HttpCacheClearableSession {
  clearCache: () => Promise<void>
}

export interface HttpCacheRuntimeLike {
  sessionCtrl?: {
    getSession?: () => HttpCacheClearableSession | null | undefined
    getPartition?: () => string
  } | null
  profile?: { partition?: string } | null
  getSession?: () => HttpCacheClearableSession | null | undefined
  getPartition?: () => string
}

export interface HttpCacheProfileLike {
  partition: string
}

export interface ClearGamePartitionsHttpCacheOptions {
  runtimes: ReadonlyArray<HttpCacheRuntimeLike>
  profiles?: ReadonlyArray<HttpCacheProfileLike>
  getSessionByPartition?: (partition: string) => HttpCacheClearableSession | null | undefined
  diagnosticsSink?: DiagnosticsSink
  reason: string
}

export interface ClearGamePartitionsHttpCacheResult {
  partitionCount: number
  clearedCount: number
  failedCount: number
}

function defaultGetSessionByPartition(partition: string): HttpCacheClearableSession | null {
  try {
    if (typeof session?.fromPartition !== 'function') return null
    const sess: Session = session.fromPartition(partition)
    return sess && typeof sess.clearCache === 'function' ? sess : null
  } catch {
    return null
  }
}

function extractRuntimeCacheTarget(runtime: HttpCacheRuntimeLike): {
  partition: string
  session: HttpCacheClearableSession | null
} {
  const partition = (
    runtime.sessionCtrl?.getPartition?.() ??
    runtime.profile?.partition ??
    runtime.getPartition?.() ??
    ''
  ).trim()
  const sess = runtime.sessionCtrl?.getSession?.() ?? runtime.getSession?.() ?? null
  return {
    partition,
    session: sess && typeof sess.clearCache === 'function' ? sess : null,
  }
}

/**
 * Clears ONLY Chromium's HTTP disk/memory cache (`session.clearCache()`) across all
 * active and registered game profile partitions. Strictly never touches cookies,
 * localStorage, IndexedDB, service workers, or extension storage so login state
 * remains 100% intact while evicting poisoned `immutable` static assets.
 */
export async function clearGamePartitionsHttpCache(
  options: ClearGamePartitionsHttpCacheOptions,
): Promise<ClearGamePartitionsHttpCacheResult> {
  const resolveSession = options.getSessionByPartition ?? defaultGetSessionByPartition
  const seenPartitions = new Set<string>()
  const sessions = new Set<HttpCacheClearableSession>()

  for (const runtime of options.runtimes) {
    const target = extractRuntimeCacheTarget(runtime)
    if (target.partition) {
      seenPartitions.add(target.partition)
    }
    if (target.session) {
      sessions.add(target.session)
    }
  }

  for (const profile of options.profiles ?? []) {
    const partition = profile.partition?.trim()
    if (!partition || seenPartitions.has(partition)) continue
    seenPartitions.add(partition)
    const sess = resolveSession(partition)
    if (sess && typeof sess.clearCache === 'function') {
      sessions.add(sess)
    }
  }

  if (sessions.size === 0) {
    return { partitionCount: 0, clearedCount: 0, failedCount: 0 }
  }

  const settled = await Promise.allSettled(
    Array.from(sessions, (sess) => Promise.resolve(sess.clearCache())),
  )
  let clearedCount = 0
  let failedCount = 0
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      clearedCount += 1
    } else {
      failedCount += 1
    }
  }

  options.diagnosticsSink?.({
    category: 'session',
    event: 'browser-http-cache-cleared',
    data: {
      reason: options.reason,
      partitionCount: sessions.size,
      clearedCount,
      failedCount,
    },
  })

  return {
    partitionCount: sessions.size,
    clearedCount,
    failedCount,
  }
}

export interface AuditHttpCacheSyncDecision {
  shouldClear: boolean
  reason: string
}

const NO_CLEAR_DECISION: AuditHttpCacheSyncDecision = { shouldClear: false, reason: '' }

interface AsyncTaskResultSnapshot {
  fingerprint: string
  mutatedCount: number
}

interface AsyncTaskTrackerSpec {
  isTaskStatusActive(rec: Record<string, unknown>): boolean
  isSseActive(rec: Record<string, unknown>): boolean
  extractResult(rec: Record<string, unknown>): AsyncTaskResultSnapshot | null
  manualCompletedReason(mutatedCount: number): string
  externalMutatedReason: string
  sseCompletedReason: string
}

/**
 * Single-responsibility state machine tracking one asynchronous Go cache maintenance task
 * across manual trigger, task-status polling, external Web Console runs, and SSE transitions.
 */
class SingleAsyncTaskHttpCacheTracker {
  private pendingManual = false
  private sawActivePoll = false
  private lastSseActive = false
  private clearedForCurrent = false
  private hasBaseline = false
  private lastHandledFingerprint: string | null = null

  constructor(private readonly spec: AsyncTaskTrackerSpec) {}

  markStarted(): void {
    this.pendingManual = true
    this.clearedForCurrent = false
  }

  onTaskStatus(rec: Record<string, unknown>): AuditHttpCacheSyncDecision | null {
    const hadBaseline = this.hasBaseline
    this.hasBaseline = true

    if (this.spec.isTaskStatusActive(rec)) {
      this.sawActivePoll = true
      this.clearedForCurrent = false
      return null
    }

    const snapshot = this.spec.extractResult(rec)
    if (this.pendingManual || this.sawActivePoll) {
      const shouldClear = !this.clearedForCurrent
      this.pendingManual = false
      this.sawActivePoll = false
      this.clearedForCurrent = true
      if (snapshot) {
        this.lastHandledFingerprint = snapshot.fingerprint
      }
      if (!shouldClear) return null
      return {
        shouldClear: true,
        reason: this.spec.manualCompletedReason(snapshot?.mutatedCount ?? 0),
      }
    }

    if (!hadBaseline) {
      if (snapshot) {
        this.lastHandledFingerprint = snapshot.fingerprint
      }
      return null
    }

    if (snapshot && snapshot.fingerprint !== this.lastHandledFingerprint) {
      this.lastHandledFingerprint = snapshot.fingerprint
      if (snapshot.mutatedCount > 0 && !this.clearedForCurrent) {
        this.clearedForCurrent = true
        return { shouldClear: true, reason: this.spec.externalMutatedReason }
      }
    }
    return null
  }

  onSseStatus(rec: Record<string, unknown>): AuditHttpCacheSyncDecision | null {
    if (this.spec.isSseActive(rec)) {
      this.lastSseActive = true
      this.clearedForCurrent = false
      return null
    }

    const justFinished = this.lastSseActive
    this.lastSseActive = false
    if (justFinished && !this.clearedForCurrent) {
      this.pendingManual = false
      this.sawActivePoll = false
      this.clearedForCurrent = true
      return { shouldClear: true, reason: this.spec.sseCompletedReason }
    }
    return null
  }
}

const AUDIT_TASK_SPEC: AsyncTaskTrackerSpec = {
  isTaskStatusActive: (rec) => Boolean(rec.is_auditing),
  isSseActive: (rec) => Boolean(rec.is_auditing_cache ?? rec.is_auditing),
  extractResult(rec) {
    if (!rec.last_audit_result || typeof rec.last_audit_result !== 'object') return null
    const r = rec.last_audit_result as Record<string, unknown>
    const corrupted = typeof r.corrupted === 'number' ? r.corrupted : 0
    const fingerprint = JSON.stringify([
      String(r.task_id ?? rec.active_task_id ?? ''),
      typeof r.scanned === 'number' ? r.scanned : -1,
      typeof r.healthy === 'number' ? r.healthy : -1,
      corrupted,
      String(r.finished_at ?? r.completed_at ?? r.timestamp ?? ''),
    ])
    return { fingerprint, mutatedCount: corrupted }
  },
  manualCompletedReason: (corrupted) =>
    corrupted > 0 ? 'cache-audit-repaired' : 'cache-audit-completed',
  externalMutatedReason: 'cache-audit-repaired',
  sseCompletedReason: 'cache-audit-sse-completed',
}

const CLEAR_CATEGORY_TASK_SPEC: AsyncTaskTrackerSpec = {
  isTaskStatusActive: (rec) => Boolean(rec.is_clearing_category),
  isSseActive: (rec) => Boolean(rec.is_clearing_category_cache ?? rec.is_clearing_category),
  extractResult(rec) {
    if (!rec.last_cleanup_result || typeof rec.last_cleanup_result !== 'object') return null
    const r = rec.last_cleanup_result as Record<string, unknown>
    const deletedFiles = typeof r.deleted_files === 'number' ? r.deleted_files : 0
    const fingerprint = JSON.stringify([
      String(r.task_id ?? rec.active_task_id ?? ''),
      deletedFiles,
      typeof r.deleted_bytes === 'number' ? r.deleted_bytes : -1,
      String(r.finished_at ?? r.completed_at ?? r.timestamp ?? ''),
    ])
    return { fingerprint, mutatedCount: deletedFiles }
  },
  manualCompletedReason: () => 'cache-clear-category-completed',
  externalMutatedReason: 'cache-clear-category-completed',
  sseCompletedReason: 'cache-clear-category-sse-completed',
}

/**
 * Coordinates deduplicated Chromium HTTP cache invalidation when the Go engine's
 * asynchronous `/api/cache/audit` or `/api/cache/clear-category` tasks finish.
 */
export class CacheTaskHttpCacheSyncTracker {
  private readonly auditTracker = new SingleAsyncTaskHttpCacheTracker(AUDIT_TASK_SPEC)
  private readonly clearCategoryTracker = new SingleAsyncTaskHttpCacheTracker(
    CLEAR_CATEGORY_TASK_SPEC,
  )

  markAuditStarted(): void {
    this.auditTracker.markStarted()
  }

  markClearCategoryStarted(): void {
    this.clearCategoryTracker.markStarted()
  }

  onTaskStatus(payload: unknown): AuditHttpCacheSyncDecision {
    if (!payload || typeof payload !== 'object') return NO_CLEAR_DECISION
    const rec = payload as Record<string, unknown>
    const auditDecision = this.auditTracker.onTaskStatus(rec)
    const clearDecision = this.clearCategoryTracker.onTaskStatus(rec)
    return auditDecision ?? clearDecision ?? NO_CLEAR_DECISION
  }

  onSseStatus(payload: unknown): AuditHttpCacheSyncDecision {
    if (!payload || typeof payload !== 'object') return NO_CLEAR_DECISION
    const rec = payload as Record<string, unknown>
    const auditDecision = this.auditTracker.onSseStatus(rec)
    const clearDecision = this.clearCategoryTracker.onSseStatus(rec)
    return auditDecision ?? clearDecision ?? NO_CLEAR_DECISION
  }
}

export { CacheTaskHttpCacheSyncTracker as AuditHttpCacheSyncTracker }
