import { afterEach, describe, expect, it, vi } from 'vitest'

const createdWindows = vi.hoisted(() => [] as InstanceType<typeof MockBrowserWindow>[])

const { MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')

  class MockWC extends EE {
    private destroyed = false
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    send = vi.fn()
    setWindowOpenHandler = vi.fn()
    isDestroyed = () => this.destroyed
    destroyMock(): void {
      this.destroyed = true
    }
  }

  class MockBrowserWindow extends EE {
    readonly webContents = new MockWC()
    readonly options: Electron.BrowserWindowConstructorOptions | undefined
    visible = false
    minimized = false
    destroyed = false
    bounds = { x: 100, y: 100, width: 520, height: 760 }
    show = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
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
    restore = vi.fn(() => {
      this.minimized = false
    })
    destroy = vi.fn(() => {
      this.destroyed = true
      this.webContents.destroyMock()
      this.emit('closed')
    })

    constructor(options?: Electron.BrowserWindowConstructorOptions) {
      super()
      this.options = options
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

import { IPC_CHANNELS } from '../../src/shared/ipcChannels'
import { TabOverflowMenuWindow } from '../../src/main/tabOverflowMenuWindow'

afterEach(() => {
  vi.useRealTimers()
  createdWindows.length = 0
  vi.clearAllMocks()
})

describe('TabOverflowMenuWindow', () => {
  it('closes instead of stealing focus if parent hides before did-finish-load, then reuses window immediately on reopen', () => {
    const parent = new MockBrowserWindow()
    parent.visible = true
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
    expect(menuWin.loadFile).toHaveBeenCalledTimes(1)

    parent.visible = false
    menuWin.webContents.emit('did-finish-load')

    expect(menuWin.show).not.toHaveBeenCalled()
    expect(menuWin.destroy).not.toHaveBeenCalled()
    expect(parent.focus).not.toHaveBeenCalled()

    // Reopen when visible: reuses the loaded BrowserWindow via IPC without creating a second window or reloading
    parent.visible = true
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'light',
      onSelect,
    })
    expect(createdWindows).toHaveLength(1)
    expect(menuWin.loadFile).toHaveBeenCalledTimes(1)
    expect(menuWin.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.TAB_OVERFLOW_RENDER, {
      items: [{ id: 'tarou', label: 'Tarou' }],
      theme: 'light',
      visible: true,
    })
    expect(menuWin.show).toHaveBeenCalledTimes(1)

    parent.minimized = true
    menu.handleSelect(menuWin.webContents as unknown as Electron.WebContents, 'tarou')
    expect(onSelect).toHaveBeenCalledWith('tarou')
    expect(menuWin.hide).toHaveBeenCalledTimes(1)
    expect(menuWin.destroy).not.toHaveBeenCalled()
    expect(parent.focus).not.toHaveBeenCalled()
    menu.dispose()
  })

  it('prewarms silently and opens immediately via IPC once loaded', () => {
    const parent = new MockBrowserWindow()
    parent.visible = true
    createdWindows.length = 0
    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    menu.prewarm()
    expect(createdWindows).toHaveLength(1)
    const win = createdWindows[0]
    expect(win.loadFile).toHaveBeenCalledTimes(1)
    expect(win.show).not.toHaveBeenCalled()
    expect(win.focus).not.toHaveBeenCalled()

    win.webContents.emit('did-finish-load')
    expect(win.show).not.toHaveBeenCalled()

    const onSelect = vi.fn()
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'settings', label: 'Gestures' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'dark',
      onSelect,
    })

    expect(createdWindows).toHaveLength(1)
    expect(win.loadFile).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.TAB_OVERFLOW_RENDER, {
      items: [{ id: 'settings', label: 'Gestures' }],
      theme: 'dark',
      visible: true,
    })
    expect(win.show).toHaveBeenCalledTimes(1)
    expect(win.focus).toHaveBeenCalledTimes(1)
    menu.dispose()
  })

  it('does not restart an in-flight prewarm load when open is called before did-finish-load', () => {
    const parent = new MockBrowserWindow()
    parent.visible = true
    createdWindows.length = 0
    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    menu.prewarm()
    const win = createdWindows[0]
    expect(win.loadFile).toHaveBeenCalledTimes(1)

    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'accounts', label: 'Accounts' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'light',
      onSelect: vi.fn(),
    })

    expect(createdWindows).toHaveLength(1)
    expect(win.loadFile).toHaveBeenCalledTimes(1)
    expect(win.show).not.toHaveBeenCalled()

    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.TAB_OVERFLOW_RENDER, {
      items: [{ id: 'accounts', label: 'Accounts' }],
      theme: 'light',
      visible: true,
    })
    expect(win.show).toHaveBeenCalledTimes(1)
    menu.dispose()
  })

  it('destroys idle window after timeout, cancels idle timer on reopen, and recreates cleanly afterward', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow()
    parent.visible = true
    createdWindows.length = 0
    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
      idleDestroyMs: 5000,
    })

    menu.prewarm()
    const firstWin = createdWindows[0]
    firstWin.webContents.emit('did-finish-load')

    // Reopening before timeout cancels idle destruction
    vi.advanceTimersByTime(4000)
    expect(firstWin.destroy).not.toHaveBeenCalled()

    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'light',
      onSelect: vi.fn(),
    })
    vi.advanceTimersByTime(10_000)
    expect(firstWin.destroy).not.toHaveBeenCalled()

    menu.close({ focusParent: false })
    expect(firstWin.hide).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(4999)
    expect(firstWin.destroy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(firstWin.destroy).toHaveBeenCalledTimes(1)

    // Subsequent open recreates a fresh window cleanly
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'dark',
      onSelect: vi.fn(),
    })
    expect(createdWindows).toHaveLength(2)
    const secondWin = createdWindows[1]
    secondWin.webContents.emit('did-finish-load')
    expect(secondWin.show).toHaveBeenCalledTimes(1)
    menu.dispose()
  })

  it('clears renderer on close, ignores blur when already closed, and scopes closeIfParent', () => {
    const parentA = new MockBrowserWindow()
    const parentB = new MockBrowserWindow()
    parentA.visible = true
    parentB.visible = true
    createdWindows.length = 0
    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    menu.open({
      parent: parentA as unknown as Electron.BaseWindow,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 60, bottom: 40 },
      theme: 'dark',
      onSelect: vi.fn(),
    })
    const win = createdWindows[0]
    win.webContents.emit('did-finish-load')
    win.webContents.send.mockClear()

    // Non-matching parent does not close
    menu.closeIfParent(parentB as unknown as Electron.BaseWindow)
    expect(win.hide).not.toHaveBeenCalled()

    // Matching parent closes without stealing focus and clears renderer state
    menu.closeIfParent(parentA as unknown as Electron.BaseWindow)
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.TAB_OVERFLOW_RENDER, {
      items: [],
      theme: 'dark',
      visible: false,
    })
    expect(win.hide).toHaveBeenCalledTimes(1)
    expect(parentA.focus).not.toHaveBeenCalled()

    // Blur while already closed is a no-op
    win.webContents.send.mockClear()
    win.emit('blur')
    expect(win.webContents.send).not.toHaveBeenCalled()
    expect(win.hide).toHaveBeenCalledTimes(1)
    menu.dispose()
  })

  it('prewarms only for senders with overflow tabs available and clears availability on reset', () => {
    const parent = new MockBrowserWindow()
    parent.visible = true
    const hiddenParent = new MockBrowserWindow()
    hiddenParent.visible = false
    const sender = new MockBrowserWindow().webContents
    createdWindows.length = 0

    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    // Wide panel without '...': sender has not reported overflow availability -> never prewarms
    menu.prewarmForSenderIfOverflowAvailable(
      sender as unknown as Electron.WebContents,
      parent as unknown as Electron.BaseWindow,
    )
    expect(createdWindows).toHaveLength(0)

    // Reporting available while parent is hidden/minimized records availability without prewarming yet
    menu.setOverflowAvailable(
      sender as unknown as Electron.WebContents,
      true,
      hiddenParent as unknown as Electron.BaseWindow,
    )
    expect(createdWindows).toHaveLength(0)

    // Reopening detached tool panel while available prewarms silently
    menu.prewarmForSenderIfOverflowAvailable(
      sender as unknown as Electron.WebContents,
      parent as unknown as Electron.BaseWindow,
    )
    expect(createdWindows).toHaveLength(1)
    const firstWin = createdWindows[0]
    expect(firstWin.show).not.toHaveBeenCalled()

    // Reporting available=false clears sender availability; after window is destroyed, reopen stays cold
    menu.setOverflowAvailable(
      sender as unknown as Electron.WebContents,
      false,
      parent as unknown as Electron.BaseWindow,
    )
    firstWin.destroy()
    menu.prewarmForSenderIfOverflowAvailable(
      sender as unknown as Electron.WebContents,
      parent as unknown as Electron.BaseWindow,
    )
    expect(createdWindows).toHaveLength(1)

    // Reporting available=true when parent is visible immediately prewarms
    menu.setOverflowAvailable(
      sender as unknown as Electron.WebContents,
      true,
      parent as unknown as Electron.BaseWindow,
    )
    expect(createdWindows).toHaveLength(2)
    expect(createdWindows[1].show).not.toHaveBeenCalled()

    menu.dispose()
  })

  it('sets minimizable: true on win32 and false on darwin to avoid Chromium DComp software fallback', () => {
    const originalPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      const parentWin = new MockBrowserWindow()
      parentWin.visible = true
      const winMenu = new TabOverflowMenuWindow({
        preloadDir: 'C:/preload',
        rendererDir: 'C:/renderer',
      })
      winMenu.open({
        parent: parentWin as unknown as Electron.BaseWindow,
        items: [{ id: 'tarou', label: 'Tarou' }],
        anchor: { left: 10, top: 10, right: 60, bottom: 40 },
        theme: 'light',
        onSelect: vi.fn(),
      })
      expect(createdWindows[createdWindows.length - 1]?.options?.minimizable).toBe(true)
      winMenu.dispose()

      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      const parentMac = new MockBrowserWindow()
      parentMac.visible = true
      const macMenu = new TabOverflowMenuWindow({
        preloadDir: '/preload',
        rendererDir: '/renderer',
      })
      macMenu.open({
        parent: parentMac as unknown as Electron.BaseWindow,
        items: [{ id: 'tarou', label: 'Tarou' }],
        anchor: { left: 10, top: 10, right: 60, bottom: 40 },
        theme: 'light',
        onSelect: vi.fn(),
      })
      expect(createdWindows[createdWindows.length - 1]?.options?.minimizable).toBe(false)
      macMenu.dispose()
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('closes on minimize event and restores a minimized window before reopening', () => {
    const parent = new MockBrowserWindow()
    parent.visible = true
    const menu = new TabOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })
    const openMenu = () =>
      menu.open({
        parent: parent as unknown as Electron.BaseWindow,
        items: [{ id: 'tarou', label: 'Tarou' }],
        anchor: { left: 10, top: 10, right: 60, bottom: 40 },
        theme: 'light',
        onSelect: vi.fn(),
      })

    openMenu()
    const popup = createdWindows[createdWindows.length - 1]!
    popup.webContents.emit('did-finish-load')
    popup.minimized = true
    popup.emit('minimize')
    expect(popup.hide).toHaveBeenCalledTimes(1)

    openMenu()
    expect(popup.restore).toHaveBeenCalledTimes(1)
    expect(popup.minimized).toBe(false)
    menu.dispose()
  })
})
