import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'
import {
  IMMERSIVE_HOVER_POLL_MS,
  IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  ImmersiveHoverController,
  type ImmersiveHoverControllerHost,
} from '../../src/main/window/immersiveHoverController'

function createHarness(options: {
  platform: NodeJS.Platform
  bounds?: { x: number; y: number; width: number; height: number }
  initialTriggerMode?: 'handle' | 'hover' | 'shortcut'
  initialHoverDelayMs?: number
  initialHoverArea?: 'center' | 'full'
  macMonitorActive?: boolean
  winCursorSupported?: boolean
}) {
  const state = {
    immersiveMode: true,
    toolbarRevealed: false,
    closingOrDisposed: false,
    onboardingActive: false,
    toolbarMenuOpen: false,
    addressBarFocused: false,
    draggingOrResizing: false,
    handleDragging: false,
    revealedHeight: 34,
    visible: true,
    minimized: false,
    focused: true,
    destroyed: false,
    bounds: options.bounds ?? { x: 100, y: 100, width: 1000, height: 800 },
    cursor: { x: 600, y: 500 },
    macMonitorActive: options.macMonitorActive ?? true,
    winCursorSupported: options.winCursorSupported ?? true,
  }

  const winListeners = new Set<() => void>()
  const macListeners = new Set<() => void>()

  const mockWindow = {
    isDestroyed: () => state.destroyed,
    isMinimized: () => state.minimized,
    isVisible: () => state.visible,
    isFocused: () => state.focused,
    getContentBounds: () => ({ ...state.bounds }),
  } as unknown as BaseWindow

  const setToolbarRevealed = vi.fn((revealed: boolean) => {
    state.toolbarRevealed = revealed
    ctrl.syncWatch()
  })

  const host: ImmersiveHoverControllerHost = {
    getWindow: () => mockWindow,
    isImmersiveMode: () => state.immersiveMode,
    isToolbarRevealed: () => state.toolbarRevealed,
    isClosingOrDisposed: () => state.closingOrDisposed,
    isOnboardingActive: () => state.onboardingActive,
    isToolbarMenuOpen: () => state.toolbarMenuOpen,
    isAddressBarFocused: () => state.addressBarFocused,
    isDraggingOrResizing: () => state.draggingOrResizing,
    isHandleDragging: () => state.handleDragging,
    getRevealedToolbarHeight: () => state.revealedHeight,
    setToolbarRevealed,
  }

  const ctrl = new ImmersiveHoverController({
    host,
    initialTriggerMode: options.initialTriggerMode ?? 'hover',
    initialHoverDelayMs: options.initialHoverDelayMs ?? 200,
    initialHoverArea: options.initialHoverArea ?? 'center',
    deps: {
      getPlatform: () => options.platform,
      getCursorScreenPoint: () => ({ ...state.cursor }),
      registerWinCursorMove: (_win, cb) => {
        if (!state.winCursorSupported) return null
        winListeners.add(cb)
        return () => {
          winListeners.delete(cb)
        }
      },
      registerMacMouseMove: (cb) => {
        macListeners.add(cb)
        return () => {
          macListeners.delete(cb)
        }
      },
      isMacMouseMoveActive: () => state.macMonitorActive,
    },
  })

  return {
    state,
    ctrl,
    setToolbarRevealed,
    winListeners,
    macListeners,
    emitWinMove: () => {
      for (const cb of Array.from(winListeners)) cb()
    },
    emitMacMove: () => {
      for (const cb of Array.from(macListeners)) cb()
    },
  }
}

describe('ImmersiveHoverController', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('handles center vs full hotzone width, dwell cancellation, and immediate 0ms reveal on win32', () => {
    vi.useFakeTimers()
    const h = createHarness({
      platform: 'win32',
      bounds: { x: 100, y: 100, width: 1000, height: 800 },
      initialHoverDelayMs: 200,
      initialHoverArea: 'center',
    })

    try {
      h.ctrl.syncWatch()
      expect(h.winListeners.size).toBe(1)
      expect(h.ctrl.getPollTimer()).toBeNull()

      // In 'center' mode on width=1000: hotWidth = clamp(400, 140..320) = 320 -> x in [440, 760].
      // Near left corner (x=150, y=102) must NOT trigger reveal.
      h.state.cursor = { x: 150, y: 102 }
      h.emitWinMove()
      vi.advanceTimersByTime(500)
      expect(h.state.toolbarRevealed).toBe(false)

      // Moving into center hotzone starts dwell, but leaving before 200ms cancels reveal.
      h.state.cursor = { x: 600, y: 102 }
      h.emitWinMove()
      vi.advanceTimersByTime(120)
      expect(h.state.toolbarRevealed).toBe(false)

      h.state.cursor = { x: 600, y: 240 }
      h.emitWinMove()
      vi.advanceTimersByTime(500)
      expect(h.state.toolbarRevealed).toBe(false)

      // Switching to 'full' area and 0ms delay reveals immediately even near the left edge.
      h.ctrl.setHoverArea('full')
      h.ctrl.setHoverDelayMs(0)
      h.state.cursor = { x: 150, y: 102 }
      h.emitWinMove()
      expect(h.state.toolbarRevealed).toBe(true)

      // Leaving revealed band while address bar is focused blocks auto-hide.
      h.state.addressBarFocused = true
      h.state.cursor = { x: 150, y: 300 }
      h.emitWinMove()
      vi.advanceTimersByTime(500)
      expect(h.state.toolbarRevealed).toBe(true)

      // Blurring address bar resumes evaluation and hides after 200ms.
      h.state.addressBarFocused = false
      h.ctrl.evaluateIfEventDriven()
      vi.advanceTimersByTime(IMMERSIVE_TOOLBAR_HIDE_DELAY_MS - 1)
      expect(h.state.toolbarRevealed).toBe(true)
      vi.advanceTimersByTime(1)
      expect(h.state.toolbarRevealed).toBe(false)
    } finally {
      h.ctrl.dispose()
    }
  })

  it('switches between zero-poll native tracking while focused and polling while unfocused on macOS', () => {
    vi.useFakeTimers()
    const h = createHarness({
      platform: 'darwin',
      initialHoverDelayMs: 200,
    })

    try {
      h.ctrl.syncWatch()
      expect(h.macListeners.size).toBe(1)
      expect(h.ctrl.getPollTimer()).toBeNull()

      // Losing focus falls back to 100ms polling
      h.state.focused = false
      h.ctrl.syncWatch()
      expect(h.ctrl.getPollTimer()).not.toBeNull()

      // Poll loop detects hover and reveals after dwell elapses
      h.state.cursor = { x: 600, y: 102 }
      vi.advanceTimersByTime(IMMERSIVE_HOVER_POLL_MS)
      expect(h.state.toolbarRevealed).toBe(false)
      vi.advanceTimersByTime(IMMERSIVE_HOVER_POLL_MS * 2)
      expect(h.state.toolbarRevealed).toBe(true)

      // Refocusing returns immediately to zero-poll mode
      h.state.focused = true
      h.ctrl.syncWatch()
      expect(h.ctrl.getPollTimer()).toBeNull()
    } finally {
      h.ctrl.dispose()
    }
  })

  it('respects handle/shortcut trigger modes, dragging guards, and cleans up all listeners on stop()', () => {
    vi.useFakeTimers()
    const h = createHarness({
      platform: 'win32',
      initialTriggerMode: 'handle',
      initialHoverDelayMs: 100,
    })

    try {
      // Handle trigger collapsed: watch is not required
      h.ctrl.syncWatch()
      expect(h.ctrl.isWatchRequired()).toBe(false)
      expect(h.winListeners.size).toBe(0)

      // Handle trigger revealed: watch activates solely to auto-hide when leaving top band
      h.state.toolbarRevealed = true
      h.ctrl.syncWatch()
      expect(h.ctrl.isWatchRequired()).toBe(true)
      expect(h.winListeners.size).toBe(1)

      // Moving outside collapses and unregisters listener because triggerMode !== 'hover'
      h.state.cursor = { x: 500, y: 400 }
      h.emitWinMove()
      vi.advanceTimersByTime(IMMERSIVE_TOOLBAR_HIDE_DELAY_MS)
      expect(h.state.toolbarRevealed).toBe(false)
      expect(h.winListeners.size).toBe(0)

      // In hover mode, handle dragging suppresses reveal until drag ends
      h.ctrl.setTriggerMode('hover')
      h.state.handleDragging = true
      h.state.cursor = { x: 600, y: 102 }
      h.emitWinMove()
      vi.advanceTimersByTime(300)
      expect(h.state.toolbarRevealed).toBe(false)

      h.state.handleDragging = false
      h.ctrl.evaluateIfEventDriven()
      vi.advanceTimersByTime(100)
      expect(h.state.toolbarRevealed).toBe(true)

      // stop() tears down timers and cursor listener
      h.ctrl.stop()
      expect(h.winListeners.size).toBe(0)
      expect(h.ctrl.getPollTimer()).toBeNull()
    } finally {
      h.ctrl.dispose()
    }
  })
})
