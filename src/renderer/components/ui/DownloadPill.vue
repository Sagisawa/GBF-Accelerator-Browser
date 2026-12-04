<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDownToLine, Check, Loader2 } from 'lucide-vue-next'
import { formatDownloadBytes } from '@shared/downloads'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'

const props = withDefaults(
  defineProps<{
    mode?: 'toolbar' | 'panel'
  }>(),
  {
    mode: 'toolbar',
  },
)

const store = useShellStore()
const { t } = useI18n()

const activeDownload = computed(
  () => store.downloads.find((item) => item.state === 'progressing') ?? null,
)
const latestDownload = computed(() => store.downloads[0] ?? null)

const downloadPillLabel = computed(() => {
  const active = activeDownload.value
  if (active) {
    return active.percent !== null
      ? `${active.percent}%`
      : formatDownloadBytes(active.receivedBytes)
  }
  const latest = latestDownload.value
  if (!latest) return ''
  return latest.state === 'completed'
    ? t('toolbar.downloadCompletedShort')
    : t('toolbar.downloadFailedShort')
})

const downloadPillTitle = computed(() => {
  const active = activeDownload.value
  if (active) {
    const progress =
      active.percent !== null
        ? `${active.percent}% (${formatDownloadBytes(active.receivedBytes)} / ${formatDownloadBytes(active.totalBytes)})`
        : formatDownloadBytes(active.receivedBytes)
    const speed =
      active.speedBytesPerSec > 0 ? ` · ${formatDownloadBytes(active.speedBytesPerSec)}/s` : ''
    return t('toolbar.downloadProgressTip', {
      name: active.filename,
      progress: `${progress}${speed}`,
    })
  }
  const latest = latestDownload.value
  if (!latest) return ''
  return latest.state === 'completed'
    ? t('toolbar.downloadCompletedTip', { name: latest.filename })
    : t('toolbar.downloadFailedTip', { name: latest.filename })
})

const sizeAndVisibilityClass = computed(() =>
  props.mode === 'panel'
    ? 'h-6 px-2 rounded-full'
    : 'h-5 w-5 min-[420px]:h-6 min-[420px]:w-6 min-[440px]:w-auto min-[440px]:px-2 rounded-lg min-[440px]:rounded-full max-[380px]:hidden',
)

const labelVisibilityClass = computed(() =>
  props.mode === 'panel' ? 'inline' : 'hidden min-[440px]:inline',
)

function openDownloadsMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupDownloadsMenu(anchorX)
}
</script>

<template>
  <button
    v-if="latestDownload"
    type="button"
    class="titlebar-no-drag relative overflow-hidden flex items-center justify-center gap-1 text-[11px] font-medium transition-all active:scale-95 cursor-pointer shrink-0 border"
    :class="[
      sizeAndVisibilityClass,
      activeDownload
        ? 'bg-sys-blueBg text-sys-blue border-sky-500/30 hover:bg-sky-500/20'
        : latestDownload.state === 'completed'
          ? 'bg-emerald-500/15 text-sys-green border-emerald-500/30 hover:bg-emerald-500/25'
          : 'bg-sys-amberBg text-sys-amber border-amber-500/30 hover:bg-amber-500/20',
    ]"
    :title="downloadPillTitle"
    :aria-label="downloadPillTitle"
    @click="openDownloadsMenu"
  >
    <span
      v-if="activeDownload && activeDownload.percent !== null"
      class="absolute inset-y-0 left-0 bg-sky-500/25 pointer-events-none transition-[width] duration-150"
      :style="{ width: `${activeDownload.percent}%` }"
    />
    <Loader2
      v-if="activeDownload && activeDownload.percent === null"
      class="relative z-10 w-3 h-3 shrink-0 animate-spin"
    />
    <Check
      v-else-if="!activeDownload && latestDownload.state === 'completed'"
      class="relative z-10 w-3 h-3 shrink-0"
    />
    <ArrowDownToLine v-else class="relative z-10 w-3 h-3 shrink-0" />
    <span class="relative z-10 whitespace-nowrap tnum" :class="labelVisibilityClass">
      {{ downloadPillLabel }}
    </span>
  </button>
</template>
