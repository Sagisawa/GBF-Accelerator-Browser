import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { EngineManager, isUnsupportedWatchStdinStderr } from '@main/engineManager'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class FakeChildProcess extends EventEmitter {
  exitCode: number | null = null
  stderr = new EventEmitter()
  stdin = { end: () => {} }
  kill(): boolean {
    this.exitCode = 0
    this.emit('exit', 0)
    return true
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('EngineManager', () => {
  it('detects unsupported -watch-stdin flag stderr from Go flag parser', () => {
    expect(isUnsupportedWatchStdinStderr('flag provided but not defined: -watch-stdin\nUsage...')).toBe(
      true,
    )
    expect(isUnsupportedWatchStdinStderr('listen tcp 127.0.0.1:8124: bind: address already in use')).toBe(
      false,
    )
  })

  it('retries without -watch-stdin when v2.6.0 binary rejects -watch-stdin', async () => {
    const root = makeTempDir('gbf-em-retry-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', 'GBF_Accelerator.exe')
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const spawnCalls: string[][] = []
    let sidecarReady = false

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) => {
          if (port === 8125 && sidecarReady) {
            return { engine: 'go', listen_port: 8124, control_port: 8125 }
          }
          return null
        },
        spawnFn: ((_cmd: string, args: string[]) => {
          spawnCalls.push([...args])
          const child = new FakeChildProcess()
          if (args.includes('-watch-stdin')) {
            queueMicrotask(() => {
              child.stderr.emit('data', Buffer.from('flag provided but not defined: -watch-stdin\n'))
              child.exitCode = 2
              child.emit('exit', 2)
            })
          } else {
            sidecarReady = true
          }
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(info.error).toBeNull()
    expect(spawnCalls).toHaveLength(2)
    expect(spawnCalls[0]).toContain('-watch-stdin')
    expect(spawnCalls[1]).not.toContain('-watch-stdin')
  })

  it('surfaces sidecar startup error in getInfo() when binary exits with another error', async () => {
    const root = makeTempDir('gbf-em-err-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', 'GBF_Accelerator.exe')
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async () => null,
        spawnFn: (() => {
          const child = new FakeChildProcess()
          queueMicrotask(() => {
            child.stderr.emit('data', Buffer.from('fatal: port already in use\n'))
            child.exitCode = 1
            child.emit('exit', 1)
          })
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    await expect(manager.start()).rejects.toThrow(/fatal: port already in use/)
    const info = manager.getInfo()
    expect(info.mode).toBe('unavailable')
    expect(info.error).toContain('fatal: port already in use')
  })
})
