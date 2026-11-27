import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { discoverEngineBootstrapConfig, normalizeCacheDir } from '@main/cacheDiscovery'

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

  it('discovers bundled binary from resourcesPath or appRootDir/resources/engine without hardcoded paths', () => {
    const root = makeTempDir('gbf-bundled-')
    const userDataDir = path.join(root, 'userdata')
    const appRootDir = path.join(root, 'app')
    const devEngineBin = path.join(appRootDir, 'resources', 'engine', 'GBF_Accelerator.exe')
    fs.mkdirSync(path.dirname(devEngineBin), { recursive: true })
    fs.writeFileSync(devEngineBin, 'stub-dev')

    const devResult = discoverEngineBootstrapConfig({
      userDataDir,
      appRootDir,
      platform: 'win32',
      env: {},
      drives: [],
    })
    expect(devResult.binaryPath).toBe(devEngineBin)

    const resourcesPath = path.join(root, 'packaged-resources')
    const pkgEngineBin = path.join(resourcesPath, 'engine', 'GBF_Accelerator.exe')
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
})
