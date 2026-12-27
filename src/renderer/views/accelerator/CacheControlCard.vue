<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  AlertTriangle,
  Eraser,
  FolderInput,
  FolderOpen,
  FolderUp,
  HardDrive,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-vue-next'
import { isDarwinStandardAppCacheDir } from '@shared/platform'
import { useCacheDirRisk } from '../../composables/useCacheDirRisk'
import {
  formatByteSize,
  useShellStore,
  type MigrateStandardMode,
} from '../../stores/shellStore'
import { useI18n } from '../../i18n'
import CacheMigrationPanel from '../../components/CacheMigrationPanel.vue'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiConfirmAction from '../../components/ui/UiConfirmAction.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'

const store = useShellStore()
const { t } = useI18n()

const SLIM_KEEP_VERSIONS = 8
const DARWIN_MIGRATE_DISMISS_KEY = 'gbf_dismiss_darwin_cache_migrate'
type CacheActionKind = 'ram' | 'audit' | 'slim' | 'clearAll'
const busyCacheAction = ref<CacheActionKind | null>(null)
const cancellingTask = ref(false)
const confirmSlimOld = ref(false)
const confirmClearAll = ref(false)
const migratingStandard = ref(false)
const migrateConflictTargetDir = ref<string | null>(null)
const confirmMigrateOverwrite = ref(false)
const dismissedDarwinMigrate = ref(readDarwinMigrateDismissed())
let taskPollTimer: number | null = null

function readDarwinMigrateDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(DARWIN_MIGRATE_DISMISS_KEY) === 'true'
  } catch {
    return false
  }
}

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const isWindows = computed(
  () => store.appMeta.platform === 'win32' || store.runtimeStatus?.platform === 'win32',
)
const activeCacheDir = computed(
  () =>
    store.runtimeStatus?.cache?.cache_dir ||
    store.goConfig?.cache_dir ||
    store.engineInfo.detectedCacheDir ||
    '',
)
const {
  cacheDirRisk,
  cacheDirRiskTone,
  cacheDirRiskMessage,
  preparingAction,
  preparingMigration,
  executingMode,
  executingMigration,
  confirmOverwriteMigration,
  migrateToRecommendedDir,
  migrateToPickedDir,
  runMigration,
  dismissPendingMigration,
} = useCacheDirRisk({
  activeCacheDir,
  checkCacheDirAccess: (dir) => store.checkCacheDirAccess(dir),
  startMigrationTo: (dir) => store.startCacheDirSwitchOrMigrate(dir),
  pickAndStartMigration: () => store.pickAndPrepareCacheMigration(),
  executeMigration: (dir, mode) => store.executeCacheMigration(dir, mode),
  clearPendingMigration: () => store.clearPendingCacheMigration(),
  canApply: () => isConnected.value && !migratingStandard.value && !isMaintenanceBusy.value,
  t,
})
const migrationPanelAnchor = ref<HTMLElement | null>(null)
const isCustomMigrating = computed(
  () => executingMigration.value || Boolean(store.cacheMigrationProgress?.active),
)
const isAnyMigrationBusy = computed(
  () => migratingStandard.value || preparingMigration.value || isCustomMigrating.value,
)

function handleSelectCacheDir(): void {
  if (cacheDirRisk.value) {
    void migrateToPickedDir()
    return
  }
  void store.pickAndApplyCacheDir()
}

watch(
  () => store.pendingCacheMigration,
  (next, prev) => {
    if (next && !prev) {
      void nextTick(() => {
        migrationPanelAnchor.value?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
      })
    }
  },
)
const isDarwinNonStandardCache = computed(
  () =>
    isConnected.value &&
    (store.appMeta.platform === 'darwin' || store.runtimeStatus?.platform === 'darwin') &&
    store.runtimeStatus?.cache?.is_standard_dir === false &&
    !isDarwinStandardAppCacheDir(activeCacheDir.value, {
      engineBaseDir: store.engineInfo.baseDir,
    }),
)
const showDarwinMigrateBanner = computed(
  () =>
    isDarwinNonStandardCache.value &&
    !dismissedDarwinMigrate.value &&
    migrateConflictTargetDir.value === null,
)
const showCompactDarwinMigrateAction = computed(
  () =>
    isDarwinNonStandardCache.value &&
    dismissedDarwinMigrate.value &&
    migrateConflictTargetDir.value === null,
)

const isAuditingCache = computed(() =>
  Boolean(
    store.cacheTaskStatus?.is_auditing ??
      store.runtimeStatus?.is_auditing ??
      store.runtimeStatus?.is_auditing_cache,
  ),
)
const isSlimmingCache = computed(() =>
  Boolean(
    store.cacheTaskStatus?.is_slimming ??
      store.runtimeStatus?.is_slimming ??
      store.runtimeStatus?.is_slimming_cache,
  ),
)
const isOtherCacheTaskBusy = computed(() =>
  Boolean(
    store.cacheTaskStatus?.is_scanning ||
      store.cacheTaskStatus?.is_clearing_category ||
      store.cacheTaskStatus?.is_boosting ||
      store.runtimeStatus?.is_boosting_cache,
  ),
)
const isMaintenanceBusy = computed(
  () => isAuditingCache.value || isSlimmingCache.value || isOtherCacheTaskBusy.value,
)

const activeMaintenanceLabel = computed(() => {
  if (isAuditingCache.value) return t('accelerator.auditing')
  if (isSlimmingCache.value) return t('accelerator.slimming')
  return t('accelerator.maintaining')
})

const auditProgressDetail = computed(() => {
  if (!isAuditingCache.value) return null
  const prog = store.cacheTaskStatus?.audit_progress
  return t('accelerator.auditProgressDetail', {
    scanned: (prog?.scanned ?? 0).toLocaleString(),
    healthy: (prog?.healthy ?? 0).toLocaleString(),
    corrupted: (prog?.corrupted ?? 0).toLocaleString(),
  })
})

const slimProgressPercent = computed(() => {
  if (!isSlimmingCache.value) return null
  const prog = store.cacheTaskStatus?.slim_progress
  const total = prog?.total_dirs ?? 0
  const current = prog?.current_idx ?? 0
  if (total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((current / total) * 100)))
})

const slimProgressDetail = computed(() => {
  if (!isSlimmingCache.value) return null
  const prog = store.cacheTaskStatus?.slim_progress
  return t('accelerator.slimProgressDetail', {
    current: (prog?.current_idx ?? 0).toLocaleString(),
    total: (prog?.total_dirs ?? 0).toLocaleString(),
    files: (prog?.deleted_files ?? 0).toLocaleString(),
    size: formatByteSize(prog?.freed_bytes ?? 0),
  })
})

function stopTaskPolling(): void {
  if (taskPollTimer !== null) {
    clearInterval(taskPollTimer)
    taskPollTimer = null
  }
}

watch(
  isMaintenanceBusy,
  (busy) => {
    if (busy) {
      confirmSlimOld.value = false
      confirmClearAll.value = false
      if (taskPollTimer === null) {
        taskPollTimer = window.setInterval(() => {
          void store.refreshCacheTaskStatus()
        }, 800)
      }
    } else {
      stopTaskPolling()
    }
  },
  { immediate: true },
)

watch(
  isConnected,
  (connected) => {
    if (connected) {
      void store.refreshCacheTaskStatus()
    } else {
      stopTaskPolling()
    }
  },
  { immediate: true },
)

watch(isDarwinNonStandardCache, (nonStandard) => {
  if (!nonStandard) {
    migrateConflictTargetDir.value = null
    confirmMigrateOverwrite.value = false
  }
})

async function runCacheAction(kind: CacheActionKind, action: () => Promise<unknown>): Promise<void> {
  if (!isConnected.value || busyCacheAction.value !== null) return
  busyCacheAction.value = kind
  try {
    await action()
  } finally {
    busyCacheAction.value = null
  }
}

function openSlimOldConfirm(): void {
  confirmClearAll.value = false
  confirmSlimOld.value = true
}

function openClearAllConfirm(): void {
  confirmSlimOld.value = false
  confirmClearAll.value = true
}

async function confirmAndSlimOld(): Promise<void> {
  confirmSlimOld.value = false
  await runCacheAction('slim', () => store.slimEngineCache(SLIM_KEEP_VERSIONS))
}

async function confirmAndClearAll(): Promise<void> {
  confirmClearAll.value = false
  await runCacheAction('clearAll', () => store.clearEngineCache(false))
}

async function handleCancelCacheTask(): Promise<void> {
  if (!isConnected.value || cancellingTask.value) return
  cancellingTask.value = true
  try {
    await store.cancelEngineCacheTask()
  } finally {
    cancellingTask.value = false
  }
}

async function handleMigrateStandard(mode: MigrateStandardMode = 'migrate'): Promise<void> {
  if (!isConnected.value || migratingStandard.value) return
  migratingStandard.value = true
  try {
    const res = await store.migrateCacheToStandardDir(mode)
    if (res.conflict) {
      migrateConflictTargetDir.value = res.targetDir ?? ''
      confirmMigrateOverwrite.value = false
      return
    }
    if (res.ok) {
      migrateConflictTargetDir.value = null
      confirmMigrateOverwrite.value = false
    }
  } finally {
    migratingStandard.value = false
  }
}

function cancelMigrateConflict(): void {
  migrateConflictTargetDir.value = null
  confirmMigrateOverwrite.value = false
}

function dismissDarwinMigrateTip(): void {
  dismissedDarwinMigrate.value = true
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DARWIN_MIGRATE_DISMISS_KEY, 'true')
    }
  } catch {
    // Ignore storage errors
  }
}

onBeforeUnmount(() => {
  stopTaskPolling()
})
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('accelerator.cacheCardTitle')">
      <template #icon><HardDrive class="w-4 h-4 text-sys-blue" /></template>
      <template #badge>
        <UiBadge variant="neutral" mono>
          {{ store.engineInfo.cacheSource || 'runtime' }}
        </UiBadge>
      </template>
    </UiCardHeader>

    <UiInsetPanel borderless class="font-mono text-fs-12 text-label-primary break-all leading-relaxed px-3 py-2">
      {{ activeCacheDir || '-' }}
    </UiInsetPanel>

    <p v-if="isWindows" class="text-fs-11 text-label-tertiary leading-snug -mt-1">
      {{ t('accelerator.cacheDirRiskHint') }}
    </p>

    <UiInsetPanel
      v-if="cacheDirRisk"
      data-testid="cache-dir-risk-banner"
      :tone="cacheDirRiskTone"
      class="space-y-2 text-fs-12"
    >
      <div class="flex items-start gap-2 leading-relaxed">
        <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
        <span class="min-w-0 break-words">{{ cacheDirRiskMessage }}</span>
      </div>
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        <UiButton
          size="xs"
          variant="desktop"
          data-testid="cache-dir-risk-select-btn"
          :loading="preparingAction === 'pick'"
          :disabled="!isConnected || isAnyMigrationBusy || isMaintenanceBusy"
          @click="migrateToPickedDir"
        >
          <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
          {{ t('accelerator.migrateToOtherDir') }}
        </UiButton>
        <UiButton
          v-if="cacheDirRisk.recommendedDir"
          size="xs"
          variant="primary"
          data-testid="cache-dir-risk-default-btn"
          :loading="preparingAction === 'recommended'"
          :disabled="!isConnected || isAnyMigrationBusy || isMaintenanceBusy"
          @click="migrateToRecommendedDir"
        >
          {{ t('accelerator.useRecommendedDir') }}
        </UiButton>
      </div>
    </UiInsetPanel>

    <div
      v-if="store.pendingCacheMigration || store.cacheMigrationProgress?.active"
      ref="migrationPanelAnchor"
    >
      <CacheMigrationPanel
        :pending="store.pendingCacheMigration"
        :progress="store.cacheMigrationProgress"
        :executing="executingMigration"
        :executing-mode="executingMode"
        :confirm-overwrite="confirmOverwriteMigration"
        :disabled="!isConnected || migratingStandard || isMaintenanceBusy || busyCacheAction !== null"
        @execute="(dir, mode) => runMigration(dir, mode)"
        @request-overwrite="confirmOverwriteMigration = true"
        @cancel-overwrite="confirmOverwriteMigration = false"
        @dismiss="dismissPendingMigration"
        @cancel-running="store.cancelCacheMigration()"
      />
    </div>

    <div class="flex flex-wrap gap-2 [&>*]:flex-1 [&>*]:min-w-[96px]">
      <UiButton variant="desktop" :disabled="!isConnected || isAnyMigrationBusy" @click="handleSelectCacheDir">
        <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
        {{ t('accelerator.selectDir') }}
      </UiButton>
      <UiButton variant="desktop" :disabled="!isConnected || isAnyMigrationBusy" @click="store.detectAndApplyAcgPowerCache()">
        <template #icon><Search class="w-3.5 h-3.5" /></template>
        {{ t('accelerator.autoDetect') }}
      </UiButton>
      <UiButton variant="desktop" :disabled="!isConnected || isCustomMigrating" @click="store.openCacheFolder()">
        <template #icon><FolderUp class="w-3.5 h-3.5" /></template>
        {{ t('accelerator.openDir') }}
      </UiButton>
    </div>

    <UiInsetPanel
      v-if="showDarwinMigrateBanner"
      tone="amber"
      class="space-y-2 text-fs-12"
    >
      <div class="flex items-start gap-2 leading-relaxed">
        <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
        <span>{{ t('accelerator.nonStandardMacDirWarn') }}</span>
      </div>
      <div class="flex items-center justify-end gap-2">
        <UiButton
          size="xs"
          variant="ghost"
          :disabled="migratingStandard"
          @click="dismissDarwinMigrateTip"
        >
          {{ t('accelerator.dismissTip') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="primary"
          :loading="migratingStandard"
          :disabled="isMaintenanceBusy || busyCacheAction !== null"
          @click="handleMigrateStandard('migrate')"
        >
          {{ migratingStandard ? t('accelerator.migratingStandard') : t('accelerator.migrateStandard') }}
        </UiButton>
      </div>
    </UiInsetPanel>

    <div
      v-if="showCompactDarwinMigrateAction"
      class="flex justify-end"
    >
      <UiButton
        size="xs"
        variant="desktop"
        :loading="migratingStandard"
        :disabled="isMaintenanceBusy || busyCacheAction !== null"
        @click="handleMigrateStandard('migrate')"
      >
        <template #icon><FolderInput class="w-3.5 h-3.5 text-sys-amber" /></template>
        {{ migratingStandard ? t('accelerator.migratingStandard') : t('accelerator.migrateStandard') }}
      </UiButton>
    </div>

    <UiConfirmAction
      v-if="migrateConflictTargetDir !== null && confirmMigrateOverwrite"
      :open="confirmMigrateOverwrite"
      tone="rose"
      :description="t('accelerator.migrateOverwriteConfirm')"
      :confirm-label="t('accelerator.confirmOverwrite')"
      confirm-variant="danger"
      :loading="migratingStandard"
      :disabled="isMaintenanceBusy || busyCacheAction !== null"
      @cancel="confirmMigrateOverwrite = false"
      @confirm="handleMigrateStandard('overwrite')"
    >
      <div
        v-if="migrateConflictTargetDir"
        class="font-mono text-fs-11 break-all opacity-90"
      >
        {{ migrateConflictTargetDir }}
      </div>
    </UiConfirmAction>

    <UiInsetPanel
      v-else-if="migrateConflictTargetDir !== null"
      tone="amber"
      class="space-y-2 text-fs-12"
    >
      <div class="leading-relaxed">
        {{ t('accelerator.migrateConflictPrompt') }}
      </div>
      <div
        v-if="migrateConflictTargetDir"
        class="font-mono text-fs-11 break-all opacity-90"
      >
        {{ migrateConflictTargetDir }}
      </div>
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        <UiButton
          size="xs"
          variant="ghost"
          :disabled="migratingStandard"
          @click="cancelMigrateConflict"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="desktop"
          :disabled="migratingStandard || isMaintenanceBusy || busyCacheAction !== null"
          @click="confirmMigrateOverwrite = true"
        >
          {{ t('accelerator.migrateOverwrite') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="success"
          :loading="migratingStandard"
          :disabled="isMaintenanceBusy || busyCacheAction !== null"
          @click="handleMigrateStandard('switch_only')"
        >
          {{ t('accelerator.migrateSwitchOnly') }}
        </UiButton>
      </div>
    </UiInsetPanel>

    <UiInsetPanel
      v-if="isMaintenanceBusy"
      tone="sky"
      role="status"
      aria-live="polite"
      class="space-y-2 text-fs-12"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="flex items-center gap-1.5 min-w-0 font-medium">
          <RefreshCw class="w-3.5 h-3.5 animate-spin shrink-0" />
          <span class="truncate">{{ activeMaintenanceLabel }}</span>
        </span>
        <UiButton
          size="xs"
          variant="desktop"
          :loading="cancellingTask"
          @click="handleCancelCacheTask"
        >
          {{ t('accelerator.cancel') }}
        </UiButton>
      </div>

      <div
        class="w-full h-1.5 rounded-full bg-sky-500/20 overflow-hidden"
        role="progressbar"
        :aria-valuenow="isSlimmingCache && slimProgressPercent !== null ? slimProgressPercent : undefined"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          v-if="isSlimmingCache && slimProgressPercent !== null"
          class="h-full bg-sky-500 transition-all duration-300"
          :style="{ width: `${slimProgressPercent}%` }"
        />
        <div v-else class="h-full w-1/2 bg-sky-500/80 rounded-full animate-pulse" />
      </div>

      <div
        v-if="auditProgressDetail || slimProgressDetail"
        class="font-mono tnum text-fs-11 leading-relaxed opacity-90"
      >
        {{ auditProgressDetail || slimProgressDetail }}
      </div>
    </UiInsetPanel>

    <div class="grid grid-cols-2 gap-2">
      <UiButton
        variant="desktop"
        :loading="busyCacheAction === 'ram'"
        :disabled="!isConnected || isMaintenanceBusy || isCustomMigrating || busyCacheAction !== null"
        @click="runCacheAction('ram', () => store.clearEngineCache(true))"
      >
        <template #icon><Eraser class="w-3.5 h-3.5" /></template>
        {{ t('accelerator.clearRam') }}
      </UiButton>
      <UiButton
        variant="desktop"
        :loading="busyCacheAction === 'audit' || isAuditingCache"
        :disabled="!isConnected || isMaintenanceBusy || isCustomMigrating || busyCacheAction !== null"
        @click="runCacheAction('audit', () => store.auditEngineCache())"
      >
        <template #icon><ShieldCheck class="w-3.5 h-3.5" /></template>
        {{ t('accelerator.auditRepair') }}
      </UiButton>
      <UiButton
        variant="desktop"
        :loading="busyCacheAction === 'slim' || isSlimmingCache"
        :disabled="!isConnected || isMaintenanceBusy || isCustomMigrating || busyCacheAction !== null"
        @click="openSlimOldConfirm"
      >
        <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
        {{ t('accelerator.slimOld') }}
      </UiButton>
      <UiButton
        variant="desktop"
        :loading="busyCacheAction === 'clearAll'"
        :disabled="!isConnected || isMaintenanceBusy || isCustomMigrating || busyCacheAction !== null"
        @click="openClearAllConfirm"
      >
        <template #icon><Trash2 class="w-3.5 h-3.5 text-sys-red" /></template>
        {{ t('accelerator.clearAll') }}
      </UiButton>
    </div>

    <UiConfirmAction
      :open="confirmSlimOld"
      tone="amber"
      :description="t('accelerator.slimOldConfirm', { keep: SLIM_KEEP_VERSIONS })"
      :confirm-label="t('accelerator.confirmSlim')"
      confirm-variant="primary"
      :loading="busyCacheAction === 'slim'"
      @cancel="confirmSlimOld = false"
      @confirm="confirmAndSlimOld"
    />

    <UiConfirmAction
      :open="confirmClearAll"
      tone="rose"
      :description="t('accelerator.clearAllConfirm')"
      :confirm-label="t('accelerator.confirmClear')"
      confirm-variant="danger"
      :loading="busyCacheAction === 'clearAll'"
      @cancel="confirmClearAll = false"
      @confirm="confirmAndClearAll"
    />

    <UiInsetPanel
      v-if="store.cacheFeedback"
      :tone="store.cacheFeedback.tone"
      role="status"
      aria-live="polite"
      class="flex items-start justify-between gap-2 text-fs-12 leading-relaxed"
    >
      <span class="min-w-0 break-words">{{ store.cacheFeedback.text }}</span>
      <button
        type="button"
        class="shrink-0 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
        :aria-label="t('common.close')"
        @click="store.clearCacheFeedback()"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </UiInsetPanel>
  </UiCard>
</template>
