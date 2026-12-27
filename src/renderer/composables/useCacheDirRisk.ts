import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { CacheDirAccessStatus, CacheDirRiskInfo } from '@shared/types'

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

export interface UseCacheDirRiskOptions {
  activeCacheDir: ComputedRef<string> | Ref<string>
  checkCacheDirAccess: (dirPath?: string) => Promise<CacheDirAccessStatus>
  applyCacheDirChange: (dirPath: string) => Promise<void>
  canApply: () => boolean
  t: TranslateFn
}

/**
 * Tracks cache directory safety risk for the active cache path with race-safe
 * async probing, localized banner formatting, and one-click safe-default recovery.
 */
export function useCacheDirRisk(options: UseCacheDirRiskOptions) {
  const cacheDirAccess = ref<CacheDirAccessStatus | null>(null)
  const applyingRecommendedDir = ref(false)
  let accessCheckSeq = 0
  let isUnmounted = false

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

  async function applyRecommendedDir(): Promise<void> {
    const recommended = cacheDirRisk.value?.recommendedDir
    if (!recommended || applyingRecommendedDir.value || !options.canApply()) {
      return
    }
    applyingRecommendedDir.value = true
    try {
      await options.applyCacheDirChange(recommended)
    } finally {
      applyingRecommendedDir.value = false
    }
  }

  watch(
    options.activeCacheDir,
    (dir) => {
      cacheDirAccess.value = null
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
    applyingRecommendedDir,
    applyRecommendedDir,
    refreshCacheDirAccess,
  }
}
