import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { SharedCdpSessionManager } from '../../src/main/extensionBridge/sharedCdpManager'
import { MAX_FRAME_LOG_BYTES, MAX_RESOURCE_BUFFER_BYTES } from '../../src/main/extensionBridge/types'

function makeMockWebContents() {
  let attached = false
  const dbg = Object.assign(new EventEmitter(), {
    isAttached: vi.fn(() => attached),
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand: vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({})),
  })
  const wc = {
    isDestroyed: vi.fn(() => false),
    debugger: dbg,
  }
  return {
    wc: wc as unknown as Electron.WebContents,
    dbg,
    setAttached: (next: boolean) => {
      attached = next
    },
  }
}

describe('SharedCdpSessionManager (Tarou + Custom Extension + GREE emulation matrix)', () => {
  it('deduplicates Network.enable across multiple extensions and keeps debugger attached while any extension or GREE emulation holds it', async () => {
    let greeEmulationHolding = true
    const manager = new SharedCdpSessionManager({
      canDetachDebugger: () => !greeEmulationHolding,
    })
    const { wc, dbg } = makeMockWebContents()

    // 1. Tarou attaches -> attaches CDP 1.3 and enables bounded Network buffer once
    await manager.attachExtension(wc, 'tarou-ext')
    expect(dbg.attach).toHaveBeenCalledWith('1.3')
    expect(dbg.sendCommand).toHaveBeenCalledTimes(1)
    expect(dbg.sendCommand).toHaveBeenCalledWith('Network.enable', {
      maxTotalBufferSize: MAX_FRAME_LOG_BYTES,
      maxResourceBufferSize: MAX_RESOURCE_BUFFER_BYTES,
      maxPostDataSize: 65536,
    })
    expect(manager.isExtensionAttached(wc, 'tarou-ext')).toBe(true)

    // 2. Custom extension attaches -> reuses existing CDP 1.3 & Network.enable
    await manager.attachExtension(wc, 'custom-ext')
    expect(dbg.attach).toHaveBeenCalledTimes(1)
    expect(dbg.sendCommand).toHaveBeenCalledTimes(1)
    expect(manager.getAttachedExtensions(wc)?.size).toBe(2)

    // 3. Custom extension detaches -> Tarou is still attached, so neither Network.disable nor detach runs
    await manager.detachExtension(wc, 'custom-ext')
    expect(dbg.sendCommand).toHaveBeenCalledTimes(1)
    expect(dbg.detach).not.toHaveBeenCalled()
    expect(manager.isExtensionAttached(wc, 'tarou-ext')).toBe(true)

    // 4. Tarou detaches while GREE touch/focus emulation holds CDP -> Network.disable runs, detach MUST NOT run
    await manager.detachExtension(wc, 'tarou-ext')
    expect(dbg.sendCommand).toHaveBeenLastCalledWith('Network.disable')
    expect(dbg.detach).not.toHaveBeenCalled()
    expect(manager.getAttachedExtensions(wc)).toBeUndefined()

    // 5. Re-attaching after Network.disable re-issues Network.enable without calling attach() again
    await manager.attachExtension(wc, 'tarou-ext')
    expect(dbg.attach).toHaveBeenCalledTimes(1)
    expect(dbg.sendCommand).toHaveBeenLastCalledWith('Network.enable', {
      maxTotalBufferSize: MAX_FRAME_LOG_BYTES,
      maxResourceBufferSize: MAX_RESOURCE_BUFFER_BYTES,
      maxPostDataSize: 65536,
    })

    // 6. Once GREE releases CDP (canDetachDebugger() === true), last extension detach runs both Network.disable and detach()
    greeEmulationHolding = false
    await manager.detachExtension(wc, 'tarou-ext')
    expect(dbg.sendCommand).toHaveBeenLastCalledWith('Network.disable')
    expect(dbg.detach).toHaveBeenCalledTimes(1)
  })

  it('recovers cleanly after an external DevTools detach and re-attaches CDP 1.3 + Network.enable on next attach', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg, setAttached } = makeMockWebContents()

    await manager.attachExtension(wc, 'tarou-ext')
    await manager.attachExtension(wc, 'custom-ext')

    // Simulate DevTools externally detaching the debugger
    setAttached(false)
    const prevIds = manager.handleExternalDetach(wc)
    expect(prevIds.sort()).toEqual(['custom-ext', 'tarou-ext'])
    expect(manager.getAttachedExtensions(wc)).toBeUndefined()

    // Next attach must re-attach 1.3 and re-run Network.enable
    await manager.attachExtension(wc, 'tarou-ext')
    expect(dbg.attach).toHaveBeenCalledTimes(2)
    expect(
      dbg.sendCommand.mock.calls.filter(([method]) => method === 'Network.enable'),
    ).toHaveLength(2)
  })

  it('fails closed (never detaches) if canDetachDebugger callback throws', async () => {
    const manager = new SharedCdpSessionManager({
      canDetachDebugger: () => {
        throw new Error('probe error')
      },
    })
    const { wc, dbg } = makeMockWebContents()

    await manager.attachExtension(wc, 'tarou-ext')
    await manager.detachExtension(wc, 'tarou-ext')
    expect(dbg.sendCommand).toHaveBeenLastCalledWith('Network.disable')
    expect(dbg.detach).not.toHaveBeenCalled()
  })

  it('does not detach debugger if another extension attaches while Network.disable is awaiting', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg } = makeMockWebContents()

    await manager.attachExtension(wc, 'ext-a')

    let resolveDisable!: () => void
    dbg.sendCommand.mockImplementationOnce(
      async (method: string) => {
        if (method === 'Network.disable') {
          await new Promise<void>((resolve) => {
            resolveDisable = resolve
          })
        }
        return {}
      },
    )

    const detachPromise = manager.detachExtension(wc, 'ext-a')
    // Concurrently attach ext-b while ext-a's Network.disable is still in flight
    await manager.attachExtension(wc, 'ext-b')
    resolveDisable()
    await detachPromise

    expect(dbg.detach).not.toHaveBeenCalled()
    expect(manager.isExtensionAttached(wc, 'ext-b')).toBe(true)
  })

  it('does not prematurely detach under strict FIFO when ext-b attaches while ext-a Network.disable is in flight', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg } = makeMockWebContents()

    await manager.attachExtension(wc, 'ext-a')

    // Strict FIFO CDP queue: commands execute and resolve strictly in dispatch order
    const queue: Array<{ method: string; resolve: () => void }> = []
    dbg.sendCommand.mockImplementation((method: string) => {
      return new Promise<Record<string, never>>((resolve) => {
        queue.push({ method, resolve: () => resolve({}) })
      })
    })

    const detachA = manager.detachExtension(wc, 'ext-a')
    expect(queue.map((q) => q.method)).toEqual(['Network.disable'])

    const attachB = manager.attachExtension(wc, 'ext-b')
    expect(queue.map((q) => q.method)).toEqual(['Network.disable', 'Network.enable'])

    // Chromium finishes Network.disable BEFORE Network.enable (strict FIFO)
    queue.shift()!.resolve()
    await detachA
    expect(dbg.detach).not.toHaveBeenCalled()

    queue.shift()!.resolve()
    await attachB
    expect(dbg.detach).not.toHaveBeenCalled()
    expect(dbg.isAttached()).toBe(true)
    expect(manager.isExtensionAttached(wc, 'ext-b')).toBe(true)
  })

  it('deduplicates in-flight Network.enable and avoids silent Network.disable desync under strict FIFO', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg } = makeMockWebContents()

    let networkDomainEnabled = false
    const queue: Array<{ method: string; resolve: () => void }> = []
    dbg.sendCommand.mockImplementation((method: string) => {
      return new Promise<Record<string, never>>((resolve) => {
        queue.push({
          method,
          resolve: () => {
            if (method === 'Network.enable') networkDomainEnabled = true
            if (method === 'Network.disable') networkDomainEnabled = false
            resolve({})
          },
        })
      })
    })

    // ext-a and ext-b attach concurrently while Network.enable is still in flight
    const attachA = manager.attachExtension(wc, 'ext-a')
    const attachB = manager.attachExtension(wc, 'ext-b')
    expect(queue.map((q) => q.method)).toEqual(['Network.enable'])

    queue.shift()!.resolve()
    // ext-a finishes and detaches immediately (even before attachB's microtask finishes)
    await attachA
    const detachA = manager.detachExtension(wc, 'ext-a')
    await Promise.all([attachB, detachA])

    // Drain any queued command (there should be none because ext-b is still active/pending)
    while (queue.length > 0) {
      queue.shift()!.resolve()
    }

    expect(dbg.isAttached()).toBe(true)
    expect(networkDomainEnabled).toBe(true)
    expect(manager.isExtensionAttached(wc, 'ext-a')).toBe(false)
    expect(manager.isExtensionAttached(wc, 'ext-b')).toBe(true)
  })

  it('fences stale in-flight Network.enable and Network.disable continuations across external detach', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg, setAttached } = makeMockWebContents()

    let resolveEnable1!: () => void
    dbg.sendCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveEnable1 = () => resolve({})
        }),
    )

    const attach1 = manager.attachExtension(wc, 'ext-a')

    // External detach happens mid-enable, then a brand-new session attaches
    setAttached(false)
    manager.handleExternalDetach(wc)
    setAttached(true)

    resolveEnable1()
    await expect(attach1).rejects.toThrow(/detached during attach/i)
    expect(manager.isExtensionAttached(wc, 'ext-a')).toBe(false)

    // Fresh attach on the new session must issue a fresh Network.enable
    dbg.sendCommand.mockResolvedValue({})
    await manager.attachExtension(wc, 'ext-b')
    expect(manager.isExtensionAttached(wc, 'ext-b')).toBe(true)
    expect(dbg.sendCommand.mock.calls.filter(([m]) => m === 'Network.enable')).toHaveLength(2)

    // Stale detach from an old epoch must not detach a newer session
    let resolveDisableOld!: () => void
    dbg.sendCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDisableOld = () => resolve({})
        }),
    )
    const detachB = manager.detachExtension(wc, 'ext-b')
    setAttached(false)
    manager.handleExternalDetach(wc)
    await manager.attachExtension(wc, 'ext-c')
    resolveDisableOld()
    await detachB

    expect(dbg.detach).not.toHaveBeenCalled()
    expect(manager.isExtensionAttached(wc, 'ext-c')).toBe(true)
  })

  it('cancels an in-flight attach of the same extension on detachExtension without zombie tracking or CDP leak', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg } = makeMockWebContents()

    let networkDomainEnabled = false
    const queue: Array<{ method: string; resolve: () => void }> = []
    dbg.sendCommand.mockImplementation((method: string) => {
      return new Promise<Record<string, never>>((resolve) => {
        queue.push({
          method,
          resolve: () => {
            if (method === 'Network.enable') networkDomainEnabled = true
            if (method === 'Network.disable') networkDomainEnabled = false
            resolve({})
          },
        })
      })
    })

    const attachA = manager.attachExtension(wc, 'ext-a')
    expect(queue.map((q) => q.method)).toEqual(['Network.enable'])

    // Unregister / detach ext-a before its Network.enable resolves
    const detachA = manager.detachExtension(wc, 'ext-a')
    expect(queue.map((q) => q.method)).toEqual(['Network.enable', 'Network.disable'])

    // Strict FIFO completion: Network.enable resolves first, then Network.disable
    queue.shift()!.resolve()
    await attachA
    queue.shift()!.resolve()
    await detachA

    expect(manager.isExtensionAttached(wc, 'ext-a')).toBe(false)
    expect(manager.getAttachedExtensions(wc)).toBeUndefined()
    expect(networkDomainEnabled).toBe(false)
    expect(dbg.detach).toHaveBeenCalledTimes(1)
    expect(dbg.isAttached()).toBe(false)
  })

  it('releases CDP when a deferred detach leaves only a failing in-flight attach and does not retain empty sets', async () => {
    const manager = new SharedCdpSessionManager({ canDetachDebugger: () => true })
    const { wc, dbg } = makeMockWebContents()

    // 1. ext-a attaches -> detaches -> ext-b attaches while Network.disable is in flight -> ext-b fails
    await manager.attachExtension(wc, 'ext-a')

    const queue: Array<{ method: string; resolve: () => void; reject: (err: Error) => void }> = []
    dbg.sendCommand.mockImplementation((method: string) => {
      return new Promise<Record<string, never>>((resolve, reject) => {
        queue.push({
          method,
          resolve: () => resolve({}),
          reject,
        })
      })
    })

    const detachA = manager.detachExtension(wc, 'ext-a')
    const attachB = manager.attachExtension(wc, 'ext-b')
    expect(queue.map((q) => q.method)).toEqual(['Network.disable', 'Network.enable'])

    // Network.disable finishes first (does not detach while ext-b is pending)
    queue.shift()!.resolve()
    await detachA
    expect(dbg.detach).not.toHaveBeenCalled()
    expect(manager.getAttachedExtensions(wc)).toBeUndefined()

    // ext-b's Network.enable fails -> finally must release the now-unused debugger session
    queue.shift()!.reject(new Error('Network.enable failed'))
    // Drain the cleanup Network.disable triggered inside finally
    await vi.waitFor(() => {
      expect(queue.length).toBe(1)
      expect(queue[0].method).toBe('Network.disable')
    })
    queue.shift()!.resolve()

    await expect(attachB).rejects.toThrow('Network.enable failed')
    expect(manager.getAttachedExtensions(wc)).toBeUndefined()
    expect(dbg.detach).toHaveBeenCalledTimes(1)
    expect(dbg.isAttached()).toBe(false)
  })
})
