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

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-gm-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createTestManager(platform: NodeJS.Platform) {
  const goBack = vi.fn()
  const overlay = {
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
  return { manager, goBack, overlay }
}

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

  it('does not defer context menu on win32', () => {
    const { manager } = createTestManager('win32')
    const showMenu = vi.fn()

    cursorPoint = { x: 200, y: 200 }
    manager.handlePointerEvent('down', 'default')
    expect(manager.deferContextMenuIfTracking(showMenu, 'default')).toBe(false)
    expect(manager.shouldSuppressContextMenu('default')).toBe(false)
    expect(manager.isTracking('default')).toBe(false)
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
