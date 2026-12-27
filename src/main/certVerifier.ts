import crypto from 'node:crypto'
import { isGBFMitmDomain } from './gbfDomains'

export interface CertVerifyInput {
  hostname: string
  certificateData: string | Buffer
  /** Optional Chromium-provided DER fingerprint (`request.certificate.fingerprint`). */
  certificateFingerprint?: string
  errorCode: number
  verificationResult: string
}

export interface LocalCaBundle {
  caCert: crypto.X509Certificate
  sha256: string
}

const ERR_CERT_AUTHORITY_INVALID = -202
const MAX_VERIFIED_LEAF_CACHE_ENTRIES = 64
/** Exact format of Chromium's `net::HashValue(SHA256).ToString()` (`sha256/` + 44-char base64). */
const CHROMIUM_SHA256_FINGERPRINT_RE = /^sha256\/[A-Za-z0-9+/]{43}=$/

interface VerifiedLeafCacheEntry {
  validFromMs: number
  validToMs: number
}

const verifiedLeafCacheByCa = new WeakMap<
  crypto.X509Certificate,
  Map<string, VerifiedLeafCacheEntry>
>()

function computeCertificateCacheKey(
  hostname: string,
  certificateData: string | Buffer,
  certificateFingerprint?: string,
): string {
  const normalizedHost = hostname.trim().toLowerCase()
  const trimmedFp = typeof certificateFingerprint === 'string' ? certificateFingerprint.trim() : ''
  if (CHROMIUM_SHA256_FINGERPRINT_RE.test(trimmedFp)) {
    return `${normalizedHost}\0fp:${trimmedFp}`
  }
  const hash = crypto.createHash('sha256').update(certificateData).digest('hex')
  return `${normalizedHost}\0${hash}`
}

function lookupVerifiedLeafCache(
  pinnedCa: crypto.X509Certificate,
  cacheKey: string,
): VerifiedLeafCacheEntry | null {
  const caCache = verifiedLeafCacheByCa.get(pinnedCa)
  if (!caCache) return null
  const hit = caCache.get(cacheKey)
  if (!hit) return null
  // Refresh LRU recency on hit
  caCache.delete(cacheKey)
  caCache.set(cacheKey, hit)
  return hit
}

function storeVerifiedLeafCache(
  pinnedCa: crypto.X509Certificate,
  cacheKey: string,
  entry: VerifiedLeafCacheEntry,
): void {
  let caCache = verifiedLeafCacheByCa.get(pinnedCa)
  if (!caCache) {
    caCache = new Map()
    verifiedLeafCacheByCa.set(pinnedCa, caCache)
  }
  if (caCache.has(cacheKey)) {
    caCache.delete(cacheKey)
  } else if (caCache.size >= MAX_VERIFIED_LEAF_CACHE_ENTRIES) {
    const oldestKey = caCache.keys().next().value
    if (oldestKey !== undefined) {
      caCache.delete(oldestKey)
    }
  }
  caCache.set(cacheKey, entry)
}

function evictVerifiedLeafCacheEntry(
  pinnedCa: crypto.X509Certificate,
  cacheKey: string,
): void {
  verifiedLeafCacheByCa.get(pinnedCa)?.delete(cacheKey)
}

export function normalizeFingerprint(fp: string): string {
  return fp.replace(/[:\s]/g, '').toLowerCase()
}

/**
 * Electron `session.setCertificateVerifyProc` policy:
 *  - `-3`: Defer to Chromium native verification & Certificate Transparency.
 *  - `-2`: Explicitly reject certificate.
 *  - `0`: Allow pinned local Go CA leaf certificate (bypassing system trust only).
 */
export function verifyPinnedLocalCert(
  request: CertVerifyInput,
  pinnedCa: crypto.X509Certificate | null,
  nowMs: number = Date.now(),
): 0 | -2 | -3 {
  if (!isGBFMitmDomain(request.hostname)) {
    return -3
  }

  if (request.errorCode === 0) {
    return -3
  }

  const isAuthorityInvalid =
    request.errorCode === ERR_CERT_AUTHORITY_INVALID ||
    request.verificationResult === 'net::ERR_CERT_AUTHORITY_INVALID'

  if (!isAuthorityInvalid || !pinnedCa) {
    return -2
  }

  const cacheKey = computeCertificateCacheKey(
    request.hostname,
    request.certificateData,
    request.certificateFingerprint,
  )
  const cached = lookupVerifiedLeafCache(pinnedCa, cacheKey)
  if (cached) {
    if (nowMs >= cached.validFromMs && nowMs <= cached.validToMs) {
      return 0
    }
    evictVerifiedLeafCacheEntry(pinnedCa, cacheKey)
    return -2
  }

  try {
    const leaf = new crypto.X509Certificate(request.certificateData)
    const validFrom = Date.parse(leaf.validFrom)
    const validTo = Date.parse(leaf.validTo)
    if (!Number.isFinite(validFrom) || !Number.isFinite(validTo)) {
      return -2
    }
    if (nowMs < validFrom || nowMs > validTo) {
      return -2
    }
    if (leaf.checkHost(request.hostname) === undefined) {
      return -2
    }
    if (!leaf.verify(pinnedCa.publicKey)) {
      return -2
    }
    storeVerifiedLeafCache(pinnedCa, cacheKey, {
      validFromMs: validFrom,
      validToMs: validTo,
    })
    return 0
  } catch {
    return -2
  }
}

const FAST_CA_FETCH_TIMEOUT_MS = 3000
const LEGACY_CERT_STATUS_TIMEOUT_MS = 8000

async function extractSha256FromStatusJson(resp: Response): Promise<string> {
  const statusJson = (await resp.json()) as { sha256?: string }
  const expectedSha256 = normalizeFingerprint(statusJson.sha256 ?? '')
  if (!expectedSha256) {
    throw new Error('Control plane /api/cert/status missing sha256 fingerprint')
  }
  return expectedSha256
}

async function fetchControlExpectedCaSha256(controlPort: number): Promise<string> {
  const controlCaUrl = `http://127.0.0.1:${controlPort}/ca.crt`
  const controlResp = await fetch(controlCaUrl, {
    signal: AbortSignal.timeout(FAST_CA_FETCH_TIMEOUT_MS),
  })

  if (controlResp.ok) {
    const contentType = (controlResp.headers.get('content-type') ?? '').toLowerCase()
    if (contentType.includes('application/json')) {
      return extractSha256FromStatusJson(controlResp)
    }
    if (!contentType.includes('text/html')) {
      const controlPem = await controlResp.text()
      const controlCert = new crypto.X509Certificate(controlPem)
      return normalizeFingerprint(controlCert.fingerprint256)
    }
    // Older Go control plane builds without /ca.crt fall through to SPA index.html;
    // drain the body before falling back to /api/cert/status.
    await controlResp.body?.cancel().catch(() => {})
  } else if (controlResp.status !== 404 && controlResp.status !== 405) {
    await controlResp.body?.cancel().catch(() => {})
    throw new Error(`Control plane /ca.crt returned HTTP ${controlResp.status}`)
  } else {
    await controlResp.body?.cancel().catch(() => {})
  }

  // Fallback for legacy control planes that only expose /api/cert/status.
  const statusUrl = `http://127.0.0.1:${controlPort}/api/cert/status`
  const statusResp = await fetch(statusUrl, {
    signal: AbortSignal.timeout(LEGACY_CERT_STATUS_TIMEOUT_MS),
  })
  if (!statusResp.ok) {
    await statusResp.body?.cancel().catch(() => {})
    throw new Error(`Control plane /api/cert/status returned HTTP ${statusResp.status}`)
  }
  return extractSha256FromStatusJson(statusResp)
}

async function fetchDataPlaneCa(proxyPort: number): Promise<LocalCaBundle> {
  const caUrl = `http://127.0.0.1:${proxyPort}/ca.crt`
  const caResp = await fetch(caUrl, {
    signal: AbortSignal.timeout(FAST_CA_FETCH_TIMEOUT_MS),
  })
  if (!caResp.ok) {
    await caResp.body?.cancel().catch(() => {})
    throw new Error(`Data plane /ca.crt returned HTTP ${caResp.status}`)
  }
  const caPem = await caResp.text()
  const caCert = new crypto.X509Certificate(caPem)
  return { caCert, sha256: normalizeFingerprint(caCert.fingerprint256) }
}

/**
 * Loads the local MITM Root CA from the data plane and cross-checks its SHA-256
 * fingerprint against the control plane.
 *
 * Uses the control plane's pure in-memory `/ca.crt` endpoint first (available
 * since GBF-Accelerator v2.6.0) to avoid triggering OS trust-store subprocesses
 * inside `/api/cert/status` on the critical startup path, falling back to
 * `/api/cert/status` only if the control plane does not serve `/ca.crt`.
 */
export async function loadAndVerifyLocalCa(
  proxyPort: number,
  controlPort: number,
): Promise<LocalCaBundle> {
  const [expectedSha256, dataBundle] = await Promise.all([
    fetchControlExpectedCaSha256(controlPort),
    fetchDataPlaneCa(proxyPort),
  ])

  if (dataBundle.sha256 !== expectedSha256) {
    throw new Error(
      `Local CA fingerprint mismatch between control (${expectedSha256}) and data plane (${dataBundle.sha256})`,
    )
  }

  return dataBundle
}
