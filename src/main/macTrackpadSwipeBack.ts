/**
 * macOS trackpad two-finger swipe navigation (back / forward) — wiring.
 *
 * Why this exists: Chromium/Electron do not implement macOS swipe navigation at all.
 * Measured on Electron 45.5.0 (Chromium 156): a two-finger horizontal swipe produced
 * 836 gesture events and zero navigations, and Electron's `input-event` carries no
 * deltaX/deltaY at all. Chrome's implementation lives in `chrome/browser/ui/cocoa`
 * (`HistorySwiper`), a layer Electron does not compile — verified by symbol comparison
 * (HistorySwiper / TabStripModel / BookmarkBarView present in Chrome, absent in Electron).
 *
 * So the gesture is recognised natively in `native/mac_clip.mm` (observation only,
 * never consumes the event) and this module only decides whether to act. The decision
 * itself is a pure function in `macTrackpadSwipePolicy.ts`; nothing here touches the
 * page, injects DOM/CSS, or synthesises input — it calls the project's single
 * back-navigation entry point.
 *
 * Behaviour is OFF unless `GBF_SWIPE_BACK` is set:
 *   GBF_SWIPE_BACK=dry  observe + log only, never navigates
 *   GBF_SWIPE_BACK=1    observe + log + navigate back when the gesture qualifies
 */
import { app, systemPreferences, type WebContents } from 'electron'
import type { DiagnosticsSink } from './diagnostics'
import type { MacScrollSwipeGesture } from './macClipHelper'
import {
  backDirectionSign,
  classifyTrackpadGesture,
  historyBlocker,
  resolveEffectiveSwipeMode,
  resolveSwipeThresholds,
  resolveTrackpadSwipeMode,
  shouldRecordSwipeGesture,
  type SwipeThresholds,
  type SwipeVerdict,
  type TrackpadSwipeConfig,
  type TrackpadSwipeMode,
} from './macTrackpadSwipePolicy'
import {
  canNavigateHistoryBack,
  canNavigateHistoryForward,
  navigateHistoryBack,
  navigateHistoryForward,
} from './window/historyNavigation'

export { resolveTrackpadSwipeMode }
export type { TrackpadSwipeConfig, TrackpadSwipeMode }

let lastTriggerAt = 0

/**
 * The mode this process should run in: the setting decides, the developer env vars can
 * force `dry`/`act` but only outside packaged builds. Used both for the per-gesture
 * decision and for deciding whether the native monitor should be installed at all, so a
 * dry-run session still works while the setting is off.
 */
export function resolveActiveSwipeMode(config: TrackpadSwipeConfig | null): TrackpadSwipeMode {
  const devOverrides = !app.isPackaged
  const envMode = devOverrides ? resolveTrackpadSwipeMode() : 'off'
  return resolveEffectiveSwipeMode(envMode, Boolean(config?.enabled))
}

/**
 * Reads the system "swipe between pages" preference. Cached briefly: it is a
 * CFPreferences lookup, the value changes only when the user edits System Settings, and
 * a gesture should not pay for a system call every time.
 */
const SYSTEM_SWIPE_CACHE_MS = 500
let systemSwipeCache: { value: boolean; at: number } | null = null

export function isSystemSwipeBetweenPagesEnabled(): boolean {
  return readSystemSwipeEnabled()
}

function readSystemSwipeEnabled(): boolean {
  if (process.platform !== 'darwin') return false
  const now = Date.now()
  if (systemSwipeCache && now - systemSwipeCache.at < SYSTEM_SWIPE_CACHE_MS) {
    return systemSwipeCache.value
  }
  let value = false
  try {
    value = systemPreferences.isSwipeTrackingFromScrollEventsEnabled()
  } catch {
    value = false
  }
  systemSwipeCache = { value, at: now }
  return value
}

function log(line: string): void {
  console.log(`[swipe-back] ${line}`)
}

/**
 * Writes the gesture decision to the debug diagnostics timeline. Console logs never reach
 * a user's report — the diagnostics controller records structured entries separately — so
 * without this a "swiping does nothing" report would carry no evidence at all.
 */
function recordSwipeDiagnostics(
  gesture: MacScrollSwipeGesture,
  verdict: SwipeVerdict,
  thresholds: SwipeThresholds,
  mode: TrackpadSwipeMode,
  focused: boolean,
  systemSwipeEnabled: boolean,
  sink: DiagnosticsSink | null | undefined,
): void {
  if (!sink?.isEnabled()) return
  if (!shouldRecordSwipeGesture(gesture, verdict, thresholds)) return
  sink({
    category: 'nav',
    event: 'trackpad-swipe',
    message: `${verdict.action}${verdict.reason ? `: ${verdict.reason}` : ''}`,
    data: {
      action: verdict.action,
      reason: verdict.reason ?? null,
      sumX: Math.round(verdict.sumX),
      sumY: Math.round(gesture.sumY),
      samples: gesture.samples,
      durationMs: Math.round(gesture.durationMs),
      momentum: gesture.closedByMomentum,
      cancelled: gesture.cancelled,
      focused,
      mode,
      systemSwipe: systemSwipeEnabled,
    },
  })
}

/** Ignore lines are useful while tuning but noise in daily use; dry mode always logs. */
function isVerboseLogging(mode: TrackpadSwipeMode, devOverrides: boolean): boolean {
  return mode === 'dry' || (devOverrides && process.env.GBF_SWIPE_DEBUG === '1')
}

/**
 * Feeds one completed native gesture through the policy and, when it qualifies, calls
 * the project's single history entry point.
 *
 * History is queried only for the direction the gesture actually asked for, so vertical
 * scrolling never touches `navigationHistory`, and the log never reports availability
 * for a direction nobody is going to take.
 */
export function handleTrackpadSwipeGesture(
  gesture: MacScrollSwipeGesture,
  deps: {
    getWebContents: () => WebContents | null
    getConfig?: () => TrackpadSwipeConfig | null
    /** Debug diagnostics sink; only written when the user has debug mode on. */
    getDiagnostics?: () => DiagnosticsSink | null
  },
): void {
  const devOverrides = !app.isPackaged
  const config = deps.getConfig?.() ?? null
  const mode = resolveActiveSwipeMode(config)
  if (mode === 'off') return

  const wc = deps.getWebContents()
  const alive = Boolean(wc && !wc.isDestroyed())
  const focused = alive && Boolean(wc?.isFocused())

  const thresholds = resolveSwipeThresholds(
    backDirectionSign(config?.backDirection ?? 'left'),
    devOverrides,
  )

  const systemSwipeEnabled = readSystemSwipeEnabled()
  let verdict = classifyTrackpadGesture(
    gesture,
    {
      focused,
      systemSwipeEnabled,
      msSinceLastTrigger: lastTriggerAt === 0 ? Infinity : Date.now() - lastTriggerAt,
    },
    thresholds,
  )

  // Resolve the history question up front so the verdict reported to diagnostics is the
  // final one, including "the gesture was fine but there is nowhere to go".
  if (mode === 'act' && verdict.action !== 'ignore' && wc) {
    const canStep =
      verdict.action === 'back' ? canNavigateHistoryBack(wc) : canNavigateHistoryForward(wc)
    const blocker = historyBlocker(verdict.action, canStep)
    if (blocker) {
      verdict = { ...verdict, action: 'ignore', reason: blocker }
    }
  }

  recordSwipeDiagnostics(
    gesture,
    verdict,
    thresholds,
    mode,
    focused,
    systemSwipeEnabled,
    deps.getDiagnostics?.(),
  )

  const verbose = isVerboseLogging(mode, devOverrides)
  const summary =
    `sumX=${verdict.sumX.toFixed(1)} sumY=${gesture.sumY.toFixed(1)}` +
    ` samples=${gesture.samples} dur=${gesture.durationMs.toFixed(0)}ms` +
    ` momentum=${gesture.closedByMomentum ? 'yes' : 'no'}` +
    ` focus=${focused ? 'yes' : 'no'}`

  if (verdict.action === 'ignore') {
    if (verbose) log(`${summary} => ignore(${verdict.reason})`)
    return
  }
  if (mode === 'dry') {
    log(`${summary} => would-${verdict.action} (dry)`)
    return
  }
  if (!wc) return

  const navigated =
    verdict.action === 'back' ? navigateHistoryBack(wc) : navigateHistoryForward(wc)
  if (navigated) {
    lastTriggerAt = Date.now()
    log(`${summary} => ${verdict.action}`)
  } else {
    log(`${summary} => ${verdict.action}-failed`)
  }
}
