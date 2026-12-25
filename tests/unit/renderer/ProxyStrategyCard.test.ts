// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { translate } from '@shared/i18n'
import { useShellStore, type GoConfig } from '@renderer/stores/shellStore'
import ProxyStrategyCard from '@renderer/views/accelerator/ProxyStrategyCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

function createBaseConfig(overrides: Partial<GoConfig> = {}): GoConfig {
  return {
    upstream_proxy: 'http://127.0.0.1:8099',
    direct_mode: false,
    cache_dir: 'D:\\cache',
    enable_ram_cache: true,
    ram_cache_max_mb: 256,
    enable_prefetch: true,
    enable_ram_warmup: false,
    shimakaze_mode: false,
    verify_upstream_tls: true,
    ...overrides,
  }
}

function setupConnectedStore(configOverrides: Partial<GoConfig> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useShellStore(pinia)
  store.engineInfo.mode = 'spawned'
  store.managedProxyState = {
    supported: true,
    followSystemProxy: false,
    resolvedProxyUrl: null,
    appliedMode: 'none',
    appliedUpstreamProxy: '',
    appliedDirectMode: false,
    lastCheckedAt: null,
    noteCode: null,
    noteDetail: null,
  }
  store.goConfig = createBaseConfig(configOverrides)
  return { pinia, store }
}

describe('ProxyStrategyCard.vue', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
  })

  it('renders structured candidate cards with cleaned title, protocol badge, endpoint, and active badge', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [
        { name: 'Clash Verge (Mixed Port)', url: 'http://127.0.0.1:7897' },
        { name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' },
      ],
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))
    expect(detectBtn).toBeDefined()
    await detectBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('已发现 2 个本地代理')
    expect(wrapper.text()).toContain('Clash Verge (Mixed Port)')
    expect(wrapper.text()).toContain('127.0.0.1:7897')
    expect(wrapper.text()).toContain('岛风 GO')
    expect(wrapper.text()).not.toContain('岛风 GO (HTTP)')
    expect(wrapper.text()).toContain('HTTP')
    expect(wrapper.text()).toContain('127.0.0.1:8099')

    const clashCard = wrapper.find('button[title="http://127.0.0.1:7897"]')
    const shimakazeCard = wrapper.find('button[title="http://127.0.0.1:8099"]')
    expect(clashCard.attributes('aria-pressed')).toBe('false')
    expect(clashCard.text()).toContain('切换')
    expect(shimakazeCard.attributes('aria-pressed')).toBe('true')
    expect(shimakazeCard.text()).toContain('当前使用')

    wrapper.unmount()
  })

  it('shows in-flight switching state, clears stale latency result, moves active badge, and shows emerald feedback', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [
        { name: 'Clash Verge (Mixed Port)', url: 'http://127.0.0.1:7897' },
        { name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' },
      ],
    })
    vi.spyOn(store, 'testUpstreamLatency').mockResolvedValue({
      ok: true,
      route_desc: '通过 http://127.0.0.1:8099',
      cold_ms: 120,
      warm_mid_ms: 80,
    })

    let resolvePatch: ((ok: boolean) => void) | null = null
    const applySpy = vi.spyOn(store, 'applyConfigPatch').mockImplementation(
      (patch) =>
        new Promise<boolean>((resolve) => {
          resolvePatch = (ok: boolean) => {
            if (ok && store.goConfig) {
              store.goConfig = { ...store.goConfig, ...patch }
            }
            resolve(ok)
          }
        }),
    )

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const latencyBtn = wrapper.findAll('button').find((b) => b.text().includes('延迟测速'))
    await latencyBtn!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('通过 http://127.0.0.1:8099')

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))
    await detectBtn!.trigger('click')
    await flushPromises()

    const clashCard = wrapper.find('button[title="http://127.0.0.1:7897"]')
    await clashCard.trigger('click')
    await wrapper.vm.$nextTick()

    expect(applySpy).toHaveBeenCalledWith({ upstream_proxy: 'http://127.0.0.1:7897' })
    expect(clashCard.text()).toContain('切换中...')

    resolvePatch!(true)
    await flushPromises()

    expect(store.goConfig?.upstream_proxy).toBe('http://127.0.0.1:7897')
    expect(wrapper.find('button[title="http://127.0.0.1:7897"]').text()).toContain('当前使用')
    expect(wrapper.find('button[title="http://127.0.0.1:8099"]').text()).toContain('切换')
    expect(wrapper.text()).toContain('已切换上游代理：Clash Verge (Mixed Port)')
    expect(wrapper.text()).not.toContain('通过 http://127.0.0.1:8099')

    wrapper.unmount()
  })

  it('shows informational feedback without re-submitting when clicking the already-active candidate', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:8099',
      candidates: [{ name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' }],
    })
    const applySpy = vi.spyOn(store, 'applyConfigPatch').mockResolvedValue(true)

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))
    await detectBtn!.trigger('click')
    await flushPromises()

    const activeCard = wrapper.find('button[title="http://127.0.0.1:8099"]')
    await activeCard.trigger('click')
    await flushPromises()

    expect(applySpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('当前已使用：岛风 GO (HTTP)')

    wrapper.unmount()
  })

  it('surfaces inline error feedback and clears store.statusMessage when applyConfigPatch fails', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [{ name: 'Clash Verge', url: 'http://127.0.0.1:7897' }],
    })
    vi.spyOn(store, 'applyConfigPatch').mockImplementation(async () => {
      store.statusMessage = '无效的代理地址'
      return false
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))
    await detectBtn!.trigger('click')
    await flushPromises()

    await wrapper.find('button[title="http://127.0.0.1:7897"]').trigger('click')
    await flushPromises()

    expect(store.statusMessage).toBeNull()
    const errorMatches = wrapper.text().match(/无效的代理地址/g) ?? []
    expect(errorMatches).toHaveLength(1)

    wrapper.unmount()
  })

  it('shows inline Apply button on manual input edit and commits with feedback', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    const applySpy = vi.spyOn(store, 'applyConfigPatch').mockImplementation(async (patch) => {
      if (store.goConfig) {
        store.goConfig = { ...store.goConfig, ...patch }
      }
      return true
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const input = wrapper.find('input[type="text"]')
    expect(wrapper.findAll('button').some((b) => b.text() === '应用')).toBe(false)

    await input.setValue('socks5://127.0.0.1:10808')
    await wrapper.vm.$nextTick()

    const applyBtn = wrapper.findAll('button').find((b) => b.text() === '应用')
    expect(applyBtn).toBeDefined()
    await applyBtn!.trigger('click')
    await flushPromises()

    expect(applySpy).toHaveBeenCalledWith({ upstream_proxy: 'socks5://127.0.0.1:10808' })
    expect(wrapper.text()).toContain('已切换上游代理：socks5://127.0.0.1:10808')
    expect(wrapper.findAll('button').some((b) => b.text() === '应用')).toBe(false)

    wrapper.unmount()
  })

  it('renders styled note panel on empty or failed detection and dismisses it cleanly', async () => {
    const { pinia, store } = setupConnectedStore()
    const detectSpy = vi
      .spyOn(store, 'detectUpstreamProxies')
      .mockResolvedValueOnce({
        ok: true,
        found: false,
        primary: '',
        candidates: [],
      })
      .mockResolvedValueOnce({
        ok: false,
        found: false,
        primary: '',
        candidates: [],
        error: '引擎控制端口无响应',
      })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))
    await detectBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('未检测到本地代理端口，可手动填写或使用 auto')

    const closeBtn = wrapper.find('button[aria-label="关闭"]')
    expect(closeBtn.exists()).toBe(true)
    await closeBtn.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('未检测到本地代理端口，可手动填写或使用 auto')

    await detectBtn!.trigger('click')
    await flushPromises()
    expect(detectSpy).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('引擎控制端口无响应')

    wrapper.unmount()
  })

  it('disables follow-system-proxy switch while toggling and shows feedback on completion', async () => {
    const { pinia, store } = setupConnectedStore()
    let resolveToggle: (() => void) | null = null
    vi.spyOn(store, 'setFollowSystemProxy').mockImplementation(
      (enabled) =>
        new Promise((resolve) => {
          resolveToggle = () => {
            store.managedProxyState = {
              ...store.managedProxyState,
              followSystemProxy: enabled,
              appliedMode: enabled ? 'system' : 'none',
              appliedUpstreamProxy: enabled ? 'http://127.0.0.1:7890' : '',
            }
            resolve(store.managedProxyState)
          }
        }),
    )

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const followSwitch = wrapper.find('button[role="switch"][aria-label="跟随系统代理"]')
    expect(followSwitch.exists()).toBe(true)
    await followSwitch.trigger('click')
    await wrapper.vm.$nextTick()

    expect(followSwitch.attributes('disabled')).toBeDefined()

    resolveToggle!()
    await flushPromises()

    expect(followSwitch.attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).toContain('已开启跟随系统代理')

    wrapper.unmount()
  })

  it('compares latency across all detected candidates in parallel, highlights fastest, and shows deltas', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [
        { name: 'Clash Verge (Mixed Port)', url: 'http://127.0.0.1:7897' },
        { name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' },
      ],
    })

    const resolvers = new Map<string, (val: { ok: boolean; cold_ms?: number; warm_mid_ms?: number }) => void>()
    const latencySpy = vi.spyOn(store, 'testUpstreamLatency').mockImplementation(
      (proxy) =>
        new Promise((resolve) => {
          resolvers.set(proxy ?? '', resolve)
        }),
    )

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))
    await detectBtn!.trigger('click')
    await flushPromises()

    const compareBtn = wrapper.findAll('button').find((b) => b.text().includes('对比测速'))
    expect(compareBtn).toBeDefined()
    await compareBtn!.trigger('click')
    await wrapper.vm.$nextTick()

    expect(latencySpy).toHaveBeenCalledTimes(2)
    expect(latencySpy).toHaveBeenCalledWith('http://127.0.0.1:7897')
    expect(latencySpy).toHaveBeenCalledWith('http://127.0.0.1:8099')
    expect(wrapper.text()).toContain('测速中...')

    resolvers.get('http://127.0.0.1:7897')!({ ok: true, cold_ms: 190, warm_mid_ms: 120 })
    await flushPromises()

    const clashCard = wrapper.find('button[title="http://127.0.0.1:7897"]')
    const shimakazeCard = wrapper.find('button[title="http://127.0.0.1:8099"]')
    expect(clashCard.text()).toContain('120 ms')
    expect(clashCard.text()).toContain('复用连接 120 ms')
    expect(clashCard.text()).toContain('首次连接 190 ms')
    expect(shimakazeCard.text()).toContain('测速中...')

    resolvers.get('http://127.0.0.1:8099')!({ ok: true, cold_ms: 310, warm_mid_ms: 205 })
    await flushPromises()

    expect(clashCard.text()).toContain('最快')
    expect(shimakazeCard.text()).toContain('205 ms')
    expect(shimakazeCard.text()).toContain('+85 ms')
    expect(shimakazeCard.text()).toContain('复用连接 205 ms')
    expect(shimakazeCard.text()).toContain('首次连接 310 ms')

    wrapper.unmount()
  })

  it('shows failure on unreachable candidate while keeping valid candidate latency visible', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [
        { name: 'Clash Verge', url: 'http://127.0.0.1:7897' },
        { name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' },
      ],
    })
    vi.spyOn(store, 'testUpstreamLatency').mockImplementation(async (proxy) => {
      if (proxy === 'http://127.0.0.1:7897') {
        return { ok: false, error: 'proxy dial timeout' }
      }
      return { ok: true, cold_ms: 180, warm_mid_ms: 95 }
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('探测本地代理'))!
      .trigger('click')
    await flushPromises()

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('对比测速'))!
      .trigger('click')
    await flushPromises()

    const clashCard = wrapper.find('button[title="http://127.0.0.1:7897"]')
    const shimakazeCard = wrapper.find('button[title="http://127.0.0.1:8099"]')
    expect(clashCard.text()).toContain('不可达')
    expect(clashCard.text()).toContain('proxy dial timeout')
    expect(shimakazeCard.text()).toContain('95 ms')
    expect(shimakazeCard.text()).not.toContain('最快')

    wrapper.unmount()
  })

  it('resets comparison results and ignores stale responses on re-detect or dismiss', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [{ name: 'Clash Verge', url: 'http://127.0.0.1:7897' }],
    })

    let resolveLate: ((val: { ok: boolean; warm_mid_ms: number }) => void) | null = null
    vi.spyOn(store, 'testUpstreamLatency').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve
        }),
    )

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const detectBtn = wrapper.findAll('button').find((b) => b.text().includes('探测本地代理'))!
    await detectBtn.trigger('click')
    await flushPromises()

    const testBtn = wrapper.findAll('button').find((b) => b.text().trim() === '测速')!
    await testBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('测速中...')

    await detectBtn.trigger('click')
    await flushPromises()

    resolveLate!({ ok: true, warm_mid_ms: 88 })
    await flushPromises()

    expect(wrapper.text()).not.toContain('88 ms')
    expect(wrapper.text()).not.toContain('测速中...')

    wrapper.unmount()
  })

  it('keeps candidate rows clickable during comparison and preserves comparison results after switching', async () => {
    const { pinia, store } = setupConnectedStore({ upstream_proxy: 'http://127.0.0.1:8099' })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [
        { name: 'Clash Verge', url: 'http://127.0.0.1:7897' },
        { name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' },
      ],
    })
    vi.spyOn(store, 'testUpstreamLatency').mockImplementation(async (proxy) => {
      if (proxy === 'http://127.0.0.1:7897') {
        return { ok: true, cold_ms: 150, warm_mid_ms: 90 }
      }
      return { ok: true, cold_ms: 260, warm_mid_ms: 180 }
    })
    const applySpy = vi.spyOn(store, 'applyConfigPatch').mockImplementation(async (patch) => {
      if (store.goConfig) {
        store.goConfig = { ...store.goConfig, ...patch }
      }
      return true
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('探测本地代理'))!
      .trigger('click')
    await flushPromises()

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('对比测速'))!
      .trigger('click')
    await flushPromises()

    const clashCard = wrapper.find('button[title="http://127.0.0.1:7897"]')
    expect(clashCard.attributes('disabled')).toBeUndefined()
    await clashCard.trigger('click')
    await flushPromises()

    expect(applySpy).toHaveBeenCalledWith({ upstream_proxy: 'http://127.0.0.1:7897' })
    expect(clashCard.text()).toContain('当前使用')
    expect(clashCard.text()).toContain('90 ms')
    expect(clashCard.text()).toContain('最快')
    expect(wrapper.find('button[title="http://127.0.0.1:8099"]').text()).toContain('+90 ms')

    wrapper.unmount()
  })

  it('shows compatibility suggestion banner for port 8099 and enables shimakaze_mode in one click', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'http://127.0.0.1:7897',
      shimakaze_mode: false,
    })
    vi.spyOn(store, 'detectUpstreamProxies').mockResolvedValue({
      ok: true,
      found: true,
      primary: 'http://127.0.0.1:7897',
      candidates: [
        { name: 'Clash Verge (Mixed Port)', url: 'http://127.0.0.1:7897' },
        { name: '岛风 GO (HTTP)', url: 'http://127.0.0.1:8099' },
      ],
    })
    let resolveCompatPatch: ((ok: boolean) => void) | null = null
    const applySpy = vi.spyOn(store, 'applyConfigPatch').mockImplementation(async (patch) => {
      if ('shimakaze_mode' in patch) {
        return new Promise<boolean>((resolve) => {
          resolveCompatPatch = (ok) => {
            if (ok && store.goConfig) {
              store.goConfig = { ...store.goConfig, ...patch }
            }
            resolve(ok)
          }
        })
      }
      if (store.goConfig) {
        store.goConfig = { ...store.goConfig, ...patch }
      }
      return true
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('探测本地代理'))!
      .trigger('click')
    await flushPromises()

    await wrapper.find('button[title="http://127.0.0.1:8099"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    const enableBtn = wrapper.findAll('button').find((b) => b.text().includes('立即开启'))
    const dismissBtn = wrapper.findAll('button').find((b) => b.text().includes('暂不开启'))
    expect(enableBtn).toBeDefined()
    expect(dismissBtn).toBeDefined()

    await enableBtn!.trigger('click')
    await wrapper.vm.$nextTick()

    // While in-flight, keep banner mounted so loading/disabled states remain visible.
    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')
    expect(enableBtn!.attributes('disabled')).toBeDefined()
    expect(dismissBtn!.attributes('disabled')).toBeDefined()
    expect(wrapper.find('[role="region"][aria-label="建议开启兼容模式（岛风 GO (8099)）"]').exists()).toBe(true)

    resolveCompatPatch!(true)
    await flushPromises()

    expect(applySpy).toHaveBeenCalledWith({ shimakaze_mode: true })
    expect(store.goConfig?.shimakaze_mode).toBe(true)
    expect(wrapper.text()).not.toContain('建议开启兼容模式')
    expect(wrapper.text()).toContain('已开启岛风 Go 兼容模式')

    wrapper.unmount()
  })

  it('dismisses compatibility suggestion until switching away and back, and supports ACGPower 8123', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'http://127.0.0.1:8099',
      shimakaze_mode: false,
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    const dismissBtn = wrapper.findAll('button').find((b) => b.text().includes('暂不开启'))
    expect(dismissBtn).toBeDefined()
    await dismissBtn!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.goConfig = createBaseConfig({ upstream_proxy: 'http://127.0.0.1:7897', shimakaze_mode: false })
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.goConfig = createBaseConfig({ upstream_proxy: 'http://127.0.0.1:8099', shimakaze_mode: false })
    await flushPromises()
    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    store.goConfig = createBaseConfig({ upstream_proxy: 'http://127.0.0.1:8123', shimakaze_mode: false })
    await flushPromises()
    expect(wrapper.text()).toContain('建议开启兼容模式（ACGPower (8123)）')

    wrapper.unmount()
  })

  it('shows suggestion for follow-system-proxy auto-detected 8099 and hides it in direct mode or non-matching URLs', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'auto',
      direct_mode: false,
      shimakaze_mode: false,
    })
    store.managedProxyState = {
      ...store.managedProxyState,
      supported: true,
      followSystemProxy: true,
      appliedMode: 'auto',
      appliedUpstreamProxy: 'http://127.0.0.1:8099',
      appliedDirectMode: false,
    }

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    store.managedProxyState = {
      ...store.managedProxyState,
      appliedMode: 'direct',
      appliedUpstreamProxy: '',
      appliedDirectMode: true,
    }
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.managedProxyState = {
      ...store.managedProxyState,
      followSystemProxy: false,
      appliedMode: 'none',
      appliedUpstreamProxy: '',
      appliedDirectMode: false,
    }
    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://127.0.0.1:7897/foo:8099',
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://127.0.0.1:80990',
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://127.0.0.1:8099',
      direct_mode: true,
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://127.0.0.1:8099',
      direct_mode: false,
      verify_upstream_tls: false,
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    store.managedProxyState = {
      ...store.managedProxyState,
      followSystemProxy: true,
      appliedMode: 'auto',
      appliedUpstreamProxy: 'http://127.0.0.1:8099',
      appliedDirectMode: true,
    }
    store.goConfig = createBaseConfig({
      upstream_proxy: 'auto',
      direct_mode: false,
      verify_upstream_tls: true,
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    wrapper.unmount()
  })

  it('keeps suggestion visible and surfaces inline error if enabling compatibility mode fails', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'http://127.0.0.1:8099',
      shimakaze_mode: false,
    })
    vi.spyOn(store, 'applyConfigPatch').mockImplementation(async () => {
      store.statusMessage = '写入配置失败'
      return false
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    const enableBtn = wrapper.findAll('button').find((b) => b.text().includes('立即开启'))
    expect(enableBtn).toBeDefined()
    await enableBtn!.trigger('click')
    await flushPromises()

    expect(store.statusMessage).toBeNull()
    expect(wrapper.text()).toContain('写入配置失败')
    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')
    expect(store.goConfig?.shimakaze_mode).toBe(false)

    wrapper.unmount()
  })

  it('does not immediately re-show banner after manually turning shimakaze_mode off on 8099', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'http://127.0.0.1:8099',
      shimakaze_mode: true,
    })
    vi.spyOn(store, 'applyConfigPatch').mockImplementation(async (patch) => {
      if (store.goConfig) {
        store.goConfig = { ...store.goConfig, ...patch }
      }
      return true
    })

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    const advancedBtn = wrapper.findAll('button').find((b) => b.text().includes('高级策略'))
    expect(advancedBtn).toBeDefined()
    await advancedBtn!.trigger('click')
    await flushPromises()

    const compatSwitch = wrapper.find('button[role="switch"][aria-label="岛风 Go 兼容模式"]')
    expect(compatSwitch.exists()).toBe(true)
    await compatSwitch.trigger('click')
    await flushPromises()

    expect(store.goConfig?.shimakaze_mode).toBe(false)
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    wrapper.unmount()
  })

  it('rolls back dismissedCompatUrl when manually turning shimakaze_mode off fails', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'http://127.0.0.1:8099',
      shimakaze_mode: true,
    })
    vi.spyOn(store, 'applyConfigPatch').mockResolvedValue(false)

    const wrapper = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('高级策略'))!
      .trigger('click')
    await flushPromises()

    await wrapper.find('button[role="switch"][aria-label="岛风 Go 兼容模式"]').trigger('click')
    await flushPromises()

    expect(store.goConfig?.shimakaze_mode).toBe(true)
    expect(wrapper.text()).not.toContain('建议开启兼容模式')

    // If an external config update later sets shimakaze_mode=false, the banner should reappear.
    store.goConfig = createBaseConfig({ upstream_proxy: 'http://127.0.0.1:8099', shimakaze_mode: false })
    await flushPromises()
    expect(wrapper.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    wrapper.unmount()
  })

  it('retains dismissed compatibility banner across card unmount/remount and only matches loopback hosts', async () => {
    const { pinia, store } = setupConnectedStore({
      upstream_proxy: 'http://localhost:8099',
      shimakaze_mode: false,
    })

    const firstMount = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })
    expect(firstMount.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    const dismissBtn = firstMount.findAll('button').find((b) => b.text().includes('暂不开启'))
    expect(dismissBtn).toBeDefined()
    await dismissBtn!.trigger('click')
    await flushPromises()
    expect(firstMount.text()).not.toContain('建议开启兼容模式')
    firstMount.unmount()

    // Simulates switching away from AcceleratorTab and back within the same session
    const secondMount = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })
    expect(secondMount.text()).not.toContain('建议开启兼容模式')
    secondMount.unmount()

    // Changing upstream while unmounted clears stale dismissal on next mount
    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://127.0.0.1:7897',
      shimakaze_mode: false,
    })
    const thirdMount = mount(ProxyStrategyCard, {
      global: { plugins: [pinia] },
    })
    expect(thirdMount.text()).not.toContain('建议开启兼容模式')
    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://localhost:8099',
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(thirdMount.text()).toContain('建议开启兼容模式（岛风 GO (8099)）')

    // IPv6 loopback on 8123 still triggers ACGPower compatibility suggestion
    store.goConfig = createBaseConfig({
      upstream_proxy: 'http://[::1]:8123',
      shimakaze_mode: false,
    })
    await flushPromises()
    expect(thirdMount.text()).toContain('建议开启兼容模式（ACGPower (8123)）')

    // Non-loopback LAN/remote proxies on 8099/8123 must not suggest weakening TLS verification
    for (const remoteUrl of ['http://192.168.1.10:8123', 'http://proxy.example.com:8099']) {
      store.goConfig = createBaseConfig({
        upstream_proxy: remoteUrl,
        shimakaze_mode: false,
      })
      await flushPromises()
      expect(thirdMount.text()).not.toContain('建议开启兼容模式')
    }

    thirdMount.unmount()
  })
})
