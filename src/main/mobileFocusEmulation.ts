import type { DiagnosticsSink } from './diagnostics'
import {
  isGreeEmulationBaseGameUrl,
  type TouchEmulatableWebContents,
  type TouchEmulationDebugger,
} from './mobileTouchEmulation'

/**
 * Whether `rawUrl` should receive GREE CDP focus emulation:
 * http(s) GBF game hosts excluding `#authentication*` OAuth routes and non-GBF domains.
 */
export function isGreeFocusEmulationTargetUrl(rawUrl: string): boolean {
  return isGreeEmulationBaseGameUrl(rawUrl)
}

/**
 * Enables Chromium CDP focus emulation (`Emulation.setFocusEmulationEnabled`) on the GREE
 * mobile-SP game view only, so audio continues when unfocused/minimized without mutating
 * main-world JS or DOM.
 *
 * Shares the same debugger session as `MobileTouchEmulationController` and
 * `ExtensionHostBridge` and therefore NEVER calls `dbg.detach()`. Unlike touch emulation,
 * disabling focus emulation mid-document restores real focus/visibility state immediately
 * without requiring a page reload.
 *
 * `web`/`steam` partitions never reach this controller.
 */
export class MobileFocusEmulationController {
  private enabled: boolean
  private target: TouchEmulatableWebContents | null = null
  private applied = false
  private tail: Promise<void> = Promise.resolve()
  private generation = 0
  private readonly diagnostics?: DiagnosticsSink

  constructor(initialEnabled = false, diagnostics?: DiagnosticsSink) {
    this.enabled = Boolean(initialEnabled)
    this.diagnostics = diagnostics
  }

  isEnabled(): boolean {
    return this.enabled
  }

  isApplied(): boolean {
    return this.applied
  }

  /**
   * True while an override is installed or still being installed. Callers guarding teardown
   * or deciding whether to sync must use this rather than `isApplied()`, so an in-flight
   * `apply()` gets cancelled before it lands.
   */
  hasActiveOrPendingOverride(): boolean {
    return this.enabled || this.applied
  }

  async setEnabled(enabled: boolean, wc: TouchEmulatableWebContents | null): Promise<void> {
    const next = Boolean(enabled)
    if (this.enabled === next) {
      if (next && wc) {
        await this.sync(wc)
      }
      return
    }
    this.enabled = next
    this.generation++
    if (!next) {
      await this.release(wc)
      return
    }
    if (wc) {
      await this.sync(wc)
    }
  }

  async sync(wc: TouchEmulatableWebContents | null): Promise<void> {
    if (!this.enabled) {
      await this.release(wc)
      return
    }
    if (!wc || wc.isDestroyed()) return
    if (this.target !== wc) {
      this.target = wc
      this.applied = false
      this.generation++
    }
    if (this.applied && this.isSessionLive(wc)) return

    const gen = this.generation
    await this.enqueue(() => this.apply(wc, gen))
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.tail.then(task, task)
    this.tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private isSessionLive(wc: TouchEmulatableWebContents): boolean {
    if (wc.isDestroyed()) return false
    try {
      return wc.debugger.isAttached()
    } catch {
      return false
    }
  }

  private async apply(wc: TouchEmulatableWebContents, gen: number): Promise<void> {
    if (!this.enabled || gen !== this.generation) return
    if (wc.isDestroyed()) return
    if (this.applied && this.isSessionLive(wc)) return
    this.applied = false

    const dbg = wc.debugger
    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3')
      }
    } catch (error) {
      this.report('mobile-focus-emulation-attach-failed', error)
      return
    }

    try {
      await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    } catch (error) {
      this.applied = false
      await this.clearOverrides(dbg)
      this.report('mobile-focus-emulation-apply-failed', error)
      return
    }

    if (!this.enabled || gen !== this.generation) {
      await this.clearOverrides(dbg)
      return
    }
    this.applied = true
    this.report('mobile-focus-emulation-applied')
  }

  /** Best-effort undo without detaching the shared CDP session. */
  private async clearOverrides(dbg: TouchEmulationDebugger): Promise<void> {
    try {
      if (!dbg.isAttached()) return
      await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false })
    } catch {
      // Transient navigation / teardown failures are not actionable.
    }
  }

  async release(wc?: TouchEmulatableWebContents | null): Promise<void> {
    const target = wc ?? this.target
    const wasApplied = this.applied
    this.applied = false
    this.target = null
    this.generation++
    if (!target || target.isDestroyed() || !wasApplied) {
      return
    }
    await this.enqueue(() => this.clearOverrides(target.debugger))
  }

  private report(event: string, error?: unknown): void {
    this.diagnostics?.({
      category: 'session',
      event,
      ...(error ? { message: error instanceof Error ? error.message : String(error) } : {}),
    })
  }
}
