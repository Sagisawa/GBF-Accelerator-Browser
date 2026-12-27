<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, RefreshCw } from 'lucide-vue-next'
import type {
  CacheDirMigrationMode,
  CacheDirMigrationPreview,
  CacheDirMigrationProgress,
} from '@shared/types'
import {
  formatCacheMigrationPhaseLabel,
  formatCacheMigrationProgressDetail,
  getCacheMigrationPercent,
} from '../composables/useCacheDirRisk'
import { useI18n } from '../i18n'
import { formatByteSize } from '../stores/shellStore'
import UiButton from './ui/UiButton.vue'
import UiConfirmAction from './ui/UiConfirmAction.vue'
import UiInsetPanel from './ui/UiInsetPanel.vue'

const props = defineProps<{
  pending: CacheDirMigrationPreview | null
  progress: CacheDirMigrationProgress | null
  executing: boolean
  executingMode?: CacheDirMigrationMode | null
  confirmOverwrite: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'execute', targetDir: string, mode: CacheDirMigrationMode): void
  (e: 'request-overwrite'): void
  (e: 'cancel-overwrite'): void
  (e: 'dismiss'): void
  (e: 'cancel-running'): void
}>()

const { t } = useI18n()

const isActiveProgress = computed(() => Boolean(props.progress?.active))
const phaseLabel = computed(() => formatCacheMigrationPhaseLabel(props.progress, t))
const progressPercent = computed(() => getCacheMigrationPercent(props.progress))
const progressDetail = computed(() => formatCacheMigrationProgressDetail(props.progress, t))
const canCancelRunning = computed(
  () =>
    isActiveProgress.value &&
    (props.progress?.phase === 'copying' || props.progress?.phase === 'stopping-engine'),
)

const summaryText = computed(() => {
  if (!props.pending) return ''
  return t('accelerator.cacheMigrateSummary', {
    count: props.pending.totalFiles.toLocaleString(),
    size: formatByteSize(props.pending.totalBytes),
    entries: props.pending.entries.join(' / '),
  })
})
</script>

<template>
  <!-- Active migration progress -->
  <UiInsetPanel
    v-if="isActiveProgress"
    data-testid="cache-migration-progress"
    tone="sky"
    role="status"
    aria-live="polite"
    class="space-y-2 text-fs-12"
  >
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5 min-w-0 font-medium">
        <RefreshCw class="w-3.5 h-3.5 animate-spin shrink-0" />
        <span class="truncate">{{ phaseLabel }}</span>
      </span>
      <UiButton
        v-if="canCancelRunning"
        size="xs"
        variant="desktop"
        data-testid="cache-migration-cancel-running-btn"
        @click="emit('cancel-running')"
      >
        {{ t('accelerator.cancel') }}
      </UiButton>
    </div>

    <div
      class="w-full h-1.5 rounded-full bg-sky-500/20 overflow-hidden"
      role="progressbar"
      :aria-valuenow="progressPercent !== null ? progressPercent : undefined"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <div
        v-if="progressPercent !== null"
        class="h-full bg-sky-500 transition-all duration-300"
        :style="{ width: `${progressPercent}%` }"
      />
      <div v-else class="h-full w-1/2 bg-sky-500/80 rounded-full animate-pulse" />
    </div>

    <div
      v-if="progressDetail"
      class="font-mono tnum text-fs-11 leading-relaxed opacity-90"
    >
      {{ progressDetail }}
    </div>
  </UiInsetPanel>

  <!-- Overwrite double-confirmation when target already contains cache -->
  <UiConfirmAction
    v-else-if="pending && confirmOverwrite"
    data-testid="cache-migration-overwrite-confirm"
    :open="confirmOverwrite"
    tone="rose"
    :description="t('accelerator.cacheMigrateOverwriteConfirm')"
    :confirm-label="t('accelerator.confirmOverwrite')"
    confirm-variant="danger"
    :loading="executing && (!executingMode || executingMode === 'overwrite')"
    :disabled="disabled || executing"
    @cancel="emit('cancel-overwrite')"
    @confirm="emit('execute', pending.targetDir, 'overwrite')"
  >
    <div class="font-mono text-fs-11 break-all opacity-90">
      {{ pending.targetDir }}
    </div>
  </UiConfirmAction>

  <!-- Migration confirmation / conflict choice card -->
  <UiInsetPanel
    v-else-if="pending"
    data-testid="cache-migration-confirm"
    :tone="pending.targetHasExistingCache ? 'amber' : 'sky'"
    class="space-y-2 text-fs-12"
  >
    <div class="flex items-start gap-2 leading-relaxed">
      <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
      <div class="min-w-0 flex-1 space-y-1">
        <div class="font-semibold">
          {{ t('accelerator.cacheMigrateConfirmTitle') }}
        </div>
        <div class="break-words">{{ summaryText }}</div>
        <div class="font-mono text-fs-11 break-all opacity-90">
          {{ pending.targetDir }}
        </div>
        <div class="text-fs-11 opacity-90 break-words">
          {{
            pending.targetHasExistingCache
              ? t('accelerator.cacheMigrateTargetConflictHint')
              : pending.sameVolume
                ? t('accelerator.cacheMigrateSameVolumeHint')
                : t('accelerator.cacheMigrateCrossVolumeHint')
          }}
        </div>
      </div>
    </div>

    <div class="flex items-center justify-end gap-1.5 flex-wrap">
      <UiButton
        size="xs"
        variant="ghost"
        data-testid="cache-migration-dismiss-btn"
        :disabled="executing"
        @click="emit('dismiss')"
      >
        {{ t('common.cancel') }}
      </UiButton>

      <template v-if="pending.targetHasExistingCache">
        <UiButton
          size="xs"
          variant="desktop"
          data-testid="cache-migration-overwrite-btn"
          :disabled="executing || disabled"
          @click="emit('request-overwrite')"
        >
          {{ t('accelerator.cacheMigrateOverwriteAndMoveBtn') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="success"
          data-testid="cache-migration-switch-only-btn"
          :loading="executing && (!executingMode || executingMode === 'switch_only')"
          :disabled="executing || disabled"
          @click="emit('execute', pending.targetDir, 'switch_only')"
        >
          {{ t('accelerator.cacheMigrateUseTargetBtn') }}
        </UiButton>
      </template>

      <template v-else>
        <UiButton
          size="xs"
          variant="desktop"
          data-testid="cache-migration-switch-only-btn"
          :loading="executing && executingMode === 'switch_only'"
          :disabled="executing || disabled"
          @click="emit('execute', pending.targetDir, 'switch_only')"
        >
          {{ t('accelerator.cacheMigrateSwitchOnlyBtn') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="primary"
          data-testid="cache-migration-move-btn"
          :loading="executing && (!executingMode || executingMode === 'migrate')"
          :disabled="executing || disabled"
          @click="emit('execute', pending.targetDir, 'migrate')"
        >
          {{ t('accelerator.cacheMigrateMoveAndSwitchBtn') }}
        </UiButton>
      </template>
    </div>
  </UiInsetPanel>
</template>
