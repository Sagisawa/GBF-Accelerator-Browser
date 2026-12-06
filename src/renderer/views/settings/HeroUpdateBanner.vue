<script setup lang="ts">
import { computed } from 'vue'
import { Download, ExternalLink, PackageOpen, RotateCcw } from 'lucide-vue-next'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import {
  canDownloadInApp,
  getInstallPrimaryLabelKey,
  getUpdateProgressPercent,
  getUpdateTone,
  isActionableUpdatePhase,
  resolveUpdateStatusMessage,
} from '../../utils/updateUi'
import UiButton from '../../components/ui/UiButton.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'

const store = useShellStore()
const { t } = useI18n()

const isVisible = computed(() => isActionableUpdatePhase(store.updateState.phase))
const bannerTone = computed(() => getUpdateTone(store.updateState.phase))
const statusMessage = computed(() => resolveUpdateStatusMessage(store.updateState, t))
const updateProgressPercent = computed(() => getUpdateProgressPercent(store.updateState))
const canDownloadUpdateInApp = computed(() => canDownloadInApp(store.updateState))
const installPrimaryLabel = computed(() =>
  t(getInstallPrimaryLabelKey(store.updateState.installMode)),
)
</script>

<template>
  <UiInsetPanel
    v-if="isVisible"
    data-testid="hero-update-banner"
    :tone="bannerTone"
    class="shrink-0 flex flex-col gap-2 text-[12px] animate-fade-soft"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="font-medium leading-snug min-w-0 flex-1 break-words">
        {{ statusMessage }}
      </div>

      <div class="flex items-center gap-1.5 shrink-0">
        <UiButton size="xs" variant="ghost" @click="store.openUpdateDialog()">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          {{ t('settings.update.openDialogBtn') }}
        </UiButton>
        <template v-if="store.updateState.phase === 'available'">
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
        </template>
        <template v-else-if="store.updateState.phase === 'downloaded'">
          <UiButton
            v-if="store.updateState.installMode === 'download-only'"
            size="xs"
            variant="primary"
            @click="store.openDownloadedUpdate()"
          >
            <template #icon><PackageOpen class="w-3 h-3" /></template>
            {{ t('settings.update.openPackageBtn') }}
          </UiButton>
          <UiButton
            v-else
            size="xs"
            variant="primary"
            @click="store.installUpdate()"
          >
            <template #icon><RotateCcw class="w-3 h-3" /></template>
            {{ installPrimaryLabel }}
          </UiButton>
        </template>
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
  </UiInsetPanel>
</template>
