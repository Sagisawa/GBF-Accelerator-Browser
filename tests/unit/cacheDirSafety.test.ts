import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assessCacheDirRisk,
  getCacheDirRiskValidationCode,
  isCacheDirBlockedRisk,
  isDriveOrUncRootPath,
  probeCacheDirAccess,
  validateCacheDirReadWrite,
} from '@main/cacheDirSafety'

const tempDirs: string[] = []

function makeTempDir(prefix = 'cache-dir-safety-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('assessCacheDirRisk', () => {
  const nsisExecPath = 'D:\\GBF Accelerator Browser\\GBF Accelerator Browser.exe'
  const nsisUserData = 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser'
  const nsisReaddir = () => [
    'GBF Accelerator Browser.exe',
    'Uninstall GBF Accelerator Browser.exe',
    'resources',
    'locales',
  ]

  const portableExecPath = 'D:\\Portable\\GBF-Browser\\GBF Accelerator Browser.exe'
  const portableUserData = 'D:\\Portable\\GBF-Browser\\data'
  const portableReaddir = () => ['GBF Accelerator Browser.exe', 'resources', 'locales', 'data']

  it('returns null in dev mode or on non-Windows platforms', () => {
    expect(
      assessCacheDirRisk({
        cacheDir: 'D:\\GBF Accelerator Browser',
        isPackaged: false,
        platform: 'win32',
        execPath: nsisExecPath,
        userDataDir: nsisUserData,
        fsReaddirSync: nsisReaddir,
      }),
    ).toBeNull()

    expect(
      assessCacheDirRisk({
        cacheDir: '/Applications/GBF Accelerator Browser.app',
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/GBF Accelerator Browser.app/Contents/MacOS/GBF Accelerator Browser',
        userDataDir: '/Users/alice/Library/Application Support/GBF Accelerator Browser',
      }),
    ).toBeNull()

    expect(
      assessCacheDirRisk({
        cacheDir: '/opt/gbf',
        isPackaged: true,
        platform: 'linux',
        execPath: '/opt/gbf/gbf-browser',
        userDataDir: '/home/alice/.config/gbf',
      }),
    ).toBeNull()
  })

  it('flags Windows NSIS install root, subdirs, mixed case, slashes, \\\\?\\ prefixes, and realpath junctions', () => {
    const expectedRecommended = `${nsisUserData}\\cache\\gbf\\https`
    const fakeRealpath = (p: string) => {
      if (p.toLowerCase().startsWith('e:\\link-to-install')) {
        return p.replace(/^e:\\link-to-install/i, '\\\\?\\D:\\GBF Accelerator Browser')
      }
      return p
    }
    const fakeExists = (p: string) =>
      p.toLowerCase() === 'd:\\gbf accelerator browser\\assets' ||
      p.toLowerCase() === 'e:\\link-to-install'
    const fakeStat = (p: string) => ({
      isDirectory: () => p.toLowerCase() === 'd:\\gbf accelerator browser\\assets',
      isFile: () => false,
    })

    const riskyInputs = [
      'D:\\GBF Accelerator Browser',
      'd:/gbf accelerator browser/',
      '\\\\?\\D:\\GBF Accelerator Browser\\mycache\\https',
      'D:\\GBF Accelerator Browser\\assets',
      'E:\\link-to-install\\subcache',
    ]

    for (const candidate of riskyInputs) {
      const risk = assessCacheDirRisk({
        cacheDir: candidate,
        isPackaged: true,
        platform: 'win32',
        execPath: nsisExecPath,
        userDataDir: nsisUserData,
        fsReaddirSync: nsisReaddir,
        fsRealpathSync: fakeRealpath,
        fsExistsSync: fakeExists,
        fsStatSync: fakeStat,
      })
      expect(risk, candidate).toEqual({
        kind: 'inside-nsis-install-dir',
        installDir: 'D:\\GBF Accelerator Browser',
        recommendedDir: expectedRecommended,
      })
      expect(isCacheDirBlockedRisk(risk)).toBe(true)
      expect(getCacheDirRiskValidationCode(risk!)).toBe('ERR_CACHE_DIR_IN_INSTALL_DIR')
    }
  })

  it('does not false-positive on sibling prefix directories or parent directories', () => {
    const safeInputs = [
      'D:\\GBF Accelerator Browser-Cache',
      'D:\\GBF Accelerator Browser2\\cache',
      'D:\\GBF',
      'D:\\GBF-Cache',
      `${nsisUserData}\\cache\\gbf\\https`,
    ]

    for (const candidate of safeInputs) {
      expect(
        assessCacheDirRisk({
          cacheDir: candidate,
          isPackaged: true,
          platform: 'win32',
          execPath: 'D:\\GBF\\GBF Accelerator Browser\\GBF Accelerator Browser.exe',
          userDataDir: nsisUserData,
          fsReaddirSync: nsisReaddir,
          fsRealpathSync: (p) => p,
          fsExistsSync: () => false,
        }),
        candidate,
      ).toBeNull()
    }
  })

  it('classifies Windows portable managed dirs, staging dirs, root, and safe data/cache subdirs', () => {
    const expectedRecommended = 'D:\\Portable\\GBF-Browser\\data\\cache\\gbf\\https'
    const baseOpts = {
      isPackaged: true,
      platform: 'win32' as const,
      execPath: portableExecPath,
      userDataDir: portableUserData,
      fsReaddirSync: portableReaddir,
      fsRealpathSync: (p: string) => p,
      fsExistsSync: (p: string) => p.toLowerCase() === 'd:\\portable\\gbf-browser\\assets',
      fsStatSync: (p: string) => ({
        isDirectory: () => p.toLowerCase() === 'd:\\portable\\gbf-browser\\assets',
        isFile: () => false,
      }),
    }

    for (const managed of [
      'D:\\Portable\\GBF-Browser\\resources',
      'D:\\Portable\\GBF-Browser\\resources\\engine\\cache',
      'D:\\Portable\\GBF-Browser\\locales',
      'D:\\Portable\\GBF-Browser\\_update_backup\\cache',
      'D:\\Portable\\GBF-Browser\\data\\_update_staging',
      'D:\\Portable\\GBF-Browser\\data\\_update_staging\\unpacked',
    ]) {
      const risk = assessCacheDirRisk({ ...baseOpts, cacheDir: managed })
      expect(risk, managed).toEqual({
        kind: 'inside-portable-managed-dir',
        installDir: 'D:\\Portable\\GBF-Browser',
        recommendedDir: expectedRecommended,
      })
      expect(isCacheDirBlockedRisk(risk)).toBe(true)
      expect(getCacheDirRiskValidationCode(risk!)).toBe('ERR_CACHE_DIR_IN_PORTABLE_MANAGED_DIR')
    }

    // Portable root and `<exeDir>\assets` (normalized back to `<exeDir>`)
    for (const rootCandidate of [
      'D:\\Portable\\GBF-Browser',
      'D:\\Portable\\GBF-Browser\\assets',
    ]) {
      const risk = assessCacheDirRisk({ ...baseOpts, cacheDir: rootCandidate })
      expect(risk, rootCandidate).toEqual({
        kind: 'portable-install-root',
        installDir: 'D:\\Portable\\GBF-Browser',
        recommendedDir: expectedRecommended,
      })
      expect(isCacheDirBlockedRisk(risk)).toBe(true)
      expect(getCacheDirRiskValidationCode(risk!)).toBe('ERR_CACHE_DIR_IN_PORTABLE_ROOT')
    }

    // Safe portable paths
    for (const safe of [
      'D:\\Portable\\GBF-Browser\\data\\cache\\gbf\\https',
      'D:\\Portable\\GBF-Browser\\cache',
      'D:\\GBF-Cache',
    ]) {
      expect(assessCacheDirRisk({ ...baseOpts, cacheDir: safe }), safe).toBeNull()
    }
  })

  it('uses userDataDir fallback for read-only portable builds whose userData is in AppData', () => {
    const appDataFallback = 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser'
    const risk = assessCacheDirRisk({
      cacheDir: 'C:\\Program Files\\GBF-Portable\\resources',
      isPackaged: true,
      platform: 'win32',
      execPath: 'C:\\Program Files\\GBF-Portable\\GBF Accelerator Browser.exe',
      userDataDir: appDataFallback,
      fsReaddirSync: portableReaddir,
      fsRealpathSync: (p) => p,
      fsExistsSync: () => false,
    })
    expect(risk).toEqual({
      kind: 'inside-portable-managed-dir',
      installDir: 'C:\\Program Files\\GBF-Portable',
      recommendedDir: `${appDataFallback}\\cache\\gbf\\https`,
    })
  })
})

describe('isDriveOrUncRootPath', () => {
  it('identifies Windows drive roots, UNC share roots, and POSIX root', () => {
    expect(isDriveOrUncRootPath('D:\\', 'win32')).toBe(true)
    expect(isDriveOrUncRootPath('C:', 'win32')).toBe(true)
    expect(isDriveOrUncRootPath('\\\\server\\share', 'win32')).toBe(true)
    expect(isDriveOrUncRootPath('\\\\server\\share\\', 'win32')).toBe(true)
    expect(isDriveOrUncRootPath('D:\\GBF-Cache', 'win32')).toBe(false)
    expect(isDriveOrUncRootPath('\\\\server\\share\\cache', 'win32')).toBe(false)
    expect(isDriveOrUncRootPath('/', 'darwin')).toBe(true)
    expect(isDriveOrUncRootPath('/tmp/cache', 'darwin')).toBe(false)
  })
})

describe('probeCacheDirAccess & validateCacheDirReadWrite', () => {
  it('verifies real read/write access on a writable directory without leaving probe files behind', () => {
    const dir = makeTempDir()
    const probe = probeCacheDirAccess(dir)
    expect(probe).toEqual({ exists: true, readable: true, writable: true })
    expect(fs.readdirSync(dir)).toEqual([])

    const valid = validateCacheDirReadWrite(dir)
    expect(valid).toEqual({ ok: true })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('uses O(1) opendirSync + single readSync() instead of full readdirSync enumeration', () => {
    let readCalls = 0
    let closeCalls = 0
    let readdirCalled = false
    const probe = probeCacheDirAccess('D:\\HugeFolder', {
      platform: 'win32',
      fs: {
        statSync: () => ({ isDirectory: () => true, isFile: () => false }),
        opendirSync: () => ({
          readSync: () => {
            readCalls += 1
            return { name: 'entry-1' }
          },
          closeSync: () => {
            closeCalls += 1
          },
        }),
        readdirSync: () => {
          readdirCalled = true
          return []
        },
        writeFileSync: () => {},
        rmSync: () => {},
      },
    })
    expect(probe).toEqual({ exists: true, readable: true, writable: true })
    expect(readCalls).toBe(1)
    expect(closeCalls).toBe(1)
    expect(readdirCalled).toBe(false)
  })

  it('rejects files, unreadable dirs, and unwritable dirs with structured error codes', () => {
    const dir = makeTempDir()
    const regularFile = path.join(dir, 'not-a-dir.txt')
    fs.writeFileSync(regularFile, 'hello', 'utf8')

    expect(probeCacheDirAccess(regularFile)).toMatchObject({
      exists: false,
      readable: false,
      writable: false,
    })
    expect(validateCacheDirReadWrite(regularFile)).toMatchObject({
      ok: false,
      code: 'ERR_NOT_A_DIRECTORY',
    })

    // Simulated NTFS ACL write denial (real write probe fails even when directory exists)
    const deniedWrite = probeCacheDirAccess('C:\\Program Files\\Locked', {
      platform: 'win32',
      fs: {
        statSync: () => ({ isDirectory: () => true, isFile: () => false }),
        readdirSync: () => [],
        writeFileSync: () => {
          throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
        },
      },
    })
    expect(deniedWrite).toMatchObject({
      exists: true,
      readable: true,
      writable: false,
    })

    expect(
      validateCacheDirReadWrite('C:\\Program Files\\Locked', {
        platform: 'win32',
        fs: {
          statSync: () => ({ isDirectory: () => true, isFile: () => false }),
          readdirSync: () => [],
          writeFileSync: () => {
            throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
          },
        },
      }),
    ).toMatchObject({
      ok: false,
      code: 'ERR_DIRECTORY_NOT_WRITABLE',
    })

    expect(
      validateCacheDirReadWrite('C:\\LockedRead', {
        platform: 'win32',
        fs: {
          statSync: () => ({ isDirectory: () => true, isFile: () => false }),
          readdirSync: () => {
            throw Object.assign(new Error('EACCES: read denied'), { code: 'EACCES' })
          },
        },
      }),
    ).toMatchObject({
      ok: false,
      code: 'ERR_DIRECTORY_NOT_READABLE',
    })
  })

  it('probes nearest existing ancestor for non-existent target directories without creating target', () => {
    const base = makeTempDir()
    const nested = path.join(base, 'level1', 'level2', 'https')
    expect(validateCacheDirReadWrite(nested)).toEqual({ ok: true })
    // Must not pre-create the target folder during validation
    expect(fs.existsSync(path.join(base, 'level1'))).toBe(false)

    // Ancestor mkdir fails -> ERR_DIRECTORY_NOT_WRITABLE
    expect(
      validateCacheDirReadWrite('C:\\Program Files\\NewCache\\https', {
        platform: 'win32',
        fs: {
          statSync: (p) => {
            if (p.toLowerCase() === 'c:\\program files') {
              return { isDirectory: () => true, isFile: () => false }
            }
            throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
          },
          mkdirSync: () => {
            throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
          },
        },
      }),
    ).toMatchObject({
      ok: false,
      code: 'ERR_DIRECTORY_NOT_WRITABLE',
    })

    // Drive roots are skipped so Go handles ERR_DRIVE_ROOT cleanly without touching root FS
    let touched = false
    expect(
      validateCacheDirReadWrite('D:\\', {
        platform: 'win32',
        fs: {
          statSync: () => {
            touched = true
            return { isDirectory: () => true, isFile: () => false }
          },
        },
      }),
    ).toEqual({ ok: true })
    expect(touched).toBe(false)
  })
})
