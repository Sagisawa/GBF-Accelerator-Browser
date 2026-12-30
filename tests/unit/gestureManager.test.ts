import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

let cursorPoint = { x: 200, y: 200 }

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ ...cursorPoint }),
  },
}))

import { BeforeMouseGestureTracker } from '@main/beforeMouseGestureTracker'
import { FloatingBallManager } from '@main/floatingBallManager'
import { GestureManager } from '@main/gestureManager'

const tempDirs: string[] = []
const createdManagers: GestureManager[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-gm-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (createdManagers.length > 0) {
    createdManagers.pop()!.dispose()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createTestManager(platform: NodeJS.Platform) {
  const goBack = vi.fn()
  const overlay = {
    prewarm: vi.fn(),
    showFrame: vi.fn(),
    fadeOut: vi.fn(),
    hideImmediate: vi.fn(),
  }
  const manager = new GestureManager({
    userDataDir: makeTempDir(),
    platform,
    overlay: overlay as never,
    handlers: {
      getOverlayBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      goBack,
      goForward: vi.fn(),
      reload: vi.fn(),
      navigate: vi.fn(),
      toggleMute: vi.fn(),
      toggleRightCollapse: vi.fn(),
      toggleMobageBar: vi.fn(),
      toggleGbfSubmenu: vi.fn(),
      openTarouWindowPanel: vi.fn(),
    },
  })
  createdManagers.push(manager)
  return { manager, goBack, overlay }
}

describe('GestureManager modifier glide source', () => {
  it('runs the same bindings for a modifier glide without touching context-menu state', () => {
    const { manager, goBack, overlay } = createTestManager('darwin')
    const showMenu = vi.fn()

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'modifier')
    expect(manager.isTracking('default')).toBe(true)

    // A glide is never a right-button drag: the native menu must not be deferred.
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(false)

    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default', 'modifier')
    expect(overlay.showFrame).toHaveBeenCalled()

    manager.handlePointerEvent('up', 'default', 'modifier')
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(showMenu).not.toHaveBeenCalled()
    // A completed glide must not suppress the next native context menu.
    expect(manager.shouldSuppressContextMenu('default')).toBe(false)
  })

  it('ignores a glide that never crosses the activation distance', () => {
    const { manager, goBack, overlay } = createTestManager('darwin')
    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default', 'modifier')
    cursorPoint = { x: 204, y: 203 }
    manager.handlePointerEvent('move', 'default', 'modifier')
    manager.handlePointerEvent('up', 'default', 'modifier')

    expect(goBack).not.toHaveBeenCalled()
    expect(overlay.showFrame).not.toHaveBeenCalled()
    expect(overlay.hideImmediate).toHaveBeenCalled()
    expect(manager.isTracking('default')).toBe(false)
  })

  it('prewarms the overlay on pointer down only while trail or hint rendering is on', () => {
    const { manager, overlay } = createTestManager('darwin')

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(overlay.prewarm).toHaveBeenCalledTimes(1)
    manager.handlePointerEvent('up', 'default', 'mouse')

    manager.updateConfig({ showTrail: false, showHint: false })
    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(overlay.prewarm).toHaveBeenCalledTimes(1)
    manager.handlePointerEvent('up', 'default', 'mouse')

    // A disabled gesture never warms a window at all.
    manager.updateConfig({ enabled: false })
    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(overlay.prewarm).toHaveBeenCalledTimes(1)
    manager.dispose()
  })

  it('prewarms registered overlays after the idle delay only while gestures and visuals are on', () => {
    vi.useFakeTimers()
    const overlay = {
      prewarm: vi.fn(),
      showFrame: vi.fn(),
      fadeOut: vi.fn(),
      hideImmediate: vi.fn(),
    }
    const manager = new GestureManager({
      userDataDir: makeTempDir(),
      platform: 'darwin',
      prewarmDelayMs: 500,
      overlay: overlay as never,
      handlers: {
        getOverlayBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate: vi.fn(),
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
      },
    })

    try {
      // Does not block synchronous startup registration.
      expect(overlay.prewarm).not.toHaveBeenCalled()
      vi.advanceTimersByTime(499)
      expect(overlay.prewarm).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(overlay.prewarm).toHaveBeenCalledTimes(1)

      // Disabling visuals keeps newly registered runtimes dormant.
      manager.updateConfig({ showTrail: false, showHint: false })
      const secondOverlay = {
        prewarm: vi.fn(),
        showFrame: vi.fn(),
        fadeOut: vi.fn(),
        hideImmediate: vi.fn(),
      }
      manager.registerRuntime('companion', secondOverlay as never, {
        getOverlayBounds: () => ({ x: 0, y: 0, width: 400, height: 600 }),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate: vi.fn(),
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
      })
      vi.advanceTimersByTime(1000)
      expect(secondOverlay.prewarm).not.toHaveBeenCalled()

      // Re-enabling trail schedules idle prewarm; unregistering cancels it before firing.
      manager.updateConfig({ showTrail: true })
      manager.unregisterRuntime('companion')
      vi.advanceTimersByTime(1000)
      expect(secondOverlay.prewarm).not.toHaveBeenCalled()
    } finally {
      manager.dispose()
      vi.useRealTimers()
    }
  })

  it('lets a modifier glide take over an in-flight right-button drag', () => {
    const { manager, goBack } = createTestManager('darwin')
    const showMenu = vi.fn()

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)

    // Modifier glide starts while the right-button drag is still pending.
    manager.handlePointerEvent('down', 'default', 'modifier')
    manager.handlePointerEvent('up', 'default', 'modifier')

    expect(goBack).not.toHaveBeenCalled()
    expect(showMenu).not.toHaveBeenCalled()
    expect(manager.isTracking('default')).toBe(false)
  })

  it('does not let a modifier cancel abort an unrelated right-button drag', () => {
    const { manager, goBack } = createTestManager('darwin')
    const showMenu = vi.fn()

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    manager.handlePointerEvent('cancel', 'default', 'modifier')

    expect(manager.isTracking('default')).toBe(true)
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default', 'mouse')
    manager.handlePointerEvent('up', 'default', 'mouse')

    expect(goBack).toHaveBeenCalledTimes(1)
    expect(showMenu).not.toHaveBeenCalled()
  })

  it('records the pointer source in finish diagnostics', () => {
    const events: Array<{ event: string; data?: Record<string, unknown> }> = []
    const sink = Object.assign(
      (entry: { event: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )
    const manager = new GestureManager({
      userDataDir: makeTempDir(),
      platform: 'darwin',
      diagnosticsSink: sink,
      overlay: {
        prewarm: vi.fn(),
        showFrame: vi.fn(),
        fadeOut: vi.fn(),
        hideImmediate: vi.fn(),
      } as never,
      handlers: {
        getOverlayBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate: vi.fn(),
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
      },
    })
    createdManagers.push(manager)

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'modifier')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default', 'modifier')
    manager.handlePointerEvent('up', 'default', 'modifier')

    expect(events).toHaveLength(1)
    expect(events[0].data).toMatchObject({ pattern: 'L', action: 'goBack', source: 'modifier' })

    // Default source stays `mouse` for the in-page drag path.
    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default')
    manager.handlePointerEvent('up', 'default')
    expect(events).toHaveLength(2)
    expect(events[1].data).toMatchObject({ source: 'mouse' })
  })
})

describe('GestureManager macOS context-menu deferral', () => {
  it('defers context menu on mousedown and runs it on mouseup when no drag occurred', () => {
    const { manager, goBack } = createTestManager('darwin')
    const showMenu = vi.fn()

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default')
    expect(manager.isTracking('default')).toBe(true)

    // macOS fires context-menu on mousedown
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)
    expect(showMenu).not.toHaveBeenCalled()
    expect(manager.isTracking('default')).toBe(true)

    // Release without dragging -> deferred menu opens
    cursorPoint = { x: 201, y: 201 }
    manager.handlePointerEvent('up', 'default')
    expect(showMenu).toHaveBeenCalledTimes(1)
    expect(goBack).not.toHaveBeenCalled()
  })

  it('executes gesture and discards deferred context menu when user drags on macOS', () => {
    const { manager, goBack } = createTestManager('darwin')
    const showMenu = vi.fn()

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default')
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)

    // Drag left >= 10px -> activates 'L' (goBack) and discards deferred menu
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default')
    manager.handlePointerEvent('up', 'default')

    expect(goBack).toHaveBeenCalledTimes(1)
    expect(showMenu).not.toHaveBeenCalled()
  })

  it('does not defer context menu on win32 unless deferOnMouseDown is requested', () => {
    const { manager, goBack } = createTestManager('win32')
    const showMenu = vi.fn()

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default')
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(false)
    expect(manager.shouldSuppressContextMenu('default')).toBe(false)
    expect(manager.isTracking('default')).toBe(false)

    // Touch emulation on win32 emits context-menu on mouseDown: deferOnMouseDown enables deferral.
    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default')
    expect(
      manager.deferContextMenuIfTracking(showMenu, 'default', { deferOnMouseDown: true }),
    ).toBe(true)
    expect(showMenu).not.toHaveBeenCalled()

    cursorPoint = { x: 301, y: 200 }
    manager.handlePointerEvent('up', 'default')
    expect(showMenu).toHaveBeenCalledTimes(1)
    expect(goBack).not.toHaveBeenCalled()

    // If a drag already crossed the activation threshold before context-menu arrived,
    // deferContextMenuIfTracking suppresses the menu without prematurely ending the drag.
    showMenu.mockClear()
    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default')
    expect(
      manager.deferContextMenuIfTracking(showMenu, 'default', { deferOnMouseDown: true }),
    ).toBe(true)
    expect(manager.isTracking('default')).toBe(true)
    expect(goBack).not.toHaveBeenCalled()

    manager.handlePointerEvent('up', 'default')
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(showMenu).not.toHaveBeenCalled()
  })

  it('logs state-transition diagnostics when enabled without flooding move events', () => {
    const events: Array<{ event: string; data?: Record<string, unknown> }> = []
    let enabled = true
    const sink = Object.assign(
      (entry: { event: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => enabled },
    )
    const goBack = vi.fn()
    const overlay = {
      prewarm: vi.fn(),
      showFrame: vi.fn(),
      fadeOut: vi.fn(),
      hideImmediate: vi.fn(),
      isReady: () => true,
      isVisible: () => true,
    }
    const manager = new GestureManager({
      userDataDir: makeTempDir(),
      platform: 'win32',
      diagnosticsSink: sink,
      overlay: overlay as never,
      handlers: {
        getOverlayBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        goBack,
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate: vi.fn(),
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
      },
    })
    createdManagers.push(manager)

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default')
    cursorPoint = { x: 210, y: 200 }
    manager.handlePointerEvent('move', 'default')
    expect(events).toHaveLength(0)

    manager.handlePointerEvent('up', 'default')
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(events).toHaveLength(1)
    expect(events[0].event).toBe('gesture-finish')
    expect(events[0].data).toMatchObject({
      pattern: 'L',
      action: 'goBack',
      overlayReady: true,
      overlayVisible: true,
    })

    enabled = false
    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default')
    manager.handlePointerEvent('up', 'default')
    expect(events).toHaveLength(1)
  })
})

describe('GestureManager right-click tap coexistence', () => {
  function createTapTestManager(
    platform: NodeJS.Platform,
    options: {
      rightClickTap?: {
        getState: () => 'inactive' | 'active' | 'bypass'
        onTap: () => boolean
      }
      hasActiveRightClickTap?: () => boolean
      onRightClickTap?: () => boolean
      shouldBypassRightClickGesture?: () => boolean
    },
  ) {
    const goBack = vi.fn()
    const overlay = {
      prewarm: vi.fn(),
      showFrame: vi.fn(),
      fadeOut: vi.fn(),
      hideImmediate: vi.fn(),
    }
    const rightClickTap =
      options.rightClickTap ??
      (options.onRightClickTap
        ? {
            getState: () => {
              if (options.hasActiveRightClickTap && !options.hasActiveRightClickTap()) {
                return 'inactive' as const
              }
              return options.shouldBypassRightClickGesture?.() ? ('bypass' as const) : ('active' as const)
            },
            onTap: options.onRightClickTap,
          }
        : undefined)
    const manager = new GestureManager({
      userDataDir: makeTempDir(),
      platform,
      overlay: overlay as never,
      handlers: {
        getOverlayBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        goBack,
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate: vi.fn(),
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
        rightClickTap,
      },
    })
    createdManagers.push(manager)
    return { manager, goBack, overlay }
  }

  it('triggers onRightClickTap on stationary release, drops deferred menu, and suppresses context-menu', () => {
    const onRightClickTap = vi.fn(() => true)
    const { manager, goBack } = createTapTestManager('darwin', { onRightClickTap })
    const showMenu = vi.fn()

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)

    cursorPoint = { x: 203, y: 202 }
    manager.handlePointerEvent('up', 'default', 'mouse')

    expect(onRightClickTap).toHaveBeenCalledTimes(1)
    expect(goBack).not.toHaveBeenCalled()
    expect(showMenu).not.toHaveBeenCalled()
    expect(manager.shouldSuppressContextMenu('default')).toBe(true)
    expect(manager.shouldSuppressContextMenu('default')).toBe(false)
  })

  it('runs the mouse gesture without calling onRightClickTap when dragged past threshold', () => {
    const onRightClickTap = vi.fn(() => true)
    const { manager, goBack } = createTapTestManager('win32', { onRightClickTap })

    cursorPoint = { x: 300, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default', 'mouse')
    manager.handlePointerEvent('up', 'default', 'mouse')

    expect(goBack).toHaveBeenCalledTimes(1)
    expect(onRightClickTap).not.toHaveBeenCalled()
    expect(manager.shouldSuppressContextMenu('default')).toBe(true)
  })

  it('handles Windows context-menu arriving before mouseUp IPC without double-firing', () => {
    const onRightClickTap = vi.fn(() => true)
    const { manager } = createTapTestManager('win32', { onRightClickTap })

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')

    // context-menu arrives before the renderer sends `up`
    cursorPoint = { x: 202, y: 201 }
    expect(manager.shouldSuppressContextMenu('default')).toBe(true)
    expect(onRightClickTap).toHaveBeenCalledTimes(1)
    expect(manager.isTracking('default')).toBe(false)

    // Late `up` IPC is an idempotent no-op
    manager.handlePointerEvent('up', 'default', 'mouse')
    expect(onRightClickTap).toHaveBeenCalledTimes(1)
  })

  it('bypasses tracking when shouldBypassRightClickGesture returns true so native menu opens', () => {
    const onRightClickTap = vi.fn(() => true)
    const { manager } = createTapTestManager('darwin', {
      onRightClickTap,
      shouldBypassRightClickGesture: () => true,
    })
    const showMenu = vi.fn()

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(manager.isTracking('default')).toBe(false)
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(false)
    expect(manager.shouldSuppressContextMenu('default')).toBe(false)

    manager.handlePointerEvent('up', 'default', 'mouse')
    expect(onRightClickTap).not.toHaveBeenCalled()
  })

  it('never invokes onRightClickTap for a macOS modifier glide that ends below threshold', () => {
    const onRightClickTap = vi.fn(() => true)
    const { manager } = createTapTestManager('darwin', { onRightClickTap })

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default', 'modifier')
    cursorPoint = { x: 203, y: 202 }
    manager.handlePointerEvent('up', 'default', 'modifier')

    expect(onRightClickTap).not.toHaveBeenCalled()
    expect(manager.shouldSuppressContextMenu('default')).toBe(false)
  })

  it('closes the Windows race where context-menu arrives before renderer down/up IPC', () => {
    const onRightClickTap = vi.fn(() => true)
    const { manager } = createTapTestManager('win32', { onRightClickTap })

    cursorPoint = { x: 200, y: 200 }
    manager.noteNativeRightButtonEvent('down', 'default')
    cursorPoint = { x: 202, y: 201 }
    manager.noteNativeRightButtonEvent('up', 'default')

    // context-menu arrives before renderer sends 'down' or 'up' IPC
    expect(manager.shouldSuppressContextMenu('default')).toBe(true)
    expect(onRightClickTap).toHaveBeenCalledTimes(1)

    // Late FIFO 'down' + 'up' IPC for the same settled click must be ignored (no double-fire)
    manager.handlePointerEvent('down', 'default', 'mouse')
    manager.handlePointerEvent('up', 'default', 'mouse')
    expect(onRightClickTap).toHaveBeenCalledTimes(1)
  })

  it('closes the macOS race where context-menu arrives before renderer down IPC and flushes orphaned menus', () => {
    vi.useFakeTimers()
    try {
      const onRightClickTap = vi.fn(() => true)
      const { manager } = createTapTestManager('darwin', { onRightClickTap })
      const showMenu = vi.fn()

      // Case 1: context-menu lands before 'down' IPC, then 'down' + 'up' arrive normally
      cursorPoint = { x: 200, y: 200 }
      manager.noteNativeRightButtonEvent('down', 'default')
      expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)
      expect(showMenu).not.toHaveBeenCalled()

      manager.handlePointerEvent('down', 'default', 'mouse')
      cursorPoint = { x: 202, y: 201 }
      manager.noteNativeRightButtonEvent('up', 'default')
      manager.handlePointerEvent('up', 'default', 'mouse')

      expect(onRightClickTap).toHaveBeenCalledTimes(1)
      expect(showMenu).not.toHaveBeenCalled()

      // Case 2: context-menu lands on mouseDown, unconsumed tap, and renderer 'down' IPC never arrives
      onRightClickTap.mockReturnValue(false)
      cursorPoint = { x: 300, y: 300 }
      manager.noteNativeRightButtonEvent('down', 'default')
      expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)
      cursorPoint = { x: 301, y: 300 }
      manager.noteNativeRightButtonEvent('up', 'default')

      vi.advanceTimersByTime(30)
      expect(showMenu).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('integrates 3-stage context-menu dispatch with FloatingBallManager and BeforeMouseGestureTracker', () => {
    const fbDir = makeTempDir()
    let shiftDown = false
    const navigated: string[] = []
    const fb = new FloatingBallManager({
      profileDataDir: fbDir,
      isShiftPressed: (_mods, fallback) => shiftDown || Boolean(fallback),
    })
    fb.registerRuntime(
      'default',
      {
        syncLayout: vi.fn(),
        setInteractive: vi.fn(),
        setInteractionActive: vi.fn(),
        showFeedback: vi.fn(),
        getCurrentSnapshot: vi.fn(() => null),
        hideImmediate: vi.fn(),
      } as never,
      {
        getHostWindow: () => null,
        getOverlayBounds: () => ({ x: 0, y: 0, width: 480, height: 800 }),
        shouldShowOverlay: () => true,
        getCurrentGameUrl: () => 'https://game.granbluefantasy.jp/#mypage',
        navigate: (url) => navigated.push(url),
        reload: vi.fn(),
      },
    )
    const ballId = fb.getState().balls[0].id
    fb.saveCurrentUrl(ballId, 'default')
    fb.updateBall(ballId, { keymap: '鼠标右键' })
    // Change target so navigation fires distinctly
    fb.replaceState({
      ...fb.getState(),
      balls: fb.getState().balls.map((b) =>
        b.id === ballId ? { ...b, savedUrl: 'https://game.granbluefantasy.jp/#quest/assist' } : b,
      ),
    })

    const { manager } = createTapTestManager('win32', {
      rightClickTap: {
        getState: () => fb.getRightClickGestureState('default'),
        onTap: () => fb.tryHandleRightClickTap('default'),
      },
    })

    let deferredUp: (() => void) | null = null
    const flushDeferredUp = (): void => {
      const cb = deferredUp
      deferredUp = null
      cb?.()
    }
    const tracker = new BeforeMouseGestureTracker({
      isActive: () => manager.isEnabled(),
      onPointerPhase: (phase) => manager.handlePointerEvent(phase, 'default', 'mouse'),
      scheduleDeferred: (cb) => {
        deferredUp = cb
        return () => {
          deferredUp = null
        }
      },
    })

    const runContextMenuChain = (deferOnMouseDown: boolean) => {
      const showMenu = vi.fn()
      if (manager.deferContextMenuIfTracking(showMenu, 'default', { deferOnMouseDown })) {
        return showMenu
      }
      if (
        manager.shouldSuppressContextMenu('default') ||
        fb.shouldSuppressContextMenu('default')
      ) {
        return showMenu
      }
      showMenu()
      return showMenu
    }

    // 1. GREE touch emulation + Shift+Right-Click bypasses tracker/gesture and opens menu immediately
    shiftDown = true
    cursorPoint = { x: 200, y: 200 }
    manager.noteNativeRightButtonEvent('down', 'default')
    tracker.handleBeforeMouseEvent({ type: 'mouseDown', button: 'right', x: 200, y: 200 })
    const shiftMenu = runContextMenuChain(true)
    expect(shiftMenu).toHaveBeenCalledTimes(1)
    manager.noteNativeRightButtonEvent('up', 'default')
    tracker.handleBeforeMouseEvent({ type: 'mouseUp', button: 'right', x: 200, y: 200 })
    flushDeferredUp()
    expect(navigated).toHaveLength(0)

    // 2. GREE touch emulation + bare right-click tap defers menu, then drops it and jumps on release
    shiftDown = false
    manager.noteNativeRightButtonEvent('down', 'default')
    tracker.handleBeforeMouseEvent({ type: 'mouseDown', button: 'right', x: 200, y: 200 })
    const tapMenu = runContextMenuChain(true)
    expect(tapMenu).not.toHaveBeenCalled()
    cursorPoint = { x: 202, y: 201 }
    manager.noteNativeRightButtonEvent('up', 'default')
    tracker.handleBeforeMouseEvent({ type: 'mouseUp', button: 'right', x: 202, y: 201 })
    flushDeferredUp()
    expect(tapMenu).not.toHaveBeenCalled()
    expect(navigated).toEqual(['https://game.granbluefantasy.jp/#quest/assist'])

    // 3. Gestures disabled -> FloatingBallManager handles before-mouse-event and suppresses context-menu
    manager.updateConfig({ enabled: false })
    expect(
      fb.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'right', x: 200, y: 200 },
        'game',
        'default',
        { deferRightClickToGesture: false },
      ),
    ).toBe(true)
    const directMenu = runContextMenuChain(false)
    expect(directMenu).not.toHaveBeenCalled()
    expect(navigated).toHaveLength(2)

    tracker.dispose()
    fb.dispose()
  })

  it('handles fast right-button drags under delayed renderer IPC fail-safely without false taps or chord mis-execution (R1)', () => {
    // A1: physical down(200,300) -> multi-stroke UL ending at (100,200) -> context-menu lands before IPC.
    // Must fail-safe: suppress menu, never fire floating-ball tap, and never guess a wrong `L` (goBack) chord.
    const tapA1 = vi.fn(() => true)
    const { manager: mgrA1, goBack: goBackA1 } = createTapTestManager('win32', {
      onRightClickTap: tapA1,
    })
    cursorPoint = { x: 200, y: 300 }
    mgrA1.noteNativeRightButtonEvent('down', 'default')
    cursorPoint = { x: 100, y: 200 }
    mgrA1.noteNativeRightButtonEvent('up', 'default')

    expect(mgrA1.shouldSuppressContextMenu('default')).toBe(true)
    mgrA1.handlePointerEvent('down', 'default', 'mouse')
    mgrA1.handlePointerEvent('move', 'default', 'mouse')
    mgrA1.handlePointerEvent('up', 'default', 'mouse')
    expect(tapA1).not.toHaveBeenCalled()
    expect(goBackA1).not.toHaveBeenCalled()

    // A2: physical down(200,300) -> up(100,200) -> late down/move/up IPC lands before context-menu.
    // Must fail-safe identically: suppress menu, zero false tap, zero guessed chord action.
    const tapA2 = vi.fn(() => true)
    const { manager: mgrA2, goBack: goBackA2 } = createTapTestManager('win32', {
      onRightClickTap: tapA2,
    })
    cursorPoint = { x: 200, y: 300 }
    mgrA2.noteNativeRightButtonEvent('down', 'default')
    cursorPoint = { x: 100, y: 200 }
    mgrA2.noteNativeRightButtonEvent('up', 'default')

    mgrA2.handlePointerEvent('down', 'default', 'mouse')
    mgrA2.handlePointerEvent('move', 'default', 'mouse')
    mgrA2.handlePointerEvent('up', 'default', 'mouse')
    expect(mgrA2.shouldSuppressContextMenu('default')).toBe(true)
    expect(tapA2).not.toHaveBeenCalled()
    expect(goBackA2).not.toHaveBeenCalled()

    // A3: down IPC arrives while button is still held after cursor already moved 55px from down point ->
    // recognizer uses recorded nativeRightDownPoint / nativeRightUpPoint and runs the real gesture.
    const tapA3 = vi.fn(() => true)
    const { manager: mgrA3, goBack: goBackA3 } = createTapTestManager('win32', {
      onRightClickTap: tapA3,
    })
    cursorPoint = { x: 200, y: 200 }
    mgrA3.noteNativeRightButtonEvent('down', 'default')
    cursorPoint = { x: 145, y: 200 }
    mgrA3.handlePointerEvent('down', 'default', 'mouse')
    cursorPoint = { x: 140, y: 200 }
    mgrA3.noteNativeRightButtonEvent('up', 'default')
    mgrA3.handlePointerEvent('up', 'default', 'mouse')
    expect(mgrA3.shouldSuppressContextMenu('default')).toBe(true)
    expect(tapA3).not.toHaveBeenCalled()
    expect(goBackA3).toHaveBeenCalledTimes(1)
  })

  it('flushes deferred macOS context menu instead of swallowing it when Shift is pressed in the IPC gap (R2)', () => {
    let shiftPressed = false
    const onRightClickTap = vi.fn(() => true)
    const { manager } = createTapTestManager('darwin', {
      onRightClickTap,
      shouldBypassRightClickGesture: () => shiftPressed,
    })
    const showMenu = vi.fn()

    // Bare right-click down -> macOS defers context-menu before renderer 'down' IPC arrives
    cursorPoint = { x: 200, y: 200 }
    manager.noteNativeRightButtonEvent('down', 'default')
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(true)
    expect(showMenu).not.toHaveBeenCalled()

    // User presses Shift in the IPC gap before 'down' IPC lands
    shiftPressed = true
    manager.handlePointerEvent('down', 'default', 'mouse')
    expect(showMenu).toHaveBeenCalledTimes(1)
    expect(manager.isTracking('default')).toBe(false)

    // Subsequent release does not trigger floating ball or duplicate the menu
    manager.noteNativeRightButtonEvent('up', 'default')
    manager.handlePointerEvent('up', 'default', 'mouse')
    expect(onRightClickTap).not.toHaveBeenCalled()
    expect(showMenu).toHaveBeenCalledTimes(1)
  })

  it('stays completely inert when no right-click tap binding is active and keeps normal gestures working after unbinding', () => {
    let hasRightClickBinding = false
    const getState = vi.fn(() => (hasRightClickBinding ? ('active' as const) : ('inactive' as const)))
    const onRightClickTap = vi.fn(() => hasRightClickBinding)
    const { manager, goBack } = createTapTestManager('darwin', {
      rightClickTap: {
        getState,
        onTap: onRightClickTap,
      },
    })
    const showMenu = vi.fn()

    // 1. Unbound: noteNativeRightButtonEvent does not arm macOS deferral without renderer 'down' IPC
    cursorPoint = { x: 200, y: 200 }
    manager.noteNativeRightButtonEvent('down', 'default')
    expect(getState).toHaveBeenCalledTimes(1)
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(false)
    manager.noteNativeRightButtonEvent('up', 'default')
    expect(onRightClickTap).not.toHaveBeenCalled()

    // 2. Bind -> perform a right-click tap (single getState pass on down) -> unbind
    hasRightClickBinding = true
    getState.mockClear()
    cursorPoint = { x: 200, y: 200 }
    manager.noteNativeRightButtonEvent('down', 'default')
    expect(getState).toHaveBeenCalledTimes(1)
    manager.handlePointerEvent('down', 'default', 'mouse')
    cursorPoint = { x: 201, y: 200 }
    manager.noteNativeRightButtonEvent('up', 'default')
    manager.handlePointerEvent('up', 'default', 'mouse')
    expect(onRightClickTap).toHaveBeenCalledTimes(1)

    // 3. Unbind -> normal right-button mouse gesture still works identically (deactivate cleared stale seq)
    hasRightClickBinding = false
    cursorPoint = { x: 300, y: 200 }
    manager.noteNativeRightButtonEvent('down', 'default')
    manager.handlePointerEvent('down', 'default', 'mouse')
    cursorPoint = { x: 240, y: 200 }
    manager.handlePointerEvent('move', 'default', 'mouse')
    manager.noteNativeRightButtonEvent('up', 'default')
    manager.handlePointerEvent('up', 'default', 'mouse')
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(onRightClickTap).toHaveBeenCalledTimes(1)
  })
})
