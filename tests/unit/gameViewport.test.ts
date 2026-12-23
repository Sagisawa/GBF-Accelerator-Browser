import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isExternalBrowsingUrl,
  shouldIgnoreGameMetricsForUrls,
  shouldResetGameMetricsForUrl,
} from '../../src/main/gbfDomains'
import {
  applyWebZoomToMetrics,
  clampWindowBoundsToWorkArea,
  computeDefaultWindowHeight,
  computeEffectiveTopChromeTier,
  computeGameViewportLayout,
  computeGameViewportScale,
  computeOsMinWindowOuterWidth,
  computeTopChromeExtraHeight,
  computeWin11DirectResizeMinContentWidth,
  computeWindowFitPlan,
  DEFAULT_GAME_METRICS,
  EXTERNAL_PAGE_MIN_CONTENT_WIDTH,
  getWindowVerticalSnapBand,
  isWindows11Release,
  isWindowSnappedToWorkArea,
  MacTilingResizeTracker,
  MAX_OS_MIN_WINDOW_CONTENT_WIDTH,
  POST_LOAD_SHRINK_SETTLE_MS,
  ReloadMetricsGuard,
  sanitizeGamePageMetrics,
  STABLE_GBF_VIEW_MIN_WIDTH,
  STABLE_MOBILE_GBF_VIEW_WIDTH,
  TOP_ADDRESS_BAR_HEIGHT,
  TOP_BOOKMARK_BAR_HEIGHT,
  WIN11_QUARTER_SNAP_MIN_WORK_AREA_WIDTH,
  WIN11_SNAP_DIVIDER_MIN_WIDTH_OVERHEAD_PX,
} from '../../src/main/gameViewport'
import type { GamePageMetrics } from '../../src/shared/types'

const BASE_METRICS: GamePageMetrics = {
  hasGameColumn: true,
  hasMobageBar: true,
  leftOffsetPx: 64,
  gameWidthPx: 480,
  hasSubmenu: true,
  submenuOpen: false,
  submenuWidthPx: 96,
  hasModalOverlay: false,
  zoom: 1.5,
}

const BASE_INPUT = {
  contentWidth: 942,
  contentHeight: 900,
  leftSidebarWidth: 56,
  rightWidth: 400,
  rightCollapsed: false,
  splitterWidth: 6,
  minCenterWidth: 320,
  mobageBarVisible: false,
  gbfSubmenuVisible: false,
  metrics: BASE_METRICS,
}

describe('gameViewport', () => {
  it('auto-fits window cleanly when opening right pane from narrow collapsed state', () => {
    // Collapsed: 56 + 480 = 536
    const collapsedFit = computeWindowFitPlan({
      currentContentWidth: 536,
      maxContentWidth: 1900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: true,
      splitterWidth: 6,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: BASE_METRICS,
    })
    expect(collapsedFit.targetContentWidth).toBe(536)
    expect(collapsedFit.minContentWidth).toBe(536)
    expect(collapsedFit.shouldResizeWidth).toBe(false)

    // Opening right pane: expands window to 56 + 480 + 6 + 400 = 942 without squeezing Tarou or GBF
    const openFit = computeWindowFitPlan({
      currentContentWidth: 536,
      maxContentWidth: 1900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: false,
      splitterWidth: 6,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: BASE_METRICS,
    })
    expect(openFit.shouldResizeWidth).toBe(true)
    expect(openFit.targetContentWidth).toBe(942)
    expect(openFit.effectiveRightWidth).toBe(400)
    expect(openFit.minContentWidth).toBe(56 + 480 + 6 + 280) // 822
  })

  it('auto-fits window width when toggling Mobage bar and GBF submenu', () => {
    const withMobage = computeWindowFitPlan({
      currentContentWidth: 536,
      maxContentWidth: 1900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: true,
      splitterWidth: 6,
      mobageBarVisible: true,
      gbfSubmenuVisible: false,
      metrics: BASE_METRICS,
    })
    expect(withMobage.targetContentWidth).toBe(536 + 64)

    const withSubmenu = computeWindowFitPlan({
      currentContentWidth: 536,
      maxContentWidth: 1900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: true,
      splitterWidth: 6,
      mobageBarVisible: false,
      gbfSubmenuVisible: true,
      metrics: BASE_METRICS,
    })
    expect(withSubmenu.targetContentWidth).toBe(536 + 96)
  })

  it('clips Mobage 64px left bar and GBF right submenu with zero side black borders', () => {
    const res = computeGameViewportLayout(BASE_INPUT)
    expect(res.effectiveRightWidth).toBe(400)
    expect(res.gameBounds).toEqual({
      x: -64,
      y: 0,
      width: STABLE_GBF_VIEW_MIN_WIDTH,
      height: 900,
    })
    expect(res.clipBounds).toEqual({
      x: 56,
      y: 0,
      width: 480,
      height: 900,
    })
  })

  it('uses measured DIP widths for isLayoutSlide=true, forceWindowSize=1 capture layout', () => {
    const res = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 56 + 320 + 406,
      metrics: {
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 320,
        hasSubmenu: true,
        submenuOpen: false,
        submenuWidthPx: 64,
        hasModalOverlay: false,
        zoom: 1,
      },
    })
    expect(res.gameBounds.x).toBe(-64)
    expect(res.clipBounds.width).toBe(320)
  })

  it('reveals Mobage left bar and GBF submenu without changing gameBounds.width', () => {
    const withMobage = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 942 + 64,
      mobageBarVisible: true,
    })
    expect(withMobage.gameBounds).toEqual({
      x: 0,
      y: 0,
      width: STABLE_GBF_VIEW_MIN_WIDTH,
      height: 900,
    })
    expect(withMobage.clipBounds).toEqual({ x: 56, y: 0, width: 544, height: 900 })

    const withSubmenu = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 942 + 96,
      gbfSubmenuVisible: true,
    })
    expect(withSubmenu.gameBounds).toEqual({
      x: -64,
      y: 0,
      width: STABLE_GBF_VIEW_MIN_WIDTH,
      height: 900,
    })
    expect(withSubmenu.clipBounds).toEqual({ x: 56, y: 0, width: 576, height: 900 })
  })

  it('keeps gameBounds.width constant across collapsed and expanded states to avoid resize reloads', () => {
    const open = computeGameViewportLayout(BASE_INPUT)
    const collapsed = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 536,
      rightCollapsed: true,
    })
    expect(open.gameBounds.width).toBe(STABLE_GBF_VIEW_MIN_WIDTH)
    expect(collapsed.gameBounds.width).toBe(STABLE_GBF_VIEW_MIN_WIDTH)
    expect(collapsed.effectiveRightWidth).toBe(0)
    expect(collapsed.clipBounds).toEqual({ x: 56, y: 0, width: 480, height: 900 })
  })

  it('does not clip non-GBF login pages or active modal overlays', () => {
    const nonGbf = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 1166,
      metrics: DEFAULT_GAME_METRICS,
    })
    expect(nonGbf.clipBounds).toEqual({ x: 56, y: 0, width: 704, height: 900 })
    expect(nonGbf.gameBounds).toEqual({ x: 0, y: 0, width: 704, height: 900 })

    const modal = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 1200,
      metrics: { ...BASE_METRICS, hasModalOverlay: true },
    })
    expect(modal.clipBounds).toEqual({ x: 56, y: 0, width: 738, height: 900 })
    expect(modal.gameBounds).toEqual({
      x: -64,
      y: 0,
      width: STABLE_GBF_VIEW_MIN_WIDTH,
      height: 900,
    })
  })

  it('sanitizes invalid or out-of-range metrics payloads safely', () => {
    expect(sanitizeGamePageMetrics(null)).toEqual(DEFAULT_GAME_METRICS)
    expect(
      sanitizeGamePageMetrics({
        hasGameColumn: 1,
        hasMobageBar: true,
        leftOffsetPx: 999,
        gameWidthPx: -10,
        hasSubmenu: true,
        submenuOpen: false,
        submenuWidthPx: 5000,
        hasModalOverlay: false,
        zoom: Number.NaN,
      }),
    ).toEqual({
      hasGameColumn: true,
      hasMobageBar: true,
      leftOffsetPx: 300,
      gameWidthPx: 0,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 2000,
      hasModalOverlay: false,
      zoom: 1,
      scrollX: 0,
    })
  })

  it('offsets clipBounds vertically for topBarHeight with zero left sidebar width', () => {
    const res = computeGameViewportLayout({
      contentWidth: 886,
      contentHeight: 934,
      topBarHeight: 34,
      leftSidebarWidth: 0,
      rightWidth: 400,
      rightCollapsed: false,
      splitterWidth: 6,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: BASE_METRICS,
    })
    expect(res.clipBounds).toEqual({ x: 0, y: 34, width: 480, height: 900 })
    expect(res.gameBounds).toEqual({
      x: -64,
      y: 0,
      width: STABLE_GBF_VIEW_MIN_WIDTH,
      height: 900,
    })

    const nonGbf = computeGameViewportLayout({
      contentWidth: 480,
      contentHeight: 734,
      topBarHeight: 34,
      leftSidebarWidth: 0,
      rightWidth: 400,
      rightCollapsed: true,
      splitterWidth: 6,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: DEFAULT_GAME_METRICS,
    })
    expect(nonGbf.clipBounds).toEqual({ x: 0, y: 34, width: 480, height: 700 })
    expect(nonGbf.gameBounds).toEqual({ x: 0, y: 0, width: 480, height: 700 })
  })

  it('scales CSS metrics cleanly by webZoomFactor while preserving stable gameBounds.width', () => {
    expect(applyWebZoomToMetrics(BASE_METRICS, 1.0)).toEqual(BASE_METRICS)
    expect(applyWebZoomToMetrics(BASE_METRICS, 0.75)).toEqual({
      ...BASE_METRICS,
      leftOffsetPx: 48,
      gameWidthPx: 360,
      submenuWidthPx: 72,
      zoom: 1.125,
    })
    expect(applyWebZoomToMetrics(BASE_METRICS, 1.25)).toEqual({
      ...BASE_METRICS,
      leftOffsetPx: 80,
      gameWidthPx: 600,
      submenuWidthPx: 120,
      zoom: 1.875,
    })
    expect(applyWebZoomToMetrics(BASE_METRICS, 1.5)).toEqual({
      ...BASE_METRICS,
      leftOffsetPx: 96,
      gameWidthPx: 720,
      submenuWidthPx: 144,
      zoom: 2.25,
    })

    // At 1.25x native zoom, clipWidth scales to 600 DIP and left crop shifts to -80 DIP
    const zoomedOpen = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 56 + 600 + 6 + 400,
      webZoomFactor: 1.25,
    })
    const zoomedCollapsed = computeGameViewportLayout({
      ...BASE_INPUT,
      contentWidth: 56 + 600,
      rightCollapsed: true,
      webZoomFactor: 1.25,
    })
    expect(zoomedOpen.clipBounds.width).toBe(600)
    expect(zoomedOpen.gameBounds.x).toBe(-80)
    expect(zoomedCollapsed.clipBounds.width).toBe(600)
    expect(zoomedCollapsed.gameBounds.x).toBe(-80)
    // Stable width remains identical between open and collapsed so resizeCount === 0
    expect(zoomedOpen.gameBounds.width).toBe(zoomedCollapsed.gameBounds.width)
    expect(zoomedOpen.gameBounds.width).toBe(80 + 600 + 720)
  })

  it('clamps persisted window bounds into workArea after monitor disconnect or shrinkage', () => {
    const primaryWorkArea = { x: 0, y: 0, width: 1920, height: 1040 }

    // Disconnected monitor to the right (x=2500) -> pulled back inside primary workArea
    expect(
      clampWindowBoundsToWorkArea(
        { x: 2500, y: 1200, width: 1000, height: 800 },
        primaryWorkArea,
        { width: 420, height: 360 },
      ),
    ).toEqual({ x: 920, y: 240, width: 1000, height: 800 })

    // Oversized saved window on a smaller laptop screen -> shrunk to workArea and clamped to origin
    expect(
      clampWindowBoundsToWorkArea(
        { x: -120, y: -50, width: 2200, height: 1400 },
        { x: 0, y: 0, width: 1366, height: 728 },
        { width: 420, height: 360 },
      ),
    ).toEqual({ x: 0, y: 0, width: 1366, height: 728 })

    // Tiny saved window respects minSize
    expect(
      clampWindowBoundsToWorkArea(
        { x: 100, y: 100, width: 150, height: 120 },
        primaryWorkArea,
        { width: 420, height: 360 },
      ),
    ).toEqual({ x: 100, y: 100, width: 420, height: 360 })

    // User-dragged tall window keeps y while titlebar remains visible/draggable in workArea
    const tallWorkArea = { x: 0, y: 0, width: 2560, height: 1392 }
    expect(
      clampWindowBoundsToWorkArea(
        { x: 1112, y: 195, width: 320, height: 1391 },
        tallWorkArea,
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 1112, y: 195, width: 320, height: 1391 })

    // Boundary: exactly 40px of top remains visible -> keep y; 39px -> pull back to maxY
    expect(
      clampWindowBoundsToWorkArea(
        { x: 1112, y: 1352, width: 320, height: 1391 },
        tallWorkArea,
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 1112, y: 1352, width: 320, height: 1391 })
    expect(
      clampWindowBoundsToWorkArea(
        { x: 1112, y: 1353, width: 320, height: 1391 },
        tallWorkArea,
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 1112, y: 1, width: 320, height: 1391 })
    // Fractional y rounds before reachability check (avoids 1352.4 -> 1 cliff)
    expect(
      clampWindowBoundsToWorkArea(
        { x: 1112, y: 1352.4, width: 320, height: 1391 },
        tallWorkArea,
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 1112, y: 1352, width: 320, height: 1391 })
    expect(
      clampWindowBoundsToWorkArea(
        { x: 1112, y: 1352.6, width: 320, height: 1391 },
        tallWorkArea,
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 1112, y: 1, width: 320, height: 1391 })

    // Height exceeding workArea shrinks height while keeping reachable y (no cliff at workHeight)
    expect(
      clampWindowBoundsToWorkArea(
        { x: 1112, y: 195, width: 320, height: 1400 },
        tallWorkArea,
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 1112, y: 195, width: 320, height: 1392 })

    // Stacked secondary monitor with negative workArea.y preserves reachable y
    expect(
      clampWindowBoundsToWorkArea(
        { x: 100, y: -900, width: 400, height: 1079 },
        { x: 0, y: -1080, width: 1920, height: 1080 },
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 100, y: -900, width: 400, height: 1079 })

    // Fractional negative and non-finite y normalize to +0 / workArea.y
    const negZeroResult = clampWindowBoundsToWorkArea(
      { x: 100, y: -0.4, width: 400, height: 500 },
      primaryWorkArea,
      { width: 320, height: 400 },
    )
    expect(Object.is(negZeroResult.y, 0)).toBe(true)
    expect(
      clampWindowBoundsToWorkArea(
        { x: 100, y: Number.NaN, width: 400, height: 500 },
        { x: 0, y: 20, width: 1920, height: 1040 },
        { width: 320, height: 400 },
      ),
    ).toEqual({ x: 100, y: 20, width: 400, height: 500 })
  })

  it('preserves wider snapped or manually resized window widths when allowShrink is false', () => {
    // Windows Snap right half on 1920x1080 (contentWidth=960) with right pane collapsed
    const snappedCollapsedFit = computeWindowFitPlan({
      currentContentWidth: 960,
      maxContentWidth: 1900,
      leftSidebarWidth: 0,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: true,
      splitterWidth: 0,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      allowShrink: false,
      metrics: BASE_METRICS,
    })
    expect(snappedCollapsedFit.targetContentWidth).toBe(480)
    expect(snappedCollapsedFit.shouldResizeWidth).toBe(false)

    // Windows Snap right half on 2560x1440 (contentWidth=1280) with right pane open (capped at maxRightWidth=760)
    const snappedWideFit = computeWindowFitPlan({
      currentContentWidth: 1280,
      maxContentWidth: 2540,
      leftSidebarWidth: 0,
      rightWidth: 760,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: false,
      splitterWidth: 0,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      allowShrink: false,
      metrics: BASE_METRICS,
    })
    expect(snappedWideFit.targetContentWidth).toBe(480 + 760)
    expect(snappedWideFit.shouldResizeWidth).toBe(false)

    // Still expands if snapped/resized window becomes narrower than required layout
    const tooNarrowFit = computeWindowFitPlan({
      currentContentWidth: 640,
      maxContentWidth: 1900,
      leftSidebarWidth: 0,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: false,
      splitterWidth: 0,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      allowShrink: false,
      metrics: BASE_METRICS,
    })
    expect(tooNarrowFit.targetContentWidth).toBe(880)
    expect(tooNarrowFit.shouldResizeWidth).toBe(true)

    // Game column centers cleanly inside the snapped 960px area when right pane is collapsed
    const snappedLayout = computeGameViewportLayout({
      contentWidth: 960,
      contentHeight: 1006,
      topBarHeight: 34,
      leftSidebarWidth: 0,
      rightWidth: 400,
      rightCollapsed: true,
      splitterWidth: 0,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: BASE_METRICS,
    })
    expect(snappedLayout.clipBounds).toEqual({
      x: 240,
      y: 34,
      width: 480,
      height: 972,
    })
  })

  it('treats sub-tolerance width drift as already fitted so rounding cannot loop the window', () => {
    const collapsedInput = {
      maxContentWidth: 1900,
      leftSidebarWidth: 0,
      rightWidth: 373,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: true,
      splitterWidth: 0,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: BASE_METRICS,
    }

    // desiredClipWidth is 480; Windows lands on 481–484 because of DWM frame rounding.
    for (const achieved of [480, 481, 483, 484]) {
      const fit = computeWindowFitPlan({ ...collapsedInput, currentContentWidth: achieved })
      expect(fit.targetContentWidth).toBe(480)
      expect(fit.shouldResizeWidth).toBe(false)
    }

    // Snapped / allowShrink=false windows must not be widened for the same slack either.
    expect(
      computeWindowFitPlan({ ...collapsedInput, currentContentWidth: 484, allowShrink: false })
        .shouldResizeWidth,
    ).toBe(false)

    // A genuine deviation still resizes in both directions.
    expect(
      computeWindowFitPlan({ ...collapsedInput, currentContentWidth: 520 }).shouldResizeWidth,
    ).toBe(true)
    expect(
      computeWindowFitPlan({ ...collapsedInput, currentContentWidth: 430 }).shouldResizeWidth,
    ).toBe(true)
  })

  it('distinguishes OS Windows Snap arrangements from manual floating border resizes', () => {
    const workArea = { x: 0, y: 0, width: 1920, height: 1032 }

    // 1. Windows Aero Snap right half (normalBounds keeps pre-snap rect + full workArea height)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 953, y: 0, width: 974, height: 1039 },
        normalBounds: { x: 1120, y: 120, width: 494, height: 820 },
        contentBounds: { x: 960, y: 0, width: 960, height: 1032 },
        workArea,
      }),
    ).toBe(true)

    // 2. Restored full-height snapped window on restart (normalBounds === bounds, spans workArea height)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 953, y: 0, width: 974, height: 1039 },
        normalBounds: { x: 953, y: 0, width: 974, height: 1039 },
        contentBounds: { x: 960, y: 0, width: 960, height: 1032 },
        workArea,
      }),
    ).toBe(true)

    // 3. Windows 11 quarter-screen snap (bottom-right half-height)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 953, y: 516, width: 974, height: 523 },
        normalBounds: { x: 953, y: 516, width: 974, height: 523 },
        contentBounds: { x: 960, y: 516, width: 960, height: 516 },
        workArea,
      }),
    ).toBe(true)

    // 4. Manual floating drag wider (normalBounds matches bounds, floating height < workArea)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1100, y: 120, width: 700, height: 780 },
        normalBounds: { x: 1101, y: 120, width: 700, height: 780 },
        contentBounds: { x: 1107, y: 120, width: 686, height: 773 },
        workArea,
      }),
    ).toBe(false)

    // 5. Tall floating window near workArea height & left edge (e.g. 1440p @ 150% secondary monitor
    //    from user debug report: workArea=1708x930, window=762x929 at x=1709, y=5) must NOT lock
    //    auto-shrink when collapsing the side panel.
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1709, y: 5, width: 762, height: 930 },
        normalBounds: { x: 1709, y: 5, width: 762, height: 930 },
        contentBounds: { x: 1709, y: 5, width: 762, height: 929 },
        workArea: { x: 1707, y: 0, width: 1708, height: 930 },
      }),
    ).toBe(false)

    // 6. Half-height floating window near left edge that does not align to a snap column width
    //    (e.g. y slightly offset from workArea.y)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1709, y: 6, width: 762, height: 465 },
        normalBounds: { x: 1709, y: 6, width: 762, height: 465 },
        contentBounds: { x: 1709, y: 6, width: 762, height: 465 },
        workArea: { x: 1707, y: 0, width: 1708, height: 930 },
      }),
    ).toBe(false)

    // 7. Restored Win11 1/3-column full-height snap layout
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1707, y: 0, width: 569, height: 930 },
        normalBounds: { x: 1707, y: 0, width: 569, height: 930 },
        contentBounds: { x: 1707, y: 0, width: 569, height: 930 },
        workArea: { x: 1707, y: 0, width: 1708, height: 930 },
      }),
    ).toBe(true)

    // 8. Win11 Snap Group right pane resized via divider (from user debug log: 70% right, flush
    //    with top/bottom/right edges at x=763, width=1796 on 2560x1392)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 763, y: 0, width: 1796, height: 1391 },
        normalBounds: { x: 763, y: 0, width: 1796, height: 1391 },
        contentBounds: { x: 763, y: 0, width: 1796, height: 1391 },
        workArea: { x: 0, y: 0, width: 2560, height: 1392 },
        platform: 'win32',
      }),
    ).toBe(true)

    // 9. macOS MacBook (1440x805 workArea) clamps default 920px height to 804px; dragging the
    //    right border to the screen edge at y=30 (x=393, w=1046) must still auto-shrink.
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 393, y: 30, width: 1046, height: 804 },
        normalBounds: { x: 393, y: 30, width: 1046, height: 804 },
        contentBounds: { x: 393, y: 30, width: 1046, height: 804 },
        workArea: { x: 0, y: 30, width: 1440, height: 805 },
        platform: 'darwin',
      }),
    ).toBe(false)

    // 10. macOS standard right-half window tiling still preserves tiled width
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 720, y: 30, width: 720, height: 805 },
        normalBounds: { x: 720, y: 30, width: 720, height: 805 },
        contentBounds: { x: 720, y: 30, width: 720, height: 805 },
        workArea: { x: 0, y: 30, width: 1440, height: 805 },
        platform: 'darwin',
      }),
    ).toBe(true)

    // 11. macOS 1440px MacBook expanded panel clamped to x=480, w=960 (coincidentally 2/3 of
    //     1440px) is not treated as built-in macOS tiling
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 480, y: 30, width: 960, height: 799 },
        normalBounds: { x: 480, y: 30, width: 960, height: 799 },
        contentBounds: { x: 480, y: 30, width: 960, height: 799 },
        workArea: { x: 0, y: 30, width: 1440, height: 799 },
        platform: 'darwin',
      }),
    ).toBe(false)

    // 12. Windows 11 25% | 50% | 25% center 50% column (touches neither left nor right edge)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 473, y: 0, width: 974, height: 1039 },
        normalBounds: { x: 473, y: 0, width: 974, height: 1039 },
        contentBounds: { x: 480, y: 0, width: 960, height: 1032 },
        workArea,
        platform: 'win32',
      }),
    ).toBe(true)

    // 13. Windows 11 25% left and right columns
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: -7, y: 0, width: 494, height: 1039 },
        normalBounds: { x: -7, y: 0, width: 494, height: 1039 },
        contentBounds: { x: 0, y: 0, width: 480, height: 1032 },
        workArea,
        platform: 'win32',
      }),
    ).toBe(true)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1433, y: 0, width: 494, height: 1039 },
        normalBounds: { x: 1433, y: 0, width: 494, height: 1039 },
        contentBounds: { x: 1440, y: 0, width: 480, height: 1032 },
        workArea,
        platform: 'win32',
      }),
    ).toBe(true)

    // 14. darwin still rejects 25%-bounded center 50% columns (strict halves/full only)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 360, y: 30, width: 720, height: 805 },
        normalBounds: { x: 360, y: 30, width: 720, height: 805 },
        contentBounds: { x: 360, y: 30, width: 720, height: 805 },
        workArea: { x: 0, y: 30, width: 1440, height: 805 },
        platform: 'darwin',
      }),
    ).toBe(false)

    // 15. Off-center full-height floating window dragged inward from left edge must NOT match
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 220, y: 0, width: 740, height: 1032 },
        normalBounds: { x: 220, y: 0, width: 740, height: 1032 },
        contentBounds: { x: 220, y: 0, width: 740, height: 1032 },
        workArea,
        platform: 'win32',
      }),
    ).toBe(false)

    // 16. Narrow centered full-height floating GBF window must NOT match
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 720, y: 0, width: 480, height: 1032 },
        normalBounds: { x: 720, y: 0, width: 480, height: 1032 },
        contentBounds: { x: 720, y: 0, width: 480, height: 1032 },
        workArea,
        platform: 'win32',
      }),
    ).toBe(false)
  })

  it('detects macOS native Window Tiling (arbitrary edge splits, 8px margins, and 1/4–3/4 columns) only when allowDarwinEdgeTiling is enabled', () => {
    const macWorkArea = { x: 0, y: 30, width: 1440, height: 794 }

    // 1. User debug-log geometry: right edge-anchored native tiling (x=1076, width=364, y=30/31)
    //    and mid-animation frame (seq 79: x=1000, y=33, width=440, height=797 on workArea y=30, h=797)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1076, y: 30, width: 364, height: 794 },
        normalBounds: { x: 1076, y: 30, width: 364, height: 794 },
        contentBounds: { x: 1076, y: 30, width: 364, height: 794 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1076, y: 31, width: 364, height: 794 },
        normalBounds: { x: 1076, y: 31, width: 364, height: 794 },
        contentBounds: { x: 1076, y: 31, width: 364, height: 794 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1000, y: 33, width: 440, height: 797 },
        normalBounds: { x: 1000, y: 33, width: 440, height: 797 },
        contentBounds: { x: 1000, y: 33, width: 440, height: 797 },
        workArea: { x: 0, y: 30, width: 1440, height: 797 },
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)

    // 2. macOS Sequoia+ default 8px tiling margins (full-height right quarter & top/bottom half)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1072, y: 38, width: 360, height: 778 },
        normalBounds: { x: 1072, y: 38, width: 360, height: 778 },
        contentBounds: { x: 1072, y: 38, width: 360, height: 778 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 1072, y: 38, width: 360, height: 385 },
        normalBounds: { x: 1072, y: 38, width: 360, height: 385 },
        contentBounds: { x: 1072, y: 38, width: 360, height: 385 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)

    // 3. Center 50% (25%|50%|25%) and center 1/3 columns match when allowDarwinEdgeTiling is true
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 360, y: 30, width: 720, height: 794 },
        normalBounds: { x: 360, y: 30, width: 720, height: 794 },
        contentBounds: { x: 360, y: 30, width: 720, height: 794 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 480, y: 30, width: 480, height: 794 },
        normalBounds: { x: 480, y: 30, width: 480, height: 794 },
        contentBounds: { x: 480, y: 30, width: 480, height: 794 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(true)

    // 4. Floating and off-edge windows remain false even with allowDarwinEdgeTiling=true
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 819, y: 144, width: 320, height: 712 },
        normalBounds: { x: 819, y: 144, width: 320, height: 712 },
        contentBounds: { x: 819, y: 144, width: 320, height: 712 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(false)
    expect(
      isWindowSnappedToWorkArea({
        bounds: { x: 500, y: 30, width: 364, height: 794 },
        normalBounds: { x: 500, y: 30, width: 364, height: 794 },
        contentBounds: { x: 500, y: 30, width: 364, height: 794 },
        workArea: macWorkArea,
        platform: 'darwin',
        allowDarwinEdgeTiling: true,
      }),
    ).toBe(false)
  })

  it('tracks macOS resize source transitions cleanly in MacTilingResizeTracker', () => {
    const tracker = new MacTilingResizeTracker()

    // 1. Native tiling animation after mouse-up keeps edge-tiling enabled until settle
    expect(tracker.onResize(true, false, () => false)).toBe(false)
    expect(tracker.shouldAllowEdgeTiling('darwin')).toBe(true)
    expect(tracker.isExternalTiled).toBe(false)
    tracker.onResizeSettled(true, 'darwin')
    expect(tracker.isExternalTiled).toBe(true)

    // 2. Non-snapped external settle clears both externalTiled and edge-tiling source
    tracker.onResizeSettled(false, 'darwin')
    expect(tracker.resizeSource).toBeNull()
    expect(tracker.isExternalTiled).toBe(false)

    // 3. Starting a manual border drag while already on a standard half-tile runs checkSnapped once
    const checkHalfSnap = vi.fn(() => true)
    expect(tracker.onResize(true, true, checkHalfSnap)).toBe(true)
    expect(checkHalfSnap).toHaveBeenCalledTimes(1)
    expect(tracker.resizeSource).toBe('external')
    expect(tracker.isExternalTiled).toBe(true)

    // 4. Moving off-edge unlatches via onMove; manual floating drag stays 'live'
    tracker.onMove(() => false)
    expect(tracker.resizeSource).toBeNull()
    expect(tracker.isExternalTiled).toBe(false)
    expect(tracker.onResize(true, true, () => false)).toBe(true)
    expect(tracker.resizeSource).toBe('live')
    expect(tracker.shouldAllowEdgeTiling('darwin')).toBe(false)
  })

  it('classifies vertical Snap bands tightly without matching offset floating windows', () => {
    const workArea = { x: 0, y: 0, width: 2560, height: 1392 }
    expect(getWindowVerticalSnapBand({ x: 840, y: 0, width: 1000, height: 1391 }, workArea)).toBe(
      'full',
    )
    expect(getWindowVerticalSnapBand({ x: 840, y: 0, width: 1000, height: 696 }, workArea)).toBe(
      'top-half',
    )
    expect(getWindowVerticalSnapBand({ x: 840, y: 696, width: 1000, height: 696 }, workArea)).toBe(
      'bottom-half',
    )
    expect(getWindowVerticalSnapBand({ x: 840, y: 5, width: 1000, height: 1387 }, workArea)).toBe(
      null,
    )
    expect(getWindowVerticalSnapBand({ x: 840, y: 120, width: 1000, height: 745 }, workArea)).toBe(
      null,
    )
  })

  it('resets game metrics only for committed non-GBF navigations (e.g. Steam/DMM/Yahoo OAuth)', () => {
    expect(shouldResetGameMetricsForUrl('https://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(shouldResetGameMetricsForUrl('https://steam.granbluefantasy.com/#authentication')).toBe(
      false,
    )
    expect(shouldResetGameMetricsForUrl('https://gbf.game.mbga.jp/')).toBe(false)
    expect(
      shouldResetGameMetricsForUrl(
        'https://minigame.granbluefantasy.com/event/revival016/minigame.html',
      ),
    ).toBe(true)
    expect(shouldResetGameMetricsForUrl('https://granbluefantasy.com/')).toBe(true)
    expect(shouldResetGameMetricsForUrl('https://steamcommunity.com/openid/login')).toBe(true)
    expect(shouldResetGameMetricsForUrl('https://accounts.dmm.com/service/login/password/')).toBe(
      true,
    )
    expect(shouldResetGameMetricsForUrl('not-a-valid-url')).toBe(true)

    // Fail-closed incoming metrics guard checks both committed and live URLs
    expect(
      shouldIgnoreGameMetricsForUrls(
        'https://minigame.granbluefantasy.com/event/revival016/minigame.html',
        'https://game.granbluefantasy.jp/',
      ),
    ).toBe(true)
    expect(
      shouldIgnoreGameMetricsForUrls(
        'https://game.granbluefantasy.jp/#mypage',
        'https://minigame.granbluefantasy.com/event/revival016/minigame.html',
      ),
    ).toBe(true)
    expect(
      shouldIgnoreGameMetricsForUrls(
        'https://steam.granbluefantasy.com/#mypage',
        'https://steam.granbluefantasy.com/#mypage',
      ),
    ).toBe(false)
    expect(shouldIgnoreGameMetricsForUrls('https://game.granbluefantasy.jp/#mypage', '')).toBe(
      false,
    )
  })

  it('computes effective 320px-base game viewport scale across GBF sizes and web zoom', () => {
    expect(computeGameViewportScale(DEFAULT_GAME_METRICS, 1)).toBe(1)
    expect(
      computeGameViewportScale({ ...BASE_METRICS, gameWidthPx: 320, zoom: 1 }, 1),
    ).toBe(1)
    expect(computeGameViewportScale(BASE_METRICS, 1)).toBe(1.5)
    expect(
      computeGameViewportScale({ ...BASE_METRICS, gameWidthPx: 640, zoom: 2 }, 1),
    ).toBe(2)
    expect(
      computeGameViewportScale({ ...BASE_METRICS, gameWidthPx: 640, zoom: 2 }, 1.25),
    ).toBe(2.5)
  })

  it('keeps gameBounds.width fixed at 1280 when right panel pushes contentWidth above 1280', () => {
    const narrowStart = computeGameViewportLayout({
      contentWidth: 1059,
      contentHeight: 702,
      topBarHeight: 32,
      leftSidebarWidth: 0,
      rightWidth: 739,
      rightCollapsed: false,
      splitterWidth: 0,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: {
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      },
    })
    const zoomedWithWideRight = computeGameViewportLayout({
      contentWidth: 1321,
      contentHeight: 702,
      topBarHeight: 32,
      leftSidebarWidth: 0,
      rightWidth: 739,
      rightCollapsed: false,
      splitterWidth: 0,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: {
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 582,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.81818,
      },
    })
    expect(narrowStart.clipBounds.width).toBe(320)
    expect(narrowStart.gameBounds.width).toBe(STABLE_GBF_VIEW_MIN_WIDTH)
    expect(zoomedWithWideRight.clipBounds.width).toBe(582)
    expect(zoomedWithWideRight.gameBounds.width).toBe(STABLE_GBF_VIEW_MIN_WIDTH)
  })

  it('latches minStableGameWidth across transient reload metrics and keeps modal unclipped', () => {
    const latched = computeGameViewportLayout({
      contentWidth: 1321,
      contentHeight: 702,
      leftSidebarWidth: 0,
      rightWidth: 739,
      rightCollapsed: false,
      splitterWidth: 0,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: {
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 582,
        hasSubmenu: true,
        submenuOpen: false,
        submenuWidthPx: 116,
        hasModalOverlay: false,
        zoom: 1.81818,
      },
    })
    // 64 + 582 + round(384 * 1.81818) = 1344 > 1280
    expect(latched.gameBounds.width).toBe(1344)

    const transientReload = computeGameViewportLayout({
      contentWidth: 1059,
      contentHeight: 702,
      leftSidebarWidth: 0,
      rightWidth: 739,
      rightCollapsed: false,
      splitterWidth: 0,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      minStableGameWidth: latched.gameBounds.width,
      metrics: {
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      },
    })
    expect(transientReload.gameBounds.width).toBe(1344)

    const modalWide = computeGameViewportLayout({
      contentWidth: 1500,
      contentHeight: 900,
      leftSidebarWidth: 56,
      rightWidth: 0,
      rightCollapsed: true,
      splitterWidth: 0,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      metrics: {
        ...BASE_METRICS,
        hasModalOverlay: true,
      },
    })
    expect(modalWide.gameBounds.width).toBeGreaterThanOrEqual(64 + (1500 - 56))
  })
})

describe('computeDefaultWindowHeight', () => {
  it('caps default height at 85% of workArea height while keeping bounds on large and tiny screens', () => {
    expect(computeDefaultWindowHeight(1392)).toBe(920)
    expect(computeDefaultWindowHeight(1080)).toBe(918)
    expect(computeDefaultWindowHeight(1032)).toBe(877)
    expect(computeDefaultWindowHeight(930)).toBe(791)
    expect(computeDefaultWindowHeight(805)).toBe(684)
    expect(computeDefaultWindowHeight(720)).toBe(640)
    expect(computeDefaultWindowHeight(600)).toBe(600)
  })

  it('falls back to maxHeight for invalid workArea heights', () => {
    expect(computeDefaultWindowHeight(0)).toBe(920)
    expect(computeDefaultWindowHeight(-100)).toBe(920)
    expect(computeDefaultWindowHeight(Number.NaN)).toBe(920)
  })
})

describe('scrollX sanitization', () => {
  it('sanitizes read-only scrollX bounds safely', () => {
    expect(sanitizeGamePageMetrics({ hasGameColumn: true, scrollX: 128 }).scrollX).toBe(128)
    expect(sanitizeGamePageMetrics({ hasGameColumn: true, scrollX: -20 }).scrollX).toBe(0)
    expect(sanitizeGamePageMetrics({ hasGameColumn: true, scrollX: 99999 }).scrollX).toBe(5000)
  })
})

describe('computeWindowFitPlan onboarding width', () => {
  it('expands narrow windows to login fallback width while onboarding is active without shrinking wide ones', () => {
    const narrowOnboarding = computeWindowFitPlan({
      currentContentWidth: 480,
      maxContentWidth: 1900,
      leftSidebarWidth: 0,
      rightWidth: 0,
      minRightWidth: 0,
      maxRightWidth: 0,
      rightCollapsed: true,
      splitterWidth: 0,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      onboardingActive: true,
      metrics: BASE_METRICS,
    })
    expect(narrowOnboarding.shouldResizeWidth).toBe(true)
    expect(narrowOnboarding.targetContentWidth).toBe(760)

    const alreadySpacious = computeWindowFitPlan({
      currentContentWidth: 880,
      maxContentWidth: 1900,
      leftSidebarWidth: 0,
      rightWidth: 400,
      minRightWidth: 300,
      maxRightWidth: 960,
      rightCollapsed: false,
      splitterWidth: 0,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      onboardingActive: true,
      metrics: BASE_METRICS,
    })
    expect(alreadySpacious.shouldResizeWidth).toBe(false)
    expect(alreadySpacious.targetContentWidth).toBe(880)
  })
})

describe('ReloadMetricsGuard', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const WIDE_METRICS: GamePageMetrics = {
    hasGameColumn: true,
    hasMobageBar: true,
    leftOffsetPx: 64,
    gameWidthPx: 627,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1.96,
  }

  const TRANSIENT_320_METRICS: GamePageMetrics = {
    hasGameColumn: true,
    hasMobageBar: false,
    leftOffsetPx: 0,
    gameWidthPx: 320,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1,
  }

  it('defers transient 320px/empty metrics across reload and post-load window until width recovers', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    guard.onNavigationStart(WIDE_METRICS)
    guard.onNavigationCommitted(false)

    // Pre-finish transient empty + 320px reports are deferred
    expect(guard.evaluateIncomingMetrics(DEFAULT_GAME_METRICS, false, false, 1)).toEqual({
      applyNow: false,
      suppressShrink: true,
    })
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_METRICS, false, false, 1)).toEqual({
      applyNow: false,
      suppressShrink: true,
    })

    // Page finishes loading before GBF's zoom script finishes (~36ms later)
    guard.onLoadFinished(WIDE_METRICS, false, false, 1)
    expect(guard.shouldSuppressShrink()).toBe(true)

    // Another 320px report arriving right after did-finish-load is still deferred
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_METRICS, false, false, 1)).toEqual({
      applyNow: false,
      suppressShrink: true,
    })

    // 36ms later GBF zoom applies and restores 627px -> clears guard without triggering settle resize
    vi.advanceTimersByTime(36)
    expect(guard.evaluateIncomingMetrics(WIDE_METRICS, false, false, 1)).toEqual({
      applyNow: true,
      suppressShrink: false,
    })
    expect(guard.shouldSuppressShrink()).toBe(false)

    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS + 100)
    expect(onSettled).not.toHaveBeenCalled()
  })

  it('commits deferred smaller metrics after settle delay if user genuinely shrunk GBF size', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    guard.onNavigationStart(WIDE_METRICS)
    guard.onNavigationCommitted(false)
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_METRICS, false, false, 1).applyNow).toBe(
      false,
    )
    guard.onLoadFinished(WIDE_METRICS, false, false, 1)

    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS - 1)
    expect(onSettled).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(onSettled).toHaveBeenCalledWith(TRANSIENT_320_METRICS)
    expect(guard.shouldSuppressShrink()).toBe(false)
  })

  it('allows modal overlays immediately during reload and resets on non-GBF navigation or load failure', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    guard.onNavigationStart(WIDE_METRICS)
    guard.onNavigationCommitted(false)
    expect(
      guard.evaluateIncomingMetrics({ ...TRANSIENT_320_METRICS, hasModalOverlay: true }, false, false, 1),
    ).toEqual({
      applyNow: true,
      suppressShrink: true,
    })

    guard.onNavigationCommitted(true)
    expect(guard.shouldSuppressShrink()).toBe(false)

    guard.onNavigationStart(WIDE_METRICS)
    guard.onLoadFailed()
    expect(guard.shouldSuppressShrink()).toBe(false)
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS + 100)
    expect(onSettled).not.toHaveBeenCalled()
  })

  it('keeps suppressing shrink through post-load settle window on cold start / post-login load (no preReloadMetrics)', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    // Cold start or return from Mobage login: current metrics have no game column yet
    guard.onNavigationStart(DEFAULT_GAME_METRICS)
    guard.onNavigationCommitted(false)

    // First unzoomed 320px metric arrives during load -> shrink suppressed
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_METRICS, false, false, 1)).toEqual({
      applyNow: true,
      suppressShrink: true,
    })

    // did-finish-load arms the settle timer; shrink must remain suppressed until settle expires
    guard.onLoadFinished(TRANSIENT_320_METRICS, false, false, 1)
    expect(guard.shouldSuppressShrink()).toBe(true)

    // Subsequent metric update (e.g. #submenu appearing while still zoom=1) 10ms after did-finish-load
    vi.advanceTimersByTime(10)
    expect(
      guard.evaluateIncomingMetrics({ ...TRANSIENT_320_METRICS, hasSubmenu: true }, false, false, 1),
    ).toEqual({
      applyNow: true,
      suppressShrink: true,
    })

    // After settle expires, onSettled triggers final layout sync and shrink is no longer suppressed
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(onSettled).toHaveBeenCalledWith(null)
    expect(guard.shouldSuppressShrink()).toBe(false)
  })

  it('ignores stale did-finish-load before did-navigate commits, while still cleaning up on aborted did-stop-loading', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    guard.onNavigationStart(WIDE_METRICS)
    // Outgoing document fires did-finish-load before the new navigation commits
    guard.onLoadFinished(WIDE_METRICS, false, false, 1)
    expect(guard.shouldSuppressShrink()).toBe(true)

    // Even if server response takes longer than POST_LOAD_SHRINK_SETTLE_MS, guard must not expire early
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS + 500)
    expect(onSettled).not.toHaveBeenCalled()
    expect(guard.shouldSuppressShrink()).toBe(true)

    // New navigation finally commits and reports transient 320px -> still deferred
    guard.onNavigationCommitted(false)
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_METRICS, false, false, 1)).toEqual({
      applyNow: false,
      suppressShrink: true,
    })
    guard.onLoadFinished(WIDE_METRICS, false, false, 1)
    vi.advanceTimersByTime(36)
    expect(guard.evaluateIncomingMetrics(WIDE_METRICS, false, false, 1)).toEqual({
      applyNow: true,
      suppressShrink: false,
    })
    expect(guard.shouldSuppressShrink()).toBe(false)

    // Aborted navigation (never commits): did-stop-loading (allowUncommitted) cleans up after settle
    guard.onNavigationStart(WIDE_METRICS)
    guard.onLoadFinished(WIDE_METRICS, false, false, 1, { allowUncommitted: true })
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(guard.shouldSuppressShrink()).toBe(false)
  })

  it('defers transient Mobage bar drops on same-width reloads when Mobage bar is hidden until leftOffsetPx recovers', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    const NORMAL_320_WITH_MOBAGE: GamePageMetrics = {
      hasGameColumn: true,
      hasMobageBar: true,
      leftOffsetPx: 64,
      gameWidthPx: 320,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 64,
      hasModalOverlay: false,
      zoom: 1,
    }
    const TRANSIENT_320_NO_MOBAGE: GamePageMetrics = {
      ...NORMAL_320_WITH_MOBAGE,
      hasMobageBar: false,
      leftOffsetPx: 0,
    }

    // Case 1: recovery arrives before did-finish-load (exact refresh race from live logs)
    guard.onNavigationStart(NORMAL_320_WITH_MOBAGE)
    guard.onNavigationCommitted(false)
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_NO_MOBAGE, false, false, 1)).toEqual({
      applyNow: false,
      suppressShrink: true,
    })
    expect(guard.evaluateIncomingMetrics(NORMAL_320_WITH_MOBAGE, false, false, 1)).toEqual({
      applyNow: true,
      suppressShrink: true,
    })
    guard.onLoadFinished(NORMAL_320_WITH_MOBAGE, false, false, 1)
    expect(guard.shouldSuppressShrink()).toBe(false)
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS + 100)
    expect(onSettled).not.toHaveBeenCalled()

    // Case 2: recovery arrives after did-finish-load -> keeps guarding until recovery clears settle timer
    guard.onNavigationStart(NORMAL_320_WITH_MOBAGE)
    guard.onNavigationCommitted(false)
    expect(guard.evaluateIncomingMetrics(TRANSIENT_320_NO_MOBAGE, false, false, 1)).toEqual({
      applyNow: false,
      suppressShrink: true,
    })
    guard.onLoadFinished(NORMAL_320_WITH_MOBAGE, false, false, 1)
    expect(guard.shouldSuppressShrink()).toBe(true)

    vi.advanceTimersByTime(25)
    expect(guard.evaluateIncomingMetrics(NORMAL_320_WITH_MOBAGE, false, false, 1)).toEqual({
      applyNow: true,
      suppressShrink: false,
    })
    expect(guard.shouldSuppressShrink()).toBe(false)
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS + 100)
    expect(onSettled).not.toHaveBeenCalled()
  })

  it('commits genuinely Mobage-bar-free pages after settle delay without blocking non-zero offset fallbacks or mobile SP mode', () => {
    vi.useFakeTimers()
    const onSettled = vi.fn()
    const guard = new ReloadMetricsGuard({ onSettled })

    const NORMAL_320_WITH_MOBAGE: GamePageMetrics = {
      hasGameColumn: true,
      hasMobageBar: true,
      leftOffsetPx: 64,
      gameWidthPx: 320,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    }
    const SLIDE_OPEN_320: GamePageMetrics = {
      ...NORMAL_320_WITH_MOBAGE,
      leftOffsetPx: 220,
    }
    const NO_MOBAGE_320: GamePageMetrics = {
      ...NORMAL_320_WITH_MOBAGE,
      hasMobageBar: false,
      leftOffsetPx: 0,
    }

    // Genuine non-Mobage page (e.g. /maintenance) settles after POST_LOAD_SHRINK_SETTLE_MS
    guard.onNavigationStart(NORMAL_320_WITH_MOBAGE)
    guard.onNavigationCommitted(false)
    expect(guard.evaluateIncomingMetrics(NO_MOBAGE_320, false, false, 1).applyNow).toBe(false)
    guard.onLoadFinished(NORMAL_320_WITH_MOBAGE, false, false, 1)
    vi.advanceTimersByTime(POST_LOAD_SHRINK_SETTLE_MS - 1)
    expect(onSettled).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(onSettled).toHaveBeenCalledWith(NO_MOBAGE_320)
    expect(guard.shouldSuppressShrink()).toBe(false)

    // Non-zero leftOffsetPx fallback (220 -> 64 after slide drawer closes on reload) applies immediately
    guard.onNavigationStart(SLIDE_OPEN_320)
    guard.onNavigationCommitted(false)
    expect(guard.evaluateIncomingMetrics(NORMAL_320_WITH_MOBAGE, false, false, 1)).toEqual({
      applyNow: true,
      suppressShrink: true,
    })
    guard.onLoadFinished(NORMAL_320_WITH_MOBAGE, false, false, 1)
    expect(guard.shouldSuppressShrink()).toBe(false)

    // Mobile SP mode (GREE) never defers missing Mobage bars
    guard.onNavigationStart(NORMAL_320_WITH_MOBAGE)
    guard.onNavigationCommitted(false)
    expect(
      guard.evaluateIncomingMetrics(NO_MOBAGE_320, false, false, 1, { mobileViewportMode: true }),
    ).toEqual({
      applyNow: true,
      suppressShrink: true,
    })
    guard.onLoadFinished(NO_MOBAGE_320, false, false, 1, { mobileViewportMode: true })
    expect(guard.shouldSuppressShrink()).toBe(false)
  })

  it('locks mobile SP viewport to 320px * webZoomFactor across panel transitions and zoom levels without 1280px inflation', () => {
    const spMetrics: GamePageMetrics = {
      hasGameColumn: true,
      hasMobageBar: false,
      leftOffsetPx: 0,
      gameWidthPx: 320,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    }

    const zoomedOut = computeGameViewportLayout({
      contentWidth: 960,
      contentHeight: 900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      rightCollapsed: false,
      splitterWidth: 6,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      webZoomFactor: 1.0,
      minStableGameWidth: 1280,
      mobileViewportMode: true,
      metrics: spMetrics,
    })
    expect(zoomedOut.desiredClipWidth).toBe(STABLE_MOBILE_GBF_VIEW_WIDTH)
    expect(zoomedOut.gameBounds).toEqual({
      x: 0,
      y: 0,
      width: STABLE_MOBILE_GBF_VIEW_WIDTH,
      height: 900,
    })
    expect(zoomedOut.clipBounds.width).toBe(320)

    const zoomedInCollapsed = computeGameViewportLayout({
      contentWidth: 960,
      contentHeight: 900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      rightCollapsed: true,
      splitterWidth: 6,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      webZoomFactor: 1.5,
      mobileViewportMode: true,
      metrics: spMetrics,
    })
    expect(zoomedInCollapsed.desiredClipWidth).toBe(Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * 1.5))
    expect(zoomedInCollapsed.gameBounds.width).toBe(Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * 1.5))
    expect(zoomedInCollapsed.clipBounds.width).toBe(480)

    const fit = computeWindowFitPlan({
      currentContentWidth: 500,
      maxContentWidth: 1900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      minRightWidth: 280,
      maxRightWidth: 760,
      rightCollapsed: false,
      splitterWidth: 6,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      webZoomFactor: 1.25,
      mobileViewportMode: true,
      metrics: spMetrics,
    })
    expect(fit.targetContentWidth).toBe(56 + Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * 1.25) + 6 + 400)

    const modal = computeGameViewportLayout({
      contentWidth: 960,
      contentHeight: 900,
      leftSidebarWidth: 56,
      rightWidth: 400,
      rightCollapsed: true,
      splitterWidth: 6,
      minCenterWidth: 320,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      webZoomFactor: 1.0,
      mobileViewportMode: true,
      metrics: { ...spMetrics, hasModalOverlay: true },
    })
    expect(modal.clipBounds.width).toBe(904)
    expect(modal.gameBounds.width).toBe(904)
  })
})

describe('computeOsMinWindowOuterWidth', () => {
  const metrics320: GamePageMetrics = {
    ...DEFAULT_GAME_METRICS,
    hasGameColumn: true,
    gameWidthPx: 320,
    zoom: 1,
  }

  const metrics480WithSubmenu: GamePageMetrics = {
    ...DEFAULT_GAME_METRICS,
    hasGameColumn: true,
    gameWidthPx: 480,
    hasSubmenu: true,
    submenuOpen: true,
    submenuWidthPx: 384,
    zoom: 1.5,
  }

  it('preserves zoomed core game column width (excluding sidebars and #submenu) within display Snap slot caps', () => {
    expect(MAX_OS_MIN_WINDOW_CONTENT_WIDTH).toBe(320)
    expect(WIN11_QUARTER_SNAP_MIN_WORK_AREA_WIDTH).toBe(1920)

    // 1.0x 320px column on 2560px display: 320 + 14 = 334 (ignores inline side panel in planMinContentWidth)
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 626,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1,
        metrics: metrics320,
      }),
    ).toBe(334)

    // 1.0x 480px column with leftSidebar (44) + #submenu (ignored; hasMobageBar=false): 44 + 480 + 14 = 538 <= 636
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 1170,
        leftSidebarWidth: 44,
        mobageBarVisible: true,
        webZoomFactor: 1,
        metrics: metrics480WithSubmenu,
      }),
    ).toBe(538)

    // 2.0x 320px column (= 640px) on 2560px display clamps to 1/4 Snap slot cap: floor(2560/4) - 4 = 636
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 946,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 2,
        metrics: metrics320,
      }),
    ).toBe(636)

    // 2.0x 480px column (= 960px) on 2560px display clamps to 1/4 Snap slot cap: 636
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 1266,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 2,
        metrics: metrics480WithSubmenu,
      }),
    ).toBe(636)

    // Narrower zoomed core column (< 320px) is preserved (0.75x * 320 + 14 = 254)
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 546,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 0.75,
        metrics: metrics320,
      }),
    ).toBe(254)

    // Mobile SP 1.5x (320 * 1.5 = 480) + 14 = 494 <= 636
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 786,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1.5,
        mobileViewportMode: true,
        metrics: metrics320,
      }),
    ).toBe(494)
  })

  it('caps zoomed minWidth to the narrowest 1/4 (>=1920) or 1/3 (<1920 high-DPI) Win11 Snap slot', () => {
    const expectedByWorkArea: Array<[number, number]> = [
      [2560, 636], // floor(2560 / 4) - 4
      [2048, 508], // floor(2048 / 4) - 4
      [1920, 476], // floor(1920 / 4) - 4
      [1706, 564], // floor(1706 / 3) - 4
      [1536, 508], // floor(1536 / 3) - 4
      [1280, 422], // floor(1280 / 3) - 4
      [960, 316], // floor(960 / 3) - 4
    ]
    for (const [workAreaWidth, expectedCap] of expectedByWorkArea) {
      expect(
        computeOsMinWindowOuterWidth({
          workAreaWidth,
          frameExtraW: 14,
          planMinContentWidth: 1266,
          leftSidebarWidth: 44,
          mobageBarVisible: true,
          webZoomFactor: 2,
          metrics: metrics480WithSubmenu,
        }),
      ).toBe(expectedCap)
    }
  })

  it('caps non-game, modal, and onboarding minWidth at 320px + frameExtraW', () => {
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 420,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        metrics: DEFAULT_GAME_METRICS,
      }),
    ).toBe(334)

    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 420,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        metrics: { ...metrics480WithSubmenu, hasModalOverlay: true },
      }),
    ).toBe(334)

    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 1536,
        frameExtraW: 14,
        planMinContentWidth: 420,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        onboardingActive: true,
        metrics: metrics480WithSubmenu,
      }),
    ).toBe(334)
  })

  it('subtracts Win11 28px Snap Group divider overhead across zoom levels while respecting slot caps', () => {
    expect(WIN11_SNAP_DIVIDER_MIN_WIDTH_OVERHEAD_PX).toBe(28)
    expect(isWindows11Release('win32', '10.0.26200')).toBe(true)
    expect(isWindows11Release('win32', '10.0.22000')).toBe(true)
    expect(isWindows11Release('win32', '11.0.1000')).toBe(true)
    expect(isWindows11Release('win32', '10.0.19045')).toBe(false)
    expect(isWindows11Release('darwin', '24.5.0')).toBe(false)
    expect(isWindows11Release('linux', '6.8.0')).toBe(false)

    // 2560px frameless Win11 across 0.75x / 1.0x / 1.25x / 1.5x / 2.0x -> divider stops flush at exact game width
    for (const [zoom, expectedMin] of [
      [0.75, 212], // +28 = 240
      [1, 292], // +28 = 320
      [1.25, 372], // +28 = 400
      [1.5, 452], // +28 = 480
      [2, 612], // +28 = 640 (<= 636 slot cap)
    ] as const) {
      expect(
        computeOsMinWindowOuterWidth({
          workAreaWidth: 2560,
          frameExtraW: 0,
          planMinContentWidth: Math.round(320 * zoom),
          leftSidebarWidth: 0,
          mobageBarVisible: false,
          webZoomFactor: zoom,
          win11SnapDividerCompensation: true,
          metrics: metrics320,
        }),
      ).toBe(expectedMin)
    }

    // 1920px frameless Win11: 1.5x (452 <= 476) stops flush at 480px; 2.0x (612) clamps to 476px 1/4 slot cap
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 1920,
        frameExtraW: 0,
        planMinContentWidth: 480,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1.5,
        win11SnapDividerCompensation: true,
        metrics: metrics320,
      }),
    ).toBe(452)
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 1920,
        frameExtraW: 0,
        planMinContentWidth: 640,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 2,
        win11SnapDividerCompensation: true,
        metrics: metrics320,
      }),
    ).toBe(476)

    // High-DPI 1280px (1080p@150%) frameless Win11: 1.5x clamps to floor(1280/3) - 4 = 422px so 3-column layouts stay valid
    expect(
      computeOsMinWindowOuterWidth({
        workAreaWidth: 1280,
        frameExtraW: 0,
        planMinContentWidth: 480,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1.5,
        win11SnapDividerCompensation: true,
        metrics: metrics320,
      }),
    ).toBe(422)
  })

  it('computes uncompensated Win11 WM_SIZING direct-resize min content width capped to Snap slots', () => {
    // Inactive (Win10 / macOS / omitted) returns 0 so native WM_SIZING clamp stays disabled
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 1536,
        frameExtraW: 1,
        planMinContentWidth: 320,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        win11SnapDividerCompensation: false,
        metrics: metrics320,
      }),
    ).toBe(0)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 1536,
        frameExtraW: 1,
        planMinContentWidth: 320,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        metrics: metrics320,
      }),
    ).toBe(0)

    // 1080p@125% (1536px workArea, 1/3 column = 512px):
    // 0.75x..1.5x stop flush at exact game width while 2.0x (640px) clamps to 512px
    for (const [zoom, expectedDirectMin] of [
      [0.75, 240],
      [1, 320],
      [1.25, 400],
      [1.5, 480],
      [2, 512],
    ] as const) {
      expect(
        computeWin11DirectResizeMinContentWidth({
          workAreaWidth: 1536,
          frameExtraW: 1,
          planMinContentWidth: Math.round(320 * zoom),
          leftSidebarWidth: 0,
          mobageBarVisible: false,
          webZoomFactor: zoom,
          win11SnapDividerCompensation: true,
          metrics: metrics320,
        }),
      ).toBe(expectedDirectMin)
    }

    // Standard exact-divisor displays preserve full core game width without losing 4px gutter/frame:
    // 1920@1.5x -> 480px (1920/4), 2560@2.0x -> 640px (2560/4), 960@1.0x -> 320px (960/3)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 1920,
        frameExtraW: 2,
        planMinContentWidth: 480,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1.5,
        win11SnapDividerCompensation: true,
        metrics: metrics320,
      }),
    ).toBe(480)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 2560,
        frameExtraW: 2,
        planMinContentWidth: 640,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 2,
        win11SnapDividerCompensation: true,
        metrics: metrics320,
      }),
    ).toBe(640)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 960,
        frameExtraW: 14,
        planMinContentWidth: 320,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1,
        win11SnapDividerCompensation: true,
        metrics: metrics320,
      }),
    ).toBe(320)

    // Excludes collapsible #submenu and inline panel, preserves visible Mobage bar
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 1266,
        leftSidebarWidth: 0,
        mobageBarVisible: true,
        webZoomFactor: 1,
        win11SnapDividerCompensation: true,
        metrics: { ...metrics480WithSubmenu, hasMobageBar: true, leftOffsetPx: 64 },
      }),
    ).toBe(544)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 2560,
        frameExtraW: 14,
        planMinContentWidth: 1266,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        webZoomFactor: 1,
        win11SnapDividerCompensation: true,
        metrics: { ...metrics480WithSubmenu, hasMobageBar: true, leftOffsetPx: 64 },
      }),
    ).toBe(480)

    // Non-game / modal / onboarding stay capped at 320px (or narrow column width on ultra-narrow displays)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 1536,
        frameExtraW: 1,
        planMinContentWidth: 420,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        win11SnapDividerCompensation: true,
        metrics: DEFAULT_GAME_METRICS,
      }),
    ).toBe(320)
    expect(
      computeWin11DirectResizeMinContentWidth({
        workAreaWidth: 900,
        frameExtraW: 14,
        planMinContentWidth: 420,
        leftSidebarWidth: 0,
        mobageBarVisible: false,
        win11SnapDividerCompensation: true,
        metrics: { ...metrics480WithSubmenu, hasModalOverlay: true },
      }),
    ).toBe(300) // floor(900/3) = 300
  })

  it('classifies external browsing URLs while excluding GBF, auth, and non-web schemes', () => {
    expect(EXTERNAL_PAGE_MIN_CONTENT_WIDTH).toBe(960)
    expect(isExternalBrowsingUrl('https://bbs.nga.cn/thread.php')).toBe(true)
    expect(isExternalBrowsingUrl('https://gbf.wiki/Main_Page')).toBe(true)
    expect(isExternalBrowsingUrl('http://localhost:3000/')).toBe(true)

    expect(isExternalBrowsingUrl('https://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(isExternalBrowsingUrl('https://gbf.game.mbga.jp/')).toBe(false)
    expect(isExternalBrowsingUrl('https://steam.granbluefantasy.com/')).toBe(false)

    expect(isExternalBrowsingUrl('https://connect.mobage.jp/login')).toBe(false)
    expect(isExternalBrowsingUrl('https://sp.mbga.jp/_gbf')).toBe(false)
    expect(isExternalBrowsingUrl('https://id.gree.net/login')).toBe(false)
    expect(isExternalBrowsingUrl('https://accounts.dmm.com/service/login')).toBe(false)
    expect(isExternalBrowsingUrl('https://login.yahoo.co.jp/config/login')).toBe(false)

    expect(isExternalBrowsingUrl('about:blank')).toBe(false)
    expect(isExternalBrowsingUrl('javascript:alert(1)')).toBe(false)
    expect(isExternalBrowsingUrl('file:///C:/Windows/win.ini')).toBe(false)
    expect(isExternalBrowsingUrl('not a url')).toBe(false)
  })

  it('computes effective pull-down top chrome tiers (0/1/2), clamps on short windows, and shifts clipBounds.y without changing game width', () => {
    expect(computeTopChromeExtraHeight(0)).toBe(0)
    expect(computeTopChromeExtraHeight(1)).toBe(TOP_ADDRESS_BAR_HEIGHT)
    expect(computeTopChromeExtraHeight(2)).toBe(TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT)

    expect(
      computeEffectiveTopChromeTier({
        tier: 0,
        contentHeight: 1000,
        titleBarHeight: 34,
        onboardingActive: false,
        immersiveHidden: false,
      }),
    ).toBe(0)

    expect(
      computeEffectiveTopChromeTier({
        tier: 1,
        contentHeight: 800,
        titleBarHeight: 34,
        onboardingActive: false,
        immersiveHidden: false,
      }),
    ).toBe(1)

    expect(
      computeEffectiveTopChromeTier({
        tier: 2,
        contentHeight: 800,
        titleBarHeight: 34,
        onboardingActive: false,
        immersiveHidden: false,
      }),
    ).toBe(2)

    // Onboarding or immersive hidden collapses effective tier to 0
    expect(
      computeEffectiveTopChromeTier({
        tier: 2,
        contentHeight: 800,
        titleBarHeight: 34,
        onboardingActive: true,
        immersiveHidden: false,
      }),
    ).toBe(0)
    expect(
      computeEffectiveTopChromeTier({
        tier: 2,
        contentHeight: 800,
        titleBarHeight: 0,
        onboardingActive: false,
        immersiveHidden: true,
      }),
    ).toBe(0)

    // Ultra-short windows gracefully clamp tier 2 -> 1 or 0
    expect(
      computeEffectiveTopChromeTier({
        tier: 2,
        contentHeight: 200,
        titleBarHeight: 34,
        onboardingActive: false,
        immersiveHidden: false,
      }),
    ).toBe(1)
    expect(
      computeEffectiveTopChromeTier({
        tier: 2,
        contentHeight: 170,
        titleBarHeight: 34,
        onboardingActive: false,
        immersiveHidden: false,
      }),
    ).toBe(0)

    const tier0Layout = computeGameViewportLayout({
      ...BASE_INPUT,
      contentHeight: 1000,
      topBarHeight: 34,
    })
    const tier1Layout = computeGameViewportLayout({
      ...BASE_INPUT,
      contentHeight: 1000,
      topBarHeight: 34 + TOP_ADDRESS_BAR_HEIGHT,
    })
    const tier2Layout = computeGameViewportLayout({
      ...BASE_INPUT,
      contentHeight: 1000,
      topBarHeight: 34 + TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT,
    })
    expect(tier1Layout.clipBounds.y).toBe(68)
    expect(tier1Layout.clipBounds.height).toBe(1000 - 68)
    expect(tier1Layout.gameBounds.width).toBe(tier0Layout.gameBounds.width)
    expect(tier2Layout.clipBounds.y).toBe(100)
    expect(tier2Layout.clipBounds.height).toBe(1000 - 100)
    expect(tier2Layout.gameBounds.width).toBe(tier0Layout.gameBounds.width)
    expect(tier2Layout.clipBounds.width).toBe(tier0Layout.clipBounds.width)

    // Pinned gameHeight keeps gameBounds.height stable during animated clip transitions
    const pinnedLayout = computeGameViewportLayout({
      ...BASE_INPUT,
      contentHeight: 1000,
      topBarHeight: 68,
      pinnedGameHeight: 966,
    })
    expect(pinnedLayout.clipBounds.y).toBe(68)
    expect(pinnedLayout.clipBounds.height).toBe(932)
    expect(pinnedLayout.gameBounds.height).toBe(966)

    // Smaller-than-clip pinnedGameHeight is ignored so view never underfills clip
    const clampedPinnedLayout = computeGameViewportLayout({
      ...BASE_INPUT,
      contentHeight: 1000,
      topBarHeight: 50,
      pinnedGameHeight: 800,
    })
    expect(clampedPinnedLayout.gameBounds.height).toBe(950)

    // Bookmarks-first order uses 32px for Tier 1 instead of 34px, and allows 187px window height
    expect(computeTopChromeExtraHeight(0, 'bookmarks-first')).toBe(0)
    expect(computeTopChromeExtraHeight(1, 'bookmarks-first')).toBe(TOP_BOOKMARK_BAR_HEIGHT)
    expect(computeTopChromeExtraHeight(2, 'bookmarks-first')).toBe(
      TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT,
    )
    expect(
      computeEffectiveTopChromeTier({
        tier: 2,
        order: 'bookmarks-first',
        contentHeight: 187, // 34 + 32 + 120 = 186 -> allows Tier 1 bookmarks-first (187 > 186), whereas address-first needed > 188
        titleBarHeight: 34,
        onboardingActive: false,
        immersiveHidden: false,
      }),
    ).toBe(1)
  })
})
