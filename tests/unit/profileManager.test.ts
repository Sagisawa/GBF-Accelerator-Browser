import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  session: {
    fromPartition: vi.fn(() => ({
      clearStorageData: vi.fn(async () => {}),
    })),
  },
}))

import {
  buildProfilePartition,
  GBF_SESSION_CLEAR_ORIGINS,
  ProfileManager,
} from '../../src/main/profileManager'
import { buildProfileMenuTemplate } from '../../src/main/ipc/profileIpc'
import type { IpcContext } from '../../src/main/ipc/context'
import type { ProfileRuntime } from '../../src/main/profileRuntime'
import type { CorruptJsonFileReport } from '../../src/main/atomicFile'
import { stageTarouExtension } from '../../src/main/tarouExtensionHost'
import {
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  MAX_PROFILE_NAME_LEN,
} from '../../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix = 'profile-mgr-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('ProfileManager', () => {
  it('preserves default profile using persist:gbf-game and root userData dir', () => {
    const dir = makeTempDir()
    const mgr = new ProfileManager({ userDataDir: dir })

    const def = mgr.getDefaultProfile()
    expect(def.id).toBe(DEFAULT_PROFILE_ID)
    expect(def.name).toBe(DEFAULT_PROFILE_NAME)
    expect(def.partition).toBe(DEFAULT_PROFILE_PARTITION)
    expect(def.color).toBe(DEFAULT_PROFILE_COLOR)
    expect(def.isDefault).toBe(true)
    expect(mgr.resolveProfileDataDir(DEFAULT_PROFILE_ID)).toBe(path.resolve(dir))
    expect(fs.existsSync(path.join(dir, 'profiles.json'))).toBe(true)
  })

  it('creates isolated profiles with persist:gbf-profile-<id> and userData/profiles/<id>/', () => {
    const dir = makeTempDir()
    const mgr = new ProfileManager({ userDataDir: dir })

    const created = mgr.createProfile({ name: '  古战场小号  ', color: '#34D399' })
    expect(created.ok).toBe(true)
    expect(created.profile).toBeDefined()
    const profile = created.profile!

    expect(profile.id).toMatch(/^profile_[a-zA-Z0-9_-]+$/)
    expect(profile.name).toBe('古战场小号')
    expect(profile.color).toBe('#34d399')
    expect(profile.isDefault).toBe(false)
    expect(profile.partition).toBe(buildProfilePartition(profile.id))
    expect(profile.partition).toBe(`persist:gbf-profile-${profile.id}`)

    const profileDir = mgr.resolveProfileDataDir(profile.id)
    expect(profileDir).toBe(path.join(path.resolve(dir), 'profiles', profile.id))
    expect(fs.existsSync(profileDir)).toBe(true)

    // Persists across reload
    const reloaded = new ProfileManager({ userDataDir: dir })
    expect(reloaded.listProfiles()).toHaveLength(2)
    expect(reloaded.getProfile(profile.id)?.name).toBe('古战场小号')
  })

  it('rejects empty names and allows renaming existing profiles', () => {
    const dir = makeTempDir()
    const mgr = new ProfileManager({ userDataDir: dir })

    expect(mgr.createProfile({ name: '   ' }).ok).toBe(false)
    const created = mgr.createProfile({ name: '小号A' }).profile!

    const renamed = mgr.renameProfile({ id: created.id, name: '转世号', color: '#fbbf24' })
    expect(renamed.ok).toBe(true)
    expect(renamed.profile?.name).toBe('转世号')
    expect(renamed.profile?.color).toBe('#fbbf24')
  })

  it('protects default and running profiles on delete', async () => {
    const dir = makeTempDir()
    const runningIds = new Set<string>()
    const clearedPartitions: string[] = []
    const mgr = new ProfileManager({
      userDataDir: dir,
      isRunningChecker: (id) => runningIds.has(id),
      clearPartitionStorage: async (partition) => {
        clearedPartitions.push(partition)
      },
    })

    const sub = mgr.createProfile({ name: '小号1' }).profile!

    // Default profile is always protected
    const delDefault = await mgr.deleteProfile(DEFAULT_PROFILE_ID)
    expect(delDefault.ok).toBe(false)
    expect(delDefault.error).toBeTruthy()
    expect(mgr.getProfile(DEFAULT_PROFILE_ID)).not.toBeNull()

    // Running profile is protected
    runningIds.add(sub.id)
    expect(mgr.getProfile(sub.id)?.isRunning).toBe(true)
    const delRunning = await mgr.deleteProfile(sub.id)
    expect(delRunning.ok).toBe(false)
    expect(delRunning.error).toBeTruthy()
    expect(mgr.getProfile(sub.id)).not.toBeNull()

    // Stopped non-default profile can be deleted and safely cleans tarou-staged junction
    runningIds.delete(sub.id)
    const srcTarou = path.join(dir, 'source-tarou')
    fs.mkdirSync(path.join(srcTarou, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(srcTarou, 'assets', 'keep.txt'), 'SAFE_SOURCE_ASSET', 'utf8')
    fs.writeFileSync(path.join(srcTarou, 'background.js'), 'console.log(1);', 'utf8')
    fs.writeFileSync(
      path.join(srcTarou, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'Tarou', version: '1.0.0' }),
      'utf8',
    )

    const profileDir = mgr.resolveProfileDataDir(sub.id)
    const stagedDir = path.join(profileDir, 'tarou-staged')
    stageTarouExtension({
      sourceDir: srcTarou,
      stagedDir,
      bridgePort: 12345,
      bridgeToken: 'tok',
      initialGameTabId: 1,
    })

    const delOk = await mgr.deleteProfile(sub.id)
    expect(delOk.ok).toBe(true)
    expect(mgr.getProfile(sub.id)).toBeNull()
    expect(fs.existsSync(profileDir)).toBe(false)
    expect(clearedPartitions).toEqual([sub.partition])
    // Source assets MUST remain untouched after junction cleanup
    expect(fs.readFileSync(path.join(srcTarou, 'assets', 'keep.txt'), 'utf8')).toBe(
      'SAFE_SOURCE_ASSET',
    )
  })

  it('persists optional per-profile gameEntry override and clears back to global', () => {
    const dir = makeTempDir()
    const mgr = new ProfileManager({ userDataDir: dir })

    const steamAlt = mgr.createProfile({ name: 'Steam小号', gameEntry: 'steam' })
    expect(steamAlt.ok).toBe(true)
    expect(steamAlt.profile?.gameEntry).toBe('steam')

    const greeAlt = mgr.createProfile({ name: 'GREE小号', gameEntry: 'gree' })
    expect(greeAlt.ok).toBe(true)
    expect(greeAlt.profile?.gameEntry).toBe('gree')

    const updatedDefault = mgr.setProfileGameEntry({ id: DEFAULT_PROFILE_ID, gameEntry: 'steam' })
    expect(updatedDefault.ok).toBe(true)
    expect(updatedDefault.profile?.gameEntry).toBe('steam')

    const reloaded = new ProfileManager({ userDataDir: dir })
    expect(reloaded.getDefaultProfile().gameEntry).toBe('steam')
    expect(reloaded.getProfile(steamAlt.profile!.id)?.gameEntry).toBe('steam')
    expect(reloaded.getProfile(greeAlt.profile!.id)?.gameEntry).toBe('gree')

    const updatedGree = reloaded.setProfileGameEntry({ id: DEFAULT_PROFILE_ID, gameEntry: 'gree' })
    expect(updatedGree.ok).toBe(true)
    expect(updatedGree.profile?.gameEntry).toBe('gree')

    const cleared = reloaded.setProfileGameEntry({ id: DEFAULT_PROFILE_ID, gameEntry: null })
    expect(cleared.ok).toBe(true)
    expect(cleared.profile?.gameEntry).toBeUndefined()
    expect(new ProfileManager({ userDataDir: dir }).getDefaultProfile().gameEntry).toBeUndefined()
    expect(GBF_SESSION_CLEAR_ORIGINS).toEqual(
      expect.arrayContaining([
        'https://gree.jp',
        'https://gree.net',
        'https://link.gree.net',
        'https://api.gree.net',
        'https://id.gree.net',
      ]),
    )
  })

  it('localizes profile error messages across zh, en, and ja while keeping zh as default', async () => {
    const dir = makeTempDir()
    let lang: 'zh' | 'en' | 'ja' = 'zh'
    const runningIds = new Set<string>()
    const mgr = new ProfileManager({
      userDataDir: dir,
      isRunningChecker: (id) => runningIds.has(id),
      getLanguage: () => lang,
    })
    const sub = mgr.createProfile({ name: 'Alt' }).profile!

    expect(mgr.createProfile({ name: '  ' }).error).toBe('账号名称不能为空')
    expect((await mgr.deleteProfile(DEFAULT_PROFILE_ID)).error).toBe('默认主账号受保护，不能删除')

    lang = 'en'
    expect(mgr.createProfile({ name: '  ' }).error).toBe('Account name cannot be empty')
    expect(mgr.renameProfile({ id: 'missing', name: 'X' }).error).toBe('Account profile not found')
    expect((await mgr.deleteProfile(DEFAULT_PROFILE_ID)).error).toBe(
      'Default main account is protected and cannot be deleted',
    )
    runningIds.add(sub.id)
    expect((await mgr.deleteProfile(sub.id)).error).toBe(
      'This account is currently running; close its window before deleting',
    )

    lang = 'ja'
    expect(mgr.createProfile({ name: '  ' }).error).toBe('アカウント名は空にできません')
    expect((await mgr.deleteProfile(DEFAULT_PROFILE_ID)).error).toBe(
      'メインアカウントは保護されているため削除できません',
    )
  })

  it('clears session storage for default and running profiles without deleting profile entries', async () => {
    const dir = makeTempDir()
    const calls: Array<{ partition: string; includeExtensionData?: boolean }> = []
    const mgr = new ProfileManager({
      userDataDir: dir,
      isRunningChecker: () => true,
      clearPartitionStorage: async (partition, options) => {
        calls.push({ partition, includeExtensionData: options?.includeExtensionData })
      },
    })

    const sub = mgr.createProfile({ name: 'AltRunning' }).profile!

    const resDefault = await mgr.clearProfileSession(DEFAULT_PROFILE_ID)
    expect(resDefault.ok).toBe(true)
    expect(mgr.getProfile(DEFAULT_PROFILE_ID)).not.toBeNull()

    const resSub = await mgr.clearProfileSession(sub.id, { includeExtensionData: true })
    expect(resSub.ok).toBe(true)
    expect(mgr.getProfile(sub.id)).not.toBeNull()

    const resMissing = await mgr.clearProfileSession('missing_id')
    expect(resMissing.ok).toBe(false)

    expect(calls).toEqual([
      { partition: DEFAULT_PROFILE_PARTITION, includeExtensionData: false },
      { partition: sub.partition, includeExtensionData: true },
    ])
  })

  it('enforces shared MAX_PROFILE_NAME_LEN boundary on createProfile and renameProfile', () => {
    const dir = makeTempDir()
    const mgr = new ProfileManager({ userDataDir: dir })

    const exactLimitName = 'a'.repeat(MAX_PROFILE_NAME_LEN)
    const exactRes = mgr.createProfile({ name: exactLimitName })
    expect(exactRes.ok).toBe(true)
    expect(exactRes.profile?.name).toBe(exactLimitName)
    expect(exactRes.profile?.name.length).toBe(MAX_PROFILE_NAME_LEN)

    const overLimitName = `${'b'.repeat(MAX_PROFILE_NAME_LEN)}overflow`
    const createdOver = mgr.createProfile({ name: `  ${overLimitName}  ` })
    expect(createdOver.ok).toBe(true)
    expect(createdOver.profile?.name).toBe('b'.repeat(MAX_PROFILE_NAME_LEN))

    const renamedOver = mgr.renameProfile({
      id: createdOver.profile!.id,
      name: `${'c'.repeat(MAX_PROFILE_NAME_LEN)}extra`,
    })
    expect(renamedOver.ok).toBe(true)
    expect(renamedOver.profile?.name).toBe('c'.repeat(MAX_PROFILE_NAME_LEN))
  })
})

describe('ProfileManager storage recovery', () => {
  const canChmod = process.platform !== 'win32' && (process.getuid?.() ?? 1) !== 0

  it('quarantines corrupt profiles.json instead of overwriting it with defaults', () => {
    const dir = makeTempDir()
    const profilesPath = path.join(dir, 'profiles.json')
    const corrupt = '{"profiles": [{"id": "main",'
    fs.writeFileSync(profilesPath, corrupt, 'utf8')

    const reports: CorruptJsonFileReport[] = []
    const mgr = new ProfileManager({
      userDataDir: dir,
      onCorruptStorage: (report) => reports.push(report),
    })

    expect(reports).toHaveLength(1)
    expect(reports[0].reason).toBe('invalid-json')
    expect(reports[0].quarantinedPath).toBeTruthy()
    expect(fs.readFileSync(reports[0].quarantinedPath!, 'utf8')).toBe(corrupt)

    const rewritten = JSON.parse(fs.readFileSync(profilesPath, 'utf8')) as {
      profiles: Array<{ id: string }>
    }
    expect(rewritten.profiles).toHaveLength(1)
    expect(rewritten.profiles[0].id).toBe(DEFAULT_PROFILE_ID)
    expect(mgr.listProfiles()).toHaveLength(1)
  })

  it('treats a parsed payload without a profiles array as corrupt and preserves it', () => {
    const dir = makeTempDir()
    const profilesPath = path.join(dir, 'profiles.json')
    const payload = '{"profiles":{"main":{"id":"main"}}}'
    fs.writeFileSync(profilesPath, payload, 'utf8')

    const reports: CorruptJsonFileReport[] = []
    new ProfileManager({ userDataDir: dir, onCorruptStorage: (report) => reports.push(report) })

    expect(reports).toHaveLength(1)
    expect(reports[0].reason).toBe('invalid-shape')
    expect(fs.readFileSync(reports[0].quarantinedPath!, 'utf8')).toBe(payload)
  })

  it('keeps a salvaged profile list when only one entry is unusable', () => {
    const dir = makeTempDir()
    const profilesPath = path.join(dir, 'profiles.json')
    fs.writeFileSync(
      profilesPath,
      JSON.stringify({
        profiles: [
          { id: 'boss_alt', name: 'Alt', color: '#34d399', createdAt: 1 },
          { id: '../escape', name: 'bad', createdAt: 2 },
          null,
        ],
      }),
      'utf8',
    )

    const reports: CorruptJsonFileReport[] = []
    const mgr = new ProfileManager({
      userDataDir: dir,
      onCorruptStorage: (report) => reports.push(report),
    })

    expect(reports).toHaveLength(0)
    const ids = mgr.listProfiles().map((p) => p.id)
    expect(ids).toContain('boss_alt')
    expect(ids).not.toContain('../escape')
    expect(ids[0]).toBe(DEFAULT_PROFILE_ID)
  })

  it.skipIf(!canChmod)('leaves the corrupt file untouched when quarantine cannot rename it', () => {
    const dir = makeTempDir()
    const profilesPath = path.join(dir, 'profiles.json')
    fs.writeFileSync(profilesPath, '{broken', 'utf8')
    fs.chmodSync(dir, 0o500)

    const reports: CorruptJsonFileReport[] = []
    let mgr: ProfileManager
    try {
      mgr = new ProfileManager({
        userDataDir: dir,
        onCorruptStorage: (report) => reports.push(report),
      })
    } finally {
      // Writable again: only the session freeze can prevent the overwrite below.
      fs.chmodSync(dir, 0o700)
    }

    expect(reports).toHaveLength(1)
    expect(reports[0].quarantinedPath).toBeNull()

    mgr.createProfile({ name: 'Alt' })
    mgr.renameProfile({ id: DEFAULT_PROFILE_ID, name: 'Boss' })

    expect(fs.readFileSync(profilesPath, 'utf8')).toBe('{broken')
    expect(fs.readdirSync(dir).filter((name) => name.includes('.corrupt-'))).toEqual([])
    // In-memory edits still work; only the disk copy stays frozen.
    expect(mgr.listProfiles()).toHaveLength(2)
  })
})

describe('ProfileManager hibernation badge tracking', () => {
  it('exposes isHibernated only when secondary profile is offline and flagged hibernated', () => {
    const dir = makeTempDir()
    const running = new Set<string>([DEFAULT_PROFILE_ID])
    const hibernated = new Set<string>()
    const mgr = new ProfileManager({
      userDataDir: dir,
      isRunningChecker: (id) => running.has(id),
    })
    mgr.setHibernatedChecker((id) => hibernated.has(id))

    const sub = mgr.createProfile({ name: 'Alt' }).profile!
    expect(mgr.getProfile(sub.id)).toMatchObject({ isRunning: false, isHibernated: false })

    hibernated.add(sub.id)
    expect(mgr.getProfile(sub.id)).toMatchObject({ isRunning: false, isHibernated: true })

    running.add(sub.id)
    expect(mgr.getProfile(sub.id)).toMatchObject({ isRunning: true, isHibernated: false })
  })
})

describe('ProfileManager reordering, startup profile, and primary runtime semantics', () => {
  it('reorders all profiles including default, persists across reloads, and drives getStartupProfile()', async () => {
    const dir = makeTempDir()
    const changedSnapshots: string[][] = []
    const mgr = new ProfileManager({
      userDataDir: dir,
      onProfilesChanged: (list) => changedSnapshots.push(list.map((p) => p.id)),
    })

    const altA = mgr.createProfile({ name: '副号A' }).profile!
    const altB = mgr.createProfile({ name: '副号B' }).profile!
    changedSnapshots.length = 0

    const reordered = mgr.reorderProfiles({
      orderedIds: [altA.id, altB.id, DEFAULT_PROFILE_ID],
    })
    expect(reordered.ok).toBe(true)
    expect(reordered.profiles?.map((p) => p.id)).toEqual([altA.id, altB.id, DEFAULT_PROFILE_ID])
    expect(changedSnapshots).toEqual([[altA.id, altB.id, DEFAULT_PROFILE_ID]])

    expect(mgr.getStartupProfile().id).toBe(altA.id)
    expect(mgr.getDefaultProfile().id).toBe(DEFAULT_PROFILE_ID)

    // Reload from disk preserves custom order without forcing default back to index 0
    const reloaded = new ProfileManager({ userDataDir: dir })
    expect(reloaded.listProfiles().map((p) => p.id)).toEqual([
      altA.id,
      altB.id,
      DEFAULT_PROFILE_ID,
    ])
    expect(reloaded.getStartupProfile().id).toBe(altA.id)
    expect(reloaded.getDefaultProfile().id).toBe(DEFAULT_PROFILE_ID)

    // Built-in default account remains protected from deletion even when non-first
    const delRes = await reloaded.deleteProfile(DEFAULT_PROFILE_ID)
    expect(delRes.ok).toBe(false)
    expect(reloaded.getProfile(DEFAULT_PROFILE_ID)).not.toBeNull()
  })

  it('deduplicates, ignores unknown ids, appends omitted accounts in prior relative order, and short-circuits no-ops', () => {
    const dir = makeTempDir()
    let changeCount = 0
    const mgr = new ProfileManager({
      userDataDir: dir,
      onProfilesChanged: () => {
        changeCount += 1
      },
    })
    const altA = mgr.createProfile({ name: 'A' }).profile!
    const altB = mgr.createProfile({ name: 'B' }).profile!
    changeCount = 0

    // Duplicate altB, unknown ghost id, and omitted DEFAULT_PROFILE_ID + altA
    const res = mgr.reorderProfiles({
      orderedIds: [`  ${altB.id}  `, altB.id, 'ghost_profile', ''],
    })
    expect(res.ok).toBe(true)
    expect(res.profiles?.map((p) => p.id)).toEqual([altB.id, DEFAULT_PROFILE_ID, altA.id])
    expect(changeCount).toBe(1)

    // No-op order does not emit or rewrite profiles.json
    const profilesPath = path.join(dir, 'profiles.json')
    const fixedTime = new Date(2025, 0, 1, 0, 0, 0)
    fs.utimesSync(profilesPath, fixedTime, fixedTime)
    const beforeMtimeMs = fs.statSync(profilesPath).mtimeMs

    const noopRes = mgr.reorderProfiles({
      orderedIds: [altB.id, DEFAULT_PROFILE_ID, altA.id],
    })
    expect(noopRes.ok).toBe(true)
    expect(changeCount).toBe(1)
    expect(fs.statSync(profilesPath).mtimeMs).toBe(beforeMtimeMs)
  })

  it('rejects invalid reorder payloads and decouples isPrimary from isDefault', () => {
    const dir = makeTempDir()
    let primaryId = ''
    let lang: 'zh' | 'en' | 'ja' = 'zh'
    const mgr = new ProfileManager({
      userDataDir: dir,
      getLanguage: () => lang,
      isPrimaryChecker: (id) => id === primaryId,
    })
    const alt = mgr.createProfile({ name: 'AltPrimary' }).profile!
    primaryId = alt.id

    const bad = mgr.reorderProfiles({ orderedIds: null as unknown as string[] })
    expect(bad.ok).toBe(false)
    expect(bad.error).toBe('账号顺序参数无效')

    lang = 'en'
    expect(mgr.reorderProfiles(null as unknown as { orderedIds: string[] }).error).toBe(
      'Invalid account order payload',
    )

    const list = mgr.listProfiles()
    const defInfo = list.find((p) => p.id === DEFAULT_PROFILE_ID)!
    const altInfo = list.find((p) => p.id === alt.id)!
    expect(defInfo.isDefault).toBe(true)
    expect(defInfo.isPrimary).toBe(false)
    expect(altInfo.isDefault).toBe(false)
    expect(altInfo.isPrimary).toBe(true)

    mgr.setPrimaryChecker((id) => id === DEFAULT_PROFILE_ID)
    expect(mgr.getProfile(DEFAULT_PROFILE_ID)?.isPrimary).toBe(true)
    expect(mgr.getProfile(alt.id)?.isPrimary).toBe(false)
  })

  it('builds toolbar profile menu in reordered sequence and gates dock submenu on primary runtime instead of default id', () => {
    const dir = makeTempDir()
    const mgr = new ProfileManager({ userDataDir: dir })
    const alt = mgr.createProfile({ name: 'SubMain' }).profile!
    mgr.reorderProfiles({ orderedIds: [alt.id, DEFAULT_PROFILE_ID] })

    const setProfileDockMode = vi.fn()
    const makeRuntime = (profileId: string) =>
      ({
        profileId,
        windowManager: {
          getLayoutState: () => ({ profileId }),
          setActiveTab: vi.fn(),
        },
      }) as unknown as ProfileRuntime

    const altRuntime = makeRuntime(alt.id)
    const defaultRuntime = makeRuntime(DEFAULT_PROFILE_ID)

    const ctx = {
      profileManager: mgr,
      t: (key: string, params?: Record<string, string>) =>
        params?.name ? `${key}:${params.name}` : key,
      coordinator: {
        getPrimaryRuntime: () => altRuntime,
        getEffectiveDockState: () => ({
          profileWindowMode: 'none',
          placements: {
            [`profile:${DEFAULT_PROFILE_ID}`]: { kind: 'profileWindow', dockSide: 'right' },
          },
        }),
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode,
      },
    } as unknown as IpcContext

    // When alt is the primary window, alt's menu has no dock submenu and lists alt first
    const altMenu = buildProfileMenuTemplate(ctx, altRuntime)
    expect(altMenu[0]?.label).toContain('SubMain')
    expect(altMenu.some((item) => item.label === 'menus.profileMenu.dockDirection')).toBe(false)

    // When default is opened as a secondary window, default's menu exposes dock direction
    const defaultMenu = buildProfileMenuTemplate(ctx, defaultRuntime)
    const dockItem = defaultMenu.find((item) => item.label === 'menus.profileMenu.dockDirection')
    expect(dockItem).toBeDefined()
    const subItems = dockItem?.submenu as Array<{ checked?: boolean; click?: () => void }>
    expect(subItems[2]?.checked).toBe(true)
    subItems[1]?.click?.()
    expect(setProfileDockMode).toHaveBeenCalledWith(
      { profileId: DEFAULT_PROFILE_ID, dockSide: 'left' },
      defaultRuntime,
    )
  })
})
