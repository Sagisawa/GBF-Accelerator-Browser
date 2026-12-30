import fs from 'node:fs'
import path from 'node:path'
import { app, crashReporter, type CrashReporterStartOptions } from 'electron'

export const CRASH_DUMPS_DIR_NAME = 'CrashDumps'
export const DEFAULT_CRASH_PRODUCT_NAME = 'GBF Accelerator Browser'
export const MAX_CRASH_DUMP_FILES = 5
export const MAX_CRASH_DUMP_AGE_MS = 14 * 24 * 60 * 60 * 1000
export const ACTIVE_DUMP_GRACE_MS = 5_000
export const STARTUP_PRUNE_DELAY_MS = 15_000
export const PERIODIC_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000
export const CRASH_EVENT_PRUNE_DELAY_MS = 10_000
export const CRASH_EVENT_PRUNE_COOLDOWN_MS = 60_000

/**
 * Shallow Crashpad subdirectories scanned for minidump files:
 * - Windows Crashpad stores dumps under `reports/`
 * - macOS Crashpad stores dumps under `completed/`, `pending/`, and `new/`
 * - Root `''` is included as a defensive fallback without deep recursion
 */
export const CRASHPAD_SCAN_SUBDIRS = ['', 'reports', 'completed', 'pending', 'new'] as const

const CRASHPAD_NESTED_SUBDIRS = ['reports', 'completed', 'pending', 'new'] as const
const CRASHPAD_NESTED_SUBDIR_SET: ReadonlySet<string> = new Set(CRASHPAD_NESTED_SUBDIRS)
const CRASH_DUMP_FILE_PATTERN = /\.dmp$/i

const CRASH_DUMP_TRIGGER_REASONS: ReadonlySet<string> = new Set([
  'crashed',
  'oom',
  'integrity-failure',
])

/**
 * Returns whether an Electron `child-process-gone` or `render-process-gone` exit reason
 * indicates a crash class that may produce a Crashpad minidump.
 */
export function isCrashDumpTriggerReason(reason: string): boolean {
  return CRASH_DUMP_TRIGGER_REASONS.has(reason)
}

export interface ShouldEnableLocalCrashReporterOptions {
  isPackaged: boolean
  env?: NodeJS.ProcessEnv
}

/**
 * Determines whether the local-only Crashpad handler should be started.
 * Explicit disable wins over explicit enable; otherwise packaged builds opt in by default
 * while unpacked dev runs stay off to avoid spawning Crashpad during local development.
 */
export function shouldEnableLocalCrashReporter(
  options: ShouldEnableLocalCrashReporterOptions,
): boolean {
  const env = options.env ?? process.env
  if (env.GBF_DISABLE_CRASH_DUMPS === '1') {
    return false
  }
  if (env.GBF_ENABLE_CRASH_DUMPS === '1') {
    return true
  }
  return Boolean(options.isPackaged)
}

/**
 * Resolves the local Crashpad directory inside the active `userData` directory
 * (which already points to `<exeDir>\data` for Windows portable builds).
 */
export function resolveCrashDumpsDir(userDataDir: string): string {
  return path.join(userDataDir, CRASH_DUMPS_DIR_NAME)
}

export interface StartLocalCrashReporterOptions {
  userDataDir: string
  appVersion: string
  productName?: string
  platform?: NodeJS.Platform
  arch?: string
  isPortable?: boolean
  mkdirSync?: (dirPath: string, options: { recursive: true }) => void
  setPath?: (name: 'crashDumps', dirPath: string) => void
  startCrashReporter?: (options: CrashReporterStartOptions) => void
}

export interface StartLocalCrashReporterResult {
  ok: boolean
  dirPath: string | null
  error?: string
}

/**
 * Starts Electron's Crashpad handler strictly in local-only mode (`uploadToServer: false`,
 * no `submitURL`). Never throws so an unwritable directory or unsupported environment
 * cannot block application startup.
 */
export function startLocalCrashReporter(
  options: StartLocalCrashReporterOptions,
): StartLocalCrashReporterResult {
  const trimmedUserData = options.userDataDir?.trim()
  if (!trimmedUserData) {
    return { ok: false, dirPath: null, error: 'Missing userData directory' }
  }

  const dirPath = resolveCrashDumpsDir(trimmedUserData)
  const mkdirFn = options.mkdirSync ?? fs.mkdirSync
  const setPathFn = options.setPath ?? ((name, target) => app.setPath(name, target))
  const startFn = options.startCrashReporter ?? ((opts) => crashReporter.start(opts))

  try {
    mkdirFn(dirPath, { recursive: true })
    setPathFn('crashDumps', dirPath)
    const startOptions: CrashReporterStartOptions = {
      productName: options.productName?.trim() || DEFAULT_CRASH_PRODUCT_NAME,
      uploadToServer: false,
      ignoreSystemCrashHandler: false,
      globalExtra: {
        appVersion: options.appVersion?.trim() || 'unknown',
        platform: options.platform ?? process.platform,
        arch: options.arch ?? process.arch,
        portable: String(Boolean(options.isPortable)),
      },
    }
    startFn(startOptions)
    return { ok: true, dirPath }
  } catch (err) {
    return {
      ok: false,
      dirPath: null,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export interface CrashDumpStatLike {
  isDirectory(): boolean
  isFile(): boolean
  isSymbolicLink(): boolean
  mtimeMs: number
  size: number
}

export interface PruneCrashDumpsFsOps {
  lstat: (targetPath: string) => Promise<CrashDumpStatLike>
  readdir: (dirPath: string) => Promise<string[]>
  unlink: (targetPath: string) => Promise<void>
}

export interface PruneCrashDumpsOptions {
  maxFiles?: number
  maxAgeMs?: number
  activeGraceMs?: number
  now?: () => number
  shouldAbort?: () => boolean
  fsOps?: Partial<PruneCrashDumpsFsOps>
}

export interface PruneCrashDumpsResult {
  keptCount: number
  deletedCount: number
  freedBytes: number
  skippedCount: number
}

interface CrashDumpCandidate {
  fullPath: string
  subdir: (typeof CRASHPAD_SCAN_SUBDIRS)[number]
  relativeKey: string
  mtimeMs: number
  size: number
}

function clampNonNegativeInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.floor(value))
}

async function scanDirectoryDumpCandidates(
  dirPath: string,
  subdir: (typeof CRASHPAD_SCAN_SUBDIRS)[number],
  entries: readonly string[],
  lstat: PruneCrashDumpsFsOps['lstat'],
  shouldAbort: (() => boolean) | undefined,
  out: CrashDumpCandidate[],
): Promise<boolean> {
  for (const name of entries) {
    if (shouldAbort?.()) {
      return false
    }
    if (!CRASH_DUMP_FILE_PATTERN.test(name)) {
      continue
    }
    const fullPath = path.join(dirPath, name)
    try {
      const fileStat = await lstat(fullPath)
      if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
        continue
      }
      out.push({
        fullPath,
        subdir,
        relativeKey: subdir ? `${subdir}/${name}` : name,
        mtimeMs: fileStat.mtimeMs,
        size: Number.isFinite(fileStat.size) && fileStat.size > 0 ? fileStat.size : 0,
      })
    } catch {
      // Ignore files that disappeared or became unreadable mid-scan
    }
  }
  return true
}

/**
 * Collects `.dmp` candidates from root and only those known Crashpad subdirectories
 * actually present in root, avoiding unnecessary `ENOENT` syscalls across platforms.
 */
async function collectCrashDumpCandidates(
  rootDir: string,
  fsOps: PruneCrashDumpsFsOps,
  shouldAbort?: () => boolean,
): Promise<CrashDumpCandidate[] | null> {
  try {
    const rootStat = await fsOps.lstat(rootDir)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return null
    }
  } catch {
    return null
  }

  let rootEntries: string[]
  try {
    rootEntries = await fsOps.readdir(rootDir)
  } catch {
    return null
  }

  const candidates: CrashDumpCandidate[] = []
  const okRoot = await scanDirectoryDumpCandidates(
    rootDir,
    '',
    rootEntries,
    fsOps.lstat,
    shouldAbort,
    candidates,
  )
  if (!okRoot) {
    return null
  }

  const presentRootNames = new Set(rootEntries)
  for (const subdir of CRASHPAD_NESTED_SUBDIRS) {
    if (shouldAbort?.()) {
      return null
    }
    if (!presentRootNames.has(subdir)) {
      continue
    }
    const dirPath = path.join(rootDir, subdir)
    try {
      const dirStat = await fsOps.lstat(dirPath)
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
        continue
      }
    } catch {
      continue
    }

    let entries: string[]
    try {
      entries = await fsOps.readdir(dirPath)
    } catch {
      continue
    }

    const okSub = await scanDirectoryDumpCandidates(
      dirPath,
      subdir,
      entries,
      fsOps.lstat,
      shouldAbort,
      candidates,
    )
    if (!okSub) {
      return null
    }
  }

  return candidates
}

/**
 * Best-effort cleanup of companion `.meta` files used by generic Crashpad backends
 * (`pending/` and `completed/`). Never touches `.lock` or root `metadata`; macOS uses
 * xattrs and Windows uses root `metadata`, so `ENOENT` is expected and ignored.
 */
async function cleanupCompanionMeta(
  candidate: CrashDumpCandidate,
  fsOps: PruneCrashDumpsFsOps,
): Promise<void> {
  if (candidate.subdir !== 'pending' && candidate.subdir !== 'completed') {
    return
  }
  const companionMetaPath = candidate.fullPath.replace(CRASH_DUMP_FILE_PATTERN, '.meta')
  try {
    const metaStat = await fsOps.lstat(companionMetaPath)
    if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
      await fsOps.unlink(companionMetaPath)
    }
  } catch {
    // Companion .meta does not exist or cannot be removed; ignore
  }
}

/**
 * Asynchronously prunes local `.dmp` minidump files across Crashpad's shallow subdirectories
 * while preserving Crashpad metadata (`settings.dat`, `metadata`, etc.), skipping symlinks
 * and actively-written dumps, and bounding retention by age and file count.
 */
export async function pruneCrashDumps(
  crashDumpsDir: string,
  options: PruneCrashDumpsOptions = {},
): Promise<PruneCrashDumpsResult> {
  const empty: PruneCrashDumpsResult = {
    keptCount: 0,
    deletedCount: 0,
    freedBytes: 0,
    skippedCount: 0,
  }
  const trimmedRoot = crashDumpsDir?.trim()
  if (!trimmedRoot || options.shouldAbort?.()) {
    return empty
  }

  const maxFiles = clampNonNegativeInt(options.maxFiles, MAX_CRASH_DUMP_FILES)
  const maxAgeMs = clampNonNegativeInt(options.maxAgeMs, MAX_CRASH_DUMP_AGE_MS)
  const activeGraceMs = clampNonNegativeInt(options.activeGraceMs, ACTIVE_DUMP_GRACE_MS)
  const now = options.now ?? Date.now
  const fsOps: PruneCrashDumpsFsOps = {
    lstat: options.fsOps?.lstat ?? ((p: string) => fs.promises.lstat(p)),
    readdir: options.fsOps?.readdir ?? ((p: string) => fs.promises.readdir(p)),
    unlink: options.fsOps?.unlink ?? ((p: string) => fs.promises.unlink(p)),
  }

  const candidates = await collectCrashDumpCandidates(trimmedRoot, fsOps, options.shouldAbort)
  if (!candidates) {
    return empty
  }

  candidates.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) {
      return b.mtimeMs - a.mtimeMs
    }
    return a.relativeKey < b.relativeKey ? -1 : a.relativeKey > b.relativeKey ? 1 : 0
  })

  const nowMs = now()
  let keptCount = 0
  let deletedCount = 0
  let freedBytes = 0
  let skippedCount = 0

  for (const candidate of candidates) {
    if (options.shouldAbort?.()) {
      break
    }
    const ageMs = nowMs - candidate.mtimeMs
    // Protect freshly written dumps while bounding negative skew so far-future mtimes
    // cannot gain permanent immunity from rotation.
    const isProtected =
      activeGraceMs > 0 && ageMs >= -activeGraceMs && ageMs < activeGraceMs
    const isExpired = ageMs > maxAgeMs
    const shouldDelete = !isProtected && (isExpired || keptCount >= maxFiles)

    if (!shouldDelete) {
      keptCount += 1
      continue
    }

    try {
      await fsOps.unlink(candidate.fullPath)
      deletedCount += 1
      freedBytes += candidate.size
      await cleanupCompanionMeta(candidate, fsOps)
    } catch {
      skippedCount += 1
    }
  }

  return { keptCount, deletedCount, freedBytes, skippedCount }
}

export interface CountCrashDumpsDirentLike {
  name: string
  isFile(): boolean
  isSymbolicLink(): boolean
}

export interface CountCrashDumpsSyncDeps {
  lstatSync?: (targetPath: string) => Pick<fs.Stats, 'isDirectory' | 'isSymbolicLink'>
  readdirSync?: (
    dirPath: string,
    options: { withFileTypes: true },
  ) => CountCrashDumpsDirentLike[]
}

/**
 * Shallow synchronous `.dmp` counter invoked strictly on demand when building a
 * diagnostics snapshot. Reads root entries once and only enters existing known
 * Crashpad subdirectories, never reading dump contents or following symlinks.
 */
export function countCrashDumpsSync(
  crashDumpsDir: string,
  deps: CountCrashDumpsSyncDeps = {},
): number {
  const trimmedRoot = crashDumpsDir?.trim()
  if (!trimmedRoot) {
    return 0
  }
  const lstatSync = deps.lstatSync ?? fs.lstatSync
  const readdirSync =
    deps.readdirSync ??
    ((dirPath: string, options: { withFileTypes: true }) => fs.readdirSync(dirPath, options))

  try {
    const rootStat = lstatSync(trimmedRoot)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return 0
    }
  } catch {
    return 0
  }

  let rootEntries: CountCrashDumpsDirentLike[]
  try {
    rootEntries = readdirSync(trimmedRoot, { withFileTypes: true })
  } catch {
    return 0
  }

  let count = 0
  const presentSubdirs: string[] = []
  for (const entry of rootEntries) {
    if (entry.isSymbolicLink()) {
      continue
    }
    if (entry.isFile() && CRASH_DUMP_FILE_PATTERN.test(entry.name)) {
      count += 1
    } else if (CRASHPAD_NESTED_SUBDIR_SET.has(entry.name)) {
      presentSubdirs.push(entry.name)
    }
  }

  for (const subdir of presentSubdirs) {
    const dirPath = path.join(trimmedRoot, subdir)
    try {
      const dirStat = lstatSync(dirPath)
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
        continue
      }
      const entries = readdirSync(dirPath, { withFileTypes: true })
      for (const entry of entries) {
        if (
          entry.isFile() &&
          !entry.isSymbolicLink() &&
          CRASH_DUMP_FILE_PATTERN.test(entry.name)
        ) {
          count += 1
        }
      }
    } catch {
      // Skip unreadable subdirectory
    }
  }

  return count
}

export interface CrashDumpsDiagnosticsSummary {
  enabled: boolean
  dirPath: string | null
  count: number | null
  startError: string | null
}

/**
 * Injectable low-level runtime dependencies for `LocalCrashDumpController`, kept
 * separate from business/policy options so production callers stay concise.
 */
export interface LocalCrashDumpControllerDeps {
  now?: () => number
  mkdirSync?: (dirPath: string, options: { recursive: true }) => void
  setPath?: (name: 'crashDumps', dirPath: string) => void
  startCrashReporter?: (options: CrashReporterStartOptions) => void
  pruneFn?: (
    dirPath: string,
    options?: PruneCrashDumpsOptions,
  ) => Promise<PruneCrashDumpsResult>
  countSyncFn?: (dirPath: string) => number
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
  setIntervalFn?: typeof setInterval
  clearIntervalFn?: typeof clearInterval
}

export interface LocalCrashDumpControllerOptions {
  isPackaged: boolean
  getUserDataDir: () => string
  appVersion: string
  productName?: string
  platform?: NodeJS.Platform
  arch?: string
  isPortable?: boolean
  env?: NodeJS.ProcessEnv
  startupPruneDelayMs?: number
  periodicPruneIntervalMs?: number
  crashEventPruneDelayMs?: number
  crashEventPruneCooldownMs?: number
  maxFiles?: number
  maxAgeMs?: number
  activeGraceMs?: number
  onStartFailed?: (error: string) => void
  deps?: LocalCrashDumpControllerDeps
}

function unrefTimer(timer: unknown): void {
  if (
    timer &&
    typeof timer === 'object' &&
    'unref' in timer &&
    typeof (timer as { unref?: unknown }).unref === 'function'
  ) {
    ;(timer as { unref: () => void }).unref()
  }
}

export class LocalCrashDumpController {
  private readonly options: LocalCrashDumpControllerOptions
  private readonly startupPruneDelayMs: number
  private readonly periodicPruneIntervalMs: number
  private readonly crashEventPruneDelayMs: number
  private readonly crashEventPruneCooldownMs: number
  private readonly now: () => number
  private readonly pruneFn: (
    dirPath: string,
    options?: PruneCrashDumpsOptions,
  ) => Promise<PruneCrashDumpsResult>
  private readonly countSyncFn: (dirPath: string) => number
  private readonly setTimeoutFn: typeof setTimeout
  private readonly clearTimeoutFn: typeof clearTimeout
  private readonly setIntervalFn: typeof setInterval
  private readonly clearIntervalFn: typeof clearInterval

  private started = false
  private enabled = false
  private dirPath: string | null = null
  private startError: string | null = null
  private pruningScheduled = false
  private disposed = false
  private startupTimer: ReturnType<typeof setTimeout> | null = null
  private periodicTimer: ReturnType<typeof setInterval> | null = null
  private crashEventTimer: ReturnType<typeof setTimeout> | null = null
  private activePrunePromise: Promise<PruneCrashDumpsResult | null> | null = null
  private lastPruneStartedAt = -Infinity

  constructor(options: LocalCrashDumpControllerOptions) {
    this.options = options
    const deps = options.deps
    this.startupPruneDelayMs = clampNonNegativeInt(
      options.startupPruneDelayMs,
      STARTUP_PRUNE_DELAY_MS,
    )
    this.periodicPruneIntervalMs = Math.max(
      1,
      clampNonNegativeInt(options.periodicPruneIntervalMs, PERIODIC_PRUNE_INTERVAL_MS),
    )
    this.crashEventPruneDelayMs = clampNonNegativeInt(
      options.crashEventPruneDelayMs,
      CRASH_EVENT_PRUNE_DELAY_MS,
    )
    this.crashEventPruneCooldownMs = clampNonNegativeInt(
      options.crashEventPruneCooldownMs,
      CRASH_EVENT_PRUNE_COOLDOWN_MS,
    )
    this.now = deps?.now ?? Date.now
    this.pruneFn = deps?.pruneFn ?? pruneCrashDumps
    this.countSyncFn = deps?.countSyncFn ?? ((dirPath) => countCrashDumpsSync(dirPath))
    this.setTimeoutFn = deps?.setTimeoutFn ?? setTimeout
    this.clearTimeoutFn = deps?.clearTimeoutFn ?? clearTimeout
    this.setIntervalFn = deps?.setIntervalFn ?? setInterval
    this.clearIntervalFn = deps?.clearIntervalFn ?? clearInterval
  }

  /**
   * Idempotently starts the local-only Crashpad handler if enabled by build mode / env.
   * Must be invoked in the primary instance before `app.whenReady()`.
   */
  start(): boolean {
    if (this.started || this.disposed) {
      return this.enabled
    }
    this.started = true

    if (
      !shouldEnableLocalCrashReporter({
        isPackaged: this.options.isPackaged,
        env: this.options.env,
      })
    ) {
      this.enabled = false
      this.dirPath = null
      this.startError = null
      return false
    }

    let userDataDir = ''
    try {
      userDataDir = this.options.getUserDataDir()
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      this.enabled = false
      this.dirPath = null
      this.startError = error
      this.options.onStartFailed?.(error)
      return false
    }

    const deps = this.options.deps
    const result = startLocalCrashReporter({
      userDataDir,
      appVersion: this.options.appVersion,
      productName: this.options.productName,
      platform: this.options.platform,
      arch: this.options.arch,
      isPortable: this.options.isPortable,
      mkdirSync: deps?.mkdirSync,
      setPath: deps?.setPath,
      startCrashReporter: deps?.startCrashReporter,
    })

    if (!result.ok || !result.dirPath) {
      this.enabled = false
      this.dirPath = null
      this.startError = result.error ?? 'Unknown crashReporter error'
      this.options.onStartFailed?.(this.startError)
      return false
    }

    this.enabled = true
    this.dirPath = result.dirPath
    this.startError = null
    return true
  }

  /**
   * Schedules deferred startup cleanup and low-frequency periodic rotation.
   * Both timers are `.unref()`'d so they never pin the event loop or add steady wakeups.
   */
  schedulePruning(): void {
    if (!this.enabled || !this.dirPath || this.disposed || this.pruningScheduled) {
      return
    }
    this.pruningScheduled = true

    const startupTimer = this.setTimeoutFn(() => {
      this.startupTimer = null
      void this.pruneNow()
    }, this.startupPruneDelayMs)
    unrefTimer(startupTimer)
    this.startupTimer = startupTimer

    const periodicTimer = this.setIntervalFn(() => {
      void this.pruneNow()
    }, this.periodicPruneIntervalMs)
    unrefTimer(periodicTimer)
    this.periodicTimer = periodicTimer
  }

  /**
   * Coalesced, cooldown-bounded cleanup trigger for child process crashes so repeated
   * GPU/Renderer crashes cannot accumulate unbounded dumps between periodic sweeps.
   */
  notifyChildProcessCrashed(): void {
    if (!this.enabled || !this.dirPath || this.disposed || this.crashEventTimer) {
      return
    }
    const elapsed = this.now() - this.lastPruneStartedAt
    const waitMs =
      Number.isFinite(elapsed) && elapsed >= 0 && elapsed < this.crashEventPruneCooldownMs
        ? Math.max(this.crashEventPruneDelayMs, this.crashEventPruneCooldownMs - elapsed)
        : this.crashEventPruneDelayMs

    const timer = this.setTimeoutFn(() => {
      this.crashEventTimer = null
      void this.pruneNow()
    }, waitMs)
    unrefTimer(timer)
    this.crashEventTimer = timer
  }

  /**
   * Runs one bounded asynchronous prune, coalescing concurrent callers so overlapping
   * startup/periodic/crash-event triggers never race against each other.
   */
  pruneNow(): Promise<PruneCrashDumpsResult | null> {
    if (!this.enabled || !this.dirPath || this.disposed) {
      return Promise.resolve(null)
    }
    if (this.activePrunePromise) {
      return this.activePrunePromise
    }

    const targetDir = this.dirPath
    this.lastPruneStartedAt = this.now()
    const run = Promise.resolve()
      .then(() =>
        this.pruneFn(targetDir, {
          maxFiles: this.options.maxFiles,
          maxAgeMs: this.options.maxAgeMs,
          activeGraceMs: this.options.activeGraceMs,
          now: this.now,
          shouldAbort: () => this.disposed,
        }),
      )
      .catch(() => null)
      .finally(() => {
        if (this.activePrunePromise === run) {
          this.activePrunePromise = null
        }
      })

    this.activePrunePromise = run
    return run
  }

  getDiagnosticsSummary(): CrashDumpsDiagnosticsSummary {
    if (!this.enabled || !this.dirPath) {
      return {
        enabled: false,
        dirPath: null,
        count: null,
        startError: this.startError,
      }
    }
    let count: number | null = null
    try {
      count = this.countSyncFn(this.dirPath)
    } catch {
      count = null
    }
    return {
      enabled: true,
      dirPath: this.dirPath,
      count,
      startError: null,
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.startupTimer) {
      this.clearTimeoutFn(this.startupTimer)
      this.startupTimer = null
    }
    if (this.periodicTimer) {
      this.clearIntervalFn(this.periodicTimer)
      this.periodicTimer = null
    }
    if (this.crashEventTimer) {
      this.clearTimeoutFn(this.crashEventTimer)
      this.crashEventTimer = null
    }
  }
}
