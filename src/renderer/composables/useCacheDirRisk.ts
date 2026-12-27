import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue'
import type {
  CacheDirAccessStatus,
  CacheDirMigrationMode,
  CacheDirMigrationProgress,
  CacheDirRiskInfo,
} from '@shared/types'
import { formatByteSize } from '../stores/shell/types'

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string

export function getCacheDirRiskTone(risk: CacheDirRiskInfo | null): 'rose' | 'amber' {
  return risk?.kind === 'portable-install-root' ? 'amber' : 'rose'
}

export function formatCacheDirRiskMessage(
  risk: CacheDirRiskInfo | null,
  t: TranslateFn,
): string {
  if (!risk) return ''
  switch (risk.kind) {
    case 'inside-nsis-install-dir':
      return t('accelerator.cacheDirRiskInInstallDirWarn', {
        installDir: risk.installDir,
        recommendedDir: risk.recommendedDir,
      })
    case 'inside-portable-managed-dir':
      return t('accelerator.cacheDirRiskInPortableManagedWarn', {
        recommendedDir: risk.recommendedDir,
      })
    case 'portable-install-root':
      return t('accelerator.cacheDirRiskPortableRootWarn', {
        installDir: risk.installDir,
        recommendedDir: risk.recommendedDir,
      })
  }
}

export function formatCacheMigrationPhaseLabel(
  progress: CacheDirMigrationProgress | null,
  t: TranslateFn,
): string {
  if (!progress) return ''
  switch (progress.phase) {
    case 'stopping-engine':
      return t('accelerator.cacheMigratePhaseStopping')
    case 'moving':
      return t('accelerator.cacheMigratePhaseMoving')
    case 'copying':
      return t('accelerator.cacheMigratePhaseCopying')
    case 'restarting-engine':
      return t('accelerator.cacheMigratePhaseRestarting')
    case 'cleaning-source':
      return t('accelerator.cacheMigratePhaseCleaning')
    default:
      return t('accelerator.maintaining')
  }
}

export function formatCacheMigrationProgressDetail(
  progress: CacheDirMigrationProgress | null,
  t: TranslateFn,
): string | null {
  if (!progress || progress.phase !== 'copying' || progress.totalFiles <= 0) return null
  return t('accelerator.cacheMigrateProgressDetail', {
    copied: progress.copiedFiles.toLocaleString(),
    total: progress.totalFiles.toLocaleString(),
    copiedSize: formatByteSize(progress.copiedBytes),
    totalSize: formatByteSize(progress.totalBytes),
  })
}

export function getCacheMigrationPercent(progress: CacheDirMigrationProgress | null): number | null {
  if (!progress || progress.phase !== 'copying') return null
  if (progress.totalBytes > 0) {
    return Math.max(0, Math.min(100, Math.round((progress.copiedBytes / progress.totalBytes) * 100)))
  }
  if (progress.totalFiles > 0) {
    return Math.max(0, Math.min(100, Math.round((progress.copiedFiles / progress.totalFiles) * 100)))
  }
  return null
}

export interface UseCacheDirRiskOptions {
  activeCacheDir: ComputedRef<string> | Ref<string>
  checkCacheDirAccess: (dirPath?: string) => Promise<CacheDirAccessStatus>
  startMigrationTo: (dirPath: string) => Promise<void>
  pickAndStartMigration: () => Promise<void>
  executeMigration: (dirPath: string, mode: CacheDirMigrationMode) => Promise<unknown>
  clearPendingMigration: () => void
  canApply: () => boolean
  t: TranslateFn
}

/**
 * Tracks cache directory safety risk for the active cache path with race-safe
 * async probing, localized banner formatting, and one-click migration workflow helpers.
 */
export function useCacheDirRisk(options: UseCacheDirRiskOptions) {
  const cacheDirAccess = ref<CacheDirAccessStatus | null>(null)
  const preparingAction = ref<'recommended' | 'pick' | null>(null)
  const executingMode = ref<CacheDirMigrationMode | null>(null)
  const confirmOverwriteMigration = ref(false)
  let accessCheckSeq = 0
  let isUnmounted = false

  const preparingMigration = computed(() => preparingAction.value !== null)
  const executingMigration = computed(() => executingMode.value !== null)
  const cacheDirRisk = computed(() => cacheDirAccess.value?.risk ?? null)
  const cacheDirRiskTone = computed<'rose' | 'amber'>(() =>
    getCacheDirRiskTone(cacheDirRisk.value),
  )
  const cacheDirRiskMessage = computed(() =>
    formatCacheDirRiskMessage(cacheDirRisk.value, options.t),
  )

  async function refreshCacheDirAccess(dir: string): Promise<void> {
    const seq = ++accessCheckSeq
    const trimmed = dir.trim()
    if (!trimmed) {
      cacheDirAccess.value = null
      return
    }
    try {
      const res = await options.checkCacheDirAccess(trimmed)
      if (!isUnmounted && seq === accessCheckSeq) {
        cacheDirAccess.value = res
      }
    } catch {
      if (!isUnmounted && seq === accessCheckSeq) {
        cacheDirAccess.value = null
      }
    }
  }

  async function migrateToRecommendedDir(): Promise<void> {
    const recommended = cacheDirRisk.value?.recommendedDir
    if (!recommended || preparingMigration.value || executingMigration.value || !options.canApply()) {
      return
    }
    preparingAction.value = 'recommended'
    confirmOverwriteMigration.value = false
    try {
      await options.startMigrationTo(recommended)
    } finally {
      preparingAction.value = null
    }
  }

  async function migrateToPickedDir(): Promise<void> {
    if (preparingMigration.value || executingMigration.value || !options.canApply()) {
      return
    }
    preparingAction.value = 'pick'
    confirmOverwriteMigration.value = false
    try {
      await options.pickAndStartMigration()
    } finally {
      preparingAction.value = null
    }
  }

  async function runMigration(targetDir: string, mode: CacheDirMigrationMode): Promise<void> {
    if (!targetDir || executingMigration.value || !options.canApply()) return
    executingMode.value = mode
    confirmOverwriteMigration.value = false
    try {
      await options.executeMigration(targetDir, mode)
    } finally {
      executingMode.value = null
    }
  }

  function dismissPendingMigration(): void {
    confirmOverwriteMigration.value = false
    options.clearPendingMigration()
  }

  watch(
    options.activeCacheDir,
    (dir, prevDir) => {
      cacheDirAccess.value = null
      confirmOverwriteMigration.value = false
      if (
        prevDir !== undefined &&
        dir.trim() !== prevDir.trim() &&
        !executingMigration.value
      ) {
        options.clearPendingMigration()
      }
      if (dir.trim()) {
        void refreshCacheDirAccess(dir)
      }
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    isUnmounted = true
    accessCheckSeq += 1
  })

  return {
    cacheDirAccess,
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
    refreshCacheDirAccess,
  }
}
