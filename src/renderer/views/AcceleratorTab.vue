<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ExternalLink, RefreshCw, ShieldCheck } from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'
import { useI18n } from '../i18n'
import AccelStatusIcon from '../components/ui/AccelStatusIcon.vue'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import CacheControlCard from './accelerator/CacheControlCard.vue'
import EngineLogsCard from './accelerator/EngineLogsCard.vue'
import NetworkHealthCheckCard from './accelerator/NetworkHealthCheckCard.vue'
import ProxyStrategyCard from './accelerator/ProxyStrategyCard.vue'

const store = useShellStore()
const { t } = useI18n()

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const isAttached = computed(() => store.engineInfo.mode === 'attached')
const isSpawnedManagedSupported = computed(
  () =>
    store.engineInfo.mode === 'spawned' &&
    (store.engineInfo.managed !== undefined
      ? store.engineInfo.managed
      : store.runtimeStatus?.managed !== false),
)
const canOpenConsole = computed(() => isAttached.value || isSpawnedManagedSupported.value)
const isConsoleBlockedByMigration = computed(
  () => store.engineInfo.mode === 'spawned' && Boolean(store.cacheMigrationProgress?.active),
)
const openConsoleTooltip = computed(() => {
  if (isConsoleBlockedByMigration.value) {
    return t('accelerator.consoleMigrationInProgress')
  }
  return isAttached.value
    ? t('accelerator.openConsoleTip')
    : t('accelerator.openConsoleManagedTip')
})

const CONSOLE_FOCUS_REFRESH_THROTTLE_MS = 1500
const openingConsole = ref(false)
const consoleOpenError = ref<string | null>(null)
let isUnmounted = false
let consoleFocusListenerAttached = false
let lastConsoleFocusRefreshAt = 0

watch(
  () => store.engineInfo.mode,
  () => {
    consoleOpenError.value = null
  },
)

function handleConsoleReturnFocus(): void {
  if (!isConnected.value || store.layout.rightCollapsed) return
  const now = Date.now()
  if (now - lastConsoleFocusRefreshAt < CONSOLE_FOCUS_REFRESH_THROTTLE_MS) return
  lastConsoleFocusRefreshAt = now
  void store.refreshEngineState({ includeLogs: false })
}

function attachConsoleFocusListener(): void {
  if (isUnmounted || consoleFocusListenerAttached) return
  consoleFocusListenerAttached = true
  window.addEventListener('focus', handleConsoleReturnFocus)
}

onBeforeUnmount(() => {
  isUnmounted = true
  if (consoleFocusListenerAttached) {
    window.removeEventListener('focus', handleConsoleReturnFocus)
    consoleFocusListenerAttached = false
  }
})

async function handleOpenEngineConsole(): Promise<void> {
  if (isConsoleBlockedByMigration.value || openingConsole.value) return
  openingConsole.value = true
  consoleOpenError.value = null
  try {
    const res = await store.openEngineConsole()
    if (res.ok) {
      attachConsoleFocusListener()
    } else if (res.error) {
      consoleOpenError.value = res.error
      if (store.statusMessage === res.error) {
        store.statusMessage = null
      }
    }
  } finally {
    openingConsole.value = false
  }
}

const engineModeLabel = computed(() => {
  if (store.engineInfo.mode === 'attached') return t('accelerator.modeAttached')
  if (store.engineInfo.mode === 'spawned') return t('accelerator.modeSpawned')
  return t('accelerator.modeUnavailable')
})

const caTileTooltip = computed(() => {
  if (!store.engineInfo.caFingerprint256) {
    return t('accelerator.caMissingTip')
  }
  if (store.engineInfo.mode === 'spawned') {
    return t('accelerator.caSpawnedTip')
  }
  return `SHA-256: ${store.engineInfo.caFingerprint256}`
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

const apiP50Ms = computed<number | null>(() => {
  const samples = store.runtimeStatus?.telemetry?.percentiles?.samples ?? 0
  const p50 = store.runtimeStatus?.telemetry?.percentiles?.p50_ms
  if (samples > 0 && typeof p50 === 'number' && Number.isFinite(p50)) {
    return Math.round(p50)
  }
  return null
})

const apiP50Text = computed(() => (apiP50Ms.value !== null ? `${apiP50Ms.value} ms` : '--'))

const apiP50ToneClass = computed(() => {
  const ms = apiP50Ms.value
  if (ms === null) return 'text-label-primary'
  if (ms <= 250) return 'text-sys-green'
  if (ms <= 600) return 'text-sys-amber'
  return 'text-sys-red'
})

const apiP50Tooltip = computed(() => {
  const pct = store.runtimeStatus?.telemetry?.percentiles
  const samples = pct?.samples ?? 0
  if (samples <= 0 || typeof pct?.p50_ms !== 'number' || !Number.isFinite(pct.p50_ms)) {
    return undefined
  }
  const p50 = Math.round(pct.p50_ms)
  const p95 = typeof pct.p95_ms === 'number' && Number.isFinite(pct.p95_ms) ? Math.round(pct.p95_ms) : p50
  const p99 = typeof pct.p99_ms === 'number' && Number.isFinite(pct.p99_ms) ? Math.round(pct.p99_ms) : p95
  return t('accelerator.apiP50Tip', { p50, p95, p99, samples })
})

const MAX_SPARK_POINTS = 24
const p50History = ref<number[]>([])
let lastRecordedSampleCount = -1

watch(
  () => [
    store.runtimeStatus?.telemetry?.percentiles?.samples ?? 0,
    store.runtimeStatus?.telemetry?.percentiles?.p50_ms ?? null,
  ] as const,
  ([samples, p50]) => {
    if (samples <= 0 || typeof p50 !== 'number' || !Number.isFinite(p50)) return
    const rounded = Math.round(p50)
    if (samples === lastRecordedSampleCount && p50History.value[p50History.value.length - 1] === rounded) {
      return
    }
    lastRecordedSampleCount = samples
    const next = [...p50History.value, rounded]
    p50History.value = next.length > MAX_SPARK_POINTS ? next.slice(-MAX_SPARK_POINTS) : next
  },
  { immediate: true },
)

const p50SparkGeometry = computed<{ linePath: string; areaPath: string } | null>(() => {
  const pts = p50History.value
  if (pts.length < 2) return null
  const width = 96
  const height = 16
  const padY = 2
  const minVal = Math.min(...pts)
  const maxVal = Math.max(...pts)
  const span = Math.max(1, maxVal - minVal)
  const coords = pts.map((v, idx) => {
    const x = (idx / (pts.length - 1)) * width
    const normalized = maxVal === minVal ? 0.5 : (v - minVal) / span
    const y = height - padY - normalized * (height - padY * 2)
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }
  })
  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x} ${c.y}`)
    .join(' ')
  const areaPath = `${linePath} L${width} ${height} L0 ${height} Z`
  return { linePath, areaPath }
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
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125">
    <!-- Mini Cockpit Card -->
    <UiCard>
      <div class="flex items-center justify-between gap-2 pb-3 hairline-b">
        <div class="flex items-center gap-2.5 min-w-0">
          <AccelStatusIcon :connected="isConnected" class="w-10 h-10 shrink-0 -my-0.5" />
          <div class="min-w-0 flex flex-col gap-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-fs-15 font-bold text-label-primary tracking-tight leading-none">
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
          <span
            v-if="canOpenConsole"
            class="inline-flex"
            :title="isConsoleBlockedByMigration ? openConsoleTooltip : undefined"
          >
            <UiButton
              data-testid="accel-open-console-btn"
              size="xs"
              variant="desktop"
              :loading="openingConsole"
              :disabled="isConsoleBlockedByMigration"
              :title="openConsoleTooltip"
              @click="handleOpenEngineConsole()"
            >
              <template #icon><ExternalLink class="w-3.5 h-3.5 text-sys-blue" /></template>
              {{ t('accelerator.openConsole') }}
            </UiButton>
          </span>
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

      <UiInsetPanel v-if="store.engineInfo.error" tone="rose" class="text-fs-12 leading-relaxed">
        {{ store.engineInfo.error }}
      </UiInsetPanel>

      <UiInsetPanel
        v-if="consoleOpenError"
        data-testid="accel-open-console-error"
        tone="rose"
        role="alert"
        class="text-fs-12 leading-relaxed select-text break-all"
      >
        {{ consoleOpenError }}
      </UiInsetPanel>

      <!-- Hero Cache Hit Rate & Distribution -->
      <div class="surface-tile space-y-2.5 p-3">
        <div class="flex items-baseline justify-between gap-2">
          <div class="flex flex-col gap-0.5">
            <span class="text-fs-12 font-medium text-label-secondary">{{ t('accelerator.hitRateLabel') }}</span>
            <span class="text-fs-115 font-mono tnum text-label-tertiary">
              RAM {{ store.runtimeStatus?.cache?.ram_mb ?? 0 }} MB
            </span>
          </div>
          <span class="text-fs-22 leading-none font-bold font-mono tnum tracking-tight text-sys-green">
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

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-fs-11 text-label-secondary font-mono tnum pt-0.5">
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

      <!-- Ports & CA Pinning -->
      <div class="grid grid-cols-2 gap-2">
        <div class="surface-tile px-3 py-2">
          <div class="text-label-tertiary text-fs-11">{{ t('accelerator.portsLabel') }}</div>
          <div class="font-mono tnum text-fs-13 font-bold mt-0.5 text-label-primary">
            :{{ store.engineInfo.proxyPort }} / :{{ store.engineInfo.controlPort }}
          </div>
        </div>
        <div class="surface-tile px-3 py-2" :title="caTileTooltip">
          <div class="text-label-tertiary text-fs-11">{{ t('accelerator.caPinningLabel') }}</div>
          <div
            class="flex items-center gap-1 mt-0.5 text-fs-13 font-bold"
            :class="store.engineInfo.caFingerprint256 ? 'text-sys-green' : 'text-label-tertiary'"
          >
            <ShieldCheck class="w-3.5 h-3.5 shrink-0" />
            <span class="truncate">
              {{
                store.engineInfo.caFingerprint256
                  ? t('accelerator.caTrustedInApp')
                  : t('accelerator.caUnverified')
              }}
            </span>
          </div>
          <div
            v-if="store.engineInfo.caFingerprint256"
            class="font-mono tnum text-fs-11 text-label-tertiary truncate mt-0.5"
          >
            {{ store.engineInfo.caFingerprint256.slice(0, 14) + '…' }}
          </div>
          <template v-else-if="isConnected">
            <button
              type="button"
              data-testid="accel-ca-retry-btn"
              class="inline-flex items-center gap-1 text-fs-11 font-medium text-sys-blue hover:underline disabled:opacity-50 cursor-pointer mt-0.5 max-w-full"
              :disabled="store.repinning"
              :title="t('accelerator.caRetryTip')"
              @click.stop="store.reconnectEngineAndRepin()"
            >
              <RefreshCw class="w-3 h-3 shrink-0" :class="store.repinning ? 'animate-spin' : ''" />
              <span class="truncate">
                {{ store.repinning ? t('accelerator.caRetrying') : t('accelerator.caRetryBtn') }}
              </span>
            </button>
            <div
              v-if="store.repinError"
              data-testid="accel-ca-retry-error"
              class="text-fs-11 text-sys-red truncate mt-0.5"
              :title="store.repinError"
            >
              {{ store.repinError }}
            </div>
          </template>
        </div>
      </div>

      <!-- Mini Telemetry Strip -->
      <div class="grid grid-cols-3 gap-2">
        <div
          data-testid="accel-api-p50-tile"
          class="surface-tile px-2.5 py-2 flex flex-col justify-between"
          :title="apiP50Tooltip"
        >
          <div class="text-label-tertiary text-fs-11">{{ t('accelerator.apiP50') }}</div>
          <div
            data-testid="accel-api-p50-value"
            class="font-mono tnum text-fs-14 font-bold mt-0.5 truncate"
            :class="apiP50ToneClass"
          >
            {{ apiP50Text }}
          </div>
          <svg
            v-if="p50SparkGeometry"
            data-testid="accel-p50-sparkline"
            viewBox="0 0 96 16"
            preserveAspectRatio="none"
            class="w-full h-3.5 mt-1 overflow-visible"
            aria-hidden="true"
          >
            <path :d="p50SparkGeometry.areaPath" fill="var(--spark-fill)" />
            <path
              :d="p50SparkGeometry.linePath"
              fill="none"
              stroke="var(--spark-stroke)"
              stroke-width="1.5"
              vector-effect="non-scaling-stroke"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </div>
        <div class="surface-tile px-2.5 py-2">
          <div class="text-label-tertiary text-fs-11">{{ t('accelerator.connReuse') }}</div>
          <div class="font-mono tnum text-fs-14 font-bold mt-0.5 text-label-primary truncate">
            {{ connReuseText }}
          </div>
        </div>
        <div class="surface-tile px-2.5 py-2">
          <div class="text-label-tertiary text-fs-11">{{ t('accelerator.apiRequests') }}</div>
          <div class="font-mono tnum text-fs-14 font-bold mt-0.5 text-label-primary truncate">
            {{ totalApisText }}
          </div>
        </div>
      </div>
    </UiCard>

    <NetworkHealthCheckCard />
    <CacheControlCard />
    <ProxyStrategyCard />
    <EngineLogsCard />
  </div>
</template>
