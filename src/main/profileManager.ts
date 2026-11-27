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
  type SetProfileGameEntryInput,
} from '@shared/types'
import { cleanStagedDirectorySafely } from './tarouExtensionHost'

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

export class ProfileManager {
  private readonly userDataDir: string
  private readonly profilesPath: string
  private profiles: PersistedProfileEntry[] = []
  private isRunningChecker?: (id: string) => boolean
  private clearPartitionStorage: (partition: string) => Promise<void>
  private onProfilesChanged?: (profiles: ProfileInfo[]) => void
  private getLanguage: () => AppLanguage

  constructor(options: {
    userDataDir: string
    isRunningChecker?: (id: string) => boolean
    clearPartitionStorage?: (partition: string) => Promise<void>
    onProfilesChanged?: (profiles: ProfileInfo[]) => void
    getLanguage?: () => AppLanguage
  }) {
    this.userDataDir = path.resolve(options.userDataDir)
    this.profilesPath = path.join(this.userDataDir, 'profiles.json')
    this.isRunningChecker = options.isRunningChecker
    this.clearPartitionStorage =
      options.clearPartitionStorage ??
      (async (partition: string) => {
        await session.fromPartition(partition).clearStorageData()
      })
    this.onProfilesChanged = options.onProfilesChanged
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
    let loaded: PersistedProfileEntry[] = []
    if (fs.existsSync(this.profilesPath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(this.profilesPath, 'utf8'),
        ) as Partial<PersistedProfilesFile>
        if (Array.isArray(raw.profiles)) {
          const seen = new Set<string>()
          for (const item of raw.profiles) {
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
      } catch {
        // Corrupt file falls back to default profile
      }
    }

    const defaultIdx = loaded.findIndex((p) => p.id === DEFAULT_PROFILE_ID)
    if (defaultIdx === -1) {
      loaded.unshift(createDefaultEntry())
    } else if (defaultIdx > 0) {
      const [def] = loaded.splice(defaultIdx, 1)
      loaded.unshift(def)
    }

    this.profiles = loaded
    this.saveProfiles()
  }

  private saveProfiles(): void {
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true })
      const payload: PersistedProfilesFile = {
        profiles: this.profiles.map((p) => ({ ...p })),
      }
      fs.writeFileSync(this.profilesPath, JSON.stringify(payload, null, 2), 'utf8')
    } catch {
      // Ignore write failure
    }
  }

  private toProfileInfo(entry: PersistedProfileEntry): ProfileInfo {
    return {
      ...entry,
      isRunning: Boolean(this.isRunningChecker?.(entry.id)),
    }
  }

  private emitChanged(): void {
    this.onProfilesChanged?.(this.listProfiles())
  }

  setRunningChecker(cb: (id: string) => boolean): void {
    this.isRunningChecker = cb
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
      try {
        fs.rmSync(profileDir, { recursive: true, force: true })
      } catch {
        // Ignore cleanup failure
      }
    }

    try {
      await this.clearPartitionStorage(target.partition)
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
}
