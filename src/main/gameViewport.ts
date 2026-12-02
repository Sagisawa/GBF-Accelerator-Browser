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
  scrollX: 0,
}

export const DEFAULT_AUTO_FIT_HEIGHT_BASELINE_PX = 740

export interface AutoFitHeightZoomInput {
  availableHeight: number
  currentZoom: number
  baselineHeight?: number
  minZoom?: number
  maxZoom?: number
  hysteresisPx?: number
}

/**
 * Computes a target game webZoomFactor that prevents vertical scrollbars on short
 * displays/laptops, using stepped 5% rounding and hysteresis to prevent resize jitter.
 */
export function computeAutoFitZoomForHeight(input: AutoFitHeightZoomInput): number {
  const baseline = Math.max(
    320,
    Math.round(input.baselineHeight ?? DEFAULT_AUTO_FIT_HEIGHT_BASELINE_PX),
  )
  const minZoom = clampGameZoomFactor(input.minZoom ?? 0.5)
  const maxZoom = clampGameZoomFactor(input.maxZoom ?? 1.0)
  const hysteresis = Math.max(0, input.hysteresisPx ?? 12)
  const currentZoom = clampGameZoomFactor(input.currentZoom)

  if (!Number.isFinite(input.availableHeight) || input.availableHeight <= 0) {
    return currentZoom
  }

  if (input.availableHeight >= baseline) {
    if (currentZoom < maxZoom && input.availableHeight < baseline + hysteresis) {
      return currentZoom
    }
    return maxZoom
  }

  const rawZoom = input.availableHeight / baseline
  const stepped = Math.floor(rawZoom * 20) / 20
  const candidate = Math.max(minZoom, Math.min(maxZoom, clampGameZoomFactor(stepped)))

  // Avoid flip-flopping by +/- 1 step when availableHeight sits right on the boundary
  const currentBandHeight = Math.round(currentZoom * baseline)
  if (
    candidate > currentZoom &&
    input.availableHeight < currentBandHeight + hysteresis
  ) {
    return currentZoom
  }

  return candidate
}

export const STABLE_GBF_VIEW_MIN_WIDTH = 1280
export const LOGIN_FALLBACK_CENTER_WIDTH = 760
/**
 * Windows can only land the window on a handful of outer widths: DWM frame insets and fractional
 * display scaling round differently at every size, so asking for a 480px content width can come
 * back as 481–484. Comparing with a strict `!==` turned that slack into an endless
 * setBounds ↔ resize feedback loop (the window crept larger on its own). Anything within this
 * many pixels is treated as already fitted.
 */
export const WINDOW_FIT_WIDTH_TOLERANCE_PX = 6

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
  /** Latched GBF webContents width so transient reload metrics cannot shrink it back. */
  minStableGameWidth?: number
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
  platform?: NodeJS.Platform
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

  const workRight = workArea.x + workArea.width
  const workBottom = workArea.y + workArea.height
  const visibleRight = visible.x + visible.width
  const visibleBottom = visible.y + visible.height

  const touchesTopTight = Math.abs(visible.y - workArea.y) <= 3
  const touchesBottomTight = Math.abs(visibleBottom - workBottom) <= 3
  const touchesTopLoose = Math.abs(visible.y - workArea.y) <= 8
  const touchesBottomLoose = Math.abs(visibleBottom - workBottom) <= 8
  const touchesLeft = Math.abs(visible.x - workArea.x) <= 8
  const touchesRight = Math.abs(visibleRight - workRight) <= 8
  const isHalfHeight = Math.abs(visible.height - workArea.height / 2) <= 16

  // Windows Snap / Snap Groups (including divider-resized splits like 30%/70%) sit flush against
  // the top/bottom/side edges of workArea within 0–3px, whereas floating tall windows leave a
  // visible offset and do not hug the outer screen edge unless aligned to standard Snap columns.
  // macOS window tiling uses standard columns (halves/thirds/full/quarters) and does not have
  // arbitrary-width Snap Group dividers, while MacBook workAreas often clamp default heights
  // to full workArea height (e.g. 804px on 805px); keep darwin on strict column alignment.
  if (input.platform !== 'darwin') {
    if (touchesTopTight && touchesBottomTight && (touchesLeft || touchesRight)) {
      return true
    }
    if ((touchesTopTight || touchesBottomTight) && isHalfHeight && (touchesLeft || touchesRight)) {
      return true
    }
  }

  const verticallySnappedLoose =
    (touchesTopLoose && touchesBottomLoose) ||
    ((touchesTopLoose || touchesBottomLoose) && isHalfHeight)
  if (!verticallySnappedLoose) {
    return false
  }

  const snapEdgesX =
    input.platform === 'darwin'
      ? [workArea.x, workArea.x + workArea.width / 2, workRight]
      : [
          workArea.x,
          workArea.x + workArea.width / 3,
          workArea.x + workArea.width / 2,
          workArea.x + (workArea.width * 2) / 3,
          workRight,
        ]
  const leftEdgeIdx = snapEdgesX.findIndex((edge) => Math.abs(visible.x - edge) <= 16)
  if (leftEdgeIdx < 0) {
    return false
  }
  return snapEdgesX.some(
    (edge, idx) => idx > leftEdgeIdx && Math.abs(visibleRight - edge) <= 16,
  )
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
    scrollX: Math.round(clampNumber(obj.scrollX, 0, 5000, 0)),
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
 * Computes the initial window height on first launch without persisted bounds so compact
 * displays (e.g. 1440p @ 150% = 930px, MacBook = 805px) do not start flush against top/bottom
 * workArea edges and falsely trigger OS Snap height heuristics.
 */
export function computeDefaultWindowHeight(
  workAreaHeight: number,
  minHeight = 640,
  maxHeight = 920,
): number {
  if (!Number.isFinite(workAreaHeight) || workAreaHeight <= 0) {
    return maxHeight
  }
  const safeWorkHeight = Math.max(1, Math.round(workAreaHeight))
  const cappedMax = Math.min(maxHeight, safeWorkHeight)
  const target = Math.round(safeWorkHeight * 0.85)
  return Math.min(cappedMax, Math.max(Math.min(minHeight, safeWorkHeight), target))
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
      shouldResizeWidth:
        m.hasModalOverlay &&
        input.currentContentWidth < targetContentWidth - WINDOW_FIT_WIDTH_TOLERANCE_PX,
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
  const widthDelta = input.currentContentWidth - targetContentWidth

  return {
    shouldResizeWidth: allowShrink
      ? Math.abs(widthDelta) > WINDOW_FIT_WIDTH_TOLERANCE_PX
      : widthDelta < -WINDOW_FIT_WIDTH_TOLERANCE_PX,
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

  if (!m.hasGameColumn) {
    return {
      clipBounds: { x: centerX, y: topY, width: availableCenterWidth, height },
      gameBounds: { x: 0, y: 0, width: availableCenterWidth, height },
      effectiveRightWidth,
      desiredClipWidth,
    }
  }

  // Keep GBF's internal window.innerWidth constant across all sidebar & window width transitions
  // so GBF's window.onresize handler never triggers an unwanted full-page reload.
  const leftBarPx = m.hasMobageBar ? m.leftOffsetPx : 0
  const gameColPx = m.gameWidthPx > 0 ? m.gameWidthPx : Math.round(320 * m.zoom)
  const maxOpenSubmenuPx = m.hasSubmenu ? Math.round(384 * m.zoom) : 0
  const baseStableWidth = Math.max(
    STABLE_GBF_VIEW_MIN_WIDTH,
    Math.round(input.minStableGameWidth ?? STABLE_GBF_VIEW_MIN_WIDTH),
    leftBarPx + gameColPx + maxOpenSubmenuPx,
  )
  const cropLeft = input.mobageBarVisible ? 0 : leftBarPx
  const stableGameWidth = m.hasModalOverlay
    ? Math.max(baseStableWidth, cropLeft + availableCenterWidth)
    : baseStableWidth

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
