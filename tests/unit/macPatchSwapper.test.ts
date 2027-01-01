import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: (...args: unknown[]) =>
      spawnMock.getMockImplementation()
        ? spawnMock(...args)
        : actual.spawn(...(args as Parameters<typeof actual.spawn>)),
  }
})

import {
  REQUIRED_MAC_HOST_TOOLS,
  assertMacSwapperReady,
  buildMacPortableSwapScript,
  isMacAppBundlePatchable,
  launchMacPortableSwapper,
  resolveMacAppBundleDir,
  validateMacSwapperOptions,
} from '../../src/main/macPatchSwapper'

const tempDirs: string[] = []

function makeTempDir(prefix = 'mac-swapper-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeExistingSet(bundleDir: string, exeName: string): Set<string> {
  return new Set<string>([
    path.posix.join(bundleDir, 'Contents', 'Info.plist'),
    path.posix.join(bundleDir, 'Contents', 'MacOS', exeName),
    path.posix.join(
      bundleDir,
      'Contents',
      'Frameworks',
      'Electron Framework.framework',
      'Electron Framework',
    ),
    path.posix.join(bundleDir, 'Contents', 'Resources', 'app.asar'),
    path.posix.join(bundleDir, 'Contents', '_CodeSignature', 'CodeResources'),
    ...REQUIRED_MAC_HOST_TOOLS,
  ])
}

afterEach(() => {
  spawnMock.mockReset()
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('macPatchSwapper', () => {
  it('resolves valid macOS .app bundle paths and rejects invalid layouts', () => {
    expect(
      resolveMacAppBundleDir(
        '/Applications/GBF Accelerator Browser.app/Contents/MacOS/GBF Accelerator Browser',
      ),
    ).toBe('/Applications/GBF Accelerator Browser.app')
    expect(
      resolveMacAppBundleDir('/Users/alice/Applications/Test.app/Contents/MacOS/Test'),
    ).toBe('/Users/alice/Applications/Test.app')
    expect(resolveMacAppBundleDir('/Applications/Test/Contents/MacOS/Test')).toBeNull()
    expect(resolveMacAppBundleDir('/Applications/Test.app/MacOS/Test')).toBeNull()
    expect(resolveMacAppBundleDir('relative/Test.app/Contents/MacOS/Test')).toBeNull()
    expect(resolveMacAppBundleDir('/.app/Contents/MacOS/Test')).toBeNull()
    expect(resolveMacAppBundleDir('/Applications/Test.app/Contents/MacOS/Test\n')).toBeNull()
  })

  it('enforces fail-closed patchability checks without writing inside _CodeSignature', () => {
    const bundleDir = '/Applications/GBF Accelerator Browser.app'
    const exeName = 'GBF Accelerator Browser'
    const existing = makeExistingSet(bundleDir, exeName)
    const checkedDirs: string[] = []

    expect(
      isMacAppBundlePatchable(bundleDir, exeName, {
        existsSyncFn: (p) => existing.has(p),
        accessWritableFn: (dir) => {
          checkedDirs.push(dir)
          return true
        },
      }),
    ).toBe(true)
    expect(checkedDirs).toEqual([
      `${bundleDir}/Contents`,
      `${bundleDir}/Contents/MacOS`,
      `${bundleDir}/Contents/Resources`,
      `${bundleDir}/Contents/_CodeSignature`,
    ])

    // Reject DMG /Volumes and AppTranslocation paths.
    expect(
      isMacAppBundlePatchable('/Volumes/GBF/GBF.app', 'GBF', {
        existsSyncFn: () => true,
        accessWritableFn: () => true,
      }),
    ).toBe(false)
    expect(
      isMacAppBundlePatchable(
        '/private/var/folders/xx/yy/T/AppTranslocation/ABC/d/GBF.app',
        'GBF',
        {
          existsSyncFn: () => true,
          accessWritableFn: () => true,
        },
      ),
    ).toBe(false)

    // Missing CodeResources or Electron Framework or host tool fails closed.
    for (const missingPath of [
      `${bundleDir}/Contents/_CodeSignature/CodeResources`,
      `${bundleDir}/Contents/Frameworks/Electron Framework.framework/Electron Framework`,
      '/usr/libexec/PlistBuddy',
    ]) {
      const partial = new Set(existing)
      partial.delete(missingPath)
      expect(
        isMacAppBundlePatchable(bundleDir, exeName, {
          existsSyncFn: (p) => partial.has(p),
          accessWritableFn: () => true,
        }),
      ).toBe(false)
    }

    // Read-only Contents/MacOS or _CodeSignature fails closed.
    for (const roDir of [`${bundleDir}/Contents/MacOS`, `${bundleDir}/Contents/_CodeSignature`]) {
      expect(
        isMacAppBundlePatchable(bundleDir, exeName, {
          existsSyncFn: (p) => existing.has(p),
          accessWritableFn: (dir) => dir !== roDir,
        }),
      ).toBe(false)
    }
  })

  it('validates swapper options strictly before shutdown', () => {
    const valid = {
      pid: 1234,
      appBundleDir: '/Applications/GBF Accelerator Browser.app',
      stagedResourcesDir: '/Users/alice/Library/Application Support/GBF/_update_staging/rebuilt/resources',
      stagingDir: '/Users/alice/Library/Application Support/GBF/_update_staging',
      exeName: 'GBF Accelerator Browser',
      engineRelPath: 'engine/Chrome',
      appVersion: '1.11.0-beta.1',
      asarHeaderSha256: 'a'.repeat(64),
    }
    expect(() => validateMacSwapperOptions(valid)).not.toThrow()
    expect(() => validateMacSwapperOptions({ ...valid, pid: 0 })).toThrow(/PID/)
    expect(() =>
      validateMacSwapperOptions({
        ...valid,
        stagingDir: '/Applications/GBF Accelerator Browser.app/Contents/Resources/_staging',
      }),
    ).toThrow(/outside appBundleDir/)
    expect(() =>
      validateMacSwapperOptions({
        ...valid,
        stagedResourcesDir: '/Applications/GBF Accelerator Browser.app/Contents/Resources',
      }),
    ).toThrow(/differ/)
    expect(() =>
      validateMacSwapperOptions({
        ...valid,
        stagedResourcesDir: '/Applications/GBF Accelerator Browser.app/Contents/MacOS/staged',
      }),
    ).toThrow(/outside appBundleDir/)
    expect(() =>
      validateMacSwapperOptions({ ...valid, appVersion: '1.11.0";rm -rf /' }),
    ).toThrow(/appVersion/)
    expect(() =>
      validateMacSwapperOptions({ ...valid, asarHeaderSha256: 'A'.repeat(64) }),
    ).toThrow(/asarHeaderSha256/)
    expect(() =>
      validateMacSwapperOptions({ ...valid, engineRelPath: 'engine/../evil' }),
    ).toThrow(/engineRelPath/)
    expect(() =>
      validateMacSwapperOptions({ ...valid, engineRelPath: 'static/Chrome' }),
    ).toThrow(/engineRelPath/)
    expect(() =>
      validateMacSwapperOptions({ ...valid, appBundleDir: '/Volumes/Disk/App.app' }),
    ).toThrow(/Volumes/)
    expect(() =>
      assertMacSwapperReady(valid, (p) => p !== '/usr/bin/codesign'),
    ).toThrow(/system tools/)
    expect(() => assertMacSwapperReady(valid, () => true)).not.toThrow()
  })

  it('generates a static POSIX swap script with positional args, 4-part backup/rollback, and strict codesign gates', () => {
    const script = buildMacPortableSwapScript()
    expect(script).toContain('#!/bin/sh')
    expect(script).toContain('TARGET_PID="$1"')
    expect(script).toContain('APP_BUNDLE_DIR="$2"')
    expect(script).toContain('STAGED_RESOURCES="$3"')
    expect(script).toContain('STAGING_DIR="$4"')
    expect(script).toContain('EXE_NAME="$5"')
    expect(script).toContain('ENGINE_REL="$6"')
    expect(script).toContain('APP_VERSION="$7"')
    expect(script).toContain('ASAR_HEADER_SHA256="$8"')
    expect(script).toContain('SWAP_LOG="$STAGING_DIR/_swap.log"')
    expect(script).toContain('exec >"$SWAP_LOG" 2>&1')
    expect(script).not.toContain('pgrep')
    expect(script).toContain('GBF_ENGINE_PFX="$ENGINE_PREFIX" /usr/bin/awk')
    expect(script).toContain('pfx = ENVIRON["GBF_ENGINE_PFX"]')
    expect(script).toContain('index($0, pfx) > 0')
    expect(script).toContain("--exclude='/app-update.yml'")
    expect(script).toContain("--exclude='/*.lproj'")
    expect(script).toContain('/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION"')
    expect(script).toContain('/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $APP_VERSION"')
    expect(script).toContain(':ElectronAsarIntegrity:Resources/app.asar:hash')
    expect(script).toContain('/usr/bin/plutil -lint "$ENT_PLIST"')
    expect(script).toContain('/usr/bin/codesign --verify --strict "$RES_DIR/$ENGINE_REL"')
    expect(script).toContain('/usr/bin/codesign --verify --strict "$node_bin"')
    expect(script).not.toMatch(/codesign\s+--force\s+--sign\s+-\s+--deep/)
    expect(script).toContain('/usr/bin/codesign --verify --deep --strict "$APP_BUNDLE_DIR"')
    expect(script).toContain('$BACKUP_DIR/Info.plist')
    expect(script).toContain('$BACKUP_DIR/MacOS/$EXE_NAME')
    expect(script).toContain('$BACKUP_DIR/_CodeSignature')
    expect(script).toContain('$BACKUP_DIR/Resources')
    expect(script).toContain('set +eu')
    expect(script).toContain('log_dir="${HOME:-/tmp}/Library/Logs"')
    expect(script).toContain('gbf-mac-update-error.log')
    const trapIdx = script.indexOf('trap cleanup_and_rollback EXIT')
    const mkdirIdx = script.indexOf('/bin/mkdir -p "$STAGING_DIR"')
    const execIdx = script.indexOf('exec >"$SWAP_LOG" 2>&1')
    expect(trapIdx).toBeGreaterThan(0)
    expect(mkdirIdx).toBeGreaterThan(trapIdx)
    expect(execIdx).toBeGreaterThan(mkdirIdx)
    const verifyIdx = script.indexOf('/usr/bin/codesign --verify --deep --strict "$APP_BUNDLE_DIR"')
    const disarmIdx = script.indexOf('SWAP_STARTED=0', verifyIdx)
    const touchIdx = script.indexOf('/usr/bin/touch "$APP_BUNDLE_DIR" 2>/dev/null || true', disarmIdx)
    const openIdx = script.indexOf('/usr/bin/open -n "$APP_BUNDLE_DIR"')
    expect(verifyIdx).toBeGreaterThan(0)
    expect(disarmIdx).toBeGreaterThan(verifyIdx)
    expect(touchIdx).toBeGreaterThan(disarmIdx)
    expect(openIdx).toBeGreaterThan(touchIdx)
  })

  it('cleans up temporary swap script and attaches error listener when spawn fails or returns no PID', () => {
    const valid = {
      pid: 987654,
      appBundleDir: '/Applications/GBF Accelerator Browser.app',
      stagedResourcesDir: '/tmp/gbf-stage/rebuilt/resources',
      stagingDir: '/tmp/gbf-stage',
      exeName: 'GBF Accelerator Browser',
      engineRelPath: 'engine/Chrome',
      appVersion: '1.11.0',
      asarHeaderSha256: 'a'.repeat(64),
    }

    const before = new Set(
      fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('gbf-mac-update-987654-')),
    )
    const onSpy = vi.fn()
    spawnMock.mockImplementationOnce(() => ({ pid: undefined, on: onSpy, unref: vi.fn() }))
    expect(() => launchMacPortableSwapper(valid)).toThrow(/missing child PID/)
    expect(onSpy).toHaveBeenCalledWith('error', expect.any(Function))
    const afterMissingPid = fs
      .readdirSync(os.tmpdir())
      .filter((name) => name.startsWith('gbf-mac-update-987654-') && !before.has(name))
    expect(afterMissingPid).toEqual([])

    spawnMock.mockImplementationOnce(() => {
      throw new Error('spawn EACCES')
    })
    expect(() => launchMacPortableSwapper(valid)).toThrow(/spawn EACCES/)
    const afterThrow = fs
      .readdirSync(os.tmpdir())
      .filter((name) => name.startsWith('gbf-mac-update-987654-') && !before.has(name))
    expect(afterThrow).toEqual([])
  })

  it.runIf(process.platform === 'darwin')(
    'passes /bin/sh -n and rolls back all 4 bundle parts on codesign failure',
    () => {
      const root = makeTempDir()
      const fakeHome = path.join(root, 'home')
      const bundleDir = path.join(root, 'Fake App.app')
      const stagingDir = path.join(root, 'staging')
      const stagedResDir = path.join(stagingDir, 'rebuilt', 'resources')
      const scriptPath = path.join(root, 'swap.sh')
      fs.mkdirSync(fakeHome, { recursive: true })
      fs.mkdirSync(path.join(bundleDir, 'Contents', 'MacOS'), { recursive: true })
      fs.mkdirSync(path.join(bundleDir, 'Contents', 'Resources', 'engine'), { recursive: true })
      fs.mkdirSync(path.join(bundleDir, 'Contents', 'Resources', 'en.lproj'), { recursive: true })
      fs.mkdirSync(path.join(bundleDir, 'Contents', '_CodeSignature'), { recursive: true })
      fs.mkdirSync(path.join(stagedResDir, 'engine'), { recursive: true })

      const oldPlist = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0"><dict>',
        '<key>CFBundleShortVersionString</key><string>1.0.0</string>',
        '<key>CFBundleVersion</key><string>1.0.0</string>',
        '<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict>',
        '<key>algorithm</key><string>SHA256</string>',
        '<key>hash</key><string>' + '0'.repeat(64) + '</string>',
        '</dict></dict></dict></plist>',
        '',
      ].join('\n')
      fs.writeFileSync(path.join(bundleDir, 'Contents', 'Info.plist'), oldPlist)
      fs.writeFileSync(path.join(bundleDir, 'Contents', 'MacOS', 'FakeApp'), 'old-launcher-bin')
      fs.writeFileSync(path.join(bundleDir, 'Contents', 'Resources', 'app.asar'), 'old-asar')
      fs.writeFileSync(path.join(bundleDir, 'Contents', 'Resources', 'engine', 'Chrome'), 'old-eng')
      fs.writeFileSync(
        path.join(bundleDir, 'Contents', 'Resources', 'en.lproj', 'InfoPlist.strings'),
        'old-lproj',
      )
      fs.writeFileSync(
        path.join(bundleDir, 'Contents', '_CodeSignature', 'CodeResources'),
        'old-codesig',
      )

      fs.writeFileSync(path.join(stagedResDir, 'app.asar'), 'new-asar')
      // Invalid binary content forces codesign to fail so the real rollback path executes.
      fs.writeFileSync(path.join(stagedResDir, 'engine', 'Chrome'), 'not-a-mach-o')

      fs.writeFileSync(scriptPath, buildMacPortableSwapScript(), { mode: 0o700 })
      const syntax = spawnSync('/bin/sh', ['-n', scriptPath], { encoding: 'utf8' })
      expect(syntax.status).toBe(0)

      const run = spawnSync(
        '/bin/sh',
        [
          scriptPath,
          '999999',
          bundleDir,
          stagedResDir,
          stagingDir,
          'FakeApp',
          'engine/Chrome',
          '2.0.0',
          'a'.repeat(64),
        ],
        {
          encoding: 'utf8',
          env: { ...process.env, HOME: fakeHome },
          timeout: 30_000,
        },
      )
      expect(run.status).not.toBe(0)
      expect(fs.readFileSync(path.join(bundleDir, 'Contents', 'Info.plist'), 'utf8')).toBe(oldPlist)
      expect(fs.readFileSync(path.join(bundleDir, 'Contents', 'MacOS', 'FakeApp'), 'utf8')).toBe(
        'old-launcher-bin',
      )
      expect(fs.readFileSync(path.join(bundleDir, 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe(
        'old-asar',
      )
      expect(
        fs.readFileSync(
          path.join(bundleDir, 'Contents', 'Resources', 'en.lproj', 'InfoPlist.strings'),
          'utf8',
        ),
      ).toBe('old-lproj')
      expect(
        fs.readFileSync(path.join(bundleDir, 'Contents', '_CodeSignature', 'CodeResources'), 'utf8'),
      ).toBe('old-codesig')
      const errLogPath = path.join(fakeHome, 'Library', 'Logs', 'gbf-mac-update-error.log')
      expect(fs.existsSync(errLogPath)).toBe(true)
      expect(fs.readFileSync(errLogPath, 'utf8')).toContain('Rolling back Resources, Info.plist')
      expect(fs.existsSync(scriptPath)).toBe(false)
    },
  )
})
