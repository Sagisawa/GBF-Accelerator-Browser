import fs from 'node:fs'
import { MAX_NOTIFICATION_ICON_BYTES } from './types'

export function inferImageMimeFromPathOrUrl(raw: string): string {
  const clean = raw.split(/[?#]/)[0].toLowerCase()
  if (clean.endsWith('.png')) return 'image/png'
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg'
  if (clean.endsWith('.webp')) return 'image/webp'
  if (clean.endsWith('.gif')) return 'image/gif'
  if (clean.endsWith('.svg')) return 'image/svg+xml'
  if (clean.endsWith('.ico')) return 'image/x-icon'
  return 'image/png'
}

export function isExistingDirectory(dirPath: string | null | undefined): dirPath is string {
  if (!dirPath) return false
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

export function readImageFileAsDataUrl(filePath: string): string | undefined {
  try {
    if (!fs.existsSync(filePath)) return undefined
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_NOTIFICATION_ICON_BYTES) {
      return undefined
    }
    const buf = fs.readFileSync(filePath)
    const mime = inferImageMimeFromPathOrUrl(filePath)
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch {
    return undefined
  }
}

export function parseMatchPattern(pattern: string): { scheme: string; host: string; path: string } | null {
  const match = /^(\*|[a-z][a-z0-9+.-]*):\/\/([^/]*)(\/.*)$/i.exec(pattern.trim())
  if (!match) return null
  return { scheme: match[1].toLowerCase(), host: match[2].toLowerCase(), path: match[3] }
}

/** Whether a declared match pattern is at least as broad as a requested one. */
export function patternCoversPattern(declared: string, requested: string): boolean {
  if (declared === requested) return true
  const d = parseMatchPattern(declared)
  const r = parseMatchPattern(requested)
  if (!d || !r) return false
  if (d.scheme === '*') {
    // Chrome maps `*` to http/https only; a `*` declaration never covers `file:` or other schemes.
    if (r.scheme !== '*' && r.scheme !== 'http' && r.scheme !== 'https') return false
  } else if (r.scheme === '*' || d.scheme !== r.scheme) {
    return false
  }
  if (d.host !== '*') {
    if (r.host === '*') return false
    if (d.host.startsWith('*.')) {
      const base = d.host.slice(2)
      const requestedBase = r.host.startsWith('*.') ? r.host.slice(2) : r.host
      if (requestedBase !== base && !requestedBase.endsWith(`.${base}`)) return false
    } else if (d.host !== r.host) {
      return false
    }
  }
  if (d.path === '/*') return true
  if (r.path === '/*') return false
  if (d.path.endsWith('*')) return r.path.startsWith(d.path.slice(0, -1))
  return d.path === r.path
}

export function buildFrameDetails(url: string): Record<string, unknown> {
  return {
    errorOccurred: false,
    frameId: 0,
    parentFrameId: -1,
    frameType: 'outermost_frame',
    documentId: '',
    documentLifecycle: 'active',
    url,
    processId: 0,
  }
}

export function stripUrlFragment(url: string): string {
  const index = url.indexOf('#')
  return index === -1 ? url : url.slice(0, index)
}

/**
 * Electron changed `did-start-navigation` from positional arguments to a single details object.
 * Normalize both shapes so the host works across versions.
 */
export function normalizeStartNavigation(
  first: unknown,
  legacyUrl?: string,
  legacyInPlace?: boolean,
  legacyMainFrame?: boolean,
): { url: string; isSameDocument: boolean; isMainFrame: boolean } {
  if (first && typeof first === 'object' && typeof (first as { url?: unknown }).url === 'string') {
    const detail = first as { url: string; isSameDocument?: boolean; isMainFrame?: boolean }
    return {
      url: detail.url,
      isSameDocument: Boolean(detail.isSameDocument),
      isMainFrame: detail.isMainFrame !== false,
    }
  }
  return {
    url: typeof legacyUrl === 'string' ? legacyUrl : '',
    isSameDocument: Boolean(legacyInPlace),
    isMainFrame: legacyMainFrame !== false,
  }
}

/**
 * Chrome match-pattern evaluation for `tabs.query` filters and the `chrome.scripting` gate.
 * Parses both sides instead of treating the pattern as a loose glob, so a pattern can never
 * match a different scheme or a sibling host (`https://a.example.com/*` must not match
 * `https://b.example.com/` or `https://example.com.attacker.test/`).
 */
export function matchesChromeUrlPattern(targetUrl: string, pattern: string): boolean {
  if (typeof pattern !== 'string') return false
  const trimmedPattern = pattern.trim()
  // An empty pattern matches nothing; Chrome treats `<all_urls>` as http(s) only.
  if (!trimmedPattern) return false
  if (trimmedPattern === '<all_urls>') {
    try {
      const allUrls = new URL(targetUrl)
      return allUrls.protocol === 'http:' || allUrls.protocol === 'https:'
    } catch {
      return false
    }
  }
  const parsedPattern = parseMatchPattern(trimmedPattern)
  if (!parsedPattern) return false
  let target: URL
  try {
    target = new URL(targetUrl)
  } catch {
    return false
  }

  if (parsedPattern.scheme === '*') {
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false
  } else if (target.protocol !== `${parsedPattern.scheme}:`) {
    return false
  }

  const targetHost = target.hostname.toLowerCase()
  if (parsedPattern.host === '*') {
    if (!targetHost) return false
  } else if (parsedPattern.host.startsWith('*.')) {
    const baseHost = parsedPattern.host.slice(2)
    if (!baseHost) return false
    if (targetHost !== baseHost && !targetHost.endsWith(`.${baseHost}`)) return false
  } else if (targetHost !== parsedPattern.host) {
    return false
  }

  const escapedPath = parsedPattern.path
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
  try {
    // Chrome ignores fragments and matches the query string as part of the path.
    return new RegExp(`^${escapedPath}$`, 'i').test(`${target.pathname}${target.search}`)
  } catch {
    return false
  }
}

export function extractExtensionIdFromUrl(rawUrl?: string | null): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('chrome-extension://')) {
    return null
  }
  try {
    return new URL(rawUrl).hostname || null
  } catch {
    return null
  }
}

export function getExtensionOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.origin && parsed.origin !== 'null') {
      return parsed.origin
    }
    if (parsed.protocol && parsed.host) {
      return `${parsed.protocol}//${parsed.host}`
    }
  } catch {
    // Ignore invalid URL
  }
  return ''
}
