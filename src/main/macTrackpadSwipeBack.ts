/**
 * macOS trackpad two-finger swipe navigation (back / forward) — wiring & target router.
 *
 * Why this exists: Chromium/Electron do not implement macOS swipe navigation at all.
 * Measured on Electron 45.5.0 (Chromium 156): a two-finger horizontal swipe produced
 * 836 gesture events and zero navigations, and Electron's `input-event` carries no
 * deltaX/deltaY at all. Chrome's implementation lives in `chrome/browser/ui/cocoa`
 * (`HistorySwiper`), a layer Electron does not compile — verified by symbol comparison
 * (HistorySwiper / TabStripModel / BookmarkBarView present in Chrome, absent in Electron).
 *
 * So the gesture is recognised natively in `native/mac_clip.mm` (observation only,
 * never consumes the event) and routed here to the matching game/companion window target.
 * The decision itself is a pure function in `macTrackpadSwipePolicy.ts`; nothing here
 * touches the page, injects DOM/CSS, or synthesises input — it calls the project's
 * single back/forward navigation entry points.
 *
 * Behaviour follows `appSettings.trackpadSwipeEnabled` (default on for macOS, off
 * elsewhere) and supports both back and forward. In development (`!app.isPackaged`),
 * `GBF_SWIPE_BACK=dry|1` and `GBF_SWIPE_BACK_DIR=1|-1` can override the setting for tuning.
 */
import { app, systemPreferences, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import type { DiagnosticsSink } from './diagnostics'
import {
  getMacWindowNumber,
  registerMacScrollSwipeListener,
  removeMacSwipeOverlay,
  syncMacSwipeOverlayState,
  type MacScrollSwipeGesture,
} from './macClipHelper'
import {
  backDirectionSign,
  classifyTrackpadGesture,
  historyBlocker,
  isPointInsideBounds,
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

export interface TrackpadSwipeTarget {
  id: string
  getWindow: () => BaseWindow | null
  getWebContents: () => WebContents | null
  getGameBounds: () => Rectangle | null
  isGameVisible: () => boolean
  getConfig: () => TrackpadSwipeConfig | null
  getTheme?: () => 'light' | 'dark'
  getDiagnostics?: () => DiagnosticsSink | null
}

const lastTriggerByTarget = new Map<string, number>()
const lastWindowNumberByTarget = new Map<string, number>()
const registeredTargets = new Map<string, TrackpadSwipeTarget>()
let disposeNativeMonitor: (() => void) | null = null

function isDevOverridesAllowed(): boolean {
  return !(app?.isPackaged ?? false)
}

/**
 * The mode this process should run in: the setting decides, the developer env vars can
 * force `dry`/`act` but only outside packaged builds. Used both for the per-gesture
 * decision and for deciding whether the native monitor should be installed at all, so a
 * dry-run session still works while the setting is off.
 */
export function resolveActiveSwipeMode(config: TrackpadSwipeConfig | null): TrackpadSwipeMode {
  const devOverrides = isDevOverridesAllowed()
  const envMode = devOverrides ? resolveTrackpadSwipeMode() : 'off'
  return resolveEffectiveSwipeMode(envMode, Boolean(config?.enabled))
}

/**
 * Reads the system "swipe between pages" preference. Cached briefly for gesture hot-path
 * checks (`fresh = false`); Settings UI status checks pass `fresh = true` to avoid stale reads.
 */
const SYSTEM_SWIPE_CACHE_MS = 500
let systemSwipeCache: { value: boolean; at: number } | null = null

export function isSystemSwipeBetweenPagesEnabled(fresh = false): boolean {
  return readSystemSwipeEnabled(fresh)
}

function readSystemSwipeEnabled(fresh = false): boolean {
  if (process.platform !== 'darwin') return false
  const now = Date.now()
  if (!fresh && systemSwipeCache && now - systemSwipeCache.at < SYSTEM_SWIPE_CACHE_MS) {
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
  inGameView: boolean,
  systemSwipeEnabled: boolean,
  targetId: string,
  sink: DiagnosticsSink | null | undefined,
): void {
  if (!sink?.isEnabled()) return
  if (!shouldRecordSwipeGesture(gesture, verdict, thresholds)) return
  sink({
    category: 'nav',
    event: 'trackpad-swipe',
    message: `${verdict.action}${verdict.reason ? `: ${verdict.reason}` : ''}`,
    data: {
      targetId,
      action: verdict.action,
      reason: verdict.reason ?? null,
      sumX: Math.round(verdict.sumX),
      sumY: Math.round(gesture.sumY),
      samples: gesture.samples,
      durationMs: Math.round(gesture.durationMs),
      momentum: gesture.closedByMomentum,
      cancelled: gesture.cancelled,
      focused,
      inGameView,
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
    targetId?: string
    inGameView?: boolean
    getWebContents: () => WebContents | null
    getConfig?: () => TrackpadSwipeConfig | null
    /** Debug diagnostics sink; only written when the user has debug mode on. */
    getDiagnostics?: () => DiagnosticsSink | null
  },
): void {
  const devOverrides = isDevOverridesAllowed()
  const config = deps.getConfig?.() ?? null
  const mode = resolveActiveSwipeMode(config)
  if (mode === 'off') return

  const targetKey = deps.targetId ?? 'default'
  const inGameView = deps.inGameView ?? true
  const wc = deps.getWebContents()
  const alive = Boolean(wc && !wc.isDestroyed())
  const focused = alive && Boolean(wc?.isFocused())

  const thresholds = resolveSwipeThresholds(
    backDirectionSign(config?.backDirection ?? 'left'),
    devOverrides,
  )

  const lastTriggerAt = lastTriggerByTarget.get(targetKey) ?? 0
  const systemSwipeEnabled = readSystemSwipeEnabled()
  let verdict = classifyTrackpadGesture(
    gesture,
    {
      focused,
      inGameView,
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
    inGameView,
    systemSwipeEnabled,
    targetKey,
    deps.getDiagnostics?.(),
  )

  const verbose = isVerboseLogging(mode, devOverrides)
  const summary =
    `target=${targetKey} sumX=${verdict.sumX.toFixed(1)} sumY=${gesture.sumY.toFixed(1)}` +
    ` samples=${gesture.samples} dur=${gesture.durationMs.toFixed(0)}ms` +
    ` momentum=${gesture.closedByMomentum ? 'yes' : 'no'}` +
    ` focus=${focused ? 'yes' : 'no'} inGame=${inGameView ? 'yes' : 'no'}`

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
    lastTriggerByTarget.set(targetKey, Date.now())
    syncTrackpadSwipeTargetOverlay(targetKey)
    log(`${summary} => ${verdict.action}`)
  } else {
    log(`${summary} => ${verdict.action}-failed`)
  }
}

function dispatchTrackpadSwipeGesture(gesture: MacScrollSwipeGesture): void {
  if (registeredTargets.size === 0) return

  let matchedTarget: TrackpadSwipeTarget | null = null
  let inGameView = true

  if (typeof gesture.windowNumber === 'number' && gesture.windowNumber > 0) {
    for (const target of registeredTargets.values()) {
      const winNum = getMacWindowNumber(target.getWindow())
      if (winNum !== null && winNum === gesture.windowNumber) {
        matchedTarget = target
        break
      }
    }
    // Event arrived over a non-game window (e.g. detached tool panel, DevTools, overlay)
    // or another app window: drop it silently so unrelated profiles never log `not-focused`.
    if (!matchedTarget) return

    const visible = matchedTarget.isGameVisible()
    const hasCoords =
      typeof gesture.locationX === 'number' && typeof gesture.locationY === 'number'
    inGameView = visible && (!hasCoords || isPointInsideBounds(gesture.locationX, gesture.locationY, matchedTarget.getGameBounds()))
  } else {
    for (const target of registeredTargets.values()) {
      const wc = target.getWebContents()
      if (wc && !wc.isDestroyed() && wc.isFocused()) {
        matchedTarget = target
        break
      }
    }
    if (!matchedTarget) {
      matchedTarget = registeredTargets.values().next().value ?? null
    }
    if (!matchedTarget) return
    inGameView = matchedTarget.isGameVisible()
  }

  handleTrackpadSwipeGesture(gesture, {
    targetId: matchedTarget.id,
    inGameView,
    getWebContents: matchedTarget.getWebContents,
    getConfig: matchedTarget.getConfig,
    getDiagnostics: matchedTarget.getDiagnostics,
  })
}

/**
 * Pushes the latest clip bounds, history capability, direction, and theme for a single
 * registered target to the native AppKit edge-swipe indicator layer.
 */
export function syncTrackpadSwipeTargetOverlay(targetId: string): void {
  if (process.platform !== 'darwin') return
  const target = registeredTargets.get(targetId)
  if (!target) return
  const win = target.getWindow()
  if (!win || win.isDestroyed?.()) return

  const winNum = getMacWindowNumber(win)
  if (winNum !== null) {
    lastWindowNumberByTarget.set(targetId, winNum)
  }

  const config = target.getConfig()
  const mode = resolveActiveSwipeMode(config)
  const wc = target.getWebContents()
  const bounds = target.getGameBounds()
  const visible = target.isGameVisible()

  if (
    mode === 'off' ||
    !visible ||
    !wc ||
    wc.isDestroyed() ||
    !wc.isFocused() ||
    !bounds ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    syncMacSwipeOverlayState(win, {
      enabled: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      canGoBack: false,
      canGoForward: false,
      backDirectionSign: 1,
      isDark: true,
    })
    return
  }

  const thresholds = resolveSwipeThresholds(
    backDirectionSign(config?.backDirection ?? 'left'),
    isDevOverridesAllowed(),
  )
  syncMacSwipeOverlayState(win, {
    enabled: true,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    canGoBack: canNavigateHistoryBack(wc),
    canGoForward: canNavigateHistoryForward(wc),
    backDirectionSign: thresholds.backDirection,
    isDark: (target.getTheme?.() ?? 'dark') === 'dark',
  })
}

/** Syncs native edge-swipe indicator state for every registered target. */
export function syncAllTrackpadSwipeOverlays(): void {
  if (process.platform !== 'darwin') return
  for (const id of registeredTargets.keys()) {
    syncTrackpadSwipeTargetOverlay(id)
  }
}

/**
 * Ensures the single native AppKit scroll-swipe monitor is attached iff at least one
 * registered target has swipe navigation active.
 */
export function syncTrackpadSwipeMonitor(): void {
  if (process.platform !== 'darwin') {
    if (disposeNativeMonitor) {
      const dispose = disposeNativeMonitor
      disposeNativeMonitor = null
      dispose()
    }
    return
  }

  let anyActive = false
  for (const target of registeredTargets.values()) {
    if (resolveActiveSwipeMode(target.getConfig()) !== 'off') {
      anyActive = true
      break
    }
  }

  if (anyActive && !disposeNativeMonitor) {
    disposeNativeMonitor = registerMacScrollSwipeListener(dispatchTrackpadSwipeGesture)
  } else if (!anyActive && disposeNativeMonitor) {
    const dispose = disposeNativeMonitor
    disposeNativeMonitor = null
    dispose()
  }

  syncAllTrackpadSwipeOverlays()
}

/**
 * Registers a main or companion game view target with the swipe router and syncs the
 * native monitor. Returns an idempotent disposer.
 */
export function registerTrackpadSwipeTarget(target: TrackpadSwipeTarget): () => void {
  registeredTargets.set(target.id, target)
  syncTrackpadSwipeMonitor()

  return () => {
    if (registeredTargets.get(target.id) === target) {
      registeredTargets.delete(target.id)
      lastTriggerByTarget.delete(target.id)
      const fallbackWinNum = lastWindowNumberByTarget.get(target.id)
      lastWindowNumberByTarget.delete(target.id)
      removeMacSwipeOverlay(target.getWindow(), fallbackWinNum)
      syncTrackpadSwipeMonitor()
    }
  }
}

/** Resets router state, cooldowns, and system-pref cache. Intended for unit tests only. */
export function resetTrackpadSwipeRouterForTests(): void {
  registeredTargets.clear()
  lastTriggerByTarget.clear()
  lastWindowNumberByTarget.clear()
  systemSwipeCache = null
  if (disposeNativeMonitor) {
    const dispose = disposeNativeMonitor
    disposeNativeMonitor = null
    dispose()
  }
}
