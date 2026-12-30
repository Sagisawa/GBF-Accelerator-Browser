import { describe, expect, it } from 'vitest'
import {
  hasJpegSignature,
  hasPngSignature,
  hasWebpSignature,
  PNG_SIGNATURE_BYTES,
  readJpegHeaderDimensions,
  readPngHeaderDimensions,
  readWebpHeaderDimensions,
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
})
