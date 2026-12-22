import { afterEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const windows: MockBrowserWindow[] = []

  class MockWebContents extends EE {
    destroyed = false
    muted = false
    isDestroyed = () => this.destroyed
    isAudioMuted = () => this.muted
    setAudioMuted = vi.fn((flag: boolean) => {
      this.muted = flag
    })
    setWindowOpenHandler = vi.fn()
    send = vi.fn()
  }

  class MockBrowserWindow extends EE {
    readonly webContents = new MockWebContents()
    visible = false
    minimized = false
    fullScreen = false
    destroyed = false
    alwaysOnTop = false

    constructor(opts: { show?: boolean } = {}) {
      super()
      this.visible = opts.show !== false
      windows.push(this)
    }

    isDestroyed = () => this.destroyed
    isVisible = () => this.visible
    isMinimized = () => this.minimized
    isFullScreen = () => this.fullScreen
    isAlwaysOnTop = () => this.alwaysOnTop
    getChildWindows = () => []
    getBounds = () => ({ x: 100, y: 100, width: 468, height: 568 })
    setMenuBarVisibility = vi.fn()
    setBackgroundColor = vi.fn()
    setAlwaysOnTop = vi.fn((flag: boolean) => {
      this.alwaysOnTop = flag
    })
    show = vi.fn(() => {
      this.minimized = false
      this.visible = true
      this.emit('show')
    })
    showInactive = vi.fn(() => {
      this.minimized = false
      this.visible = true
      this.emit('show')
    })
    hide = vi.fn(() => {
      this.visible = false
      this.emit('hide')
    })
    minimize = vi.fn(() => {
      this.minimized = true
      this.visible = false
      this.emit('minimize')
    })
    restore = vi.fn(() => {
      this.minimized = false
      this.visible = true
      this.emit('restore')
    })
    focus = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    destroy = vi.fn(() => {
      this.destroyed = true
      this.emit('closed')
    })
  }

  return { createdWindows: windows, MockBrowserWindow }
})

vi.mock('electron', () => ({
  app: { hide: vi.fn(), show: vi.fn() },
  BrowserWindow: MockBrowserWindow,
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
  },
}))

vi.mock('../../src/main/appIcon', () => ({
  applyWindowIconForTheme: vi.fn(),
  resolveAppIconPath: vi.fn(() => undefined),
}))

import { WindowOverlayCoordinator } from '../../src/main/window/windowOverlayCoordinator'
import { UpdateDialogWindow } from '../../src/main/updateDialogWindow'

afterEach(() => {
  createdWindows.length = 0
  vi.clearAllMocks()
})

describe('WindowOverlayCoordinator Boss Key with minimized Win32 windows', () => {
  it('hides minimized main window and restores it back to minimized', () => {
    const coord = new WindowOverlayCoordinator()
    const mainWin = new MockBrowserWindow({ show: true })
    mainWin.minimize()
    expect(mainWin.isVisible()).toBe(false)
    expect(mainWin.isMinimized()).toBe(true)

    coord.hideMainWindowForBossKey(mainWin as unknown as Electron.BaseWindow)
    expect(mainWin.hide).toHaveBeenCalledTimes(1)
    expect(mainWin.isVisible()).toBe(false)

    mainWin.showInactive.mockClear()
    mainWin.minimize.mockClear()
    coord.restoreMainWindowFromBossKey(mainWin as unknown as Electron.BaseWindow, {
      wasFullScreenHideViaApp: false,
      wasVisible: true,
      wasMinimized: true,
      alwaysOnTop: true,
    })
    expect(mainWin.showInactive).toHaveBeenCalledTimes(1)
    expect(mainWin.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    expect(mainWin.minimize).toHaveBeenCalledTimes(1)
    expect(mainWin.isMinimized()).toBe(true)
    expect(mainWin.isVisible()).toBe(false)
  })

  it('hides minimized game popups and restores them minimized', () => {
    const coord = new WindowOverlayCoordinator()
    const popup = new MockBrowserWindow({ show: true })
    coord.trackPopupWindow(popup as unknown as Electron.BrowserWindow, {
      isClosingOrDisposed: false,
      alwaysOnTop: false,
    })
    popup.minimize()
    expect(popup.isVisible()).toBe(false)
    expect(popup.isMinimized()).toBe(true)

    coord.hidePopupsForBossKey(true)
    expect(popup.hide).toHaveBeenCalledTimes(1)
    expect(popup.webContents.isAudioMuted()).toBe(true)

    popup.showInactive.mockClear()
    popup.minimize.mockClear()
    coord.restorePopupsFromBossKey(true)
    expect(popup.showInactive).toHaveBeenCalledTimes(1)
    expect(popup.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    expect(popup.minimize).toHaveBeenCalledTimes(1)
    expect(popup.isMinimized()).toBe(true)
    expect(popup.webContents.isAudioMuted()).toBe(false)
  })
})

describe('UpdateDialogWindow Boss Key lifecycle', () => {
  function createDialog() {
    return new UpdateDialogWindow({
      preloadDir: 'D:/preload',
      rendererDir: 'D:/renderer',
      getParentWindow: () => null,
      getSnapshot: () => ({
        state: {
          phase: 'available',
          currentVersion: '1.6.2',
          availableVersion: '1.6.3',
          releaseDate: null,
          releaseNotes: null,
          progress: null,
          canAutoInstall: false,
          installMode: 'none',
          selectedAsset: null,
          availableAssets: [],
          platform: 'win32',
          downloadedFilePath: null,
          canOpenDownloadedFile: false,
          stageNote: null,
          isPackaged: true,
          dismissed: false,
          lastCheckedAt: null,
          error: null,
        },
        theme: 'light',
        language: 'zh',
      }),
      onAction: async () => ({ ok: true }),
    })
  }

  it('hides visible or minimized update dialogs for Boss Key and suppresses reveal while hidden', () => {
    const dialog = createDialog()
    dialog.open()
    const win = createdWindows[0]!

    // Boss Key triggered before ready-to-show suppresses reveal until restore
    dialog.hideForBossKey()
    win.emit('ready-to-show')
    expect(win.show).not.toHaveBeenCalled()
    expect(win.isVisible()).toBe(false)

    dialog.restoreFromBossKey()
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.isVisible()).toBe(true)

    // Minimized update dialog is hidden on Boss Key and restored back to minimized
    win.minimize()
    win.hide.mockClear()
    dialog.hideForBossKey()
    expect(win.hide).toHaveBeenCalledTimes(1)

    win.showInactive.mockClear()
    win.minimize.mockClear()
    dialog.restoreFromBossKey()
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.minimize).toHaveBeenCalledTimes(1)
    expect(win.isMinimized()).toBe(true)

    dialog.dispose()
  })
})
