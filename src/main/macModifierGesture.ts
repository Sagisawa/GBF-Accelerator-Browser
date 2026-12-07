/**
 * macOS "hold a modifier + glide one finger on the trackpad" → mouse gestures.
 *
 * Why this is not in `gamePreload.ts`: the page's DOM `mousemove` is not captured while
 * no mouse button is held, so the trail dies the moment the cursor leaves the game
 * rectangle, and `keyup` is lost when focus moves. Instead the boundary events come from
 * the native AppKit local monitor in `native/mac_clip.mm` (observation only — every path
 * returns the event unchanged), and routing/decisions live here.
 *
 * Only macOS has the native monitor; on every other platform this module is inert and
 * `syncModifierGestureMonitor()` never attaches anything. The monitor is attached iff
 * gestures are enabled, a modifier trigger is selected, and at least one game view is
 * registered, so an off switch costs nothing.
 */
import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import type { GestureConfig, GestureModifierTrigger } from '@shared/gestures'
import type { DiagnosticsSink } from './diagnostics'
import type { GesturePointerPhase, GesturePointerSource } from './gestureManager'
import {
  getMacWindowNumber,
  registerMacModifierGlideListener,
  type MacModifierGlideEvent,
} from './macClipHelper'
import { isPointInsideBounds } from './macTrackpadSwipePolicy'

export interface ModifierGestureCandidate {
  runtimeId: string
  /** AppKit `windowNumber` of the window this game view lives in, when resolvable. */
  windowNumber: number | null
  isGameVisible: boolean
  isWebContentsFocused: boolean
  /** The game document currently has a text field focused (raid ID, chat, ...). */
  isInputFocused: boolean
  /** Visible game clip rectangle in screen coordinates. */
  bounds: Rectangle | null
}

export type ModifierGestureBlockReason =
  | 'disabled'
  | 'window-mismatch'
  | 'game-hidden'
  | 'not-focused'
  | 'input-focused'
  | 'outside-game-view'

export interface ModifierGestureRoute {
  runtimeId: string | null
  reason?: ModifierGestureBlockReason
}

/**
 * Pure routing decision for one glide start. Kept free of Electron state so the five
 * guards (window, visibility, focus, text input, cursor rectangle) can be unit tested.
 */
export function resolveModifierGestureRoute(
  candidates: readonly ModifierGestureCandidate[],
  input: {
    windowNumber: number | null
    cursorX: number
    cursorY: number
    enabled: boolean
  },
): ModifierGestureRoute {
  if (!input.enabled) return { runtimeId: null, reason: 'disabled' }

  const hasWindowNumber =
    typeof input.windowNumber === 'number' &&
    Number.isFinite(input.windowNumber) &&
    input.windowNumber > 0

  const matched = hasWindowNumber
    ? (candidates.find((c) => c.windowNumber === input.windowNumber) ?? null)
    : // AppKit occasionally cannot resolve a window for the event; fall back to the
      // single focused game view so the gesture still works rather than dying silently.
      (candidates.filter((c) => c.isWebContentsFocused).length === 1
        ? candidates.find((c) => c.isWebContentsFocused) ?? null
        : null)

  if (!matched) return { runtimeId: null, reason: 'window-mismatch' }
  if (!matched.isGameVisible) return { runtimeId: null, reason: 'game-hidden' }
  if (!matched.isWebContentsFocused) return { runtimeId: null, reason: 'not-focused' }
  if (matched.isInputFocused) return { runtimeId: null, reason: 'input-focused' }
  if (!isPointInsideBounds(input.cursorX, input.cursorY, matched.bounds)) {
    return { runtimeId: null, reason: 'outside-game-view' }
  }
  return { runtimeId: matched.runtimeId }
}

export interface ModifierGestureTarget {
  runtimeId: string
  getWindow: () => BaseWindow | null
  getWebContents: () => WebContents | null
  getGameBounds: () => Rectangle | null
  isGameVisible: () => boolean
  getDiagnostics?: () => DiagnosticsSink | null
}

/** Narrow surface of `GestureManager` this router needs (structurally compatible). */
export interface ModifierGestureDispatcher {
  getConfig: () => GestureConfig
  handlePointerEvent: (
    phase: GesturePointerPhase,
    runtimeId?: string,
    source?: GesturePointerSource,
  ) => void
  subscribeConfigChanged?: (listener: (config: GestureConfig) => void) => () => void
}

const registeredTargets = new Map<string, ModifierGestureTarget>()
const lastWindowNumberByTarget = new Map<string, number | null>()
const inputFocusedByTarget = new Map<string, boolean>()

let dispatcher: ModifierGestureDispatcher | null = null
let unsubscribeConfig: (() => void) | null = null
let disposeNativeMonitor: (() => void) | null = null
let armedModifier: GestureModifierTrigger | null = null
let activeRuntimeId: string | null = null

function isGlideEnabled(config: GestureConfig | null): boolean {
  return Boolean(config && config.enabled && config.modifierTrigger !== 'off')
}

function resolveGlideModifier(config: GestureConfig | null): 'alt' | 'control' | null {
  if (!config || config.modifierTrigger === 'off') return null
  return config.modifierTrigger
}

function buildCandidates(): ModifierGestureCandidate[] {
  const candidates: ModifierGestureCandidate[] = []
  for (const [runtimeId, target] of registeredTargets) {
    const win = target.getWindow()
    const wc = target.getWebContents()
    const alive = Boolean(wc && !wc.isDestroyed())
    const winNum = win && !win.isDestroyed() ? getMacWindowNumber(win) : null
    if (winNum !== null) {
      lastWindowNumberByTarget.set(runtimeId, winNum)
    }
    candidates.push({
      runtimeId,
      windowNumber: winNum ?? lastWindowNumberByTarget.get(runtimeId) ?? null,
      isGameVisible: target.isGameVisible(),
      isWebContentsFocused: alive && Boolean(wc?.isFocused()),
      isInputFocused: inputFocusedByTarget.get(runtimeId) === true,
      bounds: target.getGameBounds(),
    })
  }
  return candidates
}

function abortActiveGlide(): void {
  const runtimeId = activeRuntimeId
  activeRuntimeId = null
  if (runtimeId && dispatcher) {
    dispatcher.handlePointerEvent('cancel', runtimeId, 'modifier')
  }
}

function recordGlideDiagnostics(
  matchedTarget: ModifierGestureTarget | null,
  route: ModifierGestureRoute,
  data: {
    modifier: GestureModifierTrigger
    windowNumber: number | null
    cursor: { x: number; y: number }
    candidates: number
  },
): void {
  const sink = matchedTarget?.getDiagnostics?.()
  if (!sink?.isEnabled()) return
  sink({
    category: 'app',
    event: 'modifier-glide',
    message: route.runtimeId ?? route.reason ?? 'unknown',
    data: {
      runtimeId: route.runtimeId,
      reason: route.reason ?? null,
      modifier: data.modifier,
      windowNumber: data.windowNumber,
      cursorX: Math.round(data.cursor.x),
      cursorY: Math.round(data.cursor.y),
      candidates: data.candidates,
    },
  })
}

function handleNativeModifierGlide(event: MacModifierGlideEvent): void {
  const manager = dispatcher
  if (!manager) return

  const windowNumber =
    typeof event.windowNumber === 'number' && Number.isFinite(event.windowNumber) && event.windowNumber > 0
      ? event.windowNumber
      : null

  if (event.phase === 'down') {
    const config = manager.getConfig()
    const cursor = screen.getCursorScreenPoint()
    const candidates = buildCandidates()
    const route = resolveModifierGestureRoute(candidates, {
      windowNumber,
      cursorX: cursor.x,
      cursorY: cursor.y,
      enabled: isGlideEnabled(config),
    })

    const knownWindow =
      windowNumber === null || candidates.some((c) => c.windowNumber === windowNumber)
    const matchedTarget = route.runtimeId
      ? (registeredTargets.get(route.runtimeId) ?? null)
      : (candidates[0] ? (registeredTargets.get(candidates[0].runtimeId) ?? null) : null)
    // Events over windows we do not own a game view for (detached panel, DevTools,
    // another profile's window) are routine noise; only log decisions that matter.
    if (knownWindow) {
      recordGlideDiagnostics(matchedTarget, route, {
        modifier: config.modifierTrigger,
        windowNumber,
        cursor,
        candidates: candidates.length,
      })
    }

    if (!route.runtimeId) {
      activeRuntimeId = null
      return
    }
    activeRuntimeId = route.runtimeId
    manager.handlePointerEvent('down', route.runtimeId, 'modifier')
    return
  }

  const runtimeId = activeRuntimeId
  if (!runtimeId) return
  if (!registeredTargets.has(runtimeId)) {
    activeRuntimeId = null
    return
  }

  if (event.phase === 'move') {
    // Deliberately no cross-window check here. The game view is narrow (~450–550px) and
    // is routinely flanked by the docked tool panel / companion window, so a rightward or
    // ↑→ glide naturally crosses into a sibling window mid-stroke; AppKit then reports
    // that window's number. Aborting would break the exact use case this feature serves.
    // Draw points are already clamped to `activeBounds`, and real focus loss (mousedown,
    // window blur, app resign) still cancels through their own paths.
    manager.handlePointerEvent('move', runtimeId, 'modifier')
    return
  }

  activeRuntimeId = null
  manager.handlePointerEvent(event.phase, runtimeId, 'modifier')
}

/** Detaches the native monitor and forgets any in-flight glide. */
function detachNativeMonitor(): void {
  abortActiveGlide()
  const dispose = disposeNativeMonitor
  disposeNativeMonitor = null
  armedModifier = null
  dispose?.()
}

/**
 * Ensures the single native modifier-glide monitor is attached iff gestures are on,
 * a modifier trigger is configured, and at least one game view is registered.
 */
export function syncModifierGestureMonitor(): void {
  if (process.platform !== 'darwin') {
    detachNativeMonitor()
    return
  }

  const config = dispatcher?.getConfig() ?? null
  const modifier = resolveGlideModifier(config)
  if (!isGlideEnabled(config) || !modifier || registeredTargets.size === 0) {
    detachNativeMonitor()
    return
  }

  if (disposeNativeMonitor && armedModifier === modifier) return

  detachNativeMonitor()
  armedModifier = modifier
  disposeNativeMonitor = registerMacModifierGlideListener(modifier, handleNativeModifierGlide)
}

/**
 * Binds the shared `GestureManager` (dispatch + configuration source) and keeps the
 * native monitor in sync with settings changes. Returns a disposer for tests/tests-only
 * teardown; the app binds once for the process lifetime.
 */
export function bindModifierGestureDispatcher(
  next: ModifierGestureDispatcher | null,
): () => void {
  unsubscribeConfig?.()
  unsubscribeConfig = null
  dispatcher = next
  if (next?.subscribeConfigChanged) {
    unsubscribeConfig = next.subscribeConfigChanged(() => {
      syncModifierGestureMonitor()
    })
  }
  syncModifierGestureMonitor()

  return () => {
    if (dispatcher !== next) return
    unsubscribeConfig?.()
    unsubscribeConfig = null
    dispatcher = null
    detachNativeMonitor()
  }
}

/** Registers a main or companion game view. Returns an idempotent disposer. */
export function registerModifierGestureTarget(target: ModifierGestureTarget): () => void {
  registeredTargets.set(target.runtimeId, target)
  lastWindowNumberByTarget.set(target.runtimeId, getMacWindowNumber(target.getWindow()))
  syncModifierGestureMonitor()

  return () => {
    if (registeredTargets.get(target.runtimeId) !== target) return
    if (activeRuntimeId === target.runtimeId) {
      abortActiveGlide()
    }
    registeredTargets.delete(target.runtimeId)
    lastWindowNumberByTarget.delete(target.runtimeId)
    inputFocusedByTarget.delete(target.runtimeId)
    syncModifierGestureMonitor()
  }
}

/** Mirrors the game document's text-field focus so typing never triggers a glide. */
export function setModifierGestureInputFocused(runtimeId: string, focused: boolean): void {
  if (focused) {
    inputFocusedByTarget.set(runtimeId, true)
  } else {
    inputFocusedByTarget.delete(runtimeId)
  }
}

/** Cancels an in-flight glide for one runtime (or all) without touching mouse drags. */
export function cancelModifierGesture(runtimeId?: string): void {
  if (!activeRuntimeId) return
  if (runtimeId && activeRuntimeId !== runtimeId) return
  abortActiveGlide()
}

/** Resets router state. Intended for unit tests only. */
export function resetModifierGestureRouterForTests(): void {
  unsubscribeConfig?.()
  unsubscribeConfig = null
  dispatcher = null
  registeredTargets.clear()
  lastWindowNumberByTarget.clear()
  inputFocusedByTarget.clear()
  activeRuntimeId = null
  const dispose = disposeNativeMonitor
  disposeNativeMonitor = null
  armedModifier = null
  dispose?.()
}
