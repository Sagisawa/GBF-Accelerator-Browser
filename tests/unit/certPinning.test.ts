import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildCleanChromeUserAgent,
  buildMobileChromeUserAgent,
  isAllowedPopupUrl,
  isGBFAkamaiHost,
  isGBFGameApiHost,
  isGBFGamePageUrl,
  isGBFMitmDomain,
  isPassthroughHost,
  isTrustedAuthOrigin,
  sanitizeMobageAuthSetCookieHeaders,
  shouldOpenPopupUrlInCompanion,
  shouldResetMobageChipsCookies,
} from '@main/gbfDomains'
import {
  loadAndVerifyLocalCa,
  normalizeFingerprint,
  verifyPinnedLocalCert,
} from '@main/certVerifier'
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

  it('identifies dynamic game API hosts and full GBF game page URLs', () => {
    expect(isGBFGameApiHost('game.granbluefantasy.jp')).toBe(true)
    expect(isGBFGameApiHost('gbf.game.mbga.jp')).toBe(true)
    expect(isGBFGameApiHost('prd-game-a1-granbluefantasy.akamaized.net')).toBe(false)

    expect(isGBFGamePageUrl('https://game.granbluefantasy.jp/#mypage')).toBe(true)
    expect(isGBFGamePageUrl('https://gbf.game.mbga.jp/#quest/assist')).toBe(true)
    expect(isGBFGamePageUrl('https://steam.granbluefantasy.com/#top')).toBe(true)
    expect(isGBFGamePageUrl('https://connect.mobage.jp/login')).toBe(false)
    expect(isGBFGamePageUrl('https://gbf.wiki/Main_Page')).toBe(false)
    expect(isGBFGamePageUrl('chrome-extension://abc/panel.html')).toBe(false)
    expect(isGBFGamePageUrl('')).toBe(false)
    expect(isGBFGamePageUrl('not-a-url')).toBe(false)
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

  it('routes explicit background-tab links for GBF/external pages to companion while sparing OAuth popups', () => {
    expect(
      shouldOpenPopupUrlInCompanion('https://game.granbluefantasy.jp/#party/index/0/npc/0', 'background-tab'),
    ).toBe(true)
    expect(
      shouldOpenPopupUrlInCompanion('https://gbf.game.mbga.jp/#quest/assist', 'background-tab'),
    ).toBe(true)
    expect(
      shouldOpenPopupUrlInCompanion('https://steam.granbluefantasy.com/#mypage', 'background-tab'),
    ).toBe(true)
    expect(
      shouldOpenPopupUrlInCompanion('https://gbf.wiki/Dark_Opus_Weapons', 'background-tab'),
    ).toBe(true)
    expect(
      shouldOpenPopupUrlInCompanion('http://localhost:8080/guide', 'background-tab'),
    ).toBe(true)

    // Non-background dispositions preserve window.opener for normal popups / target=_blank
    expect(
      shouldOpenPopupUrlInCompanion('https://game.granbluefantasy.jp/#mypage', 'foreground-tab'),
    ).toBe(false)
    expect(
      shouldOpenPopupUrlInCompanion('https://gbf.wiki/Main_Page', 'new-window'),
    ).toBe(false)
    expect(
      shouldOpenPopupUrlInCompanion('https://gbf.wiki/Main_Page', undefined),
    ).toBe(false)

    // Auth / portal origins and blank / non-web schemes never get redirected to companion
    expect(
      shouldOpenPopupUrlInCompanion('https://connect.mobage.jp/login', 'background-tab'),
    ).toBe(false)
    expect(
      shouldOpenPopupUrlInCompanion('https://sp.mbga.jp/_auth', 'background-tab'),
    ).toBe(false)
    expect(
      shouldOpenPopupUrlInCompanion('https://login.gree.net/auth', 'background-tab'),
    ).toBe(false)
    expect(
      shouldOpenPopupUrlInCompanion('https://accounts.dmm.com/service/login', 'background-tab'),
    ).toBe(false)
    expect(shouldOpenPopupUrlInCompanion('about:blank', 'background-tab')).toBe(false)
    expect(shouldOpenPopupUrlInCompanion('', 'background-tab')).toBe(false)
    expect(shouldOpenPopupUrlInCompanion('javascript:alert(1)', 'background-tab')).toBe(false)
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

  it('builds an idempotent mobile Chrome UA preserving the embedded Chromium version', () => {
    const rawElectron =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.109 Electron/45.5.0 Safari/537.36'
    const expected =
      'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.109 Mobile Safari/537.36'
    expect(buildMobileChromeUserAgent(rawElectron)).toBe(expected)
    expect(buildMobileChromeUserAgent(expected)).toBe(expected)
  })

  it('validates trusted auth origins for storage-access permissions and keeps GREE non-MITM', () => {
    expect(isTrustedAuthOrigin('https://game.granbluefantasy.jp')).toBe(true)
    expect(isTrustedAuthOrigin('https://connect.mobage.jp/connect/1.0/jssdk/session_iframe')).toBe(true)
    expect(isTrustedAuthOrigin('https://gbf.game.mbga.jp')).toBe(true)
    expect(isTrustedAuthOrigin('https://login.yahoo.co.jp')).toBe(true)
    expect(isTrustedAuthOrigin('https://link.gree.net/apiframe')).toBe(true)
    expect(isTrustedAuthOrigin('https://api.gree.net/v3/clients/1.public')).toBe(true)
    expect(isTrustedAuthOrigin('https://id.gree.net/login')).toBe(true)
    expect(isTrustedAuthOrigin('https://gree.jp')).toBe(true)

    expect(isGBFMitmDomain('link.gree.net')).toBe(false)
    expect(isGBFMitmDomain('api.gree.net')).toBe(false)
    expect(isGBFMitmDomain('gree.jp')).toBe(false)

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

  it('caches verified leaves per pinned CA, validates hostname/CA/expiry, and evicts via LRU', () => {
    const otherCa = new crypto.X509Certificate(
      buildSyntheticX509Pem({
        commonName: 'Other Local CA',
        issuerName: 'Other Local CA',
        issuerPrivateKey: rogueCaKeys.privateKey,
        subjectPublicKey: rogueCaKeys.publicKey,
        notBefore: validFrom,
        notAfter: validTo,
        isCa: true,
        serial: 99,
      }),
    )
    const leafPem = buildSyntheticX509Pem({
      commonName: 'game.granbluefantasy.jp',
      issuerName: 'GBF Local Accelerator CA',
      issuerPrivateKey: localCaKeys.privateKey,
      subjectPublicKey: leafKeys.publicKey,
      notBefore: validFrom,
      notAfter: validTo,
      sanDnsNames: ['game.granbluefantasy.jp'],
      serial: 50,
    })
    const parseSpy = vi.spyOn(Date, 'parse')
    try {
      // First call performs full X509 parsing & verification (2 Date.parse calls) and caches it.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(0)
      expect(parseSpy).toHaveBeenCalledTimes(2)

      // Repeat call for same (CA, host, cert) hits cache without re-parsing X509Certificate.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'GAME.GRANBLUEFANTASY.JP',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime() + 1000,
        ),
      ).toBe(0)
      expect(parseSpy).toHaveBeenCalledTimes(2)

      // Different hostname with same cert must miss cache and fail checkHost().
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'connect.mobage.jp',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(-2)
      expect(parseSpy).toHaveBeenCalledTimes(4)

      // Different pinned CA must miss cache and fail signature verification.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          otherCa,
          now.getTime(),
        ),
      ).toBe(-2)
      expect(parseSpy).toHaveBeenCalledTimes(6)

      // Expired timestamp invalidates cached hit immediately without re-parsing.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          validTo.getTime() + 1000,
        ),
      ).toBe(-2)
      expect(parseSpy).toHaveBeenCalledTimes(6)

      // Re-insert entry 0, then fill 64 distinct certs so entry 0 is evicted by LRU.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(0)
      expect(parseSpy).toHaveBeenCalledTimes(8)

      for (let i = 0; i < 64; i += 1) {
        const distinctLeaf = buildSyntheticX509Pem({
          commonName: 'game.granbluefantasy.jp',
          issuerName: 'GBF Local Accelerator CA',
          issuerPrivateKey: localCaKeys.privateKey,
          subjectPublicKey: leafKeys.publicKey,
          notBefore: validFrom,
          notAfter: validTo,
          sanDnsNames: ['game.granbluefantasy.jp'],
          serial: 100 + i,
        })
        expect(
          verifyPinnedLocalCert(
            {
              hostname: 'game.granbluefantasy.jp',
              certificateData: distinctLeaf,
              errorCode: -202,
              verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
            },
            pinnedCa,
            now.getTime(),
          ),
        ).toBe(0)
      }
      expect(parseSpy).toHaveBeenCalledTimes(8 + 64 * 2)

      // Original entry was evicted and must verify again.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(0)
      expect(parseSpy).toHaveBeenCalledTimes(8 + 64 * 2 + 2)
    } finally {
      parseSpy.mockRestore()
    }
  })

  it('uses Chromium certificateFingerprint for the verified-leaf cache key without hashing PEM on cache hits', () => {
    const leafPem = buildSyntheticX509Pem({
      commonName: 'game.granbluefantasy.jp',
      issuerName: 'GBF Local Accelerator CA',
      issuerPrivateKey: localCaKeys.privateKey,
      subjectPublicKey: leafKeys.publicKey,
      notBefore: validFrom,
      notAfter: validTo,
      sanDnsNames: ['game.granbluefantasy.jp'],
      serial: 777,
    })
    const fp = `sha256/${crypto.createHash('sha256').update('leaf-777').digest('base64')}`
    const hashSpy = vi.spyOn(crypto, 'createHash')
    const parseSpy = vi.spyOn(Date, 'parse')
    try {
      // First call parses & cryptographically verifies leaf, without calling crypto.createHash for cache key.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            certificateFingerprint: fp,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(0)
      expect(parseSpy).toHaveBeenCalledTimes(2)
      expect(hashSpy).not.toHaveBeenCalled()

      // Repeat hit with same fingerprint skips both X509 parsing and SHA-256 hashing.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'GAME.GRANBLUEFANTASY.JP',
            certificateData: leafPem,
            certificateFingerprint: fp,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime() + 1000,
        ),
      ).toBe(0)
      expect(parseSpy).toHaveBeenCalledTimes(2)
      expect(hashSpy).not.toHaveBeenCalled()

      // Malformed / non-SHA-256 fingerprint falls back to hashing certificateData instead of trusting it.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            certificateFingerprint: 'sha256/too-short',
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(0)
      expect(hashSpy).toHaveBeenCalledTimes(1)
      expect(parseSpy).toHaveBeenCalledTimes(4)

      // Different hostname with same fingerprint must still miss cache and fail checkHost().
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'connect.mobage.jp',
            certificateData: leafPem,
            certificateFingerprint: fp,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          now.getTime(),
        ),
      ).toBe(-2)
      expect(parseSpy).toHaveBeenCalledTimes(6)

      // Expired timestamp invalidates fingerprint-keyed cache entry immediately.
      expect(
        verifyPinnedLocalCert(
          {
            hostname: 'game.granbluefantasy.jp',
            certificateData: leafPem,
            certificateFingerprint: fp,
            errorCode: -202,
            verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
          },
          pinnedCa,
          validTo.getTime() + 1000,
        ),
      ).toBe(-2)
      expect(parseSpy).toHaveBeenCalledTimes(6)
    } finally {
      hashSpy.mockRestore()
      parseSpy.mockRestore()
    }
  })
})

describe('loadAndVerifyLocalCa (cross-plane SHA-256 pinning)', () => {
  const activeServers: http.Server[] = []

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!
      srv.closeAllConnections?.()
      await new Promise<void>((resolve) => srv.close(() => resolve()))
    }
  })

  async function startServer(
    handler: http.RequestListener,
  ): Promise<number> {
    const srv = http.createServer(handler)
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve))
    activeServers.push(srv)
    return (srv.address() as AddressInfo).port
  }

  function makeTestCaPem(commonName: string): string {
    const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    return buildSyntheticX509Pem({
      commonName,
      issuerName: commonName,
      issuerPrivateKey: keys.privateKey,
      subjectPublicKey: keys.publicKey,
      notBefore: new Date('2026-11-20T00:00:00Z'),
      notAfter: new Date('2027-11-20T00:00:00Z'),
      isCa: true,
      serial: 1,
    })
  }

  it('resolves when control plane sha256 matches data plane /ca.crt X509 fingerprint', async () => {
    const certPem = makeTestCaPem('GBF Test Local CA')
    const expectedFp = normalizeFingerprint(new crypto.X509Certificate(certPem).fingerprint256)

    const controlPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ sha256: expectedFp.toUpperCase() }))
    })
    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-pem-file' })
      res.end(certPem)
    })

    const bundle = await loadAndVerifyLocalCa(proxyPort, controlPort)
    expect(bundle.sha256).toBe(expectedFp)
    expect(normalizeFingerprint(bundle.caCert.fingerprint256)).toBe(expectedFp)
  })

  it('rejects when control plane sha256 does not match /ca.crt certificate', async () => {
    const pemA = makeTestCaPem('CA A')
    const pemB = makeTestCaPem('CA B')
    const fpA = normalizeFingerprint(new crypto.X509Certificate(pemA).fingerprint256)

    const controlPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ sha256: fpA }))
    })
    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-pem-file' })
      res.end(pemB)
    })

    await expect(loadAndVerifyLocalCa(proxyPort, controlPort)).rejects.toThrow(
      /fingerprint mismatch/,
    )
  })

  it('rejects when /api/cert/status omits sha256 or returns HTTP error', async () => {
    const certPem = makeTestCaPem('GBF Test Local CA')
    const controlPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({}))
    })
    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-pem-file' })
      res.end(certPem)
    })
    await expect(loadAndVerifyLocalCa(proxyPort, controlPort)).rejects.toThrow(/missing sha256/)

    const badControlPort = await startServer((_req, res) => {
      res.writeHead(503)
      res.end()
    })
    await expect(loadAndVerifyLocalCa(proxyPort, badControlPort)).rejects.toThrow(/HTTP 503/)
  })

  it('prefers control plane /ca.crt without calling /api/cert/status when PEM is served', async () => {
    const certPem = makeTestCaPem('GBF Fast Control CA')
    const expectedFp = normalizeFingerprint(new crypto.X509Certificate(certPem).fingerprint256)
    const seenPaths: string[] = []

    const controlPort = await startServer((req, res) => {
      seenPaths.push(req.url ?? '')
      if (req.url === '/ca.crt') {
        res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
        res.end(certPem)
        return
      }
      res.writeHead(500)
      res.end('should not call /api/cert/status')
    })
    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
      res.end(certPem)
    })

    const bundle = await loadAndVerifyLocalCa(proxyPort, controlPort)
    expect(bundle.sha256).toBe(expectedFp)
    expect(seenPaths).toEqual(['/ca.crt'])
  })

  it('rejects when control plane /ca.crt PEM does not match data plane /ca.crt', async () => {
    const pemA = makeTestCaPem('Control CA A')
    const pemB = makeTestCaPem('Data CA B')

    const controlPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
      res.end(pemA)
    })
    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
      res.end(pemB)
    })

    await expect(loadAndVerifyLocalCa(proxyPort, controlPort)).rejects.toThrow(
      /fingerprint mismatch/,
    )
  })

  it('rejects corrupt non-PEM payloads from control plane /ca.crt instead of bypassing', async () => {
    const certPem = makeTestCaPem('GBF Valid Data CA')
    const controlPort = await startServer((req, res) => {
      if (req.url === '/ca.crt') {
        res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
        res.end('corrupted-certificate-bytes')
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          sha256: normalizeFingerprint(new crypto.X509Certificate(certPem).fingerprint256),
        }),
      )
    })
    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
      res.end(certPem)
    })

    await expect(loadAndVerifyLocalCa(proxyPort, controlPort)).rejects.toThrow()
  })

  it('falls back to /api/cert/status when control plane /ca.crt returns 404 or SPA HTML', async () => {
    const certPem = makeTestCaPem('GBF Legacy Fallback CA')
    const expectedFp = normalizeFingerprint(new crypto.X509Certificate(certPem).fingerprint256)

    const proxyPort = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' })
      res.end(certPem)
    })

    const control404Port = await startServer((req, res) => {
      if (req.url === '/ca.crt') {
        res.writeHead(404)
        res.end('Not Found')
        return
      }
      if (req.url === '/api/cert/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, sha256: expectedFp.toUpperCase() }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    const controlHtmlPort = await startServer((req, res) => {
      if (req.url === '/ca.crt') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><html><body>SPA</body></html>')
        return
      }
      if (req.url === '/api/cert/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, sha256: expectedFp.toUpperCase() }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    const from404 = await loadAndVerifyLocalCa(proxyPort, control404Port)
    expect(from404.sha256).toBe(expectedFp)

    const fromHtml = await loadAndVerifyLocalCa(proxyPort, controlHtmlPort)
    expect(fromHtml.sha256).toBe(expectedFp)
  })
})
