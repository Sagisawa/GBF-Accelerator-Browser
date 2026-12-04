<script setup lang="ts">
import { computed } from 'vue'
import { AlertCircle, CheckCircle2, Gauge, Info, Loader2, Radio, X } from 'lucide-vue-next'
import type { UpstreamCandidate } from '../stores/shellStore'
import { useI18n } from '../i18n'
import {
  summarizeLatencyResult,
  type CandidateLatencyEntry,
  type LatencySummary,
} from '../utils/latency'
import UiBadge from './ui/UiBadge.vue'
import UiButton from './ui/UiButton.vue'
import UiInsetPanel from './ui/UiInsetPanel.vue'

const props = withDefaults(
  defineProps<{
    candidates: UpstreamCandidate[]
    activeUrl?: string
    applyingUrl?: string | null
    disabled?: boolean
    disabledHint?: string | null
    note?: string | null
    noteTone?: 'amber' | 'rose'
    actionLabel?: string
    dismissible?: boolean
    canCompare?: boolean
    comparing?: boolean
    latencyMap?: Record<string, CandidateLatencyEntry>
  }>(),
  {
    activeUrl: '',
    applyingUrl: null,
    disabled: false,
    disabledHint: null,
    note: null,
    noteTone: 'amber',
    actionLabel: undefined,
    dismissible: true,
    canCompare: false,
    comparing: false,
    latencyMap: () => ({}),
  },
)

const emit = defineEmits<{
  select: [candidate: UpstreamCandidate]
  dismiss: []
  compare: []
}>()

const { t } = useI18n()

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function formatCandidate(cand: UpstreamCandidate): {
  displayName: string
  protocol: string
  endpoint: string
} {
  const url = cand.url.trim()
  const schemeMatch = url.match(/^([a-z0-9+.-]+):\/\/(.+)$/i)
  const protocol = schemeMatch ? schemeMatch[1].toUpperCase() : ''
  const rawEndpoint = schemeMatch ? schemeMatch[2] : url
  const endpoint = rawEndpoint.replace(/\/+$/, '') || url

  let displayName = cand.name.trim()
  if (displayName && protocol) {
    const redundantSuffixRe = new RegExp(`\\s*\\(${escapeRegExp(protocol)}\\)\\s*$`, 'i')
    displayName = displayName.replace(redundantSuffixRe, '').trim()
  }
  if (!displayName) {
    displayName = t('accelerator.detectProxyFallbackName')
  }

  return { displayName, protocol, endpoint }
}

function isCandidateActive(url: string): boolean {
  return !props.disabled && Boolean(props.activeUrl.trim()) && props.activeUrl.trim() === url.trim()
}

function isCandidateApplying(url: string): boolean {
  return Boolean(props.applyingUrl) && props.applyingUrl?.trim() === url.trim()
}

function getCandidateEntry(url: string): CandidateLatencyEntry | undefined {
  return props.latencyMap?.[url]
}

const comparisonStats = computed(() => {
  const summaries = new Map<string, LatencySummary>()
  const validValues: number[] = []

  for (const cand of props.candidates) {
    const entry = props.latencyMap?.[cand.url]
    if (entry?.status === 'done') {
      const summary = summarizeLatencyResult(entry.result)
      summaries.set(cand.url, summary)
      if (summary.ok && summary.primaryMs !== null) {
        validValues.push(summary.primaryMs)
      }
    }
  }

  const validCount = validValues.length
  const minMs = validCount > 0 ? Math.min(...validValues) : 0
  const maxMs = validCount > 0 ? Math.max(...validValues) : 0
  return {
    summaries,
    validCount,
    minMs,
    maxMs,
    hasMultiComparison: validCount >= 2,
  }
})

function getCandidateMetrics(url: string): {
  ok: boolean
  primaryMs: number | null
  warmMs: number | null
  coldMs: number | null
  isFastest: boolean
  deltaMs: number | null
  barPercent: number
  toneTextClass: string
  toneBarClass: string
  errorText: string
} | null {
  const entry = getCandidateEntry(url)
  if (!entry || entry.status !== 'done') return null
  const summary = comparisonStats.value.summaries.get(url) ?? summarizeLatencyResult(entry.result)
  const { hasMultiComparison, minMs, maxMs } = comparisonStats.value

  const isFastest = Boolean(hasMultiComparison && summary.ok && summary.primaryMs === minMs)
  const deltaMs =
    hasMultiComparison && summary.ok && summary.primaryMs !== null ? summary.primaryMs - minMs : null
  const barPercent =
    hasMultiComparison && summary.ok && summary.primaryMs !== null && maxMs > 0
      ? Math.max(16, Math.min(100, Math.round((summary.primaryMs / maxMs) * 100)))
      : 0

  const toneTextClass =
    summary.tone === 'green'
      ? 'text-sys-green'
      : summary.tone === 'amber'
        ? 'text-sys-amber'
        : 'text-sys-red'

  const toneBarClass =
    summary.tone === 'green'
      ? 'bg-emerald-500'
      : summary.tone === 'amber'
        ? 'bg-amber-500'
        : 'bg-rose-500'

  return {
    ok: summary.ok,
    primaryMs: summary.primaryMs,
    warmMs: summary.warmMs,
    coldMs: summary.coldMs,
    isFastest,
    deltaMs,
    barPercent,
    toneTextClass,
    toneBarClass,
    errorText: entry.result.error || t('accelerator.latencyFailed'),
  }
}
</script>

<template>
  <div
    v-if="candidates.length > 0"
    class="inset-panel rounded-xl p-2 space-y-1.5 animate-fade-soft"
  >
    <div class="flex items-center justify-between gap-2 px-1">
      <div class="flex items-center gap-1.5 text-[11.5px] font-medium text-label-secondary min-w-0">
        <Radio class="w-3.5 h-3.5 text-sys-blue shrink-0" />
        <span class="truncate">
          {{ t('accelerator.detectProxyListTitle', { count: candidates.length }) }}
        </span>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <UiButton
          v-if="canCompare"
          size="xs"
          variant="desktop"
          :loading="comparing"
          :disabled="comparing"
          @click="emit('compare')"
        >
          <template #icon><Gauge class="w-3 h-3 text-sys-blue" /></template>
          {{
            comparing
              ? t('accelerator.compareLatencyTesting')
              : candidates.length > 1
                ? t('accelerator.compareLatency')
                : t('accelerator.testCandidateLatency')
          }}
        </UiButton>
        <button
          v-if="dismissible"
          type="button"
          class="shrink-0 p-0.5 rounded text-label-tertiary hover:text-label-primary hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
          :aria-label="t('common.close')"
          @click="emit('dismiss')"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>

    <div
      v-if="disabled && disabledHint"
      class="bg-sys-amberBg text-sys-amber rounded-lg px-2 py-1 text-[11px] leading-snug"
    >
      {{ disabledHint }}
    </div>

    <div class="flex flex-col gap-1.5">
      <button
        v-for="cand in candidates"
        :key="cand.url"
        type="button"
        :aria-pressed="isCandidateActive(cand.url)"
        :disabled="disabled || Boolean(applyingUrl)"
        :title="cand.url"
        class="group w-full text-left rounded-xl px-2.5 py-2 border flex items-center gap-2.5 transition-[background-color,border-color,box-shadow,transform] duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 disabled:opacity-55 disabled:cursor-not-allowed active:scale-[0.99]"
        :class="
          isCandidateApplying(cand.url)
            ? 'bg-sys-blueBg/60 border-sky-500/50 ring-1 ring-sky-500/20'
            : isCandidateActive(cand.url)
              ? 'bg-sys-blueBg/70 border-sky-500/55 ring-1 ring-sky-500/20'
              : 'bg-white/85 dark:bg-white/[0.04] border-hairline hover:border-sky-500/40 hover:bg-sky-500/[0.06] dark:hover:bg-sky-400/[0.08]'
        "
        @click="emit('select', cand)"
      >
        <div class="shrink-0 flex items-center justify-center">
          <Loader2
            v-if="isCandidateApplying(cand.url)"
            class="w-4 h-4 text-sys-blue animate-spin"
          />
          <CheckCircle2
            v-else-if="isCandidateActive(cand.url)"
            class="w-4 h-4 text-sys-blue"
          />
          <span
            v-else
            class="w-3.5 h-3.5 rounded-full border border-slate-400/55 dark:border-slate-500/60 group-hover:border-sky-500/70 transition-colors"
          />
        </div>

        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-[12.5px] font-semibold text-label-primary truncate">
              {{ formatCandidate(cand).displayName }}
            </span>
            <span
              v-if="formatCandidate(cand).protocol"
              class="shrink-0 px-1.5 py-px rounded text-[10px] font-mono font-medium bg-slate-500/12 dark:bg-white/[0.08] text-label-secondary"
            >
              {{ formatCandidate(cand).protocol }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-2 mt-0.5 min-w-0">
            <span class="font-mono tnum text-[11px] text-label-tertiary truncate">
              {{ formatCandidate(cand).endpoint }}
            </span>

            <span
              v-if="getCandidateEntry(cand.url)?.status === 'testing'"
              class="shrink-0 inline-flex items-center gap-1 text-[11px] font-mono text-sys-blue"
            >
              <Loader2 class="w-3 h-3 animate-spin" />
              {{ t('accelerator.compareLatencyTesting') }}
            </span>
            <span
              v-else-if="getCandidateMetrics(cand.url)?.ok"
              class="shrink-0 inline-flex items-center gap-1.5 font-mono tnum text-[11px]"
            >
              <span class="font-semibold" :class="getCandidateMetrics(cand.url)!.toneTextClass">
                {{ getCandidateMetrics(cand.url)!.primaryMs }} ms
              </span>
              <span
                v-if="getCandidateMetrics(cand.url)!.isFastest"
                class="px-1.5 py-px rounded bg-sys-greenBg text-sys-green text-[10px] font-sans font-semibold leading-tight"
              >
                {{ t('accelerator.compareLatencyFastest') }}
              </span>
              <span
                v-else-if="
                  getCandidateMetrics(cand.url)!.deltaMs !== null &&
                  getCandidateMetrics(cand.url)!.deltaMs! > 0
                "
                class="text-[10.5px] text-label-tertiary"
              >
                +{{ getCandidateMetrics(cand.url)!.deltaMs }} ms
              </span>
            </span>
            <span
              v-else-if="getCandidateEntry(cand.url)?.status === 'done'"
              class="shrink-0 text-[11px] font-medium text-sys-red"
              :title="getCandidateMetrics(cand.url)?.errorText"
            >
              {{ t('accelerator.compareLatencyFailed') }}
            </span>
          </div>

          <div v-if="getCandidateEntry(cand.url)?.status === 'done'" class="mt-1.5 space-y-1">
            <div
              v-if="getCandidateMetrics(cand.url)?.ok && comparisonStats.hasMultiComparison"
              class="w-full h-1 rounded-full bg-slate-500/15 overflow-hidden"
            >
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="getCandidateMetrics(cand.url)!.toneBarClass"
                :style="{ width: `${getCandidateMetrics(cand.url)!.barPercent}%` }"
              />
            </div>

            <div
              v-if="getCandidateMetrics(cand.url)?.ok"
              class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] font-mono tnum text-label-tertiary"
            >
              <span v-if="getCandidateMetrics(cand.url)!.warmMs !== null">
                {{ t('accelerator.warmLabel') }} {{ getCandidateMetrics(cand.url)!.warmMs }} ms
              </span>
              <span
                v-if="
                  getCandidateMetrics(cand.url)!.warmMs !== null &&
                  getCandidateMetrics(cand.url)!.coldMs !== null
                "
                aria-hidden="true"
                class="opacity-50"
              >
                ·
              </span>
              <span v-if="getCandidateMetrics(cand.url)!.coldMs !== null">
                {{ t('accelerator.coldLabel') }} {{ getCandidateMetrics(cand.url)!.coldMs }} ms
              </span>
            </div>

            <div
              v-else
              class="text-[10.5px] text-sys-red truncate"
              :title="getCandidateMetrics(cand.url)?.errorText"
            >
              {{ getCandidateMetrics(cand.url)?.errorText }}
            </div>
          </div>
        </div>

        <div class="shrink-0 flex items-center">
          <span
            v-if="isCandidateApplying(cand.url)"
            class="text-[11px] font-medium text-sys-blue"
          >
            {{ t('accelerator.detectProxyApplying') }}
          </span>
          <UiBadge v-else-if="isCandidateActive(cand.url)" variant="blue">
            {{ t('accelerator.detectProxyActiveBadge') }}
          </UiBadge>
          <span
            v-else
            class="px-2 py-0.5 rounded-full text-[11px] font-medium border border-hairline bg-surface-active text-label-secondary group-hover:border-sky-500/40 group-hover:bg-sys-blueBg group-hover:text-sys-blue transition-colors"
          >
            {{ actionLabel || t('accelerator.detectProxySwitchAction') }}
          </span>
        </div>
      </button>
    </div>
  </div>

  <UiInsetPanel
    v-else-if="note"
    :tone="noteTone"
    class="flex items-start justify-between gap-2 text-[12px] leading-relaxed animate-fade-soft"
  >
    <div class="flex items-start gap-2 min-w-0">
      <AlertCircle v-if="noteTone === 'rose'" class="w-4 h-4 shrink-0 mt-0.5" />
      <Info v-else class="w-4 h-4 shrink-0 mt-0.5" />
      <span class="min-w-0 break-words">{{ note }}</span>
    </div>
    <button
      v-if="dismissible"
      type="button"
      class="shrink-0 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
      :aria-label="t('common.close')"
      @click="emit('dismiss')"
    >
      <X class="w-3.5 h-3.5" />
    </button>
  </UiInsetPanel>
</template>
