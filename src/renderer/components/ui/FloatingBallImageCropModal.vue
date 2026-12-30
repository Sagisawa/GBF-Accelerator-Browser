<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Crop, RotateCcw, X } from 'lucide-vue-next'
import { hexToRgb } from '@shared/floatingBall'
import { useI18n } from '../../i18n'
import {
  computeFloatingBallCropStageLayout,
  createDefaultFloatingBallCropBox,
  hitTestFloatingBallCropHandle,
  moveFloatingBallCropBox,
  resizeFloatingBallCropBox,
  resolveFloatingBallCropBoxRect,
  snapFloatingBallCropBoxToSquare,
  type FloatingBallCropAspectMode,
  type FloatingBallCropBox,
  type FloatingBallCropHandle,
  type FloatingBallCropRect,
} from '../../lib/floatingBallCropGeometry'
import type { DecodedBitmapLike } from '../../lib/floatingBallImagePrep'
import UiButton from './UiButton.vue'
import UiCardHeader from './UiCardHeader.vue'
import UiSegmentedControl from './UiSegmentedControl.vue'

const STAGE_SIZE_PX = 232
const STAGE_PADDING_PX = 14
const HANDLE_HIT_TOLERANCE_PX = 12
const MIN_CROP_STAGE_PX = 18
const PREVIEW_CANVAS_PX = 36

const HANDLE_CURSORS: Record<FloatingBallCropHandle, string> = {
  move: 'move',
  n: 'ns-resize',
  s: 'ns-resize',
  w: 'ew-resize',
  e: 'ew-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
}

const props = withDefaults(
  defineProps<{
    bitmap: DecodedBitmapLike
    ballName: string
    ballColor: string
    ballOpacity: number
    ballSaved: boolean
    submitting?: boolean
  }>(),
  {
    submitting: false,
  },
)

const emit = defineEmits<{
  cancel: []
  confirm: [rect: FloatingBallCropRect]
  'use-original': []
}>()

const { t } = useI18n()

const stageCanvasRef = ref<HTMLCanvasElement | null>(null)
const previewCanvasRef = ref<HTMLCanvasElement | null>(null)
const aspectMode = ref<FloatingBallCropAspectMode>('free')
const cropBox = ref<FloatingBallCropBox>(
  createDefaultFloatingBallCropBox(props.bitmap.width, props.bitmap.height, 'free'),
)
const activeHandle = ref<FloatingBallCropHandle | null>(null)
const hoveredHandle = ref<FloatingBallCropHandle | null>(null)

let activePointerId: number | null = null
let dragStartClientX = 0
let dragStartClientY = 0
let dragStartBox: FloatingBallCropBox | null = null
let drawRafId: number | null = null

const aspectModeOptions = computed(() => [
  { value: 'free', label: t('settings.floatingBall.iconImageCropModeFree') },
  { value: 'square', label: t('settings.floatingBall.iconImageCropModeSquare') },
])

const stageLayout = computed(() =>
  computeFloatingBallCropStageLayout(
    props.bitmap.width,
    props.bitmap.height,
    STAGE_SIZE_PX,
    STAGE_PADDING_PX,
  ),
)

const minCropSrcSize = computed(() => {
  const scale = stageLayout.value.scale
  const raw = scale > 0 ? MIN_CROP_STAGE_PX / scale : 1
  return Math.min(props.bitmap.width, props.bitmap.height, Math.max(1, raw))
})

const resolvedRect = computed(() =>
  resolveFloatingBallCropBoxRect(props.bitmap.width, props.bitmap.height, cropBox.value),
)

const outputSizeLabel = computed(
  () => `${resolvedRect.value.targetWidth}×${resolvedRect.value.targetHeight}`,
)

const isModified = computed(() => {
  if (aspectMode.value !== 'free') return true
  const b = cropBox.value
  return (
    Math.abs(b.x) > 0.5 ||
    Math.abs(b.y) > 0.5 ||
    Math.abs(b.width - props.bitmap.width) > 0.5 ||
    Math.abs(b.height - props.bitmap.height) > 0.5
  )
})

const stageCursor = computed(() => {
  if (props.submitting) return 'default'
  const handle = activeHandle.value ?? hoveredHandle.value
  return handle ? HANDLE_CURSORS[handle] : 'default'
})

const previewFramelessStyle = computed<Record<string, string>>(() => ({
  opacity: String(Math.max(0.55, props.ballOpacity)),
}))

const previewCanvasStyle = computed<Record<string, string>>(() => {
  const { r, g, b } = hexToRgb(props.ballColor)
  if (props.ballSaved) {
    return {
      opacity: '1',
      filter: `drop-shadow(0 2px 5px rgba(0, 0, 0, 0.34)) drop-shadow(0 0 5px rgba(${r}, ${g}, ${b}, 0.68))`,
    }
  }
  return {
    opacity: '0.62',
    filter: 'saturate(0.65) drop-shadow(0 1px 4px rgba(0, 0, 0, 0.28))',
  }
})

function getCropBoxOnStage(): { x: number; y: number; width: number; height: number } {
  const layout = stageLayout.value
  const box = cropBox.value
  return {
    x: layout.x + box.x * layout.scale,
    y: layout.y + box.y * layout.scale,
    width: box.width * layout.scale,
    height: box.height * layout.scale,
  }
}

function clientToStageCoords(clientX: number, clientY: number): { x: number; y: number } {
  const rect = stageCanvasRef.value?.getBoundingClientRect()
  if (rect && rect.width > 0 && rect.height > 0) {
    return {
      x: ((clientX - rect.left) / rect.width) * STAGE_SIZE_PX,
      y: ((clientY - rect.top) / rect.height) * STAGE_SIZE_PX,
    }
  }
  return { x: clientX, y: clientY }
}

function getStageScalePerClientPx(): number {
  const rect = stageCanvasRef.value?.getBoundingClientRect()
  if (rect && rect.width > 0) {
    return STAGE_SIZE_PX / rect.width
  }
  return 1
}

function isDarkTheme(): boolean {
  if (typeof document === 'undefined') return false
  return document.documentElement.classList.contains('dark')
}

function drawCheckerboard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  dark: boolean,
): void {
  const tile = 8
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, width, height)
  ctx.clip()
  ctx.fillStyle = dark ? '#1e293b' : '#f1f5f9'
  ctx.fillRect(x, y, width, height)
  ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)'
  const startCol = Math.floor(x / tile)
  const endCol = Math.ceil((x + width) / tile)
  const startRow = Math.floor(y / tile)
  const endRow = Math.ceil((y + height) / tile)
  for (let row = startRow; row < endRow; row += 1) {
    for (let col = startCol; col < endCol; col += 1) {
      if ((row + col) % 2 === 0) {
        ctx.fillRect(col * tile, row * tile, tile, tile)
      }
    }
  }
  ctx.restore()
}

function drawCornerBracket(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  dirX: 1 | -1,
  dirY: 1 | -1,
  arm: number,
  highlighted: boolean,
): void {
  ctx.save()
  ctx.lineCap = 'square'
  ctx.lineJoin = 'miter'
  ctx.beginPath()
  ctx.moveTo(cx + dirX * arm, cy)
  ctx.lineTo(cx, cy)
  ctx.lineTo(cx, cy + dirY * arm)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)'
  ctx.lineWidth = 4.5
  ctx.stroke()
  ctx.strokeStyle = highlighted ? '#38bdf8' : '#ffffff'
  ctx.lineWidth = 2.6
  ctx.stroke()
  ctx.restore()
}

function drawEdgePill(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  highlighted: boolean,
): void {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)'
  ctx.lineWidth = 4.5
  ctx.stroke()
  ctx.strokeStyle = highlighted ? '#38bdf8' : '#ffffff'
  ctx.lineWidth = 2.6
  ctx.stroke()
  ctx.restore()
}

function drawStageAndPreview(): void {
  const bitmap = props.bitmap
  const width = bitmap.width
  const height = bitmap.height
  if (width <= 0 || height <= 0) return

  const dpr =
    typeof window !== 'undefined' ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : 1
  const layout = stageLayout.value
  const boxStage = getCropBoxOnStage()
  const rect = resolvedRect.value
  const highlighted = activeHandle.value ?? hoveredHandle.value
  const isInteracting = activeHandle.value !== null

  const stageCanvas = stageCanvasRef.value
  if (stageCanvas) {
    const pixelSize = Math.round(STAGE_SIZE_PX * dpr)
    if (stageCanvas.width !== pixelSize || stageCanvas.height !== pixelSize) {
      stageCanvas.width = pixelSize
      stageCanvas.height = pixelSize
    }
    const ctx = stageCanvas.getContext('2d')
    if (ctx) {
      const dark = isDarkTheme()
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, STAGE_SIZE_PX, STAGE_SIZE_PX)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'

      // Draw checkerboard strictly under the image canvas bounds
      drawCheckerboard(ctx, layout.x, layout.y, layout.width, layout.height, dark)

      // Draw full source image
      ctx.drawImage(
        bitmap as unknown as ImageBitmap,
        layout.x,
        layout.y,
        layout.width,
        layout.height,
      )

      // Faint hairline around full image bounds
      ctx.strokeStyle = dark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(15, 23, 42, 0.16)'
      ctx.lineWidth = 1
      ctx.strokeRect(
        Math.round(layout.x) + 0.5,
        Math.round(layout.y) + 0.5,
        Math.max(1, Math.round(layout.width) - 1),
        Math.max(1, Math.round(layout.height) - 1),
      )

      // Dim excluded area outside crop box (restricted to image bounds)
      ctx.beginPath()
      ctx.rect(layout.x, layout.y, layout.width, layout.height)
      ctx.rect(boxStage.x, boxStage.y, boxStage.width, boxStage.height)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.58)'
      ctx.fill('evenodd')

      // Rule-of-thirds guides inside crop box
      if (boxStage.width >= 36 && boxStage.height >= 36) {
        ctx.save()
        ctx.strokeStyle = isInteracting
          ? 'rgba(255, 255, 255, 0.36)'
          : 'rgba(255, 255, 255, 0.18)'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (const frac of [1 / 3, 2 / 3]) {
          const gx = Math.round(boxStage.x + boxStage.width * frac) + 0.5
          const gy = Math.round(boxStage.y + boxStage.height * frac) + 0.5
          ctx.moveTo(gx, boxStage.y)
          ctx.lineTo(gx, boxStage.y + boxStage.height)
          ctx.moveTo(boxStage.x, gy)
          ctx.lineTo(boxStage.x + boxStage.width, gy)
        }
        ctx.stroke()
        ctx.restore()
      }

      // Crisp double-contrast crop border
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)'
      ctx.lineWidth = 2.5
      ctx.strokeRect(boxStage.x, boxStage.y, boxStage.width, boxStage.height)

      ctx.strokeStyle = isInteracting ? 'rgba(56, 189, 248, 0.96)' : 'rgba(255, 255, 255, 0.92)'
      ctx.lineWidth = 1.4
      ctx.strokeRect(boxStage.x, boxStage.y, boxStage.width, boxStage.height)

      // 4 L-shaped corner handles
      const left = boxStage.x
      const top = boxStage.y
      const right = left + boxStage.width
      const bottom = top + boxStage.height
      const cornerArm = Math.max(3, Math.min(11, boxStage.width / 2.2, boxStage.height / 2.2))

      drawCornerBracket(ctx, left, top, 1, 1, cornerArm, highlighted === 'nw')
      drawCornerBracket(ctx, right, top, -1, 1, cornerArm, highlighted === 'ne')
      drawCornerBracket(ctx, left, bottom, 1, -1, cornerArm, highlighted === 'sw')
      drawCornerBracket(ctx, right, bottom, -1, -1, cornerArm, highlighted === 'se')

      // 4 mid-edge grab bars (shown when edge is wide enough to stay uncluttered)
      if (boxStage.width >= 30) {
        const halfBar = Math.min(9, (boxStage.width - cornerArm * 2) * 0.35)
        if (halfBar >= 3) {
          const midX = (left + right) / 2
          drawEdgePill(ctx, midX - halfBar, top, midX + halfBar, top, highlighted === 'n')
          drawEdgePill(ctx, midX - halfBar, bottom, midX + halfBar, bottom, highlighted === 's')
        }
      }
      if (boxStage.height >= 30) {
        const halfBar = Math.min(9, (boxStage.height - cornerArm * 2) * 0.35)
        if (halfBar >= 3) {
          const midY = (top + bottom) / 2
          drawEdgePill(ctx, left, midY - halfBar, left, midY + halfBar, highlighted === 'w')
          drawEdgePill(ctx, right, midY - halfBar, right, midY + halfBar, highlighted === 'e')
        }
      }

      ctx.restore()
    }
  }

  // Live 36x36 frameless preview matching object-fit: contain
  const previewCanvas = previewCanvasRef.value
  if (previewCanvas) {
    const pixelSize = Math.round(PREVIEW_CANVAS_PX * dpr)
    if (previewCanvas.width !== pixelSize || previewCanvas.height !== pixelSize) {
      previewCanvas.width = pixelSize
      previewCanvas.height = pixelSize
    }
    const ctx = previewCanvas.getContext('2d')
    if (ctx) {
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, PREVIEW_CANVAS_PX, PREVIEW_CANVAS_PX)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      const fitScale = Math.min(
        PREVIEW_CANVAS_PX / rect.sWidth,
        PREVIEW_CANVAS_PX / rect.sHeight,
      )
      const dstW = rect.sWidth * fitScale
      const dstH = rect.sHeight * fitScale
      const dstX = (PREVIEW_CANVAS_PX - dstW) / 2
      const dstY = (PREVIEW_CANVAS_PX - dstH) / 2
      ctx.drawImage(
        bitmap as unknown as ImageBitmap,
        rect.sx,
        rect.sy,
        rect.sWidth,
        rect.sHeight,
        dstX,
        dstY,
        dstW,
        dstH,
      )
      ctx.restore()
    }
  }
}

function scheduleDraw(): void {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    drawStageAndPreview()
    return
  }
  if (drawRafId !== null) return
  drawRafId = window.requestAnimationFrame(() => {
    drawRafId = null
    drawStageAndPreview()
  })
}

watch(
  () => props.bitmap,
  (nextBitmap) => {
    endStageDrag()
    aspectMode.value = 'free'
    cropBox.value = createDefaultFloatingBallCropBox(nextBitmap.width, nextBitmap.height, 'free')
    hoveredHandle.value = null
    void nextTick(() => drawStageAndPreview())
  },
)

watch([cropBox, activeHandle, hoveredHandle], () => {
  scheduleDraw()
})

function onAspectModeChange(value: string): void {
  if (props.submitting) return
  endStageDrag()
  const nextMode: FloatingBallCropAspectMode = value === 'square' ? 'square' : 'free'
  if (nextMode === aspectMode.value) return
  aspectMode.value = nextMode
  if (nextMode === 'square') {
    cropBox.value = snapFloatingBallCropBoxToSquare(
      props.bitmap.width,
      props.bitmap.height,
      cropBox.value,
      minCropSrcSize.value,
    )
  }
}

function onStagePointerDown(event: PointerEvent): void {
  if (props.submitting || event.button !== 0) return
  const pt = clientToStageCoords(event.clientX, event.clientY)
  const hit = hitTestFloatingBallCropHandle(pt.x, pt.y, getCropBoxOnStage(), HANDLE_HIT_TOLERANCE_PX)
  if (!hit) return

  event.preventDefault()
  activeHandle.value = hit
  hoveredHandle.value = hit
  activePointerId = event.pointerId
  dragStartClientX = event.clientX
  dragStartClientY = event.clientY
  dragStartBox = { ...cropBox.value }
  try {
    stageCanvasRef.value?.setPointerCapture?.(event.pointerId)
  } catch {
    // Ignore pointer capture errors
  }
}

function onStagePointerMove(event: PointerEvent): void {
  if (activeHandle.value && dragStartBox && activePointerId === event.pointerId) {
    const stagePerClient = getStageScalePerClientPx()
    const scale = stageLayout.value.scale
    if (scale <= 0) return
    const deltaSrcX = ((event.clientX - dragStartClientX) * stagePerClient) / scale
    const deltaSrcY = ((event.clientY - dragStartClientY) * stagePerClient) / scale
    const isCorner =
      activeHandle.value === 'nw' ||
      activeHandle.value === 'ne' ||
      activeHandle.value === 'sw' ||
      activeHandle.value === 'se'
    const lockSquare = aspectMode.value === 'square' || (isCorner && event.shiftKey)
    cropBox.value = resizeFloatingBallCropBox(
      props.bitmap.width,
      props.bitmap.height,
      dragStartBox,
      activeHandle.value,
      deltaSrcX,
      deltaSrcY,
      {
        lockSquare,
        minSize: minCropSrcSize.value,
      },
    )
    return
  }

  if (props.submitting) {
    hoveredHandle.value = null
    return
  }
  const pt = clientToStageCoords(event.clientX, event.clientY)
  hoveredHandle.value = hitTestFloatingBallCropHandle(
    pt.x,
    pt.y,
    getCropBoxOnStage(),
    HANDLE_HIT_TOLERANCE_PX,
  )
}

function onStagePointerLeave(): void {
  if (!activeHandle.value) {
    hoveredHandle.value = null
  }
}

function endStageDrag(pointerId?: number): void {
  if (pointerId !== undefined && activePointerId !== null && pointerId !== activePointerId) return
  const pid = activePointerId
  activePointerId = null
  activeHandle.value = null
  dragStartBox = null
  if (pid !== null) {
    try {
      if (stageCanvasRef.value?.hasPointerCapture?.(pid)) {
        stageCanvasRef.value.releasePointerCapture(pid)
      }
    } catch {
      // Ignore release errors
    }
  }
}

function resetCrop(): void {
  if (props.submitting) return
  endStageDrag()
  aspectMode.value = 'free'
  cropBox.value = createDefaultFloatingBallCropBox(
    props.bitmap.width,
    props.bitmap.height,
    'free',
  )
}

function confirmCrop(): void {
  if (props.submitting) return
  emit('confirm', resolvedRect.value)
}

function useOriginal(): void {
  if (props.submitting) return
  emit('use-original')
}

function requestCancel(): void {
  if (props.submitting) return
  emit('cancel')
}

function onModalKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    requestCancel()
    return
  }
  if (props.submitting || activeHandle.value !== null) return
  const scale = stageLayout.value.scale
  if (scale <= 0) return
  const stepSrc = (event.shiftKey ? 14 : 4) / scale
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    cropBox.value = moveFloatingBallCropBox(
      props.bitmap.width,
      props.bitmap.height,
      cropBox.value,
      -stepSrc,
      0,
    )
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    cropBox.value = moveFloatingBallCropBox(
      props.bitmap.width,
      props.bitmap.height,
      cropBox.value,
      stepSrc,
      0,
    )
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    cropBox.value = moveFloatingBallCropBox(
      props.bitmap.width,
      props.bitmap.height,
      cropBox.value,
      0,
      -stepSrc,
    )
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    cropBox.value = moveFloatingBallCropBox(
      props.bitmap.width,
      props.bitmap.height,
      cropBox.value,
      0,
      stepSrc,
    )
  }
}

function onWindowBlur(): void {
  endStageDrag()
}

onMounted(() => {
  drawStageAndPreview()
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onModalKeydown)
    window.addEventListener('blur', onWindowBlur)
  }
})

onBeforeUnmount(() => {
  endStageDrag()
  if (drawRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(drawRafId)
    drawRafId = null
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onModalKeydown)
    window.removeEventListener('blur', onWindowBlur)
  }
})
</script>

<template>
  <div
    data-testid="floating-ball-crop-backdrop"
    class="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/35 dark:bg-black/55 backdrop-blur-[2px] px-3 pt-[48px] pb-3 animate-fade-soft"
    @click.self="requestCancel"
  >
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="t('settings.floatingBall.iconImageCropTitle')"
      data-testid="floating-ball-crop-modal"
      class="w-full max-w-[332px] max-h-full surface-popover rounded-[20px] border !border-sky-500/45 shadow-2xl flex flex-col overflow-hidden animate-modal-in"
    >
      <!-- Header -->
      <div class="px-3.5 pt-3 pb-2.5 hairline-b shrink-0">
        <UiCardHeader :title="t('settings.floatingBall.iconImageCropTitle')">
          <template #icon><Crop class="w-4 h-4 text-sys-blue" /></template>
          <template #actions>
            <button
              type="button"
              data-testid="floating-ball-crop-close"
              :disabled="submitting"
              class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
              :aria-label="t('settings.floatingBall.iconImageCropCancel')"
              @click="requestCancel"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </template>
        </UiCardHeader>
      </div>

      <!-- Body -->
      <div class="px-3.5 py-3 flex flex-col items-center gap-3 overflow-y-auto">
        <!-- Full-Image Interactive Border-Drag Crop Stage -->
        <div
          class="crop-stage-backdrop relative rounded-2xl overflow-hidden border border-black/[0.10] dark:border-white/[0.14] shadow-inner shrink-0"
          :style="{ width: `${STAGE_SIZE_PX}px`, height: `${STAGE_SIZE_PX}px` }"
        >
          <canvas
            ref="stageCanvasRef"
            data-testid="floating-ball-crop-stage"
            class="block w-full h-full touch-none select-none"
            :style="{ cursor: stageCursor }"
            @pointerdown="onStagePointerDown"
            @pointermove="onStagePointerMove"
            @pointerleave="onStagePointerLeave"
            @pointerup="endStageDrag($event.pointerId)"
            @pointercancel="endStageDrag($event.pointerId)"
            @lostpointercapture="endStageDrag($event.pointerId)"
          />
        </div>

        <!-- Live Frameless Ball Preview + Aspect Mode & Reset Controls -->
        <div class="w-full flex items-center gap-2.5">
          <div
            data-testid="floating-ball-crop-live-preview"
            :title="ballName"
            class="shrink-0 w-9 h-9 flex items-center justify-center"
            :style="previewFramelessStyle"
          >
            <canvas
              ref="previewCanvasRef"
              class="block w-full h-full pointer-events-none"
              :style="previewCanvasStyle"
            />
          </div>

          <div class="flex-1 min-w-0 flex flex-col gap-1">
            <div class="flex items-center justify-between gap-1.5">
              <UiSegmentedControl
                data-testid="floating-ball-crop-aspect-mode"
                size="xs"
                :disabled="submitting"
                :model-value="aspectMode"
                :options="aspectModeOptions"
                @update:model-value="onAspectModeChange"
              />
              <div class="flex items-center gap-1.5 shrink-0">
                <span
                  data-testid="floating-ball-crop-size-value"
                  class="text-fs-11 font-mono tnum text-label-secondary shrink-0"
                >
                  {{ outputSizeLabel }}
                </span>
                <button
                  type="button"
                  data-testid="floating-ball-crop-reset"
                  :disabled="submitting || !isModified"
                  class="w-5 h-5 shrink-0 rounded-md ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer disabled:opacity-35"
                  :title="t('settings.floatingBall.iconImageCropResetTip')"
                  :aria-label="t('settings.floatingBall.iconImageCropResetTip')"
                  @click="resetCrop"
                >
                  <RotateCcw class="w-2.5 h-2.5" />
                </button>
              </div>
            </div>
            <p class="text-fs-11 text-label-tertiary leading-snug">
              {{ t('settings.floatingBall.iconImageCropHint') }}
            </p>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="px-3.5 py-2.5 hairline-t flex items-center justify-between gap-2 shrink-0">
        <UiButton
          size="sm"
          variant="desktop"
          data-testid="floating-ball-crop-use-original"
          :disabled="submitting"
          @click="useOriginal"
        >
          {{ t('settings.floatingBall.iconImageCropUseOriginal') }}
        </UiButton>
        <div class="flex items-center gap-2 shrink-0">
          <UiButton
            size="sm"
            variant="desktop"
            data-testid="floating-ball-crop-cancel"
            :disabled="submitting"
            @click="requestCancel"
          >
            {{ t('settings.floatingBall.iconImageCropCancel') }}
          </UiButton>
          <UiButton
            size="sm"
            variant="primary"
            data-testid="floating-ball-crop-confirm"
            :disabled="submitting"
            @click="confirmCrop"
          >
            {{
              submitting
                ? t('settings.floatingBall.iconImageUploading')
                : t('settings.floatingBall.iconImageCropApply')
            }}
          </UiButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.crop-stage-backdrop {
  background-color: rgba(15, 23, 42, 0.06);
}

:global(.dark) .crop-stage-backdrop {
  background-color: rgba(2, 6, 23, 0.42);
}
</style>
