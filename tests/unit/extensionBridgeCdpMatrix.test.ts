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
})
