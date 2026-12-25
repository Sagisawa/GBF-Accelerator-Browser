<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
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
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next'
import {
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_NAME,
  MAX_PROFILE_NAME_LEN,
  type ProfileInfo,
  type WindowDockSide,
} from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCheckbox from '../components/ui/UiCheckbox.vue'
import UiConfirmAction from '../components/ui/UiConfirmAction.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import AccountColorPicker from './accounts/AccountColorPicker.vue'
import AccountCreatorPanel, {
  type AccountCreateSubmitPayload,
  type AccountEntryChoice,
} from './accounts/AccountCreatorPanel.vue'
import { pickNextUnusedProfileColor } from './accounts/profileColor'

const store = useShellStore()
const { t } = useI18n()

const dockSideOptions = computed<ReadonlyArray<{ value: WindowDockSide; label: string }>>(() => [
  { value: 'none', label: t('accounts.dockFree') },
  { value: 'left', label: t('accounts.dockLeft') },
  { value: 'right', label: t('accounts.dockRight') },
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

const canReorder = computed(() => store.profiles.length > 1)

interface ProfileFeedbackState {
  type: 'ok' | 'err'
  text: string
  actionProfileId?: string
}

const creatorOpen = ref(false)
const creatorInitialColor = ref<string>(DEFAULT_PROFILE_COLOR)
const creatingProfile = ref(false)
const creatorError = ref<string | null>(null)
const openingFeedbackProfile = ref(false)
const highlightedProfileId = ref<string | null>(null)

const existingProfileNames = computed<string[]>(() => {
  const names: string[] = []
  for (const profile of store.profiles) {
    names.push(profile.name)
    const localized = displayProfileName(profile)
    if (localized !== profile.name) {
      names.push(localized)
    }
  }
  return names
})
const editingProfileId = ref<string | null>(null)
const editProfileName = ref('')
const editProfileColor = ref('#38bdf8')
const confirmDeleteProfileId = ref<string | null>(null)
const clearSessionProfileId = ref<string | null>(null)
const clearSessionIncludeExt = ref(false)
const clearingSession = ref(false)
const expandedOptionsByProfileId = ref<Record<string, boolean>>({})
const optionsPanelIdPrefix = useId()
const profileFeedback = ref<ProfileFeedbackState | null>(null)
let feedbackDismissTimer: ReturnType<typeof setTimeout> | null = null
let highlightClearTimer: ReturnType<typeof setTimeout> | null = null

const FEEDBACK_AUTODISMISS_MS = 5000
const FEEDBACK_ACTION_AUTODISMISS_MS = 9000
const PROFILE_HIGHLIGHT_DURATION_MS = 1650

function clearProfileFeedback(): void {
  if (feedbackDismissTimer !== null) {
    clearTimeout(feedbackDismissTimer)
    feedbackDismissTimer = null
  }
  profileFeedback.value = null
}

function setProfileFeedback(
  type: 'ok' | 'err',
  text: string,
  actionProfileId?: string,
): void {
  if (feedbackDismissTimer !== null) {
    clearTimeout(feedbackDismissTimer)
    feedbackDismissTimer = null
  }
  profileFeedback.value = {
    type,
    text,
    ...(actionProfileId ? { actionProfileId } : {}),
  }
  if (type === 'ok') {
    const duration = actionProfileId ? FEEDBACK_ACTION_AUTODISMISS_MS : FEEDBACK_AUTODISMISS_MS
    feedbackDismissTimer = setTimeout(() => {
      feedbackDismissTimer = null
      profileFeedback.value = null
    }, duration)
  }
}

function clearProfileHighlight(): void {
  if (highlightClearTimer !== null) {
    clearTimeout(highlightClearTimer)
    highlightClearTimer = null
  }
  highlightedProfileId.value = null
}

async function flashAndRevealProfile(profileId: string): Promise<void> {
  clearProfileHighlight()
  highlightedProfileId.value = profileId
  highlightClearTimer = setTimeout(() => {
    highlightClearTimer = null
    highlightedProfileId.value = null
  }, PROFILE_HIGHLIGHT_DURATION_MS)

  await nextTick()
  const items = orderListRef.value?.querySelectorAll<HTMLElement>(ORDER_ITEM_SELECTOR) ?? []
  for (const el of items) {
    if (el.dataset.profileId === profileId) {
      el.scrollIntoView?.({
        block: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      })
      break
    }
  }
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

function openCreator(): void {
  if (creatingProfile.value) return
  editingProfileId.value = null
  confirmDeleteProfileId.value = null
  clearSessionProfileId.value = null
  creatorError.value = null
  creatorInitialColor.value = pickNextUnusedProfileColor(store.profiles)
  creatorOpen.value = true
}

function closeCreator(): void {
  if (creatingProfile.value) return
  creatorError.value = null
  creatorOpen.value = false
}

async function handleCreatorSubmit(payload: AccountCreateSubmitPayload): Promise<void> {
  if (creatingProfile.value) return
  const name = payload.name.trim()
  if (!name) {
    creatorError.value = t('accounts.errNameRequired')
    return
  }

  creatorError.value = null
  creatingProfile.value = true
  try {
    const res = await store.createProfile({
      name,
      color: payload.color,
      ...(payload.gameEntry !== undefined ? { gameEntry: payload.gameEntry } : {}),
      dockSide: payload.dockSide,
    })
    if (!res.ok) {
      creatorError.value = res.error || t('accounts.errCreateFailed')
      return
    }

    const createdProfile = res.profile
    const createdName = createdProfile?.name ?? name
    creatorOpen.value = false

    if (createdProfile) {
      void flashAndRevealProfile(createdProfile.id)
    }

    if (payload.openAfterCreate && createdProfile) {
      const openRes = await store.openProfile(createdProfile.id)
      if (!openRes.ok) {
        setProfileFeedback('err', openRes.error || t('accounts.errOpenFailed'))
        return
      }
      setProfileFeedback('ok', t('accounts.createdAndOpenedMsg', { name: createdName }))
      return
    }

    setProfileFeedback(
      'ok',
      t('accounts.createdMsg', { name: createdName }),
      createdProfile?.id,
    )
  } catch (err) {
    creatorError.value =
      err instanceof Error ? err.message : t('accounts.errCreateFailed')
  } finally {
    creatingProfile.value = false
  }
}

const canOpenFeedbackProfile = computed(() => {
  const fb = profileFeedback.value
  if (!fb || fb.type !== 'ok' || !fb.actionProfileId) return false
  const target = store.profiles.find((item) => item.id === fb.actionProfileId)
  return Boolean(target && !target.isRunning && target.id !== store.layout.profileId)
})

async function handleOpenCreatedProfile(profileId: string): Promise<void> {
  if (openingFeedbackProfile.value) return
  if (feedbackDismissTimer !== null) {
    clearTimeout(feedbackDismissTimer)
    feedbackDismissTimer = null
  }
  openingFeedbackProfile.value = true
  try {
    const res = await store.openProfile(profileId)
    if (!res.ok) {
      setProfileFeedback('err', res.error || t('accounts.errOpenFailed'))
      return
    }
    clearProfileFeedback()
  } catch (err) {
    setProfileFeedback(
      'err',
      err instanceof Error ? err.message : t('accounts.errOpenFailed'),
    )
  } finally {
    openingFeedbackProfile.value = false
  }
}

function startEditProfile(profile: ProfileInfo): void {
  if (!creatingProfile.value) {
    creatorOpen.value = false
  }
  editingProfileId.value = profile.id
  editProfileName.value = profile.name
  editProfileColor.value = profile.color
  confirmDeleteProfileId.value = null
  clearSessionProfileId.value = null
}

function cancelEditProfile(): void {
  editingProfileId.value = null
}

function onEditNameKeyDown(profileId: string, event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') {
    event.preventDefault()
    void commitEditProfile(profileId)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    cancelEditProfile()
  }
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

function requestDeleteProfile(profile: ProfileInfo): void {
  if (profile.isDefault || profile.isRunning) return
  clearSessionProfileId.value = null
  const opening = confirmDeleteProfileId.value !== profile.id
  confirmDeleteProfileId.value = opening ? profile.id : null
  if (opening) {
    closeProfileOptions(profile.id)
  }
}

async function confirmDeleteProfile(profile: ProfileInfo): Promise<void> {
  if (profile.isDefault || profile.isRunning) return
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
  closeProfileOptions(profile.id)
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

function isProfileOptionsOpen(profileId: string): boolean {
  return Boolean(expandedOptionsByProfileId.value[profileId])
}

function closeProfileOptions(profileId: string): void {
  if (!expandedOptionsByProfileId.value[profileId]) return
  const next = { ...expandedOptionsByProfileId.value }
  delete next[profileId]
  expandedOptionsByProfileId.value = next
}

function toggleProfileOptions(profileId: string): void {
  if (expandedOptionsByProfileId.value[profileId]) {
    closeProfileOptions(profileId)
    return
  }
  expandedOptionsByProfileId.value = {
    ...expandedOptionsByProfileId.value,
    [profileId]: true,
  }
}

function profileOptionsPanelId(profileId: string): string {
  return `${optionsPanelIdPrefix}-options-${profileId}`
}

function formatProfileEntryLabel(p: ProfileInfo): string {
  if (p.gameEntry === 'steam') return t('accounts.entryBadgeSteam')
  if (p.gameEntry === 'gree') return t('accounts.entryBadgeGree')
  if (p.gameEntry === 'web') return t('accounts.entryBadgeWeb')
  return t('accounts.entryFollowGlobal')
}

function formatProfileDockLabel(p: ProfileInfo): string {
  const side = getProfileDockSide(p.id)
  if (side === 'left') return t('accounts.dockLeft')
  if (side === 'right') return t('accounts.dockRight')
  return t('accounts.dockFree')
}

function formatProfileOptionsAriaLabel(p: ProfileInfo): string {
  const entry = formatProfileEntryLabel(p)
  if (isPrimaryProfile(p)) {
    return `${t('accounts.entryFieldLabel')}: ${entry}`
  }
  return `${t('accounts.advancedOptionsTitle')}: ${entry}, ${formatProfileDockLabel(p)}`
}

function isProfileDockCustomized(p: ProfileInfo): boolean {
  return getProfileDockSide(p.id) !== 'none'
}

const isCardLocked = computed(
  () =>
    editingProfileId.value !== null ||
    confirmDeleteProfileId.value !== null ||
    clearSessionProfileId.value !== null,
)

const scrollContainerRef = ref<HTMLElement | null>(null)
const orderListRef = ref<HTMLElement | null>(null)

interface AccountBaseRow {
  index: number
  top: number
  bottom: number
  height: number
  midY: number
}

interface AccountDragPending {
  pointerId: number
  startX: number
  startY: number
  lastClientY: number
  initialScrollTop: number
  fromPos: number
  captureEl: HTMLElement | null
  baseRows: AccountBaseRow[]
  minOffsetY: number
  maxOffsetY: number
  shiftPx: number
}

const ACCOUNT_DRAG_THRESHOLD_PX = 4
const ACCOUNT_DRAG_OVERSHOOT_PX = 10
const DEFAULT_LIST_GAP_PX = 10
const ACCOUNT_FLIP_DURATION_MS = 220
const ORDER_ITEM_SELECTOR = '[data-testid="account-order-item"]'
const reordering = ref(false)
const animateFlip = ref(false)
const flipLeadProfileId = ref<string | null>(null)
let flipCleanupTimer: ReturnType<typeof setTimeout> | null = null
let pendingDrag: AccountDragPending | null = null
const draggingPos = ref<number | null>(null)
const dragTargetPos = ref<number | null>(null)
const dragOffsetY = ref(0)
const dragShiftPx = ref(0)

function clearFlipAnimation(): void {
  if (flipCleanupTimer !== null) {
    clearTimeout(flipCleanupTimer)
    flipCleanupTimer = null
  }
  const wasActive = animateFlip.value
  animateFlip.value = false
  flipLeadProfileId.value = null
  if (wasActive && orderListRef.value) {
    const items = orderListRef.value.querySelectorAll<HTMLElement>(ORDER_ITEM_SELECTOR)
    for (const el of items) {
      el.classList.remove('account-card-flip-move')
      el.style.transform = ''
      el.style.transitionDuration = ''
    }
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function captureProfileTops(): Map<string, number> {
  const tops = new Map<string, number>()
  const container = orderListRef.value
  if (!container) return tops
  const containerTop = container.getBoundingClientRect().top
  const els = container.querySelectorAll<HTMLElement>(ORDER_ITEM_SELECTOR)
  for (const el of els) {
    const id = el.dataset.profileId
    if (id) {
      tops.set(id, el.getBoundingClientRect().top - containerTop)
    }
  }
  return tops
}

function playFlipAnimation(beforeTops: Map<string, number>): void {
  const container = orderListRef.value
  if (!container || !animateFlip.value || draggingPos.value !== null) return
  const containerTop = container.getBoundingClientRect().top
  const els = container.querySelectorAll<HTMLElement>(ORDER_ITEM_SELECTOR)
  const moved: Array<{ el: HTMLElement; dy: number }> = []
  for (const el of els) {
    const id = el.dataset.profileId
    if (!id) continue
    const prevTop = beforeTops.get(id)
    if (prevTop === undefined) continue
    const currentTop = el.getBoundingClientRect().top - containerTop
    const dy = Math.round(prevTop - currentTop)
    if (dy !== 0) {
      moved.push({ el, dy })
    }
  }
  if (moved.length === 0) return
  for (const { el, dy } of moved) {
    el.classList.remove('account-card-flip-move')
    el.style.transitionDuration = '0s'
    el.style.transform = `translate3d(0, ${dy}px, 0)`
  }
  // Force a single layout reflow so the browser commits the inverted start frame.
  void container.offsetHeight
  for (const { el } of moved) {
    el.classList.add('account-card-flip-move')
    el.style.transform = ''
    el.style.transitionDuration = ''
  }
}

function triggerFlipAnimation(leadProfileId: string): void {
  clearFlipAnimation()
  animateFlip.value = true
  flipLeadProfileId.value = leadProfileId
  flipCleanupTimer = setTimeout(() => {
    flipCleanupTimer = null
    clearFlipAnimation()
  }, ACCOUNT_FLIP_DURATION_MS + 40)
}

function detachDragListeners(): void {
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', onDragPointerMove)
    window.removeEventListener('pointerup', onDragPointerUp)
    window.removeEventListener('pointercancel', onDragPointerCancel)
    window.removeEventListener('blur', cancelDrag)
    window.removeEventListener('keydown', onDragKeyDown)
  }
  scrollContainerRef.value?.removeEventListener('scroll', onContainerScrollDuringDrag)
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
  dragTargetPos.value = null
  dragOffsetY.value = 0
  dragShiftPx.value = 0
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

function captureBaseAccountRows(): AccountBaseRow[] {
  const container = orderListRef.value
  if (!container) return []
  const els = container.querySelectorAll<HTMLElement>(ORDER_ITEM_SELECTOR)
  const rows: AccountBaseRow[] = []
  for (let i = 0; i < els.length; i += 1) {
    const rect = els[i]!.getBoundingClientRect()
    rows.push({
      index: i,
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      midY: rect.top + rect.height / 2,
    })
  }
  return rows
}

function computeTargetPosFromOffset(
  fromPos: number,
  offsetY: number,
  rows: readonly AccountBaseRow[],
): number {
  const dragged = rows[fromPos]
  if (!dragged) return fromPos
  const draggedTop = dragged.top + offsetY
  const draggedBottom = dragged.bottom + offsetY

  if (offsetY < 0) {
    for (let i = 0; i < fromPos; i += 1) {
      if (draggedTop < rows[i]!.midY) {
        return i
      }
    }
    return fromPos
  }

  if (offsetY > 0) {
    for (let i = rows.length - 1; i > fromPos; i -= 1) {
      if (draggedBottom > rows[i]!.midY) {
        return i
      }
    }
    return fromPos
  }

  return fromPos
}

function syncActiveDragKinematics(clientY: number): void {
  if (!pendingDrag || draggingPos.value === null) return
  pendingDrag.lastClientY = clientY
  const currentScrollTop = scrollContainerRef.value?.scrollTop ?? 0
  const scrollDelta = currentScrollTop - pendingDrag.initialScrollTop
  const rawOffsetY = clientY - pendingDrag.startY + scrollDelta
  const clampedOffsetY = Math.max(
    pendingDrag.minOffsetY,
    Math.min(pendingDrag.maxOffsetY, rawOffsetY),
  )
  dragOffsetY.value = clampedOffsetY
  dragTargetPos.value = computeTargetPosFromOffset(
    pendingDrag.fromPos,
    clampedOffsetY,
    pendingDrag.baseRows,
  )
}

function onContainerScrollDuringDrag(): void {
  if (!pendingDrag || draggingPos.value === null) return
  syncActiveDragKinematics(pendingDrag.lastClientY)
}

function getAccountItemMotionStyle(pos: number): Record<string, string> | undefined {
  const from = draggingPos.value
  if (from === null) return undefined
  if (pos === from) {
    return {
      transform: `translate3d(0, ${Math.round(dragOffsetY.value)}px, 0) scale(1.015)`,
      zIndex: '30',
    }
  }
  const to = dragTargetPos.value ?? from
  const shift = dragShiftPx.value
  let offset = 0
  if (from < to && pos > from && pos <= to) {
    offset = -shift
  } else if (to < from && pos >= to && pos < from) {
    offset = shift
  }
  return {
    transform: `translate3d(0, ${Math.round(offset)}px, 0)`,
  }
}

async function moveProfile(
  fromPos: number,
  toPos: number,
  options?: { focusProfileId?: string; animate?: boolean },
): Promise<void> {
  const list = store.profiles
  if (reordering.value || list.length <= 1 || isCardLocked.value) return
  if (fromPos < 0 || fromPos >= list.length || toPos < 0 || toPos >= list.length || fromPos === toPos) {
    return
  }
  const previousProfiles = [...list]
  const nextProfiles = [...list]
  const [movedProfile] = nextProfiles.splice(fromPos, 1)
  if (!movedProfile) return
  nextProfiles.splice(toPos, 0, movedProfile)
  const nextIds = nextProfiles.map((p) => p.id)

  clearFlipAnimation()
  const shouldAnimate = Boolean(options?.animate) && !prefersReducedMotion()
  const beforeTops = shouldAnimate ? captureProfileTops() : null
  if (shouldAnimate) {
    triggerFlipAnimation(movedProfile.id)
  }

  // Optimistic in-place update so releasing a dragged card lands seamlessly with zero frame flash,
  // while button/keyboard moves animate smoothly via explicit FLIP without TransitionGroup
  // hijacking inline transforms during pointer drags.
  store.profiles = nextProfiles
  reordering.value = true
  try {
    const reorderPromise = store.reorderProfiles(nextIds)
    if (beforeTops) {
      void nextTick().then(() => {
        if (animateFlip.value && draggingPos.value === null) {
          playFlipAnimation(beforeTops)
        }
      })
    }
    const res = await reorderPromise
    if (!res.ok) {
      clearFlipAnimation()
      store.profiles = res.profiles ?? previousProfiles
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
  } catch (err) {
    clearFlipAnimation()
    store.profiles = previousProfiles
    setProfileFeedback(
      'err',
      err instanceof Error ? err.message : t('accounts.errReorderFailed'),
    )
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

    const baseRows = captureBaseAccountRows()
    const draggedRow = baseRows[pendingDrag.fromPos]
    const firstRow = baseRows[0]
    const lastRow = baseRows[baseRows.length - 1]
    const gapPx =
      baseRows.length >= 2
        ? Math.max(0, baseRows[1]!.top - baseRows[0]!.bottom)
        : DEFAULT_LIST_GAP_PX

    pendingDrag.baseRows = baseRows
    pendingDrag.initialScrollTop = scrollContainerRef.value?.scrollTop ?? 0
    pendingDrag.shiftPx = (draggedRow?.height ?? 0) + gapPx
    pendingDrag.minOffsetY =
      draggedRow && firstRow
        ? firstRow.top - draggedRow.top - ACCOUNT_DRAG_OVERSHOOT_PX
        : -ACCOUNT_DRAG_OVERSHOOT_PX
    pendingDrag.maxOffsetY =
      draggedRow && lastRow
        ? lastRow.bottom - draggedRow.bottom + ACCOUNT_DRAG_OVERSHOOT_PX
        : ACCOUNT_DRAG_OVERSHOOT_PX

    dragShiftPx.value = pendingDrag.shiftPx
    draggingPos.value = pendingDrag.fromPos
    scrollContainerRef.value?.addEventListener('scroll', onContainerScrollDuringDrag, {
      passive: true,
    })
    try {
      pendingDrag.captureEl?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic/non-capturing environments
    }
  }

  event.preventDefault()
  syncActiveDragKinematics(event.clientY)
}

function onDragPointerUp(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const wasDragging = draggingPos.value !== null
  const fromPos = pendingDrag.fromPos
  if (wasDragging) {
    syncActiveDragKinematics(event.clientY)
  }
  const targetPos = wasDragging ? (dragTargetPos.value ?? fromPos) : fromPos
  const total = store.profiles.length

  clearDragState()

  if (!wasDragging || total <= 1 || isCardLocked.value || reordering.value) return
  const clampedPos = Math.max(0, Math.min(total - 1, targetPos))
  if (clampedPos !== fromPos) {
    void moveProfile(fromPos, clampedPos)
  }
}

function onDragPointerCancel(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  cancelDrag()
}

function onHandlePointerDown(pos: number, event: PointerEvent): void {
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

  clearFlipAnimation()

  pendingDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastClientY: event.clientY,
    initialScrollTop: scrollContainerRef.value?.scrollTop ?? 0,
    fromPos: pos,
    captureEl: (event.currentTarget as HTMLElement | null) ?? null,
    baseRows: [],
    minOffsetY: 0,
    maxOffsetY: 0,
    shiftPx: 0,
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
    void moveProfile(pos, pos - 1, { focusProfileId: profile.id, animate: true })
  } else if (event.key === 'ArrowDown' && pos < store.profiles.length - 1) {
    event.preventDefault()
    void moveProfile(pos, pos + 1, { focusProfileId: profile.id, animate: true })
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
    const openKeys = Object.keys(expandedOptionsByProfileId.value)
    if (openKeys.length > 0) {
      const activeIds = new Set(store.profiles.map((p) => p.id))
      const stale = openKeys.filter((id) => !activeIds.has(id))
      if (stale.length > 0) {
        const next = { ...expandedOptionsByProfileId.value }
        for (const id of stale) {
          delete next[id]
        }
        expandedOptionsByProfileId.value = next
      }
    }
  },
)

onBeforeUnmount(() => {
  clearDragState()
  clearFlipAnimation()
  clearProfileFeedback()
  clearProfileHighlight()
})
</script>

<template>
  <div
    ref="scrollContainerRef"
    class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125"
  >
    <UiCard>
      <UiCardHeader :title="t('accounts.title')">
        <template #icon><Users class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="neutral">{{ t('accounts.badge') }}</UiBadge>
        </template>
        <template #actions>
          <UiButton
            data-testid="account-open-creator-btn"
            size="xs"
            variant="primary"
            class="shrink-0 whitespace-nowrap"
            :disabled="creatingProfile"
            @click="openCreator"
          >
            <template #icon>
              <Plus class="w-3.5 h-3.5" />
            </template>
            {{ t('accounts.openCreatorBtn') }}
          </UiButton>
        </template>
      </UiCardHeader>

      <UiInsetPanel
        v-if="profileFeedback"
        data-testid="account-feedback-banner"
        :tone="profileFeedback.type === 'err' ? 'rose' : 'sky'"
        class="text-fs-12 animate-fade-soft flex flex-wrap items-center justify-between gap-2"
      >
        <span class="min-w-0 flex-1 leading-snug">{{ profileFeedback.text }}</span>
        <div class="flex items-center gap-1.5 shrink-0 ml-auto">
          <UiButton
            v-if="canOpenFeedbackProfile && profileFeedback.actionProfileId"
            data-testid="account-feedback-open-btn"
            size="xs"
            variant="desktop"
            :loading="openingFeedbackProfile"
            @click="handleOpenCreatedProfile(profileFeedback.actionProfileId)"
          >
            <template #icon><ExternalLink class="w-3 h-3 text-sys-blue" /></template>
            {{ t('accounts.openNowBtn') }}
          </UiButton>
          <button
            type="button"
            data-testid="account-feedback-dismiss"
            :title="t('accounts.dismissFeedbackTip')"
            :aria-label="t('accounts.dismissFeedbackTip')"
            class="w-5 h-5 rounded-md flex items-center justify-center opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            @click="clearProfileFeedback"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </div>
      </UiInsetPanel>

      <div
        ref="orderListRef"
        data-testid="account-order-list"
        class="flex flex-col gap-2.5"
        :class="{ 'account-card-flip-active': animateFlip }"
      >
        <div
          v-for="(p, pos) in store.profiles"
          :key="p.id"
          data-testid="account-order-item"
          :data-profile-id="p.id"
          :data-dragging="draggingPos === pos ? 'true' : undefined"
          :data-highlighted="highlightedProfileId === p.id ? 'true' : undefined"
          class="relative"
          :class="[
            draggingPos !== null && draggingPos !== pos
              ? 'transition-transform duration-200 ease-fluid will-change-transform pointer-events-none'
              : draggingPos === pos
                ? 'will-change-transform select-none'
                : flipLeadProfileId === p.id
                  ? 'z-20'
                  : '',
            highlightedProfileId === p.id ? 'section-focus-flash' : '',
          ]"
          :style="getAccountItemMotionStyle(pos)"
        >
          <UiInsetPanel
            borderless
            class="group/account-card px-3 py-2.5 border transition-[border-color,box-shadow,background-color] duration-150"
            :class="
              draggingPos === pos
                ? '!bg-[var(--glass-bg-solid)] !border-sky-500/45 ring-1 ring-sky-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_14px_30px_-10px_rgba(15,23,42,0.24),0_4px_12px_-4px_rgba(14,165,233,0.2)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_18px_36px_-10px_rgba(0,0,0,0.72)]'
                : [
                    'bg-gradient-to-b from-slate-50/95 to-slate-100/75 dark:from-slate-800/80 dark:to-slate-900/60',
                    'shadow-[inset_0_1px_0_rgba(255,255,255,0.92),inset_0_-1px_0_rgba(15,23,42,0.04),0_1px_2px_rgba(15,23,42,0.06),0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_-1px_0_rgba(0,0,0,0.32),0_2px_6px_-2px_rgba(0,0,0,0.45)]',
                    p.id === store.layout.profileId
                      ? 'border-sky-500/30 dark:border-sky-400/30 hover:border-sky-500/45 dark:hover:border-sky-400/45'
                      : 'border-slate-900/[0.08] dark:border-white/[0.09] hover:border-slate-900/[0.14] dark:hover:border-white/[0.16]',
                  ]
            "
          >
            <div class="flex items-stretch gap-2.5">
              <div
                v-if="canReorder"
                class="flex flex-col items-center justify-between w-6 shrink-0 -ml-1 pr-1.5 py-0.5 select-none border-r border-slate-900/[0.07] dark:border-white/[0.08]"
              >
                <button
                  type="button"
                  data-testid="account-move-up"
                  :disabled="pos === 0 || isCardLocked"
                  :title="t('accounts.moveUpTip')"
                  :aria-label="t('accounts.moveUpTip')"
                  class="w-5 h-4 rounded flex items-center justify-center transition-[opacity,color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500/70"
                  :class="
                    draggingPos !== null
                      ? 'opacity-0 pointer-events-none'
                      : pos === 0 || isCardLocked
                        ? 'text-label-tertiary opacity-0 group-hover/account-card:opacity-25 group-focus-within/account-card:opacity-25 cursor-not-allowed'
                        : 'text-label-tertiary opacity-0 group-hover/account-card:opacity-100 group-focus-within/account-card:opacity-100 focus-visible:opacity-100 hover:text-label-primary hover:bg-slate-500/10 cursor-pointer'
                  "
                  @click="moveProfile(pos, pos - 1, { animate: true })"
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
                        : 'text-label-tertiary/80 group-hover/account-card:text-label-secondary hover:text-label-primary hover:bg-slate-500/10 cursor-grab'
                  "
                  @pointerdown="onHandlePointerDown(pos, $event)"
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
                  class="w-5 h-4 rounded flex items-center justify-center transition-[opacity,color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500/70"
                  :class="
                    draggingPos !== null
                      ? 'opacity-0 pointer-events-none'
                      : pos === store.profiles.length - 1 || isCardLocked
                        ? 'text-label-tertiary opacity-0 group-hover/account-card:opacity-25 group-focus-within/account-card:opacity-25 cursor-not-allowed'
                        : 'text-label-tertiary opacity-0 group-hover/account-card:opacity-100 group-focus-within/account-card:opacity-100 focus-visible:opacity-100 hover:text-label-primary hover:bg-slate-500/10 cursor-pointer'
                  "
                  @click="moveProfile(pos, pos + 1, { animate: true })"
                >
                  <ChevronDown class="w-3.5 h-3.5" />
                </button>
              </div>

              <div class="flex-1 min-w-0 flex flex-col justify-center gap-2">
                <template v-if="editingProfileId === p.id">
                  <UiCompoundField>
                    <input
                      v-model="editProfileName"
                      data-testid="account-edit-name-input"
                      type="text"
                      :maxlength="MAX_PROFILE_NAME_LEN"
                      class="flex-1 min-w-0 px-2 py-0.5 text-fs-12"
                      @keydown="onEditNameKeyDown(p.id, $event)"
                    />
                    <UiButton size="xs" variant="primary" :title="t('common.save')" @click="commitEditProfile(p.id)">
                      <template #icon><Check class="w-3.5 h-3.5" /></template>
                    </UiButton>
                    <UiButton size="xs" variant="desktop" :title="t('common.cancel')" @click="cancelEditProfile">
                      <template #icon><X class="w-3.5 h-3.5" /></template>
                    </UiButton>
                  </UiCompoundField>
                  <AccountColorPicker
                    v-model="editProfileColor"
                    compact
                    class="pt-0.5"
                  />
                </template>

                <template v-else>
                  <div class="flex flex-wrap items-center justify-between gap-2">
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
                      <button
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
                        @click="requestDeleteProfile(p)"
                      >
                        <Trash2 class="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <UiConfirmAction
                    :open="confirmDeleteProfileId === p.id"
                    tone="rose"
                    :description="t('accounts.deleteConfirmDesc', { name: displayProfileName(p) })"
                    :confirm-label="t('accounts.confirmDelete')"
                    confirm-variant="danger"
                    @cancel="confirmDeleteProfileId = null"
                    @confirm="confirmDeleteProfile(p)"
                  />

                  <div class="flex flex-wrap items-center gap-1.5 text-fs-11">
                    <template v-if="p.id !== store.layout.profileId">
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
                    </template>

                    <button
                      type="button"
                      data-testid="account-advanced-options"
                      :aria-expanded="isProfileOptionsOpen(p.id)"
                      :aria-controls="profileOptionsPanelId(p.id)"
                      :aria-label="formatProfileOptionsAriaLabel(p)"
                      :title="isPrimaryProfile(p) ? t('accounts.entryFieldLabel') : t('accounts.advancedOptionsTitle')"
                      class="group/options inline-flex items-center gap-1.5 max-w-full rounded-lg px-1.5 py-1 text-fs-11 leading-tight select-none cursor-pointer transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                      :class="[
                        p.id !== store.layout.profileId ? 'ml-auto' : '',
                        isProfileOptionsOpen(p.id)
                          ? 'bg-sky-500/[0.09] dark:bg-sky-400/[0.14] text-sys-blue'
                          : 'text-label-tertiary hover:text-label-primary hover:bg-slate-900/[0.045] dark:hover:bg-white/[0.07]',
                      ]"
                      @click="toggleProfileOptions(p.id)"
                    >
                      <SlidersHorizontal
                        class="w-3 h-3 shrink-0 transition-opacity duration-150"
                        :class="isProfileOptionsOpen(p.id) ? 'opacity-100' : 'opacity-70 group-hover/options:opacity-100'"
                      />
                      <template v-if="isPrimaryProfile(p)">
                        <span
                          class="truncate"
                          :class="isProfileOptionsOpen(p.id) ? 'text-sys-blue/80' : 'text-label-tertiary group-hover/options:text-label-secondary'"
                        >{{ t('accounts.entryFieldLabel') }}</span>
                        <span
                          class="w-px h-[0.85em] shrink-0"
                          :class="isProfileOptionsOpen(p.id) ? 'bg-sky-500/30' : 'bg-slate-900/15 dark:bg-white/15'"
                          aria-hidden="true"
                        />
                        <span
                          class="truncate"
                          :class="
                            isProfileOptionsOpen(p.id)
                              ? 'font-medium text-sys-blue'
                              : p.gameEntry
                                ? 'font-medium text-label-secondary group-hover/options:text-label-primary'
                                : 'text-label-secondary group-hover/options:text-label-primary'
                          "
                        >{{ formatProfileEntryLabel(p) }}</span>
                      </template>
                      <template v-else>
                        <span
                          class="truncate"
                          :class="
                            isProfileOptionsOpen(p.id)
                              ? 'font-medium text-sys-blue'
                              : p.gameEntry
                                ? 'font-medium text-label-secondary group-hover/options:text-label-primary'
                                : 'text-label-tertiary group-hover/options:text-label-secondary'
                          "
                        >{{ formatProfileEntryLabel(p) }}</span>
                        <span
                          class="w-px h-[0.85em] shrink-0"
                          :class="isProfileOptionsOpen(p.id) ? 'bg-sky-500/30' : 'bg-slate-900/15 dark:bg-white/15'"
                          aria-hidden="true"
                        />
                        <span
                          class="truncate"
                          :class="
                            isProfileOptionsOpen(p.id)
                              ? 'font-medium text-sys-blue'
                              : isProfileDockCustomized(p)
                                ? 'font-medium text-label-secondary group-hover/options:text-label-primary'
                                : 'text-label-tertiary group-hover/options:text-label-secondary'
                          "
                        >{{ formatProfileDockLabel(p) }}</span>
                      </template>
                      <ChevronDown
                        class="w-3 h-3 shrink-0 transition-transform duration-150"
                        :class="isProfileOptionsOpen(p.id) ? 'rotate-180 opacity-100' : 'opacity-65 group-hover/options:opacity-100'"
                      />
                    </button>
                  </div>

                  <div
                    v-show="isProfileOptionsOpen(p.id)"
                    :id="profileOptionsPanelId(p.id)"
                    data-testid="account-options-body"
                    class="pt-2.5 border-t border-slate-900/[0.07] dark:border-white/[0.08] flex flex-col gap-2 text-fs-11 animate-fade-soft"
                  >
                    <div
                      v-if="!isPrimaryProfile(p)"
                      class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
                    >
                      <span class="text-label-secondary font-medium shrink-0">{{ t('accounts.dockLabel') }}</span>
                      <UiSegmentedControl
                        data-testid="account-dock-control"
                        class="max-w-full ml-auto"
                        size="xs"
                        :model-value="getProfileDockSide(p.id)"
                        :options="dockSideOptions"
                        @update:model-value="handleProfileDockChange(p.id, $event as WindowDockSide)"
                      />
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                      <span class="text-label-secondary font-medium shrink-0">{{ t('accounts.entryFieldLabel') }}</span>
                      <UiSegmentedControl
                        data-testid="account-entry-control"
                        class="max-w-full ml-auto"
                        size="xs"
                        :model-value="p.gameEntry ?? 'inherit'"
                        :options="entryChoiceOptions"
                        @update:model-value="handleProfileEntryChange(p.id, $event as AccountEntryChoice)"
                      />
                    </div>
                  </div>

                  <UiConfirmAction
                    :open="clearSessionProfileId === p.id"
                    tone="amber"
                    :title="t('accounts.clearSessionConfirmTitle', { name: displayProfileName(p) })"
                    :description="t('accounts.clearSessionConfirmDesc')"
                    :confirm-label="t('accounts.clearSessionConfirmBtn')"
                    confirm-variant="danger"
                    :disabled="clearingSession"
                    @cancel="clearSessionProfileId = null"
                    @confirm="confirmClearProfileSession(p)"
                  >
                    <UiCheckbox v-model="clearSessionIncludeExt" tone="amber">
                      {{ t('accounts.clearSessionIncludeExtOption') }}
                    </UiCheckbox>
                  </UiConfirmAction>
                </template>
              </div>
            </div>
          </UiInsetPanel>
        </div>
      </div>
    </UiCard>

    <AccountCreatorPanel
      v-if="creatorOpen"
      :initial-color="creatorInitialColor"
      :existing-names="existingProfileNames"
      :global-game-entry="store.appSettings.gameEntry"
      :default-dock-side="store.dockState.profileWindowMode ?? 'none'"
      :submitting="creatingProfile"
      :error-message="creatorError"
      @cancel="closeCreator"
      @clear-error="creatorError = null"
      @submit="handleCreatorSubmit"
    />
  </div>
</template>

<style scoped>
.account-card-flip-active .account-card-flip-move {
  transition: transform 220ms var(--ease-fluid);
}

@media (prefers-reduced-motion: reduce) {
  .account-card-flip-active .account-card-flip-move {
    transition: none;
  }
}
</style>
