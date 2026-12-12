/**
 * Pure HTML `<link rel="...icon...">` extraction for favicon discovery.
 *
 * Deliberately regex-based: the main process has no DOM, and we only need the first few
 * icon links of a page head. Everything here is pure so it can be unit-tested directly.
 */

export type FaviconLinkTier = 0 | 1 | 2

export interface FaviconLinkCandidate {
  url: string
  /** 0 = raster PNG/JPEG, 1 = ICO, 2 = unknown extension (still worth trying). */
  tier: FaviconLinkTier
}

const ICON_RELS = new Set([
  'icon',
  'shortcut icon',
  'apple-touch-icon',
  'apple-touch-icon-precomposed',
])

/** Formats we know we cannot decode without a renderer; never worth a request. */
const UNSUPPORTED_EXT_RE = /\.(?:svg|svgz|gif|webp|avif)(?:$|[?#])/i

const RASTER_EXT_RE = /\.(?:png|jpe?g)(?:$|[?#])/i
const ICO_EXT_RE = /\.(?:ico|cur)(?:$|[?#])/i

const RASTER_MIME_RE = /^image\/(?:png|jpeg|jpg)$/i
const ICO_MIME_RE = /^image\/(?:x-icon|vnd\.microsoft\.icon)$/i

const LINK_TAG_RE = /<link\b[^>]*>/gi
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  ATTR_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ATTR_RE.exec(tag)) !== null) {
    const name = match[1].toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    if (!(name in attrs)) {
      attrs[name] = decodeEntities(value)
    }
  }
  return attrs
}

function resolveCandidate(href: string, baseUrl: string): string | null {
  const trimmed = href.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('data:')) {
    return /^data:image\//i.test(trimmed) ? trimmed : null
  }
  try {
    const resolved = new URL(trimmed, baseUrl)
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null
    return resolved.toString()
  } catch {
    return null
  }
}

/** Inline MIME types we can decode without a renderer. */
const DECODABLE_DATA_URL_RE =
  /^data:image\/(?:png|jpe?g|x-icon|vnd\.microsoft\.icon)(?:[;,]|$)/i

/**
 * `true` when an inline `data:` image is in a format we can decode.
 *
 * Inline icons are otherwise the most trustworthy candidate (they are exactly what the page
 * renders and cost no request), but `data:image/svg+xml` / webp / gif are undecodable and would
 * only burn one of the three attempt slots.
 */
export function isDecodableDataUrl(url: string): boolean {
  return DECODABLE_DATA_URL_RE.test(url)
}

function tierFor(url: string, type: string): FaviconLinkTier | null {
  if (url.startsWith('data:')) {
    // Inline icons are exactly what the page renders, so a decodable one is top tier.
    return isDecodableDataUrl(url) ? 0 : null
  }
  if (UNSUPPORTED_EXT_RE.test(url) || /^image\/(?:svg\+xml|gif|webp|avif)$/i.test(type)) {
    return null
  }
  if (RASTER_MIME_RE.test(type) || RASTER_EXT_RE.test(url)) return 0
  if (ICO_MIME_RE.test(type) || ICO_EXT_RE.test(url)) return 1
  return 2
}

/**
 * Classifies a single absolute icon URL the same way the HTML parser does, so the
 * `page-favicon-updated` path can apply identical "can we even decode this" filtering.
 *
 * Returns `null` for anything we cannot decode without a renderer (SVG/GIF/WebP/AVIF) and for
 * non-http(s) URLs. Inline `data:` images are handled by the caller, which knows their MIME type.
 */
export function classifyFaviconUrl(url: string): FaviconLinkTier | null {
  if (!url || typeof url !== 'string') return null
  if (!/^https?:\/\//i.test(url)) return null
  return tierFor(url, '')
}

/**
 * Returns deduplicated icon candidates ordered by how likely we can decode them,
 * preserving document order inside each tier.
 */
export function extractFaviconLinkCandidates(
  html: string,
  baseUrl: string,
  limit = 6,
): FaviconLinkCandidate[] {
  if (!html || typeof html !== 'string') return []
  const byTier: FaviconLinkCandidate[][] = [[], [], []]
  const seen = new Set<string>()

  LINK_TAG_RE.lastIndex = 0
  let tag: RegExpExecArray | null
  while ((tag = LINK_TAG_RE.exec(html)) !== null) {
    const attrs = parseAttributes(tag[0])
    const rel = (attrs.rel ?? '').toLowerCase().trim().replace(/\s+/g, ' ')
    if (!ICON_RELS.has(rel)) continue
    const href = attrs.href
    if (!href) continue
    const url = resolveCandidate(href, baseUrl)
    if (!url || seen.has(url)) continue
    const tier = tierFor(url, attrs.type ?? '')
    if (tier === null) continue
    seen.add(url)
    byTier[tier].push({ url, tier })
    if (seen.size >= limit * 4) break
  }

  return [...byTier[0], ...byTier[1], ...byTier[2]].slice(0, limit)
}
