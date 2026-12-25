import type { ToolbarItemId, TopToolbarConfig } from '@shared/toolbar'

export interface ToolbarLayoutMetrics {
  btnPx: number
  leftGapPx: number
  rightGapPx: number
  minDragPx: number
}

export interface TopToolbarLayoutInput {
  /** Measured CSS px width of the inner toolbar area (excluding OS window controls / traffic lights). */
  innerWidth: number
  /** Full viewport CSS px width (aligned with Tailwind responsive button-size breakpoints). */
  viewportWidth: number
  /** Ordered eligible left-zone items (already filtered by availability & visibility mode). */
  leftItems: readonly ToolbarItemId[]
  /** Ordered eligible right-zone items excluding `panel` (handled as right-edge anchor) and `more` (locked). */
  rightItems: readonly ToolbarItemId[]
  /** Whether the user enabled the right-edge tool panel toggle button. */
  showPanelButton: boolean
  /** Number of enabled toolbar-mode floating balls. */
  floatingBallCount: number
  /** Whether the user wants the inline address bar in Row 1 (`addressBarVisible && !hasDedicatedAddressBarRow`). */
  wantsInlineAddressBar: boolean
  /** Transient right-side indicators currently active. */
  hasDownloadPill?: boolean
  hasUpdateBadge?: boolean
  hasScrollXAnomaly?: boolean
  /** Stateful items currently active (e.g. muted, pinned, dimmed) that deserve elevated priority on narrow windows. */
  activeAlertIds?: ReadonlySet<ToolbarItemId>
}

export interface TopToolbarLayoutResult {
  visibleLeftIds: ToolbarItemId[]
  visibleRightIds: ToolbarItemId[]
  showPanelButton: boolean
  /** Exact number of button slots allocated to `ToolbarFloatingBallStrip` (`0` = overflowed into `...` menu). */
  floatingBallMaxSlots: number
  /** Whether all toolbar floating balls were folded out of the toolbar due to tight width. */
  floatingBallsOverflowed: boolean
  /** Ordered list of toolbar item IDs hidden due to narrow width (surfaced at the top of `...` menu). */
  overflowIds: ToolbarItemId[]
  /** True when inline address bar fits alongside both-side draggable gutters. */
  showInlineAddressBar: boolean
  /** True when the compact globe address-bar trigger button fits (used when inline bar cannot fit). */
  showAddressTriggerButton: boolean
  /** True when inline address bar was enabled by the user but even the compact globe button could not fit. */
  addressTriggerOverflowed: boolean
  /** True when the profile pill has enough room to show text label alongside its dot. */
  showProfilePillLabel: boolean
  /** True when the panel toggle has enough room to show its text label. */
  showPanelLabel: boolean
  /** Guaranteed minimum CSS width (px) reserved for the draggable center zone. */
  minDragPx: number
  /** Estimated actual draggable space left (px) after laying out all visible items. */
  estimatedDragPx: number
}

const FLOATING_BALL_DIVIDER_PX = 7
const INLINE_ADDRESS_MIN_WIDTH_PX = 168
const PANEL_LABEL_EXTRA_PX = 38
const PROFILE_PILL_EXTRA_PX = 84
const UPDATE_BADGE_ICON_PX = 28
const UPDATE_BADGE_EXPANDED_PX = 88
const DOWNLOAD_PILL_ICON_PX = 28
const DOWNLOAD_PILL_EXPANDED_PX = 68
const SCROLL_ANOMALY_ICON_PX = 28
const SCROLL_ANOMALY_EXPANDED_PX = 78

/**
 * Resolves discrete button sizing and the guaranteed minimum draggable spacer width.
 * The drag floor scales from 22px (ultra-narrow 320px windows, which yields ~26px of actual
 * blank drag strip once the two 2px inner container gaps are included) up to 32px (>= 440px)
 * so narrow toolbars can fit more pinned icons while still guaranteeing a clean
 * native `-webkit-app-region: drag` grab target.
 */
export function resolveToolbarMetrics(
  innerWidth: number,
  viewportWidth: number,
): ToolbarLayoutMetrics {
  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024
  const safeInner = Number.isFinite(innerWidth) && innerWidth > 0 ? innerWidth : 928

  const btnPx = safeViewport < 360 ? 20 : safeViewport < 420 ? 24 : 28
  const leftGapPx = 2
  const rightGapPx = safeViewport < 420 ? 2 : 4

  let minDragPx = 32
  if (safeInner < 260) {
    minDragPx = 22
  } else if (safeInner < 340) {
    minDragPx = 28
  }

  return { btnPx, leftGapPx, rightGapPx, minDragPx }
}

/**
 * Computes the fallback inner toolbar width from `window.innerWidth` when ResizeObserver
 * has not yet measured the DOM container (initial render / preview / headless tests).
 *
 * Matches the exact chrome overhead of `TopToolbar.vue`:
 * - macOS windowed: `pl-[76px]` + `pr-2` = 84px; fullscreen: `pl-2` + `pr-2` = 16px
 * - Windows/Linux: 3 caption buttons (`3 * (28 + 2) = 90px`) + left padding (`4px` / `6px`)
 *   + header flex gaps & `w-px` divider (`max-[320px]:hidden` in Tailwind v4 hides only `< 320px`)
 */
export function estimateToolbarInnerWidth(
  viewportWidth: number,
  options: { isMac: boolean; isMacWindowed: boolean },
): number {
  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024
  let overhead: number
  if (options.isMac) {
    overhead = options.isMacWindowed ? 84 : 16
  } else if (safeViewport < 291) {
    overhead = 94
  } else if (safeViewport < 320) {
    overhead = 96
  } else if (safeViewport < 420) {
    overhead = 99
  } else {
    overhead = 105
  }
  return Math.max(0, safeViewport - overhead)
}

function floatingBallStripWidthPx(slots: number, btnPx: number, leftGapPx: number): number {
  if (slots <= 0) return 0
  return FLOATING_BALL_DIVIDER_PX + slots * btnPx + Math.max(0, slots - 1) * leftGapPx + leftGapPx
}

function getDesiredFloatingBallCap(viewportWidth: number): number {
  if (viewportWidth < 420) return 2
  if (viewportWidth < 560) return 3
  if (viewportWidth < 720) return 4
  return 6
}

/**
 * Pure deterministic pixel-budget layout solver for `TopToolbar`.
 *
 * Guarantees that left + right buttons, floating balls, and inline address bar NEVER
 * consume the reserved draggable spacer (`minDragPx`). Any item that cannot fit is
 * returned in `overflowIds` so the `...` menu surfaces it cleanly with zero half-clipped icons.
 */
export function computeTopToolbarLayout(input: TopToolbarLayoutInput): TopToolbarLayoutResult {
  const metrics = resolveToolbarMetrics(input.innerWidth, input.viewportWidth)
  const { btnPx, leftGapPx, rightGapPx } = metrics
  let minDragPx = metrics.minDragPx
  const leftSlotPx = btnPx + leftGapPx
  const rightSlotPx = btnPx + rightGapPx

  const safeInner = Math.max(0, Math.floor(input.innerWidth))
  const safeViewport = Math.max(0, Math.floor(input.viewportWidth))
  const activeAlerts = input.activeAlertIds ?? new Set<ToolbarItemId>()

  // Reserved anchors: `more` (...) is ALWAYS locked visible.
  let usedPx = rightSlotPx // `more` button
  // `panel` toggle stays visible at >290px if enabled by user (unless innerWidth cannot even fit 2 icons + drag)
  const canRenderPanel =
    input.showPanelButton &&
    safeViewport > 290 &&
    usedPx + rightSlotPx + minDragPx <= safeInner
  if (canRenderPanel) {
    usedPx += rightSlotPx
  }

  const acceptedLeft = new Set<ToolbarItemId>()
  const acceptedRight = new Set<ToolbarItemId>()

  // Reserve critical transient indicators using their real responsive widths (> 380px / >= 440px / >= 520px)
  if (input.hasScrollXAnomaly && safeViewport > 380) {
    const cost = safeViewport >= 520 ? SCROLL_ANOMALY_EXPANDED_PX : SCROLL_ANOMALY_ICON_PX
    if (usedPx + cost + minDragPx <= safeInner) {
      usedPx += cost
    }
  }
  if (input.hasDownloadPill && safeViewport > 380) {
    const cost = safeViewport >= 440 ? DOWNLOAD_PILL_EXPANDED_PX : DOWNLOAD_PILL_ICON_PX
    if (usedPx + cost + minDragPx <= safeInner) {
      usedPx += cost
    }
  }
  if (input.hasUpdateBadge && safeViewport > 380) {
    const cost = safeViewport >= 520 ? UPDATE_BADGE_EXPANDED_PX : UPDATE_BADGE_ICON_PX
    if (usedPx + cost + minDragPx <= safeInner) {
      usedPx += cost
    }
  }

  // Match classic toolbar breakpoint: below 360px (e.g. 320px narrow single-column game window),
  // the profile color dot is never rendered on the bar because `...` already includes the account
  // switcher; skipping it here also avoids wasting 22px of drag/button budget on an invisible slot.
  const hideProfileOnUltraNarrow = safeViewport < 360

  const tryAdmit = (id: ToolbarItemId, zone: 'left' | 'right'): boolean => {
    if (id === 'profile' && hideProfileOnUltraNarrow) return false
    const cost = zone === 'left' ? leftSlotPx : rightSlotPx
    if (usedPx + cost + minDragPx > safeInner) return false
    usedPx += cost
    if (zone === 'left') acceptedLeft.add(id)
    else acceptedRight.add(id)
    return true
  }

  // Pass 1: Active state alerts (currently muted / pinned / low opacity) so active states stay visible.
  for (const id of input.rightItems) {
    if (activeAlerts.has(id) && !acceptedRight.has(id)) {
      tryAdmit(id, 'right')
    }
  }
  for (const id of input.leftItems) {
    if (activeAlerts.has(id) && !acceptedLeft.has(id)) {
      tryAdmit(id, 'left')
    }
  }

  // Pass 2: Narrow-mode centered compact globe trigger when user explicitly enabled Row-1 inline
  // address bar. Keep it centered like the classic toolbar with usable drag gutters on both sides.
  let showInlineAddressBar = false
  let showAddressTriggerButton = false
  if (input.wantsInlineAddressBar && safeViewport < 620) {
    const centeredTriggerMinDrag = Math.max(minDragPx, safeViewport < 360 ? 32 : 36)
    if (usedPx + leftSlotPx + centeredTriggerMinDrag <= safeInner) {
      showAddressTriggerButton = true
      usedPx += leftSlotPx
      minDragPx = centeredTriggerMinDrag
    }
  }

  // Pass 3: Strictly user-ordered pinned actions, interleaved across right & left so neither zone
  // starves the other and items placed higher in the editor list survive longer on narrow windows.
  // `profile` is deferred to Pass 5 on narrow windows (< 520px) because `...` already includes
  // the current account switcher submenu below 520px, preserving space for explicit action pins.
  const deferProfile = safeViewport < 520
  const leftCandidates = input.leftItems.filter(
    (id) => !acceptedLeft.has(id) && !(deferProfile && id === 'profile'),
  )
  const rightCandidates = input.rightItems.filter(
    (id) => !acceptedRight.has(id) && !(deferProfile && id === 'profile'),
  )

  let li = 0
  let ri = 0
  while (li < leftCandidates.length || ri < rightCandidates.length) {
    let progressed = false
    if (ri < rightCandidates.length) {
      const id = rightCandidates[ri]!
      ri += 1
      if (tryAdmit(id, 'right')) progressed = true
    }
    if (li < leftCandidates.length) {
      const id = leftCandidates[li]!
      li += 1
      if (tryAdmit(id, 'left')) progressed = true
    }
    if (!progressed && ri >= rightCandidates.length && li >= leftCandidates.length) {
      break
    }
  }

  // Pass 4: Floating ball strip (minimum viable slots first: up to min(2, count), then expanded later)
  const totalBalls = Math.max(0, Math.floor(input.floatingBallCount))
  const desiredBallCap = Math.min(totalBalls, getDesiredFloatingBallCap(safeViewport))
  let floatingBallMaxSlots = 0

  if (totalBalls > 0) {
    const initialTarget = Math.min(desiredBallCap, totalBalls === 1 ? 1 : 2)
    for (let candidate = initialTarget; candidate >= 1; candidate -= 1) {
      const cost = floatingBallStripWidthPx(candidate, btnPx, leftGapPx)
      if (usedPx + cost + minDragPx <= safeInner) {
        floatingBallMaxSlots = candidate
        usedPx += cost
        break
      }
    }
  }

  // Pass 5: Deferred `profile` button (360px–519px only) & extra floating ball slots (3..desiredBallCap)
  if (deferProfile && !hideProfileOnUltraNarrow) {
    if (input.rightItems.includes('profile') && !acceptedRight.has('profile')) {
      tryAdmit('profile', 'right')
    } else if (input.leftItems.includes('profile') && !acceptedLeft.has('profile')) {
      tryAdmit('profile', 'left')
    }
  }

  if (floatingBallMaxSlots > 0 && floatingBallMaxSlots < desiredBallCap) {
    for (let nextSlots = floatingBallMaxSlots + 1; nextSlots <= desiredBallCap; nextSlots += 1) {
      const prevCost = floatingBallStripWidthPx(floatingBallMaxSlots, btnPx, leftGapPx)
      const nextCost = floatingBallStripWidthPx(nextSlots, btnPx, leftGapPx)
      const delta = nextCost - prevCost
      if (usedPx + delta + minDragPx <= safeInner) {
        floatingBallMaxSlots = nextSlots
        usedPx += delta
      } else {
        break
      }
    }
  }

  // Pass 6: Wide-mode centered inline address bar (with guaranteed drag gutters on both sides,
  // falling back to centered globe trigger if crowded).
  if (input.wantsInlineAddressBar && safeViewport >= 620) {
    const inlineMinDrag = Math.max(minDragPx, 44)
    const inlineRequired = INLINE_ADDRESS_MIN_WIDTH_PX + inlineMinDrag
    if (usedPx + inlineRequired <= safeInner) {
      showInlineAddressBar = true
      minDragPx = inlineMinDrag
    } else {
      const centeredTriggerMinDrag = Math.max(minDragPx, 36)
      if (usedPx + leftSlotPx + centeredTriggerMinDrag <= safeInner) {
        showAddressTriggerButton = true
        usedPx += leftSlotPx
        minDragPx = centeredTriggerMinDrag
      }
    }
  }

  const addressTriggerOverflowed =
    input.wantsInlineAddressBar && !showInlineAddressBar && !showAddressTriggerButton

  // Pass 7: Progressive label upgrades when generous room remains (never eating into minDragPx)
  let remainingForUpgrades = Math.max(
    0,
    safeInner - usedPx - (showInlineAddressBar ? INLINE_ADDRESS_MIN_WIDTH_PX : 0) - minDragPx,
  )

  let showPanelLabel = false
  if (canRenderPanel && safeViewport >= 500 && remainingForUpgrades >= PANEL_LABEL_EXTRA_PX) {
    showPanelLabel = true
    usedPx += PANEL_LABEL_EXTRA_PX
    remainingForUpgrades -= PANEL_LABEL_EXTRA_PX
  }

  let showProfilePillLabel = false
  if (
    (acceptedRight.has('profile') || acceptedLeft.has('profile')) &&
    safeViewport >= 520 &&
    remainingForUpgrades >= PROFILE_PILL_EXTRA_PX
  ) {
    showProfilePillLabel = true
    usedPx += PROFILE_PILL_EXTRA_PX
    remainingForUpgrades -= PROFILE_PILL_EXTRA_PX
  }

  // Preserve original user ordering within each zone
  const visibleLeftIds = input.leftItems.filter((id) => acceptedLeft.has(id))
  const visibleRightIds = input.rightItems.filter((id) => acceptedRight.has(id))

  const overflowIds: ToolbarItemId[] = []
  for (const id of input.leftItems) {
    if (!acceptedLeft.has(id)) overflowIds.push(id)
  }
  for (const id of input.rightItems) {
    if (!acceptedRight.has(id)) overflowIds.push(id)
  }
  if (input.showPanelButton && !canRenderPanel) {
    overflowIds.push('panel')
  }

  const estimatedDragPx = Math.max(
    0,
    safeInner - usedPx - (showInlineAddressBar ? INLINE_ADDRESS_MIN_WIDTH_PX : 0),
  )

  return {
    visibleLeftIds,
    visibleRightIds,
    showPanelButton: canRenderPanel,
    floatingBallMaxSlots,
    floatingBallsOverflowed: totalBalls > 0 && floatingBallMaxSlots === 0,
    overflowIds,
    showInlineAddressBar,
    showAddressTriggerButton,
    addressTriggerOverflowed,
    showProfilePillLabel,
    showPanelLabel,
    minDragPx,
    estimatedDragPx,
  }
}

/**
 * Helper for companion windows (compact titlebar) to bound `ToolbarFloatingBallStrip`
 * so pinned balls never crush the companion title / drag region on narrow windows.
 */
export function computeCompanionFloatingBallMaxSlots(input: {
  innerWidth: number
  viewportWidth: number
  ballCount: number
  rightButtonCount: number
}): number {
  const totalBalls = Math.max(0, Math.floor(input.ballCount))
  if (totalBalls === 0) return 0

  const safeViewport = Number.isFinite(input.viewportWidth) && input.viewportWidth > 0
    ? input.viewportWidth
    : 1024
  const safeInner = Number.isFinite(input.innerWidth) && input.innerWidth > 0 ? input.innerWidth : 928

  const btnPx = safeViewport < 420 ? 24 : 28
  const slotPx = btnPx + 2
  const minDragTitlePx = safeInner < 260 ? 40 : 56
  // Left anchors: Back + Reload + right buttons (responsive 24px below 420px, 28px at >= 420px)
  const fixedUsed = (2 + Math.max(1, input.rightButtonCount)) * slotPx
  const cap = safeViewport < 440 ? 2 : safeViewport < 580 ? 3 : 4
  const target = Math.min(totalBalls, cap)

  for (let slots = target; slots >= 1; slots -= 1) {
    const cost = floatingBallStripWidthPx(slots, btnPx, 2)
    if (fixedUsed + cost + minDragTitlePx <= safeInner) {
      return slots
    }
  }
  // Keep 1 compact slot (single overflow `>>` trigger when >1 ball) so companion toolbar balls
  // never become unreachable (companion's `...` menu does not host a duplicate ball submenu).
  return 1
}

/**
 * Resolves effective ordered left/right active item IDs from a `TopToolbarConfig`
 * combined with live runtime availability & legacy flag compatibility.
 */
export function resolveActiveToolbarItems(params: {
  config: TopToolbarConfig
  legacyFlags?: {
    tarouToolbarButtonEnabled?: boolean
    userscriptsToolbarButtonEnabled?: boolean
    customExtensionsToolbarButtonEnabled?: boolean
  }
  tarouLoaded: boolean
  userscriptsMasterEnabled: boolean
  customExtensionsMasterEnabled: boolean
  isMuted: boolean
  alwaysOnTop: boolean
  windowOpacity: number
  profileCount: number
}): {
  leftItems: ToolbarItemId[]
  rightItems: ToolbarItemId[]
  showPanelButton: boolean
  activeAlertIds: Set<ToolbarItemId>
} {
  const leftItems: ToolbarItemId[] = []
  const rightItems: ToolbarItemId[] = []
  let showPanelButton = true
  const activeAlertIds = new Set<ToolbarItemId>()

  for (const item of params.config.items) {
    let visibility = item.visibility
    // Keep live compatibility if legacy boolean flags are mutated directly (e.g. in tests or legacy callers)
    if (item.id === 'primaryExtensionPanel' && typeof params.legacyFlags?.tarouToolbarButtonEnabled === 'boolean') {
      visibility = params.legacyFlags.tarouToolbarButtonEnabled ? 'always' : 'hidden'
    } else if (item.id === 'userscripts' && typeof params.legacyFlags?.userscriptsToolbarButtonEnabled === 'boolean') {
      visibility = params.legacyFlags.userscriptsToolbarButtonEnabled ? 'always' : 'hidden'
    } else if (
      item.id === 'customExtensions' &&
      typeof params.legacyFlags?.customExtensionsToolbarButtonEnabled === 'boolean'
    ) {
      visibility = params.legacyFlags.customExtensionsToolbarButtonEnabled ? 'always' : 'hidden'
    }

    if (item.id === 'panel') {
      showPanelButton = visibility !== 'hidden'
      continue
    }

    if (visibility === 'hidden') continue

    // Host availability gates
    if (item.id === 'primaryExtensionPanel' && !params.tarouLoaded) continue
    if (item.id === 'userscripts' && !params.userscriptsMasterEnabled) continue
    if (item.id === 'customExtensions' && !params.customExtensionsMasterEnabled) continue

    // Dynamic visibility gates
    if (item.id === 'mute') {
      if (params.isMuted) activeAlertIds.add('mute')
      if (visibility === 'when-active' && !params.isMuted) continue
    } else if (item.id === 'alwaysOnTop') {
      if (params.alwaysOnTop) activeAlertIds.add('alwaysOnTop')
      if (visibility === 'when-active' && !params.alwaysOnTop) continue
    } else if (item.id === 'windowOpacity') {
      const isDimmed = params.windowOpacity < 0.995
      if (isDimmed) activeAlertIds.add('windowOpacity')
      if (visibility === 'when-active' && !isDimmed) continue
    } else if (item.id === 'profile') {
      if (visibility === 'multi-only' && params.profileCount <= 1) continue
    }

    if (item.zone === 'left') {
      leftItems.push(item.id)
    } else {
      rightItems.push(item.id)
    }
  }

  return {
    leftItems,
    rightItems,
    showPanelButton,
    activeAlertIds,
  }
}
