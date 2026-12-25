import { describe, expect, it, vi } from 'vitest'
import {
  prepareGatedExtensionTasks,
  runExtensionHostInitialization,
  waitForExtensionStartupBeforeNavigation,
} from '../../src/main/extensionHostStartup'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve()
  }
}

describe('runExtensionHostInitialization', () => {
  it('starts every host before awaiting any of them', async () => {
    const started: string[] = []
    const tarou = createDeferred<void>()
    const custom = createDeferred<void>()
    const userscripts = createDeferred<void>()

    const done = runExtensionHostInitialization({
      tasks: [
        {
          name: 'tarou',
          run: () => {
            started.push('tarou')
            return tarou.promise
          },
        },
        {
          name: 'custom-extensions',
          run: () => {
            started.push('custom-extensions')
            return custom.promise
          },
        },
        {
          name: 'userscripts',
          run: () => {
            started.push('userscripts')
            return userscripts.promise
          },
        },
      ],
    })

    // All three loads are already in flight while none has resolved.
    expect(started).toEqual(['tarou', 'custom-extensions', 'userscripts'])

    tarou.resolve()
    custom.resolve()
    userscripts.resolve()
    await expect(done).resolves.toBeUndefined()
  })

  it('runs the Tarou side-panel mount as soon as Tarou settles, without waiting for the others', async () => {
    const mount = vi.fn()
    const tarou = createDeferred<{ sidePanelUrl: string | null }>()
    const custom = createDeferred<void>()
    const userscripts = createDeferred<void>()

    const done = runExtensionHostInitialization({
      tasks: [
        {
          name: 'tarou',
          run: async () => {
            const status = await tarou.promise
            if (!status.sidePanelUrl) return
            mount(status.sidePanelUrl)
          },
        },
        { name: 'custom-extensions', run: () => custom.promise },
        { name: 'userscripts', run: () => userscripts.promise },
      ],
    })

    expect(mount).not.toHaveBeenCalled()

    tarou.resolve({ sidePanelUrl: 'chrome-extension://tarou/panel.html' })
    await flushMicrotasks()

    // The slow hosts are still pending, yet the panel is already mounted.
    expect(mount).toHaveBeenCalledWith('chrome-extension://tarou/panel.html')

    custom.resolve()
    userscripts.resolve()
    await done
  })

  it('resolves only after the slowest host settles', async () => {
    const userscripts = createDeferred<void>()
    let settled = false

    const done = runExtensionHostInitialization({
      tasks: [
        { name: 'tarou', run: async () => {} },
        { name: 'userscripts', run: () => userscripts.promise },
      ],
    }).then(() => {
      settled = true
    })

    await flushMicrotasks()
    expect(settled).toBe(false)

    userscripts.resolve()
    await done
    expect(settled).toBe(true)
  })

  it('reports a failing host and still lets the remaining hosts finish', async () => {
    const sink = vi.fn()
    const finished: string[] = []

    const done = runExtensionHostInitialization({
      tasks: [
        {
          name: 'tarou',
          run: async () => {
            throw new Error('tarou staging failed')
          },
        },
        {
          name: 'custom-extensions',
          run: async () => {
            finished.push('custom-extensions')
          },
        },
        {
          name: 'userscripts',
          run: async () => {
            finished.push('userscripts')
          },
        },
      ],
      diagnosticsSink: sink,
    })

    // A single host failure must never reject the startup promise.
    await expect(done).resolves.toBeUndefined()
    expect(finished).toEqual(['custom-extensions', 'userscripts'])
    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink).toHaveBeenCalledWith({
      category: 'error',
      event: 'extension-host-init-failed',
      message: 'tarou staging failed',
      data: { host: 'tarou' },
    })
  })

  it('stringifies non-Error rejections and survives a missing diagnostics sink', async () => {
    const sink = vi.fn()

    await runExtensionHostInitialization({
      tasks: [
        { name: 'tarou', run: () => Promise.reject('plain-string') },
        { name: 'userscripts', run: () => Promise.resolve() },
      ],
      diagnosticsSink: sink,
    })

    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'plain-string', data: { host: 'tarou' } }),
    )

    await expect(
      runExtensionHostInitialization({
        tasks: [{ name: 'tarou', run: () => Promise.reject(new Error('no sink')) }],
      }),
    ).resolves.toBeUndefined()
  })

  it('catches synchronous throws from a task without aborting remaining hosts', async () => {
    const sink = vi.fn()
    const started: string[] = []

    await expect(
      runExtensionHostInitialization({
        tasks: [
          {
            name: 'tarou',
            run: () => {
              started.push('tarou')
              throw new Error('sync boom')
            },
          },
          {
            name: 'userscripts',
            run: async () => {
              started.push('userscripts')
            },
          },
        ],
        diagnosticsSink: sink,
      }),
    ).resolves.toBeUndefined()

    expect(started).toEqual(['tarou', 'userscripts'])
    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink).toHaveBeenCalledWith({
      category: 'error',
      event: 'extension-host-init-failed',
      message: 'sync boom',
      data: { host: 'tarou' },
    })
  })

  it('is a no-op without tasks', async () => {
    const sink = vi.fn()
    await expect(runExtensionHostInitialization({ tasks: [], diagnosticsSink: sink })).resolves
      .toBeUndefined()
    expect(sink).not.toHaveBeenCalled()
  })
})

describe('waitForExtensionStartupBeforeNavigation', () => {
  it('resolves immediately when extension startup already settled before navigation', async () => {
    const result = await waitForExtensionStartupBeforeNavigation(Promise.resolve(), 0)
    expect(result).toEqual({ settled: true, timedOut: false, aborted: false })
  })

  it('waits until extension startup settles before the timeout', async () => {
    vi.useFakeTimers()
    try {
      const ready = createDeferred<void>()
      const pending = waitForExtensionStartupBeforeNavigation(ready.promise, 2500)

      await vi.advanceTimersByTimeAsync(120)
      ready.resolve()

      await expect(pending).resolves.toEqual({ settled: true, timedOut: false, aborted: false })
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds navigation delay when extension startup stalls past timeoutMs', async () => {
    vi.useFakeTimers()
    try {
      const stalled = createDeferred<void>()
      const pending = waitForExtensionStartupBeforeNavigation(stalled.promise, 1500)

      await vi.advanceTimersByTimeAsync(1500)
      await expect(pending).resolves.toEqual({ settled: false, timedOut: true, aborted: false })
    } finally {
      vi.useRealTimers()
    }
  })

  it('resolves immediately when aborted before or during the gate wait', async () => {
    const preAborted = new AbortController()
    preAborted.abort()
    const stalled = createDeferred<void>()
    await expect(
      waitForExtensionStartupBeforeNavigation(stalled.promise, 5000, { signal: preAborted.signal }),
    ).resolves.toEqual({ settled: false, timedOut: false, aborted: true })

    const liveController = new AbortController()
    const pending = waitForExtensionStartupBeforeNavigation(stalled.promise, 5000, {
      signal: liveController.signal,
    })
    liveController.abort()
    await expect(pending).resolves.toEqual({ settled: false, timedOut: false, aborted: true })
  })

  it('treats a rejected promise defensively as settled without throwing', async () => {
    const rejected = Promise.reject(new Error('boom'))
    await expect(waitForExtensionStartupBeforeNavigation(rejected, 1000)).resolves.toEqual({
      settled: true,
      timedOut: false,
      aborted: false,
    })
  })
})

describe('prepareGatedExtensionTasks', () => {
  it('returns gatedReady: null when no host requires pre-navigation gating', () => {
    const prepared = prepareGatedExtensionTasks([
      { name: 'tarou', gateNavigation: false, run: async () => {} },
      { name: 'userscripts', run: async () => {} },
    ])
    expect(prepared.gatedReady).toBeNull()
    expect(prepared.tasks).toHaveLength(2)
  })

  it('resolves gatedReady as soon as gated hosts settle without waiting on slow non-gating hosts', async () => {
    const slowNonGated = createDeferred<void>()
    const gatedUserscripts = createDeferred<void>()
    let gateDone = false

    const { tasks, gatedReady } = prepareGatedExtensionTasks([
      { name: 'tarou', gateNavigation: false, run: () => slowNonGated.promise },
      { name: 'userscripts', gateNavigation: true, run: () => gatedUserscripts.promise },
    ])
    expect(gatedReady).not.toBeNull()
    void gatedReady!.then(() => {
      gateDone = true
    })

    const allDone = runExtensionHostInitialization({ tasks })
    await flushMicrotasks()
    expect(gateDone).toBe(false)

    gatedUserscripts.resolve()
    await gatedReady
    expect(gateDone).toBe(true)

    slowNonGated.resolve()
    await allDone
  })

  it('still resolves gatedReady when a gated task rejects while diagnosticsSink records the failure', async () => {
    const sink = vi.fn()
    const { tasks, gatedReady } = prepareGatedExtensionTasks([
      {
        name: 'custom-extensions',
        gateNavigation: true,
        run: async () => {
          throw new Error('broken custom ext')
        },
      },
    ])

    const allDone = runExtensionHostInitialization({ tasks, diagnosticsSink: sink })
    await expect(gatedReady).resolves.toBeUndefined()
    await allDone
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'extension-host-init-failed',
        message: 'broken custom ext',
        data: { host: 'custom-extensions' },
      }),
    )
  })
})
