<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronDown,
  Columns2,
  Download,
  Ellipsis,
  FileCode2,
  Home,
  Loader2,
  Pin,
  Puzzle,
  RefreshCw,
  VolumeX,
} from 'lucide-vue-next'
import { formatDownloadBytes } from '@shared/downloads'
import { DEFAULT_PROFILE_NAME, getGameEntryUrl, isMobileGameEntry } from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import ExtensionIcon from '../components/ui/ExtensionIcon.vue'
import TarouDogIcon from '../components/ui/TarouDogIcon.vue'

const store = useShellStore()
const { t } = useI18n()

const isMac = computed(() => store.appMeta.platform === 'darwin')
const isMacWindowed = computed(() => isMac.value && !store.layout.isFullScreen)
const hasDesktopPageBarActive = computed(
  () =>
    !isMobileGameEntry(store.layout.gameEntry) &&
    (store.layout.mobageBarVisible || store.layout.gbfSubmenuVisible),
)

const displayProfileName = computed(() => {
  const raw = store.layout.profileName
  if (!raw || (store.layout.profileId === 'default' && raw === DEFAULT_PROFILE_NAME)) {
    return t('common.defaultAccount')
  }
  return raw
})

function goBack(): void {
  window.gbfShell.goBack()
}

function reload(): void {
  window.gbfShell.reload()
}

function goHome(): void {
  window.gbfShell.navigate(getGameEntryUrl(store.layout.gameEntry, '#mypage'))
}

function openCompanionWindow(): void {
  void store.openCompanionUrl()
}

function toggleAlwaysOnTop(): void {
  void store.toggleAlwaysOnTop()
}

function toggleMute(): void {
  void store.toggleMute()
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

const enabledUserscriptCount = computed(
  () => store.userscriptStatus.scripts.filter((script) => script.enabled).length,
)

const userscriptsToolbarTip = computed(() =>
  enabledUserscriptCount.value > 0
    ? t('toolbar.userscriptsMenuActiveTip', { count: enabledUserscriptCount.value })
    : t('toolbar.userscriptsMenuTip'),
)

function openUserscriptsMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarUserscriptsMenu(anchorX)
}

const loadedCustomExtensionCount = computed(
  () => store.customExtensionsStatus.extensions.filter((ext) => ext.loaded).length,
)

const customExtensionsToolbarTip = computed(() =>
  loadedCustomExtensionCount.value > 0
    ? t('toolbar.customExtensionsMenuActiveTip', { count: loadedCustomExtensionCount.value })
    : t('toolbar.customExtensionsMenuTip'),
)

function openCustomExtensionsMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarCustomExtensionsMenu(anchorX)
}

// 左侧图标簇的三个可选按钮（太郎 / 用户脚本 / 自定义扩展）的显示条件，与下方 v-if 一一对应。
const tarouToolbarButtonVisible = computed(
  () => store.tarouStatus.loaded && store.appSettings.tarouToolbarButtonEnabled,
)
const userscriptsToolbarButtonVisible = computed(
  () => store.userscriptStatus.masterEnabled && store.appSettings.userscriptsToolbarButtonEnabled,
)
const customExtensionsToolbarButtonVisible = computed(
  () =>
    store.customExtensionsStatus.masterEnabled &&
    store.appSettings.customExtensionsToolbarButtonEnabled,
)

/**
 * 三个可选按钮同时出现时，左簇从 6 格涨到 7 格，会挤掉右侧按钮的空间。
 * 窗口可被程序化收缩到 336px 甚至 320px（远低于手动缩放的 420px 下限），
 * 因此按可用宽度分档压缩，保证左簇与右侧按钮之间始终留出空隙：
 *   ≥420px  28px→24px，间隙 2px→1px（7 格 174px，与只开两项的 178px 持平）
 *   380-419 24px→22px，间隙归零
 *   360-379 24px→20px，间隙归零
 *   <360px  24px→18px，间隙归零
 * 未全开时尺寸与间隙完全不变。
 */
const navDense = computed(
  () =>
    [
      tarouToolbarButtonVisible.value,
      userscriptsToolbarButtonVisible.value,
      customExtensionsToolbarButtonVisible.value,
    ].filter(Boolean).length >= 3,
)

const navBtnSizeClass = computed(() =>
  navDense.value
    ? 'w-[18px] h-[18px] min-[360px]:w-5 min-[360px]:h-5 min-[380px]:w-[22px] min-[380px]:h-[22px] min-[420px]:w-6 min-[420px]:h-6'
    : 'w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7',
)

// 图标随按钮同步收一档，避免 18px 按钮里 14px 图形几乎顶满、悬停底色贴边。
const navIconSizeClass = computed(() =>
  navDense.value ? 'w-3 h-3 min-[360px]:w-3.5 min-[360px]:h-3.5' : 'w-3.5 h-3.5',
)

const activeDownload = computed(
  () => store.downloads.find((item) => item.state === 'progressing') ?? null,
)
const latestDownload = computed(() => store.downloads[0] ?? null)

const downloadPillLabel = computed(() => {
  const active = activeDownload.value
  if (active) {
    return active.percent !== null
      ? `${active.percent}%`
      : formatDownloadBytes(active.receivedBytes)
  }
  const latest = latestDownload.value
  if (!latest) return ''
  return latest.state === 'completed'
    ? t('toolbar.downloadCompletedShort')
    : t('toolbar.downloadFailedShort')
})

const downloadPillTitle = computed(() => {
  const active = activeDownload.value
  if (active) {
    const progress =
      active.percent !== null
        ? `${active.percent}% (${formatDownloadBytes(active.receivedBytes)} / ${formatDownloadBytes(active.totalBytes)})`
        : formatDownloadBytes(active.receivedBytes)
    const speed =
      active.speedBytesPerSec > 0 ? ` · ${formatDownloadBytes(active.speedBytesPerSec)}/s` : ''
    return t('toolbar.downloadProgressTip', {
      name: active.filename,
      progress: `${progress}${speed}`,
    })
  }
  const latest = latestDownload.value
  if (!latest) return ''
  return latest.state === 'completed'
    ? t('toolbar.downloadCompletedTip', { name: latest.filename })
    : t('toolbar.downloadFailedTip', { name: latest.filename })
})

function openDownloadsMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupDownloadsMenu(anchorX)
}
</script>

<template>
  <!-- Integrated 34px Titlebar (aligned with TITLE_BAR_HEIGHT & macOS traffic lights / Windows titleBarOverlay) -->
  <header
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between gap-1 max-[290px]:gap-0 overflow-hidden select-none"
    :class="
      isMac
        ? isMacWindowed
          ? 'pl-[76px] pr-2'
          : 'pl-2 pr-2'
        : 'pl-1 min-[420px]:pl-1.5 pr-[138px] min-[420px]:pr-[140px]'
    "
  >
    <!-- Inner toolbar content clipped strictly before Windows caption buttons -->
    <div class="flex-1 min-w-0 h-full flex items-center justify-between gap-1 max-[290px]:gap-0 overflow-hidden">
    <!-- Left: Core Navigation & Companion Window (Dual-Box) -->
    <nav class="flex items-center shrink-0" :class="navDense ? 'gap-0 min-[420px]:gap-px' : 'gap-0.5'">
      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="t('toolbar.back')"
        @click="goBack"
      >
        <ArrowLeft :class="navIconSizeClass" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="t('toolbar.reload')"
        @click="reload"
      >
        <RefreshCw :class="navIconSizeClass" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="t('toolbar.home')"
        @click="goHome"
      >
        <Home :class="navIconSizeClass" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="t('toolbar.companion')"
        @click="openCompanionWindow"
      >
        <Columns2 :class="navIconSizeClass" />
      </button>

      <button
        v-if="tarouToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="t('tabs.openWindowPanel')"
        :aria-label="t('tabs.openWindowPanel')"
        @click="store.openTarouView('WindowPanel')"
      >
        <TarouDogIcon :class="navIconSizeClass" :stroke-width="1.85" />
      </button>

      <button
        v-if="userscriptsToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-amber hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="userscriptsToolbarTip"
        :aria-label="t('toolbar.userscriptsMenuLabel')"
        @click="openUserscriptsMenu"
      >
        <FileCode2 :class="navIconSizeClass" />
      </button>

      <button
        v-if="customExtensionsToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
        :class="navBtnSizeClass"
        :title="customExtensionsToolbarTip"
        :aria-label="t('toolbar.customExtensionsMenuLabel')"
        @click="openCustomExtensionsMenu"
      >
        <Puzzle :class="navIconSizeClass" />
      </button>
    </nav>

    <!-- Center: Clean Draggable Spacer -->
    <div class="flex-1 min-w-0 h-full" />

    <!-- Right: Download Pill, Update Badge, Profile Pill, Dynamic Pin, More Tools Menu & Panel Toggle -->
    <!--
      窄窗策略：本组可收缩且右对齐，宽度不足时子项只会被 overflow-hidden 裁掉，绝不向左压到左簇上（硬兜底）。
      <380px 时再主动收起下载胶囊、更新徽标、滚动异常提示与静音指示，只保留「更多」和「面板」两个必备入口，
      避免出现被切掉一半的图标；静音状态仍可在「更多」菜单里看到勾选。
    -->
    <div class="flex items-center justify-end gap-0.5 min-[420px]:gap-1 min-w-0 shrink overflow-hidden">
      <button
        v-if="latestDownload"
        type="button"
        class="titlebar-no-drag relative overflow-hidden h-5 w-5 min-[420px]:h-6 min-[420px]:w-6 min-[520px]:w-auto min-[520px]:px-2 rounded-lg min-[520px]:rounded-full flex items-center justify-center gap-1 text-[11px] font-medium transition-all active:scale-95 cursor-pointer shrink-0 border max-[380px]:hidden"
        :class="
          activeDownload
            ? 'bg-sys-blueBg text-sys-blue border-sky-500/30 hover:bg-sky-500/20'
            : latestDownload.state === 'completed'
              ? 'bg-emerald-500/15 text-sys-green border-emerald-500/30 hover:bg-emerald-500/25'
              : 'bg-sys-amberBg text-sys-amber border-amber-500/30 hover:bg-amber-500/20'
        "
        :title="downloadPillTitle"
        :aria-label="downloadPillTitle"
        @click="openDownloadsMenu"
      >
        <span
          v-if="activeDownload && activeDownload.percent !== null"
          class="absolute inset-y-0 left-0 bg-sky-500/25 pointer-events-none transition-[width] duration-150"
          :style="{ width: `${activeDownload.percent}%` }"
        />
        <Loader2
          v-if="activeDownload && activeDownload.percent === null"
          class="relative z-10 w-3 h-3 shrink-0 animate-spin"
        />
        <Check
          v-else-if="!activeDownload && latestDownload.state === 'completed'"
          class="relative z-10 w-3 h-3 shrink-0"
        />
        <ArrowDownToLine v-else class="relative z-10 w-3 h-3 shrink-0" />
        <span class="relative z-10 hidden min-[520px]:inline whitespace-nowrap tnum">
          {{ downloadPillLabel }}
        </span>
      </button>

      <button
        v-if="
          store.updateState.phase === 'downloaded' ||
          ((store.updateState.phase === 'available' || store.updateState.phase === 'downloading') &&
            !store.updateState.dismissed)
        "
        type="button"
        class="titlebar-no-drag h-6 px-2 rounded-full flex items-center gap-1 text-[11px] font-medium transition-all active:scale-95 cursor-pointer shrink-0 border max-[380px]:hidden"
        :class="
          store.updateState.phase === 'downloaded'
            ? 'bg-emerald-500/15 text-sys-green border-emerald-500/30 hover:bg-emerald-500/25'
            : 'bg-sys-blueBg text-sys-blue border-sky-500/30 hover:bg-sky-500/20'
        "
        :title="
          store.updateState.phase === 'downloaded'
            ? t(
                store.updateState.installMode === 'download-only'
                  ? 'toolbar.updateDownloadedOpenTip'
                  : 'toolbar.updateDownloadedTip',
                {
                  version: store.updateState.availableVersion ?? '',
                },
              )
            : t('toolbar.updateAvailableTip', {
                version: store.updateState.availableVersion ?? '',
              })
        "
        @click="store.openUpdateDialog()"
      >
        <Download class="w-3 h-3 shrink-0" />
        <span class="hidden min-[520px]:inline whitespace-nowrap">
          {{
            store.updateState.phase === 'downloaded'
              ? t(
                  store.updateState.installMode === 'download-only'
                    ? 'toolbar.updateDownloadedOpenShort'
                    : 'toolbar.updateReadyShort',
                )
              : store.updateState.phase === 'downloading'
                ? `${Math.round(store.updateState.progress?.percent ?? 0)}%`
                : t('toolbar.updateAvailableShort', {
                    version: store.updateState.availableVersion ?? '',
                  })
          }}
        </span>
      </button>

      <button
        type="button"
        class="titlebar-no-drag liquid-pill h-6 px-2.5 rounded-full text-label-primary hover:opacity-90 hidden min-[520px]:flex items-center justify-center gap-1.5 text-[11.5px] transition-all active:scale-[0.98] cursor-pointer min-w-0 max-w-[112px] shrink-0"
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

      <!-- Non-intrusive scrollX anomaly alert -> pure Chromium reload (zero DOM injection) -->
      <button
        v-if="store.layout.scrollXAnomaly"
        type="button"
        class="titlebar-no-drag h-6 px-2 rounded-full flex items-center gap-1 text-[11px] font-medium bg-sys-amberBg text-sys-amber border border-amber-500/30 hover:bg-amber-500/20 active:scale-95 transition-all cursor-pointer shrink-0 max-[380px]:hidden"
        :title="t('toolbar.scrollXAnomalyTip')"
        @click="reload"
      >
        <AlertTriangle class="w-3 h-3 shrink-0" />
        <span class="hidden min-[520px]:inline whitespace-nowrap">{{ t('toolbar.scrollXAnomalyShort') }}</span>
      </button>

      <!-- Shown when game audio is muted so user can see state and unmute in one click -->
      <button
        v-if="store.layout.isMuted"
        type="button"
        class="titlebar-no-drag flex w-5 h-5 min-[420px]:w-7 min-[420px]:h-7 rounded-lg items-center justify-center bg-sys-amberBg text-sys-amber border border-amber-500/20 active:scale-95 transition-all cursor-pointer shrink-0 max-[380px]:hidden"
        :title="t('toolbar.mutedTip')"
        @click="toggleMute"
      >
        <VolumeX class="w-3.5 h-3.5" />
      </button>

      <!-- Shown on wide windows when Always-on-top is active so user never forgets -->
      <button
        v-if="store.layout.alwaysOnTop"
        type="button"
        class="titlebar-no-drag hidden min-[420px]:flex w-7 h-7 rounded-lg items-center justify-center bg-sys-blueBg text-sys-blue border border-sky-500/20 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="t('toolbar.alwaysOnTopTip')"
        @click="toggleAlwaysOnTop"
      >
        <Pin class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag relative w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="t('toolbar.moreToolsTip')"
        @click="openMoreMenu"
      >
        <Ellipsis class="w-3.5 h-3.5" />
        <span
          v-if="hasDesktopPageBarActive || store.layout.alwaysOnTop"
          class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
          :class="hasDesktopPageBarActive ? '' : 'min-[420px]:hidden'"
        />
      </button>

      <!-- Pin the Tool Panel toggle strictly visible whenever width >= 290px -->
      <button
        type="button"
        class="titlebar-no-drag h-5 w-5 min-[360px]:h-6 min-[360px]:w-6 min-[420px]:h-7 min-[420px]:w-7 min-[500px]:w-auto min-[500px]:px-2 rounded-lg border flex items-center justify-center gap-1 active:scale-95 transition-[color,background-color,border-color,transform] duration-150 cursor-pointer shrink-0 max-[290px]:hidden"
        :class="
          !store.layout.rightCollapsed
            ? 'bg-slate-900/[0.07] dark:bg-white/[0.12] text-label-primary border-black/[0.08] dark:border-white/[0.14]'
            : 'border-transparent text-label-secondary hover:text-label-primary hover:bg-slate-500/10'
        "
        :title="store.layout.rightCollapsed ? t('toolbar.expandPanelTip') : t('toolbar.collapsePanelTip')"
        @click="toggleRightCollapse"
      >
        <ExtensionIcon class="w-4 h-4 shrink-0" :stroke-width="1.85" />
        <span class="hidden min-[500px]:inline text-[11.5px] font-medium whitespace-nowrap">{{
          t('toolbar.panelLabel')
        }}</span>
      </button>
    </div>
    </div>
  </header>
</template>
