import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Extension, Session } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isBlockedRemoteHostname,
  MAX_RELAY_RESPONSE_BYTES,
  parseUserscriptMetadata,
  resolveUserscriptGbfScope,
  sanitizeUserscriptSourceUrl,
  UserscriptHost,
} from '@main/userscriptHost'
import {
  ALLOWED_USERSCRIPT_ORIGIN_PATTERNS,
  EXCLUDED_USERSCRIPT_AUTH_PATTERNS,
} from '@shared/userscripts'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createMockSession() {
  const loaded = new Map<string, { id: string; path: string }>()
  let seq = 0
  const loadExtension = vi.fn(async (dirPath: string) => {
    seq += 1
    const id = `mock-ext-${seq}`
    const ext = { id, name: 'Mock Userscript Host', path: dirPath } as unknown as Extension
    loaded.set(id, { id, path: dirPath })
    return ext
  })
  const removeExtension = vi.fn((id: string) => {
    loaded.delete(id)
  })
  const session = {
    extensions: {
      loadExtension,
      removeExtension,
    },
  } as unknown as Session

  return { session, loadExtension, removeExtension, loaded }
}

describe('parseUserscriptMetadata & resolveUserscriptGbfScope', () => {
  it('parses standard Tampermonkey headers including localized name and multi-value tags', () => {
    const src = `// ==UserScript==
// @name         BLHXFY
// @name:zh-CN   碧蓝幻想翻译
// @version      1.2.3
// @description  Localize GBF UI
// @author       biuuu
// @match        *://game.granbluefantasy.jp/*
// @match        *://gbf.game.mbga.jp/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @connect      blhx.danmu9.com
// @run-at       document-start
// ==/UserScript==
console.log('hi')`

    const meta = parseUserscriptMetadata(src)
    expect(meta.name).toBe('碧蓝幻想翻译')
    expect(meta.version).toBe('1.2.3')
    expect(meta.author).toBe('biuuu')
    expect(meta.runAt).toBe('document-start')
    expect(meta.matches).toEqual([
      '*://game.granbluefantasy.jp/*',
      '*://gbf.game.mbga.jp/*',
    ])
    expect(meta.grants).toEqual(['GM_xmlhttpRequest', 'GM_getValue'])
    expect(meta.connects).toEqual(['blhx.danmu9.com'])
  })

  it('restricts broad match patterns to allowed GBF origins and emits warnings', () => {
    const meta = parseUserscriptMetadata(`// ==UserScript==
// @name         Broad Script
// @match        *://*/*
// @require      https://cdn.example.com/lib.js
// @grant        GM_xmlhttpRequest
// @connect      *
// ==/UserScript==`)

    const scope = resolveUserscriptGbfScope(meta)
    expect(scope.effectiveMatches).toEqual([...ALLOWED_USERSCRIPT_ORIGIN_PATTERNS])
    expect(scope.warnings).toContain('broadScopeRestricted')
    expect(scope.warnings).toContain('remoteRequireIgnored')
    expect(scope.warnings).toContain('broadConnect')
  })

  it('rejects scripts that do not match any GBF game origin', () => {
    const meta = parseUserscriptMetadata(`// ==UserScript==
// @name         Other Site
// @match        https://example.com/*
// ==/UserScript==`)

    const scope = resolveUserscriptGbfScope(meta)
    expect(scope.effectiveMatches).toEqual([])
  })
})

describe('UserscriptHost lifecycle & MV3 staging', () => {
  it('defaults to disabled and stages/loads MV3 extension only after masterEnabled=true', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const sourceFile = path.join(tmp, 'sample.user.js')
    const originalBody = `// ==UserScript==
// @name         GBF Helper
// @version      0.1.0
// @match        https://game.granbluefantasy.jp/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      blhx.danmu9.com
// @run-at       document-start
// ==/UserScript==
GM_setValue('hello', 'world');`
    fs.writeFileSync(sourceFile, originalBody, 'utf8')

    const { session, loadExtension, removeExtension } = createMockSession()
    const host = new UserscriptHost({ userDataDir })
    await host.init(session)

    expect(host.getStatus().masterEnabled).toBe(false)
    expect(host.getStatus().loaded).toBe(false)
    expect(loadExtension).not.toHaveBeenCalled()

    const imported = await host.importFile(sourceFile)
    expect(imported.ok).toBe(true)
    expect(imported.item?.meta.name).toBe('GBF Helper')
    // Still disabled until masterEnabled is explicitly turned on
    expect(loadExtension).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(userDataDir, 'userscripts-staged'))).toBe(false)

    const enabledRes = await host.setMasterEnabled(true)
    expect(enabledRes.ok).toBe(true)
    expect(enabledRes.status.masterEnabled).toBe(true)
    expect(enabledRes.status.loaded).toBe(true)
    expect(loadExtension).toHaveBeenCalledTimes(1)

    const stagedDir = path.join(userDataDir, 'userscripts-staged')
    const manifest = JSON.parse(
      fs.readFileSync(path.join(stagedDir, 'manifest.json'), 'utf8'),
    ) as {
      manifest_version: number
      host_permissions: string[]
      content_scripts: Array<{
        matches: string[]
        exclude_matches: string[]
        run_at: string
        world: string
        all_frames: boolean
      }>
    }

    expect(manifest.manifest_version).toBe(3)
    expect(manifest.host_permissions).toContain('https://blhx.danmu9.com/*')
    expect(manifest.content_scripts).toHaveLength(2)
    expect(manifest.content_scripts[0]).toMatchObject({
      world: 'ISOLATED',
      run_at: 'document_start',
      all_frames: false,
      exclude_matches: [...EXCLUDED_USERSCRIPT_AUTH_PATTERNS],
    })
    expect(manifest.content_scripts[1]).toMatchObject({
      world: 'MAIN',
      run_at: 'document_start',
      all_frames: false,
      matches: ['https://game.granbluefantasy.jp/*'],
      exclude_matches: [...EXCLUDED_USERSCRIPT_AUTH_PATTERNS],
    })

    const bgText = fs.readFileSync(path.join(stagedDir, 'background.js'), 'utf8')
    expect(bgText).toContain('BLOCKED_HOST_RE')
    expect(host.getRelayInfo().port).toBeGreaterThan(0)

    const disabledRes = await host.setMasterEnabled(false)
    expect(disabledRes.ok).toBe(true)
    expect(disabledRes.status.loaded).toBe(false)
    expect(removeExtension).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(stagedDir)).toBe(false)
    expect(host.getRelayInfo().port).toBe(0)
    // Original file must remain completely untouched
    expect(fs.readFileSync(sourceFile, 'utf8')).toBe(originalBody)
  })

  it('rejects non-GBF scripts and cleans up on resetConfig', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-reset-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const badFile = path.join(tmp, 'non-gbf.user.js')
    fs.writeFileSync(
      badFile,
      `// ==UserScript==\n// @name Bad\n// @match https://github.com/*\n// ==/UserScript==`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir })
    await host.init(session)

    const badRes = await host.importFile(badFile)
    expect(badRes.ok).toBe(false)
    expect(host.getStatus().scripts).toHaveLength(0)

    const goodFile = path.join(tmp, 'good.user.js')
    fs.writeFileSync(
      goodFile,
      `// ==UserScript==\n// @name Good\n// @match https://steam.granbluefantasy.com/*\n// ==/UserScript==`,
      'utf8',
    )
    await host.importFile(goodFile)
    await host.setMasterEnabled(true)
    expect(host.getStatus().loaded).toBe(true)

    const resetStatus = await host.resetConfig()
    expect(resetStatus.masterEnabled).toBe(false)
    expect(resetStatus.loaded).toBe(false)
    expect(resetStatus.scripts).toHaveLength(0)
    expect(fs.existsSync(path.join(userDataDir, 'userscripts-staged'))).toBe(false)
    expect(fs.existsSync(path.join(userDataDir, 'userscripts'))).toBe(false)
    expect(fs.existsSync(path.join(userDataDir, 'userscripts-host.json'))).toBe(false)
  })

  it('validates HTTPS script URLs, imports from URL, rejects HTML pages, and supports reload', async () => {
    expect(sanitizeUserscriptSourceUrl('https://blhx.danmu9.com/blhxfy/extension.user.js')).toBe(
      'https://blhx.danmu9.com/blhxfy/extension.user.js',
    )
    expect(sanitizeUserscriptSourceUrl('http://example.com/a.user.js')).toBeNull()
    expect(sanitizeUserscriptSourceUrl('https://127.0.0.1/a.user.js')).toBeNull()
    expect(sanitizeUserscriptSourceUrl('https://localhost/a.user.js')).toBeNull()
    expect(sanitizeUserscriptSourceUrl('file:///D:/a.user.js')).toBeNull()

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-url-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    let remoteVersion = '1.0.0'
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('wiki.html')) {
        return new Response('<!doctype html><html><body>Wiki</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }
      return new Response(
        `// ==UserScript==\n// @name Remote Translation\n// @version ${remoteVersion}\n// @match https://game.granbluefantasy.jp/*\n// @grant GM_xmlhttpRequest\n// @connect blhx.danmu9.com\n// ==/UserScript==\nconsole.log('${remoteVersion}');`,
        {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8' },
        },
      )
    })

    const { session, loadExtension } = createMockSession()
    const host = new UserscriptHost({ userDataDir, fetchFn })
    await host.init(session)

    const htmlRes = await host.importUrl('https://example.com/wiki.html')
    expect(htmlRes.ok).toBe(false)
    expect(host.getStatus().scripts).toHaveLength(0)

    const okRes = await host.importUrl('https://example.com/scripts/extension.user.js')
    expect(okRes.ok).toBe(true)
    expect(okRes.item?.fileName).toBe('extension.user.js')
    expect(okRes.item?.sourceUrl).toBe('https://example.com/scripts/extension.user.js')
    expect(okRes.item?.meta.version).toBe('1.0.0')
    expect(loadExtension).not.toHaveBeenCalled()

    remoteVersion = '1.0.1'
    const reloadRes = await host.reloadScriptFromSource(okRes.item!.id)
    expect(reloadRes.ok).toBe(true)
    expect(reloadRes.status.scripts[0]?.meta.version).toBe('1.0.1')
    host.dispose()
  })

  it('enforces token auth and loopback blocking on the userscript net.fetch relay', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-relay-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const scriptFile = path.join(tmp, 'relay.user.js')
    fs.writeFileSync(
      scriptFile,
      `// ==UserScript==\n// @name RelayTest\n// @match https://game.granbluefantasy.jp/*\n// ==/UserScript==`,
      'utf8',
    )

    const fetchFn = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true, from: 'relay' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, fetchFn })
    await host.init(session)
    await host.importFile(scriptFile)
    await host.setMasterEnabled(true)

    const { port, token } = host.getRelayInfo()
    expect(port).toBeGreaterThan(0)

    const badAuth = await fetch(`http://127.0.0.1:${port}/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-userscript-token': 'wrong' },
      body: JSON.stringify({ url: 'https://blhx.danmu9.com/blhxfy/manifest.json' }),
    })
    expect(badAuth.status).toBe(401)

    const blockedLocal = await fetch(`http://127.0.0.1:${port}/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-userscript-token': token },
      body: JSON.stringify({ url: 'http://127.0.0.1:8125/api/status' }),
    })
    expect(blockedLocal.status).toBe(403)

    const okRelay = await fetch(`http://127.0.0.1:${port}/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-userscript-token': token },
      body: JSON.stringify({ url: 'https://blhx.danmu9.com/blhxfy/manifest.json', responseType: 'text' }),
    })
    expect(okRelay.status).toBe(200)
    const json = (await okRelay.json()) as { ok: boolean; result?: { status: number; responseText: string } }
    expect(json.ok).toBe(true)
    expect(json.result?.status).toBe(200)
    expect(json.result?.responseText).toContain('"from":"relay"')

    host.dispose()
    expect(host.getRelayInfo().port).toBe(0)
  })

  it('blocks IPv6-mapped loopback, trailing-dot localhost, private/metadata IPs, redirects, path traversal, and oversized relay payloads', async () => {
    expect(isBlockedRemoteHostname('localhost.')).toBe(true)
    expect(isBlockedRemoteHostname('[::ffff:127.0.0.1]')).toBe(true)
    expect(isBlockedRemoteHostname('[::ffff:7f00:1]')).toBe(true)
    expect(isBlockedRemoteHostname('[0:0:0:0:0:0:0:1]')).toBe(true)
    expect(isBlockedRemoteHostname('169.254.169.254')).toBe(true)
    expect(isBlockedRemoteHostname('10.0.0.1')).toBe(true)
    expect(isBlockedRemoteHostname('192.168.1.1')).toBe(true)
    expect(isBlockedRemoteHostname('blhx.danmu9.com')).toBe(false)

    expect(sanitizeUserscriptSourceUrl('https://[::ffff:127.0.0.1]/a.user.js')).toBeNull()
    expect(sanitizeUserscriptSourceUrl('https://localhost./a.user.js')).toBeNull()

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-sec-'))
    tempDirs.push(tmp)
    const userDataDir = path.join(tmp, 'profile-data')
    const outsideVictim = path.join(tmp, 'victim.user.js')
    fs.writeFileSync(outsideVictim, 'keep-me', 'utf8')

    const scriptFile = path.join(tmp, 'relay.user.js')
    fs.writeFileSync(
      scriptFile,
      `// ==UserScript==\n// @name SecTest\n// @match https://game.granbluefantasy.jp/*\n// ==/UserScript==`,
      'utf8',
    )

    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('redirect-local')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:8125/api/status' },
        })
      }
      if (url.includes('too-big')) {
        return new Response('ok', {
          status: 200,
          headers: { 'content-length': String(MAX_RELAY_RESPONSE_BYTES + 1) },
        })
      }
      return new Response('ok', { status: 200 })
    })

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, fetchFn })
    await host.init(session)
    await host.importFile(scriptFile)
    await host.setMasterEnabled(true)

    const badRemove = await host.removeScript('../victim')
    expect(badRemove.ok).toBe(false)
    expect(fs.readFileSync(outsideVictim, 'utf8')).toBe('keep-me')

    const { port, token } = host.getRelayInfo()
    for (const badUrl of [
      'http://[::ffff:127.0.0.1]:8125/api/status',
      'http://localhost.:8125/api/status',
      'http://169.254.169.254/latest/meta-data/',
    ]) {
      const resp = await fetch(`http://127.0.0.1:${port}/fetch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-userscript-token': token },
        body: JSON.stringify({ url: badUrl }),
      })
      expect(resp.status).toBe(403)
    }

    const redirectResp = await fetch(`http://127.0.0.1:${port}/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-userscript-token': token },
      body: JSON.stringify({ url: 'https://example.com/redirect-local' }),
    })
    const redirectJson = (await redirectResp.json()) as { ok: boolean; error?: string }
    expect(redirectJson.ok).toBe(false)
    expect(redirectJson.error).toContain('Blocked redirect target')

    const bigResp = await fetch(`http://127.0.0.1:${port}/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-userscript-token': token },
      body: JSON.stringify({ url: 'https://example.com/too-big' }),
    })
    const bigJson = (await bigResp.json()) as { ok: boolean; error?: string }
    expect(bigJson.ok).toBe(false)
    expect(bigJson.error).toContain('exceeds maximum size')

    host.dispose()
  })

  it('keeps clipboard access disabled by default and restricts opt-in clipboardReadEnabled to matched GBF main frames', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-clipboard-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const scriptFile = path.join(tmp, 'clip.user.js')
    fs.writeFileSync(
      scriptFile,
      `// ==UserScript==\n// @name ClipTest\n// @match https://game.granbluefantasy.jp/*\n// ==/UserScript==`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir })
    await host.init(session)
    const imported = await host.importFile(scriptFile)
    const scriptId = imported.item!.id

    expect(host.getStatus().clipboardReadEnabled).toBe(false)
    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(false)

    await host.setMasterEnabled(true)
    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(false)

    const enabledClip = await host.setClipboardReadEnabled(true)
    expect(enabledClip.ok).toBe(true)
    expect(enabledClip.status.clipboardReadEnabled).toBe(true)

    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(true)
    expect(
      host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage', {
        embeddingOrigin: 'https://game.granbluefantasy.jp',
        isMainFrame: true,
      }),
    ).toBe(true)
    // Unmatched GBF origin, Mobage auth origin, insecure scheme, cross-origin embedder, and subframes stay denied
    expect(host.canAllowClipboardAccess('https://gbf.game.mbga.jp/#mypage')).toBe(false)
    expect(host.canAllowClipboardAccess('https://connect.mobage.jp/login')).toBe(false)
    expect(host.canAllowClipboardAccess('http://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(
      host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage', {
        isMainFrame: false,
      }),
    ).toBe(false)
    expect(
      host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage', {
        embeddingOrigin: 'https://evil.example',
      }),
    ).toBe(false)

    // Persists across reload, and immediately denies when script or master switch is disabled
    const reloadedHost = new UserscriptHost({ userDataDir })
    expect(reloadedHost.getStatus().clipboardReadEnabled).toBe(true)
    reloadedHost.dispose()

    await host.setScriptEnabled(scriptId, false)
    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(false)

    await host.setScriptEnabled(scriptId, true)
    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(true)

    await host.setMasterEnabled(false)
    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(false)

    await host.resetConfig()
    expect(host.getStatus().clipboardReadEnabled).toBe(false)
    host.dispose()
  })
})
