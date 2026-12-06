/**
 * Pure decision layer for macOS two-finger swipe navigation (back / forward).
 *
 * Deliberately free of any runtime `electron` import so it can be unit tested in the
 * plain Node environment used by vitest. Everything here is a pure function of the
 * gesture summary plus an explicit context; the wiring (reading system preferences and
 * calling the history entry points) lives in `macTrackpadSwipeBack.ts`.
 */
import type { MacScrollSwipeGesture } from './macClipHelper'

export type TrackpadSwipeMode = 'off' | 'dry' | 'act'

/** User-facing configuration, read fresh on every gesture so the toggle stays live. */
export interface TrackpadSwipeConfig {
  enabled: boolean
  backDirection: 'left' | 'right'
}

/**
 * Settings decide whether the feature runs; the env var is a development override that
 * also allows `dry` (observe only). Env wins when set, so a stale setting cannot hide a
 * tuning session.
 */
export function resolveEffectiveSwipeMode(
  envMode: TrackpadSwipeMode,
  settingEnabled: boolean,
): TrackpadSwipeMode {
  if (envMode !== 'off') return envMode
  return settingEnabled ? 'act' : 'off'
}

/**
 * Sign of `sumX` produced by the direction the user picked as "back".
 *
 * macOS `scrollingDeltaX` already incorporates the system "Natural scrolling" setting:
 * - Natural scrolling ON (default): swiping right produces `sumX > 0` (matches Safari/Chrome).
 * - Natural scrolling OFF: swiping left produces `sumX > 0` (matches Safari/Chrome).
 *
 * So keeping `'left'` mapped to `+1` preserves the system-default Safari/Chrome swipe
 * direction for all existing users, while `'right'` (`-1`) reverses the direction.
 */
export function backDirectionSign(direction: 'left' | 'right'): 1 | -1 {
  return direction === 'right' ? -1 : 1
}

export interface SwipeThresholds {
  /** Minimum horizontal travel (points) for a gesture to count as a swipe. */
  minAbsX: number
  /** |sumX| must exceed |sumY| by this factor, so vertical scrolling never matches. */
  horizontalRatio: number
  /** Slower than this reads as a deliberate drag, not a flick. */
  maxDurationMs: number
  /** Guards against a one-event blip being treated as a gesture. */
  minSamples: number
  /** Suppresses a second trigger from the same physical swipe. */
  cooldownMs: number
  /**
   * Sign of `sumX` that means "back". Forward is always the opposite sign.
   *
   * `scrollingDeltaX` on macOS already follows the system "Natural scrolling" setting, so
   * `+1` matches Safari/Chrome's default back direction in both Natural and Non-Natural
   * scrolling modes; `-1` reverses it. Can be overridden in dev with `GBF_SWIPE_BACK_DIR=1|-1`.
   */
  backDirection: 1 | -1
}

export const DEFAULT_SWIPE_THRESHOLDS: SwipeThresholds = {
  // Measured swipes travelled 51-320pt horizontally. 50 keeps a real but short swipe
  // (one measured -58 was dropped at the old 60) while vertical scrolling moves the
  // horizontal axis only 8-24pt; the wider outliers (-80, +51) are caught by the axis
  // ratio instead, so they never become false triggers.
  minAbsX: 50,
  // Measured horizontal swipes hold sumX/sumY >= 9; vertical scrolling sits at ~0.07.
  horizontalRatio: 1.6,
  // Measured flicks took 151-302ms; deliberate slow drags took 668-818ms.
  maxDurationMs: 500,
  minSamples: 3,
  cooldownMs: 600,
  backDirection: 1,
}

export type SwipeIgnoreReason =
  | 'cancelled'
  | 'not-focused'
  | 'outside-game-view'
  | 'system-pref-off'
  | 'too-slow'
  | 'too-few-samples'
  | 'too-short'
  | 'not-horizontal'
  | 'cannot-go-back'
  | 'cannot-go-forward'
  | 'cooldown'

export interface SwipeContext extends GestureContext {
  canGoBack: boolean
  canGoForward: boolean
}

/** Everything the gesture itself can decide, before history is consulted. */
export interface GestureContext {
  focused: boolean
  /** Whether the gesture started inside the visible game clip view (`true` when unknown). */
  inGameView?: boolean
  systemSwipeEnabled: boolean
  /** Time since the previous trigger; `Infinity` when there was none. */
  msSinceLastTrigger: number
}

export interface SwipeVerdict {
  action: 'back' | 'forward' | 'ignore'
  reason?: SwipeIgnoreReason
  /** Signed horizontal travel: records which way the fingers actually went. */
  sumX: number
  direction: 'positive' | 'negative' | 'none'
}

function resolveBackDirectionOverride(): 1 | -1 | null {
  const raw = (process.env.GBF_SWIPE_BACK_DIR ?? '').trim()
  if (raw === '1' || raw === '+1') return 1
  if (raw === '-1') return -1
  return null
}

/**
 * `envEnabled` is false in packaged builds: a stray `GBF_SWIPE_BACK` in someone's shell
 * profile must never override what they chose in the settings UI.
 */
export function resolveTrackpadSwipeMode(envEnabled = true): TrackpadSwipeMode {
  if (!envEnabled) return 'off'
  const raw = (process.env.GBF_SWIPE_BACK ?? '').trim().toLowerCase()
  if (raw === '1' || raw === 'true' || raw === 'act' || raw === 'yes') return 'act'
  if (raw === 'dry' || raw === 'log') return 'dry'
  return 'off'
}

export function resolveSwipeThresholds(
  backDirection?: 1 | -1,
  envEnabled = true,
): SwipeThresholds {
  const override = envEnabled ? resolveBackDirectionOverride() : null
  return {
    ...DEFAULT_SWIPE_THRESHOLDS,
    backDirection: override ?? backDirection ?? DEFAULT_SWIPE_THRESHOLDS.backDirection,
  }
}

/**
 * Decides direction and magnitude from the gesture alone — no history lookups, so a
 * vertical scroll costs nothing beyond a few arithmetic comparisons.
 *
 * Safety first: a cancelled gesture or an unfocused game view never navigates,
 * regardless of how convincing the travel looked.
 */
export function classifyTrackpadGesture(
  gesture: MacScrollSwipeGesture,
  context: GestureContext,
  thresholds: SwipeThresholds = DEFAULT_SWIPE_THRESHOLDS,
): SwipeVerdict {
  const sumX = Number.isFinite(gesture.sumX) ? gesture.sumX : 0
  const sumY = Number.isFinite(gesture.sumY) ? gesture.sumY : 0
  const direction: SwipeVerdict['direction'] =
    sumX > 0 ? 'positive' : sumX < 0 ? 'negative' : 'none'
  const ignore = (reason: SwipeIgnoreReason): SwipeVerdict => ({
    action: 'ignore',
    reason,
    sumX,
    direction,
  })

  if (gesture.cancelled) return ignore('cancelled')
  if (!context.focused) return ignore('not-focused')
  if (context.inGameView === false) return ignore('outside-game-view')
  if (!context.systemSwipeEnabled) return ignore('system-pref-off')
  if (gesture.durationMs > thresholds.maxDurationMs) return ignore('too-slow')
  if (gesture.samples < thresholds.minSamples) return ignore('too-few-samples')

  const absX = Math.abs(sumX)
  const absY = Math.abs(sumY)
  if (absX < thresholds.minAbsX) return ignore('too-short')
  if (absX < absY * thresholds.horizontalRatio) return ignore('not-horizontal')
  if (direction === 'none') return ignore('too-short')
  if (context.msSinceLastTrigger < thresholds.cooldownMs) return ignore('cooldown')

  const wantsBack = Math.sign(sumX) === thresholds.backDirection
  return { action: wantsBack ? 'back' : 'forward', sumX, direction }
}

/**
 * Maps an intent onto whether the history stack can take that step. Callers query only
 * the direction they are about to take, so a vertical scroll never touches history.
 */
export function historyBlocker(
  action: 'back' | 'forward',
  canStep: boolean,
): SwipeIgnoreReason | null {
  if (canStep) return null
  return action === 'back' ? 'cannot-go-back' : 'cannot-go-forward'
}

/**
 * Full decision for callers that already hold both history flags. Kept as one call so
 * the policy stays a single pure function to test; the wiring composes the two steps
 * instead, to avoid querying history for a gesture that was never horizontal.
 */
export function decideTrackpadSwipe(
  gesture: MacScrollSwipeGesture,
  context: SwipeContext,
  thresholds: SwipeThresholds = DEFAULT_SWIPE_THRESHOLDS,
): SwipeVerdict {
  const verdict = classifyTrackpadGesture(gesture, context, thresholds)
  if (verdict.action === 'ignore') return verdict
  const canStep = verdict.action === 'back' ? context.canGoBack : context.canGoForward
  const blocker = historyBlocker(verdict.action, canStep)
  return blocker ? { ...verdict, action: 'ignore', reason: blocker } : verdict
}

/**
 * Pure hit-test helper checking whether `(x, y)` lies inside `bounds` (in content-view
 * top-left coordinates). Empty or missing bounds always return `false`.
 */
export function isPointInsideBounds(
  x: number | undefined,
  y: number | undefined,
  bounds: { x: number; y: number; width: number; height: number } | null,
): boolean {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return false
  if (typeof x !== 'number' || typeof y !== 'number') return false
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  return (
    x >= bounds.x &&
    x < bounds.x + bounds.width &&
    y >= bounds.y &&
    y < bounds.y + bounds.height
  )
}

/**
 * Should this gesture be written to the diagnostics timeline?
 *
 * The diagnostics log is a 2000-entry ring buffer shared with everything else, and
 * vertical scrolling produces a gesture summary every time — recording all of them would
 * push the interesting entries out within seconds of normal play. So keep anything that
 * actually acted, plus anything carrying at least half the travel a swipe needs, which
 * is where "it didn't work" reports usually hide.
 */
export function shouldRecordSwipeGesture(
  gesture: MacScrollSwipeGesture,
  verdict: SwipeVerdict,
  thresholds: SwipeThresholds = DEFAULT_SWIPE_THRESHOLDS,
): boolean {
  if (verdict.action !== 'ignore') return true
  const sumX = Number.isFinite(gesture.sumX) ? gesture.sumX : 0
  return Math.abs(sumX) >= thresholds.minAbsX * 0.5
}
