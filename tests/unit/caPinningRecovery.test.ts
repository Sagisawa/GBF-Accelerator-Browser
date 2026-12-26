import { afterEach, describe, expect, it, vi } from 'vitest'
import { CaPinningRecoveryController } from '@main/caPinningRecovery'
import type { LocalCaBundle } from '@main/certVerifier'
import type { EngineInfo } from '@shared/types'

function makeEngineInfo(overrides: Partial<EngineInfo> = {}): EngineInfo {
  return {
    mode: 'spawned',
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: 'Chrome.exe',
    baseDir: 'D:\\userdata\\engine',
    detectedCacheDir: 'D:\\cache',
    cacheSource: 'config',
    caFingerprint256: null,
    error: null,
    ...overrides,
  }
}

function makeBundle(sha256: string): LocalCaBundle {
  return {
    caCert: { fingerprint256: sha256 } as never,
    sha256,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('CaPinningRecoveryController', () => {
  it('does not schedule any timer when CA is already pinned (zero happy-path overhead)', () => {
    vi.useFakeTimers()
    const info = makeEngineInfo({ caFingerprint256: 'aabbccdd00112233' })
    const getOrLoadPinnedCa = vi.fn()
    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa,
        setCaFingerprint: vi.fn(),
      },
      listRuntimes: () => [],
      retryDelaysMs: [100, 200, 300],
    })

    controller.scheduleAutoRepin('startup-configure-failed')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(10_000)
    expect(getOrLoadPinnedCa).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('retries with bounded backoff after startup failure, recovers on attempt 2, and stops', async () => {
    vi.useFakeTimers()
    let info = makeEngineInfo({ caFingerprint256: null })
    let calls = 0
    const handleEngineRecovered = vi.fn(async () => {})
    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa: vi.fn(async () => {
          calls += 1
          if (calls === 1) {
            throw new Error('ECONNREFUSED /ca.crt')
          }
          return makeBundle('1122334455667788')
        }),
        setCaFingerprint: vi.fn((sha) => {
          info = { ...info, caFingerprint256: sha }
        }),
      },
      listRuntimes: () => [{ handleEngineRecovered, refreshPinnedCa: vi.fn(async () => {}) }],
      retryDelaysMs: [100, 200, 300],
    })

    controller.scheduleAutoRepin('session-configure-failed')
    expect(vi.getTimerCount()).toBe(1)

    // Attempt 1 at 100ms fails -> schedules attempt 2 at +200ms
    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toBe(1)
    expect(handleEngineRecovered).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)

    // Attempt 2 at +200ms succeeds -> recovers runtime and cancels further timers
    await vi.advanceTimersByTimeAsync(200)
    expect(calls).toBe(2)
    expect(handleEngineRecovered).toHaveBeenCalledTimes(1)
    expect(info.caFingerprint256).toBe('1122334455667788')
    expect(vi.getTimerCount()).toBe(0)

    // No further attempts fire later
    await vi.advanceTimersByTimeAsync(5_000)
    expect(calls).toBe(2)
    controller.dispose()
  })

  it('stops permanently once the bounded auto-repin retry budget is exhausted', async () => {
    vi.useFakeTimers()
    const info = makeEngineInfo({ caFingerprint256: null })
    const getOrLoadPinnedCa = vi.fn(async () => {
      throw new Error('persistent mismatch')
    })
    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa,
        setCaFingerprint: vi.fn(),
      },
      listRuntimes: () => [{ handleEngineRecovered: vi.fn(async () => {}), refreshPinnedCa: vi.fn(async () => {}) }],
      retryDelaysMs: [50, 100, 150],
    })

    controller.scheduleAutoRepin('session-configure-failed')
    await vi.advanceTimersByTimeAsync(50 + 100 + 150 + 1000)
    expect(getOrLoadPinnedCa).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
    controller.dispose()
  })

  it('deduplicates concurrent reconnectAndRepin calls via single-flight lock and reconnects from unavailable', async () => {
    let info = makeEngineInfo({ mode: 'unavailable', caFingerprint256: null, error: 'offline' })
    let resolveReady!: (v: EngineInfo) => void
    const ready = vi.fn(
      () =>
        new Promise<EngineInfo>((resolve) => {
          resolveReady = resolve
        }),
    )
    const onEngineAvailable = vi.fn(async () => {})
    const getOrLoadPinnedCa = vi.fn(async () => makeBundle('deadbeefcafebabe'))
    const handleEngineRecovered = vi.fn(async () => {})

    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready,
        getOrLoadPinnedCa,
        setCaFingerprint: vi.fn((sha) => {
          info = { ...info, caFingerprint256: sha }
        }),
      },
      listRuntimes: () => [{ handleEngineRecovered, refreshPinnedCa: vi.fn(async () => {}) }],
      onEngineAvailable,
    })

    const p1 = controller.reconnectAndRepin({ reason: 'manual-1' })
    const p2 = controller.reconnectAndRepin({ reason: 'manual-2' })
    expect(p1).toBe(p2)
    expect(ready).toHaveBeenCalledTimes(1)

    info = makeEngineInfo({ mode: 'attached', caFingerprint256: null, error: null })
    resolveReady(info)

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.ok).toBe(true)
    expect(r2.ok).toBe(true)
    expect(onEngineAvailable).toHaveBeenCalledTimes(1)
    expect(getOrLoadPinnedCa).toHaveBeenCalledWith({
      forceRefresh: true,
      proxyPort: 8124,
      controlPort: 8125,
    })
    expect(handleEngineRecovered).toHaveBeenCalledTimes(1)
    expect(info.caFingerprint256).toBe('deadbeefcafebabe')
    controller.dispose()
  })

  it('refreshes drifted CA in-place from SSE status without resetting proxy, and dedupes failed fingerprints', async () => {
    let info = makeEngineInfo({ caFingerprint256: 'aaaa1111bbbb2222' })
    const handleEngineRecovered = vi.fn(async () => {})
    const refreshPinnedCa = vi.fn(async () => {})
    const getOrLoadPinnedCa = vi.fn(async () => makeBundle('cccc3333dddd4444'))

    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa,
        setCaFingerprint: vi.fn((sha) => {
          info = { ...info, caFingerprint256: sha }
        }),
      },
      listRuntimes: () => [{ handleEngineRecovered, refreshPinnedCa }],
    })

    // Same fingerprint with uppercase colons -> fast-path no-op
    controller.handleObservedStatusPayload({ ca_fingerprint: 'AA:AA:11:11:BB:BB:22:22' })
    await Promise.resolve()
    expect(getOrLoadPinnedCa).not.toHaveBeenCalled()

    // New fingerprint advertised (e.g. CA regenerated in 8125) -> in-place refresh
    controller.handleObservedStatusPayload({ ca_fingerprint: 'CC:CC:33:33:DD:DD:44:44' })
    await vi.waitFor(() => expect(refreshPinnedCa).toHaveBeenCalledTimes(1))
    expect(handleEngineRecovered).not.toHaveBeenCalled()
    expect(info.caFingerprint256).toBe('cccc3333dddd4444')

    // Subsequent failure on another drifted fingerprint -> preserves current CA and dedupes
    getOrLoadPinnedCa.mockRejectedValueOnce(new Error('transient timeout'))
    controller.handleObservedStatusPayload({ ca_fingerprint: 'EE:EE:55:55:FF:FF:66:66' })
    await vi.waitFor(() => expect(getOrLoadPinnedCa).toHaveBeenCalledTimes(2))
    expect(info.caFingerprint256).toBe('cccc3333dddd4444')

    // Repeated SSE frames with the same failing fingerprint do NOT spam getOrLoadPinnedCa
    controller.handleObservedStatusPayload({ ca_fingerprint: 'EE:EE:55:55:FF:FF:66:66' })
    controller.handleObservedStatusPayload({ ca_fingerprint: 'EE:EE:55:55:FF:FF:66:66' })
    await Promise.resolve()
    expect(getOrLoadPinnedCa).toHaveBeenCalledTimes(2)
    controller.dispose()
  })

  it('cancels pending auto-repin timers on dispose()', () => {
    vi.useFakeTimers()
    const info = makeEngineInfo({ caFingerprint256: null })
    const getOrLoadPinnedCa = vi.fn()
    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa,
        setCaFingerprint: vi.fn(),
      },
      listRuntimes: () => [],
      retryDelaysMs: [100, 200],
    })

    controller.scheduleAutoRepin('session-configure-failed')
    expect(vi.getTimerCount()).toBe(1)
    controller.dispose()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5_000)
    expect(getOrLoadPinnedCa).not.toHaveBeenCalled()
  })

  it('does not let an immediate SSE status frame preempt or cancel an active startup backoff timer', async () => {
    vi.useFakeTimers()
    let info = makeEngineInfo({ caFingerprint256: null })
    const getOrLoadPinnedCa = vi.fn(async () => makeBundle('9988776655443322'))
    const handleEngineRecovered = vi.fn(async () => true)
    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa,
        setCaFingerprint: vi.fn((sha) => {
          info = { ...info, caFingerprint256: sha }
        }),
      },
      listRuntimes: () => [{ handleEngineRecovered, refreshPinnedCa: vi.fn(async () => {}) }],
      retryDelaysMs: [3_000, 10_000],
    })

    controller.scheduleAutoRepin('session-configure-failed')
    expect(vi.getTimerCount()).toBe(1)

    // 100ms later an SSE status frame arrives while still unpinned -> must NOT cancel the 3s timer
    await vi.advanceTimersByTimeAsync(100)
    controller.handleObservedStatusPayload({ ca_fingerprint: '99:88:77:66:55:44:33:22' })
    await Promise.resolve()
    expect(getOrLoadPinnedCa).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)

    // At 3000ms total the scheduled backoff fires and succeeds
    await vi.advanceTimersByTimeAsync(2_900)
    expect(getOrLoadPinnedCa).toHaveBeenCalledTimes(1)
    expect(handleEngineRecovered).toHaveBeenCalledTimes(1)
    expect(info.caFingerprint256).toBe('9988776655443322')
    expect(vi.getTimerCount()).toBe(0)
    controller.dispose()
  })

  it('returns ok=false and clears caFingerprint256 if handleEngineRecovered fails to apply proxy', async () => {
    let info = makeEngineInfo({ caFingerprint256: null })
    const setCaFingerprint = vi.fn((sha: string | null) => {
      info = { ...info, caFingerprint256: sha }
    })
    const controller = new CaPinningRecoveryController({
      engineManager: {
        getInfo: () => info,
        ready: vi.fn(async () => info),
        getOrLoadPinnedCa: vi.fn(async () => {
          // Simulates EngineManager.getOrLoadPinnedCa updating info.caFingerprint256 before runtime configure
          setCaFingerprint('aabbccdd11223344')
          return makeBundle('aabbccdd11223344')
        }),
        setCaFingerprint,
      },
      listRuntimes: () => [
        {
          handleEngineRecovered: vi.fn(async () => false),
          refreshPinnedCa: vi.fn(async () => {}),
        },
      ],
    })

    const res = await controller.reconnectAndRepin({ reason: 'manual-ipc' })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('Failed to apply pinned CA and proxy')
    expect(info.caFingerprint256).toBeNull()
    expect(setCaFingerprint).toHaveBeenLastCalledWith(null)
    controller.dispose()
  })
})
