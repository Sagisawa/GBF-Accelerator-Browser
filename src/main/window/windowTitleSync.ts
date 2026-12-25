export const DEFAULT_WINDOW_TITLE_SYNC_THROTTLE_MS = 120

export interface OsTitleTargetWindow {
  isDestroyed(): boolean
  setTitle(title: string): void
}

/**
 * Deduplicates OS `setTitle()` calls so identical titles never reach DWM/WindowServer.
 */
export class OsWindowTitleDeduper {
  private lastApplied: string

  constructor(initialTitle = '') {
    this.lastApplied = initialTitle
  }

  seed(title: string): void {
    this.lastApplied = title
  }

  applyTitle(win: OsTitleTargetWindow | null | undefined, nextTitle: string): boolean {
    if (!win || win.isDestroyed()) return false
    if (nextTitle === this.lastApplied) return false
    this.lastApplied = nextTitle
    win.setTitle(nextTitle)
    return true
  }

  getLastApplied(): string {
    return this.lastApplied
  }

  reset(): void {
    this.lastApplied = ''
  }
}

export interface WindowTitleSyncOptions {
  /** Leading + trailing throttle window in ms (defaults to 120ms). */
  throttleMs?: number
  /** Returns false once the owning window or tab is gone so trailing edges bail cleanly. */
  isAlive: () => boolean
  /** Applies the current title immediately (e.g. OS window title and/or titlebar state push). */
  apply: () => void
}

/**
 * Leading + trailing throttled synchronizer for window and tab titles.
 * Countdown / marquee pages can rewrite `<title>` several times per second; the first update
 * of a burst applies immediately, and subsequent rapid updates coalesce into one trailing edge.
 */
export class WindowTitleSync {
  private readonly throttleMs: number
  private readonly isAlive: () => boolean
  private readonly applyFn: () => void
  private timer: NodeJS.Timeout | null = null
  private pending = false

  constructor(options: WindowTitleSyncOptions) {
    this.throttleMs =
      typeof options.throttleMs === 'number' &&
      Number.isFinite(options.throttleMs) &&
      options.throttleMs >= 0
        ? options.throttleMs
        : DEFAULT_WINDOW_TITLE_SYNC_THROTTLE_MS
    this.isAlive = options.isAlive
    this.applyFn = options.apply
  }

  /** Applies immediately without starting or modifying any throttle timer. */
  syncNow(): void {
    if (!this.isAlive()) return
    this.applyFn()
  }

  /** Leading + trailing throttled sync. */
  schedule(): void {
    if (!this.isAlive()) return
    if (this.timer) {
      this.pending = true
      return
    }
    this.applyFn()
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.pending) return
      this.pending = false
      this.schedule()
    }, this.throttleMs)
    this.timer.unref?.()
  }

  /** Cancels any pending trailing sync timer without applying. */
  clear(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.pending = false
  }

  dispose(): void {
    this.clear()
  }

  hasPendingTimer(): boolean {
    return this.timer !== null
  }
}
