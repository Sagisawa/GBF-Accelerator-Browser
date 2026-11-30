import { describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => {
  const session = {
    getStoragePath: () => undefined,
    webRequest: { onHeadersReceived: vi.fn() },
    setProxy: vi.fn(async () => {}),
    cookies: { get: vi.fn(async () => []), remove: vi.fn(async () => {}) },
    setCertificateVerifyProc: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setUserAgent: vi.fn(),
    getUserAgent: () => 'Mozilla/5.0 Chrome/140',
  }
  return { session }
})

vi.mock('electron', () => ({
  session: { fromPartition: () => fake.session },
}))

import { GameSessionController } from '@main/gameSession'

describe('GameSessionController baseline', () => {
  it('registers the Mobage cookie sanitizer without touching the proxy', async () => {
    const controller = new GameSessionController('persist:test-baseline')
    await controller.configureBaseline()

    expect(fake.session.webRequest.onHeadersReceived).toHaveBeenCalledTimes(1)
    const [filter] = fake.session.webRequest.onHeadersReceived.mock.calls[0] as [
      { urls: string[] },
      unknown,
    ]
    expect(filter.urls).toEqual(['https://*.mobage.jp/*', 'https://mobage.jp/*'])
    // The baseline must never point the session at the engine
    expect(fake.session.setProxy).not.toHaveBeenCalled()
    expect(controller.isProxyConfigured()).toBe(false)
  })

  it('does not switch the proxy when the CA cannot be loaded', async () => {
    const controller = new GameSessionController('persist:test-ca-fail')
    const loadCa = vi.fn(async () => {
      throw new Error('ca endpoint down')
    })

    await expect(controller.configure(8124, 8125, loadCa)).rejects.toThrow('ca endpoint down')

    // Critical: a proxy pointing at the engine without a pinned CA rejects every request
    expect(fake.session.setProxy).not.toHaveBeenCalled()
    expect(controller.isProxyConfigured()).toBe(false)
    expect(loadCa).toHaveBeenCalledTimes(3)
  }, 10_000)
})
