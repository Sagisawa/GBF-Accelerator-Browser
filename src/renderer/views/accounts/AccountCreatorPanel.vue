<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { ExternalLink, Info, Plus, UserPlus, X } from 'lucide-vue-next'
import {
  MAX_PROFILE_NAME_LEN,
  type GameEntryId,
  type WindowDockSide,
} from '@shared/types'
import { useI18n } from '../../i18n'
import UiButton from '../../components/ui/UiButton.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import AccountColorPicker from './AccountColorPicker.vue'

export type AccountEntryChoice = 'inherit' | GameEntryId

export interface AccountCreateSubmitPayload {
  name: string
  color: string
  gameEntry?: GameEntryId
  dockSide: WindowDockSide
  openAfterCreate: boolean
}

const props = withDefaults(
  defineProps<{
    initialColor: string
    existingNames: readonly string[]
    globalGameEntry: GameEntryId
    defaultDockSide: WindowDockSide
    submitting?: boolean
    errorMessage?: string | null
  }>(),
  {
    submitting: false,
    errorMessage: null,
  },
)

const emit = defineEmits<{
  cancel: []
  clearError: []
  submit: [payload: AccountCreateSubmitPayload]
}>()

const { t } = useI18n()
const nameInputId = `account-creator-name-${useId()}`
const nameInputRef = ref<HTMLInputElement | null>(null)

const name = ref('')
const color = ref<string>(props.initialColor)
const entryChoice = ref<AccountEntryChoice>('inherit')
const dockSide = ref<WindowDockSide>(props.defaultDockSide)
const pendingMode = ref<'create' | 'open' | null>(null)

watch(
  () => props.submitting,
  (active) => {
    if (!active) {
      pendingMode.value = null
    }
  },
)

watch(name, () => {
  if (props.errorMessage) {
    emit('clearError')
  }
})

const entryChoiceOptions = computed<ReadonlyArray<{ value: AccountEntryChoice; label: string }>>(() => [
  { value: 'inherit', label: t('accounts.entryFollowGlobal') },
  { value: 'web', label: t('accounts.entryWeb') },
  { value: 'steam', label: t('accounts.entrySteam') },
  { value: 'gree', label: t('accounts.entryGree') },
])

const dockSideOptions = computed<ReadonlyArray<{ value: WindowDockSide; label: string }>>(() => [
  { value: 'none', label: t('accounts.dockFree') },
  { value: 'left', label: t('accounts.dockLeft') },
  { value: 'right', label: t('accounts.dockRight') },
])

const trimmedName = computed(() => name.value.trim())
const canSubmit = computed(() => trimmedName.value.length > 0 && !props.submitting)

const globalEntryBadgeLabel = computed(() => {
  if (props.globalGameEntry === 'steam') return t('accounts.entryBadgeSteam')
  if (props.globalGameEntry === 'gree') return t('accounts.entryBadgeGree')
  return t('accounts.entryBadgeWeb')
})

const namePlaceholder = computed(() => {
  const effectiveEntry =
    entryChoice.value === 'inherit' ? props.globalGameEntry : entryChoice.value
  if (effectiveEntry === 'steam') return t('accounts.namePlaceholderSteam')
  if (effectiveEntry === 'gree') return t('accounts.namePlaceholderGree')
  return t('accounts.namePlaceholderWeb')
})

const normalizedExistingNames = computed(
  () => new Set(props.existingNames.map((item) => item.trim().toLowerCase()).filter(Boolean)),
)

const hasDuplicateName = computed(() => {
  const candidate = trimmedName.value.toLowerCase()
  return candidate.length > 0 && normalizedExistingNames.value.has(candidate)
})

function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

function submitForm(openAfterCreate: boolean): void {
  if (!canSubmit.value) return
  pendingMode.value = openAfterCreate ? 'open' : 'create'
  emit('submit', {
    name: trimmedName.value,
    color: color.value,
    ...(entryChoice.value !== 'inherit' ? { gameEntry: entryChoice.value } : {}),
    dockSide: dockSide.value,
    openAfterCreate,
  })
}

function handleCancel(): void {
  if (props.submitting) return
  emit('cancel')
}

function onNameKeyDown(event: KeyboardEvent): void {
  if (isImeComposing(event)) return
  if (event.key === 'Enter' && !event.repeat) {
    event.preventDefault()
    submitForm(false)
  }
}

function onGlobalKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || isImeComposing(event)) return
  event.preventDefault()
  event.stopPropagation()
  handleCancel()
}

function clearName(): void {
  name.value = ''
  nameInputRef.value?.focus()
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeyDown, true)
  }
  void nextTick(() => {
    nameInputRef.value?.focus()
  })
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeyDown, true)
  }
})
</script>

<template>
  <!-- In-panel floating creator modal (matches BookmarksTab editor sheet and preserves list scroll position) -->
  <div
    data-testid="account-creator-backdrop"
    class="absolute inset-0 !max-w-none !m-0 z-30 flex items-center justify-center bg-slate-950/35 dark:bg-black/55 backdrop-blur-[2px] px-3.5 pt-[48px] pb-4 animate-fade-soft"
    @click.self="handleCancel"
  >
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="t('accounts.openCreatorBtn')"
      data-testid="account-creator-panel"
      class="w-full max-w-[520px] max-h-full overflow-y-auto surface-popover rounded-[20px] border !border-sky-500/45 p-4 flex flex-col gap-3.5 shadow-2xl animate-modal-in"
    >
      <UiCardHeader :title="t('accounts.openCreatorBtn')">
        <template #icon><UserPlus class="w-4 h-4 text-sys-blue" /></template>
        <template #actions>
          <button
            type="button"
            data-testid="creator-close-icon-btn"
            :disabled="submitting"
            :title="t('common.close')"
            :aria-label="t('common.close')"
            class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
            @click="handleCancel"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </template>
      </UiCardHeader>

      <UiInsetPanel
        v-if="errorMessage"
        data-testid="creator-error-banner"
        tone="rose"
        class="text-fs-12 animate-fade-soft leading-snug"
      >
        {{ errorMessage }}
      </UiInsetPanel>

      <!-- Identity Group: Account Name (with embedded live color dot) + Accent Color -->
      <div class="flex flex-col gap-3.5">
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label :for="nameInputId" class="text-fs-12 font-medium text-label-secondary">
              {{ t('accounts.nameLabel') }}
            </label>
            <span
              data-testid="creator-name-counter"
              class="text-fs-11 font-mono tnum"
              :class="name.length >= MAX_PROFILE_NAME_LEN ? 'text-sys-amber font-semibold' : 'text-label-tertiary'"
            >
              {{ name.length }} / {{ MAX_PROFILE_NAME_LEN }}
            </span>
          </div>

          <div class="ui-field rounded-lg flex items-center gap-2.5 px-3 py-1.5">
            <span
              data-testid="creator-preview-dot"
              class="w-2.5 h-2.5 rounded-full shrink-0 transition-colors duration-150"
              :style="{
                backgroundColor: color,
                boxShadow: `inset 0 0 0 1px rgba(15, 23, 42, 0.16), 0 0 0 3px ${color}29`,
              }"
              aria-hidden="true"
            />
            <input
              :id="nameInputId"
              ref="nameInputRef"
              v-model="name"
              data-testid="creator-name-input"
              type="text"
              :maxlength="MAX_PROFILE_NAME_LEN"
              :disabled="submitting"
              :placeholder="namePlaceholder"
              class="flex-1 min-w-0 text-fs-12 leading-snug"
              @keydown="onNameKeyDown"
            />
            <button
              v-if="name.length > 0 && !submitting"
              type="button"
              data-testid="creator-clear-name-btn"
              :title="t('accounts.clearNameTip')"
              :aria-label="t('accounts.clearNameTip')"
              class="w-5 h-5 rounded-md shrink-0 flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 transition-colors cursor-pointer"
              @click="clearName"
            >
              <X class="w-3 h-3" />
            </button>
          </div>

          <div
            v-if="hasDuplicateName"
            data-testid="creator-duplicate-hint"
            class="flex items-center gap-1.5 text-fs-11 text-sys-amber leading-snug"
          >
            <Info class="w-3.5 h-3.5 shrink-0" />
            <span>{{ t('accounts.duplicateNameHint') }}</span>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-fs-12 font-medium text-label-secondary">
              {{ t('accounts.colorFieldLabel') }}
            </span>
            <span
              data-testid="account-color-hex"
              class="text-fs-11 font-mono tnum text-label-tertiary select-all"
            >
              {{ color }}
            </span>
          </div>
          <AccountColorPicker v-model="color" :disabled="submitting" />
        </div>
      </div>

      <!-- Behavior Group: Game Entry + Window Dock -->
      <div class="hairline-t pt-3.5 flex flex-col gap-3.5">
        <div class="flex flex-col gap-1.5">
          <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <span class="text-fs-12 font-medium text-label-secondary">
              {{ t('accounts.entryFieldLabel') }}
            </span>
            <span
              v-if="entryChoice === 'inherit'"
              data-testid="creator-global-entry-hint"
              class="text-fs-11 text-label-tertiary"
            >
              {{ t('accounts.entryGlobalHint', { entry: globalEntryBadgeLabel }) }}
            </span>
          </div>
          <UiSegmentedControl
            data-testid="creator-entry-control"
            class="w-full"
            size="xs"
            :model-value="entryChoice"
            :options="entryChoiceOptions"
            :disabled="submitting"
            @update:model-value="entryChoice = $event as AccountEntryChoice"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <span class="text-fs-12 font-medium text-label-secondary">
            {{ t('accounts.dockLabel') }}
          </span>
          <UiSegmentedControl
            data-testid="creator-dock-control"
            class="w-full"
            size="xs"
            :model-value="dockSide"
            :options="dockSideOptions"
            :disabled="submitting"
            @update:model-value="dockSide = $event as WindowDockSide"
          />
        </div>
      </div>

      <!-- Footer Actions (right-aligned, matching desktop modal convention & BookmarksTab) -->
      <div class="hairline-t mt-0.5 pt-3 flex flex-wrap items-center justify-end gap-2">
        <UiButton
          size="sm"
          variant="ghost"
          data-testid="creator-cancel-btn"
          :disabled="submitting"
          @click="handleCancel"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          size="sm"
          variant="desktop"
          data-testid="creator-create-open-btn"
          :disabled="!canSubmit"
          :loading="submitting && pendingMode === 'open'"
          @click="submitForm(true)"
        >
          <template #icon><ExternalLink class="w-3.5 h-3.5 text-sys-blue" /></template>
          {{ t('accounts.createAndOpenBtn') }}
        </UiButton>
        <UiButton
          size="sm"
          variant="primary"
          data-testid="creator-submit-btn"
          :disabled="!canSubmit"
          :loading="submitting && pendingMode === 'create'"
          @click="submitForm(false)"
        >
          <template #icon><Plus class="w-3.5 h-3.5" /></template>
          {{ t('accounts.createConfirmBtn') }}
        </UiButton>
      </div>
    </div>
  </div>
</template>
