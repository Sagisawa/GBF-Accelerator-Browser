import { isGBFGameApiHost } from './gbfDomains'
import type { DiagnosticsSink } from './diagnostics'

/** Touch points exposed to the page while emulation is active. */
export const MOBILE_TOUCH_MAX_POINTS = 5

/**
 * Routes whose rendering is canvas-only and therefore unreachable with a mouse:
 * `#gacha/normal/result/:type/:id(/:ticketId)` and `#gacha/result/:type/:id(/:ticketId)`
 * both render the result animation through createjs.
 */
const GACHA_RESULT_HASH = /#gacha\/(?:normal\/)?result(?:\/|$)/i

/**
 * True only for the GBF gacha result document, the single page in the SP build whose
 * interaction lives inside a createjs canvas. Everything else keeps the stock input model.
 */
export function isGreeTouchEmulationTargetUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (!isGBFGameApiHost(parsed.hostname)) return false
    return GACHA_RESULT_HASH.test(parsed.hash)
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
 * GBF's SP gacha animation renders into a createjs canvas and calls
 * `createjs.Touch.enable(stage)` unconditionally (the bundled createjs hard-codes
 * `Touch.isSupported()` to `true`). Once enabled, `Stage.handleEvent` only accepts
 * `touchstart`/`touchmove`/`touchend` and silently drops every mouse event, while the
 * Electron renderer never exposes the TouchEvent API — so the animation's "skip / tap to
 * continue" frame can never be dismissed with a mouse.
 *
 * Emulation restores the missing half of that contract, and only for the gacha result
 * document (`isGreeTouchEmulationTargetUrl`). Because the emission mode is additive,
 * switching it ON mid-document is harmless; switching it OFF mid-document is not, since the
 * document may have bound touch listeners at load and would then lose them. A full
 * navigation may flip either way, because the next document reads the state at load.
 *
 * `web`/`steam` partitions never reach this controller.
 */
export class MobileTouchEmulationController {
  private enabled: boolean
  private target: TouchEmulatableWebContents | null = null
  private applied = false
  private inFlight: Promise<void> | null = null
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
    }
    if (this.applied) return

    const gen = this.generation
    const previous = this.inFlight ?? Promise.resolve()
    const next = previous.then(
      () => this.apply(wc, gen),
      () => this.apply(wc, gen),
    )
    this.inFlight = next
    try {
      await next
    } finally {
      if (this.inFlight === next) {
        this.inFlight = null
      }
    }
  }

  private async apply(wc: TouchEmulatableWebContents, gen: number): Promise<void> {
    if (!this.enabled || gen !== this.generation || this.applied) return
    if (wc.isDestroyed()) return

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
      this.report('mobile-touch-emulation-apply-failed', error)
      return
    }

    if (!this.enabled || gen !== this.generation) {
      // Disabled while the commands were in flight; leave teardown to release().
      return
    }
    this.applied = true
    this.report('mobile-touch-emulation-applied')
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
    this.inFlight = null
    if (!target || target.isDestroyed() || !wasApplied) return

    const dbg = target.debugger
    try {
      if (!dbg.isAttached()) return
      await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: false })
      await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false })
    } catch {
      // Transient navigation / teardown failures are not actionable.
    }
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
