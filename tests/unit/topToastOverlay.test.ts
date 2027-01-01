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
    private opacity = 1

    setIgnoreMouseEvents = vi.fn()
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    setOpacity = vi.fn((next: number) => {
      this.opacity = next
    })
    getOpacity = (): number => this.opacity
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
      this.visible = options.show !== false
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
  dispatchToolbarToast,
  TOP_TOAST_DURATION_MS,
  TOP_TOAST_HOVER_RESUME_MS,
  TOP_TOAST_STRIP_HEIGHT,
  TopToastOverlay,
  resolveTopToastStripBounds,
} from '@main/topToastOverlay'
import { applyOpacityToWindow } from '@main/windowOpacityController'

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

  it('keeps minOpacity readability floor while active, refreshes same-id timer without re-sending, and restores synced opacity on hide', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({})
    parent.setOpacity(0.15)
    const overlay = new TopToastOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      theme: 'light',
    })
    overlay.init(parent as unknown as Electron.BaseWindow)
    overlay.syncOpacity(0.15)

    const anchor = { x: 100, y: 60, width: 820, height: 600 }
    const shown = overlay.show(
      { title: '窗口不透明度', message: '按 Ctrl+Shift+O 可随时恢复 100% 不透明' },
      anchor,
      { id: 'low-window-opacity-hint', durationMs: 4500, minOpacity: 1 },
    )
    expect(shown).toBe(true)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(true)
    expect(overlay.isActiveId('other-id')).toBe(false)

    const win = createdWindows[createdWindows.length - 1]
    // Starts at 100% readable opacity despite the 15% parent window (win32 locks WS_EX_LAYERED at 1.0 on init)
    expect(win.getOpacity()).toBe(1)
    if (process.platform === 'win32') {
      expect(win.setOpacity).toHaveBeenCalledTimes(1)
      expect(win.setOpacity).toHaveBeenCalledWith(1)
    } else {
      expect(win.setOpacity).not.toHaveBeenCalled()
    }

    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledTimes(1)

    // Subsequent slider drag syncs (overlay.syncOpacity + child-window applyOpacityToWindow) never dim the toast
    overlay.syncOpacity(0.1)
    applyOpacityToWindow(win, 0.05)
    expect(win.getOpacity()).toBe(1)

    // Refreshing the same toast id extends its duration without re-sending state (no fade restart)
    vi.advanceTimersByTime(3000)
    overlay.show(
      { title: '窗口不透明度', message: '按 Ctrl+Shift+O 可随时恢复 100% 不透明' },
      anchor,
      { id: 'low-window-opacity-hint', durationMs: 4500, minOpacity: 1 },
    )
    expect(win.webContents.send).toHaveBeenCalledTimes(1)

    // Original 4500ms mark has passed, but refreshed timer still keeps it alive
    vi.advanceTimersByTime(2000)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(true)
    expect(win.hide).not.toHaveBeenCalled()

    // After the refreshed 4500ms elapses, toast hides first and then clears floor back to synced opacity (0.1)
    vi.advanceTimersByTime(2500)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(false)
    expect(win.hide).toHaveBeenCalledTimes(1)
    expect(win.getOpacity()).toBe(0.1)

    // Re-showing with minOpacity raises the already-created window back to 100% before showing
    overlay.show(
      { title: '窗口不透明度', message: '按 Ctrl+Shift+O 可随时恢复 100% 不透明' },
      anchor,
      { id: 'low-window-opacity-hint', durationMs: 4500, minOpacity: 1 },
    )
    expect(win.getOpacity()).toBe(1)

    // hideById ignores mismatched ids and hides matching id
    expect(overlay.hideById('unrelated')).toBe(false)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(true)
    expect(overlay.hideById('low-window-opacity-hint')).toBe(true)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(false)
    expect(win.getOpacity()).toBe(0.1)

    // Replacing a floored toast with a normal toast clears the floor
    overlay.show(
      { title: '窗口不透明度', message: '按 Ctrl+Shift+O 可随时恢复 100% 不透明' },
      anchor,
      { id: 'low-window-opacity-hint', durationMs: 4500, minOpacity: 1 },
    )
    expect(win.getOpacity()).toBe(1)
    overlay.show({ title: '剪贴板', message: '已复制当前网址' }, anchor)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(false)
    expect(win.getOpacity()).toBe(0.1)

    overlay.dispose()
  })

  it('bails out cleanly before setting an opacity floor when parent window is missing or destroyed', () => {
    const overlay = new TopToastOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })
    const anchor = { x: 100, y: 60, width: 820, height: 600 }
    expect(
      overlay.show({ title: '窗口不透明度', message: 'hint' }, anchor, { minOpacity: 1 }),
    ).toBe(false)
    expect(createdWindows).toHaveLength(0)

    const parent = new MockBrowserWindow({})
    parent.destroy()
    overlay.init(parent as unknown as Electron.BaseWindow)
    expect(
      overlay.show({ title: '窗口不透明度', message: 'hint' }, anchor, { minOpacity: 1 }),
    ).toBe(false)
    expect(createdWindows).toHaveLength(1)
  })

  it('routes normal vs minOpacity toasts across darwin and non-darwin platforms without overlap', () => {
    const anchor = { x: 10, y: 20, width: 800, height: 600 }
    const show = vi.fn(() => true)
    const hideImmediate = vi.fn()
    const sendDomToast = vi.fn()
    const toast = { title: '窗口不透明度', message: '提示' }

    // Non-darwin always uses TopToastOverlay and never pushes DOM toasts
    expect(
      dispatchToolbarToast({
        platform: 'win32',
        payload: toast,
        topToastOverlay: { show, hideImmediate },
        getAnchorBounds: () => anchor,
        sendDomToast,
      }),
    ).toBe(true)
    expect(show).toHaveBeenCalledWith(toast, anchor, undefined)
    expect(sendDomToast).not.toHaveBeenCalled()

    // Darwin normal toast hides any lingering overlay and uses DOM toast
    show.mockClear()
    expect(
      dispatchToolbarToast({
        platform: 'darwin',
        payload: toast,
        topToastOverlay: { show, hideImmediate },
        getAnchorBounds: () => anchor,
        sendDomToast,
      }),
    ).toBe(true)
    expect(show).not.toHaveBeenCalled()
    expect(hideImmediate).toHaveBeenCalledTimes(1)
    expect(sendDomToast).toHaveBeenCalledWith(toast)

    // Darwin minOpacity toast renders via TopToastOverlay and clears DOM toast when shown
    hideImmediate.mockClear()
    sendDomToast.mockClear()
    const opts = { id: 'low-window-opacity-hint', durationMs: 4500, minOpacity: 1 }
    expect(
      dispatchToolbarToast({
        platform: 'darwin',
        payload: toast,
        options: opts,
        topToastOverlay: { show, hideImmediate },
        getAnchorBounds: () => anchor,
        sendDomToast,
      }),
    ).toBe(true)
    expect(show).toHaveBeenCalledWith(toast, anchor, opts)
    expect(sendDomToast).toHaveBeenCalledWith(null)

    // Darwin action-only toast (without minOpacity) also routes through TopToastOverlay
    sendDomToast.mockClear()
    show.mockClear()
    const actionOnlyOpts = {
      id: 'action-only',
      action: { id: 'act', label: '或点此恢复 100%', onClick: () => {} },
    }
    expect(
      dispatchToolbarToast({
        platform: 'darwin',
        payload: toast,
        options: actionOnlyOpts,
        topToastOverlay: { show, hideImmediate },
        getAnchorBounds: () => anchor,
        sendDomToast,
      }),
    ).toBe(true)
    expect(show).toHaveBeenCalledWith(toast, anchor, actionOnlyOpts)
    expect(sendDomToast).toHaveBeenCalledWith(null)

    // Darwin minOpacity toast dropped (e.g. minimized window) leaves DOM toast untouched
    sendDomToast.mockClear()
    show.mockReturnValueOnce(false)
    expect(
      dispatchToolbarToast({
        platform: 'darwin',
        payload: toast,
        options: opts,
        topToastOverlay: { show, hideImmediate },
        getAnchorBounds: () => null,
        sendDomToast,
      }),
    ).toBe(false)
    expect(sendDomToast).not.toHaveBeenCalled()
  })

  it('supports clickable action buttons with selective hit-testing, hover pause, and click-through restoration', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({})
    parent.setOpacity(0.15)
    const overlay = new TopToastOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      theme: 'light',
    })
    overlay.init(parent as unknown as Electron.BaseWindow)
    overlay.syncOpacity(0.15)

    const onClick = vi.fn()
    const anchor = { x: 100, y: 60, width: 820, height: 600 }
    expect(
      overlay.show(
        { title: '窗口不透明度', message: '按 Ctrl+Shift+O 可恢复 100%' },
        anchor,
        {
          id: 'low-window-opacity-hint',
          durationMs: 4500,
          minOpacity: 1,
          action: { id: 'restore-window-opacity', label: '或点此恢复 100%', onClick },
        },
      ),
    ).toBe(true)

    const win = createdWindows[createdWindows.length - 1]
    expect(overlay.ownsWebContents(win.webContents as unknown as Electron.WebContents)).toBe(true)
    // Interactive toast enables mouse forwarding while remaining click-through outside the button
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: true })

    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: true,
      title: '窗口不透明度',
      message: '按 Ctrl+Shift+O 可恢复 100%',
      theme: 'light',
      language: 'zh',
      action: { id: 'restore-window-opacity', label: '或点此恢复 100%' },
    })

    // Theme update preserves the action payload
    overlay.setTheme('dark')
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: true,
      title: '窗口不透明度',
      message: '按 Ctrl+Shift+O 可恢复 100%',
      theme: 'dark',
      language: 'zh',
      action: { id: 'restore-window-opacity', label: '或点此恢复 100%' },
    })

    // Hovering button toggles interactive mode and pauses auto-hide indefinitely
    overlay.setInteractive(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    overlay.setHover(true)
    vi.advanceTimersByTime(10_000)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(true)
    expect(win.hide).not.toHaveBeenCalled()

    // Leaving button restores click-through and resumes hide timer after TOP_TOAST_HOVER_RESUME_MS
    overlay.setInteractive(false)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    overlay.setHover(false)
    vi.advanceTimersByTime(TOP_TOAST_HOVER_RESUME_MS - 100)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(true)

    // Mismatched action id is ignored; matching action hides toast, disables forwarding, and invokes callback
    expect(overlay.handleAction('wrong-action')).toBe(false)
    expect(onClick).not.toHaveBeenCalled()

    expect(overlay.handleAction('restore-window-opacity')).toBe(true)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(overlay.isActiveId('low-window-opacity-hint')).toBe(false)
    expect(win.hide).toHaveBeenCalledTimes(1)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    expect(win.getOpacity()).toBe(0.15)

    // Normal toast afterwards stays purely click-through and rejects setInteractive(true)
    overlay.show({ title: '窗口不透明度', message: '已恢复 100% 不透明' }, anchor)
    overlay.setInteractive(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.TOP_TOAST_STATE, {
      visible: true,
      title: '窗口不透明度',
      message: '已恢复 100% 不透明',
      theme: 'dark',
      language: 'zh',
    })

    // Replacing a hovered action toast with a different action toast resets hover & interactive and schedules hide
    overlay.show(
      { title: 'A', message: 'first' },
      anchor,
      { id: 'toast-a', durationMs: 2000, action: { id: 'act-a', label: 'A', onClick: () => {} } },
    )
    overlay.setInteractive(true)
    overlay.setHover(true)
    overlay.show(
      { title: 'B', message: 'second' },
      anchor,
      { id: 'toast-b', durationMs: 2000, action: { id: 'act-b', label: 'B', onClick: () => {} } },
    )
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    vi.advanceTimersByTime(2000)
    expect(overlay.isActiveId('toast-b')).toBe(false)

    overlay.dispose()
  })
})
