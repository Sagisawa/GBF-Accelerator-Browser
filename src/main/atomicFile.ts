import fs from 'node:fs'
import path from 'node:path'

let tempFileSeq = 0

/**
 * Paths whose corrupt content could not be quarantined. Writing them would destroy
 * the only remaining copy of recoverable user data, so every atomic write is refused
 * until the process restarts.
 */
const frozenPaths = new Set<string>()

export class StorageReadOnlyError extends Error {
  readonly filePath: string

  constructor(filePath: string) {
    super(`Refusing to overwrite unreadable config (quarantine failed): ${filePath}`)
    this.name = 'StorageReadOnlyError'
    this.filePath = filePath
  }
}

function freezePath(filePath: string): void {
  frozenPaths.add(path.resolve(filePath))
}

export function isStoragePathFrozen(filePath: string): boolean {
  return frozenPaths.has(path.resolve(filePath))
}

/** Test/intentional-overwrite escape hatch; normal persistence must never call this. */
export function unfreezeStoragePath(filePath: string): void {
  frozenPaths.delete(path.resolve(filePath))
}

function makeTempPath(filePath: string): string {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  tempFileSeq = (tempFileSeq + 1) % Number.MAX_SAFE_INTEGER
  return path.join(dir, `.${base}.${process.pid}.${Date.now()}.${tempFileSeq}.tmp`)
}

function cleanupTempFileSync(tmpPath: string): void {
  try {
    fs.unlinkSync(tmpPath)
  } catch {
    // Ignore cleanup errors (e.g., ENOENT if write failed before file creation)
  }
}

async function cleanupTempFile(tmpPath: string): Promise<void> {
  try {
    await fs.promises.unlink(tmpPath)
  } catch {
    // Ignore cleanup errors
  }
}

export interface WriteFileAtomicOptions {
  /** Bypass the session freeze applied after a failed quarantine (explicit user actions only). */
  force?: boolean
}

function assertWritable(filePath: string, options?: WriteFileAtomicOptions): void {
  if (!options?.force && isStoragePathFrozen(filePath)) {
    throw new StorageReadOnlyError(filePath)
  }
}

/**
 * Atomically writes a file by writing to a temp file in the same directory
 * and renaming over the target path. Cleans up the temp file on failure.
 */
export function writeFileAtomicSync(
  filePath: string,
  data: string | Uint8Array,
  encoding: BufferEncoding = 'utf8',
  options?: WriteFileAtomicOptions,
): void {
  assertWritable(filePath, options)
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = makeTempPath(filePath)
  try {
    if (typeof data === 'string') {
      fs.writeFileSync(tmpPath, data, encoding)
    } else {
      fs.writeFileSync(tmpPath, data)
    }
    fs.renameSync(tmpPath, filePath)
    // An explicit import/reset just proved the file is writable again; drop the session
    // freeze so ordinary background saves resume working.
    if (options?.force) {
      unfreezeStoragePath(filePath)
    }
  } catch (err) {
    cleanupTempFileSync(tmpPath)
    throw err
  }
}

/**
 * Atomically writes a JSON-serializable value synchronously.
 */
export function writeJsonAtomicSync(
  filePath: string,
  value: unknown,
  spaces = 2,
  options?: WriteFileAtomicOptions,
): void {
  writeFileAtomicSync(filePath, JSON.stringify(value, null, spaces), 'utf8', options)
}

/**
 * Asynchronously writes a file atomically via a same-directory temp file and rename.
 */
export async function writeFileAtomic(
  filePath: string,
  data: string | Uint8Array,
  encoding: BufferEncoding = 'utf8',
  options?: WriteFileAtomicOptions,
): Promise<void> {
  assertWritable(filePath, options)
  const dir = path.dirname(filePath)
  await fs.promises.mkdir(dir, { recursive: true })
  const tmpPath = makeTempPath(filePath)
  try {
    if (typeof data === 'string') {
      await fs.promises.writeFile(tmpPath, data, encoding)
    } else {
      await fs.promises.writeFile(tmpPath, data)
    }
    await fs.promises.rename(tmpPath, filePath)
    if (options?.force) {
      unfreezeStoragePath(filePath)
    }
  } catch (err) {
    await cleanupTempFile(tmpPath)
    throw err
  }
}

/**
 * Asynchronously writes a JSON-serializable value atomically.
 */
export async function writeJsonAtomic(
  filePath: string,
  value: unknown,
  spaces = 2,
  options?: WriteFileAtomicOptions,
): Promise<void> {
  await writeFileAtomic(filePath, JSON.stringify(value, null, spaces), 'utf8', options)
}

export interface CorruptJsonFileReport {
  filePath: string
  /** Path the unreadable file was moved to, or null when quarantine failed. */
  quarantinedPath: string | null
  reason: 'invalid-json' | 'invalid-shape' | 'unreadable'
}

export type JsonFileReadResult<T> =
  | { status: 'missing' }
  | { status: 'ok'; value: T }
  | { status: 'corrupt'; report: CorruptJsonFileReport }

export interface ReadJsonFileOptions {
  /** Rejects parsed-but-unusable payloads (e.g. a profiles file without the profiles array). */
  isValid?: (raw: unknown) => boolean
}

function makeQuarantinePath(filePath: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const base = `${filePath}.corrupt-${stamp}`
  let candidate = base
  let seq = 1
  while (fs.existsSync(candidate) && seq < 1000) {
    candidate = `${base}-${seq}`
    seq += 1
  }
  return candidate
}

/**
 * Moves an unreadable file aside so a later save can never destroy the only copy
 * of recoverable user data. Returns the new path, or null when the move failed.
 */
export function quarantineCorruptFile(filePath: string): string | null {
  try {
    const target = makeQuarantinePath(filePath)
    fs.renameSync(filePath, target)
    return target
  } catch {
    return null
  }
}

export function isPlainJsonObject(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw)
}

/**
 * Reads and parses a JSON file without ever trading the original file for defaults.
 * Corrupt payloads are renamed to `<name>.corrupt-<timestamp>` before the caller
 * decides whether falling back to defaults is safe to persist. When the rename
 * itself fails the path is frozen, so no later save can silently overwrite it.
 */
export function readJsonFileWithQuarantine<T = unknown>(
  filePath: string,
  options?: ReadJsonFileOptions,
): JsonFileReadResult<T> {
  const corrupt = (reason: CorruptJsonFileReport['reason']): JsonFileReadResult<T> => {
    const quarantinedPath = quarantineCorruptFile(filePath)
    if (quarantinedPath === null) {
      freezePath(filePath)
    }
    return { status: 'corrupt', report: { filePath, quarantinedPath, reason } }
  }

  let raw: string
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      return { status: 'missing' }
    }
    return corrupt('unreadable')
  }

  let parsed: unknown
  try {
    // Tolerate a UTF-8 BOM written by external editors on Windows.
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    return corrupt('invalid-json')
  }

  if (options?.isValid && !options.isValid(parsed)) {
    return corrupt('invalid-shape')
  }

  return { status: 'ok', value: parsed as T }
}

export interface AtomicJsonWriterOptions {
  debounceMs?: number
  onError?: (err: unknown) => void
}

/**
 * Coordinates atomic JSON persistence with optional trailing-edge debouncing
 * and synchronous flush on dispose().
 */
export class AtomicJsonWriter<T> {
  private readonly filePath: string
  private readonly debounceMs: number
  private readonly onError?: (err: unknown) => void
  private timer: NodeJS.Timeout | null = null
  private pendingGetter: (() => T) | null = null
  private pendingForce = false

  constructor(filePath: string, options?: AtomicJsonWriterOptions) {
    this.filePath = filePath
    this.debounceMs = Math.max(0, options?.debounceMs ?? 0)
    this.onError = options?.onError
  }

  schedule(getValue: () => T, options?: WriteFileAtomicOptions): void {
    this.pendingGetter = getValue
    if (options?.force) this.pendingForce = true
    if (this.debounceMs <= 0) {
      this.flush(options)
      return
    }
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, this.debounceMs)
    this.timer.unref?.()
  }

  flush(options?: WriteFileAtomicOptions): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const getter = this.pendingGetter
    if (!getter) return
    const force = Boolean(options?.force || this.pendingForce)
    this.pendingGetter = null
    this.pendingForce = false
    try {
      writeJsonAtomicSync(this.filePath, getter(), 2, force ? { force: true } : undefined)
    } catch (err) {
      this.onError?.(err)
    }
  }

  hasPending(): boolean {
    return this.pendingGetter !== null
  }

  dispose(): void {
    // Never force on dispose: that path is automatic, not a user import/reset.
    this.flush()
  }
}
