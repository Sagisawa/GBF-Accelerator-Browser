import 'virtual:platform-fonts'
import type { GestureOverlayFrame, GesturePoint } from '@shared/gestures'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    gestureOverlay?: {
      onFrame(cb: (frame: GestureOverlayFrame) => void): () => void
    }
  }
}

const root = document.getElementById('root') as HTMLDivElement | null
const canvas = document.getElementById('trail') as HTMLCanvasElement | null
const hud = document.getElementById('hud') as HTMLDivElement | null
const arrowsEl = document.getElementById('arrows') as HTMLDivElement | null
const labelEl = document.getElementById('label') as HTMLDivElement | null

function syncCanvasSize(): CanvasRenderingContext2D | null {
  if (!canvas) return null
  const dpr = window.devicePixelRatio || 1
  const width = Math.max(1, Math.floor(window.innerWidth))
  const height = Math.max(1, Math.floor(window.innerHeight))
  const targetW = Math.round(width * dpr)
  const targetH = Math.round(height * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  return ctx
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

let lastVisibleFrame: GestureOverlayFrame | null = null

function renderFrame(frame: GestureOverlayFrame): void {
  if (!root || !hud || !arrowsEl || !labelEl) return

  if (!frame.visible) {
    lastVisibleFrame = null
    root.classList.remove('fading')
    hud.style.display = 'none'
    syncCanvasSize()
    return
  }

  lastVisibleFrame = frame
  root.classList.toggle('fading', Boolean(frame.fading))

  const ctx = syncCanvasSize()
  if (ctx && frame.showTrail) {
    drawSmoothTrail(ctx, frame.points, frame.trailColor, frame.trailWidth)
  }

  if (frame.showHint && frame.arrowsText) {
    hud.style.display = 'flex'
    hud.classList.toggle('unmatched', !frame.matched)
    hud.style.borderColor = frame.matched ? frame.trailColor : 'rgba(148, 163, 184, 0.35)'
    arrowsEl.textContent = frame.arrowsText
    labelEl.textContent =
      frame.matched && frame.actionLabel
        ? frame.actionLabel
        : frame.unmatchedLabel || ''
  } else {
    hud.style.display = 'none'
  }
}

window.addEventListener('resize', () => {
  if (lastVisibleFrame) {
    renderFrame(lastVisibleFrame)
  }
})

window.gestureOverlay?.onFrame(renderFrame)
