import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PortableUpdateManifest } from '../../src/shared/types'
import {
  EMPTY_SHA256,
  LocalAsarCorruptError,
  assembleStagedResources,
  classifyAsarEntryLayer,
  indexLocalAsarBySha256,
  parseAsarArchive,
  parseAsarHeaderJson,
  planNeededPortableLayers,
  planNeededPortableLayersAsync,
  rebuildAsarFromManifest,
  serializeAsarPickleHeader,
} from '../../src/main/asarArchive'

const tempDirs: string[] = []

function makeTempDir(prefix = 'asar-archive-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function sha256(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex').toLowerCase()
}

function buildSyntheticAsar(
  entries: Record<string, Buffer>,
): {
  asarBuffer: Buffer
  headerJsonBytes: Buffer
  asarSha256: string
  asarSize: number
} {
  const root: { files: Record<string, unknown> } = { files: {} }
  const chunks: Buffer[] = []
  let offset = 0

  for (const [posixPath, content] of Object.entries(entries)) {
    const parts = posixPath.split('/')
    let node = root.files
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]
      if (!node[seg]) {
        node[seg] = { files: {} }
      }
      node = (node[seg] as { files: Record<string, unknown> }).files
    }
    const fileName = parts[parts.length - 1]
    node[fileName] = {
      size: content.length,
      offset: String(offset),
      integrity: {
        algorithm: 'SHA256',
        hash: sha256(content),
      },
    }
    if (content.length > 0) {
      chunks.push(content)
      offset += content.length
    }
  }

  const headerJsonBytes = Buffer.from(JSON.stringify(root), 'utf8')
  const headerBuf = serializeAsarPickleHeader(headerJsonBytes)
  const asarBuffer = Buffer.concat([headerBuf, ...chunks])
  return {
    asarBuffer,
    headerJsonBytes,
    asarSha256: sha256(asarBuffer),
    asarSize: asarBuffer.length,
  }
}

function writeLayerFiles(baseDir: string, files: Record<string, Buffer>): void {
  for (const [rel, buf] of Object.entries(files)) {
    const target = path.join(baseDir, ...rel.split('/'))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, buf)
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('asarArchive classification & Pickle header', () => {
  it('classifies entries into fonts, deps, and code consistently', () => {
    expect(classifyAsarEntryLayer('out/renderer/assets/Inter.woff2')).toBe('fonts')
    expect(classifyAsarEntryLayer('node_modules/pkg/font.ttf')).toBe('fonts')
    expect(classifyAsarEntryLayer('node_modules/pkg/font.OTF')).toBe('fonts')
    expect(classifyAsarEntryLayer('node_modules/electron-updater/index.js')).toBe('deps')
    expect(classifyAsarEntryLayer('package.json')).toBe('code')
    expect(classifyAsarEntryLayer('out/main/index.js')).toBe('code')
  })

  it('round-trips Pickle header serialization and parsing byte-for-byte', () => {
    const dir = makeTempDir()
    const built = buildSyntheticAsar({
      'package.json': Buffer.from('{"name":"demo","version":"1.0.0"}'),
      'out/main/index.js': Buffer.from('console.log("hello")'),
      'out/renderer/empty.txt': Buffer.alloc(0),
      'out/renderer/font.woff2': Buffer.from('fake-woff2-bytes'),
      'node_modules/dep/index.js': Buffer.from('module.exports = 1'),
    })
    const asarPath = path.join(dir, 'app.asar')
    fs.writeFileSync(asarPath, built.asarBuffer)

    const parsed = parseAsarArchive(asarPath)
    expect(parsed.headerJsonBytes.equals(built.headerJsonBytes)).toBe(true)
    expect(serializeAsarPickleHeader(parsed.headerJsonBytes).equals(built.asarBuffer.subarray(0, parsed.payloadStart))).toBe(true)
    expect(parsed.files).toHaveLength(5)
    expect(parsed.files.find((f) => f.path === 'out/renderer/empty.txt')?.sha256).toBe(EMPTY_SHA256)
  })

  it('rejects malformed, symlink, unpacked, traversal, case-colliding, and gapped headers', () => {
    const badHeaders: unknown[] = [
      null,
      {},
      { files: { linkFile: { link: 'target' } } },
      { files: { unpackedFile: { size: 1, offset: '0', unpacked: true, integrity: { algorithm: 'SHA256', hash: 'a'.repeat(64) } } } },
      { files: { '..': { files: {} } } },
      { files: { 'a/b': { files: {} } } },
      {
        files: {
          'Main.js': { size: 1, offset: '0', integrity: { algorithm: 'SHA256', hash: sha256('a') } },
          'main.js': { size: 1, offset: '1', integrity: { algorithm: 'SHA256', hash: sha256('b') } },
        },
      },
      {
        files: {
          'a.js': { size: 2, offset: '0', integrity: { algorithm: 'SHA256', hash: sha256('ab') } },
          'b.js': { size: 1, offset: '5', integrity: { algorithm: 'SHA256', hash: sha256('c') } },
        },
      },
      {
        files: {
          'empty.js': { size: 0, offset: '0', integrity: { algorithm: 'SHA256', hash: 'b'.repeat(64) } },
        },
      },
    ]

    for (const raw of badHeaders) {
      expect(() => parseAsarHeaderJson(Buffer.from(JSON.stringify(raw)))).toThrow()
    }

    const valid = buildSyntheticAsar({ 'a.js': Buffer.from('abc') })
    expect(() => parseAsarHeaderJson(valid.headerJsonBytes, valid.asarSize + 1)).toThrow(/size mismatch/)

    const dir = makeTempDir()
    const truncatedPath = path.join(dir, 'trunc.asar')
    fs.writeFileSync(truncatedPath, Buffer.alloc(10))
    expect(() => parseAsarArchive(truncatedPath)).toThrow(/too small/)
    expect(indexLocalAsarBySha256(truncatedPath)).toBeNull()
  })
})

describe('planNeededPortableLayers & rebuildAsarFromManifest', () => {
  it('plans only changed layers, reuses identical fonts moved to new paths, and handles duplicate content', async () => {
    const dir = makeTempDir()
    const resDir = path.join(dir, 'resources')
    fs.mkdirSync(path.join(resDir, 'engine'), { recursive: true })
    const engineBytes = Buffer.from('engine-v1')
    const iconBytes = Buffer.from('icon-v1')
    fs.writeFileSync(path.join(resDir, 'engine', 'Chrome.exe'), engineBytes)
    fs.writeFileSync(path.join(resDir, 'icon.png'), iconBytes)

    const fontBytes = Buffer.from('shared-font-bytes')
    const depBytes = Buffer.from('dep-v1')
    const v1 = buildSyntheticAsar({
      'package.json': Buffer.from('{"version":"1.0.0"}'),
      'out/main/index.js': Buffer.from('code-v1'),
      'out/renderer/old-font.woff2': fontBytes,
      'out/renderer/dup-a.woff2': fontBytes,
      'node_modules/dep/index.js': depBytes,
    })
    const oldAsarPath = path.join(resDir, 'app.asar')
    fs.writeFileSync(oldAsarPath, v1.asarBuffer)

    // v2 changes only code and renames/moves font with identical bytes.
    const v2Entries = {
      'package.json': Buffer.from('{"version":"1.1.0"}'),
      'out/main/index.js': Buffer.from('code-v2-updated'),
      'out/renderer/new-font.woff2': fontBytes,
      'out/renderer/empty.txt': Buffer.alloc(0),
      'node_modules/dep/index.js': depBytes,
    }
    const v2 = buildSyntheticAsar(v2Entries)
    const manifest: PortableUpdateManifest = {
      schemaVersion: 1,
      appVersion: '1.1.0',
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.8.3',
      asar: {
        sha256: v2.asarSha256,
        size: v2.asarSize,
        headerJsonBase64: v2.headerJsonBytes.toString('base64'),
      },
      extraResources: [
        { path: 'engine/Chrome.exe', size: engineBytes.length, sha256: sha256(engineBytes), layer: 'engine' },
        { path: 'icon.png', size: iconBytes.length, sha256: sha256(iconBytes), layer: 'static' },
      ],
      layers: {
        code: { file: 'app-code.zip', size: 100, sha256: '1'.repeat(64) },
        fonts: { file: 'app-fonts.zip', size: 200, sha256: '2'.repeat(64) },
        deps: { file: 'app-deps.zip', size: 300, sha256: '3'.repeat(64) },
        engine: { file: 'engine-win-x64.zip', size: 400, sha256: '4'.repeat(64) },
        static: { file: 'extra-static.zip', size: 500, sha256: '5'.repeat(64) },
      },
    }

    const planCodeOnly = planNeededPortableLayers({ manifest, targetResourcesDir: resDir, oldAsarPath })
    expect(planCodeOnly).toEqual({ neededLayers: ['code'], totalDownloadBytes: 100 })
    const asyncPlanCodeOnly = await planNeededPortableLayersAsync({
      manifest,
      targetResourcesDir: resDir,
      oldAsarPath,
    })
    expect(asyncPlanCodeOnly).toEqual(planCodeOnly)
    const aborted = new AbortController()
    aborted.abort()
    await expect(
      planNeededPortableLayersAsync({
        manifest,
        targetResourcesDir: resDir,
        oldAsarPath,
        signal: aborted.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    // Changing only engine marks code + engine (since code changed above) or engine alone against same v1 ASAR.
    const engineV2 = Buffer.from('engine-v2')
    const manifestEngineOnly: PortableUpdateManifest = {
      ...manifest,
      asar: {
        sha256: v1.asarSha256,
        size: v1.asarSize,
        headerJsonBase64: v1.headerJsonBytes.toString('base64'),
      },
      extraResources: [
        { path: 'engine/Chrome.exe', size: engineV2.length, sha256: sha256(engineV2), layer: 'engine' },
        { path: 'icon.png', size: iconBytes.length, sha256: sha256(iconBytes), layer: 'static' },
      ],
    }
    expect(planNeededPortableLayers({ manifest: manifestEngineOnly, targetResourcesDir: resDir, oldAsarPath })).toEqual({
      neededLayers: ['engine'],
      totalDownloadBytes: 400,
    })

    // Missing/corrupt old ASAR falls back to all ASAR layers.
    expect(
      planNeededPortableLayers({
        manifest,
        targetResourcesDir: resDir,
        oldAsarPath: path.join(dir, 'missing.asar'),
      }),
    ).toEqual({ neededLayers: ['code', 'fonts', 'deps'], totalDownloadBytes: 600 })

    // Rebuild v2 ASAR reusing fonts & deps from v1 and reading code from layer dir.
    const codeDir = path.join(dir, 'code-layer')
    writeLayerFiles(codeDir, {
      'package.json': v2Entries['package.json'],
      'out/main/index.js': v2Entries['out/main/index.js'],
      'out/renderer/empty.txt': v2Entries['out/renderer/empty.txt'],
    })
    const outAsar = path.join(dir, 'rebuilt', 'resources', 'app.asar')
    const rebuilt = await rebuildAsarFromManifest({
      manifest,
      oldAsarPath,
      layerDirs: { code: codeDir },
      outputAsarPath: outAsar,
    })
    expect(rebuilt).toEqual({ size: v2.asarSize, sha256: v2.asarSha256 })
    expect(fs.readFileSync(outAsar).equals(v2.asarBuffer)).toBe(true)

    // Assemble extra resources from local targetResourcesDir without engine/static downloads.
    await assembleStagedResources({
      manifest,
      targetResourcesDir: resDir,
      layerDirs: {},
      stagedResourcesDir: path.join(dir, 'rebuilt', 'resources'),
    })
    expect(fs.readFileSync(path.join(dir, 'rebuilt', 'resources', 'engine', 'Chrome.exe')).equals(engineBytes)).toBe(true)
    expect(fs.readFileSync(path.join(dir, 'rebuilt', 'resources', 'icon.png')).equals(iconBytes)).toBe(true)
  })

  it('throws LocalAsarCorruptError when reused old ASAR bytes are tampered and cleans .tmp', async () => {
    const dir = makeTempDir()
    const fontBytes = Buffer.from('untampered-font')
    const v1 = buildSyntheticAsar({
      'package.json': Buffer.from('{"version":"1.0.0"}'),
      'out/renderer/font.woff2': fontBytes,
    })
    const v2 = buildSyntheticAsar({
      'package.json': Buffer.from('{"version":"2.0.0"}'),
      'out/renderer/font.woff2': fontBytes,
    })
    const oldAsarPath = path.join(dir, 'old.asar')
    const tampered = Buffer.from(v1.asarBuffer)
    // Flip a byte inside the font payload area.
    tampered[tampered.length - 1] ^= 0xff
    fs.writeFileSync(oldAsarPath, tampered)

    const codeDir = path.join(dir, 'code')
    writeLayerFiles(codeDir, { 'package.json': Buffer.from('{"version":"2.0.0"}') })
    const outAsar = path.join(dir, 'out.asar')
    const manifest: PortableUpdateManifest = {
      schemaVersion: 1,
      appVersion: '2.0.0',
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.8.3',
      asar: {
        sha256: v2.asarSha256,
        size: v2.asarSize,
        headerJsonBase64: v2.headerJsonBytes.toString('base64'),
      },
      extraResources: [],
      layers: { code: { file: 'app-code.zip', size: 1, sha256: '1'.repeat(64) } },
    }

    await expect(
      rebuildAsarFromManifest({ manifest, oldAsarPath, layerDirs: { code: codeDir }, outputAsarPath: outAsar }),
    ).rejects.toBeInstanceOf(LocalAsarCorruptError)
    expect(fs.existsSync(outAsar)).toBe(false)
    expect(fs.existsSync(`${outAsar}.tmp`)).toBe(false)
  })

  it('rejects whole-file ASAR SHA-256 mismatch and removes temporary output', async () => {
    const dir = makeTempDir()
    const v1 = buildSyntheticAsar({ 'package.json': Buffer.from('{"version":"1.0.0"}') })
    const codeDir = path.join(dir, 'code')
    writeLayerFiles(codeDir, { 'package.json': Buffer.from('{"version":"1.0.0"}') })
    const outAsar = path.join(dir, 'out.asar')
    const manifest: PortableUpdateManifest = {
      schemaVersion: 1,
      appVersion: '1.0.0',
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.8.3',
      asar: {
        sha256: 'f'.repeat(64),
        size: v1.asarSize,
        headerJsonBase64: v1.headerJsonBytes.toString('base64'),
      },
      extraResources: [],
      layers: { code: { file: 'app-code.zip', size: 1, sha256: '1'.repeat(64) } },
    }

    await expect(
      rebuildAsarFromManifest({
        manifest,
        oldAsarPath: path.join(dir, 'missing.asar'),
        layerDirs: { code: codeDir },
        outputAsarPath: outAsar,
      }),
    ).rejects.toThrow(/SHA-256 verification failed/)
    expect(fs.existsSync(outAsar)).toBe(false)
    expect(fs.existsSync(`${outAsar}.tmp`)).toBe(false)
  })

  it('recognizes macOS engine/Chrome and chmods engine + native/*.node to 0o755 on darwin', async () => {
    const dir = makeTempDir()
    const resDir = path.join(dir, 'Contents', 'Resources')
    const stagedDir = path.join(dir, 'staged')
    const engineBytes = Buffer.from('mac-engine-bin')
    const nativeBytes = Buffer.from('mac-native-addon')
    writeLayerFiles(resDir, {
      'engine/Chrome': engineBytes,
      'native/mac_clip.node': nativeBytes,
    })
    // Ensure source files start non-executable so chmod 0o755 is proven.
    fs.chmodSync(path.join(resDir, 'engine', 'Chrome'), 0o644)
    fs.chmodSync(path.join(resDir, 'native', 'mac_clip.node'), 0o644)

    const v1 = buildSyntheticAsar({ 'package.json': Buffer.from('{"version":"1.0.0"}') })
    const manifest: PortableUpdateManifest = {
      schemaVersion: 1,
      appVersion: '1.0.0',
      platform: 'darwin',
      arch: 'universal',
      electronVersion: '45.8.3',
      asar: {
        sha256: v1.asarSha256,
        size: v1.asarSize,
        headerJsonBase64: v1.headerJsonBytes.toString('base64'),
      },
      extraResources: [
        { path: 'engine/Chrome', size: engineBytes.length, sha256: sha256(engineBytes), layer: 'engine' },
        { path: 'native/mac_clip.node', size: nativeBytes.length, sha256: sha256(nativeBytes), layer: 'static' },
      ],
      layers: {
        code: { file: 'darwin-universal-app-code.zip', size: 1, sha256: '1'.repeat(64) },
        engine: { file: 'darwin-universal-engine.zip', size: 1, sha256: '2'.repeat(64) },
        static: { file: 'darwin-universal-static.zip', size: 1, sha256: '3'.repeat(64) },
      },
    }

    await assembleStagedResources({
      manifest,
      targetResourcesDir: resDir,
      layerDirs: {},
      stagedResourcesDir: stagedDir,
      targetPlatform: 'darwin',
    })

    expect(fs.readFileSync(path.join(stagedDir, 'engine', 'Chrome')).equals(engineBytes)).toBe(true)
    if (process.platform === 'darwin') {
      expect(fs.statSync(path.join(stagedDir, 'engine', 'Chrome')).mode & 0o777).toBe(0o755)
      expect(fs.statSync(path.join(stagedDir, 'native', 'mac_clip.node')).mode & 0o777).toBe(0o755)
    }
  })
})
