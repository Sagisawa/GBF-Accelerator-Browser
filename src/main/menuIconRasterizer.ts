import { nativeImage, type NativeImage } from 'electron'
import type { AppTheme } from '@shared/types'

export type MenuIconRgb = readonly [number, number, number]

export type MenuIconSvgShape =
  | ['path', string]
  | ['line', number, number, number, number]
  | ['circle', number, number, number]
  | ['rect', number, number, number, number, number?]
  | ['filled-circle', number, number, number]
  | ['circle-half', number, number, number]

interface Segment {
  x1: number
  y1: number
  x2: number
  y2: number
}

interface CompiledSegment {
  x1: number
  y1: number
  vx: number
  vy: number
  invLenSq: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

interface CircleShape {
  cx: number
  cy: number
  r: number
}

interface RoundedRectStroke {
  cx: number
  cy: number
  hw: number
  hh: number
  r: number
}

interface Bounds2D {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface CompiledMenuIconGeometry {
  segments: CompiledSegment[]
  circles: CircleShape[]
  rects: RoundedRectStroke[]
  filledCircles: CircleShape[]
  circleHalves: CircleShape[]
  strokeBounds: Bounds2D
  fillBounds: Bounds2D
}

export const MENU_ICON_VIEWBOX_SIZE = 24
export const MENU_ICON_DEFAULT_STROKE_WIDTH = 1.9
export const MENU_ICON_DEFAULT_LOGICAL_SIZE = 16

export const MENU_ICON_LIGHT_RGB: MenuIconRgb = [63, 63, 70]
export const MENU_ICON_DARK_RGB: MenuIconRgb = [212, 212, 216]
export const MENU_ICON_LIGHT_ACCENT_RGB: MenuIconRgb = [2, 132, 199]
export const MENU_ICON_DARK_ACCENT_RGB: MenuIconRgb = [56, 189, 248]
export const MENU_ICON_LIGHT_WARNING_RGB: MenuIconRgb = [217, 119, 6]
export const MENU_ICON_DARK_WARNING_RGB: MenuIconRgb = [251, 191, 36]
export const MENU_ICON_LIGHT_SUCCESS_RGB: MenuIconRgb = [22, 163, 74]
export const MENU_ICON_DARK_SUCCESS_RGB: MenuIconRgb = [74, 222, 128]
export const MENU_ICON_MAC_TEMPLATE_RGB: MenuIconRgb = [0, 0, 0]

export type MenuIconTone = 'default' | 'accent' | 'warning' | 'success'

export function resolveMenuIconRgb(
  theme: AppTheme,
  tone: MenuIconTone = 'default',
  isMac = process.platform === 'darwin',
): MenuIconRgb {
  if (isMac) {
    return MENU_ICON_MAC_TEMPLATE_RGB
  }
  const isDark = theme === 'dark'
  if (tone === 'accent') {
    return isDark ? MENU_ICON_DARK_ACCENT_RGB : MENU_ICON_LIGHT_ACCENT_RGB
  }
  if (tone === 'warning') {
    return isDark ? MENU_ICON_DARK_WARNING_RGB : MENU_ICON_LIGHT_WARNING_RGB
  }
  if (tone === 'success') {
    return isDark ? MENU_ICON_DARK_SUCCESS_RGB : MENU_ICON_LIGHT_SUCCESS_RGB
  }
  return isDark ? MENU_ICON_DARK_RGB : MENU_ICON_LIGHT_RGB
}

class PathCursor {
  private pos = 0
  private readonly len: number

  constructor(private readonly d: string) {
    this.len = d.length
  }

  get offset(): number {
    return this.pos
  }

  skipSeparators(): void {
    while (this.pos < this.len) {
      const ch = this.d.charCodeAt(this.pos)
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44) {
        this.pos += 1
      } else {
        break
      }
    }
  }

  hasMore(): boolean {
    this.skipSeparators()
    return this.pos < this.len
  }

  peekCommand(): string | null {
    this.skipSeparators()
    if (this.pos >= this.len) return null
    const code = this.d.charCodeAt(this.pos)
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ? this.d[this.pos]! : null
  }

  readCommand(): string {
    this.skipSeparators()
    const ch = this.d[this.pos]!
    this.pos += 1
    return ch
  }

  readFlag(): number | null {
    this.skipSeparators()
    if (this.pos >= this.len) return null
    const ch = this.d[this.pos]
    if (ch === '0' || ch === '1') {
      this.pos += 1
      return ch === '1' ? 1 : 0
    }
    return null
  }

  readNumber(): number | null {
    this.skipSeparators()
    if (this.pos >= this.len) return null
    const start = this.pos
    if (this.d[this.pos] === '+' || this.d[this.pos] === '-') {
      this.pos += 1
    }
    let hasDigits = false
    while (this.pos < this.len && this.d[this.pos]! >= '0' && this.d[this.pos]! <= '9') {
      this.pos += 1
      hasDigits = true
    }
    if (this.pos < this.len && this.d[this.pos] === '.') {
      this.pos += 1
      while (this.pos < this.len && this.d[this.pos]! >= '0' && this.d[this.pos]! <= '9') {
        this.pos += 1
        hasDigits = true
      }
    }
    if (!hasDigits) {
      this.pos = start
      return null
    }
    if (this.pos < this.len && (this.d[this.pos] === 'e' || this.d[this.pos] === 'E')) {
      const expStart = this.pos
      this.pos += 1
      if (this.pos < this.len && (this.d[this.pos] === '+' || this.d[this.pos] === '-')) {
        this.pos += 1
      }
      let hasExpDigits = false
      while (this.pos < this.len && this.d[this.pos]! >= '0' && this.d[this.pos]! <= '9') {
        this.pos += 1
        hasExpDigits = true
      }
      if (!hasExpDigits) {
        this.pos = expStart
      }
    }
    const parsed = Number.parseFloat(this.d.slice(start, this.pos))
    return Number.isFinite(parsed) ? parsed : null
  }
}

function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
}

function appendArcSegments(
  segments: Segment[],
  x1: number,
  y1: number,
  rawRx: number,
  rawRy: number,
  phiDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
): void {
  if (x1 === x2 && y1 === y2) return
  let rx = Math.abs(rawRx)
  let ry = Math.abs(rawRy)
  if (rx < 1e-6 || ry < 1e-6) {
    segments.push({ x1, y1, x2, y2 })
    return
  }

  const phi = (phiDeg * Math.PI) / 180
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)
  const dx2 = (x1 - x2) / 2
  const dy2 = (y1 - y2) / 2
  const x1p = cosPhi * dx2 + sinPhi * dy2
  const y1p = -sinPhi * dx2 + cosPhi * dy2

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
  if (lambda > 1) {
    const scale = Math.sqrt(lambda)
    rx *= scale
    ry *= scale
  }

  const rx2 = rx * rx
  const ry2 = ry * ry
  const x1p2 = x1p * x1p
  const y1p2 = y1p * y1p
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2)
  const den = rx2 * y1p2 + ry2 * x1p2
  const sign = largeArcFlag === sweepFlag ? -1 : 1
  const coef = den > 0 ? sign * Math.sqrt(num / den) : 0
  const cxp = coef * ((rx * y1p) / ry)
  const cyp = coef * (-(ry * x1p) / rx)

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2

  const theta1 = vectorAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
  let dTheta = vectorAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry,
  )
  if (sweepFlag === 0 && dTheta > 0) {
    dTheta -= Math.PI * 2
  } else if (sweepFlag === 1 && dTheta < 0) {
    dTheta += Math.PI * 2
  }

  const steps = Math.max(6, Math.ceil(Math.abs(dTheta) / (Math.PI / 16)))
  let prevX = x1
  let prevY = y1
  for (let i = 1; i <= steps; i += 1) {
    const theta = theta1 + (dTheta * i) / steps
    const cosT = Math.cos(theta)
    const sinT = Math.sin(theta)
    const nx = i === steps ? x2 : cx + cosPhi * rx * cosT - sinPhi * ry * sinT
    const ny = i === steps ? y2 : cy + sinPhi * rx * cosT + cosPhi * ry * sinT
    segments.push({ x1: prevX, y1: prevY, x2: nx, y2: ny })
    prevX = nx
    prevY = ny
  }
}

function appendCubicSegments(
  segments: Segment[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  const steps = 12
  let prevX = x0
  let prevY = y0
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps
    const mt = 1 - t
    const nx =
      i === steps
        ? x3
        : mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3
    const ny =
      i === steps
        ? y3
        : mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3
    segments.push({ x1: prevX, y1: prevY, x2: nx, y2: ny })
    prevX = nx
    prevY = ny
  }
}

function appendQuadraticSegments(
  segments: Segment[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const steps = 10
  let prevX = x0
  let prevY = y0
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps
    const mt = 1 - t
    const nx = i === steps ? x2 : mt * mt * x0 + 2 * mt * t * x1 + t * t * x2
    const ny = i === steps ? y2 : mt * mt * y0 + 2 * mt * t * y1 + t * t * y2
    segments.push({ x1: prevX, y1: prevY, x2: nx, y2: ny })
    prevX = nx
    prevY = ny
  }
}

function compilePathData(d: string, segments: Segment[]): void {
  const cursor = new PathCursor(d)
  let cx = 0
  let cy = 0
  let startX = 0
  let startY = 0
  let lastCmd = ''
  let lastCubicCtrlX = 0
  let lastCubicCtrlY = 0
  let lastQuadCtrlX = 0
  let lastQuadCtrlY = 0

  while (cursor.hasMore()) {
    const prevPos = cursor.offset
    const nextCmd = cursor.peekCommand()
    let cmd: string
    if (nextCmd) {
      cmd = cursor.readCommand()
    } else if (lastCmd) {
      cmd = lastCmd === 'M' ? 'L' : lastCmd === 'm' ? 'l' : lastCmd
    } else {
      break
    }

    switch (cmd) {
      case 'M':
      case 'm': {
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (x === null || y === null) return
        cx = cmd === 'm' ? cx + x : x
        cy = cmd === 'm' ? cy + y : y
        startX = cx
        startY = cy
        lastCmd = cmd
        break
      }
      case 'L':
      case 'l': {
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (x === null || y === null) return
        const nx = cmd === 'l' ? cx + x : x
        const ny = cmd === 'l' ? cy + y : y
        segments.push({ x1: cx, y1: cy, x2: nx, y2: ny })
        cx = nx
        cy = ny
        lastCmd = cmd
        break
      }
      case 'H':
      case 'h': {
        const x = cursor.readNumber()
        if (x === null) return
        const nx = cmd === 'h' ? cx + x : x
        segments.push({ x1: cx, y1: cy, x2: nx, y2: cy })
        cx = nx
        lastCmd = cmd
        break
      }
      case 'V':
      case 'v': {
        const y = cursor.readNumber()
        if (y === null) return
        const ny = cmd === 'v' ? cy + y : y
        segments.push({ x1: cx, y1: cy, x2: cx, y2: ny })
        cy = ny
        lastCmd = cmd
        break
      }
      case 'C':
      case 'c': {
        const x1 = cursor.readNumber()
        const y1 = cursor.readNumber()
        const x2 = cursor.readNumber()
        const y2 = cursor.readNumber()
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) {
          return
        }
        const ax1 = cmd === 'c' ? cx + x1 : x1
        const ay1 = cmd === 'c' ? cy + y1 : y1
        const ax2 = cmd === 'c' ? cx + x2 : x2
        const ay2 = cmd === 'c' ? cy + y2 : y2
        const ax = cmd === 'c' ? cx + x : x
        const ay = cmd === 'c' ? cy + y : y
        appendCubicSegments(segments, cx, cy, ax1, ay1, ax2, ay2, ax, ay)
        lastCubicCtrlX = ax2
        lastCubicCtrlY = ay2
        cx = ax
        cy = ay
        lastCmd = cmd
        break
      }
      case 'S':
      case 's': {
        const x2 = cursor.readNumber()
        const y2 = cursor.readNumber()
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (x2 === null || y2 === null || x === null || y === null) return
        const isPrevCubic =
          lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's'
        const ax1 = isPrevCubic ? 2 * cx - lastCubicCtrlX : cx
        const ay1 = isPrevCubic ? 2 * cy - lastCubicCtrlY : cy
        const ax2 = cmd === 's' ? cx + x2 : x2
        const ay2 = cmd === 's' ? cy + y2 : y2
        const ax = cmd === 's' ? cx + x : x
        const ay = cmd === 's' ? cy + y : y
        appendCubicSegments(segments, cx, cy, ax1, ay1, ax2, ay2, ax, ay)
        lastCubicCtrlX = ax2
        lastCubicCtrlY = ay2
        cx = ax
        cy = ay
        lastCmd = cmd
        break
      }
      case 'Q':
      case 'q': {
        const x1 = cursor.readNumber()
        const y1 = cursor.readNumber()
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (x1 === null || y1 === null || x === null || y === null) return
        const ax1 = cmd === 'q' ? cx + x1 : x1
        const ay1 = cmd === 'q' ? cy + y1 : y1
        const ax = cmd === 'q' ? cx + x : x
        const ay = cmd === 'q' ? cy + y : y
        appendQuadraticSegments(segments, cx, cy, ax1, ay1, ax, ay)
        lastQuadCtrlX = ax1
        lastQuadCtrlY = ay1
        cx = ax
        cy = ay
        lastCmd = cmd
        break
      }
      case 'T':
      case 't': {
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (x === null || y === null) return
        const isPrevQuad =
          lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't'
        const ax1 = isPrevQuad ? 2 * cx - lastQuadCtrlX : cx
        const ay1 = isPrevQuad ? 2 * cy - lastQuadCtrlY : cy
        const ax = cmd === 't' ? cx + x : x
        const ay = cmd === 't' ? cy + y : y
        appendQuadraticSegments(segments, cx, cy, ax1, ay1, ax, ay)
        lastQuadCtrlX = ax1
        lastQuadCtrlY = ay1
        cx = ax
        cy = ay
        lastCmd = cmd
        break
      }
      case 'A':
      case 'a': {
        const rx = cursor.readNumber()
        const ry = cursor.readNumber()
        const rot = cursor.readNumber()
        const largeArc = cursor.readFlag()
        const sweep = cursor.readFlag()
        const x = cursor.readNumber()
        const y = cursor.readNumber()
        if (
          rx === null ||
          ry === null ||
          rot === null ||
          largeArc === null ||
          sweep === null ||
          x === null ||
          y === null
        ) {
          return
        }
        const ax = cmd === 'a' ? cx + x : x
        const ay = cmd === 'a' ? cy + y : y
        appendArcSegments(segments, cx, cy, rx, ry, rot, largeArc, sweep, ax, ay)
        cx = ax
        cy = ay
        lastCmd = cmd
        break
      }
      case 'Z':
      case 'z': {
        if (cx !== startX || cy !== startY) {
          segments.push({ x1: cx, y1: cy, x2: startX, y2: startY })
        }
        cx = startX
        cy = startY
        lastCmd = ''
        break
      }
      default:
        return
    }
    if (cursor.offset === prevPos) {
      break
    }
  }
}

const compiledShapesCache = new WeakMap<readonly MenuIconSvgShape[], CompiledMenuIconGeometry>()
let vectorIconCacheByShapes = new WeakMap<readonly MenuIconSvgShape[], Map<string, NativeImage>>()
const MAX_VARIANTS_PER_VECTOR_ICON = 16

function createEmptyBounds(): Bounds2D {
  return {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  }
}

function expandBounds(
  bounds: Bounds2D,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  if (minX < bounds.minX) bounds.minX = minX
  if (maxX > bounds.maxX) bounds.maxX = maxX
  if (minY < bounds.minY) bounds.minY = minY
  if (maxY > bounds.maxY) bounds.maxY = maxY
}

function compileSegments(
  rawSegments: readonly Segment[],
  strokeBounds: Bounds2D,
): CompiledSegment[] {
  const segments: CompiledSegment[] = new Array(rawSegments.length)
  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i]!
    const vx = seg.x2 - seg.x1
    const vy = seg.y2 - seg.y1
    const lenSq = vx * vx + vy * vy
    const minX = seg.x1 < seg.x2 ? seg.x1 : seg.x2
    const maxX = seg.x1 > seg.x2 ? seg.x1 : seg.x2
    const minY = seg.y1 < seg.y2 ? seg.y1 : seg.y2
    const maxY = seg.y1 > seg.y2 ? seg.y1 : seg.y2
    expandBounds(strokeBounds, minX, maxX, minY, maxY)
    segments[i] = {
      x1: seg.x1,
      y1: seg.y1,
      vx,
      vy,
      invLenSq: lenSq > 1e-10 ? 1 / lenSq : 0,
      minX,
      maxX,
      minY,
      maxY,
    }
  }
  return segments
}

export function compileMenuIconShapes(
  shapes: readonly MenuIconSvgShape[],
): CompiledMenuIconGeometry {
  const cached = compiledShapesCache.get(shapes)
  if (cached) return cached

  const rawSegments: Segment[] = []
  const circles: CircleShape[] = []
  const rects: RoundedRectStroke[] = []
  const filledCircles: CircleShape[] = []
  const circleHalves: CircleShape[] = []
  const strokeBounds = createEmptyBounds()
  const fillBounds = createEmptyBounds()

  for (const shape of shapes) {
    if (shape[0] === 'path') {
      compilePathData(shape[1], rawSegments)
    } else if (shape[0] === 'line') {
      rawSegments.push({ x1: shape[1], y1: shape[2], x2: shape[3], y2: shape[4] })
    } else if (shape[0] === 'circle') {
      const c: CircleShape = { cx: shape[1], cy: shape[2], r: shape[3] }
      circles.push(c)
      expandBounds(strokeBounds, c.cx - c.r, c.cx + c.r, c.cy - c.r, c.cy + c.r)
    } else if (shape[0] === 'rect') {
      const [, x, y, w, h, rx = 0] = shape
      const rect: RoundedRectStroke = {
        cx: x + w / 2,
        cy: y + h / 2,
        hw: w / 2,
        hh: h / 2,
        r: Math.max(0, Math.min(rx, w / 2, h / 2)),
      }
      rects.push(rect)
      expandBounds(
        strokeBounds,
        rect.cx - rect.hw,
        rect.cx + rect.hw,
        rect.cy - rect.hh,
        rect.cy + rect.hh,
      )
    } else if (shape[0] === 'filled-circle') {
      const c: CircleShape = { cx: shape[1], cy: shape[2], r: shape[3] }
      filledCircles.push(c)
      expandBounds(fillBounds, c.cx - c.r, c.cx + c.r, c.cy - c.r, c.cy + c.r)
    } else if (shape[0] === 'circle-half') {
      const c: CircleShape = { cx: shape[1], cy: shape[2], r: shape[3] }
      circleHalves.push(c)
      expandBounds(fillBounds, c.cx - c.r, c.cx + c.r, c.cy - c.r, c.cy + c.r)
    }
  }

  const compiled: CompiledMenuIconGeometry = {
    segments: compileSegments(rawSegments, strokeBounds),
    circles,
    rects,
    filledCircles,
    circleHalves,
    strokeBounds,
    fillBounds,
  }
  compiledShapesCache.set(shapes, compiled)
  return compiled
}

function distanceToRoundedRectStroke(px: number, py: number, rect: RoundedRectStroke): number {
  const qx = Math.abs(px - rect.cx) - (rect.hw - rect.r)
  const qy = Math.abs(py - rect.cy) - (rect.hh - rect.r)
  const ox = qx > 0 ? qx : 0
  const oy = qy > 0 ? qy : 0
  const outside = Math.sqrt(ox * ox + oy * oy)
  const inside = Math.min(qx > qy ? qx : qy, 0)
  return Math.abs(outside + inside - rect.r)
}

function collectRowSegments(
  segments: readonly CompiledSegment[],
  py: number,
  strokeCutoff: number,
  out: CompiledSegment[],
): number {
  const bandMinY = py - strokeCutoff
  const bandMaxY = py + strokeCutoff
  let count = 0
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!
    if (seg.maxY >= bandMinY && seg.minY <= bandMaxY) {
      out[count] = seg
      count += 1
    }
  }
  return count
}

function computeStrokeDistance(
  px: number,
  py: number,
  rowSegs: readonly CompiledSegment[],
  rowSegCount: number,
  geom: CompiledMenuIconGeometry,
  strokeCutoff: number,
  strokeCutoffSq: number,
  fullCovDist: number,
  fullCovDistSq: number,
): number {
  let minSegDistSq = strokeCutoffSq
  if (rowSegCount > 0) {
    const bandMinX = px - strokeCutoff
    const bandMaxX = px + strokeCutoff
    for (let i = 0; i < rowSegCount; i += 1) {
      const seg = rowSegs[i]!
      if (seg.maxX < bandMinX || seg.minX > bandMaxX) continue
      let dx: number
      let dy: number
      if (seg.invLenSq === 0) {
        dx = px - seg.x1
        dy = py - seg.y1
      } else {
        let t = ((px - seg.x1) * seg.vx + (py - seg.y1) * seg.vy) * seg.invLenSq
        if (t < 0) t = 0
        else if (t > 1) t = 1
        dx = px - (seg.x1 + t * seg.vx)
        dy = py - (seg.y1 + t * seg.vy)
      }
      const distSq = dx * dx + dy * dy
      if (distSq < minSegDistSq) {
        minSegDistSq = distSq
        if (minSegDistSq <= fullCovDistSq) break
      }
    }
  }

  let minDist = minSegDistSq < strokeCutoffSq ? Math.sqrt(minSegDistSq) : strokeCutoff
  if (minDist <= fullCovDist) return minDist

  const circles = geom.circles
  for (let i = 0; i < circles.length; i += 1) {
    const circle = circles[i]!
    const dx = px - circle.cx
    const dy = py - circle.cy
    const d = Math.abs(Math.sqrt(dx * dx + dy * dy) - circle.r)
    if (d < minDist) minDist = d
  }
  const rects = geom.rects
  for (let i = 0; i < rects.length; i += 1) {
    const d = distanceToRoundedRectStroke(px, py, rects[i]!)
    if (d < minDist) minDist = d
  }
  return minDist
}

function computeFillDistance(
  px: number,
  py: number,
  geom: CompiledMenuIconGeometry,
  fillCutoff: number,
): number {
  let minDist = fillCutoff
  const filledCircles = geom.filledCircles
  for (let i = 0; i < filledCircles.length; i += 1) {
    const c = filledCircles[i]!
    const dx = px - c.cx
    const dy = py - c.cy
    const d = Math.sqrt(dx * dx + dy * dy) - c.r
    if (d < minDist) minDist = d
  }
  const circleHalves = geom.circleHalves
  for (let i = 0; i < circleHalves.length; i += 1) {
    const c = circleHalves[i]!
    const dx = px - c.cx
    const dy = py - c.cy
    const circD = Math.sqrt(dx * dx + dy * dy) - c.r
    const halfD = c.cx - px
    const d = circD > halfD ? circD : halfD
    if (d < minDist) minDist = d
  }
  return minDist
}

/**
 * Rasterizes compiled 24x24 menu icon geometry into a premultiplied BGRA bitmap suitable for
 * `nativeImage.createFromBitmap`.
 */
export function rasterizeCompiledGeometryToBgra(
  geom: CompiledMenuIconGeometry,
  pixelSize: number,
  rgb: MenuIconRgb,
  strokeWidth = MENU_ICON_DEFAULT_STROKE_WIDTH,
): Buffer {
  const size = Math.max(1, Math.round(pixelSize))
  const out = Buffer.alloc(size * size * 4)
  const pxStep = MENU_ICON_VIEWBOX_SIZE / size
  const halfStroke = strokeWidth / 2
  const strokeCutoff = halfStroke + 0.5 * pxStep
  const strokeCutoffSq = strokeCutoff * strokeCutoff
  const fullCovDist = halfStroke - 0.5 * pxStep
  const fullCovDistSq = fullCovDist > 0 ? fullCovDist * fullCovDist : -1
  const fillCutoff = 0.5 * pxStep
  const [r, g, b] = rgb

  const hasStroke =
    geom.segments.length > 0 || geom.circles.length > 0 || geom.rects.length > 0
  const hasFills = geom.filledCircles.length > 0 || geom.circleHalves.length > 0
  const { strokeBounds, fillBounds } = geom
  const rowSegs: CompiledSegment[] = []

  for (let iy = 0; iy < size; iy += 1) {
    const py = (iy + 0.5) * pxStep
    const rowInStroke =
      hasStroke &&
      py >= strokeBounds.minY - strokeCutoff &&
      py <= strokeBounds.maxY + strokeCutoff
    const rowInFill =
      hasFills && py >= fillBounds.minY - fillCutoff && py <= fillBounds.maxY + fillCutoff
    if (!rowInStroke && !rowInFill) continue

    const rowSegCount =
      rowInStroke && geom.segments.length > 0
        ? collectRowSegments(geom.segments, py, strokeCutoff, rowSegs)
        : 0

    const rowOffset = iy * size * 4
    for (let ix = 0; ix < size; ix += 1) {
      const px = (ix + 0.5) * pxStep
      let cov = 0

      if (
        rowInStroke &&
        px >= strokeBounds.minX - strokeCutoff &&
        px <= strokeBounds.maxX + strokeCutoff
      ) {
        const minStrokeDist = computeStrokeDistance(
          px,
          py,
          rowSegs,
          rowSegCount,
          geom,
          strokeCutoff,
          strokeCutoffSq,
          fullCovDist,
          fullCovDistSq,
        )
        if (minStrokeDist < strokeCutoff) {
          cov = Math.min(1, (strokeCutoff - minStrokeDist) / pxStep)
        }
      }

      if (
        cov < 1 &&
        rowInFill &&
        px >= fillBounds.minX - fillCutoff &&
        px <= fillBounds.maxX + fillCutoff
      ) {
        const minFillDist = computeFillDistance(px, py, geom, fillCutoff)
        if (minFillDist < fillCutoff) {
          const fillCov = Math.min(1, (fillCutoff - minFillDist) / pxStep)
          if (fillCov > cov) cov = fillCov
        }
      }

      if (cov <= 0) continue

      const a = Math.round(cov * 255)
      if (a <= 0) continue

      const offset = rowOffset + ix * 4
      out[offset] = Math.round((b * a) / 255)
      out[offset + 1] = Math.round((g * a) / 255)
      out[offset + 2] = Math.round((r * a) / 255)
      out[offset + 3] = a
    }
  }

  return out
}

/**
 * Rasterizes a crisp circular color badge (e.g. account color dot) with a subtle edge ring into a
 * premultiplied BGRA bitmap.
 */
export function rasterizeColorDotToBgra(
  pixelSize: number,
  fillRgb: MenuIconRgb,
  ringRgb: MenuIconRgb,
  ringOpacity = 0.2,
): Buffer {
  const size = Math.max(1, Math.round(pixelSize))
  const out = Buffer.alloc(size * size * 4)
  const pxStep = MENU_ICON_VIEWBOX_SIZE / size
  const center = MENU_ICON_VIEWBOX_SIZE / 2
  const radius = 6.0
  const ringHalfWidth = 0.9
  const maxDist = radius + ringHalfWidth + 0.5 * pxStep
  const maxDistSq = maxDist * maxDist
  const [fr, fg, fb] = fillRgb
  const [rr, rg, rb] = ringRgb

  for (let iy = 0; iy < size; iy += 1) {
    const py = (iy + 0.5) * pxStep
    const dy = py - center
    const dySq = dy * dy
    if (dySq > maxDistSq) continue
    const rowOffset = iy * size * 4
    for (let ix = 0; ix < size; ix += 1) {
      const px = (ix + 0.5) * pxStep
      const dx = px - center
      const distSq = dx * dx + dySq
      if (distSq > maxDistSq) continue
      const dist = Math.sqrt(distSq)
      const fillAlpha = Math.max(0, Math.min(1, (radius + 0.5 * pxStep - dist) / pxStep))
      const ringDist = Math.abs(dist - radius)
      const ringCov = Math.max(0, Math.min(1, (ringHalfWidth + 0.5 * pxStep - ringDist) / pxStep))
      const srcAlpha = ringCov * ringOpacity

      const outAlpha = srcAlpha + fillAlpha * (1 - srcAlpha)
      if (outAlpha <= 0) continue

      const premulR = rr * srcAlpha + fr * fillAlpha * (1 - srcAlpha)
      const premulG = rg * srcAlpha + fg * fillAlpha * (1 - srcAlpha)
      const premulB = rb * srcAlpha + fb * fillAlpha * (1 - srcAlpha)

      const a = Math.round(outAlpha * 255)
      if (a <= 0) continue

      const offset = rowOffset + ix * 4
      out[offset] = Math.max(0, Math.min(a, Math.round(premulB)))
      out[offset + 1] = Math.max(0, Math.min(a, Math.round(premulG)))
      out[offset + 2] = Math.max(0, Math.min(a, Math.round(premulR)))
      out[offset + 3] = a
    }
  }

  return out
}

/**
 * Returns a cached, theme- and DPI-aware 1x/2x `NativeImage` keyed by the immutable `shapes`
 * reference, so callers sharing the same shape definition (e.g. bookmark and toolbar menus)
 * automatically reuse compiled geometry and rasterized `NativeImage` instances without coupling.
 */
export function getCachedVectorMenuIcon(
  shapes: readonly MenuIconSvgShape[],
  theme: AppTheme = 'light',
  options?: {
    tone?: MenuIconTone
    logicalSize?: number
  },
): NativeImage | undefined {
  if (!Array.isArray(shapes)) return undefined
  const isMac = process.platform === 'darwin'
  const normalizedTheme = resolveMenuTheme(theme)
  const tone: MenuIconTone = options?.tone ?? 'default'
  const rawSize = options?.logicalSize ?? MENU_ICON_DEFAULT_LOGICAL_SIZE
  const size =
    Number.isFinite(rawSize) && rawSize > 0
      ? Math.round(rawSize)
      : MENU_ICON_DEFAULT_LOGICAL_SIZE
  const variantKey = isMac ? `mac:${size}` : `${normalizedTheme}:${tone}:${size}`

  let variants = vectorIconCacheByShapes.get(shapes)
  const cached = variants?.get(variantKey)
  if (cached) {
    return cached
  }

  const geom = compileMenuIconShapes(shapes)
  const rgb = resolveMenuIconRgb(normalizedTheme, tone, isMac)
  const icon = buildCompositeMenuNativeImage(
    (pixelSize) => rasterizeCompiledGeometryToBgra(geom, pixelSize, rgb),
    { logicalSize: size, isTemplate: isMac },
  )
  if (icon) {
    if (!variants) {
      variants = new Map()
      vectorIconCacheByShapes.set(shapes, variants)
    }
    setBoundedCacheEntry(variants, variantKey, icon, MAX_VARIANTS_PER_VECTOR_ICON)
  }
  return icon
}

/** Clears the shared vector menu icon `NativeImage` cache (used in unit tests). */
export function clearVectorMenuIconCacheForTests(): void {
  vectorIconCacheByShapes = new WeakMap()
}

export function buildCompositeMenuNativeImage(
  rasterize: (pixelSize: number) => Buffer,
  options?: {
    logicalSize?: number
    isTemplate?: boolean
  },
): NativeImage | undefined {
  let api: typeof nativeImage | undefined
  try {
    api = nativeImage
  } catch {
    return undefined
  }
  if (typeof api?.createFromBitmap !== 'function') {
    return undefined
  }
  const rawSize = options?.logicalSize ?? MENU_ICON_DEFAULT_LOGICAL_SIZE
  const logicalSize =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : MENU_ICON_DEFAULT_LOGICAL_SIZE

  try {
    const bgra1x = rasterize(logicalSize)
    const img1x = api.createFromBitmap(bgra1x, {
      width: logicalSize,
      height: logicalSize,
    })
    if (!img1x || (typeof img1x.isEmpty === 'function' && img1x.isEmpty())) {
      return undefined
    }

    let result: NativeImage = img1x
    if (typeof api.createEmpty === 'function' && typeof img1x.toPNG === 'function') {
      const composite = api.createEmpty()
      if (composite && typeof composite.addRepresentation === 'function') {
        let added = 0
        const png1x = img1x.toPNG()
        if (png1x && png1x.length > 0) {
          composite.addRepresentation({ scaleFactor: 1.0, buffer: png1x })
          added += 1
        }
        const size2x = logicalSize * 2
        const bgra2x = rasterize(size2x)
        const img2x = api.createFromBitmap(bgra2x, {
          width: size2x,
          height: size2x,
        })
        if (
          img2x &&
          (typeof img2x.isEmpty !== 'function' || !img2x.isEmpty()) &&
          typeof img2x.toPNG === 'function'
        ) {
          const png2x = img2x.toPNG()
          if (png2x && png2x.length > 0) {
            composite.addRepresentation({ scaleFactor: 2.0, buffer: png2x })
            added += 1
          }
        }
        if (added > 0 && (typeof composite.isEmpty !== 'function' || !composite.isEmpty())) {
          result = composite
        }
      }
    }

    if (options?.isTemplate && typeof result.setTemplateImage === 'function') {
      result.setTemplateImage(true)
    }

    return result
  } catch {
    return undefined
  }
}

export function resolveMenuTheme(rawTheme?: string | null): AppTheme {
  return rawTheme === 'dark' ? 'dark' : 'light'
}

export function setBoundedCacheEntry<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number,
): void {
  if (cache.has(key)) {
    cache.delete(key)
  } else if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }
  cache.set(key, value)
}

export function parseHexColorToRgb(
  rawColor: string | null | undefined,
  fallback: MenuIconRgb = [56, 189, 248],
): MenuIconRgb {
  if (typeof rawColor !== 'string') return fallback
  const trimmed = rawColor.trim()
  const hex = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ]
  }
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return [
      Number.parseInt(hex[0]! + hex[0]!, 16),
      Number.parseInt(hex[1]! + hex[1]!, 16),
      Number.parseInt(hex[2]! + hex[2]!, 16),
    ]
  }
  return fallback
}
