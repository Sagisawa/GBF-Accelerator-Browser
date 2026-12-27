import { isExternalBrowsingUrl, TRUSTED_GBF_AUTH_DOMAIN_SUFFIXES } from '@shared/addressBar'
import {
  DEFAULT_GAME_ENTRY,
  getGameEntryOrigin,
  resolveGBFGameOrigin,
  sanitizeGameEntry,
  type GameEntryId,
} from '@shared/types'

/**
 * Hostname classification rules strictly aligned with
 * GBF-Accelerator `engine/proxy/proxy.go` (`isPassthroughHost`,
 * `isGBFAkamaiNormalized`, `isGBFDomain`).
 */

const GBF_WEB_AKAMAI_SHARDS: readonly string[] = [
  'prd-game-a-granbluefantasy.akamaized.net',
  'prd-game-a1-granbluefantasy.akamaized.net',
  'prd-game-a2-granbluefantasy.akamaized.net',
  'prd-game-a3-granbluefantasy.akamaized.net',
  'prd-game-a4-granbluefantasy.akamaized.net',
  'prd-game-a5-granbluefantasy.akamaized.net',
]

const GBF_STEAM_AKAMAI_SHARDS: readonly string[] = [
  'prd-game-a-granbluefantasy-steam.akamaized.net',
  'prd-game-a1-granbluefantasy-steam.akamaized.net',
  'prd-game-a2-granbluefantasy-steam.akamaized.net',
  'prd-game-a3-granbluefantasy-steam.akamaized.net',
  'prd-game-a4-granbluefantasy-steam.akamaized.net',
  'prd-game-a5-granbluefantasy-steam.akamaized.net',
]

const GBF_LEGACY_AKAMAI_SHARDS: readonly string[] = [
  'prd-game-a-gbf.akamaized.net',
  'prd-game-a1-gbf.akamaized.net',
  'prd-game-a2-gbf.akamaized.net',
  'prd-game-a3-gbf.akamaized.net',
  'prd-game-a4-gbf.akamaized.net',
  'prd-game-a5-gbf.akamaized.net',
]

const EXACT_AKAMAI_SHARDS = new Set([
  ...GBF_WEB_AKAMAI_SHARDS,
  ...GBF_STEAM_AKAMAI_SHARDS,
  ...GBF_LEGACY_AKAMAI_SHARDS,
])

const GBF_WEB_MITM_PRECONNECT_ORIGINS: readonly string[] = [
  getGameEntryOrigin('web'),
  ...GBF_WEB_AKAMAI_SHARDS.map((host) => `https://${host}`),
]

const GBF_STEAM_MITM_PRECONNECT_ORIGINS: readonly string[] = [
  getGameEntryOrigin('steam'),
  ...GBF_STEAM_AKAMAI_SHARDS.map((host) => `https://${host}`),
]

/**
 * Returns the active GBF entry origin and its corresponding Akamai CDN shards
 * terminated locally by Go's MITM proxy (zero upstream bytes sent on CONNECT).
 */
export function getGameMitmPreconnectOrigins(
  entry: GameEntryId = DEFAULT_GAME_ENTRY,
): readonly string[] {
  return sanitizeGameEntry(entry) === 'steam'
    ? GBF_STEAM_MITM_PRECONNECT_ORIGINS
    : GBF_WEB_MITM_PRECONNECT_ORIGINS
}

export function normalizeHost(rawHost: string): string {
  let h = rawHost.trim()
  if (h.startsWith('[')) {
    const endBracket = h.indexOf(']')
    if (endBracket !== -1) {
      h = h.slice(1, endBracket)
    }
  } else {
    const colon = h.indexOf(':')
    if (colon !== -1) {
      h = h.slice(0, colon)
    }
  }
  return h.replace(/\.+$/, '').toLowerCase()
}

export function isDomainOrSubdomain(host: string, domain: string): boolean {
  const h = normalizeHost(host)
  const d = normalizeHost(domain)
  if (!h || !d) return false
  return h === d || h.endsWith(`.${d}`)
}

export function isPassthroughHost(rawHost: string): boolean {
  const h = normalizeHost(rawHost)
  return h === 'ws.game.granbluefantasy.jp' || h.startsWith('ws.game.')
}

export function isGBFAkamaiHost(rawHost: string): boolean {
  const h = normalizeHost(rawHost)
  if (!h.endsWith('.akamaized.net')) return false
  if (EXACT_AKAMAI_SHARDS.has(h)) return true
  if (
    isDomainOrSubdomain(h, 'granbluefantasy.akamaized.net') ||
    isDomainOrSubdomain(h, 'gbf.akamaized.net')
  ) {
    return true
  }
  if (
    h.startsWith('prd-game-a') &&
    (h.endsWith('-granbluefantasy.akamaized.net') || h.endsWith('-gbf.akamaized.net'))
  ) {
    return true
  }
  return false
}

/**
 * Returns true if the Go proxy terminates TLS (MITM) for this host and signs
 * leaf certificates with its local CA. Must include Mobage login hosts
 * (`connect.mobage.jp`, `sp.mbga.jp`) and exclude `ws.game.*` passthrough.
 */
export function isGBFMitmDomain(rawHost: string): boolean {
  const h = normalizeHost(rawHost)
  if (!h || isPassthroughHost(h)) return false
  if (isGBFAkamaiHost(h)) return true
  return (
    isDomainOrSubdomain(h, 'granbluefantasy.jp') ||
    isDomainOrSubdomain(h, 'granbluefantasy.com') ||
    isDomainOrSubdomain(h, 'gbf.game.mbga.jp') ||
    isDomainOrSubdomain(h, 'connect.mobage.jp') ||
    isDomainOrSubdomain(h, 'sp.mbga.jp')
  )
}

/**
 * Dynamic GBF API hosts monitored by the read-only CDP sniffer.
 */
export function isGBFGameApiHost(rawHost: string): boolean {
  const h = normalizeHost(rawHost)
  if (!h) return false
  return (
    isDomainOrSubdomain(h, 'granbluefantasy.jp') ||
    isDomainOrSubdomain(h, 'gbf.game.mbga.jp') ||
    isDomainOrSubdomain(h, 'steam.granbluefantasy.com')
  )
}

/**
 * Returns true when `rawUrl` is an HTTP(S) URL targeting a GBF game host where
 * MV3 game content scripts run.
 */
export function isGBFGamePageUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    return isGBFGameApiHost(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Resolves a `window.open(...)` URL initiated from Tarou views when it targets
 * a GBF game host (e.g. `#profile/<id>`). Rewrites the hardcoded
 * `game.granbluefantasy.jp` origin to match the active GBF origin/entry so
 * Mobage (`gbf.game.mbga.jp`) and Steam (`steam.granbluefantasy.com`) sessions
 * stay authenticated inside the companion window.
 */
export function resolveTarouGbfWindowOpenUrl(
  rawUrl: string,
  currentGameUrl: string,
  fallbackEntry: GameEntryId = DEFAULT_GAME_ENTRY,
): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    if (!isGBFGameApiHost(parsed.hostname)) {
      return null
    }
    if (normalizeHost(parsed.hostname) === 'game.granbluefantasy.jp') {
      const targetOrigin = resolveGBFGameOrigin(currentGameUrl, fallbackEntry)
      return `${targetOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`
    }
    return parsed.toString()
  } catch {
    return null
  }
}

/**
 * Returns true once a committed main-frame navigation leaves GBF game hosts
 * (e.g. Steam/DMM/Yahoo OAuth pages) so viewport clipping can be relaxed.
 */
export function shouldResetGameMetricsForUrl(rawUrl: string): boolean {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase()
    return !isGBFGameApiHost(hostname)
  } catch {
    return true
  }
}

/**
 * Fail-closed guard for incoming `game:metricsChanged` IPC reports: ignores metrics
 * whenever either the last committed navigation URL or live `webContents.getURL()`
 * points outside GBF game hosts (e.g. `minigame.granbluefantasy.com`, OAuth pages),
 * preventing non-game documents from re-entering viewport clipping after navigation reset.
 */
export function shouldIgnoreGameMetricsForUrls(
  committedUrl: string | null | undefined,
  liveUrl?: string | null,
): boolean {
  if (committedUrl && shouldResetGameMetricsForUrl(committedUrl)) {
    return true
  }
  if (liveUrl && shouldResetGameMetricsForUrl(liveUrl)) {
    return true
  }
  return false
}

/**
 * Returns true when navigating to an external web page (http/https) outside
 * both GBF game hosts and trusted auth/OAuth origins.
 */
export { isExternalBrowsingUrl }

/**
 * Allows OAuth / Mobage popups (HTTP/HTTPS or initial about:blank) while
 * rejecting non-web schemes such as javascript:, file:, or data:.
 */
export function isAllowedPopupUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (trimmed === '' || trimmed === 'about:blank') {
    return true
  }
  const lower = trimmed.toLowerCase()
  return lower.startsWith('https://') || lower.startsWith('http://')
}

/**
 * Returns true when a Chromium `window-open` request represents an explicit
 * user middle-click or Ctrl/Cmd+click (`background-tab`) on a real HTTP(S) link
 * targeting either a GBF game page or an external browsing site, so it can open
 * in a same-account companion window instead of a bare popup.
 *
 * Excludes non-`background-tab` dispositions (`foreground-tab` / `new-window`)
 * and non-game auth/portal hosts so OAuth/login popups keep `window.opener`.
 */
export function shouldOpenPopupUrlInCompanion(rawUrl: string, disposition?: string): boolean {
  if (disposition !== 'background-tab') {
    return false
  }
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed === 'about:blank') {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    return isGBFGameApiHost(parsed.hostname) || isExternalBrowsingUrl(trimmed)
  } catch {
    return false
  }
}

export function buildCleanChromeUserAgent(rawUa: string): string {
  return rawUa
    .replace(/\s*gbf-accelerator-browser\/[^\s]+/gi, '')
    .replace(/\s*GBFAcceleratorBrowser\/[^\s]+/gi, '')
    .replace(/\s*gbf-dedicated-browser\/[^\s]+/gi, '')
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/**
 * Builds a standard Android Mobile Chrome User-Agent preserving the real
 * embedded Chromium version from `rawUa`. Used exclusively for opt-in
 * mobile-required game entries (e.g. GREE) on their isolated session partition.
 */
export function buildMobileChromeUserAgent(rawUa: string): string {
  const clean = buildCleanChromeUserAgent(rawUa)
  const chromeMatch = /Chrome\/([0-9.]+)/i.exec(clean)
  const chromeVersion = chromeMatch?.[1] ?? process.versions.chrome ?? '130.0.0.0'
  return `Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Mobile Safari/537.36`
}

export function isTrustedAuthOrigin(originOrUrl: string): boolean {
  try {
    const parsed = new URL(originOrUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const h = normalizeHost(parsed.hostname)
    return TRUSTED_GBF_AUTH_DOMAIN_SUFFIXES.some((domain) => isDomainOrSubdomain(h, domain))
  } catch {
    return false
  }
}

export function shouldResetMobageChipsCookies(cookies: ReadonlyArray<{ name: string }>): boolean {
  return cookies.some((c) => c.name === 'USE_CHIPS')
}

/**
 * Strips CHIPS (`USE_CHIPS` and `; Partitioned`) from Mobage auth `Set-Cookie`
 * headers inside Electron's browser session so `CSID_P` / `CSSID` remain
 * readable inside the `prompt=none` cross-site iframe.
 */
export function sanitizeMobageAuthSetCookieHeaders(
  responseHeaders: Record<string, string[]>,
): { changed: boolean; responseHeaders: Record<string, string[]> } {
  let changed = false
  const nextHeaders: Record<string, string[]> = {}

  for (const [key, values] of Object.entries(responseHeaders)) {
    if (key.toLowerCase() !== 'set-cookie') {
      nextHeaders[key] = values
      continue
    }

    const sanitizedValues: string[] = []
    for (const rawCookie of values) {
      const eqIdx = rawCookie.indexOf('=')
      const name = (eqIdx === -1 ? rawCookie : rawCookie.slice(0, eqIdx)).trim()
      if (name === 'USE_CHIPS') {
        changed = true
        continue
      }

      const cleaned = rawCookie.replace(/;\s*partitioned(?=\s*;|$)/gi, '')
      if (cleaned !== rawCookie) {
        changed = true
      }
      sanitizedValues.push(cleaned)
    }

    if (sanitizedValues.length > 0) {
      nextHeaders[key] = sanitizedValues
    }
  }

  return {
    changed,
    responseHeaders: changed ? nextHeaders : responseHeaders,
  }
}
