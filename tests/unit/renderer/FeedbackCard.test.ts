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
import { APP_FEEDBACK_EMAIL, APP_QQ_GROUP_NUMBER } from '@shared/types'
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
    patchAppSettings: vi.fn(async (_group: string, patch: Record<string, unknown>) => ({
      ...patch,
    })),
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

  it('triggers GitHub bug/feature links, email, and contact copy actions with visual feedback', async () => {
    vi.useFakeTimers()
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings.language = 'en'

    const wrapper = mount(FeedbackCard, { global: { plugins: [pinia] } })

    expect(wrapper.text()).toContain(APP_FEEDBACK_EMAIL)
    expect(wrapper.text()).toContain(APP_QQ_GROUP_NUMBER)
    expect(wrapper.text()).toContain('ngabbs.com · tid=48001125')
    // Non-zh UI shows Chinese channel badge
    expect(wrapper.text()).toContain(translate('zh', 'settings.feedback.chineseChannelBadge'))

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

    wrapper.unmount()
  })

  it('exports redacted diagnostics, reveals the folder, and toggles integrated Debug Mode', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appMeta = { ...store.appMeta, platform: 'darwin' }
    const patchSpy = vi.spyOn(store, 'patchGeneralSettings').mockImplementation(async (patch) => {
      if (patch.debugMode !== undefined) {
        store.appSettings.debugMode = patch.debugMode
      }
      return store.appSettings
    })

    const wrapper = mount(FeedbackCard, { global: { plugins: [pinia] } })

    expect(wrapper.find('[data-settings-section="debug-mode"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-debug-active-badge"]').exists()).toBe(false)

    // Toggle Debug Mode on inside FeedbackCard
    await wrapper.get('[data-settings-section="debug-mode"] button[role="switch"]').trigger('click')
    await flushPromises()
    expect(patchSpy).toHaveBeenCalledWith({ debugMode: true })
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
    await wrapper.get('[data-testid="feedback-open-nga-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="feedback-notice"]').text()).toContain('IPC channel closed')

    wrapper.unmount()
  })
})
