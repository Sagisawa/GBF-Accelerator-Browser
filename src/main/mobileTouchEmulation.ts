import {
  DEFAULT_GREE_TOUCH_EMULATION_MODE,
  type GreeTouchEmulationMode,
} from '@shared/types'
import { isGBFGameApiHost } from './gbfDomains'
import type { DiagnosticsSink } from './diagnostics'

/** Touch points exposed to the page while emulation is active. */
export const MOBILE_TOUCH_MAX_POINTS = 5

/**
 * Per-view Blink setting applied strictly to `gree` (mobile SP) game views so
 * `navigator.maxTouchPoints` reports `0` on touch-capable Windows hosts too.
 * That keeps GBF's built-in `util/touch` mouse-to-touch shim active (matching
 * standard Macs and non-touch Windows PCs) with a native mouse cursor and zero
 * page JS/DOM injection. External / `web` / `steam` views never receive it.
 */
export const MOBILE_ZERO_TOUCH_POINTS_ARG = '--blink-settings=maxTouchPoints=0'

export function buildGameViewAdditionalArguments(mobileViewportMode: boolean): string[] {
  return mobileViewportMode ? [MOBILE_ZERO_TOUCH_POINTS_ARG] : []
}

/**
 * Documents whose interaction is drawn on a createjs canvas that only accepts touch events.
 *
 * GBF ships two rendering paths for these "productions": the DOM does the clicking on most
 * pages, but these put their buttons inside the canvas, and the canvas stops the timeline and
 * waits for a click before continuing. On a real phone that works; under Electron there are no
 * touch events to feed it, so the production freezes.
 *
 * Each entry traces back to a cjs script or view that calls `createjs.Touch.enable()` on a
 * canvas stage (under GREE's mobile UA, GBF's bundled createjs only binds `touchstart` /
 * `touchend` and drops desktop mouse events; legacy cjs scripts also reject any event where
 * `nativeEvent.type !== "touchstart"`):
 *   - `cjs/gacha_new_2025_scene1|2`, `gacha_rupie`, `gacha_new` → gacha result
 *   - `cjs/loginbonus_roulette_*`                               → free-draw roulette (`#gacharoulette`)
 *   - `cjs/lb_classup_result`                                   → battle result (LB breakthrough)
 *   - `cjs/transcendence_*`, `uncap_character/equipment_*`      → evolution / uncap
 *   - `cjs/awakening_lvup_result`                               → character arousal (`#arousal`)
 *   - `cjs/lb_exbonus_result`                                   → LB / ring ex-bonus (`#zenith`)
 *   - `cjs/jobchange`                                           → job change (`#job`)
 *   - `cjs/vyrn_sampo_result_*`                                 → Vyrn's stroll (`#vyrnsampo`)
 *   - `cjs/arcarum3_result`, `arcarum3_spellbook_choice`        → Arcarum 3 (`#arcarum3`)
 *   - `cjs/loginbonus_usual_*`, `loginbonus_welcome_home`       → login / comeback bonus
 *   - `cjs/teamraid_win/lose_*`, `guild_ability`, `teamraid_lotteryitem_result`, `gacha_event_*`
 *     → Guild Wars & event box gacha productions
 *   - `cjs/terra_checkpoint_route*`, `terra_map_goal/result`    → Terra board-map event
 *   - `cjs/world_map_*`, `quest_island_select_*`, `island_release_*`
 *     → airspace / island selection & island release canvases (`#quest/world`, `#quest/island`,
 *       `#quest/air_space`, `#quest/play_cjs`; excludes the `#quest` hub itself so `'auto'` users
 *       opening the DOM quest menu do not stay stuck in touch emulation on hash navigation)
 *   - `cjs/opening`                                             → tutorial / opening movie
 */
const TOUCH_ONLY_SURFACES: readonly RegExp[] = [
  // #gacha/normal/result/:type/:id(/:ticketId) and #gacha/result/:type/:id(/:ticketId)
  /^#gacha\/(?:normal\/)?result(?:[/?]|$)/i,
  // #gacharoulette/... — seasonal free-draw roulette wheel
  /^#gacharoulette(?:[/?]|$)/i,
  // #result/:raid_id plus the result_* variants (multi, quest, dungeon, result_foo_bar, ...)
  /^#result(?:_[a-z0-9_]+)?(?:[/?]|$)/i,
  // #evolution/:from/:kind/:id — character and weapon uncap
  /^#evolution(?:[/?]|$)/i,
  // #arousal/... — character awakening level-up production
  /^#arousal(?:[/?]|$)/i,
  // #zenith/... — character LB / ring ex-bonus production
  /^#zenith(?:[/?]|$)/i,
  // #job/... — job change production
  /^#job(?:[/?]|$)/i,
  // #vyrnsampo/... — Vyrn's stroll
  /^#vyrnsampo(?:[/?]|$)/i,
  // #arcarum3/... — Arcarum 3 dungeon result & spellbook choice
  /^#arcarum3(?:[/?]|$)/i,
  // #loginbonus/:cjsname and its limited / roulette / limited-quantity / comeback variants
  /^#(?:loginbonus|limitedloginbonus|rouletteloginbonus|limited_quantity_login_bonus|comeback_campaign_login_bonus)(?:[/?]|$)/i,
  // #event/teamraid*/... — Guild Wars result, guild ability, and lottery productions
  /^#event\/teamraid[^/?#]*\/(?:battle_result|trial_guild_result|guild_ability|lotteryitem)(?:[/?]|$)/i,
  // #event/:event_id/gacha/action|result/... — event box gacha productions
  /^#event\/[^/?#]+\/gacha\/(?:action|result)(?:[/?]|$)/i,
  // #event/terra*/... — Terra exploration board-map event
  /^#event\/terra[^/?#]*(?:[/?]|$)/i,
  // #quest/world|island|air_space|play_cjs — dedicated map / island / cjs screens,
  // deliberately excluding the `#quest` hub & DOM quest/raid finder routes
  /^#quest\/(?:world|island|air_space|play_cjs)(?:[/?]|$)/i,
  // #tutorial/... and #opmovie — opening sequence
  /^#(?:tutorial|opmovie)(?:[/?]|$)/i,
]

/**
 * Auth hash routes on the GBF game host where touch emulation stays off even in `'always'`
 * mode so GREE OAuth flows run on the unmodified input model.
 */
const EXCLUDED_AUTH_HASH = /^#authentication(?:[/?#]|$)/i

/**
 * Shared base URL gate for GREE CDP emulation: http(s) GBF game hosts excluding
 * `#authentication*` OAuth routes and non-GBF domains.
 */
export function isGreeEmulationBaseGameUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (!isGBFGameApiHost(parsed.hostname)) return false
    return !EXCLUDED_AUTH_HASH.test(parsed.hash)
  } catch {
    return false
  }
}

/**
 * Whether `rawUrl` should receive GREE touch emulation under the requested `mode`:
 * - `'off'` (default): never (relies on `MOBILE_ZERO_TOUCH_POINTS_ARG` + GBF's `util/touch` shim).
 * - `'auto'`: only the known createjs canvas production routes (`TOUCH_ONLY_SURFACES`).
 * - `'always'`: all GBF game pages under `isGBFGameApiHost`, excluding `#authentication*`.
 */
export function isGreeTouchEmulationTargetUrl(
  rawUrl: string,
  mode: GreeTouchEmulationMode = DEFAULT_GREE_TOUCH_EMULATION_MODE,
): boolean {
  if (mode === 'off' || !rawUrl) return false
  if (mode === 'always') {
    return isGreeEmulationBaseGameUrl(rawUrl)
  }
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
 * Optional CDP touch-emulation fallback for the GREE mobile-SP game view only.
 *
 * Under GREE's Android mobile UA (`isPcPlatform() === false`), GBF's `util/touch` shim only
 * translates `mousedown`/`mousemove`/`mouseup` into `touchstart`/`touchmove`/`touchend` when
 * `!("ontouchstart" in window) && navigator.maxTouchPoints === 0`. On standard Macs and
 * non-touch Windows PCs that already works natively; on touch-capable Windows hosts
 * (`maxTouchPoints > 0`), `util/touch` turns off and `createjs.Touch.enable(stage)` drops
 * mouse clicks.
 *
 * `gree` game views now pass `MOBILE_ZERO_TOUCH_POINTS_ARG` (`--blink-settings=maxTouchPoints=0`)
 * via `webPreferences.additionalArguments` so normal single-click flows work with the stock
 * native mouse cursor (default mode `'off'`). This controller stays available as a manual
 * `'auto'` / `'always'` fallback for multi-touch or any future `isTrusted` / `TouchEvent` check.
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
