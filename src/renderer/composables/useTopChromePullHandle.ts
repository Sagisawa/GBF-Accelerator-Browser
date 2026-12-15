import { computed, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { TopChromeMotionPayload, TopChromeOrder, TopChromeTier } from '@shared/types'
import {
  buildTopChromeSlotInnerStyle,
  clampTopChromeDragExtraHeight,
  computeMaxDragExtraHeight,
  computeTopChromeSlotMetrics,
  getNextCycledTopChromeTier,
  getTopChromeTierExtraHeights,
  resolvePullDownTopChromeTier,
  type TopChromeSlotMetrics,
} from '../lib/topChromeDrag'

export interface UseTopChromePullHandleOptions {
  disabled: ComputedRef<boolean>
  tier: ComputedRef<TopChromeTier>
  order: ComputedRef<TopChromeOrder>
  onCommitTier: (tier: TopChromeTier) => void
  onPreviewExtraHeight: (extraHeight: number | null, options?: { animateBack?: boolean }) => void
  hasMotionChannel: () => boolean
  subscribeMotion: (cb: (payload: TopChromeMotionPayload) => void) => (() => void) | null | undefined
}

export interface UseTopChromePullHandleResult {
  isDraggingHandle: Ref<boolean>
  displayExtraHeight: ComputedRef<number>
  slots: ComputedRef<TopChromeSlotMetrics>
  isMoving: ComputedRef<boolean>
  showAddressSlot: ComputedRef<boolean>
  showBookmarkSlot: ComputedRef<boolean>
  addressInnerStyle: ComputedRef<Record<string, string>>
  bookmarkInnerStyle: ComputedRef<Record<string, string>>
  onHandlePointerDown: (e: PointerEvent) => void
  onHandlePointerMove: (e: PointerEvent) => void
  onHandlePointerUp: (e: PointerEvent) => void
  onHandlePointerCancel: (e: PointerEvent) => void
  onHandleLostPointerCapture: (e: PointerEvent) => void
  onHandleDoubleClick: () => void
}

/**
 * Shared pull-down top-chrome handle drag & synchronized motion state machine used by both
 * the main shell (`App.vue`) and GBF companion windows (`CompanionTitlebarApp.vue`).
 */
export function useTopChromePullHandle(
  options: UseTopChromePullHandleOptions,
): UseTopChromePullHandleResult {
  const isDraggingHandle = ref(false)
  const dragExtraHeight = ref<number | null>(null)
  const motionExtraHeight = ref<number | null>(null)
  const isAnimating = ref(false)

  let activePointerId: number | null = null
  let dragStartY = 0
  let dragStartExtra = 0
  let dragStartTier: TopChromeTier = 0
  let dragCurrentTier: TopChromeTier = 0
  let dragMoved = false
  let lastSentDragExtraPx: number | null = null
  let dragReleaseTimer: ReturnType<typeof setTimeout> | null = null
  let unsubscribeMotion: (() => void) | null = null

  function clearDragReleaseTimer(): void {
    if (dragReleaseTimer !== null) {
      clearTimeout(dragReleaseTimer)
      dragReleaseTimer = null
    }
  }

  const displayExtraHeight = computed(() =>
    options.disabled.value
      ? 0
      : (dragExtraHeight.value ??
        motionExtraHeight.value ??
        getTopChromeTierExtraHeights(options.order.value)[options.tier.value]),
  )

  const slots = computed(() =>
    computeTopChromeSlotMetrics(displayExtraHeight.value, options.order.value),
  )

  const isMoving = computed(() => isDraggingHandle.value || isAnimating.value)
  const showAddressSlot = computed(() => !options.disabled.value && slots.value.addressHeight > 0)
  const showBookmarkSlot = computed(() => !options.disabled.value && slots.value.bookmarkHeight > 0)

  const addressInnerStyle = computed(() =>
    buildTopChromeSlotInnerStyle(slots.value.addressProgress, isMoving.value),
  )
  const bookmarkInnerStyle = computed(() =>
    buildTopChromeSlotInnerStyle(slots.value.bookmarkProgress, isMoving.value),
  )

  function onDragWindowKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && isDraggingHandle.value) {
      e.preventDefault()
      finishHandleDrag({ cancel: true })
    }
  }

  function onDragWindowBlur(): void {
    if (isDraggingHandle.value) {
      finishHandleDrag({ cancel: true })
    }
  }

  function attachDragWindowListeners(): void {
    if (typeof window === 'undefined') return
    window.addEventListener('pointerup', onHandlePointerUp, true)
    window.addEventListener('keydown', onDragWindowKeyDown, true)
    window.addEventListener('blur', onDragWindowBlur)
  }

  function detachDragWindowListeners(): void {
    if (typeof window === 'undefined') return
    window.removeEventListener('pointerup', onHandlePointerUp, true)
    window.removeEventListener('keydown', onDragWindowKeyDown, true)
    window.removeEventListener('blur', onDragWindowBlur)
  }

  watch(options.disabled, (disabled) => {
    if (disabled && isDraggingHandle.value) {
      finishHandleDrag({ cancel: true })
    }
  })

  function onHandlePointerDown(e: PointerEvent): void {
    if (
      e.button !== 0 ||
      (e.pointerType === 'touch' && !e.isPrimary) ||
      isDraggingHandle.value ||
      options.disabled.value
    ) {
      return
    }
    e.preventDefault()
    clearDragReleaseTimer()
    const target = e.currentTarget as HTMLElement | null
    activePointerId = e.pointerId
    isDraggingHandle.value = true
    dragStartY = e.screenY
    dragStartExtra = displayExtraHeight.value
    dragStartTier = options.tier.value
    dragCurrentTier = options.tier.value
    dragMoved = false
    lastSentDragExtraPx = null
    attachDragWindowListeners()
    try {
      target?.setPointerCapture?.(e.pointerId)
    } catch {
      // Ignore synthetic/inactive pointer capture failures in Chromium
    }
  }

  function onHandlePointerMove(e: PointerEvent): void {
    if (!isDraggingHandle.value || activePointerId !== e.pointerId) return
    const deltaY = e.screenY - dragStartY
    if (!dragMoved && Math.abs(deltaY) < 2) return
    dragMoved = true
    const maxExtra = computeMaxDragExtraHeight(typeof window !== 'undefined' ? window.innerHeight : 0)
    const nextExtra = clampTopChromeDragExtraHeight(dragStartExtra, deltaY, maxExtra)
    const order = options.order.value
    const tierHeights = getTopChromeTierExtraHeights(order)
    dragExtraHeight.value = nextExtra
    dragCurrentTier = resolvePullDownTopChromeTier(
      dragStartTier,
      nextExtra - tierHeights[dragStartTier],
      dragCurrentTier,
      order,
    )
    const roundedExtra = Math.round(nextExtra)
    if (lastSentDragExtraPx !== roundedExtra) {
      lastSentDragExtraPx = roundedExtra
      options.onPreviewExtraHeight(nextExtra)
    }
  }

  function finishHandleDrag(finishOptions?: {
    commitEvent?: PointerEvent
    cancel?: boolean
  }): void {
    if (!isDraggingHandle.value) return
    const commitEvent = finishOptions?.commitEvent
    const canceled = Boolean(finishOptions?.cancel)
    const commitDeltaY = commitEvent ? commitEvent.screenY - dragStartY : 0
    const hadDragMove = dragMoved || (!canceled && Math.abs(commitDeltaY) >= 2)
    const sentPreview = lastSentDragExtraPx !== null
    activePointerId = null
    isDraggingHandle.value = false
    dragMoved = false
    lastSentDragExtraPx = null
    detachDragWindowListeners()
    if (!hadDragMove) {
      dragExtraHeight.value = null
      return
    }

    const maxExtra = computeMaxDragExtraHeight(typeof window !== 'undefined' ? window.innerHeight : 0)
    const finalExtra = commitEvent
      ? clampTopChromeDragExtraHeight(dragStartExtra, commitDeltaY, maxExtra)
      : (dragExtraHeight.value ?? dragStartExtra)

    const order = options.order.value
    const tierHeights = getTopChromeTierExtraHeights(order)
    const targetTier = resolvePullDownTopChromeTier(
      dragStartTier,
      finalExtra - tierHeights[dragStartTier],
      dragCurrentTier,
      order,
    )

    // Commit on pointerup as well as lostpointercapture/pointercancel (which Electron/macOS fires
    // when a fast downward pull releases over the sibling gameView hole); only Escape/blur cancels.
    const willCommitTier = !canceled && targetTier !== options.tier.value
    if (willCommitTier) {
      dragExtraHeight.value = finalExtra
      options.onCommitTier(targetTier)
    } else if (sentPreview) {
      dragExtraHeight.value = finalExtra
      options.onPreviewExtraHeight(null, { animateBack: true })
    } else {
      dragExtraHeight.value = null
      return
    }

    if (options.hasMotionChannel()) {
      clearDragReleaseTimer()
      dragReleaseTimer = setTimeout(() => {
        dragReleaseTimer = null
        dragExtraHeight.value = null
      }, 80)
    } else {
      dragExtraHeight.value = null
    }
  }

  function onHandlePointerUp(e: PointerEvent): void {
    if (activePointerId !== e.pointerId) return
    finishHandleDrag({ commitEvent: e })
  }

  function onHandlePointerCancel(e: PointerEvent): void {
    if (activePointerId !== e.pointerId) return
    finishHandleDrag()
  }

  function onHandleLostPointerCapture(e: PointerEvent): void {
    if (activePointerId !== e.pointerId) return
    finishHandleDrag()
  }

  function onHandleDoubleClick(): void {
    if (options.disabled.value) return
    clearDragReleaseTimer()
    dragExtraHeight.value = null
    options.onCommitTier(getNextCycledTopChromeTier(options.tier.value))
  }

  onMounted(() => {
    unsubscribeMotion =
      options.subscribeMotion((payload) => {
        clearDragReleaseTimer()
        if (!isDraggingHandle.value) {
          dragExtraHeight.value = null
        }
        motionExtraHeight.value =
          typeof payload?.extraHeight === 'number' && Number.isFinite(payload.extraHeight)
            ? payload.extraHeight
            : null
        isAnimating.value = Boolean(payload?.animating)
      }) ?? null
  })

  onBeforeUnmount(() => {
    unsubscribeMotion?.()
    unsubscribeMotion = null
    detachDragWindowListeners()
    clearDragReleaseTimer()
    activePointerId = null
    isDraggingHandle.value = false
    dragMoved = false
    lastSentDragExtraPx = null
    dragExtraHeight.value = null
    motionExtraHeight.value = null
    isAnimating.value = false
  })

  return {
    isDraggingHandle,
    displayExtraHeight,
    slots,
    isMoving,
    showAddressSlot,
    showBookmarkSlot,
    addressInnerStyle,
    bookmarkInnerStyle,
    onHandlePointerDown,
    onHandlePointerMove,
    onHandlePointerUp,
    onHandlePointerCancel,
    onHandleLostPointerCapture,
    onHandleDoubleClick,
  }
}
