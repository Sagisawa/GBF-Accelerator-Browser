<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Eraser,
  ExternalLink,
  GripVertical,
  Moon,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next'
import {
  DEFAULT_PROFILE_NAME,
  PROFILE_PRESET_COLORS,
  type GameEntryId,
  type ProfileInfo,
  type WindowDockSide,
} from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import { formatPanelFontScalePercent } from '../utils/panelFontScale'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCheckbox from '../components/ui/UiCheckbox.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'

const store = useShellStore()
const { t } = useI18n()

type AccountEntryChoice = 'inherit' | GameEntryId

const dockSideOptions = computed<ReadonlyArray<{ value: WindowDockSide; label: string }>>(() => [
  { value: 'none', label: t('settings.window.dockFree') },
  { value: 'left', label: t('settings.window.dockLeft') },
  { value: 'right', label: t('settings.window.dockRight') },
])

const entryChoiceOptions = computed<ReadonlyArray<{ value: AccountEntryChoice; label: string }>>(() => [
  { value: 'inherit', label: t('accounts.entryFollowGlobal') },
  { value: 'web', label: t('accounts.entryWeb') },
  { value: 'steam', label: t('accounts.entrySteam') },
  { value: 'gree', label: t('accounts.entryGree') },
])

function displayProfileName(profile: ProfileInfo): string {
  if (profile.isDefault && profile.name === DEFAULT_PROFILE_NAME) {
    return t('common.defaultAccount')
  }
  return profile.name
}

function isPrimaryProfile(profile: ProfileInfo): boolean {
  return typeof profile.isPrimary === 'boolean' ? profile.isPrimary : profile.isDefault
}

const panelFontScalePercent = computed(() =>
  formatPanelFontScalePercent(store.appSettings.panelFontScale),
)
const canReorder = computed(() => store.profiles.length > 1)

const newProfileName = ref('')
const newProfileColor = ref<string>(PROFILE_PRESET_COLORS[0] ?? '#38bdf8')
const editingProfileId = ref<string | null>(null)
const editProfileName = ref('')
const editProfileColor = ref('#38bdf8')
const confirmDeleteProfileId = ref<string | null>(null)
const clearSessionProfileId = ref<string | null>(null)
const clearSessionIncludeExt = ref(false)
const clearingSession = ref(false)
const profileFeedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null)

function setProfileFeedback(type: 'ok' | 'err', text: string): void {
  profileFeedback.value = { type, text }
}

function getProfileDockSide(profileId: string): WindowDockSide {
  return (
    store.dockState.placements[`profile:${profileId}`]?.dockSide ??
    store.dockState.placements[`profileWindow:${profileId}`]?.dockSide ??
    store.dockState.placements[profileId]?.dockSide ??
    store.dockState.profileWindowMode ??
    'none'
  )
}

async function handleCreateProfile(): Promise<void> {
  const name = newProfileName.value.trim()
  if (!name) {
    setProfileFeedback('err', t('accounts.errNameRequired'))
    return
  }
  const res = await store.createProfile({ name, color: newProfileColor.value })
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errCreateFailed'))
    return
  }
  newProfileName.value = ''
  setProfileFeedback('ok', t('accounts.createdMsg', { name: res.profile?.name ?? name }))
}

function startEditProfile(profile: ProfileInfo): void {
  editingProfileId.value = profile.id
  editProfileName.value = profile.name
  editProfileColor.value = profile.color
  confirmDeleteProfileId.value = null
  clearSessionProfileId.value = null
}

function cancelEditProfile(): void {
  editingProfileId.value = null
}

async function commitEditProfile(profileId: string): Promise<void> {
  const name = editProfileName.value.trim()
  if (!name) {
    setProfileFeedback('err', t('accounts.errNameEmpty'))
    return
  }
  const res = await store.renameProfile({
    id: profileId,
    name,
    color: editProfileColor.value,
  })
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errUpdateFailed'))
    return
  }
  editingProfileId.value = null
  setProfileFeedback('ok', t('accounts.updatedMsg', { name }))
}

async function handleSwitchProfile(profile: ProfileInfo): Promise<void> {
  const res = await store.switchProfile(profile.id)
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errSwitchFailed'))
  }
}

async function handleOpenProfile(profile: ProfileInfo): Promise<void> {
  const res = await store.openProfile(profile.id)
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errOpenFailed'))
  }
}

async function handleHibernateProfile(profile: ProfileInfo): Promise<void> {
  const res = await store.hibernateProfile(profile.id)
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errHibernatePrimary'))
    return
  }
  setProfileFeedback('ok', t('accounts.hibernatedMsg', { name: displayProfileName(profile) }))
}

async function handleDeleteProfile(profile: ProfileInfo): Promise<void> {
  if (profile.isDefault || profile.isRunning) return
  if (confirmDeleteProfileId.value !== profile.id) {
    confirmDeleteProfileId.value = profile.id
    return
  }
  const res = await store.deleteProfile(profile.id)
  confirmDeleteProfileId.value = null
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errDeleteFailed'))
    return
  }
  setProfileFeedback('ok', t('accounts.deletedMsg', { name: profile.name }))
}

function toggleClearSessionPrompt(profile: ProfileInfo): void {
  if (clearSessionProfileId.value === profile.id) {
    clearSessionProfileId.value = null
    return
  }
  confirmDeleteProfileId.value = null
  clearSessionIncludeExt.value = false
  clearSessionProfileId.value = profile.id
}

async function confirmClearProfileSession(profile: ProfileInfo): Promise<void> {
  if (clearingSession.value) return
  clearingSession.value = true
  try {
    const res = await store.clearProfileSession({
      profileId: profile.id,
      includeExtensionData: clearSessionIncludeExt.value,
    })
    clearSessionProfileId.value = null
    if (!res.ok) {
      setProfileFeedback('err', res.error || t('accounts.errClearSessionFailed'))
      return
    }
    setProfileFeedback('ok', t('accounts.sessionClearedMsg', { name: displayProfileName(profile) }))
  } finally {
    clearingSession.value = false
  }
}

async function handleProfileDockChange(profileId: string, dockSide: WindowDockSide): Promise<void> {
  await store.setProfileWindowDockMode({ profileId, dockSide })
}

async function handleProfileEntryChange(profileId: string, choice: AccountEntryChoice): Promise<void> {
  const res = await store.setProfileGameEntry({
    id: profileId,
    gameEntry: choice === 'inherit' ? null : choice,
  })
  if (!res.ok) {
    setProfileFeedback('err', res.error || t('accounts.errUpdateFailed'))
  }
}

const isCardLocked = computed(
  () =>
    editingProfileId.value !== null ||
    confirmDeleteProfileId.value !== null ||
    clearSessionProfileId.value !== null,
)

const orderListRef = ref<HTMLElement | null>(null)

interface AccountVisualRow {
  index: number
  top: number
  bottom: number
  midY: number
}

interface AccountDragPending {
  pointerId: number
  startX: number
  startY: number
  fromPos: number
  profileId: string
  name: string
  color: string
  captureEl: HTMLElement | null
}

interface AccountDropTarget {
  insertSlot: number
  indicatorIndex: number
  indicatorSide: 'before' | 'after'
}

const ACCOUNT_DRAG_THRESHOLD_PX = 4
const reordering = ref(false)
let pendingDrag: AccountDragPending | null = null
const draggingPos = ref<number | null>(null)
const dropTarget = ref<AccountDropTarget | null>(null)
const dragGhost = ref<{
  name: string
  color: string
  x: number
  y: number
} | null>(null)

function detachDragListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onDragPointerMove)
  window.removeEventListener('pointerup', onDragPointerUp)
  window.removeEventListener('pointercancel', onDragPointerCancel)
  window.removeEventListener('blur', cancelDrag)
  window.removeEventListener('keydown', onDragKeyDown)
}

function clearDragState(): void {
  if (draggingPos.value !== null && pendingDrag?.captureEl) {
    try {
      pendingDrag.captureEl.releasePointerCapture?.(pendingDrag.pointerId)
    } catch {
      // Ignore already released capture
    }
  }
  pendingDrag = null
  draggingPos.value = null
  dropTarget.value = null
  dragGhost.value = null
  detachDragListeners()
}

function cancelDrag(): void {
  clearDragState()
}

function onDragKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    cancelDrag()
  }
}

function captureAccountRows(): AccountVisualRow[] {
  const container = orderListRef.value
  if (!container) return []
  const els = container.querySelectorAll<HTMLElement>('[data-testid="account-order-item"]')
  const rows: AccountVisualRow[] = []
  for (let i = 0; i < els.length; i += 1) {
    const rect = els[i]!.getBoundingClientRect()
    rows.push({
      index: i,
      top: rect.top,
      bottom: rect.bottom,
      midY: rect.top + rect.height / 2,
    })
  }
  return rows
}

function computeVerticalDropTarget(
  clientY: number,
  rows: readonly AccountVisualRow[],
): AccountDropTarget | null {
  if (rows.length === 0) return null
  for (const row of rows) {
    if (clientY < row.midY) {
      return {
        insertSlot: row.index,
        indicatorIndex: row.index,
        indicatorSide: 'before',
      }
    }
  }
  const last = rows[rows.length - 1]!
  return {
    insertSlot: last.index + 1,
    indicatorIndex: last.index,
    indicatorSide: 'after',
  }
}

function showDropIndicator(pos: number, side: 'before' | 'after'): boolean {
  if (draggingPos.value === null || !dropTarget.value) return false
  if (
    dropTarget.value.insertSlot === draggingPos.value ||
    dropTarget.value.insertSlot === draggingPos.value + 1
  ) {
    return false
  }
  return dropTarget.value.indicatorIndex === pos && dropTarget.value.indicatorSide === side
}

async function moveProfile(
  fromPos: number,
  toPos: number,
  options?: { focusProfileId?: string },
): Promise<void> {
  const list = store.profiles
  if (reordering.value || list.length <= 1 || isCardLocked.value) return
  if (fromPos < 0 || fromPos >= list.length || toPos < 0 || toPos >= list.length || fromPos === toPos) {
    return
  }
  const nextIds = list.map((p) => p.id)
  const [movedId] = nextIds.splice(fromPos, 1)
  if (!movedId) return
  nextIds.splice(toPos, 0, movedId)

  reordering.value = true
  try {
    const res = await store.reorderProfiles(nextIds)
    if (!res.ok) {
      setProfileFeedback('err', res.error || t('accounts.errReorderFailed'))
      return
    }
    if (options?.focusProfileId) {
      await nextTick()
      const btns =
        orderListRef.value?.querySelectorAll<HTMLButtonElement>(
          '[data-testid="account-drag-handle"]',
        ) ?? []
      for (const btn of btns) {
        if (btn.dataset.profileId === options.focusProfileId) {
          btn.focus()
          break
        }
      }
    }
  } finally {
    reordering.value = false
  }
}

function onDragPointerMove(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  if (draggingPos.value === null) {
    const dist = Math.hypot(
      event.clientX - pendingDrag.startX,
      event.clientY - pendingDrag.startY,
    )
    if (dist < ACCOUNT_DRAG_THRESHOLD_PX) return
    draggingPos.value = pendingDrag.fromPos
    try {
      pendingDrag.captureEl?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic/non-capturing environments
    }
  }

  event.preventDefault()
  dragGhost.value = {
    name: pendingDrag.name,
    color: pendingDrag.color,
    x: event.clientX,
    y: event.clientY,
  }
  dropTarget.value = computeVerticalDropTarget(event.clientY, captureAccountRows())
}

function onDragPointerUp(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const wasDragging = draggingPos.value !== null
  const fromPos = pendingDrag.fromPos
  const finalTarget = wasDragging
    ? (computeVerticalDropTarget(event.clientY, captureAccountRows()) ?? dropTarget.value)
    : null
  const total = store.profiles.length

  clearDragState()

  if (!wasDragging || !finalTarget || total <= 1 || isCardLocked.value || reordering.value) return
  const rawTarget =
    finalTarget.insertSlot > fromPos ? finalTarget.insertSlot - 1 : finalTarget.insertSlot
  const clampedPos = Math.max(0, Math.min(total - 1, rawTarget))
  if (clampedPos !== fromPos) {
    void moveProfile(fromPos, clampedPos)
  }
}

function onDragPointerCancel(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  cancelDrag()
}

function onHandlePointerDown(profile: ProfileInfo, pos: number, event: PointerEvent): void {
  if (
    event.button !== 0 ||
    (event.pointerType === 'touch' && !event.isPrimary) ||
    pendingDrag !== null ||
    reordering.value ||
    !canReorder.value ||
    isCardLocked.value
  ) {
    return
  }

  pendingDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    fromPos: pos,
    profileId: profile.id,
    name: displayProfileName(profile),
    color: profile.color,
    captureEl: (event.currentTarget as HTMLElement | null) ?? null,
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onDragPointerMove)
    window.addEventListener('pointerup', onDragPointerUp)
    window.addEventListener('pointercancel', onDragPointerCancel)
    window.addEventListener('blur', cancelDrag)
    window.addEventListener('keydown', onDragKeyDown)
  }
}

function onHandleKeyDown(profile: ProfileInfo, pos: number, event: KeyboardEvent): void {
  if (!canReorder.value || isCardLocked.value || reordering.value) return
  if (event.key === 'ArrowUp' && pos > 0) {
    event.preventDefault()
    void moveProfile(pos, pos - 1, { focusProfileId: profile.id })
  } else if (event.key === 'ArrowDown' && pos < store.profiles.length - 1) {
    event.preventDefault()
    void moveProfile(pos, pos + 1, { focusProfileId: profile.id })
  }
}

watch(isCardLocked, (locked) => {
  if (locked && pendingDrag) {
    cancelDrag()
  }
})

watch(
  () => store.profiles.map((p) => p.id).join('\0'),
  () => {
    if (pendingDrag) {
      cancelDrag()
    }
  },
)

onBeforeUnmount(() => {
  clearDragState()
})
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125">
    <UiCard>
      <UiCardHeader :title="t('accounts.title')">
        <template #icon><Users class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="neutral">{{ t('accounts.badge') }}</UiBadge>
        </template>
      </UiCardHeader>

      <div ref="orderListRef" class="flex flex-col gap-2.5">
        <div
          v-for="(p, pos) in store.profiles"
          :key="p.id"
          data-testid="account-order-item"
          class="relative"
        >
          <span
            v-if="showDropIndicator(pos, 'before')"
            data-testid="account-order-drop-indicator"
            class="absolute -top-[6px] left-2 right-2 h-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
          />

          <UiInsetPanel
            borderless
            class="px-3 py-2.5 transition-opacity"
            :class="draggingPos === pos ? 'opacity-55 ring-1 ring-sky-500/40' : ''"
          >
            <div class="flex items-stretch gap-2">
              <div
                v-if="canReorder"
                class="flex flex-col items-center justify-between w-5 shrink-0 -ml-1 py-0.5 select-none"
              >
                <button
                  type="button"
                  data-testid="account-move-up"
                  :disabled="pos === 0 || isCardLocked"
                  :title="t('accounts.moveUpTip')"
                  :aria-label="t('accounts.moveUpTip')"
                  class="w-5 h-4 rounded flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500/70"
                  :class="
                    pos === 0 || isCardLocked
                      ? 'text-label-tertiary opacity-35 cursor-not-allowed'
                      : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-pointer'
                  "
                  @click="moveProfile(pos, pos - 1)"
                >
                  <ChevronUp class="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  data-testid="account-drag-handle"
                  :data-profile-id="p.id"
                  :disabled="isCardLocked"
                  :title="t('accounts.dragSortTip')"
                  :aria-label="t('accounts.dragSortTip')"
                  class="w-5 h-5 rounded flex items-center justify-center touch-none select-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500/70"
                  :class="
                    isCardLocked
                      ? 'text-label-tertiary opacity-35 cursor-not-allowed'
                      : draggingPos === pos
                        ? 'text-sys-blue cursor-grabbing'
                        : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-grab'
                  "
                  @pointerdown="onHandlePointerDown(p, pos, $event)"
                  @keydown="onHandleKeyDown(p, pos, $event)"
                >
                  <GripVertical class="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  data-testid="account-move-down"
                  :disabled="pos === store.profiles.length - 1 || isCardLocked"
                  :title="t('accounts.moveDownTip')"
                  :aria-label="t('accounts.moveDownTip')"
                  class="w-5 h-4 rounded flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500/70"
                  :class="
                    pos === store.profiles.length - 1 || isCardLocked
                      ? 'text-label-tertiary opacity-35 cursor-not-allowed'
                      : 'text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-pointer'
                  "
                  @click="moveProfile(pos, pos + 1)"
                >
                  <ChevronDown class="w-3.5 h-3.5" />
                </button>
              </div>

              <div class="flex-1 min-w-0 flex flex-col gap-2.5">
                <template v-if="editingProfileId === p.id">
                  <UiCompoundField>
                    <input
                      v-model="editProfileName"
                      type="text"
                      maxlength="24"
                      class="flex-1 min-w-0 px-2 py-0.5 text-fs-12"
                      @keydown.enter="commitEditProfile(p.id)"
                      @keydown.esc="cancelEditProfile"
                    />
                    <UiButton size="xs" variant="primary" :title="t('common.save')" @click="commitEditProfile(p.id)">
                      <template #icon><Check class="w-3.5 h-3.5" /></template>
                    </UiButton>
                    <UiButton size="xs" variant="desktop" :title="t('common.cancel')" @click="cancelEditProfile">
                      <template #icon><X class="w-3.5 h-3.5" /></template>
                    </UiButton>
                  </UiCompoundField>
                  <div class="flex items-center gap-1.5 pt-0.5">
                    <button
                      v-for="c in PROFILE_PRESET_COLORS"
                      :key="c"
                      type="button"
                      class="w-4 h-4 rounded-full border transition-transform cursor-pointer"
                      :class="editProfileColor === c ? 'ring-2 ring-sky-500 ring-offset-1 scale-110 border-white' : 'border-black/20 hover:scale-105'"
                      :style="{ backgroundColor: c }"
                      @click="editProfileColor = c"
                    />
                  </div>
                </template>

                <template v-else>
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5 min-w-[110px] flex-1">
                      <span
                        class="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/15"
                        :style="{ backgroundColor: p.color }"
                      />
                      <span class="text-fs-13 font-semibold text-label-primary truncate max-w-full">{{ displayProfileName(p) }}</span>
                      <UiBadge
                        v-if="pos === 0 && canReorder"
                        variant="neutral"
                        data-testid="account-startup-badge"
                        class="!bg-sky-500/5 !text-sys-blue !border-sky-500/30"
                      >{{ t('accounts.startupBadge') }}</UiBadge>
                      <UiBadge v-if="p.gameEntry" variant="neutral" mono>
                        {{
                          p.gameEntry === 'steam'
                            ? t('accounts.entryBadgeSteam')
                            : p.gameEntry === 'gree'
                              ? t('accounts.entryBadgeGree')
                              : t('accounts.entryBadgeWeb')
                        }}
                      </UiBadge>
                      <UiBadge v-if="p.id === store.layout.profileId" variant="blue" dot>{{ t('accounts.currentBadge') }}</UiBadge>
                      <UiBadge v-else-if="p.isRunning" variant="green" dot pulse>{{ t('accounts.runningBadge') }}</UiBadge>
                      <UiBadge v-else-if="p.isHibernated" variant="amber">{{ t('accounts.hibernatedBadge') }}</UiBadge>
                    </div>

                    <div class="flex items-center gap-1 shrink-0 ml-auto">
                      <button
                        type="button"
                        data-testid="account-clear-session-btn"
                        class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-sys-amber hover:bg-amber-500/10 transition-colors cursor-pointer"
                        :title="t('accounts.clearSessionTip')"
                        @click="toggleClearSessionPrompt(p)"
                      >
                        <Eraser class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        data-testid="account-edit-btn"
                        class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 transition-colors cursor-pointer"
                        :title="t('accounts.renameTip')"
                        @click="startEditProfile(p)"
                      >
                        <Edit3 class="w-3.5 h-3.5" />
                      </button>
                      <UiButton
                        v-if="confirmDeleteProfileId === p.id"
                        size="xs"
                        variant="danger"
                        @click="handleDeleteProfile(p)"
                      >
                        {{ t('accounts.confirmDelete') }}
                      </UiButton>
                      <UiButton
                        v-if="confirmDeleteProfileId === p.id"
                        size="xs"
                        variant="desktop"
                        @click="confirmDeleteProfileId = null"
                      >
                        {{ t('common.cancel') }}
                      </UiButton>
                      <button
                        v-else
                        type="button"
                        data-testid="account-delete-btn"
                        :disabled="p.isDefault || p.isRunning"
                        class="w-6 h-6 rounded-lg flex items-center justify-center transition-colors"
                        :class="
                          p.isDefault || p.isRunning
                            ? 'text-label-tertiary opacity-40 cursor-not-allowed'
                            : 'text-label-tertiary hover:text-sys-red hover:bg-sys-redBg cursor-pointer'
                        "
                        :title="
                          p.isDefault
                            ? t('accounts.protectedDefaultTip')
                            : p.isRunning
                              ? t('accounts.closeWindowBeforeDeleteTip')
                              : t('accounts.deleteTip')
                        "
                        @click="handleDeleteProfile(p)"
                      >
                        <Trash2 class="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div
                    v-if="p.id !== store.layout.profileId || !isPrimaryProfile(p)"
                    class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-fs-11"
                  >
                    <div v-if="p.id !== store.layout.profileId" class="flex flex-wrap items-center gap-1.5">
                      <UiButton
                        size="xs"
                        variant="desktop"
                        @click="handleSwitchProfile(p)"
                      >
                        <template #icon><ArrowLeftRight class="w-3 h-3" /></template>
                        {{ p.isRunning ? t('accounts.focusBtn') : t('accounts.switchBtn') }}
                      </UiButton>
                      <UiButton
                        size="xs"
                        variant="desktop"
                        @click="handleOpenProfile(p)"
                      >
                        <template #icon><ExternalLink class="w-3 h-3 text-sys-blue" /></template>
                        {{ p.isRunning ? t('accounts.wakeBtn') : t('accounts.newWindowBtn') }}
                      </UiButton>
                      <UiButton
                        v-if="!isPrimaryProfile(p) && p.isRunning"
                        data-testid="account-hibernate-btn"
                        size="xs"
                        variant="desktop"
                        :title="t('accounts.hibernateTip')"
                        @click="handleHibernateProfile(p)"
                      >
                        <template #icon><Moon class="w-3 h-3 text-sys-amber" /></template>
                        {{ t('accounts.hibernateBtn') }}
                      </UiButton>
                    </div>

                    <UiSegmentedControl
                      v-if="!isPrimaryProfile(p)"
                      data-testid="account-dock-control"
                      class="max-w-full ml-auto"
                      size="xs"
                      :model-value="getProfileDockSide(p.id)"
                      :options="dockSideOptions"
                      @update:model-value="handleProfileDockChange(p.id, $event as WindowDockSide)"
                    />
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-fs-11">
                    <span class="text-label-tertiary shrink-0">{{ t('accounts.entryLabel') }}</span>
                    <UiSegmentedControl
                      class="max-w-full ml-auto"
                      size="xs"
                      :model-value="p.gameEntry ?? 'inherit'"
                      :options="entryChoiceOptions"
                      @update:model-value="handleProfileEntryChange(p.id, $event as AccountEntryChoice)"
                    />
                  </div>

                  <UiInsetPanel
                    v-if="clearSessionProfileId === p.id"
                    tone="amber"
                    class="flex flex-col gap-2 text-fs-115 animate-fade-soft"
                  >
                    <div class="font-semibold">
                      {{ t('accounts.clearSessionConfirmTitle', { name: displayProfileName(p) }) }}
                    </div>
                    <p class="opacity-90 leading-snug">
                      {{ t('accounts.clearSessionConfirmDesc') }}
                    </p>
                    <UiCheckbox v-model="clearSessionIncludeExt" tone="amber">
                      {{ t('accounts.clearSessionIncludeExtOption') }}
                    </UiCheckbox>
                    <div class="flex items-center justify-end gap-2">
                      <UiButton size="xs" variant="desktop" @click="clearSessionProfileId = null">
                        {{ t('common.cancel') }}
                      </UiButton>
                      <UiButton
                        size="xs"
                        variant="danger"
                        :disabled="clearingSession"
                        @click="confirmClearProfileSession(p)"
                      >
                        {{ t('accounts.clearSessionConfirmBtn') }}
                      </UiButton>
                    </div>
                  </UiInsetPanel>
                </template>
              </div>
            </div>
          </UiInsetPanel>

          <span
            v-if="showDropIndicator(pos, 'after')"
            data-testid="account-order-drop-indicator"
            class="absolute -bottom-[6px] left-2 right-2 h-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
          />
        </div>
      </div>

      <Teleport to="body">
        <div
          v-if="dragGhost"
          data-testid="account-drag-ghost"
          :data-panel-font-scale="panelFontScalePercent"
          class="panel-font-scope fixed left-0 top-0 z-50 pointer-events-none inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-fs-12 font-semibold border border-sky-500/50 bg-white/95 dark:bg-slate-800/95 text-label-primary shadow-md"
          :style="{
            transform: `translate3d(${Math.round(dragGhost.x + 10)}px, ${Math.round(dragGhost.y - 14)}px, 0)`,
          }"
        >
          <span
            class="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/15"
            :style="{ backgroundColor: dragGhost.color }"
          />
          <span class="max-w-[140px] truncate">{{ dragGhost.name }}</span>
        </div>
      </Teleport>

      <div class="hairline-t pt-3 flex flex-col gap-2.5">
        <UiCompoundField>
          <input
            v-model="newProfileName"
            type="text"
            maxlength="24"
            :placeholder="t('accounts.newNamePlaceholder')"
            class="flex-1 min-w-0 px-2.5 py-1 text-fs-12"
            @keydown.enter="handleCreateProfile"
          />
          <UiButton variant="primary" size="xs" class="shrink-0 whitespace-nowrap" @click="handleCreateProfile">
            <template #icon><Plus class="w-3.5 h-3.5" /></template>
            {{ t('accounts.createBtn') }}
          </UiButton>
        </UiCompoundField>

        <div class="flex flex-wrap items-center gap-1.5 px-0.5">
          <span class="text-fs-11 text-label-tertiary">{{ t('accounts.colorLabel') }}</span>
          <button
            v-for="c in PROFILE_PRESET_COLORS"
            :key="c"
            type="button"
            class="w-4 h-4 rounded-full border transition-transform cursor-pointer"
            :class="newProfileColor === c ? 'ring-2 ring-sky-500 ring-offset-1 scale-110 border-white' : 'border-black/20 hover:scale-105'"
            :style="{ backgroundColor: c }"
            @click="newProfileColor = c"
          />
        </div>
      </div>

      <UiInsetPanel
        v-if="profileFeedback"
        :tone="profileFeedback.type === 'err' ? 'rose' : 'sky'"
        class="text-fs-12 animate-fade-soft"
      >
        {{ profileFeedback.text }}
      </UiInsetPanel>
    </UiCard>
  </div>
</template>
