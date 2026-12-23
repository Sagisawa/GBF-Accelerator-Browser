import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MouseInputEvent } from 'electron'

let cursorPoint = { x: 200, y: 200 }

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ ...cursorPoint }),
  },
}))

import { BeforeMouseGestureTracker } from '@main/beforeMouseGestureTracker'
import { GestureManager, type GesturePointerPhase } from '@main/gestureManager'

const tempDirs: string[] = []
const createdManagers: GestureManager[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bmgt-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.useRealTimers()
  while (createdManagers.length > 0) {
    createdManagers.pop()!.dispose()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeMouse(
  type: MouseInputEvent['type'],
  button?: MouseInputEvent['button'],
): MouseInputEvent {
  return { type, button, x: 100, y: 100 }
}

describe('BeforeMouseGestureTracker', () => {
  it('ignores all mouse events while touch emulation is inactive', () => {
    const phases: GesturePointerPhase[] = []
    const tracker = new BeforeMouseGestureTracker({
      isActive: () => false,
      onPointerPhase: (phase) => phases.push(phase),
    })

    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))

    expect(phases).toEqual([])
    expect(tracker.isTracking()).toBe(false)
    tracker.dispose()
  })

  it('tracks right-button drag with move throttling and deferred up', () => {
    vi.useFakeTimers()
    let nowMs = 1000
    const phases: GesturePointerPhase[] = []
    const deferredQueue: Array<() => void> = []
    const tracker = new BeforeMouseGestureTracker({
      isActive: () => true,
      onPointerPhase: (phase) => phases.push(phase),
      now: () => nowMs,
      moveThrottleMs: 10,
      scheduleDeferred: (cb) => {
        deferredQueue.push(cb)
        return () => {
          const idx = deferredQueue.indexOf(cb)
          if (idx >= 0) deferredQueue.splice(idx, 1)
        }
      },
    })

    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    expect(tracker.isTracking()).toBe(true)
    expect(phases).toEqual(['down'])

    // Electron omits `modifiers` and reports `button: 'left'` on `mouseMove`.
    nowMs = 1004
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    expect(phases).toEqual(['down'])

    nowMs = 1010
    vi.advanceTimersByTime(6)
    expect(phases).toEqual(['down', 'move'])

    nowMs = 1025
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    expect(phases).toEqual(['down', 'move', 'move'])

    // `mouseUp` flushes the final move synchronously and defers `up`.
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    expect(tracker.isTracking()).toBe(false)
    expect(phases).toEqual(['down', 'move', 'move', 'move'])
    expect(deferredQueue).toHaveLength(1)

    deferredQueue.shift()!()
    expect(phases).toEqual(['down', 'move', 'move', 'move', 'up'])
    tracker.dispose()
  })

  it('cancels an active drag on non-right click, deactivation, or explicit cancel', () => {
    let active = true
    const phases: GesturePointerPhase[] = []
    const tracker = new BeforeMouseGestureTracker({
      isActive: () => active,
      onPointerPhase: (phase) => phases.push(phase),
    })

    // Non-right mouseDown cancels
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'left'))
    expect(tracker.isTracking()).toBe(false)
    expect(phases).toEqual(['down', 'cancel'])

    // Touch emulation turning off mid-drag cancels on next move
    phases.length = 0
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    active = false
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    expect(tracker.isTracking()).toBe(false)
    expect(phases).toEqual(['down', 'cancel'])

    // `reset()` drops state without re-emitting `cancel`
    active = true
    phases.length = 0
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    tracker.reset()
    expect(tracker.isTracking()).toBe(false)
    expect(phases).toEqual(['down'])

    tracker.dispose()
  })

  it('recovers from a lost mouseUp via orphan watchdog without aborting fast flicks', () => {
    vi.useFakeTimers()
    let rightPhysicallyPressed = true
    const phases: GesturePointerPhase[] = []
    const deferredQueue: Array<() => void> = []
    const tracker = new BeforeMouseGestureTracker({
      isActive: () => true,
      onPointerPhase: (phase) => phases.push(phase),
      isSecondaryButtonPressed: () => rightPhysicallyPressed,
      orphanCancelDelayMs: 50,
      scheduleDeferred: (cb) => {
        deferredQueue.push(cb)
        return () => {
          const idx = deferredQueue.indexOf(cb)
          if (idx >= 0) deferredQueue.splice(idx, 1)
        }
      },
    })

    // Fast flick: live hardware state turns false right before queued WM_RBUTTONUP arrives.
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    rightPhysicallyPressed = false
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    expect(tracker.isTracking()).toBe(true)
    // No phantom move emitted while hardware state is already up; queued mouseUp still wins.
    expect(phases).toEqual(['down'])

    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    expect(tracker.isTracking()).toBe(false)
    deferredQueue.shift()!()
    expect(phases).toEqual(['down', 'move', 'up'])

    // Genuinely lost mouseUp: watchdog cancels cleanly after 50ms with zero phantom moves.
    phases.length = 0
    rightPhysicallyPressed = true
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    rightPhysicallyPressed = false
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    vi.advanceTimersByTime(49)
    expect(tracker.isTracking()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(tracker.isTracking()).toBe(false)
    expect(phases).toEqual(['down', 'cancel'])

    tracker.dispose()
  })

  it('integrates with GestureManager on Windows across all touch-emulation context-menu timings', () => {
    const goBack = vi.fn()
    const navigate = vi.fn()
    const overlay = {
      prewarm: vi.fn(),
      showFrame: vi.fn(),
      fadeOut: vi.fn(),
      hideImmediate: vi.fn(),
    }
    const manager = new GestureManager({
      userDataDir: makeTempDir(),
      platform: 'win32',
      overlay: overlay as never,
      handlers: {
        getOverlayBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        goBack,
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate,
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
      },
    })
    createdManagers.push(manager)

    let nowMs = 1000
    const deferredQueue: Array<() => void> = []
    const tracker = new BeforeMouseGestureTracker({
      isActive: () => true,
      onPointerPhase: (phase) => manager.handlePointerEvent(phase, 'default', 'mouse'),
      now: () => nowMs,
      scheduleDeferred: (cb) => {
        deferredQueue.push(cb)
        return () => {
          const idx = deferredQueue.indexOf(cb)
          if (idx >= 0) deferredQueue.splice(idx, 1)
        }
      },
    })

    const fireContextMenu = (showMenu: () => void) => {
      if (manager.deferContextMenuIfTracking(showMenu, 'default', { deferOnMouseDown: true })) {
        return
      }
      if (manager.shouldSuppressContextMenu('default')) return
      showMenu()
    }

    // 1) Plain right-click (no drag): context-menu arrives on mouseDown, opens on deferred mouseUp.
    const menu1 = vi.fn()
    cursorPoint = { x: 200, y: 200 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    fireContextMenu(menu1)
    expect(menu1).not.toHaveBeenCalled()
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    expect(menu1).not.toHaveBeenCalled()
    deferredQueue.shift()!()
    expect(menu1).toHaveBeenCalledTimes(1)
    expect(goBack).not.toHaveBeenCalled()

    // 2) Slow right-drag ('L' -> goBack): context-menu deferred on down, discarded on drag.
    const menu2 = vi.fn()
    cursorPoint = { x: 300, y: 200 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    fireContextMenu(menu2)
    expect(menu2).not.toHaveBeenCalled()
    nowMs += 20
    cursorPoint = { x: 240, y: 200 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    expect(overlay.showFrame).toHaveBeenCalled()
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    deferredQueue.shift()!()
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(menu2).not.toHaveBeenCalled()

    // 3) Mid-drag context-menu arriving AFTER first segment ('U' -> 'R' = navHome) must not cut drag.
    const menu3 = vi.fn()
    cursorPoint = { x: 200, y: 300 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    nowMs += 20
    cursorPoint = { x: 200, y: 240 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    // Context-menu IPC arrives mid-drag while button is still held!
    fireContextMenu(menu3)
    expect(menu3).not.toHaveBeenCalled()
    expect(manager.isTracking('default')).toBe(true)
    // Complete second segment rightwards ('UR' -> navHome by default)
    nowMs += 20
    cursorPoint = { x: 270, y: 240 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    deferredQueue.shift()!()
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('https://game.granbluefantasy.jp/#mypage')
    expect(menu3).not.toHaveBeenCalled()

    // 4) Fast right-drag: down -> move -> up finishes BEFORE context-menu IPC lands.
    const menu4 = vi.fn()
    cursorPoint = { x: 300, y: 200 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    nowMs += 20
    cursorPoint = { x: 230, y: 200 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseMove', 'left'))
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    deferredQueue.shift()!()
    expect(goBack).toHaveBeenCalledTimes(2)
    fireContextMenu(menu4)
    expect(menu4).not.toHaveBeenCalled()

    // 5) Fast right-click (no drag): up finishes BEFORE context-menu IPC lands -> menu opens.
    const menu5 = vi.fn()
    cursorPoint = { x: 200, y: 200 }
    tracker.handleBeforeMouseEvent(makeMouse('mouseDown', 'right'))
    tracker.handleBeforeMouseEvent(makeMouse('mouseUp', 'right'))
    deferredQueue.shift()!()
    fireContextMenu(menu5)
    expect(menu5).toHaveBeenCalledTimes(1)

    tracker.dispose()
  })
})
