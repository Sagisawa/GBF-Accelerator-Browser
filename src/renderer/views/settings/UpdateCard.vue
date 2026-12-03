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
  getVisibleIgnoredUpdateVersion,
  isDownloadCancellable,
  resolveAvailableHintKey,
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

const updateBusy = computed(
  () => store.updateState.phase === 'checking' || store.updateState.phase === 'downloading',
)
const updateProgressPercent = computed(() =>
  Math.max(0, Math.min(100, Math.round(store.updateState.progress?.percent ?? 0))),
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
            v-if="
              store.updateState.phase === 'available' ||
              store.updateState.phase === 'downloading' ||
              store.updateState.phase === 'downloaded' ||
              store.updateState.phase === 'error'
            "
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

    <div class="flex flex-col gap-2.5 text-[12px]">
      <UiSettingRow
        :label="t('settings.update.autoCheckLabel')"
        :model-value="store.appSettings.autoCheckUpdates"
        @update:model-value="store.setAutoCheckUpdates($event)"
      />
      <p class="text-[11px] text-label-tertiary leading-snug">
        {{ t('settings.update.autoCheckHint') }}
      </p>

      <div
        v-if="visibleIgnoredUpdateVersion"
        class="text-[11px] text-label-tertiary truncate"
      >
        {{
          t('settings.update.skippedNote', {
            version: visibleIgnoredUpdateVersion,
          })
        }}
      </div>

      <UiInsetPanel
        v-if="store.updateState.phase !== 'idle'"
        :tone="
          store.updateState.phase === 'error'
            ? 'rose'
            : store.updateState.phase === 'downloaded'
              ? 'emerald'
              : store.updateState.phase === 'available' ||
                  store.updateState.phase === 'downloading'
                ? 'sky'
                : 'neutral'
        "
        class="flex flex-col gap-2 text-[12px]"
      >
        <div class="font-medium leading-snug">
          <template v-if="store.updateState.phase === 'checking'">
            {{ t('settings.update.statusChecking') }}
          </template>
          <template v-else-if="store.updateState.phase === 'not-available'">
            {{ t('settings.update.statusUpToDate') }}
          </template>
          <template v-else-if="store.updateState.phase === 'available'">
            {{
              t('settings.update.statusAvailable', {
                version: store.updateState.availableVersion ?? '',
              })
            }}
          </template>
          <template v-else-if="store.updateState.phase === 'downloading'">
            {{
              store.updateState.stageNote === 'extracting'
                ? t('settings.update.statusExtracting', {
                    version: store.updateState.availableVersion ?? '',
                  })
                : t('settings.update.statusDownloading', {
                    version: store.updateState.availableVersion ?? '',
                    percent: updateProgressPercent,
                  })
            }}
          </template>
          <template v-else-if="store.updateState.phase === 'downloaded'">
            {{
              store.updateState.installMode === 'portable'
                ? t('settings.update.statusDownloadedPortable', {
                    version: store.updateState.availableVersion ?? '',
                  })
                : store.updateState.installMode === 'download-only'
                  ? t('settings.update.statusDownloadedPackage', {
                      version: store.updateState.availableVersion ?? '',
                    })
                  : t('settings.update.statusDownloaded', {
                      version: store.updateState.availableVersion ?? '',
                    })
            }}
          </template>
          <template v-else-if="store.updateState.phase === 'error'">
            {{
              t('settings.update.statusError', {
                error: store.updateState.error || t('common.unknownError'),
              })
            }}
          </template>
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
              class="font-mono text-[11px] truncate"
              :title="store.updateState.selectedAsset.name"
            >
              {{ store.updateState.selectedAsset.name }}
            </span>
            <span
              v-if="store.updateState.selectedAsset.size > 0"
              class="text-[10.5px] opacity-75 font-mono tnum shrink-0"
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
            :class="store.updateState.stageNote === 'extracting' ? 'animate-pulse' : ''"
            :style="{ width: `${updateProgressPercent}%` }"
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
          class="text-[11px] opacity-85 leading-snug"
        >
          {{ t(resolveAvailableHintKey(store.updateState)) }}
        </p>

        <p
          v-if="
            store.updateState.phase === 'downloaded' &&
            store.updateState.installMode === 'download-only' &&
            store.updateState.downloadedFilePath
          "
          class="text-[10.5px] font-mono opacity-80 truncate"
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
              {{
                store.updateState.installMode === 'portable'
                  ? t('settings.update.restartAndUpdateBtn')
                  : t('settings.update.installNowBtn')
              }}
            </UiButton>
          </template>
        </div>
      </UiInsetPanel>
    </div>
  </UiCard>
</template>
