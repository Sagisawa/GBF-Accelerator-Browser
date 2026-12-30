/**
 * Pure, runtime-agnostic (`Uint8Array`) image header dimension readers and PNG chunk scanner.
 *
 * Shared between main-process byte validators (`quickSiteFaviconIco.ts`,
 * `floatingBallImageBytes.ts`) and renderer-side upload pre-flight (`floatingBallImagePrep.ts`)
 * so binary format parsing lives in a single source of truth without pulling Node `Buffer` or
 * Electron APIs into renderer bundles.
 */

export interface ImageDimensions {
  width: number
  height: number
}

export interface ByteRange {
  start: number
  end: number
}

export type ScanStaticPngResult =
  | {
      ok: true
      dims: ImageDimensions
      isAnimated: boolean
      essentialChunkRanges: ByteRange[]
    }
  | { ok: false }

export interface ScanGifOptions {
  maxDimension?: number
  maxFrames?: number
}

export type ScanGifResult =
  | {
      ok: true
      dims: ImageDimensions
      maxExtentWidth: number
      maxExtentHeight: number
      frameCount: number
      isAnimated: boolean
      essentialBlockRanges: ByteRange[]
    }
  | { ok: false; reason: 'invalid' | 'dimensionsExceeded' | 'tooManyFrames' }

export const PNG_SIGNATURE_BYTES: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const ESSENTIAL_STATIC_PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'])
const APNG_CHUNK_TYPES = new Set(['acTL', 'fcTL', 'fdAT'])
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  )
}

function readUInt16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!
}

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function readUInt24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)
}

function matchAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false
  }
  return true
}

function isAsciiChunkType(bytes: Uint8Array, offset: number): boolean {
  for (let i = 0; i < 4; i += 1) {
    const byte = bytes[offset + i]!
    const isUpper = byte >= 0x41 && byte <= 0x5a
    const isLower = byte >= 0x61 && byte <= 0x7a
    if (!isUpper && !isLower) return false
  }
  return true
}

export function hasPngSignature(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < PNG_SIGNATURE_BYTES.length) return false
  for (let i = 0; i < PNG_SIGNATURE_BYTES.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE_BYTES[i]) return false
  }
  return true
}

export function hasJpegSignature(bytes: Uint8Array): boolean {
  return Boolean(bytes && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
}

export function hasWebpSignature(bytes: Uint8Array): boolean {
  return Boolean(bytes && bytes.length >= 12 && matchAscii(bytes, 0, 'RIFF') && matchAscii(bytes, 8, 'WEBP'))
}

export function hasGifSignature(bytes: Uint8Array): boolean {
  return Boolean(
    bytes &&
      bytes.length >= 6 &&
      (matchAscii(bytes, 0, 'GIF89a') || matchAscii(bytes, 0, 'GIF87a')),
  )
}

/**
 * Reads logical screen dimensions from a GIF87a/GIF89a header in pure JS.
 */
export function readGifHeaderDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (!bytes || bytes.length < 10 || !hasGifSignature(bytes)) return null
  return {
    width: readUInt16LE(bytes, 6),
    height: readUInt16LE(bytes, 8),
  }
}

/**
 * Reads dimensions from a PNG `IHDR` chunk in pure JS. Returns `null` when the bytes do not
 * start with a valid PNG signature and `IHDR` header.
 */
export function readPngHeaderDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (!bytes || bytes.length < 24) return null
  if (!hasPngSignature(bytes)) return null
  if (!matchAscii(bytes, 12, 'IHDR')) return null
  return {
    width: readUInt32BE(bytes, 16),
    height: readUInt32BE(bytes, 20),
  }
}

/**
 * Scans JPEG markers for a `SOFn` frame header and reads its dimensions. Every segment length
 * is bounds-checked, and standalone markers (SOI/EOI/RST/TEM) are skipped without consuming a
 * length field.
 */
export function readJpegHeaderDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    let markerOffset = offset + 1
    while (markerOffset < bytes.length && bytes[markerOffset] === 0xff) {
      markerOffset += 1
    }
    if (markerOffset >= bytes.length) return null
    const marker = bytes[markerOffset]!
    offset = markerOffset + 1
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (offset + 2 > bytes.length) return null
    const segmentLength = readUInt16BE(bytes, offset)
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) return null
      return {
        height: readUInt16BE(bytes, offset + 3),
        width: readUInt16BE(bytes, offset + 5),
      }
    }
    offset += segmentLength
  }
  return null
}

/**
 * Reads dimensions from a WebP container (`VP8X`, `VP8L`, or `VP8 ` bitstream header).
 */
export function readWebpHeaderDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (!bytes || bytes.length < 16 || !hasWebpSignature(bytes)) return null
  if (matchAscii(bytes, 12, 'VP8X')) {
    if (bytes.length < 30) return null
    return {
      width: readUInt24LE(bytes, 24) + 1,
      height: readUInt24LE(bytes, 27) + 1,
    }
  }
  if (matchAscii(bytes, 12, 'VP8L')) {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null
    const b0 = bytes[21]!
    const b1 = bytes[22]!
    const b2 = bytes[23]!
    const b3 = bytes[24]!
    return {
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    }
  }
  if (matchAscii(bytes, 12, 'VP8 ')) {
    if (bytes.length < 30) return null
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null
    return {
      width: readUInt16LE(bytes, 26) & 0x3fff,
      height: readUInt16LE(bytes, 28) & 0x3fff,
    }
  }
  return null
}

/**
 * Strictly walks PNG chunk boundaries (`IHDR` first, valid ASCII chunk types, bounded lengths,
 * `IDAT` before `IEND`), records the byte ranges of essential static chunks
 * (`IHDR`, `PLTE`, `tRNS`, `IDAT`, `IEND`), and flags whether APNG animation chunks
 * (`acTL`/`fcTL`/`fdAT`) are present.
 */
export function scanStaticPngChunks(bytes: Uint8Array): ScanStaticPngResult {
  if (!bytes || bytes.length < 33 || !hasPngSignature(bytes)) {
    return { ok: false }
  }
  const dims = readPngHeaderDimensions(bytes)
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return { ok: false }
  }

  const essentialChunkRanges: ByteRange[] = []
  let offset = 8
  let chunkIndex = 0
  let hasIdat = false
  let hasIend = false
  let isAnimated = false

  while (offset + 12 <= bytes.length) {
    const length = readUInt32BE(bytes, offset)
    if (length > 0x7fffffff || offset + 12 + length > bytes.length) {
      return { ok: false }
    }
    if (!isAsciiChunkType(bytes, offset + 4)) {
      return { ok: false }
    }
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!,
    )
    const chunkEnd = offset + 12 + length

    if (chunkIndex === 0) {
      if (type !== 'IHDR' || length !== 13) return { ok: false }
    } else if (type === 'IHDR') {
      return { ok: false }
    }

    if (APNG_CHUNK_TYPES.has(type)) {
      isAnimated = true
    }

    if (type === 'IDAT') {
      hasIdat = true
    }

    if (type === 'IEND') {
      if (length !== 0 || !hasIdat) return { ok: false }
      essentialChunkRanges.push({ start: offset, end: chunkEnd })
      hasIend = true
      break
    }

    if (ESSENTIAL_STATIC_PNG_CHUNKS.has(type)) {
      essentialChunkRanges.push({ start: offset, end: chunkEnd })
    }

    offset = chunkEnd
    chunkIndex += 1
  }

  if (!hasIdat || !hasIend) {
    return { ok: false }
  }

  return {
    ok: true,
    dims,
    isAnimated,
    essentialChunkRanges,
  }
}

/**
 * Strictly walks a GIF87a/GIF89a stream block-by-block to its `0x3B` trailer, validates
 * logical-screen and per-frame dimensions, color tables, LZW code sizes, sub-block framing,
 * and frame count, and records byte ranges of essential blocks (header + LSD + GCT, image
 * descriptors + LZW data, valid Graphic Control Extensions tied to image frames, and
 * `NETSCAPE2.0`/`ANIMEXTS1.0` loop Application Extensions) while stripping comments, plain-text
 * extensions, unknown application metadata (e.g. XMP/Adobe), and trailing bytes after `0x3B`.
 */
export function scanGifStructure(
  bytes: Uint8Array,
  options?: ScanGifOptions,
): ScanGifResult {
  if (!bytes || bytes.length < 14 || !hasGifSignature(bytes)) {
    return { ok: false, reason: 'invalid' }
  }

  const width = readUInt16LE(bytes, 6)
  const height = readUInt16LE(bytes, 8)
  if (width <= 0 || height <= 0) {
    return { ok: false, reason: 'invalid' }
  }
  const maxDim = options?.maxDimension
  if (maxDim !== undefined && (width > maxDim || height > maxDim)) {
    return { ok: false, reason: 'dimensionsExceeded' }
  }

  const packed = bytes[10]!
  const gctFlag = (packed & 0x80) !== 0
  const gctBytes = gctFlag ? 3 * (1 << ((packed & 0x07) + 1)) : 0
  const headerEnd = 13 + gctBytes
  if (headerEnd >= bytes.length) {
    return { ok: false, reason: 'invalid' }
  }

  const essentialBlockRanges: ByteRange[] = [{ start: 0, end: headerEnd }]
  const pushRange = (start: number, end: number): void => {
    const prev = essentialBlockRanges[essentialBlockRanges.length - 1]
    if (prev && prev.end === start) {
      prev.end = end
      return
    }
    essentialBlockRanges.push({ start, end })
  }

  let offset = headerEnd
  let frameCount = 0
  let maxExtentWidth = width
  let maxExtentHeight = height
  let hasTrailer = false
  let pendingGceRange: ByteRange | null = null

  while (offset < bytes.length) {
    const introducer = bytes[offset]!

    if (introducer === 0x3b) {
      pendingGceRange = null
      pushRange(offset, offset + 1)
      hasTrailer = true
      break
    }

    if (introducer === 0x2c) {
      const blockStart = offset
      if (offset + 10 > bytes.length) {
        return { ok: false, reason: 'invalid' }
      }
      const frameW = readUInt16LE(bytes, offset + 5)
      const frameH = readUInt16LE(bytes, offset + 7)
      if (frameW <= 0 || frameH <= 0) {
        return { ok: false, reason: 'invalid' }
      }
      if (maxDim !== undefined && (frameW > maxDim || frameH > maxDim)) {
        return { ok: false, reason: 'dimensionsExceeded' }
      }
      if (frameW > maxExtentWidth) maxExtentWidth = frameW
      if (frameH > maxExtentHeight) maxExtentHeight = frameH

      frameCount += 1
      if (options?.maxFrames !== undefined && frameCount > options.maxFrames) {
        return { ok: false, reason: 'tooManyFrames' }
      }

      const imgPacked = bytes[offset + 9]!
      const lctFlag = (imgPacked & 0x80) !== 0
      const lctBytes = lctFlag ? 3 * (1 << ((imgPacked & 0x07) + 1)) : 0
      let pos = offset + 10 + lctBytes
      if (pos >= bytes.length) {
        return { ok: false, reason: 'invalid' }
      }

      const lzwMinCodeSize = bytes[pos]!
      if (lzwMinCodeSize < 2 || lzwMinCodeSize > 8) {
        return { ok: false, reason: 'invalid' }
      }
      pos += 1

      let sawTerminator = false
      while (pos < bytes.length) {
        const subLen = bytes[pos]!
        pos += 1
        if (subLen === 0) {
          sawTerminator = true
          break
        }
        if (pos + subLen > bytes.length) {
          return { ok: false, reason: 'invalid' }
        }
        pos += subLen
      }
      if (!sawTerminator) {
        return { ok: false, reason: 'invalid' }
      }

      if (pendingGceRange) {
        pushRange(pendingGceRange.start, pendingGceRange.end)
        pendingGceRange = null
      }
      pushRange(blockStart, pos)
      offset = pos
      continue
    }

    if (introducer === 0x21) {
      const blockStart = offset
      if (offset + 2 > bytes.length) {
        return { ok: false, reason: 'invalid' }
      }
      const label = bytes[offset + 1]!
      let pos = offset + 2
      const firstSubLen = pos < bytes.length ? bytes[pos]! : -1
      const firstSubStart = pos + 1
      let subBlockCount = 0
      let sawTerminator = false

      while (pos < bytes.length) {
        const subLen = bytes[pos]!
        pos += 1
        if (subLen === 0) {
          sawTerminator = true
          break
        }
        if (pos + subLen > bytes.length) {
          return { ok: false, reason: 'invalid' }
        }
        subBlockCount += 1
        pos += subLen
      }
      if (!sawTerminator) {
        return { ok: false, reason: 'invalid' }
      }

      if (label === 0xf9) {
        if (subBlockCount !== 1 || firstSubLen !== 4) {
          return { ok: false, reason: 'invalid' }
        }
        pendingGceRange = { start: blockStart, end: pos }
      } else if (label === 0xff) {
        // Keep only strict 19-byte Netscape/AnimExts looping extensions (`03 01 <lo> <hi> 00`)
        // so spoofed headers cannot smuggle arbitrary data sub-blocks through sanitization.
        const secondSubOffset = firstSubStart + 11
        if (
          subBlockCount === 2 &&
          pos - blockStart === 19 &&
          firstSubLen === 11 &&
          (matchAscii(bytes, firstSubStart, 'NETSCAPE2.0') ||
            matchAscii(bytes, firstSubStart, 'ANIMEXTS1.0')) &&
          bytes[secondSubOffset] === 3 &&
          bytes[secondSubOffset + 1] === 1
        ) {
          pushRange(blockStart, pos)
        }
      } else if (label === 0x01) {
        // Plain Text Extensions are stripped; drop any Graphic Control Extension bound to them.
        pendingGceRange = null
      }

      offset = pos
      continue
    }

    return { ok: false, reason: 'invalid' }
  }

  if (!hasTrailer || frameCount === 0) {
    return { ok: false, reason: 'invalid' }
  }

  return {
    ok: true,
    dims: { width, height },
    maxExtentWidth,
    maxExtentHeight,
    frameCount,
    isAnimated: frameCount > 1,
    essentialBlockRanges,
  }
}
