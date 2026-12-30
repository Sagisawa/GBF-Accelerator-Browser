import { describe, expect, it } from 'vitest'
import {
  hasGifSignature,
  hasJpegSignature,
  hasPngSignature,
  hasWebpSignature,
  PNG_SIGNATURE_BYTES,
  readGifHeaderDimensions,
  readJpegHeaderDimensions,
  readPngHeaderDimensions,
  readWebpHeaderDimensions,
  scanGifStructure,
  scanStaticPngChunks,
} from '../../src/shared/imageHeaderBytes'

function makeWebpHeader(fourCC: 'VP8X' | 'VP8L' | 'VP8 ', size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  for (let i = 0; i < 4; i += 1) {
    bytes[12 + i] = fourCC.charCodeAt(i)
  }
  return bytes
}

function makeWebpVp8l(width: number, height: number): Uint8Array {
  const bytes = makeWebpHeader('VP8L', 25)
  bytes[20] = 0x2f // VP8L signature byte
  const w = width - 1
  const h = height - 1
  // 14-bit width (bits 0..13) followed by 14-bit height (bits 14..27), little-endian bit packing
  const packed = (w & 0x3fff) | ((h & 0x3fff) << 14)
  bytes[21] = packed & 0xff
  bytes[22] = (packed >> 8) & 0xff
  bytes[23] = (packed >> 16) & 0xff
  bytes[24] = (packed >> 24) & 0xff
  return bytes
}

function makeWebpVp8Lossy(width: number, height: number): Uint8Array {
  const bytes = makeWebpHeader('VP8 ', 30)
  // Lossy VP8 bitstream frame sync code at bytes 23..25
  bytes[23] = 0x9d
  bytes[24] = 0x01
  bytes[25] = 0x2a
  // 14-bit little-endian width/height with upper 2 scale bits masked off by reader
  const w = (width & 0x3fff) | 0x4000
  const h = (height & 0x3fff) | 0x8000
  bytes[26] = w & 0xff
  bytes[27] = (w >> 8) & 0xff
  bytes[28] = h & 0xff
  bytes[29] = (h >> 8) & 0xff
  return bytes
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i)
  }
  out.set(data, 8)
  return out
}

function makeMinimalPng(
  width: number,
  height: number,
  extraChunks: Array<{ type: string; data: Uint8Array }> = [],
): Uint8Array {
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width, false)
  view.setUint32(4, height, false)
  const parts = [
    new Uint8Array(PNG_SIGNATURE_BYTES),
    makePngChunk('IHDR', ihdr),
    ...extraChunks.map((c) => makePngChunk(c.type, c.data)),
    makePngChunk('IDAT', new Uint8Array([1, 2, 3])),
    makePngChunk('IEND', new Uint8Array(0)),
  ]
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

function makeMinimalGif(options?: {
  version?: 'GIF89a' | 'GIF87a'
  width?: number
  height?: number
  frameCount?: number
  frameWidth?: number
  frameHeight?: number
  includeNetscapeLoop?: boolean
  includeGce?: boolean
  includeComment?: boolean
  includeXmpApp?: boolean
  includePlainTextWithGce?: boolean
  lzwMinCodeSize?: number
  omitTrailer?: boolean
  trailingBytes?: Uint8Array
}): Uint8Array {
  const version = options?.version ?? 'GIF89a'
  const width = options?.width ?? 64
  const height = options?.height ?? 48
  const frameCount = options?.frameCount ?? 2
  const frameW = options?.frameWidth ?? width
  const frameH = options?.frameHeight ?? height
  const lzwMin = options?.lzwMinCodeSize ?? 2

  const parts: Uint8Array[] = []
  const ascii = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0))

  // Header + LSD (with 2-color GCT: 6 bytes)
  const lsd = new Uint8Array(7)
  lsd[0] = width & 0xff
  lsd[1] = (width >> 8) & 0xff
  lsd[2] = height & 0xff
  lsd[3] = (height >> 8) & 0xff
  lsd[4] = 0x80 // GCT flag set, size=0 -> 2 colors (6 bytes)
  parts.push(ascii(version), lsd, new Uint8Array([0, 0, 0, 255, 255, 255]))

  if (options?.includeNetscapeLoop) {
    parts.push(
      new Uint8Array([0x21, 0xff, 0x0b]),
      ascii('NETSCAPE2.0'),
      new Uint8Array([0x03, 0x01, 0x00, 0x00, 0x00]),
    )
  }

  if (options?.includeXmpApp) {
    parts.push(
      new Uint8Array([0x21, 0xff, 0x0b]),
      ascii('XMP DataXMP'),
      new Uint8Array([0x04, 0x3c, 0x78, 0x2f, 0x3e, 0x00]),
    )
  }

  if (options?.includeComment) {
    parts.push(new Uint8Array([0x21, 0xfe, 0x05]), ascii('hello'), new Uint8Array([0x00]))
  }

  if (options?.includePlainTextWithGce) {
    // GCE immediately preceding a Plain Text Extension must be stripped along with it
    parts.push(new Uint8Array([0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00]))
    parts.push(
      new Uint8Array([
        0x21, 0x01, 0x0c, 0, 0, 0, 0, 10, 0, 10, 0, 8, 8, 1, 0, 0x02, 0x41, 0x42, 0x00,
      ]),
    )
  }

  for (let i = 0; i < frameCount; i += 1) {
    if (options?.includeGce) {
      parts.push(new Uint8Array([0x21, 0xf9, 0x04, 0x04, 0x05, 0x00, 0x00, 0x00]))
    }
    const imgDesc = new Uint8Array([
      0x2c,
      0x00,
      0x00,
      0x00,
      0x00,
      frameW & 0xff,
      (frameW >> 8) & 0xff,
      frameH & 0xff,
      (frameH >> 8) & 0xff,
      0x00,
      lzwMin,
      0x02,
      0x4c,
      0x01,
      0x00,
    ])
    parts.push(imgDesc)
  }

  if (!options?.omitTrailer) {
    parts.push(new Uint8Array([0x3b]))
  }
  if (options?.trailingBytes) {
    parts.push(options.trailingBytes)
  }

  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

describe('imageHeaderBytes', () => {
  it('reads WebP VP8L (lossless) and VP8 (lossy) dimensions and rejects corrupted bitstreams', () => {
    const vp8l = makeWebpVp8l(320, 180)
    expect(hasWebpSignature(vp8l)).toBe(true)
    expect(readWebpHeaderDimensions(vp8l)).toEqual({ width: 320, height: 180 })

    // Corrupted VP8L magic byte or truncated buffer returns null
    const badVp8l = new Uint8Array(vp8l)
    badVp8l[20] = 0x00
    expect(readWebpHeaderDimensions(badVp8l)).toBeNull()
    expect(readWebpHeaderDimensions(vp8l.subarray(0, 24))).toBeNull()

    const vp8Lossy = makeWebpVp8Lossy(640, 480)
    expect(readWebpHeaderDimensions(vp8Lossy)).toEqual({ width: 640, height: 480 })

    // Corrupted VP8 start code (9d 01 2a) or truncated buffer returns null
    const badVp8 = new Uint8Array(vp8Lossy)
    badVp8[24] = 0xff
    expect(readWebpHeaderDimensions(badVp8)).toBeNull()
    expect(readWebpHeaderDimensions(vp8Lossy.subarray(0, 29))).toBeNull()
  })

  it('validates PNG signatures, detects APNG chunks (fcTL/fdAT), and rejects malformed chunk layouts', () => {
    const staticPng = makeMinimalPng(96, 64, [
      { type: 'tEXt', data: new Uint8Array([0x61, 0x00, 0x62]) },
    ])
    expect(hasPngSignature(staticPng)).toBe(true)
    expect(readPngHeaderDimensions(staticPng)).toEqual({ width: 96, height: 64 })

    const scanned = scanStaticPngChunks(staticPng)
    expect(scanned.ok).toBe(true)
    if (scanned.ok) {
      expect(scanned.dims).toEqual({ width: 96, height: 64 })
      expect(scanned.isAnimated).toBe(false)
      // Essential ranges keep IHDR + IDAT + IEND and skip tEXt
      expect(scanned.essentialChunkRanges).toHaveLength(3)
    }

    // fcTL / fdAT animation chunks flag isAnimated even without acTL
    const fctlPng = makeMinimalPng(64, 64, [{ type: 'fcTL', data: new Uint8Array(4) }])
    const fctlScanned = scanStaticPngChunks(fctlPng)
    expect(fctlScanned.ok && fctlScanned.isAnimated).toBe(true)

    // Duplicate IHDR or truncated IEND fails closed
    const dupIhdr = makeMinimalPng(64, 64, [{ type: 'IHDR', data: new Uint8Array(13) }])
    expect(scanStaticPngChunks(dupIhdr)).toEqual({ ok: false })
    expect(scanStaticPngChunks(staticPng.subarray(0, staticPng.length - 4))).toEqual({ ok: false })
  })

  it('reads JPEG SOF dimensions across padding bytes and rejects truncated or garbage segments', () => {
    // Valid JPEG with APP0 segment + 0xFF marker padding + SOF2 progressive frame (192x108)
    const validJpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xff, 0xc2, 0x00, 0x0b, 0x08,
      0x00, 0x6c, // height = 108
      0x00, 0xc0, // width = 192
      0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9,
    ])
    expect(hasJpegSignature(validJpeg)).toBe(true)
    expect(readJpegHeaderDimensions(validJpeg)).toEqual({ width: 192, height: 108 })

    // Garbage byte between markers or truncated segment fails closed
    const garbageJpeg = new Uint8Array([0xff, 0xd8, 0x00, 0xc0, 0x00, 0x0b, 0x08, 0, 10, 0, 10])
    expect(readJpegHeaderDimensions(garbageJpeg)).toBeNull()
    expect(readJpegHeaderDimensions(validJpeg.subarray(0, 14))).toBeNull()
  })

  it('validates GIF87a/GIF89a streams, strips non-essential extensions/trailing data, and enforces bounds', () => {
    const cleanGif = makeMinimalGif({
      width: 120,
      height: 90,
      frameCount: 2,
      includeNetscapeLoop: true,
      includeGce: true,
    })
    const bloatedGif = makeMinimalGif({
      width: 120,
      height: 90,
      frameCount: 2,
      includeNetscapeLoop: true,
      includeGce: true,
      includeComment: true,
      includeXmpApp: true,
      includePlainTextWithGce: true,
      trailingBytes: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
    })
    expect(hasGifSignature(bloatedGif)).toBe(true)
    expect(readGifHeaderDimensions(bloatedGif)).toEqual({ width: 120, height: 90 })

    const scanned = scanGifStructure(bloatedGif, { maxDimension: 512, maxFrames: 120 })
    expect(scanned.ok).toBe(true)
    if (scanned.ok) {
      expect(scanned.dims).toEqual({ width: 120, height: 90 })
      expect(scanned.maxExtentWidth).toBe(120)
      expect(scanned.maxExtentHeight).toBe(90)
      expect(scanned.frameCount).toBe(2)
      expect(scanned.isAnimated).toBe(true)
      const reconstructed = Uint8Array.from(
        scanned.essentialBlockRanges.flatMap((r) => Array.from(bloatedGif.subarray(r.start, r.end))),
      )
      expect(reconstructed).toEqual(cleanGif)
    }

    // Single-frame GIF87a reports isAnimated: false
    const staticGif = makeMinimalGif({ version: 'GIF87a', width: 64, height: 64, frameCount: 1 })
    const staticScan = scanGifStructure(staticGif, { maxDimension: 512, maxFrames: 120 })
    expect(staticScan.ok && !staticScan.isAnimated && staticScan.frameCount === 1).toBe(true)

    // Spoofed NETSCAPE2.0 extension carrying extra smuggled data sub-blocks is stripped
    const spoofedNetscapeGif = (() => {
      const base = makeMinimalGif({ width: 32, height: 32, frameCount: 2 })
      const smuggledExt = Uint8Array.from([
        0x21, 0xff, 0x0b,
        ...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)),
        0x03, 0x01, 0x00, 0x00,
        0x06, 0x73, 0x65, 0x63, 0x72, 0x65, 0x74, // extra smuggled sub-block ("secret")
        0x00,
      ])
      // Insert right after header + LSD + 6-byte GCT (offset 19)
      const combined = new Uint8Array(base.length + smuggledExt.length)
      combined.set(base.subarray(0, 19), 0)
      combined.set(smuggledExt, 19)
      combined.set(base.subarray(19), 19 + smuggledExt.length)
      return { base, combined }
    })()
    const spoofScan = scanGifStructure(spoofedNetscapeGif.combined, {
      maxDimension: 512,
      maxFrames: 120,
    })
    expect(spoofScan.ok).toBe(true)
    if (spoofScan.ok) {
      const stripped = Uint8Array.from(
        spoofScan.essentialBlockRanges.flatMap((r) =>
          Array.from(spoofedNetscapeGif.combined.subarray(r.start, r.end)),
        ),
      )
      expect(stripped).toEqual(spoofedNetscapeGif.base)
    }

    // Oversized logical screen, oversized sub-frame, and excessive frames return distinct reasons
    expect(
      scanGifStructure(makeMinimalGif({ width: 600, height: 100 }), {
        maxDimension: 512,
        maxFrames: 120,
      }),
    ).toEqual({ ok: false, reason: 'dimensionsExceeded' })
    expect(
      scanGifStructure(makeMinimalGif({ width: 100, height: 100, frameWidth: 600 }), {
        maxDimension: 512,
        maxFrames: 120,
      }),
    ).toEqual({ ok: false, reason: 'dimensionsExceeded' })
    expect(
      scanGifStructure(makeMinimalGif({ frameCount: 5 }), { maxDimension: 512, maxFrames: 4 }),
    ).toEqual({ ok: false, reason: 'tooManyFrames' })

    // Invalid LZW code size, missing trailer, 0 frames, and truncated streams fail closed
    expect(scanGifStructure(makeMinimalGif({ lzwMinCodeSize: 9 }))).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(scanGifStructure(makeMinimalGif({ omitTrailer: true }))).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(scanGifStructure(makeMinimalGif({ frameCount: 0 }))).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(scanGifStructure(cleanGif.subarray(0, cleanGif.length - 5))).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })
})
