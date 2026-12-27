// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { evaluateNetworkHealth, type EvaluateHealthCheckParams } from '@renderer/lib/healthCheck'
import { useShellStore } from '@renderer/stores/shellStore'
import NetworkHealthCheckCard from '@renderer/views/accelerator/NetworkHealthCheckCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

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
  }
}

describe('evaluateNetworkHealth', () => {
  it('reports 5/5 healthy when engine, CA, proxy, cache dir, and extensions are all clean', () => {
    const report = evaluateNetworkHealth(createHealthyParams())
    expect(report.overall).toBe('pass')
    expect(report.passCount).toBe(5)
    expect(report.warnCount).toBe(0)
    expect(report.failCount).toBe(0)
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

    const wrapper = mount(NetworkHealthCheckCard, { global: { plugins: [pinia] } })
    await flushPromises()
    expect(accessSpy).toHaveBeenCalledWith('D:\\BadDir')
    expect(wrapper.text()).toContain(translate('zh', 'accelerator.healthCheck.summaryIssues', { count: 1 }))

    // Change cache dir while still collapsed -> re-checks automatically and clears stale fail badge
    store.goConfig = { ...store.goConfig, cache_dir: 'D:\\GoodDir' }
    await flushPromises()
    expect(accessSpy).toHaveBeenCalledWith('D:\\GoodDir')
    expect(wrapper.text()).toContain(
      translate('zh', 'accelerator.healthCheck.summaryAllPass', { pass: 5, total: 5 }),
    )

    // Running check in direct mode forwards 'direct' to testUpstreamLatency
    await wrapper.get('[data-testid="healthcheck-run-btn"]').trigger('click')
    await flushPromises()
    expect(latencySpy).toHaveBeenCalledWith('direct')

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
