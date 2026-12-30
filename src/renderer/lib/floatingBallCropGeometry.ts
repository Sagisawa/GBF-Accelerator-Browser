import { FLOATING_BALL_ICON_IMAGE_SIZE_PX } from '@shared/floatingBall'

/**
 * Pure 2D crop-box geometry for the interactive floating-ball image crop modal.
 *
 * Kept free of DOM, Canvas, File, and binary-header dependencies so stage fit, border/corner
 * hit-testing, free & 1:1 resizing, and bounded output rect resolution can be reasoned about
 * and unit-tested independently.
 */

export interface FloatingBallCropRect {
  sx: number
  sy: number
  sWidth: number
  sHeight: number
  targetWidth: number
  targetHeight: number
}

export type FloatingBallCropHandle =
  | 'move'
  | 'n'
  | 's'
  | 'w'
  | 'e'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'

export type FloatingBallCropAspectMode = 'free' | 'square'

export interface FloatingBallCropBox {
  /** Left edge in source-image pixels `[0, imageWidth)`. */
  x: number
  /** Top edge in source-image pixels `[0, imageHeight)`. */
  y: number
  /** Width in source-image pixels `(0, imageWidth]`. */
  width: number
  /** Height in source-image pixels `(0, imageHeight]`. */
  height: number
}

export interface FloatingBallCropStageLayout {
  x: number
  y: number
  width: number
  height: number
  scale: number
}

function clampValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function computeBoundedAspectSize(
  width: number,
  height: number,
  maxEdge = FLOATING_BALL_ICON_IMAGE_SIZE_PX,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width))
  const safeH = Math.max(1, Math.round(height))
  const longest = Math.max(safeW, safeH)
  if (longest <= maxEdge) {
    return { width: safeW, height: safeH }
  }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  }
}

export function computeFloatingBallCropStageLayout(
  width: number,
  height: number,
  stageSizePx: number,
  paddingPx: number,
): FloatingBallCropStageLayout {
  const safeW = Math.max(1, width)
  const safeH = Math.max(1, height)
  const inner = Math.max(1, stageSizePx - paddingPx * 2)
  const scale = Math.min(inner / safeW, inner / safeH)
  const dispW = safeW * scale
  const dispH = safeH * scale
  return {
    x: (stageSizePx - dispW) / 2,
    y: (stageSizePx - dispH) / 2,
    width: dispW,
    height: dispH,
    scale,
  }
}

export function createDefaultFloatingBallCropBox(
  width: number,
  height: number,
  aspectMode: FloatingBallCropAspectMode = 'free',
): FloatingBallCropBox {
  const safeW = Math.max(1, width)
  const safeH = Math.max(1, height)
  if (aspectMode === 'square') {
    const side = Math.min(safeW, safeH)
    return {
      x: (safeW - side) / 2,
      y: (safeH - side) / 2,
      width: side,
      height: side,
    }
  }
  return {
    x: 0,
    y: 0,
    width: safeW,
    height: safeH,
  }
}

export function clampFloatingBallCropBox(
  imageWidth: number,
  imageHeight: number,
  box: FloatingBallCropBox,
  minSize = 1,
): FloatingBallCropBox {
  const safeW = Math.max(1, imageWidth)
  const safeH = Math.max(1, imageHeight)
  const minW = Math.min(safeW, Math.max(1, Number.isFinite(minSize) ? minSize : 1))
  const minH = Math.min(safeH, Math.max(1, Number.isFinite(minSize) ? minSize : 1))
  const width = clampValue(box.width, minW, safeW)
  const height = clampValue(box.height, minH, safeH)
  const x = clampValue(box.x, 0, safeW - width)
  const y = clampValue(box.y, 0, safeH - height)
  return { x, y, width, height }
}

export function snapFloatingBallCropBoxToSquare(
  imageWidth: number,
  imageHeight: number,
  box: FloatingBallCropBox,
  minSize = 1,
): FloatingBallCropBox {
  const safeW = Math.max(1, imageWidth)
  const safeH = Math.max(1, imageHeight)
  const clamped = clampFloatingBallCropBox(safeW, safeH, box, minSize)
  const minSq = Math.min(safeW, safeH, Math.max(1, Number.isFinite(minSize) ? minSize : 1))
  const maxSq = Math.min(safeW, safeH)
  const side = clampValue(Math.min(clamped.width, clamped.height), minSq, maxSq)
  const cx = clamped.x + clamped.width / 2
  const cy = clamped.y + clamped.height / 2
  return {
    x: clampValue(cx - side / 2, 0, safeW - side),
    y: clampValue(cy - side / 2, 0, safeH - side),
    width: side,
    height: side,
  }
}

export function moveFloatingBallCropBox(
  imageWidth: number,
  imageHeight: number,
  startBox: FloatingBallCropBox,
  deltaSrcX: number,
  deltaSrcY: number,
): FloatingBallCropBox {
  const clamped = clampFloatingBallCropBox(imageWidth, imageHeight, startBox)
  return {
    x: clampValue(clamped.x + deltaSrcX, 0, imageWidth - clamped.width),
    y: clampValue(clamped.y + deltaSrcY, 0, imageHeight - clamped.height),
    width: clamped.width,
    height: clamped.height,
  }
}

export function resizeFloatingBallCropBox(
  imageWidth: number,
  imageHeight: number,
  startBox: FloatingBallCropBox,
  handle: FloatingBallCropHandle,
  deltaSrcX: number,
  deltaSrcY: number,
  options?: { lockSquare?: boolean; minSize?: number },
): FloatingBallCropBox {
  const safeW = Math.max(1, imageWidth)
  const safeH = Math.max(1, imageHeight)
  const minSize = Math.max(1, Number.isFinite(options?.minSize) ? options!.minSize! : 1)
  if (handle === 'move') {
    return moveFloatingBallCropBox(safeW, safeH, startBox, deltaSrcX, deltaSrcY)
  }

  const base = clampFloatingBallCropBox(safeW, safeH, startBox, minSize)
  const left = base.x
  const top = base.y
  const right = base.x + base.width
  const bottom = base.y + base.height

  if (options?.lockSquare) {
    const minSq = Math.min(safeW, safeH, minSize)
    const cx = (left + right) / 2
    const cy = (top + bottom) / 2
    if (handle === 'nw') {
      const maxSide = Math.min(right, bottom)
      const desired = (right - (left + deltaSrcX) + (bottom - (top + deltaSrcY))) / 2
      const side = clampValue(desired, minSq, maxSide)
      return { x: right - side, y: bottom - side, width: side, height: side }
    }
    if (handle === 'ne') {
      const maxSide = Math.min(safeW - left, bottom)
      const desired = (right + deltaSrcX - left + (bottom - (top + deltaSrcY))) / 2
      const side = clampValue(desired, minSq, maxSide)
      return { x: left, y: bottom - side, width: side, height: side }
    }
    if (handle === 'sw') {
      const maxSide = Math.min(right, safeH - top)
      const desired = (right - (left + deltaSrcX) + (bottom + deltaSrcY - top)) / 2
      const side = clampValue(desired, minSq, maxSide)
      return { x: right - side, y: top, width: side, height: side }
    }
    if (handle === 'se') {
      const maxSide = Math.min(safeW - left, safeH - top)
      const desired = (right + deltaSrcX - left + (bottom + deltaSrcY - top)) / 2
      const side = clampValue(desired, minSq, maxSide)
      return { x: left, y: top, width: side, height: side }
    }
    if (handle === 'n') {
      const maxSide = Math.min(bottom, safeW)
      const side = clampValue(bottom - (top + deltaSrcY), minSq, maxSide)
      return {
        x: clampValue(cx - side / 2, 0, safeW - side),
        y: bottom - side,
        width: side,
        height: side,
      }
    }
    if (handle === 's') {
      const maxSide = Math.min(safeH - top, safeW)
      const side = clampValue(bottom + deltaSrcY - top, minSq, maxSide)
      return {
        x: clampValue(cx - side / 2, 0, safeW - side),
        y: top,
        width: side,
        height: side,
      }
    }
    if (handle === 'w') {
      const maxSide = Math.min(right, safeH)
      const side = clampValue(right - (left + deltaSrcX), minSq, maxSide)
      return {
        x: right - side,
        y: clampValue(cy - side / 2, 0, safeH - side),
        width: side,
        height: side,
      }
    }
    // handle === 'e'
    const maxSide = Math.min(safeW - left, safeH)
    const side = clampValue(right + deltaSrcX - left, minSq, maxSide)
    return {
      x: left,
      y: clampValue(cy - side / 2, 0, safeH - side),
      width: side,
      height: side,
    }
  }

  const minW = Math.min(safeW, minSize)
  const minH = Math.min(safeH, minSize)
  let nextLeft = left
  let nextRight = right
  let nextTop = top
  let nextBottom = bottom

  if (handle.includes('w')) {
    nextLeft = clampValue(left + deltaSrcX, 0, right - minW)
  }
  if (handle.includes('e')) {
    nextRight = clampValue(right + deltaSrcX, left + minW, safeW)
  }
  if (handle.includes('n')) {
    nextTop = clampValue(top + deltaSrcY, 0, bottom - minH)
  }
  if (handle.includes('s')) {
    nextBottom = clampValue(bottom + deltaSrcY, top + minH, safeH)
  }

  return {
    x: nextLeft,
    y: nextTop,
    width: nextRight - nextLeft,
    height: nextBottom - nextTop,
  }
}

export function hitTestFloatingBallCropHandle(
  stageX: number,
  stageY: number,
  boxOnStage: { x: number; y: number; width: number; height: number },
  tolerancePx = 12,
): FloatingBallCropHandle | null {
  const left = boxOnStage.x
  const top = boxOnStage.y
  const right = left + boxOnStage.width
  const bottom = top + boxOnStage.height
  const inwardCornerX = Math.min(tolerancePx, boxOnStage.width / 3)
  const inwardCornerY = Math.min(tolerancePx, boxOnStage.height / 3)

  const corners: Array<{
    handle: FloatingBallCropHandle
    cx: number
    cy: number
    minX: number
    maxX: number
    minY: number
    maxY: number
  }> = [
    {
      handle: 'nw',
      cx: left,
      cy: top,
      minX: left - tolerancePx,
      maxX: left + inwardCornerX,
      minY: top - tolerancePx,
      maxY: top + inwardCornerY,
    },
    {
      handle: 'ne',
      cx: right,
      cy: top,
      minX: right - inwardCornerX,
      maxX: right + tolerancePx,
      minY: top - tolerancePx,
      maxY: top + inwardCornerY,
    },
    {
      handle: 'sw',
      cx: left,
      cy: bottom,
      minX: left - tolerancePx,
      maxX: left + inwardCornerX,
      minY: bottom - inwardCornerY,
      maxY: bottom + tolerancePx,
    },
    {
      handle: 'se',
      cx: right,
      cy: bottom,
      minX: right - inwardCornerX,
      maxX: right + tolerancePx,
      minY: bottom - inwardCornerY,
      maxY: bottom + tolerancePx,
    },
  ]

  let bestCorner: { handle: FloatingBallCropHandle; dist: number } | null = null
  for (const c of corners) {
    if (stageX >= c.minX && stageX <= c.maxX && stageY >= c.minY && stageY <= c.maxY) {
      const dist = Math.hypot(stageX - c.cx, stageY - c.cy)
      if (!bestCorner || dist < bestCorner.dist) {
        bestCorner = { handle: c.handle, dist }
      }
    }
  }
  if (bestCorner) return bestCorner.handle

  const inwardEdgeX = Math.min(tolerancePx, boxOnStage.width / 4)
  const inwardEdgeY = Math.min(tolerancePx, boxOnStage.height / 4)
  const edges: Array<{ handle: FloatingBallCropHandle; hit: boolean; dist: number }> = [
    {
      handle: 'n',
      hit:
        stageX >= left - tolerancePx &&
        stageX <= right + tolerancePx &&
        stageY >= top - tolerancePx &&
        stageY <= top + inwardEdgeY,
      dist: Math.abs(stageY - top),
    },
    {
      handle: 's',
      hit:
        stageX >= left - tolerancePx &&
        stageX <= right + tolerancePx &&
        stageY >= bottom - inwardEdgeY &&
        stageY <= bottom + tolerancePx,
      dist: Math.abs(stageY - bottom),
    },
    {
      handle: 'w',
      hit:
        stageY >= top - tolerancePx &&
        stageY <= bottom + tolerancePx &&
        stageX >= left - tolerancePx &&
        stageX <= left + inwardEdgeX,
      dist: Math.abs(stageX - left),
    },
    {
      handle: 'e',
      hit:
        stageY >= top - tolerancePx &&
        stageY <= bottom + tolerancePx &&
        stageX >= right - inwardEdgeX &&
        stageX <= right + tolerancePx,
      dist: Math.abs(stageX - right),
    },
  ]

  let bestEdge: { handle: FloatingBallCropHandle; dist: number } | null = null
  for (const e of edges) {
    if (e.hit && (!bestEdge || e.dist < bestEdge.dist)) {
      bestEdge = { handle: e.handle, dist: e.dist }
    }
  }
  if (bestEdge) return bestEdge.handle

  if (stageX > left && stageX < right && stageY > top && stageY < bottom) {
    return 'move'
  }
  return null
}

export function resolveFloatingBallCropBoxRect(
  imageWidth: number,
  imageHeight: number,
  box: FloatingBallCropBox,
  maxOutputSide = FLOATING_BALL_ICON_IMAGE_SIZE_PX,
): FloatingBallCropRect {
  const safeW = Math.max(1, Math.round(imageWidth))
  const safeH = Math.max(1, Math.round(imageHeight))
  const clamped = clampFloatingBallCropBox(safeW, safeH, box)
  const sx = Math.max(0, Math.min(safeW - 1, Math.round(clamped.x)))
  const sy = Math.max(0, Math.min(safeH - 1, Math.round(clamped.y)))
  let sWidth = Math.max(1, Math.min(safeW - sx, Math.round(clamped.width)))
  let sHeight = Math.max(1, Math.min(safeH - sy, Math.round(clamped.height)))
  if (Math.abs(clamped.width - clamped.height) < 0.001) {
    const side = Math.max(1, Math.min(safeW - sx, safeH - sy, Math.round(clamped.width)))
    sWidth = side
    sHeight = side
  }
  const target = computeBoundedAspectSize(sWidth, sHeight, maxOutputSide)
  return {
    sx,
    sy,
    sWidth,
    sHeight,
    targetWidth: target.width,
    targetHeight: target.height,
  }
}
