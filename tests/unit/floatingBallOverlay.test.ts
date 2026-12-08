import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hostState = vi.hoisted(() => ({
  visible: false,
  showInactiveCalls: 0,
  hideCalls: 0,
}))

vi.mock('electron', () => ({
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
}))

vi.mock('../../src/main/transparentOverlayWindow', () => ({
  TransparentOverlayWindow: class {
    isAlive(): boolean {
      return true
    }
    isVisible(): boolean {
      return hostState.visible
    }
    isReady(): boolean {
      return true
    }
    showInactive(): void {
      hostState.visible = true
      hostState.showInactiveCalls += 1
    }
    hide(): void {
      hostState.visible = false
      hostState.hideCalls += 1
    }
    setInteractive(): void {}
    setInteractionActive(): void {}
    setBoundsIfChanged(): void {}
    syncAlwaysOnTop(): void {}
    ownsWebContents(): boolean {
      return false
    }
    send(): boolean {
      return true
    }
    init(): void {}
    dispose(): void {}
  },
}))

import { FloatingBallOverlay } from '../../src/main/floatingBallOverlay'
import { createDefaultFloatingBallState } from '../../src/shared/floatingBall'
import type { BaseWindow } from 'electron'

describe('FloatingBallOverlay hideImmediate', () => {
  beforeEach(() => {
    hostState.visible = false
    hostState.showInactiveCalls = 0
    hostState.hideCalls = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('drops the pending feedback flush so the ball cannot reappear after a boss-key hide', () => {
    vi.useFakeTimers()
    const overlay = new FloatingBallOverlay({ preloadDir: 'C:/app/preload', rendererDir: 'C:/app/renderer' })
    overlay.init({} as unknown as BaseWindow)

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
})
