<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { CheckCircle2, ChevronDown, Gauge, Globe, Loader2, RefreshCw, Search, ShieldCheck, X } from 'lucide-vue-next'
import {
  useShellStore,
  type GoConfig,
  type LatencyTestResult,
  type UpstreamCandidate,
} from '../../stores/shellStore'
import { useI18n } from '../../i18n'
import type { CandidateLatencyEntry } from '../../utils/latency'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiCompoundField from '../../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UpstreamCandidatesPanel from '../../components/UpstreamCandidatesPanel.vue'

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
const detectProxyNoteTone = ref<'amber' | 'rose'>('amber')
const savingUpstream = ref(false)
const applyingCandidateUrl = ref<string | null>(null)
const justAppliedUpstream = ref(false)
const proxyFeedback = ref<{ tone: 'emerald' | 'sky' | 'rose'; text: string } | null>(null)
const testingLatency = ref(false)
const latencyResult = ref<LatencyTestResult | null>(null)
const comparingCandidates = ref(false)
const candidateLatencyMap = ref<Record<string, CandidateLatencyEntry>>({})
const refreshingSystemProxy = ref(false)
const enablingCompatMode = ref(false)

let upstreamRequestSeq = 0
let compareRequestSeq = 0
let feedbackTimer: number | null = null
let appliedIconTimer: number | null = null

type CompatProxyKind = 'shimakaze' | 'acgpower'

function isLoopbackProxyHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  if (lower === 'localhost' || lower === '::1' || lower === '[::1]') return true
  return /^127(?:\.\d{1,3}){3}$/.test(lower)
}

function detectCompatProxyKind(rawUrl: string): CompatProxyKind | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (lower === 'auto' || lower === 'direct') return null
  try {
    const normalized = trimmed.includes('://') ? trimmed : `http://${trimmed}`
    const parsed = new URL(normalized)
    if (!isLoopbackProxyHostname(parsed.hostname)) return null
    if (parsed.port === '8099') return 'shimakaze'
    if (parsed.port === '8123') return 'acgpower'
  } catch {
    return null
  }
  return null
}

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const appliedUpstreamUrl = computed(() => (store.goConfig?.upstream_proxy ?? '').trim())
const isUpstreamDirty = computed(
  () => !directMode.value && upstreamInput.value.trim() !== appliedUpstreamUrl.value,
)
const isManagedFollowSystemProxy = computed(
  () => store.managedProxyState.supported && store.managedProxyState.followSystemProxy,
)
const effectiveUpstreamUrl = computed(() => {
  if (isManagedFollowSystemProxy.value) {
    const mp = store.managedProxyState
    return mp.appliedMode === 'direct' || mp.appliedDirectMode
      ? ''
      : mp.appliedUpstreamProxy.trim()
  }
  return directMode.value ? '' : appliedUpstreamUrl.value
})
const activeCompatTarget = computed<{ url: string; kind: CompatProxyKind; label: string } | null>(() => {
  const url = effectiveUpstreamUrl.value
  const kind = detectCompatProxyKind(url)
  if (!kind) return null
  return {
    url,
    kind,
    label:
      kind === 'acgpower'
        ? t('accelerator.compatTargetAcgpower')
        : t('accelerator.compatTargetShimakaze'),
  }
})
const showCompatSuggestion = computed(() => {
  const target = activeCompatTarget.value
  return (
    isConnected.value &&
    verifyUpstreamTls.value &&
    !shimakazeMode.value &&
    target !== null &&
    store.dismissedCompatProxyUrl !== target.url
  )
})

watch(
  () => activeCompatTarget.value?.url ?? null,
  (url) => {
    if (!url || (store.dismissedCompatProxyUrl && store.dismissedCompatProxyUrl !== url)) {
      store.dismissedCompatProxyUrl = null
    }
  },
  { immediate: true },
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

function clearFeedbackTimer(): void {
  if (feedbackTimer !== null) {
    window.clearTimeout(feedbackTimer)
    feedbackTimer = null
  }
}

function clearAppliedIconTimer(): void {
  if (appliedIconTimer !== null) {
    window.clearTimeout(appliedIconTimer)
    appliedIconTimer = null
  }
}

function clearProxyFeedback(): void {
  clearFeedbackTimer()
  proxyFeedback.value = null
}

function showProxyFeedback(tone: 'emerald' | 'sky' | 'rose', text: string): void {
  clearFeedbackTimer()
  proxyFeedback.value = { tone, text }
  if (tone === 'emerald' || tone === 'sky') {
    feedbackTimer = window.setTimeout(() => {
      proxyFeedback.value = null
      feedbackTimer = null
    }, 3500)
  }
}

function markJustApplied(): void {
  clearAppliedIconTimer()
  justAppliedUpstream.value = true
  appliedIconTimer = window.setTimeout(() => {
    justAppliedUpstream.value = false
    appliedIconTimer = null
  }, 2200)
}

function setBooleanConfig(key: BooleanGoConfigKey, next: boolean): void {
  if (!isConnected.value) return
  const targetRef = booleanConfigRefs[key]
  if (targetRef.value === next) return
  targetRef.value = next
  if (key === 'direct_mode') {
    latencyResult.value = null
  }
  let dismissedUrl: string | null = null
  if (key === 'shimakaze_mode' && !next && activeCompatTarget.value) {
    dismissedUrl = activeCompatTarget.value.url
    store.dismissedCompatProxyUrl = dismissedUrl
  }
  void patchGoConfig({ [key]: next }).then((ok) => {
    if (!ok && dismissedUrl && store.dismissedCompatProxyUrl === dismissedUrl) {
      store.dismissedCompatProxyUrl = null
    }
  })
}

function dismissCompatSuggestion(): void {
  if (activeCompatTarget.value) {
    store.dismissedCompatProxyUrl = activeCompatTarget.value.url
  }
}

async function enableCompatMode(): Promise<void> {
  if (!isConnected.value || enablingCompatMode.value) return
  enablingCompatMode.value = true
  store.dismissedCompatProxyUrl = null
  try {
    const ok = await patchGoConfig({ shimakaze_mode: true })
    if (ok) {
      showProxyFeedback('emerald', t('accelerator.compatSuggestEnabled'))
    } else {
      const errMsg = store.statusMessage || t('accelerator.configApplyFailed')
      store.statusMessage = null
      showProxyFeedback('rose', errMsg)
    }
  } finally {
    enablingCompatMode.value = false
  }
}

async function commitUpstreamProxy(options?: {
  label?: string
  candidateUrl?: string
  notifyIfUnchanged?: boolean
  silent?: boolean
}): Promise<boolean> {
  if (!isConnected.value || directMode.value) return false
  const next = upstreamInput.value.trim()
  upstreamInput.value = next
  const current = (store.goConfig?.upstream_proxy ?? '').trim()
  if (next === (lastSubmittedUpstream ?? current)) {
    if (options?.notifyIfUnchanged && next) {
      showProxyFeedback('sky', t('accelerator.upstreamAlreadyActive', { target: options.label || next }))
    }
    return true
  }
  lastSubmittedUpstream = next
  const seq = ++upstreamRequestSeq
  savingUpstream.value = true
  applyingCandidateUrl.value = options?.candidateUrl ?? null
  justAppliedUpstream.value = false

  const ok = await patchGoConfig({ upstream_proxy: next })
  if (seq === upstreamRequestSeq) {
    savingUpstream.value = false
    applyingCandidateUrl.value = null
    if (!options?.silent) {
      if (ok) {
        latencyResult.value = null
        markJustApplied()
        showProxyFeedback(
          'emerald',
          next
            ? t('accelerator.upstreamSwitched', { target: options?.label || next })
            : t('accelerator.upstreamCleared'),
        )
      } else {
        const errMsg = store.statusMessage || t('accelerator.configApplyFailed')
        store.statusMessage = null
        showProxyFeedback('rose', errMsg)
      }
    }
  }
  return ok
}

function onUpstreamInput(): void {
  justAppliedUpstream.value = false
}

function onUpstreamBlur(): void {
  upstreamInputFocused.value = false
  void commitUpstreamProxy()
}

function selectUpstreamCandidate(cand: UpstreamCandidate): void {
  if (!isConnected.value || directMode.value) return
  upstreamInput.value = cand.url
  void commitUpstreamProxy({
    label: cand.name || cand.url,
    candidateUrl: cand.url,
    notifyIfUnchanged: true,
  })
}

function resetCandidateLatency(): void {
  compareRequestSeq += 1
  comparingCandidates.value = false
  candidateLatencyMap.value = {}
}

function dismissDetectedProxies(): void {
  detectedProxies.value = []
  detectProxyNote.value = null
  resetCandidateLatency()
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
  detectProxyNoteTone.value = 'amber'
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
      if (!directMode.value && !upstreamInput.value.trim()) {
        upstreamInput.value = res.primary
        const primaryCand = res.candidates.find((c) => c.url === res.primary)
        await commitUpstreamProxy({
          label: primaryCand?.name || res.primary,
          candidateUrl: res.primary,
        })
      }
    } else {
      detectProxyNoteTone.value = 'amber'
      detectProxyNote.value = t('accelerator.detectProxyNone')
    }
  } finally {
    detectingUpstream.value = false
  }
}

async function handleCompareCandidates(): Promise<void> {
  if (!isConnected.value || comparingCandidates.value || detectedProxies.value.length === 0) return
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

async function handleTestLatency(): Promise<void> {
  if (!isConnected.value || testingLatency.value) return
  testingLatency.value = true
  try {
    const targetProxy = isManagedFollowSystemProxy.value
      ? undefined
      : (directMode.value ? 'direct' : upstreamInput.value.trim()) || undefined
    const res = await store.testUpstreamLatency(targetProxy)
    latencyResult.value = res
    if (
      !isManagedFollowSystemProxy.value &&
      !directMode.value &&
      targetProxy &&
      detectedProxies.value.some((c) => c.url === targetProxy)
    ) {
      candidateLatencyMap.value = {
        ...candidateLatencyMap.value,
        [targetProxy]: { status: 'done', result: res },
      }
    }
  } finally {
    testingLatency.value = false
  }
}

async function onToggleFollowSystemProxy(enabled: boolean): Promise<void> {
  if (!isConnected.value || !store.managedProxyState.supported || refreshingSystemProxy.value) return
  refreshingSystemProxy.value = true
  try {
    const next = await store.setFollowSystemProxy(enabled)
    latencyResult.value = null
    if (enabled) {
      if (next.noteCode === 'syncFailed') {
        clearProxyFeedback()
      } else {
        showProxyFeedback('emerald', t('accelerator.followSystemProxyEnabled'))
      }
    } else {
      showProxyFeedback('sky', t('accelerator.followSystemProxyDisabled'))
    }
  } finally {
    refreshingSystemProxy.value = false
  }
}

async function handleRefreshSystemProxy(): Promise<void> {
  if (!isConnected.value || !store.managedProxyState.supported || refreshingSystemProxy.value) return
  refreshingSystemProxy.value = true
  try {
    const next = await store.refreshSystemProxy()
    if (next.noteCode === 'syncFailed') {
      clearProxyFeedback()
    } else {
      showProxyFeedback('emerald', t('accelerator.systemProxyRefreshed'))
    }
  } finally {
    refreshingSystemProxy.value = false
  }
}

onBeforeUnmount(() => {
  compareRequestSeq += 1
  clearFeedbackTimer()
  clearAppliedIconTimer()
  upstreamInputFocused.value = false
  void commitUpstreamProxy({ silent: true })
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
      :disabled="!isConnected || refreshingSystemProxy"
      :label="t('accelerator.followSystemProxyLabel')"
      :description="t('accelerator.followSystemProxyDesc')"
      @update:model-value="onToggleFollowSystemProxy"
    />

    <div v-if="isManagedFollowSystemProxy" class="flex flex-col gap-2">
      <UiInsetPanel
        :tone="store.managedProxyState.noteCode === 'syncFailed' ? 'rose' : 'sky'"
        borderless
        class="text-fs-12 space-y-1 px-3 py-2"
      >
        <div class="font-mono text-label-primary break-all">
          {{ systemProxyStatusText }}
        </div>
        <div v-if="systemProxyNoteText" class="text-fs-115 text-sys-amber leading-relaxed">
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
      <span class="text-fs-12 font-medium text-label-secondary">
        {{ t('accelerator.upstreamLabel') }}
      </span>
      <UiCompoundField>
        <input
          v-model="upstreamInput"
          type="text"
          :disabled="!isConnected || directMode"
          placeholder="socks5://127.0.0.1:7897"
          class="flex-1 px-2.5 py-1 font-mono text-fs-12"
          @input="onUpstreamInput"
          @focus="upstreamInputFocused = true"
          @blur="onUpstreamBlur"
          @keydown.enter="commitUpstreamProxy()"
        />
        <Loader2
          v-if="savingUpstream"
          class="w-3.5 h-3.5 animate-spin text-sys-blue mr-1.5 shrink-0"
        />
        <UiButton
          v-else-if="isUpstreamDirty && isConnected"
          size="xs"
          variant="primary"
          class="shrink-0"
          @mousedown.prevent
          @click="commitUpstreamProxy()"
        >
          {{ t('accelerator.applyUpstream') }}
        </UiButton>
        <CheckCircle2
          v-else-if="justAppliedUpstream"
          class="w-3.5 h-3.5 text-sys-green mr-1.5 shrink-0"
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

      <UpstreamCandidatesPanel
        :candidates="detectedProxies"
        :active-url="directMode ? '' : appliedUpstreamUrl"
        :applying-url="applyingCandidateUrl"
        :disabled="!isConnected || directMode"
        :disabled-hint="directMode ? t('accelerator.detectProxyDirectModeHint') : null"
        :note="detectProxyNote"
        :note-tone="detectProxyNoteTone"
        :can-compare="isConnected"
        :comparing="comparingCandidates"
        :latency-map="candidateLatencyMap"
        @select="selectUpstreamCandidate"
        @dismiss="dismissDetectedProxies"
        @compare="handleCompareCandidates"
      />
    </div>

    <UiInsetPanel
      v-if="showCompatSuggestion && activeCompatTarget"
      tone="amber"
      class="text-fs-12 space-y-2 animate-fade-soft"
      role="region"
      :aria-label="t('accelerator.compatSuggestTitle', { target: activeCompatTarget.label })"
    >
      <div class="flex items-start gap-2">
        <ShieldCheck class="w-4 h-4 text-sys-amber shrink-0 mt-0.5" />
        <div class="min-w-0 space-y-1">
          <div class="font-semibold text-label-primary leading-snug">
            {{ t('accelerator.compatSuggestTitle', { target: activeCompatTarget.label }) }}
          </div>
          <div class="text-fs-12 text-label-secondary leading-relaxed">
            {{ t('accelerator.compatSuggestDesc', { target: activeCompatTarget.label }) }}
          </div>
        </div>
      </div>
      <div class="flex items-center justify-end gap-2">
        <UiButton
          size="xs"
          variant="ghost"
          :disabled="enablingCompatMode"
          @click="dismissCompatSuggestion"
        >
          {{ t('accelerator.compatSuggestDismiss') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="primary"
          :loading="enablingCompatMode"
          @click="enableCompatMode"
        >
          {{ t('accelerator.compatSuggestEnable') }}
        </UiButton>
      </div>
    </UiInsetPanel>

    <UiInsetPanel
      v-if="proxyFeedback"
      :tone="proxyFeedback.tone"
      class="flex items-start justify-between gap-2 text-fs-12 leading-relaxed animate-fade-soft"
    >
      <span class="min-w-0 break-words">{{ proxyFeedback.text }}</span>
      <button
        type="button"
        class="shrink-0 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
        :aria-label="t('common.close')"
        @click="clearProxyFeedback"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </UiInsetPanel>

    <UiInsetPanel
      v-if="latencyResult"
      :tone="latencyResult.ok && !latencyResult.error ? 'neutral' : 'rose'"
      borderless
      class="text-fs-12 space-y-1.5 px-3 py-2"
    >
      <div class="text-label-tertiary text-fs-11 truncate">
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
          <div class="flex items-center justify-between text-fs-12">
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
      :aria-expanded="showAdvanced"
      class="flex items-center justify-between w-full px-2.5 py-2 rounded-lg text-fs-12 font-medium text-label-secondary hover:text-label-primary hover:bg-slate-500/10 transition-colors cursor-pointer"
      @click="showAdvanced = !showAdvanced"
    >
      <span>{{ t('accelerator.advancedToggle') }}</span>
      <ChevronDown
        class="w-4 h-4 transition-transform duration-200 ease-fluid"
        :class="showAdvanced ? 'rotate-180' : ''"
      />
    </button>

    <div v-if="showAdvanced" class="flex flex-col pl-1 animate-fade-soft">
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

    <UiInsetPanel v-if="store.statusMessage" tone="rose" class="text-fs-12">
      {{ store.statusMessage }}
    </UiInsetPanel>
  </UiCard>
</template>
