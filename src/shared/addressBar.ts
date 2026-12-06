import { DEFAULT_GAME_ENTRY, resolveGBFGameOrigin, type GameEntryId } from './types'

export type AddressBarSearchEngine = 'google' | 'bing' | 'none'

export const DEFAULT_ADDRESS_BAR_SEARCH_ENGINE: AddressBarSearchEngine = 'google'

export function sanitizeAddressBarSearchEngine(raw: unknown): AddressBarSearchEngine {
  if (raw === 'bing') return 'bing'
  if (raw === 'none') return 'none'
  return 'google'
}

export interface ResolveAddressBarInputOptions {
  currentUrl?: string
  gameEntry?: GameEntryId
  searchEngine?: AddressBarSearchEngine
}

export type ResolveAddressBarResult =
  | {
      ok: true
      url: string
      kind: 'url' | 'hash' | 'search'
    }
  | {
      ok: false
      reason: 'empty' | 'blocked-protocol' | 'invalid-url'
    }

const MAX_ADDRESS_BAR_INPUT_LEN = 2048
const BLOCKED_SCHEME_PREFIX_RE =
  /^(?:javascript|vbscript|data|file|blob|about|chrome|chrome-extension|devtools|edge|view-source|ftp|ftps|ws|wss|mailto|tel|filesystem):/i
const EXPLICIT_AUTHORITY_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function isValidIpv4Host(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false
    const num = Number(part)
    return num >= 0 && num <= 255
  })
}

function isValidDomainHost(host: string): boolean {
  if (!host || host.length > 253) return false
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false
  const labels = host.split('.')
  if (labels.length < 2) return false
  const tld = labels[labels.length - 1]
  if (!/^(?:[a-zA-Z]{2,}|xn--[a-zA-Z0-9-]{2,})$/.test(tld)) return false
  return labels.every((label) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label))
}

function splitAuthority(schemeless: string): string {
  const slashIdx = schemeless.search(/[/?#]/)
  return slashIdx === -1 ? schemeless : schemeless.slice(0, slashIdx)
}

function extractHostWithoutPort(authority: string): { host: string; hasPort: boolean; validPort: boolean } | null {
  if (!authority) return null
  if (authority.startsWith('[')) {
    const endBracket = authority.indexOf(']')
    if (endBracket <= 1) return null
    const host = authority.slice(0, endBracket + 1)
    const rest = authority.slice(endBracket + 1)
    if (!rest) return { host, hasPort: false, validPort: true }
    if (!rest.startsWith(':')) return null
    const portStr = rest.slice(1)
    if (!/^\d{1,5}$/.test(portStr)) return null
    const port = Number(portStr)
    return { host, hasPort: true, validPort: port >= 1 && port <= 65535 }
  }
  const colonIdx = authority.indexOf(':')
  if (colonIdx === -1) {
    return { host: authority, hasPort: false, validPort: true }
  }
  if (authority.indexOf(':', colonIdx + 1) !== -1) {
    return null
  }
  const host = authority.slice(0, colonIdx)
  const portStr = authority.slice(colonIdx + 1)
  if (!host || !/^\d{1,5}$/.test(portStr)) return null
  const port = Number(portStr)
  return { host, hasPort: true, validPort: port >= 1 && port <= 65535 }
}

export function resolveAddressBarInput(
  rawInput: string,
  options?: ResolveAddressBarInputOptions,
): ResolveAddressBarResult {
  if (typeof rawInput !== 'string') {
    return { ok: false, reason: 'empty' }
  }
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return { ok: false, reason: 'empty' }
  }
  if (trimmed.length > MAX_ADDRESS_BAR_INPUT_LEN || hasControlChar(trimmed)) {
    return { ok: false, reason: 'invalid-url' }
  }

  if (trimmed.startsWith('#')) {
    if (trimmed.length <= 1 || /\s/.test(trimmed)) {
      return { ok: false, reason: 'invalid-url' }
    }
    const origin = resolveGBFGameOrigin(
      options?.currentUrl ?? '',
      options?.gameEntry ?? DEFAULT_GAME_ENTRY,
    )
    return {
      ok: true,
      url: `${origin}/${trimmed}`,
      kind: 'hash',
    }
  }

  const lower = trimmed.toLowerCase()
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed)
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
        return { ok: false, reason: 'invalid-url' }
      }
      return { ok: true, url: parsed.toString(), kind: 'url' }
    } catch {
      return { ok: false, reason: 'invalid-url' }
    }
  }

  if (BLOCKED_SCHEME_PREFIX_RE.test(trimmed) || EXPLICIT_AUTHORITY_SCHEME_RE.test(trimmed)) {
    return { ok: false, reason: 'blocked-protocol' }
  }

  if (!/\s/.test(trimmed)) {
    const authority = splitAuthority(trimmed)
    const parsedAuthority = extractHostWithoutPort(authority)
    if (parsedAuthority && parsedAuthority.validPort) {
      const { host } = parsedAuthority
      const isLocalOrIp =
        host.toLowerCase() === 'localhost' ||
        isValidIpv4Host(host) ||
        (host.startsWith('[') && host.endsWith(']'))
      if (isLocalOrIp) {
        try {
          const parsed = new URL(`http://${trimmed}`)
          if (parsed.hostname) {
            return { ok: true, url: parsed.toString(), kind: 'url' }
          }
        } catch {
          return { ok: false, reason: 'invalid-url' }
        }
      }
      if (isValidDomainHost(host)) {
        try {
          const parsed = new URL(`https://${trimmed}`)
          if (parsed.hostname) {
            return { ok: true, url: parsed.toString(), kind: 'url' }
          }
        } catch {
          return { ok: false, reason: 'invalid-url' }
        }
      }
    }
  }

  const searchEngine = sanitizeAddressBarSearchEngine(options?.searchEngine)
  if (searchEngine === 'google') {
    return {
      ok: true,
      url: `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`,
      kind: 'search',
    }
  }
  if (searchEngine === 'bing') {
    return {
      ok: true,
      url: `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`,
      kind: 'search',
    }
  }
  return { ok: false, reason: 'invalid-url' }
}

export function formatCompactAddressDisplay(rawUrl: string): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    const isRootOnly = parsed.pathname === '/' && !parsed.search && !parsed.hash
    if (parsed.protocol === 'https:') {
      return isRootOnly
        ? parsed.host
        : `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`
    }
    if (parsed.protocol === 'http:') {
      return isRootOnly
        ? `http://${parsed.host}`
        : `http://${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`
    }
    return trimmed
  } catch {
    return trimmed
  }
}

export const TRUSTED_GBF_AUTH_DOMAIN_SUFFIXES = [
  'granbluefantasy.jp',
  'granbluefantasy.com',
  'mobage.jp',
  'mbga.jp',
  'gree.net',
  'gree.jp',
  'dmm.com',
  'dmm.co.jp',
  'yahoo.co.jp',
] as const

function matchesDomainOrSubdomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

export function isExternalBrowsingUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const host = parsed.hostname.trim().replace(/\.+$/, '').toLowerCase()
    if (!host) {
      return false
    }
    return !TRUSTED_GBF_AUTH_DOMAIN_SUFFIXES.some((domain) => matchesDomainOrSubdomain(host, domain))
  } catch {
    return false
  }
}
