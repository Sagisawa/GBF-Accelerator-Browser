import type { Ref } from 'vue'
import type {
  FloatingBallConfigPatch,
  FloatingBallCreateInput,
  FloatingBallItemPatch,
  FloatingBallNavigateResult,
  FloatingBallSaveResult,
  FloatingBallSetIconImageOptions,
  FloatingBallSetIconImageResult,
  FloatingBallState,
} from '@shared/floatingBall'

export interface FloatingBallActionsContext {
  floatingBallState: Ref<FloatingBallState>
}

/**
 * Floating-ball CRUD, target URL capture/navigation, and toolbar menu actions.
 */
export function createFloatingBallActions(ctx: FloatingBallActionsContext) {
  const { floatingBallState } = ctx

  async function updateFloatingBallConfig(patch: FloatingBallConfigPatch): Promise<FloatingBallState> {
    const plainPatch: FloatingBallConfigPatch = {
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.reloadOnSameUrl !== undefined
        ? { reloadOnSameUrl: Boolean(patch.reloadOnSameUrl) }
        : {}),
    }
    const next = await window.gbfShell.updateFloatingBallConfig(plainPatch)
    floatingBallState.value = next
    return next
  }

  async function setFloatingBallEnabled(enabled: boolean): Promise<FloatingBallState> {
    return updateFloatingBallConfig({ enabled: Boolean(enabled) })
  }

  async function setFloatingBallReloadOnSameUrl(enabled: boolean): Promise<FloatingBallState> {
    return updateFloatingBallConfig({ reloadOnSameUrl: Boolean(enabled) })
  }

  async function addFloatingBall(input?: FloatingBallCreateInput): Promise<FloatingBallState> {
    const plainInput: FloatingBallCreateInput | undefined = input
      ? {
          ...(input.name !== undefined ? { name: String(input.name) } : {}),
          ...(input.displayMode !== undefined ? { displayMode: input.displayMode } : {}),
          ...(input.color !== undefined ? { color: String(input.color) } : {}),
          ...(input.opacity !== undefined ? { opacity: Number(input.opacity) } : {}),
          ...(input.size !== undefined ? { size: Number(input.size) } : {}),
          ...(input.icon !== undefined ? { icon: input.icon } : {}),
          ...(input.iconText !== undefined ? { iconText: String(input.iconText) } : {}),
          ...(input.keymap !== undefined ? { keymap: String(input.keymap) } : {}),
          ...(input.position !== undefined ? { position: { ...input.position } } : {}),
        }
      : undefined
    const next = await window.gbfShell.addFloatingBall(plainInput)
    floatingBallState.value = next
    return next
  }

  async function updateFloatingBall(
    ballId: string,
    patch: FloatingBallItemPatch,
  ): Promise<FloatingBallState> {
    const plainPatch: FloatingBallItemPatch = {
      ...(patch.name !== undefined ? { name: String(patch.name) } : {}),
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.displayMode !== undefined ? { displayMode: patch.displayMode } : {}),
      ...(patch.color !== undefined ? { color: String(patch.color) } : {}),
      ...(patch.opacity !== undefined ? { opacity: Number(patch.opacity) } : {}),
      ...(patch.size !== undefined ? { size: Number(patch.size) } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      ...(patch.iconText !== undefined ? { iconText: String(patch.iconText) } : {}),
      ...(patch.iconImage === '' ? { iconImage: '' as const } : {}),
      ...(patch.keymap !== undefined ? { keymap: String(patch.keymap) } : {}),
    }
    const next = await window.gbfShell.updateFloatingBall(String(ballId), plainPatch)
    floatingBallState.value = next
    return next
  }

  async function setFloatingBallIconImage(
    ballId: string,
    imageBytes: Uint8Array,
    options?: FloatingBallSetIconImageOptions,
  ): Promise<FloatingBallSetIconImageResult> {
    const res =
      options?.preserveAspect === true
        ? await window.gbfShell.setFloatingBallIconImage(String(ballId), imageBytes, {
            preserveAspect: true,
          })
        : await window.gbfShell.setFloatingBallIconImage(String(ballId), imageBytes)
    if (res?.state) {
      floatingBallState.value = res.state
    }
    return res
  }

  async function removeFloatingBall(ballId: string): Promise<FloatingBallState> {
    const next = await window.gbfShell.removeFloatingBall(String(ballId))
    floatingBallState.value = next
    return next
  }

  async function saveCurrentFloatingBallUrl(ballId: string): Promise<FloatingBallSaveResult> {
    const res = await window.gbfShell.saveCurrentFloatingBallUrl(String(ballId))
    floatingBallState.value = res.state
    return res
  }

  async function navigateFloatingBall(ballId: string): Promise<FloatingBallNavigateResult> {
    return window.gbfShell.navigateFloatingBall(String(ballId))
  }

  async function clearFloatingBallUrl(ballId: string): Promise<FloatingBallState> {
    const next = await window.gbfShell.clearFloatingBallUrl(String(ballId))
    floatingBallState.value = next
    return next
  }

  async function resetFloatingBallPosition(ballId: string): Promise<FloatingBallState> {
    const next = await window.gbfShell.resetFloatingBallPosition(String(ballId))
    floatingBallState.value = next
    return next
  }

  async function popupFloatingBallToolbarContextMenu(
    ballId: string,
    anchorX?: number,
  ): Promise<void> {
    await window.gbfShell?.popupFloatingBallToolbarContextMenu?.(String(ballId), anchorX)
  }

  async function popupFloatingBallToolbarOverflowMenu(
    ballIds: readonly string[],
    anchorX?: number,
  ): Promise<void> {
    await window.gbfShell?.popupFloatingBallToolbarOverflowMenu?.(
      ballIds.map((id) => String(id)),
      anchorX,
    )
  }

  return {
    setFloatingBallEnabled,
    setFloatingBallReloadOnSameUrl,
    addFloatingBall,
    updateFloatingBall,
    setFloatingBallIconImage,
    removeFloatingBall,
    saveCurrentFloatingBallUrl,
    navigateFloatingBall,
    clearFloatingBallUrl,
    resetFloatingBallPosition,
    popupFloatingBallToolbarContextMenu,
    popupFloatingBallToolbarOverflowMenu,
  }
}
