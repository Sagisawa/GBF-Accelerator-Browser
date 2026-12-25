<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { DEFAULT_PROFILE_NAME } from '@shared/types'
import { useI18n } from './i18n'
import { useShellStore } from './stores/shellStore'
import { handleShellF5ReloadKeyDown } from './utils/shellKeyboard'
import { installWindowFocusClass } from './lib/windowFocusClass'
import DownloadPill from './components/ui/DownloadPill.vue'
import WindowCaptionButtons from './components/ui/WindowCaptionButtons.vue'
import ToolPanelWorkspace from './views/ToolPanelWorkspace.vue'

const store = useShellStore()
const { t } = useI18n()

const DEFAULT_RIGHT_WIDTH = 400
const MIN_RIGHT_WIDTH = 300
const MAX_RIGHT_WIDTH = 960

const isInlineHost = computed(
  () =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('mode') === 'inline',
)
const isMac = computed(() => store.appMeta.platform === 'darwin')

const isResizingRightPane = ref(false)
let activeResizePointerId: number | null = null
let disposeWindowFocusClass: (() => void) | null = null
let dragStartWidth = DEFAULT_RIGHT_WIDTH
let dragStartScreenX = 0
let latestPreviewWidth = DEFAULT_RIGHT_WIDTH
let pendingPreviewRaf: number | null = null

function clampRightPaneWidth(rawWidth: number): number {
  return Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, rawWidth)))
}

function cancelPendingPreviewRaf(): void {
  if (pendingPreviewRaf !== null) {
    cancelAnimationFrame(pendingPreviewRaf)
    pendingPreviewRaf = null
  }
}

function computePreviewWidthFromScreenX(screenX: number): number {
  return clampRightPaneWidth(dragStartWidth + (dragStartScreenX - screenX))
}

function schedulePreviewWidth(nextWidth: number): void {
  latestPreviewWidth = nextWidth
  if (pendingPreviewRaf !== null) return
  pendingPreviewRaf = requestAnimationFrame(() => {
    pendingPreviewRaf = null
    if (!isResizingRightPane.value) return
    void store.setRightWidthAsync(latestPreviewWidth, { dragging: true })
  })
}

function onSplitterPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || !isInlineHost.value) return
  e.preventDefault()
  const target = e.currentTarget as HTMLElement | null
  activeResizePointerId = e.pointerId
  isResizingRightPane.value = true
  dragStartWidth = clampRightPaneWidth(store.layout.rightWidth)
  dragStartScreenX = e.screenX
  latestPreviewWidth = dragStartWidth
  target?.setPointerCapture?.(e.pointerId)
  void store.setRightWidthAsync(dragStartWidth, { dragging: true })
}

function onSplitterPointerMove(e: PointerEvent): void {
  if (!isResizingRightPane.value || activeResizePointerId !== e.pointerId) return
  schedulePreviewWidth(computePreviewWidthFromScreenX(e.screenX))
}

async function finishRightPaneResize(commit: boolean, finalWidth?: number): Promise<void> {
  if (!isResizingRightPane.value) return
  cancelPendingPreviewRaf()
  const targetWidth = clampRightPaneWidth(finalWidth ?? dragStartWidth)
  activeResizePointerId = null
  isResizingRightPane.value = false
  if (commit) {
    await store.setRightWidthAsync(targetWidth, { dragging: false })
  } else {
    await store.setRightWidthAsync(dragStartWidth, { dragging: false })
  }
}

function onSplitterPointerUp(e: PointerEvent): void {
  if (activeResizePointerId !== e.pointerId) return
  void finishRightPaneResize(true, computePreviewWidthFromScreenX(e.screenX))
}

function onSplitterPointerCancel(e: PointerEvent): void {
  if (activeResizePointerId !== e.pointerId) return
  void finishRightPaneResize(false)
}

function resetRightPaneWidth(): void {
  if (!isInlineHost.value) return
  void store.setRightWidthAsync(DEFAULT_RIGHT_WIDTH)
}

function openProfileMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarProfileMenu(anchorX)
}

function minimizeToolPanel(): void {
  window.gbfShell?.minimizeToolPanel?.()
}

function closeToolPanel(): void {
  void window.gbfShell?.closeToolPanel?.()
}

const displayProfileName = computed(() => {
  const raw = store.layout.profileName
  if (!raw || (store.layout.profileId === 'default' && raw === DEFAULT_PROFILE_NAME)) {
    return t('common.defaultAccount')
  }
  return raw
})

function onPanelKeyDown(event: KeyboardEvent): void {
  handleShellF5ReloadKeyDown(event, store)
}

onMounted(() => {
  disposeWindowFocusClass = installWindowFocusClass()
  window.addEventListener('keydown', onPanelKeyDown)
  void store.init({ role: 'panel' })
})

onBeforeUnmount(() => {
  disposeWindowFocusClass?.()
  disposeWindowFocusClass = null
  window.removeEventListener('keydown', onPanelKeyDown)
  cancelPendingPreviewRaf()
  if (isResizingRightPane.value) {
    activeResizePointerId = null
    isResizingRightPane.value = false
    void store.setRightWidthAsync(dragStartWidth, { dragging: false })
  }
  store.dispose()
})
</script>

<template>
  <div
    class="w-full h-full app-canvas text-label-primary flex flex-col overflow-hidden"
    :class="isInlineHost ? 'relative border-l border-hairline' : ''"
  >
    <div
      v-if="isInlineHost"
      role="separator"
      aria-orientation="vertical"
      :aria-label="t('tabs.splitterTip')"
      :title="t('tabs.splitterTip')"
      class="group absolute left-0 top-0 bottom-0 w-1.5 z-20 cursor-col-resize select-none touch-none"
      @pointerdown="onSplitterPointerDown"
      @pointermove="onSplitterPointerMove"
      @pointerup="onSplitterPointerUp"
      @pointercancel="onSplitterPointerCancel"
      @lostpointercapture="onSplitterPointerCancel"
      @dblclick="resetRightPaneWidth"
    >
      <div
        class="w-[2px] h-full transition-colors duration-150"
        :class="
          isResizingRightPane
            ? 'bg-sky-500/75'
            : 'bg-transparent group-hover:bg-sky-500/45'
        "
      />
    </div>

    <!-- 34px Draggable Panel Titlebar (height aligned 1:1 with main TopToolbar & TOOL_PANEL_TOP_BAR_HEIGHT) -->
    <div
      v-if="!isInlineHost"
      class="shrink-0 h-[34px] top-chrome-bar titlebar-drag flex items-center justify-between gap-1 select-none"
      :class="isMac ? 'pl-[76px] pr-3' : 'pl-2.5 pr-0'"
    >
      <div class="flex-1 min-w-0 h-full flex items-center justify-between gap-2 overflow-hidden">
        <button
          type="button"
          class="titlebar-no-drag liquid-pill h-6 px-2.5 rounded-full text-label-primary hover:opacity-90 flex items-center justify-center gap-1.5 text-[11.5px] transition-all active:scale-[0.98] cursor-pointer min-w-0 max-w-[140px] shrink"
          :title="t('toolbar.profileTitle', { name: displayProfileName })"
          @click="openProfileMenu"
        >
          <span
            class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
            :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
          />
          <span class="truncate font-medium">{{ displayProfileName }}</span>
          <ChevronDown class="w-3 h-3 text-label-tertiary shrink-0" />
        </button>

        <DownloadPill mode="panel" />
      </div>

      <div
        v-if="!isMac && store.downloads.length > 0"
        class="w-px h-3.5 shrink-0 bg-black/[0.10] dark:bg-white/[0.14]"
        aria-hidden="true"
      />

      <WindowCaptionButtons
        v-if="!isMac"
        :show-maximize="false"
        :minimize-title="t('toolbar.windowMinimize')"
        :close-title="t('toolbar.windowClose')"
        @minimize="minimizeToolPanel"
        @close="closeToolPanel"
      />
    </div>

    <ToolPanelWorkspace class="flex-1 min-h-0" :inline-host="isInlineHost" />
  </div>
</template>
