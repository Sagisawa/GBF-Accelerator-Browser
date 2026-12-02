<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Component,
} from 'vue'
import {
  AlertCircle,
  Bookmark,
  CircleDot,
  Ellipsis,
  ExternalLink,
  Home,
  Loader2,
  MousePointer2,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-vue-next'
import { getGameEntryUrl, type ActiveRightTab } from '@shared/types'
import { useI18n } from './i18n'
import { useShellStore } from './stores/shellStore'
import { computeTabOverflow } from './lib/tabOverflow'
import TarouDogIcon from './components/ui/TarouDogIcon.vue'
import UiBadge from './components/ui/UiBadge.vue'
import UiButton from './components/ui/UiButton.vue'
import UiInsetPanel from './components/ui/UiInsetPanel.vue'
import UiThemeToggle from './components/ui/UiThemeToggle.vue'
import TarouHostPanel from './views/TarouHostPanel.vue'
import TopToolbar from './views/TopToolbar.vue'

const AcceleratorTab = defineAsyncComponent(() => import('./views/AcceleratorTab.vue'))
const AccountsTab = defineAsyncComponent(() => import('./views/AccountsTab.vue'))
const BookmarksTab = defineAsyncComponent(() => import('./views/BookmarksTab.vue'))
const ExperimentalTab = defineAsyncComponent(() => import('./views/ExperimentalTab.vue'))
const FloatingBallSettingsPanel = defineAsyncComponent(
  () => import('./views/FloatingBallSettingsPanel.vue'),
)
const SettingsTab = defineAsyncComponent(() => import('./views/SettingsTab.vue'))
const OnboardingOverlay = defineAsyncComponent(() => import('./components/OnboardingOverlay.vue'))

const store = useShellStore()
const { t } = useI18n()

const isMacOverlay = computed(() => store.appMeta.platform === 'darwin')
const isCenterCovered = computed(
  () =>
    Boolean(store.layout.gameLoadError) ||
    Boolean(store.layout.isStarting) ||
    (store.appSettingsLoaded && !store.appSettings.onboardingCompleted) ||
    Boolean(store.layout.isDragging),
)
const mainSlotRef = ref<HTMLElement | null>(null)
const mainSlotWidth = ref(0)
let mainSlotResizeObserver: ResizeObserver | null = null

const leftGutterPx = computed(() => {
  const holeW = store.layout.gameHoleWidth
  if (typeof holeW !== 'number' || holeW <= 0 || mainSlotWidth.value <= 0) {
    return 0
  }
  const clipW = Math.max(1, Math.min(mainSlotWidth.value, holeW))
  return Math.max(0, Math.floor((mainSlotWidth.value - clipW) / 2))
})

const centerHoleStyle = computed<Record<string, string>>(() => {
  const holeW = store.layout.gameHoleWidth
  if (typeof holeW !== 'number' || holeW <= 0) {
    return { flex: '1 1 0%' } as Record<string, string>
  }
  const clipW =
    mainSlotWidth.value > 0 ? Math.max(1, Math.min(mainSlotWidth.value, holeW)) : holeW
  return { width: `${clipW}px` } as Record<string, string>
})

watch(
  isMacOverlay,
  (enabled) => {
    document.documentElement.classList.toggle('mac-overlay', enabled)
  },
  { immediate: true },
)

watch(
  mainSlotRef,
  (el) => {
    mainSlotResizeObserver?.disconnect()
    mainSlotResizeObserver = null
    if (!el) {
      mainSlotWidth.value = 0
      return
    }
    mainSlotWidth.value = el.clientWidth
    if (typeof ResizeObserver !== 'undefined') {
      mainSlotResizeObserver = new ResizeObserver(() => {
        mainSlotWidth.value = el.clientWidth
      })
      mainSlotResizeObserver.observe(el)
    }
  },
  { flush: 'post' },
)

const DEFAULT_RIGHT_WIDTH = 400
const MIN_RIGHT_WIDTH = 280
const MAX_RIGHT_WIDTH = 760
const draggingRightWidth = ref<number | null>(null)
const isResizingRightPane = ref(false)
let activeResizePointerId: number | null = null

const effectiveRightWidth = computed(() => draggingRightWidth.value ?? store.layout.rightWidth)

function clampRightPaneWidth(rawWidth: number): number {
  return Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, rawWidth)))
}

function updateRightWidthFromClientX(clientX: number): void {
  draggingRightWidth.value = clampRightPaneWidth(window.innerWidth - clientX)
}

function onSplitterPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || store.layout.rightCollapsed) return
  e.preventDefault()
  const target = e.currentTarget as HTMLElement | null
  activeResizePointerId = e.pointerId
  isResizingRightPane.value = true
  const startWidth = clampRightPaneWidth(store.layout.rightWidth)
  draggingRightWidth.value = startWidth
  target?.setPointerCapture?.(e.pointerId)
  void store.setRightWidthAsync(startWidth, { dragging: true })
}

function onSplitterPointerMove(e: PointerEvent): void {
  if (!isResizingRightPane.value || activeResizePointerId !== e.pointerId) return
  updateRightWidthFromClientX(e.clientX)
}

async function finishRightPaneResize(commit: boolean): Promise<void> {
  if (!isResizingRightPane.value) return
  const targetWidth = draggingRightWidth.value
  const fallbackWidth = clampRightPaneWidth(store.layout.rightWidth)
  isResizingRightPane.value = false
  activeResizePointerId = null
  draggingRightWidth.value = null
  const finalWidth = commit && typeof targetWidth === 'number' ? targetWidth : fallbackWidth
  await store.setRightWidthAsync(finalWidth, { dragging: false })
}

function onSplitterPointerUp(e: PointerEvent): void {
  if (!isResizingRightPane.value || activeResizePointerId !== e.pointerId) return
  const target = e.currentTarget as HTMLElement | null
  if (target?.hasPointerCapture?.(e.pointerId)) {
    target.releasePointerCapture(e.pointerId)
  }
  updateRightWidthFromClientX(e.clientX)
  void finishRightPaneResize(true)
}

function onSplitterPointerCancel(e: PointerEvent): void {
  if (!isResizingRightPane.value || activeResizePointerId !== e.pointerId) return
  void finishRightPaneResize(false)
}

function resetRightPaneWidth(): void {
  void store.setRightWidthAsync(DEFAULT_RIGHT_WIDTH)
}

function onWindowBlurForResize(): void {
  if (isResizingRightPane.value) {
    void finishRightPaneResize(true)
  }
}
const hasTarouHeaderActions = computed(
  () => store.layout.activeTab === 'tarou' && store.tarouStatus.loaded,
)
const compactBaseThreshold = computed(() => (store.appSettings.language === 'zh' ? 485 : 560))
const isCompactTabs = computed(
  () =>
    effectiveRightWidth.value <
    (hasTarouHeaderActions.value ? compactBaseThreshold.value + 115 : compactBaseThreshold.value),
)

const tabNavRef = ref<HTMLElement | null>(null)
const tabButtonRefs: Partial<Record<ActiveRightTab, HTMLButtonElement | null>> = {}
const tabIndicator = ref<{ x: number; width: number; ready: boolean; animate: boolean }>({
  x: 0,
  width: 0,
  ready: false,
  animate: false,
})
let tabResizeObserver: ResizeObserver | null = null

function setTabButtonRef(id: ActiveRightTab, el: unknown): void {
  tabButtonRefs[id] = el instanceof HTMLButtonElement ? el : null
}

function updateTabIndicator(animate: boolean): void {
  const nav = tabNavRef.value
  const btn = tabButtonRefs[store.layout.activeTab]
  if (!nav || !btn || btn.offsetWidth <= 0) {
    tabIndicator.value = { x: 0, width: 0, ready: false, animate: false }
    return
  }
  const shouldAnimate = animate && tabIndicator.value.ready
  tabIndicator.value = {
    x: btn.offsetLeft,
    width: btn.offsetWidth,
    ready: true,
    animate: shouldAnimate,
  }
}

watch(
  tabNavRef,
  async (nav) => {
    tabResizeObserver?.disconnect()
    tabResizeObserver = null
    if (!nav) {
      tabIndicator.value = { x: 0, width: 0, ready: false, animate: false }
      return
    }
    if (typeof ResizeObserver !== 'undefined') {
      tabResizeObserver = new ResizeObserver(() => {
        updateTabIndicator(false)
      })
      tabResizeObserver.observe(nav)
    }
    await nextTick()
    updateTabIndicator(false)
  },
  { flush: 'post' },
)

watch(
  [
    () => store.layout.activeTab,
    isCompactTabs,
    () => store.tarouStatus.badgeText,
    () => store.appSettings.language,
  ],
  async () => {
    await nextTick()
    updateTabIndicator(true)
  },
  { flush: 'post' },
)

const RIGHT_TABS = computed<
  ReadonlyArray<{
    id: ActiveRightTab
    label: string
    title: string
    icon: Component
  }>
>(() => [
  { id: 'tarou', label: t('tabs.tarou'), title: t('tabs.tarouTitle'), icon: TarouDogIcon },
  {
    id: 'accelerator',
    label: t('tabs.accelerator'),
    title: t('tabs.acceleratorTitle'),
    icon: Zap,
  },
  { id: 'bookmarks', label: t('tabs.bookmarks'), title: t('tabs.bookmarksTitle'), icon: Bookmark },
  {
    id: 'floatingBall',
    label: t('tabs.floatingBall'),
    title: t('tabs.floatingBallTitle'),
    icon: CircleDot,
  },
  {
    id: 'settings',
    label: t('tabs.gestures'),
    title: t('tabs.gesturesTitle'),
    icon: MousePointer2,
  },
  { id: 'accounts', label: t('tabs.accounts'), title: t('tabs.accountsTitle'), icon: Users },
  {
    id: 'experimental',
    label: t('tabs.settings'),
    title: t('tabs.settingsTitle'),
    icon: SlidersHorizontal,
  },
])

const ALL_TAB_IDS = computed(() => RIGHT_TABS.value.map((tab) => tab.id))

/**
 * `null` means "show everything". A concrete set is only stored after the strip
 * has been measured and the trailing tabs no longer fit.
 */
const visibleTabIds = ref<ReadonlySet<ActiveRightTab> | null>(null)
const visibleTabs = computed(() => {
  const ids = visibleTabIds.value
  return ids ? RIGHT_TABS.value.filter((tab) => ids.has(tab.id)) : RIGHT_TABS.value
})
const hiddenTabs = computed(() => {
  const ids = visibleTabIds.value
  return ids ? RIGHT_TABS.value.filter((tab) => !ids.has(tab.id)) : []
})

const overflowButtonRef = ref<HTMLButtonElement | null>(null)

const actionGroupRef = ref<HTMLElement | null>(null)
// Compact tab chips render at a fixed size (w-7 + gap-0.5), so only the active
// tab needs to be measured; everything else is a constant.
const COMPACT_TAB_WIDTH = 28
const COMPACT_TAB_GAP = 2
// Overflow trigger: 28px button plus its 2px leading gap.
const OVERFLOW_BUTTON_WIDTH = 30
let tabOverflowResizeObserver: ResizeObserver | null = null
let tabOverflowTimer: ReturnType<typeof setTimeout> | null = null

function scheduleTabOverflow(delay = 60): void {
  if (tabOverflowTimer) clearTimeout(tabOverflowTimer)
  tabOverflowTimer = setTimeout(() => {
    tabOverflowTimer = null
    reflowTabOverflow()
  }, delay)
}

/**
 * Decide which tabs stay in the strip.
 *
 * The width budget comes from the header and the action group, not from the nav
 * itself: the nav grows and shrinks with its content, so measuring it would feed
 * the result back into the next measurement and oscillate. Keeping this function
 * synchronous also avoids the transient "render everything" state that used to
 * empty the overflow menu right after it opened.
 */
function reflowTabOverflow(): void {
  const nav = tabNavRef.value
  if (!nav) return
  const ids = ALL_TAB_IDS.value
  if (ids.length === 0) return
  if (!isCompactTabs.value) {
    // Text labels are only shown when the strip is wide enough; keep them all.
    visibleTabIds.value = null
    return
  }

  const navStyle = getComputedStyle(nav)
  const gap = Number.parseFloat(navStyle.columnGap) || COMPACT_TAB_GAP
  const padding =
    (Number.parseFloat(navStyle.paddingLeft) || 0) +
    (Number.parseFloat(navStyle.paddingRight) || 0)

  const header = nav.parentElement
  const action = actionGroupRef.value
  let availableWidth = nav.clientWidth
  if (header && action) {
    const headerStyle = getComputedStyle(header)
    const headerPadding =
      (Number.parseFloat(headerStyle.paddingLeft) || 0) +
      (Number.parseFloat(headerStyle.paddingRight) || 0)
    const headerGap = Number.parseFloat(headerStyle.columnGap) || 8
    availableWidth = header.clientWidth - headerPadding - headerGap - action.offsetWidth
  }

  const activeId = store.layout.activeTab
  const activeWidth = tabButtonRefs[activeId]?.offsetWidth || COMPACT_TAB_WIDTH
  const widths: Record<string, number> = {}
  for (const id of ids) {
    widths[id] = id === activeId ? activeWidth : COMPACT_TAB_WIDTH
  }

  const result = computeTabOverflow({
    tabIds: ids,
    activeId,
    availableWidth,
    widths,
    gap,
    padding,
    overflowButtonWidth: OVERFLOW_BUTTON_WIDTH,
  })
  visibleTabIds.value = new Set(result.visibleIds as ActiveRightTab[])
  void nextTick().then(() => updateTabIndicator(false))
}

/**
 * The menu lives in its own frameless window: the Tarou side panel is a
 * WebContentsView that covers everything below the 44px header, so a DOM popup
 * would be painted underneath it.
 */
function openOverflowMenu(): void {
  const anchor = overflowButtonRef.value ?? tabNavRef.value
  if (!anchor || hiddenTabs.value.length === 0) return
  const rect = anchor.getBoundingClientRect()
  const dark = document.documentElement.classList.contains('dark')
  void window.gbfShell.openTabOverflowMenu(
    hiddenTabs.value.map((tab) => ({ id: tab.id, label: tab.label })),
    { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    dark ? 'dark' : 'light',
  )
}

watch(
  [
    isCompactTabs,
    () => store.layout.rightWidth,
    () => store.layout.activeTab,
    () => store.appSettings.language,
    () => store.tarouStatus.badgeText,
  ],
  () => scheduleTabOverflow(),
  { flush: 'post' },
)

watch(
  tabNavRef,
  (nav) => {
    tabOverflowResizeObserver?.disconnect()
    tabOverflowResizeObserver = null
    if (!nav) return
    if (typeof ResizeObserver !== 'undefined') {
      tabOverflowResizeObserver = new ResizeObserver(() => scheduleTabOverflow())
      tabOverflowResizeObserver.observe(nav)
    }
    scheduleTabOverflow(0)
  },
  { flush: 'post' },
)

onMounted(() => {
  window.addEventListener('blur', onWindowBlurForResize)
  void store.init()
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', onWindowBlurForResize)
  if (isResizingRightPane.value) {
    void finishRightPaneResize(false)
  }
  document.documentElement.classList.remove('mac-overlay')
  if (tabOverflowTimer) {
    clearTimeout(tabOverflowTimer)
    tabOverflowTimer = null
  }
  mainSlotResizeObserver?.disconnect()
  mainSlotResizeObserver = null
  tabResizeObserver?.disconnect()
  tabResizeObserver = null
  tabOverflowResizeObserver?.disconnect()
  tabOverflowResizeObserver = null
  store.dispose()
})
</script>

<template>
  <div
    class="w-full h-full flex flex-col overflow-hidden"
    :class="isMacOverlay ? 'bg-transparent' : 'bg-canvas'"
  >
    <!-- Integrated 34px Titlebar Toolbar -->
    <TopToolbar />

    <div class="flex-1 min-h-0 flex overflow-hidden">
      <!-- Center Slot: Occupied by native WebContentsView; shown on load failure -->
      <main
        ref="mainSlotRef"
        class="relative flex-1 h-full flex min-w-[320px]"
        :class="
          isMacOverlay && !isCenterCovered
            ? 'bg-transparent'
            : 'items-center justify-center bg-canvas p-4'
        "
      >
      <template v-if="isMacOverlay && !isCenterCovered">
        <div
          v-if="leftGutterPx > 0"
          class="h-full bg-canvas shrink-0"
          :style="{ width: `${leftGutterPx}px` }"
        />
        <div class="h-full bg-transparent shrink-0" :style="centerHoleStyle" />
        <div
          v-if="typeof store.layout.gameHoleWidth === 'number' && store.layout.gameHoleWidth > 0"
          class="flex-1 h-full bg-canvas"
        />
      </template>

      <!-- Startup placeholder: shell is up, engine/session still settling -->
      <div
        v-if="store.layout.isStarting && !store.layout.gameLoadError"
        class="w-full max-w-[340px] flex flex-col items-center gap-3 text-center animate-modal-in"
      >
        <div
          class="w-10 h-10 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-black/[0.06] dark:border-white/[0.09] flex items-center justify-center"
        >
          <Loader2 class="w-5 h-5 text-sys-blue animate-spin" />
        </div>
        <div class="text-[13px] font-medium text-label-primary">{{ t('startup.title') }}</div>
        <div class="text-[11px] text-label-secondary leading-relaxed">
          {{ t('startup.hint') }}
        </div>
      </div>

      <!-- Non-invasive gameLoadError recovery banner -->
      <div
        v-if="store.layout.gameLoadError"
        class="w-full max-w-[440px] liquid-glass rounded-[20px] p-5 flex flex-col gap-3.5 text-xs animate-modal-in"
      >
        <div class="flex items-start gap-3">
          <div class="w-9 h-9 rounded-xl bg-sys-redBg border border-rose-500/30 flex items-center justify-center text-sys-red shrink-0">
            <AlertCircle class="w-5 h-5" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-[14px] font-semibold text-label-primary tracking-tight">{{ t('gameError.title') }}</div>
            <div class="text-[12px] text-sys-red mt-1 break-all leading-relaxed">
              {{ store.layout.gameLoadError.errorDescription || t('gameError.fallbackDesc') }}
              ({{ t('gameError.code', { code: store.layout.gameLoadError.errorCode }) }})
            </div>
            <div
              v-if="store.layout.gameLoadError.validatedUrl"
              class="font-mono text-[11px] text-label-tertiary mt-1 truncate"
              :title="store.layout.gameLoadError.validatedUrl"
            >
              {{ store.layout.gameLoadError.validatedUrl }}
            </div>
          </div>
        </div>

        <UiInsetPanel borderless class="flex items-center justify-between gap-2 text-[12px]">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-label-secondary">{{ t('gameError.engineLabel') }}</span>
            <UiBadge
              :variant="store.engineInfo.mode === 'unavailable' ? 'red' : 'green'"
              dot
              mono
            >
              {{
                store.engineInfo.mode === 'unavailable'
                  ? t('gameError.notConnected')
                  : `${store.engineInfo.mode} :${store.engineInfo.proxyPort}`
              }}
            </UiBadge>
          </div>
          <span v-if="store.goConfig" class="font-mono text-[11px] text-label-tertiary truncate max-w-[160px]">
            {{ store.goConfig.direct_mode ? t('gameError.directMode') : store.goConfig.upstream_proxy || 'auto' }}
          </span>
        </UiInsetPanel>

        <div class="flex flex-wrap items-center gap-2">
          <UiButton variant="primary" size="md" @click="store.reloadGame()">
            <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
            {{ t('gameError.retry') }}
          </UiButton>
          <UiButton variant="desktop" size="md" @click="store.navigateGame(getGameEntryUrl(store.layout.gameEntry))">
            <template #icon><Home class="w-3.5 h-3.5" /></template>
            {{ t('gameError.goHome') }}
          </UiButton>
          <UiButton variant="desktop" size="md" @click="store.setActiveTab('accelerator')">
            <template #icon><Zap class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('gameError.checkProxy') }}
          </UiButton>
        </div>
      </div>

      <div
        v-if="store.tarouToast"
        class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full liquid-glass text-xs text-label-primary whitespace-nowrap animate-fade-soft"
      >
        <span class="text-sys-blue font-semibold">{{ store.tarouToast.title }}：</span>
        <span>{{ store.tarouToast.message }}</span>
      </div>
    </main>

    <!-- Right Tarou & Accelerator Pane -->
    <aside
      v-if="!store.layout.rightCollapsed"
      class="relative shrink-0 h-full app-canvas border-l border-hairline text-label-primary flex flex-col overflow-hidden"
      :style="{
        width: `${effectiveRightWidth}px`,
        maxWidth: 'calc(100vw - 320px)',
      }"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        :aria-label="t('tabs.splitterTip')"
        :title="t('tabs.splitterTip')"
        class="group absolute left-0 top-0 bottom-0 w-1.5 z-20 cursor-col-resize select-none touch-none"
        @pointerdown="onSplitterPointerDown"
        @pointermove="onSplitterPointerMove"
        @pointerup="onSplitterPointerUp"
        @pointercancel="onSplitterPointerCancel"
        @dblclick="resetRightPaneWidth"
      >
        <div
          class="w-[2px] h-full transition-colors duration-150"
          :class="
            isResizingRightPane
              ? 'bg-sky-500/75'
              : 'bg-transparent group-hover:bg-sky-500/45'
          "
        />
      </div>
      <!-- Right Header (44px, synchronized with RIGHT_HEADER_HEIGHT in windowManager.ts) -->
      <header class="shrink-0 h-[44px] px-3 pt-1 flex items-center justify-between gap-2">
        <nav
          ref="tabNavRef"
          class="relative bg-white/75 dark:bg-slate-900/55 border border-black/[0.06] dark:border-white/[0.09] shadow-[0_1px_2px_rgba(15,23,42,0.05)] rounded-full p-0.5 flex items-center gap-0.5 min-w-0 overflow-hidden"
        >
          <div
            v-if="tabIndicator.ready"
            class="liquid-pill absolute top-0.5 bottom-0.5 left-0 rounded-full pointer-events-none z-0"
            :class="
              tabIndicator.animate
                ? 'transition-[transform,width] duration-[240ms] ease-fluid'
                : ''
            "
            :style="{
              width: `${tabIndicator.width}px`,
              transform: `translate3d(${tabIndicator.x}px, 0, 0)`,
            }"
            aria-hidden="true"
          />
          <button
            v-for="tab in visibleTabs"
            :key="tab.id"
            :ref="(el) => setTabButtonRef(tab.id, el)"
            type="button"
            class="relative z-10 h-7 rounded-full text-[11.5px] transition-colors duration-150 cursor-pointer flex items-center justify-center gap-1 shrink-0 select-none"
            :class="[
              !isCompactTabs || store.layout.activeTab === tab.id ? 'px-2.5' : 'w-7 px-0',
              store.layout.activeTab === tab.id
                ? 'text-sys-blue font-bold'
                : 'text-label-secondary hover:text-label-primary hover:bg-slate-500/10 font-medium',
            ]"
            :title="tab.title"
            :aria-label="tab.title"
            @click="store.setActiveTab(tab.id)"
          >
            <component :is="tab.icon" class="w-3.5 h-3.5 shrink-0" :stroke-width="store.layout.activeTab === tab.id ? 2.1 : 1.85" />
            <span v-if="!isCompactTabs || store.layout.activeTab === tab.id" class="whitespace-nowrap leading-none">
              {{ tab.label }}
            </span>
            <span
              v-if="tab.id === 'tarou' && store.tarouStatus.badgeText"
              class="px-1.5 py-0.5 rounded-full bg-sys-blueBg text-sys-blue border border-sky-500/20 font-mono tnum text-[10px] leading-none"
            >
              {{ store.tarouStatus.badgeText }}
            </span>
          </button>
          <button
            v-if="hiddenTabs.length > 0"
            ref="overflowButtonRef"
            type="button"
            class="relative z-10 h-7 w-7 rounded-full text-label-secondary hover:text-label-primary hover:bg-slate-500/10 shrink-0 flex items-center justify-center transition-colors duration-150 cursor-pointer"
            :title="t('tabs.moreTabsTitle')"
            :aria-label="t('tabs.moreTabsTitle')"
            aria-haspopup="menu"
            @click.stop="openOverflowMenu"
          >
            <Ellipsis class="w-3.5 h-3.5" />
          </button>
        </nav>

        <div ref="actionGroupRef" class="flex items-center gap-0.5 shrink-0">
          <template v-if="store.layout.activeTab === 'tarou' && store.tarouStatus.loaded">
            <button
              type="button"
              class="w-7 h-7 rounded-full border flex items-center justify-center active:scale-95 transition-[color,background-color,border-color,transform] duration-150 cursor-pointer"
              :class="
                store.tarouStatus.soundEnabled
                  ? 'bg-slate-900/[0.07] dark:bg-white/[0.12] text-label-primary border-black/[0.08] dark:border-white/[0.14]'
                  : 'border-transparent text-label-tertiary hover:text-label-primary hover:bg-slate-500/10'
              "
              :title="store.tarouStatus.soundEnabled ? t('tabs.tarouSoundOn') : t('tabs.tarouSoundOff')"
              :aria-label="store.tarouStatus.soundEnabled ? t('tabs.tarouSoundOn') : t('tabs.tarouSoundOff')"
              :aria-pressed="store.tarouStatus.soundEnabled"
              @click="store.toggleTarouSound()"
            >
              <Volume2 v-if="store.tarouStatus.soundEnabled" class="w-3.5 h-3.5" />
              <VolumeX v-else class="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              class="w-7 h-7 rounded-full flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
              :title="t('tabs.openWindowPanel')"
              @click="store.openTarouView('WindowPanel')"
            >
              <ExternalLink class="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              class="w-7 h-7 rounded-full flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
              :title="t('tabs.reloadTarou')"
              @click="store.reloadTarou()"
            >
              <RefreshCw class="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              class="w-7 h-7 rounded-full border flex items-center justify-center active:scale-95 transition-[color,background-color,border-color,transform] duration-150 cursor-pointer"
              :class="
                store.layout.tarouManageOpen
                  ? 'bg-sys-blueBg text-sys-blue border-sky-500/25'
                  : 'border-transparent text-label-secondary hover:text-label-primary hover:bg-slate-500/10'
              "
              :title="store.layout.tarouManageOpen ? t('tabs.backToTarou') : t('tabs.manageTarou')"
              @click="store.toggleTarouManage()"
            >
              <Settings class="w-3.5 h-3.5" />
            </button>
          </template>

          <UiThemeToggle :theme="store.appSettings.theme" @toggle="store.toggleTheme($event)" />
        </div>
      </header>

      <div class="flex-1 min-h-0 overflow-hidden">
        <template v-if="store.layout.activeTab === 'tarou'">
          <!-- When Tarou is loaded and not managing/dragging, tarouSidePanelView sits natively over this area -->
          <TarouHostPanel v-if="!store.tarouStatus.loaded || store.layout.tarouManageOpen" />
          <div
            v-else
            class="h-full flex items-center justify-center text-xs text-label-tertiary"
          >
            {{ t('tabs.sidePanelPlaceholder') }}
          </div>
        </template>
        <AcceleratorTab v-else-if="store.layout.activeTab === 'accelerator'" />
        <BookmarksTab v-else-if="store.layout.activeTab === 'bookmarks'" />
        <FloatingBallSettingsPanel v-else-if="store.layout.activeTab === 'floatingBall'" />
        <AccountsTab v-else-if="store.layout.activeTab === 'accounts'" />
        <ExperimentalTab v-else-if="store.layout.activeTab === 'experimental'" />
        <SettingsTab v-else />
      </div>
    </aside>
    </div>

    <!-- Single-screen Onboarding Card (unmounted once completed) -->
    <OnboardingOverlay v-if="store.appSettingsLoaded && !store.appSettings.onboardingCompleted" />
  </div>
</template>
