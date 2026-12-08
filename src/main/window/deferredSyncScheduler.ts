/**
 * Coalesces bursty UI events (Ctrl+wheel zoom steps) into a single commit.
 *
 * Each commit persists `layout.json` synchronously and resizes the main window, so a wheel
 * burst must not commit per tick. Keyboard steps stay synchronous and call {@link cancel}
 * first, so a deferred commit never double-applies.
 */
export class DeferredSyncScheduler {
  private timer: NodeJS.Timeout | null = null
  private pending = false

  constructor(
    private readonly commit: () => void,
    private readonly delayMs: number,
  ) {}

  isPending(): boolean {
    return this.pending
  }

  /** Marks a commit pending and (re)arms the settle timer. */
  schedule(): void {
    this.pending = true
    this.cancelTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, this.delayMs)
    this.timer.unref?.()
  }

  /** Runs the pending commit now, if any. Safe to call at any time. */
  flush(): void {
    this.cancelTimer()
    if (!this.pending) return
    this.pending = false
    this.commit()
  }

  /** Drops the pending commit without running it. */
  cancel(): void {
    this.cancelTimer()
    this.pending = false
  }

  private cancelTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
