import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  createdCompanionWindows,
  createdWebContentsViews,
  MockBrowserWindow,
  MockView,
  MockWebContentsView,
} = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const createdWindows: Array<{ win: MockBrowserWindow }> = []
  const createdViews: MockWebContentsView[] = []

  class MockWebContents extends EE {
    private static nextId = 100
    readonly id = MockWebContents.nextId++
    readonly navigationHistory = {
      canGoBack: () => false,
      canGoForward: () => false,
      goBack: () => {},
      goForward: () => {},
    }
    private destroyed = false
    private zoomFactor = 1
    private muted = false
    windowOpenHandler:
      | ((details: { url: string; disposition?: string }) => {
          action: string
          overrideBrowserWindowOptions?: { webPreferences?: Record<string, unknown> }
        })
      | null = null
    loadUrlCalls: string[] = []
    reloadCalls = 0
    focusCalls = 0
    urlOverride: string | null = null
    sentMessages: Array<{ channel: string; payload: unknown }> = []
    backgroundThrottlingCalls: boolean[] = []

    isDestroyed(): boolean {
      return this.destroyed
    }
    setBackgroundThrottling(allowed: boolean): void {
      this.backgroundThrottlingCalls.push(allowed)
    }
    setZoomFactor(z: number): void {
      this.zoomFactor = z
    }
    getZoomFactor(): number {
      return this.zoomFactor
    }
    isAudioMuted(): boolean {
      return this.muted
    }
    setAudioMuted(m: boolean): void {
      this.muted = m
    }
    setWindowOpenHandler(
      handler: (details: { url: string; disposition?: string }) => {
        action: string
        overrideBrowserWindowOptions?: { webPreferences?: Record<string, unknown> }
      },
    ): void {
      this.windowOpenHandler = handler
    }
    setUserAgent(): void {}
    getUserAgent(): string {
      return 'Mozilla/5.0'
    }
    async insertCSS(): Promise<string> {
      return ''
    }
    getURL(): string {
      return this.urlOverride ?? 'https://gbf.wiki/'
    }
    getTitle(): string {
      return ''
    }
    async loadURL(url: string): Promise<void> {
      this.urlOverride = url
      this.loadUrlCalls.push(url)
    }
    reload(): void {
      this.reloadCalls += 1
    }
    async loadFile(): Promise<void> {}
    send(channel: string, payload?: unknown): void {
      this.sentMessages.push({ channel, payload })
    }
    focus(): void {
      this.focusCalls += 1
    }
    close(): void {
      this.destroyed = true
    }
  }

  class MockView {
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    visible = true
    backgroundColor = ''
    children: MockView[] = []
    addChildView(child: MockView): void {
      this.children.push(child)
    }
    removeChildView(child: MockView): void {
      this.children = this.children.filter((c) => c !== child)
    }
    setBackgroundColor(color: string): void {
      this.backgroundColor = color
    }
    setBounds(b: { x: number; y: number; width: number; height: number }): void {
      this.bounds = { ...b }
    }
    getBounds() {
      return { ...this.bounds }
    }
    setVisible(v: boolean): void {
      this.visible = v
    }
  }

  class MockWebContentsView extends MockView {
    readonly webContents = new MockWebContents()
    readonly ctorOpts: Record<string, unknown>
    constructor(opts: Record<string, unknown> = {}) {
      super()
      this.ctorOpts = opts
      createdViews.push(this)
    }
  }

  class MockBrowserWindow extends EE {
    private static nextId = 1
    readonly id = MockBrowserWindow.nextId++
    readonly webContents = new MockWebContents()
    readonly contentView = new MockView()
    bounds: { x: number; y: number; width: number; height: number }
    backgroundColor = ''
    readonly ctorOpts: Record<string, unknown>
    visible = true
    minimized = false
    maximized = false
    focused = true
    alwaysOnTop = false
    title = ''
    closeCalls = 0
    private destroyed = false

    constructor(
      opts: { x?: number; y?: number; width?: number; height?: number; backgroundColor?: string } & Record<string, unknown> = {},
    ) {
      super()
      this.ctorOpts = { ...opts }
      this.title = typeof opts.title === 'string' ? opts.title : ''
      this.backgroundColor = opts.backgroundColor ?? ''
      this.bounds = {
        x: opts.x ?? 100,
        y: opts.y ?? 100,
        width: opts.width ?? 600,
        height: opts.height ?? 800,
      }
      createdWindows.push({ win: this })
    }

    isDestroyed(): boolean {
      return this.destroyed
    }
    isMaximized(): boolean {
      return this.maximized
    }
    isMinimized(): boolean {
      return this.minimized
    }
    isFullScreen(): boolean {
      return false
    }
    isVisible(): boolean {
      return this.visible
    }
    show(): void {
      this.visible = true
      this.emit('show')
    }
    showInactive(): void {
      this.visible = true
      this.emit('show')
    }
    hide(): void {
      this.visible = false
      this.emit('hide')
    }
    restore(): void {
      this.minimized = false
      this.emit('restore')
    }
    isFocused(): boolean {
      return this.focused
    }
    isAlwaysOnTop(): boolean {
      return this.alwaysOnTop
    }
    setAlwaysOnTop(flag: boolean): void {
      this.alwaysOnTop = Boolean(flag)
    }
    setMenuBarVisibility(): void {}
    setMenu(): void {}
    setBackgroundColor(color: string): void {
      this.backgroundColor = color
    }
    setTitle(next: string): void {
      this.title = next
    }
    setMinimumSize(): void {}
    setTitleBarOverlay(): void {}
    minimize(): void {
      this.minimized = true
      this.emit('minimize')
    }
    maximize(): void {
      this.maximized = true
      this.emit('maximize')
    }
    unmaximize(): void {
      this.maximized = false
      this.emit('unmaximize')
    }
    setWindowButtonVisibility(): void {}
    hookWindowMessage(): void {}
    focus(): void {}
    async loadFile(): Promise<void> {}
    async loadURL(): Promise<void> {}
    getChildWindows(): MockBrowserWindow[] {
      return []
    }
    getBounds() {
      return { ...this.bounds }
    }
    getContentBounds() {
      return { ...this.bounds }
    }
    getSize(): [number, number] {
      return [this.bounds.width, this.bounds.height]
    }
    getContentSize(): [number, number] {
      return [this.bounds.width, this.bounds.height]
    }
    setBounds(next: { x: number; y: number; width: number; height: number }): void {
      this.bounds = { ...next }
    }
    close(): void {
      this.closeCalls += 1
      this.destroyed = true
      this.emit('closed')
    }
    destroy(): void {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('closed')
    }
  }

  return {
    createdCompanionWindows: createdWindows,
    createdWebContentsViews: createdViews,
    MockBrowserWindow,
    MockView,
    MockWebContentsView,
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    isPackaged: false,
  },
  BaseWindow: MockBrowserWindow,
  BrowserWindow: MockBrowserWindow,
  View: MockView,
  WebContentsView: MockWebContentsView,
  clipboard: { writeText: vi.fn() },
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  screen: {
    getDisplayMatching: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    })),
    getPrimaryDisplay: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    })),
    getCursorScreenPoint: vi.fn(() => ({ x: 500, y: 500 })),
  },
}))

vi.mock('../../src/main/gameSurfaceOverlay', () => ({
  GameSurfaceOverlay: class {
    readonly bookmarks = {
      ownsWebContents: () => false,
      getCurrentOverlayState: () => null,
      setInteractive: () => {},
      syncLayout: () => {},
      pushState: () => {},
      hideImmediate: () => {},
      releaseIfHidden: () => false,
      syncAlwaysOnTop: () => {},
      syncOpacity: () => {},
      dispose: () => {},
    }
    readonly floatingBall = {
      ownsWebContents: () => false,
      setInteractive: () => {},
      setInteractionActive: () => {},
      showFeedback: () => {},
      getCurrentSnapshot: () => null,
      syncLayout: () => {},
      hideImmediate: () => {},
      releaseIfHidden: () => false,
      syncAlwaysOnTop: () => {},
      syncOpacity: () => {},
      dispose: () => {},
    }
    readonly gesture = {
      prewarm: () => {},
      isReady: () => false,
      isVisible: () => false,
      showFrame: () => {},
      fadeOut: () => {},
      hideImmediate: () => {},
      releaseIfHidden: () => false,
      syncAlwaysOnTop: () => {},
      syncOpacity: () => {},
      dispose: () => {},
    }
    init(): void {}
    syncAlwaysOnTop(): void {}
    syncOpacity(): void {}
    ownsWebContents(): boolean {
      return false
    }
    hideImmediate(): void {}
    releaseIfHidden(): boolean {
      return false
    }
    dispose(): void {}
  },
}))

import { Menu, type MenuItemConstructorOptions } from 'electron'
import { CompanionWindowManager } from '../../src/main/companionWindow'
import { DEFAULT_BOOKMARK_CONFIG } from '../../src/shared/bookmarks'
import { translate } from '../../src/shared/i18n'
import {
  COMPANION_EXTERNAL_CHROME_HEIGHT,
  COMPANION_TITLE_BAR_HEIGHT,
  MAX_EXTERNAL_COMPANION_TABS,
  type CompanionWindowManagerOptions,
} from '../../src/main/companion/types'
import { WindowDockManager } from '../../src/main/windowDockManager'
import {
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  type GameEntryId,
} from '../../src/shared/types'

const DEFAULT_PROFILE = {
  id: DEFAULT_PROFILE_ID,
  name: DEFAULT_PROFILE_NAME,
  partition: DEFAULT_PROFILE_PARTITION,
  color: '#38bdf8',
  isDefault: true,
  isRunning: true,
  createdAt: 0,
}

describe('CompanionWindowManager external multi-tab', () => {
  const tempDirs: string[] = []

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    createdCompanionWindows.length = 0
    createdWebContentsViews.length = 0
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  function createManager(
    dir: string,
    dockManager: WindowDockManager,
    gameEntry: GameEntryId = 'web',
    extraOptions: Partial<CompanionWindowManagerOptions> = {},
  ): CompanionWindowManager {
    return new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
      getDefaultGameEntry: () => gameEntry,
      ...extraOptions,
    })
  }

  it('reuses existing external window for tabs, honors forceNewWindow, and keeps GBF companion 34px + gamePreload', () => {
    const dir = makeTempDir('ext-tabs-reuse-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      mgr.open({ url: 'https://gbf.wiki/Main_Page' })
      expect(createdCompanionWindows).toHaveLength(1)
      const extWin = createdCompanionWindows[0].win
      const extView1 = createdWebContentsViews[0]
      expect((extView1.ctorOpts.webPreferences as { preload?: string })?.preload).toBeUndefined()
      expect(extWin.contentView.children[0].bounds.y).toBe(COMPANION_EXTERNAL_CHROME_HEIGHT)

      // Opening another external URL appends a tab in the same window
      mgr.open({ url: 'https://gbf.huijiwiki.com/wiki/Home' })
      expect(createdCompanionWindows).toHaveLength(1)
      const extTitlebarWc = extWin.webContents as unknown as Electron.WebContents
      const stateAfterTwo = mgr.getTitlebarStateBySender(extTitlebarWc)!
      expect(stateAfterTwo.windowKind).toBe('external')
      expect(stateAfterTwo.tabs).toHaveLength(2)
      expect(stateAfterTwo.activeTabId).toBe('tab-2')
      expect(createdWebContentsViews[0].visible).toBe(false)
      expect(createdWebContentsViews[1].visible).toBe(true)

      // forceNewWindow opens a separate external BrowserWindow
      mgr.open({ url: 'https://kamigame.jp/gbf/', forceNewWindow: true })
      expect(createdCompanionWindows).toHaveLength(2)

      // GBF game companion window remains single-row 34px and keeps gamePreload.js
      mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      expect(createdCompanionWindows).toHaveLength(3)
      const gbfWin = createdCompanionWindows[2].win
      const gbfView = createdWebContentsViews.at(-1)!
      expect(String((gbfView.ctorOpts.webPreferences as { preload?: string }).preload)).toContain(
        'gamePreload.js',
      )
      expect(gbfWin.contentView.children[0].bounds.y).toBe(COMPANION_TITLE_BAR_HEIGHT)
      const gbfState = mgr.getTitlebarStateBySender(gbfWin.webContents as unknown as Electron.WebContents)!
      expect(gbfState.windowKind).toBe('game')
      expect(gbfState.tabs).toBeUndefined()
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('passes maxTouchPoints=0 additionalArguments only for GREE game companion windows', () => {
    for (const [entry, expectedGameArgs] of [
      ['gree', ['--blink-settings=maxTouchPoints=0']],
      ['web', undefined],
      ['steam', undefined],
    ] as const) {
      createdCompanionWindows.length = 0
      createdWebContentsViews.length = 0
      const dir = makeTempDir(`companion-zero-touch-${entry}-`)
      const dockManager = new WindowDockManager({ profileDataDir: dir })
      const mgr = createManager(dir, dockManager, entry)
      try {
        mgr.open({ url: 'https://gbf.wiki/Main_Page' })
        const extView = createdWebContentsViews.at(-1)!
        expect(
          (extView.ctorOpts.webPreferences as { additionalArguments?: string[] } | undefined)
            ?.additionalArguments,
        ).toBeUndefined()

        mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
        const gameView = createdWebContentsViews.at(-1)!
        expect(
          (gameView.ctorOpts.webPreferences as { additionalArguments?: string[] } | undefined)
            ?.additionalArguments,
        ).toEqual(expectedGameArgs)
      } finally {
        mgr.closeAll()
        dockManager.dispose()
      }
    }
  })

  it('supports newTab, activateTab, closeTab, shortcuts, 12-tab cap, and disposition tab handling', () => {
    const dir = makeTempDir('ext-tabs-actions-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      mgr.open({ url: 'https://gbf.wiki/Page1' })
      const win = createdCompanionWindows[0].win
      const titlebarWc = win.webContents as unknown as Electron.WebContents
      const view1 = createdWebContentsViews[0]

      // windowOpenHandler foreground-tab vs background-tab vs new-window
      const resFg = view1.webContents.windowOpenHandler!({
        url: 'https://gbf.wiki/FgPage',
        disposition: 'foreground-tab',
      })
      expect(resFg.action).toBe('deny')
      let state = mgr.getTitlebarStateBySender(titlebarWc)!
      expect(state.tabs).toHaveLength(2)
      expect(state.activeTabId).toBe('tab-2')

      const resBg = view1.webContents.windowOpenHandler!({
        url: 'https://gbf.wiki/BgPage',
        disposition: 'background-tab',
      })
      expect(resBg.action).toBe('deny')
      state = mgr.getTitlebarStateBySender(titlebarWc)!
      expect(state.tabs).toHaveLength(3)
      expect(state.activeTabId).toBe('tab-2')

      const resWin = view1.webContents.windowOpenHandler!({
        url: 'https://gbf.wiki/Popup',
        disposition: 'new-window',
      })
      expect(resWin.action).toBe('allow')

      // Blank newTab increments focusAddressBarSeq
      const prevSeq = state.focusAddressBarSeq ?? 0
      mgr.handleTitlebarAction(titlebarWc, { action: 'newTab' })
      state = mgr.getTitlebarStateBySender(titlebarWc)!
      expect(state.tabs).toHaveLength(4)
      expect(state.focusAddressBarSeq).toBe(prevSeq + 1)

      // Activate & cycle shortcuts (Cmd/Ctrl+1, Ctrl+Tab)
      const isMac = process.platform === 'darwin'
      const preventDefault = vi.fn()
      win.webContents.emit(
        'before-input-event',
        { preventDefault },
        { type: 'keyDown', key: '1', control: !isMac, meta: isMac, alt: false, shift: false },
      )
      expect(preventDefault).toHaveBeenCalled()
      expect(mgr.getTitlebarStateBySender(titlebarWc)!.activeTabId).toBe('tab-1')

      win.webContents.emit(
        'before-input-event',
        { preventDefault },
        { type: 'keyDown', key: 'Tab', control: true, meta: false, alt: false, shift: false },
      )
      expect(mgr.getTitlebarStateBySender(titlebarWc)!.activeTabId).toBe('tab-2')

      // Cap at MAX_EXTERNAL_COMPANION_TABS (12)
      while ((mgr.getTitlebarStateBySender(titlebarWc)!.tabs?.length ?? 0) < MAX_EXTERNAL_COMPANION_TABS) {
        mgr.handleTitlebarAction(titlebarWc, { action: 'newTab' })
      }
      state = mgr.getTitlebarStateBySender(titlebarWc)!
      expect(state.tabs).toHaveLength(MAX_EXTERNAL_COMPANION_TABS)
      expect(state.canOpenNewTab).toBe(false)

      // Further newTab is ignored once capped
      mgr.handleTitlebarAction(titlebarWc, { action: 'newTab' })
      expect(mgr.getTitlebarStateBySender(titlebarWc)!.tabs).toHaveLength(MAX_EXTERNAL_COMPANION_TABS)

      // Foreground-tab link once at cap spills cleanly into a new external companion window
      const overflowRes = view1.webContents.windowOpenHandler!({
        url: 'https://gbf.wiki/OverflowTab',
        disposition: 'foreground-tab',
      })
      expect(overflowRes.action).toBe('deny')
      expect(createdCompanionWindows).toHaveLength(2)

      // Close tabs down to 1, then closing last tab closes the window
      while ((mgr.getTitlebarStateBySender(titlebarWc)!.tabs?.length ?? 0) > 1) {
        const tabs = mgr.getTitlebarStateBySender(titlebarWc)!.tabs!
        mgr.handleTitlebarAction(titlebarWc, { action: 'closeTab', tabId: tabs.at(-1)!.id })
      }
      expect(win.isDestroyed()).toBe(false)
      const lastTabId = mgr.getTitlebarStateBySender(titlebarWc)!.tabs![0].id
      mgr.handleTitlebarAction(titlebarWc, { action: 'closeTab', tabId: lastTabId })
      expect(win.closeCalls).toBe(1)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('mutes and restores all tabs on BossKey hide/show and cleans up all views on closeAll', () => {
    const dir = makeTempDir('ext-tabs-bosskey-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      mgr.open({ url: 'https://gbf.wiki/One' })
      mgr.open({ url: 'https://gbf.wiki/Two' })
      const win = createdCompanionWindows[0].win
      const view1 = createdWebContentsViews[0]
      const view2 = createdWebContentsViews[1]

      mgr.hideForBossKey(true)
      expect(win.visible).toBe(false)
      expect(view1.webContents.isAudioMuted()).toBe(true)
      expect(view2.webContents.isAudioMuted()).toBe(true)

      mgr.restoreFromBossKey()
      expect(win.visible).toBe(true)
      expect(view1.webContents.isAudioMuted()).toBe(false)
      expect(view2.webContents.isAudioMuted()).toBe(false)

      mgr.closeAll()
      expect(view1.webContents.isDestroyed()).toBe(true)
      expect(view2.webContents.isDestroyed()).toBe(true)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('hides minimized companion windows on Win32 BossKey and restores them minimized', () => {
    const dir = makeTempDir('ext-tabs-bosskey-min-')
    const dockManager = new WindowDockManager({ profileDataDir: dir, platform: 'win32' })
    const mgr = createManager(dir, dockManager)

    try {
      mgr.open({ url: 'https://gbf.wiki/One' })
      const win = createdCompanionWindows[0].win
      const hideSpy = vi.spyOn(win, 'hide')
      const showInactiveSpy = vi.spyOn(win, 'showInactive')
      const minimizeSpy = vi.spyOn(win, 'minimize')

      // Simulate Win32 minimized window state (isVisible=false, isMinimized=true, contentSize=[0,0])
      const clipView = win.contentView.children[0]!
      const initialClipBounds = { ...clipView.bounds }
      expect(initialClipBounds.width).toBeGreaterThan(100)
      expect(initialClipBounds.height).toBeGreaterThan(100)
      const origGetContentSize = win.getContentSize.bind(win)
      win.getContentSize = () => (win.isMinimized() ? [0, 0] : origGetContentSize())

      win.minimized = true
      win.visible = false

      mgr.hideForBossKey(true)
      expect(hideSpy).toHaveBeenCalledTimes(1)
      expect(win.visible).toBe(false)

      showInactiveSpy.mockClear()
      minimizeSpy.mockClear()
      mgr.restoreFromBossKey()
      mgr.syncTopChromeSettings({ animate: false })
      expect(showInactiveSpy).toHaveBeenCalledTimes(1)
      expect(minimizeSpy).toHaveBeenCalledTimes(1)
      expect(win.isMinimized()).toBe(true)
      expect(clipView.bounds).toEqual(initialClipBounds)

      // Taskbar restore without 'resize' preserves full view bounds
      win.restore()
      expect(clipView.bounds).toEqual(initialClipBounds)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('passes top-bar target when opening bookmark manager from companion top bookmark bar or popup menu', () => {
    const dir = makeTempDir('ext-tabs-bm-manager-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const onOpenBookmarkManager = vi.fn()
    const mgr = new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
      onOpenBookmarkManager,
    })

    try {
      mgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })
      const win = createdCompanionWindows[0].win
      const titlebarWc = win.webContents as unknown as Electron.WebContents

      mgr.handleTitlebarAction(titlebarWc, { action: 'openBookmarkManager' })
      expect(onOpenBookmarkManager).toHaveBeenLastCalledWith('top-bar')

      const buildMock = vi.mocked(Menu.buildFromTemplate)
      buildMock.mockClear()
      mgr.handleTitlebarAction(titlebarWc, {
        action: 'popupBookmarkMenu',
        bookmarkMenuMode: 'all',
        anchorX: 40,
      })
      expect(buildMock).toHaveBeenCalledTimes(1)
      const template = buildMock.mock.calls[0]![0] as MenuItemConstructorOptions[]
      const manageItem = template.find(
        (item) => item.label === translate('zh', 'menus.toolbar.manageBookmarks'),
      )
      expect(manageItem).toBeDefined()
      onOpenBookmarkManager.mockClear()
      manageItem!.click?.({} as never, undefined, {} as never)
      expect(onOpenBookmarkManager).toHaveBeenCalledWith('top-bar')
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('forwards overflowBookmarkIndices and bar mode for companion top bookmark bar menus and syncs bookmarkTopBarOverflowMode', () => {
    const dir = makeTempDir('ext-tabs-bm-overflow-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const activateBookmarkByIndex = vi.fn()
    const bookmarkManager = {
      registerRuntime: vi.fn(),
      unregisterRuntime: vi.fn(),
      syncOverlay: vi.fn(),
      setHoveredIndex: vi.fn(),
      setGameInputFocused: vi.fn(),
      hasNonReloadBookmarkForKey: vi.fn(() => false),
      getState: vi.fn(() => ({
        list: [
          { id: 'bm-1', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
          { id: 'bm-2', name: '编队', url: '#party', background: '#5fc829', index: 2, parent: 0, keymap: '' },
          { id: 'bm-3', name: '水滴', url: '#shop/exchange/trajectory', background: '#8dc3dd', index: 3, parent: 0, keymap: '' },
        ],
        config: { ...DEFAULT_BOOKMARK_CONFIG, topBarOverflowMode: 'scroll' as const },
      })),
      getExternalQuickSites: vi.fn(() => []),
      activateBookmarkByIndex,
    }
    const mgr = new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      bookmarkManager: bookmarkManager as never,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
      getDefaultTopChromeTier: () => 2,
    })

    try {
      mgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })
      const win = createdCompanionWindows[0].win
      const titlebarWc = win.webContents as unknown as Electron.WebContents

      const titlebarState = mgr.getTitlebarStateBySender(titlebarWc)
      expect(titlebarState?.bookmarkTopBarOverflowMode).toBe('scroll')

      const buildMock = vi.mocked(Menu.buildFromTemplate)
      buildMock.mockClear()
      mgr.handleTitlebarAction(titlebarWc, {
        action: 'popupBookmarkMenu',
        bookmarkMenuMode: 'overflow',
        overflowBookmarkIndices: [2],
        anchorX: 120,
      })
      expect(buildMock).toHaveBeenCalledTimes(1)
      const overflowTemplate = buildMock.mock.calls[0]![0] as MenuItemConstructorOptions[]
      expect(overflowTemplate[0]?.label).toBe('水滴')
      expect(overflowTemplate.some((item) => item.label === '首页')).toBe(false)
      expect(overflowTemplate.some((item) => item.label === '编队')).toBe(false)
      overflowTemplate[0]!.click?.({} as never, undefined, {} as never)
      expect(activateBookmarkByIndex).toHaveBeenCalledWith(2, expect.any(String))

      buildMock.mockClear()
      mgr.handleTitlebarAction(titlebarWc, {
        action: 'popupBookmarkMenu',
        bookmarkMenuMode: 'bar',
        anchorX: 40,
      })
      const barTemplate = buildMock.mock.calls[0]![0] as MenuItemConstructorOptions[]
      expect(barTemplate.some((item) => item.label === '首页')).toBe(false)
      expect(barTemplate.some((item) => item.label === '水滴')).toBe(false)
      expect(
        barTemplate.some((item) => item.label === translate('zh', 'menus.toolbar.manageBookmarks')),
      ).toBe(true)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('opens background-tab links from companion windows in new companion windows and handles openBookmarkInCompanion', () => {
    const dir = makeTempDir('ext-tabs-bg-companion-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const bookmarkManager = {
      registerRuntime: vi.fn(),
      unregisterRuntime: vi.fn(),
      syncOverlay: vi.fn(),
      setHoveredIndex: vi.fn(),
      setGameInputFocused: vi.fn(),
      hasNonReloadBookmarkForKey: vi.fn(() => false),
      getState: vi.fn(() => ({ list: [], config: {} })),
      activateBookmarkByIndex: vi.fn(),
      openBookmarkInCompanion: vi.fn(() => true),
      reorderTopBarBookmark: vi.fn(),
      getExternalQuickSites: vi.fn(() => []),
    }
    const mgr = new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      bookmarkManager: bookmarkManager as never,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
    })

    try {
      // 1) Game companion window: middle-click / Ctrl+click on GBF link opens a NEW game companion window
      mgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })
      expect(createdCompanionWindows).toHaveLength(1)
      const firstGameView = createdWebContentsViews[0]!
      const firstGameWc = firstGameView.webContents
      const initialLoads = [...firstGameWc.loadUrlCalls]

      expect(
        firstGameWc.windowOpenHandler!({
          url: 'https://game.granbluefantasy.jp/#party/index/0/npc/0',
          disposition: 'background-tab',
        }),
      ).toEqual({ action: 'deny' })
      expect(createdCompanionWindows).toHaveLength(2)
      expect(firstGameWc.loadUrlCalls).toEqual(initialLoads)
      expect(createdWebContentsViews[1]!.webContents.loadUrlCalls).toContain(
        'https://game.granbluefantasy.jp/#party/index/0/npc/0',
      )

      // 2) Game companion window: background-tab external link opens an external companion window
      expect(
        firstGameWc.windowOpenHandler!({
          url: 'https://gbf.wiki/Dark_Opus_Weapons',
          disposition: 'background-tab',
        }),
      ).toEqual({ action: 'deny' })
      expect(createdCompanionWindows).toHaveLength(3)
      const externalView = createdWebContentsViews[2]!
      expect(externalView.webContents.loadUrlCalls).toContain('https://gbf.wiki/Dark_Opus_Weapons')

      // 3) External companion window: background-tab GBF link opens a game companion window
      expect(
        externalView.webContents.windowOpenHandler!({
          url: 'https://game.granbluefantasy.jp/#quest/assist',
          disposition: 'background-tab',
        }),
      ).toEqual({ action: 'deny' })
      expect(createdCompanionWindows).toHaveLength(4)
      expect(createdWebContentsViews[3]!.webContents.loadUrlCalls).toContain(
        'https://game.granbluefantasy.jp/#quest/assist',
      )

      // 4) Game companion window: foreground-tab to GBF still navigates in-place, auth origin stays popup
      expect(
        firstGameWc.windowOpenHandler!({
          url: 'https://game.granbluefantasy.jp/#list',
          disposition: 'foreground-tab',
        }),
      ).toEqual({ action: 'deny' })
      expect(firstGameWc.loadUrlCalls).toContain('https://game.granbluefantasy.jp/#list')
      expect(
        firstGameWc.windowOpenHandler!({
          url: 'https://connect.mobage.jp/login',
          disposition: 'background-tab',
        }).action,
      ).toBe('allow')

      // 5) Companion titlebar openBookmarkInCompanion delegates to bookmarkManager with entry runtimeKey
      const titlebarWc = createdCompanionWindows[0]!.win.webContents as unknown as Electron.WebContents
      mgr.handleTitlebarAction(titlebarWc, {
        action: 'openBookmarkInCompanion',
        bookmarkIndex: 2,
      })
      expect(bookmarkManager.openBookmarkInCompanion).toHaveBeenCalledWith(
        2,
        expect.stringContaining('default::'),
      )
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('detects and reloads only live GBF game companion windows while skipping external and auth windows', () => {
    const dir = makeTempDir('ext-tabs-gbf-reload-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
    })

    try {
      expect(mgr.hasOpenGbfGameWindow()).toBe(false)
      expect(mgr.reloadOpenGbfGameWindows()).toBe(0)

      // External companion window must not count as a GBF game window.
      mgr.open({ url: 'https://gbf.wiki/Dark_Opus_Weapons' })
      const externalWc = createdWebContentsViews[0]!.webContents
      expect(mgr.hasOpenGbfGameWindow()).toBe(false)
      expect(mgr.reloadOpenGbfGameWindows()).toBe(0)

      // Game companion window on Mobage OAuth must also be skipped.
      mgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })
      const authGameWc = createdWebContentsViews[1]!.webContents
      authGameWc.urlOverride = 'https://connect.mobage.jp/login'
      expect(mgr.hasOpenGbfGameWindow()).toBe(false)
      expect(mgr.reloadOpenGbfGameWindows()).toBe(0)

      // Live GBF game windows (web + steam) are detected and selectively reloaded.
      mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const webGbfWc = createdWebContentsViews[2]!.webContents
      mgr.open({ url: 'https://steam.granbluefantasy.com/#mypage' })
      const steamGbfWc = createdWebContentsViews[3]!.webContents

      expect(mgr.hasOpenGbfGameWindow()).toBe(true)
      expect(mgr.reloadOpenGbfGameWindows()).toBe(2)
      expect(externalWc.reloadCalls).toBe(0)
      expect(authGameWc.reloadCalls).toBe(0)
      expect(webGbfWc.reloadCalls).toBe(1)
      expect(steamGbfWc.reloadCalls).toBe(1)

      // Destroyed GBF game windows are ignored.
      webGbfWc.close()
      expect(mgr.reloadOpenGbfGameWindows()).toBe(1)
      expect(webGbfWc.reloadCalls).toBe(1)
      expect(steamGbfWc.reloadCalls).toBe(2)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('records source-tagged navigation and unresponsive diagnostics for game companion windows only when enabled', () => {
    const dir = makeTempDir('companion-game-diagnostics-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    let enabled = false
    const recorded: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
    const diagnosticsSink = Object.assign(
      (entry: { category: string; event: string; data?: Record<string, unknown> }) => {
        recorded.push(entry)
      },
      { isEnabled: () => enabled },
    )
    const mgr = new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      diagnosticsSink,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
    })

    try {
      mgr.open({ url: 'https://game.granbluefantasy.jp/#raid_multi/1' })
      const gameWc = createdWebContentsViews[0]!.webContents

      // Disabled sink records nothing
      gameWc.emit('did-start-navigation', {
        url: 'https://game.granbluefantasy.jp/#raid_multi/1',
        isMainFrame: true,
        isSameDocument: false,
      })
      gameWc.emit('unresponsive')
      gameWc.emit('responsive')
      expect(recorded).toHaveLength(0)

      // Enabled sink records companion-tagged timeline events
      enabled = true
      gameWc.emit('did-start-navigation', {
        url: 'https://game.granbluefantasy.jp/#raid_multi/1',
        isMainFrame: true,
        isSameDocument: false,
      })
      gameWc.emit('unresponsive')
      gameWc.emit('responsive')

      expect(recorded.map((e) => e.event)).toEqual([
        'did-start-navigation',
        'webcontents-unresponsive',
        'webcontents-responsive',
      ])
      for (const entry of recorded) {
        expect(entry.data?.source).toBe('companion:1')
      }
      expect(typeof recorded[2]!.data?.durationMs).toBe('number')
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('keeps backgroundThrottling enabled on external companion tabs and popups while toggling game companions', () => {
    const dir = makeTempDir('companion-bg-throttling-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    let keepRunning = true
    const mgr = new CompanionWindowManager({
      profile: DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
      getKeepRunningInBackground: () => keepRunning,
    })

    try {
      // 1. External companion initial tab and additional tabs always keep throttling enabled
      mgr.open({ url: 'https://gbf.wiki/Dark_Opus_Weapons' })
      const initialExtView = createdWebContentsViews[0]!
      expect(
        (initialExtView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(true)
      expect(initialExtView.webContents.backgroundThrottlingCalls).toEqual([true])

      // Second tab via reusable external window openExternalTab()
      mgr.open({ url: 'https://kamigame.jp/granbluefantasy/' })
      const secondExtView = createdWebContentsViews[1]!
      expect(
        (secondExtView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(true)
      expect(secondExtView.webContents.backgroundThrottlingCalls).toEqual([true])

      // Third tab via external background-tab window.open handler
      const bgTabDecision = initialExtView.webContents.windowOpenHandler?.({
        url: 'https://gbf.wiki/Main_Page',
        disposition: 'background-tab',
      })
      expect(bgTabDecision?.action).toBe('deny')
      const thirdExtView = createdWebContentsViews[2]!
      expect(
        (thirdExtView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(true)
      expect(thirdExtView.webContents.backgroundThrottlingCalls).toEqual([true])

      // External window.open popup stays throttled in both override options and did-create-window
      const extPopupDecision = initialExtView.webContents.windowOpenHandler?.({
        url: 'https://accounts.example.com/oauth',
        disposition: 'new-window',
      })
      expect(extPopupDecision?.action).toBe('allow')
      expect(
        extPopupDecision?.overrideBrowserWindowOptions?.webPreferences?.backgroundThrottling,
      ).toBe(true)
      const extPopupWin = new MockBrowserWindow()
      initialExtView.webContents.emit('did-create-window', extPopupWin)
      expect(extPopupWin.webContents.backgroundThrottlingCalls).toEqual([true])

      // 2. Game companion window and its popups follow keepRunningInBackground
      mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const gameView = createdWebContentsViews[3]!
      expect(
        (gameView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(false)
      expect(gameView.webContents.backgroundThrottlingCalls).toEqual([false])

      const gamePopupDecision = gameView.webContents.windowOpenHandler?.({
        url: 'https://connect.mobage.jp/login',
        disposition: 'new-window',
      })
      expect(gamePopupDecision?.action).toBe('allow')
      expect(
        gamePopupDecision?.overrideBrowserWindowOptions?.webPreferences?.backgroundThrottling,
      ).toBe(false)
      const gamePopupWin = new MockBrowserWindow()
      gameView.webContents.emit('did-create-window', gamePopupWin)
      expect(gamePopupWin.webContents.backgroundThrottlingCalls).toEqual([false])

      // 3. Toggling keepRunningInBackground updates game companions/popups only; external stays untouched
      keepRunning = false
      mgr.setKeepRunningInBackground(false)

      // Newly opened game popup while keepRunning=false must start throttled in both options and did-create-window
      const throttledGamePopupDecision = gameView.webContents.windowOpenHandler?.({
        url: 'https://connect.mobage.jp/login',
        disposition: 'new-window',
      })
      expect(throttledGamePopupDecision?.action).toBe('allow')
      expect(
        throttledGamePopupDecision?.overrideBrowserWindowOptions?.webPreferences
          ?.backgroundThrottling,
      ).toBe(true)
      const throttledGamePopupWin = new MockBrowserWindow()
      gameView.webContents.emit('did-create-window', throttledGamePopupWin)
      expect(throttledGamePopupWin.webContents.backgroundThrottlingCalls).toEqual([true])

      keepRunning = true
      mgr.setKeepRunningInBackground(true)

      expect(initialExtView.webContents.backgroundThrottlingCalls).toEqual([true])
      expect(secondExtView.webContents.backgroundThrottlingCalls).toEqual([true])
      expect(thirdExtView.webContents.backgroundThrottlingCalls).toEqual([true])
      expect(extPopupWin.webContents.backgroundThrottlingCalls).toEqual([true])

      expect(gameView.webContents.backgroundThrottlingCalls).toEqual([false, true, false])
      expect(gamePopupWin.webContents.backgroundThrottlingCalls).toEqual([false, true, false])
      expect(throttledGamePopupWin.webContents.backgroundThrottlingCalls).toEqual([true, false])
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('follows getDefaultMuted for new game companions, isolates per-window toggles, and preserves initial mute across boss key', () => {
    const dir = makeTempDir('companion-mute-game-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    let mainMuted = true
    const mgr = createManager(dir, dockManager, 'web', {
      getDefaultMuted: () => mainMuted,
    })

    try {
      const gameSummary1 = mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })!
      const gameWin1 = createdCompanionWindows[0]!.win
      const gameWc1 = createdWebContentsViews[0]!.webContents
      const gameTitlebar1 = gameWin1.webContents as unknown as Electron.WebContents
      expect(gameSummary1.isMuted).toBe(true)
      expect(gameWc1.isAudioMuted()).toBe(true)
      expect(mgr.getTitlebarStateBySender(gameTitlebar1)?.isMuted).toBe(true)

      // Explicit options.isMuted overrides getDefaultMuted()
      const gameSummaryOverride = mgr.open({
        url: 'https://game.granbluefantasy.jp/#mypage',
        isMuted: false,
      })!
      expect(gameSummaryOverride.isMuted).toBe(false)
      expect(createdWebContentsViews[1]!.webContents.isAudioMuted()).toBe(false)

      // Toggling mute on a game companion affects only that window
      mgr.handleTitlebarAction(gameTitlebar1, { action: 'toggleMute' })
      expect(gameWc1.isAudioMuted()).toBe(false)
      const gameOpenedWhileMainMuted = mgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })!
      const gameWc2 = createdWebContentsViews.at(-1)!.webContents
      expect(gameOpenedWhileMainMuted.isMuted).toBe(true)
      expect(gameWc2.isAudioMuted()).toBe(true)

      // Boss key hide/restore preserves each window's mute state, including windows opened while hidden
      mgr.hideForBossKey(true)
      const gameOpenedDuringBossKey = mgr.open({
        url: 'https://game.granbluefantasy.jp/#raid_multi/1',
      })!
      const gameWcDuringBossKey = createdWebContentsViews.at(-1)!.webContents
      expect(gameOpenedDuringBossKey.isMuted).toBe(true)
      mgr.restoreFromBossKey()
      expect(gameWc1.isAudioMuted()).toBe(false)
      expect(gameWc2.isAudioMuted()).toBe(true)
      expect(gameWcDuringBossKey.isAudioMuted()).toBe(true)

      // Reopening after main window unmutes opens an unmuted game companion
      mgr.closeAll()
      mainMuted = false
      const reopenedGame = mgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })!
      expect(reopenedGame.isMuted).toBe(false)
      expect(createdWebContentsViews.at(-1)!.webContents.isAudioMuted()).toBe(false)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('keeps external companion tabs unmuted by default and inherits tab mute on duplicate, new-window, and boss-key restore', () => {
    const dir = makeTempDir('companion-mute-external-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager, 'web', {
      getDefaultMuted: () => true,
    })

    try {
      // External companion ignores getDefaultMuted() = true and starts unmuted
      const extSummary = mgr.open({ url: 'https://gbf.wiki/Dark_Opus_Weapons' })!
      const extWin = createdCompanionWindows[0]!.win
      const extTitlebar = extWin.webContents as unknown as Electron.WebContents
      const extTab1Wc = createdWebContentsViews[0]!.webContents
      expect(extSummary.isMuted).toBe(false)
      expect(extTab1Wc.isAudioMuted()).toBe(false)

      // Toggling mute on tab-1 only updates tab-1
      mgr.handleTitlebarAction(extTitlebar, { action: 'toggleMute' })
      expect(extTab1Wc.isAudioMuted()).toBe(true)

      // Reusing existing external window without explicit isMuted opens an unmuted tab
      const viewsBeforeReuse = createdWebContentsViews.length
      mgr.open({ url: 'https://kamigame.jp/granbluefantasy/' })
      expect(createdWebContentsViews.length).toBe(viewsBeforeReuse + 1)
      const extTab2Wc = createdWebContentsViews.at(-1)!.webContents
      expect(extTab2Wc.isAudioMuted()).toBe(false)
      expect(mgr.getTitlebarStateBySender(extTitlebar)?.isMuted).toBe(false)

      // Duplicating muted tab-1 inherits isMuted: true
      const buildMock = vi.mocked(Menu.buildFromTemplate)
      buildMock.mockClear()
      mgr.handleTitlebarAction(extTitlebar, {
        action: 'popupTabContextMenu',
        tabId: 'tab-1',
        anchorX: 40,
      })
      const tabMenu1 = buildMock.mock.calls.at(-1)![0] as MenuItemConstructorOptions[]
      const duplicateItem = tabMenu1.find(
        (item) => item.label === translate('zh', 'menus.companionWindow.duplicateTab'),
      )
      expect(duplicateItem).toBeDefined()
      const viewsBeforeDup = createdWebContentsViews.length
      duplicateItem!.click?.({} as never, undefined, {} as never)
      expect(createdWebContentsViews.length).toBe(viewsBeforeDup + 1)
      const dupTabWc = createdWebContentsViews.at(-1)!.webContents
      expect(dupTabWc.isAudioMuted()).toBe(true)
      expect(mgr.getTitlebarStateBySender(extTitlebar)?.isMuted).toBe(true)

      // Tab created with isMuted: true during boss key keeps muted state after restoreFromBossKey
      mgr.hideForBossKey(true)
      mgr.open({ url: 'https://gbf.wiki/Main_Page', isMuted: true })
      const bossKeyTabWc = createdWebContentsViews.at(-1)!.webContents
      expect(bossKeyTabWc.isAudioMuted()).toBe(true)
      mgr.restoreFromBossKey()
      expect(bossKeyTabWc.isAudioMuted()).toBe(true)
      expect(extTab2Wc.isAudioMuted()).toBe(false)

      // Opening muted tab-1 in a new window inherits isMuted: true
      buildMock.mockClear()
      mgr.handleTitlebarAction(extTitlebar, {
        action: 'popupTabContextMenu',
        tabId: 'tab-1',
        anchorX: 40,
      })
      const tabMenu2 = buildMock.mock.calls.at(-1)![0] as MenuItemConstructorOptions[]
      const openInNewWinItem = tabMenu2.find(
        (item) => item.label === translate('zh', 'menus.companionWindow.openTabInNewWindow'),
      )
      expect(openInNewWinItem).toBeDefined()
      const winsBeforeNewWin = createdCompanionWindows.length
      openInNewWinItem!.click?.({} as never, undefined, {} as never)
      expect(createdCompanionWindows.length).toBe(winsBeforeNewWin + 1)
      const newExtWin = createdCompanionWindows.at(-1)!.win
      const newExtWc = createdWebContentsViews.at(-1)!.webContents
      expect(newExtWc.isAudioMuted()).toBe(true)
      expect(
        mgr.getTitlebarStateBySender(newExtWin.webContents as unknown as Electron.WebContents)
          ?.isMuted,
      ).toBe(true)
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })
})
