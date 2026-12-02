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
  ChevronDown,
  CircleDot,
  Ellipsis,
  ExternalLink,
  MousePointer2,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-vue-next'
import { DEFAULT_PROFILE_NAME, type ActiveRightTab } from '@shared/types'
import { useI18n } from './i18n'
import { useShellStore } from './stores/shellStore'
import { computeTabOverflow } from './lib/tabOverflow'
import TarouDogIcon from './components/ui/TarouDogIcon.vue'
import UiThemeToggle from './components/ui/UiThemeToggle.vue'
import TarouHostPanel from './views/TarouHostPanel.vue'

const AcceleratorTab = defineAsyncComponent(() => import('./views/AcceleratorTab.vue'))
const AccountsTab = defineAsyncComponent(() => import('./views/AccountsTab.vue'))
const BookmarksTab = defineAsyncComponent(() => import('./views/BookmarksTab.vue'))
const ExperimentalTab = defineAsyncComponent(() => import('./views/ExperimentalTab.vue'))
const FloatingBallSettingsPanel = defineAsyncComponent(
  () => import('./views/FloatingBallSettingsPanel.vue'),
)
const SettingsTab = defineAsyncComponent(() => import('./views/SettingsTab.vue'))

const store = useShellStore()
const { t } = useI18n()

const isMac = computed(() => store.appMeta.platform === 'darwin')
const windowWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 400)

function handleWindowResize(): void {
  windowWidth.value = window.innerWidth
}

function openProfileMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarProfileMenu(anchorX)
}

const displayProfileName = computed(() => {
  const raw = store.layout.profileName
  if (!raw || (store.layout.profileId === 'default' && raw === DEFAULT_PROFILE_NAME)) {
    return t('common.defaultAccount')
  }
  return raw
})

const hasTarouHeaderActions = computed(
  () => store.layout.activeTab === 'tarou' && store.tarouStatus.loaded,
)
const compactBaseThreshold = computed(() => (store.appSettings.language === 'zh' ? 580 : 660))
const isCompactTabs = computed(
  () =>
    windowWidth.value <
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

watch(
  [
    isCompactTabs,
    windowWidth,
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
  window.addEventListener('resize', handleWindowResize)
  void store.init({ role: 'panel' })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleWindowResize)
  if (tabOverflowTimer) {
    clearTimeout(tabOverflowTimer)
    tabOverflowTimer = null
  }
  tabResizeObserver?.disconnect()
  tabResizeObserver = null
  tabOverflowResizeObserver?.disconnect()
  tabOverflowResizeObserver = null
  store.dispose()
})
</script>

<template>
  <div class="w-full h-full app-canvas text-label-primary flex flex-col overflow-hidden">
    <!-- 34px Draggable Panel Titlebar (height aligned 1:1 with main TopToolbar & TOOL_PANEL_TOP_BAR_HEIGHT) -->
    <div
      class="shrink-0 h-[34px] titlebar-drag flex items-center justify-between gap-2 select-none"
      :class="isMac ? 'pl-[76px] pr-3' : 'pl-3 pr-[138px]'"
    >
      <button
        type="button"
        class="titlebar-no-drag liquid-pill h-6 px-2.5 rounded-full text-label-primary hover:opacity-90 flex items-center justify-center gap-1.5 text-[11.5px] transition-all active:scale-[0.98] cursor-pointer min-w-0 max-w-[160px]"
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
    </div>

    <!-- 44px Tab Header (matches TOOL_PANEL_TAB_BAR_HEIGHT; Tarou WebContentsView sits below 76px) -->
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
            :aria-label="
              store.tarouStatus.soundEnabled ? t('tabs.tarouSoundOn') : t('tabs.tarouSoundOff')
            "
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
        <!-- When Tarou is loaded and not managing, tarouSidePanelView covers everything below y=76px -->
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
