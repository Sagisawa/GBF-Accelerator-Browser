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

const effectiveRightWidth = computed(() => store.layout.rightWidth)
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

onMounted(() => {
  void store.init()
})

onBeforeUnmount(() => {
  document.documentElement.classList.remove('mac-overlay')
  mainSlotResizeObserver?.disconnect()
  mainSlotResizeObserver = null
  tabResizeObserver?.disconnect()
  tabResizeObserver = null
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
        <div class="text-[13px] font-medium text-sys-text">{{ t('startup.title') }}</div>
        <div class="text-[11px] text-sys-textSecondary leading-relaxed">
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
      class="shrink-0 h-full app-canvas border-l border-hairline text-label-primary flex flex-col overflow-hidden"
      :style="{
        width: `${store.layout.rightWidth}px`,
        maxWidth: 'calc(100vw - 320px)',
      }"
    >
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
            v-for="tab in RIGHT_TABS"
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
        </nav>

        <div class="flex items-center gap-0.5 shrink-0">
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

          <UiThemeToggle :theme="store.appSettings.theme" @toggle="store.toggleTheme()" />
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
