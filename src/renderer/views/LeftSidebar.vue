<script setup lang="ts">
import {
  ArrowLeft,
  Backpack,
  Bug,
  Home,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Smartphone,
  Swords,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

const bookmarks = [
  { label: '主页', url: 'https://game.granbluefantasy.jp/#mypage', icon: Home },
  { label: '多人战', url: 'https://game.granbluefantasy.jp/#quest/assist', icon: Swords },
  { label: '编队', url: 'https://game.granbluefantasy.jp/#party/index/0/npc/0', icon: Users },
  { label: '共斗', url: 'https://game.granbluefantasy.jp/#coopraid', icon: Swords },
  { label: '背包', url: 'https://game.granbluefantasy.jp/#list', icon: Backpack },
]

function navigate(url: string): void {
  window.gbfShell.navigate(url)
}

function goBack(): void {
  window.gbfShell.goBack()
}

function reload(): void {
  window.gbfShell.reload()
}

function toggleAspect(): void {
  const next = store.layout.aspectMode === 'fill' ? 'mobile' : 'fill'
  void store.setAspectMode(next)
}
</script>

<template>
  <aside
    class="w-[56px] shrink-0 h-full bg-[#111827] border-r border-slate-800 flex flex-col items-center py-2.5 justify-between"
  >
    <div class="flex flex-col items-center gap-1.5 w-full px-1.5">
      <div
        class="w-9 h-9 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center text-xs font-bold mb-1"
        title="GBF Dedicated Browser"
      >
        GBF
      </div>

      <button
        v-for="item in bookmarks"
        :key="item.url"
        type="button"
        class="w-full py-2 rounded-md flex flex-col items-center gap-0.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer"
        :title="item.label"
        @click="navigate(item.url)"
      >
        <component :is="item.icon" class="w-4 h-4" />
        <span class="text-[10px] leading-none">{{ item.label }}</span>
      </button>
    </div>

    <div class="flex flex-col items-center gap-1.5 w-full px-1.5 border-t border-slate-800/80 pt-2">
      <button
        type="button"
        class="w-full py-1.5 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer"
        title="后退"
        @click="goBack"
      >
        <ArrowLeft class="w-4 h-4" />
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer"
        title="刷新游戏页"
        @click="reload"
      >
        <RefreshCw class="w-4 h-4" />
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex items-center justify-center transition-colors cursor-pointer"
        :class="
          store.layout.isMuted
            ? 'text-amber-400 bg-amber-500/10 hover:bg-amber-500/20'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        :title="store.layout.isMuted ? '取消静音' : '静音'"
        @click="store.toggleMute()"
      >
        <VolumeX v-if="store.layout.isMuted" class="w-4 h-4" />
        <Volume2 v-else class="w-4 h-4" />
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex items-center justify-center transition-colors cursor-pointer"
        :class="
          store.layout.aspectMode === 'mobile'
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        :title="store.layout.aspectMode === 'mobile' ? '当前：竖屏比例（点击切换铺满）' : '当前：铺满视口（点击切换竖屏）'"
        @click="toggleAspect"
      >
        <Smartphone v-if="store.layout.aspectMode === 'mobile'" class="w-4 h-4" />
        <Monitor v-else class="w-4 h-4" />
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex items-center justify-center transition-colors cursor-pointer"
        :class="
          !store.layout.rightCollapsed
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        :title="store.layout.rightCollapsed ? '展开右侧栏' : '收起右侧栏'"
        @click="store.toggleRightCollapse()"
      >
        <PanelRightOpen v-if="store.layout.rightCollapsed" class="w-4 h-4" />
        <PanelRightClose v-else class="w-4 h-4" />
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex items-center justify-center transition-colors cursor-pointer"
        :class="
          store.layout.isDevToolsOpen
            ? 'text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        title="切换游戏 DevTools"
        @click="store.toggleDevTools()"
      >
        <Bug class="w-4 h-4" />
      </button>
    </div>
  </aside>
</template>
