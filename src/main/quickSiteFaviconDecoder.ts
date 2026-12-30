import { nativeImage } from 'electron'
import {
  MAX_FAVICON_SOURCE_BYTES,
  decodeIcoDibToPremultipliedBgra,
  isSafeFaviconDimensions,
  readJpegDimensions,
  readPngDimensions,
  selectIcoFrame,
  sniffFaviconFormat,
} from './quickSiteFaviconIco'

export {
  MAX_FAVICON_DIMENSION,
  MAX_FAVICON_PIXELS,
  isSafeFaviconDimensions,
  readJpegDimensions,
  readPngDimensions,
} from './quickSiteFaviconIco'

/** Edge length of the normalized PNG stored on disk and shown in menus / settings. */
export const FAVICON_TARGET_SIZE = 32

function safePngBuffer(buf: Buffer): Buffer | null {
  return isSafeFaviconDimensions(readPngDimensions(buf)) ? buf : null
}

function safeJpegBuffer(buf: Buffer): Buffer | null {
  return isSafeFaviconDimensions(readJpegDimensions(buf)) ? buf : null
}

function toPngAtSize(image: Electron.NativeImage | null | undefined, size: number): Buffer | null {
  if (!image || typeof image.isEmpty !== 'function' || image.isEmpty()) return null
  const { width, height } = image.getSize()
  if (!width || !height) return null

  const options: Electron.ResizeOptions =
    width === height
      ? { width: size, height: size, quality: 'best' }
      : width > height
        ? { width: size, quality: 'best' }
        : { height: size, quality: 'best' }

  const resized = typeof image.resize === 'function' ? image.resize(options) : image
  if (!resized || (typeof resized.isEmpty === 'function' && resized.isEmpty())) return null
  const png = resized.toPNG()
  return png && png.length > 0 ? png : null
}

/**
 * Converts any supported favicon payload into a normalized square-ish `PNG` buffer.
 *
 * Supported inputs are PNG, JPEG and ICO (PNG frames plus classic BI_RGB DIB frames with
 * 1/4/8/24/32bpp). Everything else (SVG, WebP, GIF, HTML shield pages) returns `null` and the
 * caller falls back to the default globe icon — no hidden renderer is involved at any point.
 */
export function normalizeFaviconToPngBuffer(
  raw: Buffer | Uint8Array | null | undefined,
  size = FAVICON_TARGET_SIZE,
): Buffer | null {
  if (!raw) return null
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  if (buf.length === 0 || buf.length > MAX_FAVICON_SOURCE_BYTES) return null

  const target = Number.isFinite(size) && size > 0 ? Math.round(size) : FAVICON_TARGET_SIZE
  const format = sniffFaviconFormat(buf)

  if (format === 'png') {
    const safe = safePngBuffer(buf)
    return safe ? toPngAtSize(nativeImage.createFromBuffer(safe), target) : null
  }
  if (format === 'jpeg') {
    const safe = safeJpegBuffer(buf)
    return safe ? toPngAtSize(nativeImage.createFromBuffer(safe), target) : null
  }

  if (format === 'ico') {
    const frame = selectIcoFrame(buf, target)
    if (!frame) return null
    if (frame.kind === 'png') {
      const safe = safePngBuffer(frame.data)
      return safe ? toPngAtSize(nativeImage.createFromBuffer(safe), target) : null
    }
    const bitmap = decodeIcoDibToPremultipliedBgra(frame.data)
    if (!bitmap) return null
    const image = nativeImage.createFromBitmap(bitmap.data, {
      width: bitmap.width,
      height: bitmap.height,
    })
    return toPngAtSize(image, target)
  }

  return null
}

/** `true` when the payload is a format we can normalize without a renderer. */
export function isDecodableFaviconFormat(raw: Buffer | Uint8Array | null | undefined): boolean {
  if (!raw) return false
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  if (buf.length === 0 || buf.length > MAX_FAVICON_SOURCE_BYTES) return false
  const format = sniffFaviconFormat(buf)
  return format === 'png' || format === 'jpeg' || format === 'ico'
}

/** Wraps a normalized PNG buffer as the `data:` URL shared with the renderer and menus. */
export function toFaviconDataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString('base64')}`
}
