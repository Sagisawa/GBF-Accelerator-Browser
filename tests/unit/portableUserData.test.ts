import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  hasWindowsNsisUninstaller,
  isDirectoryWritable,
  resolvePortableUserDataDir,
} from '../../src/main/portableUserData'

const tempDirs: string[] = []

function makeTempDir(prefix = 'portable-userdata-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('portableUserData', () => {
  it('returns null in dev mode or on non-Windows platforms', () => {
    const dir = makeTempDir()
    const execPath = path.join(dir, 'GBF Accelerator Browser.exe')

    expect(
      resolvePortableUserDataDir({
        isPackaged: false,
        platform: 'win32',
        execPath,
      }),
    ).toBeNull()

    expect(
      resolvePortableUserDataDir({
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/GBF Accelerator Browser.app/Contents/MacOS/GBF Accelerator Browser',
      }),
    ).toBeNull()
  })

  it('returns null for Windows NSIS Setup installations containing an uninstaller', () => {
    const dir = makeTempDir()
    const execPath = path.join(dir, 'GBF Accelerator Browser.exe')
    fs.writeFileSync(execPath, '', 'utf8')
    fs.writeFileSync(path.join(dir, 'Uninstall GBF Accelerator Browser.exe'), '', 'utf8')

    expect(hasWindowsNsisUninstaller(dir)).toBe(true)
    expect(
      resolvePortableUserDataDir({
        isPackaged: true,
        platform: 'win32',
        execPath,
      }),
    ).toBeNull()
    expect(fs.existsSync(path.join(dir, 'data'))).toBe(false)
  })

  it('resolves <exeDir>/data for writable Windows portable builds and leaves no probe file behind', () => {
    const dir = makeTempDir()
    const execPath = path.join(dir, 'GBF Accelerator Browser.exe')
    fs.writeFileSync(execPath, '', 'utf8')

    expect(hasWindowsNsisUninstaller(dir)).toBe(false)
    const resolved = resolvePortableUserDataDir({
      isPackaged: true,
      platform: 'win32',
      execPath,
    })

    const expectedDataDir = path.join(dir, 'data')
    expect(resolved).toBe(expectedDataDir)
    expect(fs.existsSync(expectedDataDir)).toBe(true)
    expect(fs.readdirSync(expectedDataDir)).toEqual([])
  })

  it('falls back to null when the executable directory is read-only', () => {
    const execPath = path.join('C:\\Program Files\\GBF Accelerator Browser', 'GBF.exe')
    const resolved = resolvePortableUserDataDir({
      isPackaged: true,
      platform: 'win32',
      execPath,
      fsReaddirSync: () => ['GBF.exe'],
      fsMkdirSync: () => {
        throw new Error('EPERM: operation not permitted')
      },
    })

    expect(resolved).toBeNull()
  })

  it('probes directory writability cleanly', () => {
    const writableDir = makeTempDir()
    expect(isDirectoryWritable(writableDir)).toBe(true)
    expect(fs.readdirSync(writableDir)).toEqual([])

    expect(
      isDirectoryWritable('C:\\Program Files\\ReadOnly', {
        fsWriteFileSync: () => {
          throw new Error('EACCES')
        },
      }),
    ).toBe(false)
  })
})
