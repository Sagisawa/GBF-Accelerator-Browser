<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Package,
  PackageOpen,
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
  type UpdateDialogActionPayload,
  type UpdateDialogSnapshot,
} from '@shared/types'
import {
  canDownloadInApp,
  formatAssetKindBadge,
  getSelectedAssetDisplayLabel,
  getUpdateProgressBarWidth,
  getUpdateProgressPercent,
  isDownloadCancellable,
  isIndeterminateUpdateStage,
  isPortablePatchManifestAsset,
  resolveAvailableHintKey,
  resolveUpdateStatusMessage,
  shouldShowSelectedAssetSize,
} from '../utils/updateUi'
import ReleaseNotesView from '../components/ReleaseNotesView.vue'
import BrandLogo from '../components/ui/BrandLogo.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'

const snapshot = ref<UpdateDialogSnapshot>({
  state: {
    phase: 'available',
    currentVersion: '0.0.0',
    availableVersion: null,
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    installMode: 'none',
    selectedAsset: null,
    availableAssets: [],
    platform: 'win32',
    downloadedFilePath: null,
    canOpenDownloadedFile: false,
    stageNote: null,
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
const linksOpen = ref(false)
const copiedAssetUrl = ref<string | null>(null)

let unsubSnapshot: (() => void) | null = null
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null

function applyDocumentAppearance(theme: AppTheme, language: AppLanguage): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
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

const state = computed(() => snapshot.value.state)
const phase = computed(() => state.value.phase)
const nextVersion = computed(
  () => state.value.availableVersion ?? state.value.currentVersion,
)
const formattedDate = computed(() =>
  formatReleaseDate(state.value.releaseDate, snapshot.value.language),
)
const isMac = computed(() => state.value.platform === 'darwin')
const hasDirectAssets = computed(() => state.value.availableAssets.length > 0)

const progressPercent = computed(() => getUpdateProgressPercent(state.value))
const transferredLabel = computed(() =>
  formatByteSize(state.value.progress?.transferred ?? 0),
)
const totalLabel = computed(() => formatByteSize(state.value.progress?.total ?? 0))
const speedLabel = computed(() =>
  formatByteSize(state.value.progress?.bytesPerSecond ?? 0),
)

const headline = computed(() => {
  switch (phase.value) {
    case 'downloading':
      return t('settings.update.badgeDownloading')
    case 'downloaded':
      return state.value.installMode === 'download-only'
        ? t('settings.update.badgeReadyOpen')
        : t('settings.update.badgeReady')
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

const downloadedTitleText = computed(() => {
  if (state.value.installMode === 'portable') {
    return t('settings.update.statusDownloadedPortable', { version: nextVersion.value })
  }
  if (state.value.installMode === 'download-only') {
    return t('settings.update.statusDownloadedPackage', { version: nextVersion.value })
  }
  return t('settings.update.statusDownloaded', { version: nextVersion.value })
})

const downloadedHintText = computed(() => {
  if (state.value.installMode === 'portable') {
    return t('settings.update.dialogReadyPortableHint')
  }
  if (state.value.installMode === 'download-only') {
    return t('settings.update.dialogReadyPackageHint')
  }
  return t('settings.update.dialogReadyHint')
})

const revealBtnLabel = computed(() =>
  isMac.value
    ? t('settings.update.revealInFinderBtn')
    : t('settings.update.revealInFolderBtn'),
)

const errorMessage = computed(
  () => localError.value || state.value.error || t('common.unknownError'),
)

const canDownloadNow = computed(() => canDownloadInApp(state.value))
const canCancelNow = computed(() => isDownloadCancellable(state.value))
const destructiveUpdateCacheRisk = computed(() => {
  const risk = snapshot.value.cacheDirRisk
  if (!risk) return null
  if (state.value.installMode === 'nsis' && risk.kind === 'inside-nsis-install-dir') {
    return risk
  }
  if (state.value.installMode === 'portable' && risk.kind === 'inside-portable-managed-dir') {
    return risk
  }
  return null
})

async function trigger(
  action: UpdateDialogAction,
  payload?: UpdateDialogActionPayload,
): Promise<boolean> {
  const isInterruptAction = action === 'close' || action === 'cancel-download'
  if (!isInterruptAction && actionPending.value) return false
  if (installing.value && !(action === 'close' && localError.value)) return false
  if (!window.updateDialog) return false
  if (!isInterruptAction) {
    actionPending.value = true
  }
  if (action === 'install') {
    installing.value = true
    localError.value = null
  }
  try {
    const res = await window.updateDialog.performAction(action, payload)
    if (!res.ok) {
      installing.value = false
      if (res.error) {
        localError.value = res.error
      }
      return false
    }
    return true
  } catch (err) {
    installing.value = false
    localError.value = err instanceof Error ? err.message : String(err)
    return false
  } finally {
    if (!isInterruptAction) {
      actionPending.value = false
    }
  }
}

async function copyAssetUrl(assetUrl: string): Promise<void> {
  const ok = await trigger('copy-asset-url', { assetUrl })
  if (!ok) return
  copiedAssetUrl.value = assetUrl
  if (copiedResetTimer) {
    clearTimeout(copiedResetTimer)
  }
  copiedResetTimer = setTimeout(() => {
    copiedAssetUrl.value = null
    copiedResetTimer = null
  }, 1600)
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    void trigger('close')
  }
}

let receivedPushSnapshot = false
let isUnmounted = false

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  const api = window.updateDialog
  if (!api) return
  unsubSnapshot = api.onSnapshot((next) => {
    receivedPushSnapshot = true
    applySnapshot(next)
  })
  const initial = await api.getSnapshot()
  if (!receivedPushSnapshot && !isUnmounted && initial) {
    applySnapshot(initial)
  }
})

onBeforeUnmount(() => {
  isUnmounted = true
  window.removeEventListener('keydown', handleKeydown)
  if (copiedResetTimer) {
    clearTimeout(copiedResetTimer)
    copiedResetTimer = null
  }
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
    <main class="flex-1 min-h-0 flex flex-col gap-2.5 px-4 pt-3.5 pb-3 overflow-hidden">
      <!-- Hero Summary -->
      <section class="flex items-start gap-3.5 shrink-0">
        <div
          class="w-[46px] h-[46px] rounded-2xl frosted-card flex items-center justify-center shrink-0 p-1.5 border"
          :class="heroRingClass"
        >
          <BrandLogo class="w-full h-full drop-shadow-[0_3px_10px_rgba(251,114,153,0.35)]" />
        </div>

        <div class="min-w-0 flex-1">
          <h1 class="m-0 text-[16px] font-bold tracking-tight text-label-primary leading-snug">
            {{ headline }}
          </h1>
          <p class="mt-0.5 mb-0 text-[12px] text-label-secondary leading-snug">
            {{ subtitle }}
          </p>

          <div
            v-if="state.availableVersion"
            class="mt-2 flex items-center gap-1.5 flex-wrap text-[11px] tnum"
          >
            <span
              class="px-2 py-0.5 rounded-full font-mono bg-surface-active border border-hairline text-label-tertiary"
            >
              v{{ state.currentVersion }}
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
              v{{ state.availableVersion }}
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

      <!-- Destructive Update Cache Inside Install / Managed Dir Warning -->
      <UiInsetPanel
        v-if="
          destructiveUpdateCacheRisk &&
          (phase === 'available' || phase === 'downloading' || phase === 'downloaded')
        "
        data-testid="update-cache-risk-banner"
        tone="rose"
        class="shrink-0 flex items-start gap-2 px-3 py-2 text-[12px]"
      >
        <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
        <div class="min-w-0 flex-1 leading-snug">
          <div class="font-semibold">
            {{
              t(
                destructiveUpdateCacheRisk.kind === 'inside-portable-managed-dir'
                  ? 'settings.update.cacheRiskPortableTitle'
                  : 'settings.update.cacheRiskTitle',
              )
            }}
          </div>
          <div class="text-[11px] opacity-90 mt-0.5 break-words">
            {{
              t(
                destructiveUpdateCacheRisk.kind === 'inside-portable-managed-dir'
                  ? 'settings.update.cacheRiskPortableBody'
                  : 'settings.update.cacheRiskBody',
                {
                  installDir: destructiveUpdateCacheRisk.installDir,
                  recommendedDir: destructiveUpdateCacheRisk.recommendedDir,
                },
              )
            }}
          </div>
        </div>
      </UiInsetPanel>

      <!-- Phase Status Banner -->
      <UiInsetPanel
        v-if="phase === 'downloading'"
        tone="sky"
        class="shrink-0 flex flex-col gap-2 px-3 py-2.5"
      >
        <div class="flex items-center justify-between gap-2 text-[12px] tnum">
          <span class="font-semibold">
            {{ resolveUpdateStatusMessage(state, t) }}
          </span>
          <span
            v-if="!isIndeterminateUpdateStage(state.stageNote)"
            class="font-mono text-[11px] opacity-90"
          >
            {{ speedLabel }}/s
          </span>
        </div>

        <div class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
          <div
            class="h-full bg-sky-500 rounded-full transition-[width] duration-200 ease-out"
            :class="isIndeterminateUpdateStage(state.stageNote) ? 'animate-pulse' : ''"
            :style="{ width: getUpdateProgressBarWidth(state) }"
          />
        </div>

        <div class="flex items-center justify-between gap-2 text-[11px] opacity-85 tnum">
          <span>{{ t('settings.update.dialogBackgroundHint') }}</span>
          <span
            v-if="(state.progress?.total ?? 0) > 0"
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
        <div class="min-w-0 flex-1 leading-snug">
          <div class="font-semibold">
            {{ downloadedTitleText }}
          </div>
          <div class="text-[11px] opacity-85 mt-0.5">
            {{ downloadedHintText }}
          </div>
          <div
            v-if="state.installMode === 'download-only' && state.downloadedFilePath"
            class="mt-1 text-[10.5px] font-mono opacity-80 truncate"
            :title="state.downloadedFilePath"
          >
            {{ t('settings.update.savedToLabel', { path: state.downloadedFilePath }) }}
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

      <!-- Package Info & Collapsible Direct Links -->
      <section
        v-if="phase === 'available' || phase === 'error'"
        class="shrink-0 inset-panel rounded-xl px-3 py-2 flex flex-col gap-1.5"
      >
        <div class="flex items-center justify-between gap-2 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0 flex-1">
            <Package class="w-3.5 h-3.5 text-sys-blue shrink-0" />
            <span
              v-if="state.selectedAsset && isPortablePatchManifestAsset(state.selectedAsset)"
              class="code-chip text-[10px] font-bold shrink-0"
            >
              {{ formatAssetKindBadge(state.selectedAsset.kind) }}
            </span>
            <span
              v-if="state.selectedAsset"
              :class="
                isPortablePatchManifestAsset(state.selectedAsset)
                  ? 'text-[11px] font-medium text-label-primary truncate'
                  : 'font-mono text-[11px] font-medium text-label-primary truncate'
              "
              :title="getSelectedAssetDisplayLabel(state.selectedAsset, t)"
            >
              {{ getSelectedAssetDisplayLabel(state.selectedAsset, t) }}
            </span>
            <span v-else class="text-[11px] text-label-secondary truncate">
              {{ t(resolveAvailableHintKey(state)) }}
            </span>
            <span
              v-if="shouldShowSelectedAssetSize(state.selectedAsset)"
              class="text-[10.5px] text-label-tertiary font-mono tnum shrink-0"
            >
              {{ formatByteSize(state.selectedAsset!.size) }}
            </span>
          </div>

          <button
            v-if="hasDirectAssets"
            type="button"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-hairline bg-surface-active text-label-secondary hover:text-label-primary transition-colors cursor-pointer select-none shrink-0"
            @click="linksOpen = !linksOpen"
          >
            <span>{{ t('settings.update.downloadOptionsToggle') }}</span>
            <ChevronDown
              class="w-3 h-3 transition-transform duration-200"
              :class="linksOpen ? 'rotate-180' : ''"
            />
          </button>
        </div>

        <p
          v-if="state.selectedAsset"
          class="m-0 text-[11px] text-label-tertiary leading-snug"
        >
          {{ t(resolveAvailableHintKey(state)) }}
        </p>

        <div
          v-if="linksOpen && hasDirectAssets"
          class="pt-2 mt-0.5 hairline-t flex flex-col gap-1 max-h-36 overflow-y-auto pr-0.5"
        >
          <div class="text-[10.5px] font-semibold text-label-tertiary">
            {{ t('settings.update.allAssetsTitle') }}
          </div>
          <div
            v-for="asset in state.availableAssets"
            :key="asset.name"
            class="rounded-lg px-2 py-1 bg-surface-active border border-hairline flex items-center justify-between gap-2"
          >
            <div class="flex items-center gap-1.5 min-w-0 flex-1">
              <span class="code-chip text-[10px] font-bold shrink-0">
                {{ formatAssetKindBadge(asset.kind) }}
              </span>
              <span
                class="font-mono text-[11px] text-label-primary truncate"
                :title="asset.name"
              >
                {{ asset.name }}
              </span>
              <span
                v-if="asset.size > 0"
                class="text-[10px] text-label-tertiary font-mono tnum shrink-0"
              >
                {{ formatByteSize(asset.size) }}
              </span>
            </div>

            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
                :title="
                  copiedAssetUrl === asset.url
                    ? t('settings.update.copiedLinkBtn')
                    : t('settings.update.copyLinkBtn')
                "
                @click="copyAssetUrl(asset.url)"
              >
                <Check
                  v-if="copiedAssetUrl === asset.url"
                  class="w-3 h-3 text-sys-green"
                />
                <Copy v-else class="w-3 h-3" />
              </button>
              <button
                type="button"
                class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
                :title="t('settings.update.browserDownloadBtn')"
                @click="trigger('open-asset-url', { assetUrl: asset.url })"
              >
                <ExternalLink class="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <UiInsetPanel
        v-if="localError && phase !== 'error'"
        tone="rose"
        class="shrink-0 flex items-start gap-2 px-3 py-2 text-[12px]"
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
            :notes="state.releaseNotes"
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
            v-if="canDownloadNow"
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
        <div class="flex items-center gap-2">
          <UiButton
            v-if="canCancelNow && state.stageNote !== 'extracting'"
            size="sm"
            variant="ghost"
            @click="trigger('cancel-download')"
          >
            {{ t('settings.update.cancelDownloadBtn') }}
          </UiButton>
          <UiButton size="sm" variant="desktop" @click="trigger('close')">
            {{ t('settings.update.dialogBackgroundBtn') }}
          </UiButton>
        </div>
      </template>

      <template v-else-if="phase === 'downloaded'">
        <template v-if="state.installMode === 'download-only'">
          <UiButton size="sm" variant="ghost" @click="trigger('close')">
            {{ t('settings.update.dialogCloseDownloadedBtn') }}
          </UiButton>
          <div class="flex items-center gap-2">
            <UiButton
              size="sm"
              variant="desktop"
              :disabled="actionPending"
              @click="trigger('reveal-downloaded')"
            >
              <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
              {{ revealBtnLabel }}
            </UiButton>
            <UiButton
              size="sm"
              variant="success"
              :loading="actionPending"
              @click="trigger('open-downloaded')"
            >
              <template #icon><PackageOpen class="w-3.5 h-3.5" /></template>
              {{ t('settings.update.openPackageBtn') }}
            </UiButton>
          </div>
        </template>
        <template v-else>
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
                : state.installMode === 'portable'
                  ? t('settings.update.restartAndUpdateBtn')
                  : t('settings.update.installNowBtn')
            }}
          </UiButton>
        </template>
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
