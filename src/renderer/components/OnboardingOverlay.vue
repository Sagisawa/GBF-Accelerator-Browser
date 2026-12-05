<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  CheckCircle2,
  Compass,
  FolderOpen,
  Globe,
  HardDrive,
  RefreshCw,
  Search,
  Zap,
} from 'lucide-vue-next'
import { GAME_ENTRY_ORIGINS, type AppLanguage, type GameEntryId } from '@shared/types'
import { describeExtensionLoadFailure } from '@shared/extensionLoadFailure'
import { useI18n } from '../i18n'
import { useShellStore, type UpstreamCandidate } from '../stores/shellStore'
import type { CandidateLatencyEntry } from '../utils/latency'
import TarouDogIcon from './ui/TarouDogIcon.vue'
import UiBadge from './ui/UiBadge.vue'
import BrandLogo from './ui/BrandLogo.vue'
import UiButton from './ui/UiButton.vue'
import UiInsetPanel from './ui/UiInsetPanel.vue'
import UiSegmentedControl from './ui/UiSegmentedControl.vue'
import UpstreamCandidatesPanel from './UpstreamCandidatesPanel.vue'

const store = useShellStore()
const { t } = useI18n()

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: AppLanguage; label: string }> = [
  { value: 'zh', label: '简中' },
  { value: 'ja', label: '日本語' },
  { value: 'en', label: 'EN' },
]

type ProxyModeChoice = 'system' | 'auto' | 'direct' | 'custom'

const isManagedEngine = computed(() => store.managedProxyState.supported)

const proxyModeOptions = computed(() => {
  const base = [
    { value: 'custom', label: t('onboarding.proxyCustom') },
    { value: 'direct', label: t('onboarding.proxyDirect') },
    { value: 'auto', label: t('onboarding.proxyAuto') },
  ]
  if (isManagedEngine.value) {
    return [{ value: 'system', label: t('onboarding.proxySystem') }, ...base]
  }
  return base
})

const proxyMode = ref<ProxyModeChoice>('auto')
const customProxy = ref('')
const selectedGameEntry = ref<GameEntryId>(store.appSettings.gameEntry)
const finishing = ref(false)
const refreshingSystemProxy = ref(false)
const detectingUpstream = ref(false)
const detectedProxies = ref<UpstreamCandidate[]>([])
const detectProxyNote = ref<string | null>(null)
const detectProxyNoteTone = ref<'amber' | 'rose'>('amber')
const comparingCandidates = ref(false)
const candidateLatencyMap = ref<Record<string, CandidateLatencyEntry>>({})
const proxyFeedback = ref<string | null>(null)
let compareRequestSeq = 0

const gameEntryOptions = computed<
  ReadonlyArray<{
    id: GameEntryId
    title: string
    badge: string
    url: string
    desc: string
  }>
>(() => [
  {
    id: 'web',
    title: t('onboarding.entryWebTitle'),
    badge: t('onboarding.entryBadgeWeb'),
    url: `${GAME_ENTRY_ORIGINS.web}/`,
    desc: t('onboarding.entryWebDesc'),
  },
  {
    id: 'steam',
    title: t('onboarding.entrySteamTitle'),
    badge: t('onboarding.entryBadgeSteam'),
    url: `${GAME_ENTRY_ORIGINS.steam}/`,
    desc: t('onboarding.entrySteamDesc'),
  },
  {
    id: 'gree',
    title: t('onboarding.entryGreeTitle'),
    badge: t('onboarding.entryBadgeGree'),
    url: `${GAME_ENTRY_ORIGINS.gree}/`,
    desc: t('onboarding.entryGreeDesc'),
  },
])

watch(
  () => store.appSettings.gameEntry,
  (entry) => {
    selectedGameEntry.value = entry
  },
  { immediate: true },
)

const systemProxyStatusText = computed(() => {
  const mp = store.managedProxyState
  if (mp.appliedMode === 'system' && mp.appliedUpstreamProxy) {
    return t('onboarding.systemProxyDetected', { proxy: mp.appliedUpstreamProxy })
  }
  if (mp.appliedMode === 'auto' && mp.appliedUpstreamProxy) {
    return t('onboarding.systemProxyFallbackAuto', { proxy: mp.appliedUpstreamProxy })
  }
  return t('onboarding.systemProxyFallbackDirect')
})

watch(
  [() => store.goConfig, () => store.managedProxyState],
  ([cfg, mp]) => {
    if (mp.supported && mp.followSystemProxy) {
      proxyMode.value = 'system'
      return
    }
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
  if (src === 'default-mac-home') return '~/Chrome-Extension-Tarou'
  if (src === 'mac-downloads') return '~/Downloads/Chrome-Extension-Tarou'
  if (src === 'mac-documents') return '~/Documents/Chrome-Extension-Tarou'
  if (src === 'mac-app-support') return '~/Library/Application Support/.../tarou'
  if (src === 'bundled-extensions') return t('onboarding.tarouSrcBundled')
  if (src.startsWith('scan:')) return `${src.slice(5)}:\\Chrome-Extension-Tarou`
  return src
})

// Onboarding hits the same three outcomes as the panel: no directory, directory
// present but the extension failed to load, or disabled. Only the first one is
// a "missing folder" problem, so keep the copy honest.
const tarouDirFound = computed(() => Boolean(store.tarouStatus.sourceDir))

const tarouFailureReason = computed(() => {
  const failure = store.tarouStatus.loadFailure
  if (!failure) return null
  const message = describeExtensionLoadFailure(failure)
  return t(message.key, message.params)
})

/** Localized reason when available, otherwise the raw probe message. */
const tarouProbeDetail = computed(
  () => tarouFailureReason.value ?? store.tarouStatus.error ?? '',
)

async function refreshSystemProxyInOnboarding(): Promise<void> {
  if (!isManagedEngine.value || refreshingSystemProxy.value) return
  refreshingSystemProxy.value = true
  try {
    await store.refreshSystemProxy()
  } finally {
    refreshingSystemProxy.value = false
  }
}

function resetCandidateLatency(): void {
  compareRequestSeq += 1
  comparingCandidates.value = false
  candidateLatencyMap.value = {}
}

async function detectUpstreamInOnboarding(): Promise<void> {
  if (!isEngineConnected.value || detectingUpstream.value) return
  detectingUpstream.value = true
  detectProxyNote.value = null
  detectProxyNoteTone.value = 'amber'
  proxyFeedback.value = null
  resetCandidateLatency()
  try {
    const res = await store.detectUpstreamProxies()
    detectedProxies.value = res.candidates
    if (!res.ok) {
      detectProxyNoteTone.value = 'rose'
      detectProxyNote.value = res.error ?? t('accelerator.detectProxyFailed')
      return
    }
    if (res.found && res.primary) {
      if (!customProxy.value.trim()) {
        customProxy.value = res.primary
      }
    } else {
      detectProxyNoteTone.value = 'amber'
      detectProxyNote.value = t('accelerator.detectProxyNone')
    }
  } finally {
    detectingUpstream.value = false
  }
}

function selectUpstreamCandidate(cand: UpstreamCandidate): void {
  customProxy.value = cand.url
  proxyFeedback.value = null
}

function dismissDetectedProxies(): void {
  detectedProxies.value = []
  detectProxyNote.value = null
  resetCandidateLatency()
}

async function handleCompareCandidatesInOnboarding(): Promise<void> {
  if (!isEngineConnected.value || comparingCandidates.value || detectedProxies.value.length === 0) return
  const targets = detectedProxies.value.map((c) => c.url)
  const seq = ++compareRequestSeq
  comparingCandidates.value = true
  const initialMap: Record<string, CandidateLatencyEntry> = {}
  for (const url of targets) {
    initialMap[url] = { status: 'testing' }
  }
  candidateLatencyMap.value = initialMap

  try {
    await Promise.all(
      targets.map(async (url) => {
        const result = await store.testUpstreamLatency(url)
        if (seq !== compareRequestSeq) return
        candidateLatencyMap.value = {
          ...candidateLatencyMap.value,
          [url]: { status: 'done', result },
        }
      }),
    )
  } finally {
    if (seq === compareRequestSeq) {
      comparingCandidates.value = false
    }
  }
}

onBeforeUnmount(() => {
  compareRequestSeq += 1
})

function onSelectProxyMode(nextMode: string): void {
  proxyMode.value = nextMode as ProxyModeChoice
  proxyFeedback.value = null
}

async function saveProxySettingsIfNeeded(): Promise<boolean> {
  if (store.engineInfo.mode === 'unavailable') return true

  if (proxyMode.value === 'system' && isManagedEngine.value) {
    proxyFeedback.value = null
    const nextState = await store.setFollowSystemProxy(true)
    if (nextState.noteCode === 'syncFailed') {
      proxyFeedback.value = nextState.noteDetail || t('onboarding.proxySaveFailed')
      return false
    }
    return true
  }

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

  if (isManagedEngine.value && store.managedProxyState.followSystemProxy) {
    await store.setFollowSystemProxy(false)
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
    if (selectedGameEntry.value !== store.appSettings.gameEntry) {
      await store.setGameEntry(selectedGameEntry.value)
    }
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
    if (selectedGameEntry.value !== store.appSettings.gameEntry) {
      await store.setGameEntry(selectedGameEntry.value)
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
    if (selectedGameEntry.value !== store.appSettings.gameEntry) {
      await store.setGameEntry(selectedGameEntry.value)
    }
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}
</script>

<template>
  <div
    class="fixed inset-x-0 bottom-0 top-[34px] z-50 flex items-center justify-center bg-slate-950/60 dark:bg-[#050810]/75 backdrop-blur-md p-2.5 sm:p-4"
  >
    <div
      class="w-full max-w-[600px] max-h-full overflow-y-auto liquid-glass rounded-[20px] p-3.5 sm:p-5 flex flex-col gap-4 text-[12.5px] text-label-primary animate-modal-in"
    >
      <!-- Brand Header -->
      <div class="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
        <div class="flex items-center gap-3 min-w-0 flex-1 basis-[260px]">
          <BrandLogo
            class="w-10 h-10 shrink-0 drop-shadow-[0_4px_12px_rgba(251,114,153,0.45)] dark:drop-shadow-[0_4px_12px_rgba(56,189,248,0.4)]"
          />
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h1 class="text-[17px] font-bold text-label-primary tracking-tight">
                {{ t('onboarding.title') }}
              </h1>
              <UiBadge variant="blue" mono>Powered by GBF-Accelerator</UiBadge>
            </div>
            <p class="text-[12px] text-label-secondary mt-1">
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

      <!-- 1. Game Entry Platform Selection -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-semibold text-[14px] text-label-primary">
            <Compass class="w-4 h-4 text-sys-blue" />
            <span>{{ t('onboarding.entrySection') }}</span>
          </div>
          <UiBadge variant="blue" mono>
            {{
              selectedGameEntry === 'steam'
                ? t('onboarding.entryBadgeSteam')
                : selectedGameEntry === 'gree'
                  ? t('onboarding.entryBadgeGree')
                  : t('onboarding.entryBadgeWeb')
            }}
          </UiBadge>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            v-for="opt in gameEntryOptions"
            :key="opt.id"
            type="button"
            class="text-left rounded-xl p-3 border transition-all cursor-pointer flex flex-col gap-1.5"
            :class="[
              opt.id === 'gree' ? 'sm:col-span-2' : '',
              selectedGameEntry === opt.id
                ? 'bg-sys-blueBg/70 border-sky-500/60 ring-1 ring-sky-500/30'
                : 'inset-panel border-hairline hover:border-sky-500/35',
            ]"
            @click="selectedGameEntry = opt.id"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-[12.5px] text-label-primary">{{ opt.title }}</span>
              <CheckCircle2
                v-if="selectedGameEntry === opt.id"
                class="w-4 h-4 text-sys-blue shrink-0"
              />
            </div>
            <div class="font-mono text-[11px] text-sys-blue truncate">{{ opt.url }}</div>
            <p class="text-[11.5px] text-label-secondary leading-snug">{{ opt.desc }}</p>
          </button>
        </div>
      </section>

      <!-- 2. Go Engine, Cache & Upstream Proxy -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-semibold text-[14px] text-label-primary">
            <Zap class="w-4 h-4 text-sys-blue" />
            <span>{{ t('onboarding.engineSection') }}</span>
          </div>
          <UiBadge :variant="isEngineConnected ? 'green' : 'red'" dot :pulse="isEngineConnected">
            {{ engineStatusLabel }}
          </UiBadge>
        </div>

        <UiInsetPanel v-if="store.engineInfo.error" tone="rose" class="text-[12px]">
          {{ store.engineInfo.error }}
        </UiInsetPanel>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-[12px] text-label-secondary">
            <span class="flex items-center gap-1.5 font-medium">
              <HardDrive class="w-3.5 h-3.5 text-label-tertiary" />
              <span>{{ t('onboarding.cacheDir') }}</span>
            </span>
            <span v-if="store.engineInfo.cacheSource" class="font-mono text-[11px] text-label-tertiary">
              {{ t('onboarding.cacheSource', { source: store.engineInfo.cacheSource }) }}
            </span>
          </div>
          <UiInsetPanel borderless class="font-mono text-[12px] text-label-primary break-all px-3 py-2">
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
          <div class="flex items-center gap-1.5 text-[12px] text-label-primary font-semibold">
            <Globe class="w-3.5 h-3.5 text-sys-blue" />
            <span>{{ t('onboarding.upstreamMode') }}</span>
          </div>
          <UiSegmentedControl
            :model-value="proxyMode"
            :options="proxyModeOptions"
            @update:model-value="onSelectProxyMode"
          />
          <UiInsetPanel
            v-if="proxyMode === 'system' && isManagedEngine"
            tone="sky"
            borderless
            class="flex items-center justify-between gap-2 text-[12px] px-3 py-2"
          >
            <span class="font-mono text-label-primary break-all">
              {{ systemProxyStatusText }}
            </span>
            <UiButton
              size="xs"
              variant="desktop"
              class="shrink-0"
              :loading="refreshingSystemProxy"
              @click="refreshSystemProxyInOnboarding"
            >
              <template #icon><RefreshCw class="w-3 h-3" /></template>
              {{ t('onboarding.refreshSystemProxy') }}
            </UiButton>
          </UiInsetPanel>
          <div v-if="proxyMode === 'custom'" class="flex flex-col gap-2">
            <div class="flex items-center gap-2">
              <input
                v-model="customProxy"
                type="text"
                :placeholder="t('onboarding.proxyPlaceholder')"
                class="ui-input flex-1 min-w-0 rounded-xl px-3 py-2 font-mono text-[12px]"
                @input="proxyFeedback = null"
              />
              <UiButton
                variant="desktop"
                size="sm"
                class="shrink-0 py-2"
                :disabled="!isEngineConnected"
                :loading="detectingUpstream"
                @click="detectUpstreamInOnboarding"
              >
                <template #icon><Search class="w-3.5 h-3.5" /></template>
                {{ t('accelerator.detectProxy') }}
              </UiButton>
            </div>
            <UpstreamCandidatesPanel
              :candidates="detectedProxies"
              :active-url="customProxy.trim()"
              :note="detectProxyNote"
              :note-tone="detectProxyNoteTone"
              :action-label="t('accelerator.detectProxySelectAction')"
              :can-compare="isEngineConnected"
              :comparing="comparingCandidates"
              :latency-map="candidateLatencyMap"
              @select="selectUpstreamCandidate"
              @dismiss="dismissDetectedProxies"
              @compare="handleCompareCandidatesInOnboarding"
            />
          </div>
          <UiInsetPanel v-if="proxyFeedback" tone="rose" class="text-[12px]">
            {{ proxyFeedback }}
          </UiInsetPanel>
        </div>
      </section>

      <!-- 2. Tarou Extension Host Status -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-semibold text-[14px] text-label-primary">
            <TarouDogIcon class="w-4 h-4 text-sys-blue" />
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
          <UiInsetPanel tone="emerald" class="flex items-center gap-2.5 text-[12px]">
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
              <div class="font-mono text-[11px] opacity-85 truncate">
                {{ store.tarouStatus.sourceDir }}
              </div>
            </div>
          </UiInsetPanel>
        </template>

        <template v-else>
          <UiInsetPanel borderless class="text-[12px] text-label-secondary leading-relaxed space-y-1 px-3 py-2.5">
            <div class="font-semibold text-sys-amber">
              {{
                tarouDirFound
                  ? t('onboarding.tarouLoadFailedTitle', { source: tarouSourceLabel })
                  : t('onboarding.tarouMissingTitle', { source: tarouSourceLabel })
              }}
            </div>
            <p>
              {{ t('onboarding.tarouMissingPrefix') }}<code class="code-chip">manifest.json</code>{{ t('onboarding.tarouMissingMid') }}<code class="code-chip">background.js</code>{{ t('onboarding.tarouMissingSuffix') }}
            </p>
            <p v-if="tarouProbeDetail" class="text-sys-red">
              {{ t('onboarding.tarouProbeInfo', { error: tarouProbeDetail }) }}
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
