import { describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { translate } from '@shared/i18n'
import type { UserscriptHostStatus, UserscriptMenuCommand } from '@shared/userscripts'

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: vi.fn(),
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
  },
}))

import { buildToolbarUserscriptsMenuTemplate, buildUserscriptMenuTemplate } from '@main/ipc/extensionIpc'
import type { ProfileRuntime } from '@main/profileRuntime'

function createMockRuntime(
  status: UserscriptHostStatus,
  menuCommands: UserscriptMenuCommand[] = [],
) {
  const setScriptEnabled = vi.fn(async (id: string, enabled: boolean) => ({
    ok: true,
    status: {
      ...status,
      scripts: status.scripts.map((s) => (s.id === id ? { ...s, enabled } : s)),
    },
  }))
  const invokeMenuCommand = vi.fn(() => true)
  const reload = vi.fn()
  const setActiveTab = vi.fn()
  const openExperimentalSection = vi.fn()
  const sendToMainWindow = vi.fn()

  const runtime = {
    userscriptHost: {
      getStatus: () => status,
      setScriptEnabled,
      getMenuCommands: () => menuCommands,
      invokeMenuCommand,
    },
    windowManager: {
      reload,
      setActiveTab,
      openExperimentalSection,
    },
    sendToMainWindow,
  } as unknown as ProfileRuntime

  return {
    runtime,
    setScriptEnabled,
    invokeMenuCommand,
    reload,
    setActiveTab,
    openExperimentalSection,
    sendToMainWindow,
  }
}

const ctx = {
  t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  buildUserscriptMenuTemplate: (runtime: ProfileRuntime, commands: UserscriptMenuCommand[]) =>
    buildUserscriptMenuTemplate(runtime, commands),
}

describe('buildToolbarUserscriptsMenuTemplate', () => {
  it('shows disabled hint and settings shortcut without auto-enabling when masterEnabled is false', () => {
    const { runtime, openExperimentalSection } = createMockRuntime({
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: [],
      error: null,
    })

    const template = buildToolbarUserscriptsMenuTemplate(ctx, runtime)
    expect(template[0]).toMatchObject({
      label: translate('zh', 'menus.toolbar.userscriptsDisabled'),
      enabled: false,
    })
    const manageItem = template.find(
      (item) => item.label === translate('zh', 'menus.toolbar.manageUserscripts'),
    )
    expect(manageItem).toBeDefined()
    manageItem?.click?.({} as never, undefined, {} as never)
    expect(openExperimentalSection).toHaveBeenCalledWith('userscripts')
  })

  it('lists imported scripts as checkboxes, toggles them with reload toast, and includes GM commands', async () => {
    const status: UserscriptHostStatus = {
      masterEnabled: true,
      clipboardReadEnabled: false,
      loaded: true,
      extensionId: 'ext-1',
      error: null,
      scripts: [
        {
          id: '0123456789abcdef',
          fileName: 'blhxfy.user.js',
          sourcePath: null,
          sourceUrl: 'https://example.com/blhxfy.user.js',
          enabled: true,
          meta: {
            name: 'BLHXFY & Helper',
            version: '1.0.0',
            description: 'GBF translation',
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
          sizeBytes: 256,
          updatedAt: 1,
        },
        {
          id: 'fedcba9876543210',
          fileName: 'extra.user.js',
          sourcePath: null,
          sourceUrl: null,
          enabled: false,
          meta: {
            name: 'Extra Script',
            version: '0.2.0',
            description: '',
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
          sizeBytes: 128,
          updatedAt: 2,
        },
      ],
    }

    const commands: UserscriptMenuCommand[] = [
      {
        scriptId: '0123456789abcdef',
        scriptName: 'BLHXFY & Helper',
        pageId: 'page-1',
        menuId: 'menu-1',
        caption: 'Open Settings',
        title: '',
        accessKey: '',
        updatedAt: 10,
      },
    ]

    const { runtime, setScriptEnabled, invokeMenuCommand, reload, openExperimentalSection, sendToMainWindow } =
      createMockRuntime(status, commands)

    const template = buildToolbarUserscriptsMenuTemplate(ctx, runtime)

    const firstScriptItem = template.find((item) => item.label === 'BLHXFY && Helper')
    expect(firstScriptItem).toMatchObject({
      type: 'checkbox',
      checked: true,
      toolTip: 'GBF translation',
    })

    const secondScriptItem = template.find((item) => item.label === 'Extra Script')
    expect(secondScriptItem).toMatchObject({
      type: 'checkbox',
      checked: false,
    })

    secondScriptItem?.click?.({} as never, undefined, {} as never)
    await Promise.resolve()
    await Promise.resolve()

    expect(setScriptEnabled).toHaveBeenCalledWith('fedcba9876543210', true)
    expect(sendToMainWindow).toHaveBeenCalledWith(IPC_CHANNELS.TAROU_NOTIFICATION, {
      title: translate('zh', 'menus.toolbar.userscriptsToastTitle'),
      message: translate('zh', 'menus.toolbar.userscriptsToggledOnToast', {
        name: 'Extra Script',
      }),
    })

    const commandsItem = template.find(
      (item) => item.label === translate('zh', 'menus.toolbar.userscriptCommands'),
    )
    expect(commandsItem?.submenu).toBeDefined()
    const subItems = commandsItem?.submenu as Electron.MenuItemConstructorOptions[]
    const gmAction = subItems.find((item) => item.label === 'Open Settings')
    gmAction?.click?.({} as never, undefined, {} as never)
    expect(invokeMenuCommand).toHaveBeenCalledWith('page-1', '0123456789abcdef', 'menu-1')

    const reloadItem = template.find(
      (item) => item.label === translate('zh', 'menus.toolbar.reloadGameToApply'),
    )
    reloadItem?.click?.({} as never, undefined, {} as never)
    expect(reload).toHaveBeenCalledTimes(1)

    const manageItem = template.find(
      (item) => item.label === translate('zh', 'menus.toolbar.manageUserscripts'),
    )
    manageItem?.click?.({} as never, undefined, {} as never)
    expect(openExperimentalSection).toHaveBeenCalledWith('userscripts')
  })
})
