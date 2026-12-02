<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { ChevronDown, ChevronUp, Gauge, Globe, RefreshCw, Search } from 'lucide-vue-next'
import {
  useShellStore,
  type GoConfig,
  type LatencyTestResult,
  type UpstreamCandidate,
} from '../../stores/shellStore'
import { useI18n } from '../../i18n'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiCompoundField from '../../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'

const store = useShellStore()
const { t } = useI18n()

const upstreamInput = ref('')
const directMode = ref(false)
const enableRamCache = ref(true)
const ramCacheMaxMb = ref(256)
const enablePrefetch = ref(true)
const enableRamWarmup = ref(false)
const shimakazeMode = ref(false)
const verifyUpstreamTls = ref(true)
const showAdvanced = ref(false)
const pendingPatchCount = ref(0)
const upstreamInputFocused = ref(false)
let patchQueue: Promise<void> = Promise.resolve()
let lastSubmittedUpstream: string | null = null

const detectingUpstream = ref(false)
const detectedProxies = ref<UpstreamCandidate[]>([])
const detectProxyNote = ref<string | null>(null)
const testingLatency = ref(false)
const latencyResult = ref<LatencyTestResult | null>(null)
const refreshingSystemProxy = ref(false)

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const isManagedFollowSystemProxy = computed(
  () => store.managedProxyState.supported && store.managedProxyState.followSystemProxy,
)

const systemProxyStatusText = computed(() => {
  const mp = store.managedProxyState
  if (mp.appliedMode === 'system' && mp.appliedUpstreamProxy) {
    return t('accelerator.systemProxyStatusSystem', { proxy: mp.appliedUpstreamProxy })
  }
  if (mp.appliedMode === 'auto' && mp.appliedUpstreamProxy) {
    return t('accelerator.systemProxyStatusAuto', { proxy: mp.appliedUpstreamProxy })
  }
  return t('accelerator.systemProxyStatusDirect')
})

const systemProxyNoteText = computed(() => {
  const mp = store.managedProxyState
  if (mp.noteCode === 'selfLoopSkipped') return t('accelerator.systemProxySelfLoopWarn')
  if (mp.noteCode === 'unsupportedSocks4') return t('accelerator.systemProxySocks4Warn')
  if (mp.noteCode === 'syncFailed') {
    return t('accelerator.systemProxySyncFailed', { error: mp.noteDetail ?? t('common.unknownError') })
  }
  return null
})

const RAM_LIMIT_OPTIONS = [
  { value: '128', label: '128M' },
  { value: '256', label: '256M' },
  { value: '512', label: '512M' },
  { value: '1024', label: '1024M' },
] as const

function syncFromGoConfig(cfg: GoConfig, options?: { preserveUpstreamInput?: boolean }): void {
  if (!options?.preserveUpstreamInput && !upstreamInputFocused.value) {
    upstreamInput.value = cfg.upstream_proxy ?? ''
  }
  directMode.value = Boolean(cfg.direct_mode)
  enableRamCache.value = Boolean(cfg.enable_ram_cache)
  if (typeof cfg.ram_cache_max_mb === 'number' && Number.isFinite(cfg.ram_cache_max_mb) && cfg.ram_cache_max_mb > 0) {
    ramCacheMaxMb.value = cfg.ram_cache_max_mb
  }
  enablePrefetch.value = Boolean(cfg.enable_prefetch)
  enableRamWarmup.value = Boolean(cfg.enable_ram_warmup)
  shimakazeMode.value = Boolean(cfg.shimakaze_mode)
  verifyUpstreamTls.value = cfg.verify_upstream_tls !== false
}

watch(
  () => store.goConfig,
  (cfg) => {
    if (!cfg || pendingPatchCount.value > 0) return
    lastSubmittedUpstream = null
    syncFromGoConfig(cfg)
  },
  { immediate: true },
)

const ramLimitPresetValue = computed(() => {
  const current = String(ramCacheMaxMb.value)
  return RAM_LIMIT_OPTIONS.some((opt) => opt.value === current) ? current : ''
})

type BooleanGoConfigKey =
  | 'direct_mode'
  | 'enable_ram_cache'
  | 'enable_prefetch'
  | 'enable_ram_warmup'
  | 'shimakaze_mode'
  | 'verify_upstream_tls'

const booleanConfigRefs: Record<BooleanGoConfigKey, Ref<boolean>> = {
  direct_mode: directMode,
  enable_ram_cache: enableRamCache,
  enable_prefetch: enablePrefetch,
  enable_ram_warmup: enableRamWarmup,
  shimakaze_mode: shimakazeMode,
  verify_upstream_tls: verifyUpstreamTls,
}

function patchGoConfig(patch: Partial<GoConfig>): Promise<boolean> {
  if (!isConnected.value) return Promise.resolve(false)
  pendingPatchCount.value += 1
  const task = patchQueue.then(async () => {
    let ok = false
    try {
      ok = await store.applyConfigPatch(patch)
      return ok
    } finally {
      pendingPatchCount.value = Math.max(0, pendingPatchCount.value - 1)
      if (!ok && 'upstream_proxy' in patch) {
        lastSubmittedUpstream = null
      }
      if (pendingPatchCount.value === 0 && store.goConfig) {
        syncFromGoConfig(store.goConfig, {
          preserveUpstreamInput: !ok && 'upstream_proxy' in patch,
        })
        if (ok) {
          lastSubmittedUpstream = null
        }
      }
    }
  })
  patchQueue = task.then(
    () => undefined,
    () => undefined,
  )
  return task
}

function setBooleanConfig(key: BooleanGoConfigKey, next: boolean): void {
  if (!isConnected.value) return
  const targetRef = booleanConfigRefs[key]
  if (targetRef.value === next) return
  targetRef.value = next
  void patchGoConfig({ [key]: next })
}

function commitUpstreamProxy(): Promise<boolean> {
  if (!isConnected.value || directMode.value) return Promise.resolve(false)
  const next = upstreamInput.value.trim()
  upstreamInput.value = next
  const current = (store.goConfig?.upstream_proxy ?? '').trim()
  if (next === (lastSubmittedUpstream ?? current)) return Promise.resolve(true)
  lastSubmittedUpstream = next
  return patchGoConfig({ upstream_proxy: next })
}

function onUpstreamBlur(): void {
  upstreamInputFocused.value = false
  void commitUpstreamProxy()
}

function selectUpstreamCandidate(url: string): void {
  if (!isConnected.value || directMode.value) return
  upstreamInput.value = url
  void commitUpstreamProxy()
}

function onSelectRamPreset(value: string): void {
  if (!isConnected.value) return
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed === ramCacheMaxMb.value) return
  ramCacheMaxMb.value = parsed
  void patchGoConfig({ ram_cache_max_mb: parsed })
}

const latencyWarmStats = computed(() => {
  const res = latencyResult.value
  if (!res || !res.ok || res.error) return null
  const samples = Array.isArray(res.warm_samples)
    ? res.warm_samples
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .map((v) => Math.round(v))
        .sort((a, b) => a - b)
    : []
  const min =
    typeof res.warm_min_ms === 'number' && Number.isFinite(res.warm_min_ms)
      ? Math.round(res.warm_min_ms)
      : (samples[0] ?? null)
  const mid =
    typeof res.warm_mid_ms === 'number' && Number.isFinite(res.warm_mid_ms)
      ? Math.round(res.warm_mid_ms)
      : samples.length > 0
        ? samples[Math.floor(samples.length / 2)]
        : null
  const max =
    typeof res.warm_max_ms === 'number' && Number.isFinite(res.warm_max_ms)
      ? Math.round(res.warm_max_ms)
      : samples.length > 0
        ? samples[samples.length - 1]
        : null
  if (min === null && mid === null && max === null) return null
  return {
    min: min ?? mid ?? max ?? 0,
    mid: mid ?? min ?? max ?? 0,
    max: max ?? mid ?? min ?? 0,
    multi: samples.length > 1 || (min !== null && max !== null && min !== max),
  }
})

const latencyBadgeToneClass = computed(() => {
  const res = latencyResult.value
  if (!res || !res.ok || res.error) return 'text-sys-red'
  const warm = latencyWarmStats.value?.mid ?? res.warm_mid_ms ?? res.cold_ms ?? 0
  if (warm <= 250) return 'text-sys-green'
  if (warm <= 600) return 'text-sys-amber'
  return 'text-sys-red'
})

async function handleDetectUpstream(): Promise<void> {
  if (!isConnected.value || detectingUpstream.value) return
  detectingUpstream.value = true
  detectProxyNote.value = null
  try {
    const res = await store.detectUpstreamProxies()
    detectedProxies.value = res.candidates
    if (!res.ok) {
      detectProxyNote.value = res.error ?? t('accelerator.detectProxyFailed')
      return
    }
    if (res.found && res.primary) {
      if (!directMode.value && !upstreamInput.value.trim()) {
        upstreamInput.value = res.primary
        await commitUpstreamProxy()
      }
    } else {
      detectProxyNote.value = t('accelerator.detectProxyNone')
    }
  } finally {
    detectingUpstream.value = false
  }
}

async function handleTestLatency(): Promise<void> {
  if (!isConnected.value || testingLatency.value) return
  testingLatency.value = true
  try {
    const targetProxy = isManagedFollowSystemProxy.value
      ? undefined
      : (directMode.value ? 'direct' : upstreamInput.value.trim()) || undefined
    latencyResult.value = await store.testUpstreamLatency(targetProxy)
  } finally {
    testingLatency.value = false
  }
}

async function onToggleFollowSystemProxy(enabled: boolean): Promise<void> {
  if (!store.managedProxyState.supported || refreshingSystemProxy.value) return
  refreshingSystemProxy.value = true
  try {
    await store.setFollowSystemProxy(enabled)
  } finally {
    refreshingSystemProxy.value = false
  }
}

async function handleRefreshSystemProxy(): Promise<void> {
  if (!store.managedProxyState.supported || refreshingSystemProxy.value) return
  refreshingSystemProxy.value = true
  try {
    await store.refreshSystemProxy()
  } finally {
    refreshingSystemProxy.value = false
  }
}

onBeforeUnmount(() => {
  upstreamInputFocused.value = false
  void commitUpstreamProxy()
})
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('accelerator.strategyTitle')">
      <template #icon><Globe class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <UiSettingRow
      v-if="store.managedProxyState.supported"
      :model-value="store.managedProxyState.followSystemProxy"
      :label="t('accelerator.followSystemProxyLabel')"
      :description="t('accelerator.followSystemProxyDesc')"
      @update:model-value="onToggleFollowSystemProxy"
    />

    <div v-if="isManagedFollowSystemProxy" class="flex flex-col gap-2">
      <UiInsetPanel
        :tone="store.managedProxyState.noteCode === 'syncFailed' ? 'rose' : 'sky'"
        borderless
        class="text-[12px] space-y-1 px-3 py-2"
      >
        <div class="font-mono text-label-primary break-all">
          {{ systemProxyStatusText }}
        </div>
        <div v-if="systemProxyNoteText" class="text-[11.5px] text-sys-amber leading-relaxed">
          {{ systemProxyNoteText }}
        </div>
      </UiInsetPanel>

      <div class="grid grid-cols-2 gap-2">
        <UiButton
          size="sm"
          variant="desktop"
          :disabled="!isConnected"
          :loading="refreshingSystemProxy"
          @click="handleRefreshSystemProxy"
        >
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.refreshSystemProxy') }}
        </UiButton>
        <UiButton
          size="sm"
          variant="desktop"
          :disabled="!isConnected"
          :loading="testingLatency"
          @click="handleTestLatency"
        >
          <template #icon><Gauge class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.latencyTest') }}
        </UiButton>
      </div>
    </div>

    <div v-else class="flex flex-col gap-2">
      <span class="text-[12px] font-medium text-label-secondary">
        {{ t('accelerator.upstreamLabel') }}
      </span>
      <UiCompoundField>
        <input
          v-model="upstreamInput"
          type="text"
          :disabled="!isConnected || directMode"
          placeholder="socks5://127.0.0.1:7897"
          class="flex-1 px-2.5 py-1 font-mono text-[12px]"
          @focus="upstreamInputFocused = true"
          @blur="onUpstreamBlur"
          @keydown.enter="commitUpstreamProxy"
        />
      </UiCompoundField>

      <div class="grid grid-cols-2 gap-2">
        <UiButton
          size="sm"
          variant="desktop"
          :disabled="!isConnected"
          :loading="detectingUpstream"
          @click="handleDetectUpstream"
        >
          <template #icon><Search class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.detectProxy') }}
        </UiButton>
        <UiButton
          size="sm"
          variant="desktop"
          :disabled="!isConnected"
          :loading="testingLatency"
          @click="handleTestLatency"
        >
          <template #icon><Gauge class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.latencyTest') }}
        </UiButton>
      </div>

      <div v-if="detectedProxies.length > 0" class="flex flex-wrap gap-1.5 pt-0.5">
        <button
          v-for="cand in detectedProxies"
          :key="cand.url"
          type="button"
          :disabled="!isConnected || directMode"
          class="px-2.5 py-1 rounded-full text-[11px] font-mono border border-hairline bg-slate-500/10 hover:bg-sky-500/15 hover:text-sys-blue text-label-secondary transition-colors cursor-pointer disabled:opacity-50"
          :title="cand.url"
          @click="selectUpstreamCandidate(cand.url)"
        >
          {{ cand.name ? `${cand.name}: ${cand.url}` : cand.url }}
        </button>
      </div>

      <div v-else-if="detectProxyNote" class="text-[12px] text-label-tertiary leading-relaxed">
        {{ detectProxyNote }}
      </div>
    </div>

    <UiInsetPanel
      v-if="latencyResult"
      :tone="latencyResult.ok && !latencyResult.error ? 'neutral' : 'rose'"
      borderless
      class="text-[12px] space-y-1.5 px-3 py-2"
    >
      <div class="text-label-tertiary text-[11px] truncate">
        {{ latencyResult.route_desc || t('accelerator.routeDescFallback') }}
      </div>
      <div
        v-if="latencyResult.ok && !latencyResult.error"
        class="font-mono tnum font-semibold space-y-0.5"
        :class="latencyBadgeToneClass"
      >
        <div>
          {{ t('accelerator.coldLabel') }} {{ Math.round(latencyResult.cold_ms ?? 0) }} ms
        </div>
        <div v-if="latencyWarmStats">
          {{ t('accelerator.warmLabel') }}
          {{
            latencyWarmStats.multi
              ? t('accelerator.warmStats', {
                  min: latencyWarmStats.min,
                  mid: latencyWarmStats.mid,
                  max: latencyWarmStats.max,
                })
              : `${latencyWarmStats.mid} ms`
          }}
        </div>
      </div>
      <div v-else class="text-sys-red break-all">
        {{ latencyResult.error || t('accelerator.latencyFailed') }}
      </div>
    </UiInsetPanel>

    <div class="flex flex-col">
      <UiSettingRow
        v-if="!isManagedFollowSystemProxy"
        :model-value="directMode"
        :disabled="!isConnected"
        :label="t('accelerator.directModeLabel')"
        :description="t('accelerator.directModeDesc')"
        @update:model-value="setBooleanConfig('direct_mode', $event)"
      />
      <UiSettingRow
        :model-value="enableRamCache"
        :disabled="!isConnected"
        :label="t('accelerator.ramCacheLabel')"
        :description="t('accelerator.ramCacheDesc')"
        @update:model-value="setBooleanConfig('enable_ram_cache', $event)"
      >
        <div v-if="enableRamCache" class="pt-1 space-y-2">
          <div class="flex items-center justify-between text-[12px]">
            <span class="text-label-secondary">{{ t('accelerator.ramLimitLabel') }}</span>
            <span class="font-mono tnum font-semibold text-label-primary">
              {{ ramCacheMaxMb }} MB
            </span>
          </div>
          <UiSegmentedControl
            :model-value="ramLimitPresetValue"
            :options="RAM_LIMIT_OPTIONS"
            :disabled="!isConnected"
            size="xs"
            @update:model-value="onSelectRamPreset"
          />
        </div>
      </UiSettingRow>
      <UiSettingRow
        :model-value="enablePrefetch"
        :disabled="!isConnected"
        :label="t('accelerator.prefetchLabel')"
        :description="t('accelerator.prefetchDesc')"
        @update:model-value="setBooleanConfig('enable_prefetch', $event)"
      />
    </div>

    <button
      type="button"
      class="flex items-center justify-between w-full px-2.5 py-2 rounded-lg text-[12px] font-medium text-label-secondary hover:text-label-primary hover:bg-slate-500/10 transition-colors cursor-pointer"
      @click="showAdvanced = !showAdvanced"
    >
      <span>{{ t('accelerator.advancedToggle') }}</span>
      <ChevronUp v-if="showAdvanced" class="w-4 h-4" />
      <ChevronDown v-else class="w-4 h-4" />
    </button>

    <div v-if="showAdvanced" class="flex flex-col pl-1">
      <UiSettingRow
        :model-value="enableRamWarmup"
        :disabled="!isConnected"
        :label="t('accelerator.warmupLabel')"
        :description="t('accelerator.warmupDesc')"
        @update:model-value="setBooleanConfig('enable_ram_warmup', $event)"
      />
      <UiSettingRow
        :model-value="shimakazeMode"
        :disabled="!isConnected"
        :label="t('accelerator.shimakazeLabel')"
        :description="t('accelerator.shimakazeDesc')"
        @update:model-value="setBooleanConfig('shimakaze_mode', $event)"
      />
      <UiSettingRow
        :model-value="verifyUpstreamTls"
        :disabled="!isConnected"
        :label="t('accelerator.verifyTlsLabel')"
        :description="t('accelerator.verifyTlsDesc')"
        @update:model-value="setBooleanConfig('verify_upstream_tls', $event)"
      />
    </div>

    <UiInsetPanel v-if="store.statusMessage" tone="sky" class="text-[12px]">
      {{ store.statusMessage }}
    </UiInsetPanel>
  </UiCard>
</template>
