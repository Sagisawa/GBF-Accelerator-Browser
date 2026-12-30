// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import type { GpuStatusSnapshot } from '@shared/types'
import {
  evaluateGpuHealth,
  evaluateNetworkHealth,
  formatGpuRendererLabel,
  recheckGpuStatusWithCrashAck,
  type EvaluateHealthCheckParams,
} from '@renderer/lib/healthCheck'
import { useShellStore } from '@renderer/stores/shellStore'
import NetworkHealthCheckCard from '@renderer/views/accelerator/NetworkHealthCheckCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

function createGpuSnapshot(overrides: Partial<GpuStatusSnapshot> = {}): GpuStatusSnapshot {
  return {
    infoLevel: 'complete',
    featureStatusReady: true,
    featureStatus: {
      gpu_compositing: 'enabled',
      '2d_canvas': 'enabled',
      webgl: 'enabled',
    },
    glRenderer:
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002805) Direct3D11 vs_5_0 ps_5_0, D3D11-32.0.16.2147)',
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
    ...overrides,
  }
}

function createHealthyParams(): EvaluateHealthCheckParams {
  return {
    platform: 'win32' as NodeJS.Platform,
    engineInfo: {
      mode: 'spawned',
      proxyPort: 18080,
      controlPort: 18081,
      binaryPath: 'engine.exe',
      baseDir: 'D:\\GBF',
      detectedCacheDir: 'D:\\GBF\\cache',
      cacheSource: 'config',
      caFingerprint256: '0123456789abcdef0123456789abcdef',
      error: null,
    },
    runtimeStatus: {
      platform: 'win32',
      proxy_running: true,
      cache: { cache_dir: 'D:\\GBF\\cache', is_standard_dir: true },
    },
    goConfig: {
      upstream_proxy: 'socks5://127.0.0.1:7897',
      direct_mode: false,
      cache_dir: 'D:\\GBF\\cache',
      shimakaze_mode: false,
      verify_upstream_tls: true,
    },
    managedProxyState: {
      supported: true,
      followSystemProxy: false,
      resolvedProxyUrl: null,
      appliedMode: 'direct',
      appliedDirectMode: false,
      appliedUpstreamProxy: '',
      lastCheckedAt: null,
      noteCode: null,
      noteDetail: null,
    },
    cacheDirAccess: {
      path: 'D:\\GBF\\cache',
      exists: true,
      readable: true,
      writable: true,
    },
    latencyResult: { ok: true, warm_mid_ms: 140, cold_ms: 220 },
    tarouStatus: {
      enabled: true,
      soundEnabled: false,
      autoScaleEnabled: false,
      loaded: true,
      sourceDir: 'D:\\Tarou',
      sourceSource: 'saved-config',
      extensionId: 'tarou-id',
      name: 'Tarou',
      version: '1.0.0',
      sidePanelUrl: null,
      badgeText: '',
      error: null,
      capabilityGaps: [],
    },
    customExtensionsStatus: { masterEnabled: false, extensions: [], error: null },
    userscriptStatus: {
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: [],
      error: null,
    },
    gpuStatus: createGpuSnapshot(),
  }
}

describe('evaluateNetworkHealth', () => {
  it('reports 6/6 healthy when engine, CA, proxy, cache dir, extensions, and GPU are all clean', () => {
    const report = evaluateNetworkHealth(createHealthyParams())
    expect(report.overall).toBe('pass')
    expect(report.passCount).toBe(6)
    expect(report.pendingCount).toBe(0)
    expect(report.warnCount).toBe(0)
    expect(report.failCount).toBe(0)
    const gpuItem = report.items.find((i) => i.id === 'gpu')!
    expect(gpuItem.status).toBe('pass')
    expect(gpuItem.detailKey).toBe('accelerator.healthCheck.gpuHealthyWithRenderer')
    expect(gpuItem.detailParams).toEqual({ renderer: 'NVIDIA GeForce RTX 4060 Ti' })
    expect(gpuItem.fixActionId).toBeUndefined()
  })

  it('evaluates GPU rendering states: pending, IPC error, software fallback, basic fallback, missing featureStatus, partial fallback, and crash acknowledgment', () => {
    // Pending (null without error) is neutral pending (neither pass nor warn)
    const pendingParams = createHealthyParams()
    pendingParams.gpuStatus = null
    const pendingReport = evaluateNetworkHealth(pendingParams)
    const pendingGpu = pendingReport.items.find((i) => i.id === 'gpu')!
    expect(pendingGpu.status).toBe('pending')
    expect(pendingGpu.detailKey).toBe('accelerator.healthCheck.gpuPending')
    expect(pendingGpu.fixActionId).toBe('refresh-gpu')
    expect(pendingGpu.fixLabelKey).toBe('accelerator.healthCheck.fixCheckGpu')
    expect(pendingReport.passCount).toBe(5)
    expect(pendingReport.pendingCount).toBe(1)
    expect(pendingReport.overall).toBe('pass')

    // Null with IPC error -> warn (gpuUnavailable), never pass or pending
    const ipcErrParams = createHealthyParams()
    ipcErrParams.gpuStatus = null
    ipcErrParams.gpuStatusError = true
    const ipcErrGpu = evaluateNetworkHealth(ipcErrParams).items.find((i) => i.id === 'gpu')!
    expect(ipcErrGpu.status).toBe('warn')
    expect(ipcErrGpu.detailKey).toBe('accelerator.healthCheck.gpuUnavailable')

    // Previous healthy pass snapshot + subsequent IPC error -> overrides stale pass to warn
    const stalePassErrParams = createHealthyParams()
    stalePassErrParams.gpuStatusError = true
    const stalePassErrGpu = evaluateNetworkHealth(stalePassErrParams).items.find((i) => i.id === 'gpu')!
    expect(stalePassErrGpu.status).toBe('warn')
    expect(stalePassErrGpu.detailKey).toBe('accelerator.healthCheck.gpuUnavailable')

    // gpu_compositing disabled_software -> warn
    const swCompParams = createHealthyParams()
    swCompParams.gpuStatus = createGpuSnapshot({
      featureStatus: { gpu_compositing: 'disabled_software', '2d_canvas': 'disabled_software', webgl: 'disabled_off' },
      glRenderer: 'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      glImplementationParts: '(gl=egl-angle,angle=d3d11-warp)',
      devices: [{ vendorId: 0xffff, deviceId: 0xffff, active: true, driverVendor: 'SwANGLE' }],
    })
    const swCompGpu = evaluateNetworkHealth(swCompParams).items.find((i) => i.id === 'gpu')!
    expect(swCompGpu.status).toBe('warn')
    expect(swCompGpu.detailKey).toBe('accelerator.healthCheck.gpuSoftwareWithRenderer')
    expect(swCompGpu.detailParams).toEqual({ renderer: 'Microsoft Basic Render Driver' })
    expect(swCompGpu.fixActionId).toBe('refresh-gpu')

    // SwiftShader even when featureStatus reports enabled everywhere (real Chromium 156 behavior)
    const swiftParams = createHealthyParams()
    swiftParams.gpuStatus = createGpuSnapshot({
      glRenderer:
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver-5.0.0)',
      glImplementationParts: '(gl=egl-angle,angle=swiftshader)',
      devices: [{ vendorId: 0xffff, deviceId: 0xffff, active: true, driverVendor: 'SwANGLE' }],
    })
    const swiftGpu = evaluateNetworkHealth(swiftParams).items.find((i) => i.id === 'gpu')!
    expect(swiftGpu.status).toBe('warn')
    expect(swiftGpu.detailParams).toEqual({ renderer: 'SwiftShader' })

    // Active Microsoft WARP PCI ID (0x1414:0x008c) detected even when featureStatus/glRenderer missing
    const warpParams = createHealthyParams()
    warpParams.gpuStatus = createGpuSnapshot({
      featureStatus: null,
      glRenderer: null,
      glImplementationParts: null,
      devices: [{ vendorId: 0x1414, deviceId: 0x008c, active: true }],
    })
    const warpGpu = evaluateNetworkHealth(warpParams).items.find((i) => i.id === 'gpu')!
    expect(warpGpu.status).toBe('warn')
    expect(warpGpu.detailParams).toEqual({ renderer: 'Microsoft Basic Render Driver' })

    // Basic fallback with all-enabled featureStatus (e.g. SwiftShader when complete timed out)
    // must NOT falsely report pass; warns that active GL backend is unconfirmed
    const basicSwiftRiskParams = createHealthyParams()
    basicSwiftRiskParams.gpuStatus = createGpuSnapshot({
      infoLevel: 'basic',
      glRenderer: null,
      glImplementationParts: null,
      devices: [
        { vendorId: 0x10de, deviceId: 0x2805, active: false, deviceString: 'NVIDIA GeForce RTX 4060 Ti' },
        { vendorId: 0x1414, deviceId: 0x008c, active: false, deviceString: 'Microsoft Basic Render Driver' },
      ],
    })
    const basicSwiftRiskGpu = evaluateNetworkHealth(basicSwiftRiskParams).items.find((i) => i.id === 'gpu')!
    expect(basicSwiftRiskGpu.status).toBe('warn')
    expect(basicSwiftRiskGpu.detailKey).toBe('accelerator.healthCheck.gpuBasicOnlyWithRenderer')
    expect(basicSwiftRiskGpu.detailParams).toEqual({ renderer: 'NVIDIA GeForce RTX 4060 Ti' })

    // Basic fallback BEFORE gpu-info-update (featureStatusReady=false) ignores pre-init disabled_software
    // and FetchBasicInfo's default `(gl=none,angle=none)`, reporting basic-only rather than confirmed software
    const preInitBasicParams = createHealthyParams()
    preInitBasicParams.gpuStatus = createGpuSnapshot({
      infoLevel: 'basic',
      featureStatusReady: false,
      featureStatus: { gpu_compositing: 'disabled_software', '2d_canvas': 'disabled_software', webgl: 'disabled_off' },
      glRenderer: null,
      glImplementationParts: '(gl=none,angle=none)',
      devices: [
        { vendorId: 0x10de, deviceId: 0x2805, active: false, deviceString: 'NVIDIA GeForce RTX 4060 Ti' },
        { vendorId: 0x1414, deviceId: 0x008c, active: false, deviceString: 'Microsoft Basic Render Driver' },
      ],
    })
    const preInitBasicGpu = evaluateNetworkHealth(preInitBasicParams).items.find((i) => i.id === 'gpu')!
    expect(preInitBasicGpu.status).toBe('warn')
    expect(preInitBasicGpu.detailKey).toBe('accelerator.healthCheck.gpuBasicOnlyWithRenderer')

    // Cross-crash stale complete snapshot (featureStatusReady=false, featureStatus=null) must NOT
    // misreport software rendering; reports gpuUnavailable until a fresh probe runs
    const staleCrashParams = createHealthyParams()
    staleCrashParams.gpuStatus = createGpuSnapshot({
      featureStatusReady: false,
      featureStatus: null,
      glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11, D3D11)',
      glImplementationParts: null,
      devices: [{ vendorId: 0x10de, deviceId: 0x2805, active: true, deviceString: 'NVIDIA GeForce RTX 4060 Ti' }],
      gpuProcessCrashCount: 1,
      acknowledgedCrashCount: 0,
    })
    const staleCrashGpu = evaluateNetworkHealth(staleCrashParams).items.find((i) => i.id === 'gpu')!
    expect(staleCrashGpu.status).toBe('warn')
    expect(staleCrashGpu.detailKey).toBe('accelerator.healthCheck.gpuUnavailable')

    // Missing featureStatus / gpu_compositing with valid glRenderer must NOT falsely report pass
    const missingFsParams = createHealthyParams()
    missingFsParams.gpuStatus!.featureStatus = null
    const missingFsGpu = evaluateNetworkHealth(missingFsParams).items.find((i) => i.id === 'gpu')!
    expect(missingFsGpu.status).toBe('warn')
    expect(missingFsGpu.detailKey).toBe('accelerator.healthCheck.gpuUnavailable')

    // Partial fallback: gpu_compositing enabled, 2d_canvas/webgl software
    const partialParams = createHealthyParams()
    partialParams.gpuStatus!.featureStatus = {
      gpu_compositing: 'enabled',
      '2d_canvas': 'unavailable_software',
      webgl: 'disabled_off',
    }
    const partialGpu = evaluateNetworkHealth(partialParams).items.find((i) => i.id === 'gpu')!
    expect(partialGpu.status).toBe('warn')
    expect(partialGpu.detailKey).toBe('accelerator.healthCheck.gpuPartialWithRenderer')
    expect(partialGpu.detailParams).toEqual({
      features: '2D Canvas / WebGL',
      renderer: 'NVIDIA GeForce RTX 4060 Ti',
    })

    // GPU process crashed during session -> warn until acknowledged; new crash re-triggers warn
    const crashParams = createHealthyParams()
    crashParams.gpuStatus!.gpuProcessCrashCount = 2
    const crashGpu = evaluateNetworkHealth(crashParams).items.find((i) => i.id === 'gpu')!
    expect(crashGpu.status).toBe('warn')
    expect(crashGpu.detailKey).toBe('accelerator.healthCheck.gpuCrashedWithRenderer')
    expect(crashGpu.detailParams).toEqual({ count: 2, renderer: 'NVIDIA GeForce RTX 4060 Ti' })

    crashParams.gpuStatus!.acknowledgedCrashCount = 2
    const ackedGpu = evaluateNetworkHealth(crashParams).items.find((i) => i.id === 'gpu')!
    expect(ackedGpu.status).toBe('pass')

    crashParams.gpuStatus!.gpuProcessCrashCount = 3
    const reCrashedGpu = evaluateNetworkHealth(crashParams).items.find((i) => i.id === 'gpu')!
    expect(reCrashedGpu.status).toBe('warn')
    expect(reCrashedGpu.detailParams).toEqual({ count: 3, renderer: 'NVIDIA GeForce RTX 4060 Ti' })

    // Hardware GPU with disabled_software compositing (e.g. --disable-gpu-compositing) uses
    // generic software fallback detail instead of misleadingly naming the hardware GPU as software
    const hwSwCompParams = createHealthyParams()
    hwSwCompParams.gpuStatus!.featureStatus = {
      gpu_compositing: 'disabled_software',
      '2d_canvas': 'enabled',
      webgl: 'enabled',
    }
    const hwSwCompGpu = evaluateNetworkHealth(hwSwCompParams).items.find((i) => i.id === 'gpu')!
    expect(hwSwCompGpu.status).toBe('warn')
    expect(hwSwCompGpu.detailKey).toBe('accelerator.healthCheck.gpuSoftware')
    expect(hwSwCompGpu.detailParams).toBeUndefined()

    // Empty unreadable GPU snapshot -> warn
    const emptyParams = createHealthyParams()
    emptyParams.gpuStatus = createGpuSnapshot({
      infoLevel: 'unavailable',
      featureStatusReady: false,
      featureStatus: null,
      glRenderer: null,
      glImplementationParts: null,
      devices: null,
    })
    const emptyGpu = evaluateNetworkHealth(emptyParams).items.find((i) => i.id === 'gpu')!
    expect(emptyGpu.status).toBe('warn')
    expect(emptyGpu.detailKey).toBe('accelerator.healthCheck.gpuUnavailable')
  })

  it('recheckGpuStatusWithCrashAck acknowledges only confirmed healthy recoveries and handles IPC failures gracefully', async () => {
    const crashedHealthy = createGpuSnapshot({ gpuProcessCrashCount: 2, acknowledgedCrashCount: 0 })
    const crashedAcked = createGpuSnapshot({ gpuProcessCrashCount: 2, acknowledgedCrashCount: 2 })
    const fetchHealthy = vi
      .fn()
      .mockResolvedValueOnce(crashedHealthy)
      .mockResolvedValueOnce(crashedAcked)
    const ackedResult = await recheckGpuStatusWithCrashAck(fetchHealthy)
    expect(fetchHealthy).toHaveBeenNthCalledWith(1, { force: true })
    expect(fetchHealthy).toHaveBeenNthCalledWith(2, { acknowledgeCrashCount: 2 })
    expect(ackedResult?.acknowledgedCrashCount).toBe(2)
    expect(evaluateGpuHealth({ gpuStatus: ackedResult }).status).toBe('pass')

    // Unhealthy software fallback with crashes must NOT acknowledge crashes
    const crashedSoftware = createGpuSnapshot({
      featureStatus: { gpu_compositing: 'disabled_software', '2d_canvas': 'enabled', webgl: 'enabled' },
      gpuProcessCrashCount: 1,
      acknowledgedCrashCount: 0,
    })
    const fetchSoftware = vi.fn().mockResolvedValueOnce(crashedSoftware)
    const swResult = await recheckGpuStatusWithCrashAck(fetchSoftware)
    expect(fetchSoftware).toHaveBeenCalledTimes(1)
    expect(swResult).toEqual(crashedSoftware)

    // Ack IPC returning null preserves the latest unacknowledged snapshot instead of losing it
    const fetchAckFail = vi.fn().mockResolvedValueOnce(crashedHealthy).mockResolvedValueOnce(null)
    const fallbackResult = await recheckGpuStatusWithCrashAck(fetchAckFail)
    expect(fetchAckFail).toHaveBeenCalledTimes(2)
    expect(fallbackResult).toEqual(crashedHealthy)

    // Initial force probe failing returns null without calling ack
    const fetchFail = vi.fn().mockResolvedValueOnce(null)
    expect(await recheckGpuStatusWithCrashAck(fetchFail)).toBeNull()
    expect(fetchFail).toHaveBeenCalledTimes(1)
  })

  it('formats ANGLE renderer strings and falls back cleanly to PCI vendor labels', () => {
    const base = createGpuSnapshot({
      featureStatus: null,
      glRenderer: null,
      glImplementationParts: null,
      devices: null,
      sampledAt: 1,
    })
    expect(
      formatGpuRendererLabel({
        ...base,
        glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      }),
    ).toBe('NVIDIA GeForce RTX 3060')
    expect(
      formatGpuRendererLabel({
        ...base,
        glRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
      }),
    ).toBe('Apple M2')
    expect(
      formatGpuRendererLabel({
        ...base,
        glRenderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      }),
    ).toBe('Intel(R) Iris(R) Xe Graphics')
    expect(
      formatGpuRendererLabel({
        ...base,
        glRenderer: 'ANGLE (NVIDIA, D3D11-31.0.15.3623)',
      }),
    ).toBe('NVIDIA')
    expect(
      formatGpuRendererLabel({
        ...base,
        devices: [{ vendorId: 0x1002, deviceId: 0x73df, active: true }],
      }),
    ).toBe('AMD')
    expect(
      formatGpuRendererLabel({
        ...base,
        devices: [{ vendorId: 0x106b, deviceId: 0x0001, active: true }],
      }),
    ).toBe('Apple')
    expect(
      formatGpuRendererLabel({
        ...base,
        devices: [{ vendorId: 0x5143, deviceId: 0x0001, active: true }],
      }),
    ).toBe('Qualcomm')
  })

  it('flags compat proxy (8099), non-writable cache dir, and Tarou load failure with targeted fixes', () => {
    const params = createHealthyParams()
    params.goConfig!.upstream_proxy = 'http://127.0.0.1:8099'
    params.latencyResult = null
    params.cacheDirAccess = { path: 'D:\\GBF\\cache', exists: true, readable: true, writable: false }
    params.tarouStatus.loaded = false
    params.tarouStatus.error = 'Failed to load'

    const report = evaluateNetworkHealth(params)
    expect(report.overall).toBe('fail')
    expect(report.failCount).toBe(2)
    expect(report.warnCount).toBe(1)

    const byId = Object.fromEntries(report.items.map((i) => [i.id, i]))
    expect(byId.proxy.status).toBe('warn')
    expect(byId.proxy.fixActionId).toBe('enable-compat-mode')
    expect(byId.cacheDir.status).toBe('fail')
    expect(byId.cacheDir.fixActionId).toBe('select-cache-dir')
    expect(byId.extensions.status).toBe('fail')
    expect(byId.extensions.fixActionId).toBe('open-tarou')
  })

  it('detects system proxy self-loop warning and macOS non-standard cache directory warning', () => {
    const params = createHealthyParams()
    params.platform = 'darwin'
    params.runtimeStatus!.platform = 'darwin'
    params.runtimeStatus!.cache = { cache_dir: '/tmp/custom-cache', is_standard_dir: false }
    params.managedProxyState = {
      ...params.managedProxyState,
      followSystemProxy: true,
      noteCode: 'selfLoopSkipped',
    }
    params.latencyResult = null

    const report = evaluateNetworkHealth(params)
    const byId = Object.fromEntries(report.items.map((i) => [i.id, i]))
    expect(byId.proxy.status).toBe('warn')
    expect(byId.proxy.fixActionId).toBe('refresh-system-proxy')
    expect(byId.cacheDir.status).toBe('warn')
    expect(byId.cacheDir.fixActionId).toBe('migrate-cache-dir')
  })

  it('flags Windows install-dir, portable managed-dir, and portable-root cache risks with select-cache-dir fix', () => {
    const cases: Array<['inside-nsis-install-dir' | 'inside-portable-managed-dir' | 'portable-install-root', 'fail' | 'warn', string]> = [
      ['inside-nsis-install-dir', 'fail', 'accelerator.healthCheck.cacheDirInInstallDir'],
      ['inside-portable-managed-dir', 'fail', 'accelerator.healthCheck.cacheDirInPortableManagedDir'],
      ['portable-install-root', 'warn', 'accelerator.healthCheck.cacheDirPortableRoot'],
    ]

    for (const [kind, expectedStatus, expectedDetailKey] of cases) {
      const params = createHealthyParams()
      params.cacheDirAccess = {
        path: 'D:\\GBF Accelerator Browser',
        exists: true,
        readable: true,
        writable: true,
        risk: {
          kind,
          installDir: 'D:\\GBF Accelerator Browser',
          recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https',
        },
      }
      const report = evaluateNetworkHealth(params)
      const cacheItem = report.items.find((i) => i.id === 'cacheDir')!
      expect(cacheItem.status, kind).toBe(expectedStatus)
      expect(cacheItem.detailKey, kind).toBe(expectedDetailKey)
      expect(cacheItem.fixActionId, kind).toBe('select-cache-dir')
    }
  })
})

describe('NetworkHealthCheckCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders collapsed summary bar, runs full check on button click, and executes one-click fixes', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      proxyPort: 18080,
      controlPort: 18081,
      detectedCacheDir: 'D:\\GBF\\cache',
      caFingerprint256: '0123456789abcdef0123456789abcdef',
    }
    store.goConfig = {
      upstream_proxy: 'http://127.0.0.1:8099',
      direct_mode: false,
      cache_dir: 'D:\\GBF\\cache',
      enable_ram_cache: true,
      ram_cache_max_mb: 256,
      enable_prefetch: true,
      shimakaze_mode: false,
      verify_upstream_tls: true,
    }
    store.tarouStatus = { ...store.tarouStatus, enabled: false, loaded: false }

    const refreshSpy = vi.spyOn(store, 'refreshEngineState').mockResolvedValue()
    const accessSpy = vi.spyOn(store, 'checkCacheDirAccess').mockResolvedValue({
      path: 'D:\\GBF\\cache',
      exists: true,
      readable: true,
      writable: true,
    })
    const latencySpy = vi.spyOn(store, 'testUpstreamLatency').mockResolvedValue({
      ok: true,
      warm_mid_ms: 120,
      cold_ms: 210,
    })
    const patchSpy = vi.spyOn(store, 'applyConfigPatch').mockImplementation(async (patch) => {
      if (store.goConfig) {
        store.goConfig = { ...store.goConfig, ...patch }
      }
      return true
    })

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await flushPromises()

    // Collapsed by default
    expect(wrapper.find('[data-testid="healthcheck-list"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(translate('zh', 'accelerator.healthCheck.title'))

    // Clicking "Check" runs refresh + cache permission check + latency test and expands the 5 items
    await wrapper.get('[data-testid="healthcheck-run-btn"]').trigger('click')
    await flushPromises()
    expect(refreshSpy).toHaveBeenCalledWith({ includeLogs: false })
    expect(accessSpy).toHaveBeenCalled()
    expect(latencySpy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="healthcheck-list"]').exists()).toBe(true)

    // Compat fix button resolves the 8099 warning in one click
    const compatFixBtn = wrapper.get('[data-testid="healthcheck-fix-proxy"]')
    await compatFixBtn.trigger('click')
    await flushPromises()
    expect(patchSpy).toHaveBeenCalledWith({ shimakaze_mode: true })
    expect(wrapper.get('[data-testid="healthcheck-item-proxy"]').attributes('data-status')).toBe('pass')

    wrapper.unmount()
  })

  it('auto-expands and runs check when pendingHealthCheckRun is requested via quick search', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo.mode = 'spawned'

    const refreshSpy = vi.spyOn(store, 'refreshEngineState').mockResolvedValue()
    vi.spyOn(store, 'checkCacheDirAccess').mockResolvedValue({
      path: '',
      exists: false,
      readable: false,
      writable: false,
    })
    const latencySpy = vi.spyOn(store, 'testUpstreamLatency').mockResolvedValue({ ok: true, warm_mid_ms: 90 })

    store.requestNetworkHealthCheck()
    expect(store.pendingHealthCheckRun).toBe(true)

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await nextTick()
    await flushPromises()

    expect(store.pendingHealthCheckRun).toBe(false)
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(latencySpy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="healthcheck-list"]').exists()).toBe(true)

    wrapper.unmount()
  })

  it('refreshes cache dir access when path changes while collapsed and passes direct for direct_mode latency tests', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      proxyPort: 18080,
      controlPort: 18081,
      detectedCacheDir: 'D:\\BadDir',
      caFingerprint256: '0123456789abcdef0123456789abcdef',
    }
    store.goConfig = {
      upstream_proxy: '',
      direct_mode: true,
      cache_dir: 'D:\\BadDir',
      enable_ram_cache: true,
      ram_cache_max_mb: 256,
      enable_prefetch: true,
      shimakaze_mode: false,
      verify_upstream_tls: true,
    }
    store.tarouStatus = { ...store.tarouStatus, enabled: false, loaded: false }

    const accessSpy = vi.spyOn(store, 'checkCacheDirAccess').mockImplementation(async (dir) => ({
      path: dir ?? '',
      exists: dir === 'D:\\GoodDir',
      readable: dir === 'D:\\GoodDir',
      writable: dir === 'D:\\GoodDir',
    }))
    vi.spyOn(store, 'refreshEngineState').mockResolvedValue()
    const latencySpy = vi.spyOn(store, 'testUpstreamLatency').mockResolvedValue({
      ok: true,
      warm_mid_ms: 85,
    })
    const gpuSpy = vi.spyOn(store, 'getGpuStatus').mockResolvedValue(
      createGpuSnapshot({
        glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11, D3D11)',
        devices: [
          {
            vendorId: 0x10de,
            deviceId: 0x2805,
            active: true,
            deviceString: 'NVIDIA GeForce RTX 4060 Ti',
          },
        ],
      }),
    )

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await flushPromises()
    expect(accessSpy).toHaveBeenCalledWith('D:\\BadDir')
    expect(wrapper.text()).toContain(translate('zh', 'accelerator.healthCheck.summaryIssues', { count: 1 }))

    // Change cache dir while still collapsed -> re-checks automatically and clears stale fail badge
    store.goConfig = { ...store.goConfig, cache_dir: 'D:\\GoodDir' }
    await flushPromises()
    expect(accessSpy).toHaveBeenCalledWith('D:\\GoodDir')
    expect(wrapper.text()).toContain(
      translate('zh', 'accelerator.healthCheck.summaryAllPass', { pass: 6, total: 6 }),
    )

    // Running check in direct mode forwards 'direct' to testUpstreamLatency and uses 5s maxAgeMs for GPU
    await wrapper.get('[data-testid="healthcheck-run-btn"]').trigger('click')
    await flushPromises()
    expect(latencySpy).toHaveBeenCalledWith('direct')
    expect(gpuSpy).toHaveBeenLastCalledWith({ maxAgeMs: 5000 })

    wrapper.unmount()
  })

  it('refreshes GPU status on mount, preserves warn / invalidates stale pass on IPC error, and acknowledges recovered crashes on recheck', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      proxyPort: 18080,
      controlPort: 18081,
      detectedCacheDir: 'D:\\GBF\\cache',
      caFingerprint256: '0123456789abcdef0123456789abcdef',
    }
    store.tarouStatus = { ...store.tarouStatus, enabled: false, loaded: false }
    vi.spyOn(store, 'checkCacheDirAccess').mockResolvedValue({
      path: 'D:\\GBF\\cache',
      exists: true,
      readable: true,
      writable: true,
    })
    const healthyRtx = createGpuSnapshot({
      glRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11, D3D11)',
      devices: [
        {
          vendorId: 0x10de,
          deviceId: 0x2805,
          active: true,
          deviceString: 'NVIDIA GeForce RTX 4060 Ti',
        },
      ],
      sampledAt: 2000,
    })
    const gpuSpy = vi
      .spyOn(store, 'getGpuStatus')
      .mockResolvedValueOnce(
        createGpuSnapshot({
          featureStatus: {
            gpu_compositing: 'disabled_software',
            '2d_canvas': 'disabled_software',
            webgl: 'disabled_off',
          },
          glRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader)',
          glImplementationParts: '(gl=egl-angle,angle=swiftshader)',
          devices: [{ vendorId: 0xffff, deviceId: 0xffff, active: true, driverVendor: 'SwANGLE' }],
        }),
      )
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...healthyRtx, gpuProcessCrashCount: 1, acknowledgedCrashCount: 0 })
      .mockResolvedValueOnce({ ...healthyRtx, gpuProcessCrashCount: 1, acknowledgedCrashCount: 1 })
      .mockResolvedValueOnce({ ...healthyRtx, gpuProcessCrashCount: 1, acknowledgedCrashCount: 1 })
      .mockResolvedValueOnce(null)

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await flushPromises()
    expect(gpuSpy).toHaveBeenCalledTimes(1)
    expect(gpuSpy).toHaveBeenNthCalledWith(1, undefined)

    await wrapper.get('[data-testid="healthcheck-toggle"]').trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe('warn')
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').text()).toContain('SwiftShader')

    // Transient null response on recheck preserves existing warn instead of reverting to pass
    await wrapper.get('[data-testid="healthcheck-fix-gpu"]').trigger('click')
    await flushPromises()
    expect(gpuSpy).toHaveBeenCalledTimes(2)
    expect(gpuSpy).toHaveBeenNthCalledWith(2, { force: true })
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe('warn')

    // Recheck returns recovered hardware GPU with crashCount=1 -> acknowledges recovery in main process -> pass
    await wrapper.get('[data-testid="healthcheck-fix-gpu"]').trigger('click')
    await flushPromises()
    expect(gpuSpy).toHaveBeenCalledTimes(4)
    expect(gpuSpy).toHaveBeenNthCalledWith(3, { force: true })
    expect(gpuSpy).toHaveBeenNthCalledWith(4, { acknowledgeCrashCount: 1 })
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe('pass')
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').text()).toContain('NVIDIA GeForce RTX 4060 Ti')

    // Subsequent top-level check gets healthy -> still pass; then IPC failure (null) overrides stale pass to warn
    vi.spyOn(store, 'refreshEngineState').mockResolvedValue()
    vi.spyOn(store, 'testUpstreamLatency').mockResolvedValue({ ok: true, warm_mid_ms: 80 })
    await wrapper.get('[data-testid="healthcheck-run-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe('pass')

    await wrapper.get('[data-testid="healthcheck-run-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe('warn')
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').text()).toContain(
      translate('zh', 'accelerator.healthCheck.gpuUnavailable'),
    )

    wrapper.unmount()
  })

  it('shows neutral pending badge while initial GPU probe is in flight and transitions to warn on initial null error', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      proxyPort: 18080,
      controlPort: 18081,
      detectedCacheDir: 'D:\\GBF\\cache',
      caFingerprint256: '0123456789abcdef0123456789abcdef',
    }
    store.tarouStatus = { ...store.tarouStatus, enabled: false, loaded: false }
    vi.spyOn(store, 'checkCacheDirAccess').mockResolvedValue({
      path: 'D:\\GBF\\cache',
      exists: true,
      readable: true,
      writable: true,
    })

    let resolveInitialGpu!: (value: GpuStatusSnapshot | null) => void
    vi.spyOn(store, 'getGpuStatus').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitialGpu = resolve
        }),
    )

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await nextTick()
    expect(wrapper.text()).toContain(
      translate('zh', 'accelerator.healthCheck.summaryChecking', { pass: 5, total: 6 }),
    )

    await wrapper.get('[data-testid="healthcheck-toggle"]').trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe(
      'pending',
    )

    // Initial probe fails (returns null) -> transitions to warn (gpuUnavailable), never stuck in pending
    resolveInitialGpu(null)
    await flushPromises()
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').attributes('data-status')).toBe('warn')
    expect(wrapper.get('[data-testid="healthcheck-item-gpu"]').text()).toContain(
      translate('zh', 'accelerator.healthCheck.gpuUnavailable'),
    )

    wrapper.unmount()
  })

  it('invokes reconnectEngineAndRepin when clicking the CA missing fix button', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      proxyPort: 8124,
      controlPort: 8125,
      detectedCacheDir: 'D:\\GBF\\cache',
      caFingerprint256: null,
    }
    vi.spyOn(store, 'checkCacheDirAccess').mockResolvedValue({
      path: 'D:\\GBF\\cache',
      exists: true,
      readable: true,
      writable: true,
    })
    const reconnectSpy = vi.spyOn(store, 'reconnectEngineAndRepin').mockImplementation(async () => {
      store.engineInfo.caFingerprint256 = 'abcdef0123456789abcdef0123456789'
      return { ok: true, info: store.engineInfo, error: null }
    })

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await flushPromises()
    await wrapper.get('[data-testid="healthcheck-toggle"]').trigger('click')
    await nextTick()

    expect(wrapper.get('[data-testid="healthcheck-item-ca"]').attributes('data-status')).toBe('warn')
    await wrapper.get('[data-testid="healthcheck-fix-ca"]').trigger('click')
    await flushPromises()

    expect(reconnectSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="healthcheck-item-ca"]').attributes('data-status')).toBe('pass')
    wrapper.unmount()
  })
})
