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
  Bookmark,
  CircleDot,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  MousePointer2,
  SlidersHorizontal,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-vue-next'
import type { ActiveRightTab, TarouMenuActionId } from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import { computeTabOverflow } from '../lib/tabOverflow'
import TarouDogIcon from '../components/ui/TarouDogIcon.vue'
import UiThemeToggle from '../components/ui/UiThemeToggle.vue'
import TarouHostPanel from './TarouHostPanel.vue'

const AcceleratorTab = defineAsyncComponent(() => import('./AcceleratorTab.vue'))
const AccountsTab = defineAsyncComponent(() => import('./AccountsTab.vue'))
const BookmarksTab = defineAsyncComponent(() => import('./BookmarksTab.vue'))
const ExperimentalTab = defineAsyncComponent(() => import('./ExperimentalTab.vue'))
const FloatingBallSettingsPanel = defineAsyncComponent(
  () => import('./FloatingBallSettingsPanel.vue'),
)
const SettingsTab = defineAsyncComponent(() => import('./SettingsTab.vue'))

const props = withDefaults(
  defineProps<{
    inlineHost?: boolean
  }>(),
  {
    inlineHost: false,
  },
)

const store = useShellStore()
const { t } = useI18n()

const HEADER_NO_DRAG_SELECTOR =
  'button, a, input, select, textarea, nav, [role="button"], [data-no-window-drag]'
const isDarwin = computed(() => store.appMeta.platform === 'darwin')
const canDragMainWindowFromHeader = computed(
  () =>
    props.inlineHost &&
    Boolean(store.layout.immersiveMode) &&
    !store.layout.immersiveToolbarRevealed &&
    !store.layout.isMaximized &&
    store.appSettings.immersiveDragAreaHeightPx > 0,
)
const isDraggingMainWindow = ref(false)
let activeWindowDragPointerId: number | null = null
let activeWindowDragTarget: HTMLElement | null = null

function isInteractiveHeaderTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(HEADER_NO_DRAG_SELECTOR) !== null
}

function finishMainWindowDrag(): void {
  if (!isDraggingMainWindow.value) return
  const captureTarget = activeWindowDragTarget
  const pointerId = activeWindowDragPointerId
  activeWindowDragTarget = null
  activeWindowDragPointerId = null
  isDraggingMainWindow.value = false
  if (captureTarget && pointerId !== null) {
    try {
      if (captureTarget.hasPointerCapture?.(pointerId)) {
        captureTarget.releasePointerCapture(pointerId)
      }
    } catch {
      // Ignore pointer capture release failures
    }
  }
  window.gbfShell?.endWindowDrag?.()
}

function onHeaderPointerDown(event: PointerEvent): void {
  if (
    event.button !== 0 ||
    !canDragMainWindowFromHeader.value ||
    isInteractiveHeaderTarget(event.target)
  ) {
    return
  }
  event.preventDefault()
  activeWindowDragPointerId = event.pointerId
  activeWindowDragTarget = event.currentTarget as HTMLElement | null
  isDraggingMainWindow.value = true
  if (!isDarwin.value) {
    try {
      activeWindowDragTarget?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore pointer capture failures
    }
  }
  window.gbfShell?.startWindowDrag?.()
}

function onHeaderPointerMove(event: PointerEvent): void {
  if (!isDraggingMainWindow.value) return
  if (activeWindowDragPointerId !== null && event.pointerId !== activeWindowDragPointerId) {
    return
  }
  if (!isDarwin.value && event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
    finishMainWindowDrag()
    return
  }
  window.gbfShell?.moveWindowDrag?.()
}

function onHeaderPointerEnd(event: PointerEvent): void {
  if (!isDraggingMainWindow.value) return
  if (activeWindowDragPointerId !== null && event.pointerId !== activeWindowDragPointerId) {
    return
  }
  finishMainWindowDrag()
}

function onWindowBlur(): void {
  finishMainWindowDrag()
}

watch(canDragMainWindowFromHeader, (enabled) => {
  if (!enabled) {
    finishMainWindowDrag()
  }
})

onMounted(() => {
  window.addEventListener('blur', onWindowBlur)
})

const rootRef = ref<HTMLElement | null>(null)
const panelWidth = ref(400)
let rootResizeObserver: ResizeObserver | null = null

watch(
  rootRef,
  (el) => {
    rootResizeObserver?.disconnect()
    rootResizeObserver = null
    if (!el) return
    panelWidth.value = el.clientWidth || 400
    if (typeof ResizeObserver !== 'undefined') {
      rootResizeObserver = new ResizeObserver(() => {
        panelWidth.value = el.clientWidth || 400
      })
      rootResizeObserver.observe(el)
    }
  },
  { flush: 'post' },
)

const hasTarouHeaderActions = computed(
  () => store.layout.activeTab === 'tarou' && store.tarouStatus.loaded,
)
const compactBaseThreshold = computed(() => (store.appSettings.language === 'zh' ? 580 : 660))
const isCompactTabs = computed(
  () =>
    panelWidth.value <
    (hasTarouHeaderActions.value ? compactBaseThreshold.value + 92 : compactBaseThreshold.value),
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

/**
 * 液态玻璃的表面高光：指针在导航条上移动时，用一个极淡的径向光斑跟随光标，模拟玻璃板的反光。
 * 只向宿主元素写入自定义属性（--specular-x/y/opacity），不进入响应式系统、不改几何样式，
 * 因此每帧不触发重排；光标位置按动画帧合批，每帧最多采样一次。
 * 触控没有悬停语义，pointerType === 'touch' 直接跳过。
 */
let navSpecularFrame: number | null = null
let navSpecularPoint: { x: number; y: number } | null = null

function onNavPointerMove(event: PointerEvent): void {
  if (event.pointerType === 'touch') return
  navSpecularPoint = { x: event.clientX, y: event.clientY }
  if (navSpecularFrame !== null) return
  navSpecularFrame = requestAnimationFrame(() => {
    navSpecularFrame = null
    const nav = tabNavRef.value
    const point = navSpecularPoint
    if (!nav || !point) return
    const rect = nav.getBoundingClientRect()
    nav.style.setProperty('--specular-x', `${Math.round(point.x - rect.left)}px`)
    nav.style.setProperty('--specular-y', `${Math.round(point.y - rect.top)}px`)
    nav.style.setProperty('--specular-opacity', '1')
  })
}

function onNavPointerLeave(): void {
  navSpecularPoint = null
  if (navSpecularFrame !== null) {
    cancelAnimationFrame(navSpecularFrame)
    navSpecularFrame = null
  }
  tabNavRef.value?.style.setProperty('--specular-opacity', '0')
}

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
const tarouMoreButtonRef = ref<HTMLButtonElement | null>(null)
const actionGroupRef = ref<HTMLElement | null>(null)
const COMPACT_TAB_WIDTH = 28
const COMPACT_TAB_GAP = 2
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

function reflowTabOverflow(): void {
  const nav = tabNavRef.value
  if (!nav) return
  const ids = ALL_TAB_IDS.value
  if (ids.length === 0) return
  if (!isCompactTabs.value) {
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

function openTarouActionMenu(): void {
  const anchor = tarouMoreButtonRef.value
  if (!anchor) return
  const rect = anchor.getBoundingClientRect()
  const dark = document.documentElement.classList.contains('dark')
  const items: Array<{ id: TarouMenuActionId; label: string }> = [
    { id: 'reloadTarou', label: t('tabs.reloadTarou') },
    store.layout.tarouManageOpen
      ? { id: 'backToTarou', label: t('tabs.backToTarou') }
      : { id: 'manageTarou', label: t('tabs.manageTarou') },
  ]
  void window.gbfShell.openTarouActionMenu(
    items,
    { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    dark ? 'dark' : 'light',
  )
}

watch(
  [
    isCompactTabs,
    panelWidth,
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

onBeforeUnmount(() => {
  window.removeEventListener('blur', onWindowBlur)
  finishMainWindowDrag()
  if (navSpecularFrame !== null) {
    cancelAnimationFrame(navSpecularFrame)
    navSpecularFrame = null
  }
  navSpecularPoint = null
  if (tabOverflowTimer) {
    clearTimeout(tabOverflowTimer)
    tabOverflowTimer = null
  }
  rootResizeObserver?.disconnect()
  rootResizeObserver = null
  tabResizeObserver?.disconnect()
  tabResizeObserver = null
  tabOverflowResizeObserver?.disconnect()
  tabOverflowResizeObserver = null
})
</script>

<template>
  <div ref="rootRef" class="relative w-full h-full flex flex-col overflow-hidden">
    <!-- 44px Tab Header (synchronized with TOOL_PANEL_TAB_BAR_HEIGHT & RIGHT_HEADER_HEIGHT).
         Floats above the scroll container instead of occupying its own row, so scrolled
         content passes behind the glass and the bar finally has something to blur. -->
    <header
      data-testid="tool-panel-header"
      class="absolute inset-x-0 top-0 z-30 h-[44px] px-3 flex items-center justify-between gap-2"
      :class="
        isDraggingMainWindow
          ? 'cursor-grabbing select-none touch-none'
          : canDragMainWindowFromHeader
            ? 'cursor-grab select-none touch-none'
            : 'pointer-events-none'
      "
      @pointerdown="onHeaderPointerDown"
      @pointermove="onHeaderPointerMove"
      @pointerup="onHeaderPointerEnd"
      @pointercancel="onHeaderPointerEnd"
      @lostpointercapture="onHeaderPointerEnd"
    >
      <nav
        ref="tabNavRef"
        class="nav-glass nav-specular pointer-events-auto rounded-full p-0.5 flex items-center gap-0.5 min-w-0 overflow-hidden cursor-default"
        @pointermove="onNavPointerMove"
        @pointerleave="onNavPointerLeave"
      >
        <div
          v-if="tabIndicator.ready"
          class="glass-float absolute top-0.5 bottom-0.5 left-0 rounded-full pointer-events-none z-0"
          :class="
            tabIndicator.animate
              ? 'transition-[transform,width] duration-[240ms] ease-liquid'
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
          <component
            :is="tab.icon"
            class="w-3.5 h-3.5 shrink-0"
            :stroke-width="store.layout.activeTab === tab.id ? 2.1 : 1.85"
          />
          <span
            v-if="!isCompactTabs || store.layout.activeTab === tab.id"
            class="whitespace-nowrap leading-none"
          >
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

      <div
        ref="actionGroupRef"
        data-no-window-drag
        class="pointer-events-auto flex items-center gap-1.5 shrink-0 cursor-default"
      >
        <span
          v-if="store.layout.activeTab === 'tarou' && store.tarouStatus.loaded"
          data-testid="tarou-header-divider"
          class="h-4 w-px bg-black/[0.08] dark:bg-white/[0.12] shrink-0"
          aria-hidden="true"
        />

        <div
          v-if="store.layout.activeTab === 'tarou' && store.tarouStatus.loaded"
          data-testid="tarou-header-actions"
          class="inline-flex items-center gap-0.5"
        >
          <button
            type="button"
            class="w-7 h-7 rounded-full flex items-center justify-center active:scale-95 transition-[color,background-color,transform] duration-150 cursor-pointer"
            :class="
              store.tarouStatus.soundEnabled
                ? 'bg-sys-blueBg text-sys-blue'
                : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10'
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
            :aria-label="t('tabs.openWindowPanel')"
            @click="store.openTarouView('WindowPanel')"
          >
            <ExternalLink class="w-3.5 h-3.5" />
          </button>
          <button
            ref="tarouMoreButtonRef"
            type="button"
            class="w-7 h-7 rounded-full flex items-center justify-center active:scale-95 transition-[color,background-color,transform] duration-150 cursor-pointer"
            :class="
              store.layout.tarouManageOpen
                ? 'bg-sys-blueBg text-sys-blue'
                : 'text-label-secondary hover:text-label-primary hover:bg-slate-500/10'
            "
            :title="t('tabs.tarouMoreActions')"
            :aria-label="t('tabs.tarouMoreActions')"
            aria-haspopup="menu"
            @click.stop="openTarouActionMenu"
          >
            <EllipsisVertical class="w-3.5 h-3.5" />
          </button>
        </div>

        <span
          v-if="store.layout.activeTab === 'tarou' && store.tarouStatus.loaded"
          data-testid="tarou-header-divider"
          class="h-4 w-px bg-black/[0.08] dark:bg-white/[0.12] shrink-0"
          aria-hidden="true"
        />

        <UiThemeToggle
          class="glass-orb"
          on-glass
          :theme="store.appSettings.theme"
          @toggle="store.toggleTheme($event)"
        />
      </div>
    </header>

    <div class="flex-1 min-h-0 overflow-hidden">
      <template v-if="store.layout.activeTab === 'tarou'">
        <!-- When Tarou is loaded and not managing, native tarouSidePanelView covers this region -->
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
  </div>
</template>
