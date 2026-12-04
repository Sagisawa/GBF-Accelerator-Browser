import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { translate } from '@shared/i18n'
import type { GameEntryId } from '@shared/types'

const ipcHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn(),
  },
}))

import { registerLayoutNavIpc } from '@main/ipc/layoutNavIpc'
import type { IpcContext } from '@main/ipc/context'

describe('layoutNavIpc TOOLBAR_POPUP_MORE_MENU', () => {
  let currentEntry: GameEntryId
  let capturedTemplate: MenuItemConstructorOptions[]

  beforeEach(() => {
    ipcHandlers.clear()
    currentEntry = 'web'
    capturedTemplate = []

    const fakeRuntime = {
      getMainWindow: () => ({ getContentSize: () => [600, 800] }),
      windowManager: {
        getLayoutState: () => ({
          profileId: 'default',
          profileName: '默认账号',
          gameEntry: currentEntry,
          isMuted: false,
          alwaysOnTop: false,
          immersiveMode: false,
          rightCollapsed: true,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
        }),
        popupToolbarMenu: (template: MenuItemConstructorOptions[]) => {
          capturedTemplate = template
        },
        copyCurrentUrl: vi.fn(),
        toggleMute: vi.fn(),
        toggleAlwaysOnTop: vi.fn(),
        toggleImmersiveMode: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
      },
      userscriptHost: {
        getMenuCommands: () => [],
      },
    }

    const fakeCtx = {
      resolveRuntime: () => fakeRuntime,
      t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
      buildProfileMenuTemplate: () => [],
      buildUserscriptMenuTemplate: () => [],
    } as unknown as IpcContext

    registerLayoutNavIpc(fakeCtx)
  })

  it('includes Mobage bar and GBF submenu toggles for web and steam entries, and hides them for gree', () => {
    const handler = ipcHandlers.get(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU)
    expect(handler).toBeTypeOf('function')

    const mobageLabel = translate('zh', 'menus.toolbar.showMobageBar')
    const submenuLabel = translate('zh', 'menus.toolbar.showGbfSubmenu')
    const expandLabel = translate('zh', 'menus.toolbar.expandPanel')

    currentEntry = 'web'
    handler!({ sender: {} }, 100)
    const webLabels = capturedTemplate.map((item) => item.label).filter(Boolean)
    expect(webLabels).toContain(mobageLabel)
    expect(webLabels).toContain(submenuLabel)
    expect(webLabels).toContain(expandLabel)

    currentEntry = 'steam'
    handler!({ sender: {} }, 100)
    const steamLabels = capturedTemplate.map((item) => item.label).filter(Boolean)
    expect(steamLabels).toContain(mobageLabel)
    expect(steamLabels).toContain(submenuLabel)

    currentEntry = 'gree'
    handler!({ sender: {} }, 100)
    const greeLabels = capturedTemplate.map((item) => item.label).filter(Boolean)
    expect(greeLabels).not.toContain(mobageLabel)
    expect(greeLabels).not.toContain(submenuLabel)
    expect(greeLabels).toContain(expandLabel)
  })
})
