// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BOOKMARK_CONFIG, type BookmarkOverlayState } from '@shared/bookmarks'
import {
  createDefaultFloatingBallState,
  FLOATING_BALL_LONG_PRESS_MS,
  type FloatingBallOverlaySnapshot,
} from '@shared/floatingBall'
import type { GestureOverlayFrame } from '@shared/gestures'

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    value: hidden,
    configurable: true,
  })
}

function mountGameSurfaceDom(): void {
  document.body.innerHTML = `
    <div id="bookmark-viewport" style="display: none">
      <div id="gbf-bookmark-lacia"></div>
    </div>
    <div id="floating-ball-root" data-theme="light" style="display: none">
      <div id="floating-ball-layer"></div>
      <div id="floating-ball-toast" role="status" aria-live="polite"></div>
    </div>
    <div id="gesture-root" style="display: none">
      <canvas id="trail"></canvas>
      <div id="hud">
        <div id="arrows"></div>
        <div id="label"></div>
      </div>
    </div>
  `
}

describe('gameSurfaceOverlay renderer visibilitychange & single-layer hide cleanup', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.resetModules()
    setDocumentHidden(false)
    document.body.innerHTML = ''
    delete window.gameSurfaceOverlay
  })

  it('resets bookmark, floating ball, and gesture canvas on visibilitychange and single-layer overlayVisible: false', async () => {
    vi.useFakeTimers()
    mountGameSurfaceDom()
    const bmViewport = document.getElementById('bookmark-viewport') as HTMLDivElement
    const bmRoot = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement
    const ballRoot = document.getElementById('floating-ball-root') as HTMLDivElement
    const gestureRoot = document.getElementById('gesture-root') as HTMLDivElement
    const gestureCanvas = document.getElementById('trail') as HTMLCanvasElement

    let bmStateListener: ((state: BookmarkOverlayState) => void) | null = null
    let bmCursorListener:
      | ((event: { type: 'move'; x: number; y: number } | { type: 'leave' }) => void)
      | null = null
    let ballSnapshotListener: ((snapshot: FloatingBallOverlaySnapshot) => void) | null = null
    let gestureFrameListener: ((frame: GestureOverlayFrame) => void) | null = null

    const bmSetInteractive = vi.fn()
    const bmSetHoveredIndex = vi.fn()
    const ballSetInteractive = vi.fn()
    const ballSetInteractionActive = vi.fn()
    const saveCurrentUrl = vi.fn(async () => ({ ok: true, state: createDefaultFloatingBallState() }))

    const bmState: BookmarkOverlayState = {
      list: [
        {
          id: 'bm-1',
          name: '首页',
          url: '#mypage',
          background: '#297fc8',
          index: 1,
          parent: 0,
          keymap: '',
        },
      ],
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, hideDelay: -1 },
      effectiveScale: 1,
      language: 'zh',
      overlayVisible: true,
      topSafeInsetPx: 34,
      stripWidthPx: 150,
    }

    const ballState = createDefaultFloatingBallState()
    const ballSnapshot: FloatingBallOverlaySnapshot = {
      state: ballState,
      theme: 'dark',
      language: 'zh',
      viewportWidth: 400,
      viewportHeight: 600,
      balls: [{ item: ballState.balls[0], pixelPos: { x: 100, y: 120 } }],
      feedback: null,
      overlayVisible: true,
    }

    window.gameSurfaceOverlay = {
      platform: 'darwin',
      bookmark: {
        // Initial pull returns overlayVisible: false -> must NOT paint hidden layers.
        getState: vi.fn(async () => ({ ...bmState, overlayVisible: false })),
        onStateChanged: vi.fn((cb) => {
          bmStateListener = cb
          return () => {}
        }),
        onCursor: vi.fn((cb) => {
          bmCursorListener = cb
          return () => {}
        }),
        activateIndex: vi.fn(),
        openInCompanion: vi.fn(),
        setHoveredIndex: bmSetHoveredIndex,
        setInteractive: bmSetInteractive,
        openContextMenu: vi.fn(),
        bindHoveredMouse: vi.fn(),
      },
      floatingBall: {
        getSnapshot: vi.fn(async () => ({ ...ballSnapshot, overlayVisible: false, balls: [] })),
        onSnapshot: vi.fn((cb) => {
          ballSnapshotListener = cb
          return () => {}
        }),
        onNativeDrag: vi.fn(() => () => {}),
        saveCurrentUrl,
        navigateSaved: vi.fn(async () => ({ ok: true, navigated: true })),
        commitPosition: vi.fn(),
        setInteractive: ballSetInteractive,
        setInteractionActive: ballSetInteractionActive,
        openContextMenu: vi.fn(),
      },
      gesture: {
        onFrame: vi.fn((cb) => {
          gestureFrameListener = cb
          return () => {}
        }),
      },
    }

    await import('@renderer/gameSurfaceOverlay')
    await Promise.resolve()

    // Initial pull returned overlayVisible: false -> both layers remain hidden.
    expect(bmViewport.style.display).toBe('none')
    expect(ballRoot.style.display).toBe('none')

    // Push live visible states.
    bmStateListener!(bmState)
    ballSnapshotListener!(ballSnapshot)
    gestureFrameListener!({
      visible: true,
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 10 },
      ],
      pattern: 'R',
      arrowsText: '→',
      actionLabel: '前进',
      matched: true,
      trailColor: '#38bdf8',
      trailWidth: 3,
      showTrail: true,
      showHint: true,
    })

    expect(bmViewport.style.display).toBe('')
    expect(ballRoot.style.display).toBe('')
    expect(gestureRoot.style.display).toBe('')

    const anchor = bmRoot.querySelector<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')!
    const btn = ballRoot.querySelector<HTMLButtonElement>('.floating-ball-btn')!
    const originalElementFromPoint = document.elementFromPoint
    document.elementFromPoint = vi.fn(() => anchor)

    try {
      // Hover bookmark & start pressing floating ball.
      bmCursorListener!({ type: 'move', x: 10, y: 40 })
      expect(bmRoot.classList.contains('is-expanded')).toBe(true)
      expect(bmSetInteractive).toHaveBeenLastCalledWith(true)
      expect(bmSetHoveredIndex).toHaveBeenLastCalledWith(0)

      btn.dispatchEvent(
        new PointerEvent('pointerdown', {
          button: 0,
          pointerId: 1,
          clientX: 110,
          clientY: 130,
          bubbles: true,
          cancelable: true,
        }),
      )
      expect(btn.classList.contains('is-pressing')).toBe(true)
      // Starting ball interaction immediately collapses bookmark hover.
      expect(bmRoot.classList.contains('is-expanded')).toBe(false)
      expect(ballSetInteractionActive).toHaveBeenLastCalledWith(true)

      // Minimizing / hiding clears all three layers simultaneously.
      setDocumentHidden(true)
      document.dispatchEvent(new Event('visibilitychange'))

      expect(btn.classList.contains('is-pressing')).toBe(false)
      expect(ballSetInteractionActive).toHaveBeenLastCalledWith(false)
      expect(ballSetInteractive).toHaveBeenLastCalledWith(false)
      expect(bmSetInteractive).toHaveBeenLastCalledWith(false)
      expect(bmSetHoveredIndex).toHaveBeenLastCalledWith(null)
      expect(gestureRoot.style.display).toBe('none')
      expect(gestureCanvas.width).toBe(0)
      expect(gestureCanvas.height).toBe(0)

      vi.advanceTimersByTime(FLOATING_BALL_LONG_PRESS_MS + 100)
      expect(saveCurrentUrl).not.toHaveBeenCalled()

      // Restore & verify atomic ordered mousemove: moving from bookmark -> ball flushes true BEFORE false.
      setDocumentHidden(false)
      document.dispatchEvent(new Event('visibilitychange'))

      const callOrder: string[] = []
      bmSetInteractive.mockClear()
      ballSetInteractive.mockClear()
      bmSetInteractive.mockImplementation((v: boolean) => callOrder.push(`bm:${v}`))
      ballSetInteractive.mockImplementation((v: boolean) => callOrder.push(`ball:${v}`))

      document.elementFromPoint = vi.fn(() => anchor)
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 40, bubbles: true }))
      expect(callOrder).toEqual(['bm:true'])

      callOrder.length = 0
      document.elementFromPoint = vi.fn(() => btn)
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 110, clientY: 130, bubbles: true }))
      expect(callOrder).toEqual(['ball:true', 'bm:false'])

      // Reverse: moving from ball -> bookmark also flushes true BEFORE false (zero 1-frame drop).
      callOrder.length = 0
      document.elementFromPoint = vi.fn(() => anchor)
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 40, bubbles: true }))
      expect(callOrder).toEqual(['bm:true', 'ball:false'])

      // Active gesture frame resets bookmark/ball renderer interactive caches & active press
      // so subsequent hover on the same bookmark re-emits bm:true instead of being deduped.
      callOrder.length = 0
      gestureFrameListener!({
        visible: true,
        points: [
          { x: 10, y: 40 },
          { x: 80, y: 40 },
        ],
        pattern: 'R',
        arrowsText: '→',
        actionLabel: '前进',
        matched: true,
        trailColor: '#38bdf8',
        trailWidth: 3,
        showTrail: true,
        showHint: true,
      })
      expect(bmRoot.classList.contains('is-expanded')).toBe(false)
      expect(callOrder).toEqual(['bm:false'])

      gestureFrameListener!({
        visible: false,
        points: [],
        pattern: '',
        arrowsText: '',
        actionLabel: null,
        matched: false,
        trailColor: '#38bdf8',
        trailWidth: 3,
        showTrail: false,
        showHint: false,
      })
      callOrder.length = 0
      bmCursorListener!({ type: 'move', x: 10, y: 40 })
      expect(callOrder).toEqual(['bm:true'])

      // Single-layer hide of bookmark leaves floating ball intact.
      bmStateListener!({ ...bmState, overlayVisible: false })
      expect(bmViewport.style.display).toBe('none')
      expect(ballRoot.style.display).toBe('')
    } finally {
      document.elementFromPoint = originalElementFromPoint
    }
  })
})
