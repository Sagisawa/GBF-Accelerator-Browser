<script setup lang="ts">
import {
  ArrowLeft,
  Backpack,
  Bug,
  Home,
  ListCollapse,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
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

      <div
        v-if="store.tarouToast"
        class="w-full px-1 py-1 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[9px] leading-tight text-center break-words"
        :title="`${store.tarouToast.title}: ${store.tarouToast.message}`"
      >
        {{ store.tarouToast.message }}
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
        class="w-full py-1.5 rounded-md flex flex-col items-center gap-0.5 transition-colors cursor-pointer"
        :class="
          store.layout.mobageBarVisible
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        :title="
          store.layout.mobageBarVisible
            ? '隐藏 Mobage 左侧栏'
            : '展开 Mobage 左侧栏（默认已视口裁切隐藏）'
        "
        @click="store.toggleMobageBar()"
      >
        <PanelLeftClose v-if="store.layout.mobageBarVisible" class="w-4 h-4" />
        <PanelLeftOpen v-else class="w-4 h-4" />
        <span class="text-[9px] leading-none">M栏</span>
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex flex-col items-center gap-0.5 transition-colors cursor-pointer"
        :class="
          store.layout.gbfSubmenuVisible
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        :title="
          store.layout.gbfSubmenuVisible
            ? '隐藏游戏右侧菜单栏'
            : '展开游戏右侧菜单栏（聊天/设置/四格）'
        "
        @click="store.toggleGbfSubmenu()"
      >
        <ListCollapse class="w-4 h-4" />
        <span class="text-[9px] leading-none">子栏</span>
      </button>

      <button
        type="button"
        class="w-full py-1.5 rounded-md flex flex-col items-center gap-0.5 transition-colors cursor-pointer"
        :class="
          !store.layout.rightCollapsed
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
        "
        :title="store.layout.rightCollapsed ? '展开太郎/加速侧栏' : '收起太郎/加速侧栏'"
        @click="store.toggleRightCollapse()"
      >
        <PanelRightOpen v-if="store.layout.rightCollapsed" class="w-4 h-4" />
        <PanelRightClose v-else class="w-4 h-4" />
        <span class="text-[9px] leading-none">太郎</span>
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
