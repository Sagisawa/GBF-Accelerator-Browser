import { describe, expect, it } from 'vitest'
import {
  computeGameViewportLayout,
  computeWindowFitPlan,
  DEFAULT_GAME_METRICS,
  sanitizeGamePageMetrics,
  STABLE_GBF_VIEW_MIN_WIDTH,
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
})
