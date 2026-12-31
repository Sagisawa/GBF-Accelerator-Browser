import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: true },
  BaseWindow: class {},
  clipboard: { writeText: vi.fn() },
  dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })), showErrorBox: vi.fn() },
  shell: {
    openExternal: vi.fn(async () => {}),
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
  },
}))

import {
  buildPortableLayers,
  verifyLayerZipEntries,
  writeZipWithPosixPaths,
} from '../../scripts/build-portable-layers.mjs'
import {
  rebuildAsarFromManifest,
  serializeAsarPickleHeader,
} from '../../src/main/asarArchive'
import { buildWindowsPortableSwapScript } from '../../src/main/portableUpdater'
import { UpdaterManager } from '../../src/main/updaterManager'

const tempDirs: string[] = []
const servers: http.Server[] = []

function makeTempDir(prefix = 'build-layers-e2e-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase()
}

function writeSyntheticAsar(targetPath: string, entries: Record<string, Buffer>): Buffer {
  const root: { files: Record<string, unknown> } = { files: {} }
  const chunks: Buffer[] = []
  let offset = 0
  for (const [posixPath, content] of Object.entries(entries)) {
    const parts = posixPath.split('/')
    let node = root.files
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]
      if (!node[seg]) node[seg] = { files: {} }
      node = (node[seg] as { files: Record<string, unknown> }).files
    }
    node[parts[parts.length - 1]] = {
      size: content.length,
      offset: String(offset),
      integrity: { algorithm: 'SHA256', hash: sha256(content) },
    }
    if (content.length > 0) {
      chunks.push(content)
      offset += content.length
    }
  }
  const headerBuf = serializeAsarPickleHeader(Buffer.from(JSON.stringify(root), 'utf8'))
  const asarBuf = Buffer.concat([headerBuf, ...chunks])
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  fs.writeFileSync(targetPath, asarBuf)
  return asarBuf
}

function createMiniUnpackedApp(
  rootDir: string,
  opts: { version: string; code: string; engine: string; font?: string; dep?: string; icon?: string },
): { asarBuffer: Buffer } {
  fs.mkdirSync(path.join(rootDir, 'locales'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'resources', 'engine'), { recursive: true })
  fs.writeFileSync(path.join(rootDir, 'GBF Accelerator Browser.exe'), 'exe-runtime')
  fs.writeFileSync(path.join(rootDir, 'resources.pak'), 'pak')
  fs.writeFileSync(path.join(rootDir, 'chrome_100_percent.pak'), 'pak100')
  fs.writeFileSync(path.join(rootDir, 'v8_context_snapshot.bin'), 'v8')
  fs.writeFileSync(path.join(rootDir, 'icudtl.dat'), 'icu')
  fs.writeFileSync(path.join(rootDir, 'ffmpeg.dll'), 'ffmpeg')
  fs.writeFileSync(path.join(rootDir, 'locales', 'en-US.pak'), 'en-US')

  // Intentionally plant NSIS leftover elevate.exe & metadata files to confirm exclusion.
  fs.writeFileSync(path.join(rootDir, 'resources', 'elevate.exe'), 'nsis-leftover')
  fs.writeFileSync(path.join(rootDir, 'resources', 'app-update.yml'), 'provider: github')
  fs.writeFileSync(path.join(rootDir, 'resources', 'engine', '.engine-meta.json'), '{}')
  fs.writeFileSync(path.join(rootDir, 'resources', 'engine', 'Chrome.exe'), opts.engine)
  fs.writeFileSync(path.join(rootDir, 'resources', 'icon.png'), opts.icon ?? 'icon-v1')

  const asarBuffer = writeSyntheticAsar(path.join(rootDir, 'resources', 'app.asar'), {
    'package.json': Buffer.from(JSON.stringify({ name: 'gbf-demo', version: opts.version })),
    'out/main/index.js': Buffer.from(opts.code),
    'out/renderer/assets/HarmonyOS.woff2': Buffer.from(opts.font ?? 'font-payload-shared'),
    'node_modules/dep/index.js': Buffer.from(opts.dep ?? 'dep-payload-shared'),
  })
  return { asarBuffer }
}

async function startLoopbackServer(handler: http.RequestListener): Promise<{ baseUrl: string; port: number }> {
  const server = http.createServer(handler)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return { baseUrl: `http://127.0.0.1:${port}`, port }
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe.runIf(process.platform === 'win32')(
  'build-portable-layers + UpdaterManager loopback E2E',
  () => {
    it(
      'builds POSIX layer zips excluding elevate.exe and runs code-only, engine, and fallback upgrades end-to-end',
      async () => {
        const root = makeTempDir()
        const v1Dir = path.join(root, 'v1-app')
        const v2Dir = path.join(root, 'v2-app')
        const v2EngineDir = path.join(root, 'v2-engine-app')
        const patchOutV2 = path.join(root, 'patch-v2')
        const patchOutEngine = path.join(root, 'patch-v2-engine')

        createMiniUnpackedApp(v1Dir, {
          version: '1.10.0',
          code: 'console.log("v1")',
          engine: 'go-engine-v1',
        })
        const v2Built = createMiniUnpackedApp(v2Dir, {
          version: '1.10.1',
          code: 'console.log("v2-code-only")',
          engine: 'go-engine-v1',
        })
        const v2EngineBuilt = createMiniUnpackedApp(v2EngineDir, {
          version: '1.10.2',
          code: 'console.log("v2-with-engine")',
          engine: 'go-engine-v2',
        })

        // Plant a stale manifest from an older Electron version to verify cleanup.
        fs.mkdirSync(patchOutV2, { recursive: true })
        fs.writeFileSync(path.join(patchOutV2, 'portable-manifest-electron44.0.0.json'), '{}')

        // Produce real layer packages + manifests with roundtrip self-verification.
        const layersV2 = buildPortableLayers({
          unpackedDir: v2Dir,
          outDir: patchOutV2,
          appVersion: '1.10.1',
          electronVersion: '45.8.3',
        })
        expect(layersV2.roundtripVerified).toBe(true)
        expect(fs.existsSync(path.join(patchOutV2, 'portable-manifest-electron44.0.0.json'))).toBe(
          false,
        )
        const staticNames = verifyLayerZipEntries(path.join(patchOutV2, 'extra-static.zip'))
        expect(staticNames).toEqual(['icon.png'])
        expect(verifyLayerZipEntries(path.join(patchOutV2, 'engine-win-x64.zip'))).toEqual([
          'engine/Chrome.exe',
        ])

        // Also cross-verify direct rebuild via src/main/asarArchive.ts.
        const crossOut = path.join(root, 'cross-check.asar')
        const crossCodeDir = path.join(root, 'cross-code')
        fs.mkdirSync(path.join(crossCodeDir, 'out', 'main'), { recursive: true })
        fs.writeFileSync(
          path.join(crossCodeDir, 'package.json'),
          JSON.stringify({ name: 'gbf-demo', version: '1.10.1' }),
        )
        fs.writeFileSync(
          path.join(crossCodeDir, 'out', 'main', 'index.js'),
          'console.log("v2-code-only")',
        )
        const crossRes = await rebuildAsarFromManifest({
          manifest: layersV2.manifest,
          oldAsarPath: path.join(v1Dir, 'resources', 'app.asar'),
          layerDirs: { code: crossCodeDir },
          outputAsarPath: crossOut,
        })
        expect(crossRes.sha256).toBe(sha256(v2Built.asarBuffer))

        const layersEngine = buildPortableLayers({
          unpackedDir: v2EngineDir,
          outDir: patchOutEngine,
          appVersion: '1.10.2',
          electronVersion: '45.8.3',
        })

        // Build a real full fallback ZIP matching v1.10.1.
        const fullZipPath = path.join(root, 'GBF-Accelerator-Browser-1.10.1-win.zip')
        writeZipWithPosixPaths(v2Dir, fullZipPath)
        const fullZipBytes = fs.readFileSync(fullZipPath)
        const fullZipSha = sha256(fullZipBytes)

        const makeSums = (dir: string) =>
          fs
            .readdirSync(dir)
            .sort()
            .map((name) => `${sha256(fs.readFileSync(path.join(dir, name)))} *${name}`)
            .join('\n')

        let currentReleaseVersion = '1.10.1'
        let currentPatchDir = patchOutV2
        let corruptCodeZip = false
        const requestLog: string[] = []

        const { baseUrl } = await startLoopbackServer((req, res) => {
          const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
          requestLog.push(reqUrl.pathname)

          if (reqUrl.pathname === '/api/repos/Sagisawa/GBF-Accelerator-Browser/releases/latest') {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                tag_name: `v${currentReleaseVersion}`,
                published_at: '2027-01-01T00:00:00Z',
                body: 'Release notes',
                html_url: `${baseUrl}/Sagisawa/GBF-Accelerator-Browser/releases/tag/v${currentReleaseVersion}`,
                assets: [
                  {
                    name: `GBF-Accelerator-Browser-${currentReleaseVersion}-win.zip`,
                    browser_download_url: `${baseUrl}/Sagisawa/GBF-Accelerator-Browser/releases/download/v${currentReleaseVersion}/GBF-Accelerator-Browser-${currentReleaseVersion}-win.zip`,
                    size: fullZipBytes.length,
                    digest: `sha256:${fullZipSha}`,
                  },
                ],
              }),
            )
            return
          }

          if (
            reqUrl.pathname ===
            `/Sagisawa/GBF-Accelerator-Browser/releases/download/v${currentReleaseVersion}/GBF-Accelerator-Browser-${currentReleaseVersion}-win.zip`
          ) {
            res.writeHead(200, {
              'Content-Type': 'application/zip',
              'Content-Length': String(fullZipBytes.length),
            })
            res.end(fullZipBytes)
            return
          }

          const patchPrefix = `/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v${currentReleaseVersion}/`
          if (reqUrl.pathname === `${patchPrefix}SHA256SUMS.txt`) {
            const sums = makeSums(currentPatchDir)
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end(sums)
            return
          }

          if (reqUrl.pathname.startsWith(patchPrefix)) {
            const fileName = decodeURIComponent(reqUrl.pathname.slice(patchPrefix.length))
            const filePath = path.join(currentPatchDir, fileName)
            if (!fs.existsSync(filePath)) {
              res.writeHead(404)
              res.end('not found')
              return
            }
            if (fileName === 'app-code.zip') {
              // Exercise real 302 redirect validation on loopback server.
              res.writeHead(302, { Location: `${baseUrl}/cdn/${fileName}` })
              res.end()
              return
            }
            const buf = fs.readFileSync(filePath)
            res.writeHead(200, { 'Content-Length': String(buf.length) })
            res.end(buf)
            return
          }

          if (reqUrl.pathname === '/cdn/app-code.zip') {
            const buf = Buffer.from(fs.readFileSync(path.join(currentPatchDir, 'app-code.zip')))
            if (corruptCodeZip) buf[buf.length - 1] ^= 0xff
            res.writeHead(200, { 'Content-Length': String(buf.length) })
            res.end(buf)
            return
          }

          res.writeHead(404)
          res.end('unknown')
        })

        const runScenario = async (appDir: string, userDataDir: string, expectedVer: string) => {
          const launchCalls: Array<Parameters<typeof buildWindowsPortableSwapScript>[0]> = []
          const mgr = new UpdaterManager({
            currentVersion: expectedVer,
            isPackaged: true,
            platform: 'win32',
            arch: 'x64',
            execPath: path.join(appDir, 'GBF Accelerator Browser.exe'),
            userDataPath: userDataDir,
            electronVersion: '45.8.3',
            repoUrl: `${baseUrl}/Sagisawa/GBF-Accelerator-Browser`,
            patchRepoUrl: `${baseUrl}/Sagisawa/GBF-Accelerator-Assets`,
            githubApiBaseUrl: `${baseUrl}/api`,
            extraAllowedDownloadOrigin: baseUrl,
            isDirWritableFn: () => true,
            getAutoCheckUpdates: () => true,
            getIgnoredVersion: () => null,
            setIgnoredVersion: () => {},
            getLanguage: () => 'zh',
            showPromptDialogFn: async () => 'not-now',
            launchPortableSwapperFn: (opts) => {
              launchCalls.push(opts)
              return 'C:\\Temp\\swap.ps1'
            },
          })
          return { mgr, launchCalls }
        }

        // Scenario 1: Standard code-only shell release (0 bytes fonts/deps/engine/static downloaded).
        requestLog.length = 0
        const s1 = await runScenario(v1Dir, path.join(root, 'ud1'), '1.10.0')
        const checked1 = await s1.mgr.checkForUpdates({ manual: true })
        expect(checked1.selectedAsset?.kind).toBe('win-portable-manifest')
        expect(checked1.availableAssets.some((a) => a.name.endsWith('.json'))).toBe(false)
        const dl1 = await s1.mgr.downloadUpdate()
        expect(dl1.phase).toBe('downloaded')
        expect(
          requestLog.some((p) =>
            /app-fonts\.zip|app-deps\.zip|engine-win-x64\.zip|extra-static\.zip/.test(p),
          ),
        ).toBe(false)
        expect(requestLog.some((p) => p.endsWith('/app-code.zip'))).toBe(true)
        expect(requestLog.some((p) => p === '/cdn/app-code.zip')).toBe(true)
        const rebuiltAsar1 = path.join(root, 'ud1', '_update_staging', 'rebuilt', 'resources', 'app.asar')
        expect(sha256(fs.readFileSync(rebuiltAsar1))).toBe(sha256(v2Built.asarBuffer))
        expect(await s1.mgr.installUpdate()).toEqual({ ok: true })
        expect(s1.launchCalls[0]?.patchMode).toBe('resources-only')
        const ps1 = buildWindowsPortableSwapScript(s1.launchCalls[0])
        expect(ps1).toContain('/MIR /XF app-update.yml')
        s1.mgr.dispose()

        // Scenario 2: Engine + code upgrade downloads only code + engine.
        currentReleaseVersion = '1.10.2'
        currentPatchDir = patchOutEngine
        requestLog.length = 0
        const s2 = await runScenario(v1Dir, path.join(root, 'ud2'), '1.10.0')
        await s2.mgr.checkForUpdates({ manual: true })
        const dl2 = await s2.mgr.downloadUpdate()
        expect(dl2.phase).toBe('downloaded')
        expect(requestLog.some((p) => p.endsWith('/app-code.zip'))).toBe(true)
        expect(requestLog.some((p) => p.endsWith('/engine-win-x64.zip'))).toBe(true)
        expect(
          requestLog.some((p) => /app-fonts\.zip|app-deps\.zip|extra-static\.zip/.test(p)),
        ).toBe(false)
        const rebuiltAsar2 = path.join(root, 'ud2', '_update_staging', 'rebuilt', 'resources', 'app.asar')
        expect(sha256(fs.readFileSync(rebuiltAsar2))).toBe(sha256(v2EngineBuilt.asarBuffer))
        expect(fs.readFileSync(path.join(root, 'ud2', '_update_staging', 'rebuilt', 'resources', 'engine', 'Chrome.exe'), 'utf8')).toBe('go-engine-v2')
        expect(layersEngine.roundtripVerified).toBe(true)
        s2.mgr.dispose()

        // Scenario 3: Corrupt app-code.zip triggers single automatic fallback to full -win.zip.
        currentReleaseVersion = '1.10.1'
        currentPatchDir = patchOutV2
        corruptCodeZip = true
        requestLog.length = 0
        const s3 = await runScenario(v1Dir, path.join(root, 'ud3'), '1.10.0')
        await s3.mgr.checkForUpdates({ manual: true })
        const dl3 = await s3.mgr.downloadUpdate()
        expect(dl3.phase).toBe('downloaded')
        expect(dl3.selectedAsset?.kind).toBe('win-zip')
        expect(requestLog.filter((p) => p.endsWith('/GBF-Accelerator-Browser-1.10.1-win.zip'))).toHaveLength(1)
        expect(await s3.mgr.installUpdate()).toEqual({ ok: true })
        expect(s3.launchCalls[0]?.patchMode).toBe('full')
        s3.mgr.dispose()
      },
      60_000,
    )
  },
)
