<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ExternalLink, FolderOpen, Puzzle, RefreshCw } from 'lucide-vue-next'
import { useShellStore } from './stores/shellStore'
import AcceleratorTab from './views/AcceleratorTab.vue'
import LeftSidebar from './views/LeftSidebar.vue'
import SettingsTab from './views/SettingsTab.vue'

const store = useShellStore()
const dragWidth = ref(store.layout.rightWidth)

function onSplitterPointerDown(event: PointerEvent): void {
  event.preventDefault()
  store.isDraggingSplitter = true
  dragWidth.value = store.layout.rightWidth
  window.gbfShell.setDragging(true)

  const handleMove = (moveEvent: PointerEvent) => {
    const next = Math.round(Math.min(760, Math.max(280, window.innerWidth - moveEvent.clientX)))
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
    <main class="relative flex-1 h-full flex items-center justify-center bg-[#080c13] min-w-[320px]">
      <div
        v-if="store.isDraggingSplitter"
        class="text-xs text-slate-400 border border-slate-700/80 bg-slate-900/90 rounded-lg px-4 py-2"
      >
        正在调整侧边栏宽度 ({{ dragWidth }}px)...
      </div>
      <div
        v-if="store.tarouToast"
        class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-md bg-slate-900/95 border border-sky-500/40 text-xs text-slate-100 shadow-lg whitespace-nowrap"
      >
        <span class="text-sky-300 font-medium">{{ store.tarouToast.title }}：</span>
        <span>{{ store.tarouToast.message }}</span>
      </div>
    </main>

    <!-- Draggable Splitter (6px) -->
    <div
      v-if="!store.layout.rightCollapsed"
      class="w-[6px] shrink-0 h-full cursor-col-resize bg-slate-800/70 hover:bg-sky-500/60 transition-colors"
      title="拖拽调整右侧面板宽度"
      @pointerdown="onSplitterPointerDown"
    />

    <!-- Right Tarou & Accelerator Pane -->
    <aside
      v-if="!store.layout.rightCollapsed"
      class="shrink-0 h-full bg-[#0f1623] border-l border-slate-800 flex flex-col overflow-hidden"
      :style="{
        width: `${store.isDraggingSplitter ? dragWidth : store.layout.rightWidth}px`,
        maxWidth: 'calc(100vw - 382px)',
      }"
    >
      <header class="shrink-0 h-10 border-b border-slate-800 flex items-center justify-between px-2 gap-1 bg-[#111827]">
        <div class="flex items-center gap-1 min-w-0">
          <button
            type="button"
            class="px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 shrink-0"
            :class="
              store.layout.activeTab === 'tarou'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="store.setActiveTab('tarou')"
          >
            <span>太郎助手</span>
            <span
              v-if="store.tarouStatus.badgeText"
              class="px-1 py-0.2 rounded bg-sky-500/25 text-sky-200 font-mono text-[10px] leading-tight"
            >
              {{ store.tarouStatus.badgeText }}
            </span>
          </button>

          <button
            type="button"
            class="px-2 py-1 rounded text-xs font-medium transition-colors cursor-pointer shrink-0"
            :class="
              store.layout.activeTab === 'accelerator'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="store.setActiveTab('accelerator')"
          >
            加速与插件
          </button>

          <button
            type="button"
            class="px-2 py-1 rounded text-xs font-medium transition-colors cursor-pointer shrink-0"
            :class="
              store.layout.activeTab === 'settings'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="store.setActiveTab('settings')"
          >
            设置
          </button>

          <span
            v-if="store.tarouToast"
            class="ml-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[11px] text-emerald-200 truncate"
            :title="`${store.tarouToast.title}: ${store.tarouToast.message}`"
          >
            {{ store.tarouToast.message }}
          </span>
        </div>

        <div
          v-if="store.layout.activeTab === 'tarou' && store.tarouStatus.loaded"
          class="flex items-center gap-1"
        >
          <button
            type="button"
            class="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            title="打开太郎独立战斗窗"
            @click="store.openTarouView('WindowPanel')"
          >
            <ExternalLink class="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            class="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            title="重载太郎插件"
            @click="store.reloadTarou()"
          >
            <RefreshCw class="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <div class="flex-1 min-h-0 overflow-hidden">
        <template v-if="store.layout.activeTab === 'tarou'">
          <!-- When Tarou is loaded and not dragging, tarouSidePanelView sits natively over this area -->
          <div
            v-if="store.tarouStatus.loaded"
            class="h-full flex items-center justify-center text-xs text-slate-500"
          >
            {{ store.isDraggingSplitter ? '正在调整侧边栏宽度...' : '正在显示 Tarou SidePanel...' }}
          </div>
          <div
            v-else
            class="h-full flex flex-col items-center justify-center p-6 text-center gap-3 text-slate-400 text-xs"
          >
            <Puzzle class="w-8 h-8 text-slate-600" />
            <div class="text-sm font-semibold text-slate-200">
              {{ store.tarouStatus.enabled ? '未加载 Tarou 插件' : 'Tarou 插件已禁用' }}
            </div>
            <p v-if="store.tarouStatus.error" class="text-rose-300 leading-relaxed max-w-[260px]">
              {{ store.tarouStatus.error }}
            </p>
            <p v-else class="leading-relaxed max-w-[260px]">
              选择已解包的 Tarou Chrome 扩展目录（包含 manifest.json）或在上方重新启用。
            </p>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
                @click="store.selectTarouDir()"
              >
                <FolderOpen class="w-3.5 h-3.5" />
                <span>选择太郎目录</span>
              </button>
              <button
                v-if="!store.tarouStatus.enabled"
                type="button"
                class="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                @click="store.setTarouEnabled(true)"
              >
                启用插件
              </button>
            </div>
          </div>
        </template>
        <AcceleratorTab v-else-if="store.layout.activeTab === 'accelerator'" />
        <SettingsTab v-else />
      </div>
    </aside>
  </div>
</template>
