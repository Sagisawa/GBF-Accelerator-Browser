<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Columns2,
  Download,
  Ellipsis,
  FileCode2,
  Home,
  Pin,
  Puzzle,
  RefreshCw,
  VolumeX,
} from 'lucide-vue-next'
import { DEFAULT_PROFILE_NAME, getGameEntryUrl, isMobileGameEntry } from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import DownloadPill from '../components/ui/DownloadPill.vue'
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

function openCompanionMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarCompanionMenu(anchorX)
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

function minimizeWindow(): void {
  window.gbfShell.minimizeWindow()
}

function toggleMaximizeWindow(): void {
  window.gbfShell.toggleMaximizeWindow()
}

function closeWindow(): void {
  window.gbfShell.closeWindow()
}

const nativeMaxBtnHovered = ref(false)
const nativeMaxBtnActive = ref(false)
let unsubscribeMaxBtnState: (() => void) | null = null

onMounted(() => {
  unsubscribeMaxBtnState =
    window.gbfShell?.onWindowMaxButtonState?.((state) => {
      nativeMaxBtnHovered.value = Boolean(state?.hovered)
      nativeMaxBtnActive.value = Boolean(state?.active)
    }) ?? null
})

onBeforeUnmount(() => {
  unsubscribeMaxBtnState?.()
  unsubscribeMaxBtnState = null
})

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

const TOOLBAR_BTN_SURFACE_CLASS =
  'hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none'
</script>

<template>
  <!-- Integrated 34px Titlebar (aligned with TITLE_BAR_HEIGHT & macOS traffic lights / Windows custom caption buttons) -->
  <header
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between gap-1 max-[290px]:gap-0 overflow-hidden select-none"
    :class="
      isMac
        ? isMacWindowed
          ? 'pl-[76px] pr-2'
          : 'pl-2 pr-2'
        : 'pl-1 min-[420px]:pl-1.5 pr-0'
    "
  >
    <!-- Inner toolbar content clipped strictly before Windows caption buttons -->
    <div class="flex-1 min-w-0 h-full flex items-center justify-between gap-1 max-[290px]:gap-0 overflow-hidden">
    <!-- Left: Core Navigation & Companion Window (Dual-Box) -->
    <nav class="flex items-center shrink-0" :class="navDense ? 'gap-0 min-[420px]:gap-px' : 'gap-0.5'">
      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.back')"
        @click="goBack"
      >
        <ArrowLeft :class="navIconSizeClass" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.reload')"
        @click="reload"
      >
        <RefreshCw :class="navIconSizeClass" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.home')"
        @click="goHome"
      >
        <Home :class="navIconSizeClass" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.companion')"
        @click="openCompanionWindow"
        @contextmenu.prevent="openCompanionMenu"
      >
        <Columns2 :class="navIconSizeClass" :stroke-width="1.75" />
      </button>

      <button
        v-if="tarouToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('tabs.openWindowPanel')"
        :aria-label="t('tabs.openWindowPanel')"
        @click="store.openTarouView('WindowPanel')"
      >
        <TarouDogIcon :class="navIconSizeClass" :stroke-width="1.75" />
      </button>

      <button
        v-if="userscriptsToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-amber transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="userscriptsToolbarTip"
        :aria-label="t('toolbar.userscriptsMenuLabel')"
        @click="openUserscriptsMenu"
      >
        <FileCode2 :class="navIconSizeClass" :stroke-width="1.75" />
      </button>

      <button
        v-if="customExtensionsToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer"
        :class="[navBtnSizeClass, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="customExtensionsToolbarTip"
        :aria-label="t('toolbar.customExtensionsMenuLabel')"
        @click="openCustomExtensionsMenu"
      >
        <Puzzle :class="navIconSizeClass" :stroke-width="1.75" />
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
      <DownloadPill mode="toolbar" />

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
        <VolumeX class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <!-- Shown on wide windows when Always-on-top is active so user never forgets -->
      <button
        v-if="store.layout.alwaysOnTop"
        type="button"
        class="titlebar-no-drag hidden min-[420px]:flex w-7 h-7 rounded-lg items-center justify-center bg-sys-blueBg text-sys-blue border border-sky-500/20 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="t('toolbar.alwaysOnTopTip')"
        @click="toggleAlwaysOnTop"
      >
        <Pin class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag relative w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
        :class="TOOLBAR_BTN_SURFACE_CLASS"
        :title="t('toolbar.moreToolsTip')"
        @click="openMoreMenu"
      >
        <Ellipsis class="w-3.5 h-3.5" :stroke-width="1.75" />
        <span
          v-if="hasDesktopPageBarActive || store.layout.alwaysOnTop || store.downloads.length > 0"
          class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
          :class="
            hasDesktopPageBarActive
              ? ''
              : store.layout.alwaysOnTop
                ? 'min-[420px]:hidden'
                : 'min-[381px]:hidden'
          "
        />
      </button>

      <!-- Pin the Tool Panel toggle strictly visible whenever width >= 290px -->
      <button
        type="button"
        class="titlebar-no-drag h-5 w-5 min-[360px]:h-6 min-[360px]:w-6 min-[420px]:h-7 min-[420px]:w-7 min-[500px]:w-auto min-[500px]:px-2 rounded-lg border flex items-center justify-center gap-1 transition-all duration-150 cursor-pointer shrink-0 max-[290px]:hidden"
        :class="
          !store.layout.rightCollapsed
            ? 'bg-slate-900/[0.07] dark:bg-white/[0.12] text-label-primary border-black/[0.08] dark:border-white/[0.14]'
            : `border-transparent text-label-secondary hover:text-label-primary ${TOOLBAR_BTN_SURFACE_CLASS}`
        "
        :title="store.layout.rightCollapsed ? t('toolbar.expandPanelTip') : t('toolbar.collapsePanelTip')"
        @click="toggleRightCollapse"
      >
        <ExtensionIcon class="w-3.5 h-3.5 shrink-0" :stroke-width="1.75" />
        <span class="hidden min-[500px]:inline text-[11.5px] font-medium whitespace-nowrap">{{
          t('toolbar.panelLabel')
        }}</span>
      </button>
    </div>
    </div>

    <div
      v-if="!isMac"
      class="w-px h-3.5 shrink-0 bg-black/[0.10] dark:bg-white/[0.14] max-[320px]:hidden"
      aria-hidden="true"
    />

    <!-- Custom Windows / Linux caption buttons so immersive mode hides them together with TopToolbar -->
    <div
      v-if="!isMac"
      class="titlebar-no-drag flex items-center h-full shrink-0"
      data-testid="window-controls"
    >
      <button
        type="button"
        class="w-7 h-7 mx-px rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none transition-all duration-150 cursor-pointer"
        :title="t('toolbar.windowMinimize')"
        :aria-label="t('toolbar.windowMinimize')"
        @click="minimizeWindow"
      >
        <svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <line x1="1.5" y1="6" x2="10.5" y2="6" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
        </svg>
      </button>

      <button
        type="button"
        class="w-7 h-7 mx-px rounded-lg flex items-center justify-center hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none transition-all duration-150 cursor-pointer"
        :class="
          nativeMaxBtnActive
            ? 'text-label-primary bg-black/[0.11] dark:bg-white/[0.15]'
            : nativeMaxBtnHovered
              ? 'text-label-primary bg-black/[0.06] dark:bg-white/[0.10] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.28)]'
              : 'text-label-secondary'
        "
        :title="store.layout.isMaximized ? t('toolbar.windowRestore') : t('toolbar.windowMaximize')"
        :aria-label="store.layout.isMaximized ? t('toolbar.windowRestore') : t('toolbar.windowMaximize')"
        @click="toggleMaximizeWindow"
      >
        <svg
          v-if="store.layout.isMaximized"
          class="w-3 h-3"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path d="M3.5 3V2.25A.75.75 0 0 1 4.25 1.5H9.75A.75.75 0 0 1 10.5 2.25V7.75A.75.75 0 0 1 9.75 8.5H9" stroke="currentColor" stroke-width="1.1" />
          <rect x="1.5" y="3.5" width="7" height="7" rx="1.25" stroke="currentColor" stroke-width="1.1" />
        </svg>
        <svg v-else class="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" stroke="currentColor" stroke-width="1.1" />
        </svg>
      </button>

      <button
        type="button"
        class="w-7 h-7 mx-px rounded-lg flex items-center justify-center text-label-secondary hover:bg-[#e81123] hover:text-white hover:shadow-[0_1px_3px_rgba(232,17,35,0.32)] active:bg-[#c50f1f] active:text-white active:shadow-none transition-all duration-150 cursor-pointer"
        :title="t('toolbar.windowClose')"
        :aria-label="t('toolbar.windowClose')"
        @click="closeWindow"
      >
        <svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" />
          <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  </header>
</template>
