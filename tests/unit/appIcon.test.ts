import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  createEmptyMock,
  createFromDataURLMock,
  createFromPathMock,
  dockSetIconMock,
  electronAppMock,
  nativeImageApi,
} = vi.hoisted(() => {
  const dockSetIconMock = vi.fn()
  const createFromPathMock = vi.fn((iconPath: string) => ({
    isEmpty: () => false,
    iconPath,
  }))

  interface MockBitmapImage {
    width: number
    height: number
    isEmpty: () => boolean
    getSize: () => { width: number; height: number }
    resize: ReturnType<typeof vi.fn>
    toPNG: ReturnType<typeof vi.fn>
  }

  const makeBitmapImage = (
    width: number,
    height: number,
    empty = false,
    emptyPng = false,
  ): MockBitmapImage => ({
    width,
    height,
    isEmpty: () => empty,
    getSize: () => ({ width, height }),
    resize: vi.fn((opts: { width?: number; height?: number }) => {
      const nextWidth =
        opts.width ??
        (opts.height && height > 0 ? Math.round((width * opts.height) / height) : width)
      const nextHeight =
        opts.height ??
        (opts.width && width > 0 ? Math.round((height * opts.width) / width) : height)
      return makeBitmapImage(nextWidth, nextHeight, empty, emptyPng)
    }),
    toPNG: vi.fn(() =>
      empty || emptyPng ? Buffer.alloc(0) : Buffer.from(`png-${width}x${height}`),
    ),
  })

  const createFromDataURLMock = vi.fn((dataUrl: string) => {
    if (dataUrl.includes('svg') || dataUrl.includes('empty')) {
      return makeBitmapImage(0, 0, true)
    }
    if (dataUrl.includes('16x16')) {
      return makeBitmapImage(16, 16, false)
    }
    if (dataUrl.includes('64x48')) {
      return makeBitmapImage(64, 48, false)
    }
    if (dataUrl.includes('48x64')) {
      return makeBitmapImage(48, 64, false)
    }
    if (dataUrl.includes('zero-png')) {
      return makeBitmapImage(48, 48, false, true)
    }
    return makeBitmapImage(48, 48, false)
  })

  const createEmptyMock = vi.fn(() => {
    const representations: Array<{ scaleFactor?: number; buffer?: Buffer; width?: number; height?: number }> = []
    return {
      representations,
      addRepresentation: vi.fn((opts: { scaleFactor?: number; buffer?: Buffer; width?: number; height?: number }) => {
        representations.push(opts)
      }),
      isEmpty: () => representations.length === 0,
      getScaleFactors: () => representations.map((r) => r.scaleFactor ?? 1),
    }
  })

  const nativeImageApi = {
    createFromPath: createFromPathMock,
    createFromDataURL: createFromDataURLMock,
    createEmpty: createEmptyMock,
  }

  const electronAppMock = {
    isPackaged: false,
    getAppPath: vi.fn<() => string>(() => process.cwd()),
    dock: {
      setIcon: dockSetIconMock,
    },
  }
  return {
    createEmptyMock,
    createFromDataURLMock,
    createFromPathMock,
    dockSetIconMock,
    electronAppMock,
    nativeImageApi,
  }
})

vi.mock('electron', () => ({
  app: electronAppMock,
  nativeImage: nativeImageApi,
  shell: {
    readShortcutLink: vi.fn(),
  },
}))

import {
  applyMacDockIcon,
  applyWindowIconForTheme,
  createMenuIconFromDataUrl,
  isPathInsideRoot,
  resetAppIconCacheForTests,
  resolveAppIconPath,
  resolveExtensionAssetFilePath,
  resolveExtensionIconFromDir,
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
  createFromDataURLMock.mockClear()
  createEmptyMock.mockClear()
  nativeImageApi.createEmpty = createEmptyMock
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

describe('createMenuIconFromDataUrl', () => {
  it('returns undefined for null, empty, non-image URLs, and undecodable images while caching negative decodes', () => {
    expect(createMenuIconFromDataUrl(null)).toBeUndefined()
    expect(createMenuIconFromDataUrl('')).toBeUndefined()
    expect(createMenuIconFromDataUrl('https://example.com/icon.png')).toBeUndefined()
    expect(createFromDataURLMock).not.toHaveBeenCalled()

    const svgDataUrl = 'data:image/svg+xml;base64,PHN2Zy8+'
    expect(createMenuIconFromDataUrl(svgDataUrl)).toBeUndefined()
    expect(createMenuIconFromDataUrl(svgDataUrl)).toBeUndefined()
    expect(createFromDataURLMock).toHaveBeenCalledTimes(1)
  })

  it('builds a 1x and 2x Retina composite icon for larger sources, omits width/height on PNG buffers, and caches results', () => {
    const pngDataUrl = 'data:image/png;base64,48x48'
    const icon = createMenuIconFromDataUrl(pngDataUrl) as unknown as {
      representations: Array<{
        scaleFactor?: number
        buffer?: Buffer
        width?: number
        height?: number
      }>
      isEmpty: () => boolean
    }
    expect(icon).toBeDefined()
    expect(icon.isEmpty()).toBe(false)
    expect(icon.representations).toHaveLength(2)
    expect(icon.representations[0]).toEqual({
      scaleFactor: 1,
      buffer: Buffer.from('png-16x16'),
    })
    expect(icon.representations[1]).toEqual({
      scaleFactor: 2,
      buffer: Buffer.from('png-32x32'),
    })
    expect(icon.representations[0].width).toBeUndefined()
    expect(icon.representations[0].height).toBeUndefined()

    const cached = createMenuIconFromDataUrl(pngDataUrl)
    expect(cached).toBe(icon)
    expect(createFromDataURLMock).toHaveBeenCalledTimes(1)

    resetAppIconCacheForTests()
    createMenuIconFromDataUrl(pngDataUrl)
    expect(createFromDataURLMock).toHaveBeenCalledTimes(2)
  })

  it('adds only the 1x representation when the source icon is already 16x16 or smaller', () => {
    const icon = createMenuIconFromDataUrl('data:image/png;base64,16x16') as unknown as {
      representations: Array<{ scaleFactor?: number; buffer?: Buffer }>
    }
    expect(icon.representations).toHaveLength(1)
    expect(icon.representations[0]).toEqual({
      scaleFactor: 1,
      buffer: Buffer.from('png-16x16'),
    })
  })

  it('falls back to resized 1x image when nativeImage.createEmpty is unavailable', () => {
    ;(nativeImageApi as { createEmpty?: unknown }).createEmpty = undefined
    const icon = createMenuIconFromDataUrl('data:image/png;base64,fallback') as unknown as {
      width: number
      height: number
    }
    expect(icon).toBeDefined()
    expect(icon.width).toBe(16)
    expect(icon.height).toBe(16)
  })

  it('preserves aspect ratio for non-square wide and tall icons at 1x and 2x', () => {
    const wide = createMenuIconFromDataUrl('data:image/png;base64,64x48') as unknown as {
      representations: Array<{ scaleFactor?: number; buffer?: Buffer }>
    }
    expect(wide.representations).toEqual([
      { scaleFactor: 1, buffer: Buffer.from('png-16x12') },
      { scaleFactor: 2, buffer: Buffer.from('png-32x24') },
    ])

    const tall = createMenuIconFromDataUrl('data:image/png;base64,48x64') as unknown as {
      representations: Array<{ scaleFactor?: number; buffer?: Buffer }>
    }
    expect(tall.representations).toEqual([
      { scaleFactor: 1, buffer: Buffer.from('png-12x16') },
      { scaleFactor: 2, buffer: Buffer.from('png-24x32') },
    ])
  })

  it('falls back to resized 1x image when no PNG representations were added', () => {
    createEmptyMock.mockImplementationOnce(() => ({
      representations: [],
      addRepresentation: vi.fn(),
      // Intentionally omit isEmpty to verify addedCount guards fallback
    }) as unknown as ReturnType<typeof createEmptyMock>)

    const icon = createMenuIconFromDataUrl('data:image/png;base64,zero-png') as unknown as {
      width: number
      height: number
    }
    expect(icon).toBeDefined()
    expect(icon.width).toBe(16)
    expect(icon.height).toBe(16)
  })
})

describe('resolveExtensionAssetFilePath containment', () => {
  function makeDirs(): { root: string; ext: string; outside: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'appicon-contain-'))
    tempDirs.push(root)
    const ext = path.join(root, 'ext')
    const outside = path.join(root, 'outside')
    fs.mkdirSync(path.join(ext, 'icons'), { recursive: true })
    fs.mkdirSync(outside, { recursive: true })
    return { root, ext, outside }
  }

  it('resolves a regular file inside the extension directory', () => {
    const { ext } = makeDirs()
    const icon = path.join(ext, 'icons', 'badge.png')
    fs.writeFileSync(icon, 'png')
    expect(resolveExtensionAssetFilePath(ext, './icons/badge.png')).toBe(fs.realpathSync(icon))
  })

  it('rejects traversal and symlinks that escape the extension directory', () => {
    const { ext, outside } = makeDirs()
    const secret = path.join(outside, 'secret.png')
    fs.writeFileSync(secret, 'secret')
    expect(resolveExtensionAssetFilePath(ext, '../outside/secret.png')).toBeUndefined()
    try {
      fs.symlinkSync(secret, path.join(ext, 'icons', 'link.png'), 'file')
    } catch {
      return
    }
    expect(resolveExtensionAssetFilePath(ext, 'icons/link.png')).toBeUndefined()
    // A declared read-only source root legitimately authorises the linked asset, and the
    // resolver hands back the real path so a later symlink swap cannot redirect the read.
    expect(resolveExtensionAssetFilePath(ext, 'icons/link.png', [outside])).toBe(
      fs.realpathSync(path.join(ext, 'icons', 'link.png')),
    )
  })

  it('honours extra allowed roots when resolving manifest icons', () => {
    const { root, ext } = makeDirs()
    const sourceIcons = path.join(root, 'source-icons')
    fs.mkdirSync(sourceIcons, { recursive: true })
    const sourceIcon = path.join(sourceIcons, 'icon.png')
    fs.writeFileSync(sourceIcon, 'png')
    fs.writeFileSync(
      path.join(ext, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'x', icons: { '48': 'icons/icon.png' } }),
      'utf8',
    )
    try {
      fs.symlinkSync(sourceIcons, path.join(ext, 'icons'), 'dir')
    } catch {
      return
    }
    expect(resolveExtensionIconFromDir(ext)).toBeUndefined()
    expect(resolveExtensionIconFromDir(ext, { extraAllowedRoots: [root] })).toBe(
      fs.realpathSync(path.join(ext, 'icons', 'icon.png')),
    )
  })
})

describe('isPathInsideRoot containment', () => {
  it('accepts equal and nested paths but rejects siblings and parents', () => {
    const root = path.join(os.tmpdir(), 'contain-root')
    expect(isPathInsideRoot(root, root)).toBe(true)
    expect(isPathInsideRoot(root, path.join(root, 'icons', 'a.png'))).toBe(true)
    expect(isPathInsideRoot(root, path.join(root, '..', 'escape', 'a.png'))).toBe(false)
    expect(isPathInsideRoot(path.join(root, 'icons'), path.join(root, 'images', 'a.png'))).toBe(
      false,
    )
  })

  it('treats Windows drive-letter casing and drive roots case-insensitively', () => {
    if (process.platform !== 'win32') return
    expect(isPathInsideRoot('C:\\App\\Renderer', 'c:\\app\\RENDERER\\index.html')).toBe(true)
    expect(isPathInsideRoot('C:\\', 'c:\\app\\index.html')).toBe(true)
    expect(isPathInsideRoot('C:\\', 'D:\\app\\index.html')).toBe(false)
  })
})
