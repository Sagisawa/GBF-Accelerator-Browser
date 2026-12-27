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

  it('shows install-dir risk banner with open, select, and safe-default recovery actions, and clears once switched', async () => {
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
    const openSpy = vi.spyOn(store, 'openCacheFolder').mockResolvedValue()
    const pickSpy = vi.spyOn(store, 'pickAndApplyCacheDir').mockResolvedValue()
    const applySpy = vi.spyOn(store, 'applyCacheDirChange').mockImplementation(async (nextDir) => {
      store.engineInfo = {
        ...store.engineInfo,
        detectedCacheDir: nextDir,
      }
    })

    wrapper = mount(CacheControlCard, { global: { plugins: [pinia] } })
    await flushPromises()

    const banner = wrapper.get('[data-testid="cache-dir-risk-banner"]')
    expect(banner.text()).toContain('D:\\GBF Accelerator Browser')
    expect(banner.text()).toContain(recommendedDir)

    await wrapper.get('[data-testid="cache-dir-risk-open-btn"]').trigger('click')
    expect(openSpy).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="cache-dir-risk-select-btn"]').trigger('click')
    expect(pickSpy).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="cache-dir-risk-default-btn"]').trigger('click')
    await flushPromises()
    expect(applySpy).toHaveBeenCalledWith(recommendedDir)
    expect(wrapper.find('[data-testid="cache-dir-risk-banner"]').exists()).toBe(false)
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
