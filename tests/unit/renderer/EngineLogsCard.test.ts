// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import EngineLogsCard from '@renderer/views/accelerator/EngineLogsCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('EngineLogsCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('filters logs by All / Warn+ / Error across the full queue and displays level counts', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.logs = [
      { _seq: 1, time: '10:00:01', level: 'INFO', msg: 'Engine started' },
      { _seq: 2, time: '10:00:02', level: 'WARN', msg: 'Upstream slow' },
      { _seq: 3, time: '10:00:03', level: 'ERROR', msg: 'TLS handshake failed' },
    ]

    const wrapper = mount(EngineLogsCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.findAll('[data-testid="engine-log-row"]')).toHaveLength(3)
    expect(wrapper.get('[data-testid="logs-filter-warn"]').text()).toContain('2')
    expect(wrapper.get('[data-testid="logs-filter-error"]').text()).toContain('1')

    await wrapper.get('[data-testid="logs-filter-warn"]').trigger('click')
    await nextTick()
    const warnRows = wrapper.findAll('[data-testid="engine-log-row"]')
    expect(warnRows).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Engine started')
    expect(wrapper.text()).toContain('Upstream slow')
    expect(wrapper.text()).toContain('TLS handshake failed')

    await wrapper.get('[data-testid="logs-filter-error"]').trigger('click')
    await nextTick()
    const errorRows = wrapper.findAll('[data-testid="engine-log-row"]')
    expect(errorRows).toHaveLength(1)
    expect(wrapper.text()).toContain('TLS handshake failed')
    expect(wrapper.text()).not.toContain('Upstream slow')

    // Auto-scroll toggle switches pressed state cleanly
    const autoScrollBtn = wrapper.get('[data-testid="logs-autoscroll-toggle"]')
    expect(autoScrollBtn.attributes('aria-pressed')).toBe('true')
    await autoScrollBtn.trigger('click')
    expect(autoScrollBtn.attributes('aria-pressed')).toBe('false')

    wrapper.unmount()
  })

  it('copies visible filtered logs to clipboard and shows confirmation label', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.logs = [
      { _seq: 1, time: '10:00:01', level: 'INFO', msg: 'Boot ok' },
      { _seq: 2, time: '10:00:02', level: 'ERROR', msg: 'Proxy timeout' },
    ]

    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const wrapper = mount(EngineLogsCard, {
      global: { plugins: [pinia] },
    })

    await wrapper.get('[data-testid="logs-filter-error"]').trigger('click')
    await nextTick()

    const copyBtn = wrapper.get('[data-testid="logs-copy-btn"]')
    await copyBtn.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('[10:00:02] [ERROR] Proxy timeout')
    expect(copyBtn.text()).toContain(translate('zh', 'accelerator.logsCopied'))

    wrapper.unmount()
  })

  it('keeps card non-shrinking inside vertical scroll panels and renders log box without double padding', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(EngineLogsCard, {
      global: { plugins: [pinia] },
    })

    const card = wrapper.find('section')
    expect(card.classes()).toContain('shrink-0')
    expect(card.classes()).not.toContain('flex-1')

    const scrollBox = wrapper.get('[data-testid="logs-scroll-container"]')
    expect(scrollBox.classes()).toContain('soft-tile')
    expect(scrollBox.classes()).toContain('overflow-y-auto')
    expect(scrollBox.element.parentElement).toBe(card.element)

    wrapper.unmount()
  })
})
