import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearCacheDiscoveryCache,
  discoverEngineBootstrapConfig,
  discoverEngineBootstrapConfigAsync,
  normalizeCacheDir,
} from '@main/cacheDiscovery'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('cacheDiscovery', () => {
  it('normalizes cache directory variants identically to Go NormalizeCacheDir', () => {
    const root = makeTempDir('gbf-norm-')
    const httpsDir = path.join(root, 'acgpower', 'cache', 'gbf', 'https')
    const assetsDir = path.join(httpsDir, 'assets')
    fs.mkdirSync(assetsDir, { recursive: true })

    expect(normalizeCacheDir(assetsDir)).toBe(httpsDir)
    expect(normalizeCacheDir(httpsDir)).toBe(httpsDir)
    expect(normalizeCacheDir(path.join(root, 'acgpower', 'cache', 'gbf'))).toBe(httpsDir)
    expect(normalizeCacheDir(path.join(root, 'acgpower', 'cache'))).toBe(httpsDir)
    expect(normalizeCacheDir(path.join(root, 'acgpower'))).toBe(httpsDir)
  })

  it('normalizes empty ACGPower roots/subpaths and preserves Mac & standard cache layouts', async () => {
    const root = makeTempDir('gbf-norm-foolproof-')
    const acgpRoot = path.join(root, 'Program Files', 'Acgpower')
    const acgpCache = path.join(acgpRoot, 'cache')
    const acgpGbf = path.join(acgpCache, 'gbf')
    const wantHttps = path.join(acgpGbf, 'https')
    fs.mkdirSync(acgpRoot, { recursive: true })

    for (const raw of [
      acgpRoot,
      `${acgpRoot}${path.sep}`,
      acgpCache,
      `${acgpCache}${path.sep}`,
      acgpGbf,
      `${acgpGbf}${path.sep}`,
    ]) {
      expect(normalizeCacheDir(raw)).toBe(wantHttps)
      const envDisc = await discoverEngineBootstrapConfigAsync({
        userDataDir: path.join(root, 'userdata'),
        platform: 'win32',
        env: { GBF_CACHE_DIR: raw },
        drives: [],
        skipHeuristicScan: true,
      })
      expect(envDisc.cacheDir).toBe(wantHttps)
    }

    const renamed = path.join(root, 'Games', 'ACGP')
    fs.mkdirSync(renamed, { recursive: true })
    fs.writeFileSync(path.join(renamed, 'acgpower.exe'), 'stub')
    const renamedHttps = path.join(renamed, 'cache', 'gbf', 'https')
    expect(normalizeCacheDir(renamed)).toBe(renamedHttps)
    expect(normalizeCacheDir(path.join(renamed, 'cache'))).toBe(renamedHttps)

    const macAcgp = path.join(root, 'ACGPower-Mac')
    const macGbf = path.join(macAcgp, 'cache', 'gbf')
    fs.mkdirSync(path.join(macGbf, 'assets'), { recursive: true })
    expect(normalizeCacheDir(macAcgp)).toBe(macGbf)
    expect(normalizeCacheDir(path.join(macAcgp, 'cache'))).toBe(macGbf)
    expect(normalizeCacheDir(macGbf)).toBe(macGbf)

    const stdCache = path.join(root, 'Library', 'Application Support', 'GBF-Accelerator', 'cache')
    fs.mkdirSync(stdCache, { recursive: true })
    expect(normalizeCacheDir(stdCache)).toBe(stdCache)
    fs.writeFileSync(path.join(stdCache, '.gbf_cache'), 'GBF-Accelerator Cache Root\n')
    expect(normalizeCacheDir(stdCache)).toBe(stdCache)
    const stdDisc = await discoverEngineBootstrapConfigAsync({
      userDataDir: path.join(root, 'userdata2'),
      platform: 'darwin',
      env: { GBF_CACHE_DIR: stdCache },
      skipHeuristicScan: true,
    })
    expect(stdDisc.cacheDir).toBe(stdCache)
  })

  it('inherits cache_dir and upstream_proxy from sibling Go config.json', () => {
    const root = makeTempDir('gbf-inherit-')
    const userDataDir = path.join(root, 'userdata')
    const binDir = path.join(root, 'go-app', 'bin')
    const sharedAssets = path.join(root, 'shared_acg', 'cache', 'gbf', 'https', 'assets')
    fs.mkdirSync(binDir, { recursive: true })
    fs.mkdirSync(sharedAssets, { recursive: true })

    const fakeBin = path.join(binDir, 'GBF_Accelerator.exe')
    fs.writeFileSync(fakeBin, 'stub')
    fs.writeFileSync(
      path.join(binDir, 'config.json'),
      JSON.stringify({
        cache_dir: path.join(root, 'shared_acg', 'cache', 'gbf', 'https'),
        upstream_proxy: 'socks5://127.0.0.1:7897',
        shimakaze_mode: true,
      }),
    )

    const result = discoverEngineBootstrapConfig({
      userDataDir,
      platform: 'win32',
      env: { GBF_ACCELERATOR_BIN: fakeBin },
      drives: [],
    })

    expect(result.binaryPath).toBe(fakeBin)
    expect(result.cacheDir).toBe(path.join(root, 'shared_acg', 'cache', 'gbf', 'https'))
    expect(result.upstreamProxy).toBe('socks5://127.0.0.1:7897')
    expect(result.shimakazeMode).toBe(true)
    expect(result.cacheSource).toContain('inherited:')
  })

  it('prioritizes GBF_CACHE_DIR env override over sibling config', () => {
    const root = makeTempDir('gbf-env-')
    const userDataDir = path.join(root, 'userdata')
    const envCache = path.join(root, 'override', 'https')
    fs.mkdirSync(path.join(envCache, 'assets'), { recursive: true })

    const result = discoverEngineBootstrapConfig({
      userDataDir,
      platform: 'win32',
      env: { GBF_CACHE_DIR: envCache },
      drives: [],
    })

    expect(result.cacheDir).toBe(envCache)
    expect(result.cacheSource).toBe('env:GBF_CACHE_DIR')
  })

  it('scans heuristic drive paths when no env override or sibling config exists', () => {
    const root = makeTempDir('gbf-scan-')
    const userDataDir = path.join(root, 'userdata')
    const fakeDrive = path.join(root, 'driveD')
    const assetsDir = path.join(fakeDrive, 'acgpower', 'cache', 'gbf', 'https', 'assets')
    fs.mkdirSync(assetsDir, { recursive: true })

    const result = discoverEngineBootstrapConfig({
      userDataDir,
      platform: 'win32',
      env: {},
      drives: [fakeDrive],
      devBinaryPaths: [],
    })

    expect(result.cacheDir).toBe(path.join(fakeDrive, 'acgpower', 'cache', 'gbf', 'https'))
    expect(result.cacheSource).toBe('heuristic-scan')
  })

  it('scans Program Files ACGPower heuristic drive paths on Windows', () => {
    const root = makeTempDir('gbf-scan-pf-')
    const userDataDir = path.join(root, 'userdata')
    const fakeDrive = path.join(root, 'driveD')
    const assetsDir = path.join(fakeDrive, 'Program Files', 'ACGPower', 'cache', 'gbf', 'https', 'assets')
    fs.mkdirSync(assetsDir, { recursive: true })

    const result = discoverEngineBootstrapConfig({
      userDataDir,
      platform: 'win32',
      env: {},
      drives: [fakeDrive],
      devBinaryPaths: [],
    })

    expect(result.cacheDir.toLowerCase()).toBe(
      path.join(fakeDrive, 'Program Files', 'ACGPower', 'cache', 'gbf', 'https').toLowerCase(),
    )
    expect(result.cacheSource).toBe('heuristic-scan')
  })

  it('falls back to userData cache directory when no existing cache is found', () => {
    const root = makeTempDir('gbf-fallback-')
    const userDataDir = path.join(root, 'userdata')

    const result = discoverEngineBootstrapConfig({
      userDataDir,
      platform: 'win32',
      env: {},
      drives: [path.join(root, 'empty-drive')],
      devBinaryPaths: [],
    })

    expect(result.cacheDir).toBe(path.join(userDataDir, 'cache', 'gbf', 'https'))
    expect(result.cacheSource).toBe('default-userdata')
  })

  it('discovers bundled binary from resourcesPath or appRootDir/resources/engine and supports Chrome fallbacks', () => {
    const root = makeTempDir('gbf-bundled-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const devFallbackBin = path.join(appRootDir, 'resources', 'engine', 'GBF_Accelerator.exe')
    fs.mkdirSync(path.dirname(devFallbackBin), { recursive: true })
    fs.writeFileSync(devFallbackBin, 'stub-legacy')

    const fallbackResult = discoverEngineBootstrapConfig({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
    })
    expect(fallbackResult.binaryPath).toBe(devFallbackBin)

    const devGoogleChromeBin = path.join(appRootDir, 'resources', 'engine', 'Google Chrome.exe')
    fs.writeFileSync(devGoogleChromeBin, 'stub-google-chrome')
    const googleChromeFallbackResult = discoverEngineBootstrapConfig({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
    })
    expect(googleChromeFallbackResult.binaryPath).toBe(devGoogleChromeBin)

    const devChromeBin = path.join(appRootDir, 'resources', 'engine', 'Chrome.exe')
    fs.writeFileSync(devChromeBin, 'stub-chrome')
    const devResult = discoverEngineBootstrapConfig({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
    })
    expect(devResult.binaryPath).toBe(devChromeBin)

    const resourcesPath = path.join(root, 'packaged-resources')
    const pkgEngineBin = path.join(resourcesPath, 'engine', 'Chrome.exe')
    fs.mkdirSync(path.dirname(pkgEngineBin), { recursive: true })
    fs.writeFileSync(pkgEngineBin, 'stub-pkg')

    const pkgResult = discoverEngineBootstrapConfig({
      userDataDir,
      resourcesPath,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
    })
    expect(pkgResult.binaryPath).toBe(pkgEngineBin)
  })

  it('recognizes chrome, Google Chrome, and GBF_Accelerator fallback names on POSIX platforms', () => {
    const root = makeTempDir('gbf-posix-bin-')
    const userDataDir = path.join(root, 'userdata')
    const resourcesPath = path.join(root, 'resources')
    const engineDir = path.join(resourcesPath, 'engine')
    fs.mkdirSync(engineDir, { recursive: true })

    const fallbackGoogleChrome = path.join(engineDir, 'Google Chrome')
    fs.writeFileSync(fallbackGoogleChrome, 'stub-google-chrome')
    expect(
      discoverEngineBootstrapConfig({
        userDataDir,
        resourcesPath,
        platform: 'darwin',
        env: {},
        drives: [],
      }).binaryPath,
    ).toBe(fallbackGoogleChrome)

    const preferred = path.join(engineDir, 'Chrome')
    fs.writeFileSync(preferred, 'stub-chrome')
    expect(
      discoverEngineBootstrapConfig({
        userDataDir,
        resourcesPath,
        platform: 'darwin',
        env: {},
        drives: [],
      }).binaryPath,
    ).toBe(preferred)
  })

  it('discovers binary and newest heuristic cache asynchronously and honors skipHeuristicScan', async () => {
    clearCacheDiscoveryCache()
    const root = makeTempDir('gbf-async-disc-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', 'Chrome.exe')
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub-chrome')

    const driveOld = path.join(root, 'driveOld')
    const driveNew = path.join(root, 'driveNew')
    const oldAssets = path.join(driveOld, 'acgpower', 'cache', 'gbf', 'https', 'assets')
    const newAssets = path.join(driveNew, 'GBF-Accelerator', 'cache', 'gbf', 'https', 'assets')
    fs.mkdirSync(oldAssets, { recursive: true })
    fs.mkdirSync(newAssets, { recursive: true })
    fs.utimesSync(oldAssets, new Date(1_700_000_000_000), new Date(1_700_000_000_000))
    fs.utimesSync(newAssets, new Date(1_700_000_100_000), new Date(1_700_000_100_000))

    const discovered = await discoverEngineBootstrapConfigAsync({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [driveOld, driveNew, path.join(root, 'missingDrive')],
    })
    expect(discovered.binaryPath).toBe(binPath)
    expect(discovered.cacheDir).toBe(path.join(driveNew, 'GBF-Accelerator', 'cache', 'gbf', 'https'))
    expect(discovered.cacheSource).toBe('heuristic-scan')

    const skipped = await discoverEngineBootstrapConfigAsync({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [driveOld, driveNew],
      skipHeuristicScan: true,
    })
    expect(skipped.binaryPath).toBe(binPath)
    expect(skipped.cacheDir).toBe(path.join(userDataDir, 'cache', 'gbf', 'https'))
    expect(skipped.cacheSource).toBe('default-userdata')
  })

  it('discovers macOS Application Support cache under both GBF-Accelerator and GBF_Accelerator', () => {
    clearCacheDiscoveryCache()
    const root = makeTempDir('gbf-mac-cache-')
    const userDataDir = path.join(root, 'userdata')
    const fakeHome = path.join(root, 'home')
    const underscoreCache = path.join(
      fakeHome,
      'Library',
      'Application Support',
      'GBF_Accelerator',
      'cache',
      'gbf',
      'https',
    )
    fs.mkdirSync(path.join(underscoreCache, 'assets'), { recursive: true })

    const discovered = discoverEngineBootstrapConfig({
      userDataDir,
      platform: 'darwin',
      env: { HOME: fakeHome },
    })
    expect(discovered.cacheDir).toBe(underscoreCache)
    expect(discovered.cacheSource).toBe('heuristic-scan')
  })

  it('ignores null or non-object sibling config.json without crashing', async () => {
    clearCacheDiscoveryCache()
    const root = makeTempDir('gbf-null-cfg-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const binPath = path.join(appRootDir, 'resources', 'engine', 'Chrome.exe')
    fs.mkdirSync(path.dirname(binPath), { recursive: true })
    fs.writeFileSync(binPath, 'stub-chrome')
    fs.writeFileSync(path.join(path.dirname(binPath), 'config.json'), 'null', 'utf8')

    const syncRes = discoverEngineBootstrapConfig({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
      skipHeuristicScan: true,
    })
    expect(syncRes.cacheDir).toBe(path.join(userDataDir, 'cache', 'gbf', 'https'))
    expect(syncRes.upstreamProxy).toBe('auto')

    const asyncRes = await discoverEngineBootstrapConfigAsync({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
      skipHeuristicScan: true,
    })
    expect(asyncRes.cacheDir).toBe(path.join(userDataDir, 'cache', 'gbf', 'https'))
    expect(asyncRes.upstreamProxy).toBe('auto')
  })
})
