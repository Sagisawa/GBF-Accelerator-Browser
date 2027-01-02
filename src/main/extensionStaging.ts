import fs from 'node:fs'
import path from 'node:path'
import {
  canReuseStagedExtension,
  cleanStagedDirectorySafely,
  copyDirectoryWithHtmlShim,
  copyResourceDirectory,
  createStagingPlan,
  isDirectoryReadable,
  removeStagedSubtreeSafely,
} from './extensionStaging/fsStaging'
import {
  STRIPPED_NATIVE_PERMISSIONS,
  patchCspForLocalBridge,
  validateMv3ExtensionDir,
  type RawMv3Manifest,
  type StageExtensionResult,
} from './extensionStaging/manifest'
import {
  DEFAULT_WAKEUP_PORT_NAME,
  buildElectronShimScript,
  getServiceWorkerWrapperPaths,
  injectShimIntoHtml,
  writeBridgeConfigFile,
} from './extensionStaging/shimBuilder'

export {
  LEGACY_WAKEUP_PORT_NAMES,
  buildElectronShimScript,
  DEFAULT_WAKEUP_PORT_NAME,
  EXTENSION_SHIM_VERSION,
} from './extensionStaging/shimBuilder'
export {
  cleanStagedDirectorySafely,
  isExistingDirectory,
  isMacTccProtectedPath,
  readStagedSourceDir,
} from './extensionStaging/fsStaging'
export {
  extractMv3ManifestMetadata,
  normalizeExtensionRelPath,
  normalizeExtensionViewPath,
  validateMv3ExtensionDir,
  validateMv3ExtensionDirAsync,
} from './extensionStaging/manifest'
export type {
  ExtensionValidationErrorCode,
  ExtensionValidationResult,
  Mv3ManifestMetadata,
  StageExtensionResult,
} from './extensionStaging/manifest'

export function stageMv3Extension(options: {
  sourceDir: string
  stagedDir: string
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
  requireBackgroundJs?: boolean
  allowMv2?: boolean
  interceptScriptingApi?: boolean
  copyResourceDirs?: boolean
  forceRestage?: boolean
  wakeupPortName?: string
  platform?: NodeJS.Platform
  homeDir?: string
}): StageExtensionResult {
  const wakeupPortName = options.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME
  const check = validateMv3ExtensionDir(options.sourceDir, {
    requireBackgroundJs: options.requireBackgroundJs,
    allowMv2: options.allowMv2,
  })
  if (!check.valid) {
    throw new Error(check.error ?? 'Invalid MV3 extension directory')
  }

  const rawManifest = JSON.parse(
    fs.readFileSync(path.join(options.sourceDir, 'manifest.json'), 'utf8'),
  ) as RawMv3Manifest
  const plan = createStagingPlan(options.sourceDir, rawManifest, {
    copyResourceDirs: options.copyResourceDirs,
    wakeupPortName,
    interceptScriptingApi: options.interceptScriptingApi,
    platform: options.platform,
    homeDir: options.homeDir,
  })

  const reusableMeta = options.forceRestage ? null : canReuseStagedExtension(options.stagedDir, plan)
  if (reusableMeta) {
    writeBridgeConfigFile(options.stagedDir, options)
    return {
      name: reusableMeta.name,
      version: reusableMeta.version,
      stagedDir: options.stagedDir,
      reused: true,
      usedLinks: reusableMeta.usedLinks,
      manifest: reusableMeta.manifest ?? plan.manifestMeta,
    }
  }

  cleanStagedDirectorySafely(options.stagedDir)
  fs.mkdirSync(options.stagedDir, { recursive: true })

  // Symlink/junction static subtrees without copying large trees, falling back to copy if unreadable
  let usedLinks = false
  for (const dirName of plan.linkDirs) {
    const srcSub = path.resolve(options.sourceDir, dirName)
    const dstSub = path.join(options.stagedDir, dirName)
    if (!fs.existsSync(srcSub)) continue
    let linked = false
    try {
      fs.symlinkSync(srcSub, dstSub, process.platform === 'win32' ? 'junction' : 'dir')
      linked = isDirectoryReadable(dstSub)
    } catch {
      linked = false
    }
    if (linked) {
      usedLinks = true
    } else {
      removeStagedSubtreeSafely(dstSub)
      copyResourceDirectory(srcSub, dstSub)
    }
  }

  for (const dirName of plan.resourceCopyDirs) {
    const srcSub = path.resolve(options.sourceDir, dirName)
    const dstSub = path.join(options.stagedDir, dirName)
    if (fs.existsSync(srcSub)) {
      copyResourceDirectory(srcSub, dstSub)
    }
  }

  for (const dirName of plan.copyDirs) {
    copyDirectoryWithHtmlShim(
      path.join(options.sourceDir, dirName),
      path.join(options.stagedDir, dirName),
      dirName,
      plan.manifestMeta.serviceWorker,
    )
  }

  for (const fileName of plan.rootFiles) {
    if (plan.manifestMeta.serviceWorker && fileName === plan.manifestMeta.serviceWorker) {
      continue
    }
    const srcFile = path.join(options.sourceDir, fileName)
    const dstFile = path.join(options.stagedDir, fileName)
    if (fileName.toLowerCase().endsWith('.html')) {
      fs.writeFileSync(dstFile, injectShimIntoHtml(fs.readFileSync(srcFile, 'utf8')), 'utf8')
    } else {
      fs.copyFileSync(srcFile, dstFile)
    }
  }

  if (plan.manifestMeta.serviceWorker) {
    const swRel = plan.manifestMeta.serviceWorker
    const { origRel, shimImport, origImport } = getServiceWorkerWrapperPaths(swRel)
    const swWrapperPath = path.join(options.stagedDir, swRel)
    const swOrigPath = path.join(options.stagedDir, origRel)
    fs.mkdirSync(path.dirname(swWrapperPath), { recursive: true })
    fs.copyFileSync(path.join(options.sourceDir, swRel), swOrigPath)
    const wrapperSource =
      plan.manifestMeta.serviceWorkerType === 'module'
        ? `import '${shimImport}';\nimport '${origImport}';\n`
        : `importScripts('${shimImport}', '${origImport}');\n`
    fs.writeFileSync(swWrapperPath, wrapperSource, 'utf8')
  }

  writeBridgeConfigFile(options.stagedDir, options)
  fs.writeFileSync(
    path.join(options.stagedDir, 'host-wakeup.js'),
    [
      'try {',
      `  const p = chrome.runtime.connect({ name: ${JSON.stringify(wakeupPortName)} });`,
      '  setTimeout(() => { try { p.disconnect(); } catch {} }, 400);',
      '} catch {}',
      '',
    ].join('\n'),
    'utf8',
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'host-wakeup.html'),
    '<!doctype html><html><head><meta charset="utf-8"><script src="/host-wakeup.js"></script></head><body></body></html>\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'electron_shim.js'),
    buildElectronShimScript({
      bridgePort: options.bridgePort,
      bridgeToken: options.bridgeToken,
      initialGameTabId: options.initialGameTabId,
      wakeupPortName,
      interceptScriptingApi: options.interceptScriptingApi,
    }),
    'utf8',
  )

  const sanitizedManifest: RawMv3Manifest = { ...rawManifest }
  sanitizedManifest.permissions = (rawManifest.permissions ?? []).filter(
    (p) => !STRIPPED_NATIVE_PERMISSIONS.has(p),
  )
  if (Array.isArray(rawManifest.optional_permissions)) {
    sanitizedManifest.optional_permissions = rawManifest.optional_permissions.filter(
      (p) => !STRIPPED_NATIVE_PERMISSIONS.has(p),
    )
  }

  if (plan.manifestMeta.manifestVersion === 2) {
    const permsSet = new Set(sanitizedManifest.permissions)
    permsSet.add('http://127.0.0.1/*')
    sanitizedManifest.permissions = Array.from(permsSet)

    if (
      rawManifest.background &&
      Array.isArray(rawManifest.background.scripts) &&
      rawManifest.background.scripts.length > 0
    ) {
      const nextScripts = [...rawManifest.background.scripts]
      if (!nextScripts.some((s) => s.replace(/^[./]+/, '') === 'electron_shim.js')) {
        // MV2 `background.scripts` entries are extension-root-relative; a leading slash is
        // not part of the spec and is rejected by some Chromium versions.
        nextScripts.unshift('electron_shim.js')
      }
      sanitizedManifest.background = {
        ...rawManifest.background,
        scripts: nextScripts,
      }
    }

    if (typeof rawManifest.content_security_policy === 'string') {
      sanitizedManifest.content_security_policy = patchCspForLocalBridge(
        rawManifest.content_security_policy,
      )
    }
  } else {
    const hosts = new Set(rawManifest.host_permissions ?? [])
    hosts.add('http://127.0.0.1/*')
    sanitizedManifest.host_permissions = Array.from(hosts)

    if (
      rawManifest.content_security_policy &&
      typeof rawManifest.content_security_policy === 'object' &&
      typeof rawManifest.content_security_policy.extension_pages === 'string'
    ) {
      sanitizedManifest.content_security_policy = {
        ...rawManifest.content_security_policy,
        extension_pages: patchCspForLocalBridge(
          rawManifest.content_security_policy.extension_pages,
        ),
      }
    }
  }

  fs.writeFileSync(
    path.join(options.stagedDir, 'manifest.json'),
    JSON.stringify(sanitizedManifest, null, 2),
    'utf8',
  )

  const { name, version } = plan.manifestMeta
  fs.writeFileSync(
    path.join(options.stagedDir, '.stage-meta.json'),
    JSON.stringify({
      sourceSignature: plan.signature,
      name,
      version,
      usedLinks,
      manifest: plan.manifestMeta,
    }),
    'utf8',
  )

  return {
    name,
    version,
    stagedDir: options.stagedDir,
    reused: false,
    usedLinks,
    manifest: plan.manifestMeta,
  }
}
