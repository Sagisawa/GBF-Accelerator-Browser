import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { session } from 'electron'
import { translate } from '@shared/i18n'
import {
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  PROFILE_PRESET_COLORS,
  sanitizeOptionalGameEntry,
  type AppLanguage,
  type CreateProfileInput,
  type GameEntryId,
  type ProfileActionResult,
  type ProfileInfo,
  type RenameProfileInput,
  type ReorderProfilesInput,
  type SetProfileGameEntryInput,
} from '@shared/types'
import { cleanStagedDirectorySafely } from './tarouExtensionHost'
import {
  readJsonFileWithQuarantine,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'

const SAFE_PROFILE_ID_RE = /^[a-zA-Z0-9_-]+$/
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/
const MAX_PROFILE_NAME_LEN = 32

interface PersistedProfileEntry {
  id: string
  name: string
  partition: string
  color: string
  gameEntry?: GameEntryId
  isDefault: boolean
  createdAt: number
}

interface PersistedProfilesFile {
  profiles: PersistedProfileEntry[]
}

function sanitizeColor(raw: unknown, fallback = DEFAULT_PROFILE_COLOR): string {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim().toLowerCase()
  }
  return fallback
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.trim().slice(0, MAX_PROFILE_NAME_LEN)
}

export function buildProfilePartition(profileId: string): string {
  if (profileId === DEFAULT_PROFILE_ID) {
    return DEFAULT_PROFILE_PARTITION
  }
  return `persist:gbf-profile-${profileId}`
}

function createDefaultEntry(createdAt = Date.now()): PersistedProfileEntry {
  return {
    id: DEFAULT_PROFILE_ID,
    name: DEFAULT_PROFILE_NAME,
    partition: DEFAULT_PROFILE_PARTITION,
    color: DEFAULT_PROFILE_COLOR,
    isDefault: true,
    createdAt,
  }
}

export const GBF_SESSION_CLEAR_ORIGINS: readonly string[] = [
  'https://game.granbluefantasy.jp',
  'https://gbf.game.mbga.jp',
  'https://steam.granbluefantasy.com',
  'https://connect.mobage.jp',
  'https://id.mbga.jp',
  'https://sp.mbga.jp',
  'https://mbga.jp',
  'https://mobage.jp',
  'https://accounts.dmm.com',
  'https://www.dmm.com',
  'https://login.steampowered.com',
  'https://steamcommunity.com',
  'https://store.steampowered.com',
  'https://login.yahoo.co.jp',
  'https://gree.jp',
  'https://gree.net',
  'https://link.gree.net',
  'https://api.gree.net',
  'https://id.gree.net',
]

export async function clearElectronPartitionSessionData(
  partition: string,
  options?: { includeExtensionData?: boolean },
): Promise<void> {
  const sess = session.fromPartition(partition)
  if (options?.includeExtensionData) {
    await sess.clearStorageData()
  } else {
    await sess.clearStorageData({
      storages: ['cookies', 'cachestorage', 'shadercache'],
    })
    for (const origin of GBF_SESSION_CLEAR_ORIGINS) {
      await sess
        .clearStorageData({
          origin,
          storages: ['localstorage', 'indexdb', 'serviceworkers', 'filesystem'],
        })
        .catch(() => {})
    }
  }
  await sess.clearCache().catch(() => {})
  await sess.clearAuthCache().catch(() => {})
  await sess.cookies?.flushStore?.().catch(() => {})
}

export class ProfileManager {
  private readonly userDataDir: string
  private readonly profilesPath: string
  private profiles: PersistedProfileEntry[] = []
  private isPrimaryChecker?: (id: string) => boolean
  private isRunningChecker?: (id: string) => boolean
  private isHibernatedChecker?: (id: string) => boolean
  private clearPartitionStorage: (
    partition: string,
    options?: { includeExtensionData?: boolean },
  ) => Promise<void>
  private onProfilesChanged?: (profiles: ProfileInfo[]) => void
  private getLanguage: () => AppLanguage
  private onCorruptStorage?: (report: CorruptJsonFileReport) => void

  constructor(options: {
    userDataDir: string
    isPrimaryChecker?: (id: string) => boolean
    isRunningChecker?: (id: string) => boolean
    clearPartitionStorage?: (
      partition: string,
      options?: { includeExtensionData?: boolean },
    ) => Promise<void>
    onProfilesChanged?: (profiles: ProfileInfo[]) => void
    getLanguage?: () => AppLanguage
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.userDataDir = path.resolve(options.userDataDir)
    this.profilesPath = path.join(this.userDataDir, 'profiles.json')
    this.isPrimaryChecker = options.isPrimaryChecker
    this.isRunningChecker = options.isRunningChecker
    this.clearPartitionStorage = options.clearPartitionStorage ?? clearElectronPartitionSessionData
    this.onProfilesChanged = options.onProfilesChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.loadProfiles()
  }

  setGetLanguage(cb: () => AppLanguage): void {
    this.getLanguage = cb
  }

  private t(key: string): string {
    return translate(this.getLanguage(), key)
  }

  private loadProfiles(): void {
    const loaded: PersistedProfileEntry[] = []

    const result = readJsonFileWithQuarantine<Partial<PersistedProfilesFile>>(this.profilesPath, {
      isValid: (raw) =>
        Boolean(raw) &&
        typeof raw === 'object' &&
        Array.isArray((raw as Partial<PersistedProfilesFile>).profiles),
    })

    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      // When the file could not be moved aside, readJsonFileWithQuarantine freezes the
      // path so saveProfiles() below is rejected instead of overwriting the only copy.
    } else if (result.status === 'ok') {
      const seen = new Set<string>()
      for (const item of result.value.profiles ?? []) {
        if (!item || typeof item !== 'object') continue
        const id = typeof item.id === 'string' ? item.id.trim() : ''
        if (!id || !SAFE_PROFILE_ID_RE.test(id) || seen.has(id)) continue
        seen.add(id)
        const isDefault = id === DEFAULT_PROFILE_ID
        const name = sanitizeName(item.name) || (isDefault ? DEFAULT_PROFILE_NAME : id)
        const partition = isDefault ? DEFAULT_PROFILE_PARTITION : buildProfilePartition(id)
        const color = sanitizeColor(item.color, DEFAULT_PROFILE_COLOR)
        const gameEntry = sanitizeOptionalGameEntry(item.gameEntry)
        const createdAt =
          typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
            ? item.createdAt
            : Date.now()
        loaded.push({
          id,
          name,
          partition,
          color,
          ...(gameEntry ? { gameEntry } : {}),
          isDefault,
          createdAt,
        })
      }
    }

    const defaultIdx = loaded.findIndex((p) => p.id === DEFAULT_PROFILE_ID)
    if (defaultIdx === -1) {
      loaded.unshift(createDefaultEntry())
    }

    this.profiles = loaded
    this.saveProfiles()
  }

  private saveProfiles(force = false): void {
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true })
      const payload: PersistedProfilesFile = {
        profiles: this.profiles.map((p) => ({ ...p })),
      }
      writeJsonAtomicSync(this.profilesPath, payload, 2, force ? { force: true } : undefined)
    } catch {
      // Ignore write failure
    }
  }

  private toProfileInfo(entry: PersistedProfileEntry): ProfileInfo {
    const isRunning = Boolean(this.isRunningChecker?.(entry.id))
    return {
      ...entry,
      isPrimary: Boolean(this.isPrimaryChecker?.(entry.id)),
      isRunning,
      isHibernated: !isRunning && Boolean(this.isHibernatedChecker?.(entry.id)),
    }
  }

  private emitChanged(): void {
    this.onProfilesChanged?.(this.listProfiles())
  }

  setPrimaryChecker(cb: (id: string) => boolean): void {
    this.isPrimaryChecker = cb
  }

  setRunningChecker(cb: (id: string) => boolean): void {
    this.isRunningChecker = cb
  }

  setHibernatedChecker(cb: (id: string) => boolean): void {
    this.isHibernatedChecker = cb
  }

  setOnProfilesChanged(cb: (profiles: ProfileInfo[]) => void): void {
    this.onProfilesChanged = cb
  }

  notifyProfilesChanged(): void {
    this.emitChanged()
  }

  listProfiles(): ProfileInfo[] {
    return this.profiles.map((entry) => this.toProfileInfo(entry))
  }

  getDefaultProfile(): ProfileInfo {
    const def = this.profiles.find((p) => p.id === DEFAULT_PROFILE_ID) ?? this.profiles[0]
    return this.toProfileInfo(def)
  }

  getStartupProfile(): ProfileInfo {
    const first = this.profiles[0]
    return first ? this.toProfileInfo(first) : this.getDefaultProfile()
  }

  getProfile(id: string): ProfileInfo | null {
    const entry = this.profiles.find((p) => p.id === id)
    return entry ? this.toProfileInfo(entry) : null
  }

  resolveProfileDataDir(id: string): string {
    if (id === DEFAULT_PROFILE_ID) {
      return this.userDataDir
    }
    if (!SAFE_PROFILE_ID_RE.test(id)) {
      throw new Error(`Invalid profile id: ${id}`)
    }
    return path.join(this.userDataDir, 'profiles', id)
  }

  ensureProfileDataDir(id: string): string {
    const dir = this.resolveProfileDataDir(id)
    fs.mkdirSync(dir, { recursive: true })
    return dir
  }

  private generateProfileId(): string {
    const existing = new Set(this.profiles.map((p) => p.id))
    for (let i = 0; i < 16; i++) {
      const candidate = `profile_${crypto.randomBytes(4).toString('hex')}`
      if (!existing.has(candidate)) return candidate
    }
    return `profile_${Date.now().toString(36)}`
  }

  createProfile(input: CreateProfileInput): ProfileActionResult {
    const name = sanitizeName(input?.name)
    if (!name) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errNameEmpty'),
      }
    }

    const id = this.generateProfileId()
    const fallbackColor =
      PROFILE_PRESET_COLORS[this.profiles.length % PROFILE_PRESET_COLORS.length] ??
      DEFAULT_PROFILE_COLOR
    const gameEntry = sanitizeOptionalGameEntry(input?.gameEntry)
    const entry: PersistedProfileEntry = {
      id,
      name,
      partition: buildProfilePartition(id),
      color: sanitizeColor(input?.color, fallbackColor),
      ...(gameEntry ? { gameEntry } : {}),
      isDefault: false,
      createdAt: Date.now(),
    }

    this.profiles.push(entry)
    this.ensureProfileDataDir(id)
    this.saveProfiles()
    this.emitChanged()

    return {
      ok: true,
      profile: this.toProfileInfo(entry),
      profiles: this.listProfiles(),
    }
  }

  renameProfile(input: RenameProfileInput): ProfileActionResult {
    const entry = this.profiles.find((p) => p.id === input?.id)
    if (!entry) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errNotFound'),
      }
    }

    const name = sanitizeName(input?.name)
    if (!name) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errNameEmpty'),
      }
    }

    entry.name = name
    if (input.color !== undefined) {
      entry.color = sanitizeColor(input.color, entry.color)
    }

    this.saveProfiles()
    this.emitChanged()

    return {
      ok: true,
      profile: this.toProfileInfo(entry),
      profiles: this.listProfiles(),
    }
  }

  reorderProfiles(input: ReorderProfilesInput): ProfileActionResult {
    if (!input || !Array.isArray(input.orderedIds)) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errInvalidOrder'),
      }
    }

    const byId = new Map(this.profiles.map((entry) => [entry.id, entry]))
    const seen = new Set<string>()
    const nextProfiles: PersistedProfileEntry[] = []

    for (const rawId of input.orderedIds) {
      if (seen.size === byId.size) break
      if (typeof rawId !== 'string') continue
      const id = rawId.trim()
      if (!id || seen.has(id)) continue
      const entry = byId.get(id)
      if (!entry) continue
      seen.add(id)
      nextProfiles.push(entry)
    }

    // Preserve any account omitted by a concurrent create/stale payload in its prior relative order.
    for (const entry of this.profiles) {
      if (!seen.has(entry.id)) {
        nextProfiles.push(entry)
      }
    }

    const changed =
      nextProfiles.length !== this.profiles.length ||
      nextProfiles.some((entry, idx) => entry.id !== this.profiles[idx]?.id)
    if (!changed) {
      return {
        ok: true,
        profiles: this.listProfiles(),
      }
    }

    this.profiles = nextProfiles
    this.saveProfiles()
    this.emitChanged()

    return {
      ok: true,
      profiles: this.listProfiles(),
    }
  }

  setProfileGameEntry(input: SetProfileGameEntryInput): ProfileActionResult {
    const entry = this.profiles.find((p) => p.id === input?.id)
    if (!entry) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errNotFound'),
      }
    }

    const next = sanitizeOptionalGameEntry(input?.gameEntry)
    if (next) {
      entry.gameEntry = next
    } else {
      delete entry.gameEntry
    }

    this.saveProfiles()
    this.emitChanged()

    return {
      ok: true,
      profile: this.toProfileInfo(entry),
      profiles: this.listProfiles(),
    }
  }

  async deleteProfile(id: string): Promise<ProfileActionResult> {
    const idx = this.profiles.findIndex((p) => p.id === id)
    if (idx === -1) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errNotFound'),
      }
    }

    const target = this.profiles[idx]
    if (target.isDefault || target.id === DEFAULT_PROFILE_ID) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errProtectedDefault'),
      }
    }

    if (this.isRunningChecker?.(target.id)) {
      return {
        ok: false,
        profiles: this.listProfiles(),
        error: this.t('accounts.errRunningDelete'),
      }
    }

    this.profiles.splice(idx, 1)
    this.saveProfiles()

    const profileDir = this.resolveProfileDataDir(target.id)
    if (profileDir !== this.userDataDir) {
      cleanStagedDirectorySafely(path.join(profileDir, 'tarou-staged'))
      cleanStagedDirectorySafely(path.join(profileDir, 'custom-extensions-staged'))
      try {
        fs.rmSync(profileDir, { recursive: true, force: true })
      } catch {
        // Ignore cleanup failure
      }
    }

    try {
      await this.clearPartitionStorage(target.partition, { includeExtensionData: true })
    } catch {
      // Ignore partition storage clear failure
    }

    this.emitChanged()
    return {
      ok: true,
      profile: { ...target, isRunning: false },
      profiles: this.listProfiles(),
    }
  }

  async clearProfileSession(
    id: string,
    options?: { includeExtensionData?: boolean },
  ): Promise<{ ok: boolean; profile?: ProfileInfo; error?: string }> {
    const entry = this.profiles.find((p) => p.id === id)
    if (!entry) {
      return {
        ok: false,
        error: this.t('accounts.errNotFound'),
      }
    }
    try {
      await this.clearPartitionStorage(entry.partition, {
        includeExtensionData: Boolean(options?.includeExtensionData),
      })
      return {
        ok: true,
        profile: this.toProfileInfo(entry),
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  upsertImportedProfile(input: {
    id: string
    isDefault: boolean
    name: string
    color: string
    gameEntry?: GameEntryId
  }): { status: 'added' | 'updated' | 'skipped'; profile?: ProfileInfo } {
    const rawId = typeof input.id === 'string' ? input.id.trim() : ''
    const isDefault = Boolean(input.isDefault) || rawId === DEFAULT_PROFILE_ID
    const safeName = sanitizeName(input.name)
    if (!safeName && !isDefault) {
      return { status: 'skipped' }
    }

    if (isDefault) {
      const def = this.profiles.find((p) => p.id === DEFAULT_PROFILE_ID)
      if (!def) {
        return { status: 'skipped' }
      }
      if (safeName) {
        def.name = safeName
      }
      def.color = sanitizeColor(input.color, def.color)
      const nextEntry = sanitizeOptionalGameEntry(input.gameEntry)
      if (nextEntry) {
        def.gameEntry = nextEntry
      } else {
        delete def.gameEntry
      }
      this.saveProfiles(true)
      this.emitChanged()
      return { status: 'updated', profile: this.toProfileInfo(def) }
    }

    const targetId =
      rawId && SAFE_PROFILE_ID_RE.test(rawId) && rawId !== DEFAULT_PROFILE_ID
        ? rawId
        : this.generateProfileId()

    const existing = this.profiles.find((p) => p.id === targetId)
    const nextEntry = sanitizeOptionalGameEntry(input.gameEntry)
    if (existing) {
      existing.name = safeName
      existing.color = sanitizeColor(input.color, existing.color)
      if (nextEntry) {
        existing.gameEntry = nextEntry
      } else {
        delete existing.gameEntry
      }
      this.ensureProfileDataDir(existing.id)
      this.saveProfiles(true)
      this.emitChanged()
      return { status: 'updated', profile: this.toProfileInfo(existing) }
    }

    const fallbackColor =
      PROFILE_PRESET_COLORS[this.profiles.length % PROFILE_PRESET_COLORS.length] ??
      DEFAULT_PROFILE_COLOR
    const created: PersistedProfileEntry = {
      id: targetId,
      name: safeName,
      partition: buildProfilePartition(targetId),
      color: sanitizeColor(input.color, fallbackColor),
      ...(nextEntry ? { gameEntry: nextEntry } : {}),
      isDefault: false,
      createdAt: Date.now(),
    }
    this.profiles.push(created)
    this.ensureProfileDataDir(targetId)
    this.saveProfiles()
    this.emitChanged()
    return { status: 'added', profile: this.toProfileInfo(created) }
  }

  async resetAllProfilesToDefault(): Promise<void> {
    const snapshot = [...this.profiles]
    for (const entry of snapshot) {
      try {
        await this.clearPartitionStorage(entry.partition, { includeExtensionData: true })
      } catch {
        // Ignore partition cleanup errors
      }
      if (!entry.isDefault && entry.id !== DEFAULT_PROFILE_ID) {
        const profileDir = this.resolveProfileDataDir(entry.id)
        if (profileDir !== this.userDataDir) {
          cleanStagedDirectorySafely(path.join(profileDir, 'tarou-staged'))
          cleanStagedDirectorySafely(path.join(profileDir, 'custom-extensions-staged'))
          try {
            fs.rmSync(profileDir, { recursive: true, force: true })
          } catch {
            // Ignore cleanup failure
          }
        }
      }
    }

    const profilesDir = path.join(this.userDataDir, 'profiles')
    if (fs.existsSync(profilesDir)) {
      try {
        for (const sub of fs.readdirSync(profilesDir)) {
          cleanStagedDirectorySafely(path.join(profilesDir, sub, 'tarou-staged'))
          cleanStagedDirectorySafely(path.join(profilesDir, sub, 'custom-extensions-staged'))
        }
        fs.rmSync(profilesDir, { recursive: true, force: true })
      } catch {
        // Ignore stray profile dir cleanup failure
      }
    }

    this.profiles = [createDefaultEntry()]
    this.saveProfiles(true)
    this.emitChanged()
  }
}
