import { isIP } from 'node:net'

const MAX_SAFE_REDIRECTS = 5

export const REMOTE_FETCH_TIMEOUT_MS = 30_000

function isBlockedIpv4Tuple(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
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

export async function fetchWithSafeRedirects(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  initialUrl: string,
  init: RequestInit,
  options: { allowHttp: boolean },
): Promise<Response> {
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

    const resp = await fetcher(currentUrl, currentInit)
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers?.get?.('location')
      if (!location) return resp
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

export function getElectronNetFetch(): ((url: string, init?: RequestInit) => Promise<Response>) | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      net?: { fetch?: (url: string, init?: RequestInit) => Promise<Response> }
    }
    return typeof electron?.net?.fetch === 'function' ? electron.net.fetch.bind(electron.net) : null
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
