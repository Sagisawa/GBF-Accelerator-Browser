import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CacheDirMigrationService } from '@main/cacheDirMigration'
import type { CacheDirMigrationProgress, EngineInfo } from '@shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix = 'cache-migration-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function seedInstallDirWithCache(installDir: string): void {
  // Simulated browser program files that must NEVER be touched
  fs.mkdirSync(path.join(installDir, 'resources'), { recursive: true })
  fs.mkdirSync(path.join(installDir, 'locales'), { recursive: true })
  fs.writeFileSync(path.join(installDir, 'GBF Accelerator Browser.exe'), 'exe-binary', 'utf8')
  fs.writeFileSync(
    path.join(installDir, 'Uninstall GBF Accelerator Browser.exe'),
    'uninstaller',
    'utf8',
  )
  fs.writeFileSync(path.join(installDir, 'resources', 'app.asar'), 'asar-data', 'utf8')
  fs.writeFileSync(path.join(installDir, 'locales', 'zh-CN.pak'), 'pak-data', 'utf8')

  // Simulated whitelisted GBF cache entries mixed into installDir
  fs.mkdirSync(path.join(installDir, 'assets', 'img'), { recursive: true })
  fs.mkdirSync(path.join(installDir, 'assets', 'empty-sub'), { recursive: true })
  fs.mkdirSync(path.join(installDir, 'hosts'), { recursive: true })
  fs.writeFileSync(path.join(installDir, 'assets', 'img', 'sprite.png'), 'png-bytes-1234', 'utf8')
  fs.writeFileSync(path.join(installDir, 'hosts', 'host.json'), '{"ok":true}', 'utf8')
  fs.writeFileSync(path.join(installDir, '.gbf_cache'), 'marker', 'utf8')
  fs.writeFileSync(path.join(installDir, '.gbf_meta_index.v1'), 'meta-index-payload', 'utf8')
  fs.writeFileSync(path.join(installDir, '.gbf_meta_index.v1.tmp'), 'stale-tmp', 'utf8')
}

function createFakeEngine(initialCacheDir: string, mode: EngineInfo['mode'] = 'spawned') {
  const calls: string[] = []
  const info: EngineInfo = {
    mode,
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: null,
    baseDir: '',
    detectedCacheDir: initialCacheDir,
    cacheSource: 'persisted-config',
    caFingerprint256: 'fp-old',
    error: null,
  }
  const engineManager = {
    getInfo: () => ({ ...info }),
    stop: vi.fn(async () => {
      calls.push('stop')
    }),
    start: vi.fn(async () => {
      calls.push('start')
      return { ...info }
    }),
    updateDetectedCacheDir: vi.fn((next: string) => {
      info.detectedCacheDir = next
    }),
  }
  return { info, calls, engineManager }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('CacheDirMigrationService', () => {
  it('migrates only whitelisted cache items atomically on same volume and leaves app binaries untouched', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'safe-cache')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir, ram_cache_max_mb: 512 }),
      'utf8',
    )

    const { calls, engineManager } = createFakeEngine(installDir)
    const restartedSpy = vi.fn(async () => {
      calls.push('restarted')
    })
    const progressEvents: CacheDirMigrationProgress[] = []

    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: () => null,
      onEngineRestarted: restartedSpy,
      onProgress: (p) => progressEvents.push(p),
      isSameVolumeFn: async () => true,
    })

    const preview = await svc.preview(targetDir)
    expect(preview.ok).toBe(true)
    expect(preview.canMigrate).toBe(true)
    expect(preview.sameVolume).toBe(true)
    expect(preview.targetHasExistingCache).toBe(false)
    expect(preview.entries).toEqual(['assets', 'hosts', '.gbf_cache', '.gbf_meta_index.v1'])
    expect(preview.totalFiles).toBe(4)

    const opendirSpy = vi.spyOn(fs.promises, 'opendir')
    const result = await svc.migrate({ targetDir, mode: 'migrate' })
    // Same-volume atomic move must NOT redundantly walk subdirectories inside `assets/`
    expect(opendirSpy).not.toHaveBeenCalled()
    opendirSpy.mockRestore()
    expect(result).toMatchObject({
      ok: true,
      mode: 'migrate',
      newDir: targetDir,
      movedItems: ['assets', 'hosts', '.gbf_cache', '.gbf_meta_index.v1'],
      cleanupWarning: null,
    })

    // Strict lifecycle ordering: stop -> start -> onEngineRestarted
    expect(calls).toEqual(['stop', 'start', 'restarted'])
    expect(engineManager.updateDetectedCacheDir).toHaveBeenCalledWith(targetDir)

    // Whitelisted cache items moved cleanly to targetDir
    expect(fs.readFileSync(path.join(targetDir, 'assets', 'img', 'sprite.png'), 'utf8')).toBe(
      'png-bytes-1234',
    )
    expect(fs.existsSync(path.join(targetDir, 'assets', 'empty-sub'))).toBe(true)
    expect(fs.readFileSync(path.join(targetDir, 'hosts', 'host.json'), 'utf8')).toBe('{"ok":true}')
    expect(fs.existsSync(path.join(targetDir, '.gbf_cache'))).toBe(true)
    expect(fs.existsSync(path.join(targetDir, '.gbf_meta_index.v1'))).toBe(true)

    // Source whitelist entries and stale tmp are gone, while ALL app files remain untouched
    expect(fs.existsSync(path.join(installDir, 'assets'))).toBe(false)
    expect(fs.existsSync(path.join(installDir, 'hosts'))).toBe(false)
    expect(fs.existsSync(path.join(installDir, '.gbf_cache'))).toBe(false)
    expect(fs.existsSync(path.join(installDir, '.gbf_meta_index.v1'))).toBe(false)
    expect(fs.existsSync(path.join(installDir, '.gbf_meta_index.v1.tmp'))).toBe(false)
    expect(fs.readFileSync(path.join(installDir, 'GBF Accelerator Browser.exe'), 'utf8')).toBe(
      'exe-binary',
    )
    expect(fs.readFileSync(path.join(installDir, 'resources', 'app.asar'), 'utf8')).toBe(
      'asar-data',
    )
    expect(fs.readFileSync(path.join(installDir, 'locales', 'zh-CN.pak'), 'utf8')).toBe('pak-data')
    expect(fs.existsSync(path.join(installDir, 'Uninstall GBF Accelerator Browser.exe'))).toBe(true)

    // Engine config preserved unrelated keys and updated cache_dir atomically
    const cfg = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'engine', 'config.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(cfg).toMatchObject({ cache_dir: targetDir, ram_cache_max_mb: 512 })
    expect(progressEvents.at(-1)?.phase).toBe('done')
  })

  it('copies across volumes with progress, restarts engine before deleting source, and handles EXDEV fallback', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'other-drive-cache')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir }),
      'utf8',
    )

    let sourceStillPresentDuringRestart = false
    const { engineManager } = createFakeEngine(installDir)
    engineManager.start.mockImplementation(async () => {
      sourceStillPresentDuringRestart = fs.existsSync(path.join(installDir, 'assets', 'img', 'sprite.png'))
      return engineManager.getInfo()
    })
    const phases: string[] = []

    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => false,
      getAvailableDiskBytes: async () => 500 * 1024 * 1024,
      onProgress: (p) => phases.push(p.phase),
    })

    const res = await svc.migrate({ targetDir, mode: 'migrate' })
    expect(res.ok).toBe(true)
    // Safety invariant: source files are NOT deleted until AFTER the restarted engine is live
    expect(sourceStillPresentDuringRestart).toBe(true)
    expect(phases).toContain('copying')
    expect(phases).toContain('restarting-engine')
    expect(phases).toContain('cleaning-source')
    expect(fs.readFileSync(path.join(targetDir, 'assets', 'img', 'sprite.png'), 'utf8')).toBe(
      'png-bytes-1234',
    )
    expect(fs.existsSync(path.join(targetDir, 'assets', 'empty-sub'))).toBe(true)
    expect(fs.existsSync(path.join(installDir, 'assets'))).toBe(false)
    expect(fs.existsSync(path.join(installDir, 'GBF Accelerator Browser.exe'))).toBe(true)
  })

  it('detects target conflict, supports overwrite, and rolls back losslessly on failure', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'existing-cache')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(targetDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(targetDir, 'assets', 'old.png'), 'old-target-file', 'utf8')
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir }),
      'utf8',
    )

    const { engineManager } = createFakeEngine(installDir)
    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => true,
    })

    // 1. Default migrate mode refuses to overwrite existing cache
    const conflictRes = await svc.migrate({ targetDir, mode: 'migrate' })
    expect(conflictRes).toMatchObject({ ok: false, conflict: true })
    expect(fs.readFileSync(path.join(targetDir, 'assets', 'old.png'), 'utf8')).toBe(
      'old-target-file',
    )

    // 2. Simulated engine restart failure during overwrite must restore BOTH source and original target
    engineManager.start.mockRejectedValueOnce(new Error('sidecar failed to boot'))
    const failedOverwrite = await svc.migrate({ targetDir, mode: 'overwrite' })
    expect(failedOverwrite.ok).toBe(false)
    expect(fs.readFileSync(path.join(installDir, 'assets', 'img', 'sprite.png'), 'utf8')).toBe(
      'png-bytes-1234',
    )
    expect(fs.readFileSync(path.join(targetDir, 'assets', 'old.png'), 'utf8')).toBe(
      'old-target-file',
    )
    const restoredCfg = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'engine', 'config.json'), 'utf8'),
    ) as { cache_dir?: string }
    expect(restoredCfg.cache_dir).toBe(installDir)

    // 3. Successful overwrite replaces target cleanly and removes backup dir
    const okOverwrite = await svc.migrate({ targetDir, mode: 'overwrite' })
    expect(okOverwrite.ok).toBe(true)
    expect(fs.existsSync(path.join(targetDir, 'assets', 'old.png'))).toBe(false)
    expect(fs.readFileSync(path.join(targetDir, 'assets', 'img', 'sprite.png'), 'utf8')).toBe(
      'png-bytes-1234',
    )
    expect(
      fs.readdirSync(targetDir).some((name) => name.startsWith('.gbf-migrate-backup-')),
    ).toBe(false)
  })

  it('cancels mid-migration cleanly, preserves source files, removes partial target copies, and restarts engine', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'cancel-target')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir }),
      'utf8',
    )

    const { engineManager } = createFakeEngine(installDir)
    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => false,
      getAvailableDiskBytes: async () => 500 * 1024 * 1024,
    })
    engineManager.stop.mockImplementation(async () => {
      svc.cancel()
    })

    const res = await svc.migrate({ targetDir, mode: 'migrate' })
    expect(res).toMatchObject({ ok: false, cancelled: true })
    expect(fs.existsSync(path.join(installDir, 'assets', 'img', 'sprite.png'))).toBe(true)
    expect(fs.existsSync(path.join(targetDir, 'assets'))).toBe(false)
    expect(engineManager.start).toHaveBeenCalledTimes(1)
  })

  it('rejects risky targets, nested paths, insufficient space, attached mode, and empty sources in preview', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const safeTarget = path.join(root, 'safe-target')
    seedInstallDirWithCache(installDir)

    const { engineManager } = createFakeEngine(installDir)
    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: (dir) =>
        dir.includes('blocked-install')
          ? {
              kind: 'inside-nsis-install-dir',
              installDir: 'D:\\GBF Accelerator Browser',
              recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF\\cache\\gbf\\https',
            }
          : null,
      isSameVolumeFn: async () => false,
      getAvailableDiskBytes: async () => 1024,
    })

    expect(await svc.preview(path.join(root, 'blocked-install'))).toMatchObject({
      ok: false,
      canMigrate: false,
      reasonCode: 'TARGET_RISKY',
      validationCode: 'ERR_CACHE_DIR_IN_INSTALL_DIR',
    })
    expect(await svc.preview(installDir)).toMatchObject({
      ok: false,
      canMigrate: false,
      reasonCode: 'SAME_DIRECTORY',
    })
    expect(await svc.preview(path.join(installDir, 'sub-target'))).toMatchObject({
      ok: false,
      canMigrate: false,
      reasonCode: 'TARGET_INSIDE_SOURCE',
    })
    expect(await svc.preview(root)).toMatchObject({
      ok: false,
      canMigrate: false,
      reasonCode: 'SOURCE_INSIDE_TARGET',
    })
    expect(await svc.preview(safeTarget)).toMatchObject({
      ok: false,
      canMigrate: false,
      reasonCode: 'INSUFFICIENT_DISK_SPACE',
    })

    // External attached engine cannot stop/migrate automatically
    const attached = createFakeEngine(installDir, 'attached')
    const attachedSvc = new CacheDirMigrationService({
      userDataDir,
      engineManager: attached.engineManager,
      assessCacheDirRisk: () => null,
    })
    expect(await attachedSvc.preview(safeTarget)).toMatchObject({
      ok: true,
      canMigrate: false,
      reasonCode: 'ENGINE_NOT_SPAWNED',
    })

    // Empty source dir reports NOTHING_TO_MIGRATE
    const emptySource = path.join(root, 'empty-install')
    fs.mkdirSync(emptySource, { recursive: true })
    const emptyEngine = createFakeEngine(emptySource)
    const emptySvc = new CacheDirMigrationService({
      userDataDir,
      engineManager: emptyEngine.engineManager,
      assessCacheDirRisk: () => null,
    })
    expect(await emptySvc.preview(safeTarget)).toMatchObject({
      ok: true,
      canMigrate: false,
      reasonCode: 'NOTHING_TO_MIGRATE',
    })
  })

  it('rejects drive roots, UNC roots, and POSIX root even though validateCacheDirReadWrite skips roots', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    seedInstallDirWithCache(installDir)
    const { engineManager } = createFakeEngine(installDir)

    const winSvc = new CacheDirMigrationService({
      userDataDir,
      platform: 'win32',
      engineManager,
      assessCacheDirRisk: () => null,
    })
    expect(await winSvc.preview('D:\\')).toMatchObject({
      ok: false,
      canMigrate: false,
      validationCode: 'ERR_DRIVE_ROOT',
    })
    expect(await winSvc.preview('\\\\fileserver\\share')).toMatchObject({
      ok: false,
      canMigrate: false,
      validationCode: 'ERR_UNC_ROOT',
    })
    expect(await winSvc.migrate({ targetDir: 'D:\\', mode: 'migrate' })).toMatchObject({
      ok: false,
      validationCode: 'ERR_DRIVE_ROOT',
    })
    expect(engineManager.stop).not.toHaveBeenCalled()

    const posixSvc = new CacheDirMigrationService({
      userDataDir,
      platform: 'darwin',
      engineManager,
      assessCacheDirRisk: () => null,
    })
    expect(await posixSvc.preview('/')).toMatchObject({
      ok: false,
      canMigrate: false,
      validationCode: 'ERR_ROOT_DIRECTORY',
    })
  })

  it('rolls back losslessly when engineManager.start() resolves with non-spawned mode instead of throwing', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'safe-target')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir }),
      'utf8',
    )

    const { info, engineManager } = createFakeEngine(installDir)
    // Simulate engineManager.start() resolving to 'unavailable' on forward restart
    engineManager.start.mockResolvedValueOnce({
      ...info,
      mode: 'unavailable',
      error: 'binary missing',
    })

    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => false,
      getAvailableDiskBytes: async () => 500 * 1024 * 1024,
    })

    const res = await svc.migrate({ targetDir, mode: 'migrate' })
    expect(res.ok).toBe(false)
    // Source cache MUST remain untouched and partial target copies removed
    expect(fs.readFileSync(path.join(installDir, 'assets', 'img', 'sprite.png'), 'utf8')).toBe(
      'png-bytes-1234',
    )
    expect(fs.existsSync(path.join(targetDir, 'assets'))).toBe(false)
    const cfg = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'engine', 'config.json'), 'utf8'),
    ) as { cache_dir?: string }
    expect(cfg.cache_dir).toBe(installDir)
  })

  it('retries transient Windows EBUSY/EPERM rename locks and enforces free-space check on mid-loop EXDEV fallback', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'exdev-target')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir }),
      'utf8',
    )

    // 1. Mid-loop EXDEV on entry #2 when disk space is insufficient -> rolls back entry #1 cleanly
    const { engineManager: em1 } = createFakeEngine(installDir)
    let renameCalls = 0
    const svcExdevNoSpace = new CacheDirMigrationService({
      userDataDir,
      engineManager: em1,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => true,
      getAvailableDiskBytes: async () => 512,
      renameRetryDelaysMs: [1, 1],
      renameFn: async (src, dst) => {
        renameCalls += 1
        if (renameCalls === 2) {
          const err = new Error('cross-device link') as NodeJS.ErrnoException
          err.code = 'EXDEV'
          throw err
        }
        return fs.promises.rename(src, dst)
      },
    })
    const noSpaceRes = await svcExdevNoSpace.migrate({ targetDir, mode: 'migrate' })
    expect(noSpaceRes).toMatchObject({
      ok: false,
      code: 'INSUFFICIENT_DISK_SPACE',
      availableBytes: 512,
    })
    expect((noSpaceRes.requiredBytes ?? 0) > 0).toBe(true)
    expect(fs.existsSync(path.join(installDir, 'assets', 'img', 'sprite.png'))).toBe(true)
    expect(fs.existsSync(path.join(targetDir, 'assets'))).toBe(false)

    // 2. Transient EBUSY on first rename succeeds after bounded retry
    const { engineManager: em2 } = createFakeEngine(installDir)
    let ebusyRemaining = 2
    const svcRetry = new CacheDirMigrationService({
      userDataDir,
      engineManager: em2,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => true,
      renameRetryDelaysMs: [1, 1, 1],
      renameFn: async (src, dst) => {
        if (ebusyRemaining > 0) {
          ebusyRemaining -= 1
          const err = new Error('resource busy') as NodeJS.ErrnoException
          err.code = 'EBUSY'
          throw err
        }
        return fs.promises.rename(src, dst)
      },
    })
    const retryRes = await svcRetry.migrate({ targetDir, mode: 'migrate' })
    expect(retryRes.ok).toBe(true)
    expect(ebusyRemaining).toBe(0)
    expect(fs.readFileSync(path.join(targetDir, 'assets', 'img', 'sprite.png'), 'utf8')).toBe(
      'png-bytes-1234',
    )
  })

  it('dispose() cancels active migration and awaits rollback cleanup before resolving', async () => {
    const root = makeTempDir()
    const userDataDir = path.join(root, 'userdata')
    const installDir = path.join(root, 'install-app')
    const targetDir = path.join(root, 'dispose-target')
    seedInstallDirWithCache(installDir)
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({ cache_dir: installDir }),
      'utf8',
    )

    const { engineManager } = createFakeEngine(installDir)
    let releaseStop!: () => void
    const stopStarted = new Promise<void>((resolve) => {
      engineManager.stop.mockImplementation(async () => {
        resolve()
        await new Promise<void>((r) => {
          releaseStop = r
        })
      })
    })

    const svc = new CacheDirMigrationService({
      userDataDir,
      engineManager,
      assessCacheDirRisk: () => null,
      isSameVolumeFn: async () => false,
      getAvailableDiskBytes: async () => 500 * 1024 * 1024,
    })

    const migratePromise = svc.migrate({ targetDir, mode: 'migrate' })
    await stopStarted
    expect(svc.isRunning()).toBe(true)

    const disposePromise = svc.dispose(2000)
    releaseStop()
    await disposePromise

    expect(svc.isRunning()).toBe(false)
    const res = await migratePromise
    expect(res).toMatchObject({ ok: false, cancelled: true })
    // Rollback skipped restarting engine because service was disposed for shutdown
    expect(engineManager.start).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(installDir, 'assets', 'img', 'sprite.png'))).toBe(true)
  })
})
