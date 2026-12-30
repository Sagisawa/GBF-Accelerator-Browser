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

function makeController(options?: { isDarwin?: boolean; onMissingIconImage?: () => void }) {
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
    onMissingIconImage: options?.onMissingIconImage,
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
    expect(ratio.xRatio).toBe(-1)
    expect(ratio.yRatio).toBe(1)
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

  it('applies custom size CSS variable, clamps drags using custom size, and switches default/icon/text visuals cleanly', () => {
    const h = makeController({ isDarwin: false })
    const snap = makeSnapshot()
    snap.balls[0]!.item = { ...snap.balls[0]!.item, size: 60, icon: 'flame' }
    snap.balls[0]!.pixelPos = { x: 410, y: 730 }
    h.controller.applySnapshot(snap)

    const btn = h.layerEl.querySelector<HTMLButtonElement>('.floating-ball-btn')!
    expect(btn.style.getPropertyValue('--ball-size')).toBe('60px')
    expect(btn.dataset.size).toBe('60')
    expect(btn.dataset.iconKind).toBe('flame')
    expect(btn.querySelector('.ball-glyph-svg')).not.toBeNull()
    expect(btn.querySelector('.ios-ring-outer')).toBeNull()

    // Dragging slightly past the right edge (overshoot <= 10px resistance) stops cleanly flush at xRatio=1
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 430, clientY: 750 }))
    h.controller.handleWindowPointerMove(makePointerEvent('pointermove', { clientX: 446, clientY: 950 }))
    h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 446, clientY: 950 }))
    expect(h.mocks.commitPosition).toHaveBeenLastCalledWith('ball-1', { xRatio: 1, yRatio: 1 })

    // Dragging far past the right edge smoothly tucks into the right edge (xRatio=2, yRatio=1)
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 430, clientY: 750 }))
    h.controller.handleWindowPointerMove(makePointerEvent('pointermove', { clientX: 700, clientY: 950 }))
    h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 700, clientY: 950 }))
    expect(h.mocks.commitPosition).toHaveBeenLastCalledWith('ball-1', { xRatio: 2, yRatio: 1 })

    // Switch to 2-char custom text badge
    const textSnap = makeSnapshot()
    textSnap.balls[0]!.item = { ...textSnap.balls[0]!.item, size: 34, iconText: 'FA' }
    h.controller.applySnapshot(textSnap)
    expect(btn.style.getPropertyValue('--ball-size')).toBe('34px')
    expect(btn.dataset.iconKind).toBe('text')
    const glyphText = btn.querySelector<HTMLElement>('.ball-glyph-text')!
    expect(glyphText.textContent).toBe('FA')
    expect(glyphText.dataset.compact).toBe('true')

    // Switch back to default AssistiveTouch orb
    const defaultSnap = makeSnapshot()
    h.controller.applySnapshot(defaultSnap)
    expect(btn.style.getPropertyValue('--ball-size')).toBe('46px')
    expect(btn.dataset.iconKind).toBe('default')
    expect(btn.querySelector('.ios-ring-outer')).not.toBeNull()
  })

  it('renders custom image visuals via imageCache, avoids rebuilding <img> on position delta, and self-heals cache misses', () => {
    const onMissingIconImage = vi.fn()
    const h = makeController({ isDarwin: false, onMissingIconImage })
    const imgUrlA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    const keyA = '0123456789abcdef'

    // First snapshot carries iconImages table
    const firstSnap = makeSnapshot({
      iconImages: { [keyA]: imgUrlA },
    })
    firstSnap.balls[0]!.iconImageKey = keyA
    h.controller.applySnapshot(firstSnap)

    const btn = h.layerEl.querySelector<HTMLButtonElement>('.floating-ball-btn')!
    const imgEl = btn.querySelector<HTMLImageElement>('img.ball-image-el')
    expect(btn.dataset.iconKind).toBe('image')
    expect(imgEl).not.toBeNull()
    expect(imgEl?.src).toBe(imgUrlA)
    expect(imgEl?.dataset.opaque).toBeUndefined()
    expect(onMissingIconImage).not.toHaveBeenCalled()

    // JPEG images receive data-opaque="true" for subtle frameless rounding
    const jpegUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQ=='
    const jpegKey = 'fedcba9876543210'
    const jpegSnap = makeSnapshot({ iconImages: { [jpegKey]: jpegUrl } })
    jpegSnap.balls[0]!.iconImageKey = jpegKey
    h.controller.applySnapshot(jpegSnap)
    const jpegImg = btn.querySelector<HTMLImageElement>('img.ball-image-el')!
    expect(jpegImg.dataset.opaque).toBe('true')
    Object.defineProperty(jpegImg, 'complete', { configurable: true, value: false })
    Object.defineProperty(jpegImg, 'naturalWidth', { configurable: true, value: 80 })
    Object.defineProperty(jpegImg, 'naturalHeight', { configurable: true, value: 128 })

    // Progress SVG sits after content slot so the glowing outline paints above the artwork
    const children = Array.from(btn.children)
    expect(children.at(-1)?.classList.contains('ball-progress-svg')).toBe(true)
    expect(btn.style.getPropertyValue('--ball-opaque-radius-ratio')).toBe('0.22')

    // Pressing before img.complete falls back cleanly without poisoning progressPathCache
    const progressSvg = btn.querySelector<SVGSVGElement>('.ball-progress-svg')!
    const progressStroke = btn.querySelector<SVGPathElement>('.ball-progress-rect')!
    const progressTrack = btn.querySelector<SVGPathElement>('.ball-progress-track')!
    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    expect(progressSvg.getAttribute('viewBox')).toBe('0 0 100 100')
    expect(progressStroke.getAttribute('d')).toMatch(/^M 50 1 /)
    h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 410, clientY: 370 }))

    // Once loaded as 80x128 portrait JPEG, data-fit is 'portrait' and press computes portrait path
    Object.defineProperty(jpegImg, 'complete', { configurable: true, value: true })
    jpegImg.dispatchEvent(new Event('load'))
    expect(jpegImg.dataset.fit).toBe('portrait')

    btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
    expect(progressSvg.getAttribute('viewBox')).toBe('0 0 100 100')
    expect(progressStroke.getAttribute('d')).toMatch(/^M 50 0 .*A 22 22 0 0 1/)
    expect(progressTrack.getAttribute('d')).toBe(progressStroke.getAttribute('d'))
    h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 410, clientY: 370 }))

    // Restore PNG keyA and verify transparent PNG contour computation is cached across presses
    const restoreSnap = makeSnapshot({ iconImages: { [keyA]: imgUrlA } })
    restoreSnap.balls[0]!.iconImageKey = keyA
    h.controller.applySnapshot(restoreSnap)
    const restoredImgEl = btn.querySelector<HTMLImageElement>('img.ball-image-el')!
    Object.defineProperty(restoredImgEl, 'complete', { configurable: true, value: true })
    Object.defineProperty(restoredImgEl, 'naturalWidth', { configurable: true, value: 128 })
    Object.defineProperty(restoredImgEl, 'naturalHeight', { configurable: true, value: 128 })

    const fakeCtx = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'medium',
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4)
        for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.75); y += 1) {
          for (let x = Math.floor(w * 0.25); x < Math.floor(w * 0.75); x += 1) {
            data[(y * w + x) * 4 + 3] = 255
          }
        }
        return { data }
      },
    }
    const origCreateEl = document.createElement.bind(document)
    let canvasCreations = 0
    const canvasSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName === 'canvas') {
        canvasCreations += 1
        return { width: 0, height: 0, getContext: () => fakeCtx } as unknown as HTMLElement
      }
      return origCreateEl(tagName)
    }) as typeof document.createElement)
    try {
      btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
      const firstPngPath = progressStroke.getAttribute('d')
      expect(firstPngPath).toContain(' Q ')
      expect(canvasCreations).toBe(1)
      h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 410, clientY: 370 }))

      // Second press reuses cached path without creating another canvas
      btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
      expect(progressStroke.getAttribute('d')).toBe(firstPngPath)
      expect(canvasCreations).toBe(1)
      h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 410, clientY: 370 }))

      // Animated GIF marks data-animated="true" (no opaque rounding) and traces aspect rounded-rect without creating a canvas
      const gifUrl =
        'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
      const gifKey = '1122334455667788'
      const gifSnap = makeSnapshot({ iconImages: { [gifKey]: gifUrl } })
      gifSnap.balls[0]!.iconImageKey = gifKey
      h.controller.applySnapshot(gifSnap)
      const gifImgEl = btn.querySelector<HTMLImageElement>('img.ball-image-el')!
      expect(gifImgEl.dataset.animated).toBe('true')
      expect(gifImgEl.dataset.opaque).toBeUndefined()
      Object.defineProperty(gifImgEl, 'complete', { configurable: true, value: true })
      Object.defineProperty(gifImgEl, 'naturalWidth', { configurable: true, value: 160 })
      Object.defineProperty(gifImgEl, 'naturalHeight', { configurable: true, value: 80 })

      btn.dispatchEvent(makePointerEvent('pointerdown', { clientX: 410, clientY: 370 }))
      expect(progressSvg.getAttribute('viewBox')).toBe('0 0 100 100')
      expect(progressStroke.getAttribute('d')).toMatch(/^M 50 25 .*A 10 10 0 0 1/)
      expect(canvasCreations).toBe(1)
      h.controller.handleWindowPointerUp(makePointerEvent('pointerup', { clientX: 410, clientY: 370 }))

      // Restore PNG keyA before verifying cache persistence assertions below
      h.controller.applySnapshot(restoreSnap)
    } finally {
      canvasSpy.mockRestore()
    }
    const restoredPngImgEl = btn.querySelector<HTMLImageElement>('img.ball-image-el')!

    // Temporary hide (overlayVisible: false without clearImageCache) keeps imageCache warm
    h.controller.applySnapshot(makeSnapshot({ overlayVisible: false, balls: [] }))
    const reshowSnap = makeSnapshot()
    reshowSnap.balls[0]!.iconImageKey = keyA
    h.controller.applySnapshot(reshowSnap)
    expect(onMissingIconImage).not.toHaveBeenCalled()
    expect(btn.querySelector('img.ball-image-el')).toBe(restoredPngImgEl)

    // Hide with clearImageCache: true evicts imageCache even while overlay host stays alive
    h.controller.applySnapshot(
      makeSnapshot({ overlayVisible: false, balls: [], clearImageCache: true }),
    )
    const afterClearSnap = makeSnapshot()
    afterClearSnap.balls[0]!.iconImageKey = keyA
    h.controller.applySnapshot(afterClearSnap)
    expect(onMissingIconImage).toHaveBeenCalledTimes(1)
    h.controller.mergeIconImages({ [keyA]: imgUrlA })
    expect(btn.dataset.iconKind).toBe('image')
    onMissingIconImage.mockClear()

    // Position-only delta snapshot without iconImages reuses cached image & keeps exact same <img> node
    const currentImgEl = btn.querySelector<HTMLImageElement>('img.ball-image-el')!
    const deltaSnap = makeSnapshot()
    deltaSnap.balls[0]!.iconImageKey = keyA
    deltaSnap.balls[0]!.pixelPos = { x: 120, y: 240 }
    h.controller.applySnapshot(deltaSnap)
    expect(btn.querySelector('img.ball-image-el')).toBe(currentImgEl)
    expect(btn.dataset.iconKind).toBe('image')

    // Switching away from image evicts keyA from imageCache and restores default 46x46 progress ring
    const iconSnap = makeSnapshot()
    iconSnap.balls[0]!.item = { ...iconSnap.balls[0]!.item, icon: 'star' }
    h.controller.applySnapshot(iconSnap)
    expect(btn.dataset.iconKind).toBe('star')
    expect(btn.querySelector('.ball-progress-svg')?.getAttribute('viewBox')).toBe('0 0 46 46')

    // Receiving a snapshot referencing uncached key triggers onMissingIconImage and recovers via mergeIconImages
    const missSnap = makeSnapshot()
    missSnap.balls[0]!.iconImageKey = keyA
    h.controller.applySnapshot(missSnap)
    expect(onMissingIconImage).toHaveBeenCalledTimes(1)

    // Unrelated stale keys in mergeIconImages are ignored and never pollute imageCache
    const staleKey = 'deadbeefcafebabe'
    h.controller.mergeIconImages({ [keyA]: imgUrlA, [staleKey]: imgUrlA })
    expect(btn.dataset.iconKind).toBe('image')
    expect(btn.querySelector<HTMLImageElement>('img.ball-image-el')?.src).toBe(imgUrlA)

    onMissingIconImage.mockClear()
    const staleCheckSnap = makeSnapshot()
    staleCheckSnap.balls[0]!.iconImageKey = staleKey
    h.controller.applySnapshot(staleCheckSnap)
    expect(onMissingIconImage).toHaveBeenCalledTimes(1)

    // mergeIconImages is ignored while layer is hidden
    onMissingIconImage.mockClear()
    h.controller.applySnapshot(
      makeSnapshot({ overlayVisible: false, balls: [], clearImageCache: true }),
    )
    h.controller.mergeIconImages({ [keyA]: imgUrlA })
    const hiddenMissSnap = makeSnapshot()
    hiddenMissSnap.balls[0]!.iconImageKey = keyA
    h.controller.applySnapshot(hiddenMissSnap)
    expect(onMissingIconImage).toHaveBeenCalledTimes(1)
  })
})
