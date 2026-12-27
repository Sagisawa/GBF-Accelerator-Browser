import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { hostState, macMocks } = vi.hoisted(() => ({
  hostState: {
    visible: false,
    ready: true,
    interactive: false,
    showInactiveCalls: 0,
    hideCalls: 0,
    sendCalls: 0,
    onReady: null as (() => void) | null,
    onClosed: null as (() => void) | null,
  },
  macMocks: {
    registerDrag: vi.fn((_cb: (isMouseUp: boolean) => void) => vi.fn()),
    isPrimaryPressed: vi.fn(() => false),
  },
}))

vi.mock('electron', () => ({
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
}))

vi.mock('../../src/main/macClipHelper', () => ({
  registerMacMouseDragListener: (cb: (isMouseUp: boolean) => void) => macMocks.registerDrag(cb),
  isMacPrimaryMouseButtonPressed: () => macMocks.isPrimaryPressed(),
}))

vi.mock('../../src/main/transparentOverlayWindow', () => ({
  TransparentOverlayWindow: class {
    constructor(opts: { onReady?: () => void; onClosed?: () => void }) {
      hostState.onReady = opts.onReady ?? null
      hostState.onClosed = opts.onClosed ?? null
    }
    isAlive(): boolean {
      return true
    }
    isVisible(): boolean {
      return hostState.visible
    }
    isReady(): boolean {
      return hostState.ready
    }
    isInteractive(): boolean {
      return hostState.interactive
    }
    showInactive(): void {
      hostState.visible = true
      hostState.showInactiveCalls += 1
    }
    hide(): void {
      hostState.visible = false
      hostState.hideCalls += 1
    }
    setInteractive(next: boolean): void {
      hostState.interactive = next
    }
    setInteractionActive(): void {}
    setForwardMouseEvents(): void {}
    setBackgroundThrottling(): void {}
    raiseIfParentFocused(): void {}
    recycleIfHidden(): boolean {
      return false
    }
    recoverIfNeeded(): void {}
    setBoundsIfChanged(): void {}
    syncAlwaysOnTop(): void {}
    ownsWebContents(): boolean {
      return false
    }
    send(): boolean {
      hostState.sendCalls += 1
      return true
    }
    init(): void {}
    dispose(): void {}
  },
}))

import { GameSurfaceOverlay } from '../../src/main/gameSurfaceOverlay'
import { createDefaultFloatingBallState } from '../../src/shared/floatingBall'
import type { BaseWindow } from 'electron'

describe('GameSurfaceOverlay.floatingBall hideImmediate', () => {
  beforeEach(() => {
    hostState.visible = false
    hostState.ready = true
    hostState.interactive = false
    hostState.showInactiveCalls = 0
    hostState.hideCalls = 0
    hostState.sendCalls = 0
    hostState.onReady = null
    hostState.onClosed = null
    macMocks.registerDrag.mockClear()
    macMocks.isPrimaryPressed.mockReturnValue(false)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('drops the pending feedback flush so the ball cannot reappear after a boss-key hide', () => {
    vi.useFakeTimers()
    const host = new GameSurfaceOverlay({ preloadDir: 'C:/app/preload', rendererDir: 'C:/app/renderer' })
    host.init({} as unknown as BaseWindow)
    const overlay = host.floatingBall

    const state = createDefaultFloatingBallState()
    state.enabled = true
    state.balls = state.balls.length > 0 ? state.balls : []
    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 0, y: 0, width: 480, height: 800 },
      state,
      theme: 'light',
      language: 'zh',
    })
    expect(hostState.showInactiveCalls).toBe(1)

    overlay.showFeedback({ id: 1, ballId: 'ball-1', kind: 'saved', text: 'saved' })
    overlay.hideImmediate()
    expect(hostState.visible).toBe(false)

    // The 1.9s feedback timer must not re-show the overlay.
    vi.advanceTimersByTime(2000)
    expect(hostState.showInactiveCalls).toBe(1)
    expect(hostState.visible).toBe(false)
  })

  it('re-syncs via lastLayoutParams after renderer crash wipes pendingSnapshot', () => {
    const host = new GameSurfaceOverlay({ preloadDir: 'C:/app/preload', rendererDir: 'C:/app/renderer' })
    host.init({} as unknown as BaseWindow)
    const overlay = host.floatingBall

    const state = createDefaultFloatingBallState()
    state.enabled = true
    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 0, y: 0, width: 480, height: 800 },
      state,
      theme: 'light',
      language: 'zh',
    })
    expect(hostState.sendCalls).toBe(1)

    // Crash closes overlay and clears pendingSnapshot/lastSerializedSnapshot, then rebuilt host fires onReady.
    hostState.onClosed?.()
    hostState.onReady?.()
    expect(hostState.sendCalls).toBe(2)
  })

  it('stops macOS drag tracking when setInteractionActive(false) runs while non-interactive', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const unsubscribeDrag = vi.fn()
    macMocks.registerDrag.mockReturnValueOnce(unsubscribeDrag)
    try {
      const host = new GameSurfaceOverlay({ preloadDir: 'C:/app/preload', rendererDir: 'C:/app/renderer' })
      host.init({} as unknown as BaseWindow)
      const overlay = host.floatingBall
      const state = createDefaultFloatingBallState()
      state.enabled = true
      overlay.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 0, width: 480, height: 800 },
        state,
        theme: 'light',
        language: 'zh',
      })
      overlay.setInteractive(true)
      overlay.setInteractionActive(true)
      expect(macMocks.registerDrag).toHaveBeenCalledTimes(1)

      overlay.setInteractive(false)
      overlay.setInteractionActive(false)
      expect(unsubscribeDrag).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('stays hidden when all enabled balls are pinned to toolbar, and renders only overlay balls when mixed', () => {
    const host = new GameSurfaceOverlay({ preloadDir: 'C:/app/preload', rendererDir: 'C:/app/renderer' })
    host.init({} as unknown as BaseWindow)
    const overlay = host.floatingBall

    const state = createDefaultFloatingBallState()
    state.enabled = true
    state.balls[0].displayMode = 'toolbar'
    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 0, y: 0, width: 480, height: 800 },
      state,
      theme: 'light',
      language: 'zh',
    })
    expect(hostState.showInactiveCalls).toBe(0)
    expect(hostState.visible).toBe(false)

    // Adding an overlay ball shows the overlay containing only that ball
    state.balls.push({
      ...state.balls[0],
      id: 'ball-2',
      name: '#2',
      displayMode: 'overlay',
    })
    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 0, y: 0, width: 480, height: 800 },
      state,
      theme: 'light',
      language: 'zh',
    })
    expect(hostState.showInactiveCalls).toBe(1)
    expect(overlay.getCurrentSnapshot()?.balls.map((b) => b.item.id)).toEqual(['ball-2'])
  })
})
