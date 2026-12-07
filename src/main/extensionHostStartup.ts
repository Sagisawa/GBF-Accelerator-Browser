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
