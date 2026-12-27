import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { CacheDirRiskInfo } from '@shared/types'
import { normalizeCacheDir } from './cacheDiscovery'
import { hasWindowsNsisUninstaller } from './portableUserData'

export interface CacheDirSafetyFs {
  existsSync?: (p: string) => boolean
  statSync?: (p: string) => { isDirectory(): boolean; isFile(): boolean }
  opendirSync?: (p: string) => { readSync(): unknown; closeSync(): void }
  readdirSync?: (p: string) => string[]
  realpathSync?: (p: string) => string
  accessSync?: (p: string, mode?: number) => void
  writeFileSync?: (p: string, data: string, options?: fs.WriteFileOptions) => void
  rmSync?: (p: string, options?: fs.RmOptions) => void
  mkdirSync?: (p: string) => void
  rmdirSync?: (p: string) => void
}

export interface AssessCacheDirRiskOptions {
  cacheDir: string
  isPackaged: boolean
  platform: NodeJS.Platform
  execPath: string
  userDataDir: string
  /** Base directory for resolving relative cacheDir values (defaults to execDir). */
  relativeBaseDir?: string
  fsReaddirSync?: (p: string) => string[]
  fsRealpathSync?: (p: string) => string
  fsExistsSync?: (p: string) => boolean
  fsStatSync?: (p: string) => { isDirectory(): boolean; isFile(): boolean }
}

export type CacheDirReadWriteErrorCode =
  | 'ERR_DIRECTORY_NOT_WRITABLE'
  | 'ERR_DIRECTORY_NOT_READABLE'
  | 'ERR_NOT_A_DIRECTORY'

export interface CacheDirReadWriteValidationResult {
  ok: boolean
  code?: CacheDirReadWriteErrorCode
  error?: string
}

export interface CacheDirAccessProbeResult {
  exists: boolean
  readable: boolean
  writable: boolean
  error?: string
}

export const CACHE_DIR_RISK_VALIDATION_CODES: Record<CacheDirRiskInfo['kind'], string> = {
  'inside-nsis-install-dir': 'ERR_CACHE_DIR_IN_INSTALL_DIR',
  'inside-portable-managed-dir': 'ERR_CACHE_DIR_IN_PORTABLE_MANAGED_DIR',
  'portable-install-root': 'ERR_CACHE_DIR_IN_PORTABLE_ROOT',
}

const PORTABLE_MANAGED_SUBDIRS = ['resources', 'locales', '_update_backup'] as const
const MAX_ANCESTOR_WALK_DEPTH = 64

function defaultRealpathSync(target: string): string {
  if (typeof fs.realpathSync.native === 'function') {
    return fs.realpathSync.native(target)
  }
  return fs.realpathSync(target)
}

function stripWin32ExtendedPrefix(raw: string): string {
  const slashed = raw.replace(/\//g, '\\')
  if (/^\\\\\?\\UNC\\/i.test(slashed)) {
    return `\\\\${slashed.slice(8)}`
  }
  if (/^\\\\\?\\[A-Za-z]:/.test(slashed)) {
    return slashed.slice(4)
  }
  return slashed
}

function normalizeWin32Raw(raw: string): string {
  const stripped = stripWin32ExtendedPrefix(raw.trim())
  if (!stripped) return ''
  // Normalize bare drive letters (`C:`) before `path.win32.normalize` turns them into `C:.`.
  if (/^[A-Za-z]:$/.test(stripped)) {
    return `${stripped}\\`
  }
  const normalized = path.win32.normalize(stripped)
  if (/^[A-Za-z]:$/.test(normalized)) {
    return `${normalized}\\`
  }
  return normalized
}

function normalizeWin32ForCompare(raw: string): string {
  const normalized = normalizeWin32Raw(raw)
  if (!normalized) return ''
  // Preserve drive root (e.g. `D:\`), trim trailing slashes for all other paths.
  if (/^[A-Za-z]:\\$/.test(normalized)) {
    return normalized.toLowerCase()
  }
  return normalized.replace(/\\+$/, '').toLowerCase()
}

function isSameOrChildWin32Path(targetNorm: string, baseNorm: string): boolean {
  if (!targetNorm || !baseNorm) return false
  if (targetNorm === baseNorm) return true
  const prefix = baseNorm.endsWith('\\') ? baseNorm : `${baseNorm}\\`
  return targetNorm.startsWith(prefix)
}

/**
 * Normalizes a filesystem path for cross-platform equality and containment checks.
 * Preserves Windows drive roots (`d:\`) and POSIX root (`/`), trims trailing separators
 * elsewhere, strips Windows `\\?\` prefixes, and lowercases on `win32`.
 */
export function normalizePathForCompare(
  raw: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    return normalizeWin32ForCompare(raw)
  }
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const normalized = path.posix.normalize(trimmed)
  return normalized === '/' ? '/' : normalized.replace(/\/+$/, '')
}

/**
 * Returns true when `candidate` is identical to or nested inside `base`.
 */
export function isSameOrChildPath(
  candidate: string,
  base: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const c = normalizePathForCompare(candidate, platform)
  const b = normalizePathForCompare(base, platform)
  if (!c || !b) return false
  if (platform === 'win32') {
    return isSameOrChildWin32Path(c, b)
  }
  if (c === b) return true
  const prefix = b.endsWith('/') ? b : `${b}/`
  return c.startsWith(prefix)
}

function resolveWin32RealpathWithAncestor(
  absPath: string,
  realpathFn: (p: string) => string,
  existsFn: (p: string) => boolean,
): string {
  const normalized = normalizeWin32Raw(absPath)
  if (!normalized) return ''
  try {
    return normalizeWin32Raw(realpathFn(normalized))
  } catch {
    // Target does not exist yet or realpath failed: resolve the nearest existing ancestor.
  }

  const tailSegments: string[] = []
  let current = normalized
  for (let depth = 0; depth < MAX_ANCESTOR_WALK_DEPTH; depth += 1) {
    const parent = path.win32.dirname(current)
    if (!parent || parent === current) {
      break
    }
    const base = path.win32.basename(current)
    if (base) {
      tailSegments.push(base)
    }
    current = parent
    let ancestorExists = false
    try {
      ancestorExists = existsFn(current)
    } catch {
      ancestorExists = false
    }
    if (!ancestorExists) {
      continue
    }
    try {
      const resolvedAncestor = normalizeWin32Raw(realpathFn(current))
      return tailSegments.length > 0
        ? normalizeWin32Raw(path.win32.join(resolvedAncestor, ...tailSegments.reverse()))
        : resolvedAncestor
    } catch {
      return normalized
    }
  }
  return normalized
}

/**
 * Returns true for any cache directory risk that must be blocked when saving a new `cache_dir`.
 * Existing users who already configured a risky path still boot normally and see a warning banner.
 */
export function isCacheDirBlockedRisk(risk: CacheDirRiskInfo | null | undefined): boolean {
  return (
    risk?.kind === 'inside-nsis-install-dir' ||
    risk?.kind === 'inside-portable-managed-dir' ||
    risk?.kind === 'portable-install-root'
  )
}

export function getCacheDirRiskValidationCode(risk: CacheDirRiskInfo): string {
  return CACHE_DIR_RISK_VALIDATION_CODES[risk.kind]
}

/**
 * Evaluates whether a cache directory lies inside a Windows NSIS installation directory
 * or a Windows portable managed / root directory that updates overwrite or wipe.
 */
export function assessCacheDirRisk(options: AssessCacheDirRiskOptions): CacheDirRiskInfo | null {
  if (!options.isPackaged || options.platform !== 'win32') {
    return null
  }
  const rawExecPath = options.execPath?.trim()
  const rawCacheDir = options.cacheDir?.trim()
  if (!rawExecPath || !rawCacheDir) {
    return null
  }

  const readdirFn = options.fsReaddirSync ?? fs.readdirSync
  const realpathFn = options.fsRealpathSync ?? defaultRealpathSync
  const existsFn = options.fsExistsSync ?? fs.existsSync
  const statFn = options.fsStatSync ?? fs.statSync

  const execPathNorm = normalizeWin32Raw(rawExecPath)
  const execDir = path.win32.dirname(execPathNorm)
  if (!execDir) return null

  const relativeBase = options.relativeBaseDir?.trim()
    ? normalizeWin32Raw(options.relativeBaseDir)
    : execDir

  const cleanedCacheDir = normalizeWin32Raw(rawCacheDir)
  if (!cleanedCacheDir) return null
  const candidateDir = normalizeCacheDir(
    cleanedCacheDir,
    { existsSync: existsFn, statSync: statFn },
    { pathApi: path.win32, baseDir: relativeBase },
  )
  if (!candidateDir) return null

  const resolvedExecDir = resolveWin32RealpathWithAncestor(execDir, realpathFn, existsFn)
  const resolvedTargetDir = resolveWin32RealpathWithAncestor(candidateDir, realpathFn, existsFn)
  const execDirNorm = normalizeWin32ForCompare(resolvedExecDir)
  const targetNorm = normalizeWin32ForCompare(resolvedTargetDir)

  const rawUserDataDir = options.userDataDir?.trim() ? normalizeWin32Raw(options.userDataDir) : ''
  const recommendedDir = rawUserDataDir
    ? path.win32.join(rawUserDataDir, 'cache', 'gbf', 'https')
    : ''

  // 1. Windows NSIS Setup install: updates run `un.atomicRMDir` + `RMDir /r $INSTDIR`.
  if (hasWindowsNsisUninstaller(execDir, readdirFn)) {
    if (isSameOrChildWin32Path(targetNorm, execDirNorm)) {
      return {
        kind: 'inside-nsis-install-dir',
        installDir: execDir,
        recommendedDir,
      }
    }
    return null
  }

  // 2. Windows Portable (.zip) install:
  //    - `_update_staging` inside userData/data is wiped on completion/cancel/dispose
  //    - `resources`, `locales` are mirrored via `robocopy /MIR`, `_update_backup` is deleted
  //    - `<exeDir>\data` (other than `_update_staging`) is explicitly preserved
  //    - `<exeDir>` root itself mixes cache metadata files with app binaries and gets backed up
  const stagingCandidates: string[] = [path.win32.join(resolvedExecDir, 'data', '_update_staging')]
  if (rawUserDataDir) {
    const resolvedUserData = resolveWin32RealpathWithAncestor(rawUserDataDir, realpathFn, existsFn)
    stagingCandidates.push(path.win32.join(resolvedUserData, '_update_staging'))
  }
  for (const stagingDir of stagingCandidates) {
    if (isSameOrChildWin32Path(targetNorm, normalizeWin32ForCompare(stagingDir))) {
      return {
        kind: 'inside-portable-managed-dir',
        installDir: execDir,
        recommendedDir,
      }
    }
  }

  for (const managedSub of PORTABLE_MANAGED_SUBDIRS) {
    const managedPath = normalizeWin32ForCompare(path.win32.join(resolvedExecDir, managedSub))
    if (isSameOrChildWin32Path(targetNorm, managedPath)) {
      return {
        kind: 'inside-portable-managed-dir',
        installDir: execDir,
        recommendedDir,
      }
    }
  }

  const portableDataNorm = normalizeWin32ForCompare(path.win32.join(resolvedExecDir, 'data'))
  if (isSameOrChildWin32Path(targetNorm, portableDataNorm)) {
    return null
  }

  if (targetNorm === execDirNorm) {
    return {
      kind: 'portable-install-root',
      installDir: execDir,
      recommendedDir,
    }
  }

  return null
}

/**
 * Detects drive roots (e.g. `D:\`, `D:`), UNC share roots (`\\server\share`), or POSIX `/`.
 * Write probes skip these roots so we never touch root filesystems and let the Go engine
 * emit its standard `ERR_DRIVE_ROOT` / `ERR_UNC_ROOT` / `ERR_ROOT_DIRECTORY` error.
 */
export function isDriveOrUncRootPath(
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const trimmed = rawPath?.trim()
  if (!trimmed) return false
  if (platform === 'win32') {
    const normalized = normalizeWin32Raw(trimmed)
    if (/^[A-Za-z]:\\?$/.test(normalized)) {
      return true
    }
    if (/^\\\\[^\\]+(?:\\[^\\]+)?\\?$/.test(normalized)) {
      return true
    }
    return false
  }
  return path.posix.resolve(trimmed) === '/'
}

function buildProbeName(prefix: string): string {
  return `${prefix}-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`
}

function getErrCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code
    return typeof code === 'string' ? code : ''
  }
  return ''
}

function probeRealDirReadable(
  dirPath: string,
  fsOverrides?: CacheDirSafetyFs,
): { ok: true } | { ok: false; error: string } {
  // Prefer O(1) `opendirSync` + single `readSync()` so giant flat directories (tens of
  // thousands of entries) never stall the Electron main thread. Fall back to `readdirSync`
  // when a test explicitly injects only `readdirSync` or `opendirSync` is unavailable.
  const useCustomReaddirOnly = Boolean(fsOverrides?.readdirSync && !fsOverrides?.opendirSync)
  const opendirFn = useCustomReaddirOnly ? null : (fsOverrides?.opendirSync ?? fs.opendirSync)
  if (typeof opendirFn === 'function') {
    let dirHandle: { readSync(): unknown; closeSync(): void } | null = null
    try {
      dirHandle = opendirFn(dirPath)
      dirHandle.readSync()
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    } finally {
      if (dirHandle) {
        try {
          dirHandle.closeSync()
        } catch {
          // Ignore close errors after read probe
        }
      }
    }
  }

  const readdirFn = fsOverrides?.readdirSync ?? fs.readdirSync
  try {
    readdirFn(dirPath)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

function probeRealFileWrite(
  dirPath: string,
  pathJoin: (...segments: string[]) => string,
  deps: {
    writeFileSync: (p: string, data: string, options?: fs.WriteFileOptions) => void
    rmSync: (p: string, options?: fs.RmOptions) => void
  },
): { ok: true } | { ok: false; error: string } {
  const probePath = pathJoin(dirPath, buildProbeName('.gbf-cache-probe'))
  try {
    deps.writeFileSync(probePath, '', { flag: 'wx' })
    try {
      deps.rmSync(probePath, { force: true })
    } catch {
      // Ignore cleanup failure when probe file creation already proved write access
    }
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

function probeRealSubdirCreate(
  ancestorDir: string,
  pathJoin: (...segments: string[]) => string,
  deps: {
    mkdirSync: (p: string) => void
    rmdirSync: (p: string) => void
  },
): { ok: true } | { ok: false; error: string } {
  const probeDir = pathJoin(ancestorDir, buildProbeName('.gbf-cache-dir-probe'))
  try {
    deps.mkdirSync(probeDir)
    try {
      deps.rmdirSync(probeDir)
    } catch {
      // Ignore cleanup failure when directory creation already proved permission
    }
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/**
 * Checks whether an existing cache directory can actually be read and written.
 * Uses a real temp-file probe rather than `fs.accessSync(W_OK)` because on Windows
 * libuv's `W_OK` only checks the readonly attribute bit and ignores NTFS ACLs.
 */
export function probeCacheDirAccess(
  dirPath: string,
  options?: {
    platform?: NodeJS.Platform
    fs?: CacheDirSafetyFs
  },
): CacheDirAccessProbeResult {
  const platform = options?.platform ?? process.platform
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  const statFn = options?.fs?.statSync ?? fs.statSync
  const accessFn = options?.fs?.accessSync ?? fs.accessSync
  const writeFileFn = options?.fs?.writeFileSync ?? fs.writeFileSync
  const rmFn = options?.fs?.rmSync ?? fs.rmSync

  const trimmed = dirPath?.trim()
  if (!trimmed) {
    return {
      exists: false,
      readable: false,
      writable: false,
      error: 'Cache directory path is empty',
    }
  }

  try {
    const stat = statFn(trimmed)
    if (!stat.isDirectory()) {
      return {
        exists: false,
        readable: false,
        writable: false,
        error: 'Target path is not a directory',
      }
    }
  } catch (err) {
    return {
      exists: false,
      readable: false,
      writable: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }

  let readable = false
  let writable = false
  let accessError: string | undefined

  const readProbe = probeRealDirReadable(trimmed, options?.fs)
  if (readProbe.ok) {
    readable = true
  } else {
    accessError = readProbe.error
  }

  if (isDriveOrUncRootPath(trimmed, platform)) {
    try {
      accessFn(trimmed, fs.constants.W_OK)
      writable = true
    } catch (err) {
      if (!accessError) {
        accessError = err instanceof Error ? err.message : String(err)
      }
    }
  } else {
    const writeProbe = probeRealFileWrite(trimmed, pathApi.join, {
      writeFileSync: writeFileFn,
      rmSync: rmFn,
    })
    if (writeProbe.ok) {
      writable = true
    } else if (!accessError) {
      accessError = writeProbe.error
    }
  }

  return {
    exists: true,
    readable,
    writable,
    ...(accessError ? { error: accessError } : {}),
  }
}

/**
 * Validates that a candidate cache directory (existing or yet-to-be-created) is
 * readable and writable before forwarding `cache_dir` to the Go engine.
 *
 * - Existing directory: verifies `readdirSync` + real temp-file write/delete probe.
 * - Non-existent directory: walks up to the nearest existing ancestor without creating
 *   the target folder and probes subdirectory creation (`mkdirSync` + `rmdirSync`),
 *   matching Windows `AD` (Create Directories) semantics on drive roots like `C:\`.
 */
export function validateCacheDirReadWrite(
  dirPath: string,
  options?: {
    platform?: NodeJS.Platform
    fs?: CacheDirSafetyFs
  },
): CacheDirReadWriteValidationResult {
  const platform = options?.platform ?? process.platform
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  const statFn = options?.fs?.statSync ?? fs.statSync
  const writeFileFn = options?.fs?.writeFileSync ?? fs.writeFileSync
  const rmFn = options?.fs?.rmSync ?? fs.rmSync
  const mkdirFn = options?.fs?.mkdirSync ?? ((p: string) => fs.mkdirSync(p))
  const rmdirFn = options?.fs?.rmdirSync ?? ((p: string) => fs.rmdirSync(p))

  const trimmed = dirPath?.trim()
  if (!trimmed) {
    return {
      ok: false,
      code: 'ERR_DIRECTORY_NOT_WRITABLE',
      error: 'Cache directory path is empty',
    }
  }

  if (isDriveOrUncRootPath(trimmed, platform)) {
    return { ok: true }
  }

  let stat: { isDirectory(): boolean; isFile(): boolean } | null = null
  try {
    stat = statFn(trimmed)
  } catch (err) {
    const code = getErrCode(err)
    if (code === 'ENOTDIR') {
      return {
        ok: false,
        code: 'ERR_NOT_A_DIRECTORY',
        error: err instanceof Error ? err.message : String(err),
      }
    }
    if (code !== 'ENOENT') {
      return {
        ok: false,
        code: 'ERR_DIRECTORY_NOT_WRITABLE',
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  if (stat) {
    if (!stat.isDirectory()) {
      return {
        ok: false,
        code: 'ERR_NOT_A_DIRECTORY',
        error: 'Target path is not a directory',
      }
    }
    const readProbe = probeRealDirReadable(trimmed, options?.fs)
    if (!readProbe.ok) {
      return {
        ok: false,
        code: 'ERR_DIRECTORY_NOT_READABLE',
        error: readProbe.error,
      }
    }
    const writeProbe = probeRealFileWrite(trimmed, pathApi.join, {
      writeFileSync: writeFileFn,
      rmSync: rmFn,
    })
    if (!writeProbe.ok) {
      return {
        ok: false,
        code: 'ERR_DIRECTORY_NOT_WRITABLE',
        error: writeProbe.error,
      }
    }
    return { ok: true }
  }

  // Path does not exist yet: walk up to the nearest existing ancestor and verify
  // that the parent chain is traversable and allows creating subdirectories.
  let current = platform === 'win32' ? normalizeWin32Raw(trimmed) : path.posix.normalize(trimmed)
  for (let depth = 0; depth < MAX_ANCESTOR_WALK_DEPTH; depth += 1) {
    const parent = pathApi.dirname(current)
    if (!parent || parent === current) {
      break
    }
    current = parent
    try {
      const ancestorStat = statFn(current)
      if (!ancestorStat.isDirectory()) {
        return {
          ok: false,
          code: 'ERR_NOT_A_DIRECTORY',
          error: 'An ancestor component of the target path is not a directory',
        }
      }
      const dirProbe = probeRealSubdirCreate(current, pathApi.join, {
        mkdirSync: mkdirFn,
        rmdirSync: rmdirFn,
      })
      if (!dirProbe.ok) {
        return {
          ok: false,
          code: 'ERR_DIRECTORY_NOT_WRITABLE',
          error: dirProbe.error,
        }
      }
      return { ok: true }
    } catch (err) {
      const code = getErrCode(err)
      if (code === 'ENOENT') {
        continue
      }
      if (code === 'ENOTDIR') {
        return {
          ok: false,
          code: 'ERR_NOT_A_DIRECTORY',
          error: err instanceof Error ? err.message : String(err),
        }
      }
      return {
        ok: false,
        code: 'ERR_DIRECTORY_NOT_WRITABLE',
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  return {
    ok: false,
    code: 'ERR_DIRECTORY_NOT_WRITABLE',
    error: 'Parent drive or directory does not exist',
  }
}
