import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EngineManager,
  isUnsupportedManagedFlagStderr,
  isUnsupportedWatchStdinStderr,
  probeCertStatus,
  probeConfigReady,
} from '@main/engineManager'
import type { DiagnosticsSink } from '@main/diagnostics'
import type { DiagnosticsEntryInput } from '@shared/diagnostics'

const TEST_ENGINE_BIN_NAME = process.platform === 'win32' ? 'GBF_Accelerator.exe' : 'GBF_Accelerator'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class FakeChildProcess extends EventEmitter {
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  stderr = new EventEmitter()
  stdin = { end: () => {} }
  kill(): boolean {
    this.exitCode = 0
    this.emit('exit', 0, null)
    return true
  }
}

let savedEngineBinEnv: string | undefined

beforeEach(() => {
  savedEngineBinEnv = process.env.GBF_ACCELERATOR_BIN
  delete process.env.GBF_ACCELERATOR_BIN
})

afterEach(() => {
  if (savedEngineBinEnv === undefined) {
    delete process.env.GBF_ACCELERATOR_BIN
  } else {
    process.env.GBF_ACCELERATOR_BIN = savedEngineBinEnv
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('EngineManager', () => {
  it('detects unsupported -watch-stdin and -managed flag stderr from Go flag parser', () => {
    expect(isUnsupportedWatchStdinStderr('flag provided but not defined: -watch-stdin\nUsage...')).toBe(
      true,
    )
    expect(isUnsupportedWatchStdinStderr('listen tcp 127.0.0.1:8124: bind: address already in use')).toBe(
      false,
    )
    expect(isUnsupportedManagedFlagStderr('flag provided but not defined: -managed\nUsage...')).toBe(
      true,
    )
    expect(isUnsupportedManagedFlagStderr('flag provided but not defined: -watch-stdin\n')).toBe(
      false,
    )
  })

  it('passes -managed by default and retries without -managed (keeping -watch-stdin) on v2.6.2 binaries', async () => {
    const root = makeTempDir('gbf-em-managed-retry-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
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
          if (args.includes('-managed')) {
            queueMicrotask(() => {
              child.stderr.emit('data', Buffer.from('flag provided but not defined: -managed\n'))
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
    expect(info.managed).toBe(false)
    expect(info.error).toBeNull()
    expect(spawnCalls).toHaveLength(2)
    expect(spawnCalls[0]).toContain('-watch-stdin')
    expect(spawnCalls[0]).toContain('-managed')
    expect(spawnCalls[1]).toContain('-watch-stdin')
    expect(spawnCalls[1]).not.toContain('-managed')
  })

  it('waits for delayed stderr flush after exit before deciding -managed fallback', async () => {
    const root = makeTempDir('gbf-em-managed-stderr-race-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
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
          if (args.includes('-managed')) {
            // Simulate Windows pipe race: process exits BEFORE stderr delivers final chunk.
            child.exitCode = 2
            child.emit('exit', 2)
            setTimeout(() => {
              child.stderr.emit('data', Buffer.from('flag provided but not defined: -managed\n'))
              child.stderr.emit('end')
              child.emit('close', 2)
            }, 15)
          } else {
            sidecarReady = true
          }
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(info.managed).toBe(false)
    expect(info.error).toBeNull()
    expect(spawnCalls).toHaveLength(2)
    expect(spawnCalls[0]).toContain('-managed')
    expect(spawnCalls[1]).toContain('-watch-stdin')
    expect(spawnCalls[1]).not.toContain('-managed')
  })

  it('allows ready() to retry and attach after an initial missing-binary unavailable startup', async () => {
    const root = makeTempDir('gbf-em-missing-retry-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    fs.mkdirSync(appRootDir, { recursive: true })

    let standaloneStarted = false
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        probeFn: async (port) => {
          if (port === 8125 && standaloneStarted) {
            return { engine: 'go', listen_port: 8124, control_port: 8125 }
          }
          return null
        },
      },
    })

    const initial = await manager.ready()
    expect(initial.mode).toBe('unavailable')

    standaloneStarted = true
    const recovered = await manager.ready()
    expect(recovered.mode).toBe('attached')
    expect(recovered.proxyPort).toBe(8124)
    expect(recovered.controlPort).toBe(8125)
  })

  it('retries without -watch-stdin when v2.6.0 binary rejects -watch-stdin', async () => {
    const root = makeTempDir('gbf-em-retry-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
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
    expect(info.managed).toBe(false)
    expect(info.error).toBeNull()
    expect(spawnCalls).toHaveLength(2)
    expect(spawnCalls[0]).toContain('-watch-stdin')
    expect(spawnCalls[1]).not.toContain('-watch-stdin')
  })

  it('surfaces sidecar startup error in getInfo() when binary exits with another error', async () => {
    const root = makeTempDir('gbf-em-err-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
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

  it('accepts a live TCP control port when /api/status stays slow', async () => {
    const root = makeTempDir('gbf-em-tcp-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const events: string[] = []
    const sink: DiagnosticsSink = Object.assign(
      (input: DiagnosticsEntryInput) => {
        events.push(input.event)
      },
      { isEnabled: () => true },
    )

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        // Status endpoint never answers in time, exactly like the slow-proxy case
        probeFn: async () => null,
        // ...but the sidecar is listening on the control port
        isTcpPortOpenFn: async () => true,
        readyTimeoutMs: 120,
        spawnFn: (() =>
          new FakeChildProcess() as unknown as ChildProcess) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(info.managed).toBe(true)
    expect(info.error).toBeNull()
    expect(events).toContain('probe-summary')
    expect(events).toContain('ready-by-tcp')
  })

  it('reports tcpOpen:false when neither the status endpoint nor the control port responds', async () => {
    const root = makeTempDir('gbf-em-tcp-down-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    class ExitingChild extends FakeChildProcess {
      stdin = {
        end: () => {
          this.exitCode = 0
          this.emit('exit', 0)
        },
      }
    }

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async () => null,
        isTcpPortOpenFn: async () => false,
        readyTimeoutMs: 100,
        spawnFn: (() =>
          new ExitingChild() as unknown as ChildProcess) as unknown as typeof import('node:child_process').spawn,
      },
    })

    await expect(manager.start()).rejects.toThrow(/tcpOpen: false/)
    expect(manager.getInfo().mode).toBe('unavailable')
  })

  it('ready() shares one start attempt and resolves even when startup fails', async () => {
    const root = makeTempDir('gbf-em-ready-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let spawnCount = 0
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async () => null,
        isTcpPortOpenFn: async () => false,
        readyTimeoutMs: 60,
        spawnFn: (() => {
          spawnCount += 1
          const child = new FakeChildProcess()
          queueMicrotask(() => {
            child.exitCode = 1
            child.emit('exit', 1)
          })
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    // Concurrent callers must not spawn twice
    const [first, second] = await Promise.all([manager.ready(), manager.ready()])
    expect(spawnCount).toBe(1)
    expect(first.mode).toBe('unavailable')
    expect(second.mode).toBe('unavailable')
    expect(first.error).toBeTruthy()

    // ready() never rejects, so callers can always continue to configure/login
    await expect(manager.ready()).resolves.toMatchObject({ mode: 'unavailable' })
  })

  it('uses the lightweight cert probe when it is enabled', async () => {
    const root = makeTempDir('gbf-em-fast-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const events: DiagnosticsEntryInput[] = []
    const sink = Object.assign((entry: DiagnosticsEntryInput) => events.push(entry), {
      isEnabled: () => true,
    })
    const probeFn = vi.fn(async () => null)
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn,
        isTcpPortOpenFn: async (port) => port === 8124,
        fastProbeFn: async () => ({ ok: true, sha256: 'AA:BB' }),
        spawnFn: (() => new FakeChildProcess()) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(events.some((entry) => entry.event === 'ready-by-fast-probe')).toBe(true)
    // The slow /api/status loop must not be reached on the fast path
    expect(probeFn).toHaveBeenCalledTimes(1)
  })

  it('ignores the fast probe when the control port was already occupied', async () => {
    const root = makeTempDir('gbf-em-fast-occupied-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const events: DiagnosticsEntryInput[] = []
    const sink = Object.assign((entry: DiagnosticsEntryInput) => events.push(entry), {
      isEnabled: () => true,
    })
    let probeCalls = 0
    const probeFn = vi.fn(async () => {
      probeCalls += 1
      return probeCalls === 1 ? null : { engine: 'go', listen_port: 8124, control_port: 8125 }
    })
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn,
        // Port already open before spawn: a standalone engine owns it
        isTcpPortOpenFn: async () => true,
        fastProbeFn: async () => ({ ok: true, sha256: 'AA:BB' }),
        spawnFn: (() => new FakeChildProcess()) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(events.some((entry) => entry.event === 'ready-by-fast-probe')).toBe(false)
  })

  it('falls back to the status probe when the fast probe does not recognise the engine', async () => {
    const root = makeTempDir('gbf-em-fast-fallback-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const events: DiagnosticsEntryInput[] = []
    const sink = Object.assign((entry: DiagnosticsEntryInput) => events.push(entry), {
      isEnabled: () => true,
    })
    let probeCalls = 0
    const probeFn = vi.fn(async () => {
      probeCalls += 1
      // First call is the attach probe on 8125; the spawn loop call succeeds.
      return probeCalls === 1
        ? null
        : { engine: 'go', listen_port: 8124, control_port: 8125 }
    })
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn,
        isTcpPortOpenFn: async () => false,
        fastProbeFn: async () => null,
        spawnFn: (() => new FakeChildProcess()) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(events.some((entry) => entry.event === 'ready-by-fast-probe')).toBe(false)
    expect(probeFn.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('reports unexpected exits and can respawn afterwards', async () => {
    const root = makeTempDir('gbf-em-crash-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const children: FakeChildProcess[] = []
    const onExit = vi.fn()
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => (preferred === 8124 ? 18124 : 18125),
        probeFn: async (port) =>
          port === 18125
            ? { engine: 'go', listen_port: 18124, control_port: 18125, version: '2.6.0' }
            : null,
        spawnFn: (() => {
          const child = new FakeChildProcess()
          children.push(child)
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })
    manager.setOnUnexpectedExit(onExit)

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(children).toHaveLength(1)

    // Simulate the sidecar dying on its own
    children[0].exitCode = 1
    children[0].emit('exit', 1)

    expect(onExit).toHaveBeenCalledTimes(1)
    expect(manager.getInfo().mode).toBe('unavailable')

    // Recovery is possible because the memoized start was dropped
    const restarted = await manager.start()
    expect(restarted.mode).toBe('spawned')
    expect(children).toHaveLength(2)
  })

  it('does not report an unexpected exit during an explicit stop', async () => {
    const root = makeTempDir('gbf-em-stop-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const onExit = vi.fn()
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => (preferred === 8124 ? 18124 : 18125),
        probeFn: async (port) =>
          port === 18125
            ? { engine: 'go', listen_port: 18124, control_port: 18125 }
            : null,
        spawnFn: (() => new FakeChildProcess()) as unknown as typeof import('node:child_process').spawn,
      },
    })
    manager.setOnUnexpectedExit(onExit)
    await manager.start()
    await manager.stop()
    expect(onExit).not.toHaveBeenCalled()
  })

  it('caches and deduplicates verified local CA bundle until forceRefresh or restart', async () => {
    const root = makeTempDir('gbf-em-ca-')
    const userDataDir = path.join(root, 'userdata')
    let callCount = 0
    const loadCaFn = vi.fn(async () => {
      callCount += 1
      await new Promise((r) => setTimeout(r, 10))
      return {
        caCert: {} as never,
        sha256: `sha256-${callCount}`,
      }
    })

    const manager = new EngineManager({
      userDataDir,
      deps: {
        loadCaFn,
      },
    })

    // Concurrent calls share a single in-flight fetch
    const [b1, b2] = await Promise.all([
      manager.getOrLoadPinnedCa({ proxyPort: 8124, controlPort: 8125 }),
      manager.getOrLoadPinnedCa({ proxyPort: 8124, controlPort: 8125 }),
    ])
    expect(loadCaFn).toHaveBeenCalledTimes(1)
    expect(b1.sha256).toBe('sha256-1')
    expect(b2.sha256).toBe('sha256-1')
    expect(manager.getInfo().caFingerprint256).toBe('sha256-1')

    // Subsequent call for same ports hits memory cache
    const b3 = await manager.getOrLoadPinnedCa({ proxyPort: 8124, controlPort: 8125 })
    expect(loadCaFn).toHaveBeenCalledTimes(1)
    expect(b3.sha256).toBe('sha256-1')

    // forceRefresh fetches fresh CA bundle and updates fingerprint
    const b4 = await manager.getOrLoadPinnedCa({
      forceRefresh: true,
      proxyPort: 8124,
      controlPort: 8125,
    })
    expect(loadCaFn).toHaveBeenCalledTimes(2)
    expect(b4.sha256).toBe('sha256-2')
    expect(manager.getInfo().caFingerprint256).toBe('sha256-2')

    // stop() clears cached bundle
    await manager.stop()
    const b5 = await manager.getOrLoadPinnedCa({ proxyPort: 8124, controlPort: 8125 })
    expect(loadCaFn).toHaveBeenCalledTimes(3)
    expect(b5.sha256).toBe('sha256-3')
  })

  it('attaches to running engine instance and preserves persisted cache_dir atomically on spawn', async () => {
    const root = makeTempDir('gbf-em-attach-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const attachedManager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        probeFn: async (port) =>
          port === 8125
            ? {
                engine: 'go',
                listen_port: 18124,
                control_port: 8125,
                cache: { cache_dir: 'D:\\ExistingCache\\https' },
              }
            : null,
      },
    })

    const attachedInfo = await attachedManager.start()
    expect(attachedInfo).toMatchObject({
      mode: 'attached',
      managed: false,
      proxyPort: 18124,
      controlPort: 8125,
      detectedCacheDir: 'D:\\ExistingCache\\https',
      cacheSource: 'attached-instance',
    })

    const persistedCacheDir = path.join(root, 'persisted-cache')
    const engineBaseDir = path.join(userDataDir, 'engine')
    fs.mkdirSync(engineBaseDir, { recursive: true })
    fs.writeFileSync(
      path.join(engineBaseDir, 'config.json'),
      JSON.stringify({ cache_dir: persistedCacheDir, custom_flag: true }),
      'utf8',
    )

    let ready = false
    const spawnedManager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) =>
          port === 8125 && ready ? { engine: 'go', listen_port: 8124, control_port: 8125 } : null,
        spawnFn: (() => {
          ready = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const spawnedInfo = await spawnedManager.start()
    expect(spawnedInfo.mode).toBe('spawned')
    expect(spawnedInfo.managed).toBe(true)
    expect(spawnedInfo.detectedCacheDir).toBe(persistedCacheDir)
    expect(spawnedInfo.cacheSource).toBe('persisted-config')

    const writtenCfg = JSON.parse(
      fs.readFileSync(path.join(engineBaseDir, 'config.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(writtenCfg).toMatchObject({
      cache_dir: persistedCacheDir,
      custom_flag: true,
      listen_port: 8124,
      control_port: 8125,
      clean_zombies: false,
      auto_system_proxy: false,
      auto_start: false,
    })
    expect(fs.readdirSync(engineBaseDir).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('does not spawn an orphan sidecar if stop() is called during startup discovery', async () => {
    const root = makeTempDir('gbf-em-stop-early-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let releasePort!: (port: number) => void
    const spawnSpy = vi.fn(() => new FakeChildProcess() as unknown as ChildProcess)
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        probeFn: async () => null,
        allocateFreePortFn: (preferred) => {
          if (preferred === 8124) return Promise.resolve(18124)
          return new Promise<number>((resolve) => {
            releasePort = resolve
          })
        },
        spawnFn: spawnSpy as unknown as typeof import('node:child_process').spawn,
      },
    })

    const startPromise = manager.start()
    await vi.waitFor(() => {
      expect(typeof releasePort).toBe('function')
    })

    await manager.stop()
    releasePort(18125)

    await expect(startPromise).rejects.toThrow()
    expect(spawnSpy).not.toHaveBeenCalled()
    expect(manager.getInfo().mode).toBe('unavailable')
  })

  it('probeConfigReady validates /api/config and probeCertStatus accepts payloads without ok field', async () => {
    let mode: 'valid' | 'not-found' | 'invalid-json' = 'valid'
    const server = http.createServer((req, res) => {
      if (req.url === '/api/config') {
        if (mode === 'not-found') {
          res.writeHead(404)
          res.end()
          return
        }
        if (mode === 'invalid-json') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end('{not-json')
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, config: { listen_port: 8124 } }))
        return
      }
      if (req.url === '/api/cert/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ installed: false, sha256: 'AA:BB:CC' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0

    try {
      await expect(probeConfigReady(port)).resolves.toEqual({ ok: true })
      await expect(probeCertStatus(port)).resolves.toEqual({ ok: true, sha256: 'AA:BB:CC' })

      mode = 'not-found'
      await expect(probeConfigReady(port)).resolves.toBeNull()

      mode = 'invalid-json'
      await expect(probeConfigReady(port)).resolves.toBeNull()
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('stays on fastProbeFn while child is booting and never calls /api/status during startup', async () => {
    const root = makeTempDir('gbf-em-fast-booting-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const events: DiagnosticsEntryInput[] = []
    const sink = Object.assign((entry: DiagnosticsEntryInput) => events.push(entry), {
      isEnabled: () => true,
    })

    let fastCalls = 0
    const probeFn = vi.fn(async () => null)
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        attachPortCheckFn: async () => false,
        probeFn,
        isTcpPortOpenFn: async (port) => port === 8124 && fastCalls >= 3,
        fastProbeFn: async () => {
          fastCalls += 1
          return fastCalls >= 3 ? { ok: true } : null
        },
        spawnFn: (() => new FakeChildProcess()) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(fastCalls).toBe(3)
    expect(probeFn).not.toHaveBeenCalled()
    expect(events.some((entry) => entry.event === 'ready-by-fast-probe')).toBe(true)
  })

  it('falls back to probeFn immediately when controlPort is already open yet fastProbeFn returns null', async () => {
    const root = makeTempDir('gbf-em-old-binary-fallback-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let spawned = false
    const probeFn = vi.fn(async () =>
      spawned ? { engine: 'go', listen_port: 8124, control_port: 8125, version: '2.6.0' } : null,
    )
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn,
        // Before spawn: 8125 is free. After spawn: 8125 is open (old binary listening without fast endpoint).
        isTcpPortOpenFn: async (port) => spawned && port === 8125,
        fastProbeFn: async () => null,
        spawnFn: (() => {
          spawned = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(probeFn).toHaveBeenCalledTimes(2)
  })

  it('waitForBootstrapDispatch resolves on spawn before readiness probe and unblocks slow attached probe', async () => {
    const root = makeTempDir('gbf-em-dispatch-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let releaseReadiness!: () => void
    const probeAttachSkippedFn = vi.fn(async () => null)
    const spawnedManager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        attachPortCheckFn: async () => false,
        probeFn: probeAttachSkippedFn,
        isTcpPortOpenFn: async (port) => port === 8124,
        fastProbeFn: () =>
          new Promise((resolve) => {
            releaseReadiness = () => resolve({ ok: true })
          }),
        spawnFn: (() => new FakeChildProcess()) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const startPromise = spawnedManager.start()
    await expect(spawnedManager.waitForBootstrapDispatch(1000)).resolves.toBeUndefined()
    // attachPortCheckFn returned false, so initial attach probeFn was skipped and readiness is still pending
    expect(probeAttachSkippedFn).not.toHaveBeenCalled()
    releaseReadiness()
    await expect(startPromise).resolves.toMatchObject({ mode: 'spawned' })

    let releaseAttachedProbe!: () => void
    const attachedManager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        attachPortCheckFn: async () => true,
        probeFn: () =>
          new Promise((resolve) => {
            releaseAttachedProbe = () =>
              resolve({ engine: 'go', listen_port: 8124, control_port: 8125 })
          }),
      },
    })

    const attachedStart = attachedManager.start()
    await expect(attachedManager.waitForBootstrapDispatch(1000)).resolves.toBeUndefined()
    releaseAttachedProbe()
    await expect(attachedStart).resolves.toMatchObject({ mode: 'attached' })
  })

  it('reuses background CA pre-warm bundle for subsequent configureSession call', async () => {
    const root = makeTempDir('gbf-em-ca-prewarm-')
    const userDataDir = path.join(root, 'userdata')
    const loadCaFn = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15))
      return {
        caCert: {} as never,
        sha256: 'prewarmed-sha256',
      }
    })

    const manager = new EngineManager({
      userDataDir,
      deps: { loadCaFn },
    })

    // Background pre-warm immediately after engine-ready, followed immediately by configureSession
    const prewarm = manager.getOrLoadPinnedCa({ proxyPort: 8124, controlPort: 8125 })
    const configureCall = manager.getOrLoadPinnedCa({ proxyPort: 8124, controlPort: 8125 })

    const [b1, b2] = await Promise.all([prewarm, configureCall])
    expect(loadCaFn).toHaveBeenCalledTimes(1)
    expect(b1).toBe(b2)
    expect(b1.sha256).toBe('prewarmed-sha256')
  })

  it('tolerates a single fastProbeFn miss right as controlPort opens without calling /api/status', async () => {
    const root = makeTempDir('gbf-em-fast-race-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const events: DiagnosticsEntryInput[] = []
    const sink = Object.assign((entry: DiagnosticsEntryInput) => events.push(entry), {
      isEnabled: () => true,
    })

    let spawned = false
    let fastCalls = 0
    const probeFn = vi.fn(async () => null)
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        attachPortCheckFn: async () => false,
        probeFn,
        isTcpPortOpenFn: async (port) => {
          if (!spawned) return false
          return port === 8125 || (port === 8124 && fastCalls >= 2)
        },
        fastProbeFn: async () => {
          fastCalls += 1
          return fastCalls >= 2 ? { ok: true } : null
        },
        spawnFn: (() => {
          spawned = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(fastCalls).toBe(2)
    expect(probeFn).not.toHaveBeenCalled()
    expect(events.some((entry) => entry.event === 'ready-by-fast-probe')).toBe(true)
  })

  it('emits onInfoChanged on start, CA fingerprint updates (deduped), and unexpected exit', async () => {
    const root = makeTempDir('gbf-em-info-changed-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const children: FakeChildProcess[] = []
    const events: Array<{ mode: string; caFingerprint256: string | null }> = []
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => (preferred === 8124 ? 18124 : 18125),
        probeFn: async (port) =>
          port === 18125
            ? { engine: 'go', listen_port: 18124, control_port: 18125 }
            : null,
        loadCaFn: async () => ({ caCert: {} as never, sha256: 'abc123def456' }),
        spawnFn: (() => {
          const child = new FakeChildProcess()
          children.push(child)
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })
    manager.setOnInfoChanged((info) => {
      events.push({ mode: info.mode, caFingerprint256: info.caFingerprint256 })
    })

    await manager.start()
    expect(events).toEqual([{ mode: 'spawned', caFingerprint256: null }])

    await manager.getOrLoadPinnedCa({ proxyPort: 18124, controlPort: 18125 })
    expect(events).toEqual([
      { mode: 'spawned', caFingerprint256: null },
      { mode: 'spawned', caFingerprint256: 'abc123def456' },
    ])

    // Duplicate fingerprint must not emit again
    manager.setCaFingerprint('abc123def456')
    expect(events).toHaveLength(2)

    // Updated fingerprint emits once
    manager.setCaFingerprint('999888777666')
    expect(events[2]).toEqual({ mode: 'spawned', caFingerprint256: '999888777666' })

    // Unexpected exit transitions back to unavailable and clears stale CA fingerprint
    children[0].exitCode = 1
    children[0].emit('exit', 1)
    expect(events[3]).toEqual({ mode: 'unavailable', caFingerprint256: null })
  })
})

describe('EngineManager stop memoization', () => {
  it('shares one teardown between concurrent stop() callers', async () => {
    const root = makeTempDir('gbf-em-stop-shared-')
    const manager = new EngineManager({
      userDataDir: path.join(root, 'userdata'),
      appRootDir: path.join(root, 'app'),
      deps: { probeFn: async () => null },
    })
    const child = new FakeChildProcess()
    let kills = 0
    const originalKill = child.kill.bind(child)
    child.kill = (() => {
      kills += 1
      return originalKill()
    }) as typeof child.kill
    // Simulate an attached/spawned child without going through start().
    ;(manager as unknown as { child: FakeChildProcess }).child = child
    const p1 = manager.stop()
    const p2 = manager.stop()
    await Promise.all([p1, p2])
    expect(child.exitCode).toBe(0)
    // The shared teardown kills the child exactly once, not once per caller.
    expect(kills).toBe(1)
  }, 10_000)

  it('returns immediately from stop() when child already died by signal (exitCode === null)', async () => {
    const root = makeTempDir('gbf-em-stop-signal-')
    const manager = new EngineManager({
      userDataDir: path.join(root, 'userdata'),
      appRootDir: path.join(root, 'app'),
      deps: { probeFn: async () => null },
    })
    const child = new FakeChildProcess()
    child.exitCode = null
    child.signalCode = 'SIGTERM'
    const killSpy = vi.spyOn(child, 'kill')
    ;(manager as unknown as { child: FakeChildProcess }).child = child

    const startedAt = Date.now()
    await manager.stop()
    expect(Date.now() - startedAt).toBeLessThan(500)
    expect(killSpy).not.toHaveBeenCalled()
  })

  it('aborts startup probe immediately on signal exit without spinning or misclassifying tcpOpen', async () => {
    const root = makeTempDir('gbf-em-signal-startup-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    const probeFn = vi.fn(async () => null)
    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn,
        // Even if another process binds controlPort, a signal-dead sidecar must not look spawned
        isTcpPortOpenFn: async () => true,
        readyTimeoutMs: 5_000,
        spawnFn: (() => {
          const child = new FakeChildProcess()
          queueMicrotask(() => {
            child.exitCode = null
            child.signalCode = 'SIGKILL'
            child.emit('exit', null, 'SIGKILL')
          })
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const startedAt = Date.now()
    await expect(manager.start()).rejects.toThrow(/signal SIGKILL/)
    expect(Date.now() - startedAt).toBeLessThan(1_000)
    expect(probeFn.mock.calls.length).toBeLessThanOrEqual(3)
    expect(manager.getInfo().mode).toBe('unavailable')
  })

  it('serializes start() behind an in-flight stop() and prevents stale start() from clobbering or orphaning', async () => {
    const root = makeTempDir('gbf-em-stop-restart-overlap-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let spawnCount = 0
    let probeCallCount = 0
    let child1!: FakeChildProcess
    let child1Exited = false
    let child2Ready = false
    let stopInFlight = false
    let probedDuringStop = false
    const killSpy = vi.fn()

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        readyTimeoutMs: 60,
        probeFn: async (port) => {
          probeCallCount += 1
          if (stopInFlight && !child1Exited) {
            probedDuringStop = true
          }
          // First call is start1's initial attach probe: no engine is running yet.
          if (probeCallCount === 1) return null
          if (spawnCount === 1 && !child1Exited) {
            // Simulate dying child1 briefly answering on 8125 during teardown
            return stopInFlight && port === 8125
              ? { engine: 'go', listen_port: 8124, control_port: 8125 }
              : null
          }
          if (spawnCount === 2 && child2Ready && port === 8125) {
            return { engine: 'go', listen_port: 8124, control_port: 8125 }
          }
          return null
        },
        isTcpPortOpenFn: async () => false,
        spawnFn: (() => {
          spawnCount += 1
          const child = new FakeChildProcess()
          if (spawnCount === 1) {
            child1 = child
            child.kill = (() => {
              killSpy()
              return true
            }) as typeof child.kill
            child.stdin = {
              end: () => {
                // Delay child1 exit so stop() is genuinely in flight when start() #2 arrives
                setTimeout(() => {
                  child1Exited = true
                  child.exitCode = 0
                  child.emit('exit', 0, null)
                }, 40)
              },
            }
          } else {
            child2Ready = true
          }
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const start1 = manager.start()
    await vi.waitFor(() => {
      expect(spawnCount).toBe(1)
    })

    // Trigger stop() while child1 is still alive; stop() awaits child1's delayed exit
    stopInFlight = true
    const stopPromise = manager.stop()
    // Reconnect starts immediately while stop() is awaiting child1 exit
    const start2 = manager.start()

    await expect(start1).rejects.toThrow()
    await stopPromise
    stopInFlight = false
    const info2 = await start2

    expect(child1).toBeDefined()
    expect(child1Exited).toBe(true)
    expect(killSpy).not.toHaveBeenCalled()
    expect(probedDuringStop).toBe(false)
    expect(spawnCount).toBe(2)
    expect(info2.mode).toBe('spawned')
    expect(manager.getInfo().mode).toBe('spawned')
    // Calling start() again must reuse the active start2 rather than spawning an orphan child3
    const info3 = await manager.start()
    expect(info3.mode).toBe('spawned')
    expect(spawnCount).toBe(2)
  })

  it('prevents a superseded pre-spawn start() from spawning an orphan after stop() + restart()', async () => {
    const root = makeTempDir('gbf-em-prespawn-restart-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let releaseFirstPort!: (port: number) => void
    let allocCalls = 0
    let spawnCount = 0
    let childReady = false

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        probeFn: async (port) =>
          port === 8125 && childReady ? { engine: 'go', listen_port: 8124, control_port: 8125 } : null,
        allocateFreePortFn: (preferred) => {
          allocCalls += 1
          if (allocCalls === 1) {
            return new Promise<number>((resolve) => {
              releaseFirstPort = resolve
            })
          }
          return Promise.resolve(preferred)
        },
        spawnFn: (() => {
          spawnCount += 1
          childReady = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const start1 = manager.start()
    await vi.waitFor(() => {
      expect(typeof releaseFirstPort).toBe('function')
    })

    await manager.stop()
    const start2 = manager.start()
    // Release superseded start1 AFTER start2 has already reset this.stopping = false
    releaseFirstPort(18124)

    await expect(start1).rejects.toThrow()
    const info2 = await start2
    expect(spawnCount).toBe(1)
    expect(info2.mode).toBe('spawned')
    expect(manager.getInfo().mode).toBe('spawned')
  })

  it('cancels a queued start() if a second stop() arrives while an earlier stop() is still in flight', async () => {
    const root = makeTempDir('gbf-em-stop-during-stop-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let spawnCount = 0
    let releaseChild1Exit!: () => void
    let child1Ready = false

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) =>
          spawnCount === 1 && child1Ready && port === 8125
            ? { engine: 'go', listen_port: 8124, control_port: 8125 }
            : null,
        spawnFn: (() => {
          spawnCount += 1
          const child = new FakeChildProcess()
          if (spawnCount === 1) {
            child1Ready = true
            child.stdin = {
              end: () => {
                releaseChild1Exit = () => {
                  child.exitCode = 0
                  child.emit('exit', 0, null)
                }
              },
            }
          }
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    await manager.start()
    expect(spawnCount).toBe(1)

    // stop() #1 begins tearing down child1
    const stop1 = manager.stop()
    await vi.waitFor(() => {
      expect(typeof releaseChild1Exit).toBe('function')
    })

    // start() #2 queues behind stop1
    const queuedStart = manager.start()
    // shutdown() calls stop() #2 while stop1 is still in flight -> must cancel queuedStart
    const stop2 = manager.stop()

    releaseChild1Exit()
    await Promise.all([stop1, stop2])
    await expect(queuedStart).rejects.toThrow(/Engine stopped during startup/)
    expect(spawnCount).toBe(1)
  })

  it('does not let a superseded start() sabotage a queued start() right after stop() finishes', async () => {
    const root = makeTempDir('gbf-em-stale-probe-no-sabotage-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')

    let spawnCount = 0
    let releaseStaleProbe!: () => void
    let releaseChild1Exit!: () => void
    let child2Ready = false

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        attachPortCheckFn: async () => false,
        probeFn: async (port) => {
          if (spawnCount === 1) {
            return new Promise((resolve) => {
              releaseStaleProbe = () => resolve(null)
            })
          }
          if (spawnCount === 2 && child2Ready && port === 8125) {
            return { engine: 'go', listen_port: 8124, control_port: 8125 }
          }
          return null
        },
        spawnFn: (() => {
          spawnCount += 1
          const child = new FakeChildProcess()
          if (spawnCount === 1) {
            child.stdin = {
              end: () => {
                releaseChild1Exit = () => {
                  child.exitCode = 0
                  child.emit('exit', 0, null)
                }
              },
            }
          } else {
            child2Ready = true
          }
          return child as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const start1 = manager.start()
    await vi.waitFor(() => {
      expect(typeof releaseStaleProbe).toBe('function')
    })

    const stop1 = manager.stop()
    await vi.waitFor(() => {
      expect(typeof releaseChild1Exit).toBe('function')
    })

    const start2 = manager.start()
    // Release stale probe AND child1 exit in the same turn so start1 resumes while
    // this.stopping is still true before start2 flips it to false.
    releaseChild1Exit()
    releaseStaleProbe()

    await stop1
    await expect(start1).rejects.toThrow()
    const info2 = await start2
    expect(spawnCount).toBe(2)
    expect(info2.mode).toBe('spawned')
    expect(manager.getInfo().mode).toBe('spawned')
  })
})

describe('EngineManager cache directory safety guard & diagnostics', () => {
  it('falls back to default-userdata when non-persisted discovery points inside Windows NSIS install dir', async () => {
    const root = makeTempDir('gbf-em-discovery-guard-')
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const binPath = path.join(installDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub')
    fs.writeFileSync(path.join(installDir, 'Uninstall GBF Accelerator Browser.exe'), 'uninst')

    // Simulate a sibling config.json inside resources/engine/ pointing to an active cache inside installDir
    fs.mkdirSync(path.join(path.dirname(binPath), 'cache', 'assets'), { recursive: true })
    fs.writeFileSync(
      path.join(path.dirname(binPath), 'config.json'),
      JSON.stringify({ cache_dir: './cache' }),
      'utf8',
    )

    const events: DiagnosticsEntryInput[] = []
    const sink: DiagnosticsSink = Object.assign(
      (entry: DiagnosticsEntryInput) => events.push(entry),
      { isEnabled: () => true },
    )

    let ready = false
    const manager = new EngineManager({
      userDataDir,
      resourcesPath: path.join(installDir, 'resources'),
      runtimeEnv: {
        isPackaged: true,
        platform: 'win32',
        execPath: path.join(installDir, 'GBF Accelerator Browser.exe'),
        fsReaddirSync: (dir) =>
          fs.readdirSync(process.platform === 'win32' ? dir : dir.replace(/\\/g, '/')),
      },
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) =>
          port === 8125 && ready ? { engine: 'go', listen_port: 8124, control_port: 8125 } : null,
        spawnFn: (() => {
          ready = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(info.detectedCacheDir).toBe(path.join(userDataDir, 'cache', 'gbf', 'https'))
    expect(info.cacheSource).toBe('default-userdata')

    const fallbackEvt = events.find((e) => e.event === 'cache-dir-discovery-fallback')
    expect(fallbackEvt).toBeDefined()
    expect(fallbackEvt?.data).toMatchObject({ riskKind: 'inside-nsis-install-dir' })
  })

  it('preserves existing persisted risky cache_dir without blocking boot and logs a redacted diagnostics event', async () => {
    const root = makeTempDir('gbf-em-persisted-risk-')
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const riskyPersistedDir = path.join(installDir, 'my-cache')
    const binPath = path.join(installDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(binPath, 'stub')
    fs.writeFileSync(path.join(installDir, 'Uninstall GBF Accelerator Browser.exe'), 'uninst')
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: riskyPersistedDir }),
      'utf8',
    )

    const events: DiagnosticsEntryInput[] = []
    const sink: DiagnosticsSink = Object.assign(
      (entry: DiagnosticsEntryInput) => events.push(entry),
      { isEnabled: () => true },
    )

    let ready = false
    const manager = new EngineManager({
      userDataDir,
      resourcesPath: path.join(installDir, 'resources'),
      runtimeEnv: {
        isPackaged: true,
        platform: 'win32',
        execPath: path.join(installDir, 'GBF Accelerator Browser.exe'),
        fsReaddirSync: (dir) =>
          fs.readdirSync(process.platform === 'win32' ? dir : dir.replace(/\\/g, '/')),
      },
      diagnosticsSink: sink,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) =>
          port === 8125 && ready ? { engine: 'go', listen_port: 8124, control_port: 8125 } : null,
        spawnFn: (() => {
          ready = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(info.detectedCacheDir).toBe(riskyPersistedDir)

    const riskEvt = events.find((e) => e.event === 'cache-dir-install-risk')
    expect(riskEvt?.data).toEqual({
      mode: 'spawned',
      riskKind: 'inside-nsis-install-dir',
      persistedConfig: true,
    })
    expect(JSON.stringify(riskEvt)).not.toContain(riskyPersistedDir)
  })
})

describe('EngineManager initial upstream proxy seeding', () => {
  it('seeds pre-resolved upstream proxy into engine/config.json before spawning and notifies onApplied only after boot', async () => {
    const root = makeTempDir('gbf-em-initial-upstream-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(binPath, 'stub')
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ upstream_proxy: 'auto', direct_mode: true }),
      'utf8',
    )

    let ready = false
    const onApplied = vi.fn()
    let configAtSpawn: Record<string, unknown> | null = null

    const manager = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) =>
          port === 8125 && ready ? { engine: 'go', listen_port: 8124, control_port: 8125 } : null,
        resolveInitialUpstreamFn: async () => ({
          directMode: false,
          upstreamProxy: 'http://127.0.0.1:7897',
          isSelfLoopForPorts: (ports) => ports.includes(7897),
          onApplied,
        }),
        spawnFn: (() => {
          configAtSpawn = JSON.parse(
            fs.readFileSync(path.join(userDataDir, 'engine', 'config.json'), 'utf8'),
          ) as Record<string, unknown>
          expect(onApplied).not.toHaveBeenCalled()
          ready = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })

    const info = await manager.start()
    expect(info.mode).toBe('spawned')
    expect(configAtSpawn).toMatchObject({
      direct_mode: false,
      upstream_proxy: 'http://127.0.0.1:7897',
    })
    expect(onApplied).toHaveBeenCalledWith({ proxyPort: 8124, controlPort: 8125 })
  })

  it('skips self-loop or timed-out initial upstream seeds without stalling spawn', async () => {
    const root = makeTempDir('gbf-em-initial-upstream-guard-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', TEST_ENGINE_BIN_NAME)
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(binPath, 'stub')
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ upstream_proxy: 'http://127.0.0.1:9999', direct_mode: false }),
      'utf8',
    )

    // 1) Self-loop seed against dynamically allocated port is ignored
    let ready1 = false
    const onAppliedSelfLoop = vi.fn()
    const mgrSelfLoop = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => (preferred === 8124 ? 17897 : 18125),
        probeFn: async (port) =>
          port === 18125 && ready1
            ? { engine: 'go', listen_port: 17897, control_port: 18125 }
            : null,
        resolveInitialUpstreamFn: async () => ({
          directMode: false,
          upstreamProxy: 'http://127.0.0.1:17897',
          isSelfLoopForPorts: (ports) => ports.includes(17897),
          onApplied: onAppliedSelfLoop,
        }),
        spawnFn: (() => {
          ready1 = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })
    await mgrSelfLoop.start()
    expect(onAppliedSelfLoop).not.toHaveBeenCalled()
    const cfgAfterSelfLoop = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'engine', 'config.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(cfgAfterSelfLoop.upstream_proxy).toBe('http://127.0.0.1:9999')

    // 2) Slow proxy resolution times out cleanly and preserves persisted config
    let ready2 = false
    const onAppliedTimeout = vi.fn()
    const mgrTimeout = new EngineManager({
      userDataDir,
      appRootDir,
      deps: {
        allocateFreePortFn: async (preferred) => preferred,
        probeFn: async (port) =>
          port === 8125 && ready2 ? { engine: 'go', listen_port: 8124, control_port: 8125 } : null,
        initialUpstreamTimeoutMs: 25,
        resolveInitialUpstreamFn: () =>
          new Promise((resolve) => {
            const t = setTimeout(
              () =>
                resolve({
                  directMode: false,
                  upstreamProxy: 'http://127.0.0.1:7897',
                  onApplied: onAppliedTimeout,
                }),
              200,
            )
            t.unref?.()
          }),
        spawnFn: (() => {
          ready2 = true
          return new FakeChildProcess() as unknown as ChildProcess
        }) as unknown as typeof import('node:child_process').spawn,
      },
    })
    const info2 = await mgrTimeout.start()
    expect(info2.mode).toBe('spawned')
    expect(onAppliedTimeout).not.toHaveBeenCalled()
    const cfgAfterTimeout = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'engine', 'config.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(cfgAfterTimeout.upstream_proxy).toBe('http://127.0.0.1:9999')
  })
})
