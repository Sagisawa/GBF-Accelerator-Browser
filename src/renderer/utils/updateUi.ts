import { compareSemver, normalizeVersionString } from '@shared/semver'
import type {
  UpdateReleaseAssetInfo,
  UpdateReleaseAssetKind,
  UpdateStatusState,
} from '@shared/types'

export function formatAssetKindBadge(kind: UpdateReleaseAssetKind): string {
  switch (kind) {
    case 'nsis':
      return 'EXE'
    case 'win-zip':
    case 'mac-zip':
      return 'ZIP'
    case 'mac-dmg':
      return 'DMG'
    case 'win-portable-manifest':
    case 'mac-portable-manifest':
      return 'PATCH'
  }
}

export function canDownloadInApp(state: UpdateStatusState): boolean {
  return state.canAutoInstall || Boolean(state.selectedAsset)
}

export function isDownloadCancellable(state: UpdateStatusState): boolean {
  return state.installMode !== 'nsis'
}

export function resolveAvailableHintKey(state: UpdateStatusState): string {
  if (state.installMode === 'nsis') {
    return 'settings.update.promptDetailInstaller'
  }
  if (!canDownloadInApp(state)) {
    return state.isPackaged ? 'settings.update.promptDetailPortable' : 'settings.update.devModeHint'
  }
  if (state.installMode === 'portable') {
    return state.platform === 'darwin'
      ? 'settings.update.macPatchHint'
      : 'settings.update.portableHint'
  }
  if (state.installMode === 'download-only') {
    if (state.platform === 'darwin') {
      return 'settings.update.macDmgHint'
    }
    return 'settings.update.portableReadOnlyHint'
  }
  return state.isPackaged ? 'settings.update.promptDetailPortable' : 'settings.update.devModeHint'
}

export type UpdateStatusTranslator = (
  key: string,
  params?: Record<string, string | number>,
) => string

export function isUpdateBusy(state: UpdateStatusState): boolean {
  return state.phase === 'checking' || state.phase === 'downloading'
}

export function isActionableUpdatePhase(phase: UpdateStatusState['phase']): boolean {
  return (
    phase === 'available' ||
    phase === 'downloading' ||
    phase === 'downloaded' ||
    phase === 'error'
  )
}

export function getUpdateProgressPercent(state: UpdateStatusState): number {
  return Math.max(0, Math.min(100, Math.round(state.progress?.percent ?? 0)))
}

export function isIndeterminateUpdateStage(
  stageNote: UpdateStatusState['stageNote'],
): boolean {
  return stageNote === 'verifying' || stageNote === 'extracting'
}

export function getUpdateProgressBarWidth(state: UpdateStatusState): string {
  return state.stageNote === 'verifying' ? '100%' : `${getUpdateProgressPercent(state)}%`
}

export function isPortablePatchManifestAsset(
  asset: UpdateReleaseAssetInfo | null | undefined,
): boolean {
  return (
    asset?.kind === 'win-portable-manifest' ||
    asset?.kind === 'mac-portable-manifest'
  )
}

export function shouldShowSelectedAssetSize(
  asset: UpdateReleaseAssetInfo | null | undefined,
): boolean {
  return Boolean(asset && !isPortablePatchManifestAsset(asset) && asset.size > 0)
}

export function getSelectedAssetDisplayLabel(
  asset: UpdateReleaseAssetInfo,
  t: UpdateStatusTranslator,
): string {
  return isPortablePatchManifestAsset(asset)
    ? t('settings.update.portablePatchLabel')
    : asset.name
}

export function getUpdateTone(
  phase: UpdateStatusState['phase'],
): 'neutral' | 'sky' | 'rose' | 'emerald' {
  if (phase === 'error') return 'rose'
  if (phase === 'downloaded') return 'emerald'
  if (phase === 'available' || phase === 'downloading') return 'sky'
  return 'neutral'
}

export function getInstallPrimaryLabelKey(installMode: UpdateStatusState['installMode']): string {
  return installMode === 'portable'
    ? 'settings.update.restartAndUpdateBtn'
    : 'settings.update.installNowBtn'
}

export function resolveUpdateStatusMessage(
  state: UpdateStatusState,
  t: UpdateStatusTranslator,
): string {
  const version = state.availableVersion ?? ''
  switch (state.phase) {
    case 'checking':
      return t('settings.update.statusChecking')
    case 'not-available':
      return t('settings.update.statusUpToDate')
    case 'available':
      return t('settings.update.statusAvailable', { version })
    case 'downloading':
      if (state.stageNote === 'verifying') {
        return t('settings.update.statusVerifying', { version })
      }
      if (state.stageNote === 'extracting') {
        return t('settings.update.statusExtracting', { version })
      }
      return t('settings.update.statusDownloading', {
        version,
        percent: getUpdateProgressPercent(state),
      })
    case 'downloaded':
      if (state.installMode === 'portable') {
        return state.platform === 'darwin'
          ? t('settings.update.statusDownloadedMacPatch', { version })
          : t('settings.update.statusDownloadedPortable', { version })
      }
      if (state.installMode === 'download-only') {
        return t('settings.update.statusDownloadedPackage', { version })
      }
      return t('settings.update.statusDownloaded', { version })
    case 'error':
      return t('settings.update.statusError', {
        error: state.error || t('common.unknownError'),
      })
    default:
      return ''
  }
}

/**
 * Returns the skipped version only when it is strictly newer than currentVersion.
 */
export function getVisibleIgnoredUpdateVersion(
  ignoredVersion: string | null | undefined,
  currentVersion: string | null | undefined,
): string | null {
  const ignored = normalizeVersionString(ignoredVersion)
  if (!ignored) return null
  const current = normalizeVersionString(currentVersion)
  if (current && compareSemver(current, ignored) >= 0) {
    return null
  }
  return ignored
}
