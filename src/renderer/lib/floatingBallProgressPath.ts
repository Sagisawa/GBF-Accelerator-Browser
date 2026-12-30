/**
 * Builds SVG progress-ring paths (`viewBox="0 0 100 100"`, `pathLength="100"`) for custom
 * floating-ball images so long-press feedback traces clockwise tightly around the artwork:
 *
 * - Opaque images (JPEG or >= 98.5% full-bleed opaque PNG with solid corners): exact
 *   aspect-matched rounded rectangle matching the centered `object-fit: contain` image bounds
 *   (and matching CSS `22%` radius for JPEGs).
 * - Transparent PNG cutouts (characters, stickers, emblems, rounded icons): extracts the smoothed
 *   outer silhouette contour of the main foreground subject via 1px dilation -> exterior flood-fill
 *   (eliminating interior holes) -> largest 4-connected component -> clockwise directed grid
 *   boundary walk -> Chaikin corner smoothing -> RDP simplification -> closed capped-fillet
 *   quadratic Bezier path starting at 12 o'clock.
 */

export interface ProgressPoint {
  x: number
  y: number
}

export interface SilhouetteMaskInput {
  /** Width of the padded binary mask grid. */
  width: number
  /** Height of the padded binary mask grid. */
  height: number
  /** Padding cells added around all four sides of the source image inside the grid. */
  pad: number
  /** Binary foreground mask (`1` = opaque pixel, `0` = transparent), length `width * height`. */
  solid: Uint8Array
}

export interface ProgressCanvasLike {
  width: number
  height: number
  getContext(
    contextId: '2d',
    options?: CanvasRenderingContext2DSettings,
  ): Pick<
    CanvasRenderingContext2D,
    'clearRect' | 'drawImage' | 'getImageData' | 'imageSmoothingEnabled' | 'imageSmoothingQuality'
  > | null
}

export interface BuildFloatingBallImageProgressPathOptions {
  isOpaque: boolean
  isAnimated?: boolean
  createCanvas?: () => ProgressCanvasLike
}

const TRACE_GRID_LONGEST_EDGE = 64
const GRID_PAD_CELLS = 2
const ALPHA_THRESHOLD = 28
const OPAQUE_COVERAGE_SHORTCUT_RATIO = 0.985
/** Corner radius for opaque JPEG progress paths in `0..100` SVG units (shared with overlay CSS). */
export const OPAQUE_JPEG_RADIUS_UNITS = 22
/** Matching CSS `border-radius` ratio (`calc(var(--ball-size) * var(--ball-opaque-radius-ratio))`). */
export const OPAQUE_JPEG_RADIUS_RATIO = OPAQUE_JPEG_RADIUS_UNITS / 100
/** Corner radius for animated GIF aspect-matched progress paths in `0..100` SVG units. */
export const ANIMATED_GIF_RADIUS_UNITS = 10
const OPAQUE_PNG_RADIUS_UNITS = 3
const RDP_SIMPLIFY_EPSILON = 0.65
const MAX_CORNER_FILLET_LEN = 2.5

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100
  return Number.isFinite(rounded) ? String(rounded === 0 ? 0 : rounded) : '0'
}

/**
 * Builds a closed clockwise rounded-rectangle SVG path starting at top-center (12 o'clock).
 */
export function buildRoundedRectProgressPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  const right = x + w
  const bottom = y + h
  const cx = x + w / 2

  if (r < 0.05) {
    return `M ${fmt(cx)} ${fmt(y)} L ${fmt(right)} ${fmt(y)} L ${fmt(right)} ${fmt(bottom)} L ${fmt(x)} ${fmt(bottom)} L ${fmt(x)} ${fmt(y)} Z`
  }

  return [
    `M ${fmt(cx)} ${fmt(y)}`,
    `L ${fmt(right - r)} ${fmt(y)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(right)} ${fmt(y + r)}`,
    `L ${fmt(right)} ${fmt(bottom - r)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(right - r)} ${fmt(bottom)}`,
    `L ${fmt(x + r)} ${fmt(bottom)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x)} ${fmt(bottom - r)}`,
    `L ${fmt(x)} ${fmt(y + r)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x + r)} ${fmt(y)}`,
    'Z',
  ].join(' ')
}

/** Default rounded-square progress path for non-image balls (`viewBox="0 0 46 46"`). */
export const DEFAULT_BALL_PROGRESS_PATH = buildRoundedRectProgressPath(2, 2, 42, 42, 12)

/** Fallback rounded-square progress path for image balls (`viewBox="0 0 100 100"`). */
export const FALLBACK_IMAGE_PROGRESS_PATH = buildRoundedRectProgressPath(1, 1, 98, 98, 20)

/**
 * Computes the centered `object-fit: contain` image rectangle inside `[0, 100] × [0, 100]`.
 */
export function computeContainedImageBox100(
  naturalWidth: number,
  naturalHeight: number,
): { x: number; y: number; width: number; height: number } {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { x: 0, y: 0, width: 100, height: 100 }
  }
  const scale = 100 / Math.max(naturalWidth, naturalHeight)
  const width = naturalWidth * scale
  const height = naturalHeight * scale
  return {
    x: (100 - width) / 2,
    y: (100 - height) / 2,
    width,
    height,
  }
}

/**
 * Builds an aspect-matched rounded-rectangle path in `0..100` SVG coordinates hugging the
 * rendered bounds of an image with `(naturalWidth, naturalHeight)`.
 */
export function buildAspectRoundedRectProgressPath(
  naturalWidth: number,
  naturalHeight: number,
  options?: { isOpaque?: boolean; isAnimated?: boolean },
): string {
  const box = computeContainedImageBox100(naturalWidth, naturalHeight)
  const radius = options?.isOpaque
    ? OPAQUE_JPEG_RADIUS_UNITS
    : options?.isAnimated
      ? ANIMATED_GIF_RADIUS_UNITS
      : OPAQUE_PNG_RADIUS_UNITS
  return buildRoundedRectProgressPath(box.x, box.y, box.width, box.height, radius)
}

function dilateMask3x3(src: Uint8Array, width: number, height: number): Uint8Array {
  const dst = new Uint8Array(width * height)
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width
    for (let x = 1; x < width - 1; x += 1) {
      if (!src[row + x]) continue
      const yMin = Math.max(1, y - 1)
      const yMax = Math.min(height - 2, y + 1)
      const xMin = Math.max(1, x - 1)
      const xMax = Math.min(width - 2, x + 1)
      for (let ny = yMin; ny <= yMax; ny += 1) {
        const nRow = ny * width
        for (let nx = xMin; nx <= xMax; nx += 1) {
          dst[nRow + nx] = 1
        }
      }
    }
  }
  return dst
}

function fillInteriorHoles(mask: Uint8Array, width: number, height: number): Uint8Array {
  const total = width * height
  const exterior = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0
  let tail = 0

  if (mask[0] === 0) {
    exterior[0] = 1
    queue[tail++] = 0
  }

  while (head < tail) {
    const idx = queue[head++]!
    const x = idx % width
    const y = (idx - x) / width

    if (x > 0) {
      const n = idx - 1
      if (!exterior[n] && !mask[n]) {
        exterior[n] = 1
        queue[tail++] = n
      }
    }
    if (x + 1 < width) {
      const n = idx + 1
      if (!exterior[n] && !mask[n]) {
        exterior[n] = 1
        queue[tail++] = n
      }
    }
    if (y > 0) {
      const n = idx - width
      if (!exterior[n] && !mask[n]) {
        exterior[n] = 1
        queue[tail++] = n
      }
    }
    if (y + 1 < height) {
      const n = idx + width
      if (!exterior[n] && !mask[n]) {
        exterior[n] = 1
        queue[tail++] = n
      }
    }
  }

  const filled = new Uint8Array(total)
  for (let i = 0; i < total; i += 1) {
    filled[i] = exterior[i] ? 0 : 1
  }
  return filled
}

function keepLargestComponent4(mask: Uint8Array, width: number, height: number): Uint8Array {
  const total = width * height
  const labels = new Int32Array(total)
  const queue = new Int32Array(total)
  let currentLabel = 0
  let bestLabel = 0
  let bestArea = 0

  for (let start = 0; start < total; start += 1) {
    if (!mask[start] || labels[start]) continue
    currentLabel += 1
    let head = 0
    let tail = 0
    labels[start] = currentLabel
    queue[tail++] = start

    while (head < tail) {
      const idx = queue[head++]!
      const x = idx % width
      const y = (idx - x) / width

      if (x > 0) {
        const n = idx - 1
        if (mask[n] && !labels[n]) {
          labels[n] = currentLabel
          queue[tail++] = n
        }
      }
      if (x + 1 < width) {
        const n = idx + 1
        if (mask[n] && !labels[n]) {
          labels[n] = currentLabel
          queue[tail++] = n
        }
      }
      if (y > 0) {
        const n = idx - width
        if (mask[n] && !labels[n]) {
          labels[n] = currentLabel
          queue[tail++] = n
        }
      }
      if (y + 1 < height) {
        const n = idx + width
        if (mask[n] && !labels[n]) {
          labels[n] = currentLabel
          queue[tail++] = n
        }
      }
    }

    if (tail > bestArea) {
      bestArea = tail
      bestLabel = currentLabel
    }
  }

  const largest = new Uint8Array(total)
  if (bestLabel === 0) return largest
  for (let i = 0; i < total; i += 1) {
    if (labels[i] === bestLabel) {
      largest[i] = 1
    }
  }
  return largest
}

interface DirectedEdge {
  x0: number
  y0: number
  x1: number
  y1: number
  used: boolean
}

function traceClockwiseOuterLoop(
  mask: Uint8Array,
  width: number,
  height: number,
): ProgressPoint[] | null {
  const stride = width + 1
  const outMap = new Map<number, DirectedEdge[]>()
  const startState: { edge: DirectedEdge | null } = { edge: null }

  const pushEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const edge: DirectedEdge = { x0, y0, x1, y1, used: false }
    const key = y0 * stride + x0
    let list = outMap.get(key)
    if (!list) {
      list = []
      outMap.set(key, list)
    }
    list.push(edge)
    const best = startState.edge
    if (!best || y0 < best.y0 || (y0 === best.y0 && x0 < best.x0)) {
      startState.edge = edge
    }
  }

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width
    for (let x = 1; x < width - 1; x += 1) {
      if (!mask[row + x]) continue
      if (!mask[row - width + x]) pushEdge(x, y, x + 1, y) // top
      if (!mask[row + x + 1]) pushEdge(x + 1, y, x + 1, y + 1) // right
      if (!mask[row + width + x]) pushEdge(x + 1, y + 1, x, y + 1) // bottom
      if (!mask[row + x - 1]) pushEdge(x, y + 1, x, y) // left
    }
  }

  const startEdge = startState.edge
  if (!startEdge) return null

  const points: ProgressPoint[] = []
  let curr: DirectedEdge = startEdge
  const maxSteps = width * height * 4 + 16

  for (let step = 0; step < maxSteps; step += 1) {
    curr.used = true
    points.push({ x: curr.x0, y: curr.y0 })
    const nx = curr.x1
    const ny = curr.y1
    if (nx === startEdge.x0 && ny === startEdge.y0) {
      return points.length >= 3 ? points : null
    }
    const candidates = outMap.get(ny * stride + nx)
    if (!candidates || candidates.length === 0) return null

    const dx = curr.x1 - curr.x0
    const dy = curr.y1 - curr.y0
    // Prefer left turn in screen coords (+X right, +Y down) at diagonal pinch saddles to
    // hug the outer envelope cleanly: left=(dy, -dx), straight=(dx, dy), right=(-dy, dx).
    let next: DirectedEdge | null = null
    let bestRank = 99
    for (const cand of candidates) {
      if (cand.used) continue
      const cdx = cand.x1 - cand.x0
      const cdy = cand.y1 - cand.y0
      let rank = 3
      if (cdx === dy && cdy === -dx) rank = 0
      else if (cdx === dx && cdy === dy) rank = 1
      else if (cdx === -dy && cdy === dx) rank = 2
      if (rank < bestRank) {
        bestRank = rank
        next = cand
      }
    }
    if (!next) return null
    curr = next
  }

  return null
}

function chaikinSmoothClosed(points: readonly ProgressPoint[], iterations: number): ProgressPoint[] {
  let curr = points.slice()
  for (let iter = 0; iter < iterations; iter += 1) {
    const n = curr.length
    if (n < 3) break
    const next: ProgressPoint[] = new Array(n * 2)
    for (let i = 0; i < n; i += 1) {
      const a = curr[i]!
      const b = curr[(i + 1) % n]!
      next[i * 2] = { x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y }
      next[i * 2 + 1] = { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y }
    }
    curr = next
  }
  return curr
}

function pointToSegmentDistSq(p: ProgressPoint, a: ProgressPoint, b: ProgressPoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-9) {
    return (p.x - a.x) * (p.x - a.x) + (p.y - a.y) * (p.y - a.y)
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  const px = a.x + t * dx
  const py = a.y + t * dy
  return (p.x - px) * (p.x - px) + (p.y - py) * (p.y - py)
}

function rdpSimplifyRange(
  points: readonly ProgressPoint[],
  startIdx: number,
  endIdx: number,
  epsilonSq: number,
  out: ProgressPoint[],
): void {
  const first = points[startIdx]!
  const last = points[endIdx]!
  let maxDistSq = -1
  let splitIdx = -1
  for (let i = startIdx + 1; i < endIdx; i += 1) {
    const dSq = pointToSegmentDistSq(points[i]!, first, last)
    if (dSq > maxDistSq) {
      maxDistSq = dSq
      splitIdx = i
    }
  }
  if (splitIdx !== -1 && maxDistSq > epsilonSq) {
    rdpSimplifyRange(points, startIdx, splitIdx, epsilonSq, out)
    rdpSimplifyRange(points, splitIdx, endIdx, epsilonSq, out)
  } else {
    out.push(last)
  }
}

function simplifyClosedPolygon(points: readonly ProgressPoint[], epsilon: number): ProgressPoint[] {
  if (points.length <= 6) return points.slice()
  // Split the closed loop at its top-most point (index 0) and farthest point to avoid
  // degenerating a closed ring into a single start-to-start segment.
  const p0 = points[0]!
  let farIdx = Math.floor(points.length / 2)
  let farDistSq = -1
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i]!
    const dSq = (p.x - p0.x) * (p.x - p0.x) + (p.y - p0.y) * (p.y - p0.y)
    if (dSq > farDistSq) {
      farDistSq = dSq
      farIdx = i
    }
  }
  const epsSq = epsilon * epsilon
  const closed = [...points, p0]
  const out: ProgressPoint[] = [p0]
  rdpSimplifyRange(closed, 0, farIdx, epsSq, out)
  rdpSimplifyRange(closed, farIdx, points.length, epsSq, out)
  out.pop()
  return out.length >= 3 ? out : points.slice()
}

function rotateToTopCenter(points: readonly ProgressPoint[]): ProgressPoint[] {
  if (points.length <= 1) return points.slice()
  let minY = Infinity
  let minX = Infinity
  let maxX = -Infinity
  for (const p of points) {
    if (p.y < minY) minY = p.y
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
  }
  const midX = (minX + maxX) / 2
  const yBand = minY + 0.5
  let bestIdx = 0
  let bestCenterDist = Infinity
  let bestY = Infinity
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!
    if (p.y > yBand) continue
    const centerDist = Math.abs(p.x - midX)
    if (
      centerDist < bestCenterDist - 1e-6 ||
      (Math.abs(centerDist - bestCenterDist) <= 1e-6 && p.y < bestY)
    ) {
      bestCenterDist = centerDist
      bestY = p.y
      bestIdx = i
    }
  }
  if (bestIdx === 0) return points.slice()
  return [...points.slice(bestIdx), ...points.slice(0, bestIdx)]
}

/**
 * Emits a closed SVG path with capped quadratic corner fillets (`<= MAX_CORNER_FILLET_LEN`).
 * Short curved segments behave like a smooth midpoint quadratic spline, while long straight
 * edges stay straight (`L`) instead of bowing inward and slicing across corners.
 */
function buildClosedFilletedPath(points: readonly ProgressPoint[]): string {
  const clean: ProgressPoint[] = []
  for (const p of points) {
    const prev = clean[clean.length - 1]
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-3) {
      clean.push(p)
    }
  }
  while (
    clean.length > 1 &&
    Math.hypot(clean[0]!.x - clean[clean.length - 1]!.x, clean[0]!.y - clean[clean.length - 1]!.y) <=
      1e-3
  ) {
    clean.pop()
  }

  const n = clean.length
  if (n < 3) return FALLBACK_IMAGE_PROGRESS_PATH

  const inPts: ProgressPoint[] = new Array(n)
  const outPts: ProgressPoint[] = new Array(n)

  for (let i = 0; i < n; i += 1) {
    const prev = clean[(i - 1 + n) % n]!
    const curr = clean[i]!
    const next = clean[(i + 1) % n]!

    const inDx = prev.x - curr.x
    const inDy = prev.y - curr.y
    const lenIn = Math.hypot(inDx, inDy)
    const dIn = Math.min(lenIn * 0.5, MAX_CORNER_FILLET_LEN)
    inPts[i] = {
      x: curr.x + (inDx * dIn) / lenIn,
      y: curr.y + (inDy * dIn) / lenIn,
    }

    const outDx = next.x - curr.x
    const outDy = next.y - curr.y
    const lenOut = Math.hypot(outDx, outDy)
    const dOut = Math.min(lenOut * 0.5, MAX_CORNER_FILLET_LEN)
    outPts[i] = {
      x: curr.x + (outDx * dOut) / lenOut,
      y: curr.y + (outDy * dOut) / lenOut,
    }
  }

  const parts: string[] = [`M ${fmt(inPts[0]!.x)} ${fmt(inPts[0]!.y)}`]
  for (let i = 0; i < n; i += 1) {
    const curr = clean[i]!
    const outPt = outPts[i]!
    parts.push(`Q ${fmt(curr.x)} ${fmt(curr.y)} ${fmt(outPt.x)} ${fmt(outPt.y)}`)
    if (i < n - 1) {
      const nextIn = inPts[i + 1]!
      if (Math.hypot(nextIn.x - outPt.x, nextIn.y - outPt.y) > 0.05) {
        parts.push(`L ${fmt(nextIn.x)} ${fmt(nextIn.y)}`)
      }
    }
  }
  parts.push('Z')
  return parts.join(' ')
}

/**
 * Pure contour-to-SVG-path solver operating directly on a padded binary foreground mask.
 * Returns `null` when the mask is empty or nearly full-bleed opaque (callers should then use
 * `buildAspectRoundedRectProgressPath` for razor-straight borders).
 */
export function buildSilhouetteProgressPathFromMask(
  input: SilhouetteMaskInput,
  naturalWidth: number,
  naturalHeight: number,
): string | null {
  const { width, height, pad, solid } = input
  const innerW = width - pad * 2
  const innerH = height - pad * 2
  if (pad < 1 || innerW <= 0 || innerH <= 0 || solid.length !== width * height) {
    return null
  }

  let solidCount = 0
  for (let y = pad; y < height - pad; y += 1) {
    const row = y * width
    for (let x = pad; x < width - pad; x += 1) {
      if (solid[row + x]) solidCount += 1
    }
  }
  const innerArea = innerW * innerH
  const topRow = pad * width
  const bottomRow = (height - pad - 1) * width
  const rightCol = width - pad - 1
  const allFourCornersOpaque = Boolean(
    solid[topRow + pad] &&
      solid[topRow + rightCol] &&
      solid[bottomRow + pad] &&
      solid[bottomRow + rightCol],
  )
  if (
    solidCount === 0 ||
    (solidCount / innerArea >= OPAQUE_COVERAGE_SHORTCUT_RATIO && allFourCornersOpaque)
  ) {
    return null
  }

  const dilated = dilateMask3x3(solid, width, height)
  const filled = fillInteriorHoles(dilated, width, height)
  const mainComponent = keepLargestComponent4(filled, width, height)
  const rawLoop = traceClockwiseOuterLoop(mainComponent, width, height)
  if (!rawLoop || rawLoop.length < 3) {
    return null
  }

  const box = computeContainedImageBox100(naturalWidth, naturalHeight)
  const svgPoints: ProgressPoint[] = rawLoop.map((pt) => ({
    x: box.x + ((pt.x - pad) / innerW) * box.width,
    y: box.y + ((pt.y - pad) / innerH) * box.height,
  }))

  const rotated = rotateToTopCenter(svgPoints)
  const smoothed = chaikinSmoothClosed(rotated, 2)
  const simplified = simplifyClosedPolygon(smoothed, RDP_SIMPLIFY_EPSILON)
  const aligned = rotateToTopCenter(simplified)
  return buildClosedFilletedPath(aligned)
}

/**
 * Computes the long-press progress SVG path (`viewBox="0 0 100 100"`) for a loaded custom
 * floating-ball `<img>`:
 * - Opaque JPEG (`isOpaque: true`) or animated GIF (`isAnimated: true`): skips canvas sampling
 *   completely and returns the exact aspect-matched rounded rectangle (avoiding silhouette
 *   misalignment as animated frames move).
 * - Transparent PNG (`isOpaque: false`, non-animated): samples alpha on a small `<= 64px`
 *   offscreen canvas and returns the smoothed outer silhouette contour (falling back to a tight
 *   aspect-matched rectangle if the PNG is solid/opaque or canvas is unavailable).
 */
export function buildFloatingBallImageProgressPath(
  img: HTMLImageElement,
  options: BuildFloatingBallImageProgressPathOptions,
): string {
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!Number.isFinite(nw) || !Number.isFinite(nh) || nw <= 0 || nh <= 0) {
    return FALLBACK_IMAGE_PROGRESS_PATH
  }

  const aspectFallback = buildAspectRoundedRectProgressPath(nw, nh, {
    isOpaque: options.isOpaque,
    isAnimated: options.isAnimated,
  })
  const createCanvas =
    options.createCanvas ??
    (typeof document !== 'undefined' ? () => document.createElement('canvas') : undefined)
  if (options.isOpaque || options.isAnimated || !createCanvas) {
    return aspectFallback
  }

  let canvas: ProgressCanvasLike | null = null
  try {
    const longest = Math.max(nw, nh)
    const scale = TRACE_GRID_LONGEST_EDGE / longest
    const gw = Math.max(8, Math.round(nw * scale))
    const gh = Math.max(8, Math.round(nh * scale))
    const pw = gw + GRID_PAD_CELLS * 2
    const ph = gh + GRID_PAD_CELLS * 2

    canvas = createCanvas()
    canvas.width = pw
    canvas.height = ph
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return aspectFallback

    ctx.clearRect(0, 0, pw, ph)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'medium'
    ctx.drawImage(img, GRID_PAD_CELLS, GRID_PAD_CELLS, gw, gh)

    const imageData = ctx.getImageData(0, 0, pw, ph)
    const rgba = imageData.data
    const solid = new Uint8Array(pw * ph)
    for (let y = GRID_PAD_CELLS; y < ph - GRID_PAD_CELLS; y += 1) {
      const row = y * pw
      for (let x = GRID_PAD_CELLS; x < pw - GRID_PAD_CELLS; x += 1) {
        const idx = row + x
        if (rgba[idx * 4 + 3]! >= ALPHA_THRESHOLD) {
          solid[idx] = 1
        }
      }
    }

    return (
      buildSilhouetteProgressPathFromMask(
        { width: pw, height: ph, pad: GRID_PAD_CELLS, solid },
        nw,
        nh,
      ) ?? aspectFallback
    )
  } catch {
    return aspectFallback
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}
