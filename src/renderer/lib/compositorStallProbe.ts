export interface CompositorStallProbeOptions {
  /** Delay between single-shot rAF probes (ms). Default: 500ms (~2 wakeups/s). */
  probeIntervalMs?: number
  /** Minimum rAF callback delay (ms) treated as a compositor/GPU stall. Default: 500ms. */
  stallThresholdMs?: number
  onStall: (stallMs: number, probeIntervalMs: number) => void
  isVisible?: () => boolean
  now?: () => number
  scheduleTimeout?: (cb: () => void, ms: number) => number
  cancelTimeout?: (id: number) => void
  requestFrame?: (cb: FrameRequestCallback) => number
  cancelFrame?: (id: number) => void
  addVisibilityListener?: (cb: () => void) => () => void
}

export interface CompositorStallProbe {
  start(): void
  stop(): void
}

export const DEFAULT_COMPOSITOR_PROBE_INTERVAL_MS = 500
export const DEFAULT_COMPOSITOR_STALL_THRESHOLD_MS = 500

/**
 * Low-overhead compositor/GPU stall detector for the Debug Diagnostics window.
 *
 * Instead of running a continuous 60fps `requestAnimationFrame` loop (which would add
 * ~60 idle wakeups/s and pollute process telemetry), it schedules a single-shot rAF
 * probe once every `probeIntervalMs` (~2/s) while the document is visible. Under normal
 * compositing a single frame resolves in 1–33ms; when Chromium's GPU/Viz pipeline stalls
 * for seconds without triggering a watchdog crash, the queued rAF blocks for the entire
 * stall duration and reports it immediately upon recovery.
 *
 * Visibility transitions invalidate any in-flight probe so minimizing or hiding the
 * diagnostics window never emits false-positive stalls.
 */
export function createCompositorStallProbe(
  options: CompositorStallProbeOptions,
): CompositorStallProbe {
  const probeIntervalMs = Math.max(
    50,
    Math.round(options.probeIntervalMs ?? DEFAULT_COMPOSITOR_PROBE_INTERVAL_MS),
  )
  const stallThresholdMs = Math.max(
    100,
    Math.round(options.stallThresholdMs ?? DEFAULT_COMPOSITOR_STALL_THRESHOLD_MS),
  )
  const isVisible = options.isVisible ?? (() => !document.hidden)
  const now = options.now ?? (() => performance.now())
  const scheduleTimeout =
    options.scheduleTimeout ?? ((cb: () => void, ms: number) => window.setTimeout(cb, ms))
  const cancelTimeout = options.cancelTimeout ?? ((id: number) => window.clearTimeout(id))
  const requestFrame =
    options.requestFrame ?? ((cb: FrameRequestCallback) => window.requestAnimationFrame(cb))
  const cancelFrame = options.cancelFrame ?? ((id: number) => window.cancelAnimationFrame(id))
  const addVisibilityListener =
    options.addVisibilityListener ??
    ((cb: () => void) => {
      document.addEventListener('visibilitychange', cb)
      return () => document.removeEventListener('visibilitychange', cb)
    })

  let running = false
  let generation = 0
  let timerId: number | null = null
  let rafId: number | null = null
  let removeVisibilityListener: (() => void) | null = null

  const clearScheduled = (): void => {
    generation += 1
    if (timerId !== null) {
      cancelTimeout(timerId)
      timerId = null
    }
    if (rafId !== null) {
      cancelFrame(rafId)
      rafId = null
    }
  }

  const scheduleNext = (): void => {
    if (!running || !isVisible()) return
    const currentGen = generation
    timerId = scheduleTimeout(() => {
      timerId = null
      if (!running || currentGen !== generation || !isVisible()) return
      const queuedAt = now()
      rafId = requestFrame(() => {
        rafId = null
        if (!running || currentGen !== generation || !isVisible()) return
        const stallMs = Math.round(now() - queuedAt)
        if (stallMs >= stallThresholdMs) {
          options.onStall(stallMs, probeIntervalMs)
        }
        scheduleNext()
      })
    }, probeIntervalMs)
  }

  const handleVisibilityChange = (): void => {
    if (!running) return
    clearScheduled()
    if (isVisible()) {
      scheduleNext()
    }
  }

  return {
    start(): void {
      if (running) return
      running = true
      removeVisibilityListener = addVisibilityListener(handleVisibilityChange)
      if (isVisible()) {
        scheduleNext()
      }
    },
    stop(): void {
      if (!running) return
      running = false
      clearScheduled()
      removeVisibilityListener?.()
      removeVisibilityListener = null
    },
  }
}
