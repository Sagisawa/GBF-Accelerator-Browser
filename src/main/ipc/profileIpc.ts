import { ipcMain, type MenuItemConstructorOptions } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { ClearProfileSessionInput } from '@shared/dataManagement'
import {
  DEFAULT_PROFILE_NAME,
  type CreateProfileInput,
  type RenameProfileInput,
  type ReorderProfilesInput,
  type SetProfileGameEntryInput,
  type WindowDockSide,
} from '@shared/types'
import type { ProfileRuntime } from '../profileRuntime'
import type { IpcContext } from './context'

export function buildProfileMenuTemplate(
  ctx: IpcContext,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const layout = runtime.windowManager.getLayoutState()
  const profiles = ctx.profileManager.listProfiles()
  const dockState = ctx.coordinator.getEffectiveDockState(runtime)
  const displayName = (p: { isDefault: boolean; name: string }) =>
    p.isDefault && p.name === DEFAULT_PROFILE_NAME ? ctx.t('common.defaultAccount') : p.name

  const template: MenuItemConstructorOptions[] = profiles.map((p) => {
    const name = displayName(p)
    if (p.id === layout.profileId) {
      return {
        label: ctx.t('menus.profileMenu.currentSuffix', { name }),
        type: 'radio',
        checked: true,
        enabled: false,
      }
    }
    return {
      label: p.isRunning
        ? ctx.t('menus.profileMenu.focusSuffix', { name })
        : ctx.t('menus.profileMenu.switchPrefix', { name }),
      click: () => {
        if (p.isRunning) {
          void ctx.coordinator.openProfile(p.id)
        } else {
          void ctx.coordinator.switchProfile(p.id, runtime)
        }
      },
    }
  })

  const inactiveOthers = profiles.filter((p) => p.id !== layout.profileId && !p.isRunning)
  if (inactiveOthers.length > 0) {
    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.profileMenu.openInNewWindow'),
        submenu: inactiveOthers.map((p) => ({
          label: displayName(p),
          click: () => {
            void ctx.coordinator.openProfile(p.id)
          },
        })),
      },
    )
  }

  const primaryProfileId = ctx.coordinator.getPrimaryRuntime()?.profileId
  if (primaryProfileId ? layout.profileId !== primaryProfileId : layout.profileId !== 'default') {
    const pid = layout.profileId
    const currentSide: WindowDockSide =
      dockState.placements[`profile:${pid}`]?.dockSide ??
      dockState.placements[`profileWindow:${pid}`]?.dockSide ??
      dockState.placements[pid]?.dockSide ??
      dockState.profileWindowMode ??
      'none'
    const dockOptions: Array<{ value: WindowDockSide; label: string }> = [
      { value: 'none', label: ctx.t('menus.profileMenu.dockFree') },
      { value: 'left', label: ctx.t('menus.profileMenu.dockLeft') },
      { value: 'right', label: ctx.t('menus.profileMenu.dockRight') },
    ]
    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.profileMenu.dockDirection'),
        submenu: dockOptions.map((opt) => ({
          label: opt.label,
          type: 'radio',
          checked: currentSide === opt.value,
          click: () => {
            ctx.coordinator.setProfileDockMode(
              { profileId: pid, dockSide: opt.value },
              runtime,
            )
          },
        })),
      },
    )
  }

  template.push(
    { type: 'separator' },
    {
      label: ctx.t('menus.profileMenu.manageProfiles'),
      click: () => {
        runtime.windowManager.setActiveTab('accounts')
      },
    },
  )

  return template
}

export function registerProfileIpc(ctx: IpcContext): void {
  ipcMain.handle(IPC_CHANNELS.PROFILE_LIST, (event) => {
    if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
    return ctx.profileManager.listProfiles()
  })
  ipcMain.handle(IPC_CHANNELS.PROFILE_CREATE, (event, input: CreateProfileInput) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.profileManager.createProfile(input)
  })
  ipcMain.handle(IPC_CHANNELS.PROFILE_RENAME, (event, input: RenameProfileInput) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    const res = ctx.profileManager.renameProfile(input)
    if (res.ok && res.profile) {
      ctx.coordinator.getRuntime(res.profile.id)?.updateProfileInfo(res.profile)
    }
    return res
  })
  ipcMain.handle(IPC_CHANNELS.PROFILE_REORDER, (event, input: ReorderProfilesInput) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.profileManager.reorderProfiles(input)
  })
  ipcMain.handle(
    IPC_CHANNELS.PROFILE_SET_GAME_ENTRY,
    (event, input: SetProfileGameEntryInput) => {
      if (!ctx.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      const res = ctx.profileManager.setProfileGameEntry(input)
      if (res.ok && res.profile) {
        ctx.coordinator
          .getRuntime(res.profile.id)
          ?.updateProfileInfo(res.profile, { navigateIfEntryChanged: true })
      }
      return res
    },
  )
  ipcMain.handle(IPC_CHANNELS.PROFILE_DELETE, async (event, id: string) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    const res = await ctx.profileManager.deleteProfile(id)
    if (res.ok) {
      const primaryDock = ctx.coordinator.getPrimaryRuntime()?.windowDockManager as
        | { removePlacement?: (windowKey: string) => unknown }
        | undefined
      primaryDock?.removePlacement?.(`profile:${id}`)
    }
    return res
  })
  ipcMain.handle(IPC_CHANNELS.PROFILE_OPEN, (event, id: string) => {
    if (!ctx.isShellSender(event.sender)) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.coordinator.openProfile(id)
  })
  ipcMain.handle(IPC_CHANNELS.PROFILE_SWITCH, (event, id: string) => {
    const shellRuntime = ctx.resolveShellRuntime(event.sender)
    if (!shellRuntime) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    return ctx.coordinator.switchProfile(id, shellRuntime)
  })
  ipcMain.handle(IPC_CHANNELS.PROFILE_HIBERNATE, (event, id: string) => {
    const shellRuntime = ctx.resolveShellRuntime(event.sender)
    if (!shellRuntime) {
      return { ok: false, error: 'Unauthorized IPC sender' }
    }
    if (!ctx.coordinator.hibernateProfile) {
      return { ok: false, error: 'Hibernate unsupported' }
    }
    return ctx.coordinator.hibernateProfile(id, shellRuntime)
  })
  ipcMain.handle(
    IPC_CHANNELS.PROFILE_CLEAR_SESSION,
    (event, input: ClearProfileSessionInput) => {
      if (!ctx.isShellSender(event.sender)) {
        return {
          ok: false,
          profileId: input?.profileId ?? '',
          error: 'Unauthorized IPC sender',
        }
      }
      if (!ctx.dataManagementService) {
        return { ok: false, profileId: input.profileId, error: 'DataManagementService unavailable' }
      }
      return ctx.dataManagementService.clearProfileSession(input)
    },
  )
}
