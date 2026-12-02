<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eraser,
  ExternalLink,
  FolderInput,
  FolderOpen,
  FolderUp,
  Gauge,
  Globe,
  HardDrive,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-vue-next'
import {
  formatByteSize,
  useShellStore,
  type GoConfig,
  type LatencyTestResult,
  type MigrateStandardMode,
  type UpstreamCandidate,
} from '../stores/shellStore'
import { useI18n } from '../i18n'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'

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

const SLIM_KEEP_VERSIONS = 8
const DARWIN_MIGRATE_DISMISS_KEY = 'gbf_dismiss_darwin_cache_migrate'
type CacheActionKind = 'ram' | 'audit' | 'slim' | 'clearAll'
const busyCacheAction = ref<CacheActionKind | null>(null)
const cancellingTask = ref(false)
const confirmSlimOld = ref(false)
const confirmClearAll = ref(false)
const migratingStandard = ref(false)
const migrateConflictTargetDir = ref<string | null>(null)
const confirmMigrateOverwrite = ref(false)
const dismissedDarwinMigrate = ref(readDarwinMigrateDismissed())
let taskPollTimer: number | null = null

function readDarwinMigrateDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(DARWIN_MIGRATE_DISMISS_KEY) === 'true'
  } catch {
    return false
  }
}

const detectingUpstream = ref(false)
const detectedProxies = ref<UpstreamCandidate[]>([])
const detectProxyNote = ref<string | null>(null)

const testingLatency = ref(false)
const latencyResult = ref<LatencyTestResult | null>(null)
const refreshingSystemProxy = ref(false)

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
  if (mp.noteCode === 'selfLoopSkipped') {
    return t('accelerator.systemProxySelfLoopWarn')
  }
  if (mp.noteCode === 'unsupportedSocks4') {
    return t('accelerator.systemProxySocks4Warn')
  }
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

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const isAttached = computed(() => store.engineInfo.mode === 'attached')
const isDarwinNonStandardCache = computed(
  () =>
    isConnected.value &&
    (store.appMeta.platform === 'darwin' || store.runtimeStatus?.platform === 'darwin') &&
    store.runtimeStatus?.cache?.is_standard_dir === false,
)
const showDarwinMigrateBanner = computed(
  () =>
    isDarwinNonStandardCache.value &&
    !dismissedDarwinMigrate.value &&
    migrateConflictTargetDir.value === null,
)
const showCompactDarwinMigrateAction = computed(
  () =>
    isDarwinNonStandardCache.value &&
    dismissedDarwinMigrate.value &&
    migrateConflictTargetDir.value === null,
)

const engineModeLabel = computed(() => {
  if (store.engineInfo.mode === 'attached') return t('accelerator.modeAttached')
  if (store.engineInfo.mode === 'spawned') return t('accelerator.modeSpawned')
  return t('accelerator.modeUnavailable')
})

const caTileTooltip = computed(() => {
  if (store.engineInfo.mode === 'spawned') {
    return t('accelerator.caSpawnedTip')
  }
  if (store.engineInfo.caFingerprint256) {
    return `SHA-256: ${store.engineInfo.caFingerprint256}`
  }
  return t('accelerator.caMissingTip')
})

const ramHits = computed(() => store.runtimeStatus?.requests?.ram_hits ?? 0)
const diskHits = computed(() => store.runtimeStatus?.requests?.disk_hits ?? 0)
const cacheMisses = computed(() => store.runtimeStatus?.requests?.cache_misses ?? 0)

const totalStaticReq = computed(() => ramHits.value + diskHits.value + cacheMisses.value)

const ramPct = computed(() =>
  totalStaticReq.value > 0 ? Math.round((ramHits.value / totalStaticReq.value) * 100) : 0,
)
const diskPct = computed(() =>
  totalStaticReq.value > 0 ? Math.round((diskHits.value / totalStaticReq.value) * 100) : 0,
)
const missPct = computed(() =>
  totalStaticReq.value > 0 ? Math.max(0, 100 - ramPct.value - diskPct.value) : 0,
)

const apiP50Text = computed(() => {
  const samples = store.runtimeStatus?.telemetry?.percentiles?.samples ?? 0
  const p50 = store.runtimeStatus?.telemetry?.percentiles?.p50_ms
  if (samples > 0 && typeof p50 === 'number' && Number.isFinite(p50)) {
    return `${Math.round(p50)} ms`
  }
  return '--'
})

const connReuseText = computed(() => {
  const total = store.runtimeStatus?.telemetry?.total_requests ?? 0
  const rate = store.runtimeStatus?.telemetry?.reuse_rate_percent
  if (total > 0 && typeof rate === 'number' && Number.isFinite(rate)) {
    return `${Math.round(rate)}%`
  }
  return '--'
})

const totalApisText = computed(() => {
  return (store.runtimeStatus?.requests?.total_apis ?? 0).toLocaleString()
})

const isAuditingCache = computed(() =>
  Boolean(
    store.cacheTaskStatus?.is_auditing ??
      store.runtimeStatus?.is_auditing ??
      store.runtimeStatus?.is_auditing_cache,
  ),
)
const isSlimmingCache = computed(() =>
  Boolean(
    store.cacheTaskStatus?.is_slimming ??
      store.runtimeStatus?.is_slimming ??
      store.runtimeStatus?.is_slimming_cache,
  ),
)
const isOtherCacheTaskBusy = computed(() =>
  Boolean(
    store.cacheTaskStatus?.is_scanning ||
      store.cacheTaskStatus?.is_clearing_category ||
      store.cacheTaskStatus?.is_boosting ||
      store.runtimeStatus?.is_boosting_cache,
  ),
)
const isMaintenanceBusy = computed(
  () => isAuditingCache.value || isSlimmingCache.value || isOtherCacheTaskBusy.value,
)

const activeMaintenanceLabel = computed(() => {
  if (isAuditingCache.value) return t('accelerator.auditing')
  if (isSlimmingCache.value) return t('accelerator.slimming')
  return t('accelerator.maintaining')
})

const auditProgressDetail = computed(() => {
  if (!isAuditingCache.value) return null
  const prog = store.cacheTaskStatus?.audit_progress
  return t('accelerator.auditProgressDetail', {
    scanned: (prog?.scanned ?? 0).toLocaleString(),
    healthy: (prog?.healthy ?? 0).toLocaleString(),
    corrupted: (prog?.corrupted ?? 0).toLocaleString(),
  })
})

const slimProgressPercent = computed(() => {
  if (!isSlimmingCache.value) return null
  const prog = store.cacheTaskStatus?.slim_progress
  const total = prog?.total_dirs ?? 0
  const current = prog?.current_idx ?? 0
  if (total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((current / total) * 100)))
})

const slimProgressDetail = computed(() => {
  if (!isSlimmingCache.value) return null
  const prog = store.cacheTaskStatus?.slim_progress
  return t('accelerator.slimProgressDetail', {
    current: (prog?.current_idx ?? 0).toLocaleString(),
    total: (prog?.total_dirs ?? 0).toLocaleString(),
    files: (prog?.deleted_files ?? 0).toLocaleString(),
    size: formatByteSize(prog?.freed_bytes ?? 0),
  })
})

function stopTaskPolling(): void {
  if (taskPollTimer !== null) {
    clearInterval(taskPollTimer)
    taskPollTimer = null
  }
}

watch(
  isMaintenanceBusy,
  (busy) => {
    if (busy) {
      confirmSlimOld.value = false
      confirmClearAll.value = false
      if (taskPollTimer === null) {
        taskPollTimer = window.setInterval(() => {
          void store.refreshCacheTaskStatus()
        }, 800)
      }
    } else {
      stopTaskPolling()
    }
  },
  { immediate: true },
)

watch(
  isConnected,
  (connected) => {
    if (connected) {
      void store.refreshCacheTaskStatus()
    } else {
      stopTaskPolling()
    }
  },
  { immediate: true },
)

watch(isDarwinNonStandardCache, (nonStandard) => {
  if (!nonStandard) {
    migrateConflictTargetDir.value = null
    confirmMigrateOverwrite.value = false
  }
})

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

async function runCacheAction(kind: CacheActionKind, action: () => Promise<unknown>): Promise<void> {
  if (!isConnected.value || busyCacheAction.value !== null) return
  busyCacheAction.value = kind
  try {
    await action()
  } finally {
    busyCacheAction.value = null
  }
}

function openSlimOldConfirm(): void {
  confirmClearAll.value = false
  confirmSlimOld.value = true
}

function openClearAllConfirm(): void {
  confirmSlimOld.value = false
  confirmClearAll.value = true
}

async function confirmAndSlimOld(): Promise<void> {
  confirmSlimOld.value = false
  await runCacheAction('slim', () => store.slimEngineCache(SLIM_KEEP_VERSIONS))
}

async function confirmAndClearAll(): Promise<void> {
  confirmClearAll.value = false
  await runCacheAction('clearAll', () => store.clearEngineCache(false))
}

async function handleCancelCacheTask(): Promise<void> {
  if (!isConnected.value || cancellingTask.value) return
  cancellingTask.value = true
  try {
    await store.cancelEngineCacheTask()
  } finally {
    cancellingTask.value = false
  }
}

async function handleMigrateStandard(mode: MigrateStandardMode = 'migrate'): Promise<void> {
  if (!isConnected.value || migratingStandard.value) return
  migratingStandard.value = true
  try {
    const res = await store.migrateCacheToStandardDir(mode)
    if (res.conflict) {
      migrateConflictTargetDir.value = res.targetDir ?? ''
      confirmMigrateOverwrite.value = false
      return
    }
    if (res.ok) {
      migrateConflictTargetDir.value = null
      confirmMigrateOverwrite.value = false
    }
  } finally {
    migratingStandard.value = false
  }
}

function cancelMigrateConflict(): void {
  migrateConflictTargetDir.value = null
  confirmMigrateOverwrite.value = false
}

function dismissDarwinMigrateTip(): void {
  dismissedDarwinMigrate.value = true
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DARWIN_MIGRATE_DISMISS_KEY, 'true')
    }
  } catch {
    // Ignore storage errors
  }
}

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
  stopTaskPolling()
  upstreamInputFocused.value = false
  void commitUpstreamProxy()
})
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pt-2 pb-4 overflow-y-auto text-[12.5px]">
    <!-- Mini Cockpit Card -->
    <UiCard>
      <div class="flex items-center justify-between gap-2 pb-3 hairline-b">
        <div class="flex items-center gap-2.5 min-w-0">
          <div
            class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-all duration-200"
            :class="
              isConnected
                ? 'bg-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-4px_rgba(16,185,129,0.55)]'
                : 'bg-slate-600 text-slate-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
            "
          >
            <Zap class="w-4 h-4 fill-current" />
          </div>
          <div class="min-w-0 flex flex-col gap-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[15px] font-bold text-label-primary tracking-tight leading-none">
                {{ t('accelerator.engineTitle') }}
              </span>
              <UiBadge
                v-if="store.runtimeStatus?.version"
                variant="neutral"
                mono
              >
                v{{ store.runtimeStatus.version }}
              </UiBadge>
            </div>
            <div class="flex items-center gap-1.5">
              <UiBadge
                :variant="isConnected ? 'green' : 'red'"
                dot
                :pulse="isConnected"
              >
                {{ engineModeLabel }}
              </UiBadge>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <UiButton
            v-if="isAttached"
            size="xs"
            variant="desktop"
            :title="t('accelerator.openConsoleTip')"
            @click="store.openEngineConsole()"
          >
            <template #icon><ExternalLink class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('accelerator.openConsole') }}
          </UiButton>
          <button
            type="button"
            class="w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
            :title="t('accelerator.refreshTip')"
            @click="store.refreshEngineState()"
          >
            <RefreshCw class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <UiInsetPanel v-if="store.engineInfo.error" tone="rose" class="text-[12px] leading-relaxed">
        {{ store.engineInfo.error }}
      </UiInsetPanel>

      <!-- Hero Cache Hit Rate & Distribution -->
      <div class="rounded-xl border border-hairline bg-white/75 dark:bg-white/[0.04] space-y-2.5 p-3">
        <div class="flex items-baseline justify-between gap-2">
          <div class="flex flex-col gap-0.5">
            <span class="text-[12px] font-medium text-label-secondary">{{ t('accelerator.hitRateLabel') }}</span>
            <span class="text-[11.5px] font-mono tnum text-label-tertiary">
              RAM {{ store.runtimeStatus?.cache?.ram_mb ?? 0 }} MB
            </span>
          </div>
          <span class="text-[22px] leading-none font-bold font-mono tnum tracking-tight text-sys-green">
            {{ store.hitRatePercent }}%
          </span>
        </div>

        <div class="w-full h-2.5 bg-slate-500/15 rounded-full overflow-hidden flex shadow-inner">
          <div
            class="h-full bg-emerald-500 transition-all duration-300"
            :style="{ width: `${ramPct}%` }"
            :title="t('accelerator.ramHitTitle', { count: ramHits })"
          />
          <div
            class="h-full bg-sky-500 transition-all duration-300"
            :style="{ width: `${diskPct}%` }"
            :title="t('accelerator.diskHitTitle', { count: diskHits })"
          />
          <div
            class="h-full bg-amber-400/90 transition-all duration-300"
            :style="{ width: `${missPct}%` }"
            :title="t('accelerator.missTitle', { count: cacheMisses })"
          />
        </div>

        <div class="flex items-center justify-between text-[11px] text-label-secondary font-mono tnum pt-0.5">
          <span class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            {{ t('accelerator.ramLegend', { count: ramHits.toLocaleString() }) }}
          </span>
          <span class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
            {{ t('accelerator.diskLegend', { count: diskHits.toLocaleString() }) }}
          </span>
          <span class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
            {{ t('accelerator.missLegend', { count: cacheMisses.toLocaleString() }) }}
          </span>
        </div>
      </div>

      <!-- Ports & CA Pinning (Crisp KPI Tiles) -->
      <div class="grid grid-cols-2 gap-2">
        <div class="rounded-xl border border-hairline bg-white/75 dark:bg-white/[0.04] px-3 py-2">
          <div class="text-label-tertiary text-[11px]">{{ t('accelerator.portsLabel') }}</div>
          <div class="font-mono tnum text-[13px] font-bold mt-0.5 text-label-primary">
            :{{ store.engineInfo.proxyPort }} / :{{ store.engineInfo.controlPort }}
          </div>
        </div>
        <div class="rounded-xl border border-hairline bg-white/75 dark:bg-white/[0.04] px-3 py-2" :title="caTileTooltip">
          <div class="text-label-tertiary text-[11px]">{{ t('accelerator.caPinningLabel') }}</div>
          <div
            class="flex items-center gap-1 mt-0.5 font-mono tnum text-[13px] font-bold"
            :class="store.engineInfo.caFingerprint256 ? 'text-sys-green' : 'text-label-tertiary'"
          >
            <ShieldCheck class="w-3.5 h-3.5 shrink-0" />
            <span class="truncate">
              {{
                store.engineInfo.caFingerprint256
                  ? store.engineInfo.caFingerprint256.slice(0, 14) + '…'
                  : t('accelerator.caUnverified')
              }}
            </span>
          </div>
        </div>
      </div>

      <!-- Mini Telemetry Strip (Crisp KPI Tiles) -->
      <div class="grid grid-cols-3 gap-2">
        <div class="rounded-xl border border-hairline bg-white/75 dark:bg-white/[0.04] px-2.5 py-2">
          <div class="text-label-tertiary text-[11px]">{{ t('accelerator.apiP50') }}</div>
          <div class="font-mono tnum text-[14px] font-bold mt-0.5 text-label-primary truncate">
            {{ apiP50Text }}
          </div>
        </div>
        <div class="rounded-xl border border-hairline bg-white/75 dark:bg-white/[0.04] px-2.5 py-2">
          <div class="text-label-tertiary text-[11px]">{{ t('accelerator.connReuse') }}</div>
          <div class="font-mono tnum text-[14px] font-bold mt-0.5 text-label-primary truncate">
            {{ connReuseText }}
          </div>
        </div>
        <div class="rounded-xl border border-hairline bg-white/75 dark:bg-white/[0.04] px-2.5 py-2">
          <div class="text-label-tertiary text-[11px]">{{ t('accelerator.apiRequests') }}</div>
          <div class="font-mono tnum text-[14px] font-bold mt-0.5 text-label-primary truncate">
            {{ totalApisText }}
          </div>
        </div>
      </div>
    </UiCard>

    <!-- Cache Directory & Maintenance Card -->
    <UiCard>
      <UiCardHeader :title="t('accelerator.cacheCardTitle')">
        <template #icon><HardDrive class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="neutral" mono>
            {{ store.engineInfo.cacheSource || 'runtime' }}
          </UiBadge>
        </template>
      </UiCardHeader>

      <UiInsetPanel borderless class="font-mono text-[12px] text-label-primary break-all leading-relaxed px-3 py-2">
        {{ store.runtimeStatus?.cache?.cache_dir || store.goConfig?.cache_dir || store.engineInfo.detectedCacheDir || '-' }}
      </UiInsetPanel>

      <div class="grid grid-cols-3 gap-2">
        <UiButton variant="desktop" :disabled="!isConnected || migratingStandard" @click="store.pickAndApplyCacheDir()">
          <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.selectDir') }}
        </UiButton>
        <UiButton variant="desktop" :disabled="!isConnected || migratingStandard" @click="store.detectAndApplyAcgPowerCache()">
          <template #icon><Search class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.autoDetect') }}
        </UiButton>
        <UiButton variant="desktop" :disabled="!isConnected" @click="store.openCacheFolder()">
          <template #icon><FolderUp class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.openDir') }}
        </UiButton>
      </div>

      <UiInsetPanel
        v-if="showDarwinMigrateBanner"
        tone="amber"
        class="space-y-2 text-[12px]"
      >
        <div class="flex items-start gap-2 leading-relaxed">
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
          <span>{{ t('accelerator.nonStandardMacDirWarn') }}</span>
        </div>
        <div class="flex items-center justify-end gap-2">
          <UiButton
            size="xs"
            variant="ghost"
            :disabled="migratingStandard"
            @click="dismissDarwinMigrateTip"
          >
            {{ t('accelerator.dismissTip') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="primary"
            :loading="migratingStandard"
            :disabled="isMaintenanceBusy || busyCacheAction !== null"
            @click="handleMigrateStandard('migrate')"
          >
            {{ migratingStandard ? t('accelerator.migratingStandard') : t('accelerator.migrateStandard') }}
          </UiButton>
        </div>
      </UiInsetPanel>

      <div
        v-if="showCompactDarwinMigrateAction"
        class="flex justify-end"
      >
        <UiButton
          size="xs"
          variant="desktop"
          :loading="migratingStandard"
          :disabled="isMaintenanceBusy || busyCacheAction !== null"
          @click="handleMigrateStandard('migrate')"
        >
          <template #icon><FolderInput class="w-3.5 h-3.5 text-sys-amber" /></template>
          {{ migratingStandard ? t('accelerator.migratingStandard') : t('accelerator.migrateStandard') }}
        </UiButton>
      </div>

      <UiInsetPanel
        v-if="migrateConflictTargetDir !== null"
        :tone="confirmMigrateOverwrite ? 'rose' : 'amber'"
        class="space-y-2 text-[12px]"
      >
        <template v-if="confirmMigrateOverwrite">
          <div class="leading-relaxed">
            {{ t('accelerator.migrateOverwriteConfirm') }}
          </div>
          <div
            v-if="migrateConflictTargetDir"
            class="font-mono text-[11px] break-all opacity-90"
          >
            {{ migrateConflictTargetDir }}
          </div>
          <div class="flex items-center justify-end gap-2">
            <UiButton
              size="xs"
              variant="desktop"
              :disabled="migratingStandard"
              @click="confirmMigrateOverwrite = false"
            >
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="danger"
              :loading="migratingStandard"
              :disabled="isMaintenanceBusy || busyCacheAction !== null"
              @click="handleMigrateStandard('overwrite')"
            >
              {{ t('accelerator.confirmOverwrite') }}
            </UiButton>
          </div>
        </template>
        <template v-else>
          <div class="leading-relaxed">
            {{ t('accelerator.migrateConflictPrompt') }}
          </div>
          <div
            v-if="migrateConflictTargetDir"
            class="font-mono text-[11px] break-all opacity-90"
          >
            {{ migrateConflictTargetDir }}
          </div>
          <div class="flex items-center justify-end gap-1.5 flex-wrap">
            <UiButton
              size="xs"
              variant="ghost"
              :disabled="migratingStandard"
              @click="cancelMigrateConflict"
            >
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="desktop"
              :disabled="migratingStandard || isMaintenanceBusy || busyCacheAction !== null"
              @click="confirmMigrateOverwrite = true"
            >
              {{ t('accelerator.migrateOverwrite') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="success"
              :loading="migratingStandard"
              :disabled="isMaintenanceBusy || busyCacheAction !== null"
              @click="handleMigrateStandard('switch_only')"
            >
              {{ t('accelerator.migrateSwitchOnly') }}
            </UiButton>
          </div>
        </template>
      </UiInsetPanel>

      <UiInsetPanel
        v-if="isMaintenanceBusy"
        tone="sky"
        class="space-y-2 text-[12px]"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 min-w-0 font-medium">
            <RefreshCw class="w-3.5 h-3.5 animate-spin shrink-0" />
            <span class="truncate">{{ activeMaintenanceLabel }}</span>
          </span>
          <UiButton
            size="xs"
            variant="desktop"
            :loading="cancellingTask"
            @click="handleCancelCacheTask"
          >
            {{ t('accelerator.cancel') }}
          </UiButton>
        </div>

        <div
          v-if="isSlimmingCache"
          class="w-full h-1.5 rounded-full bg-sky-500/20 overflow-hidden"
        >
          <div
            v-if="slimProgressPercent !== null"
            class="h-full bg-sky-500 transition-all duration-300"
            :style="{ width: `${slimProgressPercent}%` }"
          />
          <div v-else class="h-full w-1/2 bg-sky-500/80 rounded-full animate-pulse" />
        </div>
        <div
          v-else-if="isAuditingCache"
          class="w-full h-1.5 rounded-full bg-sky-500/20 overflow-hidden"
        >
          <div class="h-full w-1/2 bg-sky-500/80 rounded-full animate-pulse" />
        </div>

        <div
          v-if="auditProgressDetail || slimProgressDetail"
          class="font-mono tnum text-[11px] leading-relaxed opacity-90"
        >
          {{ auditProgressDetail || slimProgressDetail }}
        </div>
      </UiInsetPanel>

      <div class="grid grid-cols-2 gap-2">
        <UiButton
          variant="desktop"
          :loading="busyCacheAction === 'ram'"
          :disabled="!isConnected || isMaintenanceBusy || busyCacheAction !== null"
          @click="runCacheAction('ram', () => store.clearEngineCache(true))"
        >
          <template #icon><Eraser class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.clearRam') }}
        </UiButton>
        <UiButton
          variant="desktop"
          :loading="busyCacheAction === 'audit' || isAuditingCache"
          :disabled="!isConnected || isMaintenanceBusy || busyCacheAction !== null"
          @click="runCacheAction('audit', () => store.auditEngineCache())"
        >
          <template #icon><ShieldCheck class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.auditRepair') }}
        </UiButton>
        <UiButton
          variant="desktop"
          :loading="busyCacheAction === 'slim' || isSlimmingCache"
          :disabled="!isConnected || isMaintenanceBusy || busyCacheAction !== null"
          @click="openSlimOldConfirm"
        >
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.slimOld') }}
        </UiButton>
        <UiButton
          variant="desktop"
          :loading="busyCacheAction === 'clearAll'"
          :disabled="!isConnected || isMaintenanceBusy || busyCacheAction !== null"
          @click="openClearAllConfirm"
        >
          <template #icon><Trash2 class="w-3.5 h-3.5 text-sys-red" /></template>
          {{ t('accelerator.clearAll') }}
        </UiButton>
      </div>

      <UiInsetPanel v-if="confirmSlimOld" tone="amber" class="space-y-2 text-[12px]">
        <div class="leading-relaxed">
          {{ t('accelerator.slimOldConfirm', { keep: SLIM_KEEP_VERSIONS }) }}
        </div>
        <div class="flex justify-end gap-2">
          <UiButton size="xs" variant="desktop" @click="confirmSlimOld = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="primary"
            :loading="busyCacheAction === 'slim'"
            @click="confirmAndSlimOld"
          >
            {{ t('accelerator.confirmSlim') }}
          </UiButton>
        </div>
      </UiInsetPanel>

      <UiInsetPanel v-if="confirmClearAll" tone="rose" class="space-y-2 text-[12px]">
        <div class="leading-relaxed">
          {{ t('accelerator.clearAllConfirm') }}
        </div>
        <div class="flex justify-end gap-2">
          <UiButton size="xs" variant="desktop" @click="confirmClearAll = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="danger"
            :loading="busyCacheAction === 'clearAll'"
            @click="confirmAndClearAll"
          >
            {{ t('accelerator.confirmClear') }}
          </UiButton>
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-if="store.cacheFeedback"
        :tone="store.cacheFeedback.tone"
        class="flex items-start justify-between gap-2 text-[12px] leading-relaxed"
      >
        <span class="min-w-0 break-words">{{ store.cacheFeedback.text }}</span>
        <button
          type="button"
          class="shrink-0 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
          :aria-label="t('common.close')"
          @click="store.clearCacheFeedback()"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </UiInsetPanel>
    </UiCard>

    <!-- Network & Acceleration Strategy Card -->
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

    <!-- Live Engine Logs -->
    <UiCard class="min-h-[180px] flex-1">
      <UiCardHeader :title="t('accelerator.logsTitle')">
        <template #icon><Terminal class="w-4 h-4 text-label-secondary" /></template>
        <template #badge>
          <div class="flex items-center gap-1">
            <UiButton
              size="xs"
              variant="ghost"
              :disabled="store.logs.length === 0"
              @click="store.clearLogView()"
            >
              {{ t('accelerator.clearLogs') }}
            </UiButton>
            <UiBadge variant="blue" mono>SSE</UiBadge>
          </div>
        </template>
      </UiCardHeader>

      <UiInsetPanel borderless class="flex-1 min-h-[116px] overflow-y-auto font-mono text-[11px] leading-relaxed space-y-1.5 px-3 py-2.5">
        <div v-if="store.logs.length === 0" class="text-label-tertiary py-3 text-center text-[12px] font-sans">
          {{ t('accelerator.noLogs') }}
        </div>
        <div
          v-for="(item, idx) in store.logs.slice(-50)"
          :key="idx"
          class="break-all flex items-start gap-2"
        >
          <span v-if="item.time" class="text-label-tertiary tnum shrink-0">[{{ item.time }}]</span>
          <span
            v-if="item.level"
            class="px-1.5 py-0.5 rounded text-[10px] leading-none font-semibold shrink-0 mt-0.5"
            :class="
              item.level === 'ERROR'
                ? 'bg-sys-redBg text-sys-red'
                : item.level === 'WARN'
                  ? 'bg-sys-amberBg text-sys-amber'
                  : 'bg-sys-blueBg text-sys-blue'
            "
          >
            {{ item.level }}
          </span>
          <span
            :class="
              item.level === 'ERROR'
                ? 'text-sys-red'
                : item.level === 'WARN'
                  ? 'text-sys-amber'
                  : 'text-label-secondary'
            "
          >
            {{ item.msg || item.message || item.raw || JSON.stringify(item) }}
          </span>
        </div>
      </UiInsetPanel>
    </UiCard>
  </div>
</template>
