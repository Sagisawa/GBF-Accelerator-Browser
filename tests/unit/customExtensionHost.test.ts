import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import type { CustomExtensionItem } from '../../src/shared/customExtensions'
import { CustomExtensionHost } from '../../src/main/customExtensionHost'
import { ExtensionHostBridge } from '../../src/main/extensionHostBridge'
import { ExtensionRegistry } from '../../src/main/extensionRegistry'
import { cleanStagedDirectorySafely } from '../../src/main/extensionStaging'

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function createFakeSession() {
  const loaded = new Map<string, Electron.Extension>()
  let seq = 0

  const session = {
    extensions: {
      getAllExtensions: vi.fn(() => Array.from(loaded.values())),
      loadExtension: vi.fn(async (dirPath: string) => {
        const manifest = JSON.parse(
          fs.readFileSync(path.join(dirPath, 'manifest.json'), 'utf8'),
        ) as { name?: string; version?: string }
        seq += 1
        const ext = {
          id: `ext-runtime-${seq}`,
          name: manifest.name || 'Ext',
          version: manifest.version || '1.0.0',
          path: dirPath,
          url: `chrome-extension://ext-runtime-${seq}/`,
          manifest,
        } as unknown as Electron.Extension
        loaded.set(ext.id, ext)
        return ext
      }),
      removeExtension: vi.fn((extId: string) => {
        loaded.delete(extId)
      }),
    },
  } as unknown as Session

  return { session, loaded }
}

function writeUnpackedExt(
  dir: string,
  manifest: Record<string, unknown>,
  extraFiles: Record<string, string> = {},
): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const abs = path.join(dir, relPath)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, 'utf8')
  }
}

async function postBridgeRpc(
  bridge: ExtensionHostBridge,
  method: string,
  args: unknown[],
  extensionId?: string,
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  const res = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Tokens are per-extension now: authenticate as the extension being addressed.
      'X-Bridge-Token': (extensionId && bridge.getExtensionToken(extensionId)) || bridge.getToken(),
    },
    body: JSON.stringify({ extensionId, method, args }),
  })
  return (await res.json()) as { ok: boolean; result?: unknown; error?: string }
}

describe('CustomExtensionHost', () => {
  const cleanupDirs: string[] = []
  const cleanupHosts: CustomExtensionHost[] = []
  const cleanupBridges: ExtensionHostBridge[] = []

  afterEach(async () => {
    for (const h of cleanupHosts.splice(0)) {
      h.dispose()
    }
    for (const b of cleanupBridges.splice(0)) {
      await b.stop()
    }
    for (const d of cleanupDirs.splice(0)) {
      cleanStagedDirectorySafely(d)
    }
    vi.restoreAllMocks()
  })

  async function createStartedBridge(session: Session): Promise<ExtensionHostBridge> {
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => session,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    cleanupBridges.push(bridge)
    return bridge
  }

  it('defaults masterEnabled to false and keeps extensions unloaded until enabled', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-userdata-')
    const sourceDir = makeTempDir('gbf-custom-ext-src-')
    cleanupDirs.push(userDataDir, sourceDir)

    writeUnpackedExt(
      sourceDir,
      {
        manifest_version: 3,
        name: 'Sample Helper',
        version: '1.0.0',
        permissions: ['storage'],
        background: { service_worker: 'bg.js' },
      },
      { 'bg.js': 'console.log("bg");' },
    )

    const { session, loaded } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const registry = new ExtensionRegistry({ bridge })
    const host = new CustomExtensionHost({ userDataDir, bridge, registry })
    cleanupHosts.push(host)

    const initial = await host.init(session, 1)
    expect(initial.masterEnabled).toBe(false)
    expect(initial.extensions).toEqual([])
    expect(loaded.size).toBe(0)

    const imported = await host.importDirectory(sourceDir, 1)
    expect(imported.ok).toBe(true)
    expect(imported.item?.manifest.name).toBe('Sample Helper')
    expect(imported.item?.loaded).toBe(false)
    expect(loaded.size).toBe(0)

    const enabledRes = await host.setMasterEnabled(true, 1, { riskAcknowledged: true })
    expect(enabledRes.ok).toBe(true)
    expect(enabledRes.status.masterEnabled).toBe(true)
    expect(enabledRes.status.extensions).toHaveLength(1)
    expect(enabledRes.status.extensions[0].loaded).toBe(true)
    expect(loaded.size).toBe(1)

    const disabledRes = await host.setMasterEnabled(false, 1)
    expect(disabledRes.ok).toBe(true)
    expect(disabledRes.status.extensions[0].loaded).toBe(false)
    expect(loaded.size).toBe(0)
  })

  it('refuses to enable without a risk acknowledgement and records the acknowledgement when given', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-ack-')
    cleanupDirs.push(userDataDir)

    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)
    await host.init(session, 1)

    const refused = await host.setMasterEnabled(true, 1)
    expect(refused.ok).toBe(false)
    expect(refused.status.masterEnabled).toBe(false)
    expect(refused.error).toContain('风险确认')

    const accepted = await host.setMasterEnabled(true, 1, { riskAcknowledged: true })
    expect(accepted.ok).toBe(true)
    expect(accepted.status.masterEnabled).toBe(true)

    const persisted = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'custom-extensions-host.json'), 'utf8'),
    ) as { masterEnabled: boolean; riskAcknowledgedAt?: number }
    expect(persisted.masterEnabled).toBe(true)
    expect(typeof persisted.riskAcknowledgedAt).toBe('number')
  })

  it('fails closed when a persisted config is enabled without an acknowledgement', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-ack-legacy-')
    cleanupDirs.push(userDataDir)
    fs.writeFileSync(
      path.join(userDataDir, 'custom-extensions-host.json'),
      JSON.stringify({ masterEnabled: true, extensions: [] }),
      'utf8',
    )

    const { session, loaded } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)

    const status = await host.init(session, 1)
    expect(status.masterEnabled).toBe(false)
    expect(loaded.size).toBe(0)

    // The corrected state is written back so the file stops claiming it is enabled.
    const persisted = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'custom-extensions-host.json'), 'utf8'),
    ) as { masterEnabled: boolean }
    expect(persisted.masterEnabled).toBe(false)
  })

  it('records the installed version so runtime.onInstalled fires only on install or update', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-version-')
    const sourceDir = makeTempDir('gbf-custom-ext-version-src-')
    cleanupDirs.push(userDataDir, sourceDir)

    const manifest = {
      manifest_version: 3,
      name: 'Versioned Ext',
      version: '1.0.0',
      permissions: ['storage'],
    }
    writeUnpackedExt(sourceDir, manifest)

    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)
    await host.init(session, 1)

    const imported = await host.importDirectory(sourceDir, 1)
    expect(imported.ok).toBe(true)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })

    const readVersion = (): string | undefined => {
      const cfg = JSON.parse(
        fs.readFileSync(path.join(userDataDir, 'custom-extensions-host.json'), 'utf8'),
      ) as { extensions: Array<{ lastInstalledVersion?: string }> }
      return cfg.extensions[0]?.lastInstalledVersion
    }
    expect(readVersion()).toBe('1.0.0')

    // A version bump must be recorded so the next load reports `update`, not `install`.
    writeUnpackedExt(sourceDir, { ...manifest, version: '1.1.0' })
    const reloaded = await host.reloadExtension(imported.item!.id, 1)
    expect(reloaded.ok).toBe(true)
    expect(readVersion()).toBe('1.1.0')
  })

  it('reports unavailable views instead of returning ok:true', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-view-')
    const sourceDir = makeTempDir('gbf-custom-ext-view-src-')
    cleanupDirs.push(userDataDir, sourceDir)

    writeUnpackedExt(
      sourceDir,
      {
        manifest_version: 3,
        name: 'No Views',
        version: '1.0.0',
        background: { service_worker: 'bg.js' },
      },
      { 'bg.js': 'console.log("bg");' },
    )

    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)
    await host.init(session, 1)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })
    const imported = await host.importDirectory(sourceDir, 1)
    expect(imported.ok).toBe(true)
    const id = imported.item!.id

    const sidePanel = host.openView(id, 'sidePanel')
    expect(sidePanel.ok).toBe(false)
    expect(sidePanel.error).toBeTruthy()

    const options = host.openView(id, 'options')
    expect(options.ok).toBe(false)
    expect(options.error).toBeTruthy()
  })

  it('returns ok:false when the extension cannot actually be loaded', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-fail-')
    const sourceDir = makeTempDir('gbf-custom-ext-fail-src-')
    cleanupDirs.push(userDataDir, sourceDir)

    writeUnpackedExt(
      sourceDir,
      {
        manifest_version: 3,
        name: 'Broken Ext',
        version: '1.0.0',
        background: { service_worker: 'bg.js' },
      },
      { 'bg.js': 'console.log("broken");' },
    )

    const session = {
      extensions: {
        getAllExtensions: vi.fn(() => []),
        loadExtension: vi.fn(async () => {
          throw new Error('load failed: bad manifest')
        }),
        removeExtension: vi.fn(),
      },
    } as unknown as Session

    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)
    await host.init(session, 1)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })

    const imported = await host.importDirectory(sourceDir, 1)
    expect(imported.ok).toBe(false)
    expect(imported.error).toContain('load failed')
    expect(imported.item?.loaded).toBe(false)
    expect(imported.item?.error).toContain('load failed')

    const reloaded = await host.reloadExtension(imported.item!.id, 1)
    expect(reloaded.ok).toBe(false)
    expect(reloaded.error).toContain('load failed')

    const reloadedAll = await host.reloadAll(1)
    expect(reloadedAll.ok).toBe(false)
    expect(reloadedAll.error).toContain('load failed')

    // Disabling the broken entry is still a valid (successful) operation.
    const disabled = await host.setExtensionEnabled(imported.item!.id, false, 1)
    expect(disabled.ok).toBe(true)
    expect(disabled.item?.error).toBeNull()
  })

  it('routes early badge events for registry-owned ids and re-applies them on upsert', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-badge-')
    const sourceDir = makeTempDir('gbf-custom-ext-badge-src-')
    cleanupDirs.push(userDataDir, sourceDir)

    writeUnpackedExt(
      sourceDir,
      {
        manifest_version: 3,
        name: 'Badge Ext',
        version: '1.0.0',
        background: { service_worker: 'bg.js' },
      },
      { 'bg.js': 'console.log("badge");' },
    )

    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const registry = new ExtensionRegistry({ bridge })
    const host = new CustomExtensionHost({ userDataDir, bridge, registry })
    cleanupHosts.push(host)
    await host.init(session, 1)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })

    const loaded = await registry.loadExtension({
      slotId: 'custom:aaaaaaaaaaaaaaaa',
      sourceDir,
      stagedDir: path.join(userDataDir, 'manual-staged'),
      initialGameTabId: 1,
      allowMv2: true,
      primary: false,
      interceptScriptingApi: false,
    })
    const extensionId = loaded.record!.extensionId

    // Registry record exists before the status item: the id must already be considered ours.
    expect(host.ownsExtensionId(extensionId)).toBe(true)
    expect(host.ownsExtensionId('ext-not-ours')).toBe(false)

    // Service worker sets a badge in that window.
    expect((await postBridgeRpc(bridge, 'action.setBadgeText', [{ text: '7' }], extensionId)).ok).toBe(
      true,
    )

    const pendingItem: CustomExtensionItem = {
      id: 'aaaaaaaaaaaaaaaa',
      sourceDir,
      enabled: true,
      loaded: true,
      extensionId,
      badgeText: '',
      iconDataUrl: null,
      manifest: {
        manifestVersion: 3,
        name: 'Badge Ext',
        version: '1.0.0',
        description: '',
        permissions: [],
        hostPermissions: [],
        unsupportedPermissions: [],
        capabilityGaps: [],
        hasServiceWorker: true,
        hasContentScripts: false,
        actionPopupPath: null,
        sidePanelPath: null,
        optionsPath: null,
        devtoolsPage: null,
      },
      warnings: [],
      error: null,
      addedAt: 1,
      updatedAt: 1,
    }
    ;(host as unknown as { upsertStatusItem(item: CustomExtensionItem): void }).upsertStatusItem(
      pendingItem,
    )
    expect(host.getStatus().extensions[0].badgeText).toBe('7')

    // A late chrome.sidePanel.setOptions call refreshes the status item on demand.
    const statusSpy = vi.fn()
    host.setOnStatusChange(statusSpy)
    expect(
      (await postBridgeRpc(bridge, 'sidePanel.setOptions', [{ path: 'dynamic-panel.html' }], extensionId))
        .ok,
    ).toBe(true)
    host.refreshRuntimeState(extensionId)
    expect(host.getStatus().extensions[0].resolvedSidePanelPath).toBe('dynamic-panel.html')
    expect(statusSpy).toHaveBeenCalledTimes(1)

    // Nothing changed on a second refresh, so no redundant status broadcast.
    host.refreshRuntimeState(extensionId)
    expect(statusSpy).toHaveBeenCalledTimes(1)
  })

  it('rejects duplicate imports and conflicts with the configured Tarou directory', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-userdata-')
    const tarouDir = makeTempDir('gbf-custom-ext-tarou-')
    const extDir = makeTempDir('gbf-custom-ext-src-')
    cleanupDirs.push(userDataDir, tarouDir, extDir)

    writeUnpackedExt(
      tarouDir,
      {
        manifest_version: 3,
        name: 'Tarou',
        version: '1.0.0',
        background: { service_worker: 'bg.js' },
      },
      { 'bg.js': 'console.log("tarou");' },
    )
    writeUnpackedExt(
      extDir,
      {
        manifest_version: 3,
        name: 'Custom One',
        version: '1.0.0',
        background: { service_worker: 'bg.js' },
      },
      { 'bg.js': 'console.log("custom");' },
    )

    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({
      userDataDir,
      bridge,
      getTarouSourceDir: () => tarouDir,
    })
    cleanupHosts.push(host)
    await host.init(session, 1)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })

    const conflict = await host.importDirectory(tarouDir, 1)
    expect(conflict.ok).toBe(false)
    expect(conflict.error).toContain('太郎')

    const first = await host.importDirectory(extDir, 1)
    expect(first.ok).toBe(true)

    const dup = await host.importDirectory(extDir, 1)
    expect(dup.ok).toBe(false)
  })

  it('resolves _locales __MSG__ names, flags MV2 and stripped permissions, and preserves sourceDir junctions on remove', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-userdata-')
    const extDir = makeTempDir('gbf-custom-ext-mv2-')
    cleanupDirs.push(userDataDir, extDir)

    writeUnpackedExt(
      extDir,
      {
        manifest_version: 2,
        name: '__MSG_extName__',
        description: '__MSG_extDesc__',
        default_locale: 'en',
        version: '2.1.0',
        permissions: ['storage', 'cookies', 'downloads', 'https://game.granbluefantasy.jp/*'],
        background: { scripts: ['bg.js'] },
        browser_action: { default_popup: 'popup.html' },
        options_page: 'options.html',
        content_security_policy: "default-src 'self'; script-src 'self'; object-src 'self'",
      },
      {
        '_locales/en/messages.json': JSON.stringify({
          extName: { message: 'Localized MV2 Ext' },
          extDesc: { message: 'Localized desc' },
        }),
        'bg.js': 'console.log("mv2 bg");',
        'popup.html': '<!doctype html><html><body>popup</body></html>',
        'options.html': '<!doctype html><html><body>options</body></html>',
      },
    )

    const { session, loaded } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)
    await host.init(session, 1)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })

    const imported = await host.importDirectory(extDir, 1)
    expect(imported.ok).toBe(true)
    const item = imported.item!
    expect(item.manifest.manifestVersion).toBe(2)
    expect(item.manifest.name).toBe('Localized MV2 Ext')
    expect(item.manifest.description).toBe('Localized desc')
    expect(item.manifest.actionPopupPath).toBe('popup.html')
    expect(item.manifest.optionsPath).toBe('options.html')
    expect(item.manifest.unsupportedPermissions).toEqual(
      expect.arrayContaining(['cookies', 'downloads']),
    )
    expect(item.warnings).toEqual(['mv2Deprecated', 'unsupportedPermissions'])
    expect(loaded.size).toBe(1)

    // Verify staged MV2 manifest patched permissions & CSP cleanly without touching source
    const stagedDir = path.join(userDataDir, 'custom-extensions-staged', item.id)
    const stagedManifest = JSON.parse(
      fs.readFileSync(path.join(stagedDir, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(stagedManifest.host_permissions).toBeUndefined()
    expect(stagedManifest.permissions).toContain('http://127.0.0.1/*')
    expect(stagedManifest.permissions).not.toContain('cookies')
    expect(String(stagedManifest.content_security_policy)).toContain('http://127.0.0.1:*')
    expect((stagedManifest.background as { scripts?: string[] }).scripts?.[0]).toBe(
      'electron_shim.js',
    )
    // Custom extensions route chrome.scripting.executeScript through the host executor.
    expect(
      fs.readFileSync(path.join(stagedDir, 'electron_shim.js'), 'utf8'),
    ).toContain('INTERCEPT_SCRIPTING_API = true')

    const sourceManifest = JSON.parse(
      fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(sourceManifest.permissions).toContain('cookies')

    // Removing the extension deletes staged copy safely without deleting files inside sourceDir
    const removed = await host.removeExtension(item.id)
    expect(removed.ok).toBe(true)
    expect(loaded.size).toBe(0)
    expect(fs.existsSync(stagedDir)).toBe(false)
    expect(fs.existsSync(path.join(extDir, 'bg.js'))).toBe(true)
  })

  it('flags extensions that declare APIs the host cannot provide', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-gap-userdata-')
    const extDir = makeTempDir('gbf-custom-ext-gap-')
    cleanupDirs.push(userDataDir, extDir)

    writeUnpackedExt(
      extDir,
      {
        manifest_version: 3,
        name: 'Legacy Net Hook',
        version: '1.0.0',
        permissions: ['storage', 'webRequest'],
        host_permissions: ['https://game.granbluefantasy.jp/*'],
        background: { service_worker: 'bg.js', type: 'module' },
      },
      {
        'bg.js': 'console.log("gap bg");',
      },
    )

    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({ userDataDir, bridge })
    cleanupHosts.push(host)
    await host.init(session, 1)
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })

    const imported = await host.importDirectory(extDir, 1)
    expect(imported.ok).toBe(true)
    const item = imported.item!
    expect(item.manifest.capabilityGaps).toEqual([
      { permission: 'webRequest', apis: ['chrome.webRequest'] },
    ])
    expect(item.warnings).toContain('capabilityGaps')
    // Declared-but-unimplemented permissions stay in the manifest; only truly
    // unsupported ones are stripped during staging.
    expect(item.manifest.permissions).toContain('webRequest')
  })

  it('quarantines corrupt config files and resets cleanly', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-corrupt-')
    cleanupDirs.push(userDataDir)
    fs.writeFileSync(path.join(userDataDir, 'custom-extensions-host.json'), '{not json', 'utf8')

    const reports: string[] = []
    const { session } = createFakeSession()
    const bridge = await createStartedBridge(session)
    const host = new CustomExtensionHost({
      userDataDir,
      bridge,
      onCorruptStorage: (r) => {
        if (r.quarantinedPath) reports.push(r.quarantinedPath)
      },
    })
    cleanupHosts.push(host)
    const status = await host.init(session, 1)
    expect(status.masterEnabled).toBe(false)
    expect(status.extensions).toEqual([])
    expect(reports).toHaveLength(1)
    expect(fs.existsSync(reports[0])).toBe(true)

    const resetStatus = await host.resetConfig()
    expect(resetStatus.masterEnabled).toBe(false)
    expect(resetStatus.extensions).toEqual([])
  })

  it('unfreezes a quarantined config path after resetConfig removes the unreadable file', async () => {
    const userDataDir = makeTempDir('gbf-custom-ext-unfreeze-')
    cleanupDirs.push(userDataDir)
    const configPath = path.join(userDataDir, 'custom-extensions-host.json')
    fs.writeFileSync(configPath, '{not json', 'utf8')

    // Simulate quarantine rename failure by failing fs.renameSync during initial load,
    // which marks `configPath` as read-only frozen in atomicFile.
    const { isStoragePathFrozen } = await import('../../src/main/atomicFile')
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
    })
    let host: CustomExtensionHost
    try {
      const { session } = createFakeSession()
      const bridge = await createStartedBridge(session)
      host = new CustomExtensionHost({ userDataDir, bridge })
      cleanupHosts.push(host)
      expect(isStoragePathFrozen(configPath)).toBe(true)
      await host.init(session, 1)
    } finally {
      renameSpy.mockRestore()
    }

    await host.resetConfig()
    expect(isStoragePathFrozen(configPath)).toBe(false)

    // Subsequent normal save succeeds instead of throwing StorageReadOnlyError.
    await host.setMasterEnabled(true, 1, { riskAcknowledged: true })
    const saved = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { masterEnabled?: boolean }
    expect(saved.masterEnabled).toBe(true)
  })
})
