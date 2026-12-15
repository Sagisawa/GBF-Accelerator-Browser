export interface TopChromeHeightAnimatorOptions {
  onFrame: (extraHeight: number) => void
  onComplete: (finalExtraHeight: number) => void
  frameIntervalMs?: number
  now?: () => number
}

const DEFAULT_FRAME_INTERVAL_MS = 8

// Matches `--ease-fluid: cubic-bezier(0.22, 1, 0.36, 1)` in src/renderer/assets/main.css
const BEZIER_X1 = 0.22
const BEZIER_Y1 = 1
const BEZIER_X2 = 0.36
const BEZIER_Y2 = 1

function sampleCurve(p1: number, p2: number, u: number): number {
  const inv = 1 - u
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u
}

function sampleCurveDerivativeX(u: number): number {
  const inv = 1 - u
  return (
    3 * inv * inv * BEZIER_X1 +
    6 * inv * u * (BEZIER_X2 - BEZIER_X1) +
    3 * u * u * (1 - BEZIER_X2)
  )
}

function solveBezierParameterX(targetX: number): number {
  let u = targetX
  for (let i = 0; i < 5; i++) {
    const xErr = sampleCurve(BEZIER_X1, BEZIER_X2, u) - targetX
    if (Math.abs(xErr) < 1e-6) {
      return u
    }
    const deriv = sampleCurveDerivativeX(u)
    if (Math.abs(deriv) < 1e-6) {
      break
    }
    u = Math.min(1, Math.max(0, u - xErr / deriv))
  }

  let lo = 0
  let hi = 1
  u = targetX
  for (let i = 0; i < 14; i++) {
    const x = sampleCurve(BEZIER_X1, BEZIER_X2, u)
    if (Math.abs(x - targetX) < 1e-5) {
      return u
    }
    if (x < targetX) {
      lo = u
    } else {
      hi = u
    }
    u = (lo + hi) * 0.5
  }
  return u
}

/**
 * Evaluates the `--ease-fluid` cubic-bezier `(0.22, 1, 0.36, 1)` easing curve.
 */
export function evaluateTopChromeEase(t: number): number {
  if (!Number.isFinite(t) || t <= 0) return 0
  if (t >= 1) return 1
  const u = solveBezierParameterX(t)
  return sampleCurve(BEZIER_Y1, BEZIER_Y2, u)
}

/**
 * Computes an asymmetric transition duration (ms) for top-chrome height changes:
 * slightly more graceful when expanding, ~15% snappier when collapsing.
 */
export function computeTopChromeAnimDurationMs(fromPx: number, toPx: number): number {
  const delta = Math.abs(toPx - fromPx)
  if (!Number.isFinite(delta) || delta < 0.5) {
    return 0
  }
  const base = toPx > fromPx ? 220 : 185
  return Math.round(Math.min(270, Math.max(120, base * (0.65 + 0.35 * (delta / 34)))))
}

/**
 * Drives main-process synchronized top-chrome height transitions, keeping native
 * WebContentsView / AppKit hole bounds and renderer drawer slots on the exact same clock.
 */
export class TopChromeHeightAnimator {
  private readonly onFrame: (extraHeight: number) => void
  private readonly onComplete: (finalExtraHeight: number) => void
  private readonly frameIntervalMs: number
  private readonly now: () => number

  private timer: ReturnType<typeof setTimeout> | null = null
  private active = false
  private disposed = false
  private startPx = 0
  private targetPx = 0
  private currentPx: number | null = null
  private startTime = 0
  private durationMs = 0

  constructor(options: TopChromeHeightAnimatorOptions) {
    this.onFrame = options.onFrame
    this.onComplete = options.onComplete
    this.frameIntervalMs = options.frameIntervalMs ?? DEFAULT_FRAME_INTERVAL_MS
    this.now = options.now ?? (() => performance.now())
  }

  isAnimating(): boolean {
    return this.active
  }

  getCurrentHeight(): number | null {
    return this.active ? this.currentPx : null
  }

  animate(fromPx: number, toPx: number, options?: { reducedMotion?: boolean }): void {
    if (this.disposed) return
    this.clearTimer()
    const durationMs = options?.reducedMotion ? 0 : computeTopChromeAnimDurationMs(fromPx, toPx)
    if (durationMs <= 0) {
      this.active = false
      this.currentPx = null
      this.onComplete(toPx)
      return
    }

    this.startPx = fromPx
    this.targetPx = toPx
    this.currentPx = fromPx
    this.startTime = this.now()
    this.durationMs = durationMs
    this.active = true

    // Synchronously emit frame 0 before any layout state IPC so the renderer has the
    // initial height lock before the target tier arrives.
    this.onFrame(fromPx)
    if (this.active && !this.disposed) {
      this.scheduleNextTick()
    }
  }

  cancel(): void {
    this.clearTimer()
    this.active = false
    this.currentPx = null
  }

  reset(): void {
    this.disposed = false
    this.cancel()
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
  }

  private scheduleNextTick(): void {
    this.clearTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      this.tick()
    }, this.frameIntervalMs)
    this.timer.unref?.()
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private tick(): void {
    if (!this.active || this.disposed) return
    const elapsed = Math.max(0, this.now() - this.startTime)
    const t = Math.min(1, elapsed / this.durationMs)
    if (t >= 1) {
      const finalPx = this.targetPx
      this.active = false
      this.currentPx = null
      this.onComplete(finalPx)
      return
    }
    const eased = evaluateTopChromeEase(t)
    const nextPx = this.startPx + (this.targetPx - this.startPx) * eased
    this.currentPx = nextPx
    this.onFrame(nextPx)
    if (this.active && !this.disposed) {
      this.scheduleNextTick()
    }
  }
}
