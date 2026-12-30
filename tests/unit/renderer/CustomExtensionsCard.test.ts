// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import CustomExtensionsCard from '../../../src/renderer/views/settings/CustomExtensionsCard.vue'
import { useShellStore } from '../../../src/renderer/stores/shellStore'
import type { CustomExtensionItem, CustomExtensionsHostStatus } from '../../../src/shared/customExtensions'

function makeExtensionItem(overrides: Partial<CustomExtensionItem> = {}): CustomExtensionItem {
  return {
    id: '0123456789abcdef',
    extensionId: 'crx-id-1',
    sourceDir: 'D:\\extensions\\demo-ext',
    enabled: true,
    loaded: true,
    manifest: {
      manifestVersion: 3,
      name: 'Demo Ext',
      version: '1.2.3',
      description: 'Test unpacked extension',
      permissions: ['storage', 'tabs'],
      hostPermissions: ['https://game.granbluefantasy.jp/*'],
      unsupportedPermissions: [],
      capabilityGaps: [],
      hasServiceWorker: true,
      hasContentScripts: true,
      actionPopupPath: 'popup.html',
      sidePanelPath: 'sidepanel.html',
      optionsPath: 'options.html',
      devtoolsPage: null,
    },
    warnings: [],
    iconDataUrl: null,
    badgeText: 'ON',
    error: null,
    addedAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe('CustomExtensionsCard.vue', () => {
  afterEach(() => {
    delete (window as unknown as { gbfShell?: unknown }).gbfShell
    vi.restoreAllMocks()
  })

  it('requires two-step risk confirmation before enabling custom extensions', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const setMasterSpy = vi
      .spyOn(store, 'setCustomExtensionsMasterEnabled')
      .mockResolvedValue({
        ok: true,
        status: { masterEnabled: true, extensions: [], error: null },
      })

    const wrapper = mount(CustomExtensionsCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.find('button').exists()).toBe(true)
    const masterSwitch = wrapper.get('button[role="switch"]')
    expect(masterSwitch.attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).not.toContain('导入已解压扩展目录')

    // Step 1: toggle opens confirmation panel without enabling yet
    await masterSwitch.trigger('click')
    expect(setMasterSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('确认开启自定义扩展')

    // Cancel closes confirmation panel
    const cancelBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === '取消')
    expect(cancelBtn).toBeDefined()
    await cancelBtn!.trigger('click')
    expect(setMasterSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('确认开启自定义扩展')

    // Step 2: reopen and confirm
    await masterSwitch.trigger('click')
    const confirmBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('我已知晓风险'))
    expect(confirmBtn).toBeDefined()
    await confirmBtn!.trigger('click')
    // Enabling must carry the risk acknowledgement all the way to the main process.
    expect(setMasterSpy).toHaveBeenCalledWith(true, true)
  })

  it('renders extension badges, warnings, view buttons, and dispatches management actions when enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const initialStatus: CustomExtensionsHostStatus = {
      masterEnabled: true,
      extensions: [
        makeExtensionItem({
          warnings: ['mv2Deprecated', 'unsupportedPermissions'],
          manifest: {
            manifestVersion: 2,
            name: 'Legacy Helper',
            version: '0.9.0',
            description: 'Legacy MV2 ext',
            permissions: ['storage'],
            hostPermissions: [],
            unsupportedPermissions: ['cookies'],
            capabilityGaps: [],
            hasServiceWorker: true,
            hasContentScripts: false,
            actionPopupPath: 'popup.html',
            sidePanelPath: 'sidepanel.html',
            optionsPath: 'options.html',
            devtoolsPage: null,
          },
        }),
      ],
      error: null,
    }
    store.customExtensionsStatus = initialStatus

    const importSpy = vi.spyOn(store, 'importCustomExtensionDir').mockResolvedValue({
      ok: true,
      canceled: false,
      item: makeExtensionItem({ id: 'fedcba9876543210' }),
      status: initialStatus,
    })
    const reloadAllSpy = vi.spyOn(store, 'reloadAllCustomExtensions').mockResolvedValue({
      ok: true,
      status: initialStatus,
    })
    const toggleItemSpy = vi.spyOn(store, 'setCustomExtensionEnabled').mockResolvedValue({
      ok: true,
      status: initialStatus,
    })
    const reloadItemSpy = vi.spyOn(store, 'reloadCustomExtension').mockResolvedValue({
      ok: true,
      status: initialStatus,
    })
    const removeItemSpy = vi.spyOn(store, 'removeCustomExtension').mockResolvedValue({
      ok: true,
      status: { masterEnabled: true, extensions: [], error: null },
    })
    const openViewSpy = vi.spyOn(store, 'openCustomExtensionView').mockResolvedValue({
      ok: true,
      status: initialStatus,
    })
    const toolbarSpy = vi
      .spyOn(store, 'patchTopBarSettings')
      .mockResolvedValue(undefined as never)

    const wrapper = mount(CustomExtensionsCard, {
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('Legacy Helper')
    expect(wrapper.text()).toContain('MV2 (已弃用)')
    expect(wrapper.text()).toContain('已在暂存时安全剥离')

    const findBtn = (label: string) =>
      wrapper.findAll('button').find((b) => b.text().trim() === label)

    await findBtn('导入已解压扩展目录')!.trigger('click')
    expect(importSpy).toHaveBeenCalledTimes(1)

    await findBtn('全部重载')!.trigger('click')
    expect(reloadAllSpy).toHaveBeenCalledTimes(1)

    await findBtn('打开弹窗')!.trigger('click')
    expect(openViewSpy).toHaveBeenCalledWith('0123456789abcdef', 'popup')

    await findBtn('侧栏窗口')!.trigger('click')
    expect(openViewSpy).toHaveBeenCalledWith('0123456789abcdef', 'sidePanel')

    await findBtn('扩展选项')!.trigger('click')
    expect(openViewSpy).toHaveBeenCalledWith('0123456789abcdef', 'options')

    await wrapper.get('button[title="从源目录重新加载此扩展"]').trigger('click')
    expect(reloadItemSpy).toHaveBeenCalledWith('0123456789abcdef')

    await wrapper.get('button[title="移除此扩展并清理暂存数据"]').trigger('click')
    expect(removeItemSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="custom-ext-delete-confirm"]').exists()).toBe(true)

    await wrapper.get('[data-testid="custom-ext-delete-cancel"]').trigger('click')
    expect(removeItemSpy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="custom-ext-delete-confirm"]').exists()).toBe(false)

    await wrapper.get('[data-testid="custom-ext-delete-btn"]').trigger('click')
    await wrapper.get('[data-testid="custom-ext-delete-confirm"]').trigger('click')
    expect(removeItemSpy).toHaveBeenCalledWith('0123456789abcdef')

    await wrapper.get('button[aria-label="Legacy Helper"]').trigger('click')
    expect(toggleItemSpy).toHaveBeenCalledWith('0123456789abcdef', false)

    await wrapper.get('button[aria-label="在顶栏显示自定义扩展快捷图标"]').trigger('click')
    expect(toolbarSpy).toHaveBeenCalledWith({ customExtensionsToolbarButtonEnabled: true })
  })
})
