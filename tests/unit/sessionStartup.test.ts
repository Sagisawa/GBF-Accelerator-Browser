import { describe, expect, it, vi } from 'vitest'
import { configureGameSession } from '@main/sessionStartup'
import type { EngineInfo } from '@shared/types'
import type { LocalCaBundle } from '@main/certVerifier'

function engineInfo(mode: EngineInfo['mode']): EngineInfo {
  return {
    mode,
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: null,
    baseDir: 'engine',
    detectedCacheDir: 'https',
    cacheSource: 'test',
    caFingerprint256: null,
    error: null,
  }
}

const caBundle = { sha256: 'AA:BB', certPem: 'PEM' } as unknown as LocalCaBundle

describe('configureGameSession', () => {
  it('always configures the baseline even when the engine is unavailable', async () => {
    const calls: string[] = []
    const sessionCtrl = {
      configureBaseline: vi.fn(async () => {
        calls.push('baseline')
      }),
      configure: vi.fn(async () => {
        calls.push('configure')
        return null
      }),
      resetToSystemProxy: vi.fn(async () => {
        calls.push('reset')
      }),
    }
    const engineManager = {
      getInfo: vi.fn(() => engineInfo('unavailable')),
      getOrLoadPinnedCa: vi.fn(async () => caBundle),
      setCaFingerprint: vi.fn(),
    }

    const result = await configureGameSession({
      sessionCtrl,
      engineManager,
      navigate: () => calls.push('navigate'),
    })

    // This is the regression guard: no engine must never skip the cookie sanitizer,
    // and navigation must still happen afterwards.
    expect(calls).toEqual(['baseline', 'navigate'])
    expect(result.configured).toBe(false)
  })

  it('configures the baseline before touching proxy or CA when the engine is available', async () => {
    const calls: string[] = []
    const sessionCtrl = {
      configureBaseline: vi.fn(async () => {
        calls.push('baseline')
      }),
      configure: vi.fn(async (_proxyPort: number, _controlPort: number, loadCa: () => Promise<LocalCaBundle>) => {
        calls.push('configure')
        const bundle = await loadCa()
        return bundle.sha256
      }),
      resetToSystemProxy: vi.fn(async () => {
        calls.push('reset')
      }),
    }
    const engineManager = {
      getInfo: vi.fn(() => engineInfo('spawned')),
      getOrLoadPinnedCa: vi.fn(async () => {
        calls.push('load-ca')
        return caBundle
      }),
      setCaFingerprint: vi.fn(),
    }

    const result = await configureGameSession({
      sessionCtrl,
      engineManager,
      navigate: () => calls.push('navigate'),
    })

    expect(calls).toEqual(['baseline', 'configure', 'load-ca', 'navigate'])
    expect(result.configured).toBe(true)
    expect(engineManager.setCaFingerprint).toHaveBeenCalledWith('AA:BB')
  })

  it('falls back to the system proxy and reports the failure when configuration throws', async () => {
    const calls: string[] = []
    const onError = vi.fn()
    const onDiagnostics = vi.fn()
    const sessionCtrl = {
      configureBaseline: vi.fn(async () => {
        calls.push('baseline')
      }),
      configure: vi.fn(async () => {
        throw new Error('ca unavailable')
      }),
      resetToSystemProxy: vi.fn(async () => {
        calls.push('reset')
      }),
    }
    const engineManager = {
      getInfo: vi.fn(() => engineInfo('spawned')),
      getOrLoadPinnedCa: vi.fn(async () => caBundle),
      setCaFingerprint: vi.fn(),
    }

    const result = await configureGameSession({
      sessionCtrl,
      engineManager,
      onError,
      onDiagnostics,
      navigate: () => calls.push('navigate'),
    })

    expect(calls).toEqual(['baseline', 'reset', 'navigate'])
    expect(result.configured).toBe(false)
    expect(sessionCtrl.resetToSystemProxy).toHaveBeenCalledWith('session-configure-failed')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onDiagnostics).toHaveBeenCalledWith('session-configure-failed', { engineMode: 'spawned' })
    expect(engineManager.setCaFingerprint).not.toHaveBeenCalled()
  })

  it('defers baseline preconnect when engine proxy will be configured, and preconnects fallback on failure', async () => {
    const baselineCalls: Array<{ deferPreconnect?: boolean } | undefined> = []
    const preconnectGree = vi.fn()
    const sessionCtrl = {
      configureBaseline: vi.fn(async (opts?: { deferPreconnect?: boolean }) => {
        baselineCalls.push(opts)
      }),
      configure: vi.fn(async () => caBundle.sha256),
      resetToSystemProxy: vi.fn(async () => {}),
      preconnectGreeAuthOrigins: preconnectGree,
    }

    await configureGameSession({
      sessionCtrl,
      engineManager: {
        getInfo: () => engineInfo('unavailable'),
        getOrLoadPinnedCa: vi.fn(async () => caBundle),
        setCaFingerprint: vi.fn(),
      },
    })
    expect(baselineCalls[0]).toBeUndefined()

    await configureGameSession({
      sessionCtrl,
      engineManager: {
        getInfo: () => engineInfo('spawned'),
        getOrLoadPinnedCa: vi.fn(async () => caBundle),
        setCaFingerprint: vi.fn(),
      },
    })
    expect(baselineCalls[1]).toEqual({ deferPreconnect: true })
    expect(preconnectGree).not.toHaveBeenCalled()

    sessionCtrl.configure.mockRejectedValueOnce(new Error('ca down'))
    await configureGameSession({
      sessionCtrl,
      engineManager: {
        getInfo: () => engineInfo('spawned'),
        getOrLoadPinnedCa: vi.fn(async () => caBundle),
        setCaFingerprint: vi.fn(),
      },
    })
    expect(preconnectGree).toHaveBeenCalledTimes(1)
  })
})
