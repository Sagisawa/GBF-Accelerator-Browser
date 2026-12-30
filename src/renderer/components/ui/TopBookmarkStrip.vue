<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Bookmark, ChevronDown, ChevronsRight } from 'lucide-vue-next'
import {
  formatBookmarkKeymapLabel,
  resolveTopBarBookmarks,
  SPECIAL_BOOKMARK_URLS,
  type BookmarkItem,
  type TopBarBookmarkEntry,
  type TopBarOverflowMode,
} from '@shared/bookmarks'
import { translate } from '@shared/i18n'
import type { AppLanguage, QuickSiteFaviconMap } from '@shared/types'
import { observeElementWidth } from '../../lib/observeElementWidth'
import {
  computeTopBookmarkOverflowLayout,
  TOP_BOOKMARK_FOLDER_TRIGGER_EXTRA_PX,
  TOP_BOOKMARK_GAP_PX,
  TOP_BOOKMARK_MORE_RESERVE_PX,
  TOP_BOOKMARK_TRAILING_MIN_WIDTH_PX,
} from '../../lib/topBookmarkOverflow'
import TopBookmarkIcon from './TopBookmarkIcon.vue'

const DRAG_THRESHOLD_PX = 5
const EDGE_AUTOSCROLL_PX = 24
const EDGE_AUTOSCROLL_STEP = 12

const props = withDefaults(
  defineProps<{
    bookmarks: readonly BookmarkItem[]
    topBarOrder?: readonly string[]
    overflowMode?: TopBarOverflowMode
    favicons?: QuickSiteFaviconMap
    language: AppLanguage
    hasRowBelow?: boolean
    emptyLabel: string
    allHiddenLabel?: string
    manageLabel: string
    moreTip: string
  }>(),
  {
    topBarOrder: undefined,
    overflowMode: 'collapse',
    favicons: undefined,
    hasRowBelow: false,
    allHiddenLabel: undefined,
  },
)

const emit = defineEmits<{
  activate: [index: number]
  'open-in-companion': [index: number]
  reorder: [payload: { fromIndex: number; toPosition: number }]
  'popup-folder': [payload: { anchorX?: number; parentId: number }]
  'popup-context': [payload: { anchorX?: number; bookmarkIndex: number }]
  'popup-overflow': [payload: { anchorX?: number; bookmarkIndices: number[] }]
  'popup-bar': [payload: { anchorX?: number }]
  'popup-all': [payload: { anchorX?: number }]
  'prewarm-overflow': []
  'overflow-change': [bookmarkIndices: number[]]
  'open-manager': []
}>()

const contentRef = ref<HTMLElement | null>(null)
const stripRef = ref<HTMLElement | null>(null)

const isCollapseMode = computed(() => props.overflowMode !== 'scroll')

const topBarBookmarks = computed<TopBarBookmarkEntry[]>(() =>
  resolveTopBarBookmarks(props.bookmarks ?? [], props.topBarOrder),
)

const visibleCount = ref<number | null>(null)
const trailingMaxWidthPx = ref<number | null>(null)
const trailingTruncatedKey = ref<string | null>(null)

const effectiveVisibleCount = computed(() => {
  const total = topBarBookmarks.value.length
  if (!isCollapseMode.value || visibleCount.value === null) return total
  return Math.max(0, Math.min(total, visibleCount.value))
})

const overflowEntries = computed<TopBarBookmarkEntry[]>(() =>
  isCollapseMode.value ? topBarBookmarks.value.slice(effectiveVisibleCount.value) : [],
)

const showMoreButton = computed(() =>
  isCollapseMode.value ? overflowEntries.value.length > 0 : true,
)

const activeMoreTip = computed(() =>
  isCollapseMode.value
    ? translate(props.language, 'toolbar.bookmarkBarOverflowTip', {
        count: overflowEntries.value.length,
      })
    : props.moreTip,
)

const effectiveEmptyLabel = computed(() =>
  (props.bookmarks?.length ?? 0) > 0 && props.allHiddenLabel
    ? props.allHiddenLabel
    : props.emptyLabel,
)

interface SlotSnapshot {
  left: number
  width: number
  mid: number
}

interface PendingDragState {
  pointerId: number
  startX: number
  startY: number
  startScrollLeft: number
  fromPos: number
  fromOriginalIndex: number
  captureEl: HTMLElement | null
  slots: SlotSnapshot[]
  draggedShiftPx: number
  minDx: number
  maxDx: number
}

let pendingDrag: PendingDragState | null = null
let suppressNextClick = false
let suppressClickResetTimer: number | null = null
let openedFolderOnMouseDown = false
let openedMoreOnMouseDown = false
const draggingFromPos = ref<number | null>(null)
const dropInsertSlot = ref<number | null>(null)
const dragOffsetX = ref(0)
const draggedShiftPx = ref(0)

const activeTargetPos = computed<number | null>(() => {
  const fromPos = draggingFromPos.value
  const slot = dropInsertSlot.value
  const total = effectiveVisibleCount.value
  if (fromPos === null || slot === null || total <= 1) return null
  const rawTarget = slot > fromPos ? slot - 1 : slot
  return Math.max(0, Math.min(total - 1, rawTarget))
})

let isUnmounted = false
let stopContentWidthObserver: (() => void) | null = null
let hasObservedInitialWidth = false
let lastObservedWidth: number | null = null
let lastEmittedOverflowKey: string | null = null

function readAvailableContentWidth(): number {
  const contentEl = contentRef.value
  if (!contentEl) return 0
  const contentRectWidth = contentEl.getBoundingClientRect().width
  return contentRectWidth > 0 ? Math.floor(contentRectWidth) : Math.floor(contentEl.clientWidth)
}

function clearOverflowMeasurement(): void {
  visibleCount.value = null
  trailingMaxWidthPx.value = null
  trailingTruncatedKey.value = null
  hasObservedInitialWidth = false
  lastObservedWidth = null
  lastEmittedOverflowKey = null
}

function syncOverflowIndicesChange(nextIndices: number[]): void {
  const nextKey = nextIndices.join(',')
  if (lastEmittedOverflowKey !== null && nextKey !== lastEmittedOverflowKey) {
    emit('overflow-change', nextIndices)
  }
  lastEmittedOverflowKey = nextKey
}

function measureOverflow(): void {
  if (isUnmounted) return
  if (!isCollapseMode.value) {
    clearOverflowMeasurement()
    return
  }
  const total = topBarBookmarks.value.length
  if (total === 0) {
    if (lastEmittedOverflowKey !== null && lastEmittedOverflowKey !== '') {
      emit('overflow-change', [])
    }
    clearOverflowMeasurement()
    return
  }
  const stripEl = stripRef.value
  if (!contentRef.value || !stripEl) return

  const availableWidth = readAvailableContentWidth()
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    clearOverflowMeasurement()
    return
  }

  const slotEls = stripEl.querySelectorAll<HTMLElement>('[data-testid="top-bookmark-slot"]')
  if (slotEls.length !== total) return

  const itemWidths: number[] = []
  const savedMaxWidths: Array<{ el: HTMLElement; prev: string }> = []
  try {
    for (let i = 0; i < slotEls.length; i += 1) {
      const slotEl = slotEls[i]!
      if (slotEl.style.maxWidth) {
        savedMaxWidths.push({ el: slotEl, prev: slotEl.style.maxWidth })
        slotEl.style.maxWidth = ''
      }
    }
    for (let i = 0; i < slotEls.length; i += 1) {
      const slotEl = slotEls[i]!
      const rectWidth = slotEl.getBoundingClientRect().width
      const width = rectWidth > 0 ? Math.ceil(rectWidth) : slotEl.offsetWidth
      if (!Number.isFinite(width) || width <= 0) {
        clearOverflowMeasurement()
        return
      }
      itemWidths.push(width)
    }
  } finally {
    for (let i = 0; i < savedMaxWidths.length; i += 1) {
      const { el, prev } = savedMaxWidths[i]!
      el.style.maxWidth = prev
    }
  }

  const layout = computeTopBookmarkOverflowLayout(itemWidths, availableWidth, {
    gapPx: TOP_BOOKMARK_GAP_PX,
    overflowButtonReservePx: TOP_BOOKMARK_MORE_RESERVE_PX,
    trailingMinWidthPx: TOP_BOOKMARK_TRAILING_MIN_WIDTH_PX,
    folderTriggerExtraPx: TOP_BOOKMARK_FOLDER_TRIGGER_EXTRA_PX,
    itemHasChildren: topBarBookmarks.value.map((entry) => entry.hasChildren),
  })
  const nextTrailingKey =
    layout.trailingMaxWidthPx !== null && layout.visibleCount > 0
      ? (topBarBookmarks.value[layout.visibleCount - 1]?.key ?? null)
      : null
  if (visibleCount.value !== layout.visibleCount) {
    visibleCount.value = layout.visibleCount
  }
  if (trailingMaxWidthPx.value !== layout.trailingMaxWidthPx) {
    trailingMaxWidthPx.value = layout.trailingMaxWidthPx
  }
  if (trailingTruncatedKey.value !== nextTrailingKey) {
    trailingTruncatedKey.value = nextTrailingKey
  }
  hasObservedInitialWidth = true
  lastObservedWidth = availableWidth
  const nextOverflowIndices = topBarBookmarks.value
    .slice(Math.max(0, Math.min(total, layout.visibleCount)))
    .map((entry) => entry.originalIndex)
  syncOverflowIndicesChange(nextOverflowIndices)
}

function onContainerResize(): void {
  if (!isCollapseMode.value && pendingDrag === null) return
  const nextWidth = readAvailableContentWidth()
  if (hasObservedInitialWidth && lastObservedWidth === nextWidth) {
    return
  }
  if (
    hasObservedInitialWidth &&
    lastObservedWidth !== null &&
    nextWidth !== lastObservedWidth &&
    pendingDrag !== null
  ) {
    cancelActiveDrag()
  }
  hasObservedInitialWidth = true
  lastObservedWidth = nextWidth
  measureOverflow()
}

function removeDragWindowListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerCancel)
  window.removeEventListener('blur', cancelActiveDrag)
  window.removeEventListener('keydown', onWindowKeyDown)
}

function clearDragState(): void {
  if (pendingDrag?.captureEl) {
    try {
      pendingDrag.captureEl.releasePointerCapture?.(pendingDrag.pointerId)
    } catch {
      // Ignore if pointer capture was already released
    }
  }
  pendingDrag = null
  draggingFromPos.value = null
  dropInsertSlot.value = null
  dragOffsetX.value = 0
  draggedShiftPx.value = 0
  removeDragWindowListeners()
}

function cancelActiveDrag(): void {
  clearDragState()
}

const layoutSignature = computed(() =>
  topBarBookmarks.value
    .map(
      (entry) =>
        `${entry.key}@${entry.originalIndex}:${entry.item.name}:${entry.hasChildren ? 1 : 0}`,
    )
    .join('|'),
)

watch(
  [layoutSignature, () => props.language],
  () => {
    if (pendingDrag !== null) {
      cancelActiveDrag()
    }
    if (isCollapseMode.value) {
      measureOverflow()
    }
  },
  { flush: 'post' },
)

watch(
  isCollapseMode,
  (collapse) => {
    if (pendingDrag !== null) {
      cancelActiveDrag()
    }
    if (collapse) {
      if (stripRef.value) {
        stripRef.value.scrollLeft = 0
      }
      measureOverflow()
    } else {
      clearOverflowMeasurement()
    }
  },
  { flush: 'post' },
)

function onWindowKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    cancelActiveDrag()
  }
}

function captureSlotSnapshots(): SlotSnapshot[] {
  const strip = stripRef.value
  if (!strip) return []
  const slotEls = strip.querySelectorAll<HTMLElement>('[data-testid="top-bookmark-slot"]')
  const limit = Math.min(slotEls.length, effectiveVisibleCount.value)
  const snapshots: SlotSnapshot[] = []
  for (let i = 0; i < limit; i += 1) {
    const rect = slotEls[i]!.getBoundingClientRect()
    snapshots.push({
      left: rect.left,
      width: rect.width,
      mid: rect.left + rect.width / 2,
    })
  }
  return snapshots
}

function computeDropSlot(adjustedX: number, snapshots: readonly SlotSnapshot[]): number {
  const total = snapshots.length || effectiveVisibleCount.value
  if (total === 0) return 0
  for (let i = 0; i < snapshots.length; i += 1) {
    if (adjustedX < snapshots[i]!.mid) {
      return i
    }
  }
  return total
}

function onWindowPointerMove(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const strip = stripRef.value
  if (draggingFromPos.value === null) {
    const dist = Math.hypot(event.clientX - pendingDrag.startX, event.clientY - pendingDrag.startY)
    if (dist < DRAG_THRESHOLD_PX) return
    const snapshots = captureSlotSnapshots()
    pendingDrag.slots = snapshots
    pendingDrag.startScrollLeft = strip?.scrollLeft ?? 0
    const fromSlot = snapshots[pendingDrag.fromPos]
    const firstSlot = snapshots[0]
    const lastSlot = snapshots[snapshots.length - 1]
    const measuredGap =
      snapshots.length > 1
        ? Math.max(0, Math.round(snapshots[1]!.left - (snapshots[0]!.left + snapshots[0]!.width)))
        : TOP_BOOKMARK_GAP_PX
    const shift = fromSlot ? Math.round(fromSlot.width + measuredGap) : 0
    pendingDrag.draggedShiftPx = shift
    draggedShiftPx.value = shift
    if (fromSlot && firstSlot && lastSlot && snapshots.length > 1) {
      pendingDrag.minDx = Math.round(firstSlot.left - fromSlot.left)
      pendingDrag.maxDx = Math.round(
        lastSlot.left + lastSlot.width - (fromSlot.left + fromSlot.width),
      )
    }
    draggingFromPos.value = pendingDrag.fromPos
    dropInsertSlot.value = pendingDrag.fromPos
    try {
      pendingDrag.captureEl?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore environments without pointer capture support
    }
  }

  event.preventDefault()
  if (!isCollapseMode.value && strip && strip.scrollWidth > strip.clientWidth) {
    const stripRect = strip.getBoundingClientRect()
    if (event.clientX < stripRect.left + EDGE_AUTOSCROLL_PX) {
      strip.scrollLeft = Math.max(0, strip.scrollLeft - EDGE_AUTOSCROLL_STEP)
    } else if (event.clientX > stripRect.right - EDGE_AUTOSCROLL_PX) {
      strip.scrollLeft = Math.min(
        strip.scrollWidth - strip.clientWidth,
        strip.scrollLeft + EDGE_AUTOSCROLL_STEP,
      )
    }
  }
  const scrollDelta = (strip?.scrollLeft ?? 0) - pendingDrag.startScrollLeft
  const rawDx = event.clientX - pendingDrag.startX + scrollDelta
  const clampedDx =
    pendingDrag.maxDx >= pendingDrag.minDx
      ? Math.max(pendingDrag.minDx, Math.min(pendingDrag.maxDx, rawDx))
      : rawDx
  dragOffsetX.value = Math.round(clampedDx)
  dropInsertSlot.value = computeDropSlot(event.clientX + scrollDelta, pendingDrag.slots)
}

function onWindowPointerUp(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const wasDragging = draggingFromPos.value !== null
  const fromPos = pendingDrag.fromPos
  const fromOriginalIndex = pendingDrag.fromOriginalIndex
  const scrollDelta = (stripRef.value?.scrollLeft ?? 0) - pendingDrag.startScrollLeft
  const finalSlot = wasDragging
    ? (dropInsertSlot.value ?? computeDropSlot(event.clientX + scrollDelta, pendingDrag.slots))
    : null
  const total = effectiveVisibleCount.value

  clearDragState()

  if (!wasDragging || finalSlot === null || total <= 1) return

  suppressNextClick = true
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
  }
  suppressClickResetTimer = window.setTimeout(() => {
    suppressNextClick = false
    suppressClickResetTimer = null
  }, 0)

  const rawTarget = finalSlot > fromPos ? finalSlot - 1 : finalSlot
  const targetPos = Math.max(0, Math.min(total - 1, rawTarget))
  if (targetPos !== fromPos) {
    emit('reorder', { fromIndex: fromOriginalIndex, toPosition: targetPos })
  }
}

function onWindowPointerCancel(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  cancelActiveDrag()
}

function onSlotPointerDown(entry: TopBarBookmarkEntry, pos: number, event: PointerEvent): void {
  if (
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    (event.pointerType === 'touch' && !event.isPrimary) ||
    pendingDrag !== null
  ) {
    return
  }
  if (pos >= effectiveVisibleCount.value || effectiveVisibleCount.value <= 1) return
  const target = event.target as HTMLElement | null
  if (target?.closest?.('[data-testid="top-bookmark-folder-trigger"]')) return

  pendingDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startScrollLeft: stripRef.value?.scrollLeft ?? 0,
    fromPos: pos,
    fromOriginalIndex: entry.originalIndex,
    captureEl: (event.currentTarget as HTMLElement | null) ?? null,
    slots: [],
    draggedShiftPx: 0,
    minDx: 0,
    maxDx: 0,
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onWindowPointerMove)
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', onWindowPointerCancel)
    window.addEventListener('blur', cancelActiveDrag)
    window.addEventListener('keydown', onWindowKeyDown)
  }
}

function getSlotDragStyle(pos: number): Record<string, string> | undefined {
  const fromPos = draggingFromPos.value
  if (fromPos === null) return undefined
  if (pos === fromPos) {
    return {
      transform: `translate3d(${dragOffsetX.value}px, 0, 0)`,
      transition: 'none',
    }
  }
  const targetPos = activeTargetPos.value
  const shift = draggedShiftPx.value
  let offset = 0
  if (targetPos !== null && shift > 0) {
    if (targetPos > fromPos && pos > fromPos && pos <= targetPos) {
      offset = -shift
    } else if (targetPos < fromPos && pos >= targetPos && pos < fromPos) {
      offset = shift
    }
  }
  return {
    transform: `translate3d(${offset}px, 0, 0)`,
    transition: 'transform 150ms cubic-bezier(0.2, 0, 0, 1)',
  }
}

function isTrailingTruncated(entry: TopBarBookmarkEntry, pos: number): boolean {
  return (
    isCollapseMode.value &&
    trailingMaxWidthPx.value !== null &&
    trailingTruncatedKey.value === entry.key &&
    pos === effectiveVisibleCount.value - 1
  )
}

function getSlotStyle(
  entry: TopBarBookmarkEntry,
  pos: number,
): Record<string, string> | undefined {
  const dragStyle = getSlotDragStyle(pos)
  const truncated = isTrailingTruncated(entry, pos) && trailingMaxWidthPx.value !== null
  if (!dragStyle && !truncated) return undefined
  return {
    ...(truncated ? { maxWidth: `${trailingMaxWidthPx.value}px` } : {}),
    ...(dragStyle ?? {}),
  }
}

function showInsertBefore(pos: number): boolean {
  if (draggingFromPos.value === null || dropInsertSlot.value === null) return false
  if (dropInsertSlot.value !== pos) return false
  return dropInsertSlot.value !== draggingFromPos.value && dropInsertSlot.value !== draggingFromPos.value + 1
}

function showInsertAfterLast(pos: number): boolean {
  const total = effectiveVisibleCount.value
  if (pos !== total - 1 || draggingFromPos.value === null || dropInsertSlot.value === null) {
    return false
  }
  return dropInsertSlot.value === total && draggingFromPos.value !== total - 1
}

function formatTooltip(entry: TopBarBookmarkEntry): string {
  const name = entry.item.name || 'NoName'
  if (!entry.item.keymap) return name
  return `${name} [${formatBookmarkKeymapLabel(entry.item.keymap, props.language)}]`
}

function getAnchorX(event: MouseEvent): number | undefined {
  const el = event.currentTarget as HTMLElement | null
  if (!el) return undefined
  return Math.round(el.getBoundingClientRect().left)
}

function canOpenEntryInCompanion(entry: TopBarBookmarkEntry): boolean {
  return Boolean(entry.item.url) && !SPECIAL_BOOKMARK_URLS.has(entry.item.url)
}

function onBookmarkClick(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (canOpenEntryInCompanion(entry)) {
      emit('open-in-companion', entry.originalIndex)
    }
    return
  }
  if (entry.hasChildren && entry.item.url === 'none') {
    emit('popup-folder', {
      anchorX: getAnchorX(event),
      parentId: entry.item.index,
    })
    return
  }
  emit('activate', entry.originalIndex)
}

function onBookmarkMiddleClick(entry: TopBarBookmarkEntry): void {
  if (!canOpenEntryInCompanion(entry)) return
  emit('open-in-companion', entry.originalIndex)
}

function openBookmarkFolderMenu(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  const itemEl = (event.currentTarget as HTMLElement | null)?.parentElement
  const anchorX = itemEl ? Math.round(itemEl.getBoundingClientRect().left) : getAnchorX(event)
  emit('popup-folder', {
    anchorX,
    parentId: entry.item.index,
  })
}

function onBookmarkFolderMouseDown(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  if (event.button !== 0 || suppressNextClick) return
  openedFolderOnMouseDown = true
  if (typeof window !== 'undefined') {
    window.addEventListener(
      'mouseup',
      () => {
        window.setTimeout(() => {
          openedFolderOnMouseDown = false
        }, 0)
      },
      { once: true },
    )
  }
  openBookmarkFolderMenu(entry, event)
}

function onBookmarkFolderClick(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  if (openedFolderOnMouseDown) {
    openedFolderOnMouseDown = false
    if (event.detail > 0) return
  }
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  openBookmarkFolderMenu(entry, event)
}

function onBookmarkContextMenu(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  emit('popup-context', {
    anchorX: Math.round(event.clientX),
    bookmarkIndex: entry.originalIndex,
  })
}

function onStripContextMenu(event: MouseEvent): void {
  const anchorX = Math.round(event.clientX)
  if (isCollapseMode.value) {
    emit('popup-bar', { anchorX })
  } else {
    emit('popup-all', { anchorX })
  }
}

function openMoreButtonMenu(event: MouseEvent): void {
  const anchorX = getAnchorX(event)
  if (isCollapseMode.value) {
    if (overflowEntries.value.length === 0) return
    emit('popup-overflow', {
      anchorX,
      bookmarkIndices: overflowEntries.value.map((entry) => entry.originalIndex),
    })
    return
  }
  emit('popup-all', { anchorX })
}

function onMoreButtonMouseDown(event: MouseEvent): void {
  if (event.button !== 0) return
  openedMoreOnMouseDown = true
  if (typeof window !== 'undefined') {
    window.addEventListener(
      'mouseup',
      () => {
        window.setTimeout(() => {
          openedMoreOnMouseDown = false
        }, 0)
      },
      { once: true },
    )
  }
  openMoreButtonMenu(event)
}

function onMoreButtonClick(event: MouseEvent): void {
  if (openedMoreOnMouseDown) {
    openedMoreOnMouseDown = false
    if (event.detail > 0) return
  }
  openMoreButtonMenu(event)
}

function onMoreButtonContextMenu(event: MouseEvent): void {
  const anchorX = Math.round(event.clientX)
  if (isCollapseMode.value) {
    emit('popup-bar', { anchorX })
  } else {
    emit('popup-all', { anchorX })
  }
}

function onStripWheel(event: WheelEvent): void {
  if (isCollapseMode.value) return
  const el = stripRef.value
  if (!el) return
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
    event.preventDefault()
    el.scrollLeft += event.deltaY
  }
}

onMounted(() => {
  if (contentRef.value) {
    stopContentWidthObserver = observeElementWidth(contentRef.value, onContainerResize)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onContainerResize)
  }
  void nextTick(() => measureOverflow())
  if (typeof document !== 'undefined') {
    void document.fonts?.ready?.then(() => {
      if (!isUnmounted && isCollapseMode.value) {
        measureOverflow()
      }
    })
  }
})

onBeforeUnmount(() => {
  isUnmounted = true
  stopContentWidthObserver?.()
  stopContentWidthObserver = null
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', onContainerResize)
  }
  clearDragState()
  if (suppressClickResetTimer !== null) {
    window.clearTimeout(suppressClickResetTimer)
    suppressClickResetTimer = null
  }
})
</script>

<template>
  <nav
    data-testid="top-bookmark-bar"
    :data-overflow-mode="isCollapseMode ? 'collapse' : 'scroll'"
    aria-label="Top Bookmarks"
    class="relative h-8 w-full shrink-0 top-chrome-bar titlebar-no-drag flex items-center px-2 overflow-hidden select-none cursor-default"
    :class="hasRowBelow ? '!border-b-0' : ''"
    @contextmenu.self.prevent="onStripContextMenu"
  >
    <div
      ref="contentRef"
      data-testid="top-bookmark-strip-content"
      class="flex-1 min-w-0 h-full flex items-center gap-1 overflow-hidden"
      @contextmenu.self.prevent="onStripContextMenu"
    >
      <div
        ref="stripRef"
        data-testid="top-bookmark-strip"
        class="flex-1 min-w-0 h-full flex items-center gap-0.5"
        :class="isCollapseMode ? 'overflow-hidden' : 'overflow-x-auto no-scrollbar'"
        @wheel="onStripWheel"
        @contextmenu.self.prevent="onStripContextMenu"
      >
        <template v-if="topBarBookmarks.length > 0">
          <div
            v-for="(entry, pos) in topBarBookmarks"
            :key="entry.key"
            data-testid="top-bookmark-slot"
            :data-overflow-hidden="pos >= effectiveVisibleCount ? 'true' : undefined"
            :data-trailing-truncated="isTrailingTruncated(entry, pos) ? 'true' : undefined"
            :aria-hidden="pos >= effectiveVisibleCount ? 'true' : undefined"
            class="relative inline-flex items-center shrink-0 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.10]"
            :class="[
              draggingFromPos === null ? 'transition-colors duration-150' : '',
              draggingFromPos === pos
                ? 'z-20 bg-white/95 dark:bg-slate-800/95 shadow-md ring-1 ring-sky-500/45'
                : '',
              pos >= effectiveVisibleCount ? 'invisible pointer-events-none' : '',
            ]"
            :style="getSlotStyle(entry, pos)"
            @pointerdown="onSlotPointerDown(entry, pos, $event)"
          >
            <span
              v-if="showInsertBefore(pos)"
              data-testid="top-bookmark-drop-indicator"
              class="absolute top-1 bottom-1 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
              :class="pos === 0 ? 'left-0' : '-left-[2px]'"
            />
            <button
              type="button"
              data-testid="top-bookmark-item"
              :data-bookmark-index="entry.originalIndex"
              :tabindex="pos >= effectiveVisibleCount ? -1 : undefined"
              class="h-6 px-1.5 min-w-0 max-w-full rounded-md flex items-center gap-1 text-[12px] font-medium text-label-secondary hover:text-label-primary active:bg-black/[0.10] dark:active:bg-white/[0.14] transition-colors cursor-default"
              :title="formatTooltip(entry)"
              @click="onBookmarkClick(entry, $event)"
              @mouseenter="entry.hasChildren && entry.item.url === 'none' && emit('prewarm-overflow')"
              @mousedown.middle.prevent
              @auxclick.middle.prevent="onBookmarkMiddleClick(entry)"
              @contextmenu.prevent="onBookmarkContextMenu(entry, $event)"
            >
              <TopBookmarkIcon
                :url="entry.item.url"
                :has-children="entry.hasChildren"
                :icon="entry.item.icon"
                :favicons="favicons"
                size="md"
              />
              <span class="min-w-0 max-w-[104px] truncate">{{ entry.item.name || 'NoName' }}</span>
            </button>
            <button
              v-if="entry.hasChildren"
              type="button"
              data-testid="top-bookmark-folder-trigger"
              :tabindex="pos >= effectiveVisibleCount ? -1 : undefined"
              class="h-6 w-4 -ml-1 mr-0.5 shrink-0 rounded-r-md flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors cursor-default"
              :title="entry.item.name || 'NoName'"
              :aria-label="entry.item.name || 'NoName'"
              @mousedown.left.stop="onBookmarkFolderMouseDown(entry, $event)"
              @click.stop="onBookmarkFolderClick(entry, $event)"
              @mouseenter="emit('prewarm-overflow')"
              @contextmenu.prevent="onBookmarkContextMenu(entry, $event)"
            >
              <ChevronDown class="w-3 h-3 shrink-0" :stroke-width="1.8" />
            </button>
            <span
              v-if="showInsertAfterLast(pos)"
              data-testid="top-bookmark-drop-indicator"
              class="absolute top-1 bottom-1 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
              :class="isTrailingTruncated(entry, pos) ? 'right-0' : '-right-[2px]'"
            />
          </div>
        </template>

        <button
          v-else
          type="button"
          data-testid="top-bookmark-manage-empty"
          class="h-6 px-2 rounded-md flex items-center gap-1.5 text-[12px] text-label-tertiary hover:text-label-primary hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-default"
          @click="emit('open-manager')"
        >
          <Bookmark class="w-3 h-3 shrink-0" :stroke-width="1.75" />
          <span>{{ effectiveEmptyLabel }} · {{ manageLabel }}</span>
        </button>
      </div>

      <button
        v-if="showMoreButton"
        type="button"
        data-testid="top-bookmark-more"
        :data-overflow-count="isCollapseMode ? overflowEntries.length : undefined"
        class="w-6 h-6 shrink-0 rounded-md flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] active:bg-black/[0.11] dark:active:bg-white/[0.15] transition-colors cursor-default"
        :title="activeMoreTip"
        :aria-label="activeMoreTip"
        @mousedown.left="onMoreButtonMouseDown"
        @click="onMoreButtonClick"
        @mouseenter="emit('prewarm-overflow')"
        @contextmenu.prevent="onMoreButtonContextMenu"
      >
        <ChevronsRight class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>
    </div>
  </nav>
</template>
