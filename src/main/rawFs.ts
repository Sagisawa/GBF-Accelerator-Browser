import fs from 'node:fs'

/**
 * Returns Electron's unpatched `original-fs` when running inside Electron so staging,
 * hashing, and rebuilding `.asar` archives operate on raw disk bytes without ASAR
 * virtualization or cached `EBUSY` handles on Windows.
 */
export function getRawFs(): typeof fs {
  if (process.versions?.electron) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('original-fs') as typeof fs
    } catch {
      return fs
    }
  }
  return fs
}
