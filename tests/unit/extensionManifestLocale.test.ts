import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { extractMv3ManifestMetadata } from '@main/extensionStaging/manifest'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeMessages(dir: string, messages: Record<string, string>): void {
  fs.mkdirSync(dir, { recursive: true })
  const payload: Record<string, { message: string }> = {}
  for (const [key, value] of Object.entries(messages)) {
    payload[key] = { message: value }
  }
  fs.writeFileSync(path.join(dir, 'messages.json'), JSON.stringify(payload), 'utf8')
}

describe('extension _locales message loading', () => {
  it('loads the declared default locale from inside _locales', () => {
    const root = makeTempDir('gbf-locale-ok-')
    writeMessages(path.join(root, '_locales', 'ja'), { extName: '日本語名' })
    const meta = extractMv3ManifestMetadata(
      {
        manifest_version: 3,
        name: '__MSG_extName__',
        version: '1.0.0',
        default_locale: 'ja',
      },
      { sourceDir: root },
    )
    expect(meta.name).toBe('日本語名')
  })

  it('ignores a default_locale that tries to escape _locales', () => {
    const root = makeTempDir('gbf-locale-escape-')
    fs.mkdirSync(path.join(root, '_locales'), { recursive: true })
    // The stolen file lives outside the extension package.
    writeMessages(path.join(root, 'outside'), { extName: 'stolen' })
    const meta = extractMv3ManifestMetadata(
      {
        manifest_version: 3,
        name: '__MSG_extName__',
        version: '1.0.0',
        default_locale: '../../outside',
      },
      { sourceDir: root },
    )
    expect(meta.name).not.toBe('stolen')
    expect(meta.name).toBe('__MSG_extName__')
  })

  it('rejects locale names with separators or wildcards', () => {
    const root = makeTempDir('gbf-locale-invalid-')
    writeMessages(path.join(root, '_locales', '..', 'nested'), { extName: 'stolen' })
    for (const locale of ['../nested', 'en/../..', '*', 'a'.repeat(33)]) {
      const meta = extractMv3ManifestMetadata(
        {
          manifest_version: 3,
          name: '__MSG_extName__',
          version: '1.0.0',
          default_locale: locale,
        },
        { sourceDir: root },
      )
      expect(meta.name).toBe('__MSG_extName__')
    }
  })
})
