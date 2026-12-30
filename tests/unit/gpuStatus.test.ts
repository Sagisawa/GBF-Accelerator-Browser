import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getGPUFeatureStatus: vi.fn(),
    getGPUInfo: vi.fn(),
  },
}))

import { GpuStatusCollector } from '@main/gpuStatus'

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('GpuStatusCollector', () => {
  it('samples getGPUFeatureStatus AFTER getGPUInfo(complete), supports maxAgeMs, and parses complete details', async () => {
    let gpuInitialized = false
    const getGPUFeatureStatus = vi.fn(() =>
      gpuInitialized
        ? { gpu_compositing: 'enabled', '2d_canvas': 'enabled', webgl: 'enabled' }
        : { gpu_compositing: 'disabled_software', '2d_canvas': 'disabled_software', webgl: 'disabled_off' },
    )
    const getGPUInfo = vi.fn(async (infoType: 'basic' | 'complete') => {
      expect(infoType).toBe('complete')
      gpuInitialized = true
      return {
        auxAttributes: {
          glRenderer:
            '  ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002805) Direct3D11 vs_5_0 ps_5_0, D3D11)\n\t ',
          glImplementationParts: '(gl=egl-angle,angle=d3d11)',
        },
        gpuDevice: [
          {
            vendorId: 0x10de,
            deviceId: 0x2805,
            active: true,
            deviceString: 'NVIDIA GeForce RTX 4060 Ti',
            driverVendor: 'NVIDIA',
            driverVersion: '32.0.16.2147',
          },
          {
            vendorId: 0,
            deviceId: 0,
            active: false,
          },
        ],
      }
    })

    let clock = 1000
    const collector = new GpuStatusCollector({
      getGPUFeatureStatus,
      getGPUInfo,
      now: () => clock,
    })

    const snap = await collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(1)
    expect(getGPUInfo).toHaveBeenCalledWith('complete')
    expect(getGPUFeatureStatus).toHaveBeenCalledTimes(1)
    expect(snap).toEqual({
      infoLevel: 'complete',
      featureStatusReady: true,
      featureStatus: { gpu_compositing: 'enabled', '2d_canvas': 'enabled', webgl: 'enabled' },
      glRenderer:
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002805) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      glImplementationParts: '(gl=egl-angle,angle=d3d11)',
      devices: [
        {
          vendorId: 0x10de,
          deviceId: 0x2805,
          active: true,
          deviceString: 'NVIDIA GeForce RTX 4060 Ti',
          driverVendor: 'NVIDIA',
          driverVersion: '32.0.16.2147',
        },
      ],
      gpuInfoUnavailable: false,
      gpuProcessCrashCount: 0,
      acknowledgedCrashCount: 0,
      sampledAt: 1000,
    })

    // Cache hit returns a defensive clone and respects maxAgeMs within freshness window
    clock = 2000
    snap.featureStatus!.gpu_compositing = 'mutated'
    const cached = await collector.getStatus({ maxAgeMs: 5000 })
    expect(getGPUInfo).toHaveBeenCalledTimes(1)
    expect(cached.sampledAt).toBe(1000)
    expect(cached.featureStatus?.gpu_compositing).toBe('enabled')

    // Expired maxAgeMs triggers a fresh probe
    clock = 7000
    const refreshedByAge = await collector.getStatus({ maxAgeMs: 5000 })
    expect(getGPUInfo).toHaveBeenCalledTimes(2)
    expect(refreshedByAge.sampledAt).toBe(7000)

    // force: true bypasses cache immediately
    clock = 7100
    const forced = await collector.getStatus({ force: true })
    expect(getGPUInfo).toHaveBeenCalledTimes(3)
    expect(forced.sampledAt).toBe(7100)

    // onGpuInfoUpdated invalidates cache
    clock = 7200
    collector.onGpuInfoUpdated()
    const afterUpdate = await collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(4)
    expect(afterUpdate.sampledAt).toBe(7200)
  })

  it('tracks infoLevel=basic and featureStatusReady=false when complete times out before gpu-info-update, without caching degraded result', async () => {
    vi.useFakeTimers()
    let rejectLateComplete!: (err: Error) => void
    const getGPUInfo = vi.fn((infoType: 'basic' | 'complete') => {
      if (infoType === 'complete') {
        return new Promise((_resolve, reject) => {
          rejectLateComplete = reject
        })
      }
      // Mirrors Windows FetchBasicInfo returning an already-fulfilled Promise synchronously
      // with basic auxAttributes (including default `(gl=none,angle=none)`).
      return Promise.resolve({
        auxAttributes: {
          initializationTime: 0,
          optimus: false,
          amdSwitchable: false,
          glImplementationParts: '(gl=none,angle=none)',
        },
        gpuDevice: [
          {
            vendorId: 0x10de,
            deviceId: 0x2805,
            active: false,
            deviceString: 'NVIDIA GeForce RTX 4060 Ti',
          },
        ],
      })
    })
    const getGPUFeatureStatus = vi.fn(() => ({ gpu_compositing: 'disabled_software' }))
    const collector = new GpuStatusCollector({
      getGPUFeatureStatus,
      getGPUInfo,
      completeTimeoutMs: 1500,
      basicTimeoutMs: 0,
      now: () => 5000,
    })

    const promise = collector.getStatus()
    await vi.advanceTimersByTimeAsync(1500)
    const snap = await promise

    // Late rejection of the timed-out complete promise must not produce an unhandled rejection
    rejectLateComplete(new Error('late gpu failure'))
    await Promise.resolve()

    expect(getGPUInfo).toHaveBeenNthCalledWith(1, 'complete')
    expect(getGPUInfo).toHaveBeenNthCalledWith(2, 'basic')
    expect(snap.infoLevel).toBe('basic')
    expect(snap.featureStatusReady).toBe(false)
    expect(snap.featureStatus).toBeNull()
    expect(getGPUFeatureStatus).not.toHaveBeenCalled()
    expect(snap.gpuInfoUnavailable).toBe(false)
    expect(snap.glRenderer).toBeNull()
    expect(snap.glImplementationParts).toBeNull()
    expect(snap.devices).toEqual([
      {
        vendorId: 0x10de,
        deviceId: 0x2805,
        active: false,
        deviceString: 'NVIDIA GeForce RTX 4060 Ti',
      },
    ])

    // Once gpu-info-update has fired, basic fallback marks featureStatusReady=true and reads featureStatus
    collector.onGpuInfoUpdated()
    getGPUInfo.mockRejectedValueOnce(new Error('still failing'))
    const basicAfterUpdate = await collector.getStatus()
    expect(basicAfterUpdate.infoLevel).toBe('basic')
    expect(basicAfterUpdate.featureStatusReady).toBe(true)
    expect(basicAfterUpdate.featureStatus).toEqual({ gpu_compositing: 'disabled_software' })

    // Degraded fallback snapshot is not pinned in cache, so next call retries complete
    getGPUInfo.mockResolvedValueOnce({
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11, D3D11)' },
      gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2805, active: true }],
    })
    const recovered = await collector.getStatus()
    expect(recovered.infoLevel).toBe('complete')
    expect(recovered.featureStatusReady).toBe(true)
    expect(recovered.glRenderer).toContain('RTX 4060 Ti')
  })

  it('classifies FetchBasicInfo-shaped complete payloads (including glImplementationParts="(gl=none,angle=none)") as basic without caching', async () => {
    const getGPUInfo = vi.fn(async () => ({
      auxAttributes: {
        initializationTime: 0,
        optimus: false,
        amdSwitchable: false,
        glImplementationParts: '(gl=none,angle=none)',
      },
      gpuDevice: [{ vendorId: 0x8086, deviceId: 0x46a6, active: false }],
    }))
    const collector = new GpuStatusCollector({
      getGPUFeatureStatus: () => ({ gpu_compositing: 'disabled_software' }),
      getGPUInfo,
      now: () => 6000,
    })

    const snap = await collector.getStatus()
    expect(snap.infoLevel).toBe('basic')
    expect(snap.featureStatusReady).toBe(false)
    expect(snap.featureStatus).toBeNull()
    expect(snap.glImplementationParts).toBeNull()

    // Not cached, so next call queries again
    await collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(2)
  })

  it('marks infoLevel=unavailable and gpuInfoUnavailable=true when both complete and basic fail', async () => {
    const getGPUInfo = vi.fn(async () => {
      throw new Error('GPU disabled')
    })
    const collector = new GpuStatusCollector({
      getGPUFeatureStatus: () => {
        throw new Error('not ready')
      },
      getGPUInfo,
      now: () => 9000,
    })

    const snap = await collector.getStatus()
    expect(getGPUInfo).toHaveBeenNthCalledWith(1, 'complete')
    expect(getGPUInfo).toHaveBeenNthCalledWith(2, 'basic')
    expect(snap).toEqual({
      infoLevel: 'unavailable',
      featureStatusReady: false,
      featureStatus: null,
      glRenderer: null,
      glImplementationParts: null,
      devices: null,
      gpuInfoUnavailable: true,
      gpuProcessCrashCount: 0,
      acknowledgedCrashCount: 0,
      sampledAt: 9000,
    })
  })

  it('guards cross-crash stale complete probes with featureStatusReady=false and supports shared crash acknowledgment', async () => {
    let resolveFirst!: (val: unknown) => void
    let resolveSecond!: (val: unknown) => void
    let callIdx = 0
    const getGPUInfo = vi.fn(() => {
      callIdx += 1
      if (callIdx === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      return new Promise((resolve) => {
        resolveSecond = resolve
      })
    })

    let featureStatusValue: Record<string, string> = { gpu_compositing: 'disabled_software' }
    const collector = new GpuStatusCollector({
      getGPUFeatureStatus: () => featureStatusValue,
      getGPUInfo,
      now: () => 10_000,
    })
    collector.onGpuInfoUpdated()

    const p1 = collector.getStatus()
    const p2 = collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(1)

    // clean-exit does not increment crash count or detach in-flight
    collector.onGpuProcessGone('clean-exit')
    const p3 = collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(1)

    // Crash detaches in-flight, increments crash count, and invalidates epoch
    collector.onGpuProcessGone('crashed')
    const pPostCrash = collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(2)

    // Resolve stale pre-crash probe while post-crash GPU featureStatus is transiently disabled_software:
    // epoch mismatch must keep featureStatusReady=false & featureStatus=null (never false software fallback)
    resolveFirst({
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA, PreCrash GPU Direct3D11, D3D11)' },
      gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2805, active: true }],
    })
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    expect(r1).not.toBe(r2)
    expect(r3.glRenderer).toContain('PreCrash GPU')
    expect(r3.featureStatusReady).toBe(false)
    expect(r3.featureStatus).toBeNull()

    // Post-crash probe resolves once hardware GPU recovered
    featureStatusValue = { gpu_compositing: 'enabled', '2d_canvas': 'enabled', webgl: 'enabled' }
    resolveSecond({
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11, D3D11)' },
      gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2805, active: true, deviceString: 'NVIDIA GeForce RTX 4060 Ti' }],
    })
    const postCrash = await pPostCrash
    expect(postCrash.gpuProcessCrashCount).toBe(1)
    expect(postCrash.acknowledgedCrashCount).toBe(0)
    expect(postCrash.featureStatusReady).toBe(true)

    // Acknowledging crash count updates main-process state and cached snapshot without re-probing,
    // and clamps out-of-range values to current gpuProcessCrashCount so future crashes still alert
    const acked = await collector.getStatus({ acknowledgeCrashCount: 99 })
    expect(getGPUInfo).toHaveBeenCalledTimes(2)
    expect(acked.acknowledgedCrashCount).toBe(1)

    // Another window reading cached snapshot sees the shared acknowledgment
    const otherWindowSnap = await collector.getStatus()
    expect(getGPUInfo).toHaveBeenCalledTimes(2)
    expect(otherWindowSnap.acknowledgedCrashCount).toBe(1)

    // A second crash raises count above acknowledged baseline (2 > 1)
    collector.onGpuProcessGone('oom')
    getGPUInfo.mockResolvedValueOnce({
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11, D3D11)' },
      gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2805, active: true }],
    })
    const afterSecondCrash = await collector.getStatus()
    expect(afterSecondCrash.gpuProcessCrashCount).toBe(2)
    expect(afterSecondCrash.acknowledgedCrashCount).toBe(1)
  })

  it('detaches force:true from any slow in-flight probe and prevents older slow complete from overwriting newer cache', async () => {
    let resolveSlowComplete!: (val: unknown) => void
    let callIdx = 0
    const getGPUInfo = vi.fn(() => {
      callIdx += 1
      if (callIdx === 1) {
        return new Promise((resolve) => {
          resolveSlowComplete = resolve
        })
      }
      return Promise.resolve({
        auxAttributes: { glRenderer: 'ANGLE (NVIDIA, Newer RTX 4060 Ti Direct3D11, D3D11)' },
        gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2805, active: true, deviceString: 'Newer RTX 4060 Ti' }],
      })
    })

    const collector = new GpuStatusCollector({
      getGPUFeatureStatus: () => ({ gpu_compositing: 'enabled' }),
      getGPUInfo,
      now: () => 20_000,
    })

    const slowPromise = collector.getStatus()
    const forced = await collector.getStatus({ force: true })
    expect(callIdx).toBe(2)
    expect(forced.glRenderer).toContain('Newer RTX 4060 Ti')

    // Now the older slow complete finishes late: must NOT overwrite the newer forced cache
    resolveSlowComplete({
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA, Stale Old GPU Direct3D11, D3D11)' },
      gpuDevice: [{ vendorId: 0x10de, deviceId: 0x1234, active: true, deviceString: 'Stale Old GPU' }],
    })
    await slowPromise

    const cached = await collector.getStatus()
    expect(callIdx).toBe(2)
    expect(cached.glRenderer).toContain('Newer RTX 4060 Ti')
  })
})
