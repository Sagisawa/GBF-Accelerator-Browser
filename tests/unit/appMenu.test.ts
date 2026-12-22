import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: {
    getFocusedWindow: () => null,
  },
  Menu: {
    buildFromTemplate: vi.fn(),
    setApplicationMenu: vi.fn(),
  },
}))

import { buildMacApplicationMenuTemplate } from '@main/appMenu'

describe('buildMacApplicationMenuTemplate', () => {
  it('provides App, Edit, View, and Window menus with standard macOS roles and localized labels', () => {
    const template = buildMacApplicationMenuTemplate({
      appName: 'GBF Accelerator Browser',
      language: 'zh',
      onNavigateBack: vi.fn(),
      onNavigateForward: vi.fn(),
      onReloadGame: vi.fn(),
      onZoomIn: vi.fn(),
      onZoomOut: vi.fn(),
      onZoomReset: vi.fn(),
      onToggleDevTools: vi.fn(),
    })

    expect(template).toHaveLength(4)

    const appMenu = template[0].submenu as Electron.MenuItemConstructorOptions[]
    expect(appMenu.map((item) => item.role).filter(Boolean)).toEqual([
      'about',
      'services',
      'hide',
      'hideOthers',
      'unhide',
      'quit',
    ])

    const editMenu = template[1].submenu as Electron.MenuItemConstructorOptions[]
    expect(editMenu.map((item) => item.role).filter(Boolean)).toEqual([
      'undo',
      'redo',
      'cut',
      'copy',
      'paste',
      'selectAll',
    ])

    const windowMenu = template[3].submenu as Electron.MenuItemConstructorOptions[]
    expect(windowMenu.map((item) => item.role).filter(Boolean)).toEqual([
      'minimize',
      'zoom',
      'front',
      'close',
    ])
  })

  it('wires view navigation, always-on-top, reset window opacity, and zoom commands to provided callbacks', () => {
    const onReloadGame = vi.fn()
    const onFocusAddressBar = vi.fn()
    const onToggleAlwaysOnTop = vi.fn()
    const onResetWindowOpacity = vi.fn()
    const onZoomIn = vi.fn()
    const template = buildMacApplicationMenuTemplate({
      appName: 'GBF Accelerator Browser',
      language: 'en',
      onNavigateBack: vi.fn(),
      onNavigateForward: vi.fn(),
      onReloadGame,
      onFocusAddressBar,
      onToggleAlwaysOnTop,
      onResetWindowOpacity,
      onZoomIn,
      onZoomOut: vi.fn(),
      onZoomReset: vi.fn(),
      onToggleDevTools: vi.fn(),
    })

    const viewMenu = template[2].submenu as Electron.MenuItemConstructorOptions[]
    const reloadItem = viewMenu.find((item) => item.accelerator === 'Cmd+R')
    const goToUrlItem = viewMenu.find((item) => item.accelerator === 'Cmd+D')
    const zoomInItem = viewMenu.find((item) => item.accelerator === 'Cmd+Plus')
    const windowMenu = template[3].submenu as Electron.MenuItemConstructorOptions[]
    const alwaysOnTopItem = windowMenu.find((item) => item.accelerator === 'Cmd+T')
    const resetOpacityItem = windowMenu.find((item) => item.accelerator === 'Cmd+Shift+O')
    reloadItem?.click?.({} as never, undefined, {} as never)
    goToUrlItem?.click?.({} as never, undefined, {} as never)
    zoomInItem?.click?.({} as never, undefined, {} as never)
    alwaysOnTopItem?.click?.({} as never, undefined, {} as never)
    resetOpacityItem?.click?.({} as never, undefined, {} as never)

    expect(onReloadGame).toHaveBeenCalledTimes(1)
    expect(onFocusAddressBar).toHaveBeenCalledTimes(1)
    expect(onZoomIn).toHaveBeenCalledTimes(1)
    expect(onToggleAlwaysOnTop).toHaveBeenCalledTimes(1)
    expect(onResetWindowOpacity).toHaveBeenCalledTimes(1)
  })
})
