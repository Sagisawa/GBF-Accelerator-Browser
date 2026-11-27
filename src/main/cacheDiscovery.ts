import fs from 'node:fs'
import path from 'node:path'

export interface FsLike {
  existsSync(p: string): boolean
  statSync(p: string): { isDirectory(): boolean; isFile(): boolean; mtimeMs: number }
  readFileSync(p: string, encoding: 'utf8'): string
}

export interface EngineBootstrapConfig {
  binaryPath: string | null
  cacheDir: string
  cacheSource: string
  upstreamProxy: string
  directMode: boolean
  shimakazeMode: boolean
  verifyUpstreamTls: boolean
  enableRamCache: boolean
  ramCacheMaxMb: number
  enablePrefetch: boolean
  enableRamWarmup: boolean
  ramWarmupMaxItems: number
}

export interface DiscoveryOptions {
  userDataDir: string
  resourcesPath?: string
  appRootDir?: string
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  fs?: FsLike
  drives?: string[]
  devBinaryPaths?: string[]
}

const DEFAULT_DRIVES = [
  'C:', 'D:', 'E:', 'F:', 'G:', 'H:', 'I:', 'J:', 'K:', 'L:', 'M:',
  'N:', 'O:', 'P:', 'Q:', 'R:', 'S:', 'T:', 'U:', 'V:', 'W:', 'X:', 'Y:', 'Z:',
]

function isDir(fsImpl: FsLike, target: string): boolean {
  try {
    return fsImpl.existsSync(target) && fsImpl.statSync(target).isDirectory()
  } catch {
    return false
  }
}

function isFile(fsImpl: FsLike, target: string): boolean {
  try {
    return fsImpl.existsSync(target) && fsImpl.statSync(target).isFile()
  } catch {
    return false
  }
}

/**
 * Normalizes a user-supplied or discovered cache path identically to
 * `engine/config/config.go` (`NormalizeCacheDir`).
 */
export function normalizeCacheDir(rawPath: string, fsImpl: FsLike = fs): string {
  const trimmed = rawPath.trim()
  if (!trimmed) {
    return path.join('cache', 'gbf', 'https')
  }
  const abs = path.resolve(trimmed)
  const base = path.basename(abs).toLowerCase()

  if (base === 'assets') {
    const parent = path.dirname(abs)
    if (isDir(fsImpl, abs)) {
      return parent
    }
  }
  if (isDir(fsImpl, path.join(abs, 'assets'))) {
    return abs
  }
  if (isDir(fsImpl, path.join(abs, 'https', 'assets'))) {
    return path.join(abs, 'https')
  }
  if (base === 'gbf' && isDir(fsImpl, path.join(abs, 'https'))) {
    return path.join(abs, 'https')
  }
  if (isDir(fsImpl, path.join(abs, 'gbf', 'https', 'assets'))) {
    return path.join(abs, 'gbf', 'https')
  }
  if (base === 'cache' && isDir(fsImpl, path.join(abs, 'gbf', 'https'))) {
    return path.join(abs, 'gbf', 'https')
  }
  if (isDir(fsImpl, path.join(abs, 'cache', 'gbf', 'https', 'assets'))) {
    return path.join(abs, 'cache', 'gbf', 'https')
  }
  if (isDir(fsImpl, path.join(abs, 'cache', 'gbf', 'https'))) {
    return path.join(abs, 'cache', 'gbf', 'https')
  }
  if (isDir(fsImpl, path.join(abs, 'cache', 'gbf', 'assets'))) {
    return path.join(abs, 'cache', 'gbf')
  }

  return abs
}

function hasValidAssetsRoot(fsImpl: FsLike, cacheRoot: string): boolean {
  return isDir(fsImpl, path.join(cacheRoot, 'assets'))
}

function getAssetsMtime(fsImpl: FsLike, cacheRoot: string): number {
  try {
    return fsImpl.statSync(path.join(cacheRoot, 'assets')).mtimeMs
  } catch {
    return 0
  }
}

function getCandidateBinaryNames(platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    return ['Chrome.exe', 'chrome.exe', 'Google Chrome.exe', 'GBF_Accelerator.exe']
  }
  return ['Chrome', 'chrome', 'Google Chrome', 'GBF_Accelerator']
}

function findGoBinary(options: DiscoveryOptions, fsImpl: FsLike): string | null {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const exeNames = getCandidateBinaryNames(platform)

  const candidates: string[] = []
  if (env.GBF_ACCELERATOR_BIN) {
    candidates.push(env.GBF_ACCELERATOR_BIN)
  }
  if (options.resourcesPath) {
    for (const exeName of exeNames) {
      candidates.push(path.join(options.resourcesPath, 'engine', exeName))
    }
    for (const exeName of exeNames) {
      candidates.push(path.join(options.resourcesPath, exeName))
    }
  }
  if (options.appRootDir) {
    for (const exeName of exeNames) {
      candidates.push(path.join(options.appRootDir, 'resources', 'engine', exeName))
    }
    for (const exeName of exeNames) {
      candidates.push(path.join(options.appRootDir, 'engine', exeName))
    }
  }
  if (options.devBinaryPaths && options.devBinaryPaths.length > 0) {
    candidates.push(...options.devBinaryPaths)
  }

  for (const candidate of candidates) {
    if (candidate && isFile(fsImpl, candidate)) {
      return path.resolve(candidate)
    }
  }
  return null
}

interface GoConfigJson {
  cache_dir?: string
  upstream_proxy?: string
  direct_mode?: boolean
  shimakaze_mode?: boolean
  verify_upstream_tls?: boolean
  enable_ram_cache?: boolean
  ram_cache_max_mb?: number
  enable_prefetch?: boolean
  enable_ram_warmup?: boolean
  ram_warmup_max_items?: number
}

function readSiblingGoConfig(binaryPath: string | null, fsImpl: FsLike): { path: string; cfg: GoConfigJson } | null {
  if (!binaryPath) return null
  const binDir = path.dirname(binaryPath)
  const candidates = [
    path.join(binDir, 'config.json'),
    path.join(path.dirname(binDir), 'config.json'),
  ]
  for (const cfgPath of candidates) {
    if (isFile(fsImpl, cfgPath)) {
      try {
        const parsed = JSON.parse(fsImpl.readFileSync(cfgPath, 'utf8')) as GoConfigJson
        return { path: cfgPath, cfg: parsed }
      } catch {
        // Ignore malformed external config
      }
    }
  }
  return null
}

function scanHeuristicCacheDirs(options: DiscoveryOptions, fsImpl: FsLike): string | null {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const candidates: string[] = []

  if (platform === 'win32') {
    const drives = options.drives ?? DEFAULT_DRIVES
    for (const drive of drives) {
      const root = drive.endsWith('\\') ? drive : `${drive}\\`
      candidates.push(
        path.join(root, 'acgpower', 'cache', 'gbf', 'https'),
        path.join(root, 'ACGPower', 'cache', 'gbf', 'https'),
        path.join(root, 'GBF-Accelerator', 'cache', 'gbf', 'https'),
      )
    }
    if (env.APPDATA) {
      candidates.push(path.join(env.APPDATA, 'ACGPower', 'cache', 'gbf', 'https'))
    }
    if (env.LOCALAPPDATA) {
      candidates.push(path.join(env.LOCALAPPDATA, 'GBF-Accelerator', 'cache', 'gbf', 'https'))
    }
  } else {
    const home = env.HOME ?? ''
    if (home) {
      candidates.push(
        path.join(home, 'Library', 'Application Support', 'GBF-Accelerator', 'cache', 'gbf', 'https'),
        path.join(home, 'Library', 'Application Support', 'ACGPower', 'cache', 'gbf'),
        path.join(home, '.local', 'share', 'GBF-Accelerator', 'cache', 'gbf', 'https'),
      )
    }
  }

  let bestPath: string | null = null
  let bestMtime = -1
  for (const dir of candidates) {
    if (hasValidAssetsRoot(fsImpl, dir)) {
      const mtime = getAssetsMtime(fsImpl, dir)
      if (bestPath === null || mtime > bestMtime) {
        bestPath = dir
        bestMtime = mtime
      }
    }
  }
  return bestPath
}

export function discoverEngineBootstrapConfig(options: DiscoveryOptions): EngineBootstrapConfig {
  const fsImpl = options.fs ?? fs
  const env = options.env ?? process.env
  const binaryPath = findGoBinary(options, fsImpl)
  const sibling = readSiblingGoConfig(binaryPath, fsImpl)

  const defaults: EngineBootstrapConfig = {
    binaryPath,
    cacheDir: path.join(options.userDataDir, 'cache', 'gbf', 'https'),
    cacheSource: 'default-userdata',
    upstreamProxy: sibling?.cfg.upstream_proxy ?? 'auto',
    directMode: sibling?.cfg.direct_mode ?? false,
    shimakazeMode: sibling?.cfg.shimakaze_mode ?? false,
    verifyUpstreamTls: sibling?.cfg.verify_upstream_tls ?? true,
    enableRamCache: sibling?.cfg.enable_ram_cache ?? true,
    ramCacheMaxMb: sibling?.cfg.ram_cache_max_mb ?? 256,
    enablePrefetch: sibling?.cfg.enable_prefetch ?? true,
    enableRamWarmup: sibling?.cfg.enable_ram_warmup ?? false,
    ramWarmupMaxItems: sibling?.cfg.ram_warmup_max_items ?? 1500,
  }

  // 1. Environment variable override
  const envCache = env.GBF_CACHE_DIR?.trim()
  if (envCache) {
    return {
      ...defaults,
      cacheDir: normalizeCacheDir(envCache, fsImpl),
      cacheSource: 'env:GBF_CACHE_DIR',
    }
  }

  // 2. Sibling Go Accelerator config.json inheritance
  if (sibling?.cfg.cache_dir) {
    const baseForRelative = path.dirname(sibling.path)
    const rawCache = path.isAbsolute(sibling.cfg.cache_dir)
      ? sibling.cfg.cache_dir
      : path.resolve(baseForRelative, sibling.cfg.cache_dir)
    const normalized = normalizeCacheDir(rawCache, fsImpl)
    if (hasValidAssetsRoot(fsImpl, normalized) || path.isAbsolute(sibling.cfg.cache_dir)) {
      return {
        ...defaults,
        cacheDir: normalized,
        cacheSource: `inherited:${sibling.path}`,
      }
    }
  }

  // 3. Heuristic scan across drives / standard AppData locations
  const scanned = scanHeuristicCacheDirs(options, fsImpl)
  if (scanned) {
    return {
      ...defaults,
      cacheDir: scanned,
      cacheSource: 'heuristic-scan',
    }
  }

  // 4. Fallback to isolated userData directory
  return defaults
}
