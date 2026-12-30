import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
}))

import { BookmarkManager } from '../../src/main/bookmarkManager'
import { unfreezeStoragePath } from '../../src/main/atomicFile'
import {
  CUSTOM_BOOKMARK_ICON_KINDS,
  resolveBookmarkSemanticIconKind,
  sanitizeBookmarkCustomIcon,
} from '../../src/shared/bookmarkIcons'
import {
  allocateAppendedTopBookmarkIndex,
  assignBookmarkKeymap,
  BOOKMARK_EXPORT_SCHEMA_VERSION,
  buildBookmarkConfigPatch,
  computeBookmarkEffectiveScale,
  computeBookmarkOverlayStripWidth,
  deduplicateBookmarkKeymaps,
  DEFAULT_BOOKMARK_CONFIG,
  DEFAULT_BOOKMARK_LIST,
  describeKeyboardKey,
  describeMouseButton,
  extractBookmarkUrlFromPageUrl,
  formatBookmarkKeymapBadge,
  formatBookmarkKeymapLabel,
  getBookmarkCustomFontSize,
  getBookmarkFontColor,
  getBookmarkItemOuterWidth,
  getDefaultBookmarkList,
  hasNonReloadBookmarkKeymap,
  hideTopBarActionBookmarksInState,
  isBookmarkOverlayIconsEnabled,
  isBookmarkOverlayKeymapBadgesEnabled,
  isBookmarkShownInOverlay,
  isBookmarkShownInTopBar,
  isLegacyOverlayOnlyBookmarkPayload,
  isTopBarOrderCustomized,
  localizeDefaultBookmarks,
  MAX_BOOKMARK_CUSTOM_HEIGHT,
  MAX_BOOKMARK_CUSTOM_WIDTH,
  mergeOverlayBookmarkStatePreservingTopBar,
  MIN_BOOKMARK_CUSTOM_HEIGHT,
  MIN_BOOKMARK_CUSTOM_WIDTH,
  moveTopBarBookmarkInState,
  reorderTopBarBookmarkList,
  resolveBookmarkNavigationUrl,
  resolveTopBarBookmarks,
  resolveTopBarOverflowMode,
  sanitizeBookmarkConfig,
  sanitizeBookmarkItem,
  sanitizeBookmarkState,
  sanitizeBookmarkUrl,
  sanitizeOverflowBookmarkIndices,
  sanitizeTopBarOverflowMode,
  sanitizeTopBookmarkMenuMode,
  setBookmarkTopBarVisibleInState,
  type BookmarkState,
} from '../../src/shared/bookmarks'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('bookmarks', () => {
  it('provides 20 default preset bookmarks (15 in-game overlay + 5 top-bar guide sites) and tuned default config', () => {
    expect(DEFAULT_BOOKMARK_LIST).toHaveLength(20)
    expect(DEFAULT_BOOKMARK_LIST.filter((item) => isBookmarkShownInOverlay(item))).toHaveLength(15)
    expect(resolveTopBarBookmarks(DEFAULT_BOOKMARK_LIST).map((e) => e.item.name)).toEqual([
      'GBF Wiki',
      'Huiji Wiki',
      'GameWith GBF',
      'Kamigame GBF',
      'NGA GBF',
    ])
    expect(DEFAULT_BOOKMARK_LIST[0]).toMatchObject({
      url: '#mypage',
      name: '首页',
      index: 3,
      parent: 0,
    })
    expect(DEFAULT_BOOKMARK_LIST[1]).toMatchObject({
      url: '#coopraid/offer/null/0/1',
      name: '共斗',
      index: 4,
    })
    expect(DEFAULT_BOOKMARK_LIST[3]).toMatchObject({
      url: '#quest/assist',
      name: '副本列表',
      index: 7,
      keymap: 'Z',
    })
    expect(DEFAULT_BOOKMARK_LIST[14]).toMatchObject({
      url: '#result/quest/',
      name: '跳过剧情',
      index: 20,
    })
    expect(DEFAULT_BOOKMARK_CONFIG).toEqual({
      enabled: true,
      position: 'left',
      hideDelay: -1,
      animation: true,
      margin: 13,
      size: 3,
      customWidth: 62,
      customHeight: 24,
      followGameZoom: true,
      scale: 1,
      align: 'left',
      mixed: 'no',
      opacity: 1,
      keymapEnabled: true,
      hoverBindEnabled: true,
      reloadOnSameUrl: true,
    })
  })

  it('localizes default presets across zh/ja/en while preserving custom names', () => {
    const jaList = getDefaultBookmarkList('ja')
    const enList = getDefaultBookmarkList('en')
    expect(jaList).toHaveLength(20)
    expect(enList).toHaveLength(20)
    expect(jaList[0].name).toBe('ホーム')
    expect(jaList[3]).toMatchObject({ url: '#quest/assist', name: '救援', keymap: 'Z' })
    expect(jaList[6].name).toBe('木人')
    expect(jaList[7].name).toBe('転世')
    expect(jaList[12]).toMatchObject({ url: 'reload', name: 'リロード' })
    expect(enList[0].name).toBe('Home')
    expect(enList[2].name).toBe('Pending')
    expect(enList[3]).toMatchObject({ url: '#quest/assist', name: 'Raids', keymap: 'Z' })

    const mixed = [
      { ...DEFAULT_BOOKMARK_LIST[0] },
      { ...DEFAULT_BOOKMARK_LIST[1], name: '我的共斗' },
      { url: '#setting/battle', name: '通知設定', index: 9, parent: 0, background: '#efb983', keymap: '' },
      { url: '#shop', name: 'Shop', index: 99, parent: 0, background: '#297fc8', keymap: '' },
    ]
    const toEn = localizeDefaultBookmarks(mixed, 'en')
    expect(toEn.changed).toBe(true)
    expect(toEn.list.map((b) => b.name)).toEqual(['Home', '我的共斗', 'Settings', 'Shop'])

    const toJa = localizeDefaultBookmarks(toEn.list, 'ja')
    expect(toJa.changed).toBe(true)
    expect(toJa.list.map((b) => b.name)).toEqual(['ホーム', '我的共斗', '通知設定', 'Shop'])

    const noOp = localizeDefaultBookmarks(toJa.list, 'ja')
    expect(noOp.changed).toBe(false)
  })

  it('formats single keys and modifier combinations consistently', () => {
    expect(describeKeyboardKey({ key: 'a', code: 'KeyA' })).toBe('A')
    expect(describeKeyboardKey({ key: '1', code: 'Digit1' })).toBe('1')
    expect(describeKeyboardKey({ key: 'F5', code: 'F5' })).toBe('F5')
    expect(describeKeyboardKey({ key: 'ArrowUp', code: 'ArrowUp' })).toBe('↑')
    expect(describeKeyboardKey({ key: ' ', code: 'Space' })).toBe('Space')
    expect(describeKeyboardKey({ key: 'Escape', code: 'Escape' })).toBe('Esc')
    expect(describeKeyboardKey({ key: '1', code: 'Numpad1' })).toBe('1')
    expect(describeKeyboardKey({ key: '0', code: 'Numpad0' })).toBe('0')
    expect(describeKeyboardKey({ key: '9', code: 'Numpad9', ctrlKey: true })).toBe('Ctrl+9')
    expect(describeKeyboardKey({ key: 'End', code: 'Numpad1' })).toBe('End')
    expect(describeKeyboardKey({ key: 'ArrowDown', code: 'Numpad2' })).toBe('↓')
    expect(describeKeyboardKey({ key: 'PageDown', code: 'Numpad3' })).toBe('PageDown')
    expect(describeKeyboardKey({ key: 'Home', code: 'Numpad7' })).toBe('Home')
    expect(describeKeyboardKey({ key: 'PageUp', code: 'Numpad9' })).toBe('PageUp')
    expect(describeKeyboardKey({ key: 'Insert', code: 'Numpad0' })).toBe('Insert')
    expect(describeKeyboardKey({ key: 'Clear', code: 'Numpad5' })).toBe('Clear')
    expect(describeKeyboardKey({ key: '+', code: 'NumpadAdd' })).toBe('Num+')
    expect(describeKeyboardKey({ key: 'Enter', code: 'NumpadEnter' })).toBe('NumEnter')
    expect(
      describeKeyboardKey({
        key: 'r',
        code: 'KeyR',
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toBe('Ctrl+Shift+R')
    expect(describeKeyboardKey({ key: 'Control', code: 'ControlLeft', ctrlKey: true })).toBe('')
  })

  it('preserves supported mouse button keymaps while filtering leftClickKey and unsupported mouse buttons', () => {
    const warnings: string[] = []
    const state = sanitizeBookmarkState(
      {
        data: [
          {
            name: '主页',
            url: '#mypage',
            background: '#297fc8',
            index: 3,
            parent: 0,
            keymap: '鼠标侧键1',
          },
          {
            name: '共斗',
            url: '#coopraid',
            background: '#ffeb3b',
            index: 1,
            parent: 0,
            keymap: 'Alt+C',
          },
          {
            name: '刷新',
            url: 'reload',
            background: '#bb1155',
            index: 4,
            parent: 0,
            keymap: '鼠标左键',
          },
          {
            name: '恶意链接',
            url: 'javascript:alert(1)',
            index: 2,
          },
        ],
        config: {
          position: 'right',
          hideDelay: -1,
          animation: false,
          margin: 12,
          size: 1,
          align: 'center',
          mixed: 'no',
          keymapEnabled: true,
          hoverBindEnabled: true,
          leftClickKey: 'Space',
        },
      },
      { warnings },
    )

    expect(state.list).toHaveLength(3)
    expect(state.list[0].name).toBe('共斗')
    expect(state.list[0].keymap).toBe('Alt+C')
    expect(state.list[1].name).toBe('主页')
    expect(state.list[1].keymap).toBe('鼠标侧键1')
    expect(state.list[2].name).toBe('刷新')
    expect(state.list[2].keymap).toBe('')
    expect(state.config).toEqual({
      enabled: true,
      position: 'right',
      hideDelay: -1,
      animation: false,
      margin: 12,
      size: 1,
      customWidth: 62,
      customHeight: 24,
      followGameZoom: true,
      scale: 1,
      align: 'center',
      mixed: 'no',
      opacity: 1,
      keymapEnabled: true,
      hoverBindEnabled: true,
      reloadOnSameUrl: true,
    })
    expect(warnings).toHaveLength(2)
    expect(warnings.some((w) => w.includes('leftClickKey'))).toBe(true)
    expect(warnings.some((w) => w.includes('鼠标左键'))).toBe(true)
  })

  it('clamps config numeric bounds, opacity, and outer widths while rejecting unsafe URLs', () => {
    const cfg = sanitizeBookmarkConfig({
      hideDelay: -99,
      margin: 999,
      size: 99,
      customWidth: 999,
      customHeight: -5,
      position: 'top',
      align: 'justify',
      mixed: 'maybe',
      opacity: -0.2,
    })

    expect(cfg).toEqual({
      ...DEFAULT_BOOKMARK_CONFIG,
      hideDelay: -2,
      margin: 100,
      size: DEFAULT_BOOKMARK_CONFIG.size,
      customWidth: MAX_BOOKMARK_CUSTOM_WIDTH,
      customHeight: MIN_BOOKMARK_CUSTOM_HEIGHT,
      opacity: 0,
    })
    expect(sanitizeBookmarkConfig({ customWidth: 1, customHeight: 999 })).toMatchObject({
      customWidth: MIN_BOOKMARK_CUSTOM_WIDTH,
      customHeight: MAX_BOOKMARK_CUSTOM_HEIGHT,
    })
    expect(
      sanitizeBookmarkConfig({
        size: 4,
        customWidth: MIN_BOOKMARK_CUSTOM_WIDTH,
        customHeight: MIN_BOOKMARK_CUSTOM_HEIGHT,
      }),
    ).toMatchObject({
      size: 4,
      customWidth: MIN_BOOKMARK_CUSTOM_WIDTH,
      customHeight: MIN_BOOKMARK_CUSTOM_HEIGHT,
    })
    expect(
      sanitizeBookmarkConfig({
        size: 4,
        customWidth: MAX_BOOKMARK_CUSTOM_WIDTH,
        customHeight: MAX_BOOKMARK_CUSTOM_HEIGHT,
      }),
    ).toMatchObject({
      size: 4,
      customWidth: MAX_BOOKMARK_CUSTOM_WIDTH,
      customHeight: MAX_BOOKMARK_CUSTOM_HEIGHT,
    })
    expect(sanitizeBookmarkConfig({ opacity: 0 }).opacity).toBe(0)
    expect(sanitizeBookmarkConfig({ opacity: 0.05 }).opacity).toBe(0.05)
    expect(sanitizeBookmarkConfig({ opacity: 1.5 }).opacity).toBe(1)
    expect(
      sanitizeBookmarkConfig({ size: 4, customWidth: 90, customHeight: 32 }),
    ).toMatchObject({ size: 4, customWidth: 90, customHeight: 32 })
    expect(getBookmarkItemOuterWidth(1)).toBe(74)
    expect(getBookmarkItemOuterWidth(2)).toBe(62)
    expect(getBookmarkItemOuterWidth(3)).toBe(56)
    expect(getBookmarkItemOuterWidth(4, 90)).toBe(90)
    expect(computeBookmarkOverlayStripWidth(4, 1, 800, MIN_BOOKMARK_CUSTOM_WIDTH)).toBe(150)
    expect(computeBookmarkOverlayStripWidth(4, 1, 800, MAX_BOOKMARK_CUSTOM_WIDTH)).toBe(288)
    expect(computeBookmarkOverlayStripWidth(4, 2, 800, MAX_BOOKMARK_CUSTOM_WIDTH)).toBe(576)
    expect(computeBookmarkOverlayStripWidth(4, 2, 400, MAX_BOOKMARK_CUSTOM_WIDTH)).toBe(400)
    expect(getBookmarkCustomFontSize(0)).toBe(6)
    expect(getBookmarkCustomFontSize(10)).toBe(7)
    expect(getBookmarkCustomFontSize(21)).toBe(10)
    expect(getBookmarkCustomFontSize(24)).toBe(11)
    expect(getBookmarkCustomFontSize(28)).toBe(12)
    expect(getBookmarkCustomFontSize(96)).toBe(31)
    expect(getBookmarkCustomFontSize(200)).toBe(32)

    expect(sanitizeBookmarkUrl('#quest/assist')).toBe('#quest/assist')
    expect(sanitizeBookmarkUrl('back&forward')).toBe('back&forward')
    expect(sanitizeBookmarkUrl('https://game.granbluefantasy.jp/#mypage')).toBe(
      'https://game.granbluefantasy.jp/#mypage',
    )
    expect(sanitizeBookmarkUrl('javascript:void(0)')).toBeNull()
    expect(sanitizeBookmarkUrl('file:///C:/test')).toBeNull()
  })

  it('resolves #hash against active GBF or Mobage origin and supports special actions', () => {
    expect(
      resolveBookmarkNavigationUrl('#quest/assist', 'https://game.granbluefantasy.jp/#mypage'),
    ).toEqual({ kind: 'url', url: 'https://game.granbluefantasy.jp/#quest/assist' })

    expect(
      resolveBookmarkNavigationUrl('#coopraid', 'https://gbf.game.mbga.jp/#mypage'),
    ).toEqual({ kind: 'url', url: 'https://gbf.game.mbga.jp/#coopraid' })

    expect(
      resolveBookmarkNavigationUrl('#coopraid', 'https://steam.granbluefantasy.com/#mypage'),
    ).toEqual({ kind: 'url', url: 'https://steam.granbluefantasy.com/#coopraid' })

    expect(
      resolveBookmarkNavigationUrl('#mypage', 'https://connect.mobage.jp/login', 'steam'),
    ).toEqual({ kind: 'url', url: 'https://steam.granbluefantasy.com/#mypage' })

    expect(
      resolveBookmarkNavigationUrl('#mypage', 'https://connect.mobage.jp/login'),
    ).toEqual({ kind: 'url', url: 'https://game.granbluefantasy.jp/#mypage' })

    expect(resolveBookmarkNavigationUrl('back&forward', 'https://game.granbluefantasy.jp/')).toEqual({
      kind: 'action',
      action: 'back&forward',
    })
    expect(resolveBookmarkNavigationUrl('reload', 'https://game.granbluefantasy.jp/')).toEqual({
      kind: 'action',
      action: 'reload',
    })
    expect(resolveBookmarkNavigationUrl('none', 'https://game.granbluefantasy.jp/')).toEqual({
      kind: 'action',
      action: 'none',
    })
  })

  it('reloads the current page on same-URL bookmark activation only when enabled', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-same-url-'))
    tempDirs.push(userDataDir)

    const navigated: string[] = []
    const reloaded = vi.fn()
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: reloaded,
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    // On by default: activating the bookmark for the page already shown refreshes it
    expect(manager.getState().config.reloadOnSameUrl).toBe(true)
    manager.activateBookmarkByIndex(0)
    expect(reloaded).toHaveBeenCalledTimes(1)
    expect(navigated).toEqual([])

    // Opt-out: same-URL activation becomes a no-op
    manager.updateConfig({ reloadOnSameUrl: false })
    manager.activateBookmarkByIndex(0)
    expect(reloaded).toHaveBeenCalledTimes(1)
    expect(navigated).toEqual([])

    // Other targets still navigate instead of reloading
    const raidIndex = manager.getState().list.findIndex((item) => item.url === '#quest/assist')
    expect(raidIndex).toBeGreaterThanOrEqual(0)
    manager.activateBookmarkByIndex(raidIndex)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#quest/assist'])
    expect(reloaded).toHaveBeenCalledTimes(1)

    manager.dispose()
  })

  it('picks readable black or white foreground color based on luminance', () => {
    expect(getBookmarkFontColor('#ffffff')).toBe('#000')
    expect(getBookmarkFontColor('#ffeb3b')).toBe('#000')
    expect(getBookmarkFontColor('#400040')).toBe('#fff')
    expect(getBookmarkFontColor('#297fc8')).toBe('#fff')
  })

  it('computes effective scale and strip width for GBF Size 1/2/3 and custom scale', () => {
    expect(sanitizeBookmarkConfig({ followGameZoom: false, scale: 99 }).scale).toBe(2.5)
    expect(sanitizeBookmarkConfig({ followGameZoom: false, scale: 0.1 }).scale).toBe(0.5)

    // Size 1 / 2 / 3 with followGameZoom=true
    expect(computeBookmarkEffectiveScale({ followGameZoom: true, scale: 1 }, 1)).toBe(1)
    expect(computeBookmarkEffectiveScale({ followGameZoom: true, scale: 1 }, 1.5)).toBe(1.5)
    expect(computeBookmarkEffectiveScale({ followGameZoom: true, scale: 1 }, 2)).toBe(2)

    // Combined with user multiplier and clamped safely
    expect(computeBookmarkEffectiveScale({ followGameZoom: true, scale: 0.85 }, 2)).toBe(1.7)
    expect(computeBookmarkEffectiveScale({ followGameZoom: true, scale: 2.5 }, 2)).toBe(3.5)
    expect(computeBookmarkEffectiveScale({ followGameZoom: false, scale: 1.5 }, 2)).toBe(1.5)

    // Overlay strip width grows cleanly for Size 3 Large (74 * 2 = 148px) and caps at clipBounds.width
    expect(computeBookmarkOverlayStripWidth(3, 1, 320)).toBe(150)
    expect(computeBookmarkOverlayStripWidth(1, 2, 640)).toBe(244)
    expect(computeBookmarkOverlayStripWidth(1, 3.5, 320)).toBe(320)

    // Patch builder forwards followGameZoom and scale cleanly for IPC serialization
    expect(buildBookmarkConfigPatch({ followGameZoom: false })).toEqual({ followGameZoom: false })
    expect(buildBookmarkConfigPatch({ scale: 1.5 })).toEqual({ scale: 1.5 })
  })

  it('formats mouse middle and side buttons and handles runtime mouse triggers without double firing', () => {
    expect(describeMouseButton({ button: 0 })).toBe('')
    expect(describeMouseButton({ button: 2 })).toBe('')
    expect(describeMouseButton({ button: 2 }, { allowRightClick: true })).toBe('鼠标右键')
    expect(
      describeMouseButton({ button: 2, shiftKey: true }, { allowRightClick: true }),
    ).toBe('')
    expect(
      describeMouseButton({ button: 2, ctrlKey: true }, { allowRightClick: true }),
    ).toBe('')
    expect(describeMouseButton({ button: 1 })).toBe('鼠标中键')
    expect(describeMouseButton({ button: 3 })).toBe('鼠标侧键1')
    expect(describeMouseButton({ button: 4, ctrlKey: true })).toBe('Ctrl+鼠标侧键2')
    expect(formatBookmarkKeymapBadge('鼠标中键')).toBe('中键')
    expect(formatBookmarkKeymapBadge('鼠标右键', 'zh')).toBe('右键')
    expect(formatBookmarkKeymapBadge('鼠标右键', 'en')).toBe('Right')
    expect(formatBookmarkKeymapBadge('鼠标右键', 'ja')).toBe('右')
    expect(formatBookmarkKeymapBadge('鼠标侧键1')).toBe('下侧')
    expect(formatBookmarkKeymapBadge('Ctrl+鼠标侧键2')).toBe('Ctrl+上侧')
    expect(formatBookmarkKeymapLabel('鼠标右键', 'zh')).toBe('鼠标右键')
    expect(formatBookmarkKeymapLabel('鼠标右键', 'en')).toBe('Mouse Right')
    expect(formatBookmarkKeymapLabel('鼠标右键', 'ja')).toBe('マウス右ボタン')
    expect(formatBookmarkKeymapLabel('鼠标侧键1', 'zh')).toBe('鼠标下侧键')
    expect(formatBookmarkKeymapLabel('鼠标侧键2', 'zh')).toBe('鼠标上侧键')
    expect(formatBookmarkKeymapLabel('鼠标侧键1', 'en')).toBe('Mouse Lower Side')
    expect(formatBookmarkKeymapLabel('鼠标侧键2', 'ja')).toBe('マウス上側ボタン')

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-mouse-'))
    tempDirs.push(userDataDir)

    const navigated: string[] = []
    const reloaded = vi.fn()
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#quest/assist',
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: reloaded,
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    // Hover-bind mouse middle button to bookmark index 0 (#mypage)
    expect(manager.bindHoveredKeymap('鼠标中键', 0)).toBe(true)
    expect(manager.getState().list[0].keymap).toBe('鼠标中键')

    // Trigger via before-mouse-event (middle click)
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'middle', x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#mypage'])

    // Bind side button 1 to reload bookmark and verify app-command dedup
    const reloadIdx = manager.getState().list.findIndex((item) => item.url === 'reload')
    expect(reloadIdx).toBeGreaterThanOrEqual(0)
    expect(manager.bindHoveredKeymap('鼠标侧键1', reloadIdx)).toBe(true)
    expect(manager.handleMouseKeymap('鼠标侧键1', 'game')).toBe(true)
    expect(reloaded).toHaveBeenCalledTimes(1)
    // Follow-up OS app-command within 250ms returns true (to preventDefault) without double reload
    expect(manager.handleAppCommand('鼠标侧键1')).toBe(true)
    expect(reloaded).toHaveBeenCalledTimes(1)

    // Unbound side button 2 is never intercepted (returns false so original behavior is preserved)
    expect(manager.handleMouseKeymap('鼠标侧键2', 'game')).toBe(false)
    expect(manager.handleAppCommand('鼠标侧键2')).toBe(false)

    manager.dispose()
  })

  it('focuses an unfocused, non-minimized host window on bookmark click only', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-focus-'))
    tempDirs.push(userDataDir)

    const makeWin = (opts?: { focused?: boolean; minimized?: boolean; destroyed?: boolean }) => ({
      isDestroyed: vi.fn(() => opts?.destroyed ?? false),
      isMinimized: vi.fn(() => opts?.minimized ?? false),
      isFocused: vi.fn(() => opts?.focused ?? false),
      focus: vi.fn(),
    })

    const mainWin = makeWin({ focused: false })
    const compWin = makeWin({ focused: false })
    const alreadyFocusedWin = makeWin({ focused: true })
    const minimizedWin = makeWin({ focused: false, minimized: true })
    const destroyedWin = makeWin({ focused: false, destroyed: true })

    let activeMainWin = mainWin
    const manager = new BookmarkManager({
      userDataDir,
      persistDebounceMs: 0,
    })

    manager.registerRuntime('default', { syncLayout: vi.fn() } as never, {
      getMainWindow: () => activeMainWin as never,
      getOverlayBounds: () => null,
      shouldShowOverlay: () => false,
      getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
      navigate: vi.fn(),
      goBack: vi.fn(),
      goForward: vi.fn(),
      reload: vi.fn(),
      openBookmarkManager: vi.fn(),
    })
    manager.registerRuntime('default::companion:1', { syncLayout: vi.fn() } as never, {
      getMainWindow: () => compWin as never,
      getOverlayBounds: () => null,
      shouldShowOverlay: () => false,
      getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#quest/assist',
      navigate: vi.fn(),
      goBack: vi.fn(),
      goForward: vi.fn(),
      reload: vi.fn(),
      openBookmarkManager: vi.fn(),
    })

    // Unfocused main window focuses on bookmark click, without focusing companion
    manager.activateBookmarkByIndex(0, 'default')
    expect(mainWin.focus).toHaveBeenCalledTimes(1)
    expect(compWin.focus).not.toHaveBeenCalled()

    // Even when reloadOnSameUrl is disabled, same-URL click still focuses the host window
    manager.updateConfig({ reloadOnSameUrl: false })
    manager.activateBookmarkByIndex(0, 'default')
    expect(mainWin.focus).toHaveBeenCalledTimes(2)

    // Unfocused companion window focuses on its own bookmark click
    manager.activateBookmarkByIndex(0, 'default::companion:1')
    expect(compWin.focus).toHaveBeenCalledTimes(1)
    expect(mainWin.focus).toHaveBeenCalledTimes(2)

    // Already focused, minimized, or destroyed windows do not call focus()
    activeMainWin = alreadyFocusedWin
    manager.activateBookmarkByIndex(0, 'default')
    expect(alreadyFocusedWin.focus).not.toHaveBeenCalled()

    activeMainWin = minimizedWin
    manager.activateBookmarkByIndex(0, 'default')
    expect(minimizedWin.focus).not.toHaveBeenCalled()

    activeMainWin = destroyedWin
    manager.activateBookmarkByIndex(0, 'default')
    expect(destroyedWin.focus).not.toHaveBeenCalled()

    manager.dispose()
  })

  it('transfers duplicate keymaps on hover-bind and deduplicates imported or saved lists', () => {
    const warnings: string[] = []
    const imported = sanitizeBookmarkState(
      {
        data: [
          { name: '木桩', url: '#trial_battle', background: '#eee3c8', index: 10, parent: 0, keymap: 'A' },
          { name: '通知设置', url: '#setting/battle', background: '#efb983', index: 9, parent: 0, keymap: 'A' },
          { name: '首页', url: '#mypage', background: '#297fc8', index: 3, parent: 0, keymap: '' },
        ],
      },
      { warnings },
    )
    // Sorted by index: 首页 (3), 通知设置 (9, keeps A), 木桩 (10, cleared)
    expect(imported.list.map((b) => [b.name, b.keymap])).toEqual([
      ['首页', ''],
      ['通知设置', 'A'],
      ['木桩', ''],
    ])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('木桩')
    expect(warnings[0]).toContain('A')

    const reassigned = assignBookmarkKeymap(imported.list, 2, 'A')
    expect(reassigned.map((b) => [b.name, b.keymap])).toEqual([
      ['首页', ''],
      ['通知设置', ''],
      ['木桩', 'A'],
    ])
    expect(deduplicateBookmarkKeymaps(reassigned).map((b) => b.keymap)).toEqual(['', '', 'A'])

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-dedup-'))
    tempDirs.push(userDataDir)

    const navigated: string[] = []
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    // Default list has Z on #quest/assist; hover-binding Z onto index 0 transfers Z cleanly
    const raidIdx = manager.getState().list.findIndex((item) => item.url === '#quest/assist')
    expect(manager.getState().list[raidIdx].keymap).toBe('Z')

    manager.setHoveredIndex(0)
    expect(
      manager.handleBeforeInputEvent(
        {
          type: 'keyDown',
          key: 'z',
          code: 'KeyZ',
          isAutoRepeat: false,
          isComposing: false,
          shift: false,
          control: false,
          alt: false,
          meta: false,
          modifiers: [],
          location: 0,
        },
        'game',
      ),
    ).toBe(true)

    expect(manager.getState().list[0].keymap).toBe('Z')
    expect(manager.getState().list[raidIdx].keymap).toBe('')

    // Mouse hover-bind also transfers existing mouse keymap without duplicates
    expect(manager.bindHoveredKeymap('鼠标中键', 0)).toBe(true)
    expect(manager.bindHoveredKeymap('鼠标中键', 1)).toBe(true)
    expect(manager.getState().list[0].keymap).toBe('')
    expect(manager.getState().list[1].keymap).toBe('鼠标中键')

    // Move cursor off the bookmark bar before triggering the mouse shortcut in game
    manager.setHoveredIndex(null)
    expect(manager.handleMouseKeymap('鼠标中键', 'game')).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#coopraid/offer/null/0/1'])

    // setList deduplicates any duplicate keymaps passed in (including legacy Num0-Num9 aliases)
    const dupState = manager.setList([
      { name: 'A1', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: 'Q' },
      { name: 'A2', url: '#trial_battle', background: '#eee3c8', index: 2, parent: 0, keymap: 'Q' },
      { name: 'D1', url: '#coopraid', background: '#ffeb3b', index: 3, parent: 0, keymap: '1' },
      { name: 'D2', url: '#arcarum2', background: '#259a80', index: 4, parent: 0, keymap: 'Num1' },
      { name: 'D3', url: '#arcarum3', background: '#cddc39', index: 5, parent: 0, keymap: 'Ctrl+Num2' },
      { name: 'Op', url: '#shop', background: '#8dc3dd', index: 6, parent: 0, keymap: 'Num+' },
    ])
    expect(dupState.list.map((b) => b.keymap)).toEqual(['Q', '', '1', '', 'Ctrl+2', 'Num+'])

    // Both top-row Digit1 and Numpad1 trigger the bookmark bound to '1'
    navigated.length = 0
    expect(
      manager.handleBeforeInputEvent(
        {
          type: 'keyDown',
          key: '1',
          code: 'Numpad1',
          isAutoRepeat: false,
          isComposing: false,
          shift: false,
          control: false,
          alt: false,
          meta: false,
          modifiers: [],
          location: 3,
        },
        'game',
      ),
    ).toBe(true)
    expect(
      manager.handleBeforeInputEvent(
        {
          type: 'keyDown',
          key: '2',
          code: 'Numpad2',
          isAutoRepeat: false,
          isComposing: false,
          shift: false,
          control: true,
          alt: false,
          meta: false,
          modifiers: ['control'],
          location: 3,
        },
        'game',
      ),
    ).toBe(true)
    expect(navigated).toEqual([
      'https://game.granbluefantasy.jp/#coopraid',
      'https://game.granbluefantasy.jp/#arcarum3',
    ])

    manager.dispose()
  })

  it('disables built-in F5 reload only when F5 is bound to an active non-reload bookmark', () => {
    expect(hasNonReloadBookmarkKeymap(DEFAULT_BOOKMARK_LIST, 'F5')).toBe(false)
    expect(
      hasNonReloadBookmarkKeymap(
        [{ name: '占位', url: 'none', background: '#297fc8', index: 1, parent: 0, keymap: 'F5' }],
        'F5',
      ),
    ).toBe(false)
    expect(
      hasNonReloadBookmarkKeymap(
        [{ name: '刷新', url: 'reload', background: '#bb1155', index: 1, parent: 0, keymap: 'F5' }],
        'F5',
      ),
    ).toBe(false)
    expect(
      hasNonReloadBookmarkKeymap(
        [{ name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: 'F5' }],
        'F5',
      ),
    ).toBe(true)
    expect(
      hasNonReloadBookmarkKeymap(
        [{ name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: 'f5' }],
        'F5',
      ),
    ).toBe(false)

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-f5-'))
    tempDirs.push(userDataDir)

    const navigated: string[] = []
    const reloaded = vi.fn()
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#quest/assist',
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: reloaded,
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    const f5Input = {
      type: 'keyDown' as const,
      key: 'F5',
      code: 'F5',
      isAutoRepeat: false,
      isComposing: false,
      shift: false,
      control: false,
      alt: false,
      meta: false,
      modifiers: [],
      location: 0,
    }

    // Default list: F5 is unbound -> built-in F5 reload stays enabled
    expect(manager.hasNonReloadBookmarkForKey('F5')).toBe(false)
    expect(manager.handleBeforeInputEvent(f5Input, 'game')).toBe(false)

    // Bind F5 to the reload bookmark -> still allowed, and bookmark triggers reload once
    const reloadIdx = manager.getState().list.findIndex((item) => item.url === 'reload')
    expect(reloadIdx).toBeGreaterThanOrEqual(0)
    const withReloadF5 = manager.getState().list.map((item, idx) =>
      idx === reloadIdx ? { ...item, keymap: 'F5' } : item,
    )
    manager.setList(withReloadF5)
    expect(manager.hasNonReloadBookmarkForKey('F5')).toBe(false)
    expect(manager.handleBeforeInputEvent(f5Input, 'game')).toBe(true)
    expect(reloaded).toHaveBeenCalledTimes(1)

    // Bind F5 to a non-reload bookmark (#mypage) -> built-in F5 reload disabled, bookmark triggers navigation
    const homeIdx = manager.getState().list.findIndex((item) => item.url === '#mypage')
    expect(homeIdx).toBeGreaterThanOrEqual(0)
    manager.setList(assignBookmarkKeymap(manager.getState().list, homeIdx, 'F5'))
    expect(manager.hasNonReloadBookmarkForKey('F5')).toBe(true)
    expect(manager.handleBeforeInputEvent(f5Input, 'game')).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#mypage'])
    expect(reloaded).toHaveBeenCalledTimes(1)

    // Clear F5 from non-reload bookmark -> built-in F5 reload re-enabled
    manager.setList(assignBookmarkKeymap(manager.getState().list, homeIdx, ''))
    expect(manager.hasNonReloadBookmarkForKey('F5')).toBe(false)

    manager.dispose()
  })

  it('intercepts bound mouse side buttons on both mouseDown and matching mouseUp while letting unbound buttons pass through', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-side-suppress-'))
    tempDirs.push(userDataDir)

    const navigated: string[] = []
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    const settingsIdx = manager.getState().list.findIndex((item) => item.url === '#setting/battle')
    const raidIdIdx = manager.getState().list.findIndex((item) => item.url === '#quest/assist_entry_id/0')
    expect(settingsIdx).toBeGreaterThanOrEqual(0)
    expect(raidIdIdx).toBeGreaterThanOrEqual(0)

    // Unbound side buttons pass through on both mouseDown and mouseUp
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)

    // Bind 鼠标侧键1 -> #setting/battle and 鼠标侧键2 -> #quest/assist_entry_id/0
    expect(manager.bindHoveredKeymap('鼠标侧键1', settingsIdx)).toBe(true)
    expect(manager.bindHoveredKeymap('鼠标侧键2', raidIdIdx)).toBe(true)

    // Lower side button ('back'): mouseDown triggers once & returns true; matching mouseUp returns true to block native Back
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#setting/battle'])
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)
    // Subsequent stray mouseUp is not suppressed
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)

    // Upper side button ('forward'): mouseDown & matching mouseUp both return true
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'forward' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)
    expect(navigated).toEqual([
      'https://game.granbluefantasy.jp/#setting/battle',
      'https://game.granbluefantasy.jp/#quest/assist_entry_id/0',
    ])
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'forward' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)

    // Modifier binding: Ctrl+鼠标侧键1 still suppresses mouseUp even if Ctrl is released before mouseUp
    expect(manager.bindHoveredKeymap('Ctrl+鼠标侧键1', settingsIdx)).toBe(true)
    // Bare 'back' is now unbound and passes through
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)
    // Ctrl+back triggers and suppresses mouseUp without modifiers
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, modifiers: ['control'], x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, modifiers: [], x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)

    // Fallback IPC path (handleMouseKeymap) also arms mouseUp suppression for that button
    expect(manager.bindHoveredKeymap('鼠标侧键1', settingsIdx)).toBe(true)
    expect(manager.handleMouseKeymap('鼠标侧键1', 'game')).toBe(true)
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)

    // Unbinding side button clears suppression before the next click
    manager.setList(assignBookmarkKeymap(manager.getState().list, settingsIdx, ''))
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)

    // Realistic Electron v45 coexistence: mouse.modifiers is undefined on before-mouse-event.
    // When both bare 鼠标侧键1 and Ctrl+鼠标侧键1 are bound, before-mouse-event defers mouseDown
    // so gamePreload IPC dispatches the accurate modified or bare bookmark, and mouseUp still suppresses.
    const homeIdx = manager.getState().list.findIndex((item) => item.url === '#mypage')
    const coopIdx = manager.getState().list.findIndex((item) => item.url === '#coopraid/offer/null/0/1')
    const trialIdx = manager.getState().list.findIndex((item) => item.url === '#trial_battle')
    expect(homeIdx).toBeGreaterThanOrEqual(0)
    expect(coopIdx).toBeGreaterThanOrEqual(0)
    expect(trialIdx).toBeGreaterThanOrEqual(0)

    expect(manager.bindHoveredKeymap('鼠标侧键1', homeIdx)).toBe(true)
    expect(manager.bindHoveredKeymap('Ctrl+鼠标侧键1', settingsIdx)).toBe(true)
    navigated.length = 0

    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)
    expect(navigated).toEqual([])
    expect(manager.handleMouseKeymap('Ctrl+鼠标侧键1', 'game')).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#setting/battle'])
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)

    // Same coexistence for middle button: 鼠标中键 + Ctrl+鼠标中键
    expect(manager.bindHoveredKeymap('鼠标中键', coopIdx)).toBe(true)
    expect(manager.bindHoveredKeymap('Ctrl+鼠标中键', trialIdx)).toBe(true)
    navigated.length = 0

    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'middle', x: 10, y: 10 },
        'game',
      ),
    ).toBe(false)
    expect(navigated).toEqual([])
    expect(manager.handleMouseKeymap('Ctrl+鼠标中键', 'game')).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#trial_battle'])
    expect(
      manager.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'middle', x: 10, y: 10 },
        'game',
      ),
    ).toBe(true)

    manager.dispose()
  })

  it('suppresses bookmark keyboard, mouse, and side-button shortcuts on external non-GBF URLs and restores on GBF', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-external-guard-'))
    tempDirs.push(userDataDir)

    let currentUrl = 'https://www.bilibili.com/video/BV1XaCgzVEDy/'
    const navigated: string[] = []
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => currentUrl,
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    const raidIdx = manager.getState().list.findIndex((item) => item.url === '#quest/assist')
    const coopIdx = manager.getState().list.findIndex((item) => item.url === '#coopraid/offer/null/0/1')
    const trialIdx = manager.getState().list.findIndex((item) => item.url === '#trial_battle')
    expect(raidIdx).toBeGreaterThanOrEqual(0)
    expect(coopIdx).toBeGreaterThanOrEqual(0)
    expect(trialIdx).toBeGreaterThanOrEqual(0)
    expect(manager.bindHoveredKeymap('F', raidIdx)).toBe(true)
    expect(manager.bindHoveredKeymap('鼠标中键', coopIdx)).toBe(true)
    expect(manager.bindHoveredKeymap('鼠标侧键1', trialIdx)).toBe(true)

    // External URL: keyboard, mouse keymap, and app-command side button must all pass through untouched
    expect(
      manager.handleBeforeInputEvent(
        { type: 'keyDown', key: 'f', code: 'KeyF', isAutoRepeat: false } as never,
        'game',
      ),
    ).toBe(false)
    expect(manager.handleMouseKeymap('鼠标中键', 'game')).toBe(false)
    expect(manager.handleAppCommand('鼠标侧键1')).toBe(false)
    expect(navigated).toEqual([])

    // Back on GBF: the same keyboard, mouse, and side-button shortcuts work normally
    currentUrl = 'https://game.granbluefantasy.jp/#mypage'
    expect(
      manager.handleBeforeInputEvent(
        { type: 'keyDown', key: 'f', code: 'KeyF', isAutoRepeat: false } as never,
        'game',
      ),
    ).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#quest/assist'])

    expect(manager.handleMouseKeymap('鼠标中键', 'game')).toBe(true)
    expect(navigated).toEqual([
      'https://game.granbluefantasy.jp/#quest/assist',
      'https://game.granbluefantasy.jp/#coopraid/offer/null/0/1',
    ])
    expect(manager.handleAppCommand('鼠标侧键1')).toBe(true)

    manager.dispose()
  })

  it('returns overlay state with live effectiveScale and language only for an owned overlay sender', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-overlay-state-'))
    tempDirs.push(userDataDir)

    const overlaySender = { id: 101 } as unknown as Electron.WebContents
    const shellSender = { id: 102 } as unknown as Electron.WebContents

    const manager = new BookmarkManager({
      userDataDir,
      getLanguage: () => 'en',
      overlay: {
        syncLayout: vi.fn(),
        ownsWebContents: (wc: Electron.WebContents) => wc === overlaySender,
      } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getGameScale: () => 1.5,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    const overlayState = manager.getOverlayStateBySender(overlaySender)
    expect(overlayState).not.toBeNull()
    expect(overlayState?.language).toBe('en')
    expect(overlayState?.effectiveScale).toBe(1.5)
    expect(manager.getOverlayStateBySender(shellSender)).toBeNull()

    manager.dispose()
  })

  it('rejects 4/5-digit hex font colors and emits localized warnings for en and ja', () => {
    expect(
      sanitizeBookmarkItem({ name: 'Bad4', url: '#home', color: '#abcd' })?.color,
    ).toBeUndefined()
    expect(
      sanitizeBookmarkItem({ name: 'Bad5', url: '#home', color: '#12345' })?.color,
    ).toBeUndefined()
    expect(
      sanitizeBookmarkItem({ name: 'Good3', url: '#home', color: '#abc' })?.color,
    ).toBe('#abc')
    expect(
      sanitizeBookmarkItem({ name: 'Good6', url: '#home', color: '#a1b2c3' })?.color,
    ).toBe('#a1b2c3')

    const enWarnings: string[] = []
    sanitizeBookmarkState(
      {
        list: [
          { name: 'A', url: '#a', keymap: 'F1' },
          { name: 'B', url: '#b', keymap: 'F1' },
        ],
        config: { leftClickKey: 'Space' },
      },
      { warnings: enWarnings, language: 'en' },
    )
    expect(enWarnings.some((w) => w.includes('Cleared duplicate shortcut'))).toBe(true)
    expect(enWarnings.some((w) => w.includes('Removed disallowed config leftClickKey'))).toBe(true)

    const jaWarnings: string[] = []
    sanitizeBookmarkState(
      {
        list: [{ name: 'A', url: '#a', keymap: '鼠标左键' }],
        config: {},
      },
      { warnings: jaWarnings, language: 'ja' },
    )
    expect(jaWarnings.some((w) => w.includes('非対応マウスボタン'))).toBe(true)
  })

  it('forwards getLanguage() inside BookmarkManager.importFromJsonText for warnings and errors', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-i18n-import-'))
    tempDirs.push(userDataDir)

    let lang: 'zh' | 'en' | 'ja' = 'en'
    const manager = new BookmarkManager({
      userDataDir,
      getLanguage: () => lang,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    const badRoot = manager.importFromJsonText('"not-an-object"')
    expect(badRoot.ok).toBe(false)
    expect(badRoot.error).toContain('root must be a JSON object')

    const enImported = manager.importFromJsonText(
      JSON.stringify({
        list: [
          { name: 'A', url: '#a', keymap: 'F2' },
          { name: 'B', url: '#b', keymap: 'F2' },
        ],
        config: { leftClickKey: 'Space' },
      }),
    )
    expect(enImported.ok).toBe(true)
    expect(enImported.warnings.some((w) => w.includes('Cleared duplicate shortcut'))).toBe(true)
    expect(enImported.warnings.some((w) => w.includes('Removed disallowed config leftClickKey'))).toBe(true)

    lang = 'ja'
    const missingList = manager.importFromJsonText(JSON.stringify({ config: {} }))
    expect(missingList.ok).toBe(false)
    expect(missingList.error).toContain('ブックマーク配列')

    manager.dispose()
  })

  it('scopes expanded box-shadow strictly to anchor bookmarks rather than empty spacer divs', () => {
    const htmlPath = path.resolve(__dirname, '../../src/renderer/gameSurfaceOverlay.html')
    const html = fs.readFileSync(htmlPath, 'utf8')
    expect(html).toContain('#gbf-bookmark-lacia.is-expanded a.bookmark-item-lacia {')
    expect(html).not.toMatch(/#gbf-bookmark-lacia\.is-expanded\s+\.bookmark-item-lacia\b/)
  })

  it('supports independent top-bar visibility, pinned child items, top-bar-only items, and ordering without altering overlay slots', () => {
    const initialState = sanitizeBookmarkState({
      list: [
        { id: 'bm-home', name: '首页', url: '#mypage', background: '#297fc8', index: 3, parent: 0, keymap: 'H' },
        { id: 'bm-folder', name: '常用组', url: 'none', background: '#5fc829', index: 10, parent: 0, keymap: '' },
        { id: 'bm-child', name: '子页', url: '#arcarum2', background: '#259a80', index: 1, parent: 10, keymap: '' },
        { id: 'bm-reload', name: '刷新', url: 'reload', background: '#bb1155', index: 18, parent: 0, keymap: '' },
        {
          id: 'bm-toponly',
          name: 'Wiki',
          url: 'https://gbf.wiki/',
          background: '#ff972d',
          index: 25,
          parent: 0,
          keymap: '',
          showInOverlay: false,
        },
      ],
      config: {},
    })

    // Default projection: top-level items only, sorted by index, overlay-only check respects showInOverlay
    const defaultTop = resolveTopBarBookmarks(initialState.list, initialState.config.topBarOrder)
    expect(defaultTop.map((e) => e.item.name)).toEqual(['首页', '常用组', '刷新', 'Wiki'])
    expect(defaultTop[1]!.hasChildren).toBe(true)
    expect(isBookmarkShownInOverlay(initialState.list.find((b) => b.id === 'bm-toponly')!)).toBe(false)
    expect(isBookmarkShownInOverlay(initialState.list.find((b) => b.id === 'bm-home')!)).toBe(true)
    expect(isBookmarkShownInTopBar(initialState.list.find((b) => b.id === 'bm-child')!)).toBe(false)
    expect(isTopBarOrderCustomized(initialState.list, initialState.config.topBarOrder)).toBe(false)

    // Reorder Wiki (orig index of Wiki) to slot 0 without changing its overlay slot `index` or folder `parent`
    const wikiOrigIdx = initialState.list.findIndex((b) => b.id === 'bm-toponly')
    const reordered = reorderTopBarBookmarkList(initialState, wikiOrigIdx, 0)
    expect(
      resolveTopBarBookmarks(reordered.list, reordered.config.topBarOrder).map((e) => e.item.name),
    ).toEqual(['Wiki', '首页', '常用组', '刷新'])
    expect(reordered.list.find((b) => b.id === 'bm-toponly')!.index).toBe(25)
    expect(reordered.list.find((b) => b.id === 'bm-folder')!.index).toBe(10)
    expect(reordered.list.find((b) => b.id === 'bm-child')!.parent).toBe(10)
    expect(isTopBarOrderCustomized(reordered.list, reordered.config.topBarOrder)).toBe(true)

    // Move right and start helpers
    const movedRight = moveTopBarBookmarkInState(reordered, wikiOrigIdx, 'right')
    expect(
      resolveTopBarBookmarks(movedRight.list, movedRight.config.topBarOrder).map((e) => e.item.name),
    ).toEqual(['首页', 'Wiki', '常用组', '刷新'])

    // Pin child bookmark directly to the top bar while keeping parent === 10
    const childOrigIdx = movedRight.list.findIndex((b) => b.id === 'bm-child')
    const withChild = setBookmarkTopBarVisibleInState(movedRight, childOrigIdx, true)
    expect(withChild.list[childOrigIdx]!.parent).toBe(10)
    expect(withChild.list[childOrigIdx]!.showInTopBar).toBe(true)
    expect(
      resolveTopBarBookmarks(withChild.list, withChild.config.topBarOrder).map((e) => e.item.name),
    ).toEqual(['首页', 'Wiki', '常用组', '刷新', '子页'])

    // Hide action bookmarks (reload) from top bar without affecting other items
    const withoutActions = hideTopBarActionBookmarksInState(withChild)
    expect(
      resolveTopBarBookmarks(withoutActions.list, withoutActions.config.topBarOrder).map((e) => e.item.name),
    ).toEqual(['首页', 'Wiki', '常用组', '子页'])
    expect(isBookmarkShownInOverlay(withoutActions.list.find((b) => b.id === 'bm-reload')!)).toBe(true)
  })

  it('persists top-bar curation, adds current page to top bar, routes external bookmarks to companion, and roundtrips export/import', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-topbar-mgr-'))
    tempDirs.push(userDataDir)

    let currentUrl = 'https://game.granbluefantasy.jp/#party/index/0/npc/0'
    const navigated: string[] = []
    const companionOpened: string[] = []
    const mainWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFocused: () => false,
      focus: vi.fn(),
    }

    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => mainWin as never,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => currentUrl,
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
        openInCompanionWindow: (url) => companionOpened.push(url),
      },
      persistDebounceMs: 0,
    })

    // Add current page (#party/index/0/npc/0) -> creates top-bar-only item (showInOverlay: false)
    expect(resolveTopBarBookmarks(manager.getState().list).map((e) => e.item.name)).toEqual([
      'GBF Wiki',
      'Huiji Wiki',
      'GameWith GBF',
      'Kamigame GBF',
      'NGA GBF',
    ])
    expect(manager.getState().list.filter((item) => isBookmarkShownInOverlay(item))).toHaveLength(15)

    const afterAdd = manager.addCurrentPageToTopBar()
    expect(afterAdd).not.toBeNull()
    const addedItem = afterAdd!.list.find((item) => item.url === '#party/index/0/npc/0')
    expect(addedItem).toBeDefined()
    expect(addedItem!.showInOverlay).toBe(false)
    expect(addedItem!.index).toBe(26)
    expect(isBookmarkShownInTopBar(addedItem!)).toBe(true)
    expect(resolveTopBarBookmarks(afterAdd!.list, afterAdd!.config.topBarOrder).at(-1)?.item.url).toBe(
      '#party/index/0/npc/0',
    )

    // Calling addCurrentPageToTopBar again while already shown on top bar does not create a duplicate
    const afterDupAttempt = manager.addCurrentPageToTopBar()!
    expect(afterDupAttempt.list.filter((item) => item.url === '#party/index/0/npc/0')).toHaveLength(1)

    // Hide it from top bar, then calling addCurrentPageToTopBar again re-pins instead of duplicating
    const addedIdx = afterAdd!.list.findIndex((item) => item.url === '#party/index/0/npc/0')
    manager.setBookmarkTopBarVisible(addedIdx, false)
    expect(isBookmarkShownInTopBar(manager.getState().list[addedIdx]!)).toBe(false)
    const afterRepin = manager.addCurrentPageToTopBar()!
    expect(afterRepin.list.filter((item) => item.url === '#party/index/0/npc/0')).toHaveLength(1)
    expect(isBookmarkShownInTopBar(afterRepin.list.find((item) => item.url === '#party/index/0/npc/0')!)).toBe(true)

    // Reorder it to position 0 & verify export/import roundtrip preserves topBarOrder and visibility
    const repinnedIdx = afterRepin.list.findIndex((item) => item.url === '#party/index/0/npc/0')
    const reordered = manager.reorderTopBarBookmark(repinnedIdx, 0)
    expect(resolveTopBarBookmarks(reordered.list, reordered.config.topBarOrder)[0]?.item.url).toBe(
      '#party/index/0/npc/0',
    )

    // External URL bookmark always opens in companion without focusing main window,
    // while in-game bookmarks navigate in the current main window
    manager.setList([
      ...reordered.list,
      {
        id: 'bm-wiki',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/Main_Page',
        background: '#ff972d',
        index: 50,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ])
    const wikiIdx = manager.getState().list.findIndex((item) => item.id === 'bm-wiki')
    manager.activateBookmarkByIndex(wikiIdx)
    expect(companionOpened).toEqual(['https://gbf.wiki/Main_Page'])
    expect(navigated).toEqual([])
    expect(mainWin.focus).not.toHaveBeenCalled()

    const homeIdx = manager.getState().list.findIndex((item) => item.url === '#mypage')
    manager.activateBookmarkByIndex(homeIdx)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#mypage'])
    expect(mainWin.focus).toHaveBeenCalledTimes(1)

    // Explicit openBookmarkInCompanion opens navigable URL and ignores action bookmarks
    expect(manager.openBookmarkInCompanion(wikiIdx)).toBe(true)
    expect(companionOpened).toEqual(['https://gbf.wiki/Main_Page', 'https://gbf.wiki/Main_Page'])
    const reloadIdx = manager.getState().list.findIndex((item) => item.url === 'reload')
    expect(manager.openBookmarkInCompanion(reloadIdx)).toBe(false)

    // Export & import into fresh manager keeps topBarOrder and showInOverlay, and ignores legacy openExternalInCompanion
    const exportedPayload = manager.exportPayload()
    const exportedWithLegacyFlag = JSON.stringify({
      ...exportedPayload,
      config: { ...exportedPayload.config, openExternalInCompanion: false },
    })
    manager.resetDefaults()
    expect(manager.getState().config.topBarOrder).toBeUndefined()

    const importRes = manager.importFromJsonText(exportedWithLegacyFlag)
    expect(importRes.ok).toBe(true)
    expect('openExternalInCompanion' in importRes.state.config).toBe(false)
    expect(resolveTopBarBookmarks(importRes.state.list, importRes.state.config.topBarOrder)[0]?.item.url).toBe(
      '#party/index/0/npc/0',
    )
    expect(importRes.state.list.find((item) => item.id === 'bm-wiki')?.showInOverlay).toBe(false)

    // Resetting top-bar order via updateConfig clears topBarOrder cleanly
    manager.updateConfig({ topBarOrder: [] })
    expect(manager.getState().config.topBarOrder).toBeUndefined()

    // Current URL switched to external page also works cleanly in addCurrentPageToTopBar
    currentUrl = 'https://gbf.huijiwiki.com/wiki/首页'
    const afterExternalAdd = manager.addCurrentPageToTopBar()!
    expect(
      afterExternalAdd.list.some((item) => item.url === 'https://gbf.huijiwiki.com/wiki/%E9%A6%96%E9%A1%B5'),
    ).toBe(true)

    // Bare trailing '#' on GBF host falls back to '#mypage', duplicate IDs are deduplicated,
    // and updateConfig clears topBarOrder when set to default order
    expect(extractBookmarkUrlFromPageUrl('https://game.granbluefantasy.jp/#')).toBe('#mypage')
    expect(allocateAppendedTopBookmarkIndex(DEFAULT_BOOKMARK_LIST)).toBe(26)
    const dedupedState = sanitizeBookmarkState({
      list: [
        { id: 'dup', name: 'A', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
        { id: 'dup', name: 'B', url: '#quest/assist', background: '#c96883', index: 2, parent: 0, keymap: '' },
      ],
      config: {},
    })
    expect(dedupedState.list.map((i) => i.id)).toEqual(['dup', undefined])
    const naturalOrderIds = resolveTopBarBookmarks(manager.getState().list)
      .map((e) => e.item.id)
      .filter((id): id is string => Boolean(id))
    const afterDefaultOrder = manager.updateConfig({ topBarOrder: naturalOrderIds })
    expect(afterDefaultOrder.config.topBarOrder).toBeUndefined()

    manager.dispose()
  })

  it('unifies external quick sites into bookmarks: toggle, presets, ordering, and legacy migration', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bookmarks-unified-qs-'))
    tempDirs.push(dir)

    const manager = new BookmarkManager({
      userDataDir: dir,
      getLanguage: () => 'zh',
    })

    // Fresh defaults ship with the 5 built-in GBF guide websites on the top bar
    expect(manager.getExternalQuickSites().map((s) => s.title)).toEqual([
      'GBF Wiki',
      'Huiji Wiki',
      'GameWith GBF',
      'Kamigame GBF',
      'NGA GBF',
    ])

    // Clear external bookmarks to test toggling, migration, and preset refill from scratch
    manager.setList(manager.getState().list.filter((item) => item.url.startsWith('#') || item.url === 'reload'))
    expect(manager.getExternalQuickSites()).toEqual([])

    // Star an external URL -> creates top-bar-only bookmark & appears in getExternalQuickSites
    const toggledOn = manager.toggleExternalQuickSite({
      url: 'https://gbf.wiki/Main_Page',
      title: 'GBF Wiki',
    })
    expect(toggledOn.saved).toBe(true)
    expect(manager.getExternalQuickSites()).toEqual([
      expect.objectContaining({ title: 'GBF Wiki', url: 'https://gbf.wiki/Main_Page' }),
    ])
    const wikiItem = manager.getState().list.find((item) => item.url === 'https://gbf.wiki/Main_Page')
    expect(wikiItem?.showInOverlay).toBe(false)
    expect(isBookmarkShownInTopBar(wikiItem!)).toBe(true)

    // Non-external URLs are ignored by toggleExternalQuickSite
    const ignoredGbf = manager.toggleExternalQuickSite({
      url: 'https://game.granbluefantasy.jp/#mypage',
      title: 'GBF',
    })
    expect(ignoredGbf.saved).toBe(false)

    // Legacy migration appends deduplicated sites without duplicating existing URLs
    const migrated = manager.migrateLegacyQuickSites([
      { title: 'Duplicate Wiki', url: 'https://gbf.wiki/Main_Page' },
      { title: 'Bilibili', url: 'https://www.bilibili.com/' },
    ])
    expect(migrated).toBe(true)
    expect(manager.getExternalQuickSites().map((s) => s.url)).toEqual([
      'https://gbf.wiki/Main_Page',
      'https://www.bilibili.com/',
    ])

    // Reordering top bar updates getExternalQuickSites display order accordingly
    const biliIdx = manager.getState().list.findIndex((item) => item.url === 'https://www.bilibili.com/')
    manager.reorderTopBarBookmark(biliIdx, 0)
    expect(manager.getExternalQuickSites().map((s) => s.url)).toEqual([
      'https://www.bilibili.com/',
      'https://gbf.wiki/Main_Page',
    ])

    // Apply presets adds built-in GBF guide sites as top-bar-only bookmarks
    manager.applyExternalQuickSitePresets()
    expect(manager.getExternalQuickSites().length).toBeGreaterThanOrEqual(5)

    // Unstarring removes the external bookmark cleanly
    const toggledOff = manager.toggleExternalQuickSite({ url: 'https://www.bilibili.com/' })
    expect(toggledOff.saved).toBe(false)
    expect(manager.getExternalQuickSites().some((s) => s.url === 'https://www.bilibili.com/')).toBe(
      false,
    )

    // Floating overlay icons default to disabled (omitted) and persist cleanly when enabled
    expect(isBookmarkOverlayIconsEnabled(manager.getState().config)).toBe(false)
    expect(manager.getState().config.showIcons).toBeUndefined()
    const enabledIcons = manager.updateConfig({ showIcons: true })
    expect(isBookmarkOverlayIconsEnabled(enabledIcons.config)).toBe(true)
    expect(enabledIcons.config.showIcons).toBe(true)
    const disabledIcons = manager.updateConfig({ showIcons: false })
    expect(isBookmarkOverlayIconsEnabled(disabledIcons.config)).toBe(false)
    expect(disabledIcons.config.showIcons).toBeUndefined()

    // Floating overlay keymap badges default to enabled (omitted) and persist cleanly when disabled
    expect(isBookmarkOverlayKeymapBadgesEnabled(manager.getState().config)).toBe(true)
    expect(manager.getState().config.showKeymapBadges).toBeUndefined()
    const disabledBadges = manager.updateConfig({ showKeymapBadges: false })
    expect(isBookmarkOverlayKeymapBadgesEnabled(disabledBadges.config)).toBe(false)
    expect(disabledBadges.config.showKeymapBadges).toBe(false)
    const enabledBadges = manager.updateConfig({ showKeymapBadges: true })
    expect(isBookmarkOverlayKeymapBadgesEnabled(enabledBadges.config)).toBe(true)
    expect(enabledBadges.config.showKeymapBadges).toBeUndefined()

    manager.dispose()
  })

  it('resetDefaults({ preserveTopBar: true }) restores overlay bookmarks and appearance without altering top-bar curation or order', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bookmarks-reset-preserve-topbar-'))
    tempDirs.push(dir)

    const manager = new BookmarkManager({
      userDataDir: dir,
      getLanguage: () => 'zh',
    })

    const initialDefaults = getDefaultBookmarkList('zh')
    const defaultOverlayUrls = initialDefaults
      .filter((item) => isBookmarkShownInOverlay(item))
      .map((item) => item.url)

    // Customize overlay appearance & items: delete a default external site, add a custom site,
    // pin default '#mypage' and a custom '#custom/raid' overlay item to top bar, and reorder top bar
    manager.updateConfig({ opacity: 0.4, position: 'right' })
    const customList = [
      {
        id: 'bm-mypage',
        name: '我的主页',
        url: '#mypage',
        background: '#000000',
        index: 3,
        parent: 0,
        keymap: 'A',
        // Pinned to top bar (showInTopBar omitted -> true)
      },
      {
        id: 'bm-custom-overlay',
        name: '自定义团战',
        url: '#custom/raid',
        background: '#123456',
        index: 9,
        parent: 0,
        keymap: 'Z',
        // Also pinned to top bar
      },
      {
        id: 'bm-ext-custom',
        name: '自定义Wiki',
        url: 'https://wiki.example.com/',
        background: '#ff972d',
        index: 26,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
      {
        id: 'bm-wiki',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 21,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ]
    manager.setList(customList)
    manager.updateConfig({
      topBarOrder: ['bm-ext-custom', 'bm-custom-overlay', 'bm-mypage', 'bm-wiki'],
    })

    const beforeTopBar = resolveTopBarBookmarks(
      manager.getState().list,
      manager.getState().config.topBarOrder,
    ).map((entry) => ({
      name: entry.item.name,
      url: entry.item.url,
    }))
    expect(beforeTopBar).toEqual([
      { name: '自定义Wiki', url: 'https://wiki.example.com/' },
      { name: '自定义团战', url: '#custom/raid' },
      { name: '我的主页', url: '#mypage' },
      { name: 'GBF Wiki', url: 'https://gbf.wiki/' },
    ])

    const afterScopedReset = manager.resetDefaults({ preserveTopBar: true })

    // Overlay list and appearance settings are restored to defaults
    expect(afterScopedReset.config.opacity).toBe(DEFAULT_BOOKMARK_CONFIG.opacity)
    expect(afterScopedReset.config.position).toBe(DEFAULT_BOOKMARK_CONFIG.position)
    const afterOverlayUrls = afterScopedReset.list
      .filter((item) => isBookmarkShownInOverlay(item))
      .map((item) => item.url)
    expect(afterOverlayUrls).toHaveLength(defaultOverlayUrls.length)
    expect(afterOverlayUrls).toEqual(defaultOverlayUrls)
    // Default '#quest/assist' regains its default 'Z' keymap; '#custom/raid' was demoted from overlay
    expect(afterScopedReset.list.find((item) => item.url === '#quest/assist')?.keymap).toBe('Z')
    expect(
      afterScopedReset.list.find((item) => item.url === '#custom/raid')?.showInOverlay,
    ).toBe(false)

    // Top bar preserves exact items & visual order (and does NOT re-inject deleted default external sites)
    const afterTopBar = resolveTopBarBookmarks(
      afterScopedReset.list,
      afterScopedReset.config.topBarOrder,
    ).map((entry) => ({
      url: entry.item.url,
      name: entry.item.name,
    }))
    expect(afterTopBar).toEqual([
      { url: 'https://wiki.example.com/', name: '自定义Wiki' },
      { url: '#custom/raid', name: '自定义团战' },
      { url: '#mypage', name: '首页' },
      { url: 'https://gbf.wiki/', name: 'GBF Wiki' },
    ])

    // If user intentionally emptied the top bar, preserveTopBar keeps it empty
    manager.setList(
      afterScopedReset.list
        .filter((item) => isBookmarkShownInOverlay(item))
        .map((item) => ({ ...item, showInTopBar: false })),
    )
    expect(
      resolveTopBarBookmarks(manager.getState().list, manager.getState().config.topBarOrder),
    ).toHaveLength(0)

    const afterEmptyTopBarReset = manager.resetDefaults({ preserveTopBar: true })
    expect(
      resolveTopBarBookmarks(
        afterEmptyTopBarReset.list,
        afterEmptyTopBarReset.config.topBarOrder,
      ),
    ).toHaveLength(0)

    // Full factory reset (no options) still restores everything including default top-bar sites
    const fullReset = manager.resetDefaults()
    expect(fullReset.config.topBarOrder).toBeUndefined()
    expect(resolveTopBarBookmarks(fullReset.list).map((e) => e.item.url)).toEqual([
      'https://gbf.wiki/',
      'https://gbf.huijiwiki.com/',
      'https://xn--bck3aza1a2if6kra4ee0hf.gamewith.jp/',
      'https://kamigame.jp/%E3%82%B0%E3%83%A9%E3%83%96%E3%83%AB/',
      'https://bbs.nga.cn/thread.php?fid=560',
    ])

    manager.dispose()
  })

  it('resetDefaults({ preserveTopBar: true }) re-allocates non-colliding indices so low-index or pinned child items never clobber default slots or keymaps', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bookmarks-reset-collision-'))
    tempDirs.push(dir)

    const manager = new BookmarkManager({
      userDataDir: dir,
      getLanguage: () => 'zh',
    })

    manager.setList([
      {
        id: 'bm-low-z',
        name: '低位自定义',
        url: '#custom/low',
        background: '#123456',
        index: 1,
        parent: 0,
        keymap: 'Z',
      },
      {
        id: 'bm-mypage',
        name: '首页',
        url: '#mypage',
        background: '#297fc8',
        index: 3,
        parent: 0,
        keymap: '',
        showInTopBar: false,
      },
      {
        id: 'bm-pinned-child',
        name: '固定子项',
        url: '#custom/child',
        background: '#5fc829',
        index: 3,
        parent: 3,
        keymap: '',
        showInTopBar: true,
      },
    ])

    const afterReset = manager.resetDefaults({ preserveTopBar: true })
    const raidItem = afterReset.list.find((item) => item.url === '#quest/assist')
    const lowItem = afterReset.list.find((item) => item.id === 'bm-low-z')
    const childItem = afterReset.list.find((item) => item.id === 'bm-pinned-child')
    const defaultOverlayIndices = new Set(
      afterReset.list.filter((item) => isBookmarkShownInOverlay(item)).map((item) => item.index),
    )

    // Default '#quest/assist' keeps 'Z' and preserved low-index item yields it
    expect(raidItem?.keymap).toBe('Z')
    expect(lowItem?.keymap).toBe('')
    expect(lowItem?.showInOverlay).toBe(false)
    expect(lowItem?.parent).toBe(0)
    expect(childItem?.showInOverlay).toBe(false)
    expect(childItem?.parent).toBe(0)

    // Preserved top-bar-only items get fresh indices that do not collide with default folder IDs (3..20)
    expect(defaultOverlayIndices.has(lowItem!.index)).toBe(false)
    expect(defaultOverlayIndices.has(childItem!.index)).toBe(false)
    expect(lowItem!.index).not.toBe(childItem!.index)

    manager.dispose()
  })

  it('respects frozen bookmarks.json on startup migration and routine top-bar mutations without force-overwriting', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bookmarks-frozen-'))
    tempDirs.push(dir)
    const bookmarksPath = path.join(dir, 'bookmarks.json')
    const corruptRaw = '{"list":[BROKEN'
    fs.writeFileSync(bookmarksPath, corruptRaw, 'utf8')

    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      const err = new Error('EPERM') as NodeJS.ErrnoException
      err.code = 'EPERM'
      throw err
    })

    let manager: BookmarkManager | null = null
    try {
      manager = new BookmarkManager({
        userDataDir: dir,
        persistDebounceMs: 0,
      })
    } finally {
      renameSpy.mockRestore()
    }

    try {
      expect(manager.isStorageFrozen()).toBe(true)

      // Automatic startup migration must refuse to mutate/overwrite frozen storage
      expect(
        manager.migrateLegacyQuickSites([{ title: 'Bilibili', url: 'https://www.bilibili.com/' }]),
      ).toBe(false)
      expect(fs.readFileSync(bookmarksPath, 'utf8')).toBe(corruptRaw)

      // Routine top-bar edits must not pass { force: true } to overwrite frozen storage
      const wikiIdx = manager.getState().list.findIndex((item) => item.url === 'https://gbf.wiki/')
      expect(wikiIdx).toBeGreaterThanOrEqual(0)
      manager.reorderTopBarBookmark(wikiIdx, 1)
      manager.setBookmarkTopBarVisible(wikiIdx, false)
      manager.toggleExternalQuickSite({ url: 'https://example.com/', title: 'Example' })
      manager.flush()
      expect(fs.readFileSync(bookmarksPath, 'utf8')).toBe(corruptRaw)
      expect(manager.isStorageFrozen()).toBe(true)

      // Explicit user migration (e.g. DataManagementService backup import) may pass { force: true }
      expect(
        manager.migrateLegacyQuickSites(
          [{ title: 'Bilibili', url: 'https://www.bilibili.com/' }],
          { force: true },
        ),
      ).toBe(true)
      expect(manager.isStorageFrozen()).toBe(false)
      const persisted = JSON.parse(fs.readFileSync(bookmarksPath, 'utf8')) as {
        list: Array<{ url: string }>
      }
      expect(persisted.list.some((item) => item.url === 'https://www.bilibili.com/')).toBe(true)
    } finally {
      manager.dispose()
      unfreezeStoragePath(bookmarksPath)
    }
  })

  it('detects legacy overlay-only bookmark exports and preserves existing top bar on auto import', () => {
    expect(
      isLegacyOverlayOnlyBookmarkPayload({
        data: [
          { url: '#mypage', name: '首页', index: 3, background: '#297fc8', _index: 0, keymap: '' },
          { url: 'reload', name: '刷新', index: 18, parent: 0, background: '#bb1155', keymap: '' },
        ],
        config: {
          position: 'left',
          hideDelay: -1,
          animation: true,
          margin: 100,
          size: 2,
          align: 'right',
          mixed: 'no',
          keymapEnabled: false,
          hoverBindEnabled: false,
        },
      }),
    ).toBe(true)

    expect(
      isLegacyOverlayOnlyBookmarkPayload({
        schemaVersion: BOOKMARK_EXPORT_SCHEMA_VERSION,
        data: [{ url: '#mypage', name: '首页', index: 3, parent: 0 }],
        config: {},
      }),
    ).toBe(false)
    expect(
      isLegacyOverlayOnlyBookmarkPayload({
        data: [{ url: '#mypage', name: '首页', index: 3, parent: 0, showInTopBar: false }],
        config: {},
      }),
    ).toBe(false)
    expect(
      isLegacyOverlayOnlyBookmarkPayload({
        data: [{ url: 'https://gbf.wiki/', name: 'Wiki', index: 21, parent: 0, showInOverlay: false }],
        config: {},
      }),
    ).toBe(false)
    expect(
      isLegacyOverlayOnlyBookmarkPayload({
        data: [{ url: '#mypage', name: '首页', index: 3, parent: 0 }],
        config: { topBarOrder: ['bm-1'] },
      }),
    ).toBe(false)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bookmarks-legacy-import-'))
    tempDirs.push(dir)

    const manager = new BookmarkManager({
      userDataDir: dir,
      getLanguage: () => 'zh',
      persistDebounceMs: 0,
    })

    // Customize browser-specific extension config fields omitted by legacy userscript exports
    manager.updateConfig({
      opacity: 0.75,
      scale: 1.25,
      followGameZoom: false,
      reloadOnSameUrl: false,
      showIcons: true,
      showKeymapBadges: false,
      customWidth: 88,
      customHeight: 30,
    })

    // Customize top bar: custom external site, pinned custom side item with keymap 'K',
    // pinned '#mypage' side item, and default GBF Wiki, in a custom order.
    manager.setList([
      {
        id: 'bm-mypage',
        name: '我的首页',
        url: '#mypage',
        background: '#000000',
        index: 3,
        parent: 0,
        keymap: '',
      },
      {
        id: 'bm-custom-pinned',
        name: '自定义团战',
        url: '#custom/gw',
        background: '#123456',
        index: 9,
        parent: 0,
        keymap: 'K',
      },
      {
        id: 'bm-ext-custom',
        name: '自定义Wiki',
        url: 'https://wiki.example.com/',
        background: '#ff972d',
        index: 26,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
      {
        id: 'bm-wiki',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 21,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ])
    manager.updateConfig({
      topBarOrder: ['bm-ext-custom', 'bm-custom-pinned', 'bm-mypage', 'bm-wiki'],
    })

    const legacyExport = {
      data: [
        { url: '#mypage', name: '首页', index: 3, background: '#297fc8', _index: 0, keymap: '' },
        {
          name: '共斗',
          url: '#coopraid/offer/null/0/1',
          background: '#ffeb3b',
          index: 4,
          parent: 0,
          _index: 1,
          keymap: '',
        },
        {
          name: '子项',
          url: '#arcarum2',
          background: '#259a80',
          index: 1,
          parent: 4,
          keymap: 'K',
        },
        {
          name: '刷新',
          url: 'reload',
          background: '#bb1155',
          index: 18,
          parent: 0,
          keymap: '',
          _index: 12,
        },
      ],
      config: {
        position: 'left',
        hideDelay: -1,
        animation: true,
        margin: 100,
        size: 2,
        align: 'right',
        mixed: 'no',
        keymapEnabled: false,
        hoverBindEnabled: false,
      },
    }

    const importRes = manager.importFromJsonText(JSON.stringify(legacyExport), {
      preserveTopBar: 'auto',
    })
    expect(importRes.ok).toBe(true)
    expect(importRes.warnings).toEqual([])
    expect(importRes.preservedTopBar).toBe(true)
    expect(importRes.importedCount).toBe(4)

    // Imported overlay bookmarks & config are applied while omitted extension config stays intact
    expect(importRes.state.config).toMatchObject({
      position: 'left',
      margin: 100,
      size: 2,
      align: 'right',
      keymapEnabled: false,
      hoverBindEnabled: false,
      opacity: 0.75,
      scale: 1.25,
      followGameZoom: false,
      reloadOnSameUrl: false,
      showIcons: true,
      showKeymapBadges: false,
      customWidth: 88,
      customHeight: 30,
    })
    const overlayUrls = importRes.state.list
      .filter((item) => isBookmarkShownInOverlay(item))
      .map((item) => item.url)
    expect(overlayUrls).toEqual(['#mypage', '#coopraid/offer/null/0/1', 'reload', '#arcarum2'])

    // Imported non-pinned overlay items (共斗, 刷新) must NOT flood the top bar
    expect(
      isBookmarkShownInTopBar(importRes.state.list.find((item) => item.url === '#coopraid/offer/null/0/1')!),
    ).toBe(false)
    expect(isBookmarkShownInTopBar(importRes.state.list.find((item) => item.url === 'reload')!)).toBe(false)

    // Existing top bar curation and custom order stay intact
    expect(
      resolveTopBarBookmarks(importRes.state.list, importRes.state.config.topBarOrder).map((entry) => ({
        url: entry.item.url,
        name: entry.item.name,
      })),
    ).toEqual([
      { url: 'https://wiki.example.com/', name: '自定义Wiki' },
      { url: '#custom/gw', name: '自定义团战' },
      { url: '#mypage', name: '首页' },
      { url: 'https://gbf.wiki/', name: 'GBF Wiki' },
    ])

    // Incoming overlay child keymap 'K' takes precedence over demoted top-bar-only item's 'K'
    expect(importRes.state.list.find((item) => item.url === '#arcarum2')?.keymap).toBe('K')
    expect(importRes.state.list.find((item) => item.url === '#custom/gw')?.keymap).toBe('')
    expect(importRes.state.list.find((item) => item.url === '#custom/gw')?.showInOverlay).toBe(false)

    // Modern full export (from exportPayload) still restores top bar & order under preserveTopBar: 'auto'
    const fullExportJson = JSON.stringify(manager.exportPayload())
    manager.resetDefaults()
    expect(resolveTopBarBookmarks(manager.getState().list).map((e) => e.item.url)).toEqual([
      'https://gbf.wiki/',
      'https://gbf.huijiwiki.com/',
      'https://xn--bck3aza1a2if6kra4ee0hf.gamewith.jp/',
      'https://kamigame.jp/%E3%82%B0%E3%83%A9%E3%83%96%E3%83%AB/',
      'https://bbs.nga.cn/thread.php?fid=560',
    ])

    const fullRestoreRes = manager.importFromJsonText(fullExportJson, { preserveTopBar: 'auto' })
    expect(fullRestoreRes.ok).toBe(true)
    expect(fullRestoreRes.preservedTopBar).toBe(false)
    expect(
      resolveTopBarBookmarks(fullRestoreRes.state.list, fullRestoreRes.state.config.topBarOrder).map(
        (entry) => entry.item.url,
      ),
    ).toEqual(['https://wiki.example.com/', '#custom/gw', '#mypage', 'https://gbf.wiki/'])

    // Explicit preserveTopBar: true keeps top bar even when importing a modern full export
    manager.setList([
      {
        id: 'bm-only-top',
        name: 'NGA',
        url: 'https://bbs.nga.cn/thread.php?fid=560',
        background: '#8dc3dd',
        index: 25,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ])
    const forcedPreserveRes = manager.importFromJsonText(fullExportJson, { preserveTopBar: true })
    expect(forcedPreserveRes.ok).toBe(true)
    expect(forcedPreserveRes.preservedTopBar).toBe(true)
    expect(resolveTopBarBookmarks(forcedPreserveRes.state.list).map((e) => e.item.url)).toEqual([
      'https://bbs.nga.cn/thread.php?fid=560',
    ])

    // If the user intentionally cleared the top bar, legacy auto import keeps it empty
    manager.setList([
      {
        id: 'bm-side-only',
        name: '首页',
        url: '#mypage',
        background: '#297fc8',
        index: 3,
        parent: 0,
        keymap: '',
        showInTopBar: false,
      },
    ])
    const emptyTopBarRes = manager.importFromJsonText(JSON.stringify(legacyExport), {
      preserveTopBar: 'auto',
    })
    expect(emptyTopBarRes.ok).toBe(true)
    expect(emptyTopBarRes.preservedTopBar).toBe(true)
    expect(resolveTopBarBookmarks(emptyTopBarRes.state.list, emptyTopBarRes.state.config.topBarOrder)).toEqual(
      [],
    )

    manager.dispose()
  })

  it('prevents ID collisions, url:none mis-merges, orphan parent collisions, and all-visible modern export misdetection', () => {
    // 1. allocateAppendedTopBookmarkIndex skips orphan child parent IDs both below and at index 100
    expect(
      allocateAppendedTopBookmarkIndex([
        { name: 'Top', url: '#mypage', background: '#297fc8', index: 10, parent: 0, keymap: '' },
        { name: 'Orphan', url: '#arcarum2', background: '#259a80', index: 1, parent: 11, keymap: '' },
      ]),
    ).toBe(12)
    expect(
      allocateAppendedTopBookmarkIndex([
        { name: 'At100', url: '#mypage', background: '#297fc8', index: 100, parent: 0, keymap: '' },
        { name: 'Orphan1', url: '#arcarum2', background: '#259a80', index: 1, parent: 1, keymap: '' },
      ]),
    ).toBe(2)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bookmarks-review-edges-'))
    tempDirs.push(dir)

    const manager = new BookmarkManager({
      userDataDir: dir,
      getLanguage: () => 'zh',
      persistDebounceMs: 0,
    })

    // 2. Modern export where every item is top-level & shown in both bars (omitting showInOverlay /
    // showInTopBar / topBarOrder) still carries schemaVersion: 2 and restores cleanly under 'auto'
    manager.setList([
      {
        name: '仅双栏首页',
        url: '#mypage',
        background: '#297fc8',
        index: 3,
        parent: 0,
        keymap: '',
      },
    ])
    const allVisibleExport = manager.exportPayload()
    expect(allVisibleExport.schemaVersion).toBe(BOOKMARK_EXPORT_SCHEMA_VERSION)
    expect(isLegacyOverlayOnlyBookmarkPayload(allVisibleExport)).toBe(false)

    manager.resetDefaults()
    const restoredAllVisible = manager.importFromJsonText(JSON.stringify(allVisibleExport), {
      preserveTopBar: 'auto',
    })
    expect(restoredAllVisible.ok).toBe(true)
    expect(restoredAllVisible.preservedTopBar).toBe(false)
    expect(resolveTopBarBookmarks(restoredAllVisible.state.list).map((e) => e.item.url)).toEqual([
      '#mypage',
    ])

    // 3. ID collision with a preserved top-bar item & url:'none' folder placeholder must not corrupt
    // topBarOrder or merge unrelated 'none' placeholders
    manager.setList([
      {
        id: 'bm-p0-i3',
        name: '保留分组A',
        url: 'none',
        background: '#297fc8',
        index: 3,
        parent: 0,
        keymap: '',
      },
      {
        id: 'bm-ext',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 21,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ])
    manager.updateConfig({
      topBarOrder: ['bm-ext', 'bm-p0-i3'],
    })

    const collidingImport = manager.importFromJsonText(
      JSON.stringify({
        schemaVersion: BOOKMARK_EXPORT_SCHEMA_VERSION,
        data: [
          {
            id: 'bm-p0-i3',
            name: '导入分组B',
            url: 'none',
            background: '#ffeb3b',
            index: 3,
            parent: 0,
            keymap: '',
            showInTopBar: false,
          },
          {
            name: '导入木桩',
            url: '#trial_battle',
            background: '#eee3c8',
            index: 10,
            parent: 0,
            keymap: '',
            showInTopBar: false,
          },
        ],
        config: {},
      }),
      { preserveTopBar: true },
    )
    expect(collidingImport.ok).toBe(true)
    expect(collidingImport.preservedTopBar).toBe(true)

    // Preserved top bar keeps exact order and original '保留分组A' without being overwritten by '导入分组B'
    expect(
      resolveTopBarBookmarks(
        collidingImport.state.list,
        collidingImport.state.config.topBarOrder,
      ).map((e) => ({ id: e.item.id, name: e.item.name, url: e.item.url })),
    ).toEqual([
      { id: 'bm-ext', name: 'GBF Wiki', url: 'https://gbf.wiki/' },
      { id: 'bm-p0-i3', name: '保留分组A', url: 'none' },
    ])

    // Imported '导入分组B' stays in overlay only, with no duplicate ID stealing from '保留分组A'
    const importedPlaceholder = collidingImport.state.list.find((item) => item.name === '导入分组B')
    expect(importedPlaceholder).toBeDefined()
    expect(isBookmarkShownInOverlay(importedPlaceholder!)).toBe(true)
    expect(isBookmarkShownInTopBar(importedPlaceholder!)).toBe(false)
    expect(importedPlaceholder!.id).not.toBe('bm-p0-i3')

    manager.dispose()
  })

  it('normalizes legacy Num0-Num9 keymaps on load, warnings, and top-bar merge', () => {
    const warnings: string[] = []
    const sanitized = sanitizeBookmarkState(
      {
        data: [
          { name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '1' },
          { name: '共斗', url: '#coopraid', background: '#ffeb3b', index: 2, parent: 0, keymap: 'Num1' },
          { name: '木桩', url: '#trial_battle', background: '#eee3c8', index: 3, parent: 0, keymap: 'Alt+Num2' },
        ],
        config: {},
      },
      { warnings, language: 'zh' },
    )
    expect(sanitized.list.map((b) => b.keymap)).toEqual(['1', '', 'Alt+2'])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('共斗')
    expect(warnings[0]).toContain('1')

    // Preserved top-bar item with unnormalized legacy 'Num1' yields to incoming overlay item bound to '1'
    const merged = mergeOverlayBookmarkStatePreservingTopBar(
      {
        list: [
          {
            id: 'bm-top',
            name: '顶栏保留',
            url: '#arcarum2',
            background: '#259a80',
            index: 1,
            parent: 0,
            keymap: 'Num1',
            showInOverlay: false,
          },
          {
            id: 'bm-top-2',
            name: '顶栏保留2',
            url: '#arcarum3',
            background: '#cddc39',
            index: 2,
            parent: 0,
            keymap: 'Num3',
            showInOverlay: false,
          },
        ],
        config: { ...DEFAULT_BOOKMARK_CONFIG },
      },
      [
        {
          name: '新书签',
          url: '#coopraid',
          background: '#ffeb3b',
          index: 5,
          parent: 0,
          keymap: '1',
        },
      ],
      { ...DEFAULT_BOOKMARK_CONFIG },
    )
    expect(merged.list.find((item) => item.name === '新书签')?.keymap).toBe('1')
    expect(merged.list.find((item) => item.name === '顶栏保留')?.keymap).toBe('')
    expect(merged.list.find((item) => item.name === '顶栏保留2')?.keymap).toBe('3')

    // Legacy persisted bookmarks.json with Num1 loads normalized and triggers on top-row Digit1
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-legacy-numpad-'))
    tempDirs.push(userDataDir)
    fs.writeFileSync(
      path.join(userDataDir, 'bookmarks.json'),
      JSON.stringify({
        list: [
          {
            id: 'bm-legacy',
            name: '旧小键盘书签',
            url: '#trial_battle',
            background: '#eee3c8',
            index: 1,
            parent: 0,
            keymap: 'Num1',
          },
        ],
        config: { ...DEFAULT_BOOKMARK_CONFIG },
      }),
      'utf8',
    )
    const navigated: string[] = []
    const manager = new BookmarkManager({
      userDataDir,
      overlay: { syncLayout: vi.fn() } as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => null,
        shouldShowOverlay: () => false,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: (url) => navigated.push(url),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    expect(manager.getState().list[0]?.keymap).toBe('1')
    expect(
      manager.handleBeforeInputEvent(
        {
          type: 'keyDown',
          key: '1',
          code: 'Digit1',
          isAutoRepeat: false,
          isComposing: false,
          shift: false,
          control: false,
          alt: false,
          meta: false,
          modifiers: [],
          location: 0,
        },
        'game',
      ),
    ).toBe(true)
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#trial_battle'])

    // NumLock-off End on Numpad1 does not misfire the bookmark bound to '1'
    expect(
      manager.handleBeforeInputEvent(
        {
          type: 'keyDown',
          key: 'End',
          code: 'Numpad1',
          isAutoRepeat: false,
          isComposing: false,
          shift: false,
          control: false,
          alt: false,
          meta: false,
          modifiers: [],
          location: 3,
        },
        'game',
      ),
    ).toBe(false)

    manager.dispose()
  })

  it('reuses a cached overlay state snapshot across bounds-only syncOverlay calls and invalidates on mutation', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bm-overlay-cache-'))
    tempDirs.push(userDataDir)

    const seenStates: BookmarkState[] = []
    const overlay = {
      syncLayout: vi.fn((params: { state: BookmarkState }) => {
        seenStates.push(params.state)
      }),
    }
    const manager = new BookmarkManager({
      userDataDir,
      overlay: overlay as never,
      handlers: {
        getMainWindow: () => null,
        getOverlayBounds: () => ({ x: 0, y: 34, width: 420, height: 700 }),
        shouldShowOverlay: () => true,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        openBookmarkManager: vi.fn(),
      },
      persistDebounceMs: 0,
    })

    seenStates.length = 0
    manager.syncOverlay('default')
    manager.syncOverlay('default')
    expect(seenStates).toHaveLength(2)
    expect(seenStates[1]).toBe(seenStates[0])

    manager.updateConfig({ opacity: 0.7 })
    expect(seenStates).toHaveLength(3)
    expect(seenStates[2]).not.toBe(seenStates[1])
    expect(seenStates[2].config.opacity).toBe(0.7)

    manager.syncOverlay('default')
    expect(seenStates).toHaveLength(4)
    expect(seenStates[3]).toBe(seenStates[2])

    manager.dispose()
  })

  it('sanitizes topBarOverflowMode, popup menu modes, and overflow indices while preserving overflow mode across top-bar merges', () => {
    expect(sanitizeTopBarOverflowMode(undefined)).toBe('collapse')
    expect(sanitizeTopBarOverflowMode('collapse')).toBe('collapse')
    expect(sanitizeTopBarOverflowMode('scroll')).toBe('scroll')
    expect(sanitizeTopBarOverflowMode('invalid')).toBe('collapse')
    expect(resolveTopBarOverflowMode(undefined)).toBe('collapse')
    expect(resolveTopBarOverflowMode({ topBarOverflowMode: 'scroll' })).toBe('scroll')

    expect(sanitizeTopBookmarkMenuMode('overflow')).toBe('overflow')
    expect(sanitizeTopBookmarkMenuMode('bar')).toBe('bar')
    expect(sanitizeTopBookmarkMenuMode('folder')).toBe('folder')
    expect(sanitizeTopBookmarkMenuMode('context')).toBe('context')
    expect(sanitizeTopBookmarkMenuMode('all')).toBe('all')
    expect(sanitizeTopBookmarkMenuMode('unknown')).toBe('all')

    expect(sanitizeOverflowBookmarkIndices([3, -1, 1.5, 3, Number.NaN, 0, '2', 7])).toEqual([
      3, 0, 7,
    ])
    expect(sanitizeOverflowBookmarkIndices(null)).toEqual([])
    const oversized = Array.from({ length: 250 }, (_, i) => i)
    expect(sanitizeOverflowBookmarkIndices(oversized)).toHaveLength(200)

    // Default 'collapse' is omitted from persisted config; 'scroll' is preserved
    expect(sanitizeBookmarkConfig({ topBarOverflowMode: 'collapse' }).topBarOverflowMode).toBeUndefined()
    expect(sanitizeBookmarkConfig({ topBarOverflowMode: 'scroll' }).topBarOverflowMode).toBe('scroll')
    expect(buildBookmarkConfigPatch({ topBarOverflowMode: 'scroll' })).toEqual({
      topBarOverflowMode: 'scroll',
    })
    expect(buildBookmarkConfigPatch({ topBarOverflowMode: 'collapse' })).toEqual({
      topBarOverflowMode: 'collapse',
    })

    // Legacy overlay detection recognizes topBarOverflowMode as modern dual-bar config
    expect(
      isLegacyOverlayOnlyBookmarkPayload({
        data: [{ name: 'Home', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' }],
        config: { topBarOverflowMode: 'scroll' },
      }),
    ).toBe(false)

    // Preserving top bar during overlay replacement / scoped reset keeps topBarOverflowMode
    const currentState: BookmarkState = {
      list: [
        { id: 'bm-1', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: '' },
      ],
      config: { ...DEFAULT_BOOKMARK_CONFIG, topBarOverflowMode: 'scroll' },
    }
    const merged = mergeOverlayBookmarkStatePreservingTopBar(
      currentState,
      [{ name: '共斗', url: '#coopraid', background: '#ffeb3b', index: 2, parent: 0, keymap: '' }],
      { ...DEFAULT_BOOKMARK_CONFIG },
    )
    expect(merged.config.topBarOverflowMode).toBe('scroll')
  })

  it('sanitizes and resolves custom icons for GBF in-game bookmarks while stripping invalid or external-URL icons', () => {
    expect(CUSTOM_BOOKMARK_ICON_KINDS).toHaveLength(30)
    expect(sanitizeBookmarkCustomIcon('star')).toBe('star')
    expect(sanitizeBookmarkCustomIcon('globe')).toBeUndefined()
    expect(sanitizeBookmarkCustomIcon('unknown-icon')).toBeUndefined()

    expect(resolveBookmarkSemanticIconKind('#mypage', false, 'flame')).toBe('flame')
    expect(resolveBookmarkSemanticIconKind('none', true, 'target')).toBe('target')
    expect(resolveBookmarkSemanticIconKind('https://gbf.wiki/', false, 'flame')).toBe('globe')

    const validInGame = sanitizeBookmarkItem({
      name: '古战场',
      url: '#quest/assist',
      background: '#c96883',
      index: 1,
      parent: 0,
      keymap: '',
      icon: 'flame',
    })
    expect(validInGame?.icon).toBe('flame')

    const invalidIcon = sanitizeBookmarkItem({
      name: '主页',
      url: '#mypage',
      background: '#297fc8',
      index: 2,
      parent: 0,
      keymap: '',
      icon: 'not-a-valid-icon',
    })
    expect(invalidIcon?.icon).toBeUndefined()

    const externalWithIcon = sanitizeBookmarkItem({
      name: 'GBF Wiki',
      url: 'https://gbf.wiki/',
      background: '#297fc8',
      index: 3,
      parent: 0,
      keymap: '',
      icon: 'star',
    })
    expect(externalWithIcon?.icon).toBeUndefined()

    // Full import/export preserves custom bookmark icon
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmark-custom-icon-'))
    tempDirs.push(dir)
    const mgr = new BookmarkManager({ userDataDir: dir })
    mgr.setList([validInGame!])
    const exported = mgr.exportPayload()
    expect(exported.data[0]?.icon).toBe('flame')

    const importRes = mgr.importFromJsonText(JSON.stringify(exported), { preserveTopBar: false })
    expect(importRes.ok).toBe(true)
    expect(importRes.state.list[0]?.icon).toBe('flame')

    // Preserving top bar during legacy overlay import / scoped reset keeps pinned custom icon
    const mergedLegacy = mergeOverlayBookmarkStatePreservingTopBar(
      mgr.getState(),
      [
        {
          name: '古战场',
          url: '#quest/assist',
          background: '#c96883',
          index: 1,
          parent: 0,
          keymap: '',
        },
      ],
      { ...DEFAULT_BOOKMARK_CONFIG },
    )
    expect(mergedLegacy.list.find((b) => b.url === '#quest/assist')?.icon).toBe('flame')
    mgr.dispose()
  })
})
