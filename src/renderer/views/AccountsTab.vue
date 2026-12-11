<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowLeftRight,
  Check,
  Edit3,
  Eraser,
  ExternalLink,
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
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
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
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12.5px]">
    <UiCard>
      <UiCardHeader :title="t('accounts.title')">
        <template #icon><Users class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="neutral">{{ t('accounts.badge') }}</UiBadge>
        </template>
      </UiCardHeader>

      <div class="flex flex-col gap-2.5">
        <UiInsetPanel
          v-for="p in store.profiles"
          :key="p.id"
          borderless
          class="flex flex-col gap-2.5 px-3 py-2.5"
        >
          <template v-if="editingProfileId === p.id">
            <UiCompoundField>
              <input
                v-model="editProfileName"
                type="text"
                maxlength="24"
                class="flex-1 min-w-0 px-2 py-0.5 text-[12px]"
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
                <span class="text-[13px] font-semibold text-label-primary truncate max-w-full">{{ displayProfileName(p) }}</span>
                <UiBadge v-if="p.isDefault" variant="neutral">{{ t('accounts.defaultBadge') }}</UiBadge>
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
                  class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-sys-amber hover:bg-amber-500/10 transition-colors cursor-pointer"
                  :title="t('accounts.clearSessionTip')"
                  @click="toggleClearSessionPrompt(p)"
                >
                  <Eraser class="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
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
              v-if="p.id !== store.layout.profileId || !p.isDefault"
              class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[11px]"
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
                  v-if="!p.isDefault && p.isRunning"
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
                v-if="!p.isDefault"
                class="max-w-full ml-auto"
                size="xs"
                :model-value="getProfileDockSide(p.id)"
                :options="dockSideOptions"
                @update:model-value="handleProfileDockChange(p.id, $event as WindowDockSide)"
              />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[11px]">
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
              class="flex flex-col gap-2 text-[11.5px] animate-fade-soft"
            >
              <div class="font-semibold">
                {{ t('accounts.clearSessionConfirmTitle', { name: displayProfileName(p) }) }}
              </div>
              <p class="opacity-90 leading-snug">
                {{ t('accounts.clearSessionConfirmDesc') }}
              </p>
              <label class="flex items-center gap-2 cursor-pointer select-none">
                <input
                  v-model="clearSessionIncludeExt"
                  type="checkbox"
                  class="accent-amber-500 cursor-pointer"
                />
                <span>{{ t('accounts.clearSessionIncludeExtOption') }}</span>
              </label>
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
        </UiInsetPanel>
      </div>

      <div class="hairline-t pt-3 flex flex-col gap-2.5">
        <UiCompoundField>
          <input
            v-model="newProfileName"
            type="text"
            maxlength="24"
            :placeholder="t('accounts.newNamePlaceholder')"
            class="flex-1 min-w-0 px-2.5 py-1 text-[12px]"
            @keydown.enter="handleCreateProfile"
          />
          <UiButton variant="primary" size="xs" class="shrink-0 whitespace-nowrap" @click="handleCreateProfile">
            <template #icon><Plus class="w-3.5 h-3.5" /></template>
            {{ t('accounts.createBtn') }}
          </UiButton>
        </UiCompoundField>

        <div class="flex flex-wrap items-center gap-1.5 px-0.5">
          <span class="text-[11px] text-label-tertiary">{{ t('accounts.colorLabel') }}</span>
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
        class="text-[12px] animate-fade-soft"
      >
        {{ profileFeedback.text }}
      </UiInsetPanel>
    </UiCard>
  </div>
</template>
