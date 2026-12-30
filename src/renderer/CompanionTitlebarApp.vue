<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  Globe,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-vue-next'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import { DEFAULT_TOP_BAR_OVERFLOW_MODE, sanitizeTopBarOverflowMode } from '@shared/bookmarks'
import { getHtmlLangForLanguage, normalizeAppLanguage, translate } from '@shared/i18n'
import { getAddressBarShortcutLabel, getAlwaysOnTopShortcutLabel } from '@shared/platform'
import {
  DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  DEFAULT_TOP_CHROME_ORDER,
  isTopChromeAddressRowVisible,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type AppTheme,
  type CompanionTitlebarAction,
  type CompanionTitlebarActionPayload,
  type CompanionTitlebarMaxButtonState,
  type CompanionTitlebarState,
  type TopChromeOrder,
  type TopChromeTier,
} from '@shared/types'
import { useTopChromePullHandle } from './composables/useTopChromePullHandle'
import { observeElementWidth } from './lib/observeElementWidth'
import {
  computeCompanionFloatingBallMaxSlots,
  estimateToolbarInnerWidth,
} from './lib/toolbarLayout'
import ToolbarAddressBar from './components/ui/ToolbarAddressBar.vue'
import ToolbarFloatingBallStrip from './components/ui/ToolbarFloatingBallStrip.vue'
import TopBookmarkStrip from './components/ui/TopBookmarkStrip.vue'
import WindowCaptionButtons from './components/ui/WindowCaptionButtons.vue'

const TOOLBAR_BTN_SURFACE_CLASS =
  'hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none'

const initialPlatform =
  (typeof window !== 'undefined' ? window.companionTitlebar?.platform : undefined) ?? 'win32'
const initialParams =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
const initialTheme: AppTheme = initialParams?.get('theme') === 'dark' ? 'dark' : 'light'
const initialLanguage = normalizeAppLanguage(initialParams?.get('lang'))

const state = ref<CompanionTitlebarState>({
  platform: initialPlatform,
  theme: initialTheme,
  language: initialLanguage,
  title: translate(initialLanguage, 'menus.companionWindow.title', {
    name: translate(initialLanguage, 'menus.companionWindow.defaultAccount'),
  }).replace(/^GBF\s+/i, ''),
  profileColor: '#38bdf8',
  isMuted: false,
  alwaysOnTop: false,
  isMaximized: false,
  isFullScreen: false,
  hasDesktopPageBarActive: false,
  currentUrl: '',
  gameEntry: 'web',
  addressBarVisible: false,
  addressBarSearchEngine: DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  isCurrentUrlQuickSite: false,
  topChromeTier: 0,
  topChromeOrder: DEFAULT_TOP_CHROME_ORDER,
  bookmarks: [],
  bookmarkTopBarOrder: [],
  bookmarkTopBarOverflowMode: DEFAULT_TOP_BAR_OVERFLOW_MODE,
  bookmarkFavicons: {},
})

const nativeMaxBtnHovered = ref(false)
const nativeMaxBtnActive = ref(false)
const addressBarExpanded = ref(false)
const inlineAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)
const overlayAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)
const rowAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)

const isMac = computed(() => state.value.platform === 'darwin')
const isMacWindowed = computed(() => isMac.value && !state.value.isFullScreen)
const companionInnerToolbarRef = ref<HTMLElement | null>(null)
const companionViewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1024)
const companionMeasuredInnerWidth = ref(0)
let stopCompanionWidthObserver: (() => void) | null = null

const companionMuteVisibility = computed(
  () => state.value.toolbarPrefs?.muteVisibility ?? 'when-active',
)
const companionAlwaysOnTopVisibility = computed(
  () => state.value.toolbarPrefs?.alwaysOnTopVisibility ?? 'when-active',
)
const showCompanionMuteButton = computed(
  () =>
    companionMuteVisibility.value === 'always' ||
    (companionMuteVisibility.value === 'when-active' && state.value.isMuted),
)
const showCompanionAlwaysOnTopButton = computed(
  () =>
    companionAlwaysOnTopVisibility.value === 'always' ||
    (companionAlwaysOnTopVisibility.value === 'when-active' && Boolean(state.value.alwaysOnTop)),
)
const showCompanionMoreBlueDot = computed(
  () =>
    Boolean(state.value.hasDesktopPageBarActive) ||
    (Boolean(state.value.isMuted) && companionMuteVisibility.value === 'hidden') ||
    (Boolean(state.value.alwaysOnTop) && companionAlwaysOnTopVisibility.value === 'hidden'),
)
const companionToolbarBallCount = computed(() =>
  state.value.windowKind !== 'external' && state.value.floatingBallState?.enabled
    ? (state.value.floatingBallState.balls ?? []).filter(
        (ball) => ball.enabled && ball.displayMode === 'toolbar',
      ).length
    : 0,
)
const companionFloatingBallMaxSlots = computed(() => {
  const innerWidth =
    companionMeasuredInnerWidth.value > 0
      ? companionMeasuredInnerWidth.value
      : estimateToolbarInnerWidth(companionViewportWidth.value, {
          isMac: isMac.value,
          isMacWindowed: isMacWindowed.value,
        })
  const rightButtonCount =
    1 +
    (showCompanionMuteButton.value ? 1 : 0) +
    (showCompanionAlwaysOnTopButton.value ? 1 : 0)
  return computeCompanionFloatingBallMaxSlots({
    innerWidth,
    viewportWidth: companionViewportWidth.value,
    ballCount: companionToolbarBallCount.value,
    rightButtonCount,
  })
})

function onCompanionWindowResize(): void {
  if (typeof window !== 'undefined') {
    companionViewportWidth.value = window.innerWidth
  }
}
const addressBarShortcutLabel = computed(() => getAddressBarShortcutLabel(state.value.platform))
const alwaysOnTopShortcutLabel = computed(() => getAlwaysOnTopShortcutLabel(state.value.platform))
const isExternalCurrentUrl = computed(() => isExternalBrowsingUrl(state.value.currentUrl))
const isTabbedExternalMode = computed(
  () =>
    state.value.windowKind === 'external' &&
    Array.isArray(state.value.tabs) &&
    state.value.tabs.length > 0,
)
const isPullHandleDisabled = computed(() => state.value.windowKind === 'external')
const effectiveTopChromeTier = computed<TopChromeTier>(() =>
  isPullHandleDisabled.value ? 0 : sanitizeTopChromeTier(state.value.topChromeTier),
)
const effectiveTopChromeOrder = computed<TopChromeOrder>(() =>
  sanitizeTopChromeOrder(state.value.topChromeOrder),
)
const isBookmarksFirstOrder = computed(() => effectiveTopChromeOrder.value === 'bookmarks-first')
const hasDedicatedAddressBarRow = computed(
  () =>
    !isPullHandleDisabled.value &&
    isTopChromeAddressRowVisible(effectiveTopChromeTier.value, effectiveTopChromeOrder.value),
)
const pendingRowAddressBarFocus = ref(false)

const {
  isDraggingHandle: isDraggingTopChromeHandle,
  slots: topChromeSlots,
  isMoving: isTopChromeMoving,
  showAddressSlot,
  showBookmarkSlot,
  addressInnerStyle,
  bookmarkInnerStyle,
  onHandlePointerDown: onTopChromeHandlePointerDown,
  onHandlePointerMove: onTopChromeHandlePointerMove,
  onHandlePointerUp: onTopChromeHandlePointerUp,
  onHandlePointerCancel: onTopChromeHandlePointerCancel,
  onHandleLostPointerCapture: onTopChromeHandleLostPointerCapture,
  onHandleDoubleClick: onTopChromeHandleDoubleClick,
} = useTopChromePullHandle({
  disabled: isPullHandleDisabled,
  tier: effectiveTopChromeTier,
  order: effectiveTopChromeOrder,
  onCommitTier: (tier) => {
    sendActionPayload({ action: 'setTopChromeTier', tier })
  },
  onPreviewExtraHeight: (extraHeight, options) => {
    sendActionPayload({
      action: 'topChromeDragPreview',
      extraHeight,
      ...(options?.animateBack ? { animateBack: true } : {}),
    })
  },
  hasMotionChannel: () => typeof window.companionTitlebar?.onTopChromeMotion === 'function',
  subscribeMotion: (cb) => window.companionTitlebar?.onTopChromeMotion?.(cb),
})

/**
 * Only ever a `data:image/...` URL may reach the `<img>`: the value crosses an IPC boundary and
 * the CSP allows `img-src 'self' data:`, so anything else is dropped rather than rendered.
 */
const safeFaviconUrl = computed(() => {
  if (!isExternalCurrentUrl.value) return null
  const raw = state.value.pageFaviconDataUrl
  return typeof raw === 'string' && raw.startsWith('data:image/') ? raw : null
})

const titleTooltipText = computed(() => state.value.titleTooltip || state.value.title)

function t(key: string, params?: Record<string, string | number>): string {
  return translate(state.value.language, key, params)
}

function applyState(next: CompanionTitlebarState | null | undefined): void {
  if (!next) return
  state.value = {
    ...next,
    alwaysOnTop: Boolean(next.alwaysOnTop),
    currentUrl: next.currentUrl ?? '',
    gameEntry: next.gameEntry ?? 'web',
    addressBarVisible: Boolean(next.addressBarVisible),
    addressBarSearchEngine: next.addressBarSearchEngine ?? DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
    isCurrentUrlQuickSite: Boolean(next.isCurrentUrlQuickSite),
    topChromeTier: sanitizeTopChromeTier(next.topChromeTier),
    topChromeOrder: sanitizeTopChromeOrder(next.topChromeOrder),
    bookmarks: Array.isArray(next.bookmarks) ? next.bookmarks : (state.value.bookmarks ?? []),
    bookmarkTopBarOrder: Array.isArray(next.bookmarkTopBarOrder)
      ? next.bookmarkTopBarOrder
      : Array.isArray(next.bookmarks)
        ? []
        : (state.value.bookmarkTopBarOrder ?? []),
    bookmarkTopBarOverflowMode:
      next.bookmarkTopBarOverflowMode !== undefined
        ? sanitizeTopBarOverflowMode(next.bookmarkTopBarOverflowMode)
        : (state.value.bookmarkTopBarOverflowMode ?? DEFAULT_TOP_BAR_OVERFLOW_MODE),
    bookmarkFavicons:
      next.bookmarkFavicons && typeof next.bookmarkFavicons === 'object'
        ? next.bookmarkFavicons
        : (state.value.bookmarkFavicons ?? {}),
    floatingBallState:
      next.windowKind === 'external'
        ? undefined
        : (next.floatingBallState ?? state.value.floatingBallState),
    toolbarPrefs: next.toolbarPrefs ?? state.value.toolbarPrefs,
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', next.theme === 'dark')
    document.documentElement.lang = getHtmlLangForLanguage(next.language)
    document.documentElement.classList.toggle('platform-mac', next.platform === 'darwin')
    document.documentElement.classList.toggle('platform-win', next.platform === 'win32')
  }
}

function sendActionPayload(payload: CompanionTitlebarActionPayload): void {
  window.companionTitlebar?.sendAction(payload)
}

function sendAction(
  action: CompanionTitlebarAction,
  anchorX?: number,
  url?: string,
  tabId?: string,
): void {
  sendActionPayload({
    action,
    ...(typeof anchorX === 'number' ? { anchorX } : {}),
    ...(typeof url === 'string' ? { url } : {}),
    ...(typeof tabId === 'string' ? { tabId } : {}),
  })
}

function openTabContextMenu(tabId: string, event: MouseEvent): void {
  const anchorX = Math.round(event.clientX)
  sendAction('popupTabContextMenu', anchorX, undefined, tabId)
}

watch(
  () => state.value.focusAddressBarSeq ?? 0,
  (seq, prevSeq) => {
    if (seq > 0 && seq !== prevSeq && isTabbedExternalMode.value) {
      void nextTick(() => {
        inlineAddressBarRef.value?.focusAndSelect()
      })
    }
  },
)

watch(hasDedicatedAddressBarRow, (expanded) => {
  if (expanded && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
  if (!expanded) {
    pendingRowAddressBarFocus.value = false
  }
})

watch(
  [showAddressSlot, rowAddressBarRef, isPullHandleDisabled],
  ([visible, barRef, disabled]) => {
    if (disabled) {
      pendingRowAddressBarFocus.value = false
      return
    }
    if (pendingRowAddressBarFocus.value && visible && barRef) {
      pendingRowAddressBarFocus.value = false
      barRef.focusAndSelect()
    }
  },
  { flush: 'post' },
)

function openAddressBar(options?: { forceOverlay?: boolean }): void {
  if (isTabbedExternalMode.value) {
    inlineAddressBarRef.value?.focusAndSelect()
    return
  }
  if (hasDedicatedAddressBarRow.value) {
    addressBarExpanded.value = false
    if (rowAddressBarRef.value) {
      pendingRowAddressBarFocus.value = false
      rowAddressBarRef.value.focusAndSelect()
    } else {
      pendingRowAddressBarFocus.value = true
    }
    return
  }
  const narrowWindow =
    typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 380
  if (!state.value.addressBarVisible || options?.forceOverlay || narrowWindow) {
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
  sendAction('navigate', undefined, url)
  sendAction('focusGame')
}

function handleAddressCancel(): void {
  addressBarExpanded.value = false
  sendAction('focusGame')
}

function handleAddressFocusChange(focused: boolean): void {
  if (!focused && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
}

function openMoreMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  sendAction('popupMenu', anchorX)
}

function openQuickSitesFromEvent(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  sendAction('popupQuickSites', anchorX)
}

function handleOverlayOpenQuickSites(anchorX: number): void {
  addressBarExpanded.value = false
  sendAction('popupQuickSites', anchorX)
}

let unsubscribeState: (() => void) | null = null
let unsubscribeMaxBtn: (() => void) | null = null
let unsubscribeFocusAddressBar: (() => void) | null = null
let receivedPushState = false
let receivedBookmarksFromPush = false
let receivedFloatingBallsFromPush = false
let isUnmounted = false

watch(
  companionInnerToolbarRef,
  (el) => {
    stopCompanionWidthObserver?.()
    stopCompanionWidthObserver = null
    if (!el) {
      companionMeasuredInnerWidth.value = 0
      return
    }
    stopCompanionWidthObserver = observeElementWidth(el, (width) => {
      companionMeasuredInnerWidth.value = width
    })
  },
  { flush: 'post' },
)

onMounted(() => {
  if (typeof window !== 'undefined') {
    companionViewportWidth.value = window.innerWidth
    window.addEventListener('resize', onCompanionWindowResize)
  }
  unsubscribeState =
    window.companionTitlebar?.onState?.((next) => {
      receivedPushState = true
      if (Array.isArray(next?.bookmarks)) {
        receivedBookmarksFromPush = true
      }
      if (next?.floatingBallState !== undefined) {
        receivedFloatingBallsFromPush = true
      }
      applyState(next)
    }) ?? null
  unsubscribeMaxBtn =
    window.companionTitlebar?.onMaxButtonState?.((btnState: CompanionTitlebarMaxButtonState) => {
      nativeMaxBtnHovered.value = Boolean(btnState?.hovered)
      nativeMaxBtnActive.value = Boolean(btnState?.active)
    }) ?? null
  unsubscribeFocusAddressBar =
    window.companionTitlebar?.onFocusAddressBar?.(() => {
      openAddressBar()
    }) ?? null
  void window.companionTitlebar
    ?.getState?.()
    .then((initial) => {
      if (isUnmounted || !initial) return
      if (!receivedPushState) {
        applyState(initial)
      } else {
        const patch: Partial<CompanionTitlebarState> = {}
        if (!receivedBookmarksFromPush && Array.isArray(initial.bookmarks)) {
          patch.bookmarks = initial.bookmarks
          patch.bookmarkTopBarOrder = Array.isArray(initial.bookmarkTopBarOrder)
            ? initial.bookmarkTopBarOrder
            : []
          patch.bookmarkTopBarOverflowMode =
            initial.bookmarkTopBarOverflowMode !== undefined
              ? sanitizeTopBarOverflowMode(initial.bookmarkTopBarOverflowMode)
              : (state.value.bookmarkTopBarOverflowMode ?? DEFAULT_TOP_BAR_OVERFLOW_MODE)
          patch.bookmarkFavicons =
            initial.bookmarkFavicons && typeof initial.bookmarkFavicons === 'object'
              ? initial.bookmarkFavicons
              : (state.value.bookmarkFavicons ?? {})
        }
        if (
          !receivedFloatingBallsFromPush &&
          state.value.windowKind !== 'external' &&
          initial.floatingBallState !== undefined
        ) {
          patch.floatingBallState = initial.floatingBallState
        }
        if (Object.keys(patch).length > 0) {
          state.value = {
            ...state.value,
            ...patch,
          }
        }
      }
    })
    .catch(() => {})
})

onBeforeUnmount(() => {
  isUnmounted = true
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', onCompanionWindowResize)
  }
  stopCompanionWidthObserver?.()
  stopCompanionWidthObserver = null
  unsubscribeState?.()
  unsubscribeState = null
  unsubscribeMaxBtn?.()
  unsubscribeMaxBtn = null
  unsubscribeFocusAddressBar?.()
  unsubscribeFocusAddressBar = null
})
</script>

<template>
  <header
    v-if="isTabbedExternalMode"
    data-testid="companion-external-chrome"
    class="relative h-[66px] w-full shrink-0 top-chrome-bar flex flex-col overflow-hidden select-none"
  >
    <!-- Row 1 (32px): Tab Strip + New Tab + Window Caption Buttons -->
    <div
      class="h-[32px] w-full titlebar-drag flex items-center justify-between gap-1 overflow-hidden hairline-b"
      :class="isMac ? (isMacWindowed ? 'pl-[76px] pr-2' : 'pl-2 pr-2') : 'pl-1.5 pr-0'"
    >
      <div
        data-testid="companion-tab-strip"
        role="tablist"
        class="flex-1 min-w-0 h-full flex items-center gap-1 overflow-x-auto no-scrollbar pr-1"
      >
        <div
          v-for="tab in state.tabs"
          :key="tab.id"
          data-testid="companion-tab"
          :data-active="tab.isActive ? 'true' : 'false'"
          role="tab"
          :aria-selected="tab.isActive"
          :title="tab.title"
          class="titlebar-no-drag group h-[24px] min-w-[92px] max-w-[176px] flex-1 basis-0 rounded-lg px-2 flex items-center gap-1.5 text-[12px] transition-colors cursor-pointer border"
          :class="
            tab.isActive
              ? 'bg-white/85 dark:bg-white/[0.12] text-label-primary border-black/[0.08] dark:border-white/[0.12] shadow-xs'
              : 'text-label-secondary border-transparent hover:bg-black/[0.05] dark:hover:bg-white/[0.06] hover:text-label-primary'
          "
          @click="sendAction('activateTab', undefined, undefined, tab.id)"
          @auxclick.middle="sendAction('closeTab', undefined, undefined, tab.id)"
          @contextmenu.prevent="openTabContextMenu(tab.id, $event)"
        >
          <Loader2
            v-if="tab.isLoading"
            class="w-3 h-3 shrink-0 animate-spin text-sys-blue"
            :stroke-width="2"
          />
          <img
            v-else-if="tab.faviconUrl && tab.faviconUrl.startsWith('data:image/')"
            :src="tab.faviconUrl"
            alt=""
            draggable="false"
            class="w-3.5 h-3.5 rounded-[3px] object-contain shrink-0 pointer-events-none"
          />
          <Globe
            v-else
            class="w-3 h-3 shrink-0 text-label-tertiary"
            :stroke-width="1.75"
          />
          <span class="truncate flex-1 min-w-0 font-medium leading-none">{{ tab.title }}</span>
          <button
            type="button"
            data-testid="companion-tab-close"
            class="w-4 h-4 rounded flex items-center justify-center shrink-0 text-label-tertiary hover:text-label-primary hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-opacity"
            :class="tab.isActive ? 'opacity-80 hover:opacity-100' : 'opacity-0 group-hover:opacity-80 hover:!opacity-100'"
            :title="t('menus.companionWindow.closeTab')"
            :aria-label="t('menus.companionWindow.closeTab')"
            @click.stop="sendAction('closeTab', undefined, undefined, tab.id)"
          >
            <X class="w-2.5 h-2.5" :stroke-width="2" />
          </button>
        </div>

        <button
          type="button"
          data-testid="companion-new-tab-btn"
          class="titlebar-no-drag w-6 h-6 rounded-lg flex items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :disabled="state.canOpenNewTab === false"
          :title="t('menus.companionWindow.newTab')"
          :aria-label="t('menus.companionWindow.newTab')"
          @click="sendAction('newTab')"
        >
          <Plus class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
      </div>

      <WindowCaptionButtons
        v-if="!isMac"
        :is-maximized="state.isMaximized"
        :native-max-hovered="nativeMaxBtnHovered"
        :native-max-active="nativeMaxBtnActive"
        :minimize-title="t('toolbar.windowMinimize')"
        :maximize-title="t('toolbar.windowMaximize')"
        :restore-title="t('toolbar.windowRestore')"
        :close-title="t('toolbar.windowClose')"
        @minimize="sendAction('minimize')"
        @toggle-maximize="sendAction('toggleMaximize')"
        @close="sendAction('close')"
      />
    </div>

    <!-- Row 2 (34px): Back / Forward / Reload + Persistent Address Bar + Tools -->
    <div class="h-[34px] w-full px-1.5 titlebar-no-drag flex items-center gap-1">
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          class="w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all cursor-pointer"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('menus.companionWindow.back')"
          :aria-label="t('menus.companionWindow.back')"
          @click="sendAction('back')"
        >
          <ArrowLeft class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
        <button
          type="button"
          data-testid="companion-forward-btn"
          class="w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :disabled="state.canGoForward === false"
          :title="t('menus.companionWindow.forward')"
          :aria-label="t('menus.companionWindow.forward')"
          @click="sendAction('forward')"
        >
          <ArrowRight class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
        <button
          type="button"
          class="w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all cursor-pointer"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('menus.companionWindow.reloadTipWithHard')"
          :aria-label="t('menus.companionWindow.reload')"
          @click="sendAction($event.shiftKey ? 'hardReload' : 'reload')"
        >
          <RefreshCw class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
      </div>

      <div class="flex-1 min-w-0 flex items-center">
        <ToolbarAddressBar
          ref="inlineAddressBarRef"
          mode="inline"
          :current-url="state.currentUrl"
          :game-entry="state.gameEntry"
          :search-engine="state.addressBarSearchEngine"
          :language="state.language"
          :platform="state.platform"
          show-quick-sites-trigger
          show-quick-site-star
          :is-quick-site="state.isCurrentUrlQuickSite"
          @navigate="handleAddressNavigate"
          @open-quick-sites="(x) => sendAction('popupQuickSites', x)"
          @toggle-quick-site="sendAction('toggleQuickSite')"
          @cancel="handleAddressCancel"
          @focus-change="handleAddressFocusChange"
        />
      </div>

      <div class="flex items-center gap-0.5 shrink-0">
        <button
          v-if="showCompanionMuteButton"
          type="button"
          class="flex w-7 h-7 rounded-lg items-center justify-center transition-all cursor-pointer shrink-0"
          :class="
            state.isMuted
              ? 'bg-sys-amberBg text-sys-amber border border-amber-500/20'
              : `text-label-secondary hover:text-label-primary ${TOOLBAR_BTN_SURFACE_CLASS}`
          "
          :title="state.isMuted ? t('menus.companionWindow.unmute') : t('menus.companionWindow.mute')"
          :aria-label="state.isMuted ? t('menus.companionWindow.unmute') : t('menus.companionWindow.mute')"
          :aria-pressed="state.isMuted"
          @click="sendAction('toggleMute')"
        >
          <VolumeX v-if="state.isMuted" class="w-3.5 h-3.5" :stroke-width="1.75" />
          <Volume2 v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
        <button
          v-if="showCompanionAlwaysOnTopButton"
          type="button"
          class="flex w-7 h-7 rounded-lg items-center justify-center transition-all cursor-pointer shrink-0"
          :class="
            state.alwaysOnTop
              ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
              : `text-label-secondary hover:text-sys-blue ${TOOLBAR_BTN_SURFACE_CLASS}`
          "
          :title="
            state.alwaysOnTop
              ? t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })
              : t('toolbar.pinWindowTip', { shortcut: alwaysOnTopShortcutLabel })
          "
          :aria-label="
            state.alwaysOnTop
              ? t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })
              : t('toolbar.pinWindowTip', { shortcut: alwaysOnTopShortcutLabel })
          "
          :aria-pressed="Boolean(state.alwaysOnTop)"
          @click="sendAction('toggleAlwaysOnTop')"
        >
          <Pin class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>
        <button
          type="button"
          class="relative w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all cursor-pointer shrink-0"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('toolbar.moreToolsTip')"
          :aria-label="t('toolbar.moreToolsTip')"
          @click="openMoreMenu"
        >
          <Ellipsis class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span
            v-if="showCompanionMoreBlueDot"
            data-testid="companion-more-blue-dot"
            class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
          />
        </button>
      </div>
    </div>
  </header>

  <div
    v-else
    data-testid="companion-top-chrome-stack"
    class="relative w-full shrink-0 flex flex-col transition-shadow duration-200"
    :class="
      isTopChromeMoving
        ? 'shadow-[0_4px_12px_-6px_rgba(15,23,42,0.18)] dark:shadow-[0_6px_16px_-6px_rgba(0,0,0,0.48)]'
        : ''
    "
  >
    <header
      class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between gap-1 overflow-hidden select-none"
      :class="[
        isMac ? (isMacWindowed ? 'pl-[76px] pr-2' : 'pl-2 pr-2') : 'pl-1 pr-0',
        showAddressSlot || showBookmarkSlot ? '!border-b-0' : '',
      ]"
    >
    <div
      ref="companionInnerToolbarRef"
      class="relative flex-1 min-w-0 h-full flex items-center justify-between gap-1 overflow-hidden"
    >
      <div
        class="flex items-center gap-0.5 min-w-0 flex-1"
        :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
      >
        <button
          type="button"
          class="titlebar-no-drag w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('menus.companionWindow.back')"
          :aria-label="t('menus.companionWindow.back')"
          @click="sendAction('back')"
        >
          <ArrowLeft class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <button
          type="button"
          class="titlebar-no-drag w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('menus.companionWindow.reloadTipWithHard')"
          :aria-label="t('menus.companionWindow.reload')"
          @click="sendAction($event.shiftKey ? 'hardReload' : 'reload')"
        >
          <RefreshCw class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <ToolbarFloatingBallStrip
          v-if="state.windowKind !== 'external'"
          :state="state.floatingBallState"
          :language="state.language"
          compact
          :max-slots="companionFloatingBallMaxSlots"
          button-size-class="w-6 h-6 min-[420px]:w-7 min-[420px]:h-7"
          @navigate="(ballId) => sendActionPayload({ action: 'floatingBallNavigate', ballId })"
          @save="(ballId) => sendActionPayload({ action: 'floatingBallSave', ballId })"
          @context-menu="
            (payload) =>
              sendActionPayload({
                action: 'floatingBallContextMenu',
                ballId: payload.ballId,
                anchorX: payload.anchorX,
              })
          "
          @overflow-menu="
            (payload) =>
              sendActionPayload({
                action: 'floatingBallOverflowMenu',
                ballIds: payload.ballIds,
                anchorX: payload.anchorX,
              })
          "
        />

        <div class="min-w-[44px] h-full flex items-center gap-1.5 ml-0.5 flex-1">
          <!-- Identity slot: account colour dot on GBF-family pages, the site icon on external
               pages. Kept outside `titlebar-no-drag` so the whole cluster stays draggable. -->
          <template v-if="isExternalCurrentUrl">
            <img
              v-if="safeFaviconUrl"
              data-testid="companion-page-favicon"
              :src="safeFaviconUrl"
              alt=""
              draggable="false"
              class="w-4 h-4 rounded-[3px] object-contain shrink-0 pointer-events-none"
            />
            <Globe
              v-else
              data-testid="companion-page-favicon-fallback"
              class="w-3.5 h-3.5 text-label-tertiary shrink-0"
              :class="
                state.addressBarVisible && !addressBarExpanded && !hasDedicatedAddressBarRow
                  ? 'hidden min-[380px]:block'
                  : ''
              "
              :stroke-width="1.75"
            />
          </template>
          <span
            v-else
            class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
            :style="{ backgroundColor: state.profileColor || '#38bdf8' }"
          />
          <template v-if="state.addressBarVisible && !addressBarExpanded && !hasDedicatedAddressBarRow">
            <!-- Wide external windows show `[icon] page title` left of the inline address bar;
                 below 640px the text yields so the address bar keeps usable width. -->
            <span
              v-if="isExternalCurrentUrl"
              data-testid="companion-window-title"
              class="hidden min-[640px]:inline truncate text-[12px] font-medium text-label-primary max-w-[180px] min-[820px]:max-w-[280px] shrink-0 mr-1"
              :title="titleTooltipText"
            >
              {{ state.title }}
            </span>
            <div
              class="hidden min-[380px]:flex flex-1 min-w-0 items-center"
              :class="isExternalCurrentUrl ? 'max-w-[460px]' : ''"
            >
              <ToolbarAddressBar
                ref="inlineAddressBarRef"
                mode="inline"
                :current-url="state.currentUrl"
                :game-entry="state.gameEntry"
                :search-engine="state.addressBarSearchEngine"
                :language="state.language"
                :platform="state.platform"
                show-quick-sites-trigger
                :show-quick-site-star="isExternalCurrentUrl"
                :is-quick-site="state.isCurrentUrlQuickSite"
                @navigate="handleAddressNavigate"
                @open-quick-sites="(x) => sendAction('popupQuickSites', x)"
                @toggle-quick-site="sendAction('toggleQuickSite')"
                @cancel="handleAddressCancel"
                @focus-change="handleAddressFocusChange"
              />
            </div>
            <button
              type="button"
              data-testid="companion-address-trigger"
              class="titlebar-no-drag flex min-[380px]:hidden w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
              :class="TOOLBAR_BTN_SURFACE_CLASS"
              :title="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
              :aria-label="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
              @click="openAddressBar({ forceOverlay: true })"
              @contextmenu.prevent="openQuickSitesFromEvent"
            >
              <Globe class="w-3.5 h-3.5" :stroke-width="1.75" />
            </button>
          </template>
          <span
            v-else
            data-testid="companion-window-title"
            class="truncate text-[12px] font-medium"
            :class="isExternalCurrentUrl ? 'text-label-primary' : 'text-label-secondary'"
            :title="titleTooltipText"
          >
            {{ state.title }}
          </span>
        </div>
      </div>

      <div
        class="flex items-center justify-end gap-0.5 shrink-0"
        :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
      >
        <button
          v-if="showCompanionMuteButton"
          type="button"
          class="titlebar-no-drag flex w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg items-center justify-center transition-all duration-150 cursor-pointer shrink-0"
          :class="
            state.isMuted
              ? 'bg-sys-amberBg text-sys-amber border border-amber-500/20'
              : `text-label-secondary hover:text-label-primary ${TOOLBAR_BTN_SURFACE_CLASS}`
          "
          :title="state.isMuted ? t('menus.companionWindow.unmute') : t('menus.companionWindow.mute')"
          :aria-label="state.isMuted ? t('menus.companionWindow.unmute') : t('menus.companionWindow.mute')"
          :aria-pressed="state.isMuted"
          @click="sendAction('toggleMute')"
        >
          <VolumeX v-if="state.isMuted" class="w-3.5 h-3.5" :stroke-width="1.75" />
          <Volume2 v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <button
          v-if="showCompanionAlwaysOnTopButton"
          type="button"
          class="titlebar-no-drag flex w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg items-center justify-center transition-all duration-150 cursor-pointer shrink-0"
          :class="
            state.alwaysOnTop
              ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
              : `text-label-secondary hover:text-sys-blue ${TOOLBAR_BTN_SURFACE_CLASS}`
          "
          :title="
            state.alwaysOnTop
              ? t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })
              : t('toolbar.pinWindowTip', { shortcut: alwaysOnTopShortcutLabel })
          "
          :aria-label="
            state.alwaysOnTop
              ? t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })
              : t('toolbar.pinWindowTip', { shortcut: alwaysOnTopShortcutLabel })
          "
          :aria-pressed="Boolean(state.alwaysOnTop)"
          @click="sendAction('toggleAlwaysOnTop')"
        >
          <Pin class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <button
          type="button"
          data-testid="companion-more-btn"
          class="titlebar-no-drag relative w-6 h-6 min-[420px]:w-7 min-[420px]:h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('toolbar.moreToolsTip')"
          :aria-label="t('toolbar.moreToolsTip')"
          @click="openMoreMenu"
        >
          <Ellipsis class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span
            v-if="showCompanionMoreBlueDot"
            data-testid="companion-more-blue-dot"
            class="absolute top-0.5 right-0.5 min-[420px]:top-1 min-[420px]:right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
          />
        </button>
      </div>
      <ToolbarAddressBar
        v-if="addressBarExpanded"
        ref="overlayAddressBarRef"
        mode="overlay"
        :current-url="state.currentUrl"
        :game-entry="state.gameEntry"
        :search-engine="state.addressBarSearchEngine"
        :language="state.language"
        :platform="state.platform"
        show-quick-sites-trigger
        :show-quick-site-star="isExternalCurrentUrl"
        :is-quick-site="state.isCurrentUrlQuickSite"
        @navigate="handleAddressNavigate"
        @open-quick-sites="handleOverlayOpenQuickSites"
        @toggle-quick-site="sendAction('toggleQuickSite')"
        @cancel="handleAddressCancel"
        @focus-change="handleAddressFocusChange"
      />
    </div>

    <div
      v-if="!isMac"
      class="w-px h-3.5 shrink-0 bg-black/[0.10] dark:bg-white/[0.14] max-[320px]:hidden"
      aria-hidden="true"
    />

    <WindowCaptionButtons
      v-if="!isMac"
      :is-maximized="state.isMaximized"
      :native-max-hovered="nativeMaxBtnHovered"
      :native-max-active="nativeMaxBtnActive"
      :minimize-title="t('toolbar.windowMinimize')"
      :maximize-title="t('toolbar.windowMaximize')"
      :restore-title="t('toolbar.windowRestore')"
      :close-title="t('toolbar.windowClose')"
      @minimize="sendAction('minimize')"
      @toggle-maximize="sendAction('toggleMaximize')"
      @close="sendAction('close')"
    />
  </header>

    <template v-if="isBookmarksFirstOrder">
      <div
        v-if="showBookmarkSlot"
        data-testid="top-bookmark-bar-slot"
        class="w-full shrink-0 overflow-hidden"
        :style="{ height: `${topChromeSlots.bookmarkHeight}px` }"
      >
        <div class="w-full" :style="bookmarkInnerStyle">
          <TopBookmarkStrip
            :bookmarks="state.bookmarks ?? []"
            :top-bar-order="state.bookmarkTopBarOrder"
            :overflow-mode="state.bookmarkTopBarOverflowMode"
            :favicons="state.bookmarkFavicons"
            :language="state.language"
            :has-row-below="showAddressSlot"
            :empty-label="t('toolbar.bookmarkBarEmpty')"
            :all-hidden-label="t('toolbar.bookmarkBarAllHidden')"
            :manage-label="t('toolbar.bookmarkBarManage')"
            :more-tip="t('toolbar.bookmarkBarMoreTip')"
            @activate="sendActionPayload({ action: 'activateBookmark', bookmarkIndex: $event })"
            @open-in-companion="
              sendActionPayload({ action: 'openBookmarkInCompanion', bookmarkIndex: $event })
            "
            @reorder="
              sendActionPayload({
                action: 'reorderTopBarBookmark',
                bookmarkIndex: $event.fromIndex,
                targetPosition: $event.toPosition,
              })
            "
            @popup-folder="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'folder',
                ...$event,
              })
            "
            @popup-context="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'context',
                ...$event,
              })
            "
            @popup-overflow="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'overflow',
                anchorX: $event.anchorX,
                overflowBookmarkIndices: $event.bookmarkIndices,
              })
            "
            @popup-bar="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'bar',
                ...$event,
              })
            "
            @popup-all="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'all',
                ...$event,
              })
            "
            @prewarm-overflow="sendAction('prewarmBookmarkOverflow')"
            @overflow-change="
              sendActionPayload({
                action: 'syncBookmarkOverflow',
                overflowBookmarkIndices: $event,
              })
            "
            @open-manager="sendAction('openBookmarkManager')"
          />
        </div>
      </div>
      <div
        v-if="showAddressSlot"
        data-testid="top-address-bar-slot"
        class="w-full shrink-0 overflow-hidden"
        :style="{ height: `${topChromeSlots.addressHeight}px` }"
      >
        <div class="w-full" :style="addressInnerStyle">
          <div
            data-testid="top-address-bar"
            class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-no-drag flex items-center px-2 select-none"
          >
            <ToolbarAddressBar
              ref="rowAddressBarRef"
              mode="inline"
              :current-url="state.currentUrl"
              :game-entry="state.gameEntry"
              :search-engine="state.addressBarSearchEngine"
              :language="state.language"
              :platform="state.platform"
              show-quick-sites-trigger
              :show-quick-site-star="isExternalCurrentUrl"
              :is-quick-site="state.isCurrentUrlQuickSite"
              @navigate="handleAddressNavigate"
              @open-quick-sites="(x) => sendAction('popupQuickSites', x)"
              @toggle-quick-site="sendAction('toggleQuickSite')"
              @cancel="handleAddressCancel"
              @focus-change="handleAddressFocusChange"
            />
          </div>
        </div>
      </div>
    </template>
    <template v-else>
      <div
        v-if="showAddressSlot"
        data-testid="top-address-bar-slot"
        class="w-full shrink-0 overflow-hidden"
        :style="{ height: `${topChromeSlots.addressHeight}px` }"
      >
        <div class="w-full" :style="addressInnerStyle">
          <div
            data-testid="top-address-bar"
            class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-no-drag flex items-center px-2 select-none"
            :class="showBookmarkSlot ? '!border-b-0' : ''"
          >
            <ToolbarAddressBar
              ref="rowAddressBarRef"
              mode="inline"
              :current-url="state.currentUrl"
              :game-entry="state.gameEntry"
              :search-engine="state.addressBarSearchEngine"
              :language="state.language"
              :platform="state.platform"
              show-quick-sites-trigger
              :show-quick-site-star="isExternalCurrentUrl"
              :is-quick-site="state.isCurrentUrlQuickSite"
              @navigate="handleAddressNavigate"
              @open-quick-sites="(x) => sendAction('popupQuickSites', x)"
              @toggle-quick-site="sendAction('toggleQuickSite')"
              @cancel="handleAddressCancel"
              @focus-change="handleAddressFocusChange"
            />
          </div>
        </div>
      </div>
      <div
        v-if="showBookmarkSlot"
        data-testid="top-bookmark-bar-slot"
        class="w-full shrink-0 overflow-hidden"
        :style="{ height: `${topChromeSlots.bookmarkHeight}px` }"
      >
        <div class="w-full" :style="bookmarkInnerStyle">
          <TopBookmarkStrip
            :bookmarks="state.bookmarks ?? []"
            :top-bar-order="state.bookmarkTopBarOrder"
            :overflow-mode="state.bookmarkTopBarOverflowMode"
            :favicons="state.bookmarkFavicons"
            :language="state.language"
            :has-row-below="false"
            :empty-label="t('toolbar.bookmarkBarEmpty')"
            :all-hidden-label="t('toolbar.bookmarkBarAllHidden')"
            :manage-label="t('toolbar.bookmarkBarManage')"
            :more-tip="t('toolbar.bookmarkBarMoreTip')"
            @activate="sendActionPayload({ action: 'activateBookmark', bookmarkIndex: $event })"
            @open-in-companion="
              sendActionPayload({ action: 'openBookmarkInCompanion', bookmarkIndex: $event })
            "
            @reorder="
              sendActionPayload({
                action: 'reorderTopBarBookmark',
                bookmarkIndex: $event.fromIndex,
                targetPosition: $event.toPosition,
              })
            "
            @popup-folder="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'folder',
                ...$event,
              })
            "
            @popup-context="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'context',
                ...$event,
              })
            "
            @popup-overflow="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'overflow',
                anchorX: $event.anchorX,
                overflowBookmarkIndices: $event.bookmarkIndices,
              })
            "
            @popup-bar="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'bar',
                ...$event,
              })
            "
            @popup-all="
              sendActionPayload({
                action: 'popupBookmarkMenu',
                bookmarkMenuMode: 'all',
                ...$event,
              })
            "
            @prewarm-overflow="sendAction('prewarmBookmarkOverflow')"
            @overflow-change="
              sendActionPayload({
                action: 'syncBookmarkOverflow',
                overflowBookmarkIndices: $event,
              })
            "
            @open-manager="sendAction('openBookmarkManager')"
          />
        </div>
      </div>
    </template>

    <div
      v-if="!isPullHandleDisabled"
      role="separator"
      aria-orientation="horizontal"
      data-testid="companion-top-chrome-pull-handle"
      :aria-label="t('toolbar.topChromePullHandleTip')"
      :title="t('toolbar.topChromePullHandleTip')"
      class="group absolute left-0 right-0 bottom-0 h-[5px] z-30 cursor-row-resize titlebar-no-drag select-none touch-none flex items-end justify-center"
      @pointerdown="onTopChromeHandlePointerDown"
      @pointermove="onTopChromeHandlePointerMove"
      @pointerup="onTopChromeHandlePointerUp"
      @pointercancel="onTopChromeHandlePointerCancel"
      @lostpointercapture="onTopChromeHandleLostPointerCapture"
      @dblclick="onTopChromeHandleDoubleClick"
    >
      <div
        class="h-[2.5px] rounded-full transition-all duration-150 mb-[0.5px]"
        :class="
          isDraggingTopChromeHandle
            ? 'w-12 bg-sky-500/85 opacity-100'
            : 'w-8 bg-slate-500/40 dark:bg-slate-300/40 opacity-0 group-hover:opacity-100'
        "
      />
    </div>
  </div>
</template>
