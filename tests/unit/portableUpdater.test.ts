import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  allocateUniqueFilePath,
  buildWindowsPortableSwapScript,
  classifyReleaseAssets,
  downloadAssetToFile,
  hasCompleteElectronRuntime,
  isAllowedPatchAssetUrl,
  isTrustedGithubDownloadUrl,
  parseAndValidatePortableManifest,
  parsePortableManifestElectronVersion,
  parsePortableManifestMeta,
  parseSha256SumsFile,
  pickPreferredAsset,
  stageWindowsPortableZip,
  validatePortableManifest,
  validatePortableZipArchive,
} from '../../src/main/portableUpdater'
import { serializeAsarPickleHeader } from '../../src/main/asarArchive'

const tempDirs: string[] = []

/** Writes a minimal valid (empty) ZIP central directory so the pre-check accepts it. */
function writeEmptyZip(zipPath: string): void {
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  fs.writeFileSync(zipPath, eocd)
}

/** Writes a ZIP with one central-directory entry using the given name and unix mode. */
function writeZipWithEntry(
  zipPath: string,
  name: string,
  options?: { unixMode?: number; uncompressedSize?: number },
): void {
  const nameBuf = Buffer.from(name, 'utf8')
  const central = Buffer.alloc(46 + nameBuf.length)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt32LE(options?.uncompressedSize ?? 16, 24)
  central.writeUInt16LE(nameBuf.length, 28)
  central.writeUInt32LE(((options?.unixMode ?? 0o100644) << 16) >>> 0, 38)
  nameBuf.copy(central, 46)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length, 12)
  eocd.writeUInt32LE(0, 16)
  fs.writeFileSync(zipPath, Buffer.concat([central, eocd]))
}

function makeTempDir(prefix = 'portable-updater-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('portableUpdater asset classification & selection', () => {
  const rawAssets = [
    {
      name: 'latest.yml',
      browser_download_url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/latest.yml',
      size: 400,
    },
    {
      name: 'GBF-Accelerator-Browser-Setup-1.2.0.exe.blockmap',
      browser_download_url:
        'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-Setup-1.2.0.exe.blockmap',
      size: 120000,
    },
    {
      name: 'GBF-Accelerator-Browser-Setup-1.2.0.exe',
      browser_download_url:
        'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-Setup-1.2.0.exe',
      size: 95000000,
      digest: 'sha256:' + 'a'.repeat(64),
    },
    {
      name: 'GBF-Accelerator-Browser-1.2.0-win.zip',
      browser_download_url:
        'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-1.2.0-win.zip',
      size: 130000000,
      digest: 'sha256:' + 'b'.repeat(64),
    },
    {
      name: 'GBF-Accelerator-Browser-1.2.0-universal.dmg',
      browser_download_url:
        'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-1.2.0-universal.dmg',
      size: 150000000,
    },
    {
      name: 'GBF-Accelerator-Browser-1.2.0-universal-mac.zip',
      browser_download_url:
        'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-1.2.0-universal-mac.zip',
      size: 145000000,
    },
    {
      name: 'evil-win.zip',
      browser_download_url: 'https://evil.example.com/evil-win.zip',
      size: 100,
    },
  ]

  it('ignores metadata/blockmap/untrusted assets and classifies supported binaries', () => {
    const assets = classifyReleaseAssets(rawAssets)
    expect(assets.map((a) => [a.kind, a.name, a.sha256])).toEqual([
      ['nsis', 'GBF-Accelerator-Browser-Setup-1.2.0.exe', 'a'.repeat(64)],
      ['win-zip', 'GBF-Accelerator-Browser-1.2.0-win.zip', 'b'.repeat(64)],
      ['mac-dmg', 'GBF-Accelerator-Browser-1.2.0-universal.dmg', null],
      ['mac-zip', 'GBF-Accelerator-Browser-1.2.0-universal-mac.zip', null],
    ])
  })

  it('picks preferred assets per platform and installMode (macOS prefers .dmg with .zip fallback)', () => {
    const assets = classifyReleaseAssets(rawAssets)

    expect(
      pickPreferredAsset(assets, {
        platform: 'win32',
        arch: 'x64',
        installMode: 'nsis',
      })?.kind,
    ).toBe('nsis')

    expect(
      pickPreferredAsset(assets, {
        platform: 'win32',
        arch: 'x64',
        installMode: 'portable',
      })?.kind,
    ).toBe('win-zip')

    expect(
      pickPreferredAsset(assets, {
        platform: 'darwin',
        arch: 'arm64',
        installMode: 'download-only',
      })?.kind,
    ).toBe('mac-dmg')

    // Falls back to legacy mac-zip if a release lacks .dmg
    const zipOnly = assets.filter((a) => a.kind !== 'mac-dmg')
    expect(
      pickPreferredAsset(zipOnly, {
        platform: 'darwin',
        arch: 'arm64',
        installMode: 'download-only',
      })?.kind,
    ).toBe('mac-zip')
  })
})

describe('portableUpdater URL validation & file allocation', () => {
  it('validates trusted GitHub hosts and rejects insecure or untrusted URLs', () => {
    const ghUrl =
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/app-win.zip'
    expect(isTrustedGithubDownloadUrl(ghUrl)).toBe(true)
    expect(
      isTrustedGithubDownloadUrl('https://release-assets.githubusercontent.com/file.zip'),
    ).toBe(true)
    expect(isTrustedGithubDownloadUrl('https://untrusted.example.org/file.zip')).toBe(false)
    expect(isTrustedGithubDownloadUrl('http://github.com/file.zip')).toBe(false)
    // Without an explicit custom feed (production GitHub path) loopback assets are untrusted.
    expect(isTrustedGithubDownloadUrl('http://127.0.0.1:8080/file.zip')).toBe(false)
    expect(isTrustedGithubDownloadUrl('http://localhost:8080/file.zip')).toBe(false)
  })

  it('only trusts loopback assets while a loopback custom feed is configured', () => {
    const loopbackFeed = 'http://127.0.0.1:18080'
    // Same origin as the feed.
    expect(isTrustedGithubDownloadUrl('http://127.0.0.1:18080/file.zip', loopbackFeed)).toBe(true)
    // Cross-port local testing keeps working (feed and archive on different ports).
    expect(isTrustedGithubDownloadUrl('http://127.0.0.1:9000/file.zip', loopbackFeed)).toBe(true)
    expect(isTrustedGithubDownloadUrl('http://localhost:9000/file.zip', loopbackFeed)).toBe(true)
    // Loopback assets are rejected when the configured feed is remote.
    expect(
      isTrustedGithubDownloadUrl('http://127.0.0.1:8080/file.zip', 'https://updates.example.com'),
    ).toBe(false)
    // A remote custom feed still trusts its own origin.
    expect(
      isTrustedGithubDownloadUrl('https://updates.example.com/app.zip', 'https://updates.example.com'),
    ).toBe(true)
    expect(
      isTrustedGithubDownloadUrl('https://updates.example.com:8443/app.zip', 'https://updates.example.com'),
    ).toBe(false)
    // Unparsable or non-http(s) feeds never widen the allow-list.
    expect(isTrustedGithubDownloadUrl('http://127.0.0.1:8080/file.zip', 'not a url')).toBe(false)
    expect(isTrustedGithubDownloadUrl('http://127.0.0.1:8080/file.zip', '   ')).toBe(false)
    expect(isTrustedGithubDownloadUrl('file:///tmp/app.zip', 'file:///tmp')).toBe(false)
  })

  it('allocates unique file paths without overwriting existing downloads', () => {
    const dir = makeTempDir()
    expect(allocateUniqueFilePath(dir, 'update.dmg')).toBe(path.join(dir, 'update.dmg'))

    fs.writeFileSync(path.join(dir, 'update.dmg'), 'v1')
    expect(allocateUniqueFilePath(dir, 'update.dmg')).toBe(path.join(dir, 'update (1).dmg'))

    fs.writeFileSync(path.join(dir, 'update (1).dmg'), 'v2')
    expect(allocateUniqueFilePath(dir, 'update.dmg')).toBe(path.join(dir, 'update (2).dmg'))
  })
})

describe('portableUpdater download, staging, and swap script', () => {
  it('streams download, reports progress, and verifies SHA-256', async () => {
    const dir = makeTempDir()
    const payload = Buffer.from('hello-gbf-portable-archive-payload')
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex')
    const destPath = path.join(dir, 'app-win.zip')

    const progressEvents: number[] = []
    const res = await downloadAssetToFile({
      url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/app-win.zip',
      destPath,
      expectedSize: payload.byteLength,
      expectedSha256: expectedSha,
      fetchFn: (async () =>
        new Response(payload, {
          status: 200,
          headers: { 'content-length': String(payload.byteLength) },
        })) as typeof fetch,
      onProgress: (p) => progressEvents.push(p.percent),
    })

    expect(res.filePath).toBe(destPath)
    expect(res.size).toBe(payload.byteLength)
    expect(res.sha256).toBe(expectedSha)
    expect(fs.readFileSync(destPath)).toEqual(payload)
    expect(fs.existsSync(`${destPath}.part`)).toBe(false)
    expect(progressEvents.at(-1)).toBe(100)
  })

  it('cleans up .part file on SHA-256 mismatch or abort', async () => {
    const dir = makeTempDir()
    const destPath = path.join(dir, 'app-win.zip')
    const payload = Buffer.from('corrupt-bytes')

    await expect(
      downloadAssetToFile({
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/app-win.zip',
        destPath,
        expectedSize: payload.byteLength,
        expectedSha256: '0'.repeat(64),
        fetchFn: (async () => new Response(payload, { status: 200 })) as typeof fetch,
      }),
    ).rejects.toThrow(/SHA-256/)
    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.existsSync(`${destPath}.part`)).toBe(false)

    const controller = new AbortController()
    controller.abort()
    await expect(
      downloadAssetToFile({
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/app-win.zip',
        destPath,
        signal: controller.signal,
        fetchFn: (async () => {
          throw new DOMException('Aborted', 'AbortError')
        }) as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(fs.existsSync(`${destPath}.part`)).toBe(false)
    expect(fs.readdirSync(dir).some((name) => name.endsWith('.part'))).toBe(false)
  })

  it('surfaces a write-stream error (ENOSPC/EACCES) as a rejection instead of crashing', async () => {
    const dir = makeTempDir()
    // The destination's parent is a regular file, so opening the `.part` stream fails with
    // ENOTDIR — the same async `error` path a disk-full / permission failure takes.
    const blocker = path.join(dir, 'not-a-directory')
    fs.writeFileSync(blocker, 'x')
    const destPath = path.join(blocker, 'app-win.zip')
    const payload = Buffer.from('payload-that-cannot-be-written')

    await expect(
      downloadAssetToFile({
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/app-win.zip',
        destPath,
        expectedSize: payload.byteLength,
        fetchFn: (async () =>
          new Response(payload, {
            status: 200,
            headers: { 'content-length': String(payload.byteLength) },
          })) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(Error)

    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.part'))).toEqual([])
  })

  it('unblocks promptly when aborted mid-stream during stalled reader.read() and removes .part files', async () => {
    const dir = makeTempDir()
    const destPath = path.join(dir, 'app-win.zip')
    const controller = new AbortController()
    let notifyFirstChunkDelivered!: () => void
    const firstChunkDelivered = new Promise<void>((resolve) => {
      notifyFirstChunkDelivered = resolve
    })

    let pullCount = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        pullCount += 1
        if (pullCount === 1) {
          ctrl.enqueue(new Uint8Array([1, 2, 3, 4]))
          notifyFirstChunkDelivered()
          return
        }
        // Stall subsequent reads indefinitely until canceled/aborted
        return new Promise<void>(() => {})
      },
    })

    const downloadPromise = downloadAssetToFile({
      url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/app-win.zip',
      destPath,
      expectedSize: 1024,
      signal: controller.signal,
      fetchFn: (async () =>
        new Response(stream, {
          status: 200,
          headers: { 'content-length': '1024' },
        })) as typeof fetch,
    })

    await firstChunkDelivered
    controller.abort()

    await expect(downloadPromise).rejects.toMatchObject({ name: 'AbortError' })
    expect(fs.existsSync(destPath)).toBe(false)
    expect(fs.readdirSync(dir).some((name) => name.endsWith('.part'))).toBe(false)
  })

  it('stages extracted portable files and unwraps single top-level directory', async () => {
    const stagingDir = makeTempDir()
    const zipPath = path.join(stagingDir, 'app-win.zip')
    writeEmptyZip(zipPath)

    const staged = await stageWindowsPortableZip({
      zipPath,
      stagingDir,
      expectedExeName: 'GBF Accelerator Browser.exe',
      execFileFn: async (_file, args) => {
        const outDir = args[args.indexOf('-C') + 1]
        const nested = path.join(outDir, 'GBF-Accelerator-Browser-1.2.0-win')
        fs.mkdirSync(path.join(nested, 'resources'), { recursive: true })
        fs.writeFileSync(path.join(nested, 'GBF Accelerator Browser.exe'), 'exe')
        fs.writeFileSync(path.join(nested, 'resources', 'app.asar'), 'asar')
        return { stdout: '', stderr: '' }
      },
    })

    expect(staged.exeName).toBe('GBF Accelerator Browser.exe')
    expect(staged.unpackedRootDir).toBe(
      path.join(stagingDir, 'unpacked', 'GBF-Accelerator-Browser-1.2.0-win'),
    )
  })

  // The PowerShell branch below spawns a real powershell.exe process, which costs
  // several seconds on a cold CI runner; the default 5s vitest budget is not
  // enough headroom for that and produces flaky timeouts, not real failures.
  it('builds a safe Windows PowerShell swap script that preserves data/ and passes PS parser', () => {
    const ps = buildWindowsPortableSwapScript({
      pid: 4321,
      targetDir: "D:\\Games\\O'Brien 100%Portable\\中文目录",
      unpackedDir: "D:\\Games\\O'Brien 100%Portable\\中文目录\\data\\_update_staging\\unpacked",
      stagingDir: "D:\\Games\\O'Brien 100%Portable\\中文目录\\data\\_update_staging",
      exeName: 'GBF Accelerator Browser.exe',
    })

    expect(ps).toContain('WaitForExit(30000)')
    expect(ps).toContain('StartsWith($TargetDirPrefix')
    expect(ps).toContain("O''Brien 100%Portable")
    expect(ps).toContain('/XD data resources locales')
    expect(ps).toContain('& robocopy.exe $resSrc $resDst /MIR')
    expect(ps).toContain('Start-Process -FilePath $exePath')

    if (process.platform === 'win32') {
      const tmpDir = makeTempDir()
      const scriptPath = path.join(tmpDir, 'syntax-check.ps1')
      fs.writeFileSync(scriptPath, `\uFEFF${ps}`, 'utf8')
      const errors = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${scriptPath.replace(/'/g, "''")}', [ref]$null, [ref]$e); $e.Count`,
        ],
        { encoding: 'utf8', timeout: 15_000 },
      ).trim()
      expect(errors).toBe('0')
    }

    expect(() =>
      buildWindowsPortableSwapScript({
        pid: 4321,
        targetDir: 'D:\\Bad\nPath',
        unpackedDir: 'D:\\Good',
        stagingDir: 'D:\\Good',
        exeName: 'app.exe',
      }),
    ).toThrow(/unsafe characters/)
  }, 20_000)
})

describe('validatePortableZipArchive', () => {
  it('accepts an empty central directory', () => {
    const dir = makeTempDir()
    const zipPath = path.join(dir, 'app.zip')
    writeEmptyZip(zipPath)
    expect(() => validatePortableZipArchive(zipPath)).not.toThrow()
  })

  it('rejects traversal, absolute, drive-letter and symlink entries', () => {
    const dir = makeTempDir()
    const cases: Array<[string, { unixMode?: number }]> = [
      ['../evil.exe', {}],
      ['/abs/evil.exe', {}],
      ['C:/evil.exe', {}],
      ['link.exe', { unixMode: 0o120777 }],
    ]
    for (const [name, options] of cases) {
      const zipPath = path.join(dir, `bad-${crypto.randomBytes(3).toString('hex')}.zip`)
      writeZipWithEntry(zipPath, name, options)
      expect(() => validatePortableZipArchive(zipPath), name).toThrow()
    }
  })

  it('rejects archives whose declared expansion exceeds the cap', () => {
    const dir = makeTempDir()
    const zipPath = path.join(dir, 'bomb.zip')
    writeZipWithEntry(zipPath, 'huge.bin', { uncompressedSize: 0xffffffff })
    expect(() => validatePortableZipArchive(zipPath)).toThrow(/expands/)
  })

  it('parses SHA256SUMS.txt entries for one file', () => {
    const hash = 'a'.repeat(64)
    const text = `deadbeef
${hash} *GBF.zip
`
    expect(parseSha256SumsFile(text, 'GBF.zip')).toBe(hash)
    expect(parseSha256SumsFile(text, 'missing.zip')).toBeNull()
  })
})

describe('layered portable manifest helpers', () => {
  it('parses manifest Electron version and classifies manifest assets without breaking win-zip', () => {
    expect(parsePortableManifestElectronVersion('portable-manifest-electron45.8.3.json')).toBe('45.8.3')
    expect(parsePortableManifestElectronVersion('portable-manifest-electron45.8.3-beta.1.json')).toBe('45.8.3-beta.1')
    expect(parsePortableManifestElectronVersion('latest.json')).toBeNull()

    const assets = classifyReleaseAssets([
      {
        name: 'portable-manifest-electron45.8.3.json',
        browser_download_url:
          'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.10.1/portable-manifest-electron45.8.3.json',
        size: 1024,
        digest: `sha256:${'a'.repeat(64)}`,
      },
      {
        name: 'GBF-Accelerator-Browser-1.10.1-win.zip',
        browser_download_url:
          'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.10.1/GBF-Accelerator-Browser-1.10.1-win.zip',
        size: 160000000,
      },
    ])
    expect(assets[0]).toMatchObject({
      kind: 'win-portable-manifest',
      electronVersion: '45.8.3',
      sha256: 'a'.repeat(64),
    })

    // Only win32 portable x64 with matching electronVersion and complete runtime prefers manifest.
    expect(
      pickPreferredAsset(assets, {
        platform: 'win32',
        arch: 'x64',
        installMode: 'portable',
        currentElectronVersion: '45.8.3',
        hasCompleteRuntime: true,
      })?.kind,
    ).toBe('win-portable-manifest')
    expect(
      pickPreferredAsset(assets, {
        platform: 'win32',
        arch: 'x64',
        installMode: 'portable',
        currentElectronVersion: '44.0.0',
        hasCompleteRuntime: true,
      })?.kind,
    ).toBe('win-zip')
    expect(
      pickPreferredAsset(assets, {
        platform: 'win32',
        arch: 'x64',
        installMode: 'portable',
        currentElectronVersion: '45.8.3',
        hasCompleteRuntime: false,
      })?.kind,
    ).toBe('win-zip')
    expect(
      pickPreferredAsset(assets, {
        platform: 'win32',
        arch: 'arm64',
        installMode: 'portable',
        currentElectronVersion: '45.8.3',
        hasCompleteRuntime: true,
      })?.kind,
    ).toBe('win-zip')
  })

  it('strictly validates initial patch asset URLs and local runtime completeness', () => {
    const repo = 'https://github.com/Sagisawa/GBF-Accelerator-Assets'
    expect(
      isAllowedPatchAssetUrl(
        `${repo}/releases/download/browser-v1.10.1/app-code.zip`,
        repo,
        'browser-v1.10.1',
      ),
    ).toBe(true)
    expect(
      isAllowedPatchAssetUrl(
        `${repo}/releases/download/browser-v1.10.0/app-code.zip`,
        repo,
        'browser-v1.10.1',
      ),
    ).toBe(false)
    expect(
      isAllowedPatchAssetUrl(
        `${repo}/releases/download/browser-v1.10.1/app-code.zip?foo=1`,
        repo,
        'browser-v1.10.1',
      ),
    ).toBe(false)
    expect(
      isAllowedPatchAssetUrl(
        'https://github.com/Evil/Repo/releases/download/browser-v1.10.1/app-code.zip',
        repo,
        'browser-v1.10.1',
      ),
    ).toBe(false)

    const existing = new Set([
      path.join('D:\\App', 'GBF.exe'),
      path.join('D:\\App', 'resources.pak'),
      path.join('D:\\App', 'chrome_100_percent.pak'),
      path.join('D:\\App', 'v8_context_snapshot.bin'),
      path.join('D:\\App', 'icudtl.dat'),
      path.join('D:\\App', 'ffmpeg.dll'),
      path.join('D:\\App', 'locales', 'en-US.pak'),
    ])
    expect(hasCompleteElectronRuntime('D:\\App', 'GBF.exe', (p) => existing.has(p))).toBe(true)
    existing.delete(path.join('D:\\App', 'ffmpeg.dll'))
    expect(hasCompleteElectronRuntime('D:\\App', 'GBF.exe', (p) => existing.has(p))).toBe(false)
  })

  it('validates portable manifest schema and rejects unsafe or missing entries', () => {
    const codeBytes = Buffer.from('{"version":"1.10.1"}')
    const headerJsonBytes = Buffer.from(
      JSON.stringify({
        files: {
          'package.json': {
            size: codeBytes.length,
            offset: '0',
            integrity: {
              algorithm: 'SHA256',
              hash: crypto.createHash('sha256').update(codeBytes).digest('hex'),
            },
          },
        },
      }),
    )
    const fullAsar = Buffer.concat([serializeAsarPickleHeader(headerJsonBytes), codeBytes])
    const valid = {
      schemaVersion: 1,
      appVersion: '1.10.1',
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.8.3',
      asar: {
        sha256: crypto.createHash('sha256').update(fullAsar).digest('hex'),
        size: fullAsar.length,
        headerJsonBase64: headerJsonBytes.toString('base64'),
      },
      extraResources: [
        {
          path: 'engine/Chrome.exe',
          size: 4,
          sha256: crypto.createHash('sha256').update('test').digest('hex'),
          layer: 'engine',
        },
      ],
      layers: {
        code: { file: 'app-code.zip', size: 10, sha256: '1'.repeat(64) },
        engine: { file: 'engine-win-x64.zip', size: 20, sha256: '2'.repeat(64) },
      },
    }

    expect(() =>
      validatePortableManifest(valid, { appVersion: '1.10.1', electronVersion: '45.8.3' }),
    ).not.toThrow()
    expect(() =>
      validatePortableManifest(valid, { appVersion: '1.10.2', electronVersion: '45.8.3' }),
    ).toThrow(/appVersion/)
    expect(() =>
      validatePortableManifest(
        { ...valid, extraResources: [{ ...valid.extraResources[0], path: 'elevate.exe', layer: 'static' }] },
        { appVersion: '1.10.1', electronVersion: '45.8.3' },
      ),
    ).toThrow()
    expect(() =>
      validatePortableManifest(
        { ...valid, extraResources: [] },
        { appVersion: '1.10.1', electronVersion: '45.8.3' },
      ),
    ).toThrow(/engine binary/)
    expect(() =>
      validatePortableManifest(
        {
          ...valid,
          extraResources: [
            ...valid.extraResources,
            { path: 'empty.txt', size: 0, sha256: 'c'.repeat(64), layer: 'static' },
          ],
          layers: {
            ...valid.layers,
            static: { file: 'extra-static.zip', size: 22, sha256: '3'.repeat(64) },
          },
        },
        { appVersion: '1.10.1', electronVersion: '45.8.3' },
      ),
    ).toThrow(/Zero-byte/)
    expect(() =>
      validatePortableManifest(
        { ...valid, layers: { code: { file: '../evil.zip', size: 10, sha256: '1'.repeat(64) }, engine: valid.layers.engine } },
        { appVersion: '1.10.1', electronVersion: '45.8.3' },
      ),
    ).toThrow(/filename/)
  })

  it('parses and validates darwin universal manifests and rejects nested bundles or .lproj entries', () => {
    expect(
      parsePortableManifestMeta('portable-manifest-darwin-universal-electron45.8.3.json'),
    ).toEqual({
      platform: 'darwin',
      arch: 'universal',
      electronVersion: '45.8.3',
      kind: 'mac-portable-manifest',
    })
    expect(
      parsePortableManifestElectronVersion(
        'portable-manifest-darwin-universal-electron45.8.3-beta.1.json',
      ),
    ).toBe('45.8.3-beta.1')

    const codeBytes = Buffer.from('{"version":"1.10.1"}')
    const headerJsonBytes = Buffer.from(
      JSON.stringify({
        files: {
          'package.json': {
            size: codeBytes.length,
            offset: '0',
            integrity: {
              algorithm: 'SHA256',
              hash: crypto.createHash('sha256').update(codeBytes).digest('hex'),
            },
          },
        },
      }),
    )
    const fullAsar = Buffer.concat([serializeAsarPickleHeader(headerJsonBytes), codeBytes])
    const macValid = {
      schemaVersion: 1,
      appVersion: '1.10.1',
      platform: 'darwin',
      arch: 'universal',
      electronVersion: '45.8.3',
      asar: {
        sha256: crypto.createHash('sha256').update(fullAsar).digest('hex'),
        size: fullAsar.length,
        headerJsonBase64: headerJsonBytes.toString('base64'),
      },
      extraResources: [
        {
          path: 'engine/Chrome',
          size: 4,
          sha256: crypto.createHash('sha256').update('test').digest('hex'),
          layer: 'engine',
        },
      ],
      layers: {
        code: { file: 'darwin-universal-app-code.zip', size: 10, sha256: '1'.repeat(64) },
        engine: { file: 'darwin-universal-engine.zip', size: 20, sha256: '2'.repeat(64) },
      },
    }

    const parsed = parseAndValidatePortableManifest(macValid, {
      appVersion: '1.10.1',
      electronVersion: '45.8.3',
      platform: 'darwin',
      arch: 'universal',
    })
    expect(parsed.manifest.platform).toBe('darwin')
    expect(parsed.manifest.arch).toBe('universal')

    for (const forbidden of [
      'nested/Foo.app/info.plist',
      'nested/Bar.framework/Bar',
      'en.lproj/InfoPlist.strings',
      'static/.DS_Store',
    ]) {
      expect(() =>
        validatePortableManifest(
          {
            ...macValid,
            extraResources: [
              ...macValid.extraResources,
              { path: forbidden, size: 4, sha256: 'c'.repeat(64), layer: 'static' },
            ],
            layers: {
              ...macValid.layers,
              static: { file: 'darwin-universal-static.zip', size: 22, sha256: '3'.repeat(64) },
            },
          },
          {
            appVersion: '1.10.1',
            electronVersion: '45.8.3',
            platform: 'darwin',
            arch: 'universal',
          },
        ),
      ).toThrow(/invalid extraResource path/)
    }

    const classified = classifyReleaseAssets([
      {
        name: 'portable-manifest-darwin-universal-electron45.8.3.json',
        browser_download_url:
          'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.10.1/portable-manifest-darwin-universal-electron45.8.3.json',
        size: 1024,
        digest: `sha256:${'d'.repeat(64)}`,
      },
    ])
    expect(classified[0]).toMatchObject({
      kind: 'mac-portable-manifest',
      electronVersion: '45.8.3',
      sha256: 'd'.repeat(64),
    })
  })
})
