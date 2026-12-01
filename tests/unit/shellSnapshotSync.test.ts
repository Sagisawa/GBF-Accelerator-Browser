import { describe, expect, it } from 'vitest'
import {
  createPushEpochTracker,
  runOrderedShellStartup,
} from '../../src/renderer/lib/shellSnapshotSync'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('shellSnapshotSync', () => {
  it('ignores stale snapshot values when a push event arrived while snapshot fetch was in flight', async () => {
    const tracker = createPushEpochTracker(['tarouStatus', 'layout'] as const)
    let tarouLoaded = false
    let activeTab = 'accelerator'

    const startEpochs = tracker.capture()

    // Simulate main pushing tarouStatus = loaded:true before Promise.all resolves
    tracker.markPush('tarouStatus')
    tarouLoaded = true

    const appliedTarou = tracker.applyIfUnchanged('tarouStatus', startEpochs, false, (v) => {
      tarouLoaded = v
    })
    const appliedLayout = tracker.applyIfUnchanged('layout', startEpochs, 'tarou', (v) => {
      activeTab = v
    })

    expect(appliedTarou).toBe(false)
    expect(tarouLoaded).toBe(true)
    expect(appliedLayout).toBe(true)
    expect(activeTab).toBe('tarou')
  })

  it('registers subscriptions synchronously before initial snapshots and post-snapshot work', async () => {
    const events: string[] = []
    const snapshotsDeferred = createDeferred<void>()
    const postSnapshotsDeferred = createDeferred<void>()

    const startupPromise = runOrderedShellStartup({
      registerSubscriptions: () => {
        events.push('subscribe')
      },
      fetchInitialSnapshots: async () => {
        events.push('fetchSnapshots:start')
        await snapshotsDeferred.promise
        events.push('fetchSnapshots:done')
      },
      isStillInitialized: () => true,
      onSnapshotsReady: async () => {
        events.push('postSnapshots:start')
        await postSnapshotsDeferred.promise
        events.push('postSnapshots:done')
      },
      onReady: () => {
        events.push('ready')
      },
    })

    expect(events).toEqual(['subscribe', 'fetchSnapshots:start'])

    snapshotsDeferred.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(events).toEqual([
      'subscribe',
      'fetchSnapshots:start',
      'fetchSnapshots:done',
      'postSnapshots:start',
    ])

    postSnapshotsDeferred.resolve()
    await startupPromise
    expect(events).toEqual([
      'subscribe',
      'fetchSnapshots:start',
      'fetchSnapshots:done',
      'postSnapshots:start',
      'postSnapshots:done',
      'ready',
    ])
  })

  it('aborts post-snapshot and polling setup if disposed mid-startup', async () => {
    let initialized = true
    const snapshotsDeferred = createDeferred<void>()
    let postRan = false
    let readyRan = false

    const startupPromise = runOrderedShellStartup({
      registerSubscriptions: () => {},
      fetchInitialSnapshots: () => snapshotsDeferred.promise,
      isStillInitialized: () => initialized,
      onSnapshotsReady: async () => {
        postRan = true
      },
      onReady: () => {
        readyRan = true
      },
    })

    initialized = false
    snapshotsDeferred.resolve()
    await startupPromise

    expect(postRan).toBe(false)
    expect(readyRan).toBe(false)
  })
})
