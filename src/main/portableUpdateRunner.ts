import crypto from 'node:crypto'
import path from 'node:path'
import type {
  PortableLayerKey,
  UpdateProgressInfo,
  UpdateReleaseAssetInfo,
} from '@shared/types'
import {
  assembleStagedResources,
  indexLocalAsarBySha256,
  isEngineBinaryFileName,
  planNeededPortableLayersAsync,
  rebuildAsarFromManifest,
} from './asarArchive'
import { resolveMacAppBundleDir } from './macPatchSwapper'
import {
  downloadAssetToFile,
  extractValidatedLayerZip,
  fetchTrustedWithManualRedirects,
  isAllowedPatchAssetUrl,
  isTrustedGithubDownloadUrl,
  parseAndValidatePortableManifest,
  stageWindowsPortableZip,
  type WindowsPortablePatchMode,
} from './portableUpdater'
import { getRawFs } from './rawFs'

export type StagedPortableUpdate =
  | {
      platform: 'win32'
      targetDir: string
      unpackedDir: string
      stagingDir: string
      exeName: string
      patchMode: WindowsPortablePatchMode
    }
  | {
      platform: 'darwin'
      targetDir: string
      stagedResourcesDir: string
      stagingDir: string
      exeName: string
      patchMode: 'resources-only'
      appVersion: string
      engineRelPath: string
      asarHeaderSha256: string
    }

export interface PortableDownloadStageCallbacks {
  isAborted: () => boolean
  onStage: (stageNote: 'verifying' | 'extracting' | null, progress: UpdateProgressInfo) => void
  onProgress: (progress: UpdateProgressInfo) => void
}

export interface RunPortableLayeredUpdateOptions extends PortableDownloadStageCallbacks {
  manifestAsset: UpdateReleaseAssetInfo
  availableVersion: string
  electronVersion: string
  targetPlatform?: 'win32' | 'darwin'
  patchRepoUrl: string
  patchTagPrefix: string
  extraAllowedOrigin: string | null
  execPath: string
  stagingDir: string
  maxManifestBytes: number
  fetchFn: typeof fetch
  signal: AbortSignal
  resolveAssetSha256: (
    asset: UpdateReleaseAssetInfo,
    signal?: AbortSignal,
  ) => Promise<string | null>
}

export interface RunPortableFullZipUpdateOptions extends PortableDownloadStageCallbacks {
  asset: UpdateReleaseAssetInfo
  extraAllowedOrigin: string | null
  execPath: string
  stagingDir: string
  destPath: string
  isPortableSelfUpdate: boolean
  fetchFn: typeof fetch
  signal: AbortSignal
  stagePortableZipFn: typeof stageWindowsPortableZip
  resolveAssetSha256: (
    asset: UpdateReleaseAssetInfo,
    signal?: AbortSignal,
  ) => Promise<string | null>
}

/** Reads an HTTP response body into memory while enforcing a hard byte cap and abort signal. */
export async function readBoundedResponseBytes(
  resp: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  if (signal?.aborted) {
    void resp.body?.cancel().catch(() => {})
    throw new DOMException('Download aborted', 'AbortError')
  }
  const declaredLen = Number.parseInt(resp.headers.get('content-length') ?? '', 10)
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    void resp.body?.cancel().catch(() => {})
    throw new Error(`Response body exceeds maximum allowed size (${maxBytes} bytes)`)
  }
  if (!resp.body) {
    const ab = await resp.arrayBuffer()
    if (signal?.aborted) {
      throw new DOMException('Download aborted', 'AbortError')
    }
    if (ab.byteLength > maxBytes) {
      throw new Error(`Response body exceeds maximum allowed size (${maxBytes} bytes)`)
    }
    return Buffer.from(ab)
  }
  const reader = resp.body.getReader()
  const onAbort = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Download aborted', 'AbortError')
      }
      const { done, value } = await reader.read()
      if (signal?.aborted) {
        throw new DOMException('Download aborted', 'AbortError')
      }
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        throw new Error(`Response body exceeds maximum allowed size (${maxBytes} bytes)`)
      }
      chunks.push(Buffer.from(value))
    }
  } catch (err) {
    void reader.cancel().catch(() => {})
    throw err
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try {
      reader.releaseLock()
    } catch {
      // Ignore if stream was already cancelled or errored
    }
  }
  return Buffer.concat(chunks, total)
}

function assertNotAborted(isAborted: () => boolean, signal: AbortSignal): void {
  if (isAborted() || signal.aborted) {
    throw new DOMException('Download aborted', 'AbortError')
  }
}

/**
 * Executes the layered portable update pipeline:
 * 1. Downloads & SHA-256-verifies the manifest (single Base64/JSON parse);
 * 2. Indexes the previous local `app.asar` once and plans missing layers asynchronously;
 * 3. Downloads only required layers with merged progress;
 * 4. Extracts layers, deterministically rebuilds `app.asar`, and assembles `extraResources`.
 */
export async function runPortableLayeredUpdate(
  options: RunPortableLayeredUpdateOptions,
): Promise<{ staged: StagedPortableUpdate; downloadedFilePath: string; totalBytes: number }> {
  const {
    manifestAsset,
    availableVersion,
    electronVersion,
    targetPlatform = 'win32',
    patchRepoUrl,
    patchTagPrefix,
    extraAllowedOrigin,
    execPath,
    stagingDir,
    maxManifestBytes,
    fetchFn,
    signal,
    resolveAssetSha256,
    isAborted,
    onStage,
    onProgress,
  } = options

  const targetArch = targetPlatform === 'darwin' ? 'universal' : 'x64'
  const patchTagName = `${patchTagPrefix}${availableVersion}`
  const rawFs = getRawFs()

  await rawFs.promises.rm(stagingDir, { recursive: true, force: true })
  await rawFs.promises.mkdir(stagingDir, { recursive: true })

  onStage('verifying', { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 })

  if (!isAllowedPatchAssetUrl(manifestAsset.url, patchRepoUrl, patchTagName, extraAllowedOrigin)) {
    throw new Error('Untrusted portable patch manifest URL')
  }

  const expectedManifestSha =
    manifestAsset.sha256 ?? (await resolveAssetSha256(manifestAsset, signal))
  assertNotAborted(isAborted, signal)
  if (!expectedManifestSha) {
    throw new Error('Update integrity metadata (SHA-256) is unavailable; refusing to install')
  }

  const manifestResp = await fetchTrustedWithManualRedirects({
    url: manifestAsset.url,
    fetchFn,
    accept: 'application/json',
    signal,
    validateFinalUrl: (finalUrl) => isTrustedGithubDownloadUrl(finalUrl, extraAllowedOrigin),
  })
  if (!manifestResp.ok) {
    void manifestResp.body?.cancel().catch(() => {})
    throw new Error(`Manifest download failed with HTTP ${manifestResp.status}`)
  }
  const manifestBytes = await readBoundedResponseBytes(manifestResp, maxManifestBytes, signal)
  const actualManifestSha = crypto
    .createHash('sha256')
    .update(manifestBytes)
    .digest('hex')
    .toLowerCase()
  if (actualManifestSha !== expectedManifestSha.toLowerCase()) {
    throw new Error('Portable manifest SHA-256 verification failed')
  }

  let rawManifest: unknown
  try {
    rawManifest = JSON.parse(manifestBytes.toString('utf8'))
  } catch {
    throw new Error('Portable manifest is not valid JSON')
  }

  const { manifest, decodedAsar } = parseAndValidatePortableManifest(rawManifest, {
    appVersion: availableVersion,
    electronVersion,
    platform: targetPlatform,
    arch: targetArch,
  })

  let targetDir: string
  let targetResourcesDir: string
  if (targetPlatform === 'darwin') {
    const bundleDir = resolveMacAppBundleDir(execPath)
    if (!bundleDir) {
      throw new Error('Unable to resolve macOS .app bundle directory')
    }
    targetDir = bundleDir
    targetResourcesDir = path.join(targetDir, 'Contents', 'Resources')
  } else {
    targetDir = path.dirname(execPath)
    targetResourcesDir = path.join(targetDir, 'resources')
  }
  const oldAsarPath = path.join(targetResourcesDir, 'app.asar')
  const oldIndex = indexLocalAsarBySha256(oldAsarPath)
  const plan = await planNeededPortableLayersAsync({
    manifest,
    targetResourcesDir,
    oldAsarPath,
    decodedAsar,
    oldIndex,
    signal,
  })
  assertNotAborted(isAborted, signal)

  onStage(null, {
    percent: 0,
    transferred: 0,
    total: plan.totalDownloadBytes,
    bytesPerSecond: 0,
  })

  const layerZipPaths: Partial<Record<PortableLayerKey, string>> = {}
  let completedBytes = 0
  for (const layerKey of plan.neededLayers) {
    assertNotAborted(isAborted, signal)
    const layerInfo = manifest.layers[layerKey]
    if (!layerInfo) {
      throw new Error(`Manifest is missing required layer: ${layerKey}`)
    }
    const layerUrl = new URL(layerInfo.file, manifestAsset.url).toString()
    if (!isAllowedPatchAssetUrl(layerUrl, patchRepoUrl, patchTagName, extraAllowedOrigin)) {
      throw new Error(`Untrusted portable patch layer URL: ${layerInfo.file}`)
    }
    const layerZipPath = path.join(stagingDir, 'layers', layerInfo.file)
    const downloaded = await downloadAssetToFile({
      url: layerUrl,
      destPath: layerZipPath,
      expectedSize: layerInfo.size,
      expectedSha256: layerInfo.sha256,
      fetchFn,
      signal,
      validateFinalUrl: (finalUrl) => isTrustedGithubDownloadUrl(finalUrl, extraAllowedOrigin),
      onProgress: (p) => {
        if (isAborted()) return
        const transferred = completedBytes + p.transferred
        const total = plan.totalDownloadBytes
        const percent = total > 0 ? Math.max(0, Math.min(100, (transferred / total) * 100)) : 0
        onProgress({
          percent,
          transferred,
          total,
          bytesPerSecond: p.bytesPerSecond,
        })
      },
    })
    layerZipPaths[layerKey] = downloaded.filePath
    completedBytes += downloaded.size
  }

  assertNotAborted(isAborted, signal)
  onStage('extracting', {
    percent: 100,
    transferred: completedBytes,
    total: completedBytes,
    bytesPerSecond: 0,
  })

  const layerDirs: Partial<Record<PortableLayerKey, string>> = {}
  for (const layerKey of plan.neededLayers) {
    const zipPath = layerZipPaths[layerKey]
    if (!zipPath) continue
    const extractDir = path.join(stagingDir, 'extracted', layerKey)
    await extractValidatedLayerZip({
      zipPath,
      destDir: extractDir,
      platform: targetPlatform,
      signal,
    })
    layerDirs[layerKey] = extractDir
  }

  const rebuiltDir = path.join(stagingDir, 'rebuilt')
  const rebuiltResourcesDir = path.join(rebuiltDir, 'resources')
  const outputAsarPath = path.join(rebuiltResourcesDir, 'app.asar')
  await rebuildAsarFromManifest({
    manifest,
    oldAsarPath,
    layerDirs,
    outputAsarPath,
    decodedAsar,
    oldIndex,
    signal,
  })
  await assembleStagedResources({
    manifest,
    targetResourcesDir,
    layerDirs,
    stagedResourcesDir: rebuiltResourcesDir,
    targetPlatform,
    signal,
  })

  assertNotAborted(isAborted, signal)
  const exeName =
    path.basename(execPath) ||
    (targetPlatform === 'darwin' ? 'GBF Accelerator Browser' : 'GBF Accelerator Browser.exe')
  if (targetPlatform === 'darwin') {
    const engineEntry = manifest.extraResources.find(
      (entry) =>
        entry.layer === 'engine' &&
        isEngineBinaryFileName(path.posix.basename(entry.path), 'darwin'),
    )
    if (!engineEntry) {
      throw new Error('Staged macOS resources are missing a valid Go Accelerator engine binary')
    }
    const asarHeaderSha256 = crypto
      .createHash('sha256')
      .update(decodedAsar.headerJsonBytes)
      .digest('hex')
      .toLowerCase()
    return {
      staged: {
        platform: 'darwin',
        targetDir,
        stagedResourcesDir: rebuiltResourcesDir,
        stagingDir,
        exeName,
        patchMode: 'resources-only',
        appVersion: manifest.appVersion,
        engineRelPath: engineEntry.path,
        asarHeaderSha256,
      },
      downloadedFilePath: outputAsarPath,
      totalBytes: completedBytes,
    }
  }
  return {
    staged: {
      platform: 'win32',
      targetDir,
      unpackedDir: rebuiltDir,
      stagingDir,
      exeName,
      patchMode: 'resources-only',
    },
    downloadedFilePath: outputAsarPath,
    totalBytes: completedBytes,
  }
}

/** Downloads and optionally stages a full portable `.zip` or `download-only` release archive. */
export async function runPortableFullZipUpdate(
  options: RunPortableFullZipUpdateOptions,
): Promise<{ staged: StagedPortableUpdate | null; downloadedFilePath: string; totalBytes: number }> {
  const {
    asset,
    extraAllowedOrigin,
    execPath,
    stagingDir,
    destPath,
    isPortableSelfUpdate,
    fetchFn,
    signal,
    stagePortableZipFn,
    resolveAssetSha256,
    isAborted,
    onStage,
    onProgress,
  } = options

  if (!isTrustedGithubDownloadUrl(asset.url, extraAllowedOrigin)) {
    throw new Error('Untrusted release asset download URL')
  }

  // A portable self-update replaces the installed binaries in place, so it must always be
  // digest-verified. A plain download-only archive may fall back to the release metadata.
  const expectedSha256 = isPortableSelfUpdate
    ? await resolveAssetSha256(asset, signal)
    : asset.sha256
  assertNotAborted(isAborted, signal)
  if (isPortableSelfUpdate && !expectedSha256) {
    throw new Error('Update integrity metadata (SHA-256) is unavailable; refusing to install')
  }

  const downloaded = await downloadAssetToFile({
    url: asset.url,
    destPath,
    expectedSize: asset.size,
    expectedSha256,
    fetchFn,
    signal,
    validateFinalUrl: (finalUrl) => isTrustedGithubDownloadUrl(finalUrl, extraAllowedOrigin),
    onProgress: (progress) => {
      if (isAborted()) return
      onProgress(progress)
    },
  })

  assertNotAborted(isAborted, signal)

  let staged: StagedPortableUpdate | null = null
  if (isPortableSelfUpdate) {
    onStage('extracting', {
      percent: 100,
      transferred: downloaded.size,
      total: downloaded.size,
      bytesPerSecond: 0,
    })

    const expectedExeName = path.basename(execPath) || 'GBF Accelerator Browser.exe'
    const stagedZip = await stagePortableZipFn({
      zipPath: downloaded.filePath,
      stagingDir,
      expectedExeName,
      signal,
    })
    assertNotAborted(isAborted, signal)
    staged = {
      platform: 'win32',
      targetDir: path.dirname(execPath),
      unpackedDir: stagedZip.unpackedRootDir,
      stagingDir,
      exeName: stagedZip.exeName,
      patchMode: 'full',
    }
  }

  return {
    staged,
    downloadedFilePath: downloaded.filePath,
    totalBytes: downloaded.size,
  }
}
