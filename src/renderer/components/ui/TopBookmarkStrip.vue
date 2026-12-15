<script setup lang="ts">
import { computed, ref } from 'vue'
import { Bookmark, ChevronDown, ChevronsRight } from 'lucide-vue-next'
import { formatBookmarkKeymapLabel, type BookmarkItem } from '@shared/bookmarks'
import type { AppLanguage } from '@shared/types'

interface TopBookmarkEntry {
  item: BookmarkItem
  originalIndex: number
  hasChildren: boolean
}

const props = withDefaults(
  defineProps<{
    bookmarks: readonly BookmarkItem[]
    language: AppLanguage
    hasRowBelow?: boolean
    emptyLabel: string
    manageLabel: string
    moreTip: string
  }>(),
  {
    hasRowBelow: false,
  },
)

const emit = defineEmits<{
  activate: [index: number]
  'popup-folder': [payload: { anchorX?: number; parentId: number }]
  'popup-context': [payload: { anchorX?: number; bookmarkIndex: number }]
  'popup-all': [payload: { anchorX?: number }]
  'open-manager': []
}>()

const stripRef = ref<HTMLElement | null>(null)

const topLevelBookmarks = computed<TopBookmarkEntry[]>(() => {
  const list = props.bookmarks ?? []
  const childParents = new Set<number>()
  for (const item of list) {
    if (item.parent > 0) {
      childParents.add(item.parent)
    }
  }
  return list
    .map((item, originalIndex) => ({
      item,
      originalIndex,
      hasChildren: item.parent === 0 && item.index > 0 && childParents.has(item.index),
    }))
    .filter(({ item }) => item.parent === 0)
    .sort((a, b) => a.item.index - b.item.index)
})

function formatTooltip(entry: TopBookmarkEntry): string {
  const name = entry.item.name || 'NoName'
  if (!entry.item.keymap) return name
  return `${name} [${formatBookmarkKeymapLabel(entry.item.keymap, props.language)}]`
}

function getAnchorX(event: MouseEvent): number | undefined {
  const el = event.currentTarget as HTMLElement | null
  if (!el) return undefined
  return Math.round(el.getBoundingClientRect().left)
}

function onBookmarkClick(entry: TopBookmarkEntry, event: MouseEvent): void {
  if (entry.hasChildren && entry.item.url === 'none') {
    emit('popup-folder', {
      anchorX: getAnchorX(event),
      parentId: entry.item.index,
    })
    return
  }
  emit('activate', entry.originalIndex)
}

function onBookmarkFolderClick(entry: TopBookmarkEntry, event: MouseEvent): void {
  const itemEl = (event.currentTarget as HTMLElement | null)?.parentElement
  const anchorX = itemEl ? Math.round(itemEl.getBoundingClientRect().left) : getAnchorX(event)
  emit('popup-folder', {
    anchorX,
    parentId: entry.item.index,
  })
}

function onBookmarkContextMenu(entry: TopBookmarkEntry, event: MouseEvent): void {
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
</script>

<template>
  <nav
    data-testid="top-bookmark-bar"
    aria-label="Top Bookmarks"
    class="relative h-8 w-full shrink-0 top-chrome-bar titlebar-no-drag flex items-center gap-1 px-2 overflow-hidden select-none"
    :class="hasRowBelow ? '!border-b-0' : ''"
    @contextmenu.self.prevent="onStripContextMenu"
  >
    <div
      ref="stripRef"
      class="flex-1 min-w-0 h-full flex items-center gap-1 overflow-x-auto no-scrollbar"
      @wheel="onStripWheel"
      @contextmenu.self.prevent="onStripContextMenu"
    >
      <template v-if="topLevelBookmarks.length > 0">
        <div
          v-for="entry in topLevelBookmarks"
          :key="`${entry.originalIndex}-${entry.item.index}`"
          class="inline-flex items-center shrink-0 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors duration-150"
        >
          <button
            type="button"
            data-testid="top-bookmark-item"
            :data-bookmark-index="entry.originalIndex"
            class="h-6 px-2 rounded-md flex items-center gap-1.5 text-[12px] font-medium text-label-secondary hover:text-label-primary active:bg-black/[0.10] dark:active:bg-white/[0.14] transition-colors cursor-pointer"
            :title="formatTooltip(entry)"
            @click="onBookmarkClick(entry, $event)"
            @contextmenu.prevent="onBookmarkContextMenu(entry, $event)"
          >
            <span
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
        <span>{{ emptyLabel }} · {{ manageLabel }}</span>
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
