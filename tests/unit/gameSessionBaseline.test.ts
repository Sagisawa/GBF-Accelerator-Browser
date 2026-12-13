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

  it('allows clipboard-sanitized-write only for chrome-extension origins while keeping web origins denied', async () => {
    fake.session.setPermissionCheckHandler.mockClear()
    fake.session.setPermissionRequestHandler.mockClear()

    const controller = new GameSessionController('persist:test-permissions')
    await controller.configure(8124, 8125, async () => ({
      caCert: {} as never,
      sha256: 'test-sha256',
    }))

    expect(fake.session.setPermissionCheckHandler).toHaveBeenCalledTimes(1)
    expect(fake.session.setPermissionRequestHandler).toHaveBeenCalledTimes(1)

    const checkHandler = fake.session.setPermissionCheckHandler.mock.calls[0][0] as (
      wc: { getURL?: () => string } | null,
      permission: string,
      requestingOrigin: string,
      details: { embeddingOrigin?: string },
    ) => boolean

    const requestHandler = fake.session.setPermissionRequestHandler.mock.calls[0][0] as (
      wc: { getURL: () => string },
      permission: string,
      callback: (granted: boolean) => void,
      details: { requestingUrl?: string },
    ) => void

    expect(
      checkHandler(null, 'clipboard-sanitized-write', 'chrome-extension://tarouid/', {}),
    ).toBe(true)
    expect(
      checkHandler(
        { getURL: () => 'chrome-extension://tarouid/src/views/popup/main.html' },
        'clipboard-sanitized-write',
        '',
        {},
      ),
    ).toBe(true)
    expect(
      checkHandler(null, 'clipboard-sanitized-write', 'chrome-extension://tarouid/', {
        embeddingOrigin: 'https://evil.example',
      }),
    ).toBe(false)
    expect(
      checkHandler(null, 'clipboard-sanitized-write', 'https://game.granbluefantasy.jp/', {}),
    ).toBe(false)
    expect(checkHandler(null, 'clipboard-read', 'chrome-extension://tarouid/', {})).toBe(false)
    expect(
      checkHandler(null, 'storage-access', 'https://connect.mobage.jp/', {
        embeddingOrigin: 'https://game.granbluefantasy.jp/',
      }),
    ).toBe(true)

    const cbExt = vi.fn()
    requestHandler(
      { getURL: () => 'chrome-extension://tarouid/src/views/popup/main.html' },
      'clipboard-sanitized-write',
      cbExt,
      { requestingUrl: 'chrome-extension://tarouid/src/views/popup/main.html' },
    )
    expect(cbExt).toHaveBeenCalledWith(true)

    const cbWeb = vi.fn()
    requestHandler(
      { getURL: () => 'https://game.granbluefantasy.jp/' },
      'clipboard-sanitized-write',
      cbWeb,
      { requestingUrl: 'https://game.granbluefantasy.jp/' },
    )
    expect(cbWeb).toHaveBeenCalledWith(false)
  })

  it('allows clipboard-read and clipboard-sanitized-write for matched GBF origins only when userscript clipboard opt-in allows it', async () => {
    fake.session.setPermissionCheckHandler.mockClear()
    fake.session.setPermissionRequestHandler.mockClear()

    let allowUserscriptClipboard = false
    const canAllowUserscriptClipboard = vi.fn(
      (targetUrl: string, details?: { embeddingOrigin?: string; isMainFrame?: boolean }) =>
        allowUserscriptClipboard &&
        details?.isMainFrame !== false &&
        targetUrl.startsWith('https://game.granbluefantasy.jp'),
    )

    const controller = new GameSessionController('persist:test-userscript-clipboard', {
      canAllowUserscriptClipboard,
    })
    await controller.configure(8124, 8125, async () => ({
      caCert: {} as never,
      sha256: 'test-sha256',
    }))

    const checkHandler = fake.session.setPermissionCheckHandler.mock.calls[0][0] as (
      wc: { getURL?: () => string } | null,
      permission: string,
      requestingOrigin: string,
      details: { embeddingOrigin?: string; isMainFrame?: boolean },
    ) => boolean

    const requestHandler = fake.session.setPermissionRequestHandler.mock.calls[0][0] as (
      wc: { getURL: () => string },
      permission: string,
      callback: (granted: boolean) => void,
      details: { requestingUrl?: string; isMainFrame?: boolean },
    ) => void

    // Default off -> denied
    expect(
      checkHandler(null, 'clipboard-read', 'https://game.granbluefantasy.jp/', {
        isMainFrame: true,
      }),
    ).toBe(false)
    const cbDenied = vi.fn()
    requestHandler(
      { getURL: () => 'https://game.granbluefantasy.jp/#mypage' },
      'clipboard-read',
      cbDenied,
      { requestingUrl: 'https://game.granbluefantasy.jp/#mypage', isMainFrame: true },
    )
    expect(cbDenied).toHaveBeenCalledWith(false)

    // Opt-in enabled -> allows clipboard-read and clipboard-sanitized-write on matched main frame only
    allowUserscriptClipboard = true
    expect(
      checkHandler(null, 'clipboard-read', 'https://game.granbluefantasy.jp/', {
        isMainFrame: true,
      }),
    ).toBe(true)
    expect(
      checkHandler(null, 'clipboard-sanitized-write', 'https://game.granbluefantasy.jp/', {
        isMainFrame: true,
      }),
    ).toBe(true)
    expect(
      checkHandler(null, 'clipboard-read', 'https://game.granbluefantasy.jp/', {
        isMainFrame: false,
      }),
    ).toBe(false)
    expect(
      checkHandler(null, 'notifications', 'https://game.granbluefantasy.jp/', {
        isMainFrame: true,
      }),
    ).toBe(false)
    expect(
      checkHandler(null, 'clipboard-read', 'https://connect.mobage.jp/', {
        isMainFrame: true,
      }),
    ).toBe(false)

    const cbAllowed = vi.fn()
    requestHandler(
      { getURL: () => 'https://game.granbluefantasy.jp/#mypage' },
      'clipboard-read',
      cbAllowed,
      { requestingUrl: 'https://game.granbluefantasy.jp/#mypage', isMainFrame: true },
    )
    expect(cbAllowed).toHaveBeenCalledWith(true)

    const cbSubframeDenied = vi.fn()
    requestHandler(
      { getURL: () => 'https://game.granbluefantasy.jp/#mypage' },
      'clipboard-read',
      cbSubframeDenied,
      { requestingUrl: 'https://game.granbluefantasy.jp/#mypage', isMainFrame: false },
    )
    expect(cbSubframeDenied).toHaveBeenCalledWith(false)
  })
})

describe('GameSessionController baseline security handlers', () => {
  it('registers certificate and permission handlers even without engine proxy configuration', async () => {
    fake.session.setCertificateVerifyProc.mockClear()
    fake.session.setPermissionCheckHandler.mockClear()
    fake.session.setPermissionRequestHandler.mockClear()
    fake.session.setProxy.mockClear()

    const controller = new GameSessionController('persist:test-baseline-handlers')
    await controller.configureBaseline()
    await controller.configureBaseline()

    expect(fake.session.setCertificateVerifyProc).toHaveBeenCalledTimes(1)
    expect(fake.session.setPermissionCheckHandler).toHaveBeenCalledTimes(1)
    expect(fake.session.setPermissionRequestHandler).toHaveBeenCalledTimes(1)
    expect(fake.session.setProxy).not.toHaveBeenCalled()
  })

  it('requires both the storage-access target and the owning document to be trusted auth origins', async () => {
    fake.session.setPermissionRequestHandler.mockClear()
    const controller = new GameSessionController('persist:test-storage-access-doc')
    await controller.configureBaseline()

    const requestHandler = fake.session.setPermissionRequestHandler.mock.calls[0][0] as (
      wc: { getURL: () => string },
      permission: string,
      callback: (granted: boolean) => void,
      details: { requestingUrl?: string },
    ) => void

    const trustedTarget = vi.fn()
    requestHandler(
      { getURL: () => 'https://game.granbluefantasy.jp/' },
      'storage-access',
      trustedTarget,
      { requestingUrl: 'https://connect.mobage.jp/' },
    )
    expect(trustedTarget).toHaveBeenCalledWith(true)

    const embeddedInUntrustedDocument = vi.fn()
    requestHandler(
      { getURL: () => 'https://evil.example/frame-host' },
      'storage-access',
      embeddedInUntrustedDocument,
      { requestingUrl: 'https://connect.mobage.jp/' },
    )
    expect(embeddedInUntrustedDocument).toHaveBeenCalledWith(false)

    const unknownDocument = vi.fn()
    requestHandler(
      { getURL: () => '' },
      'top-level-storage-access',
      unknownDocument,
      { requestingUrl: 'https://connect.mobage.jp/' },
    )
    expect(unknownDocument).toHaveBeenCalledWith(true)
  })
})
