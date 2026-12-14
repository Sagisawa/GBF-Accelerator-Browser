// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { translate } from '@shared/i18n'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import UserscriptsCard from '@renderer/views/settings/UserscriptsCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('UserscriptsCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('hides the userscript controls when masterEnabled is false and shows them when enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })
    store.userscriptStatus = reactive({
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: [
        {
          id: '0123456789abcdef',
          fileName: 'test.user.js',
          sourcePath: null,
          sourceUrl: 'https://example.com/test.user.js',
          enabled: true,
          meta: {
            name: 'Demo Script',
            version: '1.0.0',
            description: 'Demo',
            author: '',
            namespace: '',
            matches: [],
            includes: [],
            excludes: [],
            grants: [],
            connects: [],
            requires: [],
            runAt: 'document-idle',
          },
          effectiveMatches: ['https://game.granbluefantasy.jp/*'],
          warnings: [],
          sizeBytes: 100,
          updatedAt: 1,
        },
      ],
      error: null,
    })

    const wrapper = mount(UserscriptsCard, {
      global: { plugins: [pinia] },
    })

    const urlPlaceholder = translate('zh', 'settings.userscripts.urlPlaceholder')
    const toolbarLabel = translate('zh', 'settings.userscripts.toolbarButton')

    expect(wrapper.find(`input[placeholder="${urlPlaceholder}"]`).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Demo Script')
    expect(wrapper.text()).not.toContain(toolbarLabel)

    store.userscriptStatus.masterEnabled = true
    await wrapper.vm.$nextTick()

    expect(wrapper.find(`input[placeholder="${urlPlaceholder}"]`).exists()).toBe(true)
    expect(wrapper.text()).toContain('Demo Script')
    expect(wrapper.text()).toContain(toolbarLabel)

    store.userscriptStatus.masterEnabled = false
    await wrapper.vm.$nextTick()

    expect(wrapper.find(`input[placeholder="${urlPlaceholder}"]`).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Demo Script')
  })

  it('acknowledges risk when enabling, displays source/permissions/badges, and triggers reloadAll, clearStorage, and reloadGame', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = reactive({ ...DEFAULT_APP_SETTINGS })

    const activeStatus = {
      masterEnabled: true,
      clipboardReadEnabled: false,
      loaded: true,
      extensionId: 'ext-1',
      scripts: [
        {
          id: '0123456789abcdef',
          fileName: 'local-helper.user.js',
          sourcePath: '/tmp/scripts/local-helper.user.js',
          sourceUrl: null,
          enabled: true,
          meta: {
            name: 'Local Helper',
            version: '2.0.0',
            description: 'Local helper script',
            author: '',
            namespace: '',
            matches: ['https://game.granbluefantasy.jp/*'],
            includes: [],
            excludes: [],
            grants: ['GM_getValue', 'GM_xmlhttpRequest'],
            connects: ['api.example.com'],
            requires: ['https://cdn.example.com/lib.js'],
            runAt: 'document-end' as const,
          },
          effectiveMatches: ['https://game.granbluefantasy.jp/*'],
          warnings: [],
          cachedRequires: [{ url: 'https://cdn.example.com/lib.js', fileName: '0.js', sizeBytes: 12 }],
          sizeBytes: 200,
          updatedAt: 2,
        },
      ],
      error: null,
    }

    store.userscriptStatus = reactive({
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: activeStatus.scripts,
      error: null,
    })

    const setUserscriptsMasterEnabled = vi.fn(async (enabled: boolean, _riskAcknowledged?: boolean) => {
      store.userscriptStatus.masterEnabled = enabled
      store.userscriptStatus.loaded = enabled
      return {
        ok: true,
        status: { ...store.userscriptStatus, masterEnabled: enabled, loaded: enabled },
      }
    })
    const clearUserscriptStorage = vi.fn(async () => ({
      ok: true,
      status: { ...store.userscriptStatus },
    }))
    const reloadAllUserscripts = vi.fn(async () => ({
      ok: true,
      status: { ...store.userscriptStatus },
    }))
    const reloadGame = vi.fn()

    ;(window as unknown as { gbfShell: Record<string, unknown> }).gbfShell = {
      setUserscriptsMasterEnabled,
      clearUserscriptStorage,
      reloadAllUserscripts,
      reload: reloadGame,
    }

    const wrapper = mount(UserscriptsCard, {
      global: { plugins: [pinia] },
    })

    // Toggle master switch -> opens risk confirm -> confirm passes riskAcknowledged=true
    const masterToggle = wrapper.find(`button[aria-label="${translate('zh', 'settings.userscripts.ariaLabel')}"]`)
    await masterToggle.trigger('click')
    const confirmBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.userscripts.confirmEnable')))
    expect(confirmBtn).toBeDefined()
    await confirmBtn!.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(setUserscriptsMasterEnabled).toHaveBeenCalledWith(true, true)

    // Displays local sourcePath, permissions summary, and loaded badge
    expect(wrapper.text()).toContain('/tmp/scripts/local-helper.user.js')
    expect(wrapper.text()).toContain('GM_getValue, GM_xmlhttpRequest')
    expect(wrapper.text()).toContain('@connect: api.example.com')
    expect(wrapper.text()).toContain('run-at: document-end')
    expect(wrapper.text()).toContain(translate('zh', 'settings.userscripts.requiresCachedLabel', { count: 1 }))
    expect(wrapper.text()).toContain(translate('zh', 'settings.userscripts.enabledBadge'))

    // Reload All button triggers reloadAllUserscripts
    const reloadAllBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.userscripts.reloadAllBtn')))
    expect(reloadAllBtn).toBeDefined()
    await reloadAllBtn!.trigger('click')
    await flushPromises()
    expect(reloadAllUserscripts).toHaveBeenCalledTimes(1)

    // Clear storage button triggers clearUserscriptStorage and shows reloadGameNowBtn
    const clearBtn = wrapper.find(`button[title="${translate('zh', 'settings.userscripts.clearStorageTip')}"]`)
    expect(clearBtn.exists()).toBe(true)
    await clearBtn.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(clearUserscriptStorage).toHaveBeenCalledWith('0123456789abcdef')
    const reloadGameBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.userscripts.reloadGameNowBtn')))
    expect(reloadGameBtn).toBeDefined()
    await reloadGameBtn!.trigger('click')
    expect(reloadGame).toHaveBeenCalledTimes(1)

    // Turning off master switch shows reloadGameNowBtn only when scripts were loaded
    store.userscriptStatus.loaded = false
    await masterToggle.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(
      wrapper
        .findAll('button')
        .some((b) => b.text().includes(translate('zh', 'settings.userscripts.reloadGameNowBtn'))),
    ).toBe(false)

    // Re-enable and turn off while loaded === true -> shows reloadGameNowBtn
    await masterToggle.trigger('click')
    const confirmBtn2 = wrapper
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.userscripts.confirmEnable')))
    await confirmBtn2!.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    store.userscriptStatus.loaded = true
    await masterToggle.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(
      wrapper
        .findAll('button')
        .some((b) => b.text().includes(translate('zh', 'settings.userscripts.reloadGameNowBtn'))),
    ).toBe(true)
  })

  it('requires inline confirmation before removing a userscript', async () => {
    const previousGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: undefined,
    })

    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const store = useShellStore(pinia)
      store.userscriptStatus = reactive({
        masterEnabled: true,
        clipboardReadEnabled: false,
        loaded: true,
        extensionId: 'ext-1',
        scripts: [
          {
            id: '0123456789abcdef',
            fileName: 'test.user.js',
            sourcePath: null,
            sourceUrl: null,
            enabled: true,
            meta: {
              name: 'Safe Script',
              version: '1.0.0',
              description: '',
              author: '',
              namespace: '',
              matches: [],
              includes: [],
              excludes: [],
              grants: [],
              connects: [],
              requires: [],
              runAt: 'document-end',
            },
            effectiveMatches: ['https://game.granbluefantasy.jp/*'],
            warnings: [],
            sizeBytes: 64,
            updatedAt: 1,
          },
        ],
        error: null,
      })

      const removeSpy = vi.spyOn(store, 'removeUserscript').mockResolvedValue({
        ok: true,
        status: { ...store.userscriptStatus, scripts: [] },
      })

      const wrapper = mount(UserscriptsCard, {
        global: { plugins: [pinia] },
      })

      await wrapper.get('[data-testid="userscript-delete-btn"]').trigger('click')
      expect(removeSpy).not.toHaveBeenCalled()

      await wrapper.get('[data-testid="userscript-delete-confirm"]').trigger('click')
      await flushPromises()
      expect(removeSpy).toHaveBeenCalledWith('0123456789abcdef')

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: previousGbfShell,
      })
    }
  })
})
