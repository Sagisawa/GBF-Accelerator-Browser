import fs from 'node:fs'
import path from 'node:path'

/**
 * Checks whether a Windows application directory contains an NSIS uninstaller executable.
 */
export function hasWindowsNsisUninstaller(
  execDir: string,
  readdirFn: (p: string) => string[] = fs.readdirSync,
): boolean {
  try {
    const entries = readdirFn(execDir)
    return entries.some((name) => /^uninstall.*\.exe$/i.test(name))
  } catch {
    return false
  }
}

/**
 * Probes whether an existing directory (e.g. Windows portable executable folder) is writable.
 */
export function isDirectoryWritable(
  dirPath: string,
  deps?: {
    fsWriteFileSync?: (p: string, data: string) => void
    fsRmSync?: (p: string, options: { force: boolean }) => void
  },
): boolean {
  const trimmed = dirPath?.trim()
  if (!trimmed) return false
  const writeFn = deps?.fsWriteFileSync ?? fs.writeFileSync
  const rmFn = deps?.fsRmSync ?? fs.rmSync
  const probePath = path.join(trimmed, `.write-probe-${process.pid}-${Date.now()}`)
  try {
    writeFn(probePath, '')
    try {
      rmFn(probePath, { force: true })
    } catch {
      // Ignore cleanup error for probe file if write succeeded
    }
    return true
  } catch {
    return false
  }
}

export interface ResolvePortableUserDataOptions {
  isPackaged: boolean
  platform: NodeJS.Platform
  execPath: string
  fsReaddirSync?: (p: string) => string[]
  fsMkdirSync?: (p: string, options: { recursive: boolean }) => void
  fsWriteFileSync?: (p: string, data: string) => void
  fsRmSync?: (p: string, options: { force: boolean }) => void
}

/**
 * Resolves `<exeDir>/data` for Windows portable (.zip) builds when writable;
 * returns `null` for dev mode, NSIS Setup installations, macOS, or read-only folders.
 */
export function resolvePortableUserDataDir(
  options: ResolvePortableUserDataOptions,
): string | null {
  if (!options.isPackaged || options.platform !== 'win32') {
    return null
  }
  const execPath = options.execPath?.trim()
  if (!execPath) {
    return null
  }

  const execDir = path.dirname(execPath)
  const readdirFn = options.fsReaddirSync ?? fs.readdirSync
  if (hasWindowsNsisUninstaller(execDir, readdirFn)) {
    return null
  }

  const dataDir = path.join(execDir, 'data')
  const mkdirFn = options.fsMkdirSync ?? fs.mkdirSync
  const writeFn = options.fsWriteFileSync ?? fs.writeFileSync
  const rmFn = options.fsRmSync ?? fs.rmSync
  const probePath = path.join(dataDir, `.write-probe-${process.pid}`)

  try {
    mkdirFn(dataDir, { recursive: true })
    writeFn(probePath, '')
    try {
      rmFn(probePath, { force: true })
    } catch {
      // Ignore cleanup error for probe file if write succeeded
    }
    return dataDir
  } catch {
    return null
  }
}
