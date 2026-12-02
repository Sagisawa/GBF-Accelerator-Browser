<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-vue-next'
import { translate } from '@shared/i18n'
import { formatByteSize, formatReleaseDate } from '@shared/releaseNotes'
import {
  APP_SHORT_NAME,
  type AppLanguage,
  type AppTheme,
  type UpdateDialogAction,
  type UpdateDialogSnapshot,
} from '@shared/types'
import ReleaseNotesView from '../components/ReleaseNotesView.vue'
import BrandLogo from '../components/ui/BrandLogo.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import { applyDomTheme, applyDomThemeWithTransition } from '../utils/theme'

const snapshot = ref<UpdateDialogSnapshot>({
  state: {
    phase: 'available',
    currentVersion: '0.0.0',
    availableVersion: null,
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    isPackaged: true,
    dismissed: false,
    lastCheckedAt: null,
    error: null,
  },
  theme: 'light',
  language: 'zh',
})

const actionPending = ref(false)
const installing = ref(false)
const localError = ref<string | null>(null)

let unsubSnapshot: (() => void) | null = null
let hasInitializedAppearance = false

function applyDocumentAppearance(theme: AppTheme, language: AppLanguage): void {
  const root = document.documentElement
  if (hasInitializedAppearance) {
    applyDomThemeWithTransition(theme)
  } else {
    hasInitializedAppearance = true
    applyDomTheme(theme)
  }
  root.lang = language === 'zh' ? 'zh-CN' : language
}

function applySnapshot(next: UpdateDialogSnapshot): void {
  snapshot.value = next
  applyDocumentAppearance(next.theme, next.language)
  if (next.state.phase !== 'downloaded') {
    installing.value = false
  }
  if (next.state.phase !== 'error') {
    localError.value = null
  }
}

function t(key: string, params?: Record<string, string | number>): string {
  return translate(snapshot.value.language, key, params)
}

const phase = computed(() => snapshot.value.state.phase)
const nextVersion = computed(
  () => snapshot.value.state.availableVersion ?? snapshot.value.state.currentVersion,
)
const formattedDate = computed(() =>
  formatReleaseDate(snapshot.value.state.releaseDate, snapshot.value.language),
)

const progressPercent = computed(() =>
  Math.max(0, Math.min(100, Math.round(snapshot.value.state.progress?.percent ?? 0))),
)
const transferredLabel = computed(() =>
  formatByteSize(snapshot.value.state.progress?.transferred ?? 0),
)
const totalLabel = computed(() => formatByteSize(snapshot.value.state.progress?.total ?? 0))
const speedLabel = computed(() =>
  formatByteSize(snapshot.value.state.progress?.bytesPerSecond ?? 0),
)

const headline = computed(() => {
  switch (phase.value) {
    case 'downloading':
      return t('settings.update.badgeDownloading')
    case 'downloaded':
      return t('settings.update.badgeReady')
    case 'error':
      return t('settings.update.title')
    default:
      return t('settings.update.promptTitle', { version: nextVersion.value })
  }
})

const subtitle = computed(() => {
  switch (phase.value) {
    case 'downloading':
      return t('settings.update.dialogSubtitleDownloading')
    case 'downloaded':
      return t('settings.update.dialogSubtitleDownloaded')
    case 'error':
      return t('settings.update.dialogSubtitleError')
    default:
      return t('settings.update.dialogSubtitleAvailable')
  }
})

const heroRingClass = computed(() => {
  switch (phase.value) {
    case 'downloaded':
      return 'ring-2 ring-emerald-500/35 border-emerald-500/30'
    case 'error':
      return 'ring-2 ring-rose-500/35 border-rose-500/30'
    default:
      return 'ring-2 ring-sky-500/30 border-sky-500/25'
  }
})

const errorMessage = computed(
  () => localError.value || snapshot.value.state.error || t('common.unknownError'),
)

async function trigger(action: UpdateDialogAction): Promise<void> {
  if (actionPending.value) return
  if (installing.value && !(action === 'close' && localError.value)) return
  if (!window.updateDialog) return
  actionPending.value = true
  if (action === 'install') {
    installing.value = true
    localError.value = null
  }
  try {
    const res = await window.updateDialog.performAction(action)
    if (!res.ok) {
      installing.value = false
      if (res.error) {
        localError.value = res.error
      }
    }
  } catch (err) {
    installing.value = false
    localError.value = err instanceof Error ? err.message : String(err)
  } finally {
    actionPending.value = false
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    void trigger('close')
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  const api = window.updateDialog
  if (!api) return
  unsubSnapshot = api.onSnapshot((next) => {
    applySnapshot(next)
  })
  const initial = await api.getSnapshot()
  if (initial) {
    applySnapshot(initial)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  unsubSnapshot?.()
  unsubSnapshot = null
})
</script>

<template>
  <div class="app-canvas w-screen h-screen flex flex-col overflow-hidden text-label-primary">
    <!-- Integrated Draggable Titlebar -->
    <header
      class="h-9 shrink-0 px-3.5 flex items-center justify-between hairline-b titlebar-drag select-none"
    >
      <div class="flex items-center gap-2 min-w-0">
        <Sparkles class="w-3.5 h-3.5 text-sys-blue shrink-0" />
        <span class="text-[12px] font-semibold tracking-tight text-label-secondary truncate">
          {{ APP_SHORT_NAME }} · {{ t('settings.update.title') }}
        </span>
      </div>

      <button
        type="button"
        class="titlebar-no-drag w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/12 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="t('settings.update.dialogCloseBtn')"
        :aria-label="t('settings.update.dialogCloseBtn')"
        @click="trigger('close')"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </header>

    <!-- Main Content -->
    <main class="flex-1 min-h-0 flex flex-col gap-3 px-4 pt-3.5 pb-3 overflow-hidden">
      <!-- Hero Summary -->
      <section class="flex items-start gap-3.5 shrink-0">
        <div
          class="w-[46px] h-[46px] rounded-2xl frosted-card flex items-center justify-center shrink-0 p-1.5 border"
          :class="heroRingClass"
        >
          <BrandLogo
            class="w-full h-full drop-shadow-[0_3px_10px_rgba(251,114,153,0.35)] dark:drop-shadow-[0_3px_10px_rgba(56,189,248,0.35)]"
          />
        </div>

        <div class="min-w-0 flex-1">
          <h1 class="m-0 text-[16px] font-bold tracking-tight text-label-primary leading-snug">
            {{ headline }}
          </h1>
          <p class="mt-0.5 mb-0 text-[12px] text-label-secondary leading-snug">
            {{ subtitle }}
          </p>

          <div
            v-if="snapshot.state.availableVersion"
            class="mt-2 flex items-center gap-1.5 flex-wrap text-[11px] tnum"
          >
            <span
              class="px-2 py-0.5 rounded-full font-mono bg-surface-active border border-hairline text-label-tertiary"
            >
              v{{ snapshot.state.currentVersion }}
            </span>
            <ArrowRight class="w-3 h-3 text-label-tertiary shrink-0" />
            <span
              class="px-2 py-0.5 rounded-full font-mono font-semibold border"
              :class="
                phase === 'downloaded'
                  ? 'bg-sys-greenBg text-sys-green border-emerald-500/25'
                  : 'bg-sys-blueBg text-sys-blue border-sky-500/25'
              "
            >
              v{{ snapshot.state.availableVersion }}
            </span>
            <span
              v-if="formattedDate"
              class="inline-flex items-center gap-1 text-[11px] text-label-tertiary ml-1"
            >
              <Calendar class="w-3 h-3 shrink-0" />
              {{ formattedDate }}
            </span>
          </div>
        </div>
      </section>

      <!-- Phase Status Banner -->
      <UiInsetPanel
        v-if="phase === 'downloading'"
        tone="sky"
        class="shrink-0 flex flex-col gap-2 px-3 py-2.5"
      >
        <div class="flex items-center justify-between gap-2 text-[12px] tnum">
          <span class="font-semibold">
            {{
              t('settings.update.statusDownloading', {
                version: nextVersion,
                percent: progressPercent,
              })
            }}
          </span>
          <span class="font-mono text-[11px] opacity-90">
            {{ speedLabel }}/s
          </span>
        </div>

        <div class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
          <div
            class="h-full bg-sky-500 rounded-full transition-[width] duration-200 ease-out"
            :style="{ width: `${progressPercent}%` }"
          />
        </div>

        <div class="flex items-center justify-between gap-2 text-[11px] opacity-85 tnum">
          <span>{{ t('settings.update.dialogBackgroundHint') }}</span>
          <span
            v-if="(snapshot.state.progress?.total ?? 0) > 0"
            class="font-mono shrink-0 whitespace-nowrap"
          >
            {{ transferredLabel }} / {{ totalLabel }}
          </span>
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-else-if="phase === 'downloaded'"
        tone="emerald"
        class="shrink-0 flex items-start gap-2 px-3 py-2.5 text-[12px]"
      >
        <CheckCircle2 class="w-4 h-4 shrink-0 mt-0.5" />
        <div class="min-w-0 leading-snug">
          <div class="font-semibold">
            {{ t('settings.update.statusDownloaded', { version: nextVersion }) }}
          </div>
          <div class="text-[11px] opacity-85 mt-0.5">
            {{ t('settings.update.dialogReadyHint') }}
          </div>
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-else-if="phase === 'error'"
        tone="rose"
        class="shrink-0 flex items-start gap-2 px-3 py-2.5 text-[12px]"
      >
        <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
        <div class="min-w-0 break-words leading-snug">
          {{ t('settings.update.statusError', { error: errorMessage }) }}
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-else-if="phase === 'available' && !snapshot.state.canAutoInstall"
        tone="neutral"
        class="shrink-0 px-3 py-2 text-[11.5px] text-label-secondary leading-snug"
      >
        {{
          snapshot.state.isPackaged
            ? t('settings.update.portableHint')
            : t('settings.update.devModeHint')
        }}
      </UiInsetPanel>

      <UiInsetPanel
        v-if="localError && phase !== 'error'"
        tone="rose"
        class="shrink-0 flex items-start gap-2 px-3 py-2.5 text-[12px]"
      >
        <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
        <div class="min-w-0 break-words leading-snug">
          {{ t('settings.update.statusError', { error: localError }) }}
        </div>
      </UiInsetPanel>

      <!-- Release Notes Surface -->
      <section class="flex-1 min-h-0 inset-panel rounded-xl flex flex-col overflow-hidden">
        <div class="shrink-0 px-3.5 py-2 hairline-b flex items-center justify-between gap-2">
          <span class="text-[11.5px] font-semibold text-label-secondary">
            {{ t('settings.update.dialogNotesTitle') }}
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-1 text-[11px] font-medium text-sys-blue hover:underline cursor-pointer"
            @click="trigger('open-page')"
          >
            <span>{{ t('settings.update.dialogViewReleaseBtn') }}</span>
            <ExternalLink class="w-3 h-3 shrink-0" />
          </button>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 select-text">
          <ReleaseNotesView
            :notes="snapshot.state.releaseNotes"
            :empty-text="t('settings.update.dialogNotesEmpty')"
          />
        </div>
      </section>
    </main>

    <!-- Action Footer -->
    <footer class="shrink-0 px-4 py-3 hairline-t flex items-center justify-between gap-2">
      <template v-if="phase === 'available'">
        <UiButton
          size="sm"
          variant="ghost"
          :disabled="actionPending"
          @click="trigger('skip')"
        >
          {{ t('settings.update.skipVersionBtn') }}
        </UiButton>
        <div class="flex items-center gap-2">
          <UiButton
            size="sm"
            variant="desktop"
            :disabled="actionPending"
            @click="trigger('not-now')"
          >
            {{ t('settings.update.notNowBtn') }}
          </UiButton>
          <UiButton
            v-if="snapshot.state.canAutoInstall"
            size="sm"
            variant="primary"
            :loading="actionPending"
            @click="trigger('download')"
          >
            <template #icon><Download class="w-3.5 h-3.5" /></template>
            {{ t('settings.update.promptUpdateBtn') }}
          </UiButton>
          <UiButton
            v-else
            size="sm"
            variant="primary"
            :loading="actionPending"
            @click="trigger('open-page')"
          >
            <template #icon><ExternalLink class="w-3.5 h-3.5" /></template>
            {{ t('settings.update.openDownloadPageBtn') }}
          </UiButton>
        </div>
      </template>

      <template v-else-if="phase === 'downloading'">
        <span class="text-[11px] text-label-tertiary tnum">
          {{ progressPercent }}%
        </span>
        <UiButton size="sm" variant="desktop" @click="trigger('close')">
          {{ t('settings.update.dialogBackgroundBtn') }}
        </UiButton>
      </template>

      <template v-else-if="phase === 'downloaded'">
        <UiButton
          size="sm"
          variant="desktop"
          :disabled="installing"
          @click="trigger('close')"
        >
          {{ t('settings.update.dialogLaterBtn') }}
        </UiButton>
        <UiButton
          size="sm"
          variant="success"
          :loading="installing"
          @click="trigger('install')"
        >
          <template #icon><RotateCcw class="w-3.5 h-3.5" /></template>
          {{
            installing
              ? t('settings.update.dialogInstallingBtn')
              : t('settings.update.installNowBtn')
          }}
        </UiButton>
      </template>

      <template v-else-if="phase === 'error'">
        <UiButton size="sm" variant="ghost" @click="trigger('open-page')">
          <template #icon><ExternalLink class="w-3.5 h-3.5" /></template>
          {{ t('settings.update.openDownloadPageBtn') }}
        </UiButton>
        <div class="flex items-center gap-2">
          <UiButton size="sm" variant="desktop" @click="trigger('close')">
            {{ t('settings.update.dialogCloseBtn') }}
          </UiButton>
          <UiButton
            size="sm"
            variant="primary"
            :loading="actionPending"
            @click="trigger('retry')"
          >
            <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
            {{ t('settings.update.dialogRetryBtn') }}
          </UiButton>
        </div>
      </template>

      <template v-else>
        <span />
        <UiButton size="sm" variant="desktop" @click="trigger('close')">
          {{ t('settings.update.dialogCloseBtn') }}
        </UiButton>
      </template>
    </footer>
  </div>
</template>
