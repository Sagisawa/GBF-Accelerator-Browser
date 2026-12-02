import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { createFromPathMock, dockSetIconMock, electronAppMock } = vi.hoisted(() => {
  const dockSetIconMock = vi.fn()
  const createFromPathMock = vi.fn((iconPath: string) => ({
    isEmpty: () => false,
    iconPath,
  }))
  const electronAppMock = {
    isPackaged: false,
    getAppPath: vi.fn<() => string>(() => process.cwd()),
    dock: {
      setIcon: dockSetIconMock,
    },
  }
  return { createFromPathMock, dockSetIconMock, electronAppMock }
})

vi.mock('electron', () => ({
  app: electronAppMock,
  nativeImage: {
    createFromPath: createFromPathMock,
  },
  shell: {
    readShortcutLink: vi.fn(),
  },
}))

import {
  applyMacDockIcon,
  applyWindowIconForTheme,
  resetAppIconCacheForTests,
  resolveAppIconPath,
  resolveMacDockIconPath,
} from '@main/appIcon'

const tempDirs: string[] = []
const originalPlatform = process.platform
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', {
    value: platform,
    configurable: true,
  })
}

function setResourcesPath(value: string | undefined): void {
  Object.defineProperty(process, 'resourcesPath', {
    value,
    configurable: true,
    writable: true,
  })
}

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-app-icon-'))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  resetAppIconCacheForTests()
  dockSetIconMock.mockReset()
  createFromPathMock.mockClear()
  electronAppMock.isPackaged = false
  electronAppMock.getAppPath.mockReturnValue(process.cwd())
  setResourcesPath(undefined)
  setPlatform(originalPlatform)
})

afterEach(() => {
  resetAppIconCacheForTests()
  setPlatform(originalPlatform)
  if (originalResourcesPath) {
    Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
  } else {
    delete (process as { resourcesPath?: string }).resourcesPath
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('appIcon theme resolution and switching', () => {
  it('resolves light and dark app icons from packaged resourcesPath and falls back to light when dark is absent', () => {
    const resDir = makeTempDir()
    const lightPng = path.join(resDir, 'icon.png')
    const darkPng = path.join(resDir, 'icon-dark.png')
    fs.writeFileSync(lightPng, 'light')
    setResourcesPath(resDir)
    electronAppMock.isPackaged = true
    electronAppMock.getAppPath.mockReturnValue(makeTempDir())

    expect(resolveAppIconPath('light')).toBe(lightPng)
    expect(resolveAppIconPath('dark')).toBe(lightPng)

    resetAppIconCacheForTests()
    fs.writeFileSync(darkPng, 'dark')

    expect(resolveAppIconPath('light')).toBe(lightPng)
    expect(resolveAppIconPath('dark')).toBe(darkPng)
  })

  it('resolves light and dark macOS Dock icons from packaged resourcesPath and falls back to light when dark is absent', () => {
    const resDir = makeTempDir()
    const lightMac = path.join(resDir, 'icon-mac.png')
    const darkMac = path.join(resDir, 'icon-mac-dark.png')
    fs.writeFileSync(lightMac, 'mac-light')
    setResourcesPath(resDir)
    electronAppMock.isPackaged = true
    electronAppMock.getAppPath.mockReturnValue(makeTempDir())

    expect(resolveMacDockIconPath('light')).toBe(lightMac)
    expect(resolveMacDockIconPath('dark')).toBe(lightMac)

    fs.writeFileSync(darkMac, 'mac-dark')
    expect(resolveMacDockIconPath('dark')).toBe(darkMac)
  })

  it('resolves workspace dark icons in unpackaged dev mode', () => {
    electronAppMock.isPackaged = false
    expect(resolveAppIconPath('dark')).toBe(path.join(process.cwd(), 'resources', 'icon-dark.png'))
    expect(resolveMacDockIconPath('dark')).toBe(path.join(process.cwd(), 'build', 'icon-mac-dark.png'))
  })

  it('switches macOS Dock icon across themes in unpackaged mode and deduplicates repeated theme calls', () => {
    const resDir = makeTempDir()
    const lightMac = path.join(resDir, 'icon-mac.png')
    const darkMac = path.join(resDir, 'icon-mac-dark.png')
    fs.writeFileSync(lightMac, 'mac-light')
    fs.writeFileSync(darkMac, 'mac-dark')
    setResourcesPath(resDir)
    setPlatform('darwin')
    electronAppMock.isPackaged = false

    applyMacDockIcon('light')
    applyMacDockIcon('light')
    expect(dockSetIconMock).toHaveBeenCalledTimes(1)
    expect(dockSetIconMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ iconPath: lightMac }),
    )

    applyMacDockIcon('dark')
    applyMacDockIcon('dark')
    expect(dockSetIconMock).toHaveBeenCalledTimes(2)
    expect(dockSetIconMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ iconPath: darkMac }),
    )

    applyMacDockIcon('light')
    expect(dockSetIconMock).toHaveBeenCalledTimes(3)
    expect(dockSetIconMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ iconPath: lightMac }),
    )
    // NativeImage for lightMac is decoded once and reused from cache.
    expect(createFromPathMock).toHaveBeenCalledTimes(2)
  })

  it('preserves native bundle .icns on initial packaged light startup but switches on dark and back to light', () => {
    const resDir = makeTempDir()
    const lightMac = path.join(resDir, 'icon-mac.png')
    const darkMac = path.join(resDir, 'icon-mac-dark.png')
    fs.writeFileSync(lightMac, 'mac-light')
    fs.writeFileSync(darkMac, 'mac-dark')
    setResourcesPath(resDir)
    setPlatform('darwin')
    electronAppMock.isPackaged = true

    applyMacDockIcon('light')
    expect(dockSetIconMock).not.toHaveBeenCalled()

    applyMacDockIcon('dark')
    expect(dockSetIconMock).toHaveBeenCalledTimes(1)
    expect(dockSetIconMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ iconPath: darkMac }),
    )

    applyMacDockIcon('light')
    expect(dockSetIconMock).toHaveBeenCalledTimes(2)
    expect(dockSetIconMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ iconPath: lightMac }),
    )
  })

  it('skips Dock updates on non-darwin platforms', () => {
    setPlatform('win32')
    applyMacDockIcon('dark')
    expect(dockSetIconMock).not.toHaveBeenCalled()
  })

  it('updates window icons on Windows when theme changes and skips darwin or destroyed windows', () => {
    const resDir = makeTempDir()
    const lightPng = path.join(resDir, 'icon.png')
    const darkPng = path.join(resDir, 'icon-dark.png')
    fs.writeFileSync(lightPng, 'win-light')
    fs.writeFileSync(darkPng, 'win-dark')
    setResourcesPath(resDir)

    const setIcon = vi.fn()
    const aliveWin = { isDestroyed: () => false, setIcon } as unknown as Electron.BrowserWindow
    const deadWin = { isDestroyed: () => true, setIcon } as unknown as Electron.BrowserWindow

    setPlatform('darwin')
    applyWindowIconForTheme(aliveWin, 'dark')
    expect(setIcon).not.toHaveBeenCalled()

    setPlatform('win32')
    applyWindowIconForTheme(deadWin, 'dark')
    expect(setIcon).not.toHaveBeenCalled()

    applyWindowIconForTheme(aliveWin, 'dark')
    expect(setIcon).toHaveBeenCalledTimes(1)
    expect(setIcon).toHaveBeenLastCalledWith(expect.objectContaining({ iconPath: darkPng }))

    applyWindowIconForTheme(aliveWin, 'light')
    expect(setIcon).toHaveBeenCalledTimes(2)
    expect(setIcon).toHaveBeenLastCalledWith(expect.objectContaining({ iconPath: lightPng }))
  })
})
