<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowLeft,
  Check,
  Columns2,
  Copy,
  Home,
  Menu,
  Pin,
  PinOff,
  Puzzle,
  RefreshCw,
  Settings,
  Swords,
  X,
} from 'lucide-vue-next'
import {
  DEFAULT_DOCK_STATE,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  type DockState,
  type LayoutState,
  type ProfileInfo,
  type WindowDockSide,
} from '@shared/types'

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
  gameZoomFactor: 1.0,
  alwaysOnTop: false,
  profileId: DEFAULT_PROFILE_ID,
  profileName: DEFAULT_PROFILE_NAME,
  profileColor: DEFAULT_PROFILE_COLOR,
  gameLoadError: null,
})

const profiles = ref<ProfileInfo[]>([])
const dockState = ref<DockState>({ ...DEFAULT_DOCK_STATE, placements: {} })
const profileMenuOpen = ref(false)
const copiedUrl = ref(false)
let copiedTimer: number | null = null

const bookmarks = [
  { label: '主页', url: 'https://game.granbluefantasy.jp/#mypage', icon: Home },
  { label: '多人战', url: 'https://game.granbluefantasy.jp/#quest/assist', icon: Swords },
]

const unsubs: Array<() => void> = []

const activeProfileDockSide = computed<WindowDockSide>(() => {
  const pid = layout.value.profileId
  return (
    dockState.value.placements[`profile:${pid}`]?.dockSide ??
    dockState.value.placements[`profileWindow:${pid}`]?.dockSide ??
    dockState.value.placements[pid]?.dockSide ??
    dockState.value.profileWindowMode ??
    'none'
  )
})

const dockSideLabel = computed(() => {
  if (activeProfileDockSide.value === 'left') return '吸左'
  if (activeProfileDockSide.value === 'right') return '吸右'
  return '自由'
})

onMounted(async () => {
  const [nextLayout, nextProfiles, nextDock] = await Promise.all([
    window.gbfShell.getLayoutState(),
    window.gbfShell.listProfiles(),
    window.gbfShell.getDockState(),
  ])
  layout.value = nextLayout
  profiles.value = nextProfiles
  dockState.value = nextDock

  unsubs.push(
    window.gbfShell.onGameStateChanged((next) => {
      layout.value = next
    }),
    window.gbfShell.onProfileListChanged((next) => {
      profiles.value = next
    }),
    window.gbfShell.onDockStateChanged((next) => {
      dockState.value = next
    }),
  )
})

onBeforeUnmount(() => {
  for (const u of unsubs) u()
  unsubs.length = 0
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

async function toggleMobageBar(): Promise<void> {
  layout.value = await window.gbfShell.toggleMobageBar()
}

async function toggleGbfSubmenu(): Promise<void> {
  layout.value = await window.gbfShell.toggleGbfSubmenu()
}

async function toggleRightCollapse(): Promise<void> {
  layout.value = await window.gbfShell.toggleRightCollapse()
}

async function toggleAlwaysOnTop(): Promise<void> {
  layout.value = await window.gbfShell.toggleAlwaysOnTop()
}

async function openCompanionWindow(): Promise<void> {
  await window.gbfShell.openCompanionUrl()
}

async function switchOrOpenProfile(profile: ProfileInfo): Promise<void> {
  if (profile.id === layout.value.profileId) return
  if (profile.isRunning) {
    await window.gbfShell.openProfile(profile.id)
  } else {
    await window.gbfShell.switchProfile(profile.id)
  }
  profileMenuOpen.value = false
}

async function openProfileNewWindow(profile: ProfileInfo): Promise<void> {
  await window.gbfShell.openProfile(profile.id)
  profileMenuOpen.value = false
}

async function cycleProfileDockSide(): Promise<void> {
  const order: WindowDockSide[] = ['none', 'left', 'right']
  const nextIdx = (order.indexOf(activeProfileDockSide.value) + 1) % order.length
  dockState.value = await window.gbfShell.setProfileWindowDockMode({
    profileId: layout.value.profileId,
    dockSide: order[nextIdx],
  })
}

async function openProfileManager(): Promise<void> {
  layout.value = await window.gbfShell.setActiveTab('experimental')
  profileMenuOpen.value = false
}
</script>

<template>
  <header
    class="h-[34px] w-full bg-[#111827]/95 border-b border-slate-700/80 shadow-md flex items-center justify-between px-1.5 min-[520px]:px-2 gap-1 overflow-hidden"
  >
    <!-- Left: Bookmarks, Copy URL & Compact Profile Color Pill -->
    <nav class="flex items-center gap-0.5 min-[520px]:gap-1 min-w-0 flex-1 overflow-hidden">
      <button
        v-for="item in bookmarks"
        :key="item.url"
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:text-slate-100 hover:bg-slate-800/90 transition-colors cursor-pointer shrink-0"
        :title="item.label"
        @click="navigate(item.url)"
      >
        <component :is="item.icon" class="w-3.5 h-3.5" />
      </button>

      <div class="hidden min-[520px]:block w-px h-3.5 bg-slate-700/80 mx-0.5 shrink-0" />

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer shrink-0"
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

      <div class="hidden min-[520px]:block w-px h-3.5 bg-slate-700/80 mx-0.5 shrink-0" />

      <!-- Profile Color Pill -->
      <button
        type="button"
        class="h-6 px-1.5 rounded-full border border-slate-700/80 bg-slate-800/75 hover:bg-slate-800 text-slate-200 flex items-center gap-1 text-[11px] transition-colors cursor-pointer shrink-0 max-w-[96px]"
        :title="`当前账号：${layout.profileName}（点击展开切换/多开/吸附/管理）`"
        @click="profileMenuOpen = !profileMenuOpen"
      >
        <span
          class="w-2 h-2 rounded-full shrink-0"
          :style="{ backgroundColor: layout.profileColor || '#38bdf8' }"
        />
        <span class="hidden min-[580px]:inline truncate font-medium">{{
          layout.profileName || '主账号'
        }}</span>
      </button>

      <!-- Inline 34px-safe Profile Quick Strip (no vertical overflow clipping) -->
      <div
        v-if="profileMenuOpen"
        class="flex items-center gap-1 bg-slate-900/95 border border-slate-700/80 rounded-md px-1 h-6 min-w-0 overflow-x-auto"
      >
        <template v-for="p in profiles" :key="p.id">
          <div
            v-if="p.id !== layout.profileId"
            class="flex items-center gap-0.5 shrink-0 rounded bg-slate-800/80 px-1 py-0.5 text-[10px]"
          >
            <button
              type="button"
              class="flex items-center gap-1 text-slate-200 hover:text-sky-300 cursor-pointer"
              :title="p.isRunning ? `聚焦 ${p.name}` : `切换为 ${p.name}`"
              @click="switchOrOpenProfile(p)"
            >
              <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: p.color }" />
              <span class="max-w-[52px] truncate">{{ p.name }}</span>
            </button>
            <button
              v-if="!p.isRunning"
              type="button"
              class="text-slate-400 hover:text-emerald-300 pl-0.5 cursor-pointer"
              :title="`在新窗口打开 ${p.name}`"
              @click="openProfileNewWindow(p)"
            >
              +
            </button>
          </div>
        </template>

        <button
          v-if="layout.profileId !== 'default'"
          type="button"
          class="px-1 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-sky-300 cursor-pointer shrink-0"
          title="切换贴靠主窗口方向（自由 / 吸左 / 吸右）"
          @click="cycleProfileDockSide"
        >
          {{ dockSideLabel }}
        </button>

        <button
          type="button"
          class="px-1 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 flex items-center gap-0.5 cursor-pointer shrink-0"
          title="在设置页管理多账号"
          @click="openProfileManager"
        >
          <Settings class="w-2.5 h-2.5" />
          <span>管理</span>
        </button>

        <button
          type="button"
          class="text-slate-400 hover:text-slate-100 px-0.5 cursor-pointer shrink-0"
          title="收起账号栏"
          @click="profileMenuOpen = false"
        >
          <X class="w-3 h-3" />
        </button>
      </div>
    </nav>

    <!-- Right: Quick Controls (yields space to inline profile strip below 740px) -->
    <div
      class="items-center gap-0.5 min-[520px]:gap-1 shrink-0"
      :class="profileMenuOpen ? 'hidden min-[740px]:flex' : 'flex'"
    >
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

      <div class="hidden min-[520px]:block w-px h-3.5 bg-slate-700/80 mx-0.5" />

      <!-- Companion Window Launch Button -->
      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:text-sky-300 hover:bg-slate-800/90 transition-colors cursor-pointer"
        title="打开同账号贴边伴随窗（无侧栏双开）"
        @click="openCompanionWindow"
      >
        <Columns2 class="w-3.5 h-3.5" />
      </button>

      <!-- Always-on-top Pin Toggle -->
      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          layout.alwaysOnTop
            ? 'text-sky-300 bg-sky-500/20 hover:bg-sky-500/30'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="layout.alwaysOnTop ? '取消窗口置顶' : '窗口始终置顶'"
        @click="toggleAlwaysOnTop"
      >
        <Pin v-if="layout.alwaysOnTop" class="w-3.5 h-3.5" />
        <PinOff v-else class="w-3.5 h-3.5" />
      </button>

      <div class="hidden min-[520px]:block w-px h-3.5 bg-slate-700/80 mx-0.5" />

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

      <div class="w-px h-3.5 bg-slate-700/80 ml-1.5 mr-1 shrink-0" />

      <button
        type="button"
        class="w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer"
        :class="
          !layout.rightCollapsed
            ? 'text-sky-300 bg-sky-500/15 hover:bg-sky-500/25'
            : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/90'
        "
        :title="layout.rightCollapsed ? '展开扩展面板' : '收起扩展面板'"
        @click="toggleRightCollapse"
      >
        <Puzzle class="w-3.5 h-3.5" />
      </button>
    </div>
  </header>
</template>
