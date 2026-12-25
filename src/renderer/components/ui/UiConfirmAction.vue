<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from '../../i18n'
import UiButton from './UiButton.vue'
import UiInsetPanel from './UiInsetPanel.vue'

export type ConfirmActionTone = 'amber' | 'rose'

const props = withDefaults(
  defineProps<{
    open: boolean
    tone?: ConfirmActionTone
    title?: string
    description?: string
    confirmLabel: string
    cancelLabel?: string
    confirmVariant?: 'primary' | 'danger'
    confirmTestid?: string
    cancelTestid?: string
    loading?: boolean
    disabled?: boolean
  }>(),
  {
    tone: 'rose',
    title: undefined,
    description: undefined,
    cancelLabel: undefined,
    confirmVariant: undefined,
    confirmTestid: undefined,
    cancelTestid: undefined,
    loading: false,
    disabled: false,
  },
)

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const { t } = useI18n()

const containerRef = ref<HTMLElement | null>(null)
let previouslyFocusedEl: HTMLElement | null = null
let windowKeyListenerActive = false
let isUnmounted = false

const resolvedCancelLabel = computed(() => props.cancelLabel ?? t('common.cancel'))
const resolvedConfirmVariant = computed<'primary' | 'danger'>(
  () => props.confirmVariant ?? (props.tone === 'rose' ? 'danger' : 'primary'),
)

function restorePreviousFocus(): void {
  const target = previouslyFocusedEl
  previouslyFocusedEl = null
  if (target && target.isConnected && typeof target.focus === 'function') {
    target.focus()
  }
}

function handleCancel(): void {
  if (props.loading) return
  emit('cancel')
}

function handleConfirm(): void {
  if (props.loading || props.disabled) return
  emit('confirm')
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape') return
  if (event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  handleCancel()
}

function detachWindowKeyListener(): void {
  if (!windowKeyListenerActive) return
  windowKeyListenerActive = false
  window.removeEventListener('keydown', onWindowKeydown, true)
}

watch(
  () => props.open,
  async (nextOpen, prevOpen) => {
    if (nextOpen && !prevOpen) {
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        previouslyFocusedEl = document.activeElement
      } else {
        previouslyFocusedEl = null
      }
      if (!windowKeyListenerActive && typeof window !== 'undefined') {
        windowKeyListenerActive = true
        window.addEventListener('keydown', onWindowKeydown, true)
      }
      await nextTick()
      if (isUnmounted || !props.open) return
      const cancelBtn = containerRef.value?.querySelector<HTMLButtonElement>(
        '[data-confirm-cancel="true"]',
      )
      cancelBtn?.focus()
    } else if (!nextOpen && prevOpen) {
      detachWindowKeyListener()
      await nextTick()
      if (isUnmounted || props.open) return
      restorePreviousFocus()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  isUnmounted = true
  detachWindowKeyListener()
  previouslyFocusedEl = null
})
</script>

<template>
  <div
    v-if="open"
    ref="containerRef"
    role="alertdialog"
    aria-modal="false"
    :aria-label="title || confirmLabel"
    data-testid="ui-confirm-action"
    class="animate-fade-soft"
  >
    <UiInsetPanel :tone="tone" class="space-y-2 text-fs-12">
      <div v-if="title" class="font-semibold leading-snug">
        {{ title }}
      </div>
      <div v-if="description" class="leading-relaxed">
        {{ description }}
      </div>
      <slot />
      <div class="flex items-center justify-end gap-2 pt-0.5 flex-wrap">
        <UiButton
          size="xs"
          variant="desktop"
          data-confirm-cancel="true"
          :data-testid="cancelTestid"
          :disabled="loading"
          @click="handleCancel"
        >
          {{ resolvedCancelLabel }}
        </UiButton>
        <UiButton
          size="xs"
          :variant="resolvedConfirmVariant"
          data-confirm-accept="true"
          :data-testid="confirmTestid"
          :loading="loading"
          :disabled="disabled"
          @click="handleConfirm"
        >
          {{ confirmLabel }}
        </UiButton>
      </div>
    </UiInsetPanel>
  </div>
</template>
