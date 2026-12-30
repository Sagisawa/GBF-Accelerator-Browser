import {
  PNG_SIGNATURE_BYTES,
  readJpegHeaderDimensions,
  readPngHeaderDimensions,
} from '@shared/imageHeaderBytes'

/**
 * Pure (Electron-free) favicon byte inspection and ICO decoding.
 *
 * Kept separate from `quickSiteFaviconDecoder.ts` on purpose: the ICO/DIB math and the
 * premultiplied-BGRA conversion are plain buffer arithmetic and must stay unit-testable in
 * a plain Node environment, without mocking `nativeImage`.
 */

export type FaviconSourceFormat =
  | 'png'
  | 'jpeg'
  | 'ico'
  | 'gif'
  | 'webp'
  | 'svg'
  | 'bmp'
  | 'unknown'

/** Hard cap on a single favicon payload; anything larger is treated as a shield page. */
export const MAX_FAVICON_SOURCE_BYTES = 512 * 1024

/** Hard cap accepted from an image header before any decoder sees the bytes. */
export const MAX_FAVICON_DIMENSION = 2048
export const MAX_FAVICON_PIXELS = 4_194_304

const PNG_SIGNATURE = Buffer.from(PNG_SIGNATURE_BYTES)
const ICO_SIGNATURE = Buffer.from([0x00, 0x00, 0x01, 0x00])

/**
 * Reads the dimensions from a PNG `IHDR` chunk in pure JS. Returns null when the file is not a
 * well-formed PNG header, so callers can fail closed before `nativeImage.createFromBuffer`.
 */
export function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  return readPngHeaderDimensions(buf)
}

/**
 * Scans JPEG markers for a `SOFn` frame header and reads its dimensions. Every segment length
 * is bounds-checked, and standalone markers (SOI/EOI/RST/TEM) are skipped without consuming a
 * length field.
 */
export function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  return readJpegHeaderDimensions(buf)
}

/** Rejects missing, zero, oversized or bomb-sized dimensions. */
export function isSafeFaviconDimensions(
  dimensions: { width: number; height: number } | null,
  limits?: { maxDimension?: number; maxPixels?: number },
): dimensions is { width: number; height: number } {
  if (!dimensions) return false
  const { width, height } = dimensions
  const maxDimension = limits?.maxDimension ?? MAX_FAVICON_DIMENSION
  const maxPixels = limits?.maxPixels ?? MAX_FAVICON_PIXELS
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false
  if (width <= 0 || height <= 0) return false
  if (width > maxDimension || height > maxDimension) return false
  return width * height <= maxPixels
}

/** Largest ICO frame edge we are willing to decode (guards against hostile headers). */
const MAX_ICO_EDGE = 512

export interface DecodedIcoBitmap {
  width: number
  height: number
  /** Premultiplied BGRA, top-down scan order, `width * height * 4` bytes. */
  data: Buffer
}

export type IcoFrame =
  | { kind: 'png'; width: number; height: number; data: Buffer }
  | { kind: 'dib'; width: number; height: number; data: Buffer }

function hasPrefix(buf: Buffer, prefix: Buffer): boolean {
  if (buf.length < prefix.length) return false
  return buf.subarray(0, prefix.length).equals(prefix)
}

function looksLikeSvg(buf: Buffer): boolean {
  const head = buf.subarray(0, 512).toString('utf8').trimStart()
  if (!head) return false
  const lower = head.toLowerCase()
  // Skip an XML prolog / doctype / comments before looking for the root element.
  return (
    lower.startsWith('<svg') ||
    (lower.startsWith('<') && lower.includes('<svg'))
  )
}

export function sniffFaviconFormat(raw: Buffer): FaviconSourceFormat {
  if (!raw || raw.length === 0) return 'unknown'
  if (hasPrefix(raw, PNG_SIGNATURE)) return 'png'
  if (raw.length >= 3 && raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) return 'jpeg'
  if (hasPrefix(raw, ICO_SIGNATURE)) return 'ico'
  if (raw.length >= 6 && raw.subarray(0, 3).toString('ascii') === 'GIF') return 'gif'
  if (
    raw.length >= 12 &&
    raw.subarray(0, 4).toString('ascii') === 'RIFF' &&
    raw.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }
  if (raw.length >= 2 && raw[0] === 0x42 && raw[1] === 0x4d) return 'bmp'
  if (looksLikeSvg(raw)) return 'svg'
  return 'unknown'
}

interface IcoEntry {
  width: number
  height: number
  bitCount: number
  bytesInRes: number
  offset: number
}

function readIcoEntries(raw: Buffer): IcoEntry[] | null {
  if (raw.length < 6) return null
  if (!hasPrefix(raw, ICO_SIGNATURE)) return null
  const count = raw.readUInt16LE(4)
  if (count <= 0 || count > 64) return null
  if (raw.length < 6 + count * 16) return null

  const entries: IcoEntry[] = []
  for (let i = 0; i < count; i += 1) {
    const base = 6 + i * 16
    // 0 encodes 256 in the ICONDIRENTRY width/height fields.
    const width = raw[base] === 0 ? 256 : raw[base]
    const height = raw[base + 1] === 0 ? 256 : raw[base + 1]
    const bitCount = raw.readUInt16LE(base + 6)
    const bytesInRes = raw.readUInt32LE(base + 8)
    const offset = raw.readUInt32LE(base + 12)
    if (width <= 0 || height <= 0 || width > MAX_ICO_EDGE || height > MAX_ICO_EDGE) continue
    if (bytesInRes <= 0 || offset <= 0) continue
    if (offset + bytesInRes > raw.length) continue
    entries.push({ width, height, bitCount, bytesInRes, offset })
  }
  return entries.length > 0 ? entries : null
}

function isPngFrame(slice: Buffer): boolean {
  return hasPrefix(slice, PNG_SIGNATURE)
}

function isSupportedDibFrame(slice: Buffer): boolean {
  if (slice.length < 40) return false
  const headerSize = slice.readUInt32LE(0)
  if (headerSize < 40) return false
  if (slice.length < headerSize) return false
  const bitCount = slice.readUInt16LE(14)
  if (bitCount !== 1 && bitCount !== 4 && bitCount !== 8 && bitCount !== 24 && bitCount !== 32) {
    return false
  }
  return slice.readUInt32LE(16) === 0
}

/**
 * Picks the frame that will look best at `targetSize`:
 * the smallest frame that is still at least `targetSize`, otherwise the largest one.
 * Ties prefer PNG frames, then higher bit depth.
 */
export function selectIcoFrame(raw: Buffer, targetSize = 32): IcoFrame | null {
  const entries = readIcoEntries(raw)
  if (!entries) return null

  const usable = entries.filter((entry) => {
    const slice = raw.subarray(entry.offset, entry.offset + entry.bytesInRes)
    return isPngFrame(slice) || isSupportedDibFrame(slice)
  })
  if (usable.length === 0) return null

  /** Tie-breaker for equal edge length: PNG frames first, then the deeper bit depth. */
  const preferPngThenDepth = (a: IcoEntry, b: IcoEntry): number => {
    const aPng = isPngFrame(raw.subarray(a.offset, a.offset + a.bytesInRes)) ? 1 : 0
    const bPng = isPngFrame(raw.subarray(b.offset, b.offset + b.bytesInRes)) ? 1 : 0
    if (aPng !== bPng) return bPng - aPng
    return b.bitCount - a.bitCount
  }
  const byEdgeAscending = (a: IcoEntry, b: IcoEntry): number =>
    a.width !== b.width ? a.width - b.width : preferPngThenDepth(a, b)
  const byEdgeDescending = (a: IcoEntry, b: IcoEntry): number =>
    b.width !== a.width ? b.width - a.width : preferPngThenDepth(a, b)

  const largeEnough = usable.filter((entry) => entry.width >= targetSize).sort(byEdgeAscending)
  // No frame reaches the target: take the largest one, and among equally large frames still
  // take the best-quality one (a plain reverse of `rank` would pick the worst of the ties).
  const chosen = largeEnough[0] ?? [...usable].sort(byEdgeDescending)[0]
  if (!chosen) return null

  const slice = raw.subarray(chosen.offset, chosen.offset + chosen.bytesInRes)
  if (isPngFrame(slice)) {
    return { kind: 'png', width: chosen.width, height: chosen.height, data: slice }
  }
  return { kind: 'dib', width: chosen.width, height: chosen.height, data: slice }
}

function readMaskBit(
  mask: Buffer,
  maskOffset: number,
  maskStride: number,
  x: number,
  row: number,
): boolean {
  const byte = mask[maskOffset + maskStride * row + (x >> 3)]
  if (byte === undefined) return false
  return (byte & (0x80 >> (x & 7))) !== 0
}

function premultiply(b: number, g: number, r: number, a: number, out: Buffer, index: number): void {
  if (a === 255) {
    out[index] = b
    out[index + 1] = g
    out[index + 2] = r
    out[index + 3] = 255
    return
  }
  if (a === 0) {
    out[index] = 0
    out[index + 1] = 0
    out[index + 2] = 0
    out[index + 3] = 0
    return
  }
  out[index] = Math.round((b * a) / 255)
  out[index + 1] = Math.round((g * a) / 255)
  out[index + 2] = Math.round((r * a) / 255)
  out[index + 3] = a
}

/**
 * Decodes a classic `BITMAPINFOHEADER` (BI_RGB) ICO frame into premultiplied BGRA.
 *
 * `nativeImage.createFromBitmap` treats its input as premultiplied (verified against
 * Electron 45.5.0: an unpremultiplied `255,0,0,128` source reads back as `0,0,128,128`),
 * while ICO frames store straight alpha — so the premultiply step is mandatory here.
 */
export function decodeIcoDibToPremultipliedBgra(dib: Buffer): DecodedIcoBitmap | null {
  if (!dib || dib.length < 40) return null
  const headerSize = dib.readUInt32LE(0)
  if (headerSize < 40 || dib.length < headerSize) return null

  const rawWidth = dib.readInt32LE(4)
  const rawHeight = dib.readInt32LE(8)
  const bitCount = dib.readUInt16LE(14)
  const compression = dib.readUInt32LE(16)
  const clrUsed = dib.readUInt32LE(32)

  if (compression !== 0) return null
  if (rawWidth <= 0 || rawWidth > MAX_ICO_EDGE) return null
  const doubledHeight = Math.abs(rawHeight)
  if (doubledHeight <= 0 || doubledHeight % 2 !== 0) return null
  const height = doubledHeight / 2
  if (height <= 0 || height > MAX_ICO_EDGE) return null
  if (bitCount !== 1 && bitCount !== 4 && bitCount !== 8 && bitCount !== 24 && bitCount !== 32) {
    return null
  }

  const width = rawWidth
  const paletteCount = bitCount <= 8 ? (clrUsed > 0 ? clrUsed : 1 << bitCount) : 0
  const paletteOffset = headerSize
  const pixelOffset = paletteOffset + paletteCount * 4
  const stride = (((width * bitCount) + 31) >> 5) << 2
  const maskStride = ((width + 31) >> 5) << 2
  const pixelEnd = pixelOffset + stride * height
  if (pixelEnd > dib.length) return null

  const hasMask = pixelEnd + maskStride * height <= dib.length
  const maskOffset = pixelEnd
  const bottomUp = rawHeight > 0
  const out = Buffer.alloc(width * height * 4)

  let paletteHasAlpha = false
  if (paletteCount > 0) {
    if (paletteOffset + paletteCount * 4 > dib.length) return null
    for (let i = 0; i < paletteCount; i += 1) {
      if (dib[paletteOffset + i * 4 + 3] !== 0) {
        paletteHasAlpha = true
        break
      }
    }
  }

  let alphaIsAllZero = true
  if (bitCount === 32) {
    for (let row = 0; row < height && alphaIsAllZero; row += 1) {
      const rowOffset = pixelOffset + row * stride
      for (let x = 0; x < width; x += 1) {
        if (dib[rowOffset + x * 4 + 3] !== 0) {
          alphaIsAllZero = false
          break
        }
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    const srcRow = bottomUp ? height - 1 - y : y
    const rowOffset = pixelOffset + srcRow * stride
    const outRow = y * width * 4

    for (let x = 0; x < width; x += 1) {
      let b = 0
      let g = 0
      let r = 0
      let a = 255

      if (bitCount === 32) {
        const p = rowOffset + x * 4
        b = dib[p]
        g = dib[p + 1]
        r = dib[p + 2]
        a = alphaIsAllZero
          ? hasMask && readMaskBit(dib, maskOffset, maskStride, x, srcRow) ? 0 : 255
          : dib[p + 3]
      } else if (bitCount === 24) {
        const p = rowOffset + x * 3
        b = dib[p]
        g = dib[p + 1]
        r = dib[p + 2]
        a = hasMask && readMaskBit(dib, maskOffset, maskStride, x, srcRow) ? 0 : 255
      } else {
        let index = 0
        if (bitCount === 8) {
          index = dib[rowOffset + x]
        } else if (bitCount === 4) {
          const byte = dib[rowOffset + (x >> 1)]
          index = x % 2 === 0 ? byte >> 4 : byte & 0x0f
        } else {
          const byte = dib[rowOffset + (x >> 3)]
          index = (byte & (0x80 >> (x & 7))) !== 0 ? 1 : 0
        }
        if (index >= paletteCount) index = 0
        const p = paletteOffset + index * 4
        b = dib[p]
        g = dib[p + 1]
        r = dib[p + 2]
        a = paletteHasAlpha
          ? dib[p + 3]
          : hasMask && readMaskBit(dib, maskOffset, maskStride, x, srcRow) ? 0 : 255
      }

      premultiply(b, g, r, a, out, outRow + x * 4)
    }
  }

  return { width, height, data: out }
}
