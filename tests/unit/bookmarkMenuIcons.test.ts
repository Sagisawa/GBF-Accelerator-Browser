import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface MockRep {
  scaleFactor: number
  buffer: Buffer
}

const nativeImageMock = vi.hoisted(() => ({
  shouldFailBitmap: false,
  createdBitmaps: [] as Array<{ width: number; height: number; byteLength: number }>,
  composites: [] as Array<{ reps: MockRep[]; template: boolean }>,
  createFromBitmap: vi.fn((buf: Buffer, opts: { width: number; height: number }) => {
    nativeImageMock.createdBitmaps.push({
      width: opts.width,
      height: opts.height,
      byteLength: buf.length,
    })
    if (nativeImageMock.shouldFailBitmap) {
      return { isEmpty: () => true, toPNG: () => Buffer.alloc(0) }
    }
    return {
      isEmpty: () => false,
      toPNG: () => Buffer.from(`png-${opts.width}x${opts.height}`),
    }
  }),
  createEmpty: vi.fn(() => {
    const record = { reps: [] as MockRep[], template: false }
    nativeImageMock.composites.push(record)
    return {
      isEmpty: () => record.reps.length === 0,
      addRepresentation: (rep: MockRep) => {
        record.reps.push(rep)
      },
      setTemplateImage: (flag: boolean) => {
        record.template = flag
      },
    }
  }),
}))

vi.mock('electron', () => ({
  nativeImage: {
    createFromBitmap: nativeImageMock.createFromBitmap,
    createEmpty: nativeImageMock.createEmpty,
  },
}))

import {
  clearSemanticBookmarkMenuIconCacheForTests,
  getSemanticBookmarkMenuIcon,
} from '@main/bookmarkMenuIcons'

describe('bookmarkMenuIcons', () => {
  const originalPlatform = process.platform

  beforeEach(() => {
    clearSemanticBookmarkMenuIconCacheForTests()
    nativeImageMock.shouldFailBitmap = false
    nativeImageMock.createdBitmaps = []
    nativeImageMock.composites = []
    nativeImageMock.createFromBitmap.mockClear()
    nativeImageMock.createEmpty.mockClear()
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('builds cached 1x/2x composite NativeImages per theme and icon kind', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const first = getSemanticBookmarkMenuIcon('#quest/assist', false, 'light')
    const second = getSemanticBookmarkMenuIcon('#quest/assist', false, 'light')
    const dark = getSemanticBookmarkMenuIcon('#quest/assist', false, 'dark')

    expect(first).toBeDefined()
    expect(second).toBe(first)
    expect(dark).toBeDefined()
    expect(dark).not.toBe(first)

    // Two builds (light + dark), each rasterizing 16x16 (1x) and 32x32 (2x)
    expect(nativeImageMock.createdBitmaps).toEqual([
      { width: 16, height: 16, byteLength: 16 * 16 * 4 },
      { width: 32, height: 32, byteLength: 32 * 32 * 4 },
      { width: 16, height: 16, byteLength: 16 * 16 * 4 },
      { width: 32, height: 32, byteLength: 32 * 32 * 4 },
    ])
    expect(nativeImageMock.composites).toHaveLength(2)
    expect(nativeImageMock.composites[0]!.reps.map((r) => r.scaleFactor)).toEqual([1, 2])
    expect(nativeImageMock.composites[0]!.template).toBe(false)
  })

  it('marks composite icons as template images on macOS and shares cache across themes', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })

    const light = getSemanticBookmarkMenuIcon('#mypage', false, 'light')
    const dark = getSemanticBookmarkMenuIcon('#mypage', false, 'dark')

    expect(light).toBeDefined()
    expect(dark).toBe(light)
    expect(nativeImageMock.composites).toHaveLength(1)
    expect(nativeImageMock.composites[0]!.template).toBe(true)
  })

  it('does not permanently cache failed NativeImage builds', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    nativeImageMock.shouldFailBitmap = true
    expect(getSemanticBookmarkMenuIcon('#mypage', false, 'light')).toBeUndefined()

    nativeImageMock.shouldFailBitmap = false
    const recovered = getSemanticBookmarkMenuIcon('#mypage', false, 'light')
    expect(recovered).toBeDefined()
    expect(nativeImageMock.composites).toHaveLength(1)
  })

  it('uses customIcon overrides for in-game bookmarks and ignores them for external URLs', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const autoHome = getSemanticBookmarkMenuIcon('#mypage', false, 'light')
    const customStar = getSemanticBookmarkMenuIcon('#mypage', false, 'light', {
      customIcon: 'star',
    })
    const customStarAgain = getSemanticBookmarkMenuIcon('#quest/assist', false, 'light', {
      customIcon: 'star',
    })
    const externalAuto = getSemanticBookmarkMenuIcon('https://gbf.wiki/', false, 'light')
    const externalWithCustom = getSemanticBookmarkMenuIcon('https://gbf.wiki/', false, 'light', {
      customIcon: 'star',
    })

    expect(autoHome).toBeDefined()
    expect(customStar).toBeDefined()
    expect(customStar).not.toBe(autoHome)
    expect(customStarAgain).toBe(customStar)
    expect(externalWithCustom).toBe(externalAuto)
  })
})
