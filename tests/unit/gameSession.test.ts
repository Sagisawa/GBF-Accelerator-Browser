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
  const session = {
    getStoragePath: () => storagePath,
    webRequest: { onHeadersReceived: vi.fn() },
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
    setUserAgent: vi.fn(),
    getUserAgent: () => 'Mozilla/5.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36',
  }
  return {
    session,
    setStoragePath(next: string | undefined) {
      storagePath = next
    },
  }
})

vi.mock('electron', () => ({
  session: { fromPartition: () => fake.session },
}))

import { GAME_PARTITION, GameSessionController } from '@main/gameSession'

describe('GameSessionController', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-session-test-'))
    fake.setStoragePath(undefined)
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
})
