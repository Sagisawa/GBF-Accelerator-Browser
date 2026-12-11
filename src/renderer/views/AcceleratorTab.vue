<script setup lang="ts">
import { computed } from 'vue'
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
import ProxyStrategyCard from './accelerator/ProxyStrategyCard.vue'

const store = useShellStore()
const { t } = useI18n()

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const isAttached = computed(() => store.engineInfo.mode === 'attached')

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
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12.5px]">
    <!-- Mini Cockpit Card -->
    <UiCard>
      <div class="flex items-center justify-between gap-2 pb-3 hairline-b">
        <div class="flex items-center gap-2.5 min-w-0">
          <AccelStatusIcon :connected="isConnected" class="w-10 h-10 shrink-0 -my-0.5" />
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

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-label-secondary font-mono tnum pt-0.5">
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

      <!-- Mini Telemetry Strip -->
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

    <CacheControlCard />
    <ProxyStrategyCard />
    <EngineLogsCard />
  </div>
</template>
