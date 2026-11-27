<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  HardDrive,
  Puzzle,
  Search,
  Zap,
} from 'lucide-vue-next'
import type { AppLanguage } from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiBadge from './ui/UiBadge.vue'
import UiButton from './ui/UiButton.vue'
import UiInsetPanel from './ui/UiInsetPanel.vue'
import UiSegmentedControl from './ui/UiSegmentedControl.vue'

const store = useShellStore()
const { t } = useI18n()

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: AppLanguage; label: string }> = [
  { value: 'zh', label: '简中' },
  { value: 'ja', label: '日本語' },
  { value: 'en', label: 'EN' },
]

type ProxyModeChoice = 'auto' | 'direct' | 'custom'

const proxyModeOptions = computed(() => [
  { value: 'auto', label: t('onboarding.proxyAuto') },
  { value: 'direct', label: t('onboarding.proxyDirect') },
  { value: 'custom', label: t('onboarding.proxyCustom') },
])

const proxyMode = ref<ProxyModeChoice>('auto')
const customProxy = ref('')
const finishing = ref(false)
const proxyFeedback = ref<string | null>(null)

watch(
  () => store.goConfig,
  (cfg) => {
    if (!cfg) return
    if (cfg.direct_mode) {
      proxyMode.value = 'direct'
    } else if (!cfg.upstream_proxy || cfg.upstream_proxy.trim().toLowerCase() === 'auto') {
      proxyMode.value = 'auto'
    } else {
      proxyMode.value = 'custom'
      customProxy.value = cfg.upstream_proxy
    }
  },
  { immediate: true },
)

const isEngineConnected = computed(() => store.engineInfo.mode !== 'unavailable')

const engineStatusLabel = computed(() => {
  switch (store.engineInfo.mode) {
    case 'attached':
      return t('onboarding.engineAttached')
    case 'spawned':
      return t('onboarding.engineSpawned')
    default:
      return t('onboarding.engineUnavailable')
  }
})

const cacheDisplayPath = computed(
  () =>
    store.runtimeStatus?.cache?.cache_dir ||
    store.goConfig?.cache_dir ||
    store.engineInfo.detectedCacheDir ||
    t('onboarding.cacheFallbackPath'),
)

const tarouSourceLabel = computed(() => {
  const src = store.tarouStatus.sourceSource
  if (!src || src === 'not-found') return t('onboarding.tarouSrcNotFound')
  if (src === 'saved-config') return t('onboarding.tarouSrcSaved')
  if (src === 'default-drive-d') return t('onboarding.tarouSrcDefaultD')
  if (src === 'bundled-extensions') return t('onboarding.tarouSrcBundled')
  if (src.startsWith('scan:')) return `${src.slice(5)}:\\Chrome-Extension-Tarou`
  return src
})

async function saveProxySettingsIfNeeded(): Promise<boolean> {
  if (store.engineInfo.mode === 'unavailable') return true
  const targetDirect = proxyMode.value === 'direct'
  const targetUpstream =
    proxyMode.value === 'auto'
      ? 'auto'
      : proxyMode.value === 'custom'
        ? customProxy.value.trim()
        : ''

  if (proxyMode.value === 'custom' && !targetUpstream) {
    proxyFeedback.value = t('onboarding.customProxyRequired')
    return false
  }

  const currentCfg = store.goConfig
  if (
    currentCfg &&
    Boolean(currentCfg.direct_mode) === targetDirect &&
    (currentCfg.upstream_proxy ?? '') === targetUpstream
  ) {
    return true
  }

  proxyFeedback.value = null
  const ok = await store.applyConfigPatch({
    direct_mode: targetDirect,
    upstream_proxy: targetUpstream,
  })
  if (!ok) {
    proxyFeedback.value = store.statusMessage || t('onboarding.proxySaveFailed')
  }
  return ok
}

async function finishOnboarding(): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  proxyFeedback.value = null
  try {
    const ok = await saveProxySettingsIfNeeded()
    if (!ok) return
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}

async function skipTarouAndEnter(): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  try {
    if (store.tarouStatus.enabled && !store.tarouStatus.loaded) {
      await store.setTarouEnabled(false)
    }
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}

async function skipOnboardingOnly(): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  try {
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}
</script>

<template>
  <div
    class="fixed inset-x-0 bottom-0 top-[34px] z-50 flex items-center justify-center bg-slate-950/60 dark:bg-[#050810]/75 backdrop-blur-md p-4"
  >
    <div
      class="w-full max-w-[600px] max-h-[calc(100vh-32px)] overflow-y-auto liquid-glass rounded-[20px] p-5 flex flex-col gap-4 text-xs text-label-primary animate-modal-in"
    >
      <!-- Brand Header -->
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          <div
            class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-4px_rgba(16,185,129,0.55)]"
          >
            <Zap class="w-5 h-5 fill-current" />
          </div>
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h1 class="text-base font-bold text-label-primary tracking-tight">
                {{ t('onboarding.title') }}
              </h1>
              <UiBadge variant="blue" mono>Powered by GBF-Accelerator</UiBadge>
            </div>
            <p class="text-[11px] text-label-secondary mt-1">
              {{ t('onboarding.subtitle') }}
            </p>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <UiSegmentedControl
            size="xs"
            :model-value="store.appSettings.language"
            :options="LANGUAGE_OPTIONS"
            @update:model-value="store.setLanguage($event as AppLanguage)"
          />
          <UiButton
            variant="ghost"
            size="xs"
            :disabled="finishing"
            @click="skipOnboardingOnly"
          >
            {{ t('onboarding.skip') }}
          </UiButton>
        </div>
      </div>

      <!-- 1. Go Engine, Cache & Upstream Proxy -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-bold text-[13px] text-label-primary">
            <Zap class="w-4 h-4 text-sys-blue" />
            <span>{{ t('onboarding.engineSection') }}</span>
          </div>
          <UiBadge :variant="isEngineConnected ? 'green' : 'red'" dot :pulse="isEngineConnected">
            {{ engineStatusLabel }}
          </UiBadge>
        </div>

        <UiInsetPanel v-if="store.engineInfo.error" tone="rose" class="text-[11px]">
          {{ store.engineInfo.error }}
        </UiInsetPanel>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-[11px] text-label-secondary">
            <span class="flex items-center gap-1.5 font-medium">
              <HardDrive class="w-3.5 h-3.5 text-label-tertiary" />
              <span>{{ t('onboarding.cacheDir') }}</span>
            </span>
            <span v-if="store.engineInfo.cacheSource" class="font-mono text-[10px] text-label-tertiary">
              {{ t('onboarding.cacheSource', { source: store.engineInfo.cacheSource }) }}
            </span>
          </div>
          <UiInsetPanel class="font-mono text-[11px] text-label-primary break-all">
            {{ cacheDisplayPath }}
          </UiInsetPanel>
          <div class="flex items-center gap-2 pt-0.5">
            <UiButton variant="desktop" @click="store.pickAndApplyCacheDir()">
              <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
              {{ t('onboarding.selectCacheDir') }}
            </UiButton>
            <UiButton variant="desktop" @click="store.detectAndApplyAcgPowerCache()">
              <template #icon><Search class="w-3.5 h-3.5" /></template>
              {{ t('onboarding.detectAcgPower') }}
            </UiButton>
          </div>
        </div>

        <div class="hairline-t pt-3 flex flex-col gap-2">
          <div class="flex items-center gap-1.5 text-[11px] text-label-primary font-semibold">
            <Globe class="w-3.5 h-3.5 text-sys-blue" />
            <span>{{ t('onboarding.upstreamMode') }}</span>
          </div>
          <UiSegmentedControl
            :model-value="proxyMode"
            :options="proxyModeOptions"
            @update:model-value="proxyMode = $event as ProxyModeChoice"
          />
          <input
            v-if="proxyMode === 'custom'"
            v-model="customProxy"
            type="text"
            :placeholder="t('onboarding.proxyPlaceholder')"
            class="ui-input rounded-xl px-3 py-2 font-mono text-[11px]"
          />
          <UiInsetPanel v-if="proxyFeedback" tone="rose" class="text-[11px]">
            {{ proxyFeedback }}
          </UiInsetPanel>
        </div>
      </section>

      <!-- 2. Tarou Extension Host Status -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-bold text-[13px] text-label-primary">
            <Puzzle class="w-4 h-4 text-sys-blue" />
            <span>{{ t('onboarding.tarouSection') }}</span>
          </div>
          <UiBadge :variant="store.tarouStatus.loaded ? 'green' : 'amber'" dot>
            {{
              store.tarouStatus.loaded
                ? t('onboarding.tarouMounted', { version: store.tarouStatus.version ?? '?' })
                : t('onboarding.tarouNotDetected')
            }}
          </UiBadge>
        </div>

        <template v-if="store.tarouStatus.loaded">
          <UiInsetPanel tone="emerald" class="flex items-center gap-2.5 text-[11px]">
            <CheckCircle2 class="w-4 h-4 shrink-0" />
            <div class="min-w-0">
              <div class="font-semibold">
                {{
                  t('onboarding.tarouAutoLoaded', {
                    name: store.tarouStatus.name || 'Tarou',
                    source: tarouSourceLabel,
                  })
                }}
              </div>
              <div class="font-mono text-[10px] opacity-85 truncate">
                {{ store.tarouStatus.sourceDir }}
              </div>
            </div>
          </UiInsetPanel>
        </template>

        <template v-else>
          <UiInsetPanel class="text-[11px] text-label-secondary leading-relaxed space-y-1">
            <div class="font-semibold text-sys-amber">
              {{ t('onboarding.tarouMissingTitle', { source: tarouSourceLabel }) }}
            </div>
            <p>
              {{ t('onboarding.tarouMissingPrefix') }}<code class="font-mono text-label-primary">manifest.json</code>{{ t('onboarding.tarouMissingMid') }}<code class="font-mono text-label-primary">background.js</code>{{ t('onboarding.tarouMissingSuffix') }}
            </p>
            <p v-if="store.tarouStatus.error" class="text-sys-red">
              {{ t('onboarding.tarouProbeInfo', { error: store.tarouStatus.error }) }}
            </p>
          </UiInsetPanel>
          <div class="flex items-center gap-2">
            <UiButton variant="primary" @click="store.selectTarouDir()">
              <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
              {{ t('onboarding.selectTarouDir') }}
            </UiButton>
            <UiButton variant="desktop" :disabled="finishing" @click="skipTarouAndEnter">
              {{ t('onboarding.skipTarou') }}
            </UiButton>
          </div>
        </template>
      </section>

      <!-- Footer CTA -->
      <div class="pt-0.5">
        <UiButton
          variant="primary"
          size="md"
          class="w-full py-2.5"
          :loading="finishing"
          @click="finishOnboarding"
        >
          {{ finishing ? t('onboarding.savingAndEnter') : t('onboarding.finishAndStart') }}
        </UiButton>
      </div>
    </div>
  </div>
</template>
