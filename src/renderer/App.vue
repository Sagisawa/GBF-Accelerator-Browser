<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { AlertCircle, ExternalLink, Home, RefreshCw, Settings, Zap } from 'lucide-vue-next'
import { useShellStore } from './stores/shellStore'
import OnboardingOverlay from './components/OnboardingOverlay.vue'
import AcceleratorTab from './views/AcceleratorTab.vue'
import AccountsTab from './views/AccountsTab.vue'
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
    <!-- Center Slot: Occupied by native WebContentsView; shown while dragging splitter or load failure -->
    <main class="relative flex-1 h-full flex items-center justify-center bg-[#080c13] min-w-[320px] p-4">
      <div
        v-if="store.isDraggingSplitter"
        class="text-xs text-slate-400 border border-slate-700/80 bg-slate-900/90 rounded-lg px-4 py-2"
      >
        正在调整侧边栏宽度 ({{ dragWidth }}px)...
      </div>

      <!-- Non-invasive gameLoadError recovery banner -->
      <div
        v-else-if="store.layout.gameLoadError"
        class="w-full max-w-[440px] rounded-xl bg-[#0f1623] border border-rose-500/40 shadow-xl p-4 flex flex-col gap-3 text-xs"
      >
        <div class="flex items-start gap-2.5">
          <AlertCircle class="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div class="min-w-0 flex-1">
            <div class="font-semibold text-slate-100">游戏页面加载失败</div>
            <div class="text-[11px] text-rose-300 mt-0.5 break-all">
              {{ store.layout.gameLoadError.errorDescription }} (代码 {{ store.layout.gameLoadError.errorCode }})
            </div>
            <div
              v-if="store.layout.gameLoadError.validatedUrl"
              class="font-mono text-[10px] text-slate-400 mt-1 truncate"
              :title="store.layout.gameLoadError.validatedUrl"
            >
              {{ store.layout.gameLoadError.validatedUrl }}
            </div>
          </div>
        </div>

        <div class="rounded bg-slate-950/80 border border-slate-800 px-2.5 py-2 text-[11px] text-slate-300 flex items-center justify-between gap-2">
          <span>
            加速引擎：{{
              store.engineInfo.mode === 'unavailable'
                ? '未连接'
                : `${store.engineInfo.mode} (:${store.engineInfo.proxyPort})`
            }}
          </span>
          <span v-if="store.goConfig" class="font-mono text-[10px] text-slate-400 truncate max-w-[180px]">
            {{ store.goConfig.direct_mode ? '直连模式' : store.goConfig.upstream_proxy || 'auto' }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
            @click="store.reloadGame()"
          >
            <RefreshCw class="w-3.5 h-3.5" />
            <span>重试加载</span>
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            @click="store.navigateGame('https://game.granbluefantasy.jp/')"
          >
            <Home class="w-3.5 h-3.5" />
            <span>返回游戏首页</span>
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 flex items-center gap-1.5 cursor-pointer"
            @click="store.setActiveTab('accelerator')"
          >
            <Zap class="w-3.5 h-3.5" />
            <span>检查代理设置</span>
          </button>
        </div>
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
              store.layout.activeTab === 'accounts'
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="多账号管理"
            @click="store.setActiveTab('accounts')"
          >
            账号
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
                ? 'bg-sky-600/20 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200'
            "
            title="账号、窗口、老板键与实验性设置"
            @click="store.setActiveTab('experimental')"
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
        <AccountsTab v-else-if="store.layout.activeTab === 'accounts'" />
        <ExperimentalTab v-else-if="store.layout.activeTab === 'experimental'" />
        <SettingsTab v-else />
      </div>
    </aside>

    <!-- Single-screen Onboarding Card (unmounted once completed) -->
    <OnboardingOverlay v-if="store.appSettingsLoaded && !store.appSettings.onboardingCompleted" />
  </div>
</template>
