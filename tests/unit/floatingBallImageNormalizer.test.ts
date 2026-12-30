import zlib from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'

interface FakeNativeImage {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  crop(rect: { x: number; y: number; width: number; height: number }): FakeNativeImage
  resize(options: { width?: number; height?: number; quality?: string }): FakeNativeImage
  toBitmap(): Buffer
  toPNG(): Buffer
  toJPEG(quality: number): Buffer
}

const { nativeImageState, nativeImageMock } = vi.hoisted(() => {
  const state = {
    cropCalls: [] as Array<{ x: number; y: number; width: number; height: number }>,
    resizeCalls: [] as Array<{ width?: number; height?: number; quality?: string }>,
    jpegQualities: [] as number[],
    nextWidth: 128,
    nextHeight: 128,
    transparent: false,
    omitToBitmap: false,
    pngSizeByEdge: null as null | ((edge: number) => number),
    jpegSizeByQuality: null as null | ((quality: number, edge: number) => number),
    forceEmpty: false,
  }

  const makeFakeImage = (width: number, height: number): FakeNativeImage => ({
    isEmpty: () => state.forceEmpty || width <= 0 || height <= 0,
    getSize: () => ({ width, height }),
    crop(rect) {
      state.cropCalls.push(rect)
      return makeFakeImage(rect.width, rect.height)
    },
    resize(options) {
      state.resizeCalls.push(options)
      return makeFakeImage(options.width ?? width, options.height ?? height)
    },
    toBitmap() {
      const buf = Buffer.alloc(width * height * 4, 255)
      if (state.transparent && buf.length >= 4) {
        buf[3] = 128
      }
      return buf
    },
    toPNG() {
      const len = state.pngSizeByEdge ? state.pngSizeByEdge(Math.max(width, height)) : 128
      const out = Buffer.alloc(Math.max(24, len), 0x41)
      // Write valid PNG signature + IHDR so outputs are structurally realistic
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out, 0)
      out.writeUInt32BE(13, 8)
      out.write('IHDR', 12, 'ascii')
      out.writeUInt32BE(width, 16)
      out.writeUInt32BE(height, 20)
      return out
    },
    toJPEG(quality: number) {
      state.jpegQualities.push(quality)
      const len = state.jpegSizeByQuality
        ? state.jpegSizeByQuality(quality, Math.max(width, height))
        : 96
      const out = Buffer.alloc(Math.max(16, len), 0x22)
      out[0] = 0xff
      out[1] = 0xd8
      out[2] = 0xff
      out[3] = 0xc0
      out.writeUInt16BE(11, 4)
      out[6] = 8
      out.writeUInt16BE(height, 7)
      out.writeUInt16BE(width, 9)
      return out
    },
  })

  return {
    nativeImageState: state,
    nativeImageMock: {
      createFromBuffer: vi.fn((_buf: Buffer) => {
        const img = makeFakeImage(state.nextWidth, state.nextHeight)
        if (state.omitToBitmap) {
          const { toBitmap: _omit, ...withoutBitmap } = img
          return withoutBitmap as unknown as FakeNativeImage
        }
        return img
      }),
    },
  }
})

vi.mock('electron', () => ({
  nativeImage: nativeImageMock,
}))

import {
  hashFloatingBallIconImage,
  isValidFloatingBallIconDataUrlBytes,
  parseFloatingBallIconDataUrl,
  sanitizeFloatingBallStateIconBytes,
  stripNonEssentialPngChunks,
} from '../../src/main/floatingBallImageBytes'
import {
  normalizeFloatingBallIconDataUrl,
  normalizeFloatingBallImageBuffer,
  normalizeFloatingBallStateImages,
} from '../../src/main/floatingBallImageNormalizer'
import {
  createDefaultFloatingBallState,
  FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES,
} from '../../src/shared/floatingBall'

function makePngBytes(
  width: number,
  height: number,
  extraChunks: Array<{ type: string; data: Buffer }> = [],
  trailingBytes?: Buffer,
): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)])
  }
  const raw = Buffer.alloc(1 + 4)
  const parts: Buffer[] = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extraChunks.map((c) => chunk(c.type, c.data)),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]
  if (trailingBytes) parts.push(trailingBytes)
  return Buffer.concat(parts)
}

function makeJpegBytes(width: number, height: number): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ])
}

afterEach(() => {
  nativeImageState.cropCalls.length = 0
  nativeImageState.resizeCalls.length = 0
  nativeImageState.jpegQualities.length = 0
  nativeImageState.nextWidth = 128
  nativeImageState.nextHeight = 128
  nativeImageState.transparent = false
  nativeImageState.omitToBitmap = false
  nativeImageState.pngSizeByEdge = null
  nativeImageState.jpegSizeByQuality = null
  nativeImageState.forceEmpty = false
  vi.clearAllMocks()
})

describe('floatingBallImageNormalizer & floatingBallImageBytes', () => {
  it('crops rectangular PNG/JPEG to centered 1:1 square, caps at 256px, and avoids upscaling small icons', () => {
    // 512x320 PNG -> centered 320x320 crop at x=96,y=0 -> resized to 256x256
    nativeImageState.nextWidth = 512
    nativeImageState.nextHeight = 320
    const res = normalizeFloatingBallImageBuffer(makePngBytes(512, 320))
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    }
    expect(nativeImageState.cropCalls).toEqual([{ x: 96, y: 0, width: 320, height: 320 }])
    expect(nativeImageState.resizeCalls).toEqual([{ width: 256, height: 256, quality: 'best' }])

    // 64x64 JPEG stays at 64x64 without unnecessary upscaling
    nativeImageState.cropCalls.length = 0
    nativeImageState.resizeCalls.length = 0
    nativeImageState.nextWidth = 64
    nativeImageState.nextHeight = 64
    const smallRes = normalizeFloatingBallImageBuffer(makeJpegBytes(64, 64))
    expect(smallRes.ok).toBe(true)
    expect(nativeImageState.cropCalls).toEqual([])
    expect(nativeImageState.resizeCalls).toEqual([])
  })

  it('falls back to JPEG for oversized opaque PNGs and steps down PNG resolution for transparent images', () => {
    // Opaque image whose 256px PNG exceeds 96 KB -> converts to JPEG quality 86
    nativeImageState.nextWidth = 256
    nativeImageState.nextHeight = 256
    nativeImageState.transparent = false
    nativeImageState.pngSizeByEdge = () => 110 * 1024
    nativeImageState.jpegSizeByQuality = (q) => (q === 86 ? 24 * 1024 : 16 * 1024)

    const opaqueRes = normalizeFloatingBallImageBuffer(makePngBytes(256, 256))
    expect(opaqueRes.ok).toBe(true)
    if (opaqueRes.ok) {
      expect(opaqueRes.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true)
    }
    expect(nativeImageState.jpegQualities).toEqual([86])

    // Transparent image whose 256px & 192px PNGs exceed 96 KB -> steps down to 144px PNG, never JPEG
    nativeImageState.jpegQualities.length = 0
    nativeImageState.resizeCalls.length = 0
    nativeImageState.transparent = true
    nativeImageState.pngSizeByEdge = (edge) => (edge > 144 ? 105 * 1024 : 52 * 1024)

    const alphaRes = normalizeFloatingBallImageBuffer(makePngBytes(256, 256))
    expect(alphaRes.ok).toBe(true)
    if (alphaRes.ok) {
      expect(alphaRes.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    }
    expect(nativeImageState.jpegQualities).toEqual([])
    expect(nativeImageState.resizeCalls.map((r) => r.width)).toEqual([192, 144])

    // Missing toBitmap conservatively treats image as transparent (never flattens onto black JPEG)
    nativeImageState.jpegQualities.length = 0
    nativeImageState.resizeCalls.length = 0
    nativeImageState.transparent = false
    nativeImageState.omitToBitmap = true
    nativeImageState.pngSizeByEdge = (edge) => (edge > 64 ? 105 * 1024 : 24 * 1024)

    const safeAlphaRes = normalizeFloatingBallImageBuffer(makePngBytes(256, 256))
    expect(safeAlphaRes.ok).toBe(true)
    if (safeAlphaRes.ok) {
      expect(safeAlphaRes.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    }
    expect(nativeImageState.jpegQualities).toEqual([])
  })

  it('rejects oversized buffers, unsupported formats (SVG/WebP), malformed GIFs, and bomb headers', () => {
    expect(normalizeFloatingBallImageBuffer(new Uint8Array(0))).toEqual({
      ok: false,
      reason: 'invalidImage',
    })
    expect(
      normalizeFloatingBallImageBuffer(
        new Uint8Array(FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES + 1),
      ),
    ).toEqual({
      ok: false,
      reason: 'tooLarge',
    })

    // Raw SVG and WebP payloads are rejected before nativeImage sees them; truncated GIF fails closed
    expect(normalizeFloatingBallImageBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toEqual({
      ok: false,
      reason: 'unsupportedFormat',
    })
    const fakeWebp = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00', 'binary')
    expect(normalizeFloatingBallImageBuffer(fakeWebp)).toEqual({
      ok: false,
      reason: 'unsupportedFormat',
    })
    expect(normalizeFloatingBallImageBuffer(Buffer.from('GIF89a\x01\x00\x01\x00', 'binary'))).toEqual({
      ok: false,
      reason: 'invalidImage',
    })

    // PNG IHDR decompression bomb (4096x4096) rejected before nativeImage.createFromBuffer
    expect(normalizeFloatingBallImageBuffer(makePngBytes(4096, 4096))).toEqual({
      ok: false,
      reason: 'invalidImage',
    })
    // JPEG SOF0 bomb (3000x3000) rejected before nativeImage.createFromBuffer
    expect(normalizeFloatingBallImageBuffer(makeJpegBytes(3000, 3000))).toEqual({
      ok: false,
      reason: 'invalidImage',
    })
    expect(nativeImageMock.createFromBuffer).not.toHaveBeenCalled()
  })

  it('validates data URL byte headers, hashes deterministically, and purifies imported/loaded states', () => {
    const pngDataUrl = `data:image/png;base64,${makePngBytes(64, 64).toString('base64')}`
    const jpegDataUrl = `data:image/jpeg;base64,${makeJpegBytes(64, 64).toString('base64')}`
    const oversizedPersistedPng = `data:image/png;base64,${makePngBytes(512, 512).toString('base64')}`
    const oversizedPersistedJpeg = `data:image/jpeg;base64,${makeJpegBytes(512, 512).toString('base64')}`
    const persistedApng = `data:image/png;base64,${makePngBytes(64, 64, [{ type: 'acTL', data: Buffer.alloc(8) }]).toString('base64')}`
    const mismatchedDataUrl = `data:image/png;base64,${makeJpegBytes(64, 64).toString('base64')}`
    const bombDataUrl = `data:image/png;base64,${makePngBytes(4096, 4096).toString('base64')}`

    expect(parseFloatingBallIconDataUrl(pngDataUrl)?.mime).toBe('image/png')
    expect(parseFloatingBallIconDataUrl(jpegDataUrl)?.mime).toBe('image/jpeg')
    expect(parseFloatingBallIconDataUrl(mismatchedDataUrl)).toBeNull()
    expect(parseFloatingBallIconDataUrl(bombDataUrl)).toBeNull()
    expect(isValidFloatingBallIconDataUrlBytes(pngDataUrl)).toBe(true)
    expect(isValidFloatingBallIconDataUrlBytes(jpegDataUrl)).toBe(true)
    expect(isValidFloatingBallIconDataUrlBytes(oversizedPersistedPng)).toBe(false)
    expect(isValidFloatingBallIconDataUrlBytes(oversizedPersistedJpeg)).toBe(false)
    expect(isValidFloatingBallIconDataUrlBytes(persistedApng)).toBe(false)
    expect(isValidFloatingBallIconDataUrlBytes(mismatchedDataUrl)).toBe(false)

    // Explicit config import still accepts >256px PNGs and scales them down via nativeImage
    nativeImageState.nextWidth = 512
    nativeImageState.nextHeight = 512
    expect(normalizeFloatingBallIconDataUrl(oversizedPersistedPng)).toMatch(
      /^data:image\/png;base64,/,
    )
    expect(nativeImageState.resizeCalls).toEqual([{ width: 256, height: 256, quality: 'best' }])
    nativeImageState.resizeCalls.length = 0
    nativeImageMock.createFromBuffer.mockClear()

    const hashA = hashFloatingBallIconImage(pngDataUrl)
    const hashB = hashFloatingBallIconImage(pngDataUrl)
    expect(hashA).toMatch(/^[0-9a-f]{16}$/)
    expect(hashA).toBe(hashB)
    expect(hashA).not.toBe(hashFloatingBallIconImage(jpegDataUrl))

    // Pure-byte startup sanitization drops tampered payloads without invoking nativeImage
    const baseState = createDefaultFloatingBallState()
    const loaded = sanitizeFloatingBallStateIconBytes({
      ...baseState,
      balls: [
        { ...baseState.balls[0]!, id: 'good', iconImage: pngDataUrl },
        { ...baseState.balls[0]!, id: 'bad', iconImage: mismatchedDataUrl },
      ],
    })
    expect(loaded.balls[0]?.iconImage).toBe(pngDataUrl)
    expect(loaded.balls[1]?.iconImage).toBeUndefined()
    expect(nativeImageMock.createFromBuffer).not.toHaveBeenCalled()

    // Full import normalization re-encodes valid icons and drops invalid ones
    nativeImageState.nextWidth = 64
    nativeImageState.nextHeight = 64
    expect(normalizeFloatingBallIconDataUrl(mismatchedDataUrl)).toBe('')
    const normalized = normalizeFloatingBallStateImages({
      ...baseState,
      balls: [
        { ...baseState.balls[0]!, id: 'good', icon: 'flame', iconImage: pngDataUrl },
        { ...baseState.balls[0]!, id: 'bad', iconImage: mismatchedDataUrl },
      ],
    })
    expect(normalized.balls[0]?.iconImage?.startsWith('data:image/png;base64,')).toBe(true)
    expect(normalized.balls[0]?.icon).toBeUndefined()
    expect(normalized.balls[1]?.iconImage).toBeUndefined()
  })

  it('strips ancillary PNG chunks & trailing bytes, detects APNG, and preserves lossless PNGs and aspect ratio when preserveAspect is true', () => {
    const cleanPng = makePngBytes(96, 72, [
      { type: 'PLTE', data: Buffer.from([255, 0, 0, 0, 255, 0]) },
      { type: 'tRNS', data: Buffer.from([255, 0]) },
    ])
    const bloatedPng = makePngBytes(
      96,
      72,
      [
        { type: 'PLTE', data: Buffer.from([255, 0, 0, 0, 255, 0]) },
        { type: 'tRNS', data: Buffer.from([255, 0]) },
        { type: 'tEXt', data: Buffer.from('Software\0TestMetadataPayload') },
      ],
      Buffer.from('trailing-garbage'),
    )
    const stripped = stripNonEssentialPngChunks(bloatedPng)
    expect(stripped.ok).toBe(true)
    if (stripped.ok) {
      expect(stripped.isAnimated).toBe(false)
      expect(stripped.buffer.equals(cleanPng)).toBe(true)
    }

    // APNG with acTL chunk is flagged as animated
    const apng = makePngBytes(64, 64, [{ type: 'acTL', data: Buffer.alloc(8) }])
    const strippedApng = stripNonEssentialPngChunks(apng)
    expect(strippedApng.ok).toBe(true)
    if (strippedApng.ok) {
      expect(strippedApng.isAnimated).toBe(true)
    }

    // Truncated PNG is rejected
    expect(stripNonEssentialPngChunks(cleanPng.subarray(0, 20))).toEqual({ ok: false })

    // Direct lossless pass-through for <= 256px static PNG with preserveAspect: true
    // returns exact metadata-stripped bytes without crop/resize/toPNG re-encoding
    nativeImageState.nextWidth = 96
    nativeImageState.nextHeight = 72
    nativeImageState.pngSizeByEdge = () => 110 * 1024 // would fail if toPNG() were called
    const directRes = normalizeFloatingBallImageBuffer(bloatedPng, { preserveAspect: true })
    expect(directRes).toEqual({
      ok: true,
      dataUrl: `data:image/png;base64,${cleanPng.toString('base64')}`,
    })
    expect(nativeImageState.cropCalls).toEqual([])
    expect(nativeImageState.resizeCalls).toEqual([])

    // APNG with preserveAspect: true does NOT pass raw bytes through — flattens via toPNG()
    nativeImageState.nextWidth = 64
    nativeImageState.nextHeight = 64
    nativeImageState.pngSizeByEdge = () => 128
    const apngRes = normalizeFloatingBallImageBuffer(apng, { preserveAspect: true })
    expect(apngRes.ok).toBe(true)
    if (apngRes.ok) {
      expect(apngRes.dataUrl).not.toBe(`data:image/png;base64,${apng.toString('base64')}`)
    }

    // Rectangular > 256px PNG with preserveAspect: true scales proportionally without 1:1 crop
    nativeImageState.cropCalls.length = 0
    nativeImageState.resizeCalls.length = 0
    nativeImageState.nextWidth = 512
    nativeImageState.nextHeight = 256
    nativeImageState.transparent = true
    nativeImageState.pngSizeByEdge = (edge) => (edge > 192 ? 105 * 1024 : 48 * 1024)
    const rectRes = normalizeFloatingBallImageBuffer(makePngBytes(512, 256), {
      preserveAspect: true,
    })
    expect(rectRes.ok).toBe(true)
    expect(nativeImageState.cropCalls).toEqual([])
    expect(nativeImageState.resizeCalls).toEqual([
      { width: 256, height: 128, quality: 'best' },
      { width: 192, height: 96, quality: 'best' },
    ])

    // Config import (normalizeFloatingBallIconDataUrl) preserves non-square lossless PNGs
    nativeImageState.cropCalls.length = 0
    nativeImageState.resizeCalls.length = 0
    nativeImageState.nextWidth = 96
    nativeImageState.nextHeight = 72
    const rectDataUrl = `data:image/png;base64,${cleanPng.toString('base64')}`
    expect(normalizeFloatingBallIconDataUrl(rectDataUrl)).toBe(rectDataUrl)
    expect(nativeImageState.cropCalls).toEqual([])
  })

  it('sanitizes multi-frame animated GIFs without nativeImage and rejects single-frame or oversized GIFs', () => {
    const makeGif = (opts?: {
      width?: number
      height?: number
      frameCount?: number
      includeComment?: boolean
      includeLoop?: boolean
      trailing?: Buffer
    }): Buffer => {
      const width = opts?.width ?? 128
      const height = opts?.height ?? 96
      const frameCount = opts?.frameCount ?? 2
      const parts: Buffer[] = [
        Buffer.from('GIF89a', 'ascii'),
        Buffer.from([width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff, 0x80, 0, 0]),
        Buffer.from([0, 0, 0, 255, 255, 255]),
      ]
      if (opts?.includeLoop) {
        parts.push(
          Buffer.from([0x21, 0xff, 0x0b]),
          Buffer.from('NETSCAPE2.0', 'ascii'),
          Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]),
        )
      }
      if (opts?.includeComment) {
        parts.push(Buffer.from([0x21, 0xfe, 0x04]), Buffer.from('note', 'ascii'), Buffer.from([0x00]))
      }
      for (let i = 0; i < frameCount; i += 1) {
        parts.push(Buffer.from([0x21, 0xf9, 0x04, 0x04, 0x05, 0x00, 0x00, 0x00]))
        parts.push(
          Buffer.from([
            0x2c, 0, 0, 0, 0, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff,
            0x00, 0x02, 0x02, 0x4c, 0x01, 0x00,
          ]),
        )
      }
      parts.push(Buffer.from([0x3b]))
      if (opts?.trailing) parts.push(opts.trailing)
      return Buffer.concat(parts)
    }

    const cleanGif = makeGif({ includeLoop: true })
    const bloatedGif = makeGif({
      includeLoop: true,
      includeComment: true,
      trailing: Buffer.from('junk'),
    })

    const okRes = normalizeFloatingBallImageBuffer(bloatedGif, { preserveAspect: true })
    expect(okRes).toEqual({
      ok: true,
      dataUrl: `data:image/gif;base64,${cleanGif.toString('base64')}`,
    })
    expect(nativeImageMock.createFromBuffer).not.toHaveBeenCalled()

    // Single-frame GIF is rejected on raw GIF pass-through (renderer converts 1-frame GIF to static PNG)
    expect(normalizeFloatingBallImageBuffer(makeGif({ frameCount: 1 }))).toEqual({
      ok: false,
      reason: 'unsupportedFormat',
    })

    // Oversized dimensions (> 512px), > 120 frames, and > 512 KB GIFs return gifLimitExceeded
    expect(normalizeFloatingBallImageBuffer(makeGif({ width: 513, height: 100 }))).toEqual({
      ok: false,
      reason: 'gifLimitExceeded',
    })
    expect(normalizeFloatingBallImageBuffer(makeGif({ frameCount: 121 }))).toEqual({
      ok: false,
      reason: 'gifLimitExceeded',
    })
    const oversizedGifBuf = Buffer.alloc(FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES + 1, 0)
    Buffer.from('GIF89a', 'ascii').copy(oversizedGifBuf, 0)
    expect(normalizeFloatingBallImageBuffer(oversizedGifBuf)).toEqual({
      ok: false,
      reason: 'gifLimitExceeded',
    })

    // Startup byte check & import normalization accept valid animated GIFs and reject single-frame/oversized GIFs
    const cleanGifUrl = `data:image/gif;base64,${cleanGif.toString('base64')}`
    const bloatedGifUrl = `data:image/gif;base64,${bloatedGif.toString('base64')}`
    const singleFrameGifUrl = `data:image/gif;base64,${makeGif({ frameCount: 1 }).toString('base64')}`
    const oversizedGifUrl = `data:image/gif;base64,${makeGif({ width: 600, height: 100 }).toString('base64')}`

    expect(parseFloatingBallIconDataUrl(cleanGifUrl)?.mime).toBe('image/gif')
    expect(isValidFloatingBallIconDataUrlBytes(cleanGifUrl)).toBe(true)
    expect(isValidFloatingBallIconDataUrlBytes(singleFrameGifUrl)).toBe(false)
    expect(isValidFloatingBallIconDataUrlBytes(oversizedGifUrl)).toBe(false)
    expect(normalizeFloatingBallIconDataUrl(bloatedGifUrl)).toBe(cleanGifUrl)
    expect(normalizeFloatingBallIconDataUrl(singleFrameGifUrl)).toBe('')
    expect(nativeImageMock.createFromBuffer).not.toHaveBeenCalled()
  })
})
