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
import { getGameEntryUrl } from '@shared/types'
import { useI18n } from './i18n'
import { useShellStore } from './stores/shellStore'
import UiBadge from './components/ui/UiBadge.vue'
import UiButton from './components/ui/UiButton.vue'
import UiInsetPanel from './components/ui/UiInsetPanel.vue'
import TopToolbar from './views/TopToolbar.vue'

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

onMounted(() => {
  void store.init({ role: 'main' })
})

onBeforeUnmount(() => {
  document.documentElement.classList.remove('mac-overlay')
  mainSlotResizeObserver?.disconnect()
  mainSlotResizeObserver = null
  store.dispose()
})
</script>

<template>
  <div
    class="w-full h-full flex flex-col overflow-hidden"
    :class="isMacOverlay ? 'bg-transparent' : 'bg-canvas'"
  >
    <!-- Integrated 34px Titlebar Toolbar (hidden during immersiveMode unless top-edge hovered) -->
    <TopToolbar v-if="!store.layout.immersiveMode || store.layout.immersiveToolbarRevealed" />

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
    </div>

    <!-- Single-screen Onboarding Card (unmounted once completed) -->
    <OnboardingOverlay v-if="store.appSettingsLoaded && !store.appSettings.onboardingCompleted" />
  </div>
</template>
