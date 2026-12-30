import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  nativeImage: {
    createFromBuffer: vi.fn((buf: Buffer) => {
      const width = buf.length >= 24 && buf.toString('ascii', 12, 16) === 'IHDR' ? buf.readUInt32BE(16) : 64
      const height = buf.length >= 24 && buf.toString('ascii', 12, 16) === 'IHDR' ? buf.readUInt32BE(20) : 64
      const makeImg = (w: number, h: number) => ({
        isEmpty: () => buf.length === 0 || w <= 0 || h <= 0,
        getSize: () => ({ width: w, height: h }),
        crop: (rect: { width: number; height: number }) => makeImg(rect.width, rect.height),
        resize: (opts: { width?: number; height?: number }) =>
          makeImg(opts.width ?? w, opts.height ?? h),
        toBitmap: () => Buffer.alloc(w * h * 4, 255),
        toPNG: () => buf,
        toJPEG: () => buf,
      })
      return makeImg(width, height)
    }),
  },
}))

import { Menu } from 'electron'
import { FloatingBallManager, type FloatingBallRuntimeHandlers } from '../../src/main/floatingBallManager'
import type { FloatingBallOverlayPort } from '../../src/main/gameSurfaceOverlay'
import {
  assignFloatingBallKeymap,
  clampFloatingBallDragPos,
  computeFloatingBallMaxHorizontalTuckPx,
  computeFloatingBallPixelPos,
  createDefaultFloatingBallState,
  DEFAULT_FLOATING_BALL_COLOR,
  DEFAULT_FLOATING_BALL_ICON,
  DEFAULT_FLOATING_BALL_OPACITY,
  DEFAULT_FLOATING_BALL_POSITION,
  FLOATING_BALL_ICON_IDS,
  FLOATING_BALL_MAX_COUNT,
  FLOATING_BALL_MAX_SIZE_PX,
  FLOATING_BALL_MIN_SIZE_PX,
  FLOATING_BALL_SIZE_PX,
  formatFloatingBallUrlLabel,
  getFloatingBallIconSvgShapes,
  hexToRgb,
  pixelPosToFloatingBallRatio,
  resolveFloatingBallIcon,
  resolveFloatingBallSize,
  resolveFloatingBallVisual,
  sanitizeFloatingBallColor,
  sanitizeFloatingBallDisplayMode,
  sanitizeFloatingBallIcon,
  sanitizeFloatingBallIconImage,
  sanitizeFloatingBallIconText,
  sanitizeFloatingBallKeymap,
  sanitizeFloatingBallOpacity,
  sanitizeFloatingBallPosition,
  sanitizeFloatingBallSize,
  sanitizeFloatingBallState,
  sanitizeFloatingBallUrl,
  type FloatingBallFeedback,
} from '../../src/shared/floatingBall'

const tempDirs: string[] = []

function makeTempDir(prefix = 'floating-ball-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createMockOverlay() {
  const feedbacks: FloatingBallFeedback[] = []
  return {
    feedbacks,
    overlay: {
      syncLayout: vi.fn(),
      setInteractive: vi.fn(),
      showFeedback: vi.fn((fb: FloatingBallFeedback) => {
        feedbacks.push(fb)
      }),
      getCurrentSnapshot: vi.fn(() => null),
      hideImmediate: vi.fn(),
    } as unknown as FloatingBallOverlayPort,
  }
}

function createMockHandlers(initialUrl = 'https://game.granbluefantasy.jp/#mypage') {
  let currentUrl = initialUrl
  const navigated: string[] = []
  let reloadCount = 0
  const handlers: FloatingBallRuntimeHandlers = {
    getHostWindow: () => null,
    getOverlayBounds: () => ({ x: 0, y: 34, width: 480, height: 800 }),
    shouldShowOverlay: () => true,
    getCurrentGameUrl: () => currentUrl,
    navigate: (url) => {
      navigated.push(url)
      currentUrl = url
    },
    reload: () => {
      reloadCount += 1
    },
  }
  return {
    handlers,
    navigated,
    getReloadCount: () => reloadCount,
    setUrl(url: string) {
      currentUrl = url
    },
  }
}

describe('floatingBall shared helpers', () => {
  it('validates http/https URLs and rejects unsafe schemes', () => {
    expect(sanitizeFloatingBallUrl('https://game.granbluefantasy.jp/#quest/assist')).toBe(
      'https://game.granbluefantasy.jp/#quest/assist',
    )
    expect(sanitizeFloatingBallUrl('http://localhost:8125/')).toBe('http://localhost:8125/')
    expect(sanitizeFloatingBallUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeFloatingBallUrl('file:///C:/test.html')).toBeNull()
    expect(sanitizeFloatingBallUrl('   ')).toBeNull()
  })

  it('normalizes hex glass colors, RGB channels, and opacity bounds', () => {
    expect(sanitizeFloatingBallColor('#38BDF8')).toBe('#38bdf8')
    expect(sanitizeFloatingBallColor('#abc')).toBe('#aabbcc')
    expect(sanitizeFloatingBallColor('red')).toBe(DEFAULT_FLOATING_BALL_COLOR)
    expect(hexToRgb('#38bdf8')).toEqual({ r: 56, g: 189, b: 248 })

    expect(sanitizeFloatingBallOpacity(0.1)).toBe(0.45)
    expect(sanitizeFloatingBallOpacity(1.5)).toBe(0.95)
    expect(sanitizeFloatingBallOpacity(0.76)).toBe(0.76)
    expect(sanitizeFloatingBallOpacity(Number.NaN)).toBe(DEFAULT_FLOATING_BALL_OPACITY)
  })

  it('formats GBF hash routes concisely and converts relative coordinates cleanly', () => {
    expect(formatFloatingBallUrlLabel('https://game.granbluefantasy.jp/#quest/supporter/1/1')).toBe(
      '#quest/supporter/1/1',
    )
    expect(
      formatFloatingBallUrlLabel('https://steam.granbluefantasy.com/#quest/supporter/1/1'),
    ).toBe('#quest/supporter/1/1')
    expect(formatFloatingBallUrlLabel('https://gbf.wiki/Main_Page')).toBe('gbf.wiki/Main_Page')
    expect(formatFloatingBallUrlLabel(null)).toBe('')

    const viewport = { width: 480, height: 800 }
    const topLeft = computeFloatingBallPixelPos(viewport, { xRatio: 0, yRatio: 0 }, 46, 10)
    expect(topLeft).toEqual({ x: 10, y: 10 })

    const bottomRight = computeFloatingBallPixelPos(viewport, { xRatio: 1, yRatio: 1 }, 46, 10)
    expect(bottomRight).toEqual({ x: 424, y: 744 })

    const ratio = pixelPosToFloatingBallRatio(viewport, 424, 744, 46, 10)
    expect(ratio).toEqual({ xRatio: 1, yRatio: 1 })

    expect(sanitizeFloatingBallPosition({ xRatio: 2.5, yRatio: -1 })).toEqual({
      xRatio: 2,
      yRatio: 0,
    })
    expect(sanitizeFloatingBallPosition({ xRatio: -2.5, yRatio: 2 })).toEqual({
      xRatio: -1,
      yRatio: 1,
    })

    // Default horizontal margin is 0px (flush left/right), vertical margin stays 10px
    expect(computeFloatingBallPixelPos(viewport, { xRatio: 0, yRatio: 0 }, 46)).toEqual({
      x: 0,
      y: 10,
    })
    expect(computeFloatingBallPixelPos(viewport, { xRatio: 1, yRatio: 1 }, 46)).toEqual({
      x: 434,
      y: 744,
    })
    expect(pixelPosToFloatingBallRatio(viewport, 0, 10, 46)).toEqual({ xRatio: 0, yRatio: 0 })
    expect(pixelPosToFloatingBallRatio(viewport, 434, 744, 46)).toEqual({ xRatio: 1, yRatio: 1 })

    // Horizontal edge tuck: up to 40% of ballSize while keeping at least 24px exposed
    expect(computeFloatingBallMaxHorizontalTuckPx(24)).toBe(0)
    expect(computeFloatingBallMaxHorizontalTuckPx(46)).toBe(18)
    expect(computeFloatingBallMaxHorizontalTuckPx(64)).toBe(25)
    expect(computeFloatingBallMaxHorizontalTuckPx(128)).toBe(51)
    expect(computeFloatingBallMaxHorizontalTuckPx(200)).toBe(80)

    // Left/right tuck round-trips cleanly and stays resize-invariant
    expect(computeFloatingBallPixelPos(viewport, { xRatio: -1, yRatio: 0.5 }, 64)).toEqual({
      x: -25,
      y: 368,
    })
    expect(computeFloatingBallPixelPos(viewport, { xRatio: 2, yRatio: 0.5 }, 64)).toEqual({
      x: 441,
      y: 368,
    })
    expect(pixelPosToFloatingBallRatio(viewport, -25, 368, 64)).toEqual({
      xRatio: -1,
      yRatio: 0.5,
    })
    expect(pixelPosToFloatingBallRatio(viewport, 441, 368, 64)).toEqual({
      xRatio: 2,
      yRatio: 0.5,
    })
    // Resizing viewport from 480px to 960px preserves exact 25px right tuck
    expect(
      computeFloatingBallPixelPos({ width: 960, height: 800 }, { xRatio: 2, yRatio: 0.5 }, 64).x,
    ).toBe(960 - 64 + 25)
    // Shrinking a tucked 128px ball down to 24px snaps flush so >= 24px remains grabbable
    expect(computeFloatingBallPixelPos(viewport, { xRatio: -1, yRatio: 0.5 }, 24).x).toBe(0)

    // Drag clamping applies 10px flush-edge resistance when entering from inside,
    // then smoothly tucks up to maxTuck, with zero jump when pulling an already-tucked ball back out
    expect(clampFloatingBallDragPos(-6, 300, viewport, 64, { startX: 40 })).toEqual({
      x: 0,
      y: 300,
    })
    expect(clampFloatingBallDragPos(-18, 300, viewport, 64, { startX: 40 })).toEqual({
      x: -8,
      y: 300,
    })
    expect(clampFloatingBallDragPos(-90, 300, viewport, 64, { startX: 40 })).toEqual({
      x: -25,
      y: 300,
    })
    expect(clampFloatingBallDragPos(-15, 300, viewport, 64, { startX: -25 })).toEqual({
      x: -15,
      y: 300,
    })
    expect(clampFloatingBallDragPos(422, 300, viewport, 64, { startX: 360 })).toEqual({
      x: 416,
      y: 300,
    })
    expect(clampFloatingBallDragPos(480, 300, viewport, 64, { startX: 360 })).toEqual({
      x: 441,
      y: 300,
    })
  })

  it('migrates legacy v1 single-ball JSON and sanitizes multi-ball arrays', () => {
    expect(sanitizeFloatingBallState(null)).toEqual(createDefaultFloatingBallState())

    const migrated = sanitizeFloatingBallState({
      enabled: true,
      savedUrl: 'https://game.granbluefantasy.jp/#coopraid',
      savedAt: 1000,
      position: { xRatio: 0.2, yRatio: 0.8 },
    })
    expect(migrated.balls).toHaveLength(1)
    expect(migrated.balls[0]).toMatchObject({
      id: 'ball-1',
      savedUrl: 'https://game.granbluefantasy.jp/#coopraid',
      savedAt: 1000,
      position: { xRatio: 0.2, yRatio: 0.8 },
    })

    const deduped = sanitizeFloatingBallState({
      enabled: false,
      balls: [
        { id: 'b1', name: 'A', color: '#34d399', opacity: 0.65, savedUrl: 'javascript:bad()' },
        { id: 'b1', name: 'B', color: '#fb7185', opacity: 0.85, savedUrl: 'https://game.granbluefantasy.jp/#mypage' },
      ],
    })
    expect(deduped.enabled).toBe(false)
    expect(deduped.reloadOnSameUrl).toBe(false)
    expect(deduped.balls.map((b) => b.id)).toEqual(['b1', 'b1-2'])
    expect(deduped.balls[0].savedUrl).toBeNull()
    expect(deduped.balls[1].savedUrl).toBe('https://game.granbluefantasy.jp/#mypage')

    const withReloadEnabled = sanitizeFloatingBallState({
      enabled: true,
      displayMode: 'toolbar',
      reloadOnSameUrl: true,
      balls: [
        { id: 'legacy-ball', name: 'Legacy' },
        { id: 'explicit-overlay', name: 'Explicit', displayMode: 'overlay' },
      ],
    })
    expect(withReloadEnabled.reloadOnSameUrl).toBe(true)
    expect(withReloadEnabled.balls[0].displayMode).toBe('toolbar')
    expect(withReloadEnabled.balls[1].displayMode).toBe('overlay')
    expect(sanitizeFloatingBallDisplayMode('toolbar')).toBe('toolbar')
    expect(sanitizeFloatingBallDisplayMode('invalid')).toBe('overlay')
  })
})

describe('FloatingBallManager', () => {
  it('supports adding, customizing color/opacity, saving independently per profile, and removing balls', () => {
    const dirA = makeTempDir('fb-a-')
    const dirB = makeTempDir('fb-b-')

    const mgrA = new FloatingBallManager({ profileDataDir: dirA })
    const mgrB = new FloatingBallManager({ profileDataDir: dirB })

    expect(mgrA.getState().balls).toHaveLength(1)
    const firstId = mgrA.getState().balls[0].id

    const { overlay: ovA } = createMockOverlay()
    const { handlers: hA } = createMockHandlers('https://game.granbluefantasy.jp/#quest/supporter/99/1')
    mgrA.registerRuntime('default', ovA, hA)

    mgrA.addBall({ name: 'Co-op', color: '#38bdf8', opacity: 0.68 })
    expect(mgrA.getState().balls).toHaveLength(2)
    const secondId = mgrA.getState().balls[1].id

    mgrA.saveCurrentUrl(firstId, 'default')
    mgrA.updateBall(firstId, { color: '#fb7185', opacity: 0.82 })
    mgrA.commitPosition(secondId, { xRatio: 0.15, yRatio: 0.4 })

    // Profile B stays untouched
    expect(mgrB.getState().balls).toHaveLength(1)
    expect(mgrB.getState().balls[0].savedUrl).toBeNull()

    // Reloading Profile A preserves both balls & customizations
    const reloadedA = new FloatingBallManager({ profileDataDir: dirA })
    expect(reloadedA.getState().balls).toHaveLength(2)
    expect(reloadedA.getState().balls[0]).toMatchObject({
      color: '#fb7185',
      opacity: 0.82,
      savedUrl: 'https://game.granbluefantasy.jp/#quest/supporter/99/1',
    })
    expect(reloadedA.getState().balls[1]).toMatchObject({
      name: 'Co-op',
      color: '#38bdf8',
      opacity: 0.68,
      position: { xRatio: 0.15, yRatio: 0.4 },
    })

    reloadedA.removeBall(secondId)
    expect(reloadedA.getState().balls).toHaveLength(1)
  })

  it('shares multi-ball state across main and companion windows while navigating only the caller', () => {
    const dir = makeTempDir()
    const onStateChanged = vi.fn()
    const mgr = new FloatingBallManager({
      profileDataDir: dir,
      onStateChanged,
    })

    const mainOv = createMockOverlay()
    const compOv = createMockOverlay()
    const mainHandlers = createMockHandlers('https://game.granbluefantasy.jp/#mypage')
    const compHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')

    mgr.registerRuntime('default', mainOv.overlay, mainHandlers.handlers)
    mgr.registerRuntime('default::companion:1', compOv.overlay, compHandlers.handlers)

    mgr.addBall({ name: 'Second' })
    const [ball1, ball2] = mgr.getState().balls

    const emptyNav = mgr.navigateSaved(ball1.id, 'default')
    expect(emptyNav).toEqual({ ok: false, navigated: false, reason: 'empty' })
    expect(mainOv.feedbacks.at(-1)).toMatchObject({ ballId: ball1.id, kind: 'empty' })

    // Save from companion into ball2 -> main window shares it
    mgr.saveCurrentUrl(ball2.id, 'default::companion:1')
    expect(mgr.getState().balls[1].savedUrl).toBe('https://game.granbluefantasy.jp/#quest/assist')
    expect(compOv.feedbacks.at(-1)).toMatchObject({ ballId: ball2.id, kind: 'saved' })
    expect(onStateChanged).toHaveBeenCalled()

    // Clicking ball2 from companion (already on saved URL) avoids redundant reload
    const sameNav = mgr.navigateSaved(ball2.id, 'default::companion:1')
    expect(sameNav).toEqual({ ok: true, navigated: false, reason: 'sameUrl' })
    expect(compHandlers.navigated).toHaveLength(0)

    // Clicking ball2 from main navigates only main
    const mainNav = mgr.navigateSaved(ball2.id, 'default')
    expect(mainNav).toEqual({ ok: true, navigated: true })
    expect(mainHandlers.navigated).toEqual(['https://game.granbluefantasy.jp/#quest/assist'])
    expect(compHandlers.navigated).toHaveLength(0)

    mgr.clearSavedUrl(ball2.id)
    expect(mgr.getState().balls[1].savedUrl).toBeNull()
    mgr.commitPosition(ball1.id, { xRatio: 0.2, yRatio: 0.3 })
    mgr.resetPosition(ball1.id)
    expect(mgr.getState().balls[0].position).toEqual(DEFAULT_FLOATING_BALL_POSITION)
  })

  it('caps max ball count, hides overlays when disabled, and recovers from corrupt JSON', () => {
    const dir = makeTempDir()
    fs.writeFileSync(path.join(dir, 'floating-ball.json'), '{not-valid-json', 'utf8')

    const mgr = new FloatingBallManager({ profileDataDir: dir })
    expect(mgr.getState()).toEqual(createDefaultFloatingBallState())

    for (let i = 0; i < FLOATING_BALL_MAX_COUNT + 5; i += 1) {
      mgr.addBall()
    }
    expect(mgr.getState().balls).toHaveLength(FLOATING_BALL_MAX_COUNT)

    const { overlay } = createMockOverlay()
    const { handlers } = createMockHandlers()
    mgr.registerRuntime('default', overlay, handlers)

    mgr.updateConfig({ enabled: false })
    expect(mgr.getState().enabled).toBe(false)
    expect(overlay.syncLayout).toHaveBeenLastCalledWith(
      expect.objectContaining({
        visible: false,
        clipBounds: null,
      }),
    )
  })

  it('isolates returned snapshots from internal state and flushes debounced writes on dispose', () => {
    const dir = makeTempDir('fb-atomic-')
    const mgr = new FloatingBallManager({ profileDataDir: dir, persistDebounceMs: 500 })
    const { overlay } = createMockOverlay()
    const { handlers } = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')
    mgr.registerRuntime('default', overlay, handlers)

    const initial = mgr.getState()
    initial.balls[0].position.xRatio = 0.99
    initial.balls.push({
      ...initial.balls[0],
      id: 'tampered',
    })
    expect(mgr.getState().balls).toHaveLength(1)
    expect(mgr.getState().balls[0].position).toEqual(DEFAULT_FLOATING_BALL_POSITION)

    const firstId = mgr.getState().balls[0].id
    mgr.addBall({ name: 'Extra' })
    mgr.saveCurrentUrl(firstId, 'default')
    mgr.commitPosition(firstId, { xRatio: 0.3, yRatio: 0.7 })

    // Not flushed yet during debounce window
    expect(fs.existsSync(path.join(dir, 'floating-ball.json'))).toBe(false)

    // dispose() flushes synchronously without leaving .tmp files
    mgr.dispose()
    expect(fs.readdirSync(dir)).toEqual(['floating-ball.json'])

    const reloaded = new FloatingBallManager({ profileDataDir: dir })
    expect(reloaded.getState().balls).toHaveLength(2)
    expect(reloaded.getState().balls[0]).toMatchObject({
      savedUrl: 'https://game.granbluefantasy.jp/#quest/assist',
      position: { xRatio: 0.3, yRatio: 0.7 },
    })
  })

  it('focuses the interacted unfocused host window on navigate, save, and drag commit', () => {
    const dir = makeTempDir('fb-focus-')
    const mgr = new FloatingBallManager({ profileDataDir: dir })

    const makeWin = (opts?: { focused?: boolean; minimized?: boolean; destroyed?: boolean }) => ({
      isDestroyed: vi.fn(() => opts?.destroyed ?? false),
      isMinimized: vi.fn(() => opts?.minimized ?? false),
      isFocused: vi.fn(() => opts?.focused ?? false),
      focus: vi.fn(),
    })

    const mainWin = makeWin({ focused: false })
    const compWin = makeWin({ focused: false })
    const focusedWin = makeWin({ focused: true })
    const minimizedWin = makeWin({ focused: false, minimized: true })
    const destroyedWin = makeWin({ focused: false, destroyed: true })

    let activeMainWin = mainWin
    const mainOv = createMockOverlay()
    const compOv = createMockOverlay()
    const mainHandlers = createMockHandlers('https://game.granbluefantasy.jp/#mypage')
    const compHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')

    mgr.registerRuntime('default', mainOv.overlay, {
      ...mainHandlers.handlers,
      getHostWindow: () => activeMainWin as never,
    })
    mgr.registerRuntime('default::companion:1', compOv.overlay, {
      ...compHandlers.handlers,
      getHostWindow: () => compWin as never,
    })

    const ballId = mgr.getState().balls[0].id

    // Empty click on main still focuses main without touching companion
    expect(mgr.navigateSaved(ballId, 'default')).toEqual({
      ok: false,
      navigated: false,
      reason: 'empty',
    })
    expect(mainWin.focus).toHaveBeenCalledTimes(1)
    expect(compWin.focus).not.toHaveBeenCalled()

    // Long-press save on companion focuses companion only
    expect(mgr.saveCurrentUrl(ballId, 'default::companion:1').ok).toBe(true)
    expect(compWin.focus).toHaveBeenCalledTimes(1)
    expect(mainWin.focus).toHaveBeenCalledTimes(1)

    // Same-URL click on companion focuses companion
    expect(mgr.navigateSaved(ballId, 'default::companion:1')).toEqual({
      ok: true,
      navigated: false,
      reason: 'sameUrl',
    })
    expect(compWin.focus).toHaveBeenCalledTimes(2)

    // Navigating click on main focuses main
    expect(mgr.navigateSaved(ballId, 'default')).toEqual({ ok: true, navigated: true })
    expect(mainWin.focus).toHaveBeenCalledTimes(2)

    // Drag commit with runtimeId focuses that runtime's window only
    mgr.commitPosition(ballId, { xRatio: 0.4, yRatio: 0.6 }, 'default::companion:1')
    expect(compWin.focus).toHaveBeenCalledTimes(3)
    expect(mainWin.focus).toHaveBeenCalledTimes(2)

    // Already focused, minimized, or destroyed windows do not call focus()
    activeMainWin = focusedWin
    mgr.navigateSaved(ballId, 'default')
    expect(focusedWin.focus).not.toHaveBeenCalled()

    activeMainWin = minimizedWin
    mgr.saveCurrentUrl(ballId, 'default')
    expect(minimizedWin.focus).not.toHaveBeenCalled()

    activeMainWin = destroyedWin
    mgr.commitPosition(ballId, { xRatio: 0.5, yRatio: 0.5 }, 'default')
    expect(destroyedWin.focus).not.toHaveBeenCalled()

    mgr.dispose()
  })

  it('defaults reloadOnSameUrl to false and reloads the active runtime when enabled', () => {
    const dir = makeTempDir('fb-reload-same-')
    const mgr = new FloatingBallManager({ profileDataDir: dir })

    expect(mgr.getState().reloadOnSameUrl).toBe(false)

    const mainOv = createMockOverlay()
    const compOv = createMockOverlay()
    const mainHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')
    const compHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')

    mgr.registerRuntime('default', mainOv.overlay, mainHandlers.handlers)
    mgr.registerRuntime('default::companion:1', compOv.overlay, compHandlers.handlers)

    const ballId = mgr.getState().balls[0].id
    mgr.saveCurrentUrl(ballId, 'default')

    // Disabled by default: emits sameUrl feedback and does not reload
    expect(mgr.navigateSaved(ballId, 'default')).toEqual({
      ok: true,
      navigated: false,
      reason: 'sameUrl',
    })
    expect(mainHandlers.getReloadCount()).toBe(0)
    expect(mainOv.feedbacks.at(-1)).toMatchObject({ ballId, kind: 'sameUrl' })

    // Enable reloadOnSameUrl and verify persistence across ball updates and reload from disk
    mgr.updateConfig({ reloadOnSameUrl: true })
    expect(mgr.getState().reloadOnSameUrl).toBe(true)

    const feedbackCountBefore = mainOv.feedbacks.length
    expect(mgr.navigateSaved(ballId, 'default')).toEqual({ ok: true, navigated: true })
    expect(mainHandlers.getReloadCount()).toBe(1)
    expect(compHandlers.getReloadCount()).toBe(0)
    expect(mainOv.feedbacks).toHaveLength(feedbackCountBefore)

    // Companion runtime also reloads only itself on same URL
    expect(mgr.navigateSaved(ballId, 'default::companion:1')).toEqual({ ok: true, navigated: true })
    expect(compHandlers.getReloadCount()).toBe(1)
    expect(mainHandlers.getReloadCount()).toBe(1)

    // Preserved across ball list mutations and persisted on disk
    mgr.addBall({ name: 'Extra' })
    expect(mgr.getState().reloadOnSameUrl).toBe(true)
    const reloaded = new FloatingBallManager({ profileDataDir: dir })
    expect(reloaded.getState().reloadOnSameUrl).toBe(true)

    mgr.dispose()
    reloaded.dispose()
  })

  it('sanitizes, deduplicates, and triggers keyboard/mouse shortcuts with focus & external-URL guards', () => {
    expect(sanitizeFloatingBallKeymap('  Alt+1  ')).toBe('Alt+1')
    expect(sanitizeFloatingBallKeymap('  Alt+Num1  ')).toBe('Alt+1')
    expect(sanitizeFloatingBallKeymap('Num0')).toBe('0')
    expect(sanitizeFloatingBallKeymap('Num+')).toBe('Num+')
    expect(sanitizeFloatingBallKeymap('鼠标左键')).toBe('')
    expect(sanitizeFloatingBallKeymap('Shift+鼠标左键')).toBe('')
    expect(sanitizeFloatingBallKeymap('鼠标右键')).toBe('鼠标右键')
    expect(sanitizeFloatingBallKeymap('Shift+鼠标右键')).toBe('')
    expect(sanitizeFloatingBallKeymap('Ctrl+鼠标右键')).toBe('')
    expect(sanitizeFloatingBallKeymap('鼠标侧键1')).toBe('鼠标侧键1')

    const sanitized = sanitizeFloatingBallState({
      enabled: true,
      balls: [
        { id: 'b1', name: 'One', keymap: 'F2' },
        { id: 'b2', name: 'Two', keymap: 'F2' },
        { id: 'b3', name: 'Three', keymap: '鼠标右键' },
        { id: 'b4', name: 'Four', keymap: '鼠标右键' },
        { id: 'b5', name: 'Five', keymap: 'Shift+鼠标右键' },
      ],
    })
    expect(sanitized.balls.map((b) => b.keymap)).toEqual(['F2', '', '鼠标右键', '', ''])

    const reassigned = assignFloatingBallKeymap(sanitized.balls, 'b2', 'F2')
    expect(reassigned.map((b) => b.keymap)).toEqual(['', 'F2', '鼠标右键', '', ''])

    const legacyReassigned = assignFloatingBallKeymap(
      [
        { ...sanitized.balls[0], id: 'b1', keymap: 'Alt+Num1' },
        { ...sanitized.balls[1], id: 'b2', keymap: '' },
      ],
      'b2',
      'Alt+1',
    )
    expect(legacyReassigned.map((b) => b.keymap)).toEqual(['', 'Alt+1'])

    const dir = makeTempDir('fb-shortcuts-')
    const mgr = new FloatingBallManager({ profileDataDir: dir })
    const mainOv = createMockOverlay()
    const compOv = createMockOverlay()
    const mainHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')
    const compHandlers = createMockHandlers('https://game.granbluefantasy.jp/#mypage')
    mgr.registerRuntime('default', mainOv.overlay, mainHandlers.handlers)
    mgr.registerRuntime('default::companion:1', compOv.overlay, compHandlers.handlers)

    const ball1Id = mgr.getState().balls[0].id
    mgr.saveCurrentUrl(ball1Id, 'default')
    mgr.updateBall(ball1Id, { keymap: 'F2' })
    mgr.addBall({ name: 'Side', keymap: '鼠标侧键1' })
    const ball2Id = mgr.getState().balls[1].id

    // Reassigning F2 to ball2 clears ball1
    mgr.updateBall(ball2Id, { keymap: 'F2' })
    expect(mgr.getState().balls.map((b) => b.keymap)).toEqual(['', 'F2'])
    // Restore distinct bindings
    mgr.updateBall(ball1Id, { keymap: 'Alt+1' })
    mgr.updateBall(ball2Id, { keymap: '鼠标侧键1' })
    expect(mgr.hasActiveKeymap('Alt+1')).toBe(true)
    expect(mgr.hasActiveKeymap('鼠标侧键1')).toBe(true)

    // Keyboard shortcut navigates the targeted runtime
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')
    const keyEvent = {
      type: 'keyDown' as const,
      key: '1',
      code: 'Digit1',
      alt: true,
      control: false,
      shift: false,
      meta: false,
      location: 0,
      isAutoRepeat: false,
      isComposing: false,
      modifiers: ['alt'],
    }
    expect(mgr.handleBeforeInputEvent(keyEvent, 'shell', 'default')).toBe(false)
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default')).toBe(true)
    expect(mainHandlers.navigated.at(-1)).toBe('https://game.granbluefantasy.jp/#quest/assist')
    expect(compHandlers.navigated).toHaveLength(0)

    // Numpad digit shares the same binding as top-row digit
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')
    expect(
      mgr.handleBeforeInputEvent(
        { ...keyEvent, code: 'Numpad1', location: 3 },
        'game',
        'default',
      ),
    ).toBe(true)
    expect(mainHandlers.navigated.at(-1)).toBe('https://game.granbluefantasy.jp/#quest/assist')

    // Companion window triggers on its own runtime
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default::companion:1')).toBe(true)
    expect(compHandlers.navigated.at(-1)).toBe('https://game.granbluefantasy.jp/#quest/assist')

    // Ignored when input is focused in the game page
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')
    mgr.setGameInputFocused(true, 'default')
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default')).toBe(false)
    mgr.setGameInputFocused(false, 'default')

    // Ignored on external browsing sites
    mainHandlers.setUrl('https://gbf.wiki/Main_Page')
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default')).toBe(false)
    expect(mgr.handleAppCommand('鼠标侧键1', 'default')).toBe(false)
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')

    // Mouse side button triggers empty ball -> emits empty feedback & suppresses app-command + mouseUp
    expect(
      mgr.handleBeforeMouseEvent(
        { type: 'mouseDown', button: 'back' as never, x: 10, y: 10, modifiers: [] },
        'game',
        'default',
      ),
    ).toBe(true)
    expect(mainOv.feedbacks.at(-1)).toMatchObject({ ballId: ball2Id, kind: 'empty' })
    expect(mgr.handleAppCommand('鼠标侧键1', 'default')).toBe(true)
    expect(
      mgr.handleBeforeMouseEvent(
        { type: 'mouseUp', button: 'back' as never, x: 10, y: 10, modifiers: [] },
        'game',
        'default',
      ),
    ).toBe(true)

    // Modified mouse shortcut defers to DOM IPC when before-mouse-event lacks modifiers
    mgr.updateBall(ball2Id, { keymap: 'Shift+鼠标侧键1' })
    const backMouseDownWithoutMods = {
      type: 'mouseDown' as const,
      button: 'back' as never,
      x: 10,
      y: 10,
    }
    expect(mgr.shouldDeferBeforeMouseEvent(backMouseDownWithoutMods, 'game')).toBe(true)
    expect(mgr.shouldDeferBeforeMouseEvent(backMouseDownWithoutMods, 'shell')).toBe(false)
    expect(mgr.handleBeforeMouseEvent(backMouseDownWithoutMods, 'game', 'default')).toBe(false)
    expect(mgr.handleMouseKeymap('Shift+鼠标侧键1', 'game', 'default')).toBe(true)

    // Disabled ball or master switch disables shortcut triggers
    mgr.updateBall(ball1Id, { enabled: false })
    expect(mgr.hasActiveKeymap('Alt+1')).toBe(false)
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default')).toBe(false)
    mgr.updateBall(ball1Id, { enabled: true })
    mgr.updateConfig({ enabled: false })
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default')).toBe(false)
    mgr.updateConfig({ enabled: true })

    // Context menu includes formatted shortcut label
    const buildMenuMock = vi.mocked(Menu.buildFromTemplate)
    buildMenuMock.mockClear()
    const fakeHostWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFocused: () => true,
      focus: vi.fn(),
    } as never
    mgr.registerRuntime('menu-rt', mainOv.overlay, {
      ...mainHandlers.handlers,
      getHostWindow: () => fakeHostWin,
    })
    mgr.showContextMenu(ball1Id, 'menu-rt')
    expect(buildMenuMock).toHaveBeenCalled()
    const template = buildMenuMock.mock.calls.at(-1)![0]
    expect(template.some((item) => typeof item.label === 'string' && item.label.includes('(Alt+1)'))).toBe(
      true,
    )

    // Persists keymaps across reloads
    const reloaded = new FloatingBallManager({ profileDataDir: dir })
    expect(reloaded.getState().balls.find((b) => b.id === ball1Id)?.keymap).toBe('Alt+1')
    expect(reloaded.getState().balls.find((b) => b.id === ball2Id)?.keymap).toBe('Shift+鼠标侧键1')

    mgr.dispose()
    reloaded.dispose()
  })

  it('supports per-ball toolbar displayMode: mixes overlay & toolbar balls, hides overlay when none float, keeps shortcuts active, and routes feedback/menus per ball', () => {
    const dir = makeTempDir('fb-toolbar-mode-')
    const mgr = new FloatingBallManager({ profileDataDir: dir })

    const mainOv = createMockOverlay()
    const mainHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')
    const toastPayloads: Array<{ title: string; message: string }> = []
    const popupToolbarMenu = vi.fn()
    const openFloatingBallSettings = vi.fn()
    const fakeHostWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFocused: () => true,
      focus: vi.fn(),
    } as never

    mgr.registerRuntime('default', mainOv.overlay, {
      ...mainHandlers.handlers,
      getHostWindow: () => fakeHostWin,
      openFloatingBallSettings,
      showToastFeedback: (payload) => {
        toastPayloads.push(payload)
      },
      popupToolbarMenu,
    })

    const ball1Id = mgr.getState().balls[0].id
    mgr.updateBall(ball1Id, { keymap: 'Alt+2' })
    mgr.addBall({ name: 'Co-op' })
    const ball2Id = mgr.getState().balls[1].id

    // Pin ONLY ball1 via its overlay context menu -> ball2 remains floating on overlay
    const buildMenuMock = vi.mocked(Menu.buildFromTemplate)
    buildMenuMock.mockClear()
    mgr.showContextMenu(ball1Id, 'default')
    const overlayMenu = buildMenuMock.mock.calls.at(-1)![0]
    expect(overlayMenu.some((item) => item.label === '重置此悬浮球位置')).toBe(true)
    const pinItem = overlayMenu.find((item) => item.label === '固定到顶栏')
    expect(pinItem).toBeDefined()
    pinItem?.click?.({} as never, undefined, {} as never)

    expect(mgr.getState().balls.find((b) => b.id === ball1Id)?.displayMode).toBe('toolbar')
    expect(mgr.getState().balls.find((b) => b.id === ball2Id)?.displayMode).toBe('overlay')
    // Overlay stays visible because ball2 is still floating
    expect(mainOv.overlay.syncLayout).toHaveBeenLastCalledWith(
      expect.objectContaining({
        visible: true,
      }),
    )

    // Pin ball2 as well -> no overlay balls left, so overlay hides completely
    mgr.updateBall(ball2Id, { displayMode: 'toolbar' })
    expect(mainOv.overlay.syncLayout).toHaveBeenLastCalledWith(
      expect.objectContaining({
        visible: false,
        clipBounds: null,
      }),
    )

    // Empty navigate & save on toolbar ball1 emit toast feedback instead of overlay feedback
    const overlayFeedbackBefore = mainOv.feedbacks.length
    expect(mgr.navigateSaved(ball1Id, 'default')).toEqual({
      ok: false,
      navigated: false,
      reason: 'empty',
    })
    expect(mainOv.feedbacks).toHaveLength(overlayFeedbackBefore)
    expect(toastPayloads.at(-1)).toEqual({
      title: '悬浮球 · #1',
      message: '请先长按顶栏按钮保存当前网页',
    })

    expect(mgr.saveCurrentUrl(ball1Id, 'default').ok).toBe(true)
    expect(mainOv.feedbacks).toHaveLength(overlayFeedbackBefore)
    expect(toastPayloads.at(-1)).toEqual({
      title: '悬浮球 · #1',
      message: '已保存：#quest/assist',
    })

    // Keyboard shortcuts keep working for toolbar-pinned balls
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')
    const keyEvent = {
      type: 'keyDown' as const,
      key: '2',
      code: 'Digit2',
      alt: true,
      control: false,
      shift: false,
      meta: false,
      location: 0,
      isAutoRepeat: false,
      isComposing: false,
      modifiers: ['alt'],
    }
    expect(mgr.handleBeforeInputEvent(keyEvent, 'game', 'default')).toBe(true)
    expect(mainHandlers.navigated.at(-1)).toBe('https://game.granbluefantasy.jp/#quest/assist')

    // Toolbar context menu uses popupToolbarMenu, omits Reset Position, and offers Switch to Overlay
    popupToolbarMenu.mockClear()
    mgr.showContextMenu(ball1Id, 'default', { anchorX: 120, fromToolbar: true })
    expect(popupToolbarMenu).toHaveBeenCalledTimes(1)
    const [toolbarCtxTemplate, ctxAnchorX] = popupToolbarMenu.mock.calls[0]
    expect(ctxAnchorX).toBe(120)
    expect(
      toolbarCtxTemplate.some((item: { label?: string }) => item.label === '重置此悬浮球位置'),
    ).toBe(false)
    expect(
      toolbarCtxTemplate.some((item: { label?: string }) => item.label === '恢复画面悬浮'),
    ).toBe(true)

    // Overflow menu exposes submenus for overflowed toolbar balls (with save current & switch to overlay)
    popupToolbarMenu.mockClear()
    mgr.showToolbarOverflowMenu([ball2Id], 'default', { anchorX: 180 })
    expect(popupToolbarMenu).toHaveBeenCalledTimes(1)
    const [overflowTemplate, overflowAnchorX] = popupToolbarMenu.mock.calls[0]
    expect(overflowAnchorX).toBe(180)
    const ball2Menu = overflowTemplate.find(
      (item: { label?: string; submenu?: unknown }) => item.label === 'Co-op' && Array.isArray(item.submenu),
    )
    expect(ball2Menu).toBeDefined()
    const saveSubItem = ball2Menu.submenu.find(
      (item: { label?: string }) => item.label === '保存当前网页到此按钮',
    )
    expect(saveSubItem).toBeDefined()
    saveSubItem.click()
    expect(mgr.getState().balls.find((b) => b.id === ball2Id)?.savedUrl).toBe(
      'https://game.granbluefantasy.jp/#quest/assist',
    )

    // Persists per-ball displayMode across reloads
    const reloaded = new FloatingBallManager({ profileDataDir: dir })
    expect(reloaded.getState().balls.find((b) => b.id === ball1Id)?.displayMode).toBe('toolbar')
    expect(reloaded.getState().balls.find((b) => b.id === ball2Id)?.displayMode).toBe('toolbar')

    // Clicking Switch to Overlay inside ball2 submenu restores ONLY ball2 to overlay
    const switchOverlayItem = ball2Menu.submenu.find(
      (item: { label?: string }) => item.label === '恢复画面悬浮',
    )
    switchOverlayItem?.click?.()
    expect(mgr.getState().balls.find((b) => b.id === ball2Id)?.displayMode).toBe('overlay')
    expect(mgr.getState().balls.find((b) => b.id === ball1Id)?.displayMode).toBe('toolbar')

    mgr.dispose()
    reloaded.dispose()
  })

  it('supports bare right-click shortcut with gesture deferral, Shift escape hatch, and focus/URL guards', () => {
    const dir = makeTempDir('fb-right-click-')
    let shiftDown = false
    const mgr = new FloatingBallManager({
      profileDataDir: dir,
      isShiftPressed: (mods, fallback) =>
        Boolean(mods?.includes('shift')) || shiftDown || Boolean(fallback),
    })
    const mainOv = createMockOverlay()
    const mainHandlers = createMockHandlers('https://game.granbluefantasy.jp/#quest/assist')
    mgr.registerRuntime('default', mainOv.overlay, mainHandlers.handlers)

    const ballId = mgr.getState().balls[0].id
    mgr.updateBall(ballId, { keymap: '鼠标右键' })
    expect(mgr.hasActiveRightClickKeymap('default')).toBe(true)

    // Empty ball still consumes bare right-click and shows empty feedback toast
    const rightDown = { type: 'mouseDown' as const, button: 'right' as const, x: 10, y: 10 }
    const rightUp = { type: 'mouseUp' as const, button: 'right' as const, x: 10, y: 10 }
    expect(
      mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
        deferRightClickToGesture: false,
      }),
    ).toBe(true)
    expect(mainOv.feedbacks.at(-1)?.kind).toBe('empty')
    expect(mgr.handleBeforeMouseEvent(rightUp, 'game', 'default')).toBe(true)
    expect(mgr.shouldSuppressContextMenu('default')).toBe(true)
    // Consumed once -> second check returns false
    expect(mgr.shouldSuppressContextMenu('default')).toBe(false)

    // Save a URL and move to another game route
    mgr.saveCurrentUrl(ballId, 'default')
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')

    // Gestures disabled: mouseDown immediately navigates and suppresses mouseUp + context menu
    expect(
      mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
        deferRightClickToGesture: false,
      }),
    ).toBe(true)
    expect(mainHandlers.navigated).toEqual(['https://game.granbluefantasy.jp/#quest/assist'])
    expect(mgr.handleBeforeMouseEvent(rightUp, 'game', 'default')).toBe(true)
    expect(mgr.shouldSuppressContextMenu('default')).toBe(true)

    // Gestures enabled: handleBeforeMouseEvent defers to gesture tap callback
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')
    expect(
      mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
        deferRightClickToGesture: true,
      }),
    ).toBe(false)
    expect(mainHandlers.navigated).toHaveLength(1)
    expect(mgr.tryHandleRightClickTap('default')).toBe(true)
    expect(mainHandlers.navigated).toHaveLength(2)

    // Shift escape hatch bypasses both direct mode and gesture tap, and clears stale menu suppression
    expect(mgr.getRightClickGestureState('default')).toBe('active')
    shiftDown = true
    expect(mgr.getRightClickGestureState('default')).toBe('bypass')
    expect(mgr.shouldBypassRightClickGesture('default')).toBe(true)
    expect(
      mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
        deferRightClickToGesture: false,
      }),
    ).toBe(false)
    expect(mgr.tryHandleRightClickTap('default')).toBe(false)
    expect(mgr.shouldSuppressContextMenu('default')).toBe(false)
    shiftDown = false

    // Fallback Shift tracking via before-input-event + resetInputTracking
    mgr.handleBeforeInputEvent(
      {
        type: 'keyDown',
        key: 'Shift',
        code: 'ShiftLeft',
        alt: false,
        control: false,
        shift: true,
        meta: false,
        location: 1,
        isAutoRepeat: false,
        isComposing: false,
        modifiers: ['shift'],
      },
      'game',
      'default',
    )
    expect(mgr.shouldBypassRightClickGesture('default')).toBe(true)
    expect(mgr.tryHandleRightClickTap('default')).toBe(false)
    mgr.resetInputTracking('default')
    expect(mgr.shouldBypassRightClickGesture('default')).toBe(false)

    // Input focus guard yields to native context menu
    mgr.setGameInputFocused(true, 'default')
    expect(mgr.hasActiveRightClickKeymap('default')).toBe(false)
    expect(mgr.getRightClickGestureState('default')).toBe('inactive')
    expect(mgr.tryHandleRightClickTap('default')).toBe(false)
    expect(
      mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
        deferRightClickToGesture: false,
      }),
    ).toBe(false)
    mgr.setGameInputFocused(false, 'default')

    // External non-game URLs, blank tabs, and OAuth login pages all yield to native context menu
    for (const nonGameUrl of [
      'https://gbf.wiki/Main_Page',
      'about:blank',
      '',
      'https://connect.mobage.jp/login',
    ]) {
      mainHandlers.setUrl(nonGameUrl)
      expect(mgr.hasActiveRightClickKeymap('default')).toBe(false)
      expect(mgr.tryHandleRightClickTap('default')).toBe(false)
      expect(
        mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
          deferRightClickToGesture: false,
        }),
      ).toBe(false)
    }
    mainHandlers.setUrl('https://game.granbluefantasy.jp/#mypage')

    // Explicit disableRightClick (used by external companion tabs) never hijacks right-click even on a GBF URL
    expect(
      mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
        disableRightClick: true,
      }),
    ).toBe(false)

    // Holding right-click longer than 450ms in direct mode still suppresses context-menu on mouseUp
    const nowSpy = vi.spyOn(Date, 'now')
    try {
      nowSpy.mockReturnValue(10_000)
      expect(
        mgr.handleBeforeMouseEvent(rightDown, 'game', 'default', {
          deferRightClickToGesture: false,
        }),
      ).toBe(true)
      // Release 700ms later (past the initial 450ms down window, within 10s mouseUp TTL)
      nowSpy.mockReturnValue(10_700)
      expect(mgr.handleBeforeMouseEvent(rightUp, 'game', 'default')).toBe(true)
      nowSpy.mockReturnValue(10_750)
      expect(mgr.shouldSuppressContextMenu('default')).toBe(true)
    } finally {
      nowSpy.mockRestore()
    }

    // Master toggle off yields to native context menu
    mgr.updateConfig({ enabled: false })
    expect(mgr.hasActiveRightClickKeymap('default')).toBe(false)
    expect(mgr.tryHandleRightClickTap('default')).toBe(false)

    mgr.dispose()
  })

  it('sanitizes per-ball size, preset icons, and short text/emoji badges and persists cleanly across reloads', () => {
    // Size clamping and even-step rounding
    expect(FLOATING_BALL_MAX_SIZE_PX).toBe(200)
    expect(sanitizeFloatingBallSize(10)).toBe(FLOATING_BALL_MIN_SIZE_PX)
    expect(sanitizeFloatingBallSize(99)).toBe(100)
    expect(sanitizeFloatingBallSize(128)).toBe(128)
    expect(sanitizeFloatingBallSize(200)).toBe(200)
    expect(sanitizeFloatingBallSize(999)).toBe(FLOATING_BALL_MAX_SIZE_PX)
    expect(sanitizeFloatingBallSize(45)).toBe(46)
    expect(sanitizeFloatingBallSize(52)).toBe(52)
    expect(sanitizeFloatingBallSize(Number.NaN)).toBe(FLOATING_BALL_SIZE_PX)
    expect(resolveFloatingBallSize(undefined)).toBe(FLOATING_BALL_SIZE_PX)

    // Preset icons & SVG shape resolution
    expect(FLOATING_BALL_ICON_IDS).toHaveLength(24)
    expect(sanitizeFloatingBallIcon('star')).toBe('star')
    expect(sanitizeFloatingBallIcon('invalid-icon')).toBe(DEFAULT_FLOATING_BALL_ICON)
    expect(resolveFloatingBallIcon(undefined)).toBe(DEFAULT_FLOATING_BALL_ICON)
    expect(getFloatingBallIconSvgShapes('default')).toBeNull()
    expect(getFloatingBallIconSvgShapes('star')?.length).toBeGreaterThan(0)

    // Short text / Emoji visual-width truncation and control-char filtering
    expect(sanitizeFloatingBallIconText('古战场')).toBe('古')
    expect(sanitizeFloatingBallIconText('  FA95  ')).toBe('FA')
    expect(sanitizeFloatingBallIconText('A古')).toBe('A')
    expect(sanitizeFloatingBallIconText('⚔️🔥')).toBe('⚔️')
    expect(sanitizeFloatingBallIconText('👨‍👩‍👧‍👦🔥')).toBe('👨‍👩‍👧‍👦')
    expect(sanitizeFloatingBallIconText('🏴󠁧󠁢󠁥󠁮󠁧󠁿!')).toBe('🏴󠁧󠁢󠁥󠁮󠁧󠁿')
    expect(sanitizeFloatingBallIconText('\u200B\uFEFF\u202E古')).toBe('古')
    expect(sanitizeFloatingBallIconText('\u200B\u200E\uFEFF')).toBe('')
    expect(sanitizeFloatingBallIconText('\u200D')).toBe('')
    expect(sanitizeFloatingBallIconText('\uFE0F')).toBe('')
    expect(sanitizeFloatingBallIconText('\u200C\u2060\u034F')).toBe('')
    expect(sanitizeFloatingBallIconText(`a${'\u0301'.repeat(40)}`)).toBe('')
    expect(sanitizeFloatingBallIconText('\u0000\n\t 95')).toBe('95')
    expect(sanitizeFloatingBallIconText('   ')).toBe('')

    // Visual precedence: iconText > icon > default
    expect(resolveFloatingBallVisual({})).toEqual({ kind: 'default' })
    expect(resolveFloatingBallVisual({ icon: 'flame' })).toEqual({ kind: 'icon', icon: 'flame' })
    expect(resolveFloatingBallVisual({ icon: 'flame', iconText: 'FA' })).toEqual({
      kind: 'text',
      text: 'FA',
      isCompactTwoChar: true,
    })
    expect(resolveFloatingBallVisual({ iconText: '古' })).toEqual({
      kind: 'text',
      text: '古',
      isCompactTwoChar: false,
    })

    // Sanitize persisted payload: defaults omitted, text clears conflicting icon
    const sanitized = sanitizeFloatingBallState({
      enabled: true,
      balls: [
        {
          id: 'ball-1',
          name: 'Default',
          size: 46,
          icon: 'default',
          iconText: '',
        },
        {
          id: 'ball-2',
          name: 'Raid',
          size: 60,
          icon: 'quest',
          iconText: '古战',
        },
      ],
    })
    expect(sanitized.balls[0]?.size).toBeUndefined()
    expect(sanitized.balls[0]?.icon).toBeUndefined()
    expect(sanitized.balls[0]?.iconText).toBeUndefined()
    expect(sanitized.balls[1]?.size).toBe(60)
    expect(sanitized.balls[1]?.icon).toBeUndefined()
    expect(sanitized.balls[1]?.iconText).toBe('古')

    // Manager addBall / updateBall persistence & mutual exclusivity roundtrip
    const dir = makeTempDir('floating-ball-size-icon-')
    const mgr = new FloatingBallManager({ profileDataDir: dir })
    const added = mgr.addBall({ name: '火团', size: 58, icon: 'flame' })
    const ball2 = added.balls[1]!
    expect(ball2.size).toBe(58)
    expect(ball2.icon).toBe('flame')
    expect(ball2.iconText).toBeUndefined()

    // Setting iconText clears preset icon
    const withText = mgr.updateBall(ball2.id, { iconText: 'FA95' })
    expect(withText.balls[1]?.iconText).toBe('FA')
    expect(withText.balls[1]?.icon).toBeUndefined()

    // Selecting a preset icon clears iconText
    const withIcon = mgr.updateBall(ball2.id, { icon: 'target' })
    expect(withIcon.balls[1]?.icon).toBe('target')
    expect(withIcon.balls[1]?.iconText).toBeUndefined()

    // Resetting size back to default omits size field
    const resetSize = mgr.updateBall(ball2.id, { size: 46 })
    expect(resetSize.balls[1]?.size).toBeUndefined()

    mgr.updateBall(ball2.id, { size: 36, icon: 'star' })
    mgr.flush()
    mgr.dispose()

    const reloaded = new FloatingBallManager({ profileDataDir: dir })
    expect(reloaded.getState().balls[1]?.size).toBe(36)
    expect(reloaded.getState().balls[1]?.icon).toBe('star')
    reloaded.dispose()
  })

  it('sanitizes custom iconImage, enforces image > text > icon > default precedence, and persists safely', () => {
    const validPng = Buffer.alloc(48, 0)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(validPng, 0)
    validPng.writeUInt32BE(13, 8)
    validPng.write('IHDR', 12, 'ascii')
    validPng.writeUInt32BE(64, 16)
    validPng.writeUInt32BE(64, 20)
    const validDataUrl = `data:image/png;base64,${validPng.toString('base64')}`

    // Strict data URL allowlist (PNG/JPEG <= 135k chars, animated GIF <= 700k chars)
    const validGifUrl =
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    expect(sanitizeFloatingBallIconImage(validDataUrl)).toBe(validDataUrl)
    expect(sanitizeFloatingBallIconImage(validGifUrl)).toBe(validGifUrl)
    expect(sanitizeFloatingBallIconImage('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe('')
    expect(sanitizeFloatingBallIconImage('data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=')).toBe('')
    expect(sanitizeFloatingBallIconImage('https://example.com/icon.png')).toBe('')
    expect(sanitizeFloatingBallIconImage('file:///C:/icon.png')).toBe('')
    expect(sanitizeFloatingBallIconImage('data:image/png;base64,===')).toBe('')
    expect(sanitizeFloatingBallIconImage('data:image/png;base64,AAAAAAAAAAAAAA==')).toBe('')
    expect(sanitizeFloatingBallIconImage('data:image/png;base64,AAAAAAAA=AAAAAAA')).toBe('')
    expect(sanitizeFloatingBallIconImage('data:image/png;base64,AAAAAAAAAAAA!AAA')).toBe('')
    expect(sanitizeFloatingBallIconImage(`data:image/png;base64,${'A'.repeat(135_004)}`)).toBe('')
    expect(sanitizeFloatingBallIconImage(`data:image/gif;base64,${'A'.repeat(700_004)}`)).toBe('')

    // Precedence: image > text > icon > default (JPEG -> isOpaque, GIF -> isAnimated)
    expect(
      resolveFloatingBallVisual({
        icon: 'flame',
        iconText: 'FA',
        iconImage: validDataUrl,
      }),
    ).toEqual({ kind: 'image', imageUrl: validDataUrl, isOpaque: false, isAnimated: false })
    expect(resolveFloatingBallVisual({ icon: 'flame' }, validDataUrl)).toEqual({
      kind: 'image',
      imageUrl: validDataUrl,
      isOpaque: false,
      isAnimated: false,
    })
    const validJpegUrl = `data:image/jpeg;base64,${Buffer.alloc(24, 0xff).toString('base64')}`
    expect(resolveFloatingBallVisual({ iconImage: validJpegUrl })).toEqual({
      kind: 'image',
      imageUrl: validJpegUrl,
      isOpaque: true,
      isAnimated: false,
    })
    expect(resolveFloatingBallVisual({ iconImage: validGifUrl })).toEqual({
      kind: 'image',
      imageUrl: validGifUrl,
      isOpaque: false,
      isAnimated: true,
    })

    // Manager setBallIconImage / updateBall mutual exclusivity & persistence
    const dir = makeTempDir('floating-ball-icon-image-')
    const mgr = new FloatingBallManager({ profileDataDir: dir })
    const ballId = mgr.getState().balls[0]!.id

    // Reject missing ball
    expect(mgr.setBallIconImage('missing-ball', validPng)).toMatchObject({
      ok: false,
      errorCode: 'notFound',
    })
    // Reject unsupported payload
    expect(
      mgr.setBallIconImage(ballId, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toMatchObject({
      ok: false,
      errorCode: 'unsupportedFormat',
    })

    // Set preset icon first, then upload image -> image replaces preset icon
    mgr.updateBall(ballId, { icon: 'flame' })
    const setRes = mgr.setBallIconImage(ballId, validPng)
    expect(setRes.ok).toBe(true)
    expect(setRes.state.balls[0]?.iconImage).toBe(validDataUrl)
    expect(setRes.state.balls[0]?.icon).toBeUndefined()
    expect(setRes.state.balls[0]?.iconText).toBeUndefined()

    // Updating unrelated fields preserves iconImage
    const renamed = mgr.updateBall(ballId, { name: '角色图', color: '#38bdf8', size: 54 })
    expect(renamed.balls[0]?.iconImage).toBe(validDataUrl)
    expect(renamed.balls[0]?.name).toBe('角色图')
    expect(renamed.balls[0]?.size).toBe(54)

    // Persists across reload and rejects tampered on-disk base64 headers
    mgr.flush()
    mgr.dispose()
    const reloaded = new FloatingBallManager({ profileDataDir: dir })
    expect(reloaded.getState().balls[0]?.iconImage).toBe(validDataUrl)

    // Setting iconText clears iconImage
    const withText = reloaded.updateBall(ballId, { iconText: '古' })
    expect(withText.balls[0]?.iconText).toBe('古')
    expect(withText.balls[0]?.iconImage).toBeUndefined()

    // Re-set image, then clearing via iconImage: '' falls back to default orb
    reloaded.setBallIconImage(ballId, validPng)
    const cleared = reloaded.updateBall(ballId, { iconImage: '' })
    expect(cleared.balls[0]?.iconImage).toBeUndefined()
    expect(cleared.balls[0]?.icon).toBeUndefined()
    expect(cleared.balls[0]?.iconText).toBeUndefined()

    // Re-set image, then selecting preset icon clears iconImage
    reloaded.setBallIconImage(ballId, validPng)
    const withPreset = reloaded.updateBall(ballId, { icon: 'star' })
    expect(withPreset.balls[0]?.icon).toBe('star')
    expect(withPreset.balls[0]?.iconImage).toBeUndefined()

    // replaceState purifies tampered iconImage while keeping valid ones
    const tampered = `data:image/png;base64,${Buffer.from('not-actually-a-png-payload-1234').toString('base64')}`
    const replaced = reloaded.replaceState({
      enabled: true,
      balls: [
        { id: 'b-valid', name: 'Valid', iconImage: validDataUrl },
        { id: 'b-bad', name: 'Bad', iconImage: tampered },
      ],
    })
    expect(replaced.balls[0]?.iconImage).toBe(validDataUrl)
    expect(replaced.balls[1]?.iconImage).toBeUndefined()

    reloaded.dispose()
  })
})
