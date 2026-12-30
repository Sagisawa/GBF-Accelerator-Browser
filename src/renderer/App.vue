<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import { AlertCircle, Home, Loader2, RefreshCw, Zap } from 'lucide-vue-next'
import {
  getGameEntryUrl,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type TopChromeOrder,
  type TopChromeTier,
} from '@shared/types'
import { useI18n } from './i18n'
import { useTopChromePullHandle } from './composables/useTopChromePullHandle'
import { observeElementWidth } from './lib/observeElementWidth'
import { installWindowFocusClass } from './lib/windowFocusClass'
import { useShellStore } from './stores/shellStore'
import { handleShellF5ReloadKeyDown } from './utils/shellKeyboard'
import UiBadge from './components/ui/UiBadge.vue'
import UiButton from './components/ui/UiButton.vue'
import UiInsetPanel from './components/ui/UiInsetPanel.vue'
import TopAddressBar from './views/TopAddressBar.vue'
import TopBookmarkBar from './views/TopBookmarkBar.vue'
import TopToolbar from './views/TopToolbar.vue'

const OnboardingOverlay = defineAsyncComponent(() => import('./components/OnboardingOverlay.vue'))
const ToolPanelWorkspace = defineAsyncComponent(() => import('./views/ToolPanelWorkspace.vue'))

const store = useShellStore()
const { t } = useI18n()

const DEFAULT_RIGHT_WIDTH = 400
const MIN_RIGHT_WIDTH = 300
const MAX_RIGHT_WIDTH = 960
const draggingRightWidth = ref<number | null>(null)
const isResizingRightPane = ref(false)
let activeResizePointerId: number | null = null

const isInlinePanelExpanded = computed(
  () => store.appSettings.toolPanelAttachment === 'inline' && !store.layout.rightCollapsed,
)
const effectiveRightWidth = computed(() => draggingRightWidth.value ?? store.layout.rightWidth)

function clampRightPaneWidth(rawWidth: number): number {
  return Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, rawWidth)))
}

function updateRightWidthFromClientX(clientX: number): void {
  draggingRightWidth.value = clampRightPaneWidth(window.innerWidth - clientX)
}

function onSplitterPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || !isInlinePanelExpanded.value) return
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
  const targetWidth = clampRightPaneWidth(
    draggingRightWidth.value ?? store.layout.rightWidth ?? DEFAULT_RIGHT_WIDTH,
  )
  activeResizePointerId = null
  isResizingRightPane.value = false
  draggingRightWidth.value = null
  if (commit) {
    await store.setRightWidthAsync(targetWidth, { dragging: false })
  } else {
    await store.setRightWidthAsync(store.layout.rightWidth, { dragging: false })
  }
}

function onSplitterPointerUp(e: PointerEvent): void {
  if (activeResizePointerId !== e.pointerId) return
  updateRightWidthFromClientX(e.clientX)
  void finishRightPaneResize(true)
}

function onSplitterPointerCancel(e: PointerEvent): void {
  if (activeResizePointerId !== e.pointerId) return
  void finishRightPaneResize(false)
}

function onSplitterLostPointerCapture(e: PointerEvent): void {
  if (activeResizePointerId !== e.pointerId) return
  void finishRightPaneResize(false)
}

watch(isInlinePanelExpanded, (expanded) => {
  if (!expanded && isResizingRightPane.value) {
    void finishRightPaneResize(false)
  }
})

function resetRightPaneWidth(): void {
  if (!isInlinePanelExpanded.value) return
  void store.setRightWidthAsync(DEFAULT_RIGHT_WIDTH)
}

const isMacOverlay = computed(() => store.appMeta.platform === 'darwin')
const isOnboarding = computed(
  () => store.appSettingsLoaded && !store.appSettings.onboardingCompleted,
)
const showTopChrome = computed(
  () =>
    !store.layout.immersiveMode ||
    store.layout.immersiveToolbarRevealed ||
    isOnboarding.value,
)
const effectiveTopChromeTier = computed<TopChromeTier>(() =>
  isOnboarding.value ? 0 : sanitizeTopChromeTier(store.layout.topChromeTier),
)
const effectiveTopChromeOrder = computed<TopChromeOrder>(() =>
  sanitizeTopChromeOrder(store.layout.topChromeOrder ?? store.appSettings.topChromeOrder),
)
const isBookmarksFirstOrder = computed(() => effectiveTopChromeOrder.value === 'bookmarks-first')
const isTopChromeHandleDisabled = computed(() => isOnboarding.value || !showTopChrome.value)
const topAddressBarRef = ref<InstanceType<typeof TopAddressBar> | null>(null)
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
  disabled: isTopChromeHandleDisabled,
  tier: effectiveTopChromeTier,
  order: effectiveTopChromeOrder,
  onCommitTier: (tier) => {
    void store.patchTopBarSettings({ topChromeTier: tier })
  },
  onPreviewExtraHeight: (extraHeight, options) => {
    if (options) {
      window.gbfShell?.setTopChromeDragPreview?.(extraHeight, options)
    } else {
      window.gbfShell?.setTopChromeDragPreview?.(extraHeight)
    }
  },
  hasMotionChannel: () => typeof window.gbfShell?.onTopChromeMotion === 'function',
  subscribeMotion: (cb) => window.gbfShell?.onTopChromeMotion?.(cb),
})

const rendersInlinePanelInMainShell = computed(
  () => isInlinePanelExpanded.value && isMacOverlay.value,
)
const reservesInlinePanelSpacer = computed(
  () => isInlinePanelExpanded.value && !isMacOverlay.value && !store.layout.isDragging,
)
const isCenterCovered = computed(
  () =>
    Boolean(store.layout.gameLoadError) ||
    Boolean(store.layout.isStarting) ||
    (store.appSettingsLoaded && !store.appSettings.onboardingCompleted) ||
    Boolean(store.layout.isDragging),
)
const mainSlotRef = ref<HTMLElement | null>(null)
const mainSlotWidth = ref(0)
let stopMainSlotWidthObserver: (() => void) | null = null

const leftGutterPx = computed(() => {
  const holeW = store.layout.gameHoleWidth
  if (typeof holeW !== 'number' || holeW <= 0 || mainSlotWidth.value <= 0) {
    return 0
  }
  const clipW = Math.max(1, Math.min(mainSlotWidth.value, holeW))
  return Math.max(0, Math.floor((mainSlotWidth.value - clipW) / 2))
})

const minMainSlotWidth = computed(() => {
  const holeW = store.layout.gameHoleWidth
  if (typeof holeW === 'number' && holeW > 0) {
    return Math.min(320, Math.round(holeW))
  }
  return 320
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
  [mainSlotRef, isMacOverlay],
  ([el, macOverlay]) => {
    stopMainSlotWidthObserver?.()
    stopMainSlotWidthObserver = null
    if (!el || !macOverlay) {
      mainSlotWidth.value = 0
      return
    }
    stopMainSlotWidthObserver = observeElementWidth(el, (width) => {
      mainSlotWidth.value = width
    })
  },
  { flush: 'post', immediate: true },
)

function focusRowAddressBar(): void {
  if (topAddressBarRef.value) {
    pendingRowAddressBarFocus.value = false
    topAddressBarRef.value.focusAndSelect()
    return
  }
  pendingRowAddressBarFocus.value = true
}

watch(
  [showAddressSlot, topAddressBarRef, isTopChromeHandleDisabled],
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

function onShellKeyDown(event: KeyboardEvent): void {
  handleShellF5ReloadKeyDown(event, store)
}

function focusGameViewFromBlankArea(event: MouseEvent): void {
  if (isCenterCovered.value || !store.appSettingsLoaded) return
  if (event.target !== event.currentTarget) return
  if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
  window.gbfShell?.focusGameView?.()
}

let disposeWindowFocusClass: (() => void) | null = null

onMounted(() => {
  disposeWindowFocusClass = installWindowFocusClass()
  window.addEventListener('keydown', onShellKeyDown)
  void store.init({ role: 'main' })
})

onBeforeUnmount(() => {
  disposeWindowFocusClass?.()
  disposeWindowFocusClass = null
  window.removeEventListener('keydown', onShellKeyDown)
  if (isResizingRightPane.value) {
    void finishRightPaneResize(false)
  }
  document.documentElement.classList.remove('mac-overlay')
  stopMainSlotWidthObserver?.()
  stopMainSlotWidthObserver = null
  store.dispose()
})
</script>

<template>
  <div
    class="w-full h-full flex flex-col overflow-hidden"
    :class="isMacOverlay ? 'bg-transparent' : 'bg-canvas'"
  >
    <!-- Integrated 34px Titlebar Toolbar + Pull-Down Address Bar (34px) & Bookmark Bar (32px) -->
    <div
      v-if="showTopChrome"
      data-testid="top-chrome-stack"
      class="relative w-full shrink-0 flex flex-col transition-shadow duration-200"
      :class="
        isTopChromeMoving
          ? 'shadow-[0_4px_12px_-6px_rgba(15,23,42,0.18)] dark:shadow-[0_6px_16px_-6px_rgba(0,0,0,0.48)]'
          : ''
      "
    >
      <TopToolbar
        :has-drawer-below="showAddressSlot || showBookmarkSlot"
        @focus-row-address-bar="focusRowAddressBar"
      />
      <template v-if="isBookmarksFirstOrder">
        <div
          v-if="showBookmarkSlot"
          data-testid="top-bookmark-bar-slot"
          class="w-full shrink-0 overflow-hidden"
          :style="{ height: `${topChromeSlots.bookmarkHeight}px` }"
        >
          <div class="w-full" :style="bookmarkInnerStyle">
            <TopBookmarkBar :has-row-below="showAddressSlot" />
          </div>
        </div>
        <div
          v-if="showAddressSlot"
          data-testid="top-address-bar-slot"
          class="w-full shrink-0 overflow-hidden"
          :style="{ height: `${topChromeSlots.addressHeight}px` }"
        >
          <div class="w-full" :style="addressInnerStyle">
            <TopAddressBar ref="topAddressBarRef" :has-bookmark-bar-below="false" />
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
            <TopAddressBar ref="topAddressBarRef" :has-bookmark-bar-below="showBookmarkSlot" />
          </div>
        </div>
        <div
          v-if="showBookmarkSlot"
          data-testid="top-bookmark-bar-slot"
          class="w-full shrink-0 overflow-hidden"
          :style="{ height: `${topChromeSlots.bookmarkHeight}px` }"
        >
          <div class="w-full" :style="bookmarkInnerStyle">
            <TopBookmarkBar :has-row-below="false" />
          </div>
        </div>
      </template>
      <div
        v-if="!isOnboarding"
        role="separator"
        aria-orientation="horizontal"
        data-testid="top-chrome-pull-handle"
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

    <div class="flex-1 min-h-0 flex overflow-hidden">
      <!-- Center Slot: Occupied by native WebContentsView; shown on load failure -->
      <main
        ref="mainSlotRef"
        class="relative flex-1 h-full flex min-w-0"
        :class="
          isMacOverlay && !isCenterCovered
            ? 'bg-transparent'
            : 'items-center justify-center bg-canvas p-4'
        "
        @mousedown="focusGameViewFromBlankArea"
      >
        <template v-if="isMacOverlay && !isCenterCovered">
          <div
            v-if="leftGutterPx > 0"
            data-testid="game-gutter-left"
            class="h-full bg-canvas shrink-0"
            :style="{ width: `${leftGutterPx}px` }"
            @mousedown="focusGameViewFromBlankArea"
          />
          <div class="h-full bg-transparent shrink-0" :style="centerHoleStyle" />
          <div
            v-if="typeof store.layout.gameHoleWidth === 'number' && store.layout.gameHoleWidth > 0"
            data-testid="game-gutter-right"
            class="flex-1 h-full bg-canvas"
            @mousedown="focusGameViewFromBlankArea"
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
          class="pointer-events-none absolute left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100%-24px)] px-3.5 py-1.5 rounded-[15px] liquid-glass text-xs leading-4 text-center break-words text-label-primary animate-fade-soft top-3"
        >
          <span class="line-clamp-3">
            <span class="text-sys-blue font-semibold">
              {{ store.tarouToast.title }}{{ store.appSettings.language === 'en' ? ': ' : '：' }}
            </span>
            <span>{{ store.tarouToast.message }}</span>
          </span>
        </div>
      </main>

      <!-- Inline Right Tool Panel (macOS uses transparent shell overlay; Windows/Linux host via dedicated WebContentsView) -->
      <aside
        v-if="rendersInlinePanelInMainShell"
        class="relative shrink-0 h-full app-canvas border-l border-hairline text-label-primary flex flex-col overflow-hidden"
        :style="{
          width: `${effectiveRightWidth}px`,
          maxWidth: `calc(100vw - ${minMainSlotWidth}px)`,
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
          @lostpointercapture="onSplitterLostPointerCapture"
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
        <ToolPanelWorkspace class="flex-1 min-h-0" inline-host />
      </aside>
      <aside
        v-else-if="reservesInlinePanelSpacer"
        aria-hidden="true"
        data-testid="inline-panel-spacer"
        class="shrink-0 h-full app-canvas border-l border-hairline"
        :style="{
          width: `${effectiveRightWidth}px`,
          maxWidth: `calc(100vw - ${minMainSlotWidth}px)`,
        }"
      />
    </div>

    <!-- Single-screen Onboarding Card (unmounted once completed) -->
    <OnboardingOverlay v-if="store.appSettingsLoaded && !store.appSettings.onboardingCompleted" />
  </div>
</template>
