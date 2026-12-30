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
import { FloatingBallManager } from '../../src/main/floatingBallManager'
import type { BookmarkOverlayPort, FloatingBallOverlayPort } from '../../src/main/gameSurfaceOverlay'
import {
  consumeSuppressedMouseUp,
  dispatchBeforeMouseKeymap,
  isRecentMouseAppCommand,
  mapBeforeMouseButton,
  mapKeyTextToMouseButtonKey,
  MOUSE_UP_SUPPRESS_TTL_MS,
  queryHardwareShiftPressed,
  type SuppressedMouseButtonKey,
} from '../../src/main/mouseKeymapHelper'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('mouseKeymapHelper', () => {
  it('maps before-mouse-event buttons, suppresses matching mouseUp within TTL, and checks recent app commands', () => {
    expect(mapBeforeMouseButton('middle')).toEqual({
      mouseButtonKey: 'middle',
      buttonCode: 1,
      baseKey: '鼠标中键',
    })
    expect(mapBeforeMouseButton('back')?.baseKey).toBe('鼠标侧键1')
    expect(mapBeforeMouseButton('forward')?.baseKey).toBe('鼠标侧键2')
    expect(mapBeforeMouseButton('left')).toBeNull()

    expect(mapKeyTextToMouseButtonKey('Shift+鼠标侧键1')).toBe('back')
    expect(mapKeyTextToMouseButtonKey('Alt+鼠标中键')).toBe('middle')
    expect(mapKeyTextToMouseButtonKey('A')).toBeNull()

    const suppressed = new Map<SuppressedMouseButtonKey, number>([['back', 1000]])
    expect(consumeSuppressedMouseUp(suppressed, 'back', 1000 + MOUSE_UP_SUPPRESS_TTL_MS)).toBe(true)
    expect(consumeSuppressedMouseUp(suppressed, 'back', 1000)).toBe(false)

    suppressed.set('forward', 1000)
    expect(
      consumeSuppressedMouseUp(suppressed, 'forward', 1000 + MOUSE_UP_SUPPRESS_TTL_MS + 1),
    ).toBe(false)

    expect(
      isRecentMouseAppCommand({ keyText: 'Shift+鼠标侧键1', at: 5000 }, '鼠标侧键1', 5200),
    ).toBe(true)
    expect(
      isRecentMouseAppCommand({ keyText: 'Shift+鼠标侧键1', at: 5000 }, '鼠标侧键1', 5300),
    ).toBe(false)
  })

  it('defers unmodified before-mouse-event when either bookmarks or floating balls owns a modified binding', () => {
    const bmDir = makeTempDir('mouse-helper-bm-')
    const fbDir = makeTempDir('mouse-helper-fb-')
    let currentUrl = 'https://game.granbluefantasy.jp/#mypage'
    const bmNav: string[] = []
    const fbNav: string[] = []

    const bmOverlay = {
      syncLayout: vi.fn(),
      pushState: vi.fn(),
      setInteractive: vi.fn(),
      hideImmediate: vi.fn(),
      ownsWebContents: vi.fn(() => false),
    } as unknown as BookmarkOverlayPort
    const fbOverlay = {
      syncLayout: vi.fn(),
      setInteractive: vi.fn(),
      showFeedback: vi.fn(),
      getCurrentSnapshot: vi.fn(() => null),
      hideImmediate: vi.fn(),
    } as unknown as FloatingBallOverlayPort

    const bookmarkManager = new BookmarkManager({ userDataDir: bmDir })
    bookmarkManager.registerRuntime('default', bmOverlay, {
      getMainWindow: () => null,
      getOverlayBounds: () => ({ x: 0, y: 0, width: 480, height: 800 }),
      shouldShowOverlay: () => true,
      getCurrentGameUrl: () => currentUrl,
      navigate: (url) => bmNav.push(url),
      goBack: vi.fn(),
      goForward: vi.fn(),
      reload: vi.fn(),
      openBookmarkManager: vi.fn(),
    })

    const floatingBallManager = new FloatingBallManager({ profileDataDir: fbDir })
    floatingBallManager.registerRuntime('default', fbOverlay, {
      getHostWindow: () => null,
      getOverlayBounds: () => ({ x: 0, y: 0, width: 480, height: 800 }),
      shouldShowOverlay: () => true,
      getCurrentGameUrl: () => currentUrl,
      navigate: (url) => fbNav.push(url),
      reload: vi.fn(),
    })

    // Case 1: bookmark owns unmodified 鼠标侧键1, floating ball owns Shift+鼠标侧键1
    bookmarkManager.setList([
      {
        id: 'bm-1',
        name: 'Raids',
        url: '#quest/assist',
        background: '#297fc8',
        index: 1,
        parent: 0,
        keymap: '鼠标侧键1',
      },
    ])
    const ballId = floatingBallManager.getState().balls[0].id
    currentUrl = 'https://game.granbluefantasy.jp/#coopraid'
    floatingBallManager.saveCurrentUrl(ballId, 'default')
    currentUrl = 'https://game.granbluefantasy.jp/#mypage'
    floatingBallManager.updateBall(ballId, { keymap: 'Shift+鼠标侧键1' })

    const backDownNoMods = {
      type: 'mouseDown' as const,
      button: 'back' as never,
      x: 10,
      y: 10,
    }
    expect(
      dispatchBeforeMouseKeymap({
        mouse: backDownNoMods,
        source: 'game',
        runtimeId: 'default',
        bookmarkManager,
        floatingBallManager,
      }),
    ).toBe(false)
    expect(bmNav).toHaveLength(0)
    expect(fbNav).toHaveLength(0)

    // Case 2: bookmark owns Shift+鼠标侧键1, floating ball owns unmodified 鼠标侧键1
    bookmarkManager.setList([
      {
        id: 'bm-1',
        name: 'Raids',
        url: '#quest/assist',
        background: '#297fc8',
        index: 1,
        parent: 0,
        keymap: 'Shift+鼠标侧键1',
      },
    ])
    floatingBallManager.updateBall(ballId, { keymap: '鼠标侧键1' })

    expect(
      dispatchBeforeMouseKeymap({
        mouse: backDownNoMods,
        source: 'game',
        runtimeId: 'default',
        bookmarkManager,
        floatingBallManager,
      }),
    ).toBe(false)
    expect(bmNav).toHaveLength(0)
    expect(fbNav).toHaveLength(0)

    // Case 3: no modified bindings anywhere -> floating ball handles unmodified click directly
    bookmarkManager.setList([])
    expect(
      dispatchBeforeMouseKeymap({
        mouse: backDownNoMods,
        source: 'game',
        runtimeId: 'default',
        bookmarkManager,
        floatingBallManager,
      }),
    ).toBe(true)
    expect(fbNav).toEqual(['https://game.granbluefantasy.jp/#coopraid'])

    bookmarkManager.dispose()
    floatingBallManager.dispose()
  })

  it('resolves hardware Shift state with explicit modifiers -> native query -> fallback priority', () => {
    expect(
      queryHardwareShiftPressed(['shift'], false, {
        platform: 'win32',
        queryWin: () => false,
      }),
    ).toBe(true)
    expect(
      queryHardwareShiftPressed(undefined, false, {
        platform: 'win32',
        queryWin: () => true,
      }),
    ).toBe(true)
    expect(
      queryHardwareShiftPressed(undefined, true, {
        platform: 'win32',
        queryWin: () => false,
      }),
    ).toBe(false)
    expect(
      queryHardwareShiftPressed(undefined, true, {
        platform: 'win32',
        queryWin: () => null,
      }),
    ).toBe(true)
    expect(
      queryHardwareShiftPressed(undefined, false, {
        platform: 'darwin',
        queryMac: () => true,
      }),
    ).toBe(true)
    expect(
      queryHardwareShiftPressed(undefined, true, {
        platform: 'linux',
      }),
    ).toBe(true)
  })

  it('forwards right-click options to floatingBallManager after bookmarkManager declines right-click', () => {
    const bookmarkHandle = vi.fn(() => false)
    const floatingBallHandle = vi.fn(() => true)
    const rightDown = { type: 'mouseDown' as const, button: 'right' as const, x: 12, y: 12 }

    expect(
      dispatchBeforeMouseKeymap({
        mouse: rightDown,
        source: 'game',
        runtimeId: 'default',
        deferRightClickToGesture: true,
        disableRightClick: false,
        bookmarkManager: {
          isHoverBindPending: () => false,
          shouldDeferBeforeMouseEvent: () => false,
          handleBeforeMouseEvent: bookmarkHandle,
        },
        floatingBallManager: {
          shouldDeferBeforeMouseEvent: () => false,
          handleBeforeMouseEvent: floatingBallHandle,
        },
      }),
    ).toBe(true)
    expect(bookmarkHandle).toHaveBeenCalledTimes(1)
    expect(floatingBallHandle).toHaveBeenCalledWith(rightDown, 'game', 'default', {
      deferRightClickToGesture: true,
      disableRightClick: false,
    })

    // External companion tabs pass disableRightClick: true
    floatingBallHandle.mockClear()
    dispatchBeforeMouseKeymap({
      mouse: rightDown,
      source: 'game',
      runtimeId: 'external-tab',
      disableRightClick: true,
      floatingBallManager: {
        shouldDeferBeforeMouseEvent: () => false,
        handleBeforeMouseEvent: floatingBallHandle,
      },
    })
    expect(floatingBallHandle).toHaveBeenCalledWith(rightDown, 'game', 'external-tab', {
      deferRightClickToGesture: undefined,
      disableRightClick: true,
    })

    // High-frequency mouseMove short-circuits before touching either manager
    bookmarkHandle.mockClear()
    floatingBallHandle.mockClear()
    expect(
      dispatchBeforeMouseKeymap({
        mouse: { type: 'mouseMove', button: 'right', x: 20, y: 20 },
        source: 'game',
        runtimeId: 'default',
        bookmarkManager: {
          isHoverBindPending: () => false,
          shouldDeferBeforeMouseEvent: () => false,
          handleBeforeMouseEvent: bookmarkHandle,
        },
        floatingBallManager: {
          shouldDeferBeforeMouseEvent: () => false,
          handleBeforeMouseEvent: floatingBallHandle,
        },
      }),
    ).toBe(false)
    expect(bookmarkHandle).not.toHaveBeenCalled()
    expect(floatingBallHandle).not.toHaveBeenCalled()
  })
})
