import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AtomicJsonWriter,
  isStoragePathFrozen,
  quarantineCorruptFile,
  readJsonFileWithQuarantine,
  StorageReadOnlyError,
  unfreezeStoragePath,
  writeFileAtomic,
  writeFileAtomicSync,
  writeJsonAtomic,
  writeJsonAtomicSync,
} from '@main/atomicFile'

const tempDirs: string[] = []

function makeTempDir(prefix = 'gbf-atomic-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('atomicFile', () => {
  it('writes and overwrites JSON atomically without leaving temp files', () => {
    const dir = makeTempDir()
    const nested = path.join(dir, 'nested', 'settings.json')

    writeJsonAtomicSync(nested, { version: 1, theme: 'dark' })
    expect(JSON.parse(fs.readFileSync(nested, 'utf8'))).toEqual({ version: 1, theme: 'dark' })

    writeJsonAtomicSync(nested, { version: 2, theme: 'light' })
    expect(JSON.parse(fs.readFileSync(nested, 'utf8'))).toEqual({ version: 2, theme: 'light' })

    const files = fs.readdirSync(path.dirname(nested))
    expect(files).toEqual(['settings.json'])
  })

  it('cleans up temp file when atomic rename fails (sync and async)', async () => {
    const dir = makeTempDir()
    const targetAsDir = path.join(dir, 'occupied-dir')
    fs.mkdirSync(targetAsDir, { recursive: true })
    // Put a file inside so rename over directory fails across platforms
    fs.writeFileSync(path.join(targetAsDir, 'keep.txt'), 'keep', 'utf8')

    expect(() => writeFileAtomicSync(targetAsDir, 'payload', 'utf8')).toThrow()
    expect(fs.readdirSync(dir)).toEqual(['occupied-dir'])

    await expect(writeFileAtomic(targetAsDir, 'payload', 'utf8')).rejects.toThrow()
    expect(fs.readdirSync(dir)).toEqual(['occupied-dir'])
  })

  it('writes JSON asynchronously without leaving temp files', async () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'config.json')

    await writeJsonAtomic(target, { listen_port: 8124, clean_zombies: false })
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({
      listen_port: 8124,
      clean_zombies: false,
    })
    expect(fs.readdirSync(dir)).toEqual(['config.json'])
  })

  it('supports immediate writes and debounced writes with synchronous flush on dispose', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()

    const immediatePath = path.join(dir, 'immediate.json')
    const immediateWriter = new AtomicJsonWriter<{ count: number }>(immediatePath, { debounceMs: 0 })
    immediateWriter.schedule(() => ({ count: 1 }))
    expect(JSON.parse(fs.readFileSync(immediatePath, 'utf8'))).toEqual({ count: 1 })
    expect(immediateWriter.hasPending()).toBe(false)

    const debouncedPath = path.join(dir, 'debounced.json')
    const debouncedWriter = new AtomicJsonWriter<{ count: number }>(debouncedPath, {
      debounceMs: 100,
    })
    debouncedWriter.schedule(() => ({ count: 1 }))
    debouncedWriter.schedule(() => ({ count: 2 }))
    expect(debouncedWriter.hasPending()).toBe(true)
    expect(fs.existsSync(debouncedPath)).toBe(false)

    vi.advanceTimersByTime(100)
    expect(debouncedWriter.hasPending()).toBe(false)
    expect(JSON.parse(fs.readFileSync(debouncedPath, 'utf8'))).toEqual({ count: 2 })

    debouncedWriter.schedule(() => ({ count: 3 }))
    expect(debouncedWriter.hasPending()).toBe(true)
    debouncedWriter.dispose()
    expect(debouncedWriter.hasPending()).toBe(false)
    expect(JSON.parse(fs.readFileSync(debouncedPath, 'utf8'))).toEqual({ count: 3 })
  })
})

describe('readJsonFileWithQuarantine', () => {
  it('reports a missing file without creating anything', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'absent.json')

    expect(readJsonFileWithQuarantine(target)).toEqual({ status: 'missing' })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('reads valid JSON and tolerates a UTF-8 BOM', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'ok.json')
    fs.writeFileSync(target, '\uFEFF{"value":7}', 'utf8')

    const result = readJsonFileWithQuarantine<{ value: number }>(target)
    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.value.value).toBe(7)
    }
    expect(fs.readdirSync(dir)).toEqual(['ok.json'])
  })

  it('quarantines invalid JSON and keeps the original bytes', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'broken.json')
    fs.writeFileSync(target, '{"a":', 'utf8')

    const result = readJsonFileWithQuarantine(target)
    expect(result.status).toBe('corrupt')
    if (result.status !== 'corrupt') return
    expect(result.report.reason).toBe('invalid-json')
    expect(path.dirname(result.report.quarantinedPath!)).toBe(dir)
    expect(fs.readFileSync(result.report.quarantinedPath!, 'utf8')).toBe('{"a":')
    expect(fs.existsSync(target)).toBe(false)
  })

  it('quarantines payloads rejected by isValid', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'shape.json')
    fs.writeFileSync(target, '{"items":null}', 'utf8')

    const result = readJsonFileWithQuarantine(target, { isValid: (_raw) => false })
    expect(result.status).toBe('corrupt')
    if (result.status !== 'corrupt') return
    expect(result.report.reason).toBe('invalid-shape')
    expect(fs.existsSync(result.report.quarantinedPath!)).toBe(true)
  })

  it('returns null when the corrupt file cannot be moved aside', () => {
    const dir = makeTempDir()
    const missing = path.join(dir, 'already-gone.json')

    expect(quarantineCorruptFile(missing)).toBeNull()
  })

  it('never overwrites an existing quarantine file', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'dup.json')
    fs.writeFileSync(target, '{', 'utf8')

    const first = quarantineCorruptFile(target)
    expect(first).toBeTruthy()
    fs.writeFileSync(target, '{', 'utf8')
    const second = quarantineCorruptFile(target)

    expect(second).toBeTruthy()
    expect(second).not.toBe(first)
    expect(fs.existsSync(first!)).toBe(true)
    expect(fs.existsSync(second!)).toBe(true)
  })
})

describe('storage freeze after a failed quarantine', () => {
  const canChmod = process.platform !== 'win32' && (process.getuid?.() ?? 1) !== 0

  it.skipIf(!canChmod)('refuses to overwrite a corrupt file it could not move aside', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'frozen.json')
    fs.writeFileSync(target, '{oops', 'utf8')
    fs.chmodSync(dir, 0o500)

    let result: ReturnType<typeof readJsonFileWithQuarantine>
    try {
      result = readJsonFileWithQuarantine(target)
    } finally {
      fs.chmodSync(dir, 0o700)
    }

    expect(result.status).toBe('corrupt')
    if (result.status !== 'corrupt') return
    expect(result.report.quarantinedPath).toBeNull()
    expect(isStoragePathFrozen(target)).toBe(true)

    expect(() => writeJsonAtomicSync(target, { a: 1 })).toThrow(StorageReadOnlyError)
    expect(fs.readFileSync(target, 'utf8')).toBe('{oops')

    writeJsonAtomicSync(target, { a: 1 }, 2, { force: true })
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ a: 1 })
    unfreezeStoragePath(target)
  })

  it.skipIf(!canChmod)('does not freeze a path that was quarantined successfully', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'ok.json')
    fs.writeFileSync(target, '{oops', 'utf8')
    const result = readJsonFileWithQuarantine(target)

    expect(result.status).toBe('corrupt')
    expect(isStoragePathFrozen(target)).toBe(false)
    expect(() => writeJsonAtomicSync(target, { a: 1 })).not.toThrow()
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ a: 1 })
  })
})

describe('force writes unfreeze a quarantined path', () => {
  const canChmod = process.platform !== 'win32' && (process.getuid?.() ?? 1) !== 0
  it.skipIf(!canChmod)('clears the session freeze after an explicit forced write', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'frozen2.json')
    fs.writeFileSync(target, '{oops', 'utf8')
    fs.chmodSync(dir, 0o500)
    try {
      const result = readJsonFileWithQuarantine(target)
      expect(result.status).toBe('corrupt')
    } finally {
      fs.chmodSync(dir, 0o700)
    }
    expect(isStoragePathFrozen(target)).toBe(true)
    writeJsonAtomicSync(target, { a: 1 }, 2, { force: true })
    expect(isStoragePathFrozen(target)).toBe(false)
    expect(() => writeJsonAtomicSync(target, { a: 2 })).not.toThrow()
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ a: 2 })
  })

  it('AtomicJsonWriter force flush unfreezes the path', () => {
    const dir = makeTempDir()
    const target = path.join(dir, 'writer-frozen.json')
    fs.writeFileSync(target, '{oops', 'utf8')
    fs.chmodSync(dir, 0o500)
    try {
      const result = readJsonFileWithQuarantine(target)
      expect(result.status).toBe('corrupt')
    } finally {
      fs.chmodSync(dir, 0o700)
    }
    if (process.platform === 'win32') {
      // The quarantine rename succeeds on Windows, so there is no freeze to clear.
      return
    }
    expect(isStoragePathFrozen(target)).toBe(true)
    const writer = new AtomicJsonWriter<{ ok: boolean }>(target, { debounceMs: 0 })
    writer.schedule(() => ({ ok: true }), { force: true })
    expect(isStoragePathFrozen(target)).toBe(false)
  })
})
