<script setup lang="ts">
import {
  ArrowLeft,
  ChevronDown,
  Columns2,
  Ellipsis,
  Home,
  Pin,
  Puzzle,
  RefreshCw,
} from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

function goBack(): void {
  window.gbfShell.goBack()
}

function reload(): void {
  window.gbfShell.reload()
}

function goHome(): void {
  window.gbfShell.navigate('https://game.granbluefantasy.jp/#mypage')
}

function openCompanionWindow(): void {
  void store.openCompanionUrl()
}

function toggleAlwaysOnTop(): void {
  void store.toggleAlwaysOnTop()
}

function toggleRightCollapse(): void {
  void store.toggleRightCollapse()
}

function openProfileMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarProfileMenu(anchorX)
}

function openMoreMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarMoreMenu(anchorX)
}
</script>

<template>
  <!-- Integrated 34px Titlebar (aligned with TITLE_BAR_HEIGHT & Windows titleBarOverlay) -->
  <header
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between pl-1 min-[420px]:pl-1.5 pr-[138px] min-[420px]:pr-[140px] gap-1 overflow-hidden select-none"
  >
    <div
      v-if="store.tarouToast"
      class="pointer-events-none absolute inset-y-1 left-1.5 right-[140px] z-30 flex items-center justify-center"
    >
      <div
        class="liquid-pill px-2.5 py-0.5 rounded-full text-[11px] text-label-primary max-w-full truncate"
      >
        <span class="text-sys-blue font-semibold">{{ store.tarouToast.title }}：</span>
        <span>{{ store.tarouToast.message }}</span>
      </div>
    </div>
    <!-- Left: Core Navigation & Companion Window (Dual-Box) -->
    <nav class="flex items-center gap-0.5 shrink-0">
      <button
        type="button"
        class="titlebar-no-drag w-5 h-5 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        title="后退"
        @click="goBack"
      >
        <ArrowLeft class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag w-5 h-5 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        title="刷新游戏页"
        @click="reload"
      >
        <RefreshCw class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag w-5 h-5 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        title="返回游戏主页 (#mypage)"
        @click="goHome"
      >
        <Home class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag w-5 h-5 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        title="打开同账号伴随窗（双开）"
        @click="openCompanionWindow"
      >
        <Columns2 class="w-3.5 h-3.5" />
      </button>
    </nav>

    <!-- Center: Clean Draggable Spacer -->
    <div class="flex-1 min-w-0 h-full" />

    <!-- Right: Profile Pill, Dynamic Pin, More Tools Menu & Panel Toggle -->
    <div class="flex items-center gap-0.5 min-[420px]:gap-1 shrink-0">
      <button
        type="button"
        class="titlebar-no-drag liquid-pill h-6 px-2 rounded-full text-label-primary hover:opacity-90 hidden min-[420px]:flex items-center justify-center gap-1 text-[11px] transition-all active:scale-[0.98] cursor-pointer min-w-0 max-w-[104px]"
        :title="`当前账号：${store.layout.profileName || '主账号'}（点击切换或管理多账号）`"
        @click="openProfileMenu"
      >
        <span
          class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
          :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
        />
        <span class="truncate font-medium">{{
          store.layout.profileName || '主账号'
        }}</span>
        <ChevronDown class="w-3 h-3 text-label-tertiary shrink-0" />
      </button>

      <!-- Shown on wide windows when Always-on-top is active so user never forgets -->
      <button
        v-if="store.layout.alwaysOnTop"
        type="button"
        class="titlebar-no-drag hidden min-[420px]:flex w-7 h-7 rounded-lg items-center justify-center bg-sys-blueBg text-sys-blue border border-sky-500/20 active:scale-95 transition-all cursor-pointer shrink-0"
        title="当前已置顶（点击取消置顶）"
        @click="toggleAlwaysOnTop"
      >
        <Pin class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag relative w-5 h-5 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer shrink-0"
        title="更多工具（切换账号 / 复制当前网址 / 置顶 / 游戏侧栏显示）"
        @click="openMoreMenu"
      >
        <Ellipsis class="w-3.5 h-3.5" />
        <span
          v-if="store.layout.mobageBarVisible || store.layout.gbfSubmenuVisible || store.layout.alwaysOnTop"
          class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
          :class="
            store.layout.mobageBarVisible || store.layout.gbfSubmenuVisible
              ? ''
              : 'min-[420px]:hidden'
          "
        />
      </button>

      <button
        type="button"
        class="titlebar-no-drag h-5 w-5 min-[420px]:h-7 min-[420px]:w-auto min-[420px]:px-2 rounded-lg border flex items-center justify-center gap-1 active:scale-95 transition-[color,background-color,border-color,transform] duration-150 cursor-pointer shrink-0"
        :class="
          !store.layout.rightCollapsed
            ? 'bg-sys-blueBg text-sys-blue border-sky-500/20'
            : 'border-transparent text-label-secondary hover:text-label-primary hover:bg-slate-500/10'
        "
        :title="store.layout.rightCollapsed ? '展开右侧功能面板' : '收起右侧功能面板'"
        @click="toggleRightCollapse"
      >
        <Puzzle class="w-3.5 h-3.5 shrink-0" />
        <span class="hidden min-[460px]:inline text-[11px] font-medium whitespace-nowrap">面板</span>
      </button>
    </div>
  </header>
</template>
