<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Columns2,
  Download,
  Ellipsis,
  FileCode2,
  Globe,
  Home,
  Pin,
  Puzzle,
  RefreshCw,
  VolumeX,
} from 'lucide-vue-next'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import { getAddressBarShortcutLabel, getAlwaysOnTopShortcutLabel } from '@shared/platform'
import {
  DEFAULT_PROFILE_NAME,
  getGameEntryUrl,
  isMobileGameEntry,
  isTopChromeAddressRowVisible,
} from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import DownloadPill from '../components/ui/DownloadPill.vue'
import ExtensionIcon from '../components/ui/ExtensionIcon.vue'
import TarouDogIcon from '../components/ui/TarouDogIcon.vue'
import ToolbarAddressBar from '../components/ui/ToolbarAddressBar.vue'
import ToolbarFloatingBallStrip from '../components/ui/ToolbarFloatingBallStrip.vue'
import WindowCaptionButtons from '../components/ui/WindowCaptionButtons.vue'

const store = useShellStore()
const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    hasDrawerBelow?: boolean
  }>(),
  {
    hasDrawerBelow: undefined,
  },
)

const emit = defineEmits<{
  'focus-row-address-bar': []
}>()

const hasDrawerBelow = computed(
  () => props.hasDrawerBelow ?? Boolean(store.layout.topChromeTier && store.layout.topChromeTier >= 1),
)
const hasDedicatedAddressBarRow = computed(() =>
  isTopChromeAddressRowVisible(
    store.layout.topChromeTier,
    store.layout.topChromeOrder ?? store.appSettings.topChromeOrder,
  ),
)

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
const addressBarExpanded = ref(false)
const inlineAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)
const overlayAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)
let unsubscribeMaxBtnState: (() => void) | null = null
let unsubscribeFocusAddressBar: (() => void) | null = null

const addressBarShortcutLabel = computed(() =>
  getAddressBarShortcutLabel(store.appMeta.platform),
)
const alwaysOnTopShortcutLabel = computed(() =>
  getAlwaysOnTopShortcutLabel(store.appMeta.platform),
)

function openAddressBar(options?: { forceOverlay?: boolean }): void {
  if (hasDedicatedAddressBarRow.value) {
    addressBarExpanded.value = false
    emit('focus-row-address-bar')
    return
  }
  const narrowWindow =
    typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 560
  if (!store.appSettings.addressBarVisible || options?.forceOverlay || narrowWindow) {
    addressBarExpanded.value = true
    void nextTick(() => {
      overlayAddressBarRef.value?.focusAndSelect()
    })
    return
  }
  inlineAddressBarRef.value?.focusAndSelect()
}

function handleAddressNavigate(url: string): void {
  addressBarExpanded.value = false
  window.gbfShell?.setAddressBarFocused?.(false)
  if (isExternalBrowsingUrl(url)) {
    void store.openCompanionUrl({ url })
    return
  }
  window.gbfShell?.navigate?.(url)
  window.gbfShell?.focusGameView?.()
}

function handleAddressOpenInCompanion(url: string): void {
  addressBarExpanded.value = false
  window.gbfShell?.setAddressBarFocused?.(false)
  void store.openCompanionUrl({ url })
  if (!isExternalBrowsingUrl(url)) {
    window.gbfShell?.focusGameView?.()
  }
}

function handleAddressCancel(): void {
  addressBarExpanded.value = false
  window.gbfShell?.setAddressBarFocused?.(false)
  window.gbfShell?.focusGameView?.()
}

function handleAddressFocusChange(focused: boolean): void {
  window.gbfShell?.setAddressBarFocused?.(focused)
  if (!focused && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
}

function openQuickSitesFromEvent(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void store.popupQuickSitesMenu(anchorX)
}

function handleOverlayOpenQuickSites(anchorX: number): void {
  addressBarExpanded.value = false
  window.gbfShell?.setAddressBarFocused?.(false)
  void store.popupQuickSitesMenu(anchorX)
}

onMounted(() => {
  unsubscribeMaxBtnState =
    window.gbfShell?.onWindowMaxButtonState?.((state) => {
      nativeMaxBtnHovered.value = Boolean(state?.hovered)
      nativeMaxBtnActive.value = Boolean(state?.active)
    }) ?? null
  unsubscribeFocusAddressBar =
    window.gbfShell?.onFocusAddressBar?.(() => {
      openAddressBar()
    }) ?? null
})

onBeforeUnmount(() => {
  unsubscribeMaxBtnState?.()
  unsubscribeMaxBtnState = null
  unsubscribeFocusAddressBar?.()
  unsubscribeFocusAddressBar = null
  window.gbfShell?.setAddressBarFocused?.(false)
})

watch(hasDedicatedAddressBarRow, (expanded) => {
  if (expanded && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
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

function handleFloatingBallNavigate(ballId: string): void {
  void store.navigateFloatingBall(ballId)
  window.gbfShell?.focusGameView?.()
}

function handleFloatingBallSave(ballId: string): void {
  void store.saveCurrentFloatingBallUrl(ballId)
  window.gbfShell?.focusGameView?.()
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

const NAV_BTN_SIZE_CLASS =
  'w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7'

const TOOLBAR_BTN_SURFACE_CLASS =
  'hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none'
</script>

<template>
  <!-- Integrated 34px Titlebar (aligned with TITLE_BAR_HEIGHT & macOS traffic lights / Windows custom caption buttons) -->
  <header
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between gap-0 min-[291px]:gap-0.5 min-[420px]:gap-1 overflow-hidden select-none"
    :class="[
      isMac
        ? isMacWindowed
          ? 'pl-[76px] pr-2'
          : 'pl-2 pr-2'
        : 'pl-1 min-[420px]:pl-1.5 pr-0',
      hasDrawerBelow ? '!border-b-0' : '',
    ]"
  >
    <!-- Inner toolbar content clipped strictly before Windows caption buttons -->
    <div class="relative flex-1 min-w-0 h-full flex items-center justify-between gap-0 min-[291px]:gap-0.5 min-[420px]:gap-1 overflow-hidden">
    <!-- Left: Core Navigation & Companion Window (Dual-Box) -->
    <nav
      class="flex items-center gap-0.5 shrink-0"
      :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
    >
      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.back')"
        @click="goBack"
      >
        <ArrowLeft class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.reload')"
        @click="reload"
      >
        <RefreshCw class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.home')"
        @click="goHome"
      >
        <Home class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.companion')"
        @click="openCompanionWindow"
        @contextmenu.prevent="openCompanionMenu"
      >
        <Columns2 class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        v-if="tarouToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('tabs.openWindowPanel')"
        :aria-label="t('tabs.openWindowPanel')"
        @click="store.openTarouView('WindowPanel')"
      >
        <TarouDogIcon class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        v-if="userscriptsToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-amber transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="userscriptsToolbarTip"
        :aria-label="t('toolbar.userscriptsMenuLabel')"
        @click="openUserscriptsMenu"
      >
        <FileCode2 class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <button
        v-if="customExtensionsToolbarButtonVisible"
        type="button"
        class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="customExtensionsToolbarTip"
        :aria-label="t('toolbar.customExtensionsMenuLabel')"
        @click="openCustomExtensionsMenu"
      >
        <Puzzle class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>

      <ToolbarFloatingBallStrip
        :state="store.floatingBallState"
        :language="store.appSettings.language"
        :button-size-class="NAV_BTN_SIZE_CLASS"
        @navigate="handleFloatingBallNavigate"
        @save="handleFloatingBallSave"
        @context-menu="store.popupFloatingBallToolbarContextMenu($event.ballId, $event.anchorX)"
        @overflow-menu="store.popupFloatingBallToolbarOverflowMenu($event.ballIds, $event.anchorX)"
      />
    </nav>

    <!-- Center: Optional Address Bar (with draggable gutters) or Clean Draggable Spacer -->
    <template
      v-if="
        store.appSettings.addressBarVisible &&
        !addressBarExpanded &&
        !hasDedicatedAddressBarRow
      "
    >
      <div class="flex-1 min-w-0 h-full" />
      <div class="hidden min-[560px]:flex flex-[2] min-w-0 max-w-[360px] items-center">
        <ToolbarAddressBar
          ref="inlineAddressBarRef"
          mode="inline"
          :current-url="store.layout.currentUrl"
          :game-entry="store.layout.gameEntry"
          :search-engine="store.appSettings.addressBarSearchEngine"
          :language="store.appSettings.language"
          :platform="store.appMeta.platform"
          allow-open-in-companion
          show-quick-sites-trigger
          @navigate="handleAddressNavigate"
          @open-in-companion="handleAddressOpenInCompanion"
          @open-quick-sites="store.popupQuickSitesMenu($event)"
          @cancel="handleAddressCancel"
          @focus-change="handleAddressFocusChange"
        />
      </div>
      <button
        type="button"
        data-testid="toolbar-address-trigger"
        class="titlebar-no-drag flex min-[560px]:hidden rounded-lg items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
        :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
        :title="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
        :aria-label="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
        @click="openAddressBar({ forceOverlay: true })"
        @contextmenu.prevent="openQuickSitesFromEvent"
      >
        <Globe class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>
      <div class="flex-1 min-w-0 h-full" />
    </template>
    <div v-else class="flex-1 min-w-0 h-full" />

    <!-- Right: Download Pill, Update Badge, Profile Pill, Dynamic Pin, More Tools Menu & Panel Toggle -->
    <!--
      窄窗策略：本组可收缩且右对齐，宽度不足时子项只会被 overflow-hidden 裁掉，绝不向左压到左簇上（硬兜底）。
      <380px 时再主动收起下载胶囊、更新徽标、滚动异常提示与静音指示，保留置顶指示（>=320px）以及「更多」和「面板」入口，
      避免出现被切掉一半的图标；静音状态仍可在「更多」菜单里看到勾选。
    -->
    <div
      class="flex items-center justify-end gap-0.5 min-[420px]:gap-1 min-w-0 shrink overflow-hidden"
      :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
    >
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
        data-testid="toolbar-profile-dot"
        class="titlebar-no-drag hidden min-[360px]:flex min-[520px]:hidden w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg items-center justify-center transition-all duration-150 cursor-pointer shrink-0"
        :class="TOOLBAR_BTN_SURFACE_CLASS"
        :title="t('toolbar.profileTitle', { name: displayProfileName })"
        :aria-label="t('toolbar.profileTitle', { name: displayProfileName })"
        @click="openProfileMenu"
      >
        <span
          class="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-black/10 dark:ring-white/25"
          :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
        />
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

      <!-- Shown when Always-on-top is active (>= 320px) so user never forgets -->
      <button
        v-if="store.layout.alwaysOnTop"
        type="button"
        class="titlebar-no-drag hidden min-[320px]:flex w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg items-center justify-center bg-sys-blueBg text-sys-blue border border-sky-500/20 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })"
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
              : store.downloads.length > 0
                ? 'min-[381px]:hidden'
                : 'min-[320px]:hidden'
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
    <ToolbarAddressBar
      v-if="addressBarExpanded"
      ref="overlayAddressBarRef"
      mode="overlay"
      :current-url="store.layout.currentUrl"
      :game-entry="store.layout.gameEntry"
      :search-engine="store.appSettings.addressBarSearchEngine"
      :language="store.appSettings.language"
      :platform="store.appMeta.platform"
      allow-open-in-companion
      show-quick-sites-trigger
      @navigate="handleAddressNavigate"
      @open-in-companion="handleAddressOpenInCompanion"
      @open-quick-sites="handleOverlayOpenQuickSites"
      @cancel="handleAddressCancel"
      @focus-change="handleAddressFocusChange"
    />
    </div>

    <div
      v-if="!isMac"
      class="w-px h-3.5 shrink-0 bg-black/[0.10] dark:bg-white/[0.14] max-[320px]:hidden"
      aria-hidden="true"
    />

    <!-- Custom Windows / Linux caption buttons so immersive mode hides them together with TopToolbar -->
    <WindowCaptionButtons
      v-if="!isMac"
      :is-maximized="store.layout.isMaximized"
      :native-max-hovered="nativeMaxBtnHovered"
      :native-max-active="nativeMaxBtnActive"
      :minimize-title="t('toolbar.windowMinimize')"
      :maximize-title="t('toolbar.windowMaximize')"
      :restore-title="t('toolbar.windowRestore')"
      :close-title="t('toolbar.windowClose')"
      @minimize="minimizeWindow"
      @toggle-maximize="toggleMaximizeWindow"
      @close="closeWindow"
    />
  </header>
</template>
