/**
 * Tracks per-channel push generations so async snapshot fetches never overwrite
 * newer push events that arrived while the snapshot IPC calls were in flight.
 */
export function createPushEpochTracker<K extends string>(keys: readonly K[]) {
  const epochs = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>

  return {
    markPush(key: K): void {
      epochs[key] += 1
    },
    capture(): Record<K, number> {
      return { ...epochs }
    },
    applyIfUnchanged<T>(
      key: K,
      captured: Readonly<Record<K, number>>,
      value: T,
      apply: (next: T) => void,
    ): boolean {
      if (epochs[key] !== captured[key]) {
        return false
      }
      apply(value)
      return true
    },
  }
}

/**
 * Runs shell startup in strict order: register push listeners synchronously
 * before pulling initial snapshots, then run post-snapshot initialization.
 */
export async function runOrderedShellStartup(options: {
  registerSubscriptions: () => void
  fetchInitialSnapshots: () => Promise<void>
  isStillInitialized: () => boolean
  onSnapshotsReady: () => Promise<void>
  onReady: () => void
}): Promise<void> {
  options.registerSubscriptions()
  await options.fetchInitialSnapshots()
  if (!options.isStillInitialized()) return
  await options.onSnapshotsReady()
  if (!options.isStillInitialized()) return
  options.onReady()
}
