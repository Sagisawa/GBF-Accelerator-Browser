/**
 * Shared orchestration for the MV3 host bundle (Tarou + custom extensions + userscripts).
 *
 * The three hosts load independent extensions, so they must not queue behind each other: a slow
 * Tarou staging copy used to delay userscript availability by seconds. Each task owns its own
 * post-init step (Tarou mounts its side panel inside its task), so a host becomes usable the
 * moment *it* settles instead of when the slowest one does.
 */

export interface ExtensionHostInitTask {
  /** Stable label used in the failure diagnostic (never a path or extension id). */
  name: string
  run: () => Promise<unknown>
}

export interface GatedExtensionHostInitTask extends ExtensionHostInitTask {
  /** When true, this task is tracked by the returned `gatedReady` pre-navigation promise. */
  gateNavigation?: boolean
}

export interface PreparedGatedExtensionTasks {
  tasks: ExtensionHostInitTask[]
  /** Resolves once all gated tasks settle (regardless of success/failure), or `null` if none gate. */
  gatedReady: Promise<void> | null
}

/**
 * Wraps startup tasks that need to gate initial navigation so the caller can wait strictly on
 * those hosts without letting non-gating hosts (e.g. background drive scans) delay navigation.
 */
export function prepareGatedExtensionTasks(
  tasks: readonly GatedExtensionHostInitTask[],
): PreparedGatedExtensionTasks {
  const gatedPromises: Promise<void>[] = []
  const wrappedTasks: ExtensionHostInitTask[] = tasks.map((task) => {
    if (!task.gateNavigation) {
      return { name: task.name, run: task.run }
    }
    let resolveGate!: () => void
    gatedPromises.push(
      new Promise<void>((resolve) => {
        resolveGate = resolve
      }),
    )
    return {
      name: task.name,
      run: async () => {
        try {
          await task.run()
        } finally {
          resolveGate()
        }
      },
    }
  })

  return {
    tasks: wrappedTasks,
    gatedReady:
      gatedPromises.length > 0 ? Promise.all(gatedPromises).then(() => undefined) : null,
  }
}

export type ExtensionHostInitDiagnostics = (entry: {
  category: 'error'
  event: string
  message?: string
  data?: Record<string, unknown>
}) => void

/**
 * Starts every task synchronously (so all loads are in flight together) and waits for all of
 * them. Rejections are reported individually and never cancel the remaining hosts — matching
 * the previous best-effort behaviour, minus the serialisation.
 */
export async function runExtensionHostInitialization(options: {
  tasks: readonly ExtensionHostInitTask[]
  diagnosticsSink?: ExtensionHostInitDiagnostics
}): Promise<void> {
  const { tasks, diagnosticsSink } = options
  if (tasks.length === 0) return

  const settled = await Promise.allSettled(
    tasks.map((task) => {
      try {
        return Promise.resolve(task.run())
      } catch (err) {
        return Promise.reject(err)
      }
    }),
  )

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') return
    const reason = result.reason
    diagnosticsSink?.({
      category: 'error',
      event: 'extension-host-init-failed',
      message: reason instanceof Error ? reason.message : String(reason),
      data: { host: tasks[index].name },
    })
  })
}

export const DEFAULT_EXTENSION_STARTUP_NAVIGATION_GATE_MS = 2500

export interface ExtensionStartupNavigationGateResult {
  settled: boolean
  timedOut: boolean
  aborted: boolean
}

/**
 * Waits up to `timeoutMs` for MV3 extension registration to settle before committing the
 * initial game navigation so static `content_scripts` are registered in Chromium before the
 * first GBF document reaches `document_end`.
 *
 * The bounded timeout ensures a stalled filesystem or oversized staging copy can never trap
 * startup on a blank window; callers can inspect `timedOut` to prompt a reload if a host
 * finishes late.
 */
export async function waitForExtensionStartupBeforeNavigation(
  readyPromise: Promise<unknown>,
  timeoutMs: number = DEFAULT_EXTENSION_STARTUP_NAVIGATION_GATE_MS,
  options?: { signal?: AbortSignal },
): Promise<ExtensionStartupNavigationGateResult> {
  const signal = options?.signal
  if (signal?.aborted) {
    return { settled: false, timedOut: false, aborted: true }
  }
  const safeTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.round(timeoutMs)
      : 0

  return new Promise<ExtensionStartupNavigationGateResult>((resolve) => {
    let done = false
    let timer: NodeJS.Timeout | null = null

    const finish = (result: ExtensionStartupNavigationGateResult): void => {
      if (done) return
      done = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }

    const onAbort = (): void => {
      finish({ settled: false, timedOut: false, aborted: true })
    }

    signal?.addEventListener('abort', onAbort, { once: true })

    void readyPromise.then(
      () => finish({ settled: true, timedOut: false, aborted: false }),
      () => finish({ settled: true, timedOut: false, aborted: false }),
    )

    if (safeTimeoutMs === 0) {
      queueMicrotask(() => {
        finish({ settled: false, timedOut: true, aborted: false })
      })
      return
    }

    timer = setTimeout(() => {
      timer = null
      finish({ settled: false, timedOut: true, aborted: false })
    }, safeTimeoutMs)
    timer.unref?.()
  })
}
