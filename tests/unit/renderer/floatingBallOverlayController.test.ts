// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultFloatingBallState,
  FLOATING_BALL_LONG_PRESS_MS,
  type FloatingBallOverlaySnapshot,
} from '@shared/floatingBall'
import { createFloatingBallOverlayController } from '@renderer/lib/floatingBallOverlayController'

function makeSnapshot(overrides: Partial<FloatingBallOverlaySnapshot> = {}): FloatingBallOverlaySnapshot {
  const ballItem = {
    id: 'ball-1',
    name: 'Raid Hub',
    enabled: true,
    displayMode: 'overlay' as const,
    color: '#38bdf8',
    opacity: 0.82,
    keymap: 'F6',
    savedUrl: 'https://game.granbluefantasy.jp/#quest/assist',
    savedAt: 1000,
    position: { xRatio: 0.9, yRatio: 0.5 },
  }
  return {
    state: {
      ...createDefaultFloatingBallState(),
      enabled: true,
      balls: [ballItem],
    },
    overlayVisible: true,
    theme: 'dark',
    language: 'en',
    viewportWidth: 480,
    viewportHeight: 800,
    feedback: null,
    balls: [
      {
        item: ballItem,
        pixelPos: { x: 400, y: 360 },
      },
    ],
    ...overrides,
  }
}

function makeController(options?: { isDarwin?: boolean }) {
  document.body.innerHTML = ''
  const rootEl = document.createElement('div')
  const layerEl = document.createElement('div')
  const toastEl = document.createElement('div')
  rootEl.appendChild(layerEl)
  rootEl.appendChild(toastEl)
  document.body.appendChild(rootEl)

  let hitTarget: Element | null = null
  const saveCurrentUrl = vi.fn(async () => ({ ok: true, state: createDefaultFloatingBallState() }))
  const navigateSaved = vi.fn(async () => ({ ok: true, navigated: true }))
  const commitPosition = vi.fn()
  const setInteractive = vi.fn()
  const setInteractionActive = vi.fn()
  const openContextMenu = vi.fn()
  const onInteractionStateChanged = vi.fn()

  const controller = createFloatingBallOverlayController({
    rootEl,
    layerEl,
    toastEl,
    isDarwin: options?.isDarwin ?? false,
    saveCurrentUrl,
    navigateSaved,
    commitPosition,
    setInteractive,
    setInteractionActive,
    openContextMenu,
    onInteractionStateChanged,
    elementFromPoint: () => hitTarget,
  })

  return {
    controller,
    rootEl,
    layerEl,
    toastEl,
    setHitTarget: (el: Element | null) => {
      hitTarget = el
    },
    mocks: {
      saveCurrentUrl,
      navigateSaved,
      commitPosition,
      setInteractive,
      setInteractionActive,
      openContextMenu,
      onInteractionStateChanged,
    },
  }
}

function makePointerEvent(
  type: string,
  init: Partial<PointerEventInit> & { pointerId?: number; pointerType?: string } = {},
): PointerEvent {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    buttons: init.buttons ?? 1,
    clientX: init.clientX ?? 410,
    clientY: init.clientY ?? 370,
  }) as unknown as PointerEvent
  Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 })
  Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'mouse' })
  return ev
}

describe('createFloatingBallOverlayController (happy-dom)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renders ball DOM, theme, tooltip, toast placement, and hides cleanly when overlayVisible is false', () => {
    const h = makeController()
    h.controller.applySnapshot(
      makeSnapshot({
        feedback: { id: 1, ballId: 'ball-1', kind: 'saved', text: 'Saved!' },
      }),
    )

    const btn = h.layerEl.querySelector<HTMLButtonElement>('.floating-ball-btn')
    expect(btn).not.toBeNull()
    expect(h.rootEl.dataset.theme).toBe('dark')
    expect(btn?.dataset.saved).toBe('true')
    expect(btn?.title).toContain('F6')
    expect(h.toastEl.classList.contains('is-visible')).toBe(true)
    expect(h.toastEl.textContent).toBe('Saved!')

    // Hide overlay -> clears visibility and hides root
    h.controller.applySnapshot(makeSnapshot({ overlayVisible: false }))
    expect(h.rootEl.style.display).toBe('none')
    expect(h.toastEl.classList.contains('is-visible')).toBe(false)
  })

  it('triggers navigateSaved on short click and saveCurrentUrl on long press', () => {
    const h = makeController()
    h.controller.applySnapshot(makeSnapshot())
    const btn = h.layerEl.querySelector<HTMLButtonElement>('.floating-ball-btn')!
    h.setHitTarget(btn)

    // Short click -> navigateSaved
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    expect(h.controller.isInteracting()).toBe(true)
    h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 412, clientY: 371 }))
    expect(h.mocks.navigateSaved).toHaveBeenCalledWith('ball-1')
    expect(h.mocks.saveCurrentUrl).not.toHaveBeenCalled()
    expect(h.controller.isInteracting()).toBe(false)

    // Long press -> saveCurrentUrl, pointerup does NOT trigger navigateSaved
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    vi.advanceTimersByTime(FLOATING_BALL_LONG_PRESS_MS + 10)
    expect(h.mocks.saveCurrentUrl).toHaveBeenCalledWith('ball-1')
    h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 410, clientY: 370 }))
    expect(h.mocks.navigateSaved).toHaveBeenCalledTimes(1)
  })

  it('commits clamped position after dragging past threshold and supports macOS native drag', () => {
    const h = makeController({ isDarwin: true })
    h.controller.applySnapshot(makeSnapshot())
    const btn = h.layerEl.querySelector<HTMLButtonElement>('.floating-ball-btn')!

    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    h.controller.handleNativeDrag({ type: 'move', clientX: -200, clientY: 1200 })
    expect(btn.classList.contains('is-dragging')).toBe(true)

    h.controller.handleNativeDrag({ type: 'up', clientX: -200, clientY: 1200 })
    expect(h.mocks.commitPosition).toHaveBeenCalledTimes(1)
    const [ballId, ratio] = h.mocks.commitPosition.mock.calls[0]
    expect(ballId).toBe('ball-1')
    expect(ratio.xRatio).toBeGreaterThanOrEqual(0)
    expect(ratio.yRatio).toBeLessThanOrEqual(1)
    expect(h.mocks.navigateSaved).not.toHaveBeenCalled()
  })

  it('handles pointer hit-testing, Windows released-button cancel, context menu, blur, and dispose', () => {
    const h = makeController({ isDarwin: false })
    h.controller.applySnapshot(makeSnapshot())
    const btn = h.layerEl.querySelector<HTMLButtonElement>('.floating-ball-btn')!

    // Hover hit test toggles interactive
    h.setHitTarget(btn)
    h.controller.handlePointerAt(410, 370, 0)
    expect(h.mocks.setInteractive).toHaveBeenLastCalledWith(true)

    h.setHitTarget(null)
    h.controller.handlePointerLeave()
    expect(h.mocks.setInteractive).toHaveBeenLastCalledWith(false)

    // Pointer move on Windows with buttons=0 cancels interaction cleanly
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370, buttons: 1 }))
    h.controller.handleWindowPointerMove(makePointerEvent('pointermove', { clientX: 420, clientY: 380, buttons: 0 }))
    expect(h.controller.isInteracting()).toBe(false)
    expect(h.mocks.navigateSaved).not.toHaveBeenCalled()

    // Context menu cancels active press and invokes openContextMenu
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(h.mocks.openContextMenu).toHaveBeenCalledWith('ball-1')
    expect(h.controller.isInteracting()).toBe(false)

    // Blur cancels active interaction and dispose cleans up safely
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    h.controller.handleBlurOrHidden()
    expect(h.controller.isInteracting()).toBe(false)

    h.controller.dispose()
    expect(h.controller.isInteracting()).toBe(false)
  })
})
