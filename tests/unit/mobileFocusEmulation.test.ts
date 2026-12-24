import { describe, expect, it, vi } from 'vitest'
import {
  isGreeFocusEmulationTargetUrl,
  MobileFocusEmulationController,
} from '@main/mobileFocusEmulation'
import type { TouchEmulatableWebContents } from '@main/mobileTouchEmulation'

function createMockWebContents(options: { attached?: boolean; destroyed?: boolean } = {}): {
  wc: TouchEmulatableWebContents
  attachMock: ReturnType<typeof vi.fn>
  detachMock: ReturnType<typeof vi.fn>
  sendCommandMock: ReturnType<typeof vi.fn>
  setAttached: (value: boolean) => void
  setDestroyed: (value: boolean) => void
} {
  let attached = Boolean(options.attached)
  let destroyed = Boolean(options.destroyed)
  const attachMock = vi.fn(() => {
    attached = true
  })
  const detachMock = vi.fn(() => {
    attached = false
  })
  const sendCommandMock = vi.fn(async () => ({}))
  return {
    wc: {
      isDestroyed: () => destroyed,
      debugger: {
        isAttached: () => attached,
        attach: attachMock,
        detach: detachMock,
        sendCommand: sendCommandMock,
      },
    },
    attachMock,
    detachMock,
    sendCommandMock,
    setAttached(value: boolean) {
      attached = value
    },
    setDestroyed(value: boolean) {
      destroyed = value
    },
  }
}

describe('isGreeFocusEmulationTargetUrl', () => {
  it('allows http(s) GBF game hosts outside #authentication*', () => {
    expect(isGreeFocusEmulationTargetUrl('https://game.granbluefantasy.jp/')).toBe(true)
    expect(isGreeFocusEmulationTargetUrl('https://game.granbluefantasy.jp/#mypage')).toBe(true)
    expect(isGreeFocusEmulationTargetUrl('https://gbf.game.mbga.jp/#raid/12345')).toBe(true)
    expect(isGreeFocusEmulationTargetUrl('https://steam.granbluefantasy.com/#quest')).toBe(true)
    expect(isGreeFocusEmulationTargetUrl('http://game.granbluefantasy.jp/#mypage')).toBe(true)
  })

  it('excludes #authentication*, non-GBF hosts, non-http(s), and empty strings', () => {
    expect(isGreeFocusEmulationTargetUrl('https://game.granbluefantasy.jp/#authentication')).toBe(
      false,
    )
    expect(
      isGreeFocusEmulationTargetUrl('https://game.granbluefantasy.jp/#authentication/token?a=1'),
    ).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('https://game.granbluefantasy.jp/#AUTHENTICATION')).toBe(
      false,
    )
    expect(isGreeFocusEmulationTargetUrl('https://link.gree.net/')).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('https://gree.net/')).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('https://connect.mobage.jp/login')).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('https://gbf.wiki/Main_Page')).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('chrome-extension://abcdef/panel.html')).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('about:blank')).toBe(false)
    expect(isGreeFocusEmulationTargetUrl('')).toBe(false)
  })
})

describe('MobileFocusEmulationController', () => {
  it('stays inert by default and never attaches or sends CDP commands', async () => {
    const { wc, attachMock, sendCommandMock, detachMock } = createMockWebContents()
    const ctrl = new MobileFocusEmulationController()

    expect(ctrl.isEnabled()).toBe(false)
    expect(ctrl.isApplied()).toBe(false)
    expect(ctrl.hasActiveOrPendingOverride()).toBe(false)

    await ctrl.sync(wc)
    expect(attachMock).not.toHaveBeenCalled()
    expect(sendCommandMock).not.toHaveBeenCalled()
    expect(detachMock).not.toHaveBeenCalled()
  })

  it('attaches CDP 1.3, enables focus emulation, deduplicates sync, and disables without detach', async () => {
    const events: Array<{ event: string; data?: Record<string, unknown> }> = []
    const { wc, attachMock, detachMock, sendCommandMock } = createMockWebContents()
    const sink = Object.assign(
      (entry: { event: string; data?: Record<string, unknown> }) => {
        events.push({ event: entry.event, data: entry.data })
      },
      { isEnabled: () => true },
    )
    const ctrl = new MobileFocusEmulationController(false, sink)

    await ctrl.setEnabled(true, wc)
    expect(attachMock).toHaveBeenCalledTimes(1)
    expect(attachMock).toHaveBeenCalledWith('1.3')
    expect(sendCommandMock).toHaveBeenCalledTimes(1)
    expect(sendCommandMock).toHaveBeenLastCalledWith('Emulation.setFocusEmulationEnabled', {
      enabled: true,
    })
    expect(ctrl.isApplied()).toBe(true)
    expect(ctrl.hasActiveOrPendingOverride()).toBe(true)
    expect(events).toEqual([{ event: 'mobile-focus-emulation-applied', data: undefined }])

    // Redundant sync while attached is a no-op.
    await ctrl.sync(wc)
    expect(sendCommandMock).toHaveBeenCalledTimes(1)

    await ctrl.setEnabled(false, wc)
    expect(ctrl.isApplied()).toBe(false)
    expect(ctrl.hasActiveOrPendingOverride()).toBe(false)
    expect(detachMock).not.toHaveBeenCalled()
    expect(sendCommandMock).toHaveBeenCalledTimes(2)
    expect(sendCommandMock).toHaveBeenLastCalledWith('Emulation.setFocusEmulationEnabled', {
      enabled: false,
    })
  })

  it('re-attaches and re-applies when externally detached before sync', async () => {
    const { wc, attachMock, sendCommandMock, setAttached } = createMockWebContents()
    const ctrl = new MobileFocusEmulationController(true)

    await ctrl.sync(wc)
    expect(attachMock).toHaveBeenCalledTimes(1)
    expect(sendCommandMock).toHaveBeenCalledTimes(1)

    setAttached(false)
    await ctrl.sync(wc)
    expect(attachMock).toHaveBeenCalledTimes(2)
    expect(sendCommandMock).toHaveBeenCalledTimes(2)
    expect(ctrl.isApplied()).toBe(true)
  })

  it('cancels an in-flight apply when disabled mid-command', async () => {
    let releaseEnable!: () => void
    let signalParked!: () => void
    const parked = new Promise<void>((resolve) => {
      signalParked = resolve
    })
    const commands: Array<{ method: string; params?: Record<string, unknown> }> = []
    let attached = false
    const detachMock = vi.fn(() => {
      attached = false
    })
    const wc: TouchEmulatableWebContents = {
      isDestroyed: () => false,
      debugger: {
        isAttached: () => attached,
        attach: () => {
          attached = true
        },
        detach: detachMock,
        sendCommand: async (method, params) => {
          commands.push({ method, params })
          if (method === 'Emulation.setFocusEmulationEnabled' && params?.enabled === true) {
            signalParked()
            await new Promise<void>((resolve) => {
              releaseEnable = resolve
            })
          }
          return {}
        },
      },
    }

    const ctrl = new MobileFocusEmulationController(false)
    const enabling = ctrl.setEnabled(true, wc)
    await parked
    expect(ctrl.isApplied()).toBe(false)
    expect(ctrl.hasActiveOrPendingOverride()).toBe(true)

    await ctrl.setEnabled(false, wc)
    expect(ctrl.hasActiveOrPendingOverride()).toBe(false)
    releaseEnable()
    await enabling

    expect(ctrl.isApplied()).toBe(false)
    expect(detachMock).not.toHaveBeenCalled()
    expect(commands).toEqual([
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } },
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: false } },
    ])
  })

  it('reports attach and apply failures without leaving applied true', async () => {
    const events: string[] = []
    const attachFailWc: TouchEmulatableWebContents = {
      isDestroyed: () => false,
      debugger: {
        isAttached: () => false,
        attach: () => {
          throw new Error('attach boom')
        },
        detach: vi.fn(),
        sendCommand: vi.fn(async () => ({})),
      },
    }
    const sink = Object.assign(
      (entry: { event: string }) => {
        events.push(entry.event)
      },
      { isEnabled: () => true },
    )
    const ctrl = new MobileFocusEmulationController(true, sink)
    await ctrl.sync(attachFailWc)
    expect(ctrl.isApplied()).toBe(false)
    expect(events).toEqual(['mobile-focus-emulation-attach-failed'])

    const sendFailMock = vi.fn(async (_method: string, params?: Record<string, unknown>) => {
      if (params?.enabled === true) throw new Error('apply boom')
      return {}
    })
    const applyFailWc: TouchEmulatableWebContents = {
      isDestroyed: () => false,
      debugger: {
        isAttached: () => true,
        attach: vi.fn(),
        detach: vi.fn(),
        sendCommand: sendFailMock,
      },
    }
    await ctrl.sync(applyFailWc)
    expect(ctrl.isApplied()).toBe(false)
    expect(events).toEqual([
      'mobile-focus-emulation-attach-failed',
      'mobile-focus-emulation-apply-failed',
    ])
    expect(sendFailMock).toHaveBeenLastCalledWith('Emulation.setFocusEmulationEnabled', {
      enabled: false,
    })
  })

  it('cancels an in-flight apply on wc1 when retargeted to wc2', async () => {
    let releaseWc1!: () => void
    let signalWc1Parked!: () => void
    const wc1Parked = new Promise<void>((resolve) => {
      signalWc1Parked = resolve
    })
    const wc1Commands: Array<{ method: string; params?: Record<string, unknown> }> = []
    let wc1Attached = false
    const wc1Detach = vi.fn(() => {
      wc1Attached = false
    })
    const wc1: TouchEmulatableWebContents = {
      isDestroyed: () => false,
      debugger: {
        isAttached: () => wc1Attached,
        attach: () => {
          wc1Attached = true
        },
        detach: wc1Detach,
        sendCommand: async (method, params) => {
          wc1Commands.push({ method, params })
          if (method === 'Emulation.setFocusEmulationEnabled' && params?.enabled === true) {
            signalWc1Parked()
            await new Promise<void>((resolve) => {
              releaseWc1 = resolve
            })
          }
          return {}
        },
      },
    }
    const wc2 = createMockWebContents()
    const ctrl = new MobileFocusEmulationController(true)

    const applyWc1 = ctrl.sync(wc1)
    await wc1Parked

    // Retarget before wc1 resolves; wc1 must undo itself and wc2 must end enabled.
    const applyWc2 = ctrl.sync(wc2.wc)
    releaseWc1()
    await Promise.all([applyWc1, applyWc2])

    expect(ctrl.isApplied()).toBe(true)
    expect(wc1Detach).not.toHaveBeenCalled()
    expect(wc2.detachMock).not.toHaveBeenCalled()
    expect(wc1Commands).toEqual([
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } },
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: false } },
    ])
    expect(wc2.sendCommandMock).toHaveBeenCalledTimes(1)
    expect(wc2.sendCommandMock).toHaveBeenLastCalledWith('Emulation.setFocusEmulationEnabled', {
      enabled: true,
    })
  })
})
