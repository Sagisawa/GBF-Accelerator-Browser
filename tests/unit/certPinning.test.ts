import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildCleanChromeUserAgent,
  isAllowedPopupUrl,
  isGBFAkamaiHost,
  isGBFGameApiHost,
  isGBFMitmDomain,
  isPassthroughHost,
  isTrustedAuthOrigin,
  sanitizeMobageAuthSetCookieHeaders,
  shouldResetMobageChipsCookies,
} from '@main/gbfDomains'
import { normalizeFingerprint, verifyPinnedLocalCert } from '@main/certVerifier'
import { buildSyntheticX509Pem } from './helpers/x509TestHelper'

describe('gbfDomains (aligned with Go proxy.go)', () => {
  it('classifies MITM domains including Mobage login and exact Akamai shards', () => {
    expect(isGBFMitmDomain('game.granbluefantasy.jp')).toBe(true)
    expect(isGBFMitmDomain('gbf.game.mbga.jp')).toBe(true)
    expect(isGBFMitmDomain('connect.mobage.jp')).toBe(true)
    expect(isGBFMitmDomain('sp.mbga.jp')).toBe(true)
    expect(isGBFMitmDomain('prd-game-a1-granbluefantasy.akamaized.net')).toBe(true)
    expect(isGBFMitmDomain('prd-game-a3-granbluefantasy-steam.akamaized.net')).toBe(true)
  })

  it('excludes passthrough WebSocket hosts and third-party Akamai/external hosts', () => {
    expect(isPassthroughHost('ws.game.granbluefantasy.jp')).toBe(true)
    expect(isGBFMitmDomain('ws.game.granbluefantasy.jp')).toBe(false)

    expect(isGBFAkamaiHost('download.microsoft.akamaized.net')).toBe(false)
    expect(isGBFMitmDomain('download.microsoft.akamaized.net')).toBe(false)
    expect(isGBFMitmDomain('accounts.google.com')).toBe(false)
  })

  it('identifies dynamic game API hosts', () => {
    expect(isGBFGameApiHost('game.granbluefantasy.jp')).toBe(true)
    expect(isGBFGameApiHost('gbf.game.mbga.jp')).toBe(true)
    expect(isGBFGameApiHost('prd-game-a1-granbluefantasy.akamaized.net')).toBe(false)
  })

  it('allows OAuth popup URLs while denying unsafe schemes', () => {
    expect(isAllowedPopupUrl('https://connect.mobage.jp/login')).toBe(true)
    expect(isAllowedPopupUrl('http://localhost:8080/auth')).toBe(true)
    expect(isAllowedPopupUrl('about:blank')).toBe(true)
    expect(isAllowedPopupUrl('')).toBe(true)

    expect(isAllowedPopupUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedPopupUrl('file:///C:/Windows/win.ini')).toBe(false)
    expect(isAllowedPopupUrl('data:text/html,<h1>x</h1>')).toBe(false)
  })

  it('strips Electron and app tokens from User-Agent while keeping standard Chrome version', () => {
    const rawLegacy =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) gbf-dedicated-browser/0.1.0 Chrome/132.0.6834.210 Electron/34.5.8 Safari/537.36'
    expect(buildCleanChromeUserAgent(rawLegacy)).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.210 Safari/537.36',
    )

    const rawCurrent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) gbf-accelerator-browser/0.1.0 Chrome/132.0.6834.210 Electron/34.5.8 Safari/537.36'
    expect(buildCleanChromeUserAgent(rawCurrent)).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.210 Safari/537.36',
    )

    const rawPackaged =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) GBFAcceleratorBrowser/0.1.0 Chrome/132.0.6834.210 Electron/34.5.8 Safari/537.36'
    expect(buildCleanChromeUserAgent(rawPackaged)).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.210 Safari/537.36',
    )
  })

  it('validates trusted auth origins for storage-access permissions', () => {
    expect(isTrustedAuthOrigin('https://game.granbluefantasy.jp')).toBe(true)
    expect(isTrustedAuthOrigin('https://connect.mobage.jp/connect/1.0/jssdk/session_iframe')).toBe(true)
    expect(isTrustedAuthOrigin('https://gbf.game.mbga.jp')).toBe(true)
    expect(isTrustedAuthOrigin('https://login.yahoo.co.jp')).toBe(true)

    expect(isTrustedAuthOrigin('https://evil.example.com')).toBe(false)
    expect(isTrustedAuthOrigin('javascript:alert(1)')).toBe(false)
  })

  it('detects stale USE_CHIPS Mobage cookies for reset', () => {
    expect(shouldResetMobageChipsCookies([{ name: 'CSID_P' }, { name: 'USE_CHIPS' }])).toBe(true)
    expect(shouldResetMobageChipsCookies([{ name: 'CSID_P' }, { name: 'CSSID' }])).toBe(false)
  })

  it('strips USE_CHIPS and Partitioned attributes from Mobage Set-Cookie headers', () => {
    const input: Record<string, string[]> = {
      Location: ['https://connect.mobage.jp/connect/1.0/services/authorize?is_redirected_once=1'],
      'Content-Type': ['text/html; charset=UTF-8'],
      'Set-Cookie': [
        'CTID_P=abc; domain=mobage.jp; path=/; SameSite=None; Partitioned; secure',
        'USE_CHIPS=1; path=/; expires=Sun, 07 Feb 2106 06:28:15 GMT; SameSite=None; Partitioned; secure',
        'CSID_P=xyz; domain=.mobage.jp; path=/; SameSite=None; secure; HttpOnly; partitioned',
      ],
    }

    const result = sanitizeMobageAuthSetCookieHeaders(input)
    expect(result.changed).toBe(true)
    expect(result.responseHeaders['Location']).toEqual(input['Location'])
    expect(result.responseHeaders['Content-Type']).toEqual(input['Content-Type'])
    expect(result.responseHeaders['Set-Cookie']).toEqual([
      'CTID_P=abc; domain=mobage.jp; path=/; SameSite=None; secure',
      'CSID_P=xyz; domain=.mobage.jp; path=/; SameSite=None; secure; HttpOnly',
    ])
  })

  it('leaves headers untouched when no USE_CHIPS or Partitioned attributes exist', () => {
    const input: Record<string, string[]> = {
      'Set-Cookie': ['CSID_P=xyz; domain=.mobage.jp; path=/; SameSite=None; secure; HttpOnly'],
    }
    const result = sanitizeMobageAuthSetCookieHeaders(input)
    expect(result.changed).toBe(false)
    expect(result.responseHeaders).toBe(input)
  })

  it('omits Set-Cookie header cleanly when USE_CHIPS was the only cookie', () => {
    const input: Record<string, string[]> = {
      'Cache-Control': ['no-cache'],
      'set-cookie': ['USE_CHIPS=1; path=/; SameSite=None; Partitioned; secure'],
    }
    const result = sanitizeMobageAuthSetCookieHeaders(input)
    expect(result.changed).toBe(true)
    expect(result.responseHeaders).toEqual({ 'Cache-Control': ['no-cache'] })
  })
})

describe('certVerifier cryptographic CA pinning', () => {
  const localCaKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const rogueCaKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const leafKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })

  const now = new Date('2026-11-25T00:00:00Z')
  const validFrom = new Date('2026-11-20T00:00:00Z')
  const validTo = new Date('2027-11-20T00:00:00Z')

  const localCaPem = buildSyntheticX509Pem({
    commonName: 'GBF Local Accelerator CA',
    issuerName: 'GBF Local Accelerator CA',
    issuerPrivateKey: localCaKeys.privateKey,
    subjectPublicKey: localCaKeys.publicKey,
    notBefore: validFrom,
    notAfter: validTo,
    isCa: true,
    serial: 1,
  })
  const pinnedCa = new crypto.X509Certificate(localCaPem)

  const signLeaf = (
    host: string,
    signer: crypto.KeyObject,
    from = validFrom,
    to = validTo,
  ): string =>
    buildSyntheticX509Pem({
      commonName: host,
      issuerName: 'GBF Local Accelerator CA',
      issuerPrivateKey: signer,
      subjectPublicKey: leafKeys.publicKey,
      notBefore: from,
      notAfter: to,
      sanDnsNames: [host],
      serial: 2,
    })

  it('normalizes fingerprints consistently', () => {
    expect(normalizeFingerprint('AA:BB:CC 11')).toBe('aabbcc11')
  })

  it('allows valid leaf certificates signed by the pinned local CA on MITM domains', () => {
    for (const host of [
      'game.granbluefantasy.jp',
      'connect.mobage.jp',
      'sp.mbga.jp',
      'prd-game-a1-granbluefantasy.akamaized.net',
    ]) {
      const code = verifyPinnedLocalCert(
        {
          hostname: host,
          certificateData: signLeaf(host, localCaKeys.privateKey),
          errorCode: -202,
          verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        },
        pinnedCa,
        now.getTime(),
      )
      expect(code).toBe(0)
    }
  })

  it('defers (-3) for non-MITM domains, passthrough WS, and already-trusted system certs', () => {
    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'accounts.google.com',
          certificateData: signLeaf('accounts.google.com', rogueCaKeys.privateKey),
          errorCode: -202,
          verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-3)

    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'ws.game.granbluefantasy.jp',
          certificateData: signLeaf('ws.game.granbluefantasy.jp', rogueCaKeys.privateKey),
          errorCode: -202,
          verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-3)

    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'game.granbluefantasy.jp',
          certificateData: signLeaf('game.granbluefantasy.jp', localCaKeys.privateKey),
          errorCode: 0,
          verificationResult: 'OK',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-3)
  })

  it('rejects (-2) rogue-signed, expired, wrong-hostname, or non-authority errors on MITM domains', () => {
    // Signed by rogue key
    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'game.granbluefantasy.jp',
          certificateData: signLeaf('game.granbluefantasy.jp', rogueCaKeys.privateKey),
          errorCode: -202,
          verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-2)

    // Expired cert signed by local CA
    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'game.granbluefantasy.jp',
          certificateData: signLeaf(
            'game.granbluefantasy.jp',
            localCaKeys.privateKey,
            new Date('2025-01-01T00:00:00Z'),
            new Date('2025-12-31T00:00:00Z'),
          ),
          errorCode: -202,
          verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-2)

    // Hostname mismatch signed by local CA
    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'game.granbluefantasy.jp',
          certificateData: signLeaf('evil.example.com', localCaKeys.privateKey),
          errorCode: -202,
          verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-2)

    // Non-authority error (e.g. ERR_CERT_DATE_INVALID = -201)
    expect(
      verifyPinnedLocalCert(
        {
          hostname: 'game.granbluefantasy.jp',
          certificateData: signLeaf('game.granbluefantasy.jp', localCaKeys.privateKey),
          errorCode: -201,
          verificationResult: 'net::ERR_CERT_DATE_INVALID',
        },
        pinnedCa,
        now.getTime(),
      ),
    ).toBe(-2)
  })
})
