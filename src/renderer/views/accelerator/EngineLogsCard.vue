<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ArrowDownToLine, Check, Copy, Terminal } from 'lucide-vue-next'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'

type LogLevelFilter = 'all' | 'warn' | 'error'

const store = useShellStore()
const { t } = useI18n()

const logFilter = ref<LogLevelFilter>('all')
const autoScroll = ref(true)
const copiedLogs = ref(false)
const logContainerRef = ref<HTMLElement | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const warnOrErrorCount = computed(
  () => store.logs.filter((item) => item.level === 'WARN' || item.level === 'ERROR').length,
)
const errorCount = computed(() => store.logs.filter((item) => item.level === 'ERROR').length)

// Filter across the full bounded SSE queue before taking the 50-row display window
// so warnings/errors remain visible even when INFO lines are streaming.
const visibleLogs = computed(() => {
  const source =
    logFilter.value === 'error'
      ? store.logs.filter((item) => item.level === 'ERROR')
      : logFilter.value === 'warn'
        ? store.logs.filter((item) => item.level === 'WARN' || item.level === 'ERROR')
        : store.logs
  return source.slice(-50)
})

function scrollToBottom(): void {
  const el = logContainerRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

function onLogScroll(): void {
  const el = logContainerRef.value
  if (!el) return
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
  autoScroll.value = distanceFromBottom <= 24
}

function toggleAutoScroll(): void {
  autoScroll.value = !autoScroll.value
  if (autoScroll.value) {
    void nextTick(scrollToBottom)
  }
}

async function copyVisibleLogs(): Promise<void> {
  if (visibleLogs.value.length === 0) return
  const lines = visibleLogs.value.map((item) => {
    const timePart = item.time ? `[${item.time}] ` : ''
    const levelPart = item.level ? `[${item.level}] ` : ''
    const body = item.msg || item.message || item.raw || JSON.stringify(item)
    return `${timePart}${levelPart}${body}`
  })
  const text = lines.join('\n')
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      return
    }
    copiedLogs.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedLogs.value = false
      copiedTimer = null
    }, 1600)
  } catch {
    // Ignore clipboard permission failures
  }
}

watch(
  visibleLogs,
  () => {
    if (!autoScroll.value) return
    void nextTick(scrollToBottom)
  },
  { flush: 'post', immediate: true },
)

onBeforeUnmount(() => {
  if (copiedTimer) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
})
</script>

<template>
  <UiCard class="shrink-0">
    <UiCardHeader :title="t('accelerator.logsTitle')">
      <template #icon><Terminal class="w-4 h-4 text-label-secondary" /></template>
      <template #badge>
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-testid="logs-autoscroll-toggle"
            class="w-6 h-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
            :class="
              autoScroll
                ? 'bg-sys-blueBg text-sys-blue'
                : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10'
            "
            :title="autoScroll ? t('accelerator.logsAutoScrollOn') : t('accelerator.logsAutoScrollOff')"
            :aria-label="autoScroll ? t('accelerator.logsAutoScrollOn') : t('accelerator.logsAutoScrollOff')"
            :aria-pressed="autoScroll"
            @click="toggleAutoScroll"
          >
            <ArrowDownToLine class="w-3.5 h-3.5" />
          </button>
          <UiButton
            size="xs"
            variant="ghost"
            data-testid="logs-copy-btn"
            :disabled="visibleLogs.length === 0"
            @click="copyVisibleLogs"
          >
            <template #icon>
              <Check v-if="copiedLogs" class="w-3 h-3 text-sys-green" />
              <Copy v-else class="w-3 h-3" />
            </template>
            {{ copiedLogs ? t('accelerator.logsCopied') : t('accelerator.logsCopy') }}
          </UiButton>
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

    <div
      data-testid="logs-filter-bar"
      class="flex items-center gap-1 text-[11px]"
    >
      <button
        type="button"
        data-testid="logs-filter-all"
        class="px-2 py-0.5 rounded-full font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
        :class="
          logFilter === 'all'
            ? 'bg-sys-blueBg text-sys-blue'
            : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10'
        "
        :aria-pressed="logFilter === 'all'"
        @click="logFilter = 'all'"
      >
        {{ t('accelerator.logsFilterAll') }}
      </button>
      <button
        type="button"
        data-testid="logs-filter-warn"
        class="px-2 py-0.5 rounded-full font-medium transition-colors cursor-pointer inline-flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45"
        :class="
          logFilter === 'warn'
            ? 'bg-sys-amberBg text-sys-amber'
            : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10'
        "
        :aria-pressed="logFilter === 'warn'"
        @click="logFilter = 'warn'"
      >
        <span>{{ t('accelerator.logsFilterWarn') }}</span>
        <span
          v-if="warnOrErrorCount > 0"
          class="font-mono tnum text-[10px] px-1 rounded-full bg-amber-500/15 text-sys-amber"
        >
          {{ warnOrErrorCount }}
        </span>
      </button>
      <button
        type="button"
        data-testid="logs-filter-error"
        class="px-2 py-0.5 rounded-full font-medium transition-colors cursor-pointer inline-flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/45"
        :class="
          logFilter === 'error'
            ? 'bg-sys-redBg text-sys-red'
            : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10'
        "
        :aria-pressed="logFilter === 'error'"
        @click="logFilter = 'error'"
      >
        <span>{{ t('accelerator.logsFilterError') }}</span>
        <span
          v-if="errorCount > 0"
          class="font-mono tnum text-[10px] px-1 rounded-full bg-rose-500/15 text-sys-red"
        >
          {{ errorCount }}
        </span>
      </button>
    </div>

    <div
      ref="logContainerRef"
      data-testid="logs-scroll-container"
      class="soft-tile rounded-xl min-h-[132px] max-h-[240px] overflow-y-auto font-mono text-[11px] leading-relaxed space-y-1.5 px-3 py-2.5"
      @scroll="onLogScroll"
    >
      <div
        v-if="store.logs.length === 0"
        class="text-label-tertiary py-3 text-center text-[12px] font-sans"
      >
        {{ t('accelerator.noLogs') }}
      </div>
      <div
        v-else-if="visibleLogs.length === 0"
        class="text-label-tertiary py-3 text-center text-[12px] font-sans"
      >
        {{ t('accelerator.logsNoFilteredLogs') }}
      </div>
      <div
        v-for="(item, idx) in visibleLogs"
        :key="item._seq ?? idx"
        data-testid="engine-log-row"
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
    </div>
  </UiCard>
</template>
