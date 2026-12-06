import { isGBFGameApiHost } from './gbfDomains'
import type { DiagnosticsSink } from './diagnostics'

/** Touch points exposed to the page while emulation is active. */
export const MOBILE_TOUCH_MAX_POINTS = 5

/**
 * Documents whose interaction is drawn on a createjs canvas that only accepts touch events.
 *
 * GBF ships two rendering paths for these "productions": the DOM does the clicking on most
 * pages, but these put their buttons inside the canvas, and the canvas stops the timeline and
 * waits for a click before continuing. On a real phone that works; under Electron there are no
 * touch events to feed it, so the production freezes.
 *
 * Each entry traces back to a cjs script that calls `createjs.Touch.enable()` *and* parks the
 * timeline on an `addEventListener("click")`:
 *   - `cjs/gacha_new_2025_scene1|2`     → gacha result
 *   - `cjs/lb_classup_result`           → battle result (level-cap breakthrough)
 *   - `cjs/transcendence_*`             → evolution / uncap
 *   - `cjs/vyrn_sampo_result_*`         → Vyrn's stroll result
 *   - `cjs/loginbonus_usual_*`          → login bonus (skip button only)
 */
const TOUCH_ONLY_SURFACES: readonly RegExp[] = [
  // #gacha/normal/result/:type/:id(/:ticketId) and #gacha/result/:type/:id(/:ticketId)
  /^#gacha\/(?:normal\/)?result(?:[/?]|$)/i,
  // #result/:raid_id plus the result_* variants (multi, quest, dungeon, result_foo_bar, ...)
  /^#result(?:_[a-z0-9_]+)?(?:[/?]|$)/i,
  // #evolution/:from/:kind/:id — character and weapon uncap
  /^#evolution(?:[/?]|$)/i,
  // #vyrnsampo/... — Vyrn's stroll
  /^#vyrnsampo(?:[/?]|$)/i,
  // #loginbonus/:cjsname and its limited / roulette / limited-quantity variants
  /^#(?:loginbonus|limitedloginbonus|rouletteloginbonus|limited_quantity_login_bonus)(?:[/?]|$)/i,
]

/**
 * True only for the GBF documents whose interaction lives inside a createjs canvas.
 * Everything else keeps the stock input model.
 */
export function isGreeTouchEmulationTargetUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (!isGBFGameApiHost(parsed.hostname)) return false
    return TOUCH_ONLY_SURFACES.some((pattern) => pattern.test(parsed.hash))
  } catch {
    return false
  }
}

/**
 * Mouse-to-touch emission mode.
 *
 * `desktop` dispatches the synthesized touch events *in addition to* the original mouse
 * events, so pages that only listen to `mousedown`/`click` (the raid-ID auto paste probe,
 * bookmark side buttons, native anchors) keep working unchanged. `mobile` would replace
 * the mouse events entirely, which is what DevTools device mode does but is too invasive
 * for a permanent, always-on override.
 */
export const MOBILE_TOUCH_EMIT_CONFIGURATION = 'desktop' as const

export interface TouchEmulationDebugger {
  isAttached(): boolean
  attach(protocolVersion?: string): void
  /** Never called: the session is shared with the extension bridge. Kept so tests can assert that. */
  detach(): void
  sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown>
}

export interface TouchEmulatableWebContents {
  isDestroyed(): boolean
  debugger: TouchEmulationDebugger
}

/**
 * Enables Chromium touch emulation on the GREE mobile-SP game view only.
 *
 * Every production in `TOUCH_ONLY_SURFACES` (gacha result, battle result, uncap, Vyrn's
 * stroll, login bonus) renders into a createjs canvas and calls
 * `createjs.Touch.enable(stage)` unconditionally (the bundled createjs hard-codes
 * `Touch.isSupported()` to `true`). Once enabled, `Stage.handleEvent` only accepts
 * `touchstart`/`touchmove`/`touchend` and silently drops every mouse event, while the
 * Electron renderer never exposes the TouchEvent API — so the "skip / tap to continue"
 * frame can never be dismissed with a mouse.
 *
 * Emulation restores the missing half of that contract, and only for the documents whose
 * interaction lives on such a canvas (`isGreeTouchEmulationTargetUrl`). Because the emission
 * mode is additive, switching it ON mid-document is harmless; switching it OFF mid-document is
 * not, since the document may have bound touch listeners at load and would then lose them. A
 * full navigation may flip either way, because the next document reads the state at load.
 *
 * `web`/`steam` partitions never reach this controller.
 */
export class MobileTouchEmulationController {
  private enabled: boolean
  private target: TouchEmulatableWebContents | null = null
  private applied = false
  /**
   * Tail of the serialized CDP chain.
   *
   * `apply()` and the teardown `release()` schedules must never overlap: two interleaved
   * command pairs can leave Chromium on the wrong final state (a late
   * `setTouchEmulationEnabled(true)` landing after the `false` that was meant to undo it),
   * and a cancelled generation would clear the overrides a newer one just installed.
   */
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
   * True while an override is in effect *or* still being installed.
   *
   * Callers that decide whether a sync is worth doing must use this instead of
   * `isApplied()`: `apply()` parks on its CDP commands with `enabled === true` and
   * `applied === false`, and a guard that only looks at `applied` would skip the very call
   * that has to cancel it — leaving the overrides on a page (or partition) that is no longer
   * gated by the switch.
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
      // Any apply still queued for the previous document must not install the override on it
      // (nor claim `applied` for the document that is now on screen).
      this.generation++
    }
    // `applied` alone is not proof that the override is live: an external detach (DevTools,
    // an extension unregistering) makes Chromium drop every `Emulation.*` override while the
    // flag stays set. Re-attaching is the only way back.
    if (this.applied && this.isSessionLive(wc)) return

    const gen = this.generation
    await this.enqueue(() => this.apply(wc, gen))
  }

  /**
   * Appends a CDP pass to the single serialized chain. Every pass re-reads `enabled` /
   * `generation` when its turn comes, so a queued pass that is already obsolete becomes a
   * no-op instead of racing the one before it.
   */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.tail.then(task, task)
    // Keep the chain usable even if a pass ever throws; each pass already reports its own
    // failures, this is only belt and braces.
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
    // The prior session is gone (or never applied); clear `applied` before attaching so a failed
    // re-attach does not leave `isApplied()` falsely reporting true.
    this.applied = false

    const dbg = wc.debugger
    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3')
      }
    } catch (error) {
      this.report('mobile-touch-emulation-attach-failed', error)
      return
    }

    try {
      await dbg.sendCommand('Emulation.setTouchEmulationEnabled', {
        enabled: true,
        maxTouchPoints: MOBILE_TOUCH_MAX_POINTS,
      })
      await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', {
        enabled: true,
        configuration: MOBILE_TOUCH_EMIT_CONFIGURATION,
      })
    } catch (error) {
      this.applied = false
      // The first command may already have landed, and `release()` has nothing to undo (it
      // saw `applied === false`), so a half-applied override has to be cleared here. The
      // chain is serialized, so this cannot wipe a newer generation: that one is still
      // queued behind us and re-applies when its turn comes.
      await this.clearOverrides(dbg)
      this.report('mobile-touch-emulation-apply-failed', error)
      return
    }

    if (!this.enabled || gen !== this.generation) {
      // Disabled (or retargeted) while the commands were in flight. `release()` already ran
      // and saw nothing applied, so leaving teardown to it would strand the override on a
      // page that is no longer gated by the switch.
      await this.clearOverrides(dbg)
      return
    }
    this.applied = true
    this.report('mobile-touch-emulation-applied')
  }

  /** Best-effort undo; a detached or closing session is not actionable. */
  private async clearOverrides(dbg: TouchEmulationDebugger): Promise<void> {
    try {
      if (!dbg.isAttached()) return
      await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: false })
      await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false })
    } catch {
      // Transient navigation / teardown failures are not actionable.
    }
  }

  /**
   * Clears the overrides but keeps the debugger session. `ExtensionHostBridge` shares the
   * same session for its `Network.enable` capture and cannot tell who attached it, so
   * detaching here would silently cut off extension traffic mid-session. The session itself
   * costs nothing once no override is set.
   */
  async release(wc?: TouchEmulatableWebContents | null): Promise<void> {
    const target = wc ?? this.target
    const wasApplied = this.applied
    this.applied = false
    this.target = null
    // A pass that is still parked on its CDP commands must not resurrect the override once
    // it resumes; the generation check in `apply()` is what tells it to undo itself instead.
    this.generation++
    if (!target || target.isDestroyed() || !wasApplied) {
      // Nothing was applied, so there is nothing to clear. If an `apply()` is still in
      // flight it will see the new generation (or `enabled === false`) and undo its own
      // commands; queueing a second teardown here would race that cleanup.
      return
    }
    await this.enqueue(() => this.clearOverrides(target.debugger))
  }

  private report(event: string, error?: unknown): void {
    this.diagnostics?.({
      category: 'session',
      event,
      ...(error ? { message: error instanceof Error ? error.message : String(error) } : {}),
      data: { maxTouchPoints: MOBILE_TOUCH_MAX_POINTS },
    })
  }
}
