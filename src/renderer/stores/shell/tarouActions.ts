import type { Ref } from 'vue'
import type {
  LayoutState,
  TarouHostStatus,
  TarouMenuActionId,
  TarouViewTarget,
} from '@shared/types'

export interface TarouActionsContext {
  tarouStatus: Ref<TarouHostStatus>
  layout: Ref<LayoutState>
}

/**
 * Tarou preset actions. They only touch host IPC and the two refs handed in, so the
 * generic shell store stays free of Tarou-specific branching.
 */
export function createTarouActions(ctx: TarouActionsContext) {
  const { tarouStatus, layout } = ctx

  async function selectTarouDir(): Promise<void> {
    const res = await window.gbfShell.selectTarouDir()
    tarouStatus.value = res.status
  }

  async function setTarouEnabled(enabled: boolean): Promise<void> {
    tarouStatus.value = await window.gbfShell.setTarouEnabled(enabled)
  }

  async function setTarouSoundEnabled(enabled: boolean): Promise<void> {
    tarouStatus.value = await window.gbfShell.setTarouSoundEnabled(Boolean(enabled))
  }

  async function toggleTarouSound(): Promise<void> {
    await setTarouSoundEnabled(!tarouStatus.value.soundEnabled)
  }

  async function setTarouAutoScaleEnabled(enabled: boolean): Promise<void> {
    tarouStatus.value = await window.gbfShell.setTarouAutoScaleEnabled(Boolean(enabled))
  }

  async function reloadTarou(): Promise<void> {
    tarouStatus.value = await window.gbfShell.reloadTarou()
  }

  async function openTarouView(target: TarouViewTarget): Promise<void> {
    await window.gbfShell.openTarouView(target)
  }

  async function setTarouManageOpen(open: boolean): Promise<void> {
    layout.value = await window.gbfShell.setTarouManageOpen(open)
  }

  async function toggleTarouManage(): Promise<void> {
    await setTarouManageOpen(!layout.value.tarouManageOpen)
  }

  async function openTarouActionMenu(
    items: Array<{ id: TarouMenuActionId; label: string }>,
    anchor: { left: number; top: number; right: number; bottom: number },
    theme: 'light' | 'dark',
  ): Promise<void> {
    await window.gbfShell?.openTarouActionMenu?.(items, anchor, theme)
  }

  return {
    selectTarouDir,
    setTarouEnabled,
    setTarouSoundEnabled,
    toggleTarouSound,
    setTarouAutoScaleEnabled,
    reloadTarou,
    openTarouView,
    setTarouManageOpen,
    toggleTarouManage,
    openTarouActionMenu,
  }
}
