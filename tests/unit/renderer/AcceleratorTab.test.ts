// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import AcceleratorTab from '@renderer/views/AcceleratorTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('AcceleratorTab.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('color-codes API P50 by latency threshold, provides P95/P99 tooltip, and renders sparkline after 2 samples', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo.mode = 'spawned'
    store.runtimeStatus = {
      telemetry: {
        percentiles: {
          p50_ms: 120,
          p95_ms: 210,
          p99_ms: 340,
          samples: 10,
        },
      },
    }

    const wrapper = mount(AcceleratorTab, {
      global: {
        plugins: [pinia],
        stubs: {
          CacheControlCard: true,
          ProxyStrategyCard: true,
          EngineLogsCard: true,
        },
      },
    })

    const tile = wrapper.get('[data-testid="accel-api-p50-tile"]')
    const val = wrapper.get('[data-testid="accel-api-p50-value"]')
    expect(val.text()).toBe('120 ms')
    expect(val.classes()).toContain('text-sys-green')
    expect(tile.attributes('title')).toBe(
      translate('zh', 'accelerator.apiP50Tip', { p50: 120, p95: 210, p99: 340, samples: 10 }),
    )
    expect(wrapper.find('[data-testid="accel-p50-sparkline"]').exists()).toBe(false)

    // Second sample pushes history length >= 2 and switches tone to amber
    store.runtimeStatus = {
      telemetry: {
        percentiles: {
          p50_ms: 420,
          p95_ms: 610,
          p99_ms: 820,
          samples: 15,
        },
      },
    }
    await nextTick()
    expect(val.text()).toBe('420 ms')
    expect(val.classes()).toContain('text-sys-amber')
    expect(wrapper.find('[data-testid="accel-p50-sparkline"]').exists()).toBe(true)

    // High latency switches tone to red
    store.runtimeStatus = {
      telemetry: {
        percentiles: {
          p50_ms: 750,
          p95_ms: 980,
          p99_ms: 1200,
          samples: 20,
        },
      },
    }
    await nextTick()
    expect(val.classes()).toContain('text-sys-red')

    wrapper.unmount()
  })

  it('shows accurate CA pinning text and tooltip for unverified spawned, verified spawned, and attached modes', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo.mode = 'spawned'
    store.engineInfo.caFingerprint256 = null

    const wrapper = mount(AcceleratorTab, {
      global: {
        plugins: [pinia],
        stubs: {
          CacheControlCard: true,
          ProxyStrategyCard: true,
          EngineLogsCard: true,
        },
      },
    })

    const caLabel = translate('zh', 'accelerator.caPinningLabel')
    const getCaTile = () =>
      wrapper.findAll('div').find((el) => el.attributes('title') && el.text().includes(caLabel))!

    expect(getCaTile().text()).toContain(translate('zh', 'accelerator.caUnverified'))
    expect(getCaTile().attributes('title')).toBe(translate('zh', 'accelerator.caMissingTip'))
    expect(wrapper.find('[data-testid="accel-ca-retry-btn"]').exists()).toBe(true)

    const repinSpy = vi.spyOn(store, 'reconnectEngineAndRepin').mockImplementation(async () => {
      store.repinError = 'CA fetch timeout'
      return { ok: false, info: store.engineInfo, error: 'CA fetch timeout' }
    })
    await wrapper.get('[data-testid="accel-ca-retry-btn"]').trigger('click')
    await nextTick()
    expect(repinSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="accel-ca-retry-error"]').text()).toContain('CA fetch timeout')

    store.engineInfo.caFingerprint256 = '0123456789abcdef0123456789abcdef'
    store.repinError = null
    await nextTick()
    expect(wrapper.find('[data-testid="accel-ca-retry-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="accel-ca-retry-error"]').exists()).toBe(false)
    expect(getCaTile().text()).toContain(translate('zh', 'accelerator.caTrustedInApp'))
    expect(getCaTile().text()).toContain('0123456789abcd…')
    expect(getCaTile().attributes('title')).toBe(translate('zh', 'accelerator.caSpawnedTip'))

    store.engineInfo.mode = 'attached'
    await nextTick()
    expect(getCaTile().attributes('title')).toBe('SHA-256: 0123456789abcdef0123456789abcdef')

    wrapper.unmount()
  })

  it('renders the 2x2 cache action grid with Escape-cancelable UiConfirmAction for destructive actions', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo.mode = 'spawned'
    vi.spyOn(store, 'refreshCacheTaskStatus').mockResolvedValue(null)
    const clearSpy = vi.spyOn(store, 'clearEngineCache').mockResolvedValue(true)

    const wrapper = mount(AcceleratorTab, {
      global: {
        plugins: [pinia],
        stubs: {
          NetworkHealthCheckCard: true,
          ProxyStrategyCard: true,
          EngineLogsCard: true,
        },
      },
    })

    expect(wrapper.text()).toContain(translate('zh', 'accelerator.clearRam'))
    expect(wrapper.text()).toContain(translate('zh', 'accelerator.auditRepair'))
    expect(wrapper.text()).toContain(translate('zh', 'accelerator.slimOld'))
    const clearAllBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'accelerator.clearAll'))!
    expect(clearAllBtn).toBeDefined()
    await clearAllBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    expect(clearSpy).not.toHaveBeenCalled()

    // Escape closes confirmation safely without clearing cache
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(clearSpy).not.toHaveBeenCalled()

    // Re-open and confirm clears all cache
    await clearAllBtn.trigger('click')
    await nextTick()
    await wrapper.get('[data-confirm-accept="true"]').trigger('click')
    expect(clearSpy).toHaveBeenCalledWith(false)

    wrapper.unmount()
  })
})
