import type { Ref } from 'vue'
import type {
  ClearProfileSessionInput,
  ClearProfileSessionResult,
} from '@shared/dataManagement'
import type {
  CreateProfileInput,
  DockState,
  ProfileActionResult,
  ProfileInfo,
  RenameProfileInput,
  ReorderProfilesInput,
  SetProfileGameEntryInput,
} from '@shared/types'

export interface ProfileActionsContext {
  profiles: Ref<ProfileInfo[]>
  dockState?: Ref<DockState>
}

/**
 * Multi-profile CRUD, ordering, switching, hibernation, and session clearing actions.
 */
export function createProfileActions(ctx: ProfileActionsContext) {
  const { profiles, dockState } = ctx

  async function refreshProfiles(): Promise<ProfileInfo[]> {
    const next = await window.gbfShell.listProfiles()
    profiles.value = next
    return next
  }

  async function createProfile(input: CreateProfileInput): Promise<ProfileActionResult> {
    const plainInput: CreateProfileInput = {
      name: String(input.name),
      ...(input.color !== undefined ? { color: String(input.color) } : {}),
      ...(input.gameEntry !== undefined ? { gameEntry: input.gameEntry } : {}),
      ...(input.dockSide !== undefined ? { dockSide: input.dockSide } : {}),
    }
    const res = await window.gbfShell.createProfile(plainInput)
    if (res.profiles) {
      profiles.value = res.profiles
    }
    if (res.dockState && dockState) {
      dockState.value = res.dockState
    }
    return res
  }

  async function setProfileGameEntry(input: SetProfileGameEntryInput): Promise<ProfileActionResult> {
    const res = await window.gbfShell.setProfileGameEntry({
      id: String(input.id),
      gameEntry: input.gameEntry,
    })
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function renameProfile(input: RenameProfileInput): Promise<ProfileActionResult> {
    const plainInput: RenameProfileInput = {
      id: String(input.id),
      name: String(input.name),
      ...(input.color !== undefined ? { color: String(input.color) } : {}),
    }
    const res = await window.gbfShell.renameProfile(plainInput)
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function reorderProfiles(orderedIds: readonly string[]): Promise<ProfileActionResult> {
    const plainInput: ReorderProfilesInput = {
      orderedIds: orderedIds.map((id) => String(id)),
    }
    const res = await window.gbfShell.reorderProfiles(plainInput)
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function deleteProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.deleteProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function openProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.openProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function switchProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.switchProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function hibernateProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.hibernateProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function clearProfileSession(
    input: ClearProfileSessionInput,
  ): Promise<ClearProfileSessionResult> {
    const res = await window.gbfShell.clearProfileSession({
      profileId: String(input.profileId),
      ...(input.includeExtensionData !== undefined
        ? { includeExtensionData: Boolean(input.includeExtensionData) }
        : {}),
    })
    return res
  }

  return {
    refreshProfiles,
    createProfile,
    setProfileGameEntry,
    renameProfile,
    reorderProfiles,
    deleteProfile,
    openProfile,
    switchProfile,
    hibernateProfile,
    clearProfileSession,
  }
}
