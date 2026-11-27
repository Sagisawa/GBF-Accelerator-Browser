<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowLeft,
  Bug,
  Check,
  Copy,
  Home,
  Menu,
  Puzzle,
  RefreshCw,
  Swords,
  Volume2,
  VolumeX,
} from 'lucide-vue-next'
import type { LayoutState } from '@shared/types'

const layout = ref<LayoutState>({
  rightWidth: 400,
  activeTab: 'tarou',
  rightCollapsed: false,
  mobageBarVisible: false,
  gbfSubmenuVisible: false,
  isMuted: false,
  isDevToolsOpen: false,
  currentUrl: 'https://game.granbluefantasy.jp/',
  tarouManageOpen: false,
  skipRaidAnimCss: false,
})

const copiedUrl = ref(false)
let copiedTimer: number | null = null

const bookmarks = [
  { label: '主页', url: 'https://game.granbluefantasy.jp/#mypage', icon: Home },
  { label: '多人战', url: 'https://game.granbluefantasy.jp/#quest/assist', icon: Swords },
]

let unsub: (() => void) | null = null

onMounted(async () => {
  layout.value = await window.gbfShell.getLayoutState()
  unsub = window.gbfShell.onGameStateChanged((next) => {
    layout.value = next
  })
})

onBeforeUnmount(() => {
  unsub?.()
  unsub = null
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
})

function navigate(url: string): void {
  window.gbfShell.navigate(url)
}

function goBack(): void {
  window.gbfShell.goBack()
}

function reload(): void {
  window.gbfShell.reload()
}

async function copyCurrentUrl(): Promise<void> {
  await window.gbfShell.copyCurrentUrl()
  copiedUrl.value = true
  if (copiedTimer !== null) clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copiedUrl.value = false
    copiedTimer = null
  }, 1500)
}

async function toggleMute(): Promise<void> {
  layout.value = await window.gbfShell.toggleMute()
}

async function toggleMobageBar(): Promise<void> {
  layout.value = await window.gbfShell.toggleMobageBar()
}

async function toggleGbfSubmenu(): Promise<void> {
  layout.value = await window.gbfShell.toggleGbfSubmenu()
}

async function toggleRightCollapse(): Promise<void> {
  layout.value = await window.gbfShell.toggleRightCollapse()
}

async function toggleDevTools(): Promise<void> {
  layout.value = await window.gbfShell.toggleDevTools()
}
</script>

<template>
  <header
    class="h-[34px] w-full bg-[#111827]/95 border-b border-slate-700/80 shadow-md flex items-center justify-between px-2 gap-1 overflow-hidden"
  >
    <!-- Bookmarks & Copy URL (icon-only) -->
    <nav class="flex items-center gap-1 shrink-0">
      <button
        v-for="item in bookmarks"
        :key="item.url"
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:text-slate-100 hover:bg-slate-800/90 transition-colors cursor-pointer"
        :title="item.label"
        @click="navigate(item.url)"
      >
        <component :is="item.icon" class="w-3.5 h-3.5" />
      </button>

      <div class="w-px h-3.5 bg-slate-700/80 mx-0.5" />

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          copiedUrl
            ? 'text-emerald-300 bg-emerald-500/20'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="copiedUrl ? '已复制当前 URL' : `复制当前 URL 地址: ${layout.currentUrl}`"
        @click="copyCurrentUrl"
      >
        <Check v-if="copiedUrl" class="w-3.5 h-3.5" />
        <Copy v-else class="w-3.5 h-3.5" />
      </button>
    </nav>

    <!-- Quick Controls (icon-only) -->
    <div class="flex items-center gap-1 shrink-0">
      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:text-slate-100 hover:bg-slate-800/90 transition-colors cursor-pointer"
        title="后退"
        @click="goBack"
      >
        <ArrowLeft class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:text-slate-100 hover:bg-slate-800/90 transition-colors cursor-pointer"
        title="刷新游戏页"
        @click="reload"
      >
        <RefreshCw class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          layout.isMuted
            ? 'text-amber-400 bg-amber-500/15 hover:bg-amber-500/25'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="layout.isMuted ? '取消静音' : '静音'"
        @click="toggleMute"
      >
        <VolumeX v-if="layout.isMuted" class="w-3.5 h-3.5" />
        <Volume2 v-else class="w-3.5 h-3.5" />
      </button>

      <div class="w-px h-3.5 bg-slate-700/80 mx-0.5" />

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          layout.mobageBarVisible
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="
          layout.mobageBarVisible
            ? '隐藏 Mobage 左侧栏'
            : '展开 Mobage 左侧栏（默认已视口裁切隐藏）'
        "
        @click="toggleMobageBar"
      >
        <span
          class="inline-flex items-center justify-center w-4 h-4 rounded-[3px] border border-current border-l-[3px] text-[9px] font-bold leading-none"
        >
          M
        </span>
      </button>

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          layout.gbfSubmenuVisible
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="
          layout.gbfSubmenuVisible
            ? '隐藏游戏右侧菜单栏'
            : '展开游戏右侧菜单栏（聊天/设置/四格）'
        "
        @click="toggleGbfSubmenu"
      >
        <Menu class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          !layout.rightCollapsed
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="layout.rightCollapsed ? '展开右侧栏（太郎/加速/手势操作）' : '收起右侧栏'"
        @click="toggleRightCollapse"
      >
        <Puzzle class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          layout.isDevToolsOpen
            ? 'text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        title="切换游戏 DevTools"
        @click="toggleDevTools"
      >
        <Bug class="w-3.5 h-3.5" />
      </button>
    </div>
  </header>
</template>
