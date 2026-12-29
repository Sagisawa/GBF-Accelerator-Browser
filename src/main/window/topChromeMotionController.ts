import { systemPreferences } from 'electron'
import {
  TOP_ADDRESS_BAR_HEIGHT,
  TOP_BOOKMARK_BAR_HEIGHT,
  TOP_CHROME_MIN_REMAINING_GAME_HEIGHT,
} from '../gameViewport'
import { TopChromeHeightAnimator } from './topChromeAnimator'

export function defaultShouldReduceTopChromeMotion(): boolean {
  try {
    return Boolean(systemPreferences?.getAnimationSettings?.()?.prefersReducedMotion)
  } catch {
    return false
  }
}

export function computeMaxAllowedTopChromeExtraHeight(
  contentHeight: number,
  titleBarHeight: number,
): number {
  if (titleBarHeight <= 0 || !Number.isFinite(contentHeight) || contentHeight <= 0) {
    return 0
  }
  const maxByHeight = Math.max(
    0,
    contentHeight - titleBarHeight - TOP_CHROME_MIN_REMAINING_GAME_HEIGHT,
  )
  return Math.min(TOP_ADDRESS_BAR_HEIGHT + TOP_BOOKMARK_BAR_HEIGHT, maxByHeight)
}

export interface TopChromeMotionControllerOptions {
  /** Guard evaluated on each animation/drag frame before clamping and updating bounds. */
  canRunFrame: () => boolean
  /** Guard evaluated before starting a transition animation. */
  canAnimate: () => boolean
  /** Guard evaluated when releasing a drag preview with optional animate-back. */
  canRestoreFromDrag?: () => boolean
  /** Guard evaluated when finishing an animation before touching bounds or renderer IPC. */
  canFinishAnimation?: () => boolean
  getContentHeight: () => number
  getTitleBarHeight: () => number
  onSendMotion: (extraHeight: number | null, animating: boolean) => void
  onUpdateBounds: (options?: { motionTick?: boolean }) => void
  shouldReduceMotion?: () => boolean
  frameIntervalMs?: number
  now?: () => number
}

/**
 * Shared main-process controller for synchronized top-chrome drawer transitions and live drag
 * previews across both the main `WindowManager` and game `CompanionWindowManager` entries.
 *
 * Preserves `gameView.width` invariance by only coordinating vertical drawer height and pinned
 * game height without touching DPI bounds or docking geometry.
 */
export class TopChromeMotionController {
  private readonly animator: TopChromeHeightAnimator
  private readonly options: TopChromeMotionControllerOptions
  private readonly shouldReduceMotionFn: () => boolean
  private overrideExtraHeight: number | null = null
  private dragActive = false
  private pinnedGameHeight: number | null = null

  constructor(options: TopChromeMotionControllerOptions) {
    this.options = options
    this.shouldReduceMotionFn = options.shouldReduceMotion ?? defaultShouldReduceTopChromeMotion
    this.animator = new TopChromeHeightAnimator({
      onFrame: (extraHeight) => this.applyFrame(extraHeight, true),
      onComplete: () => {
        this.overrideExtraHeight = null
        this.dragActive = false
        this.pinnedGameHeight = null
        if (this.options.canFinishAnimation && !this.options.canFinishAnimation()) {
          return
        }
        this.options.onUpdateBounds()
        this.options.onSendMotion(null, false)
      },
      frameIntervalMs: options.frameIntervalMs,
      now: options.now,
    })
  }

  isAnimating(): boolean {
    return this.animator.isAnimating()
  }

  isDragActive(): boolean {
    return this.dragActive
  }

  getOverrideExtraHeight(): number | null {
    return this.overrideExtraHeight
  }

  getPinnedGameHeight(): number | null {
    return this.pinnedGameHeight
  }

  hasActiveMotion(): boolean {
    return (
      this.animator.isAnimating() ||
      this.dragActive ||
      this.overrideExtraHeight !== null ||
      this.pinnedGameHeight !== null
    )
  }

  hasPendingOverride(): boolean {
    return this.dragActive || this.overrideExtraHeight !== null || this.animator.isAnimating()
  }

  stop(options?: { notifyRenderer?: boolean }): void {
    const hadActive = this.hasActiveMotion()
    this.animator.cancel()
    this.overrideExtraHeight = null
    this.dragActive = false
    this.pinnedGameHeight = null
    if (hadActive && options?.notifyRenderer !== false) {
      this.options.onSendMotion(null, false)
    }
  }

  applyFrame(rawExtraHeight: number, notifyRenderer: boolean): void {
    if (!this.options.canRunFrame()) return
    const contentHeight = this.options.getContentHeight()
    const titleBarHeight = this.options.getTitleBarHeight()
    const maxExtra = computeMaxAllowedTopChromeExtraHeight(contentHeight, titleBarHeight)
    const clamped = Math.min(maxExtra, Math.max(0, rawExtraHeight))
    const prevRounded =
      this.overrideExtraHeight !== null ? Math.round(this.overrideExtraHeight) : null
    const nextRounded = Math.round(clamped)
    this.overrideExtraHeight = clamped
    if (prevRounded !== nextRounded) {
      this.options.onUpdateBounds({ motionTick: true })
    }
    if (notifyRenderer) {
      this.options.onSendMotion(clamped, true)
    }
  }

  transition(params: {
    prevExtra: number
    animate?: boolean
    resolveTarget: (contentHeight: number) => { targetExtra: number; titleBarHeight: number }
    emitState: () => void
  }): void {
    const canAnimate =
      Boolean(params.animate) &&
      !this.shouldReduceMotionFn() &&
      this.options.canAnimate()

    if (!canAnimate) {
      const hadActive = this.hasActiveMotion()
      this.stop({ notifyRenderer: false })
      this.options.onUpdateBounds()
      params.emitState()
      if (hadActive) {
        this.options.onSendMotion(null, false)
      }
      return
    }

    const contentHeight = this.options.getContentHeight()
    const { targetExtra, titleBarHeight } = params.resolveTarget(contentHeight)
    this.dragActive = false
    // Skip animating sub-4px height deltas (e.g. swapping 34px address-first <-> 32px
    // bookmarks-first at Tier 1), which would otherwise mount a 2px sliver of the hidden row.
    if (Math.abs(targetExtra - params.prevExtra) < 4) {
      const hadActive = this.hasActiveMotion()
      this.stop({ notifyRenderer: false })
      this.options.onUpdateBounds()
      params.emitState()
      if (hadActive) {
        this.options.onSendMotion(null, false)
      }
      return
    }

    const minExtra = Math.round(Math.min(params.prevExtra, targetExtra))
    this.pinnedGameHeight = Math.max(1, contentHeight - (titleBarHeight + minExtra))
    this.animator.animate(params.prevExtra, targetExtra)
    params.emitState()
  }

  setDragPreview(
    extraHeight: number | null,
    params: {
      getTargetExtra: () => number
      animateBack?: boolean
    },
  ): void {
    if (extraHeight === null) {
      if (!this.dragActive && this.overrideExtraHeight === null) {
        return
      }
      this.dragActive = false
      if (this.animator.isAnimating()) {
        return
      }
      const canRestore = this.options.canRestoreFromDrag
        ? this.options.canRestoreFromDrag()
        : this.options.canRunFrame()
      if (!canRestore) {
        this.stop()
        this.options.onUpdateBounds()
        return
      }
      const targetPx = params.getTargetExtra()
      const fromPx = this.overrideExtraHeight ?? targetPx
      if (
        params.animateBack &&
        !this.shouldReduceMotionFn() &&
        Math.abs(targetPx - fromPx) >= 0.5
      ) {
        const contentHeight = this.options.getContentHeight()
        const titleBarHeight = this.options.getTitleBarHeight()
        const minExtra = Math.round(Math.min(fromPx, targetPx))
        this.pinnedGameHeight = Math.max(1, contentHeight - (titleBarHeight + minExtra))
        this.animator.animate(fromPx, targetPx)
        return
      }
      this.stop()
      this.options.onUpdateBounds()
      return
    }

    if (typeof extraHeight !== 'number' || !Number.isFinite(extraHeight)) return
    if (!this.options.canRunFrame()) return
    const titleBarHeight = this.options.getTitleBarHeight()
    if (titleBarHeight <= 0) return

    this.animator.cancel()
    this.dragActive = true
    if (this.pinnedGameHeight === null) {
      const contentHeight = this.options.getContentHeight()
      this.pinnedGameHeight = Math.max(1, contentHeight - titleBarHeight)
    }
    this.applyFrame(extraHeight, false)
  }

  reset(): void {
    this.animator.reset()
    this.overrideExtraHeight = null
    this.dragActive = false
    this.pinnedGameHeight = null
  }

  dispose(): void {
    this.animator.dispose()
    this.overrideExtraHeight = null
    this.dragActive = false
    this.pinnedGameHeight = null
  }
}
