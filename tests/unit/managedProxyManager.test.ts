import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  session: {
    defaultSession: {
      resolveProxy: vi.fn(async () => 'DIRECT'),
    },
  },
}))

import type { EngineInfo } from '@shared/types'
import { ManagedProxyManager, parseChromiumProxyResolution } from '../../src/main/managedProxyManager'
import {
  isStoragePathFrozen,
  unfreezeStoragePath,
  type CorruptJsonFileReport,
} from '../../src/main/atomicFile'

const tempDirs: string[] = []

function makeTempDir(prefix = 'managed-proxy-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeEngineInfo(mode: EngineInfo['mode'] = 'spawned'): EngineInfo {
  return {
    mode,
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: mode === 'spawned' ? 'C:\\stub\\Chrome.exe' : null,
    baseDir: 'C:\\stub\\engine',
    detectedCacheDir: 'C:\\stub\\cache',
    cacheSource: 'test',
    caFingerprint256: null,
    error: null,
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('parseChromiumProxyResolution', () => {
  it('parses HTTP, HTTPS, SOCKS5, and SOCKS directives', () => {
    expect(parseChromiumProxyResolution('PROXY 127.0.0.1:10809; DIRECT')).toMatchObject({
      found: true,
      proxyUrl: 'http://127.0.0.1:10809',
    })
    expect(parseChromiumProxyResolution('HTTPS proxy.local:8443')).toMatchObject({
      found: true,
      proxyUrl: 'https://proxy.local:8443',
    })
    expect(parseChromiumProxyResolution('SOCKS5 127.0.0.1:10808; DIRECT')).toMatchObject({
      found: true,
      proxyUrl: 'socks5://127.0.0.1:10808',
    })
    expect(parseChromiumProxyResolution('SOCKS [::1]:7890')).toMatchObject({
      found: true,
      proxyUrl: 'socks5://[::1]:7890',
    })
  })

  it('filters out self-loop directives matching engine proxyPort or controlPort', () => {
    expect(parseChromiumProxyResolution('PROXY 127.0.0.1:8124; DIRECT', [8124, 8125])).toMatchObject({
      found: false,
      proxyUrl: null,
      skippedSelfLoop: true,
    })

    expect(
      parseChromiumProxyResolution('PROXY localhost:8124; PROXY 127.0.0.1:7897', [8124, 8125]),
    ).toMatchObject({
      found: true,
      proxyUrl: 'http://127.0.0.1:7897',
      skippedSelfLoop: true,
    })
  })

  it('notes unsupported socks4 and falls back to subsequent valid proxy if present', () => {
    expect(parseChromiumProxyResolution('SOCKS4 127.0.0.1:1080')).toMatchObject({
      found: false,
      proxyUrl: null,
      unsupportedScheme: 'socks4',
    })
    expect(parseChromiumProxyResolution('SOCKS4 127.0.0.1:1080; PROXY 127.0.0.1:8080')).toMatchObject({
      found: true,
      proxyUrl: 'http://127.0.0.1:8080',
      unsupportedScheme: 'socks4',
    })
  })
})

describe('ManagedProxyManager', () => {
  it('defaults to followSystemProxy=true for new users and preserves explicit custom/direct configs for existing users', () => {
    const freshDir = makeTempDir()
    const freshMgr = new ManagedProxyManager({
      userDataDir: freshDir,
      getEngineInfo: () => makeEngineInfo('spawned'),
    })
    expect(freshMgr.getState().followSystemProxy).toBe(true)

    const existingAutoDir = makeTempDir()
    fs.mkdirSync(path.join(existingAutoDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(existingAutoDir, 'engine', 'config.json'),
      JSON.stringify({ upstream_proxy: 'auto', direct_mode: false }),
    )
    const existingAutoMgr = new ManagedProxyManager({
      userDataDir: existingAutoDir,
      getEngineInfo: () => makeEngineInfo('spawned'),
    })
    expect(existingAutoMgr.getState().followSystemProxy).toBe(true)

    const existingCustomDir = makeTempDir()
    fs.mkdirSync(path.join(existingCustomDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(existingCustomDir, 'engine', 'config.json'),
      JSON.stringify({ upstream_proxy: 'socks5://127.0.0.1:9999', direct_mode: false }),
    )
    const existingCustomMgr = new ManagedProxyManager({
      userDataDir: existingCustomDir,
      getEngineInfo: () => makeEngineInfo('spawned'),
    })
    expect(existingCustomMgr.getState().followSystemProxy).toBe(false)

    const existingDirectDir = makeTempDir()
    fs.mkdirSync(path.join(existingDirectDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(existingDirectDir, 'engine', 'config.json'),
      JSON.stringify({ upstream_proxy: '', direct_mode: true }),
    )
    const existingDirectMgr = new ManagedProxyManager({
      userDataDir: existingDirectDir,
      getEngineInfo: () => makeEngineInfo('spawned'),
    })
    expect(existingDirectMgr.getState().followSystemProxy).toBe(false)
  })

  it('stays unsupported and is a no-op in attached mode', async () => {
    const dir = makeTempDir()
    const fetchMock = vi.fn()
    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('attached'),
      resolveProxyFn: vi.fn(async () => 'PROXY 127.0.0.1:12345'),
      fetchFn: fetchMock as unknown as typeof fetch,
    })

    expect(mgr.getState().supported).toBe(false)
    expect(mgr.getState().followSystemProxy).toBe(false)

    const res = await mgr.syncIfNeeded({ force: true })
    expect(res.changed).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('applies resolved OS system proxy in spawned mode', async () => {
    const dir = makeTempDir()
    let goCfg = { upstream_proxy: 'auto', direct_mode: false }
    const appliedPatches: Array<Record<string, unknown>> = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/config')) {
        return new Response(JSON.stringify({ ok: true, config: goCfg }), { status: 200 })
      }
      if (url.endsWith('/api/config/apply')) {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        appliedPatches.push(patch)
        goCfg = {
          upstream_proxy: String(patch.upstream_proxy ?? ''),
          direct_mode: Boolean(patch.direct_mode),
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })

    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: async () => 'PROXY 127.0.0.1:23456; DIRECT',
      fetchFn: fetchMock as unknown as typeof fetch,
    })

    const res = await mgr.syncIfNeeded({ force: true })
    expect(res.changed).toBe(true)
    expect(res.state).toMatchObject({
      supported: true,
      followSystemProxy: true,
      resolvedProxyUrl: 'http://127.0.0.1:23456',
      appliedMode: 'system',
      appliedUpstreamProxy: 'http://127.0.0.1:23456',
      appliedDirectMode: false,
    })
    expect(appliedPatches).toEqual([{ direct_mode: false, upstream_proxy: 'http://127.0.0.1:23456' }])

    // Second forced sync with identical config should not re-apply
    const res2 = await mgr.syncIfNeeded({ force: true })
    expect(res2.changed).toBe(false)
    expect(appliedPatches).toHaveLength(1)
  })

  it('falls back to auto port detection when OS proxy is DIRECT, and to direct_mode when no local port is open', async () => {
    const dir = makeTempDir()
    let goCfg = { upstream_proxy: 'auto', direct_mode: false }
    let detectResult = { ok: true, found: true, primary: 'http://127.0.0.1:7897' }
    const appliedPatches: Array<Record<string, unknown>> = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/upstream/detect')) {
        return new Response(JSON.stringify(detectResult), { status: 200 })
      }
      if (url.endsWith('/api/config')) {
        return new Response(JSON.stringify({ ok: true, config: goCfg }), { status: 200 })
      }
      if (url.endsWith('/api/config/apply')) {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        appliedPatches.push(patch)
        goCfg = {
          upstream_proxy: String(patch.upstream_proxy ?? ''),
          direct_mode: Boolean(patch.direct_mode),
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })

    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: async () => 'DIRECT',
      fetchFn: fetchMock as unknown as typeof fetch,
    })

    // 1) Common proxy port detected -> stays on auto
    const r1 = await mgr.syncIfNeeded({ force: true })
    expect(r1.changed).toBe(false)
    expect(r1.state).toMatchObject({
      appliedMode: 'auto',
      appliedUpstreamProxy: 'http://127.0.0.1:7897',
      appliedDirectMode: false,
    })

    // 2) No system proxy and no common port open (e.g. TUN mode) -> switches to direct_mode: true
    detectResult = { ok: true, found: false, primary: '' }
    const r2 = await mgr.syncIfNeeded({ force: true })
    expect(r2.changed).toBe(true)
    expect(r2.state).toMatchObject({
      appliedMode: 'direct',
      appliedUpstreamProxy: '',
      appliedDirectMode: true,
    })
    expect(appliedPatches).toEqual([{ direct_mode: true, upstream_proxy: '' }])
  })
})

describe('ManagedProxyManager storage recovery', () => {
  it('quarantines a corrupt managed-proxy.json and falls back to the detected default', () => {
    const dir = makeTempDir()
    const stateDir = path.join(dir, 'engine')
    fs.mkdirSync(stateDir, { recursive: true })
    const statePath = path.join(stateDir, 'managed-proxy.json')
    const corrupt = '{"followSystemProxy": tru'
    fs.writeFileSync(statePath, corrupt, 'utf8')

    const reports: CorruptJsonFileReport[] = []
    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo(),
      onCorruptStorage: (report) => reports.push(report),
    })

    expect(reports).toHaveLength(1)
    expect(reports[0].reason).toBe('invalid-json')
    expect(reports[0].quarantinedPath).toBeTruthy()
    expect(fs.readFileSync(reports[0].quarantinedPath!, 'utf8')).toBe(corrupt)
    expect(mgr.getState().followSystemProxy).toBe(true)

    const rewritten = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
      followSystemProxy: boolean
    }
    expect(rewritten.followSystemProxy).toBe(true)
  })

  it('quarantines a null JSON managed-proxy.json without crashing startup', () => {
    const dir = makeTempDir()
    const stateDir = path.join(dir, 'engine')
    fs.mkdirSync(stateDir, { recursive: true })
    const statePath = path.join(stateDir, 'managed-proxy.json')
    fs.writeFileSync(statePath, 'null', 'utf8')

    const reports: CorruptJsonFileReport[] = []
    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo(),
      onCorruptStorage: (report) => reports.push(report),
    })

    expect(reports).toHaveLength(1)
    expect(reports[0].reason).toBe('invalid-shape')
    expect(mgr.getState().followSystemProxy).toBe(true)
  })

  function createFrozenManagedProxy(): {
    mgr: ManagedProxyManager
    stateDir: string
    statePath: string
    corrupt: string
    reports: CorruptJsonFileReport[]
  } {
    const dir = makeTempDir()
    const stateDir = path.join(dir, 'engine')
    fs.mkdirSync(stateDir, { recursive: true })
    const statePath = path.join(stateDir, 'managed-proxy.json')
    const corrupt = '{"followSystemProxy": tru'
    fs.writeFileSync(statePath, corrupt, 'utf8')

    const reports: CorruptJsonFileReport[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/config')) {
        return new Response(
          JSON.stringify({ ok: true, config: { upstream_proxy: '', direct_mode: true } }),
          { status: 200 },
        )
      }
      if (url.endsWith('/api/upstream/detect')) {
        return new Response(JSON.stringify({ ok: true, found: false, primary: '' }), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })

    // Fail only the quarantine rename so a buggy forced write immediately afterwards would overwrite it.
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
    })

    let mgr: ManagedProxyManager
    try {
      mgr = new ManagedProxyManager({
        userDataDir: dir,
        getEngineInfo: () => makeEngineInfo('spawned'),
        resolveProxyFn: async () => 'DIRECT',
        fetchFn: fetchMock as unknown as typeof fetch,
        onCorruptStorage: (report) => reports.push(report),
      })
    } finally {
      renameSpy.mockRestore()
    }

    return { mgr, stateDir, statePath, corrupt, reports }
  }

  it('leaves a corrupt managed-proxy.json untouched and frozen when quarantine rename fails', async () => {
    const { mgr, stateDir, statePath, corrupt, reports } = createFrozenManagedProxy()
    try {
      expect(reports).toHaveLength(1)
      expect(reports[0].reason).toBe('invalid-json')
      expect(reports[0].quarantinedPath).toBeNull()
      expect(isStoragePathFrozen(statePath)).toBe(true)
      expect(fs.readFileSync(statePath, 'utf8')).toBe(corrupt)
      expect(fs.readdirSync(stateDir)).toEqual(['managed-proxy.json'])
      expect(mgr.getState().followSystemProxy).toBe(true)

      // Ordinary toggles must not bypass the session freeze.
      await mgr.setFollowSystemProxy(false)
      expect(mgr.getState().followSystemProxy).toBe(false)
      expect(isStoragePathFrozen(statePath)).toBe(true)
      expect(fs.readFileSync(statePath, 'utf8')).toBe(corrupt)
      expect(fs.readdirSync(stateDir)).toEqual(['managed-proxy.json'])

      // Explicit import recovery overwrites and unfreezes the path.
      await mgr.importFollowSystemProxy(false)
      expect(isStoragePathFrozen(statePath)).toBe(false)
      expect(JSON.parse(fs.readFileSync(statePath, 'utf8'))).toEqual({ followSystemProxy: false })

      // Subsequent ordinary toggles persist normally again.
      await mgr.setFollowSystemProxy(true)
      expect(JSON.parse(fs.readFileSync(statePath, 'utf8'))).toEqual({ followSystemProxy: true })
    } finally {
      unfreezeStoragePath(statePath)
    }
  })

  it('recovers a frozen managed-proxy.json via resetFollowSystemProxy()', async () => {
    const { mgr, statePath, corrupt } = createFrozenManagedProxy()
    try {
      expect(isStoragePathFrozen(statePath)).toBe(true)
      await mgr.setFollowSystemProxy(false)
      expect(mgr.getState().followSystemProxy).toBe(false)
      expect(isStoragePathFrozen(statePath)).toBe(true)
      expect(fs.readFileSync(statePath, 'utf8')).toBe(corrupt)

      await mgr.resetFollowSystemProxy()
      expect(mgr.getState().followSystemProxy).toBe(true)
      expect(isStoragePathFrozen(statePath)).toBe(false)
      expect(JSON.parse(fs.readFileSync(statePath, 'utf8'))).toEqual({ followSystemProxy: true })
    } finally {
      unfreezeStoragePath(statePath)
    }
  })
})

describe('ManagedProxyManager sync generations', () => {
  it('ignores a stale in-flight sync after the follow setting is toggled off', async () => {
    const dir = makeTempDir()
    let releaseResolve!: (value: string) => void
    const resolveProxyFn = () =>
      new Promise<string>((resolve) => {
        releaseResolve = resolve
      })
    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn,
      fetchFn: (async (url: string | URL) => {
        const target = String(url)
        if (target.endsWith('/api/config')) {
          return new Response(JSON.stringify({ direct_mode: true, upstream_proxy: '' }), {
            status: 200,
          })
        }
        return new Response('{}', { status: 404 })
      }) as typeof fetch,
    })

    const stale = mgr.syncIfNeeded({ force: true })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const toggled = await mgr.setFollowSystemProxy(false)
    expect(toggled.state.followSystemProxy).toBe(false)

    releaseResolve('PROXY 127.0.0.1:7890')
    const staleResult = await stale
    expect(staleResult.state.followSystemProxy).toBe(false)
    expect(staleResult.state.resolvedProxyUrl).toBeNull()
    expect(mgr.getState().followSystemProxy).toBe(false)
  })
})

describe('ManagedProxyManager startup seeding & focus throttling', () => {
  it('pre-resolves OS system proxy for spawn when followSystemProxy is enabled and consumes the seed once on startup sync', async () => {
    const dir = makeTempDir()
    let now = 10_000
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/config')) {
        return new Response(
          JSON.stringify({ ok: true, config: { upstream_proxy: 'http://127.0.0.1:7897', direct_mode: false } }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected fetch ${url}`)
    })
    const resolveProxyFn = vi.fn(async () => 'PROXY 127.0.0.1:7897; DIRECT')

    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn,
      fetchFn: fetchMock as unknown as typeof fetch,
      nowFn: () => now,
    })

    const seed = await mgr.resolveInitialUpstreamForSpawn([8124, 8125])
    expect(seed).not.toBeNull()
    expect(seed).toMatchObject({
      directMode: false,
      upstreamProxy: 'http://127.0.0.1:7897',
    })
    expect(seed!.isSelfLoopForPorts?.([8124, 8125])).toBe(false)
    expect(seed!.isSelfLoopForPorts?.([7897, 8125])).toBe(true)

    seed!.onApplied?.({ proxyPort: 8124, controlPort: 8125 })

    // Initial startup sync accepts the fresh spawn seed with zero HTTP or extra resolveProxy calls
    now += 200
    const startupRes = await mgr.syncIfNeeded({ force: true, acceptSeededStartup: true })
    expect(startupRes.changed).toBe(false)
    expect(startupRes.state).toMatchObject({
      appliedMode: 'system',
      appliedUpstreamProxy: 'http://127.0.0.1:7897',
      appliedDirectMode: false,
      resolvedProxyUrl: 'http://127.0.0.1:7897',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(resolveProxyFn).toHaveBeenCalledTimes(1)

    // Subsequent manual force refresh must NOT reuse the consumed seed and queries /api/config
    now += 500
    await mgr.syncIfNeeded({ force: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(resolveProxyFn).toHaveBeenCalledTimes(2)
  })

  it('returns null from resolveInitialUpstreamForSpawn when followSystemProxy is false or OS proxy is DIRECT', async () => {
    const customDir = makeTempDir()
    fs.mkdirSync(path.join(customDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(customDir, 'engine', 'config.json'),
      JSON.stringify({ upstream_proxy: 'http://127.0.0.1:9999', direct_mode: false }),
    )
    const resolveMock = vi.fn(async () => 'PROXY 127.0.0.1:7897')
    const customMgr = new ManagedProxyManager({
      userDataDir: customDir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: resolveMock,
    })
    expect(await customMgr.resolveInitialUpstreamForSpawn()).toBeNull()
    expect(resolveMock).not.toHaveBeenCalled()

    const directDir = makeTempDir()
    const directMgr = new ManagedProxyManager({
      userDataDir: directDir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: async () => 'DIRECT',
    })
    expect(await directMgr.resolveInitialUpstreamForSpawn()).toBeNull()
  })

  it('skips /api/config on non-forced focus checks when OS system proxy is unchanged, and still reacts to proxy changes', async () => {
    const dir = makeTempDir()
    let now = 10_000
    let currentRule = 'PROXY 127.0.0.1:7897; DIRECT'
    let goCfg = { upstream_proxy: 'auto', direct_mode: false }
    const fetchedPaths: string[] = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      fetchedPaths.push(new URL(url).pathname)
      if (url.endsWith('/api/config')) {
        return new Response(JSON.stringify({ ok: true, config: goCfg }), { status: 200 })
      }
      if (url.endsWith('/api/config/apply')) {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        goCfg = {
          upstream_proxy: String(patch.upstream_proxy ?? ''),
          direct_mode: Boolean(patch.direct_mode),
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })

    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: async () => currentRule,
      fetchFn: fetchMock as unknown as typeof fetch,
      nowFn: () => now,
      cooldownMs: 3000,
    })

    await mgr.syncIfNeeded({ force: true })
    expect(fetchedPaths).toEqual(['/api/config', '/api/config/apply'])
    fetchedPaths.length = 0

    // Non-forced focus check after cooldown with unchanged system proxy makes zero HTTP calls
    now += 5000
    const steady = await mgr.syncIfNeeded()
    expect(steady.changed).toBe(false)
    expect(fetchedPaths).toEqual([])

    // Changing OS system proxy triggers immediate apply on next focus check after cooldown
    currentRule = 'PROXY 127.0.0.1:10809; DIRECT'
    now += 5000
    const switched = await mgr.syncIfNeeded()
    expect(switched.changed).toBe(true)
    expect(switched.state.appliedUpstreamProxy).toBe('http://127.0.0.1:10809')
    expect(fetchedPaths).toEqual(['/api/config', '/api/config/apply'])
  })

  it('throttles /api/upstream/detect during steady DIRECT focus checks while probing immediately on system->DIRECT transitions and forced refreshes', async () => {
    const dir = makeTempDir()
    let now = 10_000
    let currentRule = 'PROXY 127.0.0.1:7897; DIRECT'
    let goCfg = { upstream_proxy: 'http://127.0.0.1:7897', direct_mode: false }
    let detectCalls = 0
    let configCalls = 0

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/upstream/detect')) {
        detectCalls += 1
        return new Response(JSON.stringify({ ok: true, found: false, primary: '' }), { status: 200 })
      }
      if (url.endsWith('/api/config')) {
        configCalls += 1
        return new Response(JSON.stringify({ ok: true, config: goCfg }), { status: 200 })
      }
      if (url.endsWith('/api/config/apply')) {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        goCfg = {
          upstream_proxy: String(patch.upstream_proxy ?? ''),
          direct_mode: Boolean(patch.direct_mode),
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })

    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: async () => currentRule,
      fetchFn: fetchMock as unknown as typeof fetch,
      nowFn: () => now,
      cooldownMs: 3000,
      detectCooldownMs: 60_000,
    })

    // Start in system proxy mode
    await mgr.syncIfNeeded({ force: true })
    expect(mgr.getState().appliedMode).toBe('system')
    expect(detectCalls).toBe(0)

    // Transition system -> DIRECT must probe /api/upstream/detect immediately after focus cooldown
    currentRule = 'DIRECT'
    now += 4000
    const switchedToDirect = await mgr.syncIfNeeded()
    expect(switchedToDirect.changed).toBe(true)
    expect(switchedToDirect.state.appliedMode).toBe('direct')
    expect(detectCalls).toBe(1)

    // Repeated Alt-Tab focus checks within 60s detectCooldownMs skip both /api/upstream/detect and /api/config
    const prevConfigCalls = configCalls
    now += 10_000
    await mgr.syncIfNeeded()
    now += 20_000
    await mgr.syncIfNeeded()
    expect(detectCalls).toBe(1)
    expect(configCalls).toBe(prevConfigCalls)

    // After 60s detectCooldownMs elapses, periodic detect runs again; unchanged direct still skips /api/config
    now += 35_000
    await mgr.syncIfNeeded()
    expect(detectCalls).toBe(2)
    expect(configCalls).toBe(prevConfigCalls)

    // Forced manual refresh always bypasses detectCooldownMs and reconciles /api/config
    now += 1000
    await mgr.syncIfNeeded({ force: true })
    expect(detectCalls).toBe(3)
    expect(configCalls).toBe(prevConfigCalls + 1)
  })

  it('preserves pending spawn seed across cooldown-skipped polls and reconciles after invalidateAppliedCache()', async () => {
    const dir = makeTempDir()
    let now = 20_000
    let goCfg = { upstream_proxy: 'http://127.0.0.1:7897', direct_mode: false }
    const fetchedPaths: string[] = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      fetchedPaths.push(new URL(url).pathname)
      if (url.endsWith('/api/config')) {
        return new Response(JSON.stringify({ ok: true, config: goCfg }), { status: 200 })
      }
      if (url.endsWith('/api/config/apply')) {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        goCfg = {
          upstream_proxy: String(patch.upstream_proxy ?? ''),
          direct_mode: Boolean(patch.direct_mode),
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })

    const mgr = new ManagedProxyManager({
      userDataDir: dir,
      getEngineInfo: () => makeEngineInfo('spawned'),
      resolveProxyFn: async () => 'PROXY 127.0.0.1:7897; DIRECT',
      fetchFn: fetchMock as unknown as typeof fetch,
      nowFn: () => now,
      cooldownMs: 3000,
    })

    // Seed once and establish lastCheckedAt
    const seed1 = await mgr.resolveInitialUpstreamForSpawn([8124, 8125])
    seed1!.onApplied?.({ proxyPort: 8124, controlPort: 8125 })
    await mgr.syncIfNeeded({ force: true, acceptSeededStartup: true })

    // Simulate a new spawn seed arriving while inside the 3s focus cooldown
    now += 500
    const seed2 = await mgr.resolveInitialUpstreamForSpawn([8124, 8125])
    seed2!.onApplied?.({ proxyPort: 8124, controlPort: 8125 })

    // Cooldown-skipped non-forced poll must NOT wipe seed2
    now += 500
    await mgr.syncIfNeeded()
    await mgr.syncIfNeeded({ force: true, acceptSeededStartup: true })
    expect(fetchedPaths).toEqual([])

    // Out-of-band Go proxy edit invalidates cached snapshot -> next focus check reconciles /api/config
    goCfg = { upstream_proxy: '', direct_mode: true }
    mgr.invalidateAppliedCache()
    now += 5000
    const reconciled = await mgr.syncIfNeeded()
    expect(reconciled.changed).toBe(true)
    expect(fetchedPaths).toEqual(['/api/config', '/api/config/apply'])
    expect(goCfg).toEqual({ upstream_proxy: 'http://127.0.0.1:7897', direct_mode: false })
  })
})
