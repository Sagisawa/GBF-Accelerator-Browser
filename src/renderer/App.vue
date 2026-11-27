<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ExternalLink, RefreshCw, Settings } from 'lucide-vue-next'
import { useShellStore } from './stores/shellStore'
import AcceleratorTab from './views/AcceleratorTab.vue'
import BookmarksTab from './views/BookmarksTab.vue'
import ExperimentalTab from './views/ExperimentalTab.vue'
import SettingsTab from './views/SettingsTab.vue'
import TarouHostPanel from './views/TarouHostPanel.vue'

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
        maxWidth: 'calc(100vw - 326px)',
      }"
    >
      <header class="shrink-0 h-10 border-b border-slate-800 flex items-center justify-between px-2 gap-1 bg-[#111827]">
        <div class="flex items-center gap-0.5 min-w-0 overflow-x-auto">
          <button
            type="button"
            class="px-1.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer flex items-center gap-1 shrink-0"
            :class="
              store.layout.activeTab === 'tarou'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="太郎助手"
            @click="store.setActiveTab('tarou')"
          >
            <span>太郎</span>
            <span
              v-if="store.tarouStatus.badgeText"
              class="px-1 py-0.2 rounded bg-sky-500/25 text-sky-200 font-mono text-[10px] leading-tight"
            >
              {{ store.tarouStatus.badgeText }}
            </span>
          </button>

          <button
            type="button"
            class="px-1.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer shrink-0"
            :class="
              store.layout.activeTab === 'accelerator'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="加速与插件"
            @click="store.setActiveTab('accelerator')"
          >
            加速
          </button>

          <button
            type="button"
            class="px-1.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer shrink-0"
            :class="
              store.layout.activeTab === 'bookmarks'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="悬浮书签与快捷键"
            @click="store.setActiveTab('bookmarks')"
          >
            书签
          </button>

          <button
            type="button"
            class="px-1.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer shrink-0"
            :class="
              store.layout.activeTab === 'settings'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="手势操作"
            @click="store.setActiveTab('settings')"
          >
            手势
          </button>

          <button
            type="button"
            class="px-1.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer shrink-0"
            :class="
              store.layout.activeTab === 'experimental'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="实验性功能"
            @click="store.setActiveTab('experimental')"
          >
            实验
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
          <button
            type="button"
            class="p-1 rounded transition-colors cursor-pointer"
            :class="
              store.layout.tarouManageOpen
                ? 'text-sky-300 bg-sky-500/20'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
            "
            :title="store.layout.tarouManageOpen ? '返回太郎面板' : '太郎插件设置与目录管理'"
            @click="store.toggleTarouManage()"
          >
            <Settings class="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <div class="flex-1 min-h-0 overflow-hidden">
        <template v-if="store.layout.activeTab === 'tarou'">
          <!-- When Tarou is loaded and not managing/dragging, tarouSidePanelView sits natively over this area -->
          <TarouHostPanel v-if="!store.tarouStatus.loaded || store.layout.tarouManageOpen" />
          <div
            v-else
            class="h-full flex items-center justify-center text-xs text-slate-500"
          >
            {{ store.isDraggingSplitter ? '正在调整侧边栏宽度...' : '正在显示 Tarou SidePanel...' }}
          </div>
        </template>
        <AcceleratorTab v-else-if="store.layout.activeTab === 'accelerator'" />
        <BookmarksTab v-else-if="store.layout.activeTab === 'bookmarks'" />
        <ExperimentalTab v-else-if="store.layout.activeTab === 'experimental'" />
        <SettingsTab v-else />
      </div>
    </aside>
  </div>
</template>
