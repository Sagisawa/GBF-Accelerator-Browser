import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAppSetPath, mockCrashReporterStart } = vi.hoisted(() => ({
  mockAppSetPath: vi.fn(),
  mockCrashReporterStart: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    setPath: mockAppSetPath,
  },
  crashReporter: {
    start: mockCrashReporterStart,
  },
}))

import {
  ACTIVE_DUMP_GRACE_MS,
  CRASH_DUMPS_DIR_NAME,
  CRASH_EVENT_PRUNE_COOLDOWN_MS,
  CRASH_EVENT_PRUNE_DELAY_MS,
  LocalCrashDumpController,
  MAX_CRASH_DUMP_AGE_MS,
  MAX_CRASH_DUMP_FILES,
  PERIODIC_PRUNE_INTERVAL_MS,
  STARTUP_PRUNE_DELAY_MS,
  countCrashDumpsSync,
  isCrashDumpTriggerReason,
  pruneCrashDumps,
  resolveCrashDumpsDir,
  shouldEnableLocalCrashReporter,
  startLocalCrashReporter,
  type CrashDumpStatLike,
} from '../../src/main/crashDumps'

const tempDirs: string[] = []

function makeTempDir(prefix = 'gbf-crash-dumps-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeTimedFile(filePath: string, content: string, mtimeMs: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf8')
  const seconds = mtimeMs / 1000
  fs.utimesSync(filePath, seconds, seconds)
}

function makeFakeStat(opts: {
  isDir?: boolean
  isFile?: boolean
  isSymlink?: boolean
  mtimeMs?: number
  size?: number
}): CrashDumpStatLike {
  return {
    isDirectory: () => Boolean(opts.isDir),
    isFile: () => Boolean(opts.isFile),
    isSymbolicLink: () => Boolean(opts.isSymlink),
    mtimeMs: opts.mtimeMs ?? 0,
    size: opts.size ?? 128,
  }
}

beforeEach(() => {
  mockAppSetPath.mockReset()
  mockCrashReporterStart.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort temp cleanup
    }
  }
})

describe('shouldEnableLocalCrashReporter & isCrashDumpTriggerReason', () => {
  it('recognizes crash exit reasons that may emit a minidump', () => {
    expect(isCrashDumpTriggerReason('crashed')).toBe(true)
    expect(isCrashDumpTriggerReason('oom')).toBe(true)
    expect(isCrashDumpTriggerReason('integrity-failure')).toBe(true)
    expect(isCrashDumpTriggerReason('clean-exit')).toBe(false)
    expect(isCrashDumpTriggerReason('killed')).toBe(false)
    expect(isCrashDumpTriggerReason('abnormal-exit')).toBe(false)
    expect(isCrashDumpTriggerReason('launch-failed')).toBe(false)
    expect(isCrashDumpTriggerReason('memory-eviction')).toBe(false)
  })

  it('follows packaged default and explicit env overrides with disable taking precedence', () => {
    expect(shouldEnableLocalCrashReporter({ isPackaged: true, env: {} })).toBe(true)
    expect(shouldEnableLocalCrashReporter({ isPackaged: false, env: {} })).toBe(false)
    expect(
      shouldEnableLocalCrashReporter({
        isPackaged: false,
        env: { GBF_ENABLE_CRASH_DUMPS: '1' },
      }),
    ).toBe(true)
    expect(
      shouldEnableLocalCrashReporter({
        isPackaged: true,
        env: { GBF_DISABLE_CRASH_DUMPS: '1' },
      }),
    ).toBe(false)
    expect(
      shouldEnableLocalCrashReporter({
        isPackaged: true,
        env: { GBF_ENABLE_CRASH_DUMPS: '1', GBF_DISABLE_CRASH_DUMPS: '1' },
      }),
    ).toBe(false)
    expect(
      shouldEnableLocalCrashReporter({
        isPackaged: false,
        env: { GBF_ENABLE_CRASH_DUMPS: 'true', GBF_DISABLE_CRASH_DUMPS: '0' },
      }),
    ).toBe(false)
  })
})

describe('resolveCrashDumpsDir & startLocalCrashReporter', () => {
  it('resolves portable and standard userData directories into CrashDumps', () => {
    const portableDir = path.join('D:', 'Games', 'GBF-Browser', 'data')
    expect(resolveCrashDumpsDir(portableDir)).toBe(path.join(portableDir, CRASH_DUMPS_DIR_NAME))

    const standardDir = path.join('/Users/tester/Library/Application Support/GBF')
    expect(resolveCrashDumpsDir(standardDir)).toBe(path.join(standardDir, CRASH_DUMPS_DIR_NAME))
  })

  it('creates directory, sets crashDumps path, and starts crashReporter strictly offline in order', () => {
    const callOrder: string[] = []
    const mkdirSync = vi.fn((dirPath: string, opts: { recursive: true }) => {
      callOrder.push(`mkdir:${dirPath}:${opts.recursive}`)
    })
    const setPath = vi.fn((name: 'crashDumps', dirPath: string) => {
      callOrder.push(`setPath:${name}:${dirPath}`)
    })
    const startCrashReporter = vi.fn((opts) => {
      callOrder.push('start')
      expect(opts.uploadToServer).toBe(false)
      expect('submitURL' in opts).toBe(false)
    })

    const portableData = path.join('D:', 'PortableApp', 'data')
    const result = startLocalCrashReporter({
      userDataDir: portableData,
      appVersion: '1.9.0',
      productName: 'GBF Accelerator Browser',
      platform: 'win32',
      arch: 'x64',
      isPortable: true,
      mkdirSync,
      setPath,
      startCrashReporter,
    })

    const expectedDir = path.join(portableData, CRASH_DUMPS_DIR_NAME)
    expect(result).toEqual({ ok: true, dirPath: expectedDir })
    expect(callOrder).toEqual([
      `mkdir:${expectedDir}:true`,
      `setPath:crashDumps:${expectedDir}`,
      'start',
    ])
    expect(startCrashReporter).toHaveBeenCalledWith({
      productName: 'GBF Accelerator Browser',
      uploadToServer: false,
      ignoreSystemCrashHandler: false,
      globalExtra: {
        appVersion: '1.9.0',
        platform: 'win32',
        arch: 'x64',
        portable: 'true',
      },
    })
  })

  it('wires default Electron app.setPath and crashReporter.start when DI overrides are omitted', () => {
    const tmpUserData = makeTempDir()
    const result = startLocalCrashReporter({
      userDataDir: tmpUserData,
      appVersion: '1.9.0',
    })
    const expectedDir = path.join(tmpUserData, CRASH_DUMPS_DIR_NAME)
    expect(result).toEqual({ ok: true, dirPath: expectedDir })
    expect(fs.existsSync(expectedDir)).toBe(true)
    expect(mockAppSetPath).toHaveBeenCalledWith('crashDumps', expectedDir)
    expect(mockCrashReporterStart).toHaveBeenCalledWith(
      expect.objectContaining({
        uploadToServer: false,
        ignoreSystemCrashHandler: false,
      }),
    )
    expect('submitURL' in mockCrashReporterStart.mock.calls[0]![0]).toBe(false)
  })

  it('degrades safely without throwing on empty userDataDir or runtime errors', () => {
    expect(
      startLocalCrashReporter({
        userDataDir: '   ',
        appVersion: '1.9.0',
      }),
    ).toEqual({ ok: false, dirPath: null, error: 'Missing userData directory' })

    const errResult = startLocalCrashReporter({
      userDataDir: '/readonly/userdata',
      appVersion: '1.9.0',
      mkdirSync: () => {
        throw new Error('EACCES: permission denied')
      },
    })
    expect(errResult).toEqual({
      ok: false,
      dirPath: null,
      error: 'EACCES: permission denied',
    })
  })
})

describe('pruneCrashDumps', () => {
  const BASE_NOW = Date.UTC(2026, 6, 15, 12, 0, 0)
  const HOUR_MS = 60 * 60 * 1000
  const DAY_MS = 24 * HOUR_MS

  it('keeps the 5 newest dumps out of 8 and removes the 3 oldest', async () => {
    const root = makeTempDir()
    const reportsDir = path.join(root, 'reports')

    for (let i = 1; i <= 8; i += 1) {
      writeTimedFile(
        path.join(reportsDir, `dump-${i}.dmp`),
        `dump-content-${i}`,
        BASE_NOW - i * HOUR_MS,
      )
    }

    const res = await pruneCrashDumps(root, { now: () => BASE_NOW })
    expect(res.keptCount).toBe(MAX_CRASH_DUMP_FILES)
    expect(res.deletedCount).toBe(3)
    expect(res.skippedCount).toBe(0)
    expect(res.freedBytes).toBeGreaterThan(0)

    const remaining = fs.readdirSync(reportsDir).sort()
    expect(remaining).toEqual([
      'dump-1.dmp',
      'dump-2.dmp',
      'dump-3.dmp',
      'dump-4.dmp',
      'dump-5.dmp',
    ])
  })

  it('deletes dumps older than 14 days even when total file count is below 5', async () => {
    const root = makeTempDir()
    const reportsDir = path.join(root, 'reports')

    writeTimedFile(path.join(reportsDir, 'recent.dmp'), 'recent', BASE_NOW - 2 * DAY_MS)
    writeTimedFile(
      path.join(reportsDir, 'expired-1.dmp'),
      'old-1',
      BASE_NOW - MAX_CRASH_DUMP_AGE_MS - HOUR_MS,
    )
    writeTimedFile(
      path.join(reportsDir, 'expired-2.DMP'),
      'old-2',
      BASE_NOW - 30 * DAY_MS,
    )

    const res = await pruneCrashDumps(root, { now: () => BASE_NOW })
    expect(res).toMatchObject({
      keptCount: 1,
      deletedCount: 2,
      skippedCount: 0,
    })
    expect(fs.readdirSync(reportsDir)).toEqual(['recent.dmp'])
  })

  it('applies a single global 5-file cap across Windows reports/ and macOS completed/, pending/, new/', async () => {
    const root = makeTempDir()
    const fixtures = [
      { rel: 'reports/win-newest.dmp', ageMs: 1 * HOUR_MS },
      { rel: 'completed/mac-2.dmp', ageMs: 2 * HOUR_MS },
      { rel: 'pending/mac-3.dmp', ageMs: 3 * HOUR_MS },
      { rel: 'new/mac-4.dmp', ageMs: 4 * HOUR_MS },
      { rel: 'root-5.dmp', ageMs: 5 * HOUR_MS },
      { rel: 'reports/win-old-6.dmp', ageMs: 6 * HOUR_MS },
      { rel: 'completed/mac-old-7.dmp', ageMs: 7 * HOUR_MS },
    ]
    for (const item of fixtures) {
      writeTimedFile(path.join(root, item.rel), item.rel, BASE_NOW - item.ageMs)
    }
    // Deeply nested subdirectory should never be touched
    writeTimedFile(path.join(root, 'reports', 'nested', 'ignored.dmp'), 'nested', BASE_NOW - 30 * DAY_MS)

    const res = await pruneCrashDumps(root, { now: () => BASE_NOW })
    expect(res.keptCount).toBe(5)
    expect(res.deletedCount).toBe(2)

    expect(fs.existsSync(path.join(root, 'reports/win-newest.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'completed/mac-2.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'pending/mac-3.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'new/mac-4.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'root-5.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'reports/win-old-6.dmp'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'completed/mac-old-7.dmp'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'reports/nested/ignored.dmp'))).toBe(true)
  })

  it('never deletes Crashpad metadata files or non-.dmp files', async () => {
    const root = makeTempDir()
    writeTimedFile(path.join(root, 'settings.dat'), 'settings', BASE_NOW - 60 * DAY_MS)
    writeTimedFile(path.join(root, 'metadata'), 'metadata', BASE_NOW - 60 * DAY_MS)
    writeTimedFile(path.join(root, 'reports', 'README.txt'), 'readme', BASE_NOW - 60 * DAY_MS)
    writeTimedFile(path.join(root, 'reports', 'old.dmp'), 'old', BASE_NOW - 60 * DAY_MS)

    const res = await pruneCrashDumps(root, { now: () => BASE_NOW })
    expect(res).toMatchObject({ keptCount: 0, deletedCount: 1, skippedCount: 0 })
    expect(fs.existsSync(path.join(root, 'settings.dat'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'metadata'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'reports', 'README.txt'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'reports', 'old.dmp'))).toBe(false)
  })

  it('cleans companion .meta files for deleted pending/completed dumps without touching .lock, retained .meta, or symlinked .meta', async () => {
    const root = makeTempDir()
    writeTimedFile(path.join(root, 'completed', 'old-a.dmp'), 'dmp-a', BASE_NOW - 30 * DAY_MS)
    writeTimedFile(path.join(root, 'completed', 'old-a.meta'), 'meta-a', BASE_NOW - 30 * DAY_MS)
    writeTimedFile(path.join(root, 'completed', 'old-a.lock'), 'lock-a', BASE_NOW - 30 * DAY_MS)
    writeTimedFile(path.join(root, 'pending', 'old-b.dmp'), 'dmp-b', BASE_NOW - 20 * DAY_MS)
    writeTimedFile(path.join(root, 'pending', 'old-b.meta'), 'meta-b', BASE_NOW - 20 * DAY_MS)
    writeTimedFile(path.join(root, 'completed', 'keep.dmp'), 'keep-dmp', BASE_NOW - 1 * DAY_MS)
    writeTimedFile(path.join(root, 'completed', 'keep.meta'), 'keep-meta', BASE_NOW - 1 * DAY_MS)
    writeTimedFile(path.join(root, 'metadata'), 'root-metadata', BASE_NOW - 60 * DAY_MS)

    const res = await pruneCrashDumps(root, { now: () => BASE_NOW })
    expect(res).toMatchObject({ keptCount: 1, deletedCount: 2, skippedCount: 0 })
    expect(fs.existsSync(path.join(root, 'completed', 'old-a.dmp'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'completed', 'old-a.meta'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'completed', 'old-a.lock'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'pending', 'old-b.dmp'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'pending', 'old-b.meta'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'completed', 'keep.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'completed', 'keep.meta'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'metadata'))).toBe(true)

    // Symlinked companion .meta must never be unlinked
    const unlinked: string[] = []
    const mockRoot = '/mock/CrashDumps'
    const completedDir = path.join(mockRoot, 'completed')
    const dmpPath = path.join(completedDir, 'stale.dmp')
    const symlinkMetaPath = path.join(completedDir, 'stale.meta')
    await pruneCrashDumps(mockRoot, {
      now: () => BASE_NOW,
      fsOps: {
        lstat: async (p) => {
          if (p === mockRoot || p === completedDir) return makeFakeStat({ isDir: true })
          if (p === dmpPath) return makeFakeStat({ isFile: true, mtimeMs: BASE_NOW - 30 * DAY_MS })
          if (p === symlinkMetaPath) return makeFakeStat({ isFile: true, isSymlink: true })
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        },
        readdir: async (p) => {
          if (p === mockRoot) return ['completed']
          if (p === completedDir) return ['stale.dmp', 'stale.meta']
          return []
        },
        unlink: async (p) => {
          unlinked.push(p)
        },
      },
    })
    expect(unlinked).toEqual([dmpPath])
  })

  it('skips lstat calls for known Crashpad subdirectories absent from root', async () => {
    const statPaths: string[] = []
    const rootDir = '/mock/WinCrashDumps'
    const reportsDir = path.join(rootDir, 'reports')

    await pruneCrashDumps(rootDir, {
      now: () => BASE_NOW,
      fsOps: {
        lstat: async (p) => {
          statPaths.push(p)
          if (p === rootDir || p === reportsDir) return makeFakeStat({ isDir: true })
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        },
        readdir: async (p) => {
          if (p === rootDir) return ['attachments', 'metadata', 'reports', 'settings.dat']
          return []
        },
        unlink: async () => {},
      },
    })

    expect(statPaths).toEqual([rootDir, reportsDir])
  })

  it('protects dumps inside the 5s write grace window while counting them toward the 5-file quota and not exempting far-future mtimes', async () => {
    const root = makeTempDir()
    const reportsDir = path.join(root, 'reports')

    // 1 freshly written dump (1s ago) + 5 older dumps => oldest 1 older dump deleted, 5 left total
    writeTimedFile(path.join(reportsDir, 'active.dmp'), 'active', BASE_NOW - 1_000)
    for (let i = 1; i <= 5; i += 1) {
      writeTimedFile(path.join(reportsDir, `older-${i}.dmp`), 'older', BASE_NOW - i * HOUR_MS)
    }

    const res1 = await pruneCrashDumps(root, { now: () => BASE_NOW })
    expect(res1).toMatchObject({ keptCount: 5, deletedCount: 1, skippedCount: 0 })
    expect(fs.existsSync(path.join(reportsDir, 'active.dmp'))).toBe(true)
    expect(fs.existsSync(path.join(reportsDir, 'older-5.dmp'))).toBe(false)

    // When all 6 dumps are inside active grace window (< 5s), none are deleted
    const freshRoot = makeTempDir()
    for (let i = 1; i <= 6; i += 1) {
      writeTimedFile(
        path.join(freshRoot, 'reports', `fresh-${i}.dmp`),
        'fresh',
        BASE_NOW - i * 500,
      )
    }
    const res2 = await pruneCrashDumps(freshRoot, { now: () => BASE_NOW })
    expect(res2).toMatchObject({ keptCount: 6, deletedCount: 0, skippedCount: 0 })

    // Far-future mtime beyond -activeGraceMs is NOT permanently immune when cap is 0
    const futureRoot = makeTempDir()
    writeTimedFile(
      path.join(futureRoot, 'reports', 'future.dmp'),
      'future',
      BASE_NOW + ACTIVE_DUMP_GRACE_MS + 60_000,
    )
    const res3 = await pruneCrashDumps(futureRoot, {
      now: () => BASE_NOW,
      maxFiles: 0,
    })
    expect(res3).toMatchObject({ keptCount: 0, deletedCount: 1, skippedCount: 0 })
  })

  it('skips symlinked root, symlinked subdirectories, and symlinked .dmp files without unlinking them', async () => {
    const unlinked: string[] = []
    const rootDir = '/mock/CrashDumps'
    const reportsDir = path.join(rootDir, 'reports')
    const completedDir = path.join(rootDir, 'completed')
    const linkDmp = path.join(completedDir, 'symlink.dmp')
    const realOldDmp = path.join(completedDir, 'real-old.dmp')

    const res = await pruneCrashDumps(rootDir, {
      now: () => BASE_NOW,
      fsOps: {
        lstat: async (p) => {
          if (p === rootDir || p === completedDir) {
            return makeFakeStat({ isDir: true })
          }
          if (p === reportsDir) {
            // Subdirectory replaced with a symlink/junction
            return makeFakeStat({ isDir: true, isSymlink: true })
          }
          if (p === linkDmp) {
            return makeFakeStat({ isFile: true, isSymlink: true, mtimeMs: BASE_NOW - 30 * DAY_MS })
          }
          if (p === realOldDmp) {
            return makeFakeStat({ isFile: true, isSymlink: false, mtimeMs: BASE_NOW - 30 * DAY_MS, size: 512 })
          }
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        },
        readdir: async (p) => {
          if (p === rootDir) return ['reports', 'completed']
          if (p === completedDir) return ['symlink.dmp', 'real-old.dmp']
          return []
        },
        unlink: async (p) => {
          unlinked.push(p)
        },
      },
    })

    expect(res).toEqual({ keptCount: 0, deletedCount: 1, freedBytes: 512, skippedCount: 0 })
    expect(unlinked).toEqual([realOldDmp])

    // Symlinked root directory aborts entire scan immediately
    const symlinkRootRes = await pruneCrashDumps(rootDir, {
      now: () => BASE_NOW,
      fsOps: {
        lstat: async () => makeFakeStat({ isDir: true, isSymlink: true }),
        readdir: async () => {
          throw new Error('should not be called for symlinked root')
        },
        unlink: async () => {
          throw new Error('should not be called for symlinked root')
        },
      },
    })
    expect(symlinkRootRes).toEqual({ keptCount: 0, deletedCount: 0, freedBytes: 0, skippedCount: 0 })
  })

  it('continues pruning remaining dumps when unlink throws EBUSY and supports cooperative abort', async () => {
    const root = makeTempDir()
    const reportsDir = path.join(root, 'reports')
    const lockedPath = path.join(reportsDir, 'dump-6.dmp')
    const deletedPath = path.join(reportsDir, 'dump-7.dmp')

    for (let i = 1; i <= 7; i += 1) {
      writeTimedFile(path.join(reportsDir, `dump-${i}.dmp`), 'payload', BASE_NOW - i * HOUR_MS)
    }

    const res = await pruneCrashDumps(root, {
      now: () => BASE_NOW,
      fsOps: {
        unlink: async (p) => {
          if (p === lockedPath) {
            throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
          }
          await fs.promises.unlink(p)
        },
      },
    })

    expect(res.keptCount).toBe(5)
    expect(res.deletedCount).toBe(1)
    expect(res.skippedCount).toBe(1)
    expect(fs.existsSync(lockedPath)).toBe(true)
    expect(fs.existsSync(deletedPath)).toBe(false)

    // Cooperative abort stops before touching any file
    const aborted = await pruneCrashDumps(root, {
      now: () => BASE_NOW,
      shouldAbort: () => true,
    })
    expect(aborted).toEqual({ keptCount: 0, deletedCount: 0, freedBytes: 0, skippedCount: 0 })
    expect(fs.existsSync(lockedPath)).toBe(true)

    // Mid-delete cooperative abort stops after the first unlink
    const midRoot = makeTempDir()
    for (let i = 1; i <= 3; i += 1) {
      writeTimedFile(
        path.join(midRoot, 'reports', `old-${i}.dmp`),
        'payload',
        BASE_NOW - (20 + i) * DAY_MS,
      )
    }
    let abortFlag = false
    const midAborted = await pruneCrashDumps(midRoot, {
      now: () => BASE_NOW,
      shouldAbort: () => abortFlag,
      fsOps: {
        unlink: async (p) => {
          await fs.promises.unlink(p)
          abortFlag = true
        },
      },
    })
    expect(midAborted.deletedCount).toBe(1)
    expect(fs.readdirSync(path.join(midRoot, 'reports'))).toHaveLength(2)
  })

  it('returns zero counts cleanly for missing or blank directories', async () => {
    expect(await pruneCrashDumps('')).toEqual({
      keptCount: 0,
      deletedCount: 0,
      freedBytes: 0,
      skippedCount: 0,
    })
    expect(await pruneCrashDumps(path.join(os.tmpdir(), 'gbf-nonexistent-crash-dir-xyz'))).toEqual({
      keptCount: 0,
      deletedCount: 0,
      freedBytes: 0,
      skippedCount: 0,
    })
  })
})

describe('countCrashDumpsSync', () => {
  it('counts only regular .dmp files across shallow Crashpad subdirs and ignores metadata & symlinks', () => {
    const root = makeTempDir()
    fs.writeFileSync(path.join(root, 'settings.dat'), 'x')
    fs.writeFileSync(path.join(root, 'metadata'), 'x')
    fs.writeFileSync(path.join(root, 'root.dmp'), 'x')
    fs.mkdirSync(path.join(root, 'reports'), { recursive: true })
    fs.writeFileSync(path.join(root, 'reports', 'a.dmp'), 'x')
    fs.writeFileSync(path.join(root, 'reports', 'b.DMP'), 'x')
    fs.writeFileSync(path.join(root, 'reports', 'notes.txt'), 'x')
    fs.mkdirSync(path.join(root, 'completed'), { recursive: true })
    fs.writeFileSync(path.join(root, 'completed', 'c.dmp'), 'x')
    fs.mkdirSync(path.join(root, 'reports', 'nested'), { recursive: true })
    fs.writeFileSync(path.join(root, 'reports', 'nested', 'ignored.dmp'), 'x')

    expect(countCrashDumpsSync(root)).toBe(4)
    expect(countCrashDumpsSync('')).toBe(0)
    expect(countCrashDumpsSync(path.join(root, 'missing'))).toBe(0)

    // Symlinked subdir and symlinked .dmp entry are excluded without statting absent subdirs
    const statCalls: string[] = []
    const countWithMocks = countCrashDumpsSync('/mock/CrashDumps', {
      lstatSync: (p) => {
        statCalls.push(p)
        return {
          isDirectory: () => true,
          isSymbolicLink: () => p.endsWith('reports'),
        }
      },
      readdirSync: (p) => {
        if (p === '/mock/CrashDumps') {
          return [
            { name: 'ok.dmp', isFile: () => true, isSymbolicLink: () => false },
            { name: 'link.dmp', isFile: () => true, isSymbolicLink: () => true },
            { name: 'reports', isFile: () => false, isSymbolicLink: () => false },
          ]
        }
        return []
      },
    })
    expect(countWithMocks).toBe(1)
    expect(statCalls).toEqual(['/mock/CrashDumps', path.join('/mock/CrashDumps', 'reports')])

    // Symlinked root directory returns 0 immediately without scanning
    const readdirSpy = vi.fn(() => [])
    expect(
      countCrashDumpsSync('/mock/SymlinkCrashDumps', {
        lstatSync: () => ({
          isDirectory: () => true,
          isSymbolicLink: () => true,
        }),
        readdirSync: readdirSpy,
      }),
    ).toBe(0)
    expect(readdirSpy).not.toHaveBeenCalled()
  })
})

describe('LocalCrashDumpController', () => {
  it('stays inert when disabled in dev mode', async () => {
    const startCrashReporter = vi.fn()
    const pruneFn = vi.fn()
    const controller = new LocalCrashDumpController({
      isPackaged: false,
      env: {},
      getUserDataDir: () => '/tmp/userData',
      appVersion: '1.9.0',
      deps: {
        startCrashReporter,
        pruneFn,
      },
    })

    expect(controller.start()).toBe(false)
    expect(startCrashReporter).not.toHaveBeenCalled()
    controller.schedulePruning()
    controller.notifyChildProcessCrashed()
    expect(await controller.pruneNow()).toBeNull()
    expect(pruneFn).not.toHaveBeenCalled()
    expect(controller.getDiagnosticsSummary()).toEqual({
      enabled: false,
      dirPath: null,
      count: null,
      startError: null,
    })
    controller.dispose()
  })

  it('records start failure cleanly without blocking startup', () => {
    const onStartFailed = vi.fn()
    const controller = new LocalCrashDumpController({
      isPackaged: true,
      env: {},
      getUserDataDir: () => '/readonly/userData',
      appVersion: '1.9.0',
      onStartFailed,
      deps: {
        mkdirSync: () => {
          throw new Error('EROFS: read-only file system')
        },
      },
    })

    expect(controller.start()).toBe(false)
    expect(onStartFailed).toHaveBeenCalledWith('EROFS: read-only file system')
    expect(controller.getDiagnosticsSummary()).toEqual({
      enabled: false,
      dirPath: null,
      count: null,
      startError: 'EROFS: read-only file system',
    })
    controller.dispose()
  })

  it('schedules 15s startup prune + 6h periodic prune, coalesces concurrent pruneNow, and respects crash-event cooldown', async () => {
    vi.useFakeTimers()
    let clock = 1_000_000
    let resolveInFlight: ((res: { keptCount: number; deletedCount: number; freedBytes: number; skippedCount: number }) => void) | null =
      null

    const pruneFn = vi.fn(
      () =>
        new Promise<{ keptCount: number; deletedCount: number; freedBytes: number; skippedCount: number }>(
          (resolve) => {
            resolveInFlight = resolve
          },
        ),
    )
    const startCrashReporter = vi.fn()
    const mkdirSync = vi.fn()
    const setPath = vi.fn()
    const countSyncFn = vi.fn(() => 2)

    const controller = new LocalCrashDumpController({
      isPackaged: true,
      env: {},
      getUserDataDir: () => '/mock/userData',
      appVersion: '1.9.0',
      deps: {
        now: () => clock,
        mkdirSync,
        setPath,
        startCrashReporter,
        pruneFn,
        countSyncFn,
      },
    })

    // start() is idempotent
    expect(controller.start()).toBe(true)
    expect(controller.start()).toBe(true)
    expect(startCrashReporter).toHaveBeenCalledTimes(1)

    expect(controller.getDiagnosticsSummary()).toEqual({
      enabled: true,
      dirPath: path.join('/mock/userData', CRASH_DUMPS_DIR_NAME),
      count: 2,
      startError: null,
    })

    // Schedule startup (15s) + periodic (6h); calling twice does not duplicate timers
    controller.schedulePruning()
    controller.schedulePruning()

    await vi.advanceTimersByTimeAsync(STARTUP_PRUNE_DELAY_MS - 1)
    expect(pruneFn).not.toHaveBeenCalled()

    clock += STARTUP_PRUNE_DELAY_MS
    await vi.advanceTimersByTimeAsync(1)
    expect(pruneFn).toHaveBeenCalledTimes(1)

    // Concurrent pruneNow coalesces onto the active run
    const p1 = controller.pruneNow()
    const p2 = controller.pruneNow()
    expect(pruneFn).toHaveBeenCalledTimes(1)
    resolveInFlight!({ keptCount: 2, deletedCount: 0, freedBytes: 0, skippedCount: 0 })
    expect(await p1).toEqual({ keptCount: 2, deletedCount: 0, freedBytes: 0, skippedCount: 0 })
    expect(await p2).toEqual({ keptCount: 2, deletedCount: 0, freedBytes: 0, skippedCount: 0 })

    // Crash event immediately after a prune waits for the 60s cooldown (not 10s)
    controller.notifyChildProcessCrashed()
    controller.notifyChildProcessCrashed() // coalesced
    clock += CRASH_EVENT_PRUNE_DELAY_MS
    await vi.advanceTimersByTimeAsync(CRASH_EVENT_PRUNE_DELAY_MS)
    expect(pruneFn).toHaveBeenCalledTimes(1)

    clock += CRASH_EVENT_PRUNE_COOLDOWN_MS - CRASH_EVENT_PRUNE_DELAY_MS
    await vi.advanceTimersByTimeAsync(CRASH_EVENT_PRUNE_COOLDOWN_MS - CRASH_EVENT_PRUNE_DELAY_MS)
    expect(pruneFn).toHaveBeenCalledTimes(2)
    resolveInFlight!({ keptCount: 2, deletedCount: 1, freedBytes: 100, skippedCount: 0 })
    await Promise.resolve()

    // Crash event long after last prune runs after 10s delay
    clock += 10 * 60_000
    controller.notifyChildProcessCrashed()
    await vi.advanceTimersByTimeAsync(CRASH_EVENT_PRUNE_DELAY_MS)
    expect(pruneFn).toHaveBeenCalledTimes(3)
    resolveInFlight!({ keptCount: 2, deletedCount: 0, freedBytes: 0, skippedCount: 0 })
    await Promise.resolve()

    // Periodic 6h interval triggers another prune
    clock += PERIODIC_PRUNE_INTERVAL_MS
    await vi.advanceTimersByTimeAsync(PERIODIC_PRUNE_INTERVAL_MS)
    expect(pruneFn).toHaveBeenCalledTimes(4)
    resolveInFlight!({ keptCount: 2, deletedCount: 0, freedBytes: 0, skippedCount: 0 })
    await Promise.resolve()

    // Schedule another crash-event prune and dispose before it fires
    clock += 10 * 60_000
    controller.notifyChildProcessCrashed()
    controller.dispose()
    clock += PERIODIC_PRUNE_INTERVAL_MS * 2
    await vi.advanceTimersByTimeAsync(PERIODIC_PRUNE_INTERVAL_MS * 2)
    expect(pruneFn).toHaveBeenCalledTimes(4)
  })

  it('handles getUserDataDir errors, countSyncFn errors, and pruneFn rejections without throwing', async () => {
    const onStartFailed = vi.fn()
    const badDirController = new LocalCrashDumpController({
      isPackaged: true,
      env: {},
      getUserDataDir: () => {
        throw new Error('userData unavailable')
      },
      appVersion: '1.9.0',
      onStartFailed,
    })
    expect(badDirController.start()).toBe(false)
    expect(onStartFailed).toHaveBeenCalledWith('userData unavailable')
    expect(badDirController.getDiagnosticsSummary().startError).toBe('userData unavailable')
    badDirController.dispose()

    const flakyController = new LocalCrashDumpController({
      isPackaged: true,
      env: {},
      getUserDataDir: () => '/mock/userData',
      appVersion: '1.9.0',
      deps: {
        mkdirSync: vi.fn(),
        setPath: vi.fn(),
        startCrashReporter: vi.fn(),
        countSyncFn: () => {
          throw new Error('stat failure')
        },
        pruneFn: async () => {
          throw new Error('prune failure')
        },
      },
    })
    expect(flakyController.start()).toBe(true)
    expect(flakyController.getDiagnosticsSummary()).toEqual({
      enabled: true,
      dirPath: path.join('/mock/userData', CRASH_DUMPS_DIR_NAME),
      count: null,
      startError: null,
    })
    expect(await flakyController.pruneNow()).toBeNull()
    flakyController.dispose()
  })
})
