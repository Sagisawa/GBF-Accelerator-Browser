import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  extractMv3ManifestMetadata,
  withCapabilityGaps,
  type Mv3ManifestMetadata,
  type RawMv3Manifest,
} from './manifest'
import {
  DEFAULT_WAKEUP_PORT_NAME,
  EXTENSION_SHIM_VERSION,
  getServiceWorkerWrapperPaths,
  injectShimIntoHtml,
} from './shimBuilder'

const FAST_RESOURCE_DIRS = new Set([
  'assets',
  'icons',
  'images',
  'img',
  'media',
  'audio',
  'sound',
  'sounds',
  'fonts',
  'font',
  '_locales',
])

const SKIPPED_TREE_DIRS = new Set(['.git', 'node_modules'])

const MAC_TCC_PROTECTED_SUBDIRS = ['Desktop', 'Documents', 'Downloads'] as const

function tryRealpathOrResolve(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  try {
    return fs.realpathSync(resolved)
  } catch {
    return resolved
  }
}

/**
 * Returns true when `dirPath` resides inside a macOS TCC-protected user folder
 * (`~/Desktop`, `~/Documents`, `~/Downloads`).
 *
 * On macOS, staging symlinks into these folders causes Chromium Helper processes
 * to cross TCC boundaries repeatedly at runtime. Returning true lets staging copy
 * resource directories into `userData` instead. Always false on non-macOS platforms
 * so Windows/Linux junction/symlink staging stays completely unchanged.
 */
export function isMacTccProtectedPath(
  dirPath: string,
  options?: { platform?: NodeJS.Platform; homeDir?: string },
): boolean {
  const platform = options?.platform ?? process.platform
  if (platform !== 'darwin' || !dirPath) return false
  const homeDir = options?.homeDir ?? os.homedir()
  if (!homeDir) return false

  const normalize = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const targetCandidates = new Set<string>([
    normalize(path.resolve(dirPath)),
    normalize(tryRealpathOrResolve(dirPath)),
  ])

  const resolvedHome = path.resolve(homeDir)
  const realHome = tryRealpathOrResolve(homeDir)
  const homeRoots = resolvedHome === realHome ? [resolvedHome] : [resolvedHome, realHome]

  for (const homeRoot of homeRoots) {
    for (const sub of MAC_TCC_PROTECTED_SUBDIRS) {
      const root = normalize(path.join(homeRoot, sub))
      if (!root) continue
      const prefix = `${root}/`
      for (const candidate of targetCandidates) {
        if (candidate === root || candidate.startsWith(prefix)) {
          return true
        }
      }
    }
  }
  return false
}

const GENERATED_STAGING_ROOT_FILES = new Set([
  'manifest.json',
  'electron_shim.js',
  'bridge-config.json',
  'host-wakeup.html',
  'host-wakeup.js',
  '.stage-meta.json',
])

interface StageMeta {
  sourceSignature: string
  name: string
  version: string
  usedLinks?: boolean
  manifest?: Mv3ManifestMetadata
}

interface StagingPlan {
  copyDirs: string[]
  resourceCopyDirs: string[]
  linkDirs: string[]
  rootFiles: string[]
  signature: string
  manifestMeta: Mv3ManifestMetadata
  rawManifest: RawMv3Manifest
}

function unlinkSymlinksAndJunctionsRecursively(dir: string): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return
    throw err
  }

  for (const ent of entries) {
    const fullPath = path.join(dir, ent.name)
    let stat: fs.Stats | null = null
    try {
      stat = fs.lstatSync(fullPath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
        throw err
      }
    }
    if (!stat) continue

    if (stat.isSymbolicLink()) {
      try {
        fs.rmdirSync(fullPath)
      } catch {
        fs.unlinkSync(fullPath)
      }
      continue
    }

    if (stat.isDirectory()) {
      unlinkSymlinksAndJunctionsRecursively(fullPath)
    }
  }
}

/**
 * Unlinks every symlink / Windows directory junction BEFORE removing `stagedDir`
 * so `fs.rmSync(..., { recursive: true })` never traverses into user source directories.
 */
export function cleanStagedDirectorySafely(stagedDir: string): void {
  if (!fs.existsSync(stagedDir)) return
  unlinkSymlinksAndJunctionsRecursively(stagedDir)
  fs.rmSync(stagedDir, { recursive: true, force: true })
}

function statSignatureEntry(filePath: string): string {
  try {
    const st = fs.statSync(filePath)
    return `${st.size}:${Math.trunc(st.mtimeMs)}`
  } catch {
    return 'missing'
  }
}

function dirHasHtmlOrFile(dirPath: string, targetRelInsideDir: string | null): boolean {
  if (targetRelInsideDir) return true
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })
  for (const ent of entries) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    const full = path.join(dirPath, ent.name)
    if (ent.isDirectory()) {
      if (dirHasHtmlOrFile(full, null)) return true
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.html')) {
      return true
    }
  }
  return false
}

function collectTreeSignatureEntries(rootDir: string, currentDir: string, out: string[]): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const ent of entries) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    const full = path.join(currentDir, ent.name)
    if (ent.isDirectory()) {
      collectTreeSignatureEntries(rootDir, full, out)
    } else if (ent.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/')
      out.push(`${rel}=${statSignatureEntry(full)}`)
    }
  }
}

interface StagingPlan {
  copyDirs: string[]
  resourceCopyDirs: string[]
  linkDirs: string[]
  rootFiles: string[]
  signature: string
  manifestMeta: Mv3ManifestMetadata
  rawManifest: RawMv3Manifest
}

export function createStagingPlan(
  sourceDir: string,
  rawManifest: RawMv3Manifest,
  options?: {
    copyResourceDirs?: boolean
    wakeupPortName?: string
    interceptScriptingApi?: boolean
    platform?: NodeJS.Platform
    homeDir?: string
  },
): StagingPlan {
  const copyResourceDirs =
    Boolean(options?.copyResourceDirs) ||
    isMacTccProtectedPath(sourceDir, { platform: options?.platform, homeDir: options?.homeDir })
  const wakeupPortName = options?.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME
  const interceptScripting = Boolean(options?.interceptScriptingApi)
  const resolved = path.resolve(sourceDir)
  const manifestMeta = extractMv3ManifestMetadata(rawManifest, { sourceDir: resolved })
  const declaredRelPaths = [
    manifestMeta.serviceWorker,
    manifestMeta.backgroundPage,
    ...manifestMeta.backgroundScripts,
    manifestMeta.sidePanelPath,
    manifestMeta.actionPopupPath,
    manifestMeta.optionsPath,
    manifestMeta.devtoolsPage,
  ].filter((p): p is string => Boolean(p))

  const entries = fs
    .readdirSync(resolved, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))

  const copyDirs: string[] = []
  const resourceCopyDirs: string[] = []
  const linkDirs: string[] = []
  const rootFiles: string[] = []
  const sigParts: string[] = [
    `shim=${EXTENSION_SHIM_VERSION}`,
    `wakeupPort=${wakeupPortName}`,
    ...(interceptScripting ? ['interceptScripting=1'] : []),
    ...(copyResourceDirs ? ['copyResourceDirs=1'] : []),
    `dir=${resolved}`,
    `manifest.json=${statSignatureEntry(path.join(resolved, 'manifest.json'))}`,
  ]

  for (const ent of entries) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    if (ent.isFile()) {
      if (GENERATED_STAGING_ROOT_FILES.has(ent.name)) continue
      rootFiles.push(ent.name)
      sigParts.push(`file:${ent.name}=${statSignatureEntry(path.join(resolved, ent.name))}`)
      continue
    }
    if (!ent.isDirectory()) continue

    const dirName = ent.name
    const prefix = `${dirName}/`
    const hasManifestEntryInside = declaredRelPaths.some((p) => p.startsWith(prefix))
    const lowerName = dirName.toLowerCase()
    const fullDir = path.join(resolved, dirName)

    if (FAST_RESOURCE_DIRS.has(lowerName) && !hasManifestEntryInside) {
      if (copyResourceDirs) {
        resourceCopyDirs.push(dirName)
        collectTreeSignatureEntries(resolved, fullDir, sigParts)
      } else {
        linkDirs.push(dirName)
        sigParts.push(`dirLink:${dirName}=present`)
      }
      continue
    }

    const swInside =
      manifestMeta.serviceWorker && manifestMeta.serviceWorker.startsWith(prefix)
        ? manifestMeta.serviceWorker.slice(prefix.length)
        : null
    if (hasManifestEntryInside || dirHasHtmlOrFile(fullDir, swInside)) {
      copyDirs.push(dirName)
      collectTreeSignatureEntries(resolved, fullDir, sigParts)
    } else if (copyResourceDirs) {
      resourceCopyDirs.push(dirName)
      collectTreeSignatureEntries(resolved, fullDir, sigParts)
    } else {
      linkDirs.push(dirName)
      sigParts.push(`dirLink:${dirName}=present`)
    }
  }

  return {
    copyDirs,
    resourceCopyDirs,
    linkDirs,
    rootFiles,
    signature: sigParts.join('\n'),
    manifestMeta,
    rawManifest,
  }
}

export function copyDirectoryWithHtmlShim(
  srcDir: string,
  dstDir: string,
  rootRelPrefix: string,
  serviceWorkerRel: string | null,
): void {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    const srcPath = path.join(srcDir, ent.name)
    const dstPath = path.join(dstDir, ent.name)
    const relPath = rootRelPrefix ? `${rootRelPrefix}/${ent.name}` : ent.name
    if (ent.isDirectory()) {
      copyDirectoryWithHtmlShim(srcPath, dstPath, relPath, serviceWorkerRel)
    } else if (ent.isFile()) {
      if (serviceWorkerRel && relPath === serviceWorkerRel) {
        continue
      }
      if (ent.name.toLowerCase().endsWith('.html')) {
        const html = injectShimIntoHtml(fs.readFileSync(srcPath, 'utf8'))
        fs.writeFileSync(dstPath, html, 'utf8')
      } else {
        fs.copyFileSync(srcPath, dstPath)
      }
    }
  }
}

export function isExistingDirectory(dirPath: string | null | undefined): dirPath is string {
  if (!dirPath) return false
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

export function isDirectoryReadable(dirPath: string): boolean {
  try {
    fs.readdirSync(dirPath)
    return true
  } catch {
    return false
  }
}

export function removeStagedSubtreeSafely(targetPath: string): void {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(targetPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return
    throw err
  }
  if (stat.isSymbolicLink()) {
    try {
      fs.rmdirSync(targetPath)
    } catch {
      fs.unlinkSync(targetPath)
    }
    return
  }
  fs.rmSync(targetPath, { recursive: true, force: true })
}

export function copyResourceDirectory(srcSub: string, dstSub: string): void {
  fs.cpSync(srcSub, dstSub, { recursive: true })
}

/**
 * Reads the previously staged extension `sourceDir` recorded in `<stagedDir>/.stage-meta.json`.
 * Only reads inside `userData` (`stagedDir`) without touching external user directories.
 */
export function readStagedSourceDir(stagedDir: string): string | null {
  const metaPath = path.join(stagedDir, '.stage-meta.json')
  try {
    const raw = fs.readFileSync(metaPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<StageMeta>
    if (typeof parsed.sourceSignature !== 'string') return null
    for (const line of parsed.sourceSignature.split('\n')) {
      if (line.startsWith('dir=')) {
        const value = line.slice(4).trim()
        return value ? path.resolve(value) : null
      }
    }
    return null
  } catch {
    return null
  }
}

export function canReuseStagedExtension(
  stagedDir: string,
  plan: StagingPlan,
): StageMeta | null {
  const metaPath = path.join(stagedDir, '.stage-meta.json')
  if (!fs.existsSync(metaPath)) return null
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<StageMeta>
    if (
      meta.sourceSignature !== plan.signature ||
      typeof meta.name !== 'string' ||
      typeof meta.version !== 'string'
    ) {
      return null
    }
    const requiredFiles = [
      'manifest.json',
      'electron_shim.js',
      'host-wakeup.html',
      'host-wakeup.js',
    ]
    if (plan.manifestMeta.serviceWorker) {
      const { origRel } = getServiceWorkerWrapperPaths(plan.manifestMeta.serviceWorker)
      requiredFiles.push(plan.manifestMeta.serviceWorker, origRel)
    }
    for (const file of requiredFiles) {
      if (!fs.existsSync(path.join(stagedDir, file))) {
        return null
      }
    }
    for (const linkDir of plan.linkDirs) {
      if (!isDirectoryReadable(path.join(stagedDir, linkDir))) {
        return null
      }
    }
    for (const copyDir of plan.resourceCopyDirs) {
      if (!isDirectoryReadable(path.join(stagedDir, copyDir))) {
        return null
      }
    }
    return {
      sourceSignature: meta.sourceSignature,
      name: meta.name,
      version: meta.version,
      usedLinks: typeof meta.usedLinks === 'boolean' ? meta.usedLinks : plan.linkDirs.length > 0,
      manifest: meta.manifest ? withCapabilityGaps(meta.manifest) : plan.manifestMeta,
    }
  } catch {
    return null
  }
}
