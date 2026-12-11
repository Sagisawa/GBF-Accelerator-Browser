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
  if (d.scheme !== '*' && d.scheme !== r.scheme) return false
  if (r.scheme === '*' && d.scheme !== '*') return false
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

export function matchesChromeUrlPattern(targetUrl: string, pattern: string): boolean {
  if (!pattern || pattern === '<all_urls>') return true
  if (pattern === '*://*.granbluefantasy.jp/*' || pattern === '*://gbf.game.mbga.jp/*') {
    try {
      const u = new URL(targetUrl)
      if (pattern.includes('granbluefantasy.jp')) {
        return u.hostname === 'granbluefantasy.jp' || u.hostname.endsWith('.granbluefantasy.jp')
      }
      return u.hostname === 'gbf.game.mbga.jp'
    } catch {
      return false
    }
  }
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*:\\\/\\\//g, 'https?://')
    .replace(/\\\.\*/g, '\\.[^/]+')
    .replace(/\*/g, '.*')
  try {
    return new RegExp(`^${escaped}$`, 'i').test(targetUrl)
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
