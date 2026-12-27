// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { translate } from '@shared/i18n'
import { useShellStore } from '@renderer/stores/shellStore'
import CacheControlCard from '@renderer/views/accelerator/CacheControlCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('CacheControlCard.vue cache directory risk banner', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.restoreAllMocks()
  })

  it('shows install-dir risk banner, triggers migration preview/execution, and clears once switched', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      detectedCacheDir: 'D:\\GBF Accelerator Browser',
    }

    const recommendedDir = 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https'
    vi.spyOn(store, 'refreshCacheTaskStatus').mockResolvedValue(null)
    vi.spyOn(store, 'checkCacheDirAccess').mockImplementation(async (dir) => {
      if (dir === 'D:\\GBF Accelerator Browser') {
        return {
          path: dir,
          exists: true,
          readable: true,
          writable: true,
          risk: {
            kind: 'inside-nsis-install-dir',
            installDir: 'D:\\GBF Accelerator Browser',
            recommendedDir,
          },
        }
      }
      return {
        path: dir ?? '',
        exists: true,
        readable: true,
        writable: true,
      }
    })
    const pickMigrateSpy = vi.spyOn(store, 'pickAndPrepareCacheMigration').mockResolvedValue()
    const startMigrateSpy = vi
      .spyOn(store, 'startCacheDirSwitchOrMigrate')
      .mockImplementation(async (nextDir) => {
        store.pendingCacheMigration = {
          ok: true,
          canMigrate: true,
          sourceDir: 'D:\\GBF Accelerator Browser',
          targetDir: nextDir,
          entries: ['assets', '.gbf_cache'],
          totalFiles: 12,
          totalBytes: 4096,
          sameVolume: false,
          targetHasExistingCache: false,
        }
      })
    const execMigrateSpy = vi
      .spyOn(store, 'executeCacheMigration')
      .mockImplementation(async (nextDir, mode) => {
        store.pendingCacheMigration = null
        store.engineInfo = {
          ...store.engineInfo,
          detectedCacheDir: nextDir,
        }
        return { ok: true, mode, newDir: nextDir }
      })

    wrapper = mount(CacheControlCard, { global: { plugins: [pinia] } })
    await flushPromises()

    const banner = wrapper.get('[data-testid="cache-dir-risk-banner"]')
    expect(banner.text()).toContain('D:\\GBF Accelerator Browser')
    expect(banner.text()).toContain(recommendedDir)

    await wrapper.get('[data-testid="cache-dir-risk-select-btn"]').trigger('click')
    expect(pickMigrateSpy).toHaveBeenCalledTimes(1)

    // Clicking "Migrate to Safe Default" opens the confirmation panel with file summary
    await wrapper.get('[data-testid="cache-dir-risk-default-btn"]').trigger('click')
    await flushPromises()
    expect(startMigrateSpy).toHaveBeenCalledWith(recommendedDir)
    const confirmPanel = wrapper.get('[data-testid="cache-migration-confirm"]')
    expect(confirmPanel.text()).toContain(recommendedDir)
    expect(confirmPanel.text()).toContain('assets / .gbf_cache')

    // Confirming "Migrate & Switch" runs migration and clears risk banner
    await wrapper.get('[data-testid="cache-migration-move-btn"]').trigger('click')
    await flushPromises()
    expect(execMigrateSpy).toHaveBeenCalledWith(recommendedDir, 'migrate')
    expect(wrapper.find('[data-testid="cache-dir-risk-banner"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="cache-migration-confirm"]').exists()).toBe(false)
  })

  it('clears stale pendingCacheMigration when activeCacheDir changes externally', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.engineInfo = {
      ...store.engineInfo,
      mode: 'spawned',
      detectedCacheDir: 'D:\\GBF Accelerator Browser',
    }
    store.pendingCacheMigration = {
      ok: true,
      canMigrate: true,
      sourceDir: 'D:\\GBF Accelerator Browser',
      targetDir: 'D:\\SafeCache',
      entries: ['assets'],
      totalFiles: 5,
      totalBytes: 1024,
      sameVolume: true,
      targetHasExistingCache: false,
    }
    vi.spyOn(store, 'refreshCacheTaskStatus').mockResolvedValue(null)
    vi.spyOn(store, 'checkCacheDirAccess').mockResolvedValue({
      path: 'D:\\GBF Accelerator Browser',
      exists: true,
      readable: true,
      writable: true,
    })

    wrapper = mount(CacheControlCard, { global: { plugins: [pinia] } })
    await flushPromises()
    expect(wrapper.find('[data-testid="cache-migration-confirm"]').exists()).toBe(true)

    // External switch (e.g. auto-detect or another window) clears stale pending confirmation
    store.engineInfo = {
      ...store.engineInfo,
      detectedCacheDir: 'D:\\ACGPower\\cache\\gbf\\https',
    }
    await flushPromises()
    expect(store.pendingCacheMigration).toBeNull()
    expect(wrapper.find('[data-testid="cache-migration-confirm"]').exists()).toBe(false)
  })

  it('interpolates install_dir and recommended_dir into cacheFeedback when applyCacheDirChange is blocked', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const installDir = 'D:\\GBF Accelerator Browser'
    const recommendedDir = 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https'

    const prevShell = window.gbfShell
    window.gbfShell = {
      ...(prevShell ?? {}),
      controlRequest: vi.fn(async () => ({
        ok: false,
        status: 400,
        data: {
          ok: false,
          code: 'ERR_CACHE_DIR_IN_INSTALL_DIR',
          validation_code: 'ERR_CACHE_DIR_IN_INSTALL_DIR',
          install_dir: installDir,
          recommended_dir: recommendedDir,
        },
      })),
    } as unknown as typeof window.gbfShell

    try {
      await store.applyCacheDirChange(installDir)
      expect(store.cacheFeedback?.tone).toBe('rose')
      expect(store.cacheFeedback?.text).toContain(installDir)
      expect(store.cacheFeedback?.text).toContain(recommendedDir)
      expect(store.cacheFeedback?.text).not.toContain('{installDir}')
      expect(store.cacheFeedback?.text).not.toContain('{recommendedDir}')
    } finally {
      window.gbfShell = prevShell
    }
  })

  it('deduplicates concurrent checkCacheDirAccess IPC calls for the same path and re-probes after settlement', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    let resolveFirst!: (val: { path: string; exists: boolean; readable: boolean; writable: boolean }) => void
    const ipcSpy = vi.fn(
      () =>
        new Promise<{ path: string; exists: boolean; readable: boolean; writable: boolean }>(
          (resolve) => {
            resolveFirst = resolve
          },
        ),
    )

    const prevShell = window.gbfShell
    window.gbfShell = {
      ...(prevShell ?? {}),
      checkCacheDirAccess: ipcSpy,
    } as unknown as typeof window.gbfShell

    try {
      const p1 = store.checkCacheDirAccess('D:\\GBF-Cache')
      const p2 = store.checkCacheDirAccess('D:\\GBF-Cache')
      expect(ipcSpy).toHaveBeenCalledTimes(1)

      resolveFirst({ path: 'D:\\GBF-Cache', exists: true, readable: true, writable: true })
      const [r1, r2] = await Promise.all([p1, p2])
      expect(r1).toEqual(r2)

      // Once settled, a subsequent explicit check runs fresh
      ipcSpy.mockResolvedValueOnce({
        path: 'D:\\GBF-Cache',
        exists: true,
        readable: true,
        writable: false,
      })
      const r3 = await store.checkCacheDirAccess('D:\\GBF-Cache')
      expect(ipcSpy).toHaveBeenCalledTimes(2)
      expect(r3.writable).toBe(false)
    } finally {
      window.gbfShell = prevShell
    }
  })
})
