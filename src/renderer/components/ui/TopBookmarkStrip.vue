<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Bookmark, ChevronDown, ChevronsRight } from 'lucide-vue-next'
import {
  formatBookmarkKeymapLabel,
  resolveTopBarBookmarks,
  SPECIAL_BOOKMARK_URLS,
  type BookmarkItem,
  type TopBarBookmarkEntry,
} from '@shared/bookmarks'
import type { AppLanguage, QuickSiteFaviconMap } from '@shared/types'
import TopBookmarkIcon from './TopBookmarkIcon.vue'

const DRAG_THRESHOLD_PX = 5
const EDGE_AUTOSCROLL_PX = 24
const EDGE_AUTOSCROLL_STEP = 12

const props = withDefaults(
  defineProps<{
    bookmarks: readonly BookmarkItem[]
    topBarOrder?: readonly string[]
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
  'popup-all': [payload: { anchorX?: number }]
  'open-manager': []
}>()

const stripRef = ref<HTMLElement | null>(null)

const topBarBookmarks = computed<TopBarBookmarkEntry[]>(() =>
  resolveTopBarBookmarks(props.bookmarks ?? [], props.topBarOrder),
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
const draggingFromPos = ref<number | null>(null)
const dropInsertSlot = ref<number | null>(null)
const dragOffsetX = ref(0)
const draggedShiftPx = ref(0)

const activeTargetPos = computed<number | null>(() => {
  const fromPos = draggingFromPos.value
  const slot = dropInsertSlot.value
  const total = topBarBookmarks.value.length
  if (fromPos === null || slot === null || total <= 1) return null
  const rawTarget = slot > fromPos ? slot - 1 : slot
  return Math.max(0, Math.min(total - 1, rawTarget))
})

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

watch(
  () => topBarBookmarks.value.map((entry) => `${entry.key}@${entry.originalIndex}`).join('|'),
  () => {
    if (pendingDrag !== null) {
      cancelActiveDrag()
    }
  },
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
  const snapshots: SlotSnapshot[] = []
  for (let i = 0; i < slotEls.length; i += 1) {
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
  const total = snapshots.length || topBarBookmarks.value.length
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
        : 4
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
  if (strip && strip.scrollWidth > strip.clientWidth) {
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
  const total = topBarBookmarks.value.length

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
  if (topBarBookmarks.value.length <= 1) return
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

function showInsertBefore(pos: number): boolean {
  if (draggingFromPos.value === null || dropInsertSlot.value === null) return false
  if (dropInsertSlot.value !== pos) return false
  return dropInsertSlot.value !== draggingFromPos.value && dropInsertSlot.value !== draggingFromPos.value + 1
}

function showInsertAfterLast(pos: number): boolean {
  const total = topBarBookmarks.value.length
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

function onBookmarkFolderClick(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  const itemEl = (event.currentTarget as HTMLElement | null)?.parentElement
  const anchorX = itemEl ? Math.round(itemEl.getBoundingClientRect().left) : getAnchorX(event)
  emit('popup-folder', {
    anchorX,
    parentId: entry.item.index,
  })
}

function onBookmarkContextMenu(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  emit('popup-context', {
    anchorX: Math.round(event.clientX),
    bookmarkIndex: entry.originalIndex,
  })
}

function onStripContextMenu(event: MouseEvent): void {
  emit('popup-all', {
    anchorX: Math.round(event.clientX),
  })
}

function openAllBookmarksMenu(event: MouseEvent): void {
  emit('popup-all', {
    anchorX: getAnchorX(event),
  })
}

function onStripWheel(event: WheelEvent): void {
  const el = stripRef.value
  if (!el) return
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
    event.preventDefault()
    el.scrollLeft += event.deltaY
  }
}

onBeforeUnmount(() => {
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
    aria-label="Top Bookmarks"
    class="relative h-8 w-full shrink-0 top-chrome-bar titlebar-no-drag flex items-center gap-1 px-2 overflow-hidden select-none"
    :class="[
      hasRowBelow ? '!border-b-0' : '',
      draggingFromPos !== null ? 'cursor-grabbing' : '',
    ]"
    @contextmenu.self.prevent="onStripContextMenu"
  >
    <div
      ref="stripRef"
      class="flex-1 min-w-0 h-full flex items-center gap-1 overflow-x-auto no-scrollbar"
      @wheel="onStripWheel"
      @contextmenu.self.prevent="onStripContextMenu"
    >
      <template v-if="topBarBookmarks.length > 0">
        <div
          v-for="(entry, pos) in topBarBookmarks"
          :key="entry.key"
          data-testid="top-bookmark-slot"
          class="relative inline-flex items-center shrink-0 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.10]"
          :class="[
            draggingFromPos === null ? 'transition-colors duration-150' : '',
            draggingFromPos === pos
              ? 'z-20 bg-white/95 dark:bg-slate-800/95 shadow-md ring-1 ring-sky-500/45'
              : '',
          ]"
          :style="getSlotDragStyle(pos)"
          @pointerdown="onSlotPointerDown(entry, pos, $event)"
        >
          <span
            v-if="showInsertBefore(pos)"
            data-testid="top-bookmark-drop-indicator"
            class="absolute -left-[3px] top-1 bottom-1 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
          />
          <button
            type="button"
            data-testid="top-bookmark-item"
            :data-bookmark-index="entry.originalIndex"
            class="h-6 px-2 rounded-md flex items-center gap-1.5 text-[12px] font-medium text-label-secondary hover:text-label-primary active:bg-black/[0.10] dark:active:bg-white/[0.14] transition-colors cursor-pointer"
            :class="draggingFromPos !== null ? '!cursor-grabbing' : ''"
            :title="formatTooltip(entry)"
            @click="onBookmarkClick(entry, $event)"
            @mousedown.middle.prevent
            @auxclick.middle.prevent="onBookmarkMiddleClick(entry)"
            @contextmenu.prevent="onBookmarkContextMenu(entry, $event)"
          >
            <TopBookmarkIcon
              :url="entry.item.url"
              :has-children="entry.hasChildren"
              :favicons="favicons"
              size="md"
            />
            <span class="max-w-[104px] truncate">{{ entry.item.name || 'NoName' }}</span>
          </button>
          <button
            v-if="entry.hasChildren"
            type="button"
            data-testid="top-bookmark-folder-trigger"
            class="h-6 w-4 -ml-1 mr-0.5 rounded-r-md flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors cursor-pointer"
            :title="entry.item.name || 'NoName'"
            :aria-label="entry.item.name || 'NoName'"
            @click.stop="onBookmarkFolderClick(entry, $event)"
            @contextmenu.prevent="onBookmarkContextMenu(entry, $event)"
          >
            <ChevronDown class="w-3 h-3 shrink-0" :stroke-width="1.8" />
          </button>
          <span
            v-if="showInsertAfterLast(pos)"
            data-testid="top-bookmark-drop-indicator"
            class="absolute -right-[3px] top-1 bottom-1 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
          />
        </div>
      </template>

      <button
        v-else
        type="button"
        data-testid="top-bookmark-manage-empty"
        class="h-6 px-2 rounded-md flex items-center gap-1.5 text-[12px] text-label-tertiary hover:text-label-primary hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
        @click="emit('open-manager')"
      >
        <Bookmark class="w-3 h-3 shrink-0" :stroke-width="1.75" />
        <span>{{ effectiveEmptyLabel }} · {{ manageLabel }}</span>
      </button>
    </div>

    <button
      type="button"
      data-testid="top-bookmark-more"
      class="w-6 h-6 shrink-0 rounded-md flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] active:bg-black/[0.11] dark:active:bg-white/[0.15] transition-colors cursor-pointer"
      :title="moreTip"
      :aria-label="moreTip"
      @click="openAllBookmarksMenu"
    >
      <ChevronsRight class="w-3.5 h-3.5" :stroke-width="1.75" />
    </button>
  </nav>
</template>
