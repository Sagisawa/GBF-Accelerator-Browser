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
import type { CorruptJsonFileReport } from '../../src/main/atomicFile'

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
