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
