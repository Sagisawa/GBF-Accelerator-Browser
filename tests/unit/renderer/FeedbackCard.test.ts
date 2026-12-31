// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import type {
  FeedbackCopyResult,
  FeedbackExportDiagnosticsResult,
  FeedbackOpenResult,
} from '@shared/feedback'
import {
  APP_FEEDBACK_EMAIL,
  APP_QQ_GROUP_NUMBER,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
} from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import FeedbackCard from '@renderer/views/settings/FeedbackCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('FeedbackCard.vue', () => {
  const mockShell = {
    setEngineLogStreamActive: vi.fn(),
    patchAppSettings: vi.fn(
      async (_group: string, patch: Partial<AppSettings>): Promise<AppSettings> => ({
        ...DEFAULT_APP_SETTINGS,
        ...patch,
      }),
    ),
    openFeedbackTarget: vi.fn(async (): Promise<FeedbackOpenResult> => ({ ok: true })),
    copyFeedbackEnvSummary: vi.fn(
      async (): Promise<FeedbackCopyResult> => ({ ok: true, text: 'App: v1.10.0' }),
    ),
    copyFeedbackContact: vi.fn(
      async (): Promise<FeedbackCopyResult> => ({ ok: true, text: APP_FEEDBACK_EMAIL }),
    ),
    exportFeedbackDiagnostics: vi.fn(
      async (): Promise<FeedbackExportDiagnosticsResult> => ({
        ok: true,
        canceled: false,
        path: 'C:\\Users\\demo\\Downloads\\gbf-debug-2026.json',
      }),
    ),
    revealFeedbackDiagnosticsFile: vi.fn(async (): Promise<FeedbackOpenResult> => ({ ok: true })),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    ;(window as unknown as { gbfShell: typeof mockShell }).gbfShell = mockShell
  })

  afterEach(() => {
    vi.useRealTimers()
    delete (window as unknown as { gbfShell?: unknown }).gbfShell
  })

  it('shows all channels in zh locale and hides QQ/NGA regional channels in en and ja locales', async () => {
    vi.useFakeTimers()
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings.language = 'zh'

    const wrapper = mount(FeedbackCard, { global: { plugins: [pinia] } })

    expect(wrapper.text()).toContain(APP_FEEDBACK_EMAIL)
    expect(wrapper.text()).toContain(APP_QQ_GROUP_NUMBER)
    expect(wrapper.text()).toContain('ngabbs.com · tid=48001125')

    await wrapper.get('[data-testid="feedback-github-bug-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.openFeedbackTarget).toHaveBeenLastCalledWith('github-bug')

    await wrapper.get('[data-testid="feedback-github-feature-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.openFeedbackTarget).toHaveBeenLastCalledWith('github-feature')

    await wrapper.get('[data-testid="feedback-open-email-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.openFeedbackTarget).toHaveBeenLastCalledWith('email')

    await wrapper.get('[data-testid="feedback-open-nga-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.openFeedbackTarget).toHaveBeenLastCalledWith('nga-thread')
    expect(mockShell.openFeedbackTarget).toHaveBeenCalledTimes(4)

    await wrapper.get('[data-testid="feedback-copy-summary-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.copyFeedbackEnvSummary).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="feedback-copy-summary-btn"]').text()).toContain(
      translate('zh', 'settings.feedback.copiedBtn'),
    )

    vi.advanceTimersByTime(1700)
    await nextTick()
    expect(wrapper.get('[data-testid="feedback-copy-summary-btn"]').text()).toContain(
      translate('zh', 'settings.feedback.copySummaryBtn'),
    )

    await wrapper.get('[data-testid="feedback-copy-email-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.copyFeedbackContact).toHaveBeenCalledWith('email')

    await wrapper.get('[data-testid="feedback-copy-qq-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.copyFeedbackContact).toHaveBeenCalledWith('qq-group')

    await wrapper.get('[data-testid="feedback-copy-nga-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.copyFeedbackContact).toHaveBeenCalledWith('nga-thread')

    // Switching to en or ja hides regional Chinese-only channels while keeping Email & GitHub
    store.appSettings.language = 'en'
    await nextTick()
    expect(wrapper.find('[data-testid="feedback-copy-email-btn"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-copy-qq-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-copy-nga-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-open-nga-btn"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(APP_QQ_GROUP_NUMBER)
    expect(wrapper.text()).not.toContain('ngabbs.com')

    store.appSettings.language = 'ja'
    await nextTick()
    expect(wrapper.find('[data-testid="feedback-copy-email-btn"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-copy-qq-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-open-nga-btn"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('exports redacted diagnostics, reveals the folder, and toggles integrated Debug Mode', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, platform: 'darwin' }

    const wrapper = mount(FeedbackCard, { global: { plugins: [pinia] } })

    expect(wrapper.find('[data-settings-section="debug-mode"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-debug-active-badge"]').exists()).toBe(false)

    // Toggle Debug Mode on inside FeedbackCard (exercises full store -> gbfShell.patchAppSettings flow)
    await wrapper.get('[data-settings-section="debug-mode"] button[role="switch"]').trigger('click')
    await flushPromises()
    expect(mockShell.patchAppSettings).toHaveBeenCalledWith('general', { debugMode: true })
    expect(store.appSettings.debugMode).toBe(true)
    expect(wrapper.find('[data-testid="feedback-debug-active-badge"]').exists()).toBe(true)

    await wrapper.get('[data-testid="feedback-export-diagnostics-btn"]').trigger('click')
    await flushPromises()
    expect(mockShell.exportFeedbackDiagnostics).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="feedback-notice"]').text()).toContain('gbf-debug-2026.json')

    const revealBtn = wrapper.get('[data-testid="feedback-reveal-diagnostics-btn"]')
    expect(revealBtn.text()).toContain(translate('zh', 'settings.feedback.revealInFinderBtn'))
    await revealBtn.trigger('click')
    await flushPromises()
    expect(mockShell.revealFeedbackDiagnosticsFile).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('ignores canceled diagnostics export and surfaces error notices on failure', async () => {
    mockShell.exportFeedbackDiagnostics.mockResolvedValueOnce({
      ok: false,
      canceled: true,
    })
    mockShell.openFeedbackTarget.mockResolvedValueOnce({
      ok: false,
      error: 'Browser launch failed',
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(FeedbackCard, { global: { plugins: [pinia] } })

    await wrapper.get('[data-testid="feedback-export-diagnostics-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="feedback-notice"]').exists()).toBe(false)

    await wrapper.get('[data-testid="feedback-github-bug-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="feedback-notice"]').text()).toContain('Browser launch failed')

    // Subsequent successful action clears stale error notice
    await wrapper.get('[data-testid="feedback-copy-summary-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="feedback-notice"]').exists()).toBe(false)

    // Rejected IPC promises are caught and surfaced as an error notice without unhandled rejection
    mockShell.openFeedbackTarget.mockRejectedValueOnce(new Error('IPC channel closed'))
    await wrapper.get('[data-testid="feedback-open-email-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="feedback-notice"]').text()).toContain('IPC channel closed')

    wrapper.unmount()
  })
})
