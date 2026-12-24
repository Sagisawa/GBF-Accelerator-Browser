// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BOOKMARK_CONFIG, type BookmarkOverlayState } from '@shared/bookmarks'
import {
  createDefaultFloatingBallState,
  FLOATING_BALL_LONG_PRESS_MS,
  type FloatingBallOverlaySnapshot,
} from '@shared/floatingBall'

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    value: hidden,
    configurable: true,
  })
}

describe('overlay renderer visibilitychange cleanup', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.resetModules()
    setDocumentHidden(false)
    document.body.innerHTML = ''
    delete window.bookmarkOverlay
    delete window.floatingBallOverlay
  })

  it('resets bookmarkOverlay hover, expansion, and lastInteractive when document becomes hidden', async () => {
    document.body.innerHTML = '<div id="gbf-bookmark-lacia"></div>'
    const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement

    let stateListener: ((state: BookmarkOverlayState) => void) | null = null
    let cursorListener:
      | ((event: { type: 'move'; x: number; y: number } | { type: 'leave' }) => void)
      | null = null
    const setInteractive = vi.fn()
    const setHoveredIndex = vi.fn()

    const overlayState: BookmarkOverlayState = {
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
    }

    window.bookmarkOverlay = {
      getState: vi.fn(async () => overlayState),
      onStateChanged: vi.fn((cb) => {
        stateListener = cb
        return () => {}
      }),
      onCursor: vi.fn((cb) => {
        cursorListener = cb
        return () => {}
      }),
      activateIndex: vi.fn(),
      openInCompanion: vi.fn(),
      setHoveredIndex,
      setInteractive,
      openContextMenu: vi.fn(),
      bindHoveredMouse: vi.fn(),
    }

    await import('@renderer/bookmarkOverlay')
    stateListener!(overlayState)

    const anchor = rootEl.querySelector<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]')
    expect(anchor).not.toBeNull()

    const originalElementFromPoint = document.elementFromPoint
    document.elementFromPoint = vi.fn(() => anchor)
    try {
      cursorListener!({ type: 'move', x: 10, y: 10 })
      expect(rootEl.classList.contains('is-expanded')).toBe(true)
      expect(setInteractive).toHaveBeenLastCalledWith(true)
      expect(setHoveredIndex).toHaveBeenLastCalledWith(0)

      // Minimizing / hiding the overlay sets document.hidden=true even when blur/mouseleave
      // does not fire on a non-focusable overlay window.
      setDocumentHidden(true)
      document.dispatchEvent(new Event('visibilitychange'))

      expect(rootEl.classList.contains('is-expanded')).toBe(false)
      expect(setInteractive).toHaveBeenLastCalledWith(false)
      expect(setHoveredIndex).toHaveBeenLastCalledWith(null)

      // After restore, hovering an anchor again re-emits setInteractive(true) (not wedged).
      setInteractive.mockClear()
      setDocumentHidden(false)
      document.dispatchEvent(new Event('visibilitychange'))
      cursorListener!({ type: 'move', x: 10, y: 10 })
      expect(setInteractive).toHaveBeenCalledWith(true)
    } finally {
      document.elementFromPoint = originalElementFromPoint
    }
  })

  it('cancels active press and resets hover interactive state in floatingBallOverlay when document becomes hidden', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = `
      <div id="floating-ball-root">
        <div id="floating-ball-layer"></div>
        <div id="floating-ball-toast"></div>
      </div>
    `

    let snapshotListener: ((snapshot: FloatingBallOverlaySnapshot) => void) | null = null
    const setInteractive = vi.fn()
    const setInteractionActive = vi.fn()
    const saveCurrentUrl = vi.fn(async () => ({ ok: true, state: createDefaultFloatingBallState() }))

    const state = createDefaultFloatingBallState()
    const snapshot: FloatingBallOverlaySnapshot = {
      state,
      theme: 'dark',
      language: 'zh',
      viewportWidth: 400,
      viewportHeight: 600,
      balls: [
        {
          item: state.balls[0],
          pixelPos: { x: 100, y: 120 },
        },
      ],
      feedback: null,
    }

    window.floatingBallOverlay = {
      platform: 'darwin',
      getSnapshot: vi.fn(async () => snapshot),
      onSnapshot: vi.fn((cb) => {
        snapshotListener = cb
        return () => {}
      }),
      onNativeDrag: vi.fn(() => () => {}),
      saveCurrentUrl,
      navigateSaved: vi.fn(async () => ({ ok: true, navigated: true })),
      commitPosition: vi.fn(),
      setInteractive,
      setInteractionActive,
      openContextMenu: vi.fn(),
    }

    await import('@renderer/floatingBallOverlay')
    snapshotListener!(snapshot)

    const btn = document.querySelector<HTMLButtonElement>('.floating-ball-btn')
    expect(btn).not.toBeNull()

    // Case 1: active press / long-press in progress when hidden
    btn!.dispatchEvent(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 1,
        clientX: 110,
        clientY: 130,
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(btn!.classList.contains('is-pressing')).toBe(true)
    expect(setInteractive).toHaveBeenLastCalledWith(true)
    expect(setInteractionActive).toHaveBeenLastCalledWith(true)

    setDocumentHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))

    expect(btn!.classList.contains('is-pressing')).toBe(false)
    expect(setInteractionActive).toHaveBeenLastCalledWith(false)
    expect(setInteractive).toHaveBeenLastCalledWith(false)

    vi.advanceTimersByTime(FLOATING_BALL_LONG_PRESS_MS + 100)
    expect(saveCurrentUrl).not.toHaveBeenCalled()

    // Case 2: hover-only state when hidden resets lastInteractive so next hover re-arms
    const originalElementFromPoint = document.elementFromPoint
    document.elementFromPoint = vi.fn(() => btn)
    try {
      setDocumentHidden(false)
      document.dispatchEvent(new Event('visibilitychange'))
      setInteractive.mockClear()

      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 110, clientY: 130, bubbles: true }))
      expect(setInteractive).toHaveBeenLastCalledWith(true)

      setDocumentHidden(true)
      document.dispatchEvent(new Event('visibilitychange'))
      expect(setInteractive).toHaveBeenLastCalledWith(false)

      setInteractive.mockClear()
      setDocumentHidden(false)
      document.dispatchEvent(new Event('visibilitychange'))
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 110, clientY: 130, bubbles: true }))
      expect(setInteractive).toHaveBeenCalledWith(true)
    } finally {
      document.elementFromPoint = originalElementFromPoint
    }
  })
})
