<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  Download,
  Ellipsis,
  Globe,
} from 'lucide-vue-next'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
} from '@shared/platform'
import {
  areTopToolbarConfigsEqual,
  getToolbarItemVisibility,
  sanitizeTopToolbarConfig,
  type TopToolbarConfig,
} from '@shared/toolbar'
import {
  DEFAULT_PROFILE_NAME,
  getGameEntryUrl,
  isMobileGameEntry,
  isTopChromeAddressRowVisible,
  sanitizeTopChromeTier,
} from '@shared/types'
import { useI18n } from '../i18n'
import { observeElementWidth } from '../lib/observeElementWidth'
import { getNextCycledTopChromeTier } from '../lib/topChromeDrag'
import {
  computeTopToolbarLayout,
  estimateToolbarInnerWidth,
  resolveActiveToolbarItems,
} from '../lib/toolbarLayout'
import { useShellStore } from '../stores/shellStore'
import DownloadPill from '../components/ui/DownloadPill.vue'
import ExtensionIcon from '../components/ui/ExtensionIcon.vue'
import ToolbarAddressBar from '../components/ui/ToolbarAddressBar.vue'
import ToolbarFloatingBallStrip from '../components/ui/ToolbarFloatingBallStrip.vue'
import ToolbarItemButton from '../components/ui/ToolbarItemButton.vue'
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

const innerToolbarRef = ref<HTMLElement | null>(null)
const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1024)
const measuredInnerWidth = ref(0)
let stopInnerWidthObserver: (() => void) | null = null

const effectiveInnerWidth = computed(() => {
  if (measuredInnerWidth.value > 0) return measuredInnerWidth.value
  return estimateToolbarInnerWidth(viewportWidth.value, {
    isMac: isMac.value,
    isMacWindowed: isMacWindowed.value,
  })
})

function onWindowResize(): void {
  if (typeof window !== 'undefined' && window.innerWidth !== viewportWidth.value) {
    viewportWidth.value = window.innerWidth
  }
}

function goBack(): void {
  store.goBackGame()
}

function reload(): void {
  store.reloadGame()
}

function hardReload(): void {
  store.hardReloadGame()
}

function openReloadMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void store.popupToolbarReloadMenu(anchorX)
}

function goHome(): void {
  store.navigateGame(getGameEntryUrl(store.layout.gameEntry, '#mypage'))
}

function openCompanionWindow(): void {
  void store.openCompanionUrl()
}

function openCompanionMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void store.popupToolbarCompanionMenu(anchorX)
}

function toggleAlwaysOnTop(): void {
  void store.toggleAlwaysOnTop()
}

function toggleMute(): void {
  void store.toggleMute()
}

function toggleImmersiveMode(): void {
  void store.toggleImmersiveMode()
}

function toggleDevTools(): void {
  void store.toggleDevTools()
}

function cycleTopChromeTier(): void {
  const current = sanitizeTopChromeTier(store.layout.topChromeTier ?? store.appSettings.topChromeTier)
  const next = getNextCycledTopChromeTier(current)
  void store.patchTopBarSettings({ topChromeTier: next })
}

const copiedUrlRecently = ref(false)
let copiedUrlTimer: number | null = null

async function handleCopyCurrentUrl(): Promise<void> {
  const copied = await store.copyCurrentUrl()
  if (!copied) return
  copiedUrlRecently.value = true
  if (typeof window !== 'undefined') {
    if (copiedUrlTimer !== null) {
      window.clearTimeout(copiedUrlTimer)
    }
    copiedUrlTimer = window.setTimeout(() => {
      copiedUrlRecently.value = false
      copiedUrlTimer = null
    }, 1200)
  }
}

function openWindowOpacityMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void store.popupToolbarWindowOpacityMenu(anchorX)
}

function toggleRightCollapse(): void {
  void store.toggleRightCollapse()
}

function minimizeWindow(): void {
  store.minimizeMainWindow()
}

function toggleMaximizeWindow(): void {
  store.toggleMaximizeMainWindow()
}

function closeWindow(): void {
  store.closeMainWindow()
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
const immersiveShortcutLabel = computed(() =>
  getImmersiveModeShortcutLabel(store.appMeta.platform),
)

function openAddressBar(options?: { forceOverlay?: boolean }): void {
  if (hasDedicatedAddressBarRow.value) {
    addressBarExpanded.value = false
    emit('focus-row-address-bar')
    return
  }
  const narrowWindow =
    typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 620
  if (
    !store.appSettings.addressBarVisible ||
    !toolbarLayout.value.showInlineAddressBar ||
    options?.forceOverlay ||
    narrowWindow
  ) {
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
  store.setAddressBarFocused(false)
  if (isExternalBrowsingUrl(url)) {
    void store.openCompanionUrl({ url })
    return
  }
  store.navigateGame(url)
  store.focusGameView()
}

function handleAddressOpenInCompanion(url: string): void {
  addressBarExpanded.value = false
  store.setAddressBarFocused(false)
  void store.openCompanionUrl({ url })
  if (!isExternalBrowsingUrl(url)) {
    store.focusGameView()
  }
}

function handleAddressCancel(): void {
  addressBarExpanded.value = false
  store.setAddressBarFocused(false)
  store.focusGameView()
}

function handleAddressFocusChange(focused: boolean): void {
  store.setAddressBarFocused(focused)
  if (!focused && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
}

function openQuickSitesFromEvent(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const rect = el?.getBoundingClientRect()
  const anchorX = rect ? Math.round(rect.left) : undefined
  const anchorY = rect ? Math.round(rect.bottom) : undefined
  void store.popupQuickSitesMenu(anchorX, anchorY)
}

function handleOverlayOpenQuickSites(anchorX: number): void {
  addressBarExpanded.value = false
  store.setAddressBarFocused(false)
  void store.popupQuickSitesMenu(anchorX)
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    viewportWidth.value = window.innerWidth
    window.addEventListener('resize', onWindowResize)
  }
  const el = innerToolbarRef.value
  if (el) {
    stopInnerWidthObserver = observeElementWidth(el, (width) => {
      measuredInnerWidth.value = width
    })
  }
  unsubscribeMaxBtnState = store.subscribeWindowMaxButtonState((state) => {
    nativeMaxBtnHovered.value = Boolean(state?.hovered)
    nativeMaxBtnActive.value = Boolean(state?.active)
  })
  unsubscribeFocusAddressBar = store.subscribeFocusAddressBar(() => {
    openAddressBar()
  })
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', onWindowResize)
    if (copiedUrlTimer !== null) {
      window.clearTimeout(copiedUrlTimer)
      copiedUrlTimer = null
    }
  }
  stopInnerWidthObserver?.()
  stopInnerWidthObserver = null
  unsubscribeMaxBtnState?.()
  unsubscribeMaxBtnState = null
  unsubscribeFocusAddressBar?.()
  unsubscribeFocusAddressBar = null
  store.setAddressBarFocused(false)
})

watch(hasDedicatedAddressBarRow, (expanded) => {
  if (expanded && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
})

function openProfileMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void store.popupToolbarProfileMenu(anchorX)
}

function openMoreMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  const overflowIds = toolbarLayout.value.overflowIds
  const floatingBallsOverflowed = toolbarLayout.value.floatingBallsOverflowed
  if (overflowIds.length > 0 || floatingBallsOverflowed) {
    void store.popupToolbarMoreMenu(anchorX, {
      overflowIds,
      floatingBallsOverflowed,
    })
    return
  }
  void store.popupToolbarMoreMenu(anchorX)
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
  void store.popupToolbarUserscriptsMenu(anchorX)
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
  void store.popupToolbarCustomExtensionsMenu(anchorX)
}

function handleFloatingBallNavigate(ballId: string): void {
  void store.navigateFloatingBall(ballId)
  store.focusGameView()
}

function handleFloatingBallSave(ballId: string): void {
  void store.saveCurrentFloatingBallUrl(ballId)
  store.focusGameView()
}

const hasVisibleUpdateBadge = computed(
  () =>
    store.updateState.phase === 'downloaded' ||
    ((store.updateState.phase === 'available' || store.updateState.phase === 'downloading') &&
      !store.updateState.dismissed),
)

const toolbarFloatingBallCount = computed(() =>
  store.floatingBallState?.enabled
    ? (store.floatingBallState.balls ?? []).filter(
        (ball) => ball.enabled && ball.displayMode === 'toolbar',
      ).length
    : 0,
)

const effectiveTopToolbarConfig = computed<TopToolbarConfig>((prev) => {
  const raw = store.appSettings.topToolbar
  if (prev && raw && areTopToolbarConfigsEqual(prev, raw)) {
    return prev
  }
  return sanitizeTopToolbarConfig(raw)
})

const muteVisibility = computed(() =>
  getToolbarItemVisibility(effectiveTopToolbarConfig.value, 'mute'),
)
const alwaysOnTopVisibility = computed(() =>
  getToolbarItemVisibility(effectiveTopToolbarConfig.value, 'alwaysOnTop'),
)

const activeToolbarItems = computed(() =>
  resolveActiveToolbarItems({
    config: effectiveTopToolbarConfig.value,
    legacyFlags: {
      tarouToolbarButtonEnabled: store.appSettings.tarouToolbarButtonEnabled,
      userscriptsToolbarButtonEnabled: store.appSettings.userscriptsToolbarButtonEnabled,
      customExtensionsToolbarButtonEnabled: store.appSettings.customExtensionsToolbarButtonEnabled,
    },
    tarouLoaded: store.tarouStatus.loaded,
    userscriptsMasterEnabled: store.userscriptStatus.masterEnabled,
    customExtensionsMasterEnabled: store.customExtensionsStatus.masterEnabled,
    isMuted: store.layout.isMuted,
    alwaysOnTop: store.layout.alwaysOnTop,
    windowOpacity: store.appSettings.windowOpacity,
    profileCount: store.profiles.length,
  }),
)

const toolbarLayout = computed(() =>
  computeTopToolbarLayout({
    innerWidth: effectiveInnerWidth.value,
    viewportWidth: viewportWidth.value,
    leftItems: activeToolbarItems.value.leftItems,
    rightItems: activeToolbarItems.value.rightItems,
    showPanelButton: activeToolbarItems.value.showPanelButton,
    floatingBallCount: toolbarFloatingBallCount.value,
    wantsInlineAddressBar: store.appSettings.addressBarVisible && !hasDedicatedAddressBarRow.value,
    hasDownloadPill: store.downloads.length > 0,
    hasUpdateBadge: hasVisibleUpdateBadge.value,
    hasScrollXAnomaly: Boolean(store.layout.scrollXAnomaly),
    activeAlertIds: activeToolbarItems.value.activeAlertIds,
  }),
)

// Below 360px, hiding the profile color dot is the built-in responsive rule (account switching
// already lives inside `...`), so exclude it from the grey overflow dot count to keep narrow
// default toolbars visually clean.
const badgeOverflowIds = computed(() =>
  viewportWidth.value < 360
    ? toolbarLayout.value.overflowIds.filter((id) => id !== 'profile')
    : toolbarLayout.value.overflowIds,
)

const overflowCount = computed(
  () =>
    badgeOverflowIds.value.length +
    (toolbarLayout.value.floatingBallsOverflowed ? 1 : 0) +
    (toolbarLayout.value.addressTriggerOverflowed ? 1 : 0),
)

const hasOverflowedActiveStatus = computed(() =>
  toolbarLayout.value.overflowIds.some((id) => activeToolbarItems.value.activeAlertIds.has(id)),
)

const hasHiddenActiveStatus = computed(
  () =>
    (store.layout.alwaysOnTop && alwaysOnTopVisibility.value === 'hidden') ||
    (store.layout.isMuted && muteVisibility.value === 'hidden'),
)

const hasNarrowAlwaysOnTopFallbackDot = computed(
  () =>
    store.layout.alwaysOnTop &&
    alwaysOnTopVisibility.value === 'when-active' &&
    !toolbarLayout.value.overflowIds.includes('alwaysOnTop'),
)

const showMoreBlueDot = computed(
  () =>
    hasDesktopPageBarActive.value ||
    hasOverflowedActiveStatus.value ||
    hasHiddenActiveStatus.value ||
    store.downloads.length > 0 ||
    hasNarrowAlwaysOnTopFallbackDot.value,
)

const moreBlueDotClass = computed(() => {
  if (
    hasDesktopPageBarActive.value ||
    hasOverflowedActiveStatus.value ||
    hasHiddenActiveStatus.value
  ) {
    return ''
  }
  if (store.downloads.length > 0) return 'min-[381px]:hidden'
  if (hasNarrowAlwaysOnTopFallbackDot.value) return 'min-[320px]:hidden'
  return ''
})

const moreToolsTooltip = computed(() =>
  overflowCount.value > 0
    ? t('toolbar.moreToolsOverflowTip', { count: overflowCount.value })
    : t('toolbar.moreToolsTip'),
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
    <div
      ref="innerToolbarRef"
      class="relative flex-1 min-w-0 h-full flex items-center justify-between gap-0 min-[291px]:gap-0.5 min-[420px]:gap-1 overflow-hidden"
    >
      <!-- Left: Customizable Left Cluster + Budgeted Floating Ball Strip -->
      <nav
        class="flex items-center gap-0.5 shrink-0"
        :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
      >
        <ToolbarItemButton
          v-for="itemId in toolbarLayout.visibleLeftIds"
          :key="`left-${itemId}`"
          :item-id="itemId"
          :button-size-class="NAV_BTN_SIZE_CLASS"
          :surface-class="TOOLBAR_BTN_SURFACE_CLASS"
          :display-profile-name="displayProfileName"
          :profile-color="store.layout.profileColor"
          :show-profile-pill-label="toolbarLayout.showProfilePillLabel"
          :is-muted="store.layout.isMuted"
          :mute-visibility="muteVisibility"
          :always-on-top="store.layout.alwaysOnTop"
          :always-on-top-visibility="alwaysOnTopVisibility"
          :always-on-top-shortcut-label="alwaysOnTopShortcutLabel"
          :immersive-mode="Boolean(store.layout.immersiveMode)"
          :immersive-shortcut-label="immersiveShortcutLabel"
          :window-opacity="store.appSettings.windowOpacity"
          :top-chrome-expanded="Boolean(store.layout.topChromeTier && store.layout.topChromeTier > 0)"
          :is-dev-tools-open="store.layout.isDevToolsOpen"
          :copied-url-recently="copiedUrlRecently"
          :userscripts-toolbar-tip="userscriptsToolbarTip"
          :custom-extensions-toolbar-tip="customExtensionsToolbarTip"
          @back="goBack"
          @reload="reload"
          @hard-reload="hardReload"
          @reload-menu="openReloadMenu"
          @home="goHome"
          @companion="openCompanionWindow"
          @companion-menu="openCompanionMenu"
          @primary-extension-panel="store.openTarouView('WindowPanel')"
          @userscripts-menu="openUserscriptsMenu"
          @custom-extensions-menu="openCustomExtensionsMenu"
          @top-chrome-drawer="cycleTopChromeTier"
          @quick-sites="openQuickSitesFromEvent"
          @copy-url="handleCopyCurrentUrl"
          @profile-menu="openProfileMenu"
          @window-opacity-menu="openWindowOpacityMenu"
          @toggle-mute="toggleMute"
          @toggle-always-on-top="toggleAlwaysOnTop"
          @toggle-immersive="toggleImmersiveMode"
          @toggle-devtools="toggleDevTools"
        />

        <ToolbarFloatingBallStrip
          :state="store.floatingBallState"
          :language="store.appSettings.language"
          :button-size-class="NAV_BTN_SIZE_CLASS"
          :max-slots="toolbarLayout.floatingBallMaxSlots"
          @navigate="handleFloatingBallNavigate"
          @save="handleFloatingBallSave"
          @context-menu="store.popupFloatingBallToolbarContextMenu($event.ballId, $event.anchorX)"
          @overflow-menu="store.popupFloatingBallToolbarOverflowMenu($event.ballIds, $event.anchorX)"
        />
      </nav>

      <!-- Center: Guaranteed Native Draggable Spacer (or Inline Address Bar with Both-Side Drag Gutters) -->
      <template
        v-if="
          store.appSettings.addressBarVisible &&
          !addressBarExpanded &&
          !hasDedicatedAddressBarRow &&
          toolbarLayout.showInlineAddressBar
        "
      >
        <div
          data-testid="toolbar-drag-spacer-left"
          class="flex-1 min-w-[20px] h-full"
        />
        <div class="hidden min-[620px]:flex flex-[2] min-w-0 max-w-[360px] items-center overflow-hidden">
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
          class="titlebar-no-drag flex min-[620px]:hidden rounded-lg items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
          :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
          :title="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
          :aria-label="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
          @click="openAddressBar({ forceOverlay: true })"
          @contextmenu.prevent="openQuickSitesFromEvent"
        >
          <Globe class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
        <div
          data-testid="toolbar-drag-spacer-right"
          class="flex-1 min-w-[20px] h-full"
        />
      </template>
      <template
        v-else-if="
          store.appSettings.addressBarVisible &&
          !addressBarExpanded &&
          !hasDedicatedAddressBarRow &&
          toolbarLayout.showAddressTriggerButton
        "
      >
        <div
          data-testid="toolbar-drag-spacer-left"
          class="flex-1 h-full"
          :style="{ minWidth: `${Math.floor(toolbarLayout.minDragPx / 2)}px` }"
        />
        <button
          type="button"
          data-testid="toolbar-address-trigger"
          class="titlebar-no-drag flex rounded-lg items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
          :class="[NAV_BTN_SIZE_CLASS, TOOLBAR_BTN_SURFACE_CLASS]"
          :title="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
          :aria-label="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
          @click="openAddressBar({ forceOverlay: true })"
          @contextmenu.prevent="openQuickSitesFromEvent"
        >
          <Globe class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
        <div
          data-testid="toolbar-drag-spacer-right"
          class="flex-1 h-full"
          :style="{ minWidth: `${Math.ceil(toolbarLayout.minDragPx / 2)}px` }"
        />
      </template>
      <div
        v-else
        data-testid="toolbar-drag-spacer"
        class="flex-1 h-full"
        :style="{ minWidth: `${toolbarLayout.minDragPx}px` }"
      />

      <!-- Right: Transient Status Pills, Customizable Right Cluster, Locked More Menu & Panel Toggle -->
      <div
        class="flex items-center justify-end gap-0.5 min-[420px]:gap-1 min-w-0 shrink overflow-hidden"
        :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
      >
        <DownloadPill mode="toolbar" />

        <button
          v-if="hasVisibleUpdateBadge"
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

        <ToolbarItemButton
          v-for="itemId in toolbarLayout.visibleRightIds"
          :key="`right-${itemId}`"
          :item-id="itemId"
          :button-size-class="NAV_BTN_SIZE_CLASS"
          :surface-class="TOOLBAR_BTN_SURFACE_CLASS"
          :display-profile-name="displayProfileName"
          :profile-color="store.layout.profileColor"
          :show-profile-pill-label="toolbarLayout.showProfilePillLabel"
          :is-muted="store.layout.isMuted"
          :mute-visibility="muteVisibility"
          :always-on-top="store.layout.alwaysOnTop"
          :always-on-top-visibility="alwaysOnTopVisibility"
          :always-on-top-shortcut-label="alwaysOnTopShortcutLabel"
          :immersive-mode="Boolean(store.layout.immersiveMode)"
          :immersive-shortcut-label="immersiveShortcutLabel"
          :window-opacity="store.appSettings.windowOpacity"
          :top-chrome-expanded="Boolean(store.layout.topChromeTier && store.layout.topChromeTier > 0)"
          :is-dev-tools-open="store.layout.isDevToolsOpen"
          :copied-url-recently="copiedUrlRecently"
          :userscripts-toolbar-tip="userscriptsToolbarTip"
          :custom-extensions-toolbar-tip="customExtensionsToolbarTip"
          @back="goBack"
          @reload="reload"
          @hard-reload="hardReload"
          @reload-menu="openReloadMenu"
          @home="goHome"
          @companion="openCompanionWindow"
          @companion-menu="openCompanionMenu"
          @primary-extension-panel="store.openTarouView('WindowPanel')"
          @userscripts-menu="openUserscriptsMenu"
          @custom-extensions-menu="openCustomExtensionsMenu"
          @top-chrome-drawer="cycleTopChromeTier"
          @quick-sites="openQuickSitesFromEvent"
          @copy-url="handleCopyCurrentUrl"
          @profile-menu="openProfileMenu"
          @window-opacity-menu="openWindowOpacityMenu"
          @toggle-mute="toggleMute"
          @toggle-always-on-top="toggleAlwaysOnTop"
          @toggle-immersive="toggleImmersiveMode"
          @toggle-devtools="toggleDevTools"
        />

        <!-- Locked Overflow & More Tools Menu Anchor -->
        <button
          type="button"
          data-testid="toolbar-more-btn"
          :data-overflow-count="overflowCount"
          class="titlebar-no-drag relative w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="moreToolsTooltip"
          @click="openMoreMenu"
        >
          <Ellipsis class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span
            v-if="showMoreBlueDot"
            class="absolute top-0.5 right-0.5 min-[420px]:top-1 min-[420px]:right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
            :class="moreBlueDotClass"
          />
          <span
            v-else-if="overflowCount > 0"
            data-testid="toolbar-more-overflow-dot"
            class="absolute top-0.5 right-0.5 min-[420px]:top-1 min-[420px]:right-1 w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500"
          />
        </button>

        <!-- Tool Panel toggle (shown when user keeps it enabled and viewport > 290px) -->
        <button
          v-if="toolbarLayout.showPanelButton"
          type="button"
          data-testid="toolbar-item-panel"
          class="titlebar-no-drag h-5 w-5 min-[360px]:h-6 min-[360px]:w-6 min-[420px]:h-7 min-[420px]:w-7 rounded-lg border flex items-center justify-center gap-1 transition-all duration-150 cursor-pointer shrink-0 max-[290px]:hidden"
          :class="[
            toolbarLayout.showPanelLabel ? 'min-[500px]:w-auto min-[500px]:px-2' : '',
            !store.layout.rightCollapsed
              ? 'bg-slate-900/[0.07] dark:bg-white/[0.12] text-label-primary border-black/[0.08] dark:border-white/[0.14]'
              : `border-transparent text-label-secondary hover:text-label-primary ${TOOLBAR_BTN_SURFACE_CLASS}`,
          ]"
          :title="store.layout.rightCollapsed ? t('toolbar.expandPanelTip') : t('toolbar.collapsePanelTip')"
          @click="toggleRightCollapse"
        >
          <ExtensionIcon class="w-3.5 h-3.5 shrink-0" :stroke-width="1.75" />
          <span
            v-if="toolbarLayout.showPanelLabel"
            class="hidden min-[500px]:inline text-[11.5px] font-medium whitespace-nowrap"
          >{{ t('toolbar.panelLabel') }}</span>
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
