import crypto from 'node:crypto'
import dns from 'node:dns'
import { isIP } from 'node:net'
import {
  createElectronManualRedirectFetch,
  createElectronSessionFetch,
  type ElectronNetRequestFactory,
} from '../electronFetch'

const MAX_SAFE_REDIRECTS = 5

export const REMOTE_FETCH_TIMEOUT_MS = 30_000

function isBlockedIpv4Tuple(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  // 224.0.0.0/4 multicast and 240.0.0.0/4 reserved.
  if (a >= 224) return true
  return false
}

function parseIpv4Parts(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const val = Number(part)
    if (val < 0 || val > 255) return null
    nums.push(val)
  }
  return [nums[0], nums[1], nums[2], nums[3]]
}

function expandIpv6ToWords(raw: string): number[] | null {
  const zoneIdx = raw.indexOf('%')
  const ip = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw
  const halves = ip.split('::')
  if (halves.length > 2) return null

  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const tokens = side.split(':')
    const words: number[] = []
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null
        const v4 = parseIpv4Parts(tok)
        if (!v4) return null
        words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null
        words.push(parseInt(tok, 16))
      }
    }
    return words
  }

  const left = parseSide(halves[0])
  if (!left) return null
  if (halves.length === 1) {
    return left.length === 8 ? left : null
  }
  const right = parseSide(halves[1])
  if (!right) return null
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

export function isBlockedRemoteHostname(rawHost: string): boolean {
  let host = String(rawHost || '').trim().toLowerCase()
  if (!host) return true
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1)
  }
  while (host.endsWith('.')) {
    host = host.slice(0, -1)
  }
  if (!host) return true

  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true
  }

  const ipVersion = isIP(host)
  if (ipVersion === 4) {
    const v4 = parseIpv4Parts(host)
    return v4 ? isBlockedIpv4Tuple(v4[0], v4[1]) : true
  }
  if (ipVersion === 6 || host.includes(':')) {
    const words = expandIpv6ToWords(host)
    if (!words) return true
    // IPv6 multicast ff00::/8.
    if ((words[0] & 0xff00) === 0xff00) return true
    // NAT64 64:ff9b::/96.
    if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
      return true
    }
    // IPv4-translated ::ffff:0:0/96 (including dotted forms).
    if (
      words[0] === 0 &&
      words[1] === 0 &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0xffff &&
      words[5] === 0
    ) {
      return true
    }
    const allZeroPrefix = words.slice(0, 7).every((w) => w === 0)
    if (allZeroPrefix && (words[7] === 0 || words[7] === 1)) {
      return true
    }
    // IPv4-mapped IPv6 (::ffff:a.b.c.d / ::ffff:7f00:1) and compatible (::a.b.c.d)
    const isV4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff
    const isV4Compatible = words.slice(0, 6).every((w) => w === 0)
    if (isV4Mapped || isV4Compatible) {
      const a = (words[6] >> 8) & 0xff
      const b = words[6] & 0xff
      return isBlockedIpv4Tuple(a, b)
    }
    // Unique local (fc00::/7) and link-local (fe80::/10)
    if ((words[0] & 0xfe00) === 0xfc00 || (words[0] & 0xffc0) === 0xfe80) {
      return true
    }
  }

  return false
}

export async function readResponseBytesLimited(resp: Response, maxBytes: number): Promise<Buffer> {
  const lenHeader = Number(resp.headers?.get?.('content-length') ?? 0)
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new Error(`Response exceeds maximum size (${maxBytes} bytes)`)
  }
  const body = resp.body as ReadableStream<Uint8Array> | null | undefined
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.byteLength > 0) {
          total += value.byteLength
          if (total > maxBytes) {
            await reader.cancel().catch(() => {})
            throw new Error(`Response exceeds maximum size (${maxBytes} bytes)`)
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
        }
      }
    } finally {
      reader.releaseLock?.()
    }
    return Buffer.concat(chunks, total)
  }
  const buf = Buffer.from(await resp.arrayBuffer())
  if (buf.byteLength > maxBytes) {
    throw new Error(`Response exceeds maximum size (${maxBytes} bytes)`)
  }
  return buf
}

export interface SafeRedirectLookupAddress {
  address: string
  family?: number
}

export type SafeRedirectLookup = (
  hostname: string,
) => Promise<ReadonlyArray<SafeRedirectLookupAddress>>

export type SafeRedirectProxyResolver = (url: string) => Promise<string>

export interface SafeRedirectOptions {
  allowHttp: boolean
  /**
   * Injectible DNS resolver. Production uses `dns.promises.lookup(..., { all: true })`;
   * tests pass a stub so synthetic hostnames never trigger live lookups.
   */
  lookup?: SafeRedirectLookup
  /**
   * Optional session proxy resolver (`session.resolveProxy`). When a hop resolves through an
   * explicit proxy (not `DIRECT`), the proxy performs DNS remotely so the local OS `dns.lookup`
   * pre-screen is skipped while literal IP/localhost/origin/protocol guards remain enforced.
   */
  resolveProxy?: SafeRedirectProxyResolver
  /** When set, every hop (including redirects) must stay on this origin. */
  allowedOrigin?: string
  /** Optional per-hop URL predicate enforced before connecting or following redirects. */
  validateHopUrl?: (url: string) => boolean
}

/**
 * Returns true when a Chromium `session.resolveProxy()` rule routes the hop through an explicit
 * proxy (`PROXY`, `HTTPS`, `SOCKS*`, `QUIC`, etc.) rather than `DIRECT`.
 */
export function isProxiedResolution(rawProxyRule: string | null | undefined): boolean {
  if (typeof rawProxyRule !== 'string') return false
  const firstDirective = rawProxyRule
    .split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0)
  if (!firstDirective) return false
  const scheme = firstDirective.split(/\s+/)[0]?.toUpperCase()
  return Boolean(scheme && scheme !== 'DIRECT')
}

const defaultSafeRedirectLookup: SafeRedirectLookup = async (hostname) =>
  dns.promises.lookup(hostname, { all: true })

/**
 * Rejects a hostname that either is itself a reserved address or resolves to one, before the
 * request is allowed to connect. This closes the DNS-rebinding window where a public name
 * resolves to loopback/private space only at connect time.
 */
async function assertSafeRemoteHostname(
  hostname: string,
  lookup: SafeRedirectLookup,
): Promise<void> {
  const bareHost = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!bareHost) throw new Error('Blocked redirect target')
  if (isIP(bareHost) !== 0) {
    if (isBlockedRemoteHostname(bareHost)) throw new Error('Blocked redirect target')
    return
  }
  let addresses: ReadonlyArray<SafeRedirectLookupAddress>
  try {
    addresses = await lookup(bareHost)
  } catch {
    throw new Error('Blocked redirect target')
  }
  if (!addresses || addresses.length === 0) {
    throw new Error('Blocked redirect target')
  }
  for (const entry of addresses) {
    if (!entry || typeof entry.address !== 'string' || isBlockedRemoteHostname(entry.address)) {
      throw new Error('Blocked redirect target')
    }
  }
}

export async function fetchWithSafeRedirects(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  initialUrl: string,
  init: RequestInit,
  options: SafeRedirectOptions,
): Promise<Response> {
  const lookup = options.lookup ?? defaultSafeRedirectLookup
  let currentUrl = initialUrl
  let currentInit: RequestInit = { ...init, redirect: 'manual' }

  for (let hop = 0; hop <= MAX_SAFE_REDIRECTS; hop += 1) {
    const parsed = new URL(currentUrl)
    const protocolOk = options.allowHttp
      ? parsed.protocol === 'https:' || parsed.protocol === 'http:'
      : parsed.protocol === 'https:'
    if (!protocolOk || isBlockedRemoteHostname(parsed.hostname)) {
      throw new Error('Blocked redirect target')
    }
    if (options.allowedOrigin && parsed.origin !== options.allowedOrigin) {
      throw new Error('Blocked redirect target')
    }
    if (options.validateHopUrl && !options.validateHopUrl(currentUrl)) {
      throw new Error('Blocked redirect target')
    }
    let proxied = false
    if (options.resolveProxy) {
      try {
        proxied = isProxiedResolution(await options.resolveProxy(currentUrl))
      } catch {
        proxied = false
      }
    }
    if (!proxied) {
      await assertSafeRemoteHostname(parsed.hostname, lookup)
    }

    const resp = await fetcher(currentUrl, currentInit)
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers?.get?.('location')
      if (!location) return resp
      // The hop body is never read; release the connection before following.
      await resp.body?.cancel?.().catch?.(() => {})
      if (hop >= MAX_SAFE_REDIRECTS) {
        throw new Error('Too many redirects')
      }
      const nextUrl = new URL(location, currentUrl)
      currentUrl = nextUrl.toString()
      const method = (currentInit.method || 'GET').toUpperCase()
      if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method === 'POST')) {
        currentInit = { ...currentInit, method: 'GET', body: undefined }
      }
      continue
    }
    return resp
  }
  throw new Error('Too many redirects')
}

const RELAY_PARTITION = 'gbf-userscript-relay'
const RELAY_ID_HEADER = 'x-gbf-us-relay-id'
const DROPPED_RELAY_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  RELAY_ID_HEADER,
])

function isDroppedRelayHeader(lowerName: string): boolean {
  return DROPPED_RELAY_HEADERS.has(lowerName) || lowerName.startsWith('proxy-')
}

function isDeferredRelayHeader(lowerName: string): boolean {
  return lowerName === 'origin' || lowerName === 'referer' || lowerName.startsWith('sec-')
}

export function splitUserscriptRelayHeaders(
  headersInit: HeadersInit | undefined,
): {
  directHeaders: Record<string, string>
  deferredHeaders: Record<string, string>
} {
  const directHeaders: Record<string, string> = {}
  const deferredHeaders: Record<string, string> = {}
  if (!headersInit) {
    return { directHeaders, deferredHeaders }
  }

  const entries: Array<[string, string]> = []
  if (typeof Headers !== 'undefined' && headersInit instanceof Headers) {
    headersInit.forEach((value, name) => entries.push([name, value]))
  } else if (Array.isArray(headersInit)) {
    for (const pair of headersInit) {
      if (Array.isArray(pair) && pair.length >= 2) {
        entries.push([String(pair[0]), String(pair[1])])
      }
    }
  } else if (typeof headersInit === 'object') {
    for (const [k, v] of Object.entries(headersInit as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number') {
        entries.push([k, String(v)])
      }
    }
  }

  for (const [rawKey, rawVal] of entries) {
    const key = rawKey.replace(/[\r\n]/g, '').trim()
    const val = rawVal.replace(/[\r\n]/g, '')
    const lower = key.toLowerCase()
    if (!key || isDroppedRelayHeader(lower)) continue
    if (isDeferredRelayHeader(lower)) {
      deferredHeaders[key] = val
    } else {
      directHeaders[key] = val
    }
  }

  return { directHeaders, deferredHeaders }
}

export function applyDeferredRelayHeaders(
  requestHeaders: Record<string, string | string[]>,
  pendingHeadersByReqId: ReadonlyMap<string, Record<string, string>>,
): Record<string, string | string[]> {
  const nextHeaders: Record<string, string | string[]> = { ...requestHeaders }
  let relayId: string | undefined

  for (const [key, val] of Object.entries(nextHeaders)) {
    if (key.toLowerCase() === RELAY_ID_HEADER) {
      relayId = Array.isArray(val) ? val[0] : val
      delete nextHeaders[key]
      break
    }
  }

  if (!relayId) return nextHeaders
  const deferred = pendingHeadersByReqId.get(relayId)
  if (!deferred) return nextHeaders

  for (const [deferredKey, deferredVal] of Object.entries(deferred)) {
    const lowerDeferred = deferredKey.toLowerCase()
    for (const existingKey of Object.keys(nextHeaders)) {
      if (existingKey.toLowerCase() === lowerDeferred) {
        delete nextHeaders[existingKey]
      }
    }
    nextHeaders[deferredKey] = deferredVal
  }
  return nextHeaders
}

interface ElectronRelaySessionLike {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  resolveProxy?: (url: string) => Promise<string>
  webRequest?: {
    onBeforeSendHeaders?: (
      listener: (
        details: { requestHeaders: Record<string, string | string[]> },
        callback: (response: { requestHeaders?: Record<string, string | string[]> }) => void,
      ) => void,
    ) => void
  }
}

const configuredRelaySessions = new WeakSet<object>()
const pendingRelayHeaders = new Map<string, Record<string, string>>()

interface RuntimeElectronTransportModules {
  session?: {
    fromPartition?: (partition: string, options?: { cache?: boolean }) => ElectronRelaySessionLike
    defaultSession?: ElectronRelaySessionLike
  }
  net?: {
    fetch?: (url: string, init?: RequestInit) => Promise<Response>
    request?: ElectronNetRequestFactory
  }
}

function getRuntimeElectron(): RuntimeElectronTransportModules | null {
  if (!process.versions?.electron) return null
  try {
    // Lazy-load so pure Node unit tests never trigger Electron's binary installer or runtime bindings.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('electron') as RuntimeElectronTransportModules) ?? null
  } catch {
    return null
  }
}

export function getElectronUserscriptRelayFetch():
  | ((url: string, init?: RequestInit) => Promise<Response>)
  | null {
  const electron = getRuntimeElectron()
  if (!electron) {
    return null
  }
  try {
    if (typeof electron.session?.fromPartition !== 'function') {
      return null
    }
    const ses = electron.session.fromPartition(RELAY_PARTITION, { cache: false })
    if (!ses || typeof ses.fetch !== 'function') {
      return null
    }
    if (
      !configuredRelaySessions.has(ses) &&
      typeof ses.webRequest?.onBeforeSendHeaders === 'function'
    ) {
      configuredRelaySessions.add(ses)
      ses.webRequest.onBeforeSendHeaders((details, callback) => {
        callback({
          requestHeaders: applyDeferredRelayHeaders(details.requestHeaders, pendingRelayHeaders),
        })
      })
    }

    const sesFetch = createElectronSessionFetch(ses)
    if (!sesFetch) {
      return null
    }
    return async (url: string, init?: RequestInit) => {
      const { directHeaders, deferredHeaders } = splitUserscriptRelayHeaders(init?.headers)
      if (Object.keys(deferredHeaders).length === 0) {
        return sesFetch(url, { ...init, headers: directHeaders })
      }
      const relayId = crypto.randomUUID()
      pendingRelayHeaders.set(relayId, deferredHeaders)
      directHeaders[RELAY_ID_HEADER] = relayId
      try {
        return await sesFetch(url, { ...init, headers: directHeaders })
      } finally {
        pendingRelayHeaders.delete(relayId)
      }
    }
  } catch {
    return null
  }
}

export function getElectronUserscriptRelayProxyResolver(): SafeRedirectProxyResolver | undefined {
  const electron = getRuntimeElectron()
  if (!electron) {
    return undefined
  }
  try {
    const ses = electron.session?.fromPartition?.(RELAY_PARTITION, { cache: false })
    return typeof ses?.resolveProxy === 'function' ? ses.resolveProxy.bind(ses) : undefined
  } catch {
    return undefined
  }
}

export function getElectronDefaultSessionProxyResolver(): SafeRedirectProxyResolver | undefined {
  const electron = getRuntimeElectron()
  if (!electron) {
    return undefined
  }
  try {
    const ses = electron.session?.defaultSession
    return typeof ses?.resolveProxy === 'function' ? ses.resolveProxy.bind(ses) : undefined
  } catch {
    return undefined
  }
}

export function getElectronNetFetch(): ((url: string, init?: RequestInit) => Promise<Response>) | null {
  const electron = getRuntimeElectron()
  if (!electron) {
    return null
  }
  try {
    if (typeof electron.net?.fetch !== 'function') {
      return null
    }
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: electron.net.fetch.bind(electron.net),
      netRequest:
        typeof electron.net.request === 'function'
          ? electron.net.request.bind(electron.net)
          : null,
    })
    return (url, init) => wrapped(url, init)
  } catch {
    return null
  }
}

export function sanitizeUserscriptSourceUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed || trimmed.length > 2048) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return null
    if (isBlockedRemoteHostname(parsed.hostname)) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export type RequireIntegrityAlgo = 'sha256' | 'sha384' | 'sha512' | 'md5'

export interface RequireIntegrityHash {
  algo: RequireIntegrityAlgo
  digest: string
}

export interface ParsedUserscriptRequireSpec {
  url: string
  hashes: RequireIntegrityHash[]
}

const REQUIRE_SRI_TOKEN_RE = /^(sha256|sha384|sha512|md5)[=-]([a-zA-Z0-9+/_=-]+)$/i

export function parseUserscriptRequireSpec(rawRequire: string): ParsedUserscriptRequireSpec | null {
  const trimmed = String(rawRequire || '').trim()
  if (!trimmed || trimmed.length > 2048) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  const hashes: RequireIntegrityHash[] = []
  if (parsed.hash && parsed.hash.length > 1) {
    const fragment = parsed.hash.slice(1)
    for (const part of fragment.split(/[,;]/)) {
      const token = part.trim()
      if (!token) continue
      const match = REQUIRE_SRI_TOKEN_RE.exec(token)
      if (match) {
        hashes.push({
          algo: match[1].toLowerCase() as RequireIntegrityAlgo,
          digest: match[2],
        })
      }
    }
  }

  parsed.hash = ''
  const cleanUrl = sanitizeUserscriptSourceUrl(parsed.toString())
  if (!cleanUrl) return null

  return { url: cleanUrl, hashes }
}

export function verifyRequireIntegrity(buf: Buffer, hashes: readonly RequireIntegrityHash[]): boolean {
  if (hashes.length === 0) return true
  for (const entry of hashes) {
    const expectedRaw = entry.digest.trim()
    if (!expectedRaw) return false
    const actualHex = crypto.createHash(entry.algo).update(buf).digest('hex').toLowerCase()
    if (expectedRaw.toLowerCase() === actualHex) continue

    const actualB64 = crypto
      .createHash(entry.algo)
      .update(buf)
      .digest('base64')
      .replace(/=+$/, '')
    const normalizedExpectedB64 = expectedRaw
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .replace(/=+$/, '')
    if (normalizedExpectedB64 === actualB64) continue

    return false
  }
  return true
}
