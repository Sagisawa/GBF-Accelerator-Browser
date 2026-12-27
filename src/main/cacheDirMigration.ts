import fs from 'node:fs'
import path from 'node:path'
import {
  CACHE_MIGRATION_WHITELIST,
  type CacheDirMigrationInput,
  type CacheDirMigrationMode,
  type CacheDirMigrationPreview,
  type CacheDirMigrationProgress,
  type CacheDirMigrationResult,
  type CacheDirRiskInfo,
  type EngineInfo,
} from '@shared/types'
import { writeJsonAtomic } from './atomicFile'
import {
  getCacheDirRiskValidationCode,
  isCacheDirBlockedRisk,
  isDriveOrUncRootPath,
  isSameOrChildPath,
  normalizePathForCompare,
  validateCacheDirReadWrite,
  type CacheDirReadWriteValidationResult,
} from './cacheDirSafety'
import { normalizeCacheDir } from './cacheDiscovery'
import type { DiagnosticsSink } from './diagnostics'

/** Extra transient cache temp file cleaned on the source directory after successful migration. */
const TRANSIENT_SOURCE_FILES = ['.gbf_meta_index.v1.tmp'] as const
const COPY_CONCURRENCY = 4
const STAT_CONCURRENCY = 8
const PROGRESS_EMIT_INTERVAL_MS = 120
const MAX_ANCESTOR_WALK_DEPTH = 64
const MIN_SPACE_HEADROOM_BYTES = 32 * 1024 * 1024
const MAX_SPACE_HEADROOM_BYTES = 200 * 1024 * 1024
const DEFAULT_RENAME_RETRY_DELAYS_MS: readonly number[] = [100, 200, 400, 800]
const TRANSIENT_RENAME_ERR_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

export interface CacheDirMigrationEngineLike {
  getInfo(): EngineInfo
  stop(): Promise<void>
  start(): Promise<EngineInfo>
  updateDetectedCacheDir?(cacheDir: string): void
}

export interface CacheDirMigrationServiceDeps {
  userDataDir: string
  platform?: NodeJS.Platform
  engineManager: CacheDirMigrationEngineLike
  assessCacheDirRisk: (dirPath: string) => CacheDirRiskInfo | null
  validateCacheDirReadWrite?: (dirPath: string) => CacheDirReadWriteValidationResult
  /** Called after the sidecar restarts on the new cache directory to re-pin CA & restore sessions. */
  onEngineRestarted?: () => Promise<void> | void
  /** Broadcasts progress snapshots to shell renderers. */
  onProgress?: (progress: CacheDirMigrationProgress) => void
  diagnosticsSink?: DiagnosticsSink
  /** Optional override for disk free space lookup (bytes) for deterministic unit tests. */
  getAvailableDiskBytes?: (dirPath: string) => Promise<number | null>
  /** Optional override for rename (e.g. simulating EXDEV cross-volume copy in unit tests). */
  renameFn?: (src: string, dest: string) => Promise<void>
  /** Optional backoff delays (ms) for transient Windows EBUSY/EPERM/EACCES rename retries. */
  renameRetryDelaysMs?: readonly number[]
  /** Optional override for volume equality check (deterministic cross-volume tests). */
  isSameVolumeFn?: (sourceDir: string, targetDir: string) => Promise<boolean>
}

interface ScannedFileItem {
  relPath: string
  size: number
}

interface WhitelistScanSummary {
  entries: string[]
  files: ScannedFileItem[]
  emptyDirs: string[]
  totalFiles: number
  totalBytes: number
}

interface MigrationJournal {
  readonly mode: CacheDirMigrationMode
  readonly sourceDir: string
  readonly targetDir: string
  sameVolume: boolean
  totalFiles: number
  totalBytes: number
  readonly movedByRename: string[]
  readonly copiedTopEntries: string[]
  backupDir: string | null
  readonly backedUpEntries: string[]
  engineStopped: boolean
  configUpdatedToTarget: boolean
}

class MigrationCancelledError extends Error {
  constructor() {
    super('Cache migration cancelled')
    this.name = 'MigrationCancelledError'
  }
}

class InsufficientDiskSpaceError extends Error {
  readonly code = 'INSUFFICIENT_DISK_SPACE'
  readonly requiredBytes: number
  readonly availableBytes: number
  constructor(requiredBytes: number, availableBytes: number) {
    super('Insufficient free disk space on the target drive')
    this.name = 'InsufficientDiskSpaceError'
    this.requiredBytes = requiredBytes
    this.availableBytes = availableBytes
  }
}

function getErrCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code
    return typeof code === 'string' ? code : ''
  }
  return ''
}

function getRootValidationCode(rawPath: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return 'ERR_ROOT_DIRECTORY'
  const slashed = rawPath.trim().replace(/\//g, '\\')
  if (/^\\\\\?\\UNC\\/i.test(slashed) || /^\\\\[^\\]/.test(slashed)) {
    return 'ERR_UNC_ROOT'
  }
  return 'ERR_DRIVE_ROOT'
}

function buildPreviewResult(
  partial: Partial<CacheDirMigrationPreview> &
    Pick<CacheDirMigrationPreview, 'ok' | 'canMigrate' | 'sourceDir' | 'targetDir'>,
): CacheDirMigrationPreview {
  return {
    entries: [],
    totalFiles: 0,
    totalBytes: 0,
    sameVolume: false,
    targetHasExistingCache: false,
    ...partial,
  }
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new MigrationCancelledError()
  if (ms <= 0) return
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new MigrationCancelledError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function resolveNearestExistingAncestor(
  targetPath: string,
  platform: NodeJS.Platform,
): Promise<string | null> {
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  let current = targetPath
  for (let depth = 0; depth < MAX_ANCESTOR_WALK_DEPTH; depth += 1) {
    try {
      const st = await fs.promises.stat(current)
      if (st.isDirectory()) return current
    } catch {
      // Walk up
    }
    const parent = pathApi.dirname(current)
    if (!parent || parent === current) break
    current = parent
  }
  return null
}

function extractWin32VolumeRoot(raw: string): string {
  const norm = normalizePathForCompare(raw, 'win32')
  const driveMatch = /^([a-z]:)\\/.exec(norm)
  if (driveMatch) return driveMatch[1]
  const uncMatch = /^(\\\\[^\\]+\\[^\\]+)/.exec(norm)
  if (uncMatch) return uncMatch[1]
  return ''
}

async function defaultIsSameVolume(
  sourceDir: string,
  targetDir: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  const srcAncestor = (await resolveNearestExistingAncestor(sourceDir, platform)) ?? sourceDir
  const dstAncestor = (await resolveNearestExistingAncestor(targetDir, platform)) ?? targetDir
  let resolvedSrc = srcAncestor
  let resolvedDst = dstAncestor
  try {
    resolvedSrc = await fs.promises.realpath(srcAncestor)
  } catch {
    // Keep original ancestor
  }
  try {
    resolvedDst = await fs.promises.realpath(dstAncestor)
  } catch {
    // Keep original ancestor
  }

  if (platform === 'win32') {
    const srcRoot = extractWin32VolumeRoot(resolvedSrc)
    const dstRoot = extractWin32VolumeRoot(resolvedDst)
    if (srcRoot && dstRoot) {
      return srcRoot === dstRoot
    }
  }

  try {
    const [srcStat, dstStat] = await Promise.all([
      fs.promises.stat(resolvedSrc),
      fs.promises.stat(resolvedDst),
    ])
    return srcStat.dev === dstStat.dev
  } catch {
    return false
  }
}

async function defaultGetAvailableDiskBytes(
  targetDir: string,
  platform: NodeJS.Platform,
): Promise<number | null> {
  const statfsFn = (fs.promises as Partial<typeof fs.promises>).statfs
  if (typeof statfsFn !== 'function') return null
  const ancestor = await resolveNearestExistingAncestor(targetDir, platform)
  if (!ancestor) return null
  try {
    const info = await statfsFn(ancestor)
    const free = Number(info.bavail) * Number(info.bsize)
    return Number.isFinite(free) && free >= 0 ? free : null
  } catch {
    return null
  }
}

function requiredFreeBytesForCopy(totalBytes: number): number {
  const headroom = Math.min(
    MAX_SPACE_HEADROOM_BYTES,
    Math.max(MIN_SPACE_HEADROOM_BYTES, Math.ceil(totalBytes * 0.05)),
  )
  return totalBytes + headroom
}

async function listPresentWhitelistEntries(dirPath: string): Promise<string[]> {
  const present: string[] = []
  for (const name of CACHE_MIGRATION_WHITELIST) {
    try {
      const st = await fs.promises.lstat(path.join(dirPath, name))
      if (st.isDirectory() || st.isFile()) {
        present.push(name)
      }
    } catch {
      // Not present
    }
  }
  return present
}

async function scanWhitelistContents(
  sourceDir: string,
  options?: {
    signal?: AbortSignal
    onlyEntries?: readonly string[]
    collectItems?: boolean
  },
): Promise<WhitelistScanSummary> {
  const signal = options?.signal
  const collectItems = options?.collectItems !== false
  const entries = options?.onlyEntries
    ? [...options.onlyEntries]
    : await listPresentWhitelistEntries(sourceDir)
  const files: ScannedFileItem[] = []
  const emptyDirs: string[] = []
  let totalFiles = 0
  let totalBytes = 0

  const statBatch = async (
    batch: Array<{ absPath: string; relPath: string }>,
  ): Promise<void> => {
    if (batch.length === 0) return
    if (signal?.aborted) throw new MigrationCancelledError()
    const stats = await Promise.all(
      batch.map(async (item) => {
        try {
          const st = await fs.promises.lstat(item.absPath)
          return { relPath: item.relPath, size: st.size }
        } catch {
          return null
        }
      }),
    )
    if (signal?.aborted) throw new MigrationCancelledError()
    for (const item of stats) {
      if (!item) continue
      totalFiles += 1
      totalBytes += item.size
      if (collectItems) {
        files.push(item)
      }
    }
  }

  const walkDir = async (absDir: string, relDir: string): Promise<void> => {
    if (signal?.aborted) throw new MigrationCancelledError()
    let hasChild = false
    const pendingStatBatch: Array<{ absPath: string; relPath: string }> = []
    const subDirs: Array<{ absPath: string; relPath: string }> = []

    const dir = await fs.promises.opendir(absDir)
    try {
      for await (const dirent of dir) {
        if (signal?.aborted) throw new MigrationCancelledError()
        hasChild = true
        if (dirent.isSymbolicLink()) {
          // Never follow symlinks inside cache trees.
          continue
        }
        const childAbs = path.join(absDir, dirent.name)
        const childRel = path.join(relDir, dirent.name)
        if (dirent.isDirectory()) {
          subDirs.push({ absPath: childAbs, relPath: childRel })
        } else if (dirent.isFile()) {
          pendingStatBatch.push({ absPath: childAbs, relPath: childRel })
          if (pendingStatBatch.length >= STAT_CONCURRENCY) {
            await statBatch(pendingStatBatch.splice(0, pendingStatBatch.length))
          }
        }
      }
    } finally {
      await dir.close().catch(() => {})
    }

    await statBatch(pendingStatBatch)

    if (!hasChild && collectItems) {
      emptyDirs.push(relDir)
    }
    for (const sub of subDirs) {
      await walkDir(sub.absPath, sub.relPath)
    }
  }

  for (const name of entries) {
    if (signal?.aborted) throw new MigrationCancelledError()
    const absEntry = path.join(sourceDir, name)
    let st: fs.Stats
    try {
      st = await fs.promises.lstat(absEntry)
    } catch {
      continue
    }
    if (st.isSymbolicLink()) continue
    if (st.isFile()) {
      totalFiles += 1
      totalBytes += st.size
      if (collectItems) {
        files.push({ relPath: name, size: st.size })
      }
    } else if (st.isDirectory()) {
      await walkDir(absEntry, name)
    }
  }

  return { entries, files, emptyDirs, totalFiles, totalBytes }
}

async function readEngineConfigRecord(cfgPath: string): Promise<Record<string, unknown>> {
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

async function copyFilesBounded(options: {
  sourceDir: string
  targetDir: string
  files: readonly ScannedFileItem[]
  emptyDirs: readonly string[]
  signal: AbortSignal
  onFileCopied: (file: ScannedFileItem) => void
}): Promise<void> {
  const { sourceDir, targetDir, files, emptyDirs, signal, onFileCopied } = options
  const createdDirs = new Set<string>()
  const ensureDir = async (dirPath: string): Promise<void> => {
    if (createdDirs.has(dirPath)) return
    await fs.promises.mkdir(dirPath, { recursive: true })
    createdDirs.add(dirPath)
  }

  for (const relDir of emptyDirs) {
    if (signal.aborted) throw new MigrationCancelledError()
    await ensureDir(path.join(targetDir, relDir))
  }

  let nextIdx = 0
  let firstError: unknown = null

  const worker = async (): Promise<void> => {
    while (true) {
      if (firstError) return
      if (signal.aborted) {
        firstError = new MigrationCancelledError()
        return
      }
      const idx = nextIdx
      nextIdx += 1
      if (idx >= files.length) return
      const item = files[idx]
      try {
        const dstPath = path.join(targetDir, item.relPath)
        await ensureDir(path.dirname(dstPath))
        if (signal.aborted) {
          firstError = new MigrationCancelledError()
          return
        }
        await fs.promises.copyFile(path.join(sourceDir, item.relPath), dstPath)
        onFileCopied(item)
      } catch (err) {
        if (!firstError) {
          firstError = signal.aborted ? new MigrationCancelledError() : err
        }
        return
      }
    }
  }

  const workerCount = Math.min(COPY_CONCURRENCY, Math.max(1, files.length))
  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  if (firstError) {
    throw firstError
  }
}

/**
 * Safely migrates whitelisted GBF cache entries (`assets*`, `hosts`, `.gbf_cache`,
 * `.gbf_meta_index.v1`) out of a risky install/managed directory to a validated
 * target folder for the managed (`spawned`) Go sidecar.
 *
 * Safety & performance invariants:
 * - Strictly operates on `CACHE_MIGRATION_WHITELIST`; never touches app binaries/resources.
 * - Stops the managed Go sidecar first to release all Windows file locks cleanly.
 * - Same-volume moves run O(6) whitelist detection + atomic `rename` with zero redundant
 *   recursive scans; cross-volume transfers fall back to bounded async copy with free-space
 *   preflight and cancellation.
 * - Only removes copied source whitelist entries AFTER the restarted sidecar is live (`spawned`).
 */
export class CacheDirMigrationService {
  private readonly userDataDir: string
  private readonly platform: NodeJS.Platform
  private readonly engineManager: CacheDirMigrationEngineLike
  private readonly assessCacheDirRisk: (dirPath: string) => CacheDirRiskInfo | null
  private readonly validateReadWrite: (dirPath: string) => CacheDirReadWriteValidationResult
  private readonly onEngineRestarted?: () => Promise<void> | void
  private readonly onProgress?: (progress: CacheDirMigrationProgress) => void
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly getAvailableDiskBytes: (dirPath: string) => Promise<number | null>
  private readonly renameFn: (src: string, dest: string) => Promise<void>
  private readonly renameRetryDelaysMs: readonly number[]
  private readonly isSameVolumeFn: (sourceDir: string, targetDir: string) => Promise<boolean>

  private activeController: AbortController | null = null
  private activeRunPromise: Promise<CacheDirMigrationResult> | null = null
  private disposed = false

  constructor(deps: CacheDirMigrationServiceDeps) {
    this.userDataDir = deps.userDataDir
    this.platform = deps.platform ?? process.platform
    this.engineManager = deps.engineManager
    this.assessCacheDirRisk = deps.assessCacheDirRisk
    this.validateReadWrite =
      deps.validateCacheDirReadWrite ??
      ((dirPath) => validateCacheDirReadWrite(dirPath, { platform: this.platform }))
    this.onEngineRestarted = deps.onEngineRestarted
    this.onProgress = deps.onProgress
    this.diagnosticsSink = deps.diagnosticsSink
    this.getAvailableDiskBytes =
      deps.getAvailableDiskBytes ?? ((p) => defaultGetAvailableDiskBytes(p, this.platform))
    this.renameFn = deps.renameFn ?? ((src, dest) => fs.promises.rename(src, dest))
    this.renameRetryDelaysMs = deps.renameRetryDelaysMs ?? DEFAULT_RENAME_RETRY_DELAYS_MS
    this.isSameVolumeFn =
      deps.isSameVolumeFn ?? ((src, dst) => defaultIsSameVolume(src, dst, this.platform))
  }

  isRunning(): boolean {
    return this.activeController !== null
  }

  cancel(): boolean {
    if (!this.activeController) return false
    this.activeController.abort()
    return true
  }

  /**
   * Cancels any active migration and waits (bounded by `timeoutMs`) for rollback
   * cleanup to finish so app shutdown never interrupts in-progress file restoration.
   */
  async dispose(timeoutMs = 5000): Promise<void> {
    this.disposed = true
    this.cancel()
    const pending = this.activeRunPromise
    if (!pending) return
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      await Promise.race([
        pending.catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private emitProgress(progress: CacheDirMigrationProgress): void {
    this.onProgress?.(progress)
  }

  private getPathApi() {
    return this.platform === 'win32' ? path.win32 : path.posix
  }

  private getEngineCwd(): string | undefined {
    const bin = this.engineManager.getInfo().binaryPath
    return bin ? this.getPathApi().dirname(bin) : undefined
  }

  private normalizeDir(raw: string): string {
    const trimmed = raw.trim()
    if (!trimmed) return ''
    return normalizeCacheDir(trimmed, fs, {
      pathApi: this.getPathApi(),
      baseDir: this.getEngineCwd(),
    })
  }

  private resolveCurrentSourceDir(): string {
    const raw = (this.engineManager.getInfo().detectedCacheDir ?? '').trim()
    return raw ? this.normalizeDir(raw) : ''
  }

  private getEngineConfigPath(): string {
    return path.join(this.userDataDir, 'engine', 'config.json')
  }

  private async writeConfigCacheDir(nextDir: string): Promise<void> {
    const cfgPath = this.getEngineConfigPath()
    const existing = await readEngineConfigRecord(cfgPath)
    await writeJsonAtomic(cfgPath, {
      ...existing,
      cache_dir: nextDir,
    })
  }

  private async restartManagedEngine(options: { requireSpawned: boolean }): Promise<void> {
    const restarted = await this.engineManager.start()
    if (options.requireSpawned && restarted.mode !== 'spawned') {
      throw new Error(
        restarted.error || 'Managed engine failed to restart on the new cache directory',
      )
    }
    await Promise.resolve(this.onEngineRestarted?.())
  }

  private async renameWithRetry(
    src: string,
    dest: string,
    signal?: AbortSignal,
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted) throw new MigrationCancelledError()
      try {
        await this.renameFn(src, dest)
        return
      } catch (err) {
        const code = getErrCode(err)
        const shouldRetry =
          TRANSIENT_RENAME_ERR_CODES.has(code) && attempt < this.renameRetryDelaysMs.length
        if (!shouldRetry) {
          throw err
        }
        await sleepWithAbort(this.renameRetryDelaysMs[attempt], signal)
      }
    }
  }

  private validateTargetAndOverlap(
    sourceDir: string,
    rawTargetDir: string,
  ):
    | { ok: true; targetDir: string }
    | {
        ok: false
        targetDir: string
        reasonCode: CacheDirMigrationPreview['reasonCode']
        validationCode?: string
        installDir?: string
        recommendedDir?: string
        error: string
      } {
    const trimmed = rawTargetDir?.trim() ?? ''
    if (!trimmed) {
      return {
        ok: false,
        targetDir: '',
        reasonCode: 'TARGET_NOT_WRITABLE',
        validationCode: 'ERR_DIRECTORY_NOT_WRITABLE',
        error: 'Target cache directory is empty',
      }
    }

    const risk = this.assessCacheDirRisk(trimmed)
    if (risk && isCacheDirBlockedRisk(risk)) {
      return {
        ok: false,
        targetDir: this.normalizeDir(trimmed),
        reasonCode: 'TARGET_RISKY',
        validationCode: getCacheDirRiskValidationCode(risk),
        installDir: risk.installDir,
        recommendedDir: risk.recommendedDir,
        error: 'Target cache directory cannot be inside the application installation directory',
      }
    }

    // Explicitly reject drive roots, UNC roots, and POSIX `/` BEFORE `normalizeDir`
    // so we never trigger synchronous SMB `fs.existsSync` probes on UNC roots (and
    // because `validateCacheDirReadWrite` skips write-probing roots).
    if (isDriveOrUncRootPath(trimmed, this.platform)) {
      return {
        ok: false,
        targetDir: trimmed,
        reasonCode: 'TARGET_NOT_WRITABLE',
        validationCode: getRootValidationCode(trimmed, this.platform),
        error: 'Target cache directory cannot be a drive or filesystem root',
      }
    }

    const targetDir = this.normalizeDir(trimmed)
    if (isDriveOrUncRootPath(targetDir, this.platform)) {
      return {
        ok: false,
        targetDir,
        reasonCode: 'TARGET_NOT_WRITABLE',
        validationCode: getRootValidationCode(targetDir, this.platform),
        error: 'Target cache directory cannot be a drive or filesystem root',
      }
    }

    const rw = this.validateReadWrite(targetDir)
    if (!rw.ok) {
      const reasonCode =
        rw.code === 'ERR_DIRECTORY_NOT_READABLE'
          ? 'TARGET_NOT_READABLE'
          : rw.code === 'ERR_NOT_A_DIRECTORY'
            ? 'TARGET_NOT_A_DIRECTORY'
            : 'TARGET_NOT_WRITABLE'
      return {
        ok: false,
        targetDir,
        reasonCode,
        validationCode: rw.code ?? 'ERR_DIRECTORY_NOT_WRITABLE',
        error: rw.error ?? 'Target cache directory is not readable or writable',
      }
    }

    if (sourceDir) {
      const srcNorm = normalizePathForCompare(sourceDir, this.platform)
      const dstNorm = normalizePathForCompare(targetDir, this.platform)
      if (srcNorm === dstNorm) {
        return {
          ok: false,
          targetDir,
          reasonCode: 'SAME_DIRECTORY',
          error: 'Target directory is the same as the current cache directory',
        }
      }
      if (isSameOrChildPath(targetDir, sourceDir, this.platform)) {
        return {
          ok: false,
          targetDir,
          reasonCode: 'TARGET_INSIDE_SOURCE',
          error: 'Target directory cannot be inside the current cache directory',
        }
      }
      if (isSameOrChildPath(sourceDir, targetDir, this.platform)) {
        return {
          ok: false,
          targetDir,
          reasonCode: 'SOURCE_INSIDE_TARGET',
          error: 'Target directory cannot be an ancestor of the current cache directory',
        }
      }
    }

    return { ok: true, targetDir }
  }

  async preview(rawTargetDir: string): Promise<CacheDirMigrationPreview> {
    const info = this.engineManager.getInfo()
    const sourceDir = this.resolveCurrentSourceDir()

    const checked = this.validateTargetAndOverlap(sourceDir, rawTargetDir)
    if (!checked.ok) {
      return buildPreviewResult({
        ok: false,
        canMigrate: false,
        reasonCode: checked.reasonCode,
        validationCode: checked.validationCode,
        installDir: checked.installDir,
        recommendedDir: checked.recommendedDir,
        sourceDir,
        targetDir: checked.targetDir,
        error: checked.error,
      })
    }
    const { targetDir } = checked

    if (this.activeController) {
      return buildPreviewResult({
        ok: false,
        canMigrate: false,
        reasonCode: 'MIGRATION_IN_PROGRESS',
        sourceDir,
        targetDir,
        error: 'A cache migration is already in progress',
      })
    }

    if (info.mode !== 'spawned') {
      return buildPreviewResult({
        ok: true,
        canMigrate: false,
        reasonCode: 'ENGINE_NOT_SPAWNED',
        sourceDir,
        targetDir,
      })
    }

    if (!sourceDir) {
      return buildPreviewResult({
        ok: true,
        canMigrate: false,
        reasonCode: 'SOURCE_NOT_FOUND',
        sourceDir: '',
        targetDir,
      })
    }

    try {
      const st = await fs.promises.stat(sourceDir)
      if (!st.isDirectory()) {
        return buildPreviewResult({
          ok: true,
          canMigrate: false,
          reasonCode: 'SOURCE_NOT_FOUND',
          sourceDir,
          targetDir,
        })
      }
    } catch {
      return buildPreviewResult({
        ok: true,
        canMigrate: false,
        reasonCode: 'SOURCE_NOT_FOUND',
        sourceDir,
        targetDir,
      })
    }

    // `collectItems: false` avoids retaining tens of thousands of file paths in memory during preview.
    const [scan, targetEntries, sameVolume] = await Promise.all([
      scanWhitelistContents(sourceDir, { collectItems: false }),
      listPresentWhitelistEntries(targetDir),
      this.isSameVolumeFn(sourceDir, targetDir),
    ])

    if (scan.entries.length === 0) {
      return buildPreviewResult({
        ok: true,
        canMigrate: false,
        reasonCode: 'NOTHING_TO_MIGRATE',
        sourceDir,
        targetDir,
        sameVolume,
        targetHasExistingCache: targetEntries.length > 0,
      })
    }

    let targetFreeBytes: number | null = null
    if (!sameVolume) {
      targetFreeBytes = await this.getAvailableDiskBytes(targetDir)
      if (targetFreeBytes !== null && targetFreeBytes < requiredFreeBytesForCopy(scan.totalBytes)) {
        return buildPreviewResult({
          ok: false,
          canMigrate: false,
          reasonCode: 'INSUFFICIENT_DISK_SPACE',
          sourceDir,
          targetDir,
          entries: scan.entries,
          totalFiles: scan.totalFiles,
          totalBytes: scan.totalBytes,
          sameVolume,
          targetHasExistingCache: targetEntries.length > 0,
          targetFreeBytes,
          error: 'Insufficient free disk space on the target drive',
        })
      }
    }

    return buildPreviewResult({
      ok: true,
      canMigrate: true,
      sourceDir,
      targetDir,
      entries: scan.entries,
      totalFiles: scan.totalFiles,
      totalBytes: scan.totalBytes,
      sameVolume,
      targetHasExistingCache: targetEntries.length > 0,
      targetFreeBytes,
    })
  }

  async migrate(input: CacheDirMigrationInput): Promise<CacheDirMigrationResult> {
    if (this.disposed) {
      return { ok: false, mode: input.mode, error: 'Application is shutting down' }
    }
    if (this.activeController) {
      return {
        ok: false,
        mode: input.mode,
        code: 'MIGRATION_IN_PROGRESS',
        error: 'A cache migration is already in progress',
      }
    }

    const mode = input.mode
    const sourceDir = this.resolveCurrentSourceDir()
    const checked = this.validateTargetAndOverlap(sourceDir, input.targetDir)
    if (!checked.ok) {
      return {
        ok: false,
        mode,
        code: checked.validationCode ?? checked.reasonCode,
        validationCode: checked.validationCode,
        installDir: checked.installDir,
        recommendedDir: checked.recommendedDir,
        error: checked.error,
      }
    }
    const { targetDir } = checked

    if (this.engineManager.getInfo().mode !== 'spawned') {
      return {
        ok: false,
        mode,
        code: 'ENGINE_NOT_SPAWNED',
        error: 'Automatic migration requires the managed accelerator engine',
      }
    }

    const controller = new AbortController()
    this.activeController = controller

    const runPromise = this.runMigration(controller, mode, sourceDir, targetDir).finally(() => {
      if (this.activeController === controller) {
        this.activeController = null
      }
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null
      }
    })
    this.activeRunPromise = runPromise
    return runPromise
  }

  private emitJournalPhase(
    journal: MigrationJournal,
    phase: CacheDirMigrationProgress['phase'],
    options?: {
      active?: boolean
      copiedFiles?: number
      totalFiles?: number
      copiedBytes?: number
      totalBytes?: number
      currentItem?: string
      error?: string | null
    },
  ): void {
    this.emitProgress({
      active: options?.active ?? true,
      phase,
      sourceDir: journal.sourceDir,
      targetDir: journal.targetDir,
      sameVolume: journal.sameVolume,
      copiedFiles: options?.copiedFiles ?? 0,
      totalFiles: options?.totalFiles ?? journal.totalFiles,
      copiedBytes: options?.copiedBytes ?? 0,
      totalBytes: options?.totalBytes ?? journal.totalBytes,
      ...(options?.currentItem ? { currentItem: options.currentItem } : {}),
      ...(options?.error !== undefined ? { error: options.error } : {}),
    })
  }

  private async executeSwitchOnly(
    journal: MigrationJournal,
    signal: AbortSignal,
  ): Promise<CacheDirMigrationResult> {
    this.emitJournalPhase(journal, 'stopping-engine')
    await this.engineManager.stop()
    journal.engineStopped = true
    if (signal.aborted) throw new MigrationCancelledError()

    await fs.promises.mkdir(journal.targetDir, { recursive: true })
    await this.writeConfigCacheDir(journal.targetDir)
    journal.configUpdatedToTarget = true

    this.emitJournalPhase(journal, 'restarting-engine')
    await this.restartManagedEngine({ requireSpawned: true })
    journal.engineStopped = false
    this.engineManager.updateDetectedCacheDir?.(journal.targetDir)
    this.emitJournalPhase(journal, 'done', { active: false })
    return { ok: true, mode: journal.mode, newDir: journal.targetDir, movedItems: [] }
  }

  private async backupExistingTargetEntries(
    journal: MigrationJournal,
    targetExisting: readonly string[],
    signal: AbortSignal,
  ): Promise<void> {
    if (journal.mode !== 'overwrite' || targetExisting.length === 0) return
    const backupDir = path.join(journal.targetDir, `.gbf-migrate-backup-${Date.now()}`)
    journal.backupDir = backupDir
    await fs.promises.mkdir(backupDir, { recursive: true })
    for (const name of targetExisting) {
      await this.renameWithRetry(
        path.join(journal.targetDir, name),
        path.join(backupDir, name),
        signal,
      )
      journal.backedUpEntries.push(name)
    }
  }

  private async transferWhitelistedEntries(
    journal: MigrationJournal,
    sourceEntries: readonly string[],
    preScanned: WhitelistScanSummary | null,
    signal: AbortSignal,
  ): Promise<void> {
    let needCopyEntries: string[] = []
    let fellBackFromSameVolumeExdev = false

    if (journal.sameVolume) {
      this.emitJournalPhase(journal, 'moving')
      for (let i = 0; i < sourceEntries.length; i += 1) {
        if (signal.aborted) throw new MigrationCancelledError()
        const name = sourceEntries[i]
        try {
          await this.renameWithRetry(
            path.join(journal.sourceDir, name),
            path.join(journal.targetDir, name),
            signal,
          )
          journal.movedByRename.push(name)
        } catch (err) {
          if (getErrCode(err) === 'EXDEV') {
            journal.sameVolume = false
            fellBackFromSameVolumeExdev = true
            needCopyEntries = sourceEntries.slice(i)
            break
          }
          throw err
        }
      }
    } else {
      needCopyEntries = [...sourceEntries]
    }

    if (needCopyEntries.length === 0) return

    // Lazy scan only the remaining entries when same-volume rename hit EXDEV; cross-volume reuses preScanned.
    const copyScan =
      preScanned ??
      (await scanWhitelistContents(journal.sourceDir, {
        signal,
        onlyEntries: needCopyEntries,
        collectItems: true,
      }))

    const copySet = new Set(needCopyEntries)
    const filesToCopy = preScanned
      ? copyScan.files.filter((f) => copySet.has(f.relPath.split(/[\\/]/)[0]))
      : copyScan.files
    const dirsToCreate = preScanned
      ? copyScan.emptyDirs.filter((d) => copySet.has(d.split(/[\\/]/)[0]))
      : copyScan.emptyDirs
    const copyTotalBytes = filesToCopy.reduce((sum, item) => sum + item.size, 0)
    journal.totalFiles = filesToCopy.length
    journal.totalBytes = copyTotalBytes

    if (fellBackFromSameVolumeExdev) {
      const freeBytes = await this.getAvailableDiskBytes(journal.targetDir)
      if (freeBytes !== null && freeBytes < requiredFreeBytesForCopy(copyTotalBytes)) {
        throw new InsufficientDiskSpaceError(copyTotalBytes, freeBytes)
      }
    }

    for (const name of needCopyEntries) {
      journal.copiedTopEntries.push(name)
    }

    let copiedFiles = 0
    let copiedBytes = 0
    let lastEmitAt = 0
    const emitCopyProgress = (force: boolean, currentItem?: string) => {
      const now = Date.now()
      if (!force && now - lastEmitAt < PROGRESS_EMIT_INTERVAL_MS) return
      lastEmitAt = now
      this.emitJournalPhase(journal, 'copying', {
        copiedFiles,
        totalFiles: filesToCopy.length,
        copiedBytes,
        totalBytes: copyTotalBytes,
        currentItem,
      })
    }

    emitCopyProgress(true)
    await copyFilesBounded({
      sourceDir: journal.sourceDir,
      targetDir: journal.targetDir,
      files: filesToCopy,
      emptyDirs: dirsToCreate,
      signal,
      onFileCopied: (item) => {
        copiedFiles += 1
        copiedBytes += item.size
        emitCopyProgress(false, item.relPath.split(/[\\/]/)[0])
      },
    })
    emitCopyProgress(true)
  }

  private async cleanupSourceAndBackup(journal: MigrationJournal): Promise<string | null> {
    const cleanupFailures: string[] = []
    for (const name of journal.copiedTopEntries) {
      try {
        await fs.promises.rm(path.join(journal.sourceDir, name), { recursive: true, force: true })
      } catch {
        cleanupFailures.push(name)
      }
    }
    for (const transient of TRANSIENT_SOURCE_FILES) {
      await fs.promises.rm(path.join(journal.sourceDir, transient), { force: true }).catch(() => {})
    }
    if (journal.backupDir) {
      await fs.promises.rm(journal.backupDir, { recursive: true, force: true }).catch(() => {})
      journal.backupDir = null
      journal.backedUpEntries.length = 0
    }
    return cleanupFailures.length > 0 ? cleanupFailures.join(', ') : null
  }

  private async rollbackJournal(journal: MigrationJournal): Promise<void> {
    for (const name of journal.copiedTopEntries) {
      await fs.promises
        .rm(path.join(journal.targetDir, name), { recursive: true, force: true })
        .catch(() => {})
    }
    journal.copiedTopEntries.length = 0

    for (let i = journal.movedByRename.length - 1; i >= 0; i -= 1) {
      const name = journal.movedByRename[i]
      try {
        await this.renameWithRetry(
          path.join(journal.targetDir, name),
          path.join(journal.sourceDir, name),
        )
      } catch {
        // Best-effort rollback
      }
    }
    journal.movedByRename.length = 0

    if (journal.backupDir) {
      let allRestored = true
      for (const name of journal.backedUpEntries) {
        const from = path.join(journal.backupDir, name)
        const to = path.join(journal.targetDir, name)
        try {
          // Never delete `to` if a prior rename rollback failed to clear it — preserve both intact.
          let destStillExists = false
          try {
            await fs.promises.lstat(to)
            destStillExists = true
          } catch {
            destStillExists = false
          }
          if (destStillExists) {
            allRestored = false
            continue
          }
          await this.renameWithRetry(from, to)
        } catch {
          allRestored = false
        }
      }
      if (allRestored) {
        await fs.promises.rm(journal.backupDir, { recursive: true, force: true }).catch(() => {})
        journal.backupDir = null
        journal.backedUpEntries.length = 0
      }
    }

    if (journal.configUpdatedToTarget && journal.sourceDir) {
      await this.writeConfigCacheDir(journal.sourceDir).catch(() => {})
    }
    if (journal.engineStopped && !this.disposed) {
      await this.restartManagedEngine({ requireSpawned: false }).catch(() => {})
    }
  }

  private async runMigration(
    controller: AbortController,
    mode: CacheDirMigrationMode,
    sourceDir: string,
    targetDir: string,
  ): Promise<CacheDirMigrationResult> {
    const signal = controller.signal
    const journal: MigrationJournal = {
      mode,
      sourceDir,
      targetDir,
      sameVolume: false,
      totalFiles: 0,
      totalBytes: 0,
      movedByRename: [],
      copiedTopEntries: [],
      backupDir: null,
      backedUpEntries: [],
      engineStopped: false,
      configUpdatedToTarget: false,
    }

    try {
      // O(6) whitelist probe first — avoids a redundant full recursive scan on same-volume moves and switch_only.
      const [sourceEntries, targetExisting, sameVolume] = await Promise.all([
        listPresentWhitelistEntries(sourceDir),
        listPresentWhitelistEntries(targetDir),
        this.isSameVolumeFn(sourceDir, targetDir),
      ])
      journal.sameVolume = sameVolume

      if (mode === 'migrate' && targetExisting.length > 0 && sourceEntries.length > 0) {
        return {
          ok: false,
          mode,
          conflict: true,
          code: 'CACHE_MIGRATION_TARGET_NOT_EMPTY',
          error: 'Target directory already contains cache data',
        }
      }

      if (mode === 'switch_only' || sourceEntries.length === 0) {
        return await this.executeSwitchOnly(journal, signal)
      }

      // Cross-volume preflight: scan once and verify free disk space BEFORE stopping the sidecar.
      let preScanned: WhitelistScanSummary | null = null
      if (!sameVolume) {
        preScanned = await scanWhitelistContents(sourceDir, {
          signal,
          onlyEntries: sourceEntries,
          collectItems: true,
        })
        journal.totalFiles = preScanned.totalFiles
        journal.totalBytes = preScanned.totalBytes
        const freeBytes = await this.getAvailableDiskBytes(targetDir)
        if (freeBytes !== null && freeBytes < requiredFreeBytesForCopy(preScanned.totalBytes)) {
          return {
            ok: false,
            mode,
            code: 'INSUFFICIENT_DISK_SPACE',
            requiredBytes: preScanned.totalBytes,
            availableBytes: freeBytes,
            error: 'Insufficient free disk space on the target drive',
          }
        }
      }

      this.diagnosticsSink?.({
        category: 'engine',
        event: 'cache-migration-started',
        data: {
          mode,
          sameVolume,
          entryCount: sourceEntries.length,
          totalFiles: journal.totalFiles,
          totalBytes: journal.totalBytes,
        },
      })

      // 1. Stop managed sidecar to release all Windows file locks before moving files.
      this.emitJournalPhase(journal, 'stopping-engine')
      await this.engineManager.stop()
      journal.engineStopped = true
      if (signal.aborted) throw new MigrationCancelledError()

      await fs.promises.mkdir(targetDir, { recursive: true })

      // 2. When overwriting, move colliding target entries aside so rollback stays lossless.
      await this.backupExistingTargetEntries(journal, targetExisting, signal)

      // 3. Transfer whitelisted entries (same-volume atomic rename or cross-volume bounded copy).
      await this.transferWhitelistedEntries(journal, sourceEntries, preScanned, signal)
      if (signal.aborted) throw new MigrationCancelledError()

      // 4. Atomically persist new cache_dir and verify managed sidecar restarts cleanly.
      this.emitJournalPhase(journal, 'restarting-engine', {
        copiedFiles: journal.totalFiles,
        copiedBytes: journal.totalBytes,
      })
      await this.writeConfigCacheDir(targetDir)
      journal.configUpdatedToTarget = true
      await this.restartManagedEngine({ requireSpawned: true })
      journal.engineStopped = false
      this.engineManager.updateDetectedCacheDir?.(targetDir)

      // 5. Engine is live on targetDir: clean up copied source entries and overwrite backup.
      this.emitJournalPhase(journal, 'cleaning-source', {
        copiedFiles: journal.totalFiles,
        copiedBytes: journal.totalBytes,
      })
      const cleanupWarning = await this.cleanupSourceAndBackup(journal)

      this.diagnosticsSink?.({
        category: 'engine',
        event: 'cache-migration-completed',
        data: {
          mode,
          sameVolume: journal.sameVolume,
          movedCount: sourceEntries.length,
          cleanupFailures: cleanupWarning ? cleanupWarning.split(', ').length : 0,
        },
      })

      this.emitJournalPhase(journal, 'done', {
        active: false,
        copiedFiles: journal.totalFiles,
        copiedBytes: journal.totalBytes,
      })

      return {
        ok: true,
        mode,
        newDir: targetDir,
        movedItems: [...sourceEntries],
        cleanupWarning,
      }
    } catch (err) {
      const isCancelled = err instanceof MigrationCancelledError || signal.aborted
      const isSpaceErr = err instanceof InsufficientDiskSpaceError
      const errorMsg = isCancelled
        ? 'Cache migration cancelled'
        : err instanceof Error
          ? err.message
          : String(err)

      await this.rollbackJournal(journal)

      this.diagnosticsSink?.({
        category: isCancelled ? 'engine' : 'error',
        event: isCancelled ? 'cache-migration-cancelled' : 'cache-migration-failed',
        message: errorMsg,
      })

      this.emitJournalPhase(journal, isCancelled ? 'cancelled' : 'error', {
        active: false,
        error: isCancelled ? null : errorMsg,
      })

      return {
        ok: false,
        mode,
        cancelled: isCancelled,
        ...(isSpaceErr
          ? {
              code: err.code,
              requiredBytes: err.requiredBytes,
              availableBytes: err.availableBytes,
            }
          : {}),
        error: errorMsg,
      }
    }
  }
}
