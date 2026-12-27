import fs from 'node:fs'
import path from 'node:path'

export interface FsLike {
  existsSync(p: string): boolean
  statSync(p: string): { isDirectory(): boolean; isFile(): boolean; mtimeMs: number }
  readFileSync(p: string, encoding: 'utf8'): string
}

export interface NormalizeCacheDirFsLike {
  existsSync(p: string): boolean
  statSync(p: string): { isDirectory(): boolean; isFile(): boolean }
}

export interface NormalizeCacheDirOptions {
  pathApi?: Pick<typeof path, 'resolve' | 'basename' | 'dirname' | 'join' | 'isAbsolute'>
  baseDir?: string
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
  skipHeuristicScan?: boolean
}

const DEFAULT_DRIVES = [
  'C:', 'D:', 'E:', 'F:', 'G:', 'H:', 'I:', 'J:', 'K:', 'L:', 'M:',
  'N:', 'O:', 'P:', 'Q:', 'R:', 'S:', 'T:', 'U:', 'V:', 'W:', 'X:', 'Y:', 'Z:',
]

const HEURISTIC_CACHE_TTL_MS = 5_000
let heuristicScanCache: { key: string; value: string | null; expiresAt: number } | null = null

export function clearCacheDiscoveryCache(): void {
  heuristicScanCache = null
}

function getHeuristicCacheKey(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
): string {
  return `${platform}\0${env.APPDATA ?? ''}\0${env.LOCALAPPDATA ?? ''}\0${env.HOME ?? ''}`
}

function isDir(fsImpl: NormalizeCacheDirFsLike, target: string): boolean {
  try {
    return fsImpl.existsSync(target) && fsImpl.statSync(target).isDirectory()
  } catch {
    return false
  }
}

function isFile(fsImpl: NormalizeCacheDirFsLike, target: string): boolean {
  try {
    return fsImpl.existsSync(target) && fsImpl.statSync(target).isFile()
  } catch {
    return false
  }
}

async function isDirAsync(target: string): Promise<boolean> {
  try {
    const st = await fs.promises.stat(target)
    return st.isDirectory()
  } catch {
    return false
  }
}

async function isFileAsync(target: string): Promise<boolean> {
  try {
    const st = await fs.promises.stat(target)
    return st.isFile()
  } catch {
    return false
  }
}

async function getDirMtimeAsync(target: string): Promise<number | null> {
  try {
    const st = await fs.promises.stat(target)
    return st.isDirectory() ? st.mtimeMs : null
  } catch {
    return null
  }
}

const ACTIVE_CACHE_SUBDIRS = ['assets', 'assets_en', 'assets_jp', 'hosts'] as const
const ACGPOWER_EXE_NAMES = ['acgpower.exe', 'ACGPower.exe'] as const

function isACGPowerDirName(name: string): boolean {
  return name.toLowerCase().includes('acgpower')
}

function isActiveCacheRoot(
  fsImpl: NormalizeCacheDirFsLike,
  dir: string,
  joinFn: (...paths: string[]) => string = path.join,
): boolean {
  return (
    ACTIVE_CACHE_SUBDIRS.some((sub) => isDir(fsImpl, joinFn(dir, sub))) ||
    isFile(fsImpl, joinFn(dir, '.gbf_cache'))
  )
}

function hasACGPowerExecutable(
  fsImpl: NormalizeCacheDirFsLike,
  dir: string,
  joinFn: (...paths: string[]) => string = path.join,
): boolean {
  return (
    ACGPOWER_EXE_NAMES.some((exeName) => isFile(fsImpl, joinFn(dir, exeName))) ||
    isDir(fsImpl, joinFn(dir, 'ACGPower.app'))
  )
}

async function isActiveCacheRootAsync(dir: string): Promise<boolean> {
  const checks = await Promise.all([
    ...ACTIVE_CACHE_SUBDIRS.map((sub) => isDirAsync(path.join(dir, sub))),
    isFileAsync(path.join(dir, '.gbf_cache')),
  ])
  return checks.some(Boolean)
}

async function hasACGPowerExecutableAsync(dir: string): Promise<boolean> {
  const checks = await Promise.all([
    ...ACGPOWER_EXE_NAMES.map((exeName) => isFileAsync(path.join(dir, exeName))),
    isDirAsync(path.join(dir, 'ACGPower.app')),
  ])
  return checks.some(Boolean)
}

/**
 * Normalizes a user-supplied or discovered cache path identically to
 * `engine/config/config.go` (`NormalizeCacheDir`).
 */
export function normalizeCacheDir(
  rawPath: string,
  fsImpl: NormalizeCacheDirFsLike = fs,
  options?: NormalizeCacheDirOptions,
): string {
  const pathApi = options?.pathApi ?? path
  const trimmed = rawPath.trim()
  if (!trimmed) {
    return pathApi.join('cache', 'gbf', 'https')
  }
  const abs =
    options?.baseDir && !pathApi.isAbsolute(trimmed)
      ? pathApi.resolve(options.baseDir, trimmed)
      : pathApi.resolve(trimmed)
  const base = pathApi.basename(abs).toLowerCase()
  const parent = pathApi.dirname(abs)
  const parentBase = pathApi.basename(parent).toLowerCase()

  // 0. If user selected 'assets' folder directly, its parent is the actual cache root
  if (base === 'assets' && isDir(fsImpl, abs)) {
    return parent
  }

  // 1. If directory already looks like an initialized cache root, return it as-is
  if (isActiveCacheRoot(fsImpl, abs, pathApi.join)) {
    return abs
  }

  // 2. Check .../https/assets or .../cache/gbf
  if (isDir(fsImpl, pathApi.join(abs, 'https', 'assets'))) {
    return pathApi.join(abs, 'https')
  }
  if (base === 'gbf' && (isDir(fsImpl, pathApi.join(abs, 'https')) || parentBase === 'cache')) {
    return pathApi.join(abs, 'https')
  }

  // 3. Check .../gbf/https/assets, .../gbf/https, Mac .../gbf/assets, or ACGPower .../cache
  if (isDir(fsImpl, pathApi.join(abs, 'gbf', 'https', 'assets'))) {
    return pathApi.join(abs, 'gbf', 'https')
  }
  if (base === 'cache') {
    if (isDir(fsImpl, pathApi.join(abs, 'gbf', 'https'))) {
      return pathApi.join(abs, 'gbf', 'https')
    }
    if (isDir(fsImpl, pathApi.join(abs, 'gbf', 'assets'))) {
      return pathApi.join(abs, 'gbf')
    }
    if (
      isDir(fsImpl, pathApi.join(abs, 'gbf')) ||
      isACGPowerDirName(parentBase) ||
      hasACGPowerExecutable(fsImpl, parent, pathApi.join)
    ) {
      return pathApi.join(abs, 'gbf', 'https')
    }
  }

  // 4. Check ACGPower root: .../cache/gbf/https/assets (or .../cache/gbf/https)
  if (
    isDir(fsImpl, pathApi.join(abs, 'cache', 'gbf', 'https', 'assets')) ||
    isDir(fsImpl, pathApi.join(abs, 'cache', 'gbf', 'https'))
  ) {
    return pathApi.join(abs, 'cache', 'gbf', 'https')
  }

  // 5. Check Mac ACGPower: .../cache/gbf/assets
  if (isDir(fsImpl, pathApi.join(abs, 'cache', 'gbf', 'assets'))) {
    return pathApi.join(abs, 'cache', 'gbf')
  }

  // 6. Foolproof ACGPower root fallback (even before cache/gbf/https has been created)
  if (
    isDir(fsImpl, pathApi.join(abs, 'cache', 'gbf')) ||
    isACGPowerDirName(base) ||
    hasACGPowerExecutable(fsImpl, abs, pathApi.join)
  ) {
    return pathApi.join(abs, 'cache', 'gbf', 'https')
  }

  return abs
}

async function normalizeCacheDirAsync(rawPath: string): Promise<string> {
  const trimmed = rawPath.trim()
  if (!trimmed) {
    return path.join('cache', 'gbf', 'https')
  }
  const abs = path.resolve(trimmed)
  const base = path.basename(abs).toLowerCase()
  const parent = path.dirname(abs)
  const parentBase = path.basename(parent).toLowerCase()

  if (base === 'assets' && (await isDirAsync(abs))) {
    return parent
  }
  if (await isActiveCacheRootAsync(abs)) {
    return abs
  }

  const [
    hasHttpsAssets,
    hasHttps,
    hasGbfHttpsAssets,
    hasGbfHttps,
    hasGbfAssets,
    hasGbf,
    hasParentAcgExe,
    hasCacheGbfHttpsAssets,
    hasCacheGbfHttps,
    hasCacheGbfAssets,
    hasCacheGbf,
    hasSelfAcgExe,
  ] = await Promise.all([
    isDirAsync(path.join(abs, 'https', 'assets')),
    base === 'gbf' ? isDirAsync(path.join(abs, 'https')) : Promise.resolve(false),
    isDirAsync(path.join(abs, 'gbf', 'https', 'assets')),
    base === 'cache' ? isDirAsync(path.join(abs, 'gbf', 'https')) : Promise.resolve(false),
    base === 'cache' ? isDirAsync(path.join(abs, 'gbf', 'assets')) : Promise.resolve(false),
    base === 'cache' ? isDirAsync(path.join(abs, 'gbf')) : Promise.resolve(false),
    base === 'cache' && !isACGPowerDirName(parentBase)
      ? hasACGPowerExecutableAsync(parent)
      : Promise.resolve(false),
    isDirAsync(path.join(abs, 'cache', 'gbf', 'https', 'assets')),
    isDirAsync(path.join(abs, 'cache', 'gbf', 'https')),
    isDirAsync(path.join(abs, 'cache', 'gbf', 'assets')),
    isDirAsync(path.join(abs, 'cache', 'gbf')),
    !isACGPowerDirName(base) ? hasACGPowerExecutableAsync(abs) : Promise.resolve(false),
  ])

  if (hasHttpsAssets) {
    return path.join(abs, 'https')
  }
  if (base === 'gbf' && (hasHttps || parentBase === 'cache')) {
    return path.join(abs, 'https')
  }
  if (hasGbfHttpsAssets) {
    return path.join(abs, 'gbf', 'https')
  }
  if (base === 'cache') {
    if (hasGbfHttps) {
      return path.join(abs, 'gbf', 'https')
    }
    if (hasGbfAssets) {
      return path.join(abs, 'gbf')
    }
    if (hasGbf || isACGPowerDirName(parentBase) || hasParentAcgExe) {
      return path.join(abs, 'gbf', 'https')
    }
  }
  if (hasCacheGbfHttpsAssets || hasCacheGbfHttps) {
    return path.join(abs, 'cache', 'gbf', 'https')
  }
  if (hasCacheGbfAssets) {
    return path.join(abs, 'cache', 'gbf')
  }
  if (hasCacheGbf || isACGPowerDirName(base) || hasSelfAcgExe) {
    return path.join(abs, 'cache', 'gbf', 'https')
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

function buildBinaryCandidates(options: DiscoveryOptions): string[] {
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
  return candidates
}

function findGoBinary(options: DiscoveryOptions, fsImpl: FsLike): string | null {
  for (const candidate of buildBinaryCandidates(options)) {
    if (candidate && isFile(fsImpl, candidate)) {
      return path.resolve(candidate)
    }
  }
  return null
}

async function findGoBinaryAsync(options: DiscoveryOptions): Promise<string | null> {
  const candidates = buildBinaryCandidates(options)
  if (candidates.length === 0) return null
  const results = await Promise.all(
    candidates.map((candidate) => (candidate ? isFileAsync(candidate) : Promise.resolve(false))),
  )
  const idx = results.indexOf(true)
  return idx >= 0 ? path.resolve(candidates[idx]) : null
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

function getSiblingConfigCandidates(binaryPath: string): string[] {
  const binDir = path.dirname(binaryPath)
  return [
    path.join(binDir, 'config.json'),
    path.join(path.dirname(binDir), 'config.json'),
  ]
}

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw)
}

function readSiblingGoConfig(binaryPath: string | null, fsImpl: FsLike): { path: string; cfg: GoConfigJson } | null {
  if (!binaryPath) return null
  for (const cfgPath of getSiblingConfigCandidates(binaryPath)) {
    if (isFile(fsImpl, cfgPath)) {
      try {
        const parsed = JSON.parse(fsImpl.readFileSync(cfgPath, 'utf8')) as unknown
        if (isPlainRecord(parsed)) {
          return { path: cfgPath, cfg: parsed as GoConfigJson }
        }
      } catch {
        // Ignore malformed external config
      }
    }
  }
  return null
}

async function readSiblingGoConfigAsync(
  binaryPath: string | null,
): Promise<{ path: string; cfg: GoConfigJson } | null> {
  if (!binaryPath) return null
  const candidates = getSiblingConfigCandidates(binaryPath)
  const contents = await Promise.all(
    candidates.map(async (cfgPath) => {
      try {
        const raw = await fs.promises.readFile(cfgPath, 'utf8')
        const parsed = JSON.parse(raw) as unknown
        return isPlainRecord(parsed) ? { path: cfgPath, cfg: parsed as GoConfigJson } : null
      } catch {
        return null
      }
    }),
  )
  return contents.find((entry) => entry !== null) ?? null
}

function normalizeDriveRoot(drive: string): string {
  if (/^[A-Za-z]:$/.test(drive)) {
    return `${drive}\\`
  }
  return drive
}

function buildDriveSubdirCandidates(drive: string): string[] {
  const root = normalizeDriveRoot(drive)
  return [
    path.join(root, 'acgpower', 'cache', 'gbf', 'https'),
    path.join(root, 'ACGPower', 'cache', 'gbf', 'https'),
    path.join(root, 'Program Files', 'acgpower', 'cache', 'gbf', 'https'),
    path.join(root, 'Program Files', 'ACGPower', 'cache', 'gbf', 'https'),
    path.join(root, 'Program Files (x86)', 'acgpower', 'cache', 'gbf', 'https'),
    path.join(root, 'Program Files (x86)', 'ACGPower', 'cache', 'gbf', 'https'),
    path.join(root, 'GBF-Accelerator', 'cache', 'gbf', 'https'),
  ]
}

function buildEnvHeuristicCandidates(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
): string[] {
  const candidates: string[] = []
  if (platform === 'win32') {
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
        path.join(home, 'Library', 'Application Support', 'GBF_Accelerator', 'cache', 'gbf', 'https'),
        path.join(home, 'Library', 'Application Support', 'ACGPower', 'cache', 'gbf'),
        path.join(home, '.local', 'share', 'GBF-Accelerator', 'cache', 'gbf', 'https'),
      )
    }
  }
  return candidates
}

function pickBestMtimePath(candidates: string[], mtimes: Array<number | null>): string | null {
  let bestPath: string | null = null
  let bestMtime = -1
  for (let i = 0; i < candidates.length; i += 1) {
    const mtime = mtimes[i]
    if (mtime !== null && (bestPath === null || mtime > bestMtime)) {
      bestPath = candidates[i]
      bestMtime = mtime
    }
  }
  return bestPath
}

function scanHeuristicCacheDirs(options: DiscoveryOptions, fsImpl: FsLike): string | null {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const useCache = !options.fs && !options.drives
  const cacheKey = useCache ? getHeuristicCacheKey(platform, env) : ''

  if (useCache && heuristicScanCache && heuristicScanCache.key === cacheKey && Date.now() < heuristicScanCache.expiresAt) {
    return heuristicScanCache.value
  }

  const candidates: string[] = []
  if (platform === 'win32') {
    const drives = options.drives ?? DEFAULT_DRIVES
    for (const drive of drives) {
      const root = normalizeDriveRoot(drive)
      // Skip non-mounted drives before probing subdirectories
      if (!isDir(fsImpl, root)) continue
      candidates.push(...buildDriveSubdirCandidates(drive))
    }
  }
  candidates.push(...buildEnvHeuristicCandidates(platform, env))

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

  if (useCache) {
    heuristicScanCache = {
      key: cacheKey,
      value: bestPath,
      expiresAt: Date.now() + HEURISTIC_CACHE_TTL_MS,
    }
  }
  return bestPath
}

async function scanHeuristicCacheDirsAsync(options: DiscoveryOptions): Promise<string | null> {
  if (options.fs) {
    return scanHeuristicCacheDirs(options, options.fs)
  }

  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const useCache = !options.drives
  const cacheKey = useCache ? getHeuristicCacheKey(platform, env) : ''

  if (useCache && heuristicScanCache && heuristicScanCache.key === cacheKey && Date.now() < heuristicScanCache.expiresAt) {
    return heuristicScanCache.value
  }

  const candidates: string[] = []
  if (platform === 'win32') {
    const drives = options.drives ?? DEFAULT_DRIVES
    if (drives.length > 0) {
      const mountedFlags = await Promise.all(
        drives.map((drive) => isDirAsync(normalizeDriveRoot(drive))),
      )
      for (let i = 0; i < drives.length; i += 1) {
        if (mountedFlags[i]) {
          candidates.push(...buildDriveSubdirCandidates(drives[i]))
        }
      }
    }
  }
  candidates.push(...buildEnvHeuristicCandidates(platform, env))

  const mtimes = await Promise.all(
    candidates.map((dir) => getDirMtimeAsync(path.join(dir, 'assets'))),
  )
  const bestPath = pickBestMtimePath(candidates, mtimes)

  if (useCache) {
    heuristicScanCache = {
      key: cacheKey,
      value: bestPath,
      expiresAt: Date.now() + HEURISTIC_CACHE_TTL_MS,
    }
  }
  return bestPath
}

function buildDefaults(
  userDataDir: string,
  binaryPath: string | null,
  sibling: { path: string; cfg: GoConfigJson } | null,
): EngineBootstrapConfig {
  return {
    binaryPath,
    cacheDir: path.join(userDataDir, 'cache', 'gbf', 'https'),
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
}

export function discoverEngineBootstrapConfig(options: DiscoveryOptions): EngineBootstrapConfig {
  const fsImpl = options.fs ?? fs
  const env = options.env ?? process.env
  const binaryPath = findGoBinary(options, fsImpl)
  const sibling = readSiblingGoConfig(binaryPath, fsImpl)
  const defaults = buildDefaults(options.userDataDir, binaryPath, sibling)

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
  const siblingCacheDir = typeof sibling?.cfg.cache_dir === 'string' ? sibling.cfg.cache_dir.trim() : ''
  if (sibling && siblingCacheDir) {
    const baseForRelative = path.dirname(sibling.path)
    const rawCache = path.isAbsolute(siblingCacheDir)
      ? siblingCacheDir
      : path.resolve(baseForRelative, siblingCacheDir)
    const normalized = normalizeCacheDir(rawCache, fsImpl)
    if (hasValidAssetsRoot(fsImpl, normalized) || path.isAbsolute(siblingCacheDir)) {
      return {
        ...defaults,
        cacheDir: normalized,
        cacheSource: `inherited:${sibling.path}`,
      }
    }
  }

  // 3. Heuristic scan across drives / standard AppData locations
  if (!options.skipHeuristicScan) {
    const scanned = scanHeuristicCacheDirs(options, fsImpl)
    if (scanned) {
      return {
        ...defaults,
        cacheDir: scanned,
        cacheSource: 'heuristic-scan',
      }
    }
  }

  // 4. Fallback to isolated userData directory
  return defaults
}

/**
 * Non-blocking async variant of `discoverEngineBootstrapConfig` using parallel
 * `fs.promises` probes so startup does not block the main thread on drive enumeration.
 */
export async function discoverEngineBootstrapConfigAsync(
  options: DiscoveryOptions,
): Promise<EngineBootstrapConfig> {
  if (options.fs) {
    return discoverEngineBootstrapConfig(options)
  }

  const env = options.env ?? process.env
  const binaryPath = await findGoBinaryAsync(options)
  const sibling = await readSiblingGoConfigAsync(binaryPath)
  const defaults = buildDefaults(options.userDataDir, binaryPath, sibling)

  // 1. Environment variable override
  const envCache = env.GBF_CACHE_DIR?.trim()
  if (envCache) {
    return {
      ...defaults,
      cacheDir: await normalizeCacheDirAsync(envCache),
      cacheSource: 'env:GBF_CACHE_DIR',
    }
  }

  // 2. Sibling Go Accelerator config.json inheritance
  const siblingCacheDir = typeof sibling?.cfg.cache_dir === 'string' ? sibling.cfg.cache_dir.trim() : ''
  if (sibling && siblingCacheDir) {
    const baseForRelative = path.dirname(sibling.path)
    const rawCache = path.isAbsolute(siblingCacheDir)
      ? siblingCacheDir
      : path.resolve(baseForRelative, siblingCacheDir)
    const normalized = await normalizeCacheDirAsync(rawCache)
    if ((await isDirAsync(path.join(normalized, 'assets'))) || path.isAbsolute(siblingCacheDir)) {
      return {
        ...defaults,
        cacheDir: normalized,
        cacheSource: `inherited:${sibling.path}`,
      }
    }
  }

  // 3. Heuristic scan across mounted drives / standard AppData locations
  if (!options.skipHeuristicScan) {
    const scanned = await scanHeuristicCacheDirsAsync(options)
    if (scanned) {
      return {
        ...defaults,
        cacheDir: scanned,
        cacheSource: 'heuristic-scan',
      }
    }
  }

  // 4. Fallback to isolated userData directory
  return defaults
}
