<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Bookmark, ChevronDown, ChevronsRight, Globe } from 'lucide-vue-next'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import {
  formatBookmarkKeymapLabel,
  resolveTopBarBookmarks,
  type BookmarkItem,
  type TopBarBookmarkEntry,
} from '@shared/bookmarks'
import type { AppLanguage } from '@shared/types'

const DRAG_THRESHOLD_PX = 5
const EDGE_AUTOSCROLL_PX = 24
const EDGE_AUTOSCROLL_STEP = 12

const props = withDefaults(
  defineProps<{
    bookmarks: readonly BookmarkItem[]
    topBarOrder?: readonly string[]
    language: AppLanguage
    hasRowBelow?: boolean
    emptyLabel: string
    allHiddenLabel?: string
    manageLabel: string
    moreTip: string
  }>(),
  {
    topBarOrder: undefined,
    hasRowBelow: false,
    allHiddenLabel: undefined,
  },
)

const emit = defineEmits<{
  activate: [index: number]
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

interface PendingDragState {
  pointerId: number
  startX: number
  startY: number
  fromPos: number
  fromOriginalIndex: number
  captureEl: HTMLElement | null
}

let pendingDrag: PendingDragState | null = null
let suppressNextClick = false
let suppressClickResetTimer: number | null = null
const draggingFromPos = ref<number | null>(null)
const dropInsertSlot = ref<number | null>(null)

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

function computeDropSlot(clientX: number): number {
  const strip = stripRef.value
  const total = topBarBookmarks.value.length
  if (!strip || total === 0) return 0
  const slotEls = strip.querySelectorAll<HTMLElement>('[data-testid="top-bookmark-slot"]')
  for (let i = 0; i < slotEls.length; i += 1) {
    const rect = slotEls[i]!.getBoundingClientRect()
    const mid = rect.left + rect.width / 2
    if (clientX < mid) {
      return i
    }
  }
  return total
}

function onWindowPointerMove(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  if (draggingFromPos.value === null) {
    const dist = Math.hypot(event.clientX - pendingDrag.startX, event.clientY - pendingDrag.startY)
    if (dist < DRAG_THRESHOLD_PX) return
    draggingFromPos.value = pendingDrag.fromPos
    dropInsertSlot.value = pendingDrag.fromPos
    try {
      pendingDrag.captureEl?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore environments without pointer capture support
    }
  }

  event.preventDefault()
  const strip = stripRef.value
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
  dropInsertSlot.value = computeDropSlot(event.clientX)
}

function onWindowPointerUp(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const wasDragging = draggingFromPos.value !== null
  const fromPos = pendingDrag.fromPos
  const fromOriginalIndex = pendingDrag.fromOriginalIndex
  const finalSlot = wasDragging ? (dropInsertSlot.value ?? computeDropSlot(event.clientX)) : null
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
    fromPos: pos,
    fromOriginalIndex: entry.originalIndex,
    captureEl: (event.currentTarget as HTMLElement | null) ?? null,
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onWindowPointerMove)
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', onWindowPointerCancel)
    window.addEventListener('blur', cancelActiveDrag)
    window.addEventListener('keydown', onWindowKeyDown)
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

function onBookmarkClick(entry: TopBarBookmarkEntry, event: MouseEvent): void {
  if (suppressNextClick) {
    suppressNextClick = false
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
          class="relative inline-flex items-center shrink-0 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-[background-color,opacity,transform] duration-150"
          :class="draggingFromPos === pos ? 'opacity-45 scale-[0.97]' : ''"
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
            @contextmenu.prevent="onBookmarkContextMenu(entry, $event)"
          >
            <Globe
              v-if="isExternalBrowsingUrl(entry.item.url)"
              data-testid="top-bookmark-external-icon"
              class="w-3 h-3 shrink-0"
              :style="{ color: entry.item.background || '#297fc8' }"
              :stroke-width="2"
            />
            <span
              v-else
              class="w-2 h-2 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/25"
              :style="{ backgroundColor: entry.item.background || '#297fc8' }"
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
