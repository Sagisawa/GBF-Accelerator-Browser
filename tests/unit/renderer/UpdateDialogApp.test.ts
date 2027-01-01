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

  it('renders PATCH badge and friendly label for layered portable updates, pulses on verifying, and excludes manifests from direct links', async () => {
    let pushSnapshot!: (s: UpdateDialogSnapshot) => void
    const patchSnapshot = buildSnapshot({
      state: {
        ...buildSnapshot().state,
        phase: 'available',
        canAutoInstall: false,
        installMode: 'portable',
        selectedAsset: {
          name: 'portable-manifest-electron45.8.3.json',
          url: 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.9.0/portable-manifest-electron45.8.3.json',
          size: 184533,
          sha256: 'b'.repeat(64),
          kind: 'win-portable-manifest',
          electronVersion: '45.8.3',
        },
        availableAssets: [
          {
            name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
            url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip',
            size: 170_000_000,
            sha256: 'a'.repeat(64),
            kind: 'win-zip',
          },
        ],
      },
    })
    window.updateDialog = {
      getSnapshot: vi.fn(async () => patchSnapshot),
      onSnapshot: vi.fn((cb) => {
        pushSnapshot = cb
        return () => {}
      }),
      performAction: vi.fn(async () => ({ ok: true })),
    }

    wrapper = mount(UpdateDialogApp)
    await flushPromises()

    expect(wrapper.text()).toContain('PATCH')
    expect(wrapper.text()).toContain('轻量增量更新')
    expect(wrapper.text()).not.toContain('portable-manifest-electron45.8.3.json')

    // Direct links drawer only lists standalone full packages.
    const toggleBtn = wrapper.findAll('button').find((b) => b.text().includes('下载'))
    expect(toggleBtn).toBeDefined()
    await toggleBtn!.trigger('click')
    expect(wrapper.text()).toContain('GBF-Accelerator-Browser-1.9.0-win.zip')
    expect(wrapper.text()).not.toContain('portable-manifest-electron45.8.3.json')

    // Verifying stage pulses at 100% width with verifying status text.
    pushSnapshot({
      ...patchSnapshot,
      state: {
        ...patchSnapshot.state,
        phase: 'downloading',
        stageNote: 'verifying',
        progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
      },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('正在校验增量更新清单')
    const progressFill = wrapper.get('.bg-sky-500')
    expect(progressFill.classes()).toContain('animate-pulse')
    expect(progressFill.attributes('style')).toContain('width: 100%')
  })

  it('shows macOS-specific incremental patch title and hint without mentioning Windows data dir', async () => {
    const macSnapshot = buildSnapshot({
      state: {
        ...buildSnapshot().state,
        phase: 'downloaded',
        platform: 'darwin',
        canAutoInstall: false,
        installMode: 'portable',
        selectedAsset: {
          name: 'portable-manifest-darwin-universal-electron45.8.3.json',
          url: 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.9.0/portable-manifest-darwin-universal-electron45.8.3.json',
          size: 184533,
          sha256: 'b'.repeat(64),
          kind: 'mac-portable-manifest',
          electronVersion: '45.8.3',
        },
      },
    })
    window.updateDialog = {
      getSnapshot: vi.fn(async () => macSnapshot),
      onSnapshot: vi.fn(() => () => {}),
      performAction: vi.fn(async () => ({ ok: true })),
    }

    wrapper = mount(UpdateDialogApp)
    await flushPromises()

    expect(wrapper.text()).toContain('原地更新应用并保留账号与设置')
    expect(wrapper.text()).toContain('原地更新应用资源并完成本地签名校验')
    expect(wrapper.text()).not.toContain('data 目录')
    expect(wrapper.text()).not.toContain('data 数据目录')
  })
})
