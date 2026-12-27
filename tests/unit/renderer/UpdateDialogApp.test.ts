// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { UpdateDialogSnapshot } from '@shared/types'
import UpdateDialogApp from '@renderer/views/UpdateDialogApp.vue'

describe('UpdateDialogApp.vue cache directory risk warning', () => {
  let wrapper: VueWrapper | null = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    delete (window as unknown as { updateDialog?: unknown }).updateDialog
  })

  function buildSnapshot(overrides?: Partial<UpdateDialogSnapshot>): UpdateDialogSnapshot {
    return {
      state: {
        phase: 'downloaded',
        currentVersion: '1.8.0',
        availableVersion: '1.9.0',
        releaseDate: '2026-12-27T00:00:00Z',
        releaseNotes: '- Fixes',
        progress: { percent: 100, transferred: 100, total: 100, bytesPerSecond: 0 },
        canAutoInstall: true,
        installMode: 'nsis',
        selectedAsset: null,
        availableAssets: [],
        platform: 'win32',
        downloadedFilePath: null,
        canOpenDownloadedFile: false,
        stageNote: null,
        isPackaged: true,
        dismissed: false,
        lastCheckedAt: Date.now(),
        error: null,
      },
      theme: 'light',
      language: 'zh',
      cacheDirRisk: null,
      ...overrides,
    }
  }

  it('shows warning banner for NSIS update when cache is inside install directory and hides it when safe', async () => {
    let pushSnapshot!: (s: UpdateDialogSnapshot) => void
    const riskySnapshot = buildSnapshot({
      cacheDirRisk: {
        kind: 'inside-nsis-install-dir',
        installDir: 'D:\\GBF Accelerator Browser',
        recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https',
      },
    })
    window.updateDialog = {
      getSnapshot: vi.fn(async () => riskySnapshot),
      onSnapshot: vi.fn((cb) => {
        pushSnapshot = cb
        return () => {}
      }),
      performAction: vi.fn(async () => ({ ok: true })),
    }

    wrapper = mount(UpdateDialogApp)
    await flushPromises()

    const banner = wrapper.get('[data-testid="update-cache-risk-banner"]')
    expect(banner.text()).toContain('D:\\GBF Accelerator Browser')
    expect(banner.text()).toContain('C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https')

    // Clearing risk hides the banner live
    pushSnapshot(buildSnapshot({ cacheDirRisk: null }))
    await flushPromises()
    expect(wrapper.find('[data-testid="update-cache-risk-banner"]').exists()).toBe(false)
  })

  it('shows portable managed-dir warning for portable updates and hides it for non-destructive portable-root', async () => {
    let pushSnapshot!: (s: UpdateDialogSnapshot) => void
    const portableManagedSnapshot = buildSnapshot({
      state: {
        ...buildSnapshot().state,
        canAutoInstall: false,
        installMode: 'portable',
      },
      cacheDirRisk: {
        kind: 'inside-portable-managed-dir',
        installDir: 'D:\\Portable',
        recommendedDir: 'D:\\Portable\\data\\cache\\gbf\\https',
      },
    })
    window.updateDialog = {
      getSnapshot: vi.fn(async () => portableManagedSnapshot),
      onSnapshot: vi.fn((cb) => {
        pushSnapshot = cb
        return () => {}
      }),
      performAction: vi.fn(async () => ({ ok: true })),
    }

    wrapper = mount(UpdateDialogApp)
    await flushPromises()

    const banner = wrapper.get('[data-testid="update-cache-risk-banner"]')
    expect(banner.text()).toContain('D:\\Portable\\data\\cache\\gbf\\https')

    pushSnapshot({
      ...portableManagedSnapshot,
      cacheDirRisk: {
        kind: 'portable-install-root',
        installDir: 'D:\\Portable',
        recommendedDir: 'D:\\Portable\\data\\cache\\gbf\\https',
      },
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="update-cache-risk-banner"]').exists()).toBe(false)
  })
})
