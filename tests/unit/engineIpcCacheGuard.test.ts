import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcHandlers } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '1.8.0',
  },
  BrowserWindow: class {},
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  clipboard: {
    readText: vi.fn(async () => ''),
    writeText: vi.fn(async () => {}),
    read: vi.fn(async () => []),
  },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn(),
    removeHandler: vi.fn((channel: string) => {
      ipcHandlers.delete(channel)
    }),
    removeAllListeners: vi.fn(),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
}))

import { shell } from 'electron'
import { IpcBridge } from '@main/ipc'
import type {
  CacheDirAccessProbeResult,
  CacheDirReadWriteValidationResult,
} from '@main/cacheDirSafety'
import { translate } from '@shared/i18n'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { CacheDirRiskInfo, EngineMode } from '@shared/types'

afterEach(() => {
  ipcHandlers.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function setupEngineBridge(overrides?: {
  mode?: EngineMode
  managed?: boolean
  controlPort?: number
  binaryPath?: string | null
  assessCacheDirRisk?: (dirPath: string) => CacheDirRiskInfo | null
  validateCacheDirReadWrite?: (dirPath: string) => CacheDirReadWriteValidationResult
  probeCacheDirAccess?: (dirPath: string) => CacheDirAccessProbeResult
  migrationRunning?: boolean
}) {
  const shellWc = { id: 1, isDestroyed: () => false }
  const updateDetectedCacheDir = vi.fn()
  const invalidateAppliedCache = vi.fn()

  const runtime = {
    profileId: 'default',
    getMainWindow: () => null,
    windowManager: {
      getShellWebContents: () => shellWc,
      getInlineToolPanelWebContents: () => null,
    },
  }

  const bridge = new IpcBridge({
    engineManager: {
      getInfo: () => ({
        mode: overrides?.mode ?? 'spawned',
        ...(overrides?.managed !== undefined ? { managed: overrides.managed } : {}),
        proxyPort: 8124,
        controlPort: overrides?.controlPort ?? 8125,
        binaryPath: overrides?.binaryPath ?? null,
        detectedCacheDir: 'D:\\GBF Accelerator Browser',
      }),
      getOrLoadPinnedCa: vi.fn(),
      updateDetectedCacheDir,
    } as never,
    managedProxyManager: {
      getState: () => ({ followSystemProxy: false }),
      setFollowSystemProxy: vi.fn(),
      syncIfNeeded: vi.fn(),
      invalidateAppliedCache,
    } as never,
    appSettingsManager: {
      getSettings: () => ({ language: 'zh' }),
    } as never,
    profileManager: {
      setGetLanguage: vi.fn(),
      listProfiles: () => [],
    } as never,
    bookmarkManager: {} as never,
    gestureManager: {} as never,
    coordinator: {
      getPrimaryRuntime: () => runtime as never,
      getRuntime: () => runtime as never,
      listRuntimes: () => [runtime as never],
      resolveRuntimeBySender: (s: unknown) => (s === shellWc ? (runtime as never) : null),
      openProfile: vi.fn(),
      switchProfile: vi.fn(),
      setProfileDockMode: vi.fn(),
      getEffectiveDockState: vi.fn(),
    },
    assessCacheDirRisk: overrides?.assessCacheDirRisk,
    validateCacheDirReadWrite: overrides?.validateCacheDirReadWrite,
    probeCacheDirAccess: overrides?.probeCacheDirAccess,
    cacheDirMigrationService:
      overrides?.migrationRunning !== undefined
        ? ({ isRunning: () => Boolean(overrides.migrationRunning) } as never)
        : undefined,
  })
  bridge.registerHandlers()

  return {
    bridge,
    shellEvent: { sender: shellWc },
    updateDetectedCacheDir,
    invalidateAppliedCache,
  }
}

describe('engineIpc cache directory guards', () => {
  it('blocks POST /api/config/apply with risky install-dir or portable paths without calling fetch', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const risks: Array<[string, CacheDirRiskInfo, string]> = [
      [
        'D:\\GBF Accelerator Browser\\sub',
        {
          kind: 'inside-nsis-install-dir',
          installDir: 'D:\\GBF Accelerator Browser',
          recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https',
        },
        'ERR_CACHE_DIR_IN_INSTALL_DIR',
      ],
      [
        'D:\\Portable\\resources\\cache',
        {
          kind: 'inside-portable-managed-dir',
          installDir: 'D:\\Portable',
          recommendedDir: 'D:\\Portable\\data\\cache\\gbf\\https',
        },
        'ERR_CACHE_DIR_IN_PORTABLE_MANAGED_DIR',
      ],
      [
        'D:\\Portable',
        {
          kind: 'portable-install-root',
          installDir: 'D:\\Portable',
          recommendedDir: 'D:\\Portable\\data\\cache\\gbf\\https',
        },
        'ERR_CACHE_DIR_IN_PORTABLE_ROOT',
      ],
    ]

    for (const [dir, risk, expectedCode] of risks) {
      const { bridge, shellEvent } = setupEngineBridge({
        assessCacheDirRisk: () => risk,
      })
      const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!
      const resp = (await handler(shellEvent, {
        method: 'POST',
        path: '/api/config/apply',
        body: { cache_dir: dir },
      })) as { ok: boolean; status: number; data: Record<string, unknown> }

      expect(resp.ok).toBe(false)
      expect(resp.status).toBe(400)
      expect(resp.data).toMatchObject({
        ok: false,
        code: expectedCode,
        validation_code: expectedCode,
        install_dir: risk.installDir,
        recommended_dir: risk.recommendedDir,
      })
      expect(typeof resp.data.error).toBe('string')
      expect(fetchSpy).not.toHaveBeenCalled()
      bridge.dispose()
      ipcHandlers.clear()
    }
  })

  it('blocks POST /api/config/apply when read/write validation fails before calling fetch', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const { bridge, shellEvent } = setupEngineBridge({
      assessCacheDirRisk: () => null,
      validateCacheDirReadWrite: () => ({
        ok: false,
        code: 'ERR_DIRECTORY_NOT_WRITABLE',
        error: 'EACCES: permission denied',
      }),
    })
    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!
    const resp = (await handler(shellEvent, {
      method: 'POST',
      path: '/api/config/apply',
      body: { cache_dir: 'C:\\Program Files\\ReadOnlyCache' },
    })) as { ok: boolean; status: number; data: Record<string, unknown> }

    expect(resp.ok).toBe(false)
    expect(resp.status).toBe(400)
    expect(resp.data).toMatchObject({
      ok: false,
      code: 'ERR_DIRECTORY_NOT_WRITABLE',
      validation_code: 'ERR_DIRECTORY_NOT_WRITABLE',
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    bridge.dispose()
  })

  it('forwards non-cache_dir patches and safe writable cache_dir patches, updating detectedCacheDir on success', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)

    const { bridge, shellEvent, updateDetectedCacheDir } = setupEngineBridge({
      assessCacheDirRisk: () => null,
      validateCacheDirReadWrite: () => ({ ok: true }),
    })
    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!

    // Non-cache_dir patch passes through
    const patchRes = (await handler(shellEvent, {
      method: 'POST',
      path: '/api/config/apply',
      body: { ram_cache_max_mb: 512 },
    })) as { ok: boolean; status: number }
    expect(patchRes).toMatchObject({ ok: true, status: 200 })
    expect(updateDetectedCacheDir).not.toHaveBeenCalled()

    // Safe writable cache_dir passes through and syncs detectedCacheDir
    const cacheRes = (await handler(shellEvent, {
      method: 'POST',
      path: '/api/config/apply',
      body: { cache_dir: 'D:\\GBF-Cache' },
    })) as { ok: boolean; status: number }
    expect(cacheRes).toMatchObject({ ok: true, status: 200 })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(updateDetectedCacheDir).toHaveBeenCalledTimes(1)
    bridge.dispose()
  })

  it('resolves relative cache_dir against Go sidecar binary directory before guarding and forwarding', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)

    const seenCandidates: string[] = []
    const installRoot =
      process.platform === 'win32'
        ? 'D:\\GBF Accelerator Browser'
        : path.join(path.sep, 'Applications', 'GBF Accelerator Browser')
    const { bridge, shellEvent } = setupEngineBridge({
      binaryPath: path.join(installRoot, 'resources', 'engine', 'GBF_Accelerator.exe'),
      assessCacheDirRisk: (dir) => {
        seenCandidates.push(dir)
        if (dir.toLowerCase().includes('resources')) {
          return {
            kind: 'inside-nsis-install-dir',
            installDir: 'D:\\GBF Accelerator Browser',
            recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https',
          }
        }
        return null
      },
      validateCacheDirReadWrite: () => ({ ok: true }),
    })

    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!
    const blocked = (await handler(shellEvent, {
      method: 'POST',
      path: '/api/config/apply',
      body: { cache_dir: './mycache' },
    })) as { ok: boolean; status: number; data: Record<string, unknown> }

    expect(blocked.ok).toBe(false)
    expect(blocked.status).toBe(400)
    expect(blocked.data.validation_code).toBe('ERR_CACHE_DIR_IN_INSTALL_DIR')
    expect(seenCandidates[0]).toContain('resources')
    expect(fetchSpy).not.toHaveBeenCalled()
    bridge.dispose()
  })

  it('attaches risk metadata in ENGINE_CHECK_CACHE_DIR_ACCESS even when directory is missing and omits it when safe', async () => {
    const risk: CacheDirRiskInfo = {
      kind: 'inside-nsis-install-dir',
      installDir: 'D:\\GBF Accelerator Browser',
      recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https',
    }
    const { bridge, shellEvent } = setupEngineBridge({
      assessCacheDirRisk: (dir) => (dir.includes('GBF Accelerator Browser') ? risk : null),
      probeCacheDirAccess: (dir) =>
        dir.includes('missing')
          ? { exists: false, readable: false, writable: false, error: 'ENOENT' }
          : { exists: true, readable: true, writable: true },
    })

    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CHECK_CACHE_DIR_ACCESS)!

    const riskyMissing = (await handler(
      shellEvent,
      'D:\\GBF Accelerator Browser\\missing',
    )) as Record<string, unknown>
    expect(riskyMissing).toMatchObject({
      exists: false,
      readable: false,
      writable: false,
      risk,
    })

    const safe = (await handler(shellEvent, 'D:\\GBF-Cache')) as Record<string, unknown>
    expect(safe).toMatchObject({
      exists: true,
      readable: true,
      writable: true,
    })
    expect('risk' in safe).toBe(false)

    bridge.dispose()
  })

  it('rejects mutating config/cache control requests with 409 while cache migration is running', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const { bridge, shellEvent } = setupEngineBridge({
      migrationRunning: true,
    })
    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!

    for (const path of ['/api/config/apply', '/api/cache/clear', '/api/cache/audit']) {
      const resp = (await handler(shellEvent, {
        method: 'POST',
        path,
        body: {},
      })) as { ok: boolean; status: number; data: Record<string, unknown> }
      expect(resp.ok).toBe(false)
      expect(resp.status).toBe(409)
      expect(resp.data.code).toBe('MIGRATION_IN_PROGRESS')
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    bridge.dispose()
  })

  it('opens external web console for managed spawned and attached modes, invalidating managed proxy cache only for spawned', async () => {
    const openExternalMock = vi.mocked(shell.openExternal)

    const spawned = setupEngineBridge({ mode: 'spawned', managed: true, controlPort: 18125 })
    const spawnedHandler = ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!
    await expect(spawnedHandler(spawned.shellEvent)).resolves.toEqual({ ok: true })
    expect(openExternalMock).toHaveBeenCalledWith('http://127.0.0.1:18125/')
    expect(spawned.invalidateAppliedCache).toHaveBeenCalledTimes(1)
    spawned.bridge.dispose()

    openExternalMock.mockClear()
    const attached = setupEngineBridge({ mode: 'attached', managed: false, controlPort: 8125 })
    const attachedHandler = ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!
    await expect(attachedHandler(attached.shellEvent)).resolves.toEqual({ ok: true })
    expect(openExternalMock).toHaveBeenCalledWith('http://127.0.0.1:8125/')
    expect(attached.invalidateAppliedCache).not.toHaveBeenCalled()
    attached.bridge.dispose()
  })

  it('blocks ENGINE_OPEN_CONSOLE for legacy unmanaged spawned binaries, active cache migration, and disconnected engines', async () => {
    const openExternalMock = vi.mocked(shell.openExternal)

    const legacy = setupEngineBridge({ mode: 'spawned', managed: false, controlPort: 8125 })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!(legacy.shellEvent),
    ).resolves.toEqual({
      ok: false,
      error: translate('zh', 'accelerator.consoleManagedRequired'),
    })
    expect(legacy.invalidateAppliedCache).not.toHaveBeenCalled()
    legacy.bridge.dispose()

    const migrating = setupEngineBridge({
      mode: 'spawned',
      managed: true,
      controlPort: 8125,
      migrationRunning: true,
    })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!(migrating.shellEvent),
    ).resolves.toEqual({
      ok: false,
      error: translate('zh', 'accelerator.consoleMigrationInProgress'),
    })
    expect(migrating.invalidateAppliedCache).not.toHaveBeenCalled()
    migrating.bridge.dispose()

    const disconnected = setupEngineBridge({ mode: 'unavailable', controlPort: 8125 })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!(disconnected.shellEvent),
    ).resolves.toEqual({
      ok: false,
      error: translate('zh', 'accelerator.consoleNotConnected'),
    })
    disconnected.bridge.dispose()

    const outOfRange = setupEngineBridge({ mode: 'spawned', managed: true, controlPort: 70000 })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!(outOfRange.shellEvent),
    ).resolves.toEqual({
      ok: false,
      error: translate('zh', 'accelerator.consoleNotConnected'),
    })
    outOfRange.bridge.dispose()

    expect(openExternalMock).not.toHaveBeenCalled()
  })

  it('includes the manual console URL when shell.openExternal fails', async () => {
    const openExternalMock = vi.mocked(shell.openExternal)
    openExternalMock.mockRejectedValueOnce(new Error('No application associated'))

    const spawned = setupEngineBridge({ mode: 'spawned', managed: true, controlPort: 18125 })
    await expect(
      ipcHandlers.get(IPC_CHANNELS.ENGINE_OPEN_CONSOLE)!(spawned.shellEvent),
    ).resolves.toEqual({
      ok: false,
      error: translate('zh', 'accelerator.consoleOpenFailed', {
        url: 'http://127.0.0.1:18125/',
        error: 'No application associated',
      }),
    })
    expect(spawned.invalidateAppliedCache).not.toHaveBeenCalled()
    spawned.bridge.dispose()
  })
})
