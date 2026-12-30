// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import {
  clampFloatingBallCropBox,
  computeBoundedAspectSize,
  computeFloatingBallCropStageLayout,
  createDefaultFloatingBallCropBox,
  hitTestFloatingBallCropHandle,
  moveFloatingBallCropBox,
  resizeFloatingBallCropBox,
  resolveFloatingBallCropBoxRect,
  snapFloatingBallCropBoxToSquare,
} from '@renderer/lib/floatingBallCropGeometry'
import {
  applyOpaqueBallImageInlineFit,
  resolveOpaqueBallImageFit,
} from '@renderer/lib/floatingBallImageFit'
import {
  decodeFloatingBallUploadBitmap,
  exportCropBoxFloatingBallPng,
  exportOriginalFloatingBallPng,
  FLOATING_BALL_UPLOAD_MAX_FILE_BYTES,
  inspectDirectGifUpload,
  inspectDirectPngUpload,
  isSupportedFloatingBallUploadFile,
  sniffUploadHeader,
} from '@renderer/lib/floatingBallImagePrep'

function makePngHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  bytes[12] = 0x49
  bytes[13] = 0x48
  bytes[14] = 0x44
  bytes[15] = 0x52
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return bytes
}

function makeWebpVp8xHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(30)
  bytes.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12) // VP8X
  const wMinus1 = width - 1
  const hMinus1 = height - 1
  bytes[24] = wMinus1 & 0xff
  bytes[25] = (wMinus1 >> 8) & 0xff
  bytes[26] = (wMinus1 >> 16) & 0xff
  bytes[27] = hMinus1 & 0xff
  bytes[28] = (hMinus1 >> 8) & 0xff
  bytes[29] = (hMinus1 >> 16) & 0xff
  return bytes
}

describe('floatingBallImagePrep', () => {
  it('validates supported MIME types and Windows empty-MIME extension fallback while rejecting SVG', () => {
    expect(isSupportedFloatingBallUploadFile({ type: 'image/png', name: 'a.png' })).toBe(true)
    expect(isSupportedFloatingBallUploadFile({ type: 'image/jpeg', name: 'a.jpg' })).toBe(true)
    expect(isSupportedFloatingBallUploadFile({ type: 'image/webp', name: 'stamp.webp' })).toBe(true)
    expect(isSupportedFloatingBallUploadFile({ type: 'image/gif', name: 'anim.gif' })).toBe(true)
    // Windows frequently leaves file.type empty for .webp / .gif
    expect(isSupportedFloatingBallUploadFile({ type: '', name: 'gbf_stamp.WEBP' })).toBe(true)
    expect(isSupportedFloatingBallUploadFile({ type: '', name: 'anim.GIF' })).toBe(true)
    expect(isSupportedFloatingBallUploadFile({ type: '', name: 'char.jpeg' })).toBe(true)

    expect(isSupportedFloatingBallUploadFile({ type: 'image/svg+xml', name: 'x.svg' })).toBe(false)
    expect(isSupportedFloatingBallUploadFile({ type: '', name: 'vector.svg' })).toBe(false)
    expect(isSupportedFloatingBallUploadFile({ type: 'text/plain', name: 'x.png' })).toBe(false)
  })

  it('computes aspect-preserving bounded dimensions without upscaling tiny icons and fits opaque images along longest edge', () => {
    expect(computeBoundedAspectSize(400, 200)).toEqual({ width: 256, height: 128 })
    expect(computeBoundedAspectSize(200, 500)).toEqual({ width: 102, height: 256 })
    expect(computeBoundedAspectSize(64, 48)).toEqual({ width: 64, height: 48 })

    expect(resolveOpaqueBallImageFit({ naturalWidth: 128, naturalHeight: 80 })).toBe('landscape')
    expect(resolveOpaqueBallImageFit({ naturalWidth: 80, naturalHeight: 128 })).toBe('portrait')
    expect(resolveOpaqueBallImageFit({ naturalWidth: 0, naturalHeight: 0 })).toBeNull()

    const img = document.createElement('img')
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 80 })
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 128 })
    applyOpaqueBallImageInlineFit({ currentTarget: img } as unknown as Event, false)
    expect(img.style.width).toBe('')
    applyOpaqueBallImageInlineFit({ currentTarget: img } as unknown as Event, true)
    expect(img.style.width).toBe('auto')
    expect(img.style.height).toBe('100%')
  })

  it('sniffs PNG and WebP headers and rejects bomb dimensions before decodeBitmap runs', async () => {
    expect(sniffUploadHeader(makePngHeader(320, 240))).toEqual({
      kind: 'png',
      dims: { width: 320, height: 240 },
    })
    expect(sniffUploadHeader(makeWebpVp8xHeader(512, 512))).toEqual({
      kind: 'webp',
      dims: { width: 512, height: 512 },
    })
    expect(sniffUploadHeader(new TextEncoder().encode('<svg></svg>'))).toEqual({
      kind: 'unsupported',
    })

    const decodeSpy = vi.fn()
    const bombFile = new File([makePngHeader(12000, 12000)], 'bomb.png', { type: 'image/png' })
    const res = await decodeFloatingBallUploadBitmap(bombFile, {
      readHeaderBytes: async () => makePngHeader(12000, 12000),
      decodeBitmap: decodeSpy,
    })
    expect(res).toEqual({ ok: false, errorCode: 'invalidImage' })
    expect(decodeSpy).not.toHaveBeenCalled()
  })

  it('rejects > 8MB files, closes unsafe bitmaps, and handles WebP decode & export errors cleanly', async () => {
    // Reject > 8 MB file immediately
    const bigFile = new File([new Uint8Array(10)], 'huge.png', { type: 'image/png' })
    Object.defineProperty(bigFile, 'size', { value: FLOATING_BALL_UPLOAD_MAX_FILE_BYTES + 1 })
    expect(await decodeFloatingBallUploadBitmap(bigFile)).toEqual({
      ok: false,
      errorCode: 'tooLarge',
    })

    // Unsafe post-decode dimensions immediately close the bitmap
    const bombBitmapClose = vi.fn()
    const webpFile = new File([makeWebpVp8xHeader(300, 200)], 'stamp.webp', { type: '' })
    const bombRes = await decodeFloatingBallUploadBitmap(webpFile, {
      readHeaderBytes: async () => makeWebpVp8xHeader(300, 200),
      decodeBitmap: async () => ({ width: 9000, height: 9000, close: bombBitmapClose }),
    })
    expect(bombRes).toEqual({ ok: false, errorCode: 'invalidImage' })
    expect(bombBitmapClose).toHaveBeenCalledTimes(1)

    // Happy path with empty MIME .webp file -> crop export
    const closeSpy = vi.fn()
    const decoded = await decodeFloatingBallUploadBitmap(webpFile, {
      readHeaderBytes: async () => makeWebpVp8xHeader(300, 200),
      decodeBitmap: async () => ({ width: 300, height: 200, close: closeSpy }),
    })
    expect(decoded.ok).toBe(true)
    if (decoded.ok) {
      const rect = resolveFloatingBallCropBoxRect(
        300,
        200,
        createDefaultFloatingBallCropBox(300, 200, 'square'),
      )
      const renderSpy = vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))
      const okRes = await exportCropBoxFloatingBallPng(decoded.bitmap, rect, {
        renderRectToPngBytes: renderSpy,
      })
      expect(okRes.ok).toBe(true)
      expect(renderSpy).toHaveBeenCalledWith(
        expect.objectContaining({ width: 300, height: 200 }),
        { sx: 50, sy: 0, sWidth: 200, sHeight: 200, targetWidth: 200, targetHeight: 200 },
      )

      const failRes = await exportCropBoxFloatingBallPng(decoded.bitmap, rect, {
        renderRectToPngBytes: async () => {
          throw new Error('canvas failed')
        },
      })
      expect(failRes).toEqual({ ok: false, errorCode: 'invalidImage' })
      decoded.bitmap.close()
      expect(closeSpy).toHaveBeenCalledTimes(1)
    }
  })

  it('computes stage fit layout, handle hit-testing, free & 1:1 border resizing, moving, and rectangular PNG export accurately', async () => {
    const layout = computeFloatingBallCropStageLayout(400, 200, 232, 14)
    expect(layout.scale).toBeCloseTo(0.51, 5)
    expect(layout.width).toBeCloseTo(204, 5)
    expect(layout.height).toBeCloseTo(102, 5)
    expect(layout.x).toBeCloseTo(14, 5)
    expect(layout.y).toBeCloseTo(65, 5)

    // Full-image default box in free mode vs centered square in 1:1 mode
    const fullBox = createDefaultFloatingBallCropBox(400, 200, 'free')
    expect(fullBox).toEqual({ x: 0, y: 0, width: 400, height: 200 })
    expect(createDefaultFloatingBallCropBox(400, 200, 'square')).toEqual({
      x: 100,
      y: 0,
      width: 200,
      height: 200,
    })

    // Handle hit-testing on stage (corners take precedence over edges over interior move)
    const stageBox = { x: 14, y: 65, width: 204, height: 102 }
    expect(hitTestFloatingBallCropHandle(14, 65, stageBox)).toBe('nw')
    expect(hitTestFloatingBallCropHandle(218, 65, stageBox)).toBe('ne')
    expect(hitTestFloatingBallCropHandle(14, 167, stageBox)).toBe('sw')
    expect(hitTestFloatingBallCropHandle(218, 167, stageBox)).toBe('se')
    expect(hitTestFloatingBallCropHandle(116, 63, stageBox)).toBe('n')
    expect(hitTestFloatingBallCropHandle(116, 169, stageBox)).toBe('s')
    expect(hitTestFloatingBallCropHandle(12, 116, stageBox)).toBe('w')
    expect(hitTestFloatingBallCropHandle(220, 116, stageBox)).toBe('e')
    expect(hitTestFloatingBallCropHandle(116, 116, stageBox)).toBe('move')
    expect(hitTestFloatingBallCropHandle(116, 5, stageBox)).toBeNull()

    // Free edge resizing: dragging right border left by 150px & top border down by 40px
    const trimmedRight = resizeFloatingBallCropBox(400, 200, fullBox, 'e', -150, 0, {
      minSize: 20,
    })
    expect(trimmedRight).toEqual({ x: 0, y: 0, width: 250, height: 200 })
    const trimmedTop = resizeFloatingBallCropBox(400, 200, trimmedRight, 'n', 0, 40, {
      minSize: 20,
    })
    expect(trimmedTop).toEqual({ x: 0, y: 40, width: 250, height: 160 })

    // Moving box clamps strictly inside image bounds without changing dimensions
    const moved = moveFloatingBallCropBox(400, 200, trimmedTop, 500, 500)
    expect(moved).toEqual({ x: 150, y: 40, width: 250, height: 160 })

    // Snapping rectangular box to 1:1 preserves center & shrinks to min(w, h)
    const snapped = snapFloatingBallCropBoxToSquare(400, 200, moved, 20)
    expect(snapped).toEqual({ x: 195, y: 40, width: 160, height: 160 })

    // Locked 1:1 corner drag (SE) keeps top-left anchored and clamps within image height
    const sqResized = resizeFloatingBallCropBox(400, 200, snapped, 'se', -60, -60, {
      lockSquare: true,
      minSize: 20,
    })
    expect(sqResized).toEqual({ x: 195, y: 40, width: 100, height: 100 })

    // Locked 1:1 edge drag (W) keeps right edge pinned and centers vertically
    const sqEdgeResized = resizeFloatingBallCropBox(400, 200, sqResized, 'w', -40, 0, {
      lockSquare: true,
      minSize: 20,
    })
    expect(sqEdgeResized).toEqual({ x: 155, y: 20, width: 140, height: 140 })

    // Extreme values clamp safely
    expect(
      clampFloatingBallCropBox(400, 200, { x: -50, y: 500, width: 5, height: 999 }, 20),
    ).toEqual({ x: 0, y: 0, width: 20, height: 200 })

    // Resolved crop rect preserves aspect ratio bounded to <= 256px (no upscaling when <= 256px)
    const rect = resolveFloatingBallCropBoxRect(400, 200, trimmedTop)
    expect(rect).toEqual({
      sx: 0,
      sy: 40,
      sWidth: 250,
      sHeight: 160,
      targetWidth: 250,
      targetHeight: 160,
    })
    expect(resolveFloatingBallCropBoxRect(600, 300, { x: 0, y: 0, width: 500, height: 300 })).toEqual({
      sx: 0,
      sy: 0,
      sWidth: 500,
      sHeight: 300,
      targetWidth: 256,
      targetHeight: 154,
    })

    // Two-phase decode -> rectangular crop box export flow
    const closeSpy = vi.fn()
    const file = new File([makePngHeader(400, 200)], 'portrait.png', { type: 'image/png' })
    const decoded = await decodeFloatingBallUploadBitmap(file, {
      readHeaderBytes: async () => makePngHeader(400, 200),
      decodeBitmap: async () => ({ width: 400, height: 200, close: closeSpy }),
    })
    expect(decoded.ok).toBe(true)
    if (decoded.ok) {
      expect(closeSpy).not.toHaveBeenCalled()
      const exported = await exportCropBoxFloatingBallPng(decoded.bitmap, rect, {
        renderRectToPngBytes: async (_bm, r) => {
          expect(r).toEqual(rect)
          return new Uint8Array([0x89, 0x50, 0x4e, 0x47])
        },
      })
      expect(exported.ok).toBe(true)
      decoded.bitmap.close()
      expect(closeSpy).toHaveBeenCalledTimes(1)
    }
  })

  it('detects ready <= 256px static PNGs for direct pass-through and exports aspect-preserving originals', async () => {
    const buildStaticPng = (
      width: number,
      height: number,
      extraType?: string,
    ): Uint8Array<ArrayBuffer> => {
      const makeChunk = (type: string, dataLen: number, fillFn?: (view: DataView) => void) => {
        const buf = new Uint8Array(12 + dataLen)
        const view = new DataView(buf.buffer)
        view.setUint32(0, dataLen, false)
        for (let i = 0; i < 4; i += 1) buf[4 + i] = type.charCodeAt(i)
        fillFn?.(view)
        return buf
      }
      const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      const ihdr = makeChunk('IHDR', 13, (v) => {
        v.setUint32(8, width, false)
        v.setUint32(12, height, false)
      })
      const extra = extraType ? makeChunk(extraType, 8) : new Uint8Array(0)
      const idat = makeChunk('IDAT', 4)
      const iend = makeChunk('IEND', 0)
      const total = new Uint8Array(sig.length + ihdr.length + extra.length + idat.length + iend.length)
      let off = 0
      for (const part of [sig, ihdr, extra, idat, iend]) {
        total.set(part, off)
        off += part.length
      }
      return total
    }

    // Small rectangular static PNG (including empty-MIME Windows file) is eligible
    const smallPng = buildStaticPng(96, 72)
    const smallFile = new File([smallPng], 'stamp.png', { type: '' })
    const eligible = await inspectDirectPngUpload(smallFile, {
      readBytes: async () => smallPng,
    })
    expect(eligible).toEqual({
      eligible: true,
      bytes: smallPng,
      dims: { width: 96, height: 72 },
    })

    // Oversized (> 256px), APNG (acTL), WebP, and truncated PNG are NOT eligible for direct pass-through
    const largePng = buildStaticPng(320, 240)
    expect(
      await inspectDirectPngUpload(new File([largePng], 'large.png', { type: 'image/png' }), {
        readBytes: async () => largePng,
      }),
    ).toEqual({ eligible: false })

    const apng = buildStaticPng(64, 64, 'acTL')
    expect(
      await inspectDirectPngUpload(new File([apng], 'anim.png', { type: 'image/png' }), {
        readBytes: async () => apng,
      }),
    ).toEqual({ eligible: false })

    expect(
      await inspectDirectPngUpload(new File([makeWebpVp8xHeader(64, 64)], 'a.webp', { type: 'image/webp' })),
    ).toEqual({ eligible: false })

    // Aspect-preserving original bounding and export
    expect(computeBoundedAspectSize(400, 200)).toEqual({ width: 256, height: 128 })
    expect(computeBoundedAspectSize(120, 300)).toEqual({ width: 102, height: 256 })
    expect(computeBoundedAspectSize(80, 60)).toEqual({ width: 80, height: 60 })

    const exportedOriginal = await exportOriginalFloatingBallPng(
      { width: 400, height: 200, close: vi.fn() },
      {
        renderOriginalToPngBytes: async (_bm, rect) => {
          expect(rect).toEqual({ width: 400, height: 200, targetWidth: 256, targetHeight: 128 })
          return new Uint8Array([0x89, 0x50, 0x4e, 0x47])
        },
      },
    )
    expect(exportedOriginal.ok).toBe(true)
  })

  it('classifies multi-frame GIF pass-through, single-frame static GIFs, and oversized GIF errors', async () => {
    const buildGif = (width: number, height: number, frameCount: number): Uint8Array<ArrayBuffer> => {
      const chunks: Uint8Array[] = [
        Uint8Array.from('GIF89a', (c) => c.charCodeAt(0)),
        new Uint8Array([width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff, 0x80, 0, 0]),
        new Uint8Array([0, 0, 0, 255, 255, 255]),
      ]
      for (let i = 0; i < frameCount; i += 1) {
        chunks.push(
          new Uint8Array([
            0x2c, 0, 0, 0, 0, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff,
            0x00, 0x02, 0x02, 0x4c, 0x01, 0x00,
          ]),
        )
      }
      chunks.push(new Uint8Array([0x3b]))
      const total = chunks.reduce((s, c) => s + c.length, 0)
      const out = new Uint8Array(total)
      let off = 0
      for (const c of chunks) {
        out.set(c, off)
        off += c.length
      }
      return out
    }

    const animGif = buildGif(240, 180, 3)
    expect(sniffUploadHeader(animGif)).toEqual({ kind: 'gif', dims: { width: 240, height: 180 } })

    const animFile = new File([animGif], 'dance.gif', { type: 'image/gif' })
    expect(
      await inspectDirectGifUpload(animFile, {
        readHeaderBytes: async () => animGif.subarray(0, 16),
        readBytes: async () => animGif,
      }),
    ).toEqual({
      kind: 'directGif',
      bytes: animGif,
      dims: { width: 240, height: 180 },
      frameCount: 3,
    })

    // Single-frame static GIF (even > 512px) routes to static crop flow
    const staticGif = buildGif(640, 480, 1)
    expect(
      await inspectDirectGifUpload(new File([staticGif], 'still.gif', { type: 'image/gif' }), {
        readHeaderBytes: async () => staticGif.subarray(0, 16),
        readBytes: async () => staticGif,
      }),
    ).toEqual({ kind: 'staticGif' })

    // Multi-frame GIF exceeding 512px, 120 frames, or 512 KB returns gifLimitExceeded
    const wideGif = buildGif(600, 200, 2)
    expect(
      await inspectDirectGifUpload(new File([wideGif], 'wide.gif', { type: 'image/gif' }), {
        readHeaderBytes: async () => wideGif.subarray(0, 16),
        readBytes: async () => wideGif,
      }),
    ).toEqual({ kind: 'error', errorCode: 'gifLimitExceeded' })

    const manyFramesGif = buildGif(64, 64, 121)
    expect(
      await inspectDirectGifUpload(new File([manyFramesGif], 'long.gif', { type: 'image/gif' }), {
        readHeaderBytes: async () => manyFramesGif.subarray(0, 16),
        readBytes: async () => manyFramesGif,
      }),
    ).toEqual({ kind: 'error', errorCode: 'gifLimitExceeded' })

    // > 8 MB GIF reports gifLimitExceeded directly instead of bouncing users through the 8 MB static cap
    const hugeGifFile = new File([animGif], 'huge.gif', { type: 'image/gif' })
    Object.defineProperty(hugeGifFile, 'size', { value: FLOATING_BALL_UPLOAD_MAX_FILE_BYTES + 1 })
    expect(
      await inspectDirectGifUpload(hugeGifFile, {
        readHeaderBytes: async () => animGif.subarray(0, 16),
      }),
    ).toEqual({ kind: 'error', errorCode: 'gifLimitExceeded' })

    // Non-GIF short-circuits on 16-byte header without reading full file
    const readBytesSpy = vi.fn()
    const pngHeader = makePngHeader(64, 64)
    expect(
      await inspectDirectGifUpload(new File([pngHeader], 'a.png', { type: 'image/png' }), {
        readHeaderBytes: async () => pngHeader.subarray(0, 16),
        readBytes: readBytesSpy,
      }),
    ).toEqual({ kind: 'notGif' })
    expect(readBytesSpy).not.toHaveBeenCalled()
  })
})
