import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveQuickSiteFaviconKey } from '@shared/addressBar'
import type { QuickSiteItem } from '@shared/types'

// ---------------------------------------------------------------------------------------
// electron / appIcon stubs
// ---------------------------------------------------------------------------------------

interface FakeImage {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  resize(options: { width?: number; height?: number }): FakeImage
  toPNG(): Buffer
}

const { nativeImageMock, menuIconMock } = vi.hoisted(() => {
  const makeImage = (width: number, height: number, png: Buffer): FakeImage => ({
    isEmpty: () => width <= 0 || height <= 0,
    getSize: () => ({ width, height }),
    resize(options: { width?: number; height?: number }) {
      return makeImage(options.width ?? width, options.height ?? height, png)
    },
    toPNG: () => png,
  })
  return {
    nativeImageMock: {
      createFromBuffer: vi.fn((buf: Buffer) => makeImage(buf.length > 0 ? 1 : 0, buf.length > 0 ? 1 : 0, buf)),
      createFromBitmap: vi.fn((buf: Buffer, options: { width: number; height: number }) =>
        makeImage(options.width, options.height, buf),
      ),
      createFromPath: vi.fn(() => makeImage(32, 32, Buffer.from('local-icon'))),
    },
    menuIconMock: vi.fn((_dataUrl: string) => ({ fakeNativeImage: true }) as unknown),
  }
})

vi.mock('electron', () => ({
  nativeImage: nativeImageMock,
  net: {},
  session: { fromPartition: vi.fn(() => null) },
}))

vi.mock('@main/appIcon', () => ({
  createMenuIconFromDataUrl: menuIconMock,
  resolveAppNotificationIconPath: vi.fn(() => '/fake/icon.png'),
}))

import {
  MAX_FAVICON_SOURCE_BYTES,
  decodeIcoDibToPremultipliedBgra,
  selectIcoFrame,
  sniffFaviconFormat,
} from '@main/quickSiteFaviconIco'
import { normalizeFaviconToPngBuffer, toFaviconDataUrl } from '@main/quickSiteFaviconDecoder'
import { extractFaviconLinkCandidates } from '@main/quickSiteFaviconLinks'
import { QuickSiteFaviconService } from '@main/quickSiteFaviconService'

// ---------------------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------------------

let crcTable: Int32Array | null = null
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Int32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([length, typeBuf, data, crc])
}

/** Minimal but structurally valid RGBA PNG (enough for sniffing and frame slicing). */
function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y += 1) {
    rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const ONE_PX_PNG = encodePng(1, 1, Buffer.from([255, 0, 0, 255]))

/** Deterministic DNS stub: the SSRF screen must never hit live DNS in unit tests. */
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

/** Minimal baseline JPEG markers carrying a SOF0 1x1 frame header. */
function encodeJpeg(width = 1, height = 1): Buffer {
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
  ])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])])
}

interface DibSpec {
  width: number
  height: number
  bitCount: number
  /** Bottom-up scanlines, already padded to the DIB stride. */
  pixels: Buffer
  palette?: Buffer
  mask?: Buffer
}

function buildDib(spec: DibSpec): Buffer {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(spec.width, 4)
  header.writeInt32LE(spec.height * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(spec.bitCount, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(spec.palette ? spec.palette.length / 4 : 0, 32)
  return Buffer.concat([header, spec.palette ?? Buffer.alloc(0), spec.pixels, spec.mask ?? Buffer.alloc(0)])
}

function buildIco(frames: Array<{ width: number; height: number; bitCount: number; data: Buffer }>): Buffer {
  const dir = Buffer.alloc(6 + frames.length * 16)
  dir.writeUInt16LE(0, 0)
  dir.writeUInt16LE(1, 2)
  dir.writeUInt16LE(frames.length, 4)
  let offset = dir.length
  frames.forEach((frame, index) => {
    const base = 6 + index * 16
    dir[base] = frame.width >= 256 ? 0 : frame.width
    dir[base + 1] = frame.height >= 256 ? 0 : frame.height
    dir.writeUInt16LE(1, base + 4)
    dir.writeUInt16LE(frame.bitCount, base + 6)
    dir.writeUInt32LE(frame.data.length, base + 8)
    dir.writeUInt32LE(offset, base + 12)
    offset += frame.data.length
  })
  return Buffer.concat([dir, ...frames.map((frame) => frame.data)])
}

/** 2x2 / 32bpp ICO with a deliberately asymmetric layout so flips are detectable. */
function build32bppIco(): Buffer {
  const stride = 8 // ((2 * 32) + 31) >> 5 << 2
  const pixels = Buffer.from([
    // DIB row 0 == bottom output row: opaque blue, fully transparent
    255, 0, 0, 255, 0, 0, 0, 0,
    // DIB row 1 == top output row: opaque red, half-transparent green
    0, 0, 255, 255, 0, 128, 0, 128,
  ])
  expect(pixels.length).toBe(stride * 2)
  const maskStride = 4
  const mask = Buffer.alloc(maskStride * 2)
  const dib = buildDib({ width: 2, height: 2, bitCount: 32, pixels, mask })
  return buildIco([{ width: 2, height: 2, bitCount: 32, data: dib }])
}

// ---------------------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------------------

describe('resolveQuickSiteFaviconKey', () => {
  it('normalizes to the origin and rejects non-http inputs', () => {
    expect(resolveQuickSiteFaviconKey('https://gbf.wiki/Some/Page')).toBe('https://gbf.wiki')
    expect(resolveQuickSiteFaviconKey('gbf.wiki')).toBe('https://gbf.wiki')
    expect(resolveQuickSiteFaviconKey('http://bbs.nga.cn/thread.php?fid=560')).toBe('http://bbs.nga.cn')
    expect(resolveQuickSiteFaviconKey('https://Example.COM:8443/x')).toBe('https://example.com:8443')
    expect(resolveQuickSiteFaviconKey('#mypage')).toBeNull()
    expect(resolveQuickSiteFaviconKey('javascript:alert(1)')).toBeNull()
    expect(resolveQuickSiteFaviconKey('')).toBeNull()
  })
})

describe('sniffFaviconFormat', () => {
  it('recognizes every format we branch on', () => {
    expect(sniffFaviconFormat(ONE_PX_PNG)).toBe('png')
    expect(sniffFaviconFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('jpeg')
    expect(sniffFaviconFormat(build32bppIco())).toBe('ico')
    expect(sniffFaviconFormat(Buffer.from('GIF89a....', 'ascii'))).toBe('gif')
    expect(sniffFaviconFormat(Buffer.from('RIFF0000WEBPVP8 ', 'ascii'))).toBe('webp')
    expect(sniffFaviconFormat(Buffer.from([0x42, 0x4d, 0x00, 0x00]))).toBe('bmp')
    expect(sniffFaviconFormat(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg')
    expect(
      sniffFaviconFormat(Buffer.from('<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"/>')),
    ).toBe('svg')
    expect(sniffFaviconFormat(Buffer.from('<!doctype html><html>403</html>'))).toBe('unknown')
    expect(sniffFaviconFormat(Buffer.alloc(0))).toBe('unknown')
  })
})

describe('decodeIcoDibToPremultipliedBgra', () => {
  it('flips bottom-up rows and premultiplies straight alpha', () => {
    const frame = selectIcoFrame(build32bppIco(), 32)
    expect(frame?.kind).toBe('dib')
    if (frame?.kind !== 'dib') return

    const bitmap = decodeIcoDibToPremultipliedBgra(frame.data)
    expect(bitmap).not.toBeNull()
    expect(bitmap?.width).toBe(2)
    expect(bitmap?.height).toBe(2)

    const px = (x: number, y: number): number[] => {
      const base = (y * 2 + x) * 4
      return [...(bitmap?.data.subarray(base, base + 4) ?? [])]
    }
    // Top row comes from the last DIB scanline.
    expect(px(0, 0)).toEqual([0, 0, 255, 255])
    expect(px(1, 0)).toEqual([0, 64, 0, 128])
    expect(px(0, 1)).toEqual([255, 0, 0, 255])
    expect(px(1, 1)).toEqual([0, 0, 0, 0])
  })

  it('falls back to the AND mask when a 32bpp frame has an all-zero alpha channel', () => {
    const pixels = Buffer.from([
      0, 0, 255, 0, 0, 0, 255, 0,
      0, 0, 255, 0, 0, 0, 255, 0,
    ])
    const mask = Buffer.alloc(8)
    // Mark (x=1, y=0 of the *output*) transparent: output top row is the last DIB row.
    mask[4] = 0b01000000
    const dib = buildDib({ width: 2, height: 2, bitCount: 32, pixels, mask })
    const bitmap = decodeIcoDibToPremultipliedBgra(dib)
    expect(bitmap).not.toBeNull()
    const alphaAt = (x: number, y: number): number => bitmap!.data[(y * 2 + x) * 4 + 3]!
    expect(alphaAt(0, 0)).toBe(255)
    expect(alphaAt(1, 0)).toBe(0)
  })

  it('decodes 8bpp palette frames and 24bpp frames', () => {
    const palette = Buffer.from([
      0, 0, 255, 0, // red (BGRA, alpha 0 -> mask decides)
      0, 255, 0, 0, // green
      255, 0, 0, 0, // blue
      255, 255, 255, 0, // white
    ])
    const palette8 = Buffer.concat([palette, Buffer.alloc((256 - 4) * 4)])
    const pixels8 = Buffer.from([0, 1, 0, 0, 2, 3, 0, 0])
    const mask8 = Buffer.alloc(8)
    mask8[4] = 0b01000000
    const dib8 = buildDib({ width: 2, height: 2, bitCount: 8, pixels: pixels8, palette: palette8, mask: mask8 })
    const bitmap8 = decodeIcoDibToPremultipliedBgra(dib8)
    expect(bitmap8).not.toBeNull()
    const bgraAt = (buf: Buffer, x: number, y: number): number[] => [...buf.subarray((y * 2 + x) * 4, (y * 2 + x) * 4 + 4)]
    // DIB row 0 (bottom) = indices 0,1 -> red, green; row 1 (top) = 2,3 -> blue, white(masked out)
    expect(bgraAt(bitmap8!.data, 0, 1)).toEqual([0, 0, 255, 255])
    expect(bgraAt(bitmap8!.data, 1, 1)).toEqual([0, 255, 0, 255])
    expect(bgraAt(bitmap8!.data, 0, 0)).toEqual([255, 0, 0, 255])
    expect(bgraAt(bitmap8!.data, 1, 0)[3]).toBe(0)

    const pixels24 = Buffer.from([
      255, 0, 0, 0, 255, 0, 0, 0,
      0, 0, 255, 0, 0, 255, 0, 0,
    ])
    const dib24 = buildDib({ width: 2, height: 2, bitCount: 24, pixels: pixels24, mask: Buffer.alloc(8) })
    const bitmap24 = decodeIcoDibToPremultipliedBgra(dib24)
    expect(bitmap24).not.toBeNull()
    expect(bgraAt(bitmap24!.data, 0, 0)).toEqual([0, 0, 255, 255])
    expect(bgraAt(bitmap24!.data, 0, 1)).toEqual([255, 0, 0, 255])
  })

  it('rejects malformed or unsupported headers instead of throwing', () => {
    expect(decodeIcoDibToPremultipliedBgra(Buffer.alloc(0))).toBeNull()
    expect(decodeIcoDibToPremultipliedBgra(Buffer.alloc(10))).toBeNull()

    const badCompression = buildDib({
      width: 2,
      height: 2,
      bitCount: 32,
      pixels: Buffer.alloc(16),
    })
    badCompression.writeUInt32LE(3, 16)
    expect(decodeIcoDibToPremultipliedBgra(badCompression)).toBeNull()

    const truncated = buildDib({ width: 2, height: 2, bitCount: 32, pixels: Buffer.alloc(4) })
    expect(decodeIcoDibToPremultipliedBgra(truncated)).toBeNull()

    const oddHeight = buildDib({ width: 2, height: 2, bitCount: 32, pixels: Buffer.alloc(16) })
    oddHeight.writeInt32LE(3, 8)
    expect(decodeIcoDibToPremultipliedBgra(oddHeight)).toBeNull()

    const unsupportedBits = buildDib({ width: 2, height: 2, bitCount: 16, pixels: Buffer.alloc(16) })
    expect(decodeIcoDibToPremultipliedBgra(unsupportedBits)).toBeNull()
  })
})

describe('selectIcoFrame', () => {
  it('prefers the smallest frame that still covers the target size', () => {
    const small = buildDib({ width: 16, height: 16, bitCount: 32, pixels: Buffer.alloc(16 * 16 * 4), mask: Buffer.alloc(16 * 4) })
    const exact = buildDib({ width: 32, height: 32, bitCount: 32, pixels: Buffer.alloc(32 * 32 * 4), mask: Buffer.alloc(32 * 4) })
    const large = buildDib({ width: 48, height: 48, bitCount: 32, pixels: Buffer.alloc(48 * 48 * 4), mask: Buffer.alloc(48 * 4) })
    const ico = buildIco([
      { width: 16, height: 16, bitCount: 32, data: small },
      { width: 48, height: 48, bitCount: 32, data: large },
      { width: 32, height: 32, bitCount: 32, data: exact },
    ])
    expect(selectIcoFrame(ico, 32)?.width).toBe(32)
    expect(selectIcoFrame(ico, 64)?.width).toBe(48)
  })

  it('picks the best-quality frame when every frame is smaller than the target', () => {
    const deep = buildDib({
      width: 16,
      height: 16,
      bitCount: 32,
      pixels: Buffer.alloc(16 * 16 * 4),
      mask: Buffer.alloc(16 * 4),
    })
    const shallow = buildDib({
      width: 16,
      height: 16,
      bitCount: 8,
      pixels: Buffer.alloc(16 * 16),
      palette: Buffer.alloc(256 * 4),
      mask: Buffer.alloc(16 * 4),
    })
    const ico = buildIco([
      { width: 16, height: 16, bitCount: 8, data: shallow },
      { width: 16, height: 16, bitCount: 32, data: deep },
    ])
    const frame = selectIcoFrame(ico, 32)
    expect(frame?.kind).toBe('dib')
    // Same edge length: the 32bpp frame must win, not the last one after an ascending sort.
    expect(frame?.data.readUInt16LE(14)).toBe(32)
  })

  it('accepts PNG-in-ICO frames and ignores cursor containers', () => {
    const ico = buildIco([{ width: 32, height: 32, bitCount: 32, data: ONE_PX_PNG }])
    const frame = selectIcoFrame(ico, 32)
    expect(frame?.kind).toBe('png')

    // Structurally valid `.cur` container (type = 2 with a complete directory entry and payload):
    // must be rejected by its container type, not merely because of buffer truncation.
    const cur = Buffer.from(ico)
    cur.writeUInt16LE(2, 2)
    expect(sniffFaviconFormat(cur)).toBe('unknown')
    expect(selectIcoFrame(cur, 32)).toBeNull()
    expect(normalizeFaviconToPngBuffer(cur)).toBeNull()

    expect(selectIcoFrame(Buffer.from([0, 0, 2, 0, 1, 0]), 32)).toBeNull()
    expect(selectIcoFrame(Buffer.alloc(4), 32)).toBeNull()
  })
})

describe('normalizeFaviconToPngBuffer', () => {
  it('normalizes PNG, JPEG and ICO payloads through nativeImage', () => {
    expect(normalizeFaviconToPngBuffer(ONE_PX_PNG)).not.toBeNull()
    expect(normalizeFaviconToPngBuffer(encodeJpeg(1, 1))).not.toBeNull()

    const ico = build32bppIco()
    const png = normalizeFaviconToPngBuffer(ico)
    expect(png).not.toBeNull()
    // 32bpp frame -> premultiplied BGRA -> createFromBitmap
    expect(nativeImageMock.createFromBitmap).toHaveBeenCalled()

    const pngFrameIco = buildIco([{ width: 32, height: 32, bitCount: 32, data: ONE_PX_PNG }])
    expect(normalizeFaviconToPngBuffer(pngFrameIco)).not.toBeNull()
  })

  it('returns null for unsupported, oversized and empty payloads', () => {
    expect(normalizeFaviconToPngBuffer(null)).toBeNull()
    expect(normalizeFaviconToPngBuffer(Buffer.alloc(0))).toBeNull()
    expect(normalizeFaviconToPngBuffer(Buffer.from('<svg/>'))).toBeNull()
    expect(normalizeFaviconToPngBuffer(Buffer.from('GIF89a'))).toBeNull()
    expect(normalizeFaviconToPngBuffer(Buffer.from('<!doctype html>'))).toBeNull()
    expect(normalizeFaviconToPngBuffer(Buffer.alloc(MAX_FAVICON_SOURCE_BYTES + 1))).toBeNull()
  })

  it('wraps PNG bytes as a data URL', () => {
    expect(toFaviconDataUrl(Buffer.from([1, 2, 3]))).toBe('data:image/png;base64,AQID')
  })
})

describe('extractFaviconLinkCandidates', () => {
  it('orders by decodability, resolves relative URLs and drops unsupported formats', () => {
    const html = `
      <head>
        <link rel="mask-icon" href="/mask.svg">
        <link rel="icon" type="image/svg+xml" href="/vector.svg">
        <link rel="icon" href="/pointer.cur">
        <link rel="shortcut icon" href="/favicon.ico">
        <link rel="apple-touch-icon" href="touch.png">
        <link rel="stylesheet" href="/site.css">
        <link rel="icon" href="/favicon.ico">
      </head>`
    const candidates = extractFaviconLinkCandidates(html, 'https://site.test/dir/page.html')
    expect(candidates.map((c) => c.url)).toEqual([
      'https://site.test/dir/touch.png',
      'https://site.test/favicon.ico',
    ])
    expect(candidates.map((c) => c.tier)).toEqual([0, 1])
  })

  it('keeps inline data: icons in the top tier and tolerates messy attributes', () => {
    const html = `<link rel='icon' href='data:image/png;base64,AAAA'><link rel="icon" href="/a.webp"><link rel="icon" href="//cdn.test/b.png?x=1&amp;y=2">`
    const candidates = extractFaviconLinkCandidates(html, 'https://site.test/')
    expect(candidates[0]?.url).toBe('data:image/png;base64,AAAA')
    expect(candidates[1]?.url).toBe('https://cdn.test/b.png?x=1&y=2')
    expect(candidates.some((c) => c.url.includes('.webp'))).toBe(false)
  })

  it('returns nothing for empty or icon-less documents', () => {
    expect(extractFaviconLinkCandidates('', 'https://site.test/')).toEqual([])
    expect(extractFaviconLinkCandidates('<html><body>hi</body></html>', 'https://site.test/')).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------
// service
// ---------------------------------------------------------------------------------------

type FetchResult = { status: number; body?: Buffer; contentType?: string }

function makeResponse(result: FetchResult): Response {
  const body = result.body ?? Buffer.alloc(0)
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    url: '',
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type'
          ? (result.contentType ?? (result.body ? 'image/png' : null))
          : null,
    },
    body: null,
    arrayBuffer: async () => body,
  } as unknown as Response
}

describe('QuickSiteFaviconService', () => {
  let userDataDir: string

  const site = (url: string, id = 'site-1'): QuickSiteItem => ({ id, title: 'T', url })

  beforeEach(() => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-favicon-test-'))
    nativeImageMock.createFromBitmap.mockClear()
    nativeImageMock.createFromBuffer.mockClear()
    menuIconMock.mockClear()
  })

  afterEach(() => {
    fs.rmSync(userDataDir, { recursive: true, force: true })
    vi.useRealTimers()
  })

  it('does no disk or network work until the first cache access', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    expect(fs.existsSync(path.join(userDataDir, 'quick-site-favicons'))).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
    expect(service.getMenuIcon('https://site.test/')).toBeUndefined()
    service.dispose()
  })

  it('fetches through the HTML link candidates, stores the PNG and prewarms the menu icon', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url)
      if (url === 'https://site.test/') {
        return makeResponse({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: Buffer.from('<link rel="icon" href="/icon.png">'),
        })
      }
      if (url === 'https://site.test/icon.png') {
        return makeResponse({ status: 200, body: ONE_PX_PNG })
      }
      return makeResponse({ status: 404 })
    })
    const onChanged = vi.fn()
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      onChanged,
      changeDebounceMs: 1,
      getQuickSites: () => [site('https://site.test/page')],
    })

    await service.ensureMissingForSites([site('https://site.test/page')])

    expect(calls).toContain('https://site.test/icon.png')
    expect(service.getFaviconDataUrlMap()['https://site.test']).toMatch(/^data:image\/png;base64,/)
    expect(service.getMenuIcon('https://site.test/anything')).toEqual({ fakeNativeImage: true })

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(onChanged).toHaveBeenCalledTimes(1)

    // The index write is debounced; dispose() flushes it.
    service.dispose()
    expect(fs.readdirSync(path.join(userDataDir, 'quick-site-favicons'))).toContain('index.json')
  })

  it('reloads the cached map from disk on the next start without refetching', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const first = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://site.test/')],
    })
    await first.ensureMissingForSites([site('https://site.test/')])
    first.dispose()

    const secondFetch = vi.fn(async () => makeResponse({ status: 500 }))
    const second = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: secondFetch,
      getQuickSites: () => [site('https://site.test/')],
    })
    const map = second.getFaviconDataUrlMap()
    expect(map['https://site.test']).toBeTruthy()
    await second.ensureMissingForSites([site('https://site.test/')])
    expect(secondFetch).not.toHaveBeenCalled()
    second.dispose()
  })

  it('records the observed icon URLs without downloading for unsaved origins', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    service.observePageFavicons('https://random.test/page', ['https://random.test/a.png'])
    await new Promise((resolve) => setTimeout(resolve, 5))

    expect(fetchFn).not.toHaveBeenCalled()
    expect(service.getFaviconDataUrlMap()).toEqual({})
    service.dispose()
  })

  it('drops loopback / private favicon candidates and non-external pages', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url)
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://site.test/')],
    })

    // GBF pages are never observed at all.
    service.observePageFavicons('https://game.granbluefantasy.jp/', ['https://evil.test/x.png'])
    expect(calls).toEqual([])

    service.observePageFavicons('https://site.test/', ['http://127.0.0.1:8125/favicon.ico'])
    await service.ensureMissingForSites([site('https://site.test/')])

    expect(calls).not.toContain('http://127.0.0.1:8125/favicon.ico')
    service.dispose()
  })

  it('uses the bundled app icon for GBF entries and never touches the network', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const localIcon = Buffer.from('local-app-icon')
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      readLocalAppIconPng: () => localIcon,
      getQuickSites: () => [site('https://game.granbluefantasy.jp/#mypage')],
    })

    await service.ensureMissingForSites([site('https://game.granbluefantasy.jp/#mypage')])

    expect(fetchFn).not.toHaveBeenCalled()
    expect(service.getFaviconDataUrlMap()['https://game.granbluefantasy.jp']).toBe(
      `data:image/png;base64,${localIcon.toString('base64')}`,
    )
    service.dispose()
  })

  it('applies a six hour cooldown only after every candidate failed, and clearFailureForUrls lifts it', async () => {
    let now = 1_000_000
    const fetchFn = vi.fn(async () => makeResponse({ status: 404 }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [site('https://dead.test/')],
    })

    await service.ensureMissingForSites([site('https://dead.test/')])
    const firstPass = fetchFn.mock.calls.length
    expect(firstPass).toBeGreaterThan(0)

    // Still cooling down: no further requests.
    await service.ensureMissingForSites([site('https://dead.test/')])
    expect(fetchFn.mock.calls.length).toBe(firstPass)

    // Cooldown expiry re-tries.
    now += 6 * 60 * 60 * 1000 + 1
    await service.ensureMissingForSites([site('https://dead.test/')])
    expect(fetchFn.mock.calls.length).toBeGreaterThan(firstPass)

    // Explicit edit/save clears the cooldown immediately.
    const beforeClear = fetchFn.mock.calls.length
    service.clearFailureForUrls(['https://dead.test/page'])
    await service.ensureMissingForSites([site('https://dead.test/')])
    expect(fetchFn.mock.calls.length).toBeGreaterThan(beforeClear)

    service.dispose()
  })

  it('deduplicates concurrent requests for the same origin', async () => {
    const gate: { release: () => void } = { release: () => {} }
    const blocked = new Promise<void>((resolve) => {
      gate.release = resolve
    })
    const fetchFn = vi.fn(async () => {
      await blocked
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://site.test/')],
    })

    const first = service.ensureMissingForSites([site('https://site.test/')])
    const second = service.ensureMissingForSites([site('https://site.test/')])
    await new Promise((resolve) => setTimeout(resolve, 10))

    // Both callers share one in-flight pipeline, so only the first request went out.
    expect(fetchFn).toHaveBeenCalledTimes(1)

    gate.release()
    await Promise.all([first, second])
    // That single pipeline still walks the remaining candidates for the origin.
    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(3)
    service.dispose()
  })

  it('quarantines a corrupt index and reports it', () => {
    const dir = path.join(userDataDir, 'quick-site-favicons')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'index.json'), '{not json', 'utf8')
    const onCorruptStorage = vi.fn()
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, onCorruptStorage })

    expect(service.getFaviconDataUrlMap()).toEqual({})
    expect(onCorruptStorage).toHaveBeenCalledTimes(1)
    expect(fs.readdirSync(dir).some((name) => name.includes('.corrupt-'))).toBe(true)
    service.dispose()
  })

  it('clearCache removes every cached artifact', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://site.test/')],
    })
    await service.ensureMissingForSites([site('https://site.test/')])
    expect(fs.existsSync(path.join(userDataDir, 'quick-site-favicons'))).toBe(true)

    service.clearCache()
    expect(service.getFaviconDataUrlMap()).toEqual({})
    expect(fs.existsSync(path.join(userDataDir, 'quick-site-favicons'))).toBe(false)
    service.dispose()
  })

  it('drops the result of a fetch that was already in flight when the cache was cleared', async () => {
    const gate: { release: () => void } = { release: () => {} }
    const blocked = new Promise<void>((resolve) => {
      gate.release = resolve
    })
    const fetchFn = vi.fn(async () => {
      await blocked
      return makeResponse({ status: 200, body: ONE_PX_PNG })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://site.test/')],
    })

    const pending = service.ensureMissingForSites([site('https://site.test/')])
    await new Promise((resolve) => setTimeout(resolve, 10))
    service.clearCache()
    gate.release()
    await pending

    // A reset must stay truthful: the late response may not resurrect the icon.
    expect(service.getFaviconDataUrlMap()).toEqual({})
    expect(fs.existsSync(path.join(userDataDir, 'quick-site-favicons'))).toBe(false)
    service.dispose()
  })

  it('evicts stale failure-only records so the index cannot grow without bound', async () => {
    let now = 1_000_000
    let succeed = false
    // Shield-page failures: a two minute cooldown, not the six hour default.
    const fetchFn = vi.fn(async () =>
      succeed
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403, contentType: 'text/html' }),
    )
    const manySites: QuickSiteItem[] = Array.from({ length: 66 }, (_, index) => ({
      id: `site-${index}`,
      title: `S${index}`,
      url: `https://s${index}.test/`,
    }))
    const activeSite = manySites[0]!
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [activeSite],
    })

    // 66 origins fail: every one is pinned while its cooldown is live.
    await service.ensureMissingForSites(manySites)
    service.dispose()

    const readIndex = (): { items: Array<{ origin: string }> } =>
      JSON.parse(
        fs.readFileSync(path.join(userDataDir, 'quick-site-favicons', 'index.json'), 'utf8'),
      ) as { items: Array<{ origin: string }> }
    expect(readIndex().items).toHaveLength(66)

    // Cooldowns expire and only the saved origin is still active: the next commit trims the rest.
    // Three minutes is enough because eviction must read the same `cooldownUntil` the fetch
    // gate uses — with the six hour default it would wrongly keep every record.
    now += 3 * 60 * 1000
    succeed = true
    const second = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [activeSite],
    })
    await second.ensureMissingForSites([activeSite])
    second.dispose()

    const items = readIndex().items
    expect(items.length).toBeLessThanOrEqual(64)
    expect(items.some((item) => item.origin === 'https://s0.test')).toBe(true)
  })

  it('falls back to the reporting session only after the isolated transport fails', async () => {
    // Cloudflare-style challenge: the isolated partition always gets a shield page.
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403 }))
    const sessionFetch = vi.fn(async (url: string) =>
      url.endsWith('/icon.png')
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403 }),
    )
    const fakeSession = { fetch: sessionFetch } as unknown as Electron.Session
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      getQuickSites: () => [site('https://protected.test/')],
    })

    service.observePageFavicons(
      'https://protected.test/page',
      ['https://protected.test/icon.png'],
      fakeSession,
    )
    await service.ensureMissingForSites([site('https://protected.test/')])

    expect(isolatedFetch).toHaveBeenCalled()
    expect(sessionFetch).toHaveBeenCalledWith(
      'https://protected.test/icon.png',
      expect.anything(),
    )
    expect(service.getFaviconDataUrlMap()['https://protected.test']).toMatch(
      /^data:image\/png;base64,/,
    )
    service.dispose()
  })

  it('keeps healthy sites on the isolated transport and never touches the browsing session', async () => {
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const sessionFetch = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const fakeSession = { fetch: sessionFetch } as unknown as Electron.Session
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      getQuickSites: () => [site('https://healthy.test/')],
    })

    service.observePageFavicons(
      'https://healthy.test/page',
      ['https://healthy.test/icon.png'],
      fakeSession,
    )
    await service.ensureMissingForSites([site('https://healthy.test/')])

    expect(isolatedFetch).toHaveBeenCalled()
    expect(sessionFetch).not.toHaveBeenCalled()
    service.dispose()
  })

  it('clears the failure cooldown once the origin gains an authenticated session', async () => {
    const now = 1_000_000
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403 }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      now: () => now,
      getQuickSites: () => [site('https://protected.test/')],
    })

    // First attempt fails without a session and arms the cooldown.
    await service.ensureMissingForSites([site('https://protected.test/')])
    const afterFirst = isolatedFetch.mock.calls.length
    await service.ensureMissingForSites([site('https://protected.test/')])
    expect(isolatedFetch.mock.calls.length).toBe(afterFirst)

    // The user opens the site: the reporting session arrives and the cooldown is dropped,
    // because the previous failure reason (no clearance) no longer applies.
    const sessionFetch = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    service.observePageFavicons(
      'https://protected.test/page',
      ['https://protected.test/icon.png'],
      { fetch: sessionFetch } as unknown as Electron.Session,
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(sessionFetch).toHaveBeenCalled()
    expect(service.getFaviconDataUrlMap()['https://protected.test']).toMatch(
      /^data:image\/png;base64,/,
    )
    service.dispose()
  })

  it('still learns the session when a page reports no usable icon URL', async () => {
    // Every candidate of the page is unusable, but /favicon.ico must still be retried through
    // the authenticated session instead of the cookieless partition.
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403 }))
    const sessionFetch = vi.fn(async (url: string) =>
      url.endsWith('/favicon.ico')
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403 }),
    )
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      getQuickSites: () => [site('https://protected.test/')],
    })

    service.observePageFavicons('https://protected.test/page', [], {
      fetch: sessionFetch,
    } as unknown as Electron.Session)
    await service.ensureMissingForSites([site('https://protected.test/')])

    expect(sessionFetch).toHaveBeenCalledWith(
      'https://protected.test/favicon.ico',
      expect.anything(),
    )
    expect(service.getFaviconDataUrlMap()['https://protected.test']).toMatch(
      /^data:image\/png;base64,/,
    )
    service.dispose()
  })

  it('ignores undecodable observed icons so /favicon.ico still gets a candidate slot', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url)
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://vector.test/')],
    })

    // A page that only advertises formats we cannot decode.
    service.observePageFavicons('https://vector.test/', [
      'https://vector.test/a.svg',
      'https://vector.test/b.webp',
      'https://vector.test/c.gif',
    ])
    await service.ensureMissingForSites([site('https://vector.test/')])

    expect(calls).not.toContain('https://vector.test/a.svg')
    expect(calls).not.toContain('https://vector.test/b.webp')
    // The generic fallback is no longer squeezed out of the three-slot candidate list.
    expect(calls).toContain('https://vector.test/favicon.ico')
    service.dispose()
  })

  it('still parses the page head when the document exceeds the HTML byte cap', async () => {
    const bigHtml = Buffer.concat([
      Buffer.from('<html><head><link rel="icon" href="/icon.png"></head><body>'),
      Buffer.alloc(200 * 1024, 0x20),
      Buffer.from('</body></html>'),
    ])
    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://big.test/') {
        return makeResponse({ status: 200, contentType: 'text/html; charset=utf-8', body: bigHtml })
      }
      if (url === 'https://big.test/icon.png') {
        return makeResponse({ status: 200, body: ONE_PX_PNG })
      }
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://big.test/')],
    })

    await service.ensureMissingForSites([site('https://big.test/')])

    expect(service.getFaviconDataUrlMap()['https://big.test']).toMatch(/^data:image\/png;base64,/)
    service.dispose()
  })

  it('retries a bot-challenge failure in minutes instead of hours', async () => {
    let now = 1_000_000
    const fetchFn = vi.fn(async () => makeResponse({ status: 403, contentType: 'text/html' }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [site('https://cf.test/')],
    })

    await service.ensureMissingForSites([site('https://cf.test/')])
    const afterFirst = fetchFn.mock.calls.length
    await service.ensureMissingForSites([site('https://cf.test/')])
    expect(fetchFn.mock.calls.length).toBe(afterFirst)

    // Two minutes later the shield page may already be gone — unlike a plain 404, which keeps
    // its six hour cooldown.
    now += 2 * 60 * 1000 + 1
    await service.ensureMissingForSites([site('https://cf.test/')])
    expect(fetchFn.mock.calls.length).toBeGreaterThan(afterFirst)
    service.dispose()
  })

  it('orders observed candidates by decodability, not by report order', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url)
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://order.test/')],
    })

    // ICO reported first: the PNG must still be attempted first.
    service.observePageFavicons('https://order.test/', [
      'https://order.test/a.ico',
      'https://order.test/b.png',
    ])
    await service.ensureMissingForSites([site('https://order.test/')])

    expect(calls.slice(0, 2)).toEqual([
      'https://order.test/b.png',
      'https://order.test/a.ico',
    ])
    service.dispose()
  })

  it('prefers an inline data: icon over a remote one', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://inline.test/')],
    })
    const inline = `data:image/png;base64,${ONE_PX_PNG.toString('base64')}`

    // The remote URL is reported first; the inline icon must still win because it needs no request.
    service.observePageFavicons('https://inline.test/', [
      'https://inline.test/remote.png',
      inline,
    ])
    await service.ensureMissingForSites([site('https://inline.test/')])

    expect(fetchFn).not.toHaveBeenCalled()
    expect(service.getFaviconDataUrlMap()['https://inline.test']).toBe(
      `data:image/png;base64,${ONE_PX_PNG.toString('base64')}`,
    )
    service.dispose()
  })

  it('keeps the short challenge cooldown across a restart', async () => {
    let now = 1_000_000
    const failing = vi.fn(async () => makeResponse({ status: 403, contentType: 'text/html' }))
    const first = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: failing,
      now: () => now,
      getQuickSites: () => [site('https://cf.test/')],
    })
    await first.ensureMissingForSites([site('https://cf.test/')])
    first.dispose()

    // Three minutes later: past the challenge cooldown, long before the six hour one.
    now += 3 * 60 * 1000
    const retry = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const second = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: retry,
      now: () => now,
      getQuickSites: () => [site('https://cf.test/')],
    })
    await second.ensureMissingForSites([site('https://cf.test/')])

    expect(retry).toHaveBeenCalled()
    expect(second.getFaviconDataUrlMap()['https://cf.test']).toMatch(/^data:image\/png;base64,/)
    second.dispose()
  })

  it('rejects inline icons in formats we cannot decode', () => {
    const html =
      '<link rel="icon" href="data:image/svg+xml;base64,AAAA">' +
      '<link rel="icon" href="data:image/webp;base64,BBBB">' +
      '<link rel="icon" href="data:image/png;base64,CCCC">'
    const candidates = extractFaviconLinkCandidates(html, 'https://site.test/')
    expect(candidates.map((c) => c.url)).toEqual(['data:image/png;base64,CCCC'])
  })

  it('does not let undecodable inline icons occupy the attempt slots', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 404 }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://mixed.test/')],
    })
    const png = `data:image/png;base64,${ONE_PX_PNG.toString('base64')}`

    service.observePageFavicons('https://mixed.test/', [
      'data:image/webp;base64,AAAA',
      'data:image/gif;base64,BBBB',
      png,
    ])
    await service.ensureMissingForSites([site('https://mixed.test/')])

    // The one decodable inline icon still gets decoded instead of being crowded out.
    expect(service.getFaviconDataUrlMap()['https://mixed.test']).toBe(
      `data:image/png;base64,${ONE_PX_PNG.toString('base64')}`,
    )
    expect(fetchFn).not.toHaveBeenCalled()
    service.dispose()
  })

  it('retries a saved origin immediately when a page reports no usable icon', async () => {
    const now = 1_000_000
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403, contentType: 'text/html' }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      now: () => now,
      getQuickSites: () => [site('https://cf.test/')],
    })
    await service.ensureMissingForSites([site('https://cf.test/')])
    const beforeVisit = isolatedFetch.mock.calls.length

    // The challenge page reports only an SVG: no usable candidate, but the session is learned
    // and the cooldown dropped, so the retry must happen now rather than at the next menu open.
    const sessionFetch = vi.fn(async (url: string) =>
      url.endsWith('/favicon.ico')
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403 }),
    )
    service.observePageFavicons('https://cf.test/', ['https://cf.test/logo.svg'], {
      fetch: sessionFetch,
    } as unknown as Electron.Session)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(isolatedFetch.mock.calls.length).toBeGreaterThan(beforeVisit)
    expect(sessionFetch).toHaveBeenCalledWith(
      'https://cf.test/favicon.ico',
      expect.anything(),
    )
    expect(service.getFaviconDataUrlMap()['https://cf.test']).toMatch(/^data:image\/png;base64,/)
    service.dispose()
  })

  it('retries after a challenge interstitial clears on the same browsing session', async () => {
    const now = 1_000_000
    let clearanceGranted = false
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403, contentType: 'text/html' }))
    const sessionFetch = vi.fn(async (url: string) =>
      clearanceGranted && url.endsWith('/favicon.ico')
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403, contentType: 'text/html' }),
    )
    const fakeSession = { fetch: sessionFetch } as unknown as Electron.Session
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      now: () => now,
      getQuickSites: () => [site('https://cf-flow.test/')],
    })

    // Step 1: the challenge interstitial fires `page-favicon-updated` before the user completes
    // verification, registering the session and arming the 2-minute challenge cooldown.
    service.observePageFavicons('https://cf-flow.test/challenge', [], fakeSession)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(service.getFaviconDataUrlMap()['https://cf-flow.test']).toBeUndefined()

    // Step 2: the user passes verification and lands on the real page (same session, still using
    // /favicon.ico). The challenge cooldown must be lifted immediately instead of waiting 2 min.
    clearanceGranted = true
    service.observePageFavicons('https://cf-flow.test/', [], fakeSession)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(service.getFaviconDataUrlMap()['https://cf-flow.test']).toMatch(
      /^data:image\/png;base64,/,
    )
    service.dispose()
  })

  it('retries immediately when a follow-up visit discovers a new icon URL during cooldown', async () => {
    const now = 1_000_000
    const isolatedFetch = vi.fn(async (url: string) =>
      url === 'https://discover.test/real-icon.png'
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 404 }),
    )
    const fakeSession = { fetch: isolatedFetch } as unknown as Electron.Session
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      now: () => now,
      getQuickSites: () => [site('https://discover.test/')],
    })

    // First visit to an icon-less error page registers the session and arms a 6-hour cooldown.
    service.observePageFavicons('https://discover.test/404', [], fakeSession)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(service.getFaviconDataUrlMap()['https://discover.test']).toBeUndefined()

    // Navigating to a real page that advertises a previously unseen icon URL lifts the cooldown.
    service.observePageFavicons(
      'https://discover.test/home',
      ['https://discover.test/real-icon.png'],
      fakeSession,
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(service.getFaviconDataUrlMap()['https://discover.test']).toMatch(
      /^data:image\/png;base64,/,
    )
    service.dispose()
  })

  it('caps follow-up cooldown lifts so a churning page cannot bypass cooldowns forever', async () => {
    const now = 1_000_000
    const fetchFn = vi.fn(async () => makeResponse({ status: 404 }))
    const fakeSession = { fetch: fetchFn } as unknown as Electron.Session
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [site('https://churn.test/')],
    })

    // Initial visit establishes the session and fails.
    service.observePageFavicons('https://churn.test/', ['https://churn.test/v0.png'], fakeSession)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const afterInitial = fetchFn.mock.calls.length

    // Two follow-up unseen candidates are allowed to retry; subsequent churn must stay gated.
    for (let i = 1; i <= 2; i += 1) {
      service.observePageFavicons(
        'https://churn.test/',
        [`https://churn.test/v${i}.png`],
        fakeSession,
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const callsAtCap = fetchFn.mock.calls.length
    expect(callsAtCap).toBeGreaterThan(afterInitial)

    for (let i = 3; i <= 5; i += 1) {
      service.observePageFavicons(
        'https://churn.test/',
        [`https://churn.test/v${i}.png`],
        fakeSession,
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(fetchFn.mock.calls.length).toBe(callsAtCap)
    service.dispose()
  })

  it('propagates a challenge response from HTML discovery even when /favicon.ico returns 404', async () => {
    let now = 1_000_000
    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://html-cf.test/') {
        return makeResponse({ status: 403, contentType: 'text/html' })
      }
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [site('https://html-cf.test/')],
    })

    await service.ensureMissingForSites([site('https://html-cf.test/')])
    const afterFirst = fetchFn.mock.calls.length
    await service.ensureMissingForSites([site('https://html-cf.test/')])
    expect(fetchFn.mock.calls.length).toBe(afterFirst)

    // Two minutes later the HTML challenge cooldown has expired (unlike a plain 6-hour 404).
    now += 2 * 60 * 1000 + 1
    await service.ensureMissingForSites([site('https://html-cf.test/')])
    expect(fetchFn.mock.calls.length).toBeGreaterThan(afterFirst)
    service.dispose()
  })

  it('stops fetching after dispose', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://site.test/')],
    })
    service.dispose()
    await service.ensureMissingForSites([site('https://site.test/')])
    service.observePageFavicons('https://site.test/', ['https://site.test/a.png'])
    expect(fetchFn).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------------------
// transient (unsaved) page favicons — the companion titlebar icon path
// ---------------------------------------------------------------------------------------

describe('QuickSiteFaviconService transient page favicons', () => {
  let userDataDir: string

  const site = (url: string, id = 'site-1'): QuickSiteItem => ({ id, title: 'T', url })
  const dataUrlOf = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`
  const faviconDir = (): string => path.join(userDataDir, 'quick-site-favicons')

  beforeEach(() => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-favicon-transient-'))
    nativeImageMock.createFromBitmap.mockClear()
    nativeImageMock.createFromBuffer.mockClear()
    menuIconMock.mockClear()
  })

  afterEach(() => {
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })

  it('reads only from memory: a cold service answers null without touching the disk', () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://saved.test/')],
    })

    expect(service.getCachedFaviconDataUrl('https://saved.test/page')).toBeNull()
    // No `ensureLoaded()` behind the scenes: nothing was read or written yet.
    expect(fs.existsSync(faviconDir())).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
    service.dispose()
  })

  it('resolves an unsaved page icon into memory only, without polluting the saved cache', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url)
      if (url === 'https://wiki.test/favicon.ico') {
        return makeResponse({ status: 200, body: ONE_PX_PNG })
      }
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    const resolved = await service.resolvePageFavicon('https://wiki.test/page', [
      'https://wiki.test/icon.png',
    ])

    expect(resolved).toBe(dataUrlOf(ONE_PX_PNG))
    // The live `page-favicon-updated` list is authoritative, so no HTML head request is wasted.
    expect(calls).not.toContain('https://wiki.test/')
    expect(calls).toContain('https://wiki.test/icon.png')
    expect(calls).toContain('https://wiki.test/favicon.ico')

    // Memory-only: nothing on disk, nothing in the settings-page snapshot.
    expect(service.getFaviconDataUrlMap()).toEqual({})
    expect(fs.existsSync(faviconDir())).toBe(false)
    expect(service.getCachedFaviconDataUrl('https://wiki.test/other')).toBe(dataUrlOf(ONE_PX_PNG))
    service.dispose()
  })

  it('reuses an in-flight transient request instead of firing a second one', async () => {
    const releases: Array<() => void> = []
    const fetchFn = vi.fn(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
      return makeResponse({ status: 200, body: ONE_PX_PNG })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    const first = service.resolvePageFavicon('https://slow.test/', ['https://slow.test/a.png'])
    const second = service.resolvePageFavicon('https://slow.test/', ['https://slow.test/a.png'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    releases[0]?.()

    expect(await first).toBe(dataUrlOf(ONE_PX_PNG))
    expect(await second).toBe(dataUrlOf(ONE_PX_PNG))
    expect(fetchFn).toHaveBeenCalledTimes(1)
    service.dispose()
  })

  it('awaits the saved-origin in-flight fetch instead of issuing a duplicate request', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith('/favicon.ico')
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 404 }),
    )
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      getQuickSites: () => [site('https://saved.test/')],
    })

    const resolved = await service.resolvePageFavicon('https://saved.test/page', [
      'https://saved.test/favicon.ico',
    ])
    const callsAfterFirst = fetchFn.mock.calls.length

    expect(resolved).toBe(dataUrlOf(ONE_PX_PNG))
    expect(service.getFaviconDataUrlMap()['https://saved.test']).toBe(dataUrlOf(ONE_PX_PNG))
    expect(callsAfterFirst).toBe(1)
    service.dispose()
  })

  it('falls back to the reporting session when the isolated partition is challenged', async () => {
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403, contentType: 'text/html' }))
    const sessionFetch = vi.fn(async (url: string) =>
      url.endsWith('/favicon.ico')
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403, contentType: 'text/html' }),
    )
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      getQuickSites: () => [],
    })

    const resolved = await service.resolvePageFavicon(
      'https://cf.test/page',
      [],
      { fetch: sessionFetch } as unknown as Electron.Session,
    )

    expect(resolved).toBe(dataUrlOf(ONE_PX_PNG))
    expect(sessionFetch).toHaveBeenCalledWith('https://cf.test/favicon.ico', expect.anything())
    service.dispose()
  })

  it('honours the transient failure cooldown and lifts it for a newly reported icon', async () => {
    let now = 1_000_000
    const fetchFn = vi.fn(async () => makeResponse({ status: 404 }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      now: () => now,
      getQuickSites: () => [],
    })

    expect(await service.resolvePageFavicon('https://broken.test/', ['https://broken.test/a.png'])).toBeNull()
    const afterFailure = fetchFn.mock.calls.length
    expect(afterFailure).toBeGreaterThan(0)

    // Same page again, same candidates: the cooldown must swallow the retry.
    now += 1000
    expect(await service.resolvePageFavicon('https://broken.test/', ['https://broken.test/a.png'])).toBeNull()
    expect(fetchFn.mock.calls.length).toBe(afterFailure)

    // A brand new icon URL is real new information, so one bounded retry is allowed.
    now += 1000
    expect(await service.resolvePageFavicon('https://broken.test/', ['https://broken.test/b.png'])).toBeNull()
    expect(fetchFn.mock.calls.length).toBeGreaterThan(afterFailure)

    // …but not indefinitely: the reset budget is exhausted after two lifts.
    now += 1000
    expect(await service.resolvePageFavicon('https://broken.test/', ['https://broken.test/c.png'])).toBeNull()
    const afterSecondLift = fetchFn.mock.calls.length
    expect(afterSecondLift).toBeGreaterThan(afterFailure)

    now += 1000
    expect(await service.resolvePageFavicon('https://broken.test/', ['https://broken.test/d.png'])).toBeNull()
    expect(fetchFn.mock.calls.length).toBe(afterSecondLift)
    service.dispose()
  })

  it('evicts the least recently used transient icon beyond the 32-origin cap', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith('/favicon.ico') ? makeResponse({ status: 200, body: ONE_PX_PNG }) : makeResponse({ status: 404 }),
    )
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    for (let i = 0; i < 33; i += 1) {
      await service.resolvePageFavicon(`https://s${i}.test/`, [])
    }
    expect(service.getCachedFaviconDataUrl('https://s0.test/')).toBeNull()
    expect(service.getCachedFaviconDataUrl('https://s32.test/')).toBe(dataUrlOf(ONE_PX_PNG))

    // A hit refreshes the LRU position, so the refreshed origin survives the next insertion.
    expect(service.getCachedFaviconDataUrl('https://s1.test/')).toBe(dataUrlOf(ONE_PX_PNG))
    await service.resolvePageFavicon('https://s33.test/', [])
    expect(service.getCachedFaviconDataUrl('https://s1.test/')).toBe(dataUrlOf(ONE_PX_PNG))
    expect(service.getCachedFaviconDataUrl('https://s2.test/')).toBeNull()
    service.dispose()
  })

  it('drops an in-flight transient result after clearCache()', async () => {
    const releases: Array<() => void> = []
    const fetchFn = vi.fn(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
      return makeResponse({ status: 200, body: ONE_PX_PNG })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    const pending = service.resolvePageFavicon('https://late.test/', ['https://late.test/a.png'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    service.clearCache()
    releases[0]?.()

    expect(await pending).toBeNull()
    expect(service.getCachedFaviconDataUrl('https://late.test/')).toBeNull()
    service.dispose()
  })

  it('never resolves a GBF-family URL', async () => {
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    expect(await service.resolvePageFavicon('https://game.granbluefantasy.jp/#quest', [])).toBeNull()
    expect(await service.resolvePageFavicon('https://gbf.wiki/', [])).not.toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    service.dispose()
  })

  it('lifts a transient challenge cooldown on a follow-up visit with the same reporting session', async () => {
    let now = 2_000_000
    let cleared = false
    const isolatedFetch = vi.fn(async () => makeResponse({ status: 403, contentType: 'text/html' }))
    const sessionFetch = vi.fn(async () =>
      cleared
        ? makeResponse({ status: 200, body: ONE_PX_PNG })
        : makeResponse({ status: 403, contentType: 'text/html' }),
    )
    const browsingSession = { fetch: sessionFetch } as unknown as Electron.Session
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      now: () => now,
      getQuickSites: () => [],
    })

    // First visit: Cloudflare interstitial blocks both isolated and session transports,
    // registering the reporting session and recording a 2-minute challenge cooldown.
    expect(await service.resolvePageFavicon('https://cf-unsaved.test/', [], browsingSession)).toBeNull()
    expect(sessionFetch).toHaveBeenCalledTimes(1)

    // Seconds later the user clears the challenge and lands on a page relying on /favicon.ico
    // (no new candidate URL and sessionGained === false). The challenge cooldown must lift.
    now += 3_000
    cleared = true
    expect(await service.resolvePageFavicon('https://cf-unsaved.test/', [], browsingSession)).toBe(
      dataUrlOf(ONE_PX_PNG),
    )
    expect(sessionFetch).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  it('does not trigger a cold disk load when resolving an unsaved origin', async () => {
    fs.mkdirSync(faviconDir(), { recursive: true })
    fs.writeFileSync(path.join(faviconDir(), 'index.json'), '{not-json', 'utf8')
    const onCorruptStorage = vi.fn()
    const fetchFn = vi.fn(async () => makeResponse({ status: 200, body: ONE_PX_PNG }))
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup,
      userDataDir,
      fetchFn,
      onCorruptStorage,
      getQuickSites: () => [],
    })

    expect(await service.resolvePageFavicon('https://unsaved.test/', [])).toBe(dataUrlOf(ONE_PX_PNG))
    expect(onCorruptStorage).not.toHaveBeenCalled()
    service.dispose()
  })

  it('keeps the replacement transientInFlight entry when a pre-clearCache fetch finishes late', async () => {
    const releases: Array<() => void> = []
    const fetchFn = vi.fn(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
      return makeResponse({ status: 200, body: ONE_PX_PNG })
    })
    const service = new QuickSiteFaviconService({ lookupFn: publicLookup, userDataDir, fetchFn, getQuickSites: () => [] })

    const stale = service.resolvePageFavicon('https://race.test/', ['https://race.test/a.png'])
    await new Promise((resolve) => setTimeout(resolve, 0))

    service.clearCache()

    const freshA = service.resolvePageFavicon('https://race.test/', ['https://race.test/a.png'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetchFn).toHaveBeenCalledTimes(2)

    // Stale pre-clearCache fetch settles while `freshA` is still in flight; it must not remove
    // `freshA` from `transientInFlight`, so a concurrent caller still coalesces onto `freshA`.
    releases[0]?.()
    expect(await stale).toBeNull()

    const freshB = service.resolvePageFavicon('https://race.test/', ['https://race.test/a.png'])
    expect(fetchFn).toHaveBeenCalledTimes(2)

    releases[1]?.()
    expect(await freshA).toBe(dataUrlOf(ONE_PX_PNG))
    expect(await freshB).toBe(dataUrlOf(ONE_PX_PNG))
    service.dispose()
  })
})

describe('favicon hardening (Wave 2)', () => {
  it('ignores index.json entries whose file name escapes the cache directory', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-favicon-wave2-'))
    const dir = path.join(userDataDir, 'quick-site-favicons')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'index.json'),
      JSON.stringify({
        version: 1,
        items: [
          { origin: 'https://site.test', file: '../../evil.png', fetchedAt: 1, failedAt: 0 },
          { origin: 'https://other.test', file: 'notahash.png', fetchedAt: 1, failedAt: 0 },
        ],
      }),
      'utf8',
    )
    const service = new QuickSiteFaviconService({
      lookupFn: publicLookup,
      userDataDir,
      fetchFn: vi.fn(async () => makeResponse({ status: 404 })),
      getQuickSites: () => [],
    })
    const map = service.getFaviconDataUrlMap()
    expect(map['https://site.test']).toBeUndefined()
    expect(map['https://other.test']).toBeUndefined()
    service.dispose()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })

  it('rejects PNG and JPEG decompression bombs before nativeImage', () => {
    const pngBomb = Buffer.alloc(33)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngBomb, 0)
    pngBomb.writeUInt32BE(13, 8)
    pngBomb.write('IHDR', 12, 'ascii')
    pngBomb.writeUInt32BE(6000, 16)
    pngBomb.writeUInt32BE(6000, 20)
    expect(normalizeFaviconToPngBuffer(pngBomb)).toBeNull()

    expect(normalizeFaviconToPngBuffer(encodeJpeg(3000, 3000))).toBeNull()
    // PNG frame embedded inside an ICO must be screened the same way.
    const icoBomb = buildIco([{ width: 32, height: 32, bitCount: 32, data: pngBomb }])
    expect(normalizeFaviconToPngBuffer(icoBomb)).toBeNull()
  })

  it('restricts the browsing-session fallback to the reporting page origin', async () => {
    const siteItem = (url: string): QuickSiteItem => ({ id: 'wave2-site', title: 'Site', url })
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-favicon-wave2-'))
    const redirectToCdn = () =>
      ({
        ok: false,
        status: 302,
        url: '',
        headers: {
          get: (name: string) =>
            name.toLowerCase() === 'location' ? 'https://cdn.other/icon.png' : null,
        },
        body: null,
      }) as unknown as Response
    const isolatedFetch = vi.fn(async () => redirectToCdn())
    const sessionCalls: string[] = []
    const sessionFetch = vi.fn(async (url: string) => {
      sessionCalls.push(url)
      return redirectToCdn()
    })
    const service = new QuickSiteFaviconService({
      lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      getQuickSites: () => [siteItem('https://site.test/')],
    })

    service.observePageFavicons(
      'https://site.test/page',
      ['https://cdn.other/icon.png'],
      { fetch: sessionFetch } as unknown as Electron.Session,
    )
    await service.ensureMissingForSites([siteItem('https://site.test/')])

    // The session carries cookies: it may only be asked for same-origin URLs, and a redirect
    // leaving that origin is refused.
    expect(sessionCalls.length).toBeGreaterThan(0)
    expect(sessionCalls.every((url) => url.startsWith('https://site.test/'))).toBe(true)
    expect(service.getFaviconDataUrlMap()['https://site.test']).toBeUndefined()
    service.dispose()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })

  it('blocks isolated-session redirects onto game or auth origins', async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-favicon-wave2-'))
    const visited: string[] = []
    const isolatedFetch = vi.fn(async (url: string) => {
      visited.push(url)
      return {
        ok: false,
        status: 302,
        url: '',
        headers: {
          get: (name: string) =>
            name.toLowerCase() === 'location'
              ? 'https://game.granbluefantasy.jp/favicon.ico'
              : null,
        },
        body: null,
      } as unknown as Response
    })
    const service = new QuickSiteFaviconService({
      lookupFn: publicLookup,
      userDataDir,
      fetchFn: isolatedFetch,
      getQuickSites: () => [],
    })

    const resolved = await service.resolvePageFavicon('https://site.test/', [
      'https://site.test/icon.png',
    ])
    expect(resolved).toBeNull()
    expect(visited.some((url) => url.includes('granbluefantasy.jp'))).toBe(false)
    service.dispose()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })

  it('matches www. sibling origins when a bare domain bookmark redirects to www.', async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-favicon-www-'))
    const onChanged = vi.fn()
    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://www.bilibili.com/favicon.ico') {
        return makeResponse({ status: 200, body: ONE_PX_PNG, contentType: 'image/png' })
      }
      return makeResponse({ status: 404 })
    })
    const service = new QuickSiteFaviconService({
      lookupFn: publicLookup,
      userDataDir,
      changeDebounceMs: 0,
      onChanged,
      getQuickSites: () => [{ id: 'bm-bili', title: 'Bilibili', url: 'https://bilibili.com/' }],
      fetchFn,
    })

    // Passive page-favicon-updated on https://www.bilibili.com/ persists because https://bilibili.com/ is saved.
    service.observePageFavicons('https://www.bilibili.com/', [
      'https://www.bilibili.com/favicon.ico',
    ])
    await vi.waitFor(() => {
      expect(service.getCachedFaviconDataUrl('https://bilibili.com/')).toMatch(
        /^data:image\/png;base64,/,
      )
    })
    const cached = service.getCachedFaviconDataUrl('https://bilibili.com/')
    expect(cached).toBe(service.getCachedFaviconDataUrl('https://www.bilibili.com/'))
    expect(service.getMenuIcon('https://bilibili.com/')).toBeDefined()
    expect(service.getFaviconDataUrlMap()['https://www.bilibili.com']).toBe(cached)
    expect(onChanged).toHaveBeenCalled()

    // ensureMissingForSites should recognize the www. sibling cache and not re-fetch bare bilibili.com.
    const callsBeforeEnsure = fetchFn.mock.calls.length
    service.ensureMissingForSites([{ id: 'bm-bili', title: 'Bilibili', url: 'https://bilibili.com/' }])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchFn.mock.calls.length).toBe(callsBeforeEnsure)

    service.dispose()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })
})
