import { describe, expect, it } from 'vitest'
import type { UpdateReleaseAssetInfo, UpdateStatusState } from '../../src/shared/types'
import {
  formatAssetKindBadge,
  getSelectedAssetDisplayLabel,
  getUpdateProgressBarWidth,
  isIndeterminateUpdateStage,
  isPortablePatchManifestAsset,
  resolveUpdateStatusMessage,
  shouldShowSelectedAssetSize,
} from '../../src/renderer/utils/updateUi'

function makeState(patch: Partial<UpdateStatusState>): UpdateStatusState {
  return {
    phase: 'idle',
    currentVersion: '1.10.0',
    availableVersion: '1.10.1',
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    installMode: 'portable',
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
    ...patch,
  }
}

describe('updateUi incremental patch helpers', () => {
  it('formats win-portable-manifest badge as PATCH', () => {
    expect(formatAssetKindBadge('win-portable-manifest')).toBe('PATCH')
    expect(formatAssetKindBadge('win-zip')).toBe('ZIP')
    expect(formatAssetKindBadge('nsis')).toBe('EXE')
    expect(formatAssetKindBadge('mac-dmg')).toBe('DMG')
  })

  it('resolves status message and progress helpers for verifying/extracting stages', () => {
    const t = (key: string, params?: Record<string, string | number>) =>
      `${key}:${params?.version ?? ''}`
    expect(
      resolveUpdateStatusMessage(
        makeState({ phase: 'downloading', stageNote: 'verifying' }),
        t,
      ),
    ).toBe('settings.update.statusVerifying:1.10.1')
    expect(
      resolveUpdateStatusMessage(
        makeState({ phase: 'downloading', stageNote: 'extracting' }),
        t,
      ),
    ).toBe('settings.update.statusExtracting:1.10.1')

    expect(isIndeterminateUpdateStage('verifying')).toBe(true)
    expect(isIndeterminateUpdateStage('extracting')).toBe(true)
    expect(isIndeterminateUpdateStage(null)).toBe(false)
    expect(getUpdateProgressBarWidth(makeState({ stageNote: 'verifying' }))).toBe('100%')
    expect(
      getUpdateProgressBarWidth(
        makeState({
          stageNote: null,
          progress: { percent: 42.4, transferred: 42, total: 100, bytesPerSecond: 10 },
        }),
      ),
    ).toBe('42%')

    const patchAsset: UpdateReleaseAssetInfo = {
      name: 'portable-manifest-electron45.8.3.json',
      url: 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.10.1/portable-manifest-electron45.8.3.json',
      size: 184533,
      sha256: 'a'.repeat(64),
      kind: 'win-portable-manifest',
    }
    const zipAsset: UpdateReleaseAssetInfo = {
      name: 'GBF-Accelerator-Browser-1.10.1-win.zip',
      url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.10.1/GBF-Accelerator-Browser-1.10.1-win.zip',
      size: 170000000,
      sha256: 'b'.repeat(64),
      kind: 'win-zip',
    }
    expect(isPortablePatchManifestAsset(patchAsset)).toBe(true)
    expect(isPortablePatchManifestAsset(zipAsset)).toBe(false)
    expect(shouldShowSelectedAssetSize(patchAsset)).toBe(false)
    expect(shouldShowSelectedAssetSize(zipAsset)).toBe(true)
    expect(getSelectedAssetDisplayLabel(patchAsset, t)).toBe('settings.update.portablePatchLabel:')
    expect(getSelectedAssetDisplayLabel(zipAsset, t)).toBe(zipAsset.name)
  })

  it('supports mac-portable-manifest PATCH badge, label, and darwin-specific hints/status', () => {
    const t = (key: string, params?: Record<string, string | number>) =>
      `${key}:${params?.version ?? ''}`
    expect(formatAssetKindBadge('mac-portable-manifest')).toBe('PATCH')

    const macManifest: UpdateReleaseAssetInfo = {
      name: 'portable-manifest-darwin-universal-electron45.8.3.json',
      url: 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.10.1/portable-manifest-darwin-universal-electron45.8.3.json',
      size: 184533,
      sha256: 'c'.repeat(64),
      kind: 'mac-portable-manifest',
    }
    expect(isPortablePatchManifestAsset(macManifest)).toBe(true)
    expect(shouldShowSelectedAssetSize(macManifest)).toBe(false)
    expect(getSelectedAssetDisplayLabel(macManifest, t)).toBe('settings.update.portablePatchLabel:')

    expect(
      resolveUpdateStatusMessage(
        makeState({
          phase: 'downloaded',
          platform: 'darwin',
          installMode: 'portable',
          selectedAsset: macManifest,
        }),
        t,
      ),
    ).toBe('settings.update.statusDownloadedMacPatch:1.10.1')
  })
})
