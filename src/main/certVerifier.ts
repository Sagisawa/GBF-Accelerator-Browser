import crypto from 'node:crypto'
import { isGBFMitmDomain } from './gbfDomains'

export interface CertVerifyInput {
  hostname: string
  certificateData: string | Buffer
  errorCode: number
  verificationResult: string
}

export interface LocalCaBundle {
  caCert: crypto.X509Certificate
  sha256: string
}

const ERR_CERT_AUTHORITY_INVALID = -202
const MAX_VERIFIED_LEAF_CACHE_ENTRIES = 64

interface VerifiedLeafCacheEntry {
  validFromMs: number
  validToMs: number
}

const verifiedLeafCacheByCa = new WeakMap<
  crypto.X509Certificate,
  Map<string, VerifiedLeafCacheEntry>
>()

function computeCertificateCacheKey(hostname: string, certificateData: string | Buffer): string {
  const hash = crypto.createHash('sha256').update(certificateData).digest('hex')
  return `${hostname.trim().toLowerCase()}\0${hash}`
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

  const cacheKey = computeCertificateCacheKey(request.hostname, request.certificateData)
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

export async function loadAndVerifyLocalCa(
  proxyPort: number,
  controlPort: number,
): Promise<LocalCaBundle> {
  const statusUrl = `http://127.0.0.1:${controlPort}/api/cert/status`
  const caUrl = `http://127.0.0.1:${proxyPort}/ca.crt`

  const [statusResp, caResp] = await Promise.all([
    fetch(statusUrl, { signal: AbortSignal.timeout(3000) }),
    fetch(caUrl, { signal: AbortSignal.timeout(3000) }),
  ])

  if (!statusResp.ok) {
    throw new Error(`Control plane /api/cert/status returned HTTP ${statusResp.status}`)
  }
  if (!caResp.ok) {
    throw new Error(`Data plane /ca.crt returned HTTP ${caResp.status}`)
  }

  const statusJson = (await statusResp.json()) as { sha256?: string }
  const expectedSha256 = normalizeFingerprint(statusJson.sha256 ?? '')
  if (!expectedSha256) {
    throw new Error('Control plane /api/cert/status missing sha256 fingerprint')
  }

  const caPem = await caResp.text()
  const caCert = new crypto.X509Certificate(caPem)
  const actualSha256 = normalizeFingerprint(caCert.fingerprint256)

  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `Local CA fingerprint mismatch between control (${expectedSha256}) and data plane (${actualSha256})`,
    )
  }

  return { caCert, sha256: actualSha256 }
}
