import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcOnListeners } = vi.hoisted(() => ({
  ipcOnListeners: new Map<string, (...args: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
  },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
      ipcOnListeners.set(channel, listener)
    }),
  },
  shell: { openExternal: vi.fn(async () => {}) },
  BrowserWindow: vi.fn(),
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  Notification: { isSupported: () => false },
}))

import { IpcBridge } from '@main/ipc'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { EngineInfo } from '@shared/types'

interface RuntimeStub {
  profileId: string
  sendToMainWindow: ReturnType<typeof vi.fn>
  windowManager: {
    getShellWebContents: () => object
    getInlineToolPanelWebContents: () => null
  }
}

const engineInfo: EngineInfo = {
  mode: 'unavailable',
  proxyPort: 0,
  controlPort: 0,
  binaryPath: null,
  baseDir: process.cwd(),
  detectedCacheDir: '',
  cacheSource: '',
  caFingerprint256: null,
  error: null,
}

function createBridge(): { bridge: IpcBridge; runtime: RuntimeStub; sender: object } {
  const sender = {}
  const runtime: RuntimeStub = {
    profileId: 'main',
    sendToMainWindow: vi.fn(),
    // Log-stream activation is shell-gated now; the stub sender is the main shell view.
    windowManager: {
      getShellWebContents: () => sender,
      getInlineToolPanelWebContents: () => null,
    },
  }
  const bridge = new IpcBridge({
    engineManager: { getInfo: () => engineInfo, getOrLoadPinnedCa: vi.fn() } as never,
    managedProxyManager: {
      getState: vi.fn(),
      setFollowSystemProxy: vi.fn(),
      syncIfNeeded: vi.fn(),
    } as never,
    appSettingsManager: { getSettings: () => ({ language: 'zh' }) } as never,
    profileManager: { setGetLanguage: vi.fn() } as never,
    bookmarkManager: {} as never,
    gestureManager: {} as never,
    coordinator: {
      getPrimaryRuntime: () => runtime as never,
      getRuntime: () => runtime as never,
      listRuntimes: () => [runtime] as never,
      resolveRuntimeBySender: () => runtime as never,
      openProfile: vi.fn(),
      switchProfile: vi.fn(),
      setProfileDockMode: vi.fn(),
      getEffectiveDockState: vi.fn(),
    },
  })
  bridge.registerHandlers()
  return { bridge, runtime, sender }
}

function dispatch(bridge: IpcBridge, frame: string): void {
  ;(bridge as unknown as { dispatchSseFrame(f: string): void }).dispatchSseFrame(frame)
}

function logFrame(id: number): string {
  return `event: log\ndata: ${JSON.stringify({ id, message: `line ${id}` })}\n\n`
}

function statusFrame(): string {
  return `event: status\ndata: ${JSON.stringify({ hits: 7 })}\n\n`
}

afterEach(() => {
  vi.useRealTimers()
  ipcOnListeners.clear()
})

describe('IpcBridge SSE log stream gating', () => {
  it('coalesces log frames into one batched IPC message', () => {
    vi.useFakeTimers()
    const { bridge, runtime } = createBridge()

    dispatch(bridge, logFrame(1))
    dispatch(bridge, logFrame(2))
    dispatch(bridge, logFrame(3))

    expect(runtime.sendToMainWindow).not.toHaveBeenCalled()

    vi.advanceTimersByTime(40)

    expect(runtime.sendToMainWindow).toHaveBeenCalledTimes(1)
    expect(runtime.sendToMainWindow).toHaveBeenCalledWith(IPC_CHANNELS.ENGINE_SSE_LOGS, [
      { id: 1, message: 'line 1' },
      { id: 2, message: 'line 2' },
      { id: 3, message: 'line 3' },
    ])
    bridge.dispose()
  })

  it('drops log frames entirely while the shell reports the pane closed', () => {
    vi.useFakeTimers()
    const { bridge, runtime, sender } = createBridge()

    const setActive = ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!
    setActive({ sender }, false)

    dispatch(bridge, logFrame(1))
    vi.advanceTimersByTime(100)

    expect(runtime.sendToMainWindow).not.toHaveBeenCalled()

    setActive({ sender }, true)
    dispatch(bridge, logFrame(2))
    vi.advanceTimersByTime(40)

    expect(runtime.sendToMainWindow).toHaveBeenCalledTimes(1)
    expect(runtime.sendToMainWindow).toHaveBeenCalledWith(IPC_CHANNELS.ENGINE_SSE_LOGS, [
      { id: 2, message: 'line 2' },
    ])
    bridge.dispose()
  })

  it('keeps forwarding status frames while logs are suppressed', () => {
    const { bridge, runtime, sender } = createBridge()

    ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!({ sender }, false)
    dispatch(bridge, statusFrame())

    expect(runtime.sendToMainWindow).toHaveBeenCalledTimes(1)
    expect(runtime.sendToMainWindow).toHaveBeenCalledWith(IPC_CHANNELS.ENGINE_SSE_STATUS, {
      hits: 7,
    })
    bridge.dispose()
  })

  it('skips JSON.parse for log frames while no shell shows the log pane', () => {
    vi.useFakeTimers()
    const { bridge, runtime, sender } = createBridge()

    ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!({ sender }, false)

    const parseSpy = vi.spyOn(JSON, 'parse')
    try {
      dispatch(bridge, logFrame(1))
      dispatch(bridge, logFrame(2))
      expect(parseSpy).not.toHaveBeenCalled()

      // Status frames keep flowing through the parser while logs stay suppressed.
      dispatch(bridge, statusFrame())
      expect(parseSpy).toHaveBeenCalledTimes(1)
      expect(parseSpy).toHaveBeenCalledWith(JSON.stringify({ hits: 7 }))

      // Reopening the pane restores one parse per log frame.
      ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!({ sender }, true)
      dispatch(bridge, logFrame(3))
      expect(parseSpy).toHaveBeenCalledTimes(2)

      vi.advanceTimersByTime(40)
      expect(runtime.sendToMainWindow).toHaveBeenCalledWith(IPC_CHANNELS.ENGINE_SSE_LOGS, [
        { id: 3, message: 'line 3' },
      ])
    } finally {
      parseSpy.mockRestore()
      bridge.dispose()
    }
  })

  it('caps a single batch so a stalled flush cannot grow without bound', () => {
    vi.useFakeTimers()
    const { bridge, runtime } = createBridge()

    for (let i = 0; i < 200; i += 1) {
      dispatch(bridge, logFrame(i))
    }
    vi.advanceTimersByTime(40)

    const [, batch] = runtime.sendToMainWindow.mock.calls[0] as [string, Array<{ id: number }>]
    expect(batch).toHaveLength(150)
    expect(batch[0].id).toBe(50)
    expect(batch[149].id).toBe(199)
    bridge.dispose()
  })

  it('flushes nothing after dispose', () => {
    vi.useFakeTimers()
    const { bridge, runtime } = createBridge()

    dispatch(bridge, logFrame(1))
    bridge.dispose()
    vi.advanceTimersByTime(100)

    expect(runtime.sendToMainWindow).not.toHaveBeenCalled()
  })

  it('wakeSseBridge resolves pending backoff sleep immediately and is a no-op after dispose', async () => {
    vi.useFakeTimers()
    const { bridge } = createBridge()

    const waitPromise = (
      bridge as unknown as { waitSseRetry(ms: number): Promise<void> }
    ).waitSseRetry(2000)

    let settled = false
    void waitPromise.then(() => {
      settled = true
    })

    await Promise.resolve()
    expect(settled).toBe(false)

    bridge.wakeSseBridge()
    await waitPromise
    expect(settled).toBe(true)

    bridge.dispose()
    expect(() => bridge.wakeSseBridge()).not.toThrow()
  })

  it('tracks log stream activation per WebContents so dual shells do not suppress each other', () => {
    vi.useFakeTimers()
    const mainWc = { send: vi.fn(), isDestroyed: () => false, once: vi.fn() }
    const panelWc = { send: vi.fn(), isDestroyed: () => false, once: vi.fn() }
    const runtime = {
      profileId: 'main',
      sendToMainWindow: vi.fn(),
      windowManager: {
        getShellWebContents: () => mainWc,
        getInlineToolPanelWebContents: () => panelWc,
      },
      sendToShell: vi.fn((ch: string, payload: unknown) => {
        mainWc.send(ch, payload)
        panelWc.send(ch, payload)
      }),
    }
    const bridge = new IpcBridge({
      engineManager: { getInfo: () => engineInfo, getOrLoadPinnedCa: vi.fn() } as never,
      managedProxyManager: {
        getState: vi.fn(),
        setFollowSystemProxy: vi.fn(),
        syncIfNeeded: vi.fn(),
      } as never,
      appSettingsManager: { getSettings: () => ({ language: 'zh' }) } as never,
      profileManager: { setGetLanguage: vi.fn() } as never,
      bookmarkManager: {} as never,
      gestureManager: {} as never,
      coordinator: {
        getPrimaryRuntime: () => runtime as never,
        getRuntime: () => runtime as never,
        listRuntimes: () => [runtime] as never,
        resolveRuntimeBySender: () => runtime as never,
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
    })
    bridge.registerHandlers()

    const setActive = ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!
    setActive({ sender: mainWc }, false)
    setActive({ sender: panelWc }, true)

    dispatch(bridge, logFrame(9))
    vi.advanceTimersByTime(40)

    expect(panelWc.send).toHaveBeenCalledTimes(1)
    expect(panelWc.send).toHaveBeenCalledWith(IPC_CHANNELS.ENGINE_SSE_LOGS, [
      { id: 9, message: 'line 9' },
    ])
    expect(mainWc.send).not.toHaveBeenCalled()

    bridge.dispose()
  })

  it('sleeps /api/events while all shells are inactive and wakes immediately on demand', async () => {
    vi.useFakeTimers()
    const origFetch = globalThis.fetch
    let fetchCount = 0
    const abortSignals: AbortSignal[] = []
    const fetchMock = vi.fn((_url: unknown, init?: RequestInit) => {
      fetchCount += 1
      const signal = init?.signal as AbortSignal
      abortSignals.push(signal)
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    })
    globalThis.fetch = fetchMock as typeof fetch
    const mainWc = { send: vi.fn(), isDestroyed: () => false, once: vi.fn() }
    const activeEngineInfo: EngineInfo = {
      ...engineInfo,
      mode: 'attached',
      proxyPort: 8124,
      controlPort: 8125,
    }
    const runtime = {
      profileId: 'main',
      sendToMainWindow: vi.fn(),
      windowManager: {
        getShellWebContents: () => mainWc,
        getInlineToolPanelWebContents: () => null,
      },
    }
    const bridge = new IpcBridge({
      engineManager: { getInfo: () => activeEngineInfo, getOrLoadPinnedCa: vi.fn() } as never,
      managedProxyManager: {
        getState: vi.fn(),
        setFollowSystemProxy: vi.fn(),
        syncIfNeeded: vi.fn(),
      } as never,
      appSettingsManager: { getSettings: () => ({ language: 'zh' }) } as never,
      profileManager: { setGetLanguage: vi.fn() } as never,
      bookmarkManager: {} as never,
      gestureManager: {} as never,
      coordinator: {
        getPrimaryRuntime: () => runtime as never,
        getRuntime: () => runtime as never,
        listRuntimes: () => [runtime] as never,
        resolveRuntimeBySender: () => runtime as never,
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
    })
    bridge.registerHandlers()
    const setActive = ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!
    try {
      // Inactive before start -> never opens /api/events
      setActive({ sender: mainWc }, false)
      bridge.startSseBridge()
      await Promise.resolve()
      expect(fetchCount).toBe(0)

      // Activating opens /api/events immediately
      setActive({ sender: mainWc }, true)
      await Promise.resolve()
      expect(fetchCount).toBe(1)
      expect(abortSignals[0].aborted).toBe(false)

      // Brief deactivate + reactivate within debounce window keeps the same socket open
      setActive({ sender: mainWc }, false)
      vi.advanceTimersByTime(1000)
      expect(abortSignals[0].aborted).toBe(false)
      setActive({ sender: mainWc }, true)
      vi.advanceTimersByTime(1000)
      expect(abortSignals[0].aborted).toBe(false)
      expect(fetchCount).toBe(1)

      // Staying inactive past debounce aborts and stays asleep (no 2s retry loop)
      setActive({ sender: mainWc }, false)
      vi.advanceTimersByTime(1500)
      await Promise.resolve()
      await Promise.resolve()
      expect(abortSignals[0].aborted).toBe(true)
      vi.advanceTimersByTime(10000)
      await Promise.resolve()
      expect(fetchCount).toBe(1)

      // Re-activating wakes immediately and reconnects
      setActive({ sender: mainWc }, true)
      await Promise.resolve()
      await Promise.resolve()
      expect(fetchCount).toBe(2)
      expect(abortSignals[1].aborted).toBe(false)
    } finally {
      bridge.dispose()
      globalThis.fetch = origFetch
    }
  })

  it('does not reconnect SSE when the last shell destroys, and wakes/sleeps on diagnostics toggle', async () => {
    vi.useFakeTimers()
    const origFetch = globalThis.fetch
    let fetchCount = 0
    const abortSignals: AbortSignal[] = []
    globalThis.fetch = vi.fn((_url: unknown, init?: RequestInit) => {
      fetchCount += 1
      const signal = init?.signal as AbortSignal
      abortSignals.push(signal)
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    }) as typeof fetch

    const destroyListeners: Array<() => void> = []
    const mainWc = {
      send: vi.fn(),
      isDestroyed: () => false,
      once: vi.fn((ev: string, cb: () => void) => {
        if (ev === 'destroyed') destroyListeners.push(cb)
      }),
    }
    let diagEnabled = false
    const diagnosticsSink = Object.assign(vi.fn(), {
      isEnabled: () => diagEnabled,
    })
    const activeEngineInfo: EngineInfo = {
      ...engineInfo,
      mode: 'attached',
      proxyPort: 8124,
      controlPort: 8125,
    }
    const runtime = {
      profileId: 'main',
      sendToMainWindow: vi.fn(),
      windowManager: {
        getShellWebContents: () => mainWc,
        getInlineToolPanelWebContents: () => null,
      },
    }
    const bridge = new IpcBridge({
      engineManager: { getInfo: () => activeEngineInfo, getOrLoadPinnedCa: vi.fn() } as never,
      managedProxyManager: {
        getState: vi.fn(),
        setFollowSystemProxy: vi.fn(),
        syncIfNeeded: vi.fn(),
      } as never,
      appSettingsManager: { getSettings: () => ({ language: 'zh' }) } as never,
      profileManager: { setGetLanguage: vi.fn() } as never,
      bookmarkManager: {} as never,
      gestureManager: {} as never,
      diagnosticsSink,
      coordinator: {
        getPrimaryRuntime: () => runtime as never,
        getRuntime: () => runtime as never,
        listRuntimes: () => [runtime] as never,
        resolveRuntimeBySender: () => runtime as never,
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
    })
    bridge.registerHandlers()
    const setActive = ipcOnListeners.get(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE)!
    try {
      setActive({ sender: mainWc }, false)
      bridge.startSseBridge()
      await Promise.resolve()
      expect(fetchCount).toBe(0)

      // Destroying the last inactive shell must NEVER trigger a spurious reconnect.
      for (const listener of destroyListeners) listener()
      await Promise.resolve()
      await Promise.resolve()
      expect(fetchCount).toBe(0)

      // Enabling diagnostics + wakeSseBridge immediately wakes the sleeping SSE bridge.
      diagEnabled = true
      bridge.wakeSseBridge()
      await Promise.resolve()
      await Promise.resolve()
      expect(fetchCount).toBe(1)
      expect(abortSignals[0].aborted).toBe(false)

      // Disabling diagnostics + wakeSseBridge schedules idle disconnect cleanly.
      diagEnabled = false
      bridge.wakeSseBridge()
      vi.advanceTimersByTime(1500)
      await Promise.resolve()
      expect(abortSignals[0].aborted).toBe(true)
    } finally {
      bridge.dispose()
      globalThis.fetch = origFetch
    }
  })
})
