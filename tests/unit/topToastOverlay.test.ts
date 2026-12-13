import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '@shared/ipcChannels'

const { createdWindows, MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const windows: InstanceType<typeof MockWindow>[] = []

  class MockWC extends EE {
    private destroyed = false
    send = vi.fn()
    isDestroyed = (): boolean => this.destroyed
    destroyMock(): void {
      this.destroyed = true
    }
  }

  class MockWindow extends EE {
    readonly options: Record<string, unknown>
    readonly webContents = new MockWC()
    private destroyed = false
    private visible = false
    private bounds = { x: 0, y: 0, width: 0, height: 0 }

    setIgnoreMouseEvents = vi.fn()
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setBounds = vi.fn((rect: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...rect }
    })
    showInactive = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    destroy = vi.fn(() => {
      this.destroyed = true
      this.webContents.destroyMock()
      this.emit('closed')
    })

    isDestroyed = (): boolean => this.destroyed
    isVisible = (): boolean => this.visible
    isAlwaysOnTop = vi.fn(() => false)
    getBounds = () => ({ ...this.bounds })

    constructor(options: Record<string, unknown>) {
      super()
      this.options = options
      windows.push(this)
    }
  }

  return { createdWindows: windows, MockBrowserWindow: MockWindow }
})

vi.mock('electron', () => ({
  BaseWindow: MockBrowserWindow,
  BrowserWindow: MockBrowserWindow,
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
}))

vi.mock('@main/macClipHelper', () => ({
  isMacPrimaryMouseButtonPressed: () => false,
  registerMacMouseMoveListener: () => () => {},
  setMacWindowAcceptsMouseMoved: () => {},
  setMacWindowExcludedFromWindowsMenu: () => {},
}))

import {
  TOP_TOAST_DURATION_MS,
  TOP_TOAST_STRIP_HEIGHT,
  TopToastOverlay,
  resolveTopToastStripBounds,
} from '@main/topToastOverlay'

describe('TopToastOverlay', () => {
  afterEach(() => {
    createdWindows.length = 0
    vi.useRealTimers()
  })

  it('computes a top strip anchored to the game viewport bounds', () => {
    expect(resolveTopToastStripBounds(null)).toBeNull()
    expect(resolveTopToastStripBounds({ x: 10, y: 20, width: 0, height: 500 })).toBeNull()
    expect(resolveTopToastStripBounds({ x: 100, y: 80, width: 820, height: 600 })).toEqual({
      x: 100,
      y: 80,
      width: 820,
      height: TOP_TOAST_STRIP_HEIGHT,
    })
  })

  it('lazily creates the overlay window on first show, syncs alwaysOnTop/bounds/theme, and auto-hides', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({})
    parent.isAlwaysOnTop.mockReturnValue(true)
    const overlay = new TopToastOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      theme: 'light',
    })

    overlay.init(parent as unknown as Electron.BaseWindow)
    expect(createdWindows).toHaveLength(1)

    overlay.show(
      { title: '用户脚本', message: '已启用「碧蓝幻想翻译」，刷新游戏页后生效' },
      { x: 120, y: 64, width: 900, height: 640 },
    )
    expect(createdWindows).toHaveLength(2)
    const win = createdWindows[createdWindows.length - 1]
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')

    expect(win.setBounds).toHaveBeenCalledWith({
      x: 120,
      y: 64,
      width: 900,
      height: TOP_TOAST_STRIP_HEIGHT,
    })
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).not.toHaveBeenCalled()

    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: true,
      title: '用户脚本',
      message: '已启用「碧蓝幻想翻译」，刷新游戏页后生效',
      theme: 'light',
      language: 'zh',
    })

    overlay.setTheme('dark')
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: true,
      title: '用户脚本',
      message: '已启用「碧蓝幻想翻译」，刷新游戏页后生效',
      theme: 'dark',
      language: 'zh',
    })

    overlay.setLanguage('en')
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: true,
      title: '用户脚本',
      message: '已启用「碧蓝幻想翻译」，刷新游戏页后生效',
      theme: 'dark',
      language: 'en',
    })

    overlay.syncBounds({ x: 140, y: 74, width: 920, height: 640 })
    expect(win.setBounds).toHaveBeenLastCalledWith({
      x: 140,
      y: 74,
      width: 920,
      height: TOP_TOAST_STRIP_HEIGHT,
    })

    vi.advanceTimersByTime(TOP_TOAST_DURATION_MS)
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: false,
      title: '',
      message: '',
      theme: 'dark',
      language: 'en',
    })
    expect(win.hide).toHaveBeenCalledTimes(1)

    overlay.dispose()
    expect(win.destroy).toHaveBeenCalledTimes(1)
  })

  it('allows multi-line wrapping with 3-line clamp in topToastOverlay.html and reserves enough strip height', () => {
    const html = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/topToastOverlay.html'),
      'utf8',
    )
    const pillBlock = html.match(/#pill\s*\{([^}]*)\}/)?.[1] ?? ''
    const contentBlock = html.match(/#content\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(pillBlock).toContain('box-sizing: border-box;')
    expect(pillBlock).toContain('white-space: normal;')
    expect(pillBlock).toContain('overflow-wrap: break-word;')
    expect(pillBlock).not.toContain('white-space: nowrap;')
    expect(pillBlock).not.toContain('text-overflow: ellipsis;')
    expect(contentBlock).toContain('-webkit-line-clamp: 3;')
    expect(contentBlock).toContain('overflow: hidden;')
    expect(TOP_TOAST_STRIP_HEIGHT).toBeGreaterThanOrEqual(88)
  })
})
