<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Package,
  PackageOpen,
  RefreshCw,
  RotateCcw,
} from 'lucide-vue-next'
import { formatByteSize } from '@shared/releaseNotes'
import {
  canDownloadInApp,
  formatAssetKindBadge,
  getInstallPrimaryLabelKey,
  getSelectedAssetDisplayLabel,
  getUpdateProgressBarWidth,
  getUpdateProgressPercent,
  getUpdateTone,
  getVisibleIgnoredUpdateVersion,
  isActionableUpdatePhase,
  isDownloadCancellable,
  isIndeterminateUpdateStage,
  isPortablePatchManifestAsset,
  isUpdateBusy,
  resolveAvailableHintKey,
  resolveUpdateStatusMessage,
  shouldShowSelectedAssetSize,
} from '../../utils/updateUi'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import ReleaseNotesView from '../../components/ReleaseNotesView.vue'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'

const store = useShellStore()
const { t } = useI18n()

const updateBusy = computed(() => isUpdateBusy(store.updateState))
const updateProgressPercent = computed(() => getUpdateProgressPercent(store.updateState))
const updateTone = computed(() => getUpdateTone(store.updateState.phase))
const showOpenDialogBtn = computed(() => isActionableUpdatePhase(store.updateState.phase))
const updateStatusMessage = computed(() => resolveUpdateStatusMessage(store.updateState, t))
const installPrimaryLabel = computed(() =>
  t(getInstallPrimaryLabelKey(store.updateState.installMode)),
)
const isMac = computed(() => store.appMeta.platform === 'darwin')
const copiedUpdateUrl = ref(false)
let copiedUpdateUrlTimer: ReturnType<typeof setTimeout> | null = null

const canDownloadUpdateInApp = computed(() => canDownloadInApp(store.updateState))
const canCancelUpdateDownload = computed(() => isDownloadCancellable(store.updateState))
const visibleIgnoredUpdateVersion = computed(() =>
  getVisibleIgnoredUpdateVersion(
    store.appSettings.ignoredUpdateVersion,
    store.updateState.currentVersion || store.appMeta.version,
  ),
)

async function copySelectedUpdateUrl(): Promise<void> {
  const res = await store.copyUpdateDownloadUrl()
  if (!res.ok) return
  copiedUpdateUrl.value = true
  if (copiedUpdateUrlTimer) {
    clearTimeout(copiedUpdateUrlTimer)
  }
  copiedUpdateUrlTimer = setTimeout(() => {
    copiedUpdateUrl.value = false
    copiedUpdateUrlTimer = null
  }, 1600)
}

onBeforeUnmount(() => {
  if (copiedUpdateUrlTimer) {
    clearTimeout(copiedUpdateUrlTimer)
    copiedUpdateUrlTimer = null
  }
})
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('settings.update.title')">
      <template #icon><RefreshCw class="w-4 h-4 text-sys-blue" /></template>
      <template #badge>
        <UiBadge v-if="store.updateState.phase === 'available'" variant="blue">
          {{ t('settings.update.badgeAvailable') }}
        </UiBadge>
        <UiBadge v-else-if="store.updateState.phase === 'downloading'" variant="blue" mono>
          {{ t('settings.update.badgeDownloading') }} {{ updateProgressPercent }}%
        </UiBadge>
        <UiBadge v-else-if="store.updateState.phase === 'downloaded'" variant="green">
          {{
            store.updateState.installMode === 'download-only'
              ? t('settings.update.badgeReadyOpen')
              : t('settings.update.badgeReady')
          }}
        </UiBadge>
        <UiBadge v-else-if="store.updateState.phase === 'not-available'" variant="neutral">
          {{ t('settings.update.badgeUpToDate') }}
        </UiBadge>
      </template>
      <template #actions>
        <div class="flex items-center gap-1.5">
          <UiButton
            v-if="showOpenDialogBtn"
            size="xs"
            variant="ghost"
            @click="store.openUpdateDialog()"
          >
            <template #icon><ExternalLink class="w-3 h-3" /></template>
            {{ t('settings.update.openDialogBtn') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="updateBusy"
            @click="store.checkForUpdates()"
          >
            <template #icon>
              <RefreshCw
                class="w-3 h-3 text-sys-blue"
                :class="store.updateState.phase === 'checking' ? 'animate-spin' : ''"
              />
            </template>
            {{
              store.updateState.phase === 'checking'
                ? t('settings.update.checkingBtn')
                : t('settings.update.checkBtn')
            }}
          </UiButton>
        </div>
      </template>
    </UiCardHeader>

    <div class="flex flex-col gap-2.5 text-fs-12">
      <UiSettingRow
        :label="t('settings.update.autoCheckLabel')"
        :description="t('settings.update.autoCheckHint')"
        :model-value="store.appSettings.autoCheckUpdates"
        @update:model-value="store.patchGeneralSettings({ autoCheckUpdates: $event })"
      />

      <div
        v-if="visibleIgnoredUpdateVersion"
        class="text-fs-11 text-label-tertiary truncate"
      >
        {{
          t('settings.update.skippedNote', {
            version: visibleIgnoredUpdateVersion,
          })
        }}
      </div>

      <UiInsetPanel
        v-if="store.updateState.phase !== 'idle'"
        :tone="updateTone"
        class="flex flex-col gap-2 text-fs-12"
      >
        <div class="font-medium leading-snug break-words">
          {{ updateStatusMessage }}
        </div>

        <div
          v-if="
            store.updateState.selectedAsset &&
            (store.updateState.phase === 'available' || store.updateState.phase === 'error')
          "
          class="flex items-center justify-between gap-2 rounded-lg px-2 py-1 bg-surface-active/80 border border-hairline"
        >
          <div class="flex items-center gap-1.5 min-w-0 flex-1">
            <Package class="w-3.5 h-3.5 text-sys-blue shrink-0" />
            <span
              v-if="isPortablePatchManifestAsset(store.updateState.selectedAsset)"
              class="code-chip text-fs-10 font-bold shrink-0"
            >
              {{ formatAssetKindBadge(store.updateState.selectedAsset.kind) }}
            </span>
            <span
              :class="
                isPortablePatchManifestAsset(store.updateState.selectedAsset)
                  ? 'text-fs-11 font-medium truncate'
                  : 'font-mono text-fs-11 truncate'
              "
              :title="getSelectedAssetDisplayLabel(store.updateState.selectedAsset, t)"
            >
              {{ getSelectedAssetDisplayLabel(store.updateState.selectedAsset, t) }}
            </span>
            <span
              v-if="shouldShowSelectedAssetSize(store.updateState.selectedAsset)"
              class="text-fs-105 opacity-75 font-mono tnum shrink-0"
            >
              {{ formatByteSize(store.updateState.selectedAsset.size) }}
            </span>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button
              type="button"
              class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
              :title="
                copiedUpdateUrl
                  ? t('settings.update.copiedLinkBtn')
                  : t('settings.update.copyLinkBtn')
              "
              @click="copySelectedUpdateUrl()"
            >
              <Check v-if="copiedUpdateUrl" class="w-3 h-3 text-sys-green" />
              <Copy v-else class="w-3 h-3" />
            </button>
            <button
              type="button"
              class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
              :title="t('settings.update.browserDownloadBtn')"
              @click="store.openUpdateAssetUrl()"
            >
              <ExternalLink class="w-3 h-3" />
            </button>
          </div>
        </div>

        <div
          v-if="store.updateState.phase === 'downloading'"
          class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden"
        >
          <div
            class="h-full bg-sky-500 transition-[width] duration-200"
            :class="isIndeterminateUpdateStage(store.updateState.stageNote) ? 'animate-pulse' : ''"
            :style="{ width: getUpdateProgressBarWidth(store.updateState) }"
          />
        </div>

        <div
          v-if="
            store.updateState.phase === 'downloading' &&
            canCancelUpdateDownload &&
            store.updateState.stageNote !== 'extracting'
          "
          class="flex justify-end"
        >
          <UiButton size="xs" variant="desktop" @click="store.cancelUpdateDownload()">
            {{ t('settings.update.cancelDownloadBtn') }}
          </UiButton>
        </div>

        <div
          v-if="
            (store.updateState.phase === 'available' ||
              store.updateState.phase === 'downloaded') &&
            store.updateState.releaseNotes
          "
          class="max-h-36 overflow-y-auto pr-1"
        >
          <ReleaseNotesView :notes="store.updateState.releaseNotes" />
        </div>

        <p
          v-if="store.updateState.phase === 'available'"
          class="text-fs-11 opacity-85 leading-snug"
        >
          {{ t(resolveAvailableHintKey(store.updateState)) }}
        </p>

        <p
          v-if="
            store.updateState.phase === 'downloaded' &&
            store.updateState.installMode === 'download-only' &&
            store.updateState.downloadedFilePath
          "
          class="text-fs-105 font-mono opacity-80 truncate"
          :title="store.updateState.downloadedFilePath"
        >
          {{ t('settings.update.savedToLabel', { path: store.updateState.downloadedFilePath }) }}
        </p>

        <div
          v-if="store.updateState.phase === 'available'"
          class="flex flex-wrap items-center justify-end gap-1.5 pt-0.5"
        >
          <UiButton
            size="xs"
            variant="desktop"
            @click="store.skipUpdateVersion(store.updateState.availableVersion)"
          >
            {{ t('settings.update.skipVersionBtn') }}
          </UiButton>
          <UiButton size="xs" variant="desktop" @click="store.dismissUpdate()">
            {{ t('settings.update.notNowBtn') }}
          </UiButton>
          <UiButton
            v-if="canDownloadUpdateInApp"
            size="xs"
            variant="primary"
            @click="store.downloadUpdate()"
          >
            <template #icon><Download class="w-3 h-3" /></template>
            {{ t('settings.update.downloadBtn') }}
          </UiButton>
          <UiButton
            v-else
            size="xs"
            variant="primary"
            @click="store.openUpdateDownloadPage()"
          >
            <template #icon><ExternalLink class="w-3 h-3" /></template>
            {{ t('settings.update.openDownloadPageBtn') }}
          </UiButton>
        </div>

        <div
          v-else-if="store.updateState.phase === 'downloaded'"
          class="flex flex-wrap items-center justify-end gap-1.5 pt-0.5"
        >
          <template v-if="store.updateState.installMode === 'download-only'">
            <UiButton size="xs" variant="desktop" @click="store.revealDownloadedUpdate()">
              <template #icon><FolderOpen class="w-3 h-3" /></template>
              {{ isMac ? t('settings.update.revealInFinderBtn') : t('settings.update.revealInFolderBtn') }}
            </UiButton>
            <UiButton size="xs" variant="primary" @click="store.openDownloadedUpdate()">
              <template #icon><PackageOpen class="w-3 h-3" /></template>
              {{ t('settings.update.openPackageBtn') }}
            </UiButton>
          </template>
          <template v-else>
            <UiButton size="xs" variant="desktop" @click="store.dismissUpdate()">
              {{ t('settings.update.notNowBtn') }}
            </UiButton>
            <UiButton size="xs" variant="primary" @click="store.installUpdate()">
              <template #icon><RotateCcw class="w-3 h-3" /></template>
              {{ installPrimaryLabel }}
            </UiButton>
          </template>
        </div>
      </UiInsetPanel>
    </div>
  </UiCard>
</template>
