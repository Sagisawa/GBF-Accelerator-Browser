// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import {
  ANIMATED_GIF_RADIUS_UNITS,
  buildAspectRoundedRectProgressPath,
  buildFloatingBallImageProgressPath,
  buildRoundedRectProgressPath,
  buildSilhouetteProgressPathFromMask,
  computeContainedImageBox100,
  FALLBACK_IMAGE_PROGRESS_PATH,
  OPAQUE_JPEG_RADIUS_RATIO,
  OPAQUE_JPEG_RADIUS_UNITS,
  type ProgressCanvasLike,
} from '@renderer/lib/floatingBallProgressPath'

function makeImageElement(naturalWidth: number, naturalHeight: number): HTMLImageElement {
  const img = document.createElement('img')
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: naturalWidth })
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: naturalHeight })
  return img
}

describe('floatingBallProgressPath', () => {
  it('computes contained 0..100 image boxes and aspect-matched rounded-rect paths starting at 12 o’clock', () => {
    expect(computeContainedImageBox100(128, 128)).toEqual({ x: 0, y: 0, width: 100, height: 100 })
    expect(computeContainedImageBox100(128, 64)).toEqual({ x: 0, y: 25, width: 100, height: 50 })
    expect(computeContainedImageBox100(64, 128)).toEqual({ x: 25, y: 0, width: 50, height: 100 })
    expect(computeContainedImageBox100(0, -10)).toEqual({ x: 0, y: 0, width: 100, height: 100 })

    // Landscape opaque JPEG (128x64 -> box y=25..75, radius=22) starts at top-center (50, 25)
    const jpegPath = buildAspectRoundedRectProgressPath(128, 64, { isOpaque: true })
    expect(jpegPath.startsWith('M 50 25 ')).toBe(true)
    expect(jpegPath).toContain('A 22 22 0 0 1')
    expect(jpegPath.endsWith(' Z')).toBe(true)

    // Ultra-wide opaque strip clamps corner radius to half-height
    const stripPath = buildAspectRoundedRectProgressPath(128, 20, { isOpaque: true })
    expect(stripPath).toContain('A 7.81 7.81 0 0 1')

    // Opaque PNG uses subtle 3-unit corner radius instead of 22-unit JPEG rounding
    const opaquePngPath = buildAspectRoundedRectProgressPath(64, 128, { isOpaque: false })
    expect(opaquePngPath.startsWith('M 50 0 ')).toBe(true)
    expect(opaquePngPath).toContain('A 3 3 0 0 1')

    // Zero radius emits straight-line polygon without arcs
    expect(buildRoundedRectProgressPath(0, 0, 100, 50, 0)).not.toContain('A ')
  })

  it('traces a smooth closed outer silhouette around transparent shapes while filling holes and ignoring detached specks', () => {
    const pad = 2
    const inner = 32
    const size = inner + pad * 2
    const solid = new Uint8Array(size * size)

    // Draw a centered ring/circle silhouette (radius 11) with an interior hole (radius 4)
    const cx = pad + inner / 2
    const cy = pad + inner / 2
    for (let y = pad; y < size - pad; y += 1) {
      for (let x = pad; x < size - pad; x += 1) {
        const d = Math.hypot(x - cx, y - cy)
        if (d <= 11 && d >= 4) {
          solid[y * size + x] = 1
        }
      }
    }
    // Add a tiny detached 2x2 sparkle in the top-left corner
    solid[(pad + 1) * size + (pad + 1)] = 1
    solid[(pad + 1) * size + (pad + 2)] = 1
    solid[(pad + 2) * size + (pad + 1)] = 1
    solid[(pad + 2) * size + (pad + 2)] = 1

    const path = buildSilhouetteProgressPathFromMask(
      { width: size, height: size, pad, solid },
      128,
      128,
    )
    expect(path).not.toBeNull()
    expect(path!.startsWith('M ')).toBe(true)
    expect(path).toContain(' Q ')
    expect(path!.endsWith(' Z')).toBe(true)

    // Parse start point (M x y) — must sit near top-center of the main circle, NOT at the corner sparkle
    const mMatch = /^M\s+([-\d.]+)\s+([-\d.]+)/.exec(path!)
    expect(mMatch).not.toBeNull()
    const startX = Number(mMatch![1])
    const startY = Number(mMatch![2])
    expect(startX).toBeGreaterThan(35)
    expect(startX).toBeLessThan(65)
    expect(startY).toBeGreaterThan(8)
    expect(startY).toBeLessThan(24)

    // Full-bleed solid mask (>= 98.5% opaque with solid corners) shortcuts to null so callers use crisp aspect rect
    const fullSolid = new Uint8Array(size * size)
    for (let y = pad; y < size - pad; y += 1) {
      for (let x = pad; x < size - pad; x += 1) {
        fullSolid[y * size + x] = 1
      }
    }
    expect(
      buildSilhouetteProgressPathFromMask(
        { width: size, height: size, pad, solid: fullSolid },
        128,
        128,
      ),
    ).toBeNull()

    // Rounded-corner PNG (~97% opaque coverage with transparent corners) MUST still trace its silhouette
    const roundedIcon = new Uint8Array(size * size)
    const rCorner = 6
    for (let y = pad; y < size - pad; y += 1) {
      const ly = y - pad
      for (let x = pad; x < size - pad; x += 1) {
        const lx = x - pad
        const dx = Math.max(rCorner - lx, 0, lx - (inner - 1 - rCorner))
        const dy = Math.max(rCorner - ly, 0, ly - (inner - 1 - rCorner))
        if (dx * dx + dy * dy <= rCorner * rCorner) {
          roundedIcon[y * size + x] = 1
        }
      }
    }
    const roundedPath = buildSilhouetteProgressPathFromMask(
      { width: size, height: size, pad, solid: roundedIcon },
      128,
      128,
    )
    expect(roundedPath).not.toBeNull()
    expect(roundedPath!).toContain(' Q ')

    // Empty transparent mask and invalid pad < 1 both return null
    expect(
      buildSilhouetteProgressPathFromMask(
        { width: size, height: size, pad, solid: new Uint8Array(size * size) },
        128,
        128,
      ),
    ).toBeNull()
    expect(
      buildSilhouetteProgressPathFromMask(
        { width: inner, height: inner, pad: 0, solid: new Uint8Array(inner * inner).fill(1) },
        128,
        128,
      ),
    ).toBeNull()
  })

  it('keeps straight edges tight without inward corner slicing and respects portrait aspect ratios', () => {
    const pad = 2
    const inner = 64
    const size = inner + pad * 2
    const squareBox = new Uint8Array(size * size)
    // Centered square occupying [20%..80%] of a transparent PNG (straight sides + sharp corners)
    const lo = pad + Math.round(inner * 0.2)
    const hi = pad + Math.round(inner * 0.8)
    for (let y = lo; y < hi; y += 1) {
      for (let x = lo; x < hi; x += 1) {
        squareBox[y * size + x] = 1
      }
    }

    const squarePath = buildSilhouetteProgressPathFromMask(
      { width: size, height: size, pad, solid: squareBox },
      128,
      128,
    )
    expect(squarePath).not.toBeNull()
    // Straight sides stay straight (`L`) with small corner fillets (`Q`) instead of bowing inward
    expect(squarePath!).toContain(' L ')
    expect(squarePath!).toContain(' Q ')
    // Start point sits near 12 o'clock top-center (x ~ 47..53, y ~ 16..21), not shifted to side
    const startMatch = /^M\s+([-\d.]+)\s+([-\d.]+)/.exec(squarePath!)
    expect(startMatch).not.toBeNull()
    expect(Number(startMatch![1])).toBeGreaterThan(44)
    expect(Number(startMatch![1])).toBeLessThan(56)
    expect(Number(startMatch![2])).toBeGreaterThan(15)
    expect(Number(startMatch![2])).toBeLessThan(22)
    // Corner control points must stay outside the [20..80] artwork box rather than cutting inside
    const coordPairs = Array.from(squarePath!.matchAll(/([-\d.]+)\s+([-\d.]+)/g)).map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
    }))
    const maxCornerDist = Math.max(...coordPairs.map((p) => Math.hypot(p.x - 50, p.y - 50)))
    expect(maxCornerDist).toBeGreaterThan(42)

    // Portrait 64x128 mask maps horizontally into contained x ∈ [25..75] band (plus ~1.6 dilation)
    const pw = 32 + pad * 2
    const ph = 64 + pad * 2
    const portraitMask = new Uint8Array(pw * ph)
    for (let y = pad + 8; y < ph - pad - 8; y += 1) {
      for (let x = pad + 4; x < pw - pad - 4; x += 1) {
        portraitMask[y * pw + x] = 1
      }
    }
    const portraitPath = buildSilhouetteProgressPathFromMask(
      { width: pw, height: ph, pad, solid: portraitMask },
      64,
      128,
    )
    expect(portraitPath).not.toBeNull()
    const portraitXs = Array.from(portraitPath!.matchAll(/[MLQ]\s+([-\d.]+)\s+([-\d.]+)/g)).map(
      (m) => Number(m[1]),
    )
    expect(Math.min(...portraitXs)).toBeGreaterThan(24)
    expect(Math.max(...portraitXs)).toBeLessThan(76)
  })

  it('skips canvas sampling for opaque JPEGs and falls back gracefully when dimensions or canvas are missing', () => {
    expect(OPAQUE_JPEG_RADIUS_RATIO).toBe(OPAQUE_JPEG_RADIUS_UNITS / 100)
    expect(
      buildFloatingBallImageProgressPath(makeImageElement(0, 0), { isOpaque: false }),
    ).toBe(FALLBACK_IMAGE_PROGRESS_PATH)

    const createCanvasSpy = vi.fn<() => ProgressCanvasLike>()
    const jpegPath = buildFloatingBallImageProgressPath(makeImageElement(128, 80), {
      isOpaque: true,
      createCanvas: createCanvasSpy,
    })
    expect(createCanvasSpy).not.toHaveBeenCalled()
    expect(jpegPath).toBe(buildAspectRoundedRectProgressPath(128, 80, { isOpaque: true }))

    // Animated GIFs also skip canvas sampling and use soft aspect-matched rounded corners
    const gifPath = buildFloatingBallImageProgressPath(makeImageElement(160, 80), {
      isOpaque: false,
      isAnimated: true,
      createCanvas: createCanvasSpy,
    })
    expect(createCanvasSpy).not.toHaveBeenCalled()
    expect(gifPath).toBe(buildAspectRoundedRectProgressPath(160, 80, { isAnimated: true }))
    expect(gifPath).toContain(`A ${ANIMATED_GIF_RADIUS_UNITS} ${ANIMATED_GIF_RADIUS_UNITS} 0 0 1`)

    // Transparent PNG with injected canvas returning an alpha blob produces a curved Q contour
    const fakeCanvas: ProgressCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect: vi.fn(),
        drawImage: vi.fn(),
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'medium',
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4)
          for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.75); y += 1) {
            for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x += 1) {
              data[(y * w + x) * 4 + 3] = 255
            }
          }
          return { data } as ImageData
        },
      }),
    }
    const pngContour = buildFloatingBallImageProgressPath(makeImageElement(100, 128), {
      isOpaque: false,
      createCanvas: () => fakeCanvas,
    })
    expect(pngContour).toContain(' Q ')
    expect(pngContour.endsWith(' Z')).toBe(true)
    expect(fakeCanvas.width).toBe(0)
    expect(fakeCanvas.height).toBe(0)
  })
})
