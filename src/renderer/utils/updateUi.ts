import type {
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
  if (state.installMode === 'portable') {
    return 'settings.update.portableHint'
  }
  if (state.installMode === 'download-only') {
    if (state.platform === 'darwin') {
      return 'settings.update.macDmgHint'
    }
    return 'settings.update.portableReadOnlyHint'
  }
  return state.isPackaged ? 'settings.update.promptDetailPortable' : 'settings.update.devModeHint'
}
