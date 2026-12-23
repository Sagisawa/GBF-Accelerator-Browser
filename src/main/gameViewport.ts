import type { Rectangle } from 'electron'
import {
  clampGameZoomFactor,
  DEFAULT_TOP_CHROME_ORDER,
  sanitizeTopChromeOrder,
  type GamePageMetrics,
  type TopChromeOrder,
  type TopChromeTier,
  type WindowBounds,
} from '@shared/types'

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

export const STABLE_GBF_VIEW_MIN_WIDTH = 1280
export const STABLE_MOBILE_GBF_VIEW_WIDTH = 320
export const LOGIN_FALLBACK_CENTER_WIDTH = 760
export const EXTERNAL_PAGE_MIN_CONTENT_WIDTH = 960
export const MAX_OS_MIN_WINDOW_CONTENT_WIDTH = 320
export const WIN11_QUARTER_SNAP_MIN_WORK_AREA_WIDTH = 1920
export const WIN11_SNAP_SLOT_GUTTER_PX = 4
export const WIN11_SNAP_DIVIDER_MIN_WIDTH_OVERHEAD_PX = 28

export const TOP_ADDRESS_BAR_HEIGHT = 34
export const TOP_BOOKMARK_BAR_HEIGHT = 32
export const TOP_CHROME_MIN_REMAINING_GAME_HEIGHT = 120

/**
 * Returns true when running on Windows 11 (NT 10.0 build >= 22000 or major > 10),
 * leaving Windows 10 and non-Windows platforms unaffected.
 */
export function isWindows11Release(platform: NodeJS.Platform, osRelease: string): boolean {
  if (platform !== 'win32') return false
  const parts = osRelease.split('.')
  const major = Number(parts[0])
  const build = Number(parts[2])
  if (!Number.isFinite(major)) return false
  if (major > 10) return true
  return major === 10 && Number.isFinite(build) && build >= 22000
}
/**
 * Windows can only land the window on a handful of outer widths: DWM frame insets and fractional
 * display scaling round differently at every size, so asking for a 480px content width can come
 * back as 481–484. Comparing with a strict `!==` turned that slack into an endless
 * setBounds ↔ resize feedback loop (the window crept larger on its own). Anything within this
 * many pixels is treated as already fitted.
 */
export const WINDOW_FIT_WIDTH_TOLERANCE_PX = 6
export const POST_LOAD_SHRINK_SETTLE_MS = 1000

export interface ReloadMetricsGuardDecision {
  /** Whether the incoming metrics should be applied immediately (false = deferred during reload). */
  applyNow: boolean
  /** Whether window shrinking should be suppressed even if metrics are applied. */
  suppressShrink: boolean
}

/**
 * Guards main/companion windows against transient 320px/empty GamePageMetrics and transient
 * Mobage left-bar drops (`hasMobageBar: false` / `leftOffsetPx: 0`) emitted while a GBF page
 * is reloading or initializing zoom/menubar scripts, deferring them until either the page
 * recovers its pre-reload layout or the post-load settle timer expires.
 */
export class ReloadMetricsGuard {
  private mainFrameLoading = false
  private navigationCommitted = false
  private sawCommittedRecoveredMetrics = false
  private suppressedShrinkWhileLoading = false
  private preReloadMetrics: GamePageMetrics | null = null
  private deferredMetrics: GamePageMetrics | null = null
  private settleTimer: NodeJS.Timeout | null = null
  private readonly settleDelayMs: number
  private readonly onSettled: (committedMetrics: GamePageMetrics | null) => void

  constructor(options: {
    settleDelayMs?: number
    onSettled: (committedMetrics: GamePageMetrics | null) => void
  }) {
    this.settleDelayMs = options.settleDelayMs ?? POST_LOAD_SHRINK_SETTLE_MS
    this.onSettled = options.onSettled
  }

  shouldSuppressShrink(): boolean {
    return this.mainFrameLoading || this.preReloadMetrics !== null || this.settleTimer !== null
  }

  onNavigationStart(currentMetrics: GamePageMetrics): void {
    this.clearSettleTimer()
    this.mainFrameLoading = true
    this.navigationCommitted = false
    this.sawCommittedRecoveredMetrics = false
    this.suppressedShrinkWhileLoading = false
    this.deferredMetrics = null
    if (!this.preReloadMetrics && currentMetrics.hasGameColumn) {
      this.preReloadMetrics = { ...currentMetrics }
    }
  }

  onNavigationCommitted(resetForNonGameUrl: boolean): void {
    this.navigationCommitted = true
    if (resetForNonGameUrl) {
      this.reset()
    }
  }

  onLoadFinished(
    currentMetrics: GamePageMetrics,
    mobageBarVisible: boolean,
    gbfSubmenuVisible: boolean,
    webZoomFactor: number,
    options?: { allowUncommitted?: boolean; mobileViewportMode?: boolean },
  ): void {
    if (!this.mainFrameLoading) {
      return
    }
    if (!this.navigationCommitted && !options?.allowUncommitted) {
      return
    }
    this.mainFrameLoading = false

    if (!this.preReloadMetrics) {
      if (
        this.navigationCommitted ||
        (this.suppressedShrinkWhileLoading && currentMetrics.hasGameColumn)
      ) {
        this.scheduleSettle()
      }
      this.suppressedShrinkWhileLoading = false
      return
    }
    this.suppressedShrinkWhileLoading = false

    const mobileMode = Boolean(options?.mobileViewportMode)
    const currentWidth = currentMetrics.hasGameColumn
      ? computeDesiredClipWidth(
          mobageBarVisible,
          gbfSubmenuVisible,
          currentMetrics,
          webZoomFactor,
          mobileMode,
        )
      : null
    const preReloadWidth = computeDesiredClipWidth(
      mobageBarVisible,
      gbfSubmenuVisible,
      this.preReloadMetrics,
      webZoomFactor,
      mobileMode,
    )
    const alreadyRecovered =
      this.sawCommittedRecoveredMetrics &&
      !this.deferredMetrics &&
      currentWidth !== null &&
      currentWidth >= preReloadWidth - WINDOW_FIT_WIDTH_TOLERANCE_PX &&
      !this.isTransientMobageBarDrop(currentMetrics, mobageBarVisible, mobileMode)

    if (alreadyRecovered) {
      this.preReloadMetrics = null
      this.clearSettleTimer()
      return
    }

    this.scheduleSettle()
  }

  onLoadFailed(): void {
    this.reset()
  }

  evaluateIncomingMetrics(
    next: GamePageMetrics,
    mobageBarVisible: boolean,
    gbfSubmenuVisible: boolean,
    webZoomFactor: number,
    options?: { mobileViewportMode?: boolean },
  ): ReloadMetricsGuardDecision {
    if (!this.preReloadMetrics) {
      const suppressShrink = this.mainFrameLoading || this.settleTimer !== null
      if (this.mainFrameLoading) {
        this.suppressedShrinkWhileLoading = true
      }
      return {
        applyNow: true,
        suppressShrink,
      }
    }

    // Never hold back modal overlays (e.g. auth/payment popups) that require unclipping.
    if (next.hasModalOverlay) {
      this.deferredMetrics = null
      return {
        applyNow: true,
        suppressShrink: true,
      }
    }

    const mobileMode = Boolean(options?.mobileViewportMode)
    const preReloadWidth = computeDesiredClipWidth(
      mobageBarVisible,
      gbfSubmenuVisible,
      this.preReloadMetrics,
      webZoomFactor,
      mobileMode,
    )
    const nextWidth = next.hasGameColumn
      ? computeDesiredClipWidth(mobageBarVisible, gbfSubmenuVisible, next, webZoomFactor, mobileMode)
      : null

    const isTransientShrinkOrEmpty =
      nextWidth === null || nextWidth < preReloadWidth - WINDOW_FIT_WIDTH_TOLERANCE_PX
    const isTransientMobageDrop = this.isTransientMobageBarDrop(
      next,
      mobageBarVisible,
      mobileMode,
    )

    if (isTransientShrinkOrEmpty || isTransientMobageDrop) {
      this.deferredMetrics = { ...next }
      if (!this.mainFrameLoading && !this.settleTimer) {
        this.scheduleSettle()
      }
      return {
        applyNow: false,
        suppressShrink: true,
      }
    }

    this.deferredMetrics = null
    if (this.navigationCommitted) {
      this.sawCommittedRecoveredMetrics = true
      if (!this.mainFrameLoading) {
        this.preReloadMetrics = null
        this.clearSettleTimer()
      }
    }
    return {
      applyNow: true,
      suppressShrink: this.mainFrameLoading,
    }
  }

  reset(): void {
    this.clearSettleTimer()
    this.mainFrameLoading = false
    this.navigationCommitted = false
    this.sawCommittedRecoveredMetrics = false
    this.suppressedShrinkWhileLoading = false
    this.preReloadMetrics = null
    this.deferredMetrics = null
  }

  private isTransientMobageBarDrop(
    metrics: GamePageMetrics,
    mobageBarVisible: boolean,
    mobileMode: boolean,
  ): boolean {
    if (!this.preReloadMetrics || mobageBarVisible || mobileMode) {
      return false
    }
    const hadMobageBar =
      this.preReloadMetrics.hasMobageBar && this.preReloadMetrics.leftOffsetPx > 0
    const hasMobageBar = metrics.hasMobageBar && metrics.leftOffsetPx > 0
    return hadMobageBar && !hasMobageBar
  }

  private scheduleSettle(): void {
    this.clearSettleTimer()
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      const pending = this.deferredMetrics
      this.preReloadMetrics = null
      this.deferredMetrics = null
      this.suppressedShrinkWhileLoading = false
      this.onSettled(pending)
    }, this.settleDelayMs)
  }

  private clearSettleTimer(): void {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer)
      this.settleTimer = null
    }
  }
}

export interface GameViewportInput {
  contentWidth: number
  contentHeight: number
  topBarHeight?: number
  /** Pins gameBounds.height during animated top-chrome transitions to avoid resize churn. */
  pinnedGameHeight?: number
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
  /** Mobile SP mode (e.g. GREE) locks CSS viewport to 320px * webZoomFactor instead of 1280px. */
  mobileViewportMode?: boolean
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
  onboardingActive?: boolean
  mobileViewportMode?: boolean
  metrics: GamePageMetrics
}

export interface WindowSnapCheckInput {
  bounds: WindowBounds
  normalBounds?: WindowBounds | null
  contentBounds?: WindowBounds | null
  workArea: WindowBounds
  platform?: NodeJS.Platform
  /**
   * On macOS, enables edge-anchored & 8px-margin native Window Tiling detection for
   * non-manual-drag resizes (native Window Tiling animations after mouse-up where
   * `inLiveResize` is `true` with `primaryMousePressed === false`, third-party tilers
   * where `inLiveResize` is `false`, or split-divider drags on an already-tiled window).
   */
  allowDarwinEdgeTiling?: boolean
}

export type MacResizeSource = 'external' | 'live' | null

/**
 * Tracks whether a macOS window's recent resize activity originated from OS/external
 * Window Tiling versus a manual floating border drag, eliminating redundant snapped
 * checks and keeping main and companion windows consistent.
 */
export class MacTilingResizeTracker {
  private source: MacResizeSource = null
  private externalTiled = false

  get resizeSource(): MacResizeSource {
    return this.source
  }

  get isExternalTiled(): boolean {
    return this.externalTiled
  }

  shouldAllowEdgeTiling(platform: NodeJS.Platform = process.platform): boolean {
    return platform === 'darwin' && this.source === 'external'
  }

  /**
   * Updates tracker state from a native `resize` observation.
   * Returns `true` when the resize is an active manual border drag (`inLiveResize` with
   * primary mouse button held down).
   */
  onResize(
    inLiveResize: boolean | null,
    primaryMousePressed: boolean,
    checkSnapped: () => boolean,
  ): boolean {
    if (inLiveResize === null) {
      return false
    }
    const isManualBorderDrag = inLiveResize && primaryMousePressed
    if (isManualBorderDrag) {
      if (this.externalTiled) {
        this.source = 'external'
        this.externalTiled = checkSnapped()
        if (!this.externalTiled) {
          this.source = 'live'
        }
      } else {
        this.source = 'live'
        if (checkSnapped()) {
          this.source = 'external'
          this.externalTiled = true
        } else {
          this.externalTiled = false
        }
      }
      return true
    }

    // Native macOS Window Tiling animations set `inLiveResize = YES` after mouse-up
    // (`pressedMouseButtons === 0`), and third-party tilers resize with `inLiveResize = NO`.
    // Keep `source = 'external'` until resize-settle evaluates the final resting bounds.
    this.source = 'external'
    this.externalTiled = checkSnapped()
    return false
  }

  onMove(checkSnapped: () => boolean): void {
    if (this.externalTiled && !checkSnapped()) {
      this.reset()
    }
  }

  onResizeSettled(snapped: boolean, platform: NodeJS.Platform = process.platform): void {
    if (platform === 'darwin' && this.source === 'external') {
      this.externalTiled = snapped
      if (!snapped) {
        this.source = null
      }
    }
  }

  reset(): void {
    this.source = null
    this.externalTiled = false
  }
}

function boundsDiffer(a: WindowBounds, b: WindowBounds, tolerancePx = 4): boolean {
  return (
    Math.abs(a.x - b.x) > tolerancePx ||
    Math.abs(a.y - b.y) > tolerancePx ||
    Math.abs(a.width - b.width) > tolerancePx ||
    Math.abs(a.height - b.height) > tolerancePx
  )
}

export type WindowVerticalSnapBand = 'full' | 'top-half' | 'bottom-half'

/**
 * Classifies whether a window's visible vertical span is tightly snapped to the
 * active workArea's full height or top/bottom half (within 0–3px Snap edge slack).
 */
export function getWindowVerticalSnapBand(
  visible: WindowBounds,
  workArea: WindowBounds,
): WindowVerticalSnapBand | null {
  if (workArea.width <= 0 || workArea.height <= 0) {
    return null
  }
  const workBottom = workArea.y + workArea.height
  const visibleBottom = visible.y + visible.height
  const touchesTopTight = Math.abs(visible.y - workArea.y) <= 3
  const touchesBottomTight = Math.abs(visibleBottom - workBottom) <= 3
  const isHalfHeight = Math.abs(visible.height - workArea.height / 2) <= 16

  if (touchesTopTight && touchesBottomTight) {
    return 'full'
  }
  if (touchesTopTight && isHalfHeight) {
    return 'top-half'
  }
  if (touchesBottomTight && isHalfHeight) {
    return 'bottom-half'
  }
  return null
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

  const touchesTopLoose = Math.abs(visible.y - workArea.y) <= 8
  const touchesBottomLoose = Math.abs(visibleBottom - workBottom) <= 8
  const touchesLeft = Math.abs(visible.x - workArea.x) <= 8
  const touchesRight = Math.abs(visibleRight - workRight) <= 8
  const isHalfHeight = Math.abs(visible.height - workArea.height / 2) <= 16

  // Windows Snap / Snap Groups (including divider-resized splits like 30%/70%) sit flush against
  // the top/bottom/side edges of workArea within 0–3px, whereas floating tall windows leave a
  // visible offset and do not hug the outer screen edge unless aligned to standard Snap columns.
  // Without `allowDarwinEdgeTiling`, macOS stays on strict half/full column alignment so manual
  // floating border drags on compact MacBook displays (e.g. 804px on 805px) still auto-shrink,
  // while `allowDarwinEdgeTiling` handles macOS 15+ arbitrary-width native tiling and 8px margins.
  if (input.platform !== 'darwin') {
    const tightBand = getWindowVerticalSnapBand(visible, workArea)
    if (tightBand !== null && (touchesLeft || touchesRight)) {
      return true
    }
  }

  let darwinTileVerticallyMatched = false
  if (input.platform === 'darwin' && input.allowDarwinEdgeTiling) {
    const topGap = visible.y - workArea.y
    const bottomGap = workBottom - visibleBottom
    const leftGap = visible.x - workArea.x
    const rightGap = workRight - visibleRight
    const inDarwinTileGap = (gap: number): boolean => gap >= -3 && gap <= 10
    const darwinFullHeight =
      inDarwinTileGap(topGap) && inDarwinTileGap(bottomGap) && Math.abs(topGap - bottomGap) <= 6
    const darwinHalfHeight =
      (inDarwinTileGap(topGap) || inDarwinTileGap(bottomGap)) && isHalfHeight
    darwinTileVerticallyMatched = darwinFullHeight || darwinHalfHeight
    if (darwinTileVerticallyMatched && (inDarwinTileGap(leftGap) || inDarwinTileGap(rightGap))) {
      return true
    }
  }

  const verticallySnappedLoose =
    (touchesTopLoose && touchesBottomLoose) ||
    ((touchesTopLoose || touchesBottomLoose) && isHalfHeight) ||
    darwinTileVerticallyMatched
  if (!verticallySnappedLoose) {
    return false
  }

  const snapEdgesX =
    input.platform === 'darwin' && !input.allowDarwinEdgeTiling
      ? [workArea.x, workArea.x + workArea.width / 2, workRight]
      : [
          workArea.x,
          workArea.x + workArea.width / 4,
          workArea.x + workArea.width / 3,
          workArea.x + workArea.width / 2,
          workArea.x + (workArea.width * 2) / 3,
          workArea.x + (workArea.width * 3) / 4,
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

export function computeTopChromeExtraHeight(
  tier: TopChromeTier,
  order: TopChromeOrder = DEFAULT_TOP_CHROME_ORDER,
): number {
  if (tier === 2) return TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT
  if (tier === 1) {
    return sanitizeTopChromeOrder(order) === 'bookmarks-first'
      ? TOP_BOOKMARK_BAR_HEIGHT
      : TOP_ADDRESS_BAR_HEIGHT
  }
  return 0
}

export function computeEffectiveTopChromeTier(input: {
  tier: TopChromeTier
  order?: TopChromeOrder
  contentHeight: number
  titleBarHeight: number
  onboardingActive: boolean
  immersiveHidden: boolean
}): TopChromeTier {
  if (input.onboardingActive || input.immersiveHidden || input.tier === 0) {
    return 0
  }
  const firstRowHeight =
    sanitizeTopChromeOrder(input.order) === 'bookmarks-first'
      ? TOP_BOOKMARK_BAR_HEIGHT
      : TOP_ADDRESS_BAR_HEIGHT
  if (
    input.tier === 2 &&
    input.contentHeight >
      input.titleBarHeight +
        TOP_ADDRESS_BAR_HEIGHT +
        TOP_BOOKMARK_BAR_HEIGHT +
        TOP_CHROME_MIN_REMAINING_GAME_HEIGHT
  ) {
    return 2
  }
  if (
    input.tier >= 1 &&
    input.contentHeight >
      input.titleBarHeight + firstRowHeight + TOP_CHROME_MIN_REMAINING_GAME_HEIGHT
  ) {
    return 1
  }
  return 0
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

const MIN_VISIBLE_TITLEBAR_HEIGHT_PX = 40

/**
 * Clamps persisted window bounds into an active display workArea so windows restored
 * after monitor disconnection or resolution shrinkage remain visible and usable.
 *
 * Vertically, a user-dragged tall window may extend below the bottom of the workArea
 * as long as its titlebar stays visible and draggable within the workArea.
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

  const minVisibleTop = Math.min(workHeight, MIN_VISIBLE_TITLEBAR_HEIGHT_PX)
  const maxVisibleY = workArea.y + Math.max(0, workHeight - minVisibleTop)
  const roundedY =
    typeof savedBounds.y === 'number' && Number.isFinite(savedBounds.y)
      ? Math.round(savedBounds.y)
      : Number.NaN
  const rawY =
    Number.isFinite(roundedY) && roundedY >= workArea.y && roundedY <= maxVisibleY
      ? roundedY
      : Math.round(clampNumber(savedBounds.y, workArea.y, maxY, workArea.y))
  const y = rawY === 0 ? 0 : rawY

  return { x, y, width, height }
}

export function computeDesiredClipWidth(
  mobageBarVisible: boolean,
  gbfSubmenuVisible: boolean,
  metrics: GamePageMetrics,
  webZoomFactor = 1,
  mobileViewportMode = false,
): number {
  const m = applyWebZoomToMetrics(metrics, webZoomFactor)
  if (!m.hasGameColumn) {
    return LOGIN_FALLBACK_CENTER_WIDTH
  }
  if (mobileViewportMode) {
    const z = clampGameZoomFactor(webZoomFactor)
    return Math.max(1, Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * z))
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
  const z = clampGameZoomFactor(input.webZoomFactor ?? 1)
  const m = applyWebZoomToMetrics(input.metrics, z)
  const desiredClipWidth =
    input.mobileViewportMode && m.hasGameColumn
      ? Math.max(1, Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * z))
      : computeDesiredClipWidth(input.mobageBarVisible, input.gbfSubmenuVisible, m)

  if (input.onboardingActive) {
    const minOnboardingWidth = Math.min(input.maxContentWidth, LOGIN_FALLBACK_CENTER_WIDTH)
    const targetContentWidth = Math.min(
      input.maxContentWidth,
      Math.max(minOnboardingWidth, input.currentContentWidth),
    )
    return {
      shouldResizeWidth:
        input.currentContentWidth < minOnboardingWidth - WINDOW_FIT_WIDTH_TOLERANCE_PX,
      targetContentWidth,
      minContentWidth: Math.min(input.maxContentWidth, 420),
      maxRightPanelWidth: input.maxRightWidth,
      effectiveRightWidth: input.rightCollapsed ? 0 : input.rightWidth,
    }
  }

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

export interface OsMinWindowWidthInput {
  workAreaWidth: number
  frameExtraW: number
  planMinContentWidth: number
  leftSidebarWidth: number
  mobageBarVisible: boolean
  webZoomFactor?: number
  mobileViewportMode?: boolean
  onboardingActive?: boolean
  win11SnapDividerCompensation?: boolean
  metrics: GamePageMetrics
}

function resolveOsMinWidthConstraints(input: OsMinWindowWidthInput): {
  safeFrameExtraW: number
  targetMinContentWidth: number
  snapSlotColumnWidth: number | null
} {
  const safeFrameExtraW = Math.max(
    0,
    Math.round(Number.isFinite(input.frameExtraW) ? input.frameExtraW : 0),
  )
  const safePlanMinContent = Math.max(
    1,
    Math.round(Number.isFinite(input.planMinContentWidth) ? input.planMinContentWidth : 1),
  )
  const safeLeftSidebar = Math.max(
    0,
    Math.round(Number.isFinite(input.leftSidebarWidth) ? input.leftSidebarWidth : 0),
  )
  const isCoreGameView =
    !input.onboardingActive && input.metrics.hasGameColumn && !input.metrics.hasModalOverlay
  let targetMinContentWidth: number
  if (isCoreGameView) {
    const coreClipWidth = computeDesiredClipWidth(
      input.mobageBarVisible,
      false,
      input.metrics,
      input.webZoomFactor ?? 1,
      Boolean(input.mobileViewportMode),
    )
    targetMinContentWidth = Math.min(safePlanMinContent, Math.max(1, safeLeftSidebar + coreClipWidth))
  } else {
    targetMinContentWidth = Math.min(safePlanMinContent, MAX_OS_MIN_WINDOW_CONTENT_WIDTH)
  }
  if (!Number.isFinite(input.workAreaWidth) || input.workAreaWidth <= 0) {
    return { safeFrameExtraW, targetMinContentWidth, snapSlotColumnWidth: null }
  }
  const slotDivisor =
    input.workAreaWidth >= WIN11_QUARTER_SNAP_MIN_WORK_AREA_WIDTH ? 4 : 3
  const snapSlotColumnWidth = Math.max(1, Math.floor(input.workAreaWidth / slotDivisor))
  return { safeFrameExtraW, targetMinContentWidth, snapSlotColumnWidth }
}

/**
 * Computes the OS-enforced minimum outer window width for `setMinimumSize`.
 *
 * In-game windows preserve their zoomed core game column width (excluding inline side
 * panels and collapsible GBF `#submenu`), subtracting Windows 11's 28px Snap Group divider
 * overhead so divider drags stop flush at the game column across zoom levels (e.g. 0.75x,
 * 1.0x, 1.25x, 1.5x, 2.0x). The result is strictly capped to the active display's
 * narrowest Win11 Snap Layout slot (`workArea / 4 - 4` for >= 1920px displays with 25%
 * slots, `workArea / 3 - 4` for narrower/high-DPI displays with 3-column slots) so 2/3/4-column
 * Snap Layouts remain reliable on every screen. Non-game/modal/onboarding views stay capped
 * at 320px content width.
 */
export function computeOsMinWindowOuterWidth(input: OsMinWindowWidthInput): number {
  const { safeFrameExtraW, targetMinContentWidth, snapSlotColumnWidth } =
    resolveOsMinWidthConstraints(input)
  const snapDividerOverhead = input.win11SnapDividerCompensation
    ? WIN11_SNAP_DIVIDER_MIN_WIDTH_OVERHEAD_PX
    : 0
  const desiredOuterWidth = Math.max(
    1,
    targetMinContentWidth + safeFrameExtraW - snapDividerOverhead,
  )
  if (snapSlotColumnWidth === null) {
    return desiredOuterWidth
  }
  const snapSlotCapOuterWidth = Math.max(1, snapSlotColumnWidth - WIN11_SNAP_SLOT_GUTTER_PX)
  return Math.max(1, Math.min(desiredOuterWidth, snapSlotCapOuterWidth))
}

/**
 * Computes the uncompensated minimum client/content width (in DIP) for direct Win32 border drags
 * (`WM_SIZING`) on Windows 11.
 *
 * Because `computeOsMinWindowOuterWidth()` subtracts 28px on Windows 11 so passive Snap Group
 * divider resizes land flush on the core game column, dragging this window's own `HTLEFT`/`HTRIGHT`
 * border directly hits the reduced `WM_GETMINMAXINFO.ptMinTrackSize.x` without the OS +28px
 * divider overhead and can clip ~25-28px of the game column. Clamping `WM_SIZING` in `win_snap.node`
 * to this content width keeps direct border drags and passive Snap divider drags aligned without
 * subtracting the 4px Snap Layout validation gutter (preserving full 480px on 1920px@1.5x, 640px on
 * 2560px@2.0x, and 320px on 960px@1.0x), while returning `0` (disabled) outside Windows 11.
 */
export function computeWin11DirectResizeMinContentWidth(input: OsMinWindowWidthInput): number {
  if (!input.win11SnapDividerCompensation) {
    return 0
  }
  const { targetMinContentWidth, snapSlotColumnWidth } = resolveOsMinWidthConstraints(input)
  if (snapSlotColumnWidth === null) {
    return Math.max(1, targetMinContentWidth)
  }
  return Math.max(1, Math.min(targetMinContentWidth, snapSlotColumnWidth))
}

export function computeGameViewportLayout(input: GameViewportInput): GameViewportLayout {
  const z = clampGameZoomFactor(input.webZoomFactor ?? 1)
  const m = applyWebZoomToMetrics(input.metrics, z)
  const desiredClipWidth =
    input.mobileViewportMode && m.hasGameColumn
      ? Math.max(1, Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * z))
      : computeDesiredClipWidth(input.mobageBarVisible, input.gbfSubmenuVisible, m)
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
  const gameHeight =
    typeof input.pinnedGameHeight === 'number' &&
    Number.isFinite(input.pinnedGameHeight) &&
    input.pinnedGameHeight >= height
      ? Math.round(input.pinnedGameHeight)
      : height

  if (!m.hasGameColumn) {
    return {
      clipBounds: { x: centerX, y: topY, width: availableCenterWidth, height },
      gameBounds: { x: 0, y: 0, width: availableCenterWidth, height: gameHeight },
      effectiveRightWidth,
      desiredClipWidth,
    }
  }

  if (input.mobileViewportMode) {
    // Keep SP mode innerWidth fixed at 320 CSS px across zoom & panel transitions so GBF's
    // SP zoom (`innerWidth / 320`) stays 1:1 and window.onresize never triggers reload.
    const mobileStableWidth = Math.max(1, Math.round(STABLE_MOBILE_GBF_VIEW_WIDTH * z))
    const stableGameWidth = m.hasModalOverlay
      ? Math.max(mobileStableWidth, availableCenterWidth)
      : mobileStableWidth
    if (m.hasModalOverlay) {
      return {
        clipBounds: { x: centerX, y: topY, width: availableCenterWidth, height },
        gameBounds: { x: 0, y: 0, width: stableGameWidth, height: gameHeight },
        effectiveRightWidth,
        desiredClipWidth,
      }
    }
    const clipWidth = Math.max(1, Math.min(availableCenterWidth, desiredClipWidth))
    const clipX = centerX + Math.max(0, Math.floor((availableCenterWidth - clipWidth) / 2))
    return {
      clipBounds: { x: clipX, y: topY, width: clipWidth, height },
      gameBounds: { x: 0, y: 0, width: stableGameWidth, height: gameHeight },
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
      gameBounds: { x: cropLeft === 0 ? 0 : -cropLeft, y: 0, width: stableGameWidth, height: gameHeight },
      effectiveRightWidth,
      desiredClipWidth,
    }
  }

  const clipWidth = Math.max(1, Math.min(availableCenterWidth, desiredClipWidth))
  const clipX = centerX + Math.max(0, Math.floor((availableCenterWidth - clipWidth) / 2))

  return {
    clipBounds: { x: clipX, y: topY, width: clipWidth, height },
    gameBounds: { x: cropLeft === 0 ? 0 : -cropLeft, y: 0, width: stableGameWidth, height: gameHeight },
    effectiveRightWidth,
    desiredClipWidth,
  }
}
