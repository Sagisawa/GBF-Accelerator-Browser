import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
} from '../../src/shared/types'

const { createdBrowserWindows, createdViews, MockBrowserWindow, MockWebContentsView } = vi.hoisted(
  () => {
    const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
    const windows: MockBrowserWindow[] = []
    const views: MockWebContentsView[] = []

    class MockWebContents extends EE {
      readonly id = 200
      destroyed = false
      loadUrlCalls: string[] = []
      windowOpenHandler: ((details: { url: string }) => { action: string }) | null = null
      isDestroyed = () => this.destroyed
      getURL = () => this.loadUrlCalls.at(-1) ?? ''
      setBackgroundThrottling = vi.fn()
      setAudioMuted = vi.fn()
      setZoomFactor = vi.fn()
      insertCSS = vi.fn(async () => '')
      setWindowOpenHandler = (fn: (details: { url: string }) => { action: string }) => {
        this.windowOpenHandler = fn
      }
      loadURL = vi.fn(async (url: string) => {
        this.loadUrlCalls.push(url)
      })
      executeJavaScript = vi.fn(async () => {})
      close = vi.fn(() => {
        this.destroyed = true
      })
      openDevTools = vi.fn()
      reload = vi.fn()
    }

    class MockView {
      bounds = { x: 0, y: 0, width: 0, height: 0 }
      visible = true
      children: unknown[] = []
      addChildView = vi.fn((child: unknown) => {
        this.children.push(child)
      })
      removeChildView = vi.fn((child: unknown) => {
        this.children = this.children.filter((c) => c !== child)
      })
      setBackgroundColor = vi.fn()
      setBounds = vi.fn((b: { x: number; y: number; width: number; height: number }) => {
        this.bounds = { ...b }
      })
      setVisible = vi.fn((v: boolean) => {
        this.visible = v
      })
    }

    class MockWebContentsView extends MockView {
      readonly webContents = new MockWebContents()
      readonly ctorOpts: Record<string, unknown>
      constructor(opts: Record<string, unknown> = {}) {
        super()
        this.ctorOpts = opts
        views.push(this)
      }
    }

    class MockBrowserWindow extends EE {
      readonly contentView = new MockView()
      readonly webContents = new MockWebContents()
      readonly ctorOpts: Record<string, unknown>
      bounds: { x: number; y: number; width: number; height: number }
      title = ''
      visible = false
      minimized = false
      destroyed = false
      loadUrlCalls: string[] = []
      loadFileCalls: string[] = []

      constructor(
        opts: { x?: number; y?: number; width?: number; height?: number; title?: string } & Record<
          string,
          unknown
        > = {},
      ) {
        super()
        this.ctorOpts = { ...opts }
        this.title = opts.title ?? ''
        this.bounds = {
          x: opts.x ?? 100,
          y: opts.y ?? 100,
          width: opts.width ?? 400,
          height: opts.height ?? 820,
        }
        windows.push(this)
      }

      isDestroyed = () => this.destroyed
      isVisible = () => this.visible
      isMinimized = () => this.minimized
      isAlwaysOnTop = () => false
      setAlwaysOnTop = vi.fn()
      setBackgroundColor = vi.fn()
      setTitleBarOverlay = vi.fn()
      setTitle = vi.fn()
      show = vi.fn(() => {
        this.visible = true
        this.emit('show')
      })
      showInactive = vi.fn(() => {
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
        this.emit('restore')
      })
      focus = vi.fn()
      getBounds = () => ({ ...this.bounds })
      getContentBounds = () => ({ ...this.bounds })
      getContentSize = (): [number, number] => [this.bounds.width, this.bounds.height]
      setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
        this.bounds = { ...next }
        this.emit('resize')
      })
      loadURL = vi.fn(async (url: string) => {
        this.loadUrlCalls.push(url)
      })
      loadFile = vi.fn(async (filePath: string) => {
        this.loadFileCalls.push(filePath)
      })
      destroy = vi.fn(() => {
        this.destroyed = true
        this.emit('closed')
      })
    }

    return {
      createdBrowserWindows: windows,
      createdViews: views,
      MockBrowserWindow,
      MockWebContentsView,
    }
  },
)

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), isPackaged: false },
  BaseWindow: MockBrowserWindow,
  BrowserWindow: MockBrowserWindow,
  WebContentsView: MockWebContentsView,
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
  },
}))

vi.mock('../../src/main/tarouPanelStyle', () => ({
  attachTarouSidePanelNormalization: vi.fn(),
}))

import {
  TOOL_PANEL_MAX_WIDTH,
  TOOL_PANEL_TAROU_TOP_OFFSET,
  TOOL_PANEL_WINDOW_KEY,
  ToolPanelWindow,
} from '../../src/main/toolPanelWindow'
import {
  createTarouCompatProfile,
  GENERIC_EXTENSION_COMPAT_PROFILE,
} from '../../src/main/extensionCompatProfile'
import { attachTarouSidePanelNormalization } from '../../src/main/tarouPanelStyle'
import { WindowDockManager } from '../../src/main/windowDockManager'

const tempDirs: string[] = []

function makeTempDir(prefix = 'tool-panel-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  createdBrowserWindows.length = 0
  createdViews.length = 0
  vi.useRealTimers()
  vi.clearAllMocks()
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('ToolPanelWindow', () => {
  function createHarness(overrides?: {
    initialVisible?: boolean
    platform?: NodeJS.Platform
    onBeforeSidePanelExpand?: () => void
  }) {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({
      profileDataDir: dir,
      ...(overrides?.platform ? { platform: overrides.platform } : {}),
    })
    const anchor = new MockBrowserWindow({ x: 200, y: 80, width: 520, height: 860 })
    anchor.visible = true
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)

    const onUserHidden = vi.fn()
    const onPanelWidthCommitted = vi.fn()
    const navigateGame = vi.fn()

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialWidth: 420,
      initialActiveTab: 'tarou',
      initialVisible: overrides?.initialVisible ?? false,
      getGameMuted: () => false,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame,
      onUserHidden,
      onPanelWidthCommitted,
      onBeforeSidePanelExpand: overrides?.onBeforeSidePanelExpand,
    })

    return { dir, dockManager, anchor, panel, onUserHidden, onPanelWidthCommitted }
  }

  it('creates BrowserWindow lazily on show(), hides without destroying on user close, and remounts Tarou', () => {
    const { dockManager, panel, onUserHidden } = createHarness()

    // Lazy creation: stays unallocated while collapsed
    expect(panel.getWindow()).toBeNull()
    expect(createdBrowserWindows).toHaveLength(1) // anchor only

    panel.mountTarouSidePanel('chrome-extension://tarou/sidepanel.html', {} as never)
    expect(panel.getTarouSidePanelWebContents()).toBeNull()

    panel.show()
    const win = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    expect(win).not.toBeNull()
    expect(win.isVisible()).toBe(true)
    // Snap right next to anchor (x=200 + 520 = 720) with matching anchor height (860)
    expect(win.getBounds()).toEqual({ x: 720, y: 80, width: 420, height: 860 })

    // Tarou sidePanelView mounts at 76px below 32px titlebar + 44px tabbar
    expect(panel.getSidePanelInfo()).toEqual({
      mounted: true,
      url: 'chrome-extension://tarou/sidepanel.html',
    })
    expect(createdViews[0].bounds).toEqual({
      x: 0,
      y: TOOL_PANEL_TAROU_TOP_OFFSET,
      width: 420,
      height: 860 - TOOL_PANEL_TAROU_TOP_OFFSET,
    })

    // Native user close intercepts and hides window + notifies runtime without disposing
    const closeEvent = { preventDefault: vi.fn() }
    win.emit('close', closeEvent)
    expect(closeEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(win.isVisible()).toBe(false)
    expect(onUserHidden).toHaveBeenCalledTimes(1)
    expect(panel.getTarouSidePanelWebContents()).toBeNull()
    expect(panel.getSidePanelInfo().mounted).toBe(false)

    // Showing again remounts Tarou cleanly
    panel.show()
    expect(panel.getSidePanelInfo().mounted).toBe(true)

    // Switching away from Tarou tab unmounts sidePanelView, switching back remounts it
    panel.setActiveTabState('accelerator', false)
    expect(panel.getSidePanelInfo().mounted).toBe(false)
    panel.setActiveTabState('tarou', false)
    expect(panel.getSidePanelInfo().mounted).toBe(true)

    panel.dispose()
    dockManager.dispose()
  })

  it('commits manual width resize changes on settle without echoing programmatic setPanelWidth', () => {
    vi.useFakeTimers()
    const { dockManager, panel, onPanelWidthCommitted } = createHarness()

    panel.show()
    const win = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>

    panel.setPanelWidth(540)
    vi.advanceTimersByTime(200)
    expect(onPanelWidthCommitted).not.toHaveBeenCalled()

    win.bounds.width = 610
    win.emit('resize')
    vi.advanceTimersByTime(150)
    expect(onPanelWidthCommitted).toHaveBeenCalledTimes(1)
    expect(onPanelWidthCommitted).toHaveBeenCalledWith(610)

    panel.dispose()
    dockManager.dispose()
  })

  it('positions and flips left-docked panel away from far-left screen edge BEFORE calling show()', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    dockManager.setToolPanelMode('left')
    const anchor = new MockBrowserWindow({ x: 500, y: 80, width: 520, height: 860 })
    anchor.visible = true
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialWidth: 420,
      initialActiveTab: 'tarou',
      initialVisible: false,
      getGameMuted: () => false,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
    })

    // Open docked on left first (anchor x=500 -> panel x=80), then user closes panel
    panel.show()
    const win = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    expect(win.getBounds()).toEqual({ x: 80, y: 80, width: 420, height: 860 })
    panel.hide()

    // Track relative call order between setBounds and show()
    const callOrder: string[] = []
    win.setBounds.mockImplementation((next) => {
      callOrder.push(`setBounds:${next.x}`)
      win.bounds = { ...next }
      win.emit('resize')
    })
    win.show.mockImplementation(() => {
      callOrder.push(`show:${win.bounds.x}`)
      win.visible = true
      win.emit('show')
    })

    // Drag main window flush to far-left screen edge, then reopen panel
    anchor.setBounds({ x: 0, y: 80, width: 520, height: 860 })
    panel.show()

    // setBounds must have moved panel to x=520 (right side, zero overlap) BEFORE show()
    expect(callOrder[0]).toBe('setBounds:520')
    expect(callOrder[1]).toBe('show:520')
    expect(win.getBounds()).toEqual({ x: 520, y: 80, width: 420, height: 860 })

    panel.dispose()
    dockManager.dispose()
  })

  it('routes sidePanel normalization and URL interception through compatProfile', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const navigateGeneric = vi.fn()
    let activeProfile = GENERIC_EXTENSION_COMPAT_PROFILE

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      initialActiveTab: 'tarou',
      getGameMuted: () => false,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: navigateGeneric,
      getExtensionCompatProfile: () => activeProfile,
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
    })

    panel.show()

    // 1. Generic profile: no Tarou CSS normalization and no GBF URL interception
    panel.mountTarouSidePanel('chrome-extension://generic/panel.html', {} as never)
    const genericView = createdViews[0]
    expect(attachTarouSidePanelNormalization).not.toHaveBeenCalled()
    const genericOpenRes = genericView.webContents.windowOpenHandler?.({
      url: 'https://game.granbluefantasy.jp/#quest',
    })
    expect(genericOpenRes?.action).toBe('allow')
    expect(navigateGeneric).not.toHaveBeenCalled()

    // 2. Switch to Tarou profile and remount: normalizes Tarou sidePanel and intercepts GBF URLs
    activeProfile = createTarouCompatProfile()
    panel.unmountTarouSidePanel(false)
    panel.mountTarouSidePanel('chrome-extension://tarou/src/views/sidePanel/main.html', {} as never)
    const tarouView = createdViews[1]
    expect(attachTarouSidePanelNormalization).toHaveBeenCalledTimes(1)
    expect(attachTarouSidePanelNormalization).toHaveBeenCalledWith(tarouView.webContents)
    const tarouOpenRes = tarouView.webContents.windowOpenHandler?.({
      url: 'https://game.granbluefantasy.jp/#quest',
    })
    expect(tarouOpenRes?.action).toBe('deny')
    expect(navigateGeneric).toHaveBeenCalledWith('https://game.granbluefantasy.jp/#quest')

    panel.dispose()
    dockManager.dispose()
  })

  it('formats profile-aware window titles and blocks HTML <title> overrides', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir })

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      initialActiveTab: 'tarou',
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
    })

    const win = panel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    expect(win.title).toBe('功能面板 · 主账号')

    const preventDefault = vi.fn()
    win.webContents.emit('page-title-updated', { preventDefault }, 'GBF Tool Panel')
    expect(preventDefault).toHaveBeenCalledTimes(1)

    panel.setProfile({
      id: 'p-111',
      name: '111',
      partition: 'persist:gbf-p-111',
      color: '#38bdf8',
      isDefault: false,
      isRunning: true,
      createdAt: 1,
    })
    expect(win.setTitle).toHaveBeenLastCalledWith('功能面板 · 111')

    panel.setLanguage('en')
    expect(win.setTitle).toHaveBeenLastCalledWith('Tool Panel · 111')

    panel.dispose()
    dockManager.dispose()
  })

  it('ignores resize commits while dockManager is syncing and clamps inflated persisted widths', () => {
    vi.useFakeTimers()
    const { dir, dockManager, anchor, panel, onPanelWidthCommitted } = createHarness()

    panel.show()
    const win = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    const origSetBounds = win.setBounds
    win.setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      origSetBounds({ ...next, width: next.width + 2 })
    })

    // Moving the anchor triggers syncAllDockedWindows -> win.setBounds(+2 DPI) -> win.emit('resize')
    // while dockManager.isSyncingBounds() is true; width must NOT be committed back to layout.json.
    anchor.bounds.x += 20
    anchor.emit('move')
    vi.advanceTimersByTime(200)
    expect(win.getBounds().width).toBe(422)
    expect(onPanelWidthCommitted).not.toHaveBeenCalled()

    // Async OS resize echo matching lastObservedBoundsAfterSync is also ignored
    win.emit('resize')
    vi.advanceTimersByTime(200)
    expect(onPanelWidthCommitted).not.toHaveBeenCalled()

    panel.dispose()
    dockManager.dispose()

    // Seed dock-state.json with an inflated width (2400px) and verify ToolPanelWindow self-heals it
    fs.writeFileSync(
      path.join(dir, 'dock-state.json'),
      JSON.stringify({
        toolPanelMode: 'right',
        tarouPopupMode: 'none',
        profileWindowMode: 'none',
        companionMode: 'none',
        placements: {
          'toolPanel:main': {
            windowKey: 'toolPanel:main',
            kind: 'toolPanel',
            dockSide: 'right',
            bounds: { x: 720, y: 80, width: 2400, height: 860 },
          },
        },
      }),
      'utf8',
    )

    const reloadedDock = new WindowDockManager({ profileDataDir: dir })
    const anchor2 = new MockBrowserWindow({ x: 200, y: 80, width: 520, height: 860 })
    anchor2.visible = true
    reloadedDock.setAnchorWindow(anchor2 as unknown as Electron.BaseWindow)

    const healedPanel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager: reloadedDock,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialWidth: 420,
      initialActiveTab: 'tarou',
      initialVisible: true,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
    })

    const healedWin = healedPanel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    expect(healedWin.getBounds().width).toBeLessThanOrEqual(TOOL_PANEL_MAX_WIDTH + 32)

    healedPanel.dispose()
    reloadedDock.dispose()
  })

  it('uses hidden titleBarStyle without Windows titleBarOverlay on detached tool panel', () => {
    const dir = makeTempDir('toolpanel-titlebar-hidden-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
    })

    const win = panel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    expect(win.setTitleBarOverlay).not.toHaveBeenCalled()
    panel.setTheme('dark')
    expect(win.setTitleBarOverlay).not.toHaveBeenCalled()

    panel.dispose()
    dockManager.dispose()
  })

  it('closes mounted tarouSidePanelView WebContents if window emits closed externally bypassing dispose()', () => {
    const { dockManager, panel } = createHarness()

    panel.mountTarouSidePanel('chrome-extension://tarou/sidepanel.html', {} as never)
    panel.show()
    const win = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    const mountedView = createdViews[0]!
    expect(mountedView.webContents.isDestroyed()).toBe(false)
    expect(win.contentView.children).toContain(mountedView)

    win.emit('closed')
    expect(mountedView.webContents.close).toHaveBeenCalledTimes(1)
    expect(mountedView.webContents.isDestroyed()).toBe(true)
    expect(win.contentView.children).not.toContain(mountedView)

    panel.dispose()
    dockManager.dispose()
  })

  it('forwards Alt+D / Command+D address bar shortcut from detached tool panel', () => {
    const dir = makeTempDir('toolpanel-address-shortcut-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const onFocusAddressBar = vi.fn()

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
      onFocusAddressBar,
    })

    const win = panel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    const preventDefault = vi.fn()
    const input =
      process.platform === 'darwin'
        ? { type: 'keyDown', key: 'd', code: 'KeyD', meta: true, control: false, alt: false, shift: false }
        : { type: 'keyDown', key: 'd', code: 'KeyD', alt: true, control: false, meta: false, shift: false }

    win.webContents.emit('before-input-event', { preventDefault }, input)

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(onFocusAddressBar).toHaveBeenCalledTimes(1)

    panel.dispose()
    dockManager.dispose()
  })

  it('forwards the platform always-on-top shortcut from the detached tool panel to the main window', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const onToggleAlwaysOnTop = vi.fn()
    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
      onToggleAlwaysOnTop,
    })

    const win = panel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    const preventDefault = vi.fn()
    const input =
      process.platform === 'darwin'
        ? { type: 'keyDown', key: 't', code: 'KeyT', meta: true, control: false, alt: false, shift: false }
        : { type: 'keyDown', key: 't', code: 'KeyT', alt: true, control: false, meta: false, shift: false }

    win.webContents.emit('before-input-event', { preventDefault }, input)

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(onToggleAlwaysOnTop).toHaveBeenCalledTimes(1)

    panel.dispose()
    dockManager.dispose()
  })

  it('forwards the reset window opacity shortcut from the detached tool panel to the main window', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const onResetWindowOpacity = vi.fn()
    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
      onResetWindowOpacity,
    })

    const win = panel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    const preventDefault = vi.fn()
    const input =
      process.platform === 'darwin'
        ? { type: 'keyDown', key: 'O', code: 'KeyO', meta: true, shift: true, control: false, alt: false }
        : { type: 'keyDown', key: 'O', code: 'KeyO', control: true, shift: true, meta: false, alt: false }

    win.webContents.emit('before-input-event', { preventDefault }, input)

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(onResetWindowOpacity).toHaveBeenCalledTimes(1)

    panel.dispose()
    dockManager.dispose()
  })

  it('preserves content height and compensates win32 DPI drift during setPanelWidth', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir, platform: 'win32' })
    try {
      const panel = new ToolPanelWindow({
        preloadDir: dir,
        rendererDir: dir,
        dockManager,
        profile: {
          id: DEFAULT_PROFILE_ID,
          name: DEFAULT_PROFILE_NAME,
          partition: DEFAULT_PROFILE_PARTITION,
          color: DEFAULT_PROFILE_COLOR,
          isDefault: true,
          isRunning: true,
          createdAt: 0,
        },
        initialWidth: 420,
        initialVisible: true,
        getGameMuted: () => false,
        getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
        navigateGame: vi.fn(),
        onUserHidden: vi.fn(),
        onPanelWidthCommitted: vi.fn(),
      })
      const win = panel.ensureWindow() as unknown as InstanceType<typeof MockBrowserWindow>
      // Simulate Windows titlebar/border overhead (outer 836 vs content 820) and +2px fractional DPI drift on first setBounds
      win.bounds = { x: 100, y: 100, width: 436, height: 836 }
      let frameOffsetH = 16
      let setBoundsAttempt = 0
      win.getContentSize = (): [number, number] => [win.bounds.width - 16, win.bounds.height - frameOffsetH]
      win.setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
        setBoundsAttempt += 1
        // Simulate fractional scaling: first setBounds shrinks client by 2px extra; compensated call lands at 820 content height
        frameOffsetH = setBoundsAttempt === 1 ? 2 : 0
        win.bounds = { ...next }
      })

      panel.setPanelWidth(500)

      expect(win.setBounds).toHaveBeenNthCalledWith(1, { x: 100, y: 100, width: 516, height: 820 })
      expect(win.setBounds).toHaveBeenNthCalledWith(2, { x: 100, y: 100, width: 516, height: 822 })
      expect(win.getContentSize()[1]).toBe(822)
      // Width-only resize must not overwrite dockManager's desired height with raw win.getBounds().height.
      expect(dockManager.getWindowDesiredSize(TOOL_PANEL_WINDOW_KEY)?.width).toBe(516)
      expect(dockManager.getWindowDesiredSize(TOOL_PANEL_WINDOW_KEY)?.height).toBe(820)
      panel.dispose()
    } finally {
      dockManager.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('invokes onShown when opening a hidden panel and onHidden when hiding it', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir, platform: 'darwin' })
    const onShown = vi.fn()
    const onHidden = vi.fn()
    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: false,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onShown,
      onHidden,
      onPanelWidthCommitted: vi.fn(),
    })

    panel.show({ focus: false })
    const win = panel.getWindow()
    expect(win).not.toBeNull()
    expect(onShown).toHaveBeenCalledTimes(1)
    expect(onShown).toHaveBeenLastCalledWith(win)

    // Showing again while already visible should not re-trigger onShown
    panel.show({ focus: true })
    expect(onShown).toHaveBeenCalledTimes(1)

    panel.hide()
    expect(onHidden).toHaveBeenCalledTimes(1)
    expect(onHidden).toHaveBeenCalledWith(win)

    panel.show({ focus: true })
    expect(onShown).toHaveBeenCalledTimes(2)
    expect(onShown).toHaveBeenLastCalledWith(win)

    panel.dispose()
    dockManager.dispose()
  })

  it('stays closed on docked anchor minimize/restore and handles hide-while-minimized cleanly', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir, platform: 'win32' })
    const anchor = new MockBrowserWindow({ x: 200, y: 80, width: 520, height: 860 })
    anchor.visible = true
    // Match real Win32 Electron restore() behavior (restoring also makes the window visible)
    const applyWin32Restore = (w: InstanceType<typeof MockBrowserWindow>) => {
      w.restore = vi.fn(() => {
        w.minimized = false
        w.visible = true
        w.emit('restore')
      })
    }
    applyWin32Restore(anchor)
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)

    const onUserHidden = vi.fn()
    const onShown = vi.fn()
    const onHidden = vi.fn()
    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialWidth: 420,
      initialActiveTab: 'tarou',
      initialVisible: false,
      getGameMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: '', title: '' }),
      navigateGame: vi.fn(),
      onUserHidden,
      onShown,
      onHidden,
      onPanelWidthCommitted: vi.fn(),
    })

    // Open docked tool panel, then close it
    panel.show()
    const win = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>
    applyWin32Restore(win)
    expect(win.isVisible()).toBe(true)
    expect(onShown).toHaveBeenCalledTimes(1)

    const closeEvent = { preventDefault: vi.fn() }
    win.emit('close', closeEvent)
    expect(closeEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(onUserHidden).toHaveBeenCalledTimes(1)
    expect(win.isVisible()).toBe(false)
    expect(panel.isVisibleDesired()).toBe(false)

    // Minimize and restore main window: closed docked tool panel must NOT reopen
    win.minimize.mockClear()
    win.restore.mockClear()
    anchor.minimize()
    expect(win.minimize).not.toHaveBeenCalled()
    expect(win.isMinimized()).toBe(false)

    anchor.restore()
    expect(win.restore).not.toHaveBeenCalled()
    expect(win.isVisible()).toBe(false)
    expect(panel.isVisibleDesired()).toBe(false)

    // Re-open, minimize tool panel itself, then hide/close it: hide() must still call win.hide()
    // even though isVisible() is false while minimized, and neither anchor restore nor Boss Key
    // may resurrect the closed panel.
    panel.show()
    expect(onShown).toHaveBeenCalledTimes(2)
    win.minimize()
    expect(win.isVisible()).toBe(false)
    expect(win.isMinimized()).toBe(true)

    win.hide.mockClear()
    panel.hide()
    expect(win.hide).toHaveBeenCalledTimes(1)
    expect(win.isVisible()).toBe(false)
    expect(win.isMinimized()).toBe(true) // Win32 SW_HIDE preserves iconic state

    win.restore.mockClear()
    anchor.minimize()
    anchor.restore()
    expect(win.restore).not.toHaveBeenCalled()
    expect(win.isVisible()).toBe(false)

    win.showInactive.mockClear()
    panel.hideForBossKey()
    panel.restoreFromBossKey()
    expect(win.showInactive).not.toHaveBeenCalled()
    expect(win.isVisible()).toBe(false)

    // Explicitly opening the panel again still restores it and triggers onShown
    panel.show()
    expect(win.isVisible()).toBe(true)
    expect(win.isMinimized()).toBe(false)
    expect(onShown).toHaveBeenCalledTimes(3)

    panel.dispose()
    dockManager.dispose()
  })

  it('plays audio in mounted side panel with userGesture=true and delegates to playAudioFallback when panel is hidden or on another tab', () => {
    const dir = makeTempDir('tool-panel-audio-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const anchor = new MockBrowserWindow({ x: 200, y: 80, width: 520, height: 860 })
    anchor.visible = true
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)

    const playAudioFallback = vi.fn()
    let gameMuted = false
    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialWidth: 420,
      initialActiveTab: 'tarou',
      initialVisible: true,
      primarySidePanelAudioEnabled: true,
      getGameMuted: () => gameMuted,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
      playAudioFallback,
    })

    const audioUrl =
      'https://prd-game-a-granbluefantasy.akamaized.net/assets/sound/se/treasure_se_6.mp3'
    const fakeSession = {} as Electron.Session

    // Show panel and mount primary side panel view
    panel.show()
    panel.mountPrimarySidePanel('chrome-extension://ext-tarou/src/views/sidePanel/main.html', fakeSession)
    const sideWc = panel.getPrimarySidePanelWebContents() as unknown as {
      executeJavaScript: ReturnType<typeof vi.fn>
    }
    const toolWinWc = panel.getWebContents() as unknown as {
      executeJavaScript: ReturnType<typeof vi.fn>
    }
    expect(sideWc).toBeTruthy()

    // While side panel is open, plays directly inside the extension view with userGesture=true
    panel.playAudioInSidePanel(audioUrl, 0.75)
    expect(sideWc.executeJavaScript).toHaveBeenCalledTimes(1)
    expect(sideWc.executeJavaScript.mock.calls[0]?.[0]).toContain(JSON.stringify(audioUrl))
    expect(sideWc.executeJavaScript.mock.calls[0]?.[0]).toContain('const VOL = 0.75;')
    expect(sideWc.executeJavaScript.mock.calls[0]?.[1]).toBe(true)
    expect(playAudioFallback).not.toHaveBeenCalled()
    expect(toolWinWc.executeJavaScript).not.toHaveBeenCalled()

    // Closing/hiding the tool panel unmounts the side panel; audio must route to playAudioFallback
    // instead of injecting a remote HTTPS URL into CSP-restricted toolPanel.html.
    panel.hide()
    expect(panel.getPrimarySidePanelWebContents()).toBeNull()
    panel.playAudioInSidePanel(audioUrl, 0.5)
    expect(playAudioFallback).toHaveBeenCalledTimes(1)
    expect(playAudioFallback).toHaveBeenLastCalledWith(audioUrl, 0.5)
    expect(toolWinWc.executeJavaScript).not.toHaveBeenCalled()

    // Re-open on a non-Tarou tab: side panel stays unmounted and audio still uses playAudioFallback
    panel.show()
    panel.setActiveTabState('accelerator', false)
    expect(panel.getPrimarySidePanelWebContents()).toBeNull()
    panel.playAudioInSidePanel(audioUrl, 0.9)
    expect(playAudioFallback).toHaveBeenCalledTimes(2)
    expect(playAudioFallback).toHaveBeenLastCalledWith(audioUrl, 0.9)
    expect(toolWinWc.executeJavaScript).not.toHaveBeenCalled()

    // Muting game or disabling Tarou sound suppresses playback completely
    gameMuted = true
    panel.playAudioInSidePanel(audioUrl, 0.8)
    expect(playAudioFallback).toHaveBeenCalledTimes(2)

    gameMuted = false
    panel.setPrimarySidePanelAudioEnabled(false)
    panel.playAudioInSidePanel(audioUrl, 0.8)
    expect(playAudioFallback).toHaveBeenCalledTimes(2)

    panel.dispose()
    dockManager.dispose()
  })

  it('keeps detached tool panel Vue shell throttled while toggling only the mounted extension side panel', () => {
    const dir = makeTempDir('tool-panel-bg-throttling-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const anchor = new MockBrowserWindow({ x: 200, y: 80, width: 520, height: 860 })
    anchor.visible = true
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)

    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialWidth: 420,
      initialActiveTab: 'tarou',
      initialVisible: true,
      keepRunningInBackground: true,
      getGameMuted: () => false,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: vi.fn(),
      onUserHidden: vi.fn(),
      onPanelWidthCommitted: vi.fn(),
    })

    try {
      panel.show()
      const panelWin = createdBrowserWindows.at(-1)!
      expect(panelWin).not.toBe(anchor)
      expect(
        (panelWin.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(true)
      expect(panelWin.webContents.setBackgroundThrottling).not.toHaveBeenCalled()

      panel.mountPrimarySidePanel(
        'chrome-extension://ext-tarou/src/views/sidePanel/main.html',
        {} as Electron.Session,
      )
      const sideView = createdViews.at(-1)!
      expect(
        (sideView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(false)
      expect(sideView.webContents.setBackgroundThrottling).toHaveBeenCalledTimes(1)
      expect(sideView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false)

      panel.setKeepRunningInBackground(false)
      expect(panelWin.webContents.setBackgroundThrottling).not.toHaveBeenCalled()
      expect(sideView.webContents.setBackgroundThrottling).toHaveBeenCalledTimes(2)
      expect(sideView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)

      panel.setKeepRunningInBackground(true)
      expect(panelWin.webContents.setBackgroundThrottling).not.toHaveBeenCalled()
      expect(sideView.webContents.setBackgroundThrottling).toHaveBeenCalledTimes(3)
      expect(sideView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false)

      // Toggling keepRunningInBackground while side panel is unmounted persists to the next mount
      panel.hide()
      expect(panel.getPrimarySidePanelWebContents()).toBeNull()
      panel.setKeepRunningInBackground(false)
      panel.show()
      const remountedSideView = createdViews.at(-1)!
      expect(remountedSideView).not.toBe(sideView)
      expect(
        (remountedSideView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(true)
      expect(remountedSideView.webContents.setBackgroundThrottling).toHaveBeenCalledTimes(1)
      expect(remountedSideView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
      expect(panelWin.webContents.setBackgroundThrottling).not.toHaveBeenCalled()
    } finally {
      panel.dispose()
      dockManager.dispose()
    }
  })

  it('keeps mounted side panel alive on macOS occlusion hide events while unmounting on explicit hide or minimize', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const onBeforeSidePanelExpand = vi.fn()
    const { dockManager, panel } = createHarness({
      initialVisible: true,
      platform: 'darwin',
      onBeforeSidePanelExpand,
    })

    try {
      panel.show()
      expect(onBeforeSidePanelExpand).not.toHaveBeenCalled()
      panel.mountPrimarySidePanel(
        'chrome-extension://ext-tarou/src/views/sidePanel/main.html',
        {} as Electron.Session,
      )
      expect(onBeforeSidePanelExpand).toHaveBeenCalledTimes(1)
      const panelWin = panel.getWindow() as unknown as InstanceType<typeof MockBrowserWindow>
      const sideView = createdViews.at(-1)!
      expect(panelWin.isVisible()).toBe(true)
      expect(sideView.webContents.isDestroyed()).toBe(false)

      // Simulated macOS NSWindowDidChangeOcclusionStateNotification: 'hide' fires with isVisible() === true
      panelWin.emit('hide')
      expect(sideView.webContents.close).not.toHaveBeenCalled()
      expect(panel.getPrimarySidePanelWebContents()).not.toBeNull()

      // Occlusion recovery emits 'show' while side panel is already mounted and must not re-fire expand hook
      panelWin.emit('show')
      expect(onBeforeSidePanelExpand).toHaveBeenCalledTimes(1)

      // Explicit OS hide (win.hide(), Boss Key, or app.hide()): isVisible() becomes false before 'hide'
      panelWin.hide()
      expect(sideView.webContents.close).toHaveBeenCalledTimes(1)
      expect(panel.getPrimarySidePanelWebContents()).toBeNull()

      // Remount and verify expand hook fires once and minimize still unmounts immediately
      panel.show()
      expect(onBeforeSidePanelExpand).toHaveBeenCalledTimes(2)
      const remountedView = createdViews.at(-1)!
      expect(remountedView).not.toBe(sideView)
      panelWin.minimize()
      expect(remountedView.webContents.close).toHaveBeenCalledTimes(1)
      expect(panel.getPrimarySidePanelWebContents()).toBeNull()

      // Non-macOS platforms still unmount unconditionally on 'hide'
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      panelWin.restore()
      panel.show()
      const win32View = createdViews.at(-1)!
      panelWin.emit('hide')
      expect(win32View.webContents.close).toHaveBeenCalledTimes(1)
      expect(panel.getPrimarySidePanelWebContents()).toBeNull()
    } finally {
      panel.dispose()
      dockManager.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })
})
