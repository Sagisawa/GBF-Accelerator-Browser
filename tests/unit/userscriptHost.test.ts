import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import type { Extension, Session } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isBlockedRemoteHostname,
  MAX_RELAY_RESPONSE_BYTES,
  parseUserscriptMetadata,
  parseUserscriptRequireSpec,
  resolveUserscriptGbfScope,
  sanitizeUserscriptSourceUrl,
  UserscriptHost,
  verifyRequireIntegrity,
} from '@main/userscriptHost'
import {
  applyDeferredRelayHeaders,
  splitUserscriptRelayHeaders,
} from '@main/userscripts/remoteFetch'
import {
  ALLOWED_USERSCRIPT_ORIGIN_PATTERNS,
  EXCLUDED_USERSCRIPT_AUTH_PATTERNS,
} from '@shared/userscripts'

const tempDirs: string[] = []
/** Deterministic DNS stub so relay/source fetches never hit live DNS in unit tests. */
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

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
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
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

    const enabledRes = await host.setMasterEnabled(true, { riskAcknowledged: true })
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
    expect(EXCLUDED_USERSCRIPT_AUTH_PATTERNS).toEqual(
      expect.arrayContaining([
        'https://*.gree.net/*',
        'https://gree.net/*',
        'https://*.gree.jp/*',
        'https://gree.jp/*',
      ]),
    )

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
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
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
    await host.setMasterEnabled(true, { riskAcknowledged: true })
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
    const host = new UserscriptHost({ userDataDir, fetchFn, lookupFn: publicLookup })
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
    const host = new UserscriptHost({ userDataDir, fetchFn, lookupFn: publicLookup })
    await host.init(session)
    await host.importFile(scriptFile)
    await host.setMasterEnabled(true, { riskAcknowledged: true })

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
    const host = new UserscriptHost({ userDataDir, fetchFn, lookupFn: publicLookup })
    await host.init(session)
    await host.importFile(scriptFile)
    await host.setMasterEnabled(true, { riskAcknowledged: true })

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
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)
    const imported = await host.importFile(scriptFile)
    const scriptId = imported.item!.id

    expect(host.getStatus().clipboardReadEnabled).toBe(false)
    expect(host.canAllowClipboardAccess('https://game.granbluefantasy.jp/#mypage')).toBe(false)

    await host.setMasterEnabled(true, { riskAcknowledged: true })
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

  it('registers, deduplicates, invokes, and cleans up GM_registerMenuCommand entries over authenticated WebSocket', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-menu-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const scriptA = path.join(tmp, 'panel-a.user.js')
    const scriptB = path.join(tmp, 'panel-b.user.js')
    fs.writeFileSync(
      scriptA,
      `// ==UserScript==\n// @name Script A\n// @match https://game.granbluefantasy.jp/*\n// @grant GM_registerMenuCommand\n// @grant GM_unregisterMenuCommand\n// ==/UserScript==\nGM_registerMenuCommand('打开控制面板', () => {});`,
      'utf8',
    )
    fs.writeFileSync(
      scriptB,
      `// ==UserScript==\n// @name Script B\n// @match https://game.granbluefantasy.jp/*\n// @grant GM.registerMenuCommand\n// ==/UserScript==`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)
    const resA = await host.importFile(scriptA)
    const resB = await host.importFile(scriptB)
    const idA = resA.item!.id
    const idB = resB.item!.id

    expect(host.getMenuCommands()).toEqual([])
    await host.setMasterEnabled(true, { riskAcknowledged: true })

    const stagedDir = path.join(userDataDir, 'userscripts-staged')
    const bgText = fs.readFileSync(path.join(stagedDir, 'background.js'), 'utf8')
    const bridgeText = fs.readFileSync(path.join(stagedDir, 'bridge.js'), 'utf8')
    const runnerText = fs.readFileSync(path.join(stagedDir, 'scripts', `${idA}.runner.js`), 'utf8')
    expect(bgText).toContain('/menu-ws?token=')
    expect(bridgeText).toContain('gbf-us-menu:')
    expect(runnerText).toContain('GM_registerMenuCommand')
    expect(runnerText).toContain('GM_unregisterMenuCommand')
    expect(runnerText).toContain('unregisterMenuCommand')

    const { port, token } = host.getRelayInfo()
    expect(port).toBeGreaterThan(0)

    // Reject unauthorized WebSocket upgrade
    await expect(
      new Promise<void>((resolve, reject) => {
        const badWs = new WebSocket(`ws://127.0.0.1:${port}/menu-ws?token=wrong`)
        badWs.addEventListener('open', () => {
          badWs.close()
          reject(new Error('Should not open with wrong token'))
        })
        badWs.addEventListener('error', () => resolve())
        badWs.addEventListener('close', () => resolve())
      }),
    ).resolves.toBeUndefined()

    // Connect authenticated WebSocket client simulating background.js
    const receivedMessages: Array<{ type: string; pageId?: string; scriptId?: string; menuId?: string }> = []
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}/menu-ws?token=${encodeURIComponent(token)}`)
      client.addEventListener('open', () => resolve(client))
      client.addEventListener('error', (err) => reject(err))
      client.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
          receivedMessages.push(JSON.parse(event.data) as (typeof receivedMessages)[number])
        }
      })
    })

    const waitUntil = async (pred: () => boolean) => {
      const deadline = Date.now() + 2000
      while (!pred()) {
        if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
        await new Promise((r) => setTimeout(r, 15))
      }
    }

    ws.send(
      JSON.stringify({
        type: 'menu.syncAll',
        pages: [
          {
            pageId: 'page-1',
            menus: [
              {
                scriptId: idB,
                scriptName: 'Spoofed Name',
                menuId: `${idB}:menu:1`,
                caption: 'Settings B',
                title: 'Open B',
                accessKey: 'b',
              },
              {
                scriptId: idA,
                scriptName: 'Script A',
                menuId: `${idA}:menu:1`,
                caption: '打开控制面板',
                title: '面板提示',
                accessKey: 'p',
              },
            ],
          },
        ],
      }),
    )

    await waitUntil(() => host.getMenuCommands().length === 2)
    const cmds = host.getMenuCommands()
    // Ordered by script registration order (A then B) and scriptName comes from trusted host metadata
    expect(cmds[0]).toMatchObject({
      scriptId: idA,
      scriptName: 'Script A',
      pageId: 'page-1',
      menuId: `${idA}:menu:1`,
      caption: '打开控制面板',
      title: '面板提示',
    })
    expect(cmds[1]).toMatchObject({
      scriptId: idB,
      scriptName: 'Script B',
      caption: 'Settings B',
    })

    // Invoke menu command over WebSocket
    expect(host.invokeMenuCommand('page-1', idA, `${idA}:menu:1`)).toBe(true)
    await waitUntil(() => receivedMessages.some((m) => m.type === 'menu.invoke'))
    expect(receivedMessages.find((m) => m.type === 'menu.invoke')).toEqual({
      type: 'menu.invoke',
      pageId: 'page-1',
      scriptId: idA,
      menuId: `${idA}:menu:1`,
    })

    // Unregister one command
    ws.send(JSON.stringify({ type: 'menu.unregister', pageId: 'page-1', scriptId: idB, menuId: `${idB}:menu:1` }))
    await waitUntil(() => host.getMenuCommands().length === 1)

    // Clear page removes remaining command
    ws.send(JSON.stringify({ type: 'menu.clearPage', pageId: 'page-1' }))
    await waitUntil(() => host.getMenuCommands().length === 0)

    // Re-register and verify socket disconnect or script disable cleans up
    ws.send(
      JSON.stringify({
        type: 'menu.register',
        pageId: 'page-2',
        item: {
          scriptId: idA,
          scriptName: 'Script A',
          menuId: `${idA}:menu:2`,
          caption: '面板',
        },
      }),
    )
    await waitUntil(() => host.getMenuCommands().length === 1)

    ws.close()
    await waitUntil(() => host.getMenuCommands().length === 0)

    await host.setMasterEnabled(false)
    expect(host.getMenuCommands()).toEqual([])
    host.dispose()
  })

  it('deduplicates, updates, unregisters, and invokes runner GM_registerMenuCommand callbacks cleanly', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-runner-menu-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const scriptFile = path.join(tmp, 'runner-menu.user.js')
    fs.writeFileSync(
      scriptFile,
      `// ==UserScript==
// @name Runner Menu Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_registerMenuCommand
// @grant GM_unregisterMenuCommand
// @grant GM.registerMenuCommand
// @grant GM.unregisterMenuCommand
// ==/UserScript==
const calls = [];
const id1 = GM_registerMenuCommand('打开控制面板', () => calls.push('first'));
const id1Dup = GM_registerMenuCommand('打开控制面板', () => calls.push('updated'));
const id2 = GM_registerMenuCommand('初始标题', () => calls.push('id2-a'), { id: 'custom-slot', title: 'tip-1' });
const id2Upd = GM_registerMenuCommand('新标题', () => calls.push('id2-b'), { id: 'custom-slot', title: 'tip-2', accessKey: 'k' });
globalThis.__menuTest = { id1, id1Dup, id2, id2Upd, calls, unregister: GM_unregisterMenuCommand, gm: GM };
`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)
    const imported = await host.importFile(scriptFile)
    const scriptId = imported.item!.id
    await host.setMasterEnabled(true, { riskAcknowledged: true })

    const runnerCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${scriptId}.runner.js`),
      'utf8',
    )
    const bridgeCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'bridge.js'),
      'utf8',
    )
    const reqMatch = /const REQ_EVENT = ("[^"]+");/.exec(bridgeCode)
    const resMatch = /const RES_EVENT = ("[^"]+");/.exec(bridgeCode)
    expect(reqMatch).not.toBeNull()
    expect(resMatch).not.toBeNull()
    const reqEvent = JSON.parse(reqMatch![1]) as string
    const resEvent = JSON.parse(resMatch![1]) as string

    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const notices: Array<{ type: string; menuId?: string; caption?: string; title?: string }> = []
    class FakeCustomEvent {
      type: string
      detail: string
      constructor(type: string, init?: { detail?: string }) {
        this.type = type
        this.detail = init?.detail ?? ''
      }
    }
    const fakeWindow = {
      location: { href: 'https://game.granbluefantasy.jp/#mypage' },
      fetch: async () => new Response('ok'),
      localStorage: {
        getItem: () => null,
        setItem: () => {},
      },
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      removeEventListener: () => {},
      dispatchEvent: (ev: FakeCustomEvent) => {
        if (ev.type === reqEvent) {
          const parsed = JSON.parse(ev.detail) as { message?: { type: string; menuId?: string; caption?: string; title?: string } }
          if (parsed.message) notices.push(parsed.message)
        }
        for (const fn of listeners.get(ev.type) ?? []) {
          fn(ev)
        }
        return true
      },
    }

    const sandbox: Record<string, unknown> = {
      window: fakeWindow,
      document: {
        readyState: 'complete',
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      CustomEvent: FakeCustomEvent,
      MouseEvent: class {
        type: string
        constructor(type: string) {
          this.type = type
        }
      },
      URL,
      URLSearchParams,
      Headers,
      Response,
      console,
    }
    sandbox.globalThis = sandbox
    vm.runInNewContext(runnerCode, sandbox)

    const testState = sandbox.__menuTest as {
      id1: string
      id1Dup: string
      id2: string
      id2Upd: string
      calls: string[]
      unregister: (id: string) => void
      gm: {
        registerMenuCommand: (c: string, cb: () => void) => Promise<string>
        unregisterMenuCommand: (id: string) => Promise<void>
      }
    }

    expect(testState.id1).toBe(testState.id1Dup)
    expect(testState.id2).toBe(testState.id2Upd)
    expect(notices.some((n) => n.type === 'gm.menu.register' && n.caption === '新标题' && n.title === 'tip-2')).toBe(true)

    // Invoke menu 1 and menu 2 via RES_EVENT
    fakeWindow.dispatchEvent(
      new FakeCustomEvent(resEvent, {
        detail: JSON.stringify({ type: 'gm.menu.invoke', scriptId, menuId: testState.id1 }),
      }),
    )
    fakeWindow.dispatchEvent(
      new FakeCustomEvent(resEvent, {
        detail: JSON.stringify({ type: 'gm.menu.invoke', scriptId, menuId: testState.id2 }),
      }),
    )
    expect(testState.calls).toEqual(['updated', 'id2-b'])

    // Unregister by explicit id ('custom-slot') and verify subsequent invoke is a no-op
    testState.unregister('custom-slot')
    expect(notices.some((n) => n.type === 'gm.menu.unregister' && n.menuId === testState.id2)).toBe(true)
    fakeWindow.dispatchEvent(
      new FakeCustomEvent(resEvent, {
        detail: JSON.stringify({ type: 'gm.menu.invoke', scriptId, menuId: testState.id2 }),
      }),
    )
    expect(testState.calls).toEqual(['updated', 'id2-b'])

    // Async GM.registerMenuCommand + GM.unregisterMenuCommand
    const gmId = await testState.gm.registerMenuCommand('Async Cmd', () => testState.calls.push('async'))
    fakeWindow.dispatchEvent(
      new FakeCustomEvent(resEvent, {
        detail: JSON.stringify({ type: 'gm.menu.invoke', scriptId, menuId: gmId }),
      }),
    )
    expect(testState.calls).toEqual(['updated', 'id2-b', 'async'])
    await testState.gm.unregisterMenuCommand(gmId)
    expect(notices.some((n) => n.type === 'gm.menu.unregister' && n.menuId === gmId)).toBe(true)

    await host.setMasterEnabled(false)
    host.dispose()
  })

  it('exposes window.GM_xmlhttpRequest and GM.xmlHttpRequest inside @grant sandbox without polluting unsafeWindow', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-runner-xhr-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const grantedFile = path.join(tmp, 'granted-xhr.user.js')
    fs.writeFileSync(
      grantedFile,
      `// ==UserScript==
// @name Granted XHR Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_xmlhttpRequest
// @connect api.interpreter.caiyunai.com
// ==/UserScript==
'use strict';
const hasWinXhr = !!window.GM_xmlhttpRequest;
const hasSelfXhr = !!self.GM_xmlhttpRequest;
const hasGlobalXhr = !!globalThis.GM_xmlhttpRequest;
const hasThisXhr = !!this.GM_xmlhttpRequest;
const hasWinGm = !!(window.GM && typeof window.GM.xmlHttpRequest === 'function');
const rawPageClean = typeof window.unsafeWindow.GM_xmlhttpRequest === 'undefined';
const xhrProtoIntact = typeof window.XMLHttpRequest.prototype.open === 'function';
const req = window.GM_xmlhttpRequest({
  method: 'POST',
  url: 'https://api.interpreter.caiyunai.com/v1/user/jwt/generate',
  headers: {
    'Content-Type': 'application/json',
    origin: 'https://fanyi.caiyunapp.com',
    referer: 'https://fanyi.caiyunapp.com/',
  },
  responseType: 'json',
  data: JSON.stringify({ browser_id: 'bid-1' }),
  onload(resp) {
    globalThis.__xhrLoaded = { status: resp.status, json: JSON.parse(resp.responseText), parsed: resp.response };
  },
});
const fetchPromise = fetch('https://api.interpreter.caiyunai.com/v1/translator', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ source: ['hi'] }),
}).then((r) => r.json()).then((data) => {
  globalThis.__fetchLoaded = data;
});
globalThis.__xhrSandboxCheck = {
  hasWinXhr,
  hasSelfXhr,
  hasGlobalXhr,
  hasThisXhr,
  hasWinGm,
  rawPageClean,
  xhrProtoIntact,
  hasAbort: typeof req.abort === 'function',
  hasThen: typeof req.then === 'function',
  fetchPromise,
};
`,
      'utf8',
    )

    const grantNoneFile = path.join(tmp, 'grant-none.user.js')
    fs.writeFileSync(
      grantNoneFile,
      `// ==UserScript==
// @name Grant None Test
// @match https://game.granbluefantasy.jp/*
// @grant none
// ==/UserScript==
globalThis.__grantNoneCheck = {
  sameWindow: window === unsafeWindow,
  rawPageClean: typeof window.GM_xmlhttpRequest === 'undefined',
};
`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)
    const grantedImported = await host.importFile(grantedFile)
    const noneImported = await host.importFile(grantNoneFile)
    await host.setMasterEnabled(true, { riskAcknowledged: true })

    const grantedCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${grantedImported.item!.id}.runner.js`),
      'utf8',
    )
    const noneCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${noneImported.item!.id}.runner.js`),
      'utf8',
    )
    const bridgeCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'bridge.js'),
      'utf8',
    )
    const reqEvent = JSON.parse(/const REQ_EVENT = ("[^"]+");/.exec(bridgeCode)![1]) as string
    const resEvent = JSON.parse(/const RES_EVENT = ("[^"]+");/.exec(bridgeCode)![1]) as string

    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const rpcRequests: Array<{ url?: string; headers?: Record<string, string> }> = []
    class FakeCustomEvent {
      type: string
      detail: string
      constructor(type: string, init?: { detail?: string }) {
        this.type = type
        this.detail = init?.detail ?? ''
      }
    }
    class FakeXMLHttpRequest {
      open() {}
    }

    const dispatchFakeEvent = (ev: FakeCustomEvent) => {
      if (ev.type === reqEvent) {
        const parsed = JSON.parse(ev.detail) as {
          rpcId?: string
          message?: { type: string; details?: { url?: string; headers?: Record<string, string>; responseType?: string } }
        }
        if (parsed.rpcId && parsed.message?.type === 'gm.xhr') {
          rpcRequests.push({
            url: parsed.message.details?.url,
            headers: parsed.message.details?.headers,
          })
          const body = parsed.message.details?.url?.includes('jwt/generate')
            ? JSON.stringify({ jwt: 'jwt-ok' })
            : JSON.stringify({ target: ['translated'] })
          queueMicrotask(() => {
            dispatchFakeEvent(
              new FakeCustomEvent(resEvent, {
                detail: JSON.stringify({
                  rpcId: parsed.rpcId,
                  response: {
                    ok: true,
                    result: {
                      finalUrl: parsed.message?.details?.url,
                      status: 200,
                      statusText: 'OK',
                      responseHeaders: 'content-type: application/json',
                      responseText: body,
                      responseBase64: Buffer.from(body, 'utf8').toString('base64'),
                      mimeType: 'application/json',
                      responseType: parsed.message?.details?.responseType || 'text',
                    },
                  },
                }),
              }),
            )
          })
        }
      }
      for (const fn of listeners.get(ev.type) ?? []) {
        fn(ev)
      }
      return true
    }

    const fakeWindow: Record<string, unknown> = {
      location: { href: 'https://game.granbluefantasy.jp/#mypage' },
      fetch: async () => new Response('ok'),
      XMLHttpRequest: FakeXMLHttpRequest,
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      removeEventListener: () => {},
      dispatchEvent: dispatchFakeEvent,
    }
    fakeWindow.window = fakeWindow
    fakeWindow.self = fakeWindow
    fakeWindow.top = fakeWindow
    fakeWindow.parent = fakeWindow

    const sandbox: Record<string, unknown> = {
      window: fakeWindow,
      document: { readyState: 'complete', addEventListener: () => {}, removeEventListener: () => {} },
      CustomEvent: FakeCustomEvent,
      URL,
      URLSearchParams,
      Headers,
      Response,
      TextEncoder,
      Blob,
      atob: globalThis.atob,
      btoa: globalThis.btoa,
      console,
    }
    sandbox.globalThis = sandbox

    vm.runInNewContext(grantedCode, sandbox)
    const check = sandbox.__xhrSandboxCheck as {
      hasWinXhr: boolean
      hasSelfXhr: boolean
      hasGlobalXhr: boolean
      hasThisXhr: boolean
      hasWinGm: boolean
      rawPageClean: boolean
      xhrProtoIntact: boolean
      hasAbort: boolean
      hasThen: boolean
      fetchPromise: Promise<void>
    }
    expect(check.hasWinXhr).toBe(true)
    expect(check.hasSelfXhr).toBe(true)
    expect(check.hasGlobalXhr).toBe(true)
    expect(check.hasThisXhr).toBe(true)
    expect(check.hasWinGm).toBe(true)
    expect(check.rawPageClean).toBe(true)
    expect(check.xhrProtoIntact).toBe(true)
    expect(check.hasAbort).toBe(true)
    expect(check.hasThen).toBe(true)
    expect(fakeWindow.GM_xmlhttpRequest).toBeUndefined()

    await check.fetchPromise
    await new Promise((r) => setTimeout(r, 10))
    expect(rpcRequests).toHaveLength(2)
    expect(rpcRequests[0]?.headers?.origin).toBe('https://fanyi.caiyunapp.com')
    expect(rpcRequests[0]?.headers?.referer).toBe('https://fanyi.caiyunapp.com/')
    expect(sandbox.__xhrLoaded).toEqual({
      status: 200,
      json: { jwt: 'jwt-ok' },
      parsed: { jwt: 'jwt-ok' },
    })
    expect(sandbox.__fetchLoaded).toEqual({ target: ['translated'] })

    vm.runInNewContext(noneCode, sandbox)
    expect(sandbox.__grantNoneCheck).toEqual({
      sameWindow: true,
      rawPageClean: true,
    })

    await host.setMasterEnabled(false)
    host.dispose()
  })

  it('defers restricted Origin/Referer/Sec-* headers and drops framing headers for Electron relay fetch', () => {
    const { directHeaders, deferredHeaders } = splitUserscriptRelayHeaders({
      'Content-Type': 'application/json',
      'X-Authorization': 'token:abc',
      origin: 'https://fanyi.caiyunapp.com',
      referer: 'https://fanyi.caiyunapp.com/',
      'Sec-Fetch-Mode': 'cors',
      Host: 'evil.example',
      Connection: 'keep-alive',
      'Content-Length': '99',
      'Proxy-Connection': 'keep-alive',
      'x-gbf-us-relay-id': 'spoofed',
    })

    expect(directHeaders).toEqual({
      'Content-Type': 'application/json',
      'X-Authorization': 'token:abc',
    })
    expect(deferredHeaders).toEqual({
      origin: 'https://fanyi.caiyunapp.com',
      referer: 'https://fanyi.caiyunapp.com/',
      'Sec-Fetch-Mode': 'cors',
    })

    const pending = new Map<string, Record<string, string>>([['req-1', deferredHeaders]])
    const applied = applyDeferredRelayHeaders(
      {
        'Content-Type': 'application/json',
        Referer: 'https://game.granbluefantasy.jp/',
        'Sec-Fetch-Mode': 'no-cors',
        'X-GBF-US-Relay-Id': 'req-1',
      },
      pending,
    )

    expect(applied).toEqual({
      'Content-Type': 'application/json',
      origin: 'https://fanyi.caiyunapp.com',
      referer: 'https://fanyi.caiyunapp.com/',
      'Sec-Fetch-Mode': 'cors',
    })
  })

  it('fetches, verifies SRI, caches @require libraries locally, executes them in sandbox, and cleans up on removal', async () => {
    const lib1Code = `window.DemoUmdLib = { tag: 'umd-ok' }; // trailing comment without newline`
    const lib2Code = `var demoClassicVal = DemoUmdLib.tag + '+classic';`
    const lib1Sha256Hex = crypto.createHash('sha256').update(lib1Code, 'utf8').digest('hex')
    const lib2Sha256B64 = crypto.createHash('sha256').update(lib2Code, 'utf8').digest('base64')

    const parsedSpec = parseUserscriptRequireSpec(`https://cdn.example.com/lib1.js#sha256=${lib1Sha256Hex}`)
    expect(parsedSpec).toEqual({
      url: 'https://cdn.example.com/lib1.js',
      hashes: [{ algo: 'sha256', digest: lib1Sha256Hex }],
    })
    expect(parseUserscriptRequireSpec('http://cdn.example.com/insecure.js')).toBeNull()
    expect(parseUserscriptRequireSpec('https://127.0.0.1/local.js')).toBeNull()
    expect(verifyRequireIntegrity(Buffer.from(lib1Code, 'utf8'), parsedSpec!.hashes)).toBe(true)
    expect(verifyRequireIntegrity(Buffer.from('tampered', 'utf8'), parsedSpec!.hashes)).toBe(false)

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-require-'))
    tempDirs.push(tmp)
    const userDataDir = path.join(tmp, 'profile-data')

    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://cdn.example.com/lib1.js') {
        return new Response(lib1Code, { status: 200, headers: { 'content-type': 'application/javascript' } })
      }
      if (url === 'https://cdn.example.com/lib2.js') {
        return new Response(lib2Code, { status: 200, headers: { 'content-type': 'application/javascript' } })
      }
      if (url === 'https://cdn.example.com/bad-html.js') {
        return new Response('<!doctype html><html><body>404</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response('not found', { status: 404 })
    })

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, fetchFn, lookupFn: publicLookup })
    await host.init(session)

    const goodScript = path.join(tmp, 'with-require.user.js')
    fs.writeFileSync(
      goodScript,
      `// ==UserScript==
// @name Require Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_getValue
// @require https://cdn.example.com/lib1.js#sha256=${lib1Sha256Hex}
// @require https://cdn.example.com/lib2.js#sha256-${lib2Sha256B64}
// ==/UserScript==
(function() {
  'use strict';
  globalThis.__requireCheck = {
    bareUmd: DemoUmdLib.tag,
    winUmd: window.DemoUmdLib.tag,
    classicVar: demoClassicVal,
    unsafeClean: typeof window.unsafeWindow.DemoUmdLib === 'undefined',
  };
})();
`,
      'utf8',
    )

    const imported = await host.importFile(goodScript)
    expect(imported.ok).toBe(true)
    expect(imported.item?.warnings).not.toContain('remoteRequireIgnored')
    expect(imported.item?.warnings).not.toContain('remoteRequireFailed')
    expect(imported.item?.cachedRequires).toHaveLength(2)

    const scriptId = imported.item!.id
    const reqDir = path.join(userDataDir, 'userscripts', `${scriptId}.requires`)
    expect(fs.existsSync(path.join(reqDir, '0.js'))).toBe(true)
    expect(fs.existsSync(path.join(reqDir, '1.js'))).toBe(true)

    await host.setMasterEnabled(true, { riskAcknowledged: true })
    const runnerCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${scriptId}.runner.js`),
      'utf8',
    )

    const fakeWindow: Record<string, unknown> = {
      location: { href: 'https://game.granbluefantasy.jp/#mypage' },
      fetch: async () => new Response('ok'),
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }
    fakeWindow.window = fakeWindow
    fakeWindow.self = fakeWindow
    const sandbox: Record<string, unknown> = {
      window: fakeWindow,
      document: { readyState: 'complete', addEventListener: () => {}, removeEventListener: () => {} },
      CustomEvent: class {
        type: string
        detail: string
        constructor(type: string, init?: { detail?: string }) {
          this.type = type
          this.detail = init?.detail ?? ''
        }
      },
      URL,
      URLSearchParams,
      Headers,
      Response,
      console,
    }
    sandbox.globalThis = sandbox

    vm.runInNewContext(runnerCode, sandbox)
    expect(sandbox.__requireCheck).toEqual({
      bareUmd: 'umd-ok',
      winUmd: 'umd-ok',
      classicVar: 'umd-ok+classic',
      unsafeClean: true,
    })
    expect(fakeWindow.DemoUmdLib).toBeUndefined()

    // Script with bad SRI / HTML / non-HTTPS require emits remoteRequireFailed warning
    const badReqScript = path.join(tmp, 'bad-require.user.js')
    fs.writeFileSync(
      badReqScript,
      `// ==UserScript==
// @name Bad Require
// @match https://game.granbluefantasy.jp/*
// @require https://cdn.example.com/lib1.js#sha256=0000000000000000000000000000000000000000000000000000000000000000
// @require https://cdn.example.com/bad-html.js
// @require http://cdn.example.com/insecure.js
// ==/UserScript==
console.log('hi');`,
      'utf8',
    )
    const badImport = await host.importFile(badReqScript)
    expect(badImport.ok).toBe(true)
    expect(badImport.item?.warnings).toContain('remoteRequireFailed')
    expect(badImport.item?.cachedRequires).toBeUndefined()

    await host.removeScript(scriptId)
    expect(fs.existsSync(reqDir)).toBe(false)
    await host.setMasterEnabled(false)
    host.dispose()
  })

  it('shadows define/module/exports during @require execution in grant sandbox while preserving lexical declarations and restoring them for script body', async () => {
    const jqLikeCode = `(function (global, factory) {
      if (typeof module === 'object' && typeof module.exports === 'object') {
        module.exports = { leaked: 'cjs' };
      } else {
        factory(global);
      }
    })(typeof window !== 'undefined' ? window : this, function (window) {
      var jq = { fn: { jquery: '2.1.4' } };
      jq.sawBareDefine = typeof define;
      jq.sawWinDefine = typeof window.define;
      jq.sawGlobalDefine = typeof globalThis.define;
      jq.sawBareModule = typeof module;
      jq.sawBareExports = typeof exports;
      if (typeof define === 'function' && define.amd) {
        define('jquery', [], function () { return jq; });
      }
      if (typeof window.define === 'function' && window.define.amd) {
        window.define('jquery-win', [], function () { return jq; });
      }
      if (typeof exports === 'object') {
        exports.leaked = true;
      }
      window.jQuery = window.$ = jq;
    });`
    const lexicalHelperCode = [
      `var classicAfterUmd = 'classic-ok';`,
      `const es6ConstAfterUmd = 42;`,
      `let es6LetAfterUmd = 'let-ok';`,
      `class Es6ClassAfterUmd { tag() { return 'class-ok'; } }`,
      `function fnAfterUmd() { return 'fn-ok'; }`,
    ].join('\n')
    const customDefineCode = `window.define = function customRequireDefine() { return 'custom'; };`
    const throwingReqCode = `
      window.unsafeWindow.__probeAfterThrow = function () {
        return {
          bareDefine: typeof define,
          winDefine: typeof window.define,
          bareModule: typeof module,
          sameHostDefine: window.define === window.unsafeWindow.define,
        };
      };
      throw new Error('boom-in-require');
    `

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-umd-'))
    tempDirs.push(tmp)
    const userDataDir = path.join(tmp, 'profile-data')

    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://cdn.example.com/jquery-2.1.4.min.js') {
        return new Response(jqLikeCode, { status: 200, headers: { 'content-type': 'application/javascript' } })
      }
      if (url === 'https://cdn.example.com/lexical-helper.js') {
        return new Response(lexicalHelperCode, { status: 200, headers: { 'content-type': 'application/javascript' } })
      }
      if (url === 'https://cdn.example.com/custom-define.js') {
        return new Response(customDefineCode, { status: 200, headers: { 'content-type': 'application/javascript' } })
      }
      if (url === 'https://cdn.example.com/throw.js') {
        return new Response(throwingReqCode, { status: 200, headers: { 'content-type': 'application/javascript' } })
      }
      return new Response('not found', { status: 404 })
    })

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, fetchFn, lookupFn: publicLookup })
    await host.init(session)

    const umdScript = path.join(tmp, 'umd-require.user.js')
    fs.writeFileSync(
      umdScript,
      `// ==UserScript==
// @name UMD Require Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_getValue
// @require https://cdn.example.com/jquery-2.1.4.min.js
// @require https://cdn.example.com/lexical-helper.js
// ==/UserScript==
(function() {
  globalThis.__umdCheck = {
    version: $.fn.jquery,
    winVersion: window.jQuery.fn.jquery,
    sawBareDefine: $.sawBareDefine,
    sawWinDefine: $.sawWinDefine,
    sawGlobalDefine: $.sawGlobalDefine,
    sawBareModule: $.sawBareModule,
    sawBareExports: $.sawBareExports,
    classicVar: classicAfterUmd,
    es6Const: es6ConstAfterUmd,
    es6Let: es6LetAfterUmd,
    es6Class: new Es6ClassAfterUmd().tag(),
    fnDecl: fnAfterUmd(),
    bodyBareDefine: typeof define,
    bodyWinDefine: typeof window.define,
    bodyBareModule: typeof module,
    bodyBareExports: typeof exports,
    bodyHasRequire: typeof require,
    bodyDefineAmd: Boolean(define && define.amd && define.amd.jQuery),
  };
})();
`,
      'utf8',
    )

    const customDefineScript = path.join(tmp, 'custom-define.user.js')
    fs.writeFileSync(
      customDefineScript,
      `// ==UserScript==
// @name Custom Define Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_getValue
// @require https://cdn.example.com/custom-define.js
// ==/UserScript==
globalThis.__customDefineResult = {
  bare: typeof define === 'function' ? define() : null,
  win: typeof window.define === 'function' ? window.define() : null,
  isolatedFromHost: window.define !== window.unsafeWindow.define,
};
`,
      'utf8',
    )

    const throwScript = path.join(tmp, 'throw-require.user.js')
    fs.writeFileSync(
      throwScript,
      `// ==UserScript==
// @name Throw Require Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_getValue
// @require https://cdn.example.com/throw.js
// ==/UserScript==
globalThis.__shouldNotRun = true;
`,
      'utf8',
    )

    const umdImport = await host.importFile(umdScript)
    expect(umdImport.ok).toBe(true)
    const customDefineImport = await host.importFile(customDefineScript)
    expect(customDefineImport.ok).toBe(true)
    const throwImport = await host.importFile(throwScript)
    expect(throwImport.ok).toBe(true)

    await host.setMasterEnabled(true, { riskAcknowledged: true })
    const readRunner = (id: string) =>
      fs.readFileSync(
        path.join(userDataDir, 'userscripts-staged', 'scripts', `${id}.runner.js`),
        'utf8',
      )
    const umdRunnerCode = readRunner(umdImport.item!.id)
    const customDefineRunnerCode = readRunner(customDefineImport.item!.id)
    const throwRunnerCode = readRunner(throwImport.item!.id)

    const defineCalls: unknown[][] = []
    const hostDefine = Object.assign(
      function define(...args: unknown[]) {
        defineCalls.push(args)
      },
      { amd: { jQuery: true } },
    )
    const hostRequire = vi.fn()
    const hostModule = { exports: {} as Record<string, unknown> }
    const hostExports: Record<string, unknown> = hostModule.exports
    const hostJquery = { host: 'gbf' }

    const createHostSandbox = (withCjs: boolean) => {
      const fakeWindow: Record<string, unknown> = {
        location: { href: 'https://game.granbluefantasy.jp/#quest/assist' },
        fetch: async () => new Response('ok'),
        localStorage: { getItem: () => null, setItem: () => {} },
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => true,
        define: hostDefine,
        require: hostRequire,
        $: hostJquery,
        jQuery: hostJquery,
        ...(withCjs ? { module: hostModule, exports: hostExports } : {}),
      }
      fakeWindow.window = fakeWindow
      fakeWindow.self = fakeWindow
      const sandbox: Record<string, unknown> = {
        window: fakeWindow,
        document: { readyState: 'complete', addEventListener: () => {}, removeEventListener: () => {} },
        define: hostDefine,
        require: hostRequire,
        ...(withCjs ? { module: hostModule, exports: hostExports } : {}),
        CustomEvent: class {
          type: string
          detail: string
          constructor(type: string, init?: { detail?: string }) {
            this.type = type
            this.detail = init?.detail ?? ''
          }
        },
        URL,
        URLSearchParams,
        Headers,
        Response,
        console: { ...console, error: vi.fn() },
      }
      sandbox.globalThis = sandbox
      return { fakeWindow, sandbox }
    }

    // Case A: AMD-only host page (matches GBF RequireJS: define.amd present, no module/exports)
    const amdOnly = createHostSandbox(false)
    vm.runInNewContext(umdRunnerCode, amdOnly.sandbox)
    expect(defineCalls).toEqual([])
    expect(amdOnly.fakeWindow.$).toBe(hostJquery)
    expect(amdOnly.fakeWindow.jQuery).toBe(hostJquery)
    expect(amdOnly.fakeWindow.define).toBe(hostDefine)
    expect(amdOnly.sandbox.__umdCheck).toEqual({
      version: '2.1.4',
      winVersion: '2.1.4',
      sawBareDefine: 'undefined',
      sawWinDefine: 'undefined',
      sawGlobalDefine: 'undefined',
      sawBareModule: 'undefined',
      sawBareExports: 'undefined',
      classicVar: 'classic-ok',
      es6Const: 42,
      es6Let: 'let-ok',
      es6Class: 'class-ok',
      fnDecl: 'fn-ok',
      bodyBareDefine: 'function',
      bodyWinDefine: 'function',
      bodyBareModule: 'undefined',
      bodyBareExports: 'undefined',
      bodyHasRequire: 'function',
      bodyDefineAmd: true,
    })

    // Case B: Host page with AMD + CommonJS globals (define + module + exports)
    const amdAndCjs = createHostSandbox(true)
    vm.runInNewContext(umdRunnerCode, amdAndCjs.sandbox)
    expect(defineCalls).toEqual([])
    expect(hostModule.exports).toEqual({})
    expect(hostExports).toEqual({})
    expect(amdAndCjs.fakeWindow.$).toBe(hostJquery)
    expect(amdAndCjs.fakeWindow.jQuery).toBe(hostJquery)
    expect(amdAndCjs.fakeWindow.define).toBe(hostDefine)
    expect(amdAndCjs.sandbox.__umdCheck).toEqual({
      version: '2.1.4',
      winVersion: '2.1.4',
      sawBareDefine: 'undefined',
      sawWinDefine: 'undefined',
      sawGlobalDefine: 'undefined',
      sawBareModule: 'undefined',
      sawBareExports: 'undefined',
      classicVar: 'classic-ok',
      es6Const: 42,
      es6Let: 'let-ok',
      es6Class: 'class-ok',
      fnDecl: 'fn-ok',
      bodyBareDefine: 'function',
      bodyWinDefine: 'function',
      bodyBareModule: 'object',
      bodyBareExports: 'object',
      bodyHasRequire: 'function',
      bodyDefineAmd: true,
    })

    // Case C: Explicit window.define assignment inside @require stays isolated in sandbox and survives exit()
    const customDefineEnv = createHostSandbox(true)
    vm.runInNewContext(customDefineRunnerCode, customDefineEnv.sandbox)
    expect(customDefineEnv.sandbox.__customDefineResult).toEqual({
      bare: 'custom',
      win: 'custom',
      isolatedFromHost: true,
    })
    expect(customDefineEnv.fakeWindow.define).toBe(hostDefine)

    // Case D: Throwing @require cleans up sandboxOwn shadowing via outer finally
    const throwEnv = createHostSandbox(true)
    vm.runInNewContext(throwRunnerCode, throwEnv.sandbox)
    expect(throwEnv.sandbox.__shouldNotRun).toBeUndefined()
    expect(throwEnv.fakeWindow.define).toBe(hostDefine)
    expect(throwEnv.fakeWindow.module).toBe(hostModule)
    expect(throwEnv.fakeWindow.exports).toBe(hostExports)
    const probeAfterThrow = throwEnv.fakeWindow.__probeAfterThrow as () => Record<string, unknown>
    expect(probeAfterThrow()).toEqual({
      bareDefine: 'function',
      winDefine: 'function',
      bareModule: 'object',
      sameHostDefine: true,
    })

    await host.setMasterEnabled(false)
    host.dispose()
  })

  it('supports GM_addElement, GM.addElement, and FormData/binary uploads through GM_xmlhttpRequest and relay', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-fd-el-'))
    tempDirs.push(tmp)
    const userDataDir = path.join(tmp, 'profile-data')

    let receivedBody: unknown = null
    let receivedHeaders: Record<string, string> | undefined
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      receivedBody = init?.body
      receivedHeaders = init?.headers as Record<string, string> | undefined
      return new Response(JSON.stringify({ uploaded: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    const scriptFile = path.join(tmp, 'fd-el.user.js')
    fs.writeFileSync(
      scriptFile,
      `// ==UserScript==
// @name FormData & AddElement Test
// @match https://game.granbluefantasy.jp/*
// @grant GM_addElement
// @grant GM.addElement
// @grant GM_xmlhttpRequest
// ==/UserScript==
const styleEl = GM_addElement('style', { id: 'us-style', textContent: 'body{}' });
const divEl = window.GM_addElement('div', { id: 'us-box', 'data-k': 'v', textContent: 'hello' });
const spanPromise = GM.addElement(divEl, 'span', { class: 'inner', textContent: 'child' });
const fd = new FormData();
fd.append('note', 'abc');
fd.append('file', new Blob(['hello-blob'], { type: 'text/plain' }), 'demo.txt');
const fdReq = window.GM_xmlhttpRequest({
  method: 'POST',
  url: 'https://upload.example.com/submit',
  headers: { 'Content-Type': 'multipart/form-data', 'X-Test': '1' },
  data: fd,
  responseType: 'json',
});
const binReq = window.GM_xmlhttpRequest({
  method: 'POST',
  url: 'https://upload.example.com/bin',
  data: new Uint8Array([1, 2, 3, 4]),
});
globalThis.__fdElCheck = { styleEl, divEl, spanPromise, fdReq, binReq };
`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, fetchFn, lookupFn: publicLookup })
    await host.init(session)
    const imported = await host.importFile(scriptFile)
    const scriptId = imported.item!.id
    await host.setMasterEnabled(true, { riskAcknowledged: true })

    const { port, token } = host.getRelayInfo()
    const runnerCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${scriptId}.runner.js`),
      'utf8',
    )
    const bridgeCode = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'bridge.js'),
      'utf8',
    )
    const reqEvent = JSON.parse(/const REQ_EVENT = ("[^"]+");/.exec(bridgeCode)![1]) as string
    const resEvent = JSON.parse(/const RES_EVENT = ("[^"]+");/.exec(bridgeCode)![1]) as string

    interface FakeNode {
      tag: string
      attrs: Record<string, string>
      textContent: string
      children: FakeNode[]
      setAttribute: (k: string, v: string) => void
      appendChild: (child: FakeNode) => FakeNode
    }
    const makeNode = (tag: string): FakeNode => {
      const node: FakeNode = {
        tag,
        attrs: {},
        textContent: '',
        children: [],
        setAttribute(k: string, v: string) {
          this.attrs[k] = v
        },
        appendChild(child: FakeNode) {
          this.children.push(child)
          return child
        },
      }
      return node
    }
    const head = makeNode('head')
    const body = makeNode('body')

    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const forwardedDetails: Array<Record<string, unknown>> = []
    class FakeCustomEvent {
      type: string
      detail: string
      constructor(type: string, init?: { detail?: string }) {
        this.type = type
        this.detail = init?.detail ?? ''
      }
    }
    const dispatchFakeEvent = (ev: FakeCustomEvent) => {
      if (ev.type === reqEvent) {
        const parsed = JSON.parse(ev.detail) as {
          rpcId?: string
          message?: { type: string; details?: Record<string, unknown> }
        }
        if (parsed.rpcId && parsed.message?.type === 'gm.xhr' && parsed.message.details) {
          forwardedDetails.push(parsed.message.details)
          void fetch(`http://127.0.0.1:${port}/fetch`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-userscript-token': token,
            },
            body: JSON.stringify(parsed.message.details),
          })
            .then((r) => r.json())
            .then((payload) => {
              dispatchFakeEvent(
                new FakeCustomEvent(resEvent, {
                  detail: JSON.stringify({ rpcId: parsed.rpcId, response: payload }),
                }),
              )
            })
        }
      }
      for (const fn of listeners.get(ev.type) ?? []) {
        fn(ev)
      }
      return true
    }

    const fakeWindow: Record<string, unknown> = {
      location: { href: 'https://game.granbluefantasy.jp/#mypage' },
      fetch: async () => new Response('ok'),
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      removeEventListener: () => {},
      dispatchEvent: dispatchFakeEvent,
    }
    fakeWindow.window = fakeWindow
    fakeWindow.self = fakeWindow

    const sandbox: Record<string, unknown> = {
      window: fakeWindow,
      document: {
        readyState: 'complete',
        head,
        body,
        createElement: (tag: string) => makeNode(tag),
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      CustomEvent: FakeCustomEvent,
      FormData,
      Blob,
      URL,
      URLSearchParams,
      Headers,
      Response,
      TextEncoder,
      atob: globalThis.atob,
      btoa: globalThis.btoa,
      console,
    }
    sandbox.globalThis = sandbox

    vm.runInNewContext(runnerCode, sandbox)
    const state = sandbox.__fdElCheck as {
      styleEl: FakeNode
      divEl: FakeNode
      spanPromise: Promise<FakeNode>
      fdReq: Promise<{ status: number; response: { uploaded: boolean } }>
      binReq: Promise<{ status: number }>
    }

    // Verify GM_addElement and GM.addElement DOM placement and attributes
    expect(head.children).toContain(state.styleEl)
    expect(state.styleEl.attrs).toEqual({ id: 'us-style' })
    expect(state.styleEl.textContent).toBe('body{}')
    expect(body.children).toContain(state.divEl)
    expect(state.divEl.attrs).toEqual({ id: 'us-box', 'data-k': 'v' })
    const spanEl = await state.spanPromise
    expect(state.divEl.children).toContain(spanEl)
    expect(spanEl.attrs).toEqual({ class: 'inner' })
    expect(spanEl.textContent).toBe('child')

    // Verify FormData and binary uploads flowed end-to-end through relay server
    const fdResp = await state.fdReq
    expect(fdResp.status).toBe(200)
    expect(fdResp.response).toEqual({ uploaded: true })
    const binResp = await state.binReq
    expect(binResp.status).toBe(200)

    const fdCallArgs = fetchFn.mock.calls.find(([u]) => u === 'https://upload.example.com/submit')
    expect(fdCallArgs).toBeDefined()
    const reconstructedFd = fdCallArgs![1]?.body as FormData
    expect(reconstructedFd).toBeInstanceOf(FormData)
    expect(reconstructedFd.get('note')).toBe('abc')
    const uploadedBlob = reconstructedFd.get('file') as File
    expect(await uploadedBlob.text()).toBe('hello-blob')
    expect(uploadedBlob.name).toBe('demo.txt')
    // Caller's bare Content-Type must be stripped so fetch generates multipart boundary
    const fdHeaders = fdCallArgs![1]?.headers as Record<string, string>
    expect(fdHeaders['X-Test']).toBe('1')
    expect(Object.keys(fdHeaders).some((k) => k.toLowerCase() === 'content-type')).toBe(false)

    const binCallArgs = fetchFn.mock.calls.find(([u]) => u === 'https://upload.example.com/bin')
    expect(Buffer.isBuffer(binCallArgs![1]?.body)).toBe(true)
    expect(Array.from(binCallArgs![1]?.body as Buffer)).toEqual([1, 2, 3, 4])
    expect(receivedBody).toBeTruthy()
    expect(receivedHeaders === undefined || typeof receivedHeaders === 'object').toBe(true)

    await host.setMasterEnabled(false)
    host.dispose()
  })

  it('requires riskAcknowledged to enable, migrates legacy v1.2.0 enabled configs, and fails closed on v2 configs lacking riskAcknowledgedAt', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-ack-'))
    tempDirs.push(tmp)

    const userDataDir = path.join(tmp, 'profile-data')
    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)

    const refused = await host.setMasterEnabled(true)
    expect(refused.ok).toBe(false)
    expect(refused.status.masterEnabled).toBe(false)
    expect(refused.error).toContain('风险确认')

    const accepted = await host.setMasterEnabled(true, { riskAcknowledged: true })
    expect(accepted.ok).toBe(true)
    expect(accepted.status.masterEnabled).toBe(true)

    const persisted = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'userscripts-host.json'), 'utf8'),
    ) as { schemaVersion?: number; masterEnabled: boolean; riskAcknowledgedAt?: number }
    expect(persisted.schemaVersion).toBe(2)
    expect(persisted.masterEnabled).toBe(true)
    expect(typeof persisted.riskAcknowledgedAt).toBe('number')
    host.dispose()

    // Legacy v1.2.0 config (no schemaVersion and no riskAcknowledgedAt) keeps masterEnabled=true and migrates to v2
    const legacyDir = path.join(tmp, 'legacy-data')
    fs.mkdirSync(legacyDir, { recursive: true })
    fs.writeFileSync(
      path.join(legacyDir, 'userscripts-host.json'),
      JSON.stringify({ masterEnabled: true, scripts: [] }),
      'utf8',
    )
    const legacyHost = new UserscriptHost({ userDataDir: legacyDir })
    const legacyStatus = await legacyHost.init(session)
    expect(legacyStatus.masterEnabled).toBe(true)
    const migrated = JSON.parse(
      fs.readFileSync(path.join(legacyDir, 'userscripts-host.json'), 'utf8'),
    ) as { schemaVersion?: number; masterEnabled: boolean; riskAcknowledgedAt?: number }
    expect(migrated.schemaVersion).toBe(2)
    expect(migrated.masterEnabled).toBe(true)
    expect(typeof migrated.riskAcknowledgedAt).toBe('number')
    legacyHost.dispose()

    // Modern v2 config missing riskAcknowledgedAt must fail closed
    const v2TamperedDir = path.join(tmp, 'v2-tampered-data')
    fs.mkdirSync(v2TamperedDir, { recursive: true })
    fs.writeFileSync(
      path.join(v2TamperedDir, 'userscripts-host.json'),
      JSON.stringify({ schemaVersion: 2, masterEnabled: true, scripts: [] }),
      'utf8',
    )
    const v2Host = new UserscriptHost({ userDataDir: v2TamperedDir })
    const v2Status = await v2Host.init(session)
    expect(v2Status.masterEnabled).toBe(false)
    const corrected = JSON.parse(
      fs.readFileSync(path.join(v2TamperedDir, 'userscripts-host.json'), 'utf8'),
    ) as { schemaVersion?: number; masterEnabled: boolean }
    expect(corrected.masterEnabled).toBe(false)
    v2Host.dispose()

    // Invalid riskAcknowledgedAt value must also fail closed
    const badAckDir = path.join(tmp, 'bad-ack-data')
    fs.mkdirSync(badAckDir, { recursive: true })
    fs.writeFileSync(
      path.join(badAckDir, 'userscripts-host.json'),
      JSON.stringify({ masterEnabled: true, riskAcknowledgedAt: 0, scripts: [] }),
      'utf8',
    )
    const badAckHost = new UserscriptHost({ userDataDir: badAckDir })
    const badAckStatus = await badAckHost.init(session)
    expect(badAckStatus.masterEnabled).toBe(false)
    badAckHost.dispose()
  })

  it('supports fine-grained path/hash @match/@include/@exclude during import and filters at runtime in runner', async () => {
    const hashMeta = parseUserscriptMetadata(`// ==UserScript==
// @name         Raid Hash Only
// @match        https://game.granbluefantasy.jp/#raid*
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(hashMeta).effectiveMatches).toEqual([
      'https://game.granbluefantasy.jp/*',
    ])

    const regexMeta = parseUserscriptMetadata(`// ==UserScript==
// @name         Regex Quest Only
// @include      /^https:\\/\\/game\\.granbluefantasy\\.jp\\/#quest\\//
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(regexMeta).effectiveMatches).toEqual([
      'https://game.granbluefantasy.jp/*',
    ])

    const partialExcludeMeta = parseUserscriptMetadata(`// ==UserScript==
// @name         Exclude Mypage
// @match        https://game.granbluefantasy.jp/*
// @exclude      https://game.granbluefantasy.jp/#mypage
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(partialExcludeMeta).effectiveMatches).toEqual([
      'https://game.granbluefantasy.jp/*',
    ])

    const fullExcludeMeta = parseUserscriptMetadata(`// ==UserScript==
// @name         Exclude Whole Origin
// @match        https://game.granbluefantasy.jp/*
// @exclude      https://game.granbluefantasy.jp/*
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(fullExcludeMeta).effectiveMatches).toEqual([])

    const rejectedHttp = parseUserscriptMetadata(`// ==UserScript==
// @name         Insecure Http
// @match        http://game.granbluefantasy.jp/*
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(rejectedHttp).effectiveMatches).toEqual([])

    const rejectedQueryBypass = parseUserscriptMetadata(`// ==UserScript==
// @name         Query Param Spoof
// @match        https://example.com/?u=game.granbluefantasy.jp
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(rejectedQueryBypass).effectiveMatches).toEqual([])

    const rejectedMobage = parseUserscriptMetadata(`// ==UserScript==
// @name         Auth Page
// @match        https://connect.mobage.jp/*
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(rejectedMobage).effectiveMatches).toEqual([])

    const rejectedRegexUnescapedQ = parseUserscriptMetadata(`// ==UserScript==
// @name         Regex Quantifier Evil Host
// @include      /^https:\\/\\/game\\.?evil\\.com\\/#raid/
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(rejectedRegexUnescapedQ).effectiveMatches).toEqual([])

    const acceptedRegexGroup = parseUserscriptMetadata(`// ==UserScript==
// @name         Regex Non-Capturing Group
// @include      /^https:\\/\\/(?:game|gbf)\\.granbluefantasy\\.jp\\/#raid/
// ==/UserScript==`)
    expect(resolveUserscriptGbfScope(acceptedRegexGroup).effectiveMatches).toEqual([
      'https://game.granbluefantasy.jp/*',
    ])

    // Verify runtime hashchange filtering inside staged runner.js
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-fine-'))
    tempDirs.push(tmp)
    const userDataDir = path.join(tmp, 'profile-data')

    const raidFile = path.join(tmp, 'raid-only.user.js')
    fs.writeFileSync(
      raidFile,
      `// ==UserScript==
// @name         Raid Only
// @match        https://game.granbluefantasy.jp/#raid*
// @grant        none
// ==/UserScript==
window.__raidRuns = (window.__raidRuns || 0) + 1;`,
      'utf8',
    )

    const excludeFile = path.join(tmp, 'exclude-mypage.user.js')
    fs.writeFileSync(
      excludeFile,
      `// ==UserScript==
// @name         No Mypage
// @match        https://game.granbluefantasy.jp/*
// @exclude      https://game.granbluefantasy.jp/#mypage
// @grant        none
// ==/UserScript==
window.__questRuns = (window.__questRuns || 0) + 1;`,
      'utf8',
    )

    const wildcardHostFile = path.join(tmp, 'wildcard-host.user.js')
    fs.writeFileSync(
      wildcardHostFile,
      `// ==UserScript==
// @name         Wildcard Host
// @include      https://game.granbluefantasy.*/*
// @grant        none
// ==/UserScript==
window.__wildcardRuns = (window.__wildcardRuns || 0) + 1;`,
      'utf8',
    )

    const noSlashHashFile = path.join(tmp, 'noslash-hash.user.js')
    fs.writeFileSync(
      noSlashHashFile,
      `// ==UserScript==
// @name         No Slash Hash
// @include      https://game.granbluefantasy.jp#raid*
// @grant        none
// ==/UserScript==
window.__noSlashRuns = (window.__noSlashRuns || 0) + 1;`,
      'utf8',
    )

    const { session } = createMockSession()
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)
    const raidImported = await host.importFile(raidFile)
    const excludeImported = await host.importFile(excludeFile)
    const wildcardImported = await host.importFile(wildcardHostFile)
    const noSlashImported = await host.importFile(noSlashHashFile)
    expect(raidImported.ok).toBe(true)
    expect(excludeImported.ok).toBe(true)
    expect(wildcardImported.ok).toBe(true)
    expect(noSlashImported.ok).toBe(true)
    await host.setMasterEnabled(true, { riskAcknowledged: true })

    const runInMockBrowser = (runnerCode: string) => {
      const listeners = new Map<string, Array<() => void>>()
      const fakeWindow: Record<string, unknown> = {
        location: { href: 'https://game.granbluefantasy.jp/#mypage' },
        localStorage: { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} },
        fetch: async () => new Response('ok'),
        addEventListener: (name: string, fn: () => void) => {
          const arr = listeners.get(name) ?? []
          arr.push(fn)
          listeners.set(name, arr)
        },
        removeEventListener: (name: string, fn: () => void) => {
          const arr = listeners.get(name) ?? []
          listeners.set(
            name,
            arr.filter((item) => item !== fn),
          )
        },
        dispatchEvent: () => true,
      }
      fakeWindow.window = fakeWindow
      fakeWindow.self = fakeWindow
      const sandbox: Record<string, unknown> = {
        window: fakeWindow,
        document: { readyState: 'complete', addEventListener: () => {}, removeEventListener: () => {} },
        URL,
        CustomEvent: class { constructor(public type: string) {} },
        console,
      }
      sandbox.globalThis = sandbox
      vm.runInNewContext(runnerCode, sandbox)
      return {
        fakeWindow,
        triggerHash: (nextHref: string) => {
          ;(fakeWindow.location as { href: string }).href = nextHref
          for (const fn of [...(listeners.get('hashchange') ?? [])]) {
            fn()
          }
        },
      }
    }

    const raidRunner = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${raidImported.item!.id}.runner.js`),
      'utf8',
    )
    const raidSim = runInMockBrowser(raidRunner)
    expect(raidSim.fakeWindow.__raidRuns).toBeUndefined()
    raidSim.triggerHash('https://game.granbluefantasy.jp/#raid/12345')
    expect(raidSim.fakeWindow.__raidRuns).toBe(1)
    // Subsequent hash changes should not re-run the same script twice
    raidSim.triggerHash('https://game.granbluefantasy.jp/#raid/67890')
    expect(raidSim.fakeWindow.__raidRuns).toBe(1)

    const excludeRunner = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${excludeImported.item!.id}.runner.js`),
      'utf8',
    )
    const excludeSim = runInMockBrowser(excludeRunner)
    expect(excludeSim.fakeWindow.__questRuns).toBeUndefined()
    excludeSim.triggerHash('https://game.granbluefantasy.jp/#quest/index')
    expect(excludeSim.fakeWindow.__questRuns).toBe(1)

    const wildcardRunner = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${wildcardImported.item!.id}.runner.js`),
      'utf8',
    )
    const wildcardSim = runInMockBrowser(wildcardRunner)
    expect(wildcardSim.fakeWindow.__wildcardRuns).toBe(1)

    const noSlashRunner = fs.readFileSync(
      path.join(userDataDir, 'userscripts-staged', 'scripts', `${noSlashImported.item!.id}.runner.js`),
      'utf8',
    )
    const noSlashSim = runInMockBrowser(noSlashRunner)
    expect(noSlashSim.fakeWindow.__noSlashRuns).toBeUndefined()
    noSlashSim.triggerHash('https://game.granbluefantasy.jp/#raid/123')
    expect(noSlashSim.fakeWindow.__noSlashRuns).toBe(1)

    await host.setMasterEnabled(false)
    host.dispose()
  })

  it('clears script storage by advancing storageGeneration, preserves sibling storage, and supports reloadAllScripts', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'us-host-clear-'))
    tempDirs.push(tmp)
    const userDataDir = path.join(tmp, 'profile-data')

    const scriptA = path.join(tmp, 'script-a.user.js')
    const scriptB = path.join(tmp, 'script-b.user.js')
    fs.writeFileSync(
      scriptA,
      `// ==UserScript==
// @name         Script A
// @version      1.0.0
// @match        https://game.granbluefantasy.jp/*
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==`,
      'utf8',
    )
    fs.writeFileSync(
      scriptB,
      `// ==UserScript==
// @name         Script B
// @version      1.0.0
// @match        https://game.granbluefantasy.jp/*
// @grant        GM_getValue
// ==/UserScript==`,
      'utf8',
    )

    const { session, loadExtension } = createMockSession()
    const host = new UserscriptHost({ userDataDir, lookupFn: publicLookup })
    await host.init(session)

    const impA = await host.importFile(scriptA)
    const impB = await host.importFile(scriptB)
    const idA = impA.item!.id
    const idB = impB.item!.id

    // Disable Script B so we verify its storage key stays in VALID_STORAGE_KEYS
    await host.setScriptEnabled(idB, false)
    await host.setMasterEnabled(true, { riskAcknowledged: true })

    // Clear storage for Script A
    const cleared = await host.clearScriptStorage(idA)
    expect(cleared.ok).toBe(true)
    const itemA = cleared.status.scripts.find((s) => s.id === idA)!
    expect(itemA.storageGeneration).toBe(1)

    // Verify staged runner.js uses generation-scoped localStorage key and sweeps stale local keys
    const stagedDir = path.join(userDataDir, 'userscripts-staged')
    const runnerCode = fs.readFileSync(path.join(stagedDir, 'scripts', `${idA}.runner.js`), 'utf8')
    const localMap = new Map<string, string>([
      [`__gbf_us_gm_${idA}`, JSON.stringify({ old: 'val' })],
      ['unrelated_key', 'keep'],
    ])
    const fakeLocalStorage = {
      get length() { return localMap.size },
      key: (idx: number) => Array.from(localMap.keys())[idx] ?? null,
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => { localMap.set(k, v) },
      removeItem: (k: string) => { localMap.delete(k) },
    }
    const fakeWindow: Record<string, unknown> = {
      location: { href: 'https://game.granbluefantasy.jp/#mypage' },
      localStorage: fakeLocalStorage,
      fetch: async () => new Response('ok'),
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }
    fakeWindow.window = fakeWindow
    fakeWindow.self = fakeWindow
    const runnerSandbox: Record<string, unknown> = {
      window: fakeWindow,
      document: { readyState: 'complete', addEventListener: () => {}, removeEventListener: () => {} },
      CustomEvent: class { constructor(public type: string) {} },
      URL,
      console,
    }
    runnerSandbox.globalThis = runnerSandbox
    vm.runInNewContext(runnerCode, runnerSandbox)
    expect(localMap.has(`__gbf_us_gm_${idA}`)).toBe(false)
    expect(localMap.get('unrelated_key')).toBe('keep')

    // Verify background.js removes stale chrome.storage.local key for Script A while preserving Script B
    const bgCode = fs.readFileSync(path.join(stagedDir, 'background.js'), 'utf8')
    const chromeStorage: Record<string, unknown> = {
      [`us_gm:${idA}`]: { old: 1 },
      [`us_gm:${idB}`]: { keep: 2 },
    }
    let messageHandler: ((msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean) | null = null
    vm.runInNewContext(bgCode, {
      chrome: {
        runtime: {
          lastError: null,
          onConnect: { addListener: () => {} },
          onMessage: { addListener: (fn: typeof messageHandler) => { messageHandler = fn } },
        },
        storage: {
          local: {
            get: (keys: string[] | null, cb: (res: Record<string, unknown>) => void) => {
              if (keys === null) {
                cb({ ...chromeStorage })
                return
              }
              const out: Record<string, unknown> = {}
              for (const k of keys) {
                if (k in chromeStorage) out[k] = chromeStorage[k]
              }
              cb(out)
            },
            set: (items: Record<string, unknown>, cb?: () => void) => {
              Object.assign(chromeStorage, items)
              cb?.()
            },
            remove: (keys: string[], cb?: () => void) => {
              for (const k of keys) delete chromeStorage[k]
              cb?.()
            },
          },
        },
      },
      URL,
      console,
    })
    expect(chromeStorage[`us_gm:${idA}`]).toBeUndefined()
    expect(chromeStorage[`us_gm:${idB}`]).toEqual({ keep: 2 })

    // Writing via background.js writes to the new generation key
    await new Promise<void>((resolve) => {
      messageHandler!(
        { type: 'gm.storage.set', scriptId: idA, name: 'fresh', value: 42 },
        null,
        () => resolve(),
      )
    })
    expect(chromeStorage[`us_gm:${idA}:g1`]).toEqual({ fresh: 42 })

    // Update both files on disk and verify reloadAllScripts syncs extension only once
    fs.writeFileSync(
      scriptA,
      `// ==UserScript==
// @name         Script A
// @version      1.0.1
// @match        https://game.granbluefantasy.jp/*
// @grant        GM_getValue
// ==/UserScript==`,
      'utf8',
    )
    fs.writeFileSync(
      scriptB,
      `// ==UserScript==
// @name         Script B
// @version      1.0.1
// @match        https://game.granbluefantasy.jp/*
// @grant        GM_getValue
// ==/UserScript==`,
      'utf8',
    )
    loadExtension.mockClear()
    const reloadedAll = await host.reloadAllScripts()
    expect(reloadedAll.ok).toBe(true)
    expect(loadExtension).toHaveBeenCalledTimes(1)
    const updatedA = reloadedAll.status.scripts.find((s) => s.id === idA)!
    expect(updatedA.meta.version).toBe('1.0.1')
    // storageGeneration must survive script reload
    expect(updatedA.storageGeneration).toBe(1)

    await host.setMasterEnabled(false)
    host.dispose()
  })
})
