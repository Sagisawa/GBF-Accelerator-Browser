import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcHandlers, ipcOnListeners } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  ipcOnListeners: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcOnListeners.set(channel, listener)
    }),
  },
}))

import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { IpcContext } from '@main/ipc/context'
import { handleTypedIpc, onTypedIpc } from '@main/ipc/typedRegister'

afterEach(() => {
  ipcHandlers.clear()
  ipcOnListeners.clear()
  vi.clearAllMocks()
})

describe('typedRegister (IPC policy-bound main handlers)', () => {
  function makeCtx(shellWc: unknown) {
    return {
      isShellSender: vi.fn((sender: unknown) => sender === shellWc),
      resolveShellRuntime: vi.fn((sender: unknown) => (sender === shellWc ? { profileId: 'p1' } : null)),
    } as unknown as IpcContext
  }

  it('auto-enforces isShellSender on shell-policy invoke channels and supports unauthorizedReturn', async () => {
    const shellWc = { id: 1 }
    const otherWc = { id: 2 }
    const ctx = makeCtx(shellWc)

    const strictImpl = vi.fn(() => [])
    handleTypedIpc(ctx, IPC_CHANNELS.PROFILE_LIST, strictImpl)

    const asyncStrictImpl = vi.fn(
      async (_event: unknown, _enabled: boolean, _riskAcknowledged?: boolean) => ({
        ok: true,
        status: { masterEnabled: false, extensions: [], error: null },
      }),
    )
    handleTypedIpc(
      ctx,
      IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED,
      async (_event, enabled, riskAcknowledged) => asyncStrictImpl(_event, enabled, riskAcknowledged),
    )

    const explicitAsyncImpl = vi.fn(async () => ({
      ok: true,
      status: { masterEnabled: false, extensions: [], error: null },
    }))
    handleTypedIpc(ctx, IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL, explicitAsyncImpl, { async: true })

    const fallbackImpl = vi.fn(async () => ({ ok: true }))
    handleTypedIpc(ctx, IPC_CHANNELS.APP_OPEN_REPO, fallbackImpl, {
      unauthorizedReturn: () => ({ ok: false, error: 'Unauthorized IPC sender' }),
      async: true,
    })

    const listHandler = ipcHandlers.get(IPC_CHANNELS.PROFILE_LIST)!
    expect(() => listHandler({ sender: otherWc })).toThrow('Unauthorized IPC sender')
    expect(strictImpl).not.toHaveBeenCalled()
    expect(listHandler({ sender: shellWc })).toEqual([])
    expect(strictImpl).toHaveBeenCalledTimes(1)

    const asyncHandler = ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED)!
    await expect(asyncHandler({ sender: otherWc }, true, true)).rejects.toThrow(
      'Unauthorized IPC sender',
    )
    expect(asyncStrictImpl).not.toHaveBeenCalled()

    const reloadAllHandler = ipcHandlers.get(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL)!
    await expect(reloadAllHandler({ sender: otherWc })).rejects.toThrow('Unauthorized IPC sender')
    expect(explicitAsyncImpl).not.toHaveBeenCalled()

    const repoHandler = ipcHandlers.get(IPC_CHANNELS.APP_OPEN_REPO)!
    await expect(repoHandler({ sender: otherWc })).resolves.toEqual({
      ok: false,
      error: 'Unauthorized IPC sender',
    })
    expect(fallbackImpl).not.toHaveBeenCalled()
    await expect(repoHandler({ sender: shellWc })).resolves.toEqual({ ok: true })
    expect(fallbackImpl).toHaveBeenCalledTimes(1)
  })

  it('auto-drops unauthorized shell-policy send listeners without throwing', () => {
    const shellWc = { id: 1 }
    const otherWc = { id: 2 }
    const ctx = makeCtx(shellWc)
    const navGo = vi.fn()

    onTypedIpc(ctx, IPC_CHANNELS.NAV_GO, (_event, url) => {
      navGo(url)
    })

    const listener = ipcOnListeners.get(IPC_CHANNELS.NAV_GO)!
    listener({ sender: otherWc }, 'https://example.com')
    expect(navGo).not.toHaveBeenCalled()

    listener({ sender: shellWc }, '#mypage')
    expect(navGo).toHaveBeenCalledWith('#mypage')
  })

  it('never applies isShellSender to game or overlay channels', () => {
    const shellWc = { id: 1 }
    const gameWc = { id: 20 }
    const overlayWc = { id: 30 }
    const ctx = makeCtx(shellWc)

    const onMetrics = vi.fn()
    const onOverlayState = vi.fn(() => null)
    onTypedIpc(ctx, IPC_CHANNELS.GAME_METRICS_CHANGED, (_event, metrics) => {
      onMetrics(metrics)
    })
    handleTypedIpc(ctx, IPC_CHANNELS.COMPANION_TITLEBAR_GET_STATE, onOverlayState)

    ipcOnListeners.get(IPC_CHANNELS.GAME_METRICS_CHANGED)!({ sender: gameWc }, { width: 800 })
    ipcHandlers.get(IPC_CHANNELS.COMPANION_TITLEBAR_GET_STATE)!({ sender: overlayWc })

    expect(onMetrics).toHaveBeenCalledWith({ width: 800 })
    expect(onOverlayState).toHaveBeenCalledTimes(1)
    expect(ctx.isShellSender).not.toHaveBeenCalled()
  })
})
