import type { GestureOverlayFrame, GesturePoint } from '@shared/gestures'

export interface GestureOverlayControllerDeps {
  rootEl: HTMLDivElement
  canvasEl: HTMLCanvasElement
  hudEl: HTMLDivElement
  arrowsEl: HTMLDivElement
  labelEl: HTMLDivElement
}

export interface GestureOverlayController {
  renderFrame: (frame: GestureOverlayFrame) => void
  reset: () => void
  handleResize: () => void
}

function drawSmoothTrail(
  ctx: CanvasRenderingContext2D,
  points: readonly GesturePoint[],
  color: string,
  lineWidth: number,
): void {
  if (points.length < 2) return
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth
  ctx.shadowColor = color
  ctx.shadowBlur = 8

  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2
    const midY = (points[i].y + points[i + 1].y) / 2
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY)
  }
  const last = points[points.length - 1]
  ctx.lineTo(last.x, last.y)
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.shadowBlur = 0
  ctx.beginPath()
  ctx.arc(last.x, last.y, Math.max(2.5, lineWidth * 0.9), 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export function createGestureOverlayController(
  deps: GestureOverlayControllerDeps,
): GestureOverlayController {
  const { rootEl, canvasEl, hudEl, arrowsEl, labelEl } = deps
  let lastVisibleFrame: GestureOverlayFrame | null = null

  function syncCanvasSize(): CanvasRenderingContext2D | null {
    const dpr = window.devicePixelRatio || 1
    const width = Math.max(1, Math.floor(window.innerWidth))
    const height = Math.max(1, Math.floor(window.innerHeight))
    const targetW = Math.round(width * dpr)
    const targetH = Math.round(height * dpr)
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW
      canvasEl.height = targetH
    }
    const ctx = canvasEl.getContext('2d')
    if (!ctx) return null
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    return ctx
  }

  function clearAndHide(): void {
    lastVisibleFrame = null
    rootEl.style.display = 'none'
    rootEl.classList.remove('fading')
    hudEl.style.display = 'none'
    // Release HiDPI canvas backing memory immediately while gestures are idle so a persistent
    // bookmark/floating-ball window never keeps a full-viewport canvas allocated.
    if (canvasEl.width !== 0) canvasEl.width = 0
    if (canvasEl.height !== 0) canvasEl.height = 0
  }

  function renderFrame(frame: GestureOverlayFrame): void {
    if (!frame.visible) {
      clearAndHide()
      return
    }

    lastVisibleFrame = frame
    rootEl.style.display = ''
    rootEl.classList.toggle('fading', Boolean(frame.fading))

    const ctx = syncCanvasSize()
    if (ctx && frame.showTrail) {
      drawSmoothTrail(ctx, frame.points, frame.trailColor, frame.trailWidth)
    }

    if (frame.showHint && frame.arrowsText) {
      hudEl.style.display = 'flex'
      hudEl.classList.toggle('unmatched', !frame.matched)
      hudEl.style.borderColor = frame.matched ? frame.trailColor : 'rgba(148, 163, 184, 0.35)'
      arrowsEl.textContent = frame.arrowsText
      labelEl.textContent =
        frame.matched && frame.actionLabel ? frame.actionLabel : frame.unmatchedLabel || ''
    } else {
      hudEl.style.display = 'none'
    }
  }

  return {
    renderFrame,
    reset: clearAndHide,
    handleResize: () => {
      if (lastVisibleFrame) {
        renderFrame(lastVisibleFrame)
      }
    },
  }
}
