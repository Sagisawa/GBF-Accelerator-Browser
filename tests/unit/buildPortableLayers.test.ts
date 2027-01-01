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

function createMiniMacAppBundle(
  parentDir: string,
  opts: {
    version: string
    code: string
    engine: string
    includeFonts?: boolean
    dep?: string
    icon?: string
  },
): { bundleDir: string; execPath: string; asarBuffer: Buffer } {
  const bundleDir = path.join(parentDir, 'GBF Accelerator Browser.app')
  const contentsDir = path.join(bundleDir, 'Contents')
  const macOsDir = path.join(contentsDir, 'MacOS')
  const fwDir = path.join(contentsDir, 'Frameworks', 'Electron Framework.framework')
  const resDir = path.join(contentsDir, 'Resources')
  const sigDir = path.join(contentsDir, '_CodeSignature')
  fs.mkdirSync(macOsDir, { recursive: true })
  fs.mkdirSync(fwDir, { recursive: true })
  fs.mkdirSync(path.join(resDir, 'engine'), { recursive: true })
  fs.mkdirSync(path.join(resDir, 'native'), { recursive: true })
  fs.mkdirSync(path.join(resDir, 'en.lproj'), { recursive: true })
  fs.mkdirSync(sigDir, { recursive: true })

  const execPath = path.join(macOsDir, 'GBF Accelerator Browser')
  fs.writeFileSync(execPath, 'mac-exe-runtime')
  fs.chmodSync(execPath, 0o755)
  fs.writeFileSync(path.join(contentsDir, 'Info.plist'), '<plist/>')
  fs.writeFileSync(path.join(fwDir, 'Electron Framework'), 'electron-fw')
  fs.writeFileSync(path.join(sigDir, 'CodeResources'), '<codesig/>')
  fs.writeFileSync(path.join(resDir, 'app-update.yml'), 'provider: github')
  fs.writeFileSync(path.join(resDir, '.DS_Store'), 'ds-store')
  fs.writeFileSync(path.join(resDir, 'en.lproj', 'InfoPlist.strings'), 'localized')
  fs.writeFileSync(path.join(resDir, 'engine', '.engine-meta.json'), '{}')
  const enginePath = path.join(resDir, 'engine', 'Chrome')
  fs.writeFileSync(enginePath, opts.engine)
  fs.chmodSync(enginePath, 0o755)
  const nativePath = path.join(resDir, 'native', 'mac_clip.node')
  fs.writeFileSync(nativePath, 'mac-clip-universal')
  fs.chmodSync(nativePath, 0o755)
  fs.writeFileSync(path.join(resDir, 'icon.png'), opts.icon ?? 'icon-v1')

  const asarEntries: Record<string, Buffer> = {
    'package.json': Buffer.from(JSON.stringify({ name: 'gbf-demo', version: opts.version })),
    'out/main/index.js': Buffer.from(opts.code),
    'node_modules/dep/index.js': Buffer.from(opts.dep ?? 'dep-payload-shared'),
  }
  if (opts.includeFonts !== false) {
    asarEntries['out/renderer/assets/UI.woff2'] = Buffer.from('mac-font-shared')
  }
  const asarBuffer = writeSyntheticAsar(path.join(resDir, 'app.asar'), asarEntries)
  return { bundleDir, execPath, asarBuffer }
}

describe.runIf(process.platform === 'darwin')(
  'build-portable-layers (darwin universal) + UpdaterManager loopback E2E',
  () => {
    it(
      'builds darwin-universal layer zips, handles empty layers, excludes .lproj/.DS_Store, runs v1->v2->v3 reuse, engine upgrade, and dmg fallback',
      async () => {
        const root = makeTempDir('build-layers-mac-e2e-')
        const v1Parent = path.join(root, 'v1')
        const v2Parent = path.join(root, 'v2')
        const v3Parent = path.join(root, 'v3')
        const v4EngineParent = path.join(root, 'v4-engine')
        const patchV2 = path.join(root, 'patch-v2')
        const patchV3 = path.join(root, 'patch-v3')
        const patchV4 = path.join(root, 'patch-v4')

        const v1 = createMiniMacAppBundle(v1Parent, {
          version: '1.10.0',
          code: 'console.log("mac-v1")',
          engine: 'mac-go-engine-v1',
          includeFonts: false,
        })
        const v2 = createMiniMacAppBundle(v2Parent, {
          version: '1.10.1',
          code: 'console.log("mac-v2")',
          engine: 'mac-go-engine-v1',
          includeFonts: false,
        })
        const v3 = createMiniMacAppBundle(v3Parent, {
          version: '1.10.2',
          code: 'console.log("mac-v3")',
          engine: 'mac-go-engine-v1',
          includeFonts: false,
        })
        const v4 = createMiniMacAppBundle(v4EngineParent, {
          version: '1.10.3',
          code: 'console.log("mac-v4-engine")',
          engine: 'mac-go-engine-v2',
          includeFonts: false,
        })

        // Plant both a stale macOS manifest and a sibling Windows manifest to prove isolated cleanup.
        fs.mkdirSync(patchV2, { recursive: true })
        fs.writeFileSync(
          path.join(patchV2, 'portable-manifest-darwin-universal-electron44.0.0.json'),
          '{}',
        )
        fs.writeFileSync(path.join(patchV2, 'portable-manifest-electron45.8.3.json'), '{}')

        const layersV2 = buildPortableLayers({
          platform: 'darwin',
          arch: 'universal',
          unpackedDir: v2Parent,
          outDir: patchV2,
          appVersion: '1.10.1',
          electronVersion: '45.8.3',
        })
        expect(layersV2.roundtripVerified).toBe(true)
        expect(
          fs.existsSync(
            path.join(patchV2, 'portable-manifest-darwin-universal-electron44.0.0.json'),
          ),
        ).toBe(false)
        expect(fs.existsSync(path.join(patchV2, 'portable-manifest-electron45.8.3.json'))).toBe(
          true,
        )
        // Empty fonts layer writes the 22-byte EMPTY_ZIP_BUFFER with zero entries.
        expect(verifyLayerZipEntries(path.join(patchV2, 'darwin-universal-app-fonts.zip'))).toEqual(
          [],
        )
        expect(fs.statSync(path.join(patchV2, 'darwin-universal-app-fonts.zip')).size).toBe(22)
        expect(verifyLayerZipEntries(path.join(patchV2, 'darwin-universal-static.zip'))).toEqual([
          'icon.png',
          'native/mac_clip.node',
        ])
        expect(verifyLayerZipEntries(path.join(patchV2, 'darwin-universal-engine.zip'))).toEqual([
          'engine/Chrome',
        ])

        const layersV3 = buildPortableLayers({
          platform: 'darwin',
          arch: 'universal',
          unpackedDir: v3.bundleDir,
          outDir: patchV3,
          appVersion: '1.10.2',
          electronVersion: '45.8.3',
        })
        expect(layersV3.roundtripVerified).toBe(true)
        const layersV4 = buildPortableLayers({
          platform: 'darwin',
          arch: 'universal',
          unpackedDir: v4.bundleDir,
          outDir: patchV4,
          appVersion: '1.10.3',
          electronVersion: '45.8.3',
        })
        expect(layersV4.roundtripVerified).toBe(true)

        const dmgBytes = Buffer.from('universal-dmg-fallback-bytes')
        const dmgSha = sha256(dmgBytes)
        const makeSums = (dir: string) =>
          fs
            .readdirSync(dir)
            .sort()
            .map((name) => `${sha256(fs.readFileSync(path.join(dir, name)))} *${name}`)
            .join('\n')

        let currentReleaseVersion = '1.10.1'
        let currentPatchDir = patchV2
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
                body: 'macOS release notes',
                html_url: `${baseUrl}/Sagisawa/GBF-Accelerator-Browser/releases/tag/v${currentReleaseVersion}`,
                assets: [
                  {
                    name: `GBF-Accelerator-Browser-${currentReleaseVersion}-universal.dmg`,
                    browser_download_url: `${baseUrl}/Sagisawa/GBF-Accelerator-Browser/releases/download/v${currentReleaseVersion}/GBF-Accelerator-Browser-${currentReleaseVersion}-universal.dmg`,
                    size: dmgBytes.length,
                    digest: `sha256:${dmgSha}`,
                  },
                ],
              }),
            )
            return
          }

          if (reqUrl.pathname.endsWith('-universal.dmg')) {
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(dmgBytes.length),
            })
            res.end(dmgBytes)
            return
          }

          const patchPrefix = `/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v${currentReleaseVersion}/`
          if (reqUrl.pathname === `${patchPrefix}SHA256SUMS.txt`) {
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end(makeSums(currentPatchDir))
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
            const buf = Buffer.from(fs.readFileSync(filePath))
            if (corruptCodeZip && fileName === 'darwin-universal-app-code.zip') {
              buf[buf.length - 1] ^= 0xff
            }
            res.writeHead(200, { 'Content-Length': String(buf.length) })
            res.end(buf)
            return
          }

          res.writeHead(404)
          res.end('unknown')
        })

        const makeManager = (execPath: string, userDataDir: string, downloadsDir: string, currentVer: string) => {
          const launchCalls: Array<Record<string, unknown>> = []
          const mgr = new UpdaterManager({
            currentVersion: currentVer,
            isPackaged: true,
            platform: 'darwin',
            arch: 'arm64',
            execPath,
            userDataPath: userDataDir,
            downloadsPath: downloadsDir,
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
            launchMacPortableSwapperFn: (opts) => {
              launchCalls.push(opts as unknown as Record<string, unknown>)
              return '/tmp/swap.sh'
            },
          })
          return { mgr, launchCalls }
        }

        // v1 -> v2 (code-only)
        requestLog.length = 0
        const s1 = makeManager(v1.execPath, path.join(root, 'ud1'), path.join(root, 'dl1'), '1.10.0')
        const c1 = await s1.mgr.checkForUpdates({ manual: true })
        expect(c1.installMode).toBe('portable')
        expect(c1.selectedAsset?.kind).toBe('mac-portable-manifest')
        const d1 = await s1.mgr.downloadUpdate()
        expect(d1.phase).toBe('downloaded')
        expect(requestLog.some((p) => p.endsWith('/darwin-universal-app-code.zip'))).toBe(true)
        expect(
          requestLog.some((p) =>
            /app-fonts|app-deps|universal-engine|universal-static/.test(p),
          ),
        ).toBe(false)
        const stagedRes1 = path.join(root, 'ud1', '_update_staging', 'rebuilt', 'resources')
        expect(sha256(fs.readFileSync(path.join(stagedRes1, 'app.asar')))).toBe(sha256(v2.asarBuffer))
        expect(fs.statSync(path.join(stagedRes1, 'engine', 'Chrome')).mode & 0o777).toBe(0o755)
        expect(await s1.mgr.installUpdate()).toEqual({ ok: true })
        expect(s1.launchCalls[0]).toMatchObject({
          appBundleDir: v1.bundleDir,
          engineRelPath: 'engine/Chrome',
          appVersion: '1.10.1',
        })
        s1.mgr.dispose()

        // v2 -> v3 consecutive update (still code-only, 0 bytes engine/static/deps/fonts)
        currentReleaseVersion = '1.10.2'
        currentPatchDir = patchV3
        requestLog.length = 0
        const s2 = makeManager(v2.execPath, path.join(root, 'ud2'), path.join(root, 'dl2'), '1.10.1')
        await s2.mgr.checkForUpdates({ manual: true })
        const d2 = await s2.mgr.downloadUpdate()
        expect(d2.phase).toBe('downloaded')
        expect(requestLog.some((p) => p.endsWith('/darwin-universal-app-code.zip'))).toBe(true)
        expect(
          requestLog.some((p) =>
            /app-fonts|app-deps|universal-engine|universal-static/.test(p),
          ),
        ).toBe(false)
        expect(
          sha256(
            fs.readFileSync(
              path.join(root, 'ud2', '_update_staging', 'rebuilt', 'resources', 'app.asar'),
            ),
          ),
        ).toBe(sha256(v3.asarBuffer))
        s2.mgr.dispose()

        // v3 -> v4 engine upgrade downloads code + engine only
        currentReleaseVersion = '1.10.3'
        currentPatchDir = patchV4
        requestLog.length = 0
        const s3 = makeManager(v3.execPath, path.join(root, 'ud3'), path.join(root, 'dl3'), '1.10.2')
        await s3.mgr.checkForUpdates({ manual: true })
        const d3 = await s3.mgr.downloadUpdate()
        expect(d3.phase).toBe('downloaded')
        expect(requestLog.some((p) => p.endsWith('/darwin-universal-app-code.zip'))).toBe(true)
        expect(requestLog.some((p) => p.endsWith('/darwin-universal-engine.zip'))).toBe(true)
        expect(
          requestLog.some((p) => /app-fonts|app-deps|universal-static/.test(p)),
        ).toBe(false)
        expect(
          fs.readFileSync(
            path.join(root, 'ud3', '_update_staging', 'rebuilt', 'resources', 'engine', 'Chrome'),
            'utf8',
          ),
        ).toBe('mac-go-engine-v2')
        s3.mgr.dispose()

        // Corrupt code zip triggers single automatic fallback to universal.dmg in downloadsPath
        currentReleaseVersion = '1.10.1'
        currentPatchDir = patchV2
        corruptCodeZip = true
        requestLog.length = 0
        const dl4Dir = path.join(root, 'dl4')
        const s4 = makeManager(v1.execPath, path.join(root, 'ud4'), dl4Dir, '1.10.0')
        await s4.mgr.checkForUpdates({ manual: true })
        const d4 = await s4.mgr.downloadUpdate()
        expect(d4.phase).toBe('downloaded')
        expect(d4.installMode).toBe('download-only')
        expect(d4.selectedAsset?.kind).toBe('mac-dmg')
        expect(d4.canOpenDownloadedFile).toBe(true)
        expect(d4.downloadedFilePath).toBe(
          path.join(dl4Dir, 'GBF-Accelerator-Browser-1.10.1-universal.dmg'),
        )
        expect(requestLog.filter((p) => p.endsWith('-universal.dmg'))).toHaveLength(1)
        s4.mgr.dispose()

        // Regular files ending in .lproj / .framework / .app fail fast during resource walk.
        const badParent = path.join(root, 'bad-file-ext')
        const badBundle = createMiniMacAppBundle(badParent, {
          version: '1.10.4',
          code: 'console.log("bad")',
          engine: 'mac-go-engine-v1',
        })
        fs.writeFileSync(
          path.join(badBundle.bundleDir, 'Contents', 'Resources', 'stray.lproj'),
          'not-a-dir',
        )
        expect(() =>
          buildPortableLayers({
            platform: 'darwin',
            arch: 'universal',
            unpackedDir: badBundle.bundleDir,
            outDir: path.join(root, 'patch-bad'),
            appVersion: '1.10.4',
            electronVersion: '45.8.3',
          }),
        ).toThrow(/bundle\/lproj path/)
      },
      60_000,
    )
  },
)
