import type { MouseInputEvent } from 'electron'
import type { GesturePointerPhase } from './gestureManager'

export const BEFORE_MOUSE_GESTURE_MOVE_THROTTLE_MS = 10
export const BEFORE_MOUSE_GESTURE_ORPHAN_CANCEL_MS = 50

export interface BeforeMouseGestureTrackerOptions {
  /**
   * Whether main-process `before-mouse-event` should drive right-button gestures for this view.
   * Enabled only while Chromium CDP touch emulation (`Emulation.setEmitTouchEventsForMouse`)
   * is applied, because Chromium's `TouchEmulator` intercepts right-button mouse events before
   * they reach `gamePreload.ts` DOM listeners.
   */
  isActive: () => boolean
  /** Dispatches pointer phase transitions into `GestureManager`. */
  onPointerPhase: (phase: GesturePointerPhase) => void
  /**
   * Optional live hardware state for the secondary mouse button (e.g. Win32 `GetAsyncKeyState`),
   * used to cancel an orphaned drag if `mouseUp` was ever lost outside capture. Returns `null`
   * when unavailable.
   */
  isSecondaryButtonPressed?: () => boolean | null
  now?: () => number
  moveThrottleMs?: number
  orphanCancelDelayMs?: number
  /**
   * Schedules deferred delivery for `up` so modal context menus (`Menu.popup`) and navigation
   * actions execute after Chromium's synchronous `before-mouse-event` stack unwinds.
   */
  scheduleDeferred?: (cb: () => void) => () => void
}

function defaultScheduleDeferred(cb: () => void): () => void {
  const handle = setImmediate(cb)
  return () => clearImmediate(handle)
}

/**
 * Pure read-only right-button drag tracker fed by Electron `webContents`'s `before-mouse-event`.
 *
 * When GREE touch emulation is applied, Chromium's `TouchEmulator` consumes right-button
 * `mouseDown`/`mouseMove`/`mouseUp` in the browser process before Blink DOM receives them and
 * immediately emits `context-menu` on `mouseDown`. `before-mouse-event` still observes all
 * three events ahead of `TouchEmulator`, so this tracker restores full mouse gestures without
 * blocking or modifying Chromium's event pipeline.
 */
export class BeforeMouseGestureTracker {
  private readonly isActive: () => boolean
  private readonly onPointerPhase: (phase: GesturePointerPhase) => void
  private readonly isSecondaryButtonPressed?: () => boolean | null
  private readonly now: () => number
  private readonly moveThrottleMs: number
  private readonly orphanCancelDelayMs: number
  private readonly scheduleDeferred: (cb: () => void) => () => void

  private tracking = false
  private lastMoveSentAt = 0
  private pendingMoveTimer: NodeJS.Timeout | null = null
  private orphanCancelTimer: NodeJS.Timeout | null = null
  private cancelPendingUp: (() => void) | null = null

  constructor(options: BeforeMouseGestureTrackerOptions) {
    this.isActive = options.isActive
    this.onPointerPhase = options.onPointerPhase
    this.isSecondaryButtonPressed = options.isSecondaryButtonPressed
    this.now = options.now ?? (() => Date.now())
    this.moveThrottleMs =
      typeof options.moveThrottleMs === 'number' &&
      Number.isFinite(options.moveThrottleMs) &&
      options.moveThrottleMs >= 0
        ? options.moveThrottleMs
        : BEFORE_MOUSE_GESTURE_MOVE_THROTTLE_MS
    this.orphanCancelDelayMs =
      typeof options.orphanCancelDelayMs === 'number' &&
      Number.isFinite(options.orphanCancelDelayMs) &&
      options.orphanCancelDelayMs >= 0
        ? options.orphanCancelDelayMs
        : BEFORE_MOUSE_GESTURE_ORPHAN_CANCEL_MS
    this.scheduleDeferred = options.scheduleDeferred ?? defaultScheduleDeferred
  }

  isTracking(): boolean {
    return this.tracking
  }

  handleBeforeMouseEvent(mouse: MouseInputEvent): void {
    if (mouse.type === 'mouseDown') {
      if (mouse.button === 'right') {
        if (!this.isActive()) {
          if (this.tracking || this.cancelPendingUp) {
            this.cancel()
          }
          return
        }
        this.clearPendingMoveTimer()
        this.clearOrphanCancelTimer()
        this.clearPendingUp()
        this.tracking = true
        this.lastMoveSentAt = this.now()
        this.onPointerPhase('down')
        return
      }
      if (this.tracking) {
        this.cancel()
      }
      return
    }

    if (mouse.type === 'mouseMove') {
      if (!this.tracking) return
      if (!this.isActive()) {
        this.cancel()
        return
      }
      const secondaryPressed = this.isSecondaryButtonPressed?.()
      if (secondaryPressed === false) {
        // Live hardware state can race ahead of a queued WM_RBUTTONUP during a fast flick:
        // defer cancellation briefly so a queued `mouseUp` still completes the gesture, while
        // a genuinely lost `mouseUp` aborts cleanly without drawing phantom trail frames.
        this.armOrphanCancelTimer()
        return
      }
      this.clearOrphanCancelTimer()
      const currentTime = this.now()
      const elapsed = currentTime - this.lastMoveSentAt
      if (elapsed >= this.moveThrottleMs) {
        this.flushPendingMove()
      } else if (!this.pendingMoveTimer) {
        this.pendingMoveTimer = setTimeout(() => {
          this.flushPendingMove()
        }, this.moveThrottleMs - elapsed)
        this.pendingMoveTimer.unref?.()
      }
      return
    }

    if (mouse.type === 'mouseUp') {
      if (!this.tracking) return
      if (mouse.button === 'right' || this.isSecondaryButtonPressed?.() === false) {
        this.finishDrag()
      }
    }
  }

  cancel(): void {
    const wasActive = this.tracking || this.cancelPendingUp !== null
    this.cleanup()
    if (wasActive) {
      this.onPointerPhase('cancel')
    }
  }

  /** Clears local tracking without emitting `cancel` (caller already cancelled `GestureManager`). */
  reset(): void {
    this.cleanup()
  }

  dispose(): void {
    this.cleanup()
  }

  private flushPendingMove(): void {
    this.clearPendingMoveTimer()
    if (!this.tracking) return
    this.lastMoveSentAt = this.now()
    this.onPointerPhase('move')
  }

  private finishDrag(): void {
    this.clearPendingMoveTimer()
    this.clearOrphanCancelTimer()
    // Capture the exact release cursor position synchronously so a fast flick activates before
    // any in-flight `context-menu` IPC arrives, while deferring `up` outside `before-mouse-event`.
    this.onPointerPhase('move')
    this.tracking = false
    this.clearPendingUp()
    this.cancelPendingUp = this.scheduleDeferred(() => {
      this.cancelPendingUp = null
      this.onPointerPhase('up')
    })
  }

  private armOrphanCancelTimer(): void {
    if (this.orphanCancelTimer) return
    this.orphanCancelTimer = setTimeout(() => {
      this.orphanCancelTimer = null
      if (!this.tracking) return
      if (this.isSecondaryButtonPressed?.() === false) {
        this.cancel()
      }
    }, this.orphanCancelDelayMs)
    this.orphanCancelTimer.unref?.()
  }

  private clearPendingMoveTimer(): void {
    if (this.pendingMoveTimer) {
      clearTimeout(this.pendingMoveTimer)
      this.pendingMoveTimer = null
    }
  }

  private clearOrphanCancelTimer(): void {
    if (this.orphanCancelTimer) {
      clearTimeout(this.orphanCancelTimer)
      this.orphanCancelTimer = null
    }
  }

  private clearPendingUp(): void {
    if (this.cancelPendingUp) {
      const cancel = this.cancelPendingUp
      this.cancelPendingUp = null
      cancel()
    }
  }

  private cleanup(): void {
    this.tracking = false
    this.clearPendingMoveTimer()
    this.clearOrphanCancelTimer()
    this.clearPendingUp()
  }
}
