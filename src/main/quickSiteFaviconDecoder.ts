import { nativeImage } from 'electron'
import {
  MAX_FAVICON_SOURCE_BYTES,
  decodeIcoDibToPremultipliedBgra,
  selectIcoFrame,
  sniffFaviconFormat,
} from './quickSiteFaviconIco'

/** Edge length of the normalized PNG stored on disk and shown in menus / settings. */
export const FAVICON_TARGET_SIZE = 32

/** Hard cap accepted from a remote image header before any decoder sees the bytes. */
export const MAX_FAVICON_DIMENSION = 2048
export const MAX_FAVICON_PIXELS = 4_194_304

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Reads the dimensions from a PNG `IHDR` chunk in pure JS. Returns null when the file is not a
 * well-formed PNG header, so callers can fail closed before `nativeImage.createFromBuffer`.
 */
export function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

/**
 * Scans JPEG markers for a `SOFn` frame header and reads its dimensions. Every segment length
 * is bounds-checked, and standalone markers (SOI/EOI/RST/TEM) are skipped without consuming a
 * length field.
 */
export function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let offset = 2
  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) {
      // Garbage between segments: a real JPEG never has this; fail closed.
      return null
    }
    let markerOffset = offset + 1
    while (markerOffset < buf.length && buf[markerOffset] === 0xff) {
      markerOffset += 1
    }
    if (markerOffset >= buf.length) return null
    const marker = buf[markerOffset]
    offset = markerOffset + 1
    // SOI, EOI, TEM and RSTn carry no length field.
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (offset + 2 > buf.length) return null
    const segmentLength = buf.readUInt16BE(offset)
    if (segmentLength < 2 || offset + segmentLength > buf.length) return null
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) return null
      const height = buf.readUInt16BE(offset + 3)
      const width = buf.readUInt16BE(offset + 5)
      return { width, height }
    }
    offset += segmentLength
  }
  return null
}

/** Rejects missing, zero, oversized or bomb-sized dimensions. */
export function isSafeFaviconDimensions(
  dimensions: { width: number; height: number } | null,
): dimensions is { width: number; height: number } {
  if (!dimensions) return false
  const { width, height } = dimensions
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false
  if (width <= 0 || height <= 0) return false
  if (width > MAX_FAVICON_DIMENSION || height > MAX_FAVICON_DIMENSION) return false
  return width * height <= MAX_FAVICON_PIXELS
}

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
