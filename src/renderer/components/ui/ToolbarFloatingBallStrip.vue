<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ChevronsRight } from 'lucide-vue-next'
import { formatBookmarkKeymapLabel } from '@shared/bookmarks'
import type { BookmarkIconSvgShape } from '@shared/bookmarkIcons'
import {
  FLOATING_BALL_LONG_PRESS_MS,
  formatFloatingBallUrlLabel,
  getFloatingBallIconSvgShapes,
  hexToRgb,
  resolveFloatingBallVisual,
  type FloatingBallItem,
  type FloatingBallState,
  type FloatingBallVisual,
} from '@shared/floatingBall'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'
import {
  computeGifPosterKey,
  extractGifFirstFrameDataUrl,
  getCachedGifFirstFrameDataUrl,
} from '../../lib/floatingBallGifPoster'
import { applyOpaqueBallImageInlineFit } from '../../lib/floatingBallImageFit'
import VectorShapeSvg from './VectorShapeSvg.vue'

const CANCEL_MOVE_THRESHOLD_PX = 12
const SAVED_FLASH_DURATION_MS = 700
const TOOLBAR_BTN_SURFACE_CLASS =
  'hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none'

const props = withDefaults(
  defineProps<{
    state?: FloatingBallState | null
    language: AppLanguage
    compact?: boolean
    buttonSizeClass?: string
    /** Optional exact button-slot cap from the parent toolbar layout budget (`0` hides the strip). */
    maxSlots?: number
  }>(),
  {
    state: null,
    compact: false,
    buttonSizeClass: 'w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7',
    maxSlots: undefined,
  },
)

const emit = defineEmits<{
  navigate: [ballId: string]
  save: [ballId: string]
  'context-menu': [payload: { ballId: string; anchorX?: number }]
  'overflow-menu': [payload: { ballIds: string[]; anchorX?: number }]
}>()

const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1024)
const pressingBallId = ref<string | null>(null)
const pressProgress = ref(0)
const justSavedBallId = ref<string | null>(null)
const gifPosters = shallowRef<Record<string, string>>({})
let isUnmounted = false

let activePointerId: number | null = null
let activeButtonEl: HTMLElement | null = null
let pendingReleasePointerId: number | null = null
let pendingReleaseBallId: string | null = null
let pressStartX = 0
let pressStartY = 0
let pressStartMs = 0
let longPressTimer: number | null = null
let ringRafId: number | null = null
let savedFlashTimer: number | null = null
let suppressNextClickBallId: string | null = null
let suppressClickResetTimer: number | null = null

const isVisible = computed(
  () => Boolean(props.state?.enabled) && activeBalls.value.length > 0 && slotBudget.value > 0,
)

const activeBalls = computed<FloatingBallItem[]>(() =>
  (props.state?.balls ?? []).filter((ball) => ball.enabled && ball.displayMode === 'toolbar'),
)

const slotBudget = computed(() => {
  if (typeof props.maxSlots === 'number' && Number.isFinite(props.maxSlots)) {
    return Math.max(0, Math.floor(props.maxSlots))
  }
  const width = viewportWidth.value
  if (props.compact) {
    if (width < 440) return 2
    if (width < 580) return 3
    return 4
  }
  if (width < 420) return 2
  if (width < 560) return 3
  if (width < 720) return 4
  return 6
})

const directBalls = computed(() => {
  const list = activeBalls.value
  const budget = slotBudget.value
  if (budget <= 0) return []
  if (list.length <= budget) return list
  if (budget === 1) return []
  return list.slice(0, budget - 1)
})

const overflowBalls = computed(() => {
  const list = activeBalls.value
  const budget = slotBudget.value
  if (budget <= 0 || list.length <= budget) return []
  if (budget === 1) return list
  return list.slice(budget - 1)
})

function t(key: string, params?: Record<string, string | number>): string {
  return translate(props.language, key, params)
}

function formatTooltip(ball: FloatingBallItem): string {
  const base = ball.savedUrl
    ? t('settings.floatingBall.hoverSavedTip', {
        name: ball.name,
        target: formatFloatingBallUrlLabel(ball.savedUrl),
      })
    : t('settings.floatingBall.hoverEmptyToolbarTip', {
        name: ball.name,
      })
  if (!ball.keymap) return base
  return t('settings.floatingBall.hoverWithShortcutTip', {
    tip: base,
    shortcut: formatBookmarkKeymapLabel(ball.keymap, props.language),
  })
}

function buildSavedTintFill(ball: FloatingBallItem): string {
  const { r, g, b } = hexToRgb(ball.color)
  return `rgba(${r}, ${g}, ${b}, 0.11)`
}

function buildCustomBadgeStyle(ball: FloatingBallItem): Record<string, string> {
  const { r, g, b } = hexToRgb(ball.color)
  if (ball.savedUrl) {
    return {
      color: ball.color,
      backgroundColor: `rgba(${r}, ${g}, ${b}, 0.12)`,
      borderColor: `rgba(${r}, ${g}, ${b}, 0.56)`,
      opacity: '1',
    }
  }
  return {
    color: `rgba(${r}, ${g}, ${b}, 0.78)`,
    backgroundColor: 'transparent',
    borderColor: `rgba(${r}, ${g}, ${b}, 0.42)`,
    borderStyle: 'dashed',
    opacity: '0.66',
  }
}

function buildCustomImageStyle(ball: FloatingBallItem): Record<string, string> {
  const { r, g, b } = hexToRgb(ball.color)
  if (ball.savedUrl) {
    return {
      opacity: '1',
      filter: `drop-shadow(0 0 2px rgba(${r}, ${g}, ${b}, 0.55))`,
    }
  }
  return {
    opacity: '0.62',
    filter: 'saturate(0.65)',
  }
}

interface DirectBallRenderEntry {
  ball: FloatingBallItem
  visual: FloatingBallVisual
  imageSrc: string
  isStaticGifPoster: boolean
  iconKindAttr: string
  iconShapes: readonly BookmarkIconSvgShape[]
  customBadgeStyle: Record<string, string>
  customImageStyle: Record<string, string>
  savedTintFill: string
  tooltip: string
}

interface DirectBallVisualEntry {
  ball: FloatingBallItem
  visual: FloatingBallVisual
  posterKey: string | null
}

const directBallVisuals = computed<DirectBallVisualEntry[]>(() =>
  directBalls.value.map((ball) => {
    const visual = resolveFloatingBallVisual(ball)
    const posterKey =
      visual.kind === 'image' && visual.isAnimated ? computeGifPosterKey(visual.imageUrl) : null
    return { ball, visual, posterKey }
  }),
)

const directBallEntries = computed<DirectBallRenderEntry[]>(() => {
  const posters = gifPosters.value
  return directBallVisuals.value.map(({ ball, visual, posterKey }) => {
    const posterUrl = posterKey ? posters[posterKey] : undefined
    return {
      ball,
      visual,
      imageSrc: visual.kind === 'image' ? (posterUrl ?? visual.imageUrl) : '',
      isStaticGifPoster: Boolean(posterUrl),
      iconKindAttr: visual.kind === 'icon' ? visual.icon : visual.kind,
      iconShapes: visual.kind === 'icon' ? (getFloatingBallIconSvgShapes(visual.icon) ?? []) : [],
      customBadgeStyle: buildCustomBadgeStyle(ball),
      customImageStyle: buildCustomImageStyle(ball),
      savedTintFill: buildSavedTintFill(ball),
      tooltip: formatTooltip(ball),
    }
  })
})

const activeAnimatedGifMap = computed<Map<string, string>>(() => {
  const map = new Map<string, string>()
  for (const entry of directBallVisuals.value) {
    if (entry.posterKey && entry.visual.kind === 'image' && !map.has(entry.posterKey)) {
      map.set(entry.posterKey, entry.visual.imageUrl)
    }
  }
  return map
})

const activeAnimatedGifSignature = computed<string>(() => {
  const map = activeAnimatedGifMap.value
  if (map.size === 0) return ''
  return Array.from(map.keys()).join('|')
})

watch(
  activeAnimatedGifSignature,
  () => {
    const activeMap = activeAnimatedGifMap.value
    const current = gifPosters.value
    if (activeMap.size === 0) {
      if (Object.keys(current).length > 0) {
        gifPosters.value = {}
      }
      return
    }
    const next: Record<string, string> = {}
    let changed = false
    const missing: Array<{ key: string; url: string }> = []
    for (const [key, url] of activeMap.entries()) {
      const existing = current[key] ?? getCachedGifFirstFrameDataUrl(url)
      if (existing) {
        next[key] = existing
        if (current[key] !== existing) changed = true
      } else {
        missing.push({ key, url })
      }
    }
    if (Object.keys(current).length !== Object.keys(next).length) {
      changed = true
    }
    if (changed) {
      gifPosters.value = next
    }
    for (const { key, url } of missing) {
      void extractGifFirstFrameDataUrl(url).then((pngDataUrl) => {
        if (isUnmounted || !pngDataUrl) return
        if (!activeAnimatedGifMap.value.has(key)) return
        if (gifPosters.value[key] === pngDataUrl) return
        gifPosters.value = {
          ...gifPosters.value,
          [key]: pngDataUrl,
        }
      })
    }
  },
  { immediate: true },
)

function onWindowResize(): void {
  if (typeof window !== 'undefined') {
    viewportWidth.value = window.innerWidth
  }
}

function removePressWindowListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointerup', onWindowPointerFinish)
  window.removeEventListener('pointercancel', onWindowPointerFinish)
  window.removeEventListener('blur', onWindowBlur)
}

function clearLongPressTimers(): void {
  if (longPressTimer !== null) {
    window.clearTimeout(longPressTimer)
    longPressTimer = null
  }
  if (ringRafId !== null) {
    window.cancelAnimationFrame(ringRafId)
    ringRafId = null
  }
}

function clearSuppressNextClick(): void {
  suppressNextClickBallId = null
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
    suppressClickResetTimer = null
  }
}

function cancelPress(): void {
  clearLongPressTimers()
  removePressWindowListeners()
  pressingBallId.value = null
  pressProgress.value = 0
  activePointerId = null
  activeButtonEl = null
  pendingReleasePointerId = null
  pendingReleaseBallId = null
}

function onWindowBlur(): void {
  cancelPress()
  clearSuppressNextClick()
}

function scheduleSuppressClick(ballId: string): void {
  suppressNextClickBallId = ballId
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
  }
  suppressClickResetTimer = window.setTimeout(() => {
    suppressNextClickBallId = null
    suppressClickResetTimer = null
  }, 0)
}

function holdSuppressClickUntilRelease(ballId: string, pointerId: number): void {
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
    suppressClickResetTimer = null
  }
  suppressNextClickBallId = ballId
  pendingReleasePointerId = pointerId
  pendingReleaseBallId = ballId
}

function triggerSavedFlash(ballId: string): void {
  justSavedBallId.value = ballId
  if (savedFlashTimer !== null) {
    window.clearTimeout(savedFlashTimer)
  }
  savedFlashTimer = window.setTimeout(() => {
    if (justSavedBallId.value === ballId) {
      justSavedBallId.value = null
    }
    savedFlashTimer = null
  }, SAVED_FLASH_DURATION_MS)
}

function tickRingProgress(): void {
  if (!pressingBallId.value) return
  const elapsed = performance.now() - pressStartMs
  const progress = Math.min(1, Math.max(0, elapsed / FLOATING_BALL_LONG_PRESS_MS))
  pressProgress.value = progress
  if (progress < 1) {
    ringRafId = window.requestAnimationFrame(tickRingProgress)
  } else {
    ringRafId = null
  }
}

function onBallPointerDown(ballId: string, event: PointerEvent): void {
  if (event.button !== 0 || (event.pointerType === 'touch' && !event.isPrimary)) {
    return
  }
  cancelPress()
  clearSuppressNextClick()
  activePointerId = event.pointerId
  activeButtonEl = (event.currentTarget as HTMLElement | null) ?? null
  pressingBallId.value = ballId
  pressStartX = event.clientX
  pressStartY = event.clientY
  pressStartMs = performance.now()
  pressProgress.value = 0

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerup', onWindowPointerFinish)
    window.addEventListener('pointercancel', onWindowPointerFinish)
    window.addEventListener('blur', onWindowBlur)
    if (typeof window.requestAnimationFrame === 'function') {
      ringRafId = window.requestAnimationFrame(tickRingProgress)
    }
    const startedPointerId = event.pointerId
    longPressTimer = window.setTimeout(() => {
      longPressTimer = null
      if (pressingBallId.value !== ballId || activePointerId !== startedPointerId) return
      const buttonEl = activeButtonEl
      pressProgress.value = 1
      clearLongPressTimers()
      pressingBallId.value = null
      pressProgress.value = 0
      activePointerId = null
      activeButtonEl = null
      holdSuppressClickUntilRelease(ballId, startedPointerId)
      triggerSavedFlash(ballId)
      buttonEl?.blur?.()
      emit('save', ballId)
    }, FLOATING_BALL_LONG_PRESS_MS)
  }
}

function onBallPointerMove(ballId: string, event: PointerEvent): void {
  if (pressingBallId.value !== ballId || event.pointerId !== activePointerId) return
  if (Math.hypot(event.clientX - pressStartX, event.clientY - pressStartY) > CANCEL_MOVE_THRESHOLD_PX) {
    const pointerId = activePointerId
    clearLongPressTimers()
    pressingBallId.value = null
    pressProgress.value = 0
    activePointerId = null
    activeButtonEl = null
    holdSuppressClickUntilRelease(ballId, pointerId)
  }
}

function onBallPointerLeave(ballId: string): void {
  if (pressingBallId.value === ballId && activePointerId !== null) {
    const pointerId = activePointerId
    clearLongPressTimers()
    pressingBallId.value = null
    pressProgress.value = 0
    activePointerId = null
    activeButtonEl = null
    holdSuppressClickUntilRelease(ballId, pointerId)
  }
}

function onBallPointerUp(ballId: string, event: PointerEvent): void {
  if (pressingBallId.value !== ballId || event.pointerId !== activePointerId) return
  const buttonEl = (event.currentTarget as HTMLElement | null) ?? activeButtonEl
  cancelPress()
  scheduleSuppressClick(ballId)
  buttonEl?.blur?.()
  emit('navigate', ballId)
}

function onWindowPointerFinish(event: PointerEvent): void {
  if (pendingReleasePointerId !== null && event.pointerId === pendingReleasePointerId) {
    const ballId = pendingReleaseBallId
    pendingReleasePointerId = null
    pendingReleaseBallId = null
    removePressWindowListeners()
    if (ballId) {
      scheduleSuppressClick(ballId)
    }
    return
  }
  if (activePointerId === null || event.pointerId !== activePointerId) return
  cancelPress()
}

function onBallClick(ballId: string, event: MouseEvent): void {
  if (suppressNextClickBallId === ballId) {
    suppressNextClickBallId = null
    return
  }
  ;(event.currentTarget as HTMLElement | null)?.blur?.()
  emit('navigate', ballId)
}

watch(
  () => directBalls.value.map((ball) => ball.id).join('|'),
  () => {
    if (
      pressingBallId.value &&
      !directBalls.value.some((ball) => ball.id === pressingBallId.value)
    ) {
      cancelPress()
    }
  },
)

function onBallContextMenu(ballId: string, event: MouseEvent): void {
  if (pressingBallId.value === ballId) {
    scheduleSuppressClick(ballId)
    cancelPress()
  }
  emit('context-menu', {
    ballId,
    anchorX: Math.round(event.clientX),
  })
}

function onOverflowTrigger(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : Math.round(event.clientX)
  emit('overflow-menu', {
    ballIds: overflowBalls.value.map((ball) => ball.id),
    anchorX,
  })
}

let listeningWindowResize = false

function syncWindowResizeListener(needViewportFallback: boolean): void {
  if (typeof window === 'undefined') return
  if (needViewportFallback && !listeningWindowResize) {
    viewportWidth.value = window.innerWidth
    window.addEventListener('resize', onWindowResize)
    listeningWindowResize = true
  } else if (!needViewportFallback && listeningWindowResize) {
    window.removeEventListener('resize', onWindowResize)
    listeningWindowResize = false
  }
}

watch(
  () => typeof props.maxSlots === 'number' && Number.isFinite(props.maxSlots),
  (hasExplicitMaxSlots) => {
    syncWindowResizeListener(!hasExplicitMaxSlots)
  },
)

onMounted(() => {
  const hasExplicitMaxSlots =
    typeof props.maxSlots === 'number' && Number.isFinite(props.maxSlots)
  syncWindowResizeListener(!hasExplicitMaxSlots)
})

onBeforeUnmount(() => {
  isUnmounted = true
  cancelPress()
  syncWindowResizeListener(false)
  if (savedFlashTimer !== null) {
    window.clearTimeout(savedFlashTimer)
    savedFlashTimer = null
  }
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
    suppressClickResetTimer = null
  }
})
</script>

<template>
  <div
    v-if="isVisible"
    data-testid="toolbar-floating-ball-strip"
    class="titlebar-no-drag inline-flex items-center gap-0.5 shrink-0"
  >
    <span
      class="w-px h-3.5 mx-0.5 shrink-0 bg-black/[0.10] dark:bg-white/[0.14]"
      aria-hidden="true"
    />

    <button
      v-for="{ ball, visual, imageSrc, isStaticGifPoster, iconKindAttr, iconShapes, customBadgeStyle, customImageStyle, savedTintFill, tooltip } in directBallEntries"
      :key="ball.id"
      type="button"
      :data-testid="`toolbar-floating-ball-btn-${ball.id}`"
      :data-saved="ball.savedUrl ? 'true' : 'false'"
      :data-icon-kind="iconKindAttr"
      :data-pressing="pressingBallId === ball.id ? 'true' : 'false'"
      class="titlebar-no-drag relative rounded-lg flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 select-none"
      :class="[
        buttonSizeClass,
        TOOLBAR_BTN_SURFACE_CLASS,
        pressingBallId === ball.id ? 'scale-[0.94] bg-black/[0.08] dark:bg-white/[0.12]' : '',
        justSavedBallId === ball.id
          ? 'ring-2 ring-emerald-400/80 bg-emerald-500/15 scale-[1.04]'
          : '',
      ]"
      :title="tooltip"
      :aria-label="tooltip"
      @pointerdown="onBallPointerDown(ball.id, $event)"
      @pointermove="onBallPointerMove(ball.id, $event)"
      @pointerleave="onBallPointerLeave(ball.id)"
      @pointerup="onBallPointerUp(ball.id, $event)"
      @click="onBallClick(ball.id, $event)"
      @contextmenu.prevent="onBallContextMenu(ball.id, $event)"
    >
      <svg
        v-if="pressingBallId === ball.id"
        viewBox="0 0 28 28"
        class="pointer-events-none absolute inset-0 w-full h-full -rotate-90"
        aria-hidden="true"
      >
        <rect
          x="1.5"
          y="1.5"
          width="25"
          height="25"
          rx="7"
          fill="none"
          :stroke="ball.color"
          stroke-width="2"
          stroke-linecap="round"
          pathLength="100"
          stroke-dasharray="100"
          :stroke-dashoffset="100 * (1 - pressProgress)"
        />
      </svg>

      <!-- Crisp 14px line-art AssistiveTouch icon (default) or custom vector icon / short text badge -->
      <svg
        v-if="visual.kind === 'default'"
        viewBox="0 0 24 24"
        class="w-3.5 h-3.5 shrink-0 pointer-events-none"
        aria-hidden="true"
      >
        <template v-if="ball.savedUrl">
          <rect
            x="2.5"
            y="2.5"
            width="19"
            height="19"
            rx="5.5"
            :fill="savedTintFill"
            :stroke="ball.color"
            stroke-width="1.8"
          />
          <circle cx="12" cy="12" r="3.3" :fill="ball.color" />
        </template>
        <template v-else>
          <rect
            x="2.5"
            y="2.5"
            width="19"
            height="19"
            rx="5.5"
            fill="none"
            :stroke="ball.color"
            stroke-width="1.75"
            stroke-opacity="0.62"
          />
          <circle
            cx="12"
            cy="12"
            r="2.8"
            fill="none"
            :stroke="ball.color"
            stroke-width="1.65"
            stroke-opacity="0.62"
          />
        </template>
      </svg>
      <span
        v-else-if="visual.kind === 'icon'"
        data-testid="toolbar-floating-ball-custom-icon"
        class="w-4 h-4 min-[360px]:w-[18px] min-[360px]:h-[18px] rounded-[4px] min-[360px]:rounded-[5px] border flex items-center justify-center shrink-0 pointer-events-none transition-colors"
        :style="customBadgeStyle"
        aria-hidden="true"
      >
        <VectorShapeSvg
          :shapes="iconShapes"
          stroke-width="2"
          class="w-2.5 h-2.5 min-[360px]:w-3 min-[360px]:h-3 shrink-0"
        />
      </span>
      <span
        v-else-if="visual.kind === 'image'"
        data-testid="toolbar-floating-ball-custom-image"
        class="w-4 h-4 min-[360px]:w-[18px] min-[360px]:h-[18px] flex items-center justify-center shrink-0 pointer-events-none transition-all"
        :style="customImageStyle"
        aria-hidden="true"
      >
        <img
          :key="imageSrc"
          :src="imageSrc"
          :data-animated-poster="isStaticGifPoster ? 'true' : undefined"
          alt=""
          draggable="false"
          class="object-contain block pointer-events-none select-none"
          :class="
            visual.isOpaque
              ? 'max-w-full max-h-full w-auto h-auto rounded-[3px]'
              : 'w-full h-full'
          "
          @load="applyOpaqueBallImageInlineFit($event, visual.isOpaque)"
        />
      </span>
      <span
        v-else
        data-testid="toolbar-floating-ball-custom-text"
        class="w-4 h-4 min-[360px]:w-[18px] min-[360px]:h-[18px] rounded-[4px] min-[360px]:rounded-[5px] border flex items-center justify-center shrink-0 pointer-events-none font-bold leading-none whitespace-nowrap transition-colors"
        :class="
          visual.isCompactTwoChar
            ? 'text-[8px] min-[360px]:text-[9px] tracking-tighter'
            : 'text-[9px] min-[360px]:text-[10px]'
        "
        :style="customBadgeStyle"
        aria-hidden="true"
      >
        {{ visual.text }}
      </span>
    </button>

    <button
      v-if="overflowBalls.length > 0"
      type="button"
      data-testid="toolbar-floating-ball-overflow"
      :data-overflow-count="overflowBalls.length"
      class="titlebar-no-drag w-5 h-5 min-[360px]:w-5 min-[360px]:h-6 min-[420px]:w-6 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0 select-none"
      :class="TOOLBAR_BTN_SURFACE_CLASS"
      :title="t('settings.floatingBall.toolbarOverflowTip', { count: overflowBalls.length })"
      :aria-label="t('settings.floatingBall.toolbarOverflowTip', { count: overflowBalls.length })"
      @click="onOverflowTrigger"
      @contextmenu.prevent="onOverflowTrigger"
    >
      <ChevronsRight class="w-3.5 h-3.5" :stroke-width="1.75" />
    </button>
  </div>
</template>
