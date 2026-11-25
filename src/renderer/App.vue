<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useShellStore } from './stores/shellStore'
import AcceleratorTab from './views/AcceleratorTab.vue'
import LeftSidebar from './views/LeftSidebar.vue'
import RecorderTab from './views/RecorderTab.vue'

const store = useShellStore()
const dragWidth = ref(store.layout.rightWidth)

function onSplitterPointerDown(event: PointerEvent): void {
  event.preventDefault()
  store.isDraggingSplitter = true
  dragWidth.value = store.layout.rightWidth
  window.gbfShell.setDragging(true)

  const handleMove = (moveEvent: PointerEvent) => {
    const next = Math.round(Math.min(680, Math.max(280, window.innerWidth - moveEvent.clientX)))
    dragWidth.value = next
  }

  const finishDrag = () => {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', finishDrag)
    window.removeEventListener('pointercancel', finishDrag)
    window.removeEventListener('blur', finishDrag)
    store.isDraggingSplitter = false
    void store.setRightWidthAsync(dragWidth.value)
    window.gbfShell.setDragging(false)
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', finishDrag)
  window.addEventListener('pointercancel', finishDrag)
  window.addEventListener('blur', finishDrag)
}

onMounted(() => {
  void store.init()
})

onBeforeUnmount(() => {
  store.dispose()
})
</script>

<template>
  <div class="w-full h-full flex bg-[#0b0f17] text-slate-100 overflow-hidden">
    <!-- Left Bookmark & Quick Control Bar (56px) -->
    <LeftSidebar />

    <!-- Center Slot: Occupied by native WebContentsView; shown only while dragging splitter -->
    <main class="flex-1 h-full flex items-center justify-center bg-[#080c13] min-w-[320px]">
      <div
        v-if="store.isDraggingSplitter"
        class="text-xs text-slate-400 border border-slate-700/80 bg-slate-900/90 rounded-lg px-4 py-2"
      >
        正在调整侧边栏宽度 ({{ dragWidth }}px)...
      </div>
    </main>

    <!-- Draggable Splitter (6px) -->
    <div
      class="w-[6px] shrink-0 h-full cursor-col-resize bg-slate-800/70 hover:bg-sky-500/60 transition-colors"
      title="拖拽调整右侧面板宽度"
      @pointerdown="onSplitterPointerDown"
    />

    <!-- Right Helper & Accelerator Pane -->
    <aside
      class="shrink-0 h-full bg-[#0f1623] border-l border-slate-800 flex flex-col overflow-hidden"
      :style="{ width: `${store.isDraggingSplitter ? dragWidth : store.layout.rightWidth}px` }"
    >
      <header class="shrink-0 h-10 border-b border-slate-800 flex items-center px-2 gap-1 bg-[#111827]">
        <button
          type="button"
          class="px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer"
          :class="
            store.activeTab === 'accelerator'
              ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
              : 'text-slate-400 hover:text-slate-200'
          "
          @click="store.activeTab = 'accelerator'"
        >
          加速控制
        </button>

        <button
          type="button"
          class="px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5"
          :class="
            store.activeTab === 'recorder'
              ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
              : 'text-slate-400 hover:text-slate-200'
          "
          @click="store.activeTab = 'recorder'"
        >
          <span>报文录制</span>
          <span
            v-if="store.recorder.recording"
            class="w-2 h-2 rounded-full bg-rose-500 animate-pulse"
          />
        </button>

        <button
          type="button"
          class="px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer"
          :class="
            store.activeTab === 'battle'
              ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
              : 'text-slate-400 hover:text-slate-200'
          "
          @click="store.activeTab = 'battle'"
        >
          战况面板
        </button>
      </header>

      <div class="flex-1 min-h-0 overflow-hidden">
        <AcceleratorTab v-if="store.activeTab === 'accelerator'" />
        <RecorderTab v-else-if="store.activeTab === 'recorder'" />
        <div v-else class="h-full flex flex-col items-center justify-center p-6 text-center gap-2 text-slate-400 text-xs">
          <div class="text-sm font-semibold text-slate-200">战况分析 & 排轴 & 掉落统计（Phase 2）</div>
          <p class="leading-relaxed text-slate-400">
            当前为 Phase 0 底座阶段。请先切换至「报文录制」采集脱敏后的真实 GBF 报文样本，并在 Phase 1 规格定稿后于净室接入。
          </p>
        </div>
      </div>
    </aside>
  </div>
</template>
