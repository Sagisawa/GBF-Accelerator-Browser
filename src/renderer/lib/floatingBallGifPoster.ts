import { computeBoundedAspectSize } from './floatingBallCropGeometry'

/**
 * Extracts and caches a tiny static first-frame PNG data URL for animated GIF floating-ball
 * icons used inside persistent shell toolbars (`ToolbarFloatingBallStrip.vue`), avoiding
 * continuous GIF decoding and titlebar chrome repaints while gameplay is active.
 *
 * Cache entries are indexed by a compact ~24-byte fingerprint rather than the full up-to-700 KB
 * GIF data URL string so replaced GIFs are immediately eligible for garbage collection.
 */

const MAX_POSTER_EDGE_PX = 40
const MAX_POSTER_CACHE_ENTRIES = 24
const GIF_DATA_URL_PREFIX = 'data:image/gif;base64,'

const posterCache = new Map<string, string>()
const pendingExtractions = new Map<string, Promise<string | null>>()

export interface GifPosterImageLike {
  naturalWidth: number
  naturalHeight: number
}

export interface GifPosterCanvasLike {
  width: number
  height: number
  getContext(
    contextId: '2d',
  ): Pick<
    CanvasRenderingContext2D,
    'clearRect' | 'drawImage' | 'imageSmoothingEnabled' | 'imageSmoothingQuality'
  > | null
  toDataURL(type?: string): string
}

export interface ExtractGifFirstFrameDeps {
  loadImage?: (src: string) => Promise<GifPosterImageLike | null>
  createCanvas?: () => GifPosterCanvasLike
}

/**
 * Computes a compact deterministic fingerprint for a `data:image/gif;base64,...` string using
 * two independent 32-bit hashes plus length, avoiding strong retention of large GIF strings as
 * Map/object keys.
 */
export function computeGifPosterKey(gifDataUrl: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  const start = gifDataUrl.startsWith(GIF_DATA_URL_PREFIX) ? GIF_DATA_URL_PREFIX.length : 0
  for (let i = start; i < gifDataUrl.length; i += 1) {
    const c = gifDataUrl.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x85ebca6b)
  }
  return `${gifDataUrl.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`
}

function cachePoster(posterKey: string, pngDataUrl: string): void {
  if (posterCache.has(posterKey)) {
    posterCache.delete(posterKey)
  } else if (posterCache.size >= MAX_POSTER_CACHE_ENTRIES) {
    const oldestKey = posterCache.keys().next().value
    if (oldestKey !== undefined) {
      posterCache.delete(oldestKey)
    }
  }
  posterCache.set(posterKey, pngDataUrl)
}

function defaultLoadImage(src: string): Promise<GifPosterImageLike | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    let settled = false
    const finish = (result: GifPosterImageLike | null) => {
      if (settled) return
      settled = true
      img.onload = null
      img.onerror = null
      resolve(result)
    }
    img.onload = () => finish(img)
    img.onerror = () => finish(null)
    img.src = src
    if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      finish(img)
    }
  })
}

function renderFirstFrameToPngDataUrl(
  img: GifPosterImageLike,
  createCanvas: () => GifPosterCanvasLike,
): string | null {
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!Number.isFinite(nw) || !Number.isFinite(nh) || nw <= 0 || nh <= 0) {
    return null
  }
  const target = computeBoundedAspectSize(nw, nh, MAX_POSTER_EDGE_PX)
  let canvas: GifPosterCanvasLike | null = null
  try {
    canvas = createCanvas()
    canvas.width = target.width
    canvas.height = target.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.clearRect(0, 0, target.width, target.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img as unknown as CanvasImageSource, 0, 0, target.width, target.height)
    const out = canvas.toDataURL('image/png')
    return typeof out === 'string' && out.startsWith('data:image/png;base64,') ? out : null
  } catch {
    return null
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

export function getCachedGifFirstFrameDataUrl(gifDataUrl: string): string | null {
  if (!gifDataUrl.startsWith(GIF_DATA_URL_PREFIX)) return null
  const key = computeGifPosterKey(gifDataUrl)
  const hit = posterCache.get(key)
  if (!hit) return null
  // Refresh insertion order for LRU eviction.
  posterCache.delete(key)
  posterCache.set(key, hit)
  return hit
}

export function extractGifFirstFrameDataUrl(
  gifDataUrl: string,
  deps?: ExtractGifFirstFrameDeps,
): Promise<string | null> {
  if (!gifDataUrl.startsWith(GIF_DATA_URL_PREFIX)) {
    return Promise.resolve(null)
  }
  const key = computeGifPosterKey(gifDataUrl)
  const cached = posterCache.get(key)
  if (cached) {
    posterCache.delete(key)
    posterCache.set(key, cached)
    return Promise.resolve(cached)
  }

  const useCustomDeps = Boolean(deps?.loadImage || deps?.createCanvas)
  if (!useCustomDeps) {
    const existing = pendingExtractions.get(key)
    if (existing) return existing
  }

  const loadImage = deps?.loadImage ?? defaultLoadImage
  const createCanvas =
    deps?.createCanvas ??
    (typeof document !== 'undefined' ? () => document.createElement('canvas') : undefined)

  if (!createCanvas) {
    return Promise.resolve(null)
  }

  const task = loadImage(gifDataUrl)
    .then((img) => {
      if (!img) return null
      const pngDataUrl = renderFirstFrameToPngDataUrl(img, createCanvas)
      if (pngDataUrl) {
        cachePoster(key, pngDataUrl)
      }
      return pngDataUrl
    })
    .catch(() => null)
    .finally(() => {
      if (!useCustomDeps) {
        pendingExtractions.delete(key)
      }
    })

  if (!useCustomDeps) {
    pendingExtractions.set(key, task)
  }
  return task
}

export function clearGifFirstFrameCache(): void {
  posterCache.clear()
  pendingExtractions.clear()
}
