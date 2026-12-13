import { afterEach, describe, expect, it, vi } from 'vitest'

const createdWindows = vi.hoisted(() => [] as InstanceType<typeof MockBrowserWindow>[])

const { MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')

  class MockWC extends EE {
    private destroyed = false
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setWindowOpenHandler = vi.fn()
    isDestroyed = () => this.destroyed
    destroyMock(): void {
      this.destroyed = true
    }
  }

  class MockBrowserWindow extends EE {
    readonly webContents = new MockWC()
    visible = true
    minimized = false
    destroyed = false
    bounds = { x: 100, y: 100, width: 520, height: 760 }
    show = vi.fn(() => {
      this.visible = true
    })
    focus = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
    setBounds = vi.fn((rect: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...rect }
    })
    getContentBounds = vi.fn(() => ({ ...this.bounds }))
    isDestroyed = () => this.destroyed
    isVisible = () => this.visible
    isMinimized = () => this.minimized
    destroy = vi.fn(() => {
      this.destroyed = true
      this.webContents.destroyMock()
      this.emit('closed')
    })

    constructor() {
      super()
      createdWindows.push(this)
    }
  }

  return { MockBrowserWindow }
})

vi.mock('electron', () => ({
  BrowserWindow: MockBrowserWindow,
  screen: {
    getDisplayNearestPoint: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    })),
  },
}))

vi.mock('../../src/main/macClipHelper', () => ({
  setMacWindowExcludedFromWindowsMenu: vi.fn(),
}))

import { TabOverflowMenuWindow } from '../../src/main/tabOverflowMenuWindow'

afterEach(() => {
  createdWindows.length = 0
  vi.clearAllMocks()
})

describe('TabOverflowMenuWindow', () => {
  it('closes instead of stealing focus if parent hides or minimizes before did-finish-load', () => {
    const parent = new MockBrowserWindow()
    createdWindows.length = 0
    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })
    const onSelect = vi.fn()

    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'light',
      onSelect,
    })
    const menuWin = createdWindows[0]
    parent.visible = false
    menuWin.webContents.emit('did-finish-load')

    expect(menuWin.show).not.toHaveBeenCalled()
    expect(menuWin.destroy).toHaveBeenCalledTimes(1)
    expect(parent.focus).not.toHaveBeenCalled()

    // Reopen when visible, then test handleSelect invokes callback and skips focusing minimized parent
    parent.visible = true
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'light',
      onSelect,
    })
    const secondWin = createdWindows[1]
    secondWin.webContents.emit('did-finish-load')
    expect(secondWin.show).toHaveBeenCalledTimes(1)

    parent.minimized = true
    menu.handleSelect(secondWin.webContents as unknown as Electron.WebContents, 'tarou')
    expect(onSelect).toHaveBeenCalledWith('tarou')
    expect(parent.focus).not.toHaveBeenCalled()
  })
})
