// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearGifFirstFrameCache,
  computeGifPosterKey,
  extractGifFirstFrameDataUrl,
  getCachedGifFirstFrameDataUrl,
  type GifPosterCanvasLike,
} from '@renderer/lib/floatingBallGifPoster'

function makeFakeCanvas(outDataUrl: string): {
  canvas: GifPosterCanvasLike
  drawSpy: ReturnType<typeof vi.fn>
} {
  const drawSpy = vi.fn()
  const canvas: GifPosterCanvasLike = {
    width: 0,
    height: 0,
    getContext: () => ({
      clearRect: vi.fn(),
      drawImage: drawSpy,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    }),
    toDataURL: () => outDataUrl,
  }
  return { canvas, drawSpy }
}

describe('floatingBallGifPoster', () => {
  beforeEach(() => {
    clearGifFirstFrameCache()
  })

  it('extracts an aspect-preserving <= 40px static PNG first frame, caches it, and releases canvas memory', async () => {
    const gifUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    const posterPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    const { canvas, drawSpy } = makeFakeCanvas(posterPng)

    expect(getCachedGifFirstFrameDataUrl(gifUrl)).toBeNull()

    const first = await extractGifFirstFrameDataUrl(gifUrl, {
      loadImage: async () => ({ naturalWidth: 200, naturalHeight: 100 }),
      createCanvas: () => canvas,
    })
    expect(first).toBe(posterPng)
    expect(drawSpy).toHaveBeenCalledWith(expect.anything(), 0, 0, 40, 20)
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    expect(getCachedGifFirstFrameDataUrl(gifUrl)).toBe(posterPng)

    // Subsequent call hits cache without invoking loadImage
    const loadSpy = vi.fn()
    const second = await extractGifFirstFrameDataUrl(gifUrl, { loadImage: loadSpy })
    expect(second).toBe(posterPng)
    expect(loadSpy).not.toHaveBeenCalled()
  })

  it('ignores non-GIF URLs, handles decode/canvas errors gracefully, and bounds cache size via LRU eviction', async () => {
    expect(
      await extractGifFirstFrameDataUrl(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
      ),
    ).toBeNull()

    const failGif = 'data:image/gif;base64,AAAAAAAAAAAAAAAA'
    expect(
      await extractGifFirstFrameDataUrl(failGif, {
        loadImage: async () => null,
      }),
    ).toBeNull()
    expect(getCachedGifFirstFrameDataUrl(failGif)).toBeNull()

    // Insert 25 distinct entries -> oldest entry (0) is evicted when cap (24) is exceeded
    for (let i = 0; i < 25; i += 1) {
      const gifUrl = `data:image/gif;base64,${String(i).padStart(16, 'A')}`
      const pngUrl = `data:image/png;base64,${String(i).padStart(16, 'B')}`
      const { canvas } = makeFakeCanvas(pngUrl)
      await extractGifFirstFrameDataUrl(gifUrl, {
        loadImage: async () => ({ naturalWidth: 32, naturalHeight: 32 }),
        createCanvas: () => canvas,
      })
    }
    expect(getCachedGifFirstFrameDataUrl(`data:image/gif;base64,${'0'.padStart(16, 'A')}`)).toBeNull()
    expect(
      getCachedGifFirstFrameDataUrl(`data:image/gif;base64,${'24'.padStart(16, 'A')}`),
    ).toBe(`data:image/png;base64,${'24'.padStart(16, 'B')}`)

    // Poster cache keys stay compact (< 40 chars) and distinct even for large GIF data URLs
    const hugeGifA = `data:image/gif;base64,${'A'.repeat(200_000)}`
    const hugeGifB = `data:image/gif;base64,${'A'.repeat(199_999)}B`
    const keyA = computeGifPosterKey(hugeGifA)
    const keyB = computeGifPosterKey(hugeGifB)
    expect(keyA.length).toBeLessThan(40)
    expect(keyA).toBe(computeGifPosterKey(hugeGifA))
    expect(keyA).not.toBe(keyB)
  })
})
