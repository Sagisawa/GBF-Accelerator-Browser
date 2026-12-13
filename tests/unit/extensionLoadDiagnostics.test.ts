import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@shared/i18n'
import { describeExtensionLoadFailure } from '../../src/shared/extensionLoadFailure'
import { ExtensionRegistry } from '../../src/main/extensionRegistry'
import {
  attachLoadFailure,
  collectDeclaredResourcePaths,
  collectMissingDeclaredResources,
  diagnoseExtensionLoadFailure,
  readLoadFailure,
} from '../../src/main/extensionLoadDiagnostics'

vi.mock('electron', () => ({ BrowserWindow: vi.fn() }))

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeManifest(dir: string, manifest: unknown): void {
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8')
}

function touch(dir: string, rel: string): void {
  const full = path.join(dir, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, 'x')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('diagnoseExtensionLoadFailure', () => {
  it('attributes a missing action icon and flags it as absent on disk', () => {
    const dir = makeTempDir('tarou-diag-')
    writeManifest(dir, { manifest_version: 3, icons: { 16: './assets/icon-16.png' } })

    const failure = diagnoseExtensionLoadFailure(
      "Loading extension at C:\\tmp\\tarou-staged failed with: Could not load icon './assets/icon-16.png' specified in 'action'.",
      dir,
    )

    expect(failure.code).toBe('MISSING_ICON')
    expect(failure.file).toBe('assets/icon-16.png')
    expect(failure.fileExists).toBe(false)
  })

  it('keeps MISSING_ICON but reports existence when the icon file is present', () => {
    const dir = makeTempDir('tarou-diag-')
    touch(dir, 'assets/icon-16.png')
    writeManifest(dir, { manifest_version: 3, icons: { 16: './assets/icon-16.png' } })

    const failure = diagnoseExtensionLoadFailure(
      "Could not load icon './assets/icon-16.png' specified in 'icons'.",
      dir,
    )

    expect(failure.code).toBe('MISSING_ICON')
    expect(failure.fileExists).toBe(true)
  })

  it('attributes content script and background script failures', () => {
    const dir = makeTempDir('tarou-diag-')

    expect(
      diagnoseExtensionLoadFailure(
        "Could not load javascript 'content_script.mjs' for content script.",
        dir,
      ).code,
    ).toBe('MISSING_CONTENT_SCRIPT')

    expect(
      diagnoseExtensionLoadFailure("Could not load background script 'background.js'.", dir).code,
    ).toBe('MISSING_BACKGROUND_SCRIPT')
  })

  it('attributes manifest failures without inventing a file name', () => {
    const failure = diagnoseExtensionLoadFailure('Manifest file is missing or unreadable.', null)

    expect(failure.code).toBe('MISSING_MANIFEST')
    expect(failure.file).toBeNull()
    expect(failure.fileExists).toBe(false)
  })

  it('falls back to UNKNOWN for unrecognized messages and never throws', () => {
    const failure = diagnoseExtensionLoadFailure('Something exploded', null)

    expect(failure.code).toBe('UNKNOWN')
    expect(failure.file).toBeNull()
    expect(failure.missingResources).toEqual([])
  })

  it('tolerates a missing source directory', () => {
    const failure = diagnoseExtensionLoadFailure(
      "Could not load icon './assets/icon-16.png' specified in 'action'.",
      path.join(os.tmpdir(), 'tarou-diag-does-not-exist'),
    )

    expect(failure.code).toBe('MISSING_ICON')
    expect(failure.fileExists).toBe(false)
    expect(failure.missingResources).toEqual([])
  })
})

describe('attachLoadFailure / readLoadFailure', () => {
  it('annotates an error without replacing it', () => {
    const dir = makeTempDir('tarou-diag-')
    const err = new Error("Could not load icon './assets/icon-16.png' specified in 'action'.")

    const returned = attachLoadFailure(err, dir)

    expect(returned).toBe(err)
    expect(err.message).toContain('Could not load icon')
    expect(readLoadFailure(err)?.code).toBe('MISSING_ICON')
  })

  it('returns null for errors that were never annotated and for non-objects', () => {
    expect(readLoadFailure(new Error('plain'))).toBeNull()
    expect(readLoadFailure(null)).toBeNull()
    expect(readLoadFailure('boom')).toBeNull()
    expect(attachLoadFailure('boom', null)).toBe('boom')
  })
})

describe('ExtensionRegistry failure annotation (generic, host-agnostic)', () => {
  it('annotates the rethrown load error so any host can read the attribution', async () => {
    const dir = makeTempDir('tarou-diag-')
    writeManifest(dir, {
      manifest_version: 3,
      name: 'Sample',
      version: '1.0.0',
      background: { service_worker: 'background.js' },
    })
    touch(dir, 'background.js')

    const loadExtension = vi.fn(async () => {
      throw new Error("Could not load icon './assets/icon-16.png' specified in 'action'.")
    })
    const registry = new ExtensionRegistry({
      bridge: {
        getPort: () => 43111,
        getToken: () => 'probe-token',
        issueBridgeToken: () => 'probe-token-extension',
      } as never,
      gameSession: { extensions: { loadExtension, getAllExtensions: () => [] } } as never,
    })

    let caught: unknown = null
    try {
      await registry.loadExtension({
        slotId: 'sample',
        sourceDir: dir,
        stagedDir: path.join(dir, 'staged'),
        initialGameTabId: 1,
        primary: true,
      })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain('Could not load icon')
    expect(readLoadFailure(caught)).toEqual({
      code: 'MISSING_ICON',
      file: 'assets/icon-16.png',
      fileExists: false,
      missingResources: [],
    })
  })
})

describe('describeExtensionLoadFailure', () => {
  it('maps codes to the generic extensionHost namespace, not a host-specific one', () => {
    expect(describeExtensionLoadFailure({ code: 'MISSING_ICON', file: 'a.png', fileExists: false, missingResources: [] })).toEqual({
      key: 'extensionHost.errMissingIcon',
      params: { file: 'a.png' },
    })
    expect(describeExtensionLoadFailure({ code: 'MISSING_ICON', file: 'a.png', fileExists: true, missingResources: [] }).key).toBe(
      'extensionHost.errIconUnreadable',
    )
    expect(describeExtensionLoadFailure({ code: 'MISSING_CONTENT_SCRIPT', file: 'c.js', fileExists: false, missingResources: [] }).key).toBe(
      'extensionHost.errMissingContentScript',
    )
    expect(describeExtensionLoadFailure({ code: 'MISSING_BACKGROUND_SCRIPT', file: 'b.js', fileExists: false, missingResources: [] }).key).toBe(
      'extensionHost.errMissingBackgroundScript',
    )
    expect(describeExtensionLoadFailure({ code: 'MISSING_MANIFEST', file: null, fileExists: false, missingResources: [] }).key).toBe(
      'extensionHost.errMissingManifest',
    )
    expect(describeExtensionLoadFailure({ code: 'UNKNOWN', file: null, fileExists: false, missingResources: [] }).key).toBe(
      'extensionHost.errLoadUnknown',
    )
  })

  it('only emits keys that exist in every language pack', () => {
    const keys = [
      describeExtensionLoadFailure({ code: 'MISSING_ICON', file: 'a', fileExists: false, missingResources: [] }).key,
      describeExtensionLoadFailure({ code: 'MISSING_ICON', file: 'a', fileExists: true, missingResources: [] }).key,
      describeExtensionLoadFailure({ code: 'MISSING_CONTENT_SCRIPT', file: 'a', fileExists: false, missingResources: [] }).key,
      describeExtensionLoadFailure({ code: 'MISSING_BACKGROUND_SCRIPT', file: 'a', fileExists: false, missingResources: [] }).key,
      describeExtensionLoadFailure({ code: 'MISSING_MANIFEST', file: null, fileExists: false, missingResources: [] }).key,
      describeExtensionLoadFailure({ code: 'UNKNOWN', file: null, fileExists: false, missingResources: [] }).key,
      'extensionHost.fixHintRepack',
      'extensionHost.missingListTitle',
    ]

    for (const lang of ['zh', 'ja', 'en'] as const) {
      for (const key of keys) {
        expect(translate(lang, key, { file: 'x' })).not.toBe(key)
      }
    }
  })
})

describe('collectDeclaredResourcePaths', () => {
  it('collects icons, action icons, background, content scripts and options pages', () => {
    const paths = collectDeclaredResourcePaths({
      manifest_version: 3,
      icons: { 16: './assets/icon-16.png', 48: 'assets/icon-48.png' },
      action: { default_icon: { 16: '/assets/icon-16.png' } },
      background: { service_worker: 'background.js', scripts: ['legacy.js'] },
      content_scripts: [{ js: ['content_script.mjs'], css: ['style.css'] }],
      options_page: 'options.html',
      options_ui: { page: 'options-ui.html' },
      side_panel: { default_path: 'side.html' },
    })

    expect(paths).toEqual(
      expect.arrayContaining([
        'assets/icon-16.png',
        'assets/icon-48.png',
        'background.js',
        'legacy.js',
        'content_script.mjs',
        'style.css',
        'options.html',
        'options-ui.html',
        'side.html',
      ]),
    )
  })

  it('skips glob patterns, URLs and __MSG_ placeholders instead of reporting them missing', () => {
    const paths = collectDeclaredResourcePaths({
      manifest_version: 3,
      web_accessible_resources: [{ resources: ['*.png', 'assets/*', 'inject.js'] }],
      options_page: 'https://example.com/options.html',
      devtools_page: '__MSG_devtools__',
    })

    expect(paths).toEqual(['inject.js'])
  })

  it('returns an empty list for malformed manifests', () => {
    expect(collectDeclaredResourcePaths(null)).toEqual([])
    expect(collectDeclaredResourcePaths('nope')).toEqual([])
    expect(collectDeclaredResourcePaths({ icons: 42 })).toEqual([])
  })
})

describe('collectMissingDeclaredResources', () => {
  it('reports declared resources that are absent, excluding the already-reported file', () => {
    const dir = makeTempDir('tarou-diag-')
    touch(dir, 'assets/icon-48.png')
    writeManifest(dir, {
      manifest_version: 3,
      icons: { 16: './assets/icon-16.png', 48: './assets/icon-48.png', 128: './assets/icon-128.png' },
      background: { service_worker: 'background.js' },
    })
    touch(dir, 'background.js')

    expect(collectMissingDeclaredResources(dir, 'assets/icon-16.png')).toEqual([
      'assets/icon-128.png',
    ])
  })

  it('caps the number of reported resources', () => {
    const dir = makeTempDir('tarou-diag-')
    writeManifest(dir, {
      manifest_version: 3,
      icons: { 16: 'a.png', 32: 'b.png', 48: 'c.png', 64: 'd.png', 128: 'e.png' },
    })

    expect(collectMissingDeclaredResources(dir, null, 2)).toHaveLength(2)
  })

  it('returns an empty list when the manifest is unreadable', () => {
    const dir = makeTempDir('tarou-diag-')
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{ not json', 'utf8')

    expect(collectMissingDeclaredResources(dir)).toEqual([])
    expect(collectMissingDeclaredResources(path.join(dir, 'missing'))).toEqual([])
  })
})
