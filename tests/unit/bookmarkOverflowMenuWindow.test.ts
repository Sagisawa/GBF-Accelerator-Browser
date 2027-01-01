import { afterEach, describe, expect, it, vi } from 'vitest'

const createdWindows = vi.hoisted(() => [] as InstanceType<typeof MockBrowserWindow>[])

const { MockBrowserWindow, mockMenuPopup } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const mockMenuPopup = vi.fn()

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
    focused = true
    minimized = false
    destroyed = false
    opacity = 1
    bounds = { x: 100, y: 100, width: 820, height: 760 }
    show = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    focus = vi.fn(() => {
      this.focused = true
    })
    setOpacity = vi.fn((value: number) => {
      this.opacity = value
    })
    isFocused = () => this.focused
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

  return { MockBrowserWindow, mockMenuPopup }
})

vi.mock('electron', () => ({
  BrowserWindow: MockBrowserWindow,
  Menu: {
    buildFromTemplate: vi.fn((template: unknown[]) => ({
      popup: (opts: unknown) => mockMenuPopup(template, opts),
    })),
  },
  screen: {
    getDisplayNearestPoint: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    })),
  },
}))

vi.mock('../../src/main/macClipHelper', () => ({
  setMacWindowExcludedFromWindowsMenu: vi.fn(),
}))

import {
  resolveBookmarkOverflowDropTarget,
  type BookmarkOverflowRenderPayload,
} from '../../src/shared/bookmarkOverflowMenu'
import type { BookmarkItem } from '../../src/shared/bookmarks'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'
import {
  BookmarkOverflowMenuWindow,
  DEFAULT_BOOKMARK_OVERFLOW_IDLE_DESTROY_MS,
} from '../../src/main/bookmarkOverflowMenuWindow'
import {
  buildBookmarkOverflowMenuPayload,
  canAddCurrentPageToTopBar,
} from '../../src/main/topBookmarkMenu'

function makeSamplePayload(): BookmarkOverflowRenderPayload {
  return {
    visible: true,
    theme: 'light',
    items: [
      {
        bookmarkIndex: 3,
        label: '水滴',
        disabled: false,
        canOpenInCompanion: true,
        semanticIcon: 'drops',
      },
      {
        bookmarkIndex: 4,
        label: '跳过剧情',
        disabled: false,
        canOpenInCompanion: false,
        semanticIcon: 'forward',
      },
    ],
    actions: {
      addCurrentPage: '将当前页面添加到顶部栏',
      manageBookmarks: '管理书签...',
    },
    layout: {
      addressVisible: true,
      bookmarksVisible: true,
      bookmarksFirst: false,
      orderEnabled: true,
      labels: {
        topBarLayout: '顶栏布局',
        addressRow: '地址栏',
        bookmarksRow: '书签栏',
        bookmarksFirst: '书签栏置顶',
      },
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
  createdWindows.length = 0
  vi.clearAllMocks()
})

describe('BookmarkOverflowMenuWindow', () => {
  it('prewarms lazily on hover, opens immediately once loaded, and auto-destroys after idle timeout', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow()
    parent.visible = true
    createdWindows.length = 0

    const menu = new BookmarkOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    menu.prewarm()
    expect(createdWindows).toHaveLength(1)
    const popup = createdWindows[0]
    expect(popup.loadFile).toHaveBeenCalledTimes(1)
    expect(popup.show).not.toHaveBeenCalled()

    popup.webContents.emit('did-finish-load')
    expect(popup.show).not.toHaveBeenCalled()

    // Clicking >> now opens immediately without creating a second window or reloading.
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks: {
        onActivateBookmark: vi.fn(),
        onOpenBookmarkManager: vi.fn(),
        onToggleLayoutRow: vi.fn(),
        onToggleLayoutOrder: vi.fn(),
      },
    })
    expect(createdWindows).toHaveLength(1)
    expect(popup.loadFile).toHaveBeenCalledTimes(1)
    expect(popup.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.BOOKMARK_OVERFLOW_RENDER,
      expect.objectContaining({ visible: true }),
    )
    expect(popup.show).toHaveBeenCalledTimes(1)
    expect(popup.focus).toHaveBeenCalledTimes(1)

    // Closing hides and schedules idle destroy.
    menu.close({ focusParent: false })
    expect(popup.hide).toHaveBeenCalledTimes(1)
    expect(popup.destroy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(DEFAULT_BOOKMARK_OVERFLOW_IDLE_DESTROY_MS + 10)
    expect(popup.destroy).toHaveBeenCalledTimes(1)
    menu.dispose()
  })

  it('dispatches activate, middle-click openInCompanion, and right-click contextMenu with proper focus semantics', () => {
    const parent = new MockBrowserWindow()
    parent.visible = true
    createdWindows.length = 0

    const menu = new BookmarkOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    const callbacks = {
      onActivateBookmark: vi.fn(),
      onOpenInCompanion: vi.fn(),
      onContextMenu: vi.fn(),
      onAddCurrentPageToTopBar: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onToggleLayoutRow: vi.fn(),
      onToggleLayoutOrder: vi.fn(),
    }

    menu.prewarm()
    const popup = createdWindows[0]
    popup.webContents.emit('did-finish-load')

    // 1. Middle-click -> openInCompanion (must NOT steal focus back to parent)
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks,
    })
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'openInCompanion',
      bookmarkIndex: 3,
    })
    expect(callbacks.onOpenInCompanion).toHaveBeenCalledWith(3)
    expect(parent.focus).not.toHaveBeenCalled()

    // 2. Right-click -> contextMenu keeps overflow popup visible while native context menu is open
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks,
    })
    popup.hide.mockClear()
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'contextMenu',
      bookmarkIndex: 3,
    })
    expect(callbacks.onContextMenu).toHaveBeenCalledWith(3)
    expect(popup.hide).not.toHaveBeenCalled()

    // Popping native context menu over popup suppresses blur-close and stays open on Esc dismiss
    const editClick = vi.fn()
    menu.popupContextMenu([{ label: 'Edit', click: editClick }])
    expect(mockMenuPopup).toHaveBeenCalledTimes(1)
    popup.emit('blur')
    expect(popup.hide).not.toHaveBeenCalled()
    const [, popupOpts] = mockMenuPopup.mock.calls[0] as [
      Array<{ click?: () => void }>,
      { window: unknown; callback?: () => void },
    ]
    expect(popupOpts.window).toBe(popup)
    popup.focused = true
    popupOpts.callback?.()
    expect(popup.hide).not.toHaveBeenCalled()

    // Clicking an action inside the context menu closes the overflow popup and runs the action
    const [wrappedItems] = mockMenuPopup.mock.calls[0] as [
      Array<{ click?: () => void }>,
      unknown,
    ]
    wrappedItems[0]?.click?.()
    expect(popup.hide).toHaveBeenCalledTimes(1)
    expect(editClick).toHaveBeenCalledTimes(1)

    // 3. Left-click -> activate (focuses parent)
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks,
    })
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'activate',
      bookmarkIndex: 3,
    })
    expect(callbacks.onActivateBookmark).toHaveBeenCalledWith(3)
    expect(parent.focus).toHaveBeenCalledTimes(1)

    // 4. Rejects non-owning WebContents and invalid payloads
    const foreignWc = { id: 999 } as unknown as Electron.WebContents
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      callbacks,
    })
    menu.handleAction(foreignWc, { type: 'activate', bookmarkIndex: 3 })
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'activate',
      bookmarkIndex: -1,
    })
    expect(callbacks.onActivateBookmark).toHaveBeenCalledTimes(1)

    // 5. Dynamic vertical resize when folder expands (width stays constant to avoid DWM flicker)
    const prevHeight = popup.bounds.height
    const prevWidth = popup.bounds.width
    menu.handleResize(popup.webContents as unknown as Electron.WebContents, 320)
    expect(popup.bounds.height).toBeGreaterThan(prevHeight)
    expect(popup.bounds.width).toBe(prevWidth)

    menu.dispose()
  })

  it('guards opacity reveal by renderSeq, falls back after timeout, and closes when parent hides/minimizes/closes', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow()
    parent.visible = true
    createdWindows.length = 0

    const menu = new BookmarkOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })
    const callbacks = {
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onToggleLayoutRow: vi.fn(),
      onToggleLayoutOrder: vi.fn(),
    }

    menu.prewarm()
    const popup = createdWindows[0]
    popup.webContents.emit('did-finish-load')

    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks,
    })

    const sentPayload = popup.webContents.send.mock.calls.at(-1)?.[1] as BookmarkOverflowRenderPayload
    expect(typeof sentPayload.renderSeq).toBe('number')
    expect(popup.opacity).toBe(0.01)

    // Stale renderSeq must be ignored.
    menu.handleReady(
      popup.webContents as unknown as Electron.WebContents,
      (sentPayload.renderSeq ?? 0) - 1,
    )
    expect(popup.opacity).toBe(0.01)

    // Matching renderSeq reveals immediately.
    menu.handleReady(popup.webContents as unknown as Electron.WebContents, sentPayload.renderSeq)
    expect(popup.opacity).toBe(1)

    // Parent minimize closes popup and detaches lifecycle listeners cleanly.
    popup.hide.mockClear()
    parent.emit('minimize')
    expect(popup.hide).toHaveBeenCalledTimes(1)
    expect(parent.listenerCount('hide')).toBe(0)
    expect(parent.listenerCount('minimize')).toBe(0)
    expect(parent.listenerCount('close')).toBe(0)

    // Reopen with the exact same payload -> skips DOM rebuild (`reuseDom: true`), while still
    // using opacity=0.01 -> ready/fallback reveal so swapchain recreation never flashes.
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: makeSamplePayload(),
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks,
    })
    const reusedPayload = popup.webContents.send.mock.calls.at(-1)?.[1] as BookmarkOverflowRenderPayload
    expect(reusedPayload.reuseDom).toBe(true)
    expect(popup.opacity).toBe(0.01)
    vi.advanceTimersByTime(65)
    expect(popup.opacity).toBe(1)

    // Parent hide dismisses popup.
    popup.hide.mockClear()
    parent.emit('hide')
    expect(popup.hide).toHaveBeenCalledTimes(1)

    // Reopen with a changed payload -> rebuilds DOM (`reuseDom` omitted) and reveals via fallback.
    const changedPayload = { ...makeSamplePayload(), theme: 'dark' as const }
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: changedPayload,
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks,
    })
    const rebuiltPayload = popup.webContents.send.mock.calls.at(-1)?.[1] as BookmarkOverflowRenderPayload
    expect(rebuiltPayload.reuseDom).toBeUndefined()
    expect(popup.opacity).toBe(0.01)
    vi.advanceTimersByTime(65)
    expect(popup.opacity).toBe(1)

    menu.dispose()
  })

  it('handles in-place drag reorder without hiding and syncs overflow boundary changes cleanly', () => {
    const parent = new MockBrowserWindow()
    const otherParent = new MockBrowserWindow()
    parent.visible = true
    otherParent.visible = true
    createdWindows.length = 0

    const menu = new BookmarkOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })

    const initialPayload = makeSamplePayload()
    initialPayload.items = [
      {
        bookmarkIndex: 3,
        topBarPosition: 2,
        label: '水滴',
        disabled: false,
        canOpenInCompanion: true,
        semanticIcon: 'drops',
      },
      {
        bookmarkIndex: 4,
        topBarPosition: 3,
        label: '跳过剧情',
        disabled: false,
        canOpenInCompanion: false,
        semanticIcon: 'forward',
      },
      {
        bookmarkIndex: 5,
        topBarPosition: 4,
        label: '短',
        disabled: false,
        canOpenInCompanion: true,
        semanticIcon: 'bookmark',
      },
    ]

    const reorderedPayload: BookmarkOverflowRenderPayload = {
      ...initialPayload,
      items: [
        { ...initialPayload.items[2], topBarPosition: 2 },
        { ...initialPayload.items[0], topBarPosition: 3 },
        { ...initialPayload.items[1], topBarPosition: 4 },
      ],
    }

    const shrunkPayload: BookmarkOverflowRenderPayload = {
      ...initialPayload,
      items: [
        { ...initialPayload.items[0], topBarPosition: 3 },
        { ...initialPayload.items[1], topBarPosition: 4 },
      ],
    }

    const emptyPayload: BookmarkOverflowRenderPayload = {
      ...initialPayload,
      items: [],
    }

    const onReorderTopBarBookmark = vi.fn(() => reorderedPayload)
    const onSyncOverflowIndices = vi.fn((indices: readonly number[]) => {
      if (indices.length === 0) return emptyPayload
      if (indices.length === 2) return shrunkPayload
      return reorderedPayload
    })

    menu.prewarm()
    const popup = createdWindows[0]
    popup.webContents.emit('did-finish-load')

    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: initialPayload,
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks: {
        onActivateBookmark: vi.fn(),
        onOpenBookmarkManager: vi.fn(),
        onToggleLayoutRow: vi.fn(),
        onToggleLayoutOrder: vi.fn(),
        onReorderTopBarBookmark,
        onSyncOverflowIndices,
      },
    })
    const openSeq = (
      popup.webContents.send.mock.calls.at(-1)?.[1] as BookmarkOverflowRenderPayload
    ).renderSeq
    menu.handleReady(popup.webContents as unknown as Electron.WebContents, openSeq)
    expect(popup.opacity).toBe(1)

    popup.hide.mockClear()
    popup.show.mockClear()
    popup.setOpacity.mockClear()
    popup.setBounds.mockClear()
    popup.webContents.send.mockClear()

    // Invalid reorder payloads are rejected silently.
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'reorder',
      bookmarkIndex: -1,
      targetPosition: 2,
    })
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'reorder',
      bookmarkIndex: 5,
      targetPosition: 1.5,
    })
    expect(onReorderTopBarBookmark).not.toHaveBeenCalled()

    // Valid reorder keeps popup open, does not flicker opacity or call show/setBounds, and pushes inPlaceUpdate.
    menu.handleAction(popup.webContents as unknown as Electron.WebContents, {
      type: 'reorder',
      bookmarkIndex: 5,
      targetPosition: 2,
    })
    expect(onReorderTopBarBookmark).toHaveBeenCalledWith(5, 2)
    expect(popup.hide).not.toHaveBeenCalled()
    expect(popup.show).not.toHaveBeenCalled()
    expect(popup.setOpacity).not.toHaveBeenCalled()
    expect(popup.setBounds).not.toHaveBeenCalled()
    expect(popup.webContents.send).toHaveBeenCalledTimes(1)
    expect(popup.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.BOOKMARK_OVERFLOW_RENDER,
      expect.objectContaining({
        inPlaceUpdate: true,
        items: reorderedPayload.items,
      }),
    )

    // Sync from another window is ignored; sync with identical payload key skips redundant render.
    popup.webContents.send.mockClear()
    menu.syncOverflowIndices(otherParent as unknown as Electron.BaseWindow, [3, 4])
    expect(onSyncOverflowIndices).not.toHaveBeenCalled()

    menu.syncOverflowIndices(parent as unknown as Electron.BaseWindow, [5, 3, 4])
    expect(onSyncOverflowIndices).toHaveBeenCalledWith([5, 3, 4])
    expect(popup.webContents.send).not.toHaveBeenCalled()

    // When a short item pops onto the visible top bar, sync updates items and shrinks window height.
    const heightBeforeShrink = popup.bounds.height
    menu.syncOverflowIndices(parent as unknown as Electron.BaseWindow, [3, 4])
    expect(popup.webContents.send).toHaveBeenCalledTimes(1)
    expect(popup.bounds.height).toBeLessThan(heightBeforeShrink)
    expect(popup.hide).not.toHaveBeenCalled()

    // Reopening after close with the same shrunk payload hits reuseDom cache accurately.
    menu.close({ focusParent: false })
    popup.webContents.send.mockClear()
    menu.open({
      parent: parent as unknown as Electron.BaseWindow,
      payload: shrunkPayload,
      anchorX: 780,
      anchorY: 64,
      alignRight: true,
      callbacks: {
        onActivateBookmark: vi.fn(),
        onOpenBookmarkManager: vi.fn(),
        onToggleLayoutRow: vi.fn(),
        onToggleLayoutOrder: vi.fn(),
        onSyncOverflowIndices,
      },
    })
    const reopenedPayload = popup.webContents.send.mock.calls.at(
      -1,
    )?.[1] as BookmarkOverflowRenderPayload
    expect(reopenedPayload.reuseDom).toBe(true)

    // Sync with empty overflow indices closes the popup cleanly.
    popup.hide.mockClear()
    menu.syncOverflowIndices(parent as unknown as Electron.BaseWindow, [])
    expect(popup.hide).toHaveBeenCalledTimes(1)

    menu.dispose()
  })
})

describe('resolveBookmarkOverflowDropTarget', () => {
  const blocks = [
    { top: 5, bottom: 34 },
    { top: 35, bottom: 64 },
    { top: 65, bottom: 140 }, // expanded folder block
    { top: 141, bottom: 170 },
  ]

  it('resolves upward and downward drop targets and hides indicator on no-op positions', () => {
    expect(resolveBookmarkOverflowDropTarget(10, 0, [blocks[0]])).toBeNull()
    expect(resolveBookmarkOverflowDropTarget(10, -1, blocks)).toBeNull()

    // Drag item 3 above item 0 -> insertSlot 0, targetIndex 0
    expect(resolveBookmarkOverflowDropTarget(8, 3, blocks)).toEqual({
      insertSlot: 0,
      targetIndex: 0,
      indicatorY: 4,
    })

    // Drag item 0 below item 3 -> insertSlot 4, targetIndex 3
    expect(resolveBookmarkOverflowDropTarget(168, 0, blocks)).toEqual({
      insertSlot: 4,
      targetIndex: 3,
      indicatorY: 170,
    })

    // Drag item 0 across expanded folder block (mid = 102.5) -> past mid puts it at targetIndex 2
    expect(resolveBookmarkOverflowDropTarget(110, 0, blocks)).toEqual({
      insertSlot: 3,
      targetIndex: 2,
      indicatorY: 140,
    })

    // Hovering own item's upper or lower half is a no-op -> indicatorY is null
    expect(resolveBookmarkOverflowDropTarget(40, 1, blocks)).toEqual({
      insertSlot: 1,
      targetIndex: 1,
      indicatorY: null,
    })
    expect(resolveBookmarkOverflowDropTarget(60, 1, blocks)).toEqual({
      insertSlot: 2,
      targetIndex: 1,
      indicatorY: null,
    })
  })
})

describe('buildBookmarkOverflowMenuPayload', () => {
  const sampleList: BookmarkItem[] = [
    { name: '首页', url: '#mypage', background: '#111', index: 1, parent: 0, keymap: '' },
    { name: '攻略组', url: 'none', background: '#111', index: 2, parent: 0, keymap: '' },
    { name: 'GBF Wiki', url: 'https://gbf.wiki/', background: '#111', index: 1, parent: 2, keymap: '' },
    { name: '跳过', url: 'forward', background: '#111', index: 3, parent: 0, keymap: 'X' },
  ]

  it('builds overflow payload with only overflowed items, folder children, favicons, and canOpenInCompanion flags', () => {
    const payload = buildBookmarkOverflowMenuPayload({
      mode: 'overflow',
      list: sampleList,
      overflowBookmarkIndices: [1, 3],
      currentTier: 2,
      currentOrder: 'address-first',
      theme: 'dark',
      language: 'zh',
      canAddCurrentPage: true,
      getFaviconDataUrl: (url) => (url === 'https://gbf.wiki/' ? 'data:image/png;base64,AAA' : null),
      t: (key) => key,
    })

    expect(payload.theme).toBe('dark')
    expect(payload.items).toHaveLength(2)
    expect(payload.items[0]).toMatchObject({
      bookmarkIndex: 1,
      topBarPosition: 1,
      label: '攻略组',
      disabled: false,
      canOpenInCompanion: false,
      semanticIcon: 'folder',
    })
    expect(payload.items[0].children).toEqual([
      expect.objectContaining({
        bookmarkIndex: 2,
        label: 'GBF Wiki',
        canOpenInCompanion: true,
        faviconDataUrl: 'data:image/png;base64,AAA',
      }),
    ])
    expect(payload.items[0].children?.[0]?.topBarPosition).toBeUndefined()
    expect(payload.items[1]).toMatchObject({
      bookmarkIndex: 3,
      topBarPosition: 2,
      label: '跳过',
      canOpenInCompanion: false,
      keymapLabel: 'X',
    })
    expect(payload.actions.addCurrentPage).toBe('menus.toolbar.addCurrentPageToTopBar')
    expect(payload.layout.orderEnabled).toBe(true)

    // Folder-only popups must NOT expose topBarPosition since children are not in topBarOrder.
    const folderPayload = buildBookmarkOverflowMenuPayload({
      mode: 'folder',
      list: sampleList,
      parentId: 2,
      currentTier: 2,
      currentOrder: 'address-first',
      theme: 'light',
      language: 'zh',
      t: (key) => key,
    })
    expect(folderPayload.items).toHaveLength(1)
    expect(folderPayload.items[0]?.topBarPosition).toBeUndefined()
  })

  it('canAddCurrentPageToTopBar detects bookmarkable URLs not yet shown on the top bar', () => {
    expect(canAddCurrentPageToTopBar(sampleList, 'https://game.granbluefantasy.jp/#mypage')).toBe(
      false,
    )
    expect(canAddCurrentPageToTopBar(sampleList, 'https://game.granbluefantasy.jp/#quest')).toBe(
      true,
    )
    expect(canAddCurrentPageToTopBar(sampleList, 'about:blank')).toBe(false)
  })
})

describe('BookmarkOverflowMenuWindow platform minimizable workaround', () => {
  it('sets minimizable: true on win32 and false on darwin to avoid Chromium DComp software fallback', () => {
    const originalPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      const parentWin = new MockBrowserWindow()
      parentWin.visible = true
      const winMenu = new BookmarkOverflowMenuWindow({
        preloadDir: 'C:/preload',
        rendererDir: 'C:/renderer',
      })
      winMenu.open({
        parent: parentWin as unknown as Electron.BaseWindow,
        payload: makeSamplePayload(),
        anchorX: 780,
        anchorY: 64,
        alignRight: true,
        callbacks: {
          onActivateBookmark: vi.fn(),
          onOpenBookmarkManager: vi.fn(),
          onToggleLayoutRow: vi.fn(),
          onToggleLayoutOrder: vi.fn(),
        },
      })
      expect(createdWindows[createdWindows.length - 1]?.options?.minimizable).toBe(true)
      winMenu.dispose()

      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      const parentMac = new MockBrowserWindow()
      parentMac.visible = true
      const macMenu = new BookmarkOverflowMenuWindow({
        preloadDir: '/preload',
        rendererDir: '/renderer',
      })
      macMenu.open({
        parent: parentMac as unknown as Electron.BaseWindow,
        payload: makeSamplePayload(),
        anchorX: 780,
        anchorY: 64,
        alignRight: true,
        callbacks: {
          onActivateBookmark: vi.fn(),
          onOpenBookmarkManager: vi.fn(),
          onToggleLayoutRow: vi.fn(),
          onToggleLayoutOrder: vi.fn(),
        },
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
    const menu = new BookmarkOverflowMenuWindow({
      preloadDir: 'C:/preload',
      rendererDir: 'C:/renderer',
    })
    const openMenu = () =>
      menu.open({
        parent: parent as unknown as Electron.BaseWindow,
        payload: makeSamplePayload(),
        anchorX: 780,
        anchorY: 64,
        alignRight: true,
        callbacks: {
          onActivateBookmark: vi.fn(),
          onOpenBookmarkManager: vi.fn(),
          onToggleLayoutRow: vi.fn(),
          onToggleLayoutOrder: vi.fn(),
        },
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
