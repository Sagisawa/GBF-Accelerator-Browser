import type { GesturePoint } from '@shared/gestures'

export const NATIVE_RIGHT_CLICK_RACE_WINDOW_MS = 300

/**
 * Per-runtime state machine for physical right-mouse-button events observed synchronously in
 * main-process `before-mouse-event`.
 *
 * Isolates sequence numbering, down/up cursor coordinates, Shift bypass state, and the macOS
 * orphaned deferred-menu fallback timer from `GestureManager` so all invariants stay in one place.
 */
export class NativeRightClickTracker {
  private seq = 0
  private settledSeq = 0
  private buttonDown = false
  private downPoint: GesturePoint | null = null
  private upPoint: GesturePoint | null = null
  private upAt = 0
  private bypassed = false
  private deferredMenuFallbackTimer: NodeJS.Timeout | null = null

  isButtonDown(): boolean {
    return this.buttonDown
  }

  isCurrentSeqSettled(): boolean {
    return this.seq > 0 && this.settledSeq === this.seq
  }

  hasPendingDown(): boolean {
    return this.buttonDown && this.seq > 0 && this.settledSeq !== this.seq && !this.bypassed
  }

  hasUnsettledCompletedClick(): boolean {
    return (
      this.seq > 0 &&
      !this.buttonDown &&
      this.downPoint !== null &&
      this.settledSeq !== this.seq &&
      !this.bypassed
    )
  }

  canKeepDeferredMenuOnDown(): boolean {
    return this.seq > 0 && this.settledSeq !== this.seq && !this.bypassed
  }

  hasUnsettledWithinRaceWindow(now = Date.now()): boolean {
    return (
      this.seq > 0 &&
      this.settledSeq !== this.seq &&
      !this.bypassed &&
      this.downPoint !== null &&
      (this.buttonDown || now - this.upAt <= NATIVE_RIGHT_CLICK_RACE_WINDOW_MS)
    )
  }

  getDownPoint(): GesturePoint | null {
    return this.downPoint
  }

  getUpPoint(): GesturePoint | null {
    return this.upPoint
  }

  beginDownSequence(): void {
    this.clearDeferredMenuFallback()
    this.seq += 1
    this.upPoint = null
    this.upAt = 0
  }

  recordDownPoint(point: GesturePoint): void {
    this.bypassed = false
    this.buttonDown = true
    this.downPoint = point
  }

  recordUpPoint(point: GesturePoint, now = Date.now()): boolean {
    if (!this.buttonDown) return false
    this.buttonDown = false
    this.upPoint = point
    this.upAt = now
    return true
  }

  markBypassed(): void {
    this.reset({ markSettled: true })
    this.bypassed = true
  }

  clearBypassed(): void {
    this.bypassed = false
  }

  scheduleDeferredMenuFallback(delayMs: number, onFire: () => void): void {
    const seqAtSchedule = this.seq
    this.clearDeferredMenuFallback()
    const timer = setTimeout(() => {
      this.deferredMenuFallbackTimer = null
      if (this.seq !== seqAtSchedule || this.settledSeq === seqAtSchedule) return
      onFire()
    }, delayMs)
    timer.unref?.()
    this.deferredMenuFallbackTimer = timer
  }

  clearDeferredMenuFallback(): void {
    if (this.deferredMenuFallbackTimer) {
      clearTimeout(this.deferredMenuFallbackTimer)
      this.deferredMenuFallbackTimer = null
    }
  }

  reset(options?: { markSettled?: boolean }): void {
    this.clearDeferredMenuFallback()
    this.buttonDown = false
    this.downPoint = null
    this.upPoint = null
    this.upAt = 0
    this.bypassed = false
    if (options?.markSettled) {
      this.settledSeq = this.seq
    }
  }

  /** Fully clears tracking state and sequence counters when no right-click tap binding is active. */
  deactivate(): void {
    this.reset()
    this.seq = 0
    this.settledSeq = 0
  }
}
