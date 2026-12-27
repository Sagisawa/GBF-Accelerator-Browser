import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSyntheticX509Pem } from './helpers/x509TestHelper'
import type { DiagnosticsSink } from '@main/diagnostics'

function createTestCa(commonName: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const now = Date.now()
  const pem = buildSyntheticX509Pem({
    commonName,
    issuerName: commonName,
    issuerPrivateKey: privateKey,
    subjectPublicKey: publicKey,
    notBefore: new Date(now - 60_000),
    notAfter: new Date(now + 3600_000),
    isCa: true,
  })
  const cert = new crypto.X509Certificate(pem)
  const sha256 = cert.fingerprint256.replace(/:/g, '').toLowerCase()
  return { pem, cert, sha256, privateKey }
}

function createSignedLeafPem(ca: ReturnType<typeof createTestCa>, host: string): string {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const now = Date.now()
  return buildSyntheticX509Pem({
    commonName: host,
    issuerName: 'GBF Test CA',
    issuerPrivateKey: ca.privateKey,
    subjectPublicKey: publicKey,
    notBefore: new Date(now - 60_000),
    notAfter: new Date(now + 3600_000),
    sanDnsNames: [host],
  })
}

function createMockDiagnosticsSink() {
  const fn = vi.fn() as unknown as DiagnosticsSink & ReturnType<typeof vi.fn>
  fn.isEnabled = () => true
  return fn
}

const fake = vi.hoisted(() => {
  let storagePath: string | undefined
  let overrideSession: typeof session | null = null
  const session = {
    getStoragePath: () => storagePath,
    webRequest: { onHeadersReceived: vi.fn(), onBeforeSendHeaders: vi.fn() },
    setProxy: vi.fn(async () => {}),
    cookies: {
      get: vi.fn(async () => [] as Array<{ name: string; domain?: string; path?: string; secure?: boolean }>),
      remove: vi.fn(async () => {}),
      flushStore: vi.fn(async () => {}),
    },
    clearStorageData: vi.fn(async () => {}),
    setCertificateVerifyProc: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    preconnect: vi.fn(),
    setUserAgent: vi.fn(),
    getUserAgent: () => 'Mozilla/5.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36',
  }
  return {
    session,
    setStoragePath(next: string | undefined) {
      storagePath = next
    },
    setOverrideSession(next: typeof session | null) {
      overrideSession = next
    },
    resolveSession() {
      return overrideSession ?? session
    },
  }
})

vi.mock('electron', () => ({
  session: { fromPartition: () => fake.resolveSession() },
}))

import { GAME_PARTITION, GameSessionController } from '@main/gameSession'

describe('GameSessionController', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-session-test-'))
    fake.setStoragePath(undefined)
    fake.setOverrideSession(null)
    vi.clearAllMocks()
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('defaults empty partition to GAME_PARTITION and configures proxy, UA, and CA pin', async () => {
    const diag = createMockDiagnosticsSink()
    const ca = createTestCa('GBF Test CA')
    const controller = new GameSessionController('   ', diag)

    expect(controller.getPartition()).toBe(GAME_PARTITION)
    expect(controller.getSession()).toBe(fake.session)
    expect(controller.getPinnedSha256()).toBeNull()

    const sha = await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))

    expect(sha).toBe(ca.sha256)
    expect(controller.getPinnedSha256()).toBe(ca.sha256)
    expect(controller.isProxyConfigured()).toBe(true)
    expect(fake.session.setUserAgent).toHaveBeenCalledWith(
      'Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36',
    )
    expect(fake.session.setProxy).toHaveBeenCalledWith({
      mode: 'fixed_servers',
      proxyRules: 'http=127.0.0.1:8124;https=127.0.0.1:8124',
      proxyBypassRules: '127.0.0.1;localhost;<local>',
    })
    expect(fake.session.setCertificateVerifyProc).toHaveBeenCalledTimes(1)

    // Re-configuring reuses existing security/header handlers without re-registering
    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))
    expect(fake.session.setCertificateVerifyProc).toHaveBeenCalledTimes(1)
    expect(fake.session.webRequest.onHeadersReceived).toHaveBeenCalledTimes(1)
  })

  it('resetToSystemProxy falls back to system mode and handles errors gracefully', async () => {
    const diag = createMockDiagnosticsSink()
    const ca = createTestCa('GBF Test CA')
    const controller = new GameSessionController('persist:reset-test', diag)

    // No-op when proxy is not configured
    await controller.resetToSystemProxy('not-configured')
    expect(fake.session.setProxy).not.toHaveBeenCalled()

    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))
    fake.session.setProxy.mockClear()

    await controller.resetToSystemProxy('engine-lost')
    expect(fake.session.setProxy).toHaveBeenCalledWith({ mode: 'system' })
    expect(controller.isProxyConfigured()).toBe(false)
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'session',
        event: 'session-proxy-reset',
        data: { partition: 'persist:reset-test', reason: 'engine-lost' },
      }),
    )

    // Error branch keeps proxyConfigured untouched and logs diagnostics
    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))
    fake.session.setProxy.mockRejectedValueOnce(new Error('setProxy failed'))
    await controller.resetToSystemProxy('engine-lost-again')
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'error',
        event: 'session-proxy-reset-failed',
        message: 'setProxy failed',
      }),
    )
  })

  it('verifies certificates via verifyPinnedLocalCert and logs rejected MITM certs', async () => {
    const diag = createMockDiagnosticsSink()
    const ca = createTestCa('GBF Test CA')
    const untrusted = createTestCa('Evil CA')
    const controller = new GameSessionController('persist:cert-test', diag)

    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))

    const verifyProc = fake.session.setCertificateVerifyProc.mock.calls[0][0] as (
      req: {
        hostname: string
        certificate: { data: string }
        errorCode: number
        verificationResult: string
      },
      cb: (code: number) => void,
    ) => void

    const leafPem = createSignedLeafPem(ca, 'game.granbluefantasy.jp')
    const cbTrusted = vi.fn()
    verifyProc(
      {
        hostname: 'game.granbluefantasy.jp',
        certificate: { data: leafPem },
        errorCode: -202,
        verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
      },
      cbTrusted,
    )
    expect(cbTrusted).toHaveBeenCalledWith(0)

    const cbUntrusted = vi.fn()
    verifyProc(
      {
        hostname: 'game.granbluefantasy.jp',
        certificate: { data: untrusted.pem },
        errorCode: -202,
        verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
      },
      cbUntrusted,
    )
    expect(cbUntrusted).toHaveBeenCalledWith(-2)
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'error',
        event: 'certificate-rejected',
      }),
    )
  })

  it('denies untrusted storage-access and unknown permissions with diagnostics', async () => {
    const diag = createMockDiagnosticsSink()
    const ca = createTestCa('GBF Test CA')
    const controller = new GameSessionController('persist:perm-deny', {
      onDiagnostics: diag,
    })

    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))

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
      checkHandler(null, 'storage-access', 'https://untrusted.example/', {
        embeddingOrigin: 'https://game.granbluefantasy.jp/',
      }),
    ).toBe(false)
    expect(checkHandler(null, 'geolocation', 'https://game.granbluefantasy.jp/', {})).toBe(false)

    const cbStorage = vi.fn()
    requestHandler(
      { getURL: () => 'https://untrusted.example/' },
      'storage-access',
      cbStorage,
      { requestingUrl: 'https://untrusted.example/' },
    )
    expect(cbStorage).toHaveBeenCalledWith(false)

    const cbGeo = vi.fn()
    requestHandler({ getURL: () => 'https://game.granbluefantasy.jp/' }, 'geolocation', cbGeo, {})
    expect(cbGeo).toHaveBeenCalledWith(false)
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'storage-access-check-denied' }),
    )
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'storage-access-request-denied' }),
    )
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'permission-request-denied' }),
    )
  })

  it('sanitizes Mobage Set-Cookie headers and clears stale CHIPS cookies once per storagePath', async () => {
    const diag = createMockDiagnosticsSink()
    fake.setStoragePath(tmpDir)
    fake.session.cookies.get.mockResolvedValueOnce([
      { name: 'USE_CHIPS', domain: '.mobage.jp', path: '/', secure: true },
    ])

    const controller = new GameSessionController('persist:mobage-chips', diag)
    await controller.configureBaseline()

    expect(fake.session.cookies.remove).toHaveBeenCalledWith('https://mobage.jp/', 'USE_CHIPS')
    expect(fake.session.clearStorageData).toHaveBeenCalledTimes(2)
    expect(fake.session.cookies.flushStore).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(path.join(tmpDir, '.mobage-chips-checked-v1'))).toBe(true)

    // Subsequent call skips cookie scan because marker exists
    fake.session.cookies.get.mockClear()
    await controller.configureBaseline()
    expect(fake.session.cookies.get).not.toHaveBeenCalled()
    expect(diag).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'mobage-chips-check-skipped' }),
    )

    // Exercise onHeadersReceived callback
    const headerHandler = fake.session.webRequest.onHeadersReceived.mock.calls[0][1] as (
      details: { url: string; responseHeaders?: Record<string, string[]> },
      cb: (res: { responseHeaders?: Record<string, string[]> }) => void,
    ) => void
    const cbEmpty = vi.fn()
    headerHandler({ url: 'https://connect.mobage.jp/auth' }, cbEmpty)
    expect(cbEmpty).toHaveBeenCalledWith({})

    const cbChanged = vi.fn()
    headerHandler(
      {
        url: 'https://connect.mobage.jp/auth',
        responseHeaders: { 'set-cookie': ['sid=1; Path=/; Partitioned'] },
      },
      cbChanged,
    )
    expect(cbChanged).toHaveBeenCalledWith({
      responseHeaders: { 'set-cookie': ['sid=1; Path=/'] },
    })
  })

  it('applies mobile UA on construction/baseline/configure for GREE mode, switches cleanly, and allows link.gree.net storage-access', async () => {
    const diag = createMockDiagnosticsSink()
    const ca = createTestCa('GBF Test CA')
    const mobileUa =
      'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
    const desktopUa = 'Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36'

    const controller = new GameSessionController('persist:gree-profile', {
      onDiagnostics: diag,
      initialMobileUaMode: true,
    })
    expect(controller.getEffectiveUserAgent()).toBe(mobileUa)
    expect(fake.session.setUserAgent).toHaveBeenCalledWith(mobileUa)

    fake.session.setUserAgent.mockClear()
    await controller.configureBaseline()
    expect(fake.session.setUserAgent).toHaveBeenCalledWith(mobileUa)

    fake.session.setUserAgent.mockClear()
    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))
    expect(fake.session.setUserAgent).toHaveBeenCalledWith(mobileUa)

    const checkHandler = fake.session.setPermissionCheckHandler.mock.calls[0][0] as (
      wc: { getURL?: () => string } | null,
      permission: string,
      requestingOrigin: string,
      details: { embeddingOrigin?: string },
    ) => boolean
    expect(
      checkHandler(null, 'storage-access', 'https://link.gree.net/', {
        embeddingOrigin: 'https://game.granbluefantasy.jp/',
      }),
    ).toBe(true)

    expect(controller.setMobileUaMode(false)).toBe(desktopUa)
    expect(fake.session.setUserAgent).toHaveBeenLastCalledWith(desktopUa)
    expect(controller.setMobileUaMode(true)).toBe(mobileUa)
    expect(fake.session.setUserAgent).toHaveBeenLastCalledWith(mobileUa)
  })

  it('restores original desktop UA when recreating GameSessionController on a stateful Electron Session after gree hibernation', () => {
    let currentUa = 'Mozilla/5.0 Chrome/141.0.0.0 Electron/45.5.0 Safari/537.36'
    const statefulSession = {
      ...fake.session,
      getUserAgent: () => currentUa,
      setUserAgent: vi.fn((next: string) => {
        currentUa = next
      }),
    }
    fake.setOverrideSession(statefulSession)

    const greeCtrl = new GameSessionController('persist:stateful-profile', {
      initialMobileUaMode: true,
    })
    expect(greeCtrl.getEffectiveUserAgent()).toBe(
      'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
    )
    expect(currentUa).toContain('Mobile Safari/537.36')

    // Simulate hibernate + switching entry back to 'web' + recreating ProfileRuntime on same Session singleton
    const webCtrl = new GameSessionController('persist:stateful-profile', {
      initialMobileUaMode: false,
    })
    expect(webCtrl.getEffectiveUserAgent()).toBe('Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36')
    expect(currentUa).toBe('Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36')
  })

  it('registers GREE-only onBeforeSendHeaders to align mobile User-Agent on auth popups without affecting web/steam', () => {
    const mobileUa =
      'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
    const greeCtrl = new GameSessionController('persist:gree-popup-headers', {
      initialMobileUaMode: true,
    })

    expect(fake.session.webRequest.onBeforeSendHeaders).toHaveBeenCalledTimes(1)
    const [filter, listener] = fake.session.webRequest.onBeforeSendHeaders.mock.calls[0] as [
      { urls: string[] },
      (
        details: { url: string; requestHeaders?: Record<string, string> },
        cb: (res: { requestHeaders?: Record<string, string> }) => void,
      ) => void,
    ]

    expect(filter).toEqual({
      urls: [
        'https://*.gree.net/*',
        'https://gree.net/*',
        'https://*.gree.jp/*',
        'https://gree.jp/*',
      ],
    })
    expect(filter.urls.some((u) => u.includes('granbluefantasy.jp'))).toBe(false)

    // In GREE mobile mode: strips duplicate lowercase user-agent, sets User-Agent to mobileUa, preserves other headers
    const cbMobile = vi.fn()
    listener(
      {
        url: 'https://link.gree.net/authorize?client_id=123',
        requestHeaders: {
          Accept: 'text/html',
          'user-agent': 'Mozilla/5.0 Desktop/1.0',
          'User-Agent': 'Mozilla/5.0 Desktop/1.0',
        },
      },
      cbMobile,
    )
    expect(cbMobile).toHaveBeenCalledWith({
      requestHeaders: {
        Accept: 'text/html',
        'User-Agent': mobileUa,
      },
    })

    // Switching off mobile mode unregisters onBeforeSendHeaders and keeps any in-flight callback a no-op
    greeCtrl.setMobileUaMode(false)
    expect(fake.session.webRequest.onBeforeSendHeaders).toHaveBeenLastCalledWith(null)
    const cbDisabled = vi.fn()
    listener(
      {
        url: 'https://link.gree.net/authorize?client_id=123',
        requestHeaders: {
          Accept: 'text/html',
          'User-Agent': 'Mozilla/5.0 Desktop/1.0',
        },
      },
      cbDisabled,
    )
    expect(cbDisabled).toHaveBeenCalledWith({})

    // Toggling mobile mode back on re-registers the GREE-only onBeforeSendHeaders rule
    greeCtrl.setMobileUaMode(true)
    expect(fake.session.webRequest.onBeforeSendHeaders).toHaveBeenLastCalledWith(
      {
        urls: [
          'https://*.gree.net/*',
          'https://gree.net/*',
          'https://*.gree.jp/*',
          'https://gree.jp/*',
        ],
      },
      expect.any(Function),
    )

    // Recreating a desktop controller on the same Session singleton unregisters onBeforeSendHeaders
    fake.session.webRequest.onBeforeSendHeaders.mockClear()
    new GameSessionController('persist:gree-popup-headers', {
      initialMobileUaMode: false,
    })
    expect(fake.session.webRequest.onBeforeSendHeaders).toHaveBeenCalledTimes(1)
    expect(fake.session.webRequest.onBeforeSendHeaders).toHaveBeenCalledWith(null)
  })

  it('preconnects GREE auth/SSO origins only when mobileUaMode is enabled and supports deferred preconnect', async () => {
    const webCtrl = new GameSessionController('persist:web-preconnect', {
      initialMobileUaMode: false,
    })
    await webCtrl.configureBaseline()
    webCtrl.preconnectGreeAuthOrigins()
    expect(fake.session.preconnect).not.toHaveBeenCalled()

    const greeCtrl = new GameSessionController('persist:gree-preconnect', {
      initialMobileUaMode: true,
    })
    await greeCtrl.configureBaseline({ deferPreconnect: true })
    expect(fake.session.preconnect).not.toHaveBeenCalled()

    await greeCtrl.configureBaseline()
    expect(fake.session.preconnect).toHaveBeenCalledWith({
      url: 'https://link.gree.net',
      numSockets: 2,
    })
    expect(fake.session.preconnect).toHaveBeenCalledWith({
      url: 'https://api.gree.net',
      numSockets: 1,
    })
    expect(fake.session.preconnect).toHaveBeenCalledWith({
      url: 'https://id.gree.net',
      numSockets: 2,
    })
    expect(fake.session.preconnect).toHaveBeenCalledWith({
      url: 'https://gree.jp',
      numSockets: 1,
    })
  })

  it('preconnects active GBF MITM entry origin and Akamai shards only after setProxy configures the local proxy', async () => {
    const ca = createTestCa('GBF Test CA')
    const webCtrl = new GameSessionController('persist:mitm-preconnect-web', {
      initialGameEntry: 'web',
    })

    // Before setProxy, preconnectGameOrigins is a no-op so no external connections are opened
    await webCtrl.configureBaseline()
    webCtrl.preconnectGameOrigins()
    expect(fake.session.preconnect).not.toHaveBeenCalled()

    await webCtrl.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))
    expect(fake.session.preconnect).toHaveBeenCalledWith({
      url: 'https://game.granbluefantasy.jp',
      numSockets: 1,
    })
    for (const shard of ['', '1', '2', '3', '4', '5']) {
      expect(fake.session.preconnect).toHaveBeenCalledWith({
        url: `https://prd-game-a${shard}-granbluefantasy.akamaized.net`,
        numSockets: 1,
      })
    }

    // Switching between web and gree shares the exact same MITM origin set and skips redundant preconnects
    fake.session.preconnect.mockClear()
    webCtrl.setGameEntry('gree')
    expect(fake.session.preconnect).not.toHaveBeenCalled()

    // Switching gameEntry to steam after proxy is active warms Steam MITM origins
    webCtrl.setGameEntry('steam')
    expect(fake.session.preconnect).toHaveBeenCalledWith({
      url: 'https://steam.granbluefantasy.com',
      numSockets: 1,
    })
    for (const shard of ['', '1', '2', '3', '4', '5']) {
      expect(fake.session.preconnect).toHaveBeenCalledWith({
        url: `https://prd-game-a${shard}-granbluefantasy-steam.akamaized.net`,
        numSockets: 1,
      })
    }
  })

  it('does not scan Mobage CHIPS cookies twice across configureBaseline() followed by configure()', async () => {
    const ca = createTestCa('GBF Test CA')
    const controller = new GameSessionController('persist:chips-once')

    await controller.configureBaseline()
    expect(fake.session.cookies.get).toHaveBeenCalledTimes(1)

    await controller.configure(8124, 8125, async () => ({
      caCert: ca.cert,
      sha256: ca.sha256,
    }))
    expect(fake.session.cookies.get).toHaveBeenCalledTimes(1)
  })
})
