import type { Rectangle } from 'electron'
import { clampGameZoomFactor, type GamePageMetrics, type WindowBounds } from '@shared/types'

export const DEFAULT_GAME_METRICS: GamePageMetrics = {
  hasGameColumn: false,
  hasMobageBar: false,
  leftOffsetPx: 0,
  gameWidthPx: 0,
  hasSubmenu: false,
  submenuOpen: false,
  submenuWidthPx: 0,
  hasModalOverlay: false,
  zoom: 1,
}

export const STABLE_GBF_VIEW_MIN_WIDTH = 1280
export const LOGIN_FALLBACK_CENTER_WIDTH = 760

export interface GameViewportInput {
  contentWidth: number
  contentHeight: number
  topBarHeight?: number
  leftSidebarWidth: number
  rightWidth: number
  rightCollapsed: boolean
  splitterWidth: number
  minCenterWidth: number
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  webZoomFactor?: number
  metrics: GamePageMetrics
}

export interface GameViewportLayout {
  clipBounds: Rectangle
  gameBounds: Rectangle
  effectiveRightWidth: number
  desiredClipWidth: number
}

export interface WindowFitInput {
  currentContentWidth: number
  maxContentWidth: number
  leftSidebarWidth: number
  rightWidth: number
  minRightWidth: number
  maxRightWidth: number
  rightCollapsed: boolean
  splitterWidth: number
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  webZoomFactor?: number
  allowShrink?: boolean
  metrics: GamePageMetrics
}

export interface WindowSnapCheckInput {
  bounds: WindowBounds
  normalBounds?: WindowBounds | null
  contentBounds?: WindowBounds | null
  workArea: WindowBounds
}

function boundsDiffer(a: WindowBounds, b: WindowBounds, tolerancePx = 4): boolean {
  return (
    Math.abs(a.x - b.x) > tolerancePx ||
    Math.abs(a.y - b.y) > tolerancePx ||
    Math.abs(a.width - b.width) > tolerancePx ||
    Math.abs(a.height - b.height) > tolerancePx
  )
}

/**
 * Detects whether a non-maximized BrowserWindow is currently arranged via OS Snap
 * (Windows Aero Snap / Snap Assist / Snap Layouts) so auto-shrink never fights OS snapping
 * while still snapping back manual floating border drags.
 */
export function isWindowSnappedToWorkArea(input: WindowSnapCheckInput): boolean {
  if (input.normalBounds && boundsDiffer(input.bounds, input.normalBounds, 4)) {
    return true
  }

  const visible = input.contentBounds ?? input.bounds
  const { workArea } = input
  if (workArea.width <= 0 || workArea.height <= 0) {
    return false
  }

  const touchesTop = Math.abs(visible.y - workArea.y) <= 8
  const touchesBottom =
    Math.abs(visible.y + visible.height - (workArea.y + workArea.height)) <= 8
  if (touchesTop && touchesBottom) {
    return true
  }

  const isHalfHeight = Math.abs(visible.height - workArea.height / 2) <= 16
  if ((touchesTop || touchesBottom) && isHalfHeight) {
    const visibleRight = visible.x + visible.width
    const workRight = workArea.x + workArea.width
    const workMidX = workArea.x + workArea.width / 2
    const alignedHorizontally =
      Math.abs(visible.x - workArea.x) <= 16 ||
      Math.abs(visibleRight - workRight) <= 16 ||
      Math.abs(visible.x - workMidX) <= 16 ||
      Math.abs(visibleRight - workMidX) <= 16
    if (alignedHorizontally) {
      return true
    }
  }

  return false
}

export interface WindowFitPlan {
  shouldResizeWidth: boolean
  targetContentWidth: number
  minContentWidth: number
  maxRightPanelWidth: number
  effectiveRightWidth: number
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(max, Math.max(min, value))
}

export function sanitizeGamePageMetrics(raw: unknown): GamePageMetrics {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_GAME_METRICS }
  }
  const obj = raw as Record<string, unknown>
  return {
    hasGameColumn: Boolean(obj.hasGameColumn),
    hasMobageBar: Boolean(obj.hasMobageBar),
    leftOffsetPx: Math.round(clampNumber(obj.leftOffsetPx, 0, 300, 0)),
    gameWidthPx: Math.round(clampNumber(obj.gameWidthPx, 0, 2000, 0)),
    hasSubmenu: Boolean(obj.hasSubmenu),
    submenuOpen: Boolean(obj.submenuOpen),
    submenuWidthPx: Math.round(clampNumber(obj.submenuWidthPx, 0, 2000, 0)),
    hasModalOverlay: Boolean(obj.hasModalOverlay),
    zoom: clampNumber(obj.zoom, 0.5, 4, 1),
  }
}

/**
 * Scales CSS-pixel measurements reported by gamePreload by Chromium's native webContents
 * zoom factor into Electron DIP coordinates for compositor clipping.
 */
export function applyWebZoomToMetrics(
  metrics: GamePageMetrics,
  webZoomFactor: number,
): GamePageMetrics {
  const z = clampGameZoomFactor(webZoomFactor)
  if (z === 1) {
    return { ...metrics }
  }
  return {
    ...metrics,
    leftOffsetPx: Math.round(metrics.leftOffsetPx * z),
    gameWidthPx: Math.round(metrics.gameWidthPx * z),
    submenuWidthPx: Math.round(metrics.submenuWidthPx * z),
    zoom: Math.round(metrics.zoom * z * 10000) / 10000,
  }
}

/**
 * Computes the effective visual scale of the 320px-base GBF game column
 * combining GBF's in-game Size zoom and Chromium's webZoomFactor.
 */
export function computeGameViewportScale(
  metrics: GamePageMetrics,
  webZoomFactor = 1,
): number {
  const m = applyWebZoomToMetrics(metrics, webZoomFactor)
  if (m.hasGameColumn && m.gameWidthPx > 0) {
    return Math.round(clampNumber(m.gameWidthPx / 320, 0.5, 4, 1) * 100) / 100
  }
  return Math.round(clampNumber(m.zoom, 0.5, 4, 1) * 100) / 100
}

/**
 * Clamps persisted window bounds into an active display workArea so windows restored
 * after monitor disconnection or resolution shrinkage remain visible and usable.
 */
export function clampWindowBoundsToWorkArea(
  savedBounds: WindowBounds,
  workArea: WindowBounds,
  minSize: { width: number; height: number } = { width: 420, height: 360 },
): WindowBounds {
  const workWidth = Math.max(1, Math.round(workArea.width))
  const workHeight = Math.max(1, Math.round(workArea.height))
  const minW = Math.min(workWidth, Math.max(1, Math.round(minSize.width)))
  const minH = Math.min(workHeight, Math.max(1, Math.round(minSize.height)))

  const width = Math.round(
    clampNumber(savedBounds.width, minW, workWidth, Math.min(workWidth, 1080)),
  )
  const height = Math.round(
    clampNumber(savedBounds.height, minH, workHeight, Math.min(workHeight, 840)),
  )

  const maxX = workArea.x + Math.max(0, workWidth - width)
  const maxY = workArea.y + Math.max(0, workHeight - height)
  const x = Math.round(clampNumber(savedBounds.x, workArea.x, maxX, workArea.x))
  const y = Math.round(clampNumber(savedBounds.y, workArea.y, maxY, workArea.y))

  return { x, y, width, height }
}

export function computeDesiredClipWidth(
  mobageBarVisible: boolean,
  gbfSubmenuVisible: boolean,
  metrics: GamePageMetrics,
  webZoomFactor = 1,
): number {
  const m = applyWebZoomToMetrics(metrics, webZoomFactor)
  if (!m.hasGameColumn) {
    return LOGIN_FALLBACK_CENTER_WIDTH
  }
  const leftBarPx = m.hasMobageBar ? m.leftOffsetPx : 0
  const leftVisiblePx = mobageBarVisible ? leftBarPx : 0
  const gameColPx = m.gameWidthPx > 0 ? m.gameWidthPx : Math.round(320 * m.zoom)
  const fallbackSubmenuPx = Math.round((m.submenuOpen ? 384 : 64) * m.zoom)
  const rightVisiblePx =
    gbfSubmenuVisible && m.hasSubmenu
      ? m.submenuWidthPx > 0
        ? m.submenuWidthPx
        : fallbackSubmenuPx
      : 0
  return Math.max(1, leftVisiblePx + gameColPx + rightVisiblePx)
}

export function computeWindowFitPlan(input: WindowFitInput): WindowFitPlan {
  const m = applyWebZoomToMetrics(input.metrics, input.webZoomFactor ?? 1)
  const desiredClipWidth = computeDesiredClipWidth(input.mobageBarVisible, input.gbfSubmenuVisible, m)

  if (!m.hasGameColumn || m.hasModalOverlay) {
    // Allow spacious login/modal views while still preserving full right-pane width when toggled
    const baseCenter = m.hasModalOverlay ? Math.max(desiredClipWidth, 780) : Math.max(LOGIN_FALLBACK_CENTER_WIDTH, desiredClipWidth)
    const rightAlloc = input.rightCollapsed ? 0 : input.splitterWidth + input.rightWidth
    const targetContentWidth = Math.min(input.maxContentWidth, input.leftSidebarWidth + baseCenter + rightAlloc)
    return {
      shouldResizeWidth: m.hasModalOverlay && input.currentContentWidth < targetContentWidth,
      targetContentWidth,
      minContentWidth: Math.min(input.maxContentWidth, 420),
      maxRightPanelWidth: input.maxRightWidth,
      effectiveRightWidth: input.rightCollapsed ? 0 : input.rightWidth,
    }
  }

  const maxRightSpace = Math.max(
    0,
    input.maxContentWidth - input.leftSidebarWidth - desiredClipWidth - input.splitterWidth,
  )
  const maxRightPanelWidth = Math.min(input.maxRightWidth, Math.max(0, maxRightSpace))
  const effectiveRightWidth = input.rightCollapsed
    ? 0
    : maxRightPanelWidth >= input.minRightWidth
      ? Math.min(maxRightPanelWidth, Math.max(input.minRightWidth, input.rightWidth))
      : maxRightPanelWidth

  const rightAlloc =
    input.rightCollapsed || effectiveRightWidth <= 0 ? 0 : input.splitterWidth + effectiveRightWidth

  const targetContentWidth = Math.min(
    input.maxContentWidth,
    input.leftSidebarWidth + desiredClipWidth + rightAlloc,
  )

  const minRightAlloc = input.rightCollapsed
    ? 0
    : maxRightSpace >= input.minRightWidth
      ? input.splitterWidth + input.minRightWidth
      : rightAlloc
  const minContentWidth = Math.min(
    input.maxContentWidth,
    input.leftSidebarWidth + desiredClipWidth + minRightAlloc,
  )

  const allowShrink = input.allowShrink ?? true

  return {
    shouldResizeWidth: allowShrink
      ? input.currentContentWidth !== targetContentWidth
      : input.currentContentWidth < targetContentWidth,
    targetContentWidth,
    minContentWidth,
    maxRightPanelWidth,
    effectiveRightWidth,
  }
}

export function computeGameViewportLayout(input: GameViewportInput): GameViewportLayout {
  const m = applyWebZoomToMetrics(input.metrics, input.webZoomFactor ?? 1)
  const desiredClipWidth = computeDesiredClipWidth(input.mobageBarVisible, input.gbfSubmenuVisible, m)
  const effectiveMinCenter = m.hasGameColumn
    ? Math.max(1, Math.min(desiredClipWidth, input.contentWidth - input.leftSidebarWidth))
    : input.minCenterWidth

  const maxRightForContent = Math.max(
    0,
    input.contentWidth - input.leftSidebarWidth - input.splitterWidth - effectiveMinCenter,
  )
  const effectiveRightWidth = input.rightCollapsed ? 0 : Math.min(input.rightWidth, maxRightForContent)
  const rightAllocation =
    input.rightCollapsed || effectiveRightWidth <= 0 ? 0 : effectiveRightWidth + input.splitterWidth
  const availableCenterWidth = Math.max(1, input.contentWidth - input.leftSidebarWidth - rightAllocation)
  const centerX = input.leftSidebarWidth
  const topY = Math.max(0, Math.round(input.topBarHeight ?? 0))
  const height = Math.max(1, input.contentHeight - topY)

  // Use the same stable webContents width on login/auth pages and game pages.
  // Otherwise the first game-column metrics after OAuth would resize gameView
  // (e.g. 582 -> 1280) and GBF's window.onresize handler reloads the page,
  // which can abort the just-completed login redirect.
  const stableBaseWidth = Math.max(STABLE_GBF_VIEW_MIN_WIDTH, input.contentWidth)

  if (!m.hasGameColumn) {
    return {
      clipBounds: { x: centerX, y: topY, width: availableCenterWidth, height },
      gameBounds: {
        x: -Math.max(0, Math.floor((stableBaseWidth - availableCenterWidth) / 2)),
        y: 0,
        width: stableBaseWidth,
        height,
      },
      effectiveRightWidth,
      desiredClipWidth,
    }
  }

  // Keep GBF's internal window.innerWidth constant across all sidebar & window width transitions
  // so GBF's window.onresize handler never triggers an unwanted full-page reload.
  const leftBarPx = m.hasMobageBar ? m.leftOffsetPx : 0
  const gameColPx = m.gameWidthPx > 0 ? m.gameWidthPx : Math.round(320 * m.zoom)
  const maxOpenSubmenuPx = m.hasSubmenu ? Math.round(384 * m.zoom) : 0
  const stableGameWidth = Math.max(
    STABLE_GBF_VIEW_MIN_WIDTH,
    leftBarPx + gameColPx + maxOpenSubmenuPx,
    input.contentWidth,
  )
  const cropLeft = input.mobageBarVisible ? 0 : leftBarPx

  if (m.hasModalOverlay) {
    return {
      clipBounds: { x: centerX, y: topY, width: availableCenterWidth, height },
      gameBounds: { x: cropLeft === 0 ? 0 : -cropLeft, y: 0, width: stableGameWidth, height },
      effectiveRightWidth,
      desiredClipWidth,
    }
  }

  const clipWidth = Math.max(1, Math.min(availableCenterWidth, desiredClipWidth))
  const clipX = centerX + Math.max(0, Math.floor((availableCenterWidth - clipWidth) / 2))

  return {
    clipBounds: { x: clipX, y: topY, width: clipWidth, height },
    gameBounds: { x: cropLeft === 0 ? 0 : -cropLeft, y: 0, width: stableGameWidth, height },
    effectiveRightWidth,
    desiredClipWidth,
  }
}
