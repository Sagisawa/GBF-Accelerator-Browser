import type { MenuItemConstructorOptions } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { DEFAULT_PROFILE_NAME, type WindowDockSide } from '@shared/types'
import type { ProfileRuntime } from '../profileRuntime'
import { createToolbarMenuIconHelpers } from '../toolbarMenuIcons'
import type { IpcContext } from './context'
import { handleTypedIpc } from './typedRegister'

export function buildProfileMenuTemplate(
  ctx: IpcContext,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const layout = runtime.windowManager.getLayoutState()
  const { menuIcon, dotIcon } = createToolbarMenuIconHelpers(
    ctx.appSettingsManager?.getSettings?.()?.theme,
  )
  const profiles = ctx.profileManager.listProfiles()
  const dockState = ctx.coordinator.getEffectiveDockState(runtime)
  const displayName = (p: { isDefault: boolean; name: string }) =>
    p.isDefault && p.name === DEFAULT_PROFILE_NAME ? ctx.t('common.defaultAccount') : p.name

  const template: MenuItemConstructorOptions[] = profiles.map((p) => {
    const name = displayName(p)
    if (p.id === layout.profileId) {
      return {
        label: ctx.t('menus.profileMenu.currentSuffix', { name }),
        ...dotIcon(p.color),
        enabled: false,
      }
    }
    return {
      label: p.isRunning
        ? ctx.t('menus.profileMenu.focusSuffix', { name })
        : ctx.t('menus.profileMenu.switchPrefix', { name }),
      ...dotIcon(p.color),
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
        ...menuIcon('external-window'),
        submenu: inactiveOthers.map((p) => ({
          label: displayName(p),
          ...dotIcon(p.color),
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
        ...menuIcon('dock', currentSide !== 'none' ? 'accent' : 'default'),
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
      ...menuIcon('users'),
      click: () => {
        runtime.windowManager.setActiveTab('accounts')
      },
    },
  )

  return template
}

const unauthorizedProfileAction = () => ({ ok: false, error: 'Unauthorized IPC sender' })

export function registerProfileIpc(ctx: IpcContext): void {
  handleTypedIpc(ctx, IPC_CHANNELS.PROFILE_LIST, () => ctx.profileManager.listProfiles())
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_CREATE,
    (event, input) => {
      const res = ctx.profileManager.createProfile(input)
      if (
        res.ok &&
        res.profile &&
        (input?.dockSide === 'none' || input?.dockSide === 'left' || input?.dockSide === 'right')
      ) {
        const dockState = ctx.coordinator.setProfileDockMode(
          { profileId: res.profile.id, dockSide: input.dockSide },
          ctx.resolveShellRuntime(event.sender),
        )
        return dockState ? { ...res, dockState } : res
      }
      return res
    },
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_RENAME,
    (_event, input) => {
      const res = ctx.profileManager.renameProfile(input)
      if (res.ok && res.profile) {
        ctx.coordinator.getRuntime(res.profile.id)?.updateProfileInfo(res.profile)
      }
      return res
    },
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_REORDER,
    (_event, input) => ctx.profileManager.reorderProfiles(input),
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_SET_GAME_ENTRY,
    (_event, input) => {
      const res = ctx.profileManager.setProfileGameEntry(input)
      if (res.ok && res.profile) {
        ctx.coordinator
          .getRuntime(res.profile.id)
          ?.updateProfileInfo(res.profile, { navigateIfEntryChanged: true })
      }
      return res
    },
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_DELETE,
    async (_event, id) => {
      const res = await ctx.profileManager.deleteProfile(id)
      if (res.ok) {
        const primaryDock = ctx.coordinator.getPrimaryRuntime()?.windowDockManager as
          | { removePlacement?: (windowKey: string) => unknown }
          | undefined
        primaryDock?.removePlacement?.(`profile:${id}`)
      }
      return res
    },
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_OPEN,
    (_event, id) => ctx.coordinator.openProfile(id),
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_SWITCH,
    (event, id) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return unauthorizedProfileAction()
      }
      return ctx.coordinator.switchProfile(id, shellRuntime)
    },
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_HIBERNATE,
    (event, id) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return unauthorizedProfileAction()
      }
      if (!ctx.coordinator.hibernateProfile) {
        return { ok: false, error: 'Hibernate unsupported' }
      }
      return ctx.coordinator.hibernateProfile(id, shellRuntime)
    },
    { unauthorizedReturn: unauthorizedProfileAction },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.PROFILE_CLEAR_SESSION,
    (_event, input) => {
      if (!ctx.dataManagementService) {
        return { ok: false, profileId: input.profileId, error: 'DataManagementService unavailable' }
      }
      return ctx.dataManagementService.clearProfileSession(input)
    },
    {
      unauthorizedReturn: (input) => ({
        ok: false,
        profileId: input?.profileId ?? '',
        error: 'Unauthorized IPC sender',
      }),
    },
  )
}
