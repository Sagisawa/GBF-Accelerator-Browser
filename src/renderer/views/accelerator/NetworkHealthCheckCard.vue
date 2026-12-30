<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  RefreshCw,
  XCircle,
} from 'lucide-vue-next'
import type {
  CacheDirAccessStatus,
  GpuStatusQueryOptions,
  GpuStatusSnapshot,
} from '@shared/types'
import {
  evaluateNetworkHealth,
  recheckGpuStatusWithCrashAck,
  type HealthCheckFixActionId,
  type HealthCheckItem,
  type HealthCheckRuntimeStatus,
} from '../../lib/healthCheck'
import { useI18n } from '../../i18n'
import { useShellStore, type LatencyTestResult } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'

const store = useShellStore()
const { t } = useI18n()

const expanded = ref(false)
const running = ref(false)
const busyAction = ref<HealthCheckFixActionId | null>(null)
const cacheDirAccess = ref<CacheDirAccessStatus | null>(null)
const latencyResult = ref<LatencyTestResult | null>(null)
const TOP_CHECK_GPU_MAX_AGE_MS = 5000
const gpuStatus = ref<GpuStatusSnapshot | null>(null)
const gpuStatusError = ref(false)
let accessCheckSeq = 0
let gpuCheckSeq = 0
let isUnmounted = false

const activeCacheDir = computed(
  () =>
    store.runtimeStatus?.cache?.cache_dir ||
    store.goConfig?.cache_dir ||
    store.engineInfo.detectedCacheDir ||
    '',
)

function resolveLatencyTargetProxy(): string | undefined {
  if (store.managedProxyState.supported && store.managedProxyState.followSystemProxy) {
    return undefined
  }
  if (store.goConfig?.direct_mode) {
    return 'direct'
  }
  const upstream = (store.goConfig?.upstream_proxy ?? '').trim()
  return upstream || undefined
}

async function refreshCacheDirAccess(dir?: string): Promise<void> {
  const seq = ++accessCheckSeq
  try {
    const res = await store.checkCacheDirAccess(dir || undefined)
    if (!isUnmounted && seq === accessCheckSeq) {
      cacheDirAccess.value = res
    }
  } catch {
    if (!isUnmounted && seq === accessCheckSeq) {
      cacheDirAccess.value = null
    }
  }
}

function applyGpuFetchResult(res: GpuStatusSnapshot | null): void {
  if (res !== null) {
    gpuStatus.value = res
    gpuStatusError.value = false
  } else {
    gpuStatusError.value = true
  }
}

async function refreshGpuStatus(options?: GpuStatusQueryOptions): Promise<void> {
  const seq = ++gpuCheckSeq
  try {
    const res = await store.getGpuStatus(options)
    if (!isUnmounted && seq === gpuCheckSeq) {
      applyGpuFetchResult(res)
    }
  } catch {
    if (!isUnmounted && seq === gpuCheckSeq) {
      gpuStatusError.value = true
    }
  }
}

async function recheckGpuStatus(): Promise<void> {
  const seq = ++gpuCheckSeq
  try {
    const res = await recheckGpuStatusWithCrashAck((options) => store.getGpuStatus(options))
    if (!isUnmounted && seq === gpuCheckSeq) {
      applyGpuFetchResult(res)
    }
  } catch {
    if (!isUnmounted && seq === gpuCheckSeq) {
      gpuStatusError.value = true
    }
  }
}

// Isolate the 4 static fields health checks read so 1–2 Hz SSE telemetry ticks
// do not recompute `evaluateNetworkHealth` while AcceleratorTab is open.
const hasRuntimeStatus = computed(() => store.runtimeStatus !== null)
const runtimePlatform = computed(() => store.runtimeStatus?.platform)
const runtimeProxyRunning = computed(() => store.runtimeStatus?.proxy_running)
const runtimeCacheDir = computed(() => store.runtimeStatus?.cache?.cache_dir)
const runtimeCacheIsStandardDir = computed(() => store.runtimeStatus?.cache?.is_standard_dir)
const healthRuntimeStatus = computed<HealthCheckRuntimeStatus | null>(() => {
  if (!hasRuntimeStatus.value) return null
  return {
    platform: runtimePlatform.value,
    proxy_running: runtimeProxyRunning.value,
    cache: {
      cache_dir: runtimeCacheDir.value,
      is_standard_dir: runtimeCacheIsStandardDir.value,
    },
  }
})

const report = computed(() =>
  evaluateNetworkHealth({
    platform: store.appMeta.platform,
    engineInfo: store.engineInfo,
    runtimeStatus: healthRuntimeStatus.value,
    goConfig: store.goConfig,
    managedProxyState: store.managedProxyState,
    cacheDirAccess: cacheDirAccess.value,
    latencyResult: latencyResult.value,
    tarouStatus: store.tarouStatus,
    customExtensionsStatus: store.customExtensionsStatus,
    userscriptStatus: store.userscriptStatus,
    gpuStatus: gpuStatus.value,
    gpuStatusError: gpuStatusError.value,
  }),
)

const issueCount = computed(() => report.value.warnCount + report.value.failCount)

const summaryBadgeVariant = computed<'green' | 'amber' | 'red' | 'neutral'>(() => {
  if (report.value.overall === 'fail') return 'red'
  if (report.value.overall === 'warn') return 'amber'
  if (report.value.pendingCount > 0) return 'neutral'
  return 'green'
})

const summaryBadgeLabel = computed(() => {
  if (issueCount.value > 0) {
    return t('accelerator.healthCheck.summaryIssues', { count: issueCount.value })
  }
  if (report.value.pendingCount > 0) {
    return t('accelerator.healthCheck.summaryChecking', {
      pass: report.value.passCount,
      total: report.value.items.length,
    })
  }
  return t('accelerator.healthCheck.summaryAllPass', {
    pass: report.value.passCount,
    total: report.value.items.length,
  })
})

async function runHealthCheck(options?: { includeLatency?: boolean; autoExpand?: boolean }): Promise<void> {
  if (running.value) return
  running.value = true
  try {
    const gpuProbe = refreshGpuStatus({ maxAgeMs: TOP_CHECK_GPU_MAX_AGE_MS })
    await store.refreshEngineState({ includeLogs: false })
    await Promise.all([refreshCacheDirAccess(activeCacheDir.value), gpuProbe])
    if (options?.includeLatency && store.engineInfo.mode !== 'unavailable') {
      try {
        const res = await store.testUpstreamLatency(resolveLatencyTargetProxy())
        if (!isUnmounted) {
          latencyResult.value = res
        }
      } catch {
        if (!isUnmounted) {
          latencyResult.value = { ok: false, error: t('accelerator.latencyReqFailed') }
        }
      }
    }
    if (!isUnmounted && options?.autoExpand) {
      expanded.value = true
    }
  } finally {
    if (!isUnmounted) {
      running.value = false
    }
  }
}

async function runFixAction(item: HealthCheckItem): Promise<void> {
  const action = item.fixActionId
  if (!action || busyAction.value !== null) return
  busyAction.value = action
  try {
    switch (action) {
      case 'refresh-engine':
        await store.reconnectEngineAndRepin()
        await refreshCacheDirAccess(activeCacheDir.value)
        break
      case 'refresh-system-proxy':
        await store.refreshSystemProxy()
        break
      case 'enable-compat-mode':
        await store.applyConfigPatch({ shimakaze_mode: true })
        break
      case 'test-latency': {
        const res = await store.testUpstreamLatency(resolveLatencyTargetProxy())
        if (!isUnmounted) {
          latencyResult.value = res
        }
        break
      }
      case 'select-cache-dir':
        if (cacheDirAccess.value?.risk) {
          await store.pickAndPrepareCacheMigration()
        } else {
          await store.pickAndApplyCacheDir()
        }
        await refreshCacheDirAccess(activeCacheDir.value)
        break
      case 'migrate-cache-dir':
        await store.migrateCacheToStandardDir('migrate')
        await refreshCacheDirAccess(activeCacheDir.value)
        break
      case 'open-tarou':
        await store.setActiveTab('tarou')
        await store.setTarouManageOpen(true)
        break
      case 'open-extensions':
        store.pendingExperimentalSection = 'extensions'
        await store.setActiveTab('experimental')
        break
      case 'open-userscripts':
        store.pendingExperimentalSection = 'userscripts'
        await store.setActiveTab('experimental')
        break
      case 'refresh-gpu':
        await recheckGpuStatus()
        break
    }
  } finally {
    if (!isUnmounted) {
      busyAction.value = null
    }
  }
}

watch(activeCacheDir, (dir) => {
  cacheDirAccess.value = null
  if (dir) {
    void refreshCacheDirAccess(dir)
  }
})

watch(
  () => [
    store.managedProxyState.followSystemProxy,
    store.managedProxyState.appliedMode,
    store.managedProxyState.appliedUpstreamProxy,
    store.goConfig?.direct_mode ?? false,
    store.goConfig?.upstream_proxy ?? '',
  ],
  () => {
    latencyResult.value = null
  },
)

watch(
  () => store.pendingHealthCheckRun,
  (pending) => {
    if (pending && store.consumePendingHealthCheckRun()) {
      void runHealthCheck({ includeLatency: true, autoExpand: true })
    }
  },
)

onMounted(() => {
  if (store.consumePendingHealthCheckRun()) {
    void runHealthCheck({ includeLatency: true, autoExpand: true })
    return
  }
  void refreshGpuStatus()
  if (activeCacheDir.value) {
    void refreshCacheDirAccess(activeCacheDir.value)
  }
})

onBeforeUnmount(() => {
  isUnmounted = true
  accessCheckSeq += 1
  gpuCheckSeq += 1
})

defineExpose({
  expand: () => {
    expanded.value = true
  },
  runHealthCheck,
})
</script>

<template>
  <UiCard compact data-testid="network-healthcheck-card">
    <div class="flex items-center justify-between gap-2">
      <button
        type="button"
        data-testid="healthcheck-toggle"
        :aria-expanded="expanded"
        class="flex-1 min-w-0 flex items-center gap-2 text-left rounded-lg py-0.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
        @click="expanded = !expanded"
      >
        <Activity class="w-4 h-4 text-sys-blue shrink-0" />
        <span class="text-fs-13 font-semibold text-label-primary truncate">
          {{ t('accelerator.healthCheck.title') }}
        </span>
        <UiBadge :variant="summaryBadgeVariant" dot class="shrink-0">
          {{ summaryBadgeLabel }}
        </UiBadge>
        <ChevronDown
          class="w-3.5 h-3.5 text-label-tertiary shrink-0 ml-auto transition-transform duration-150"
          :class="expanded ? 'rotate-180' : ''"
        />
      </button>

      <UiButton
        size="xs"
        variant="desktop"
        data-testid="healthcheck-run-btn"
        :loading="running"
        class="shrink-0"
        @click="runHealthCheck({ includeLatency: true, autoExpand: true })"
      >
        <template #icon><RefreshCw class="w-3 h-3" /></template>
        {{ t('accelerator.healthCheck.runButton') }}
      </UiButton>
    </div>

    <div
      v-if="expanded"
      data-testid="healthcheck-list"
      class="flex flex-col gap-1.5 pt-2 hairline-t animate-fade-soft"
    >
      <div
        v-for="item in report.items"
        :key="item.id"
        :data-testid="`healthcheck-item-${item.id}`"
        :data-status="item.status"
        class="surface-tile px-2.5 py-2 flex items-center justify-between gap-2"
      >
        <div class="flex items-start gap-2 min-w-0">
          <CheckCircle2
            v-if="item.status === 'pass'"
            class="w-3.5 h-3.5 text-sys-green shrink-0 mt-0.5"
          />
          <Clock
            v-else-if="item.status === 'pending'"
            class="w-3.5 h-3.5 text-label-tertiary shrink-0 mt-0.5"
          />
          <AlertTriangle
            v-else-if="item.status === 'warn'"
            class="w-3.5 h-3.5 text-sys-amber shrink-0 mt-0.5"
          />
          <XCircle
            v-else
            class="w-3.5 h-3.5 text-sys-red shrink-0 mt-0.5"
          />
          <div class="min-w-0">
            <div class="text-fs-12 font-medium text-label-primary leading-snug">
              {{ t(item.titleKey) }}
            </div>
            <div class="text-fs-115 text-label-tertiary leading-snug break-words">
              {{ t(item.detailKey, item.detailParams) }}
            </div>
          </div>
        </div>

        <UiButton
          v-if="item.fixActionId && item.fixLabelKey"
          size="xs"
          :variant="item.status === 'pass' || item.status === 'pending' ? 'ghost' : 'desktop'"
          :data-testid="`healthcheck-fix-${item.id}`"
          :loading="busyAction === item.fixActionId"
          :disabled="
            running ||
            (busyAction !== null && busyAction !== item.fixActionId) ||
            (item.fixActionId === 'select-cache-dir' && Boolean(store.cacheMigrationProgress?.active))
          "
          class="shrink-0"
          @click="runFixAction(item)"
        >
          {{ t(item.fixLabelKey) }}
        </UiButton>
      </div>
    </div>
  </UiCard>
</template>
