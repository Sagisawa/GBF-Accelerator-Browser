import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readBoundedResponseBytes } from '../../src/main/portableUpdateRunner'
import {
  buildWindowsPortableSwapScript,
  downloadAssetToFile,
  extractValidatedLayerZip,
  isTrustedGithubDownloadUrl,
  stageWindowsPortableZip,
  validatePortableZipArchive,
} from '../../src/main/portableUpdater'

const tempDirs: string[] = []

function makeTempDir(prefix = 'portable-wave2-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeEmptyZip(zipPath: string): void {
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  fs.writeFileSync(zipPath, eocd)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('PowerShell smart-quote injection defense', () => {
  it('doubles every Unicode single-quote variant in the swap script', () => {
    const hostile = "D:\\Games\\\u2018quo\u2019\\\u201alow\u201b"
    const ps = buildWindowsPortableSwapScript({
      pid: 42,
      targetDir: hostile,
      unpackedDir: 'D:\\Games\\stage\\unpacked',
      stagingDir: 'D:\\Games\\stage',
      exeName: 'GBF Accelerator Browser.exe',
    })
    expect(ps).toContain('\u2018\u2018quo\u2019\u2019')
    expect(ps).toContain('\u201a\u201alow\u201b\u201b')
  })

  it('rejects a drive-root target directory', () => {
    expect(() =>
      buildWindowsPortableSwapScript({
        pid: 42,
        targetDir: 'D:\\',
        unpackedDir: 'D:\\stage\\unpacked',
        stagingDir: 'D:\\stage',
        exeName: 'GBF.exe',
      }),
    ).toThrow(/drive root/)
  })

  it('backs up resources, locales and root files and restores them in the catch block', () => {
    const ps = buildWindowsPortableSwapScript({
      pid: 42,
      targetDir: 'D:\\Game',
      unpackedDir: 'D:\\Game\\data\\_update_staging\\unpacked',
      stagingDir: 'D:\\Game\\data\\_update_staging',
      exeName: 'GBF.exe',
    })
    expect(ps).toContain("$BackupDir = Join-Path $TargetDir '_update_backup'")
    expect(ps).toContain('$SwapStarted = $false')
    expect(ps).toContain('$SwapStarted = $true')
    expect(ps).toContain("foreach ($sub in @('resources', 'locales'))")
    expect(ps).toContain("$_.Name -notlike '_update_*'")
    expect(ps).toContain('backup $sub failed')
    // Failure path must restore from the backup only after the backup phase finished.
    const catchIdx = ps.indexOf('} catch {')
    expect(catchIdx).toBeGreaterThan(0)
    const catchBlock = ps.slice(catchIdx)
    expect(catchBlock).toContain('if ($SwapStarted -and (Test-Path -LiteralPath $BackupDir))')
    expect(catchBlock).toContain('robocopy.exe $backupSub')
    expect(catchBlock).toContain('Copy-Item -LiteralPath $_.FullName')
    expect(ps).toContain('/XD data resources locales _update_backup')
  })

  it('generates resources-only swap script without touching locales, root files, or data', () => {
    const ps = buildWindowsPortableSwapScript({
      pid: 99,
      targetDir: 'D:\\Game',
      unpackedDir: 'D:\\Game\\data\\_update_staging\\rebuilt',
      stagingDir: 'D:\\Game\\data\\_update_staging',
      exeName: 'GBF.exe',
      patchMode: 'resources-only',
    })
    expect(ps).toContain('$TargetPid = 99')
    expect(ps).toContain('$proc.WaitForExit(30000)')
    expect(ps).toContain('AddSeconds(15)')
    expect(ps).toContain("Join-Path $resSrc 'app.asar'")
    expect(ps).toContain('backup resources failed')
    expect(ps).toContain('/MIR /XF app-update.yml /R:8 /W:1')
    expect(ps).not.toContain("'locales'")
    expect(ps).not.toContain('robocopy root failed')
    const catchIdx = ps.indexOf('} catch {')
    expect(catchIdx).toBeGreaterThan(0)
    const catchBlock = ps.slice(catchIdx)
    expect(catchBlock).toContain('if ($SwapStarted -and (Test-Path -LiteralPath $BackupDir))')
    expect(catchBlock).toContain("Join-Path $BackupDir 'resources'")
    expect(catchBlock).not.toContain('locales')
  })
})

describe('portable staging PowerShell fallback', () => {
  it('passes archive paths through environment variables instead of interpolating source', async () => {
    const stagingDir = makeTempDir()
    const zipPath = path.join(stagingDir, "app'\u2018zip.zip")
    writeEmptyZip(zipPath)
    const calls: Array<{ file: string; args: readonly string[]; options?: Record<string, unknown> }> = []

    await stageWindowsPortableZip({
      zipPath,
      stagingDir,
      expectedExeName: 'GBF.exe',
      execFileFn: async (file, args, options) => {
        calls.push({ file, args, options: options as Record<string, unknown> })
        if (file === 'tar.exe') throw new Error('tar unavailable')
        const outDir = String((options as { env?: Record<string, string> }).env?.GBF_DEST_DIR)
        fs.mkdirSync(path.join(outDir, 'resources'), { recursive: true })
        fs.writeFileSync(path.join(outDir, 'GBF.exe'), 'exe')
        fs.writeFileSync(path.join(outDir, 'resources', 'app.asar'), 'asar')
        return { stdout: '', stderr: '' }
      },
    })

    expect(calls).toHaveLength(2)
    const psCall = calls[1]
    expect(psCall.file).toBe('powershell.exe')
    expect(psCall.args.join(' ')).toContain('$env:GBF_ZIP_PATH')
    expect(psCall.args.join(' ')).not.toContain(zipPath)
    const env = (psCall.options as { env?: Record<string, string> }).env
    expect(env?.GBF_ZIP_PATH).toBe(zipPath)
    expect(env?.GBF_DEST_DIR).toBe(path.join(stagingDir, 'unpacked'))
  })
})

describe('download redirect validation', () => {
  it('follows only trusted GitHub redirect hops and cancels each hop body', async () => {
    const dir = makeTempDir()
    const dest = path.join(dir, 'update.zip')
    const payload = Buffer.from('archive-bytes')
    const hops: string[] = []
    const fetchFn = (async (url: string | URL | Request) => {
      const target = String(url)
      hops.push(target)
      if (hops.length === 1) {
        return new Response('redirect-body', {
          status: 302,
          headers: {
            location:
              'https://objects.githubusercontent.com/releases/asset.zip',
          },
        })
      }
      if (hops.length === 2) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/asset.zip' },
        })
      }
      return new Response(payload, { status: 200 })
    }) as typeof fetch

    await expect(
      downloadAssetToFile({
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1/app.zip',
        destPath: dest,
        fetchFn,
        expectedSha256: crypto.createHash('sha256').update(payload).digest('hex'),
        validateFinalUrl: (finalUrl) => isTrustedGithubDownloadUrl(finalUrl),
      }),
    ).rejects.toThrow(/untrusted host/)
    expect(hops).toHaveLength(2)
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('rejects a redirect chain longer than five hops', async () => {
    const dir = makeTempDir()
    const dest = path.join(dir, 'update.zip')
    const fetchFn = (async () =>
      new Response(null, {
        status: 302,
        headers: {
          location: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1/again.zip',
        },
      })) as typeof fetch

    await expect(
      downloadAssetToFile({
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1/app.zip',
        destPath: dest,
        fetchFn,
        validateFinalUrl: (finalUrl) => isTrustedGithubDownloadUrl(finalUrl),
      }),
    ).rejects.toThrow(/Too many download redirects/)
  })
})

describe('ZIP validation entry points', () => {
  it('exposes validation before extraction', () => {
    const dir = makeTempDir()
    const zipPath = path.join(dir, 'app.zip')
    writeEmptyZip(zipPath)
    expect(() => validatePortableZipArchive(zipPath)).not.toThrow()
  })

  it('skips invoking extraction tools for zero-entry empty layer ZIPs on both platforms', async () => {
    const dir = makeTempDir()
    const zipPath = path.join(dir, 'empty.zip')
    const destDir = path.join(dir, 'extracted')
    writeEmptyZip(zipPath)
    let called = false
    await extractValidatedLayerZip({
      zipPath,
      destDir,
      platform: 'darwin',
      execFileFn: async () => {
        called = true
        return { stdout: '', stderr: '' }
      },
    })
    await extractValidatedLayerZip({
      zipPath,
      destDir,
      platform: 'win32',
      execFileFn: async () => {
        called = true
        return { stdout: '', stderr: '' }
      },
    })
    expect(called).toBe(false)
    expect(fs.existsSync(destDir)).toBe(true)
  })

  it.runIf(process.platform === 'darwin')(
    'invokes /usr/bin/unzip on darwin for non-empty archives',
    async () => {
      const dir = makeTempDir()
      const srcDir = path.join(dir, 'src')
      const zipPath = path.join(dir, 'layer.zip')
      const destDir = path.join(dir, 'dest')
      fs.mkdirSync(srcDir, { recursive: true })
      fs.writeFileSync(path.join(srcDir, 'a.txt'), 'hello')
      const { writeZipWithPosixPaths } = await import('../../scripts/build-portable-layers.mjs')
      writeZipWithPosixPaths(srcDir, zipPath, 'darwin')
      const calls: Array<{ file: string; args: readonly string[] }> = []
      await extractValidatedLayerZip({
        zipPath,
        destDir,
        platform: 'darwin',
        execFileFn: async (file, args) => {
          calls.push({ file, args })
          return { stdout: '', stderr: '' }
        },
      })
      expect(calls).toEqual([{ file: '/usr/bin/unzip', args: ['-q', '-o', zipPath, '-d', destDir] }])
    },
  )

  it('aborts before wiping destDir when AbortSignal is already aborted', async () => {
    const dir = makeTempDir()
    const zipPath = path.join(dir, 'empty.zip')
    const destDir = path.join(dir, 'dest')
    writeEmptyZip(zipPath)
    fs.mkdirSync(destDir, { recursive: true })
    const sentinel = path.join(destDir, 'keep.txt')
    fs.writeFileSync(sentinel, 'preserve')
    const controller = new AbortController()
    controller.abort()
    await expect(
      extractValidatedLayerZip({
        zipPath,
        destDir,
        platform: 'darwin',
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(fs.existsSync(sentinel)).toBe(true)
  })

  it('aborts readBoundedResponseBytes immediately when signal fires mid-stream', async () => {
    let cancelled = false
    const stalledStream = new ReadableStream<Uint8Array>({
      start() {
        // Never enqueues or closes until cancelled.
      },
      cancel() {
        cancelled = true
      },
    })
    const resp = new Response(stalledStream, { status: 200 })
    const controller = new AbortController()
    const pending = readBoundedResponseBytes(resp, 1024, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(cancelled).toBe(true)
  })
})
