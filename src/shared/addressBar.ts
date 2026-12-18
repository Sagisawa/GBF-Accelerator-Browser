import {
  DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  DEFAULT_GAME_ENTRY,
  MAX_ADDRESS_BAR_QUICK_SITES,
  resolveGBFGameOrigin,
  type AddressBarSearchEngine,
  type GameEntryId,
  type QuickSiteItem,
} from './types'

export type { AddressBarSearchEngine, QuickSiteItem }
export { DEFAULT_ADDRESS_BAR_SEARCH_ENGINE, MAX_ADDRESS_BAR_QUICK_SITES }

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
      const isBracketedHost = host.startsWith('[') && host.endsWith(']')
      const isLocalOrIpv4 = host.toLowerCase() === 'localhost' || isValidIpv4Host(host)
      if (isLocalOrIpv4 || isBracketedHost) {
        try {
          const parsed = new URL(`http://${trimmed}`)
          if (parsed.hostname) {
            return { ok: true, url: parsed.toString(), kind: 'url' }
          }
        } catch {
          // Non-IPv6 bracketed text (e.g. "[gbf]" or "[天星器]") should fall through to search.
          if (!isBracketedHost) {
            return { ok: false, reason: 'invalid-url' }
          }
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

/**
 * Upper bound for a page title copied into a native window title.
 *
 * Windows truncates taskbar/Alt+Tab labels long before this, but the tooltip and the macOS
 * window menu show the full string, so an unbounded `<title>` from a hostile or runaway page
 * would still be pinned in memory and pushed over IPC on every update.
 */
export const MAX_EXTERNAL_WINDOW_TITLE_LEN = 120

/**
 * Collapses whitespace/control characters into single spaces and truncates.
 *
 * Shared by quick-site labels and page titles: both are free-form strings scraped from a
 * document and both end up in places (native menus, window titles) where a raw newline or a
 * 4 KB title is at best ugly and at worst breaks the OS surface.
 */
function collapseTitleWhitespace(rawTitle: string | undefined, maxLen: number): string {
  if (typeof rawTitle !== 'string' || maxLen <= 0) return ''
  let out = ''
  let codePointCount = 0
  let prevSpace = false
  for (const ch of rawTitle) {
    const code = ch.codePointAt(0)!
    const isWhitespaceOrControl = code < 0x20 || code === 0x7f || /\s/.test(ch)
    if (isWhitespaceOrControl) {
      if (out.length > 0 && !prevSpace) {
        if (codePointCount >= maxLen) break
        out += ' '
        codePointCount += 1
        prevSpace = true
      }
      continue
    }
    if (codePointCount >= maxLen) break
    out += ch
    codePointCount += 1
    prevSpace = false
  }
  return out.trim()
}

/**
 * Sanitizes a real document `<title>` for display in a window title / titlebar.
 *
 * Returns an empty string when nothing usable is left, which callers treat as "fall back to
 * the host label" rather than rendering a blank title.
 */
export function sanitizeExternalPageTitle(
  rawTitle: string | undefined,
  maxLen: number = MAX_EXTERNAL_WINDOW_TITLE_LEN,
): string {
  return collapseTitleWhitespace(rawTitle, Math.max(0, maxLen))
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURI(value)
  } catch {
    return value
  }
}

/**
 * Sanitizes a title recovered from a committed navigation history entry (e.g. BFCache back/forward
 * restore where Chromium commits `did-navigate` without always re-firing `page-title-updated`).
 *
 * Rejects URL-shaped placeholders that Chromium synthesizes for documents without an explicit
 * `<title>`, so those continue falling back to the compact host label.
 */
export function sanitizeRestoredExternalPageTitle(
  rawTitle: string | undefined,
  rawUrl: string,
  maxLen: number = MAX_EXTERNAL_WINDOW_TITLE_LEN,
): string {
  const cleaned = sanitizeExternalPageTitle(rawTitle, maxLen)
  if (!cleaned) return ''
  if (!isExternalBrowsingUrl(rawUrl)) return ''

  const normalizedTitle = cleaned.toLowerCase()
  const compact = formatCompactAddressDisplay(rawUrl)
  const candidates = new Set<string>()
  const addVariant = (value: string): void => {
    if (!value) return
    const trimmed = value.trim()
    if (!trimmed) return
    for (const form of [
      trimmed,
      trimmed.replace(/\/+$/, ''),
      safeDecodeUri(trimmed),
      safeDecodeUri(trimmed).replace(/\/+$/, ''),
    ]) {
      const normalized = sanitizeExternalPageTitle(form, maxLen).toLowerCase()
      if (normalized) candidates.add(normalized)
    }
  }

  addVariant(rawUrl)
  addVariant(compact)
  try {
    const parsed = new URL(rawUrl)
    addVariant(parsed.host)
    addVariant(parsed.hostname)
    addVariant(parsed.hostname.replace(/^www\./i, ''))
    const withoutWwwCompact = compact.replace(/^www\./i, '')
    addVariant(withoutWwwCompact)
  } catch {
    // Ignore malformed URLs (already rejected by isExternalBrowsingUrl above)
  }

  return candidates.has(normalizedTitle) ? '' : cleaned
}

/**
 * Compact host label for an external page (`https://www.gbf.wiki/x` → `gbf.wiki`).
 *
 * Used as the placeholder while the document has no title yet (loading, `explicitSet === false`
 * or an empty `<title>`), which is what Chrome does as well.
 */
export function extractExternalHostLabel(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl) return ''
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    const host = parsed.hostname.replace(/^www\./i, '').trim()
    return host ? host.slice(0, MAX_EXTERNAL_WINDOW_TITLE_LEN) : ''
  } catch {
    return ''
  }
}

/**
 * Display title for a companion / main window currently sitting on `currentUrl`.
 *
 * Non-external URLs (GBF, Mobage, GREE, DMM, Yahoo) always keep the caller's branded fallback,
 * so switching back from a wiki restores the account-labelled title instead of leaking the last
 * page title.
 */
export function resolveExternalPageDisplayTitle(options: {
  currentUrl: string
  pageTitle?: string
  fallbackTitle: string
}): string {
  if (!isExternalBrowsingUrl(options.currentUrl)) return options.fallbackTitle
  return (
    sanitizeExternalPageTitle(options.pageTitle) ||
    extractExternalHostLabel(options.currentUrl) ||
    options.fallbackTitle
  )
}

export const MAX_QUICK_SITE_TITLE_LEN = 64
export const MAX_QUICK_SITE_URL_LEN = 2048
export const MAX_QUICK_SITE_ID_LEN = 64

export const GBF_QUICK_SITE_PRESETS: ReadonlyArray<{ title: string; url: string }> = [
  { title: 'GBF Wiki', url: 'https://gbf.wiki/' },
  { title: 'Huiji Wiki', url: 'https://gbf.huijiwiki.com/' },
  { title: 'GameWith GBF', url: 'https://xn--bck3aza1a2if6kra4ee0hf.gamewith.jp/' },
  { title: 'Kamigame GBF', url: 'https://kamigame.jp/%E3%82%B0%E3%83%A9%E3%83%96%E3%83%AB/' },
  { title: 'NGA GBF', url: 'https://bbs.nga.cn/thread.php?fid=560' },
]

function sanitizeQuickSiteTitleText(rawTitle: string | undefined): string {
  return collapseTitleWhitespace(rawTitle, MAX_QUICK_SITE_TITLE_LEN)
}

export function normalizeQuickSiteUrl(rawUrl: string): string | null {
  const result = resolveAddressBarInput(rawUrl, { searchEngine: 'none' })
  if (!result.ok || result.kind !== 'url') {
    return null
  }
  if (result.url.length > MAX_QUICK_SITE_URL_LEN) {
    return null
  }
  return result.url
}

/**
 * Canonical cache key for a quick-site favicon.
 *
 * Favicons are shared per `origin` so `https://gbf.wiki/Foo` and `https://gbf.wiki/Bar`
 * resolve to a single cached image, while `http:` and `https:` stay distinct (they are
 * distinct security origins and may legitimately serve different icons).
 *
 * Returns `null` for anything that is not a plain `http(s)` URL, including the
 * schemeless `#mypage`-style entries that quick sites cannot contain anyway.
 */
export function resolveQuickSiteFaviconKey(rawUrl: string): string | null {
  const normalized = normalizeQuickSiteUrl(rawUrl)
  if (!normalized) return null
  try {
    const parsed = new URL(normalized)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : null
  } catch {
    return null
  }
}

/**
 * Returns the `www.` sibling origin for an `http(s)` origin (e.g. `https://bilibili.com` <->
 * `https://www.bilibili.com`), or `null` for IP literals / single-label hosts. Used as a
 * fallback lookup when a bare domain redirects to `www.` (or vice versa).
 */
export function resolveAlternateWwwOrigin(origin: string): string | null {
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    if (!host || host.includes(':') || /^\d+(?:\.\d+){3}$/.test(host)) return null
    const portSuffix = parsed.port ? `:${parsed.port}` : ''
    if (host.startsWith('www.')) {
      const bare = host.slice(4)
      if (!bare || !bare.includes('.')) return null
      return `${parsed.protocol}//${bare}${portSuffix}`
    }
    if (!host.includes('.')) return null
    return `${parsed.protocol}//www.${host}${portSuffix}`
  } catch {
    return null
  }
}

/**
 * Resolves a safe `data:image/...` favicon URL from an origin-keyed map, preferring an exact
 * origin match and falling back to its `www.` sibling origin.
 */
export function lookupQuickSiteFavicon(
  favicons: Readonly<Record<string, string>> | undefined,
  rawUrl: string,
): string {
  if (!favicons) return ''
  const key = resolveQuickSiteFaviconKey(rawUrl)
  if (!key) return ''
  const exact = favicons[key]
  if (typeof exact === 'string' && exact.startsWith('data:image/')) return exact
  const alt = resolveAlternateWwwOrigin(key)
  if (!alt) return ''
  const sibling = favicons[alt]
  return typeof sibling === 'string' && sibling.startsWith('data:image/') ? sibling : ''
}

export function buildDefaultQuickSiteTitle(url: string, rawTitle?: string): string {
  const cleanTitle = sanitizeQuickSiteTitleText(rawTitle)
  if (cleanTitle) {
    return cleanTitle
  }
  try {
    const parsed = new URL(url)
    const cleanHost = parsed.hostname.replace(/^www\./i, '').trim()
    if (cleanHost) {
      return cleanHost.slice(0, MAX_QUICK_SITE_TITLE_LEN)
    }
  } catch {
    // Fallback below
  }
  return 'Site'
}

function allocateUniqueQuickSiteId(usedIds: Set<string>, preferredId?: string): string {
  const trimmed =
    typeof preferredId === 'string'
      ? sanitizeQuickSiteTitleText(preferredId).slice(0, MAX_QUICK_SITE_ID_LEN)
      : ''
  if (trimmed && !usedIds.has(trimmed)) {
    usedIds.add(trimmed)
    return trimmed
  }
  let seq = 1
  while (usedIds.has(`site-${seq}`)) {
    seq += 1
  }
  const nextId = `site-${seq}`
  usedIds.add(nextId)
  return nextId
}

export function sanitizeAddressBarQuickSites(raw: unknown): QuickSiteItem[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const seenUrls = new Set<string>()
  const usedIds = new Set<string>()
  const result: QuickSiteItem[] = []
  for (const item of raw) {
    if (result.length >= MAX_ADDRESS_BAR_QUICK_SITES) break
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const rawUrl = typeof obj.url === 'string' ? obj.url : ''
    const url = normalizeQuickSiteUrl(rawUrl)
    if (!url || seenUrls.has(url)) continue
    seenUrls.add(url)
    const id = allocateUniqueQuickSiteId(
      usedIds,
      typeof obj.id === 'string' ? obj.id : undefined,
    )
    const title = buildDefaultQuickSiteTitle(
      url,
      typeof obj.title === 'string' ? obj.title : undefined,
    )
    result.push({ id, title, url })
  }
  return result
}

export function findQuickSiteByUrl(
  sites: ReadonlyArray<QuickSiteItem>,
  rawUrl: string,
): QuickSiteItem | null {
  const normalized = normalizeQuickSiteUrl(rawUrl)
  if (!normalized) return null
  for (const site of sites) {
    const siteNormalized = normalizeQuickSiteUrl(site.url)
    if (siteNormalized === normalized) {
      return site
    }
  }
  return null
}

export function toggleQuickSiteInList(
  sites: ReadonlyArray<QuickSiteItem>,
  input: { url: string; title?: string },
): { sites: QuickSiteItem[]; added: boolean } {
  const normalized = normalizeQuickSiteUrl(input.url)
  if (!normalized) {
    return { sites: sites.map((s) => ({ ...s })), added: false }
  }
  const existing = findQuickSiteByUrl(sites, normalized)
  if (existing) {
    return {
      sites: sites.filter((site) => site.id !== existing.id).map((s) => ({ ...s })),
      added: false,
    }
  }
  if (sites.length >= MAX_ADDRESS_BAR_QUICK_SITES) {
    return { sites: sites.map((s) => ({ ...s })), added: false }
  }
  const usedIds = new Set(sites.map((s) => s.id))
  const id = allocateUniqueQuickSiteId(usedIds)
  const title = buildDefaultQuickSiteTitle(normalized, input.title)
  return {
    sites: [...sites.map((s) => ({ ...s })), { id, title, url: normalized }],
    added: true,
  }
}

export function mergeQuickSitePresets(
  sites: ReadonlyArray<QuickSiteItem>,
  presets: ReadonlyArray<{ title: string; url: string }> = GBF_QUICK_SITE_PRESETS,
): QuickSiteItem[] {
  const next = sanitizeAddressBarQuickSites(sites)
  const seenUrls = new Set(next.map((s) => s.url))
  const usedIds = new Set(next.map((s) => s.id))
  for (const preset of presets) {
    if (next.length >= MAX_ADDRESS_BAR_QUICK_SITES) break
    const normalized = normalizeQuickSiteUrl(preset.url)
    if (!normalized || seenUrls.has(normalized)) continue
    seenUrls.add(normalized)
    next.push({
      id: allocateUniqueQuickSiteId(usedIds),
      title: buildDefaultQuickSiteTitle(normalized, preset.title),
      url: normalized,
    })
  }
  return next
}
