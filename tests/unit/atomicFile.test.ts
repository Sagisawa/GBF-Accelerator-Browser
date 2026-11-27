import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AtomicJsonWriter,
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
