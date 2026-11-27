import fs from 'node:fs'
import path from 'node:path'

let tempFileSeq = 0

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

/**
 * Atomically writes a file by writing to a temp file in the same directory
 * and renaming over the target path. Cleans up the temp file on failure.
 */
export function writeFileAtomicSync(
  filePath: string,
  data: string | Uint8Array,
  encoding: BufferEncoding = 'utf8',
): void {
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
  } catch (err) {
    cleanupTempFileSync(tmpPath)
    throw err
  }
}

/**
 * Atomically writes a JSON-serializable value synchronously.
 */
export function writeJsonAtomicSync(filePath: string, value: unknown, spaces = 2): void {
  writeFileAtomicSync(filePath, JSON.stringify(value, null, spaces), 'utf8')
}

/**
 * Asynchronously writes a file atomically via a same-directory temp file and rename.
 */
export async function writeFileAtomic(
  filePath: string,
  data: string | Uint8Array,
  encoding: BufferEncoding = 'utf8',
): Promise<void> {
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
): Promise<void> {
  await writeFileAtomic(filePath, JSON.stringify(value, null, spaces), 'utf8')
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

  constructor(filePath: string, options?: AtomicJsonWriterOptions) {
    this.filePath = filePath
    this.debounceMs = Math.max(0, options?.debounceMs ?? 0)
    this.onError = options?.onError
  }

  schedule(getValue: () => T): void {
    this.pendingGetter = getValue
    if (this.debounceMs <= 0) {
      this.flush()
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

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const getter = this.pendingGetter
    if (!getter) return
    this.pendingGetter = null
    try {
      writeJsonAtomicSync(this.filePath, getter())
    } catch (err) {
      this.onError?.(err)
    }
  }

  hasPending(): boolean {
    return this.pendingGetter !== null
  }

  dispose(): void {
    this.flush()
  }
}
