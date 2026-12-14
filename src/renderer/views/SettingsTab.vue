<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Delete, MapPin, MousePointer2, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import {
  formatGestureArrows,
  GESTURE_ACTIONS,
  GestureRecognizer,
  normalizeGesturePattern,
  sanitizeCustomUrl,
  type GestureActionId,
  type GestureDirection,
  type GestureModifierTrigger,
  type GesturePoint,
} from '@shared/gestures'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'
import TrackpadSwipeCard from './settings/TrackpadSwipeCard.vue'

const store = useShellStore()
const { t } = useI18n()

const localizedGestureActions = computed(() =>
  GESTURE_ACTIONS.map((act) => ({
    ...act,
    label: t(`gestures.actions.${act.id}.label`),
    description: t(`gestures.actions.${act.id}.description`),
  })),
)

const PRESET_COLORS = ['#38bdf8', '#34d399', '#a78bfa', '#f472b6', '#fbbf24', '#f87171']

const newPattern = ref('')
const newAction = ref<GestureActionId>('navCustom')
const newCustomUrl = ref('')
const urlDrafts = reactive<Record<string, string>>({})
const padCanvas = ref<HTMLCanvasElement | null>(null)
const isRecordingPad = ref(false)
/** Hover recording: the macOS modifier is held and no mouse button is pressed. */
const isModifierRecording = ref(false)
const confirmResetDefaults = ref(false)
const confirmDeletePattern = ref<string | null>(null)

const padRecognizer = new GestureRecognizer({
  activationDistancePx: 10,
  stepDistancePx: 22,
})

const modifierRecognizer = new GestureRecognizer({
  activationDistancePx: 10,
  stepDistancePx: 22,
})

const config = computed(() => store.gestureConfig)

const isMacPlatform = computed(() => store.appMeta.platform === 'darwin')
const modifierOptions = computed(() => [
  { value: 'off', label: t('gestures.modifierOff') },
  { value: 'alt', label: t('gestures.modifierAlt') },
  { value: 'control', label: t('gestures.modifierControl') },
])
const modifierGlyph = computed(() =>
  config.value.modifierTrigger === 'control' ? '⌃ Control' : '⌥ Option',
)
const padPlaceholder = computed(() =>
  isMacPlatform.value && config.value.modifierTrigger !== 'off'
    ? t('gestures.padPlaceholderModifier', { modifier: modifierGlyph.value })
    : t('gestures.padPlaceholder'),
)
const existingBindingForNew = computed(() =>
  config.value.bindings.find((b) => b.pattern === newPattern.value),
)
const newCustomUrlValid = computed(
  () => newAction.value !== 'navCustom' || Boolean(sanitizeCustomUrl(newCustomUrl.value)),
)
const canSaveNew = computed(() => Boolean(newPattern.value) && newCustomUrlValid.value)

watch(
  () => config.value.bindings,
  (bindings) => {
    const activePatterns = new Set(bindings.map((b) => b.pattern))
    for (const key of Object.keys(urlDrafts)) {
      if (!activePatterns.has(key)) {
        delete urlDrafts[key]
      }
    }
    for (const b of bindings) {
      if (b.action === 'navCustom') {
        urlDrafts[b.pattern] = b.customUrl ?? ''
      }
    }
  },
  { immediate: true, deep: true },
)

watch(
  [newAction, () => store.layout.currentUrl],
  ([nextAction, currentUrl]) => {
    if (nextAction === 'navCustom' && !newCustomUrl.value.trim()) {
      newCustomUrl.value = sanitizeCustomUrl(currentUrl) ?? ''
    }
  },
  { immediate: true },
)

function updatePatch(patch: Parameters<typeof store.updateGestureConfig>[0]): void {
  void store.updateGestureConfig(patch)
}

function changeBindingAction(pattern: string, action: GestureActionId): void {
  const nextBindings = config.value.bindings.map((b) => {
    if (b.pattern !== pattern) return { ...b }
    if (action === 'navCustom') {
      const existingOrCurrent =
        sanitizeCustomUrl(urlDrafts[pattern] ?? b.customUrl) ??
        sanitizeCustomUrl(store.layout.currentUrl)
      urlDrafts[pattern] = existingOrCurrent ?? ''
      return existingOrCurrent ? { ...b, action, customUrl: existingOrCurrent } : { pattern, action }
    }
    return { pattern, action }
  })
  updatePatch({ bindings: nextBindings })
}

function isBindingDraftInvalid(pattern: string): boolean {
  const raw = (urlDrafts[pattern] ?? '').trim()
  return raw.length > 0 && !sanitizeCustomUrl(raw)
}

function commitBindingUrl(pattern: string): void {
  const cleaned = sanitizeCustomUrl(urlDrafts[pattern])
  if (!cleaned) return
  urlDrafts[pattern] = cleaned
  const nextBindings = config.value.bindings.map((b) =>
    b.pattern === pattern && b.action === 'navCustom'
      ? { ...b, customUrl: cleaned }
      : { ...b },
  )
  updatePatch({ bindings: nextBindings })
}

function useCurrentUrlForBinding(pattern: string): void {
  const current = sanitizeCustomUrl(store.layout.currentUrl)
  if (!current) return
  urlDrafts[pattern] = current
  commitBindingUrl(pattern)
}

function useCurrentUrlForNew(): void {
  const current = sanitizeCustomUrl(store.layout.currentUrl)
  if (current) {
    newCustomUrl.value = current
  }
}

function clonePlainBinding(b: {
  pattern: string
  action: GestureActionId
  customUrl?: string
}) {
  return b.customUrl !== undefined
    ? { pattern: b.pattern, action: b.action, customUrl: b.customUrl }
    : { pattern: b.pattern, action: b.action }
}

function removeBinding(pattern: string): void {
  confirmDeletePattern.value = null
  const nextBindings = config.value.bindings
    .filter((b) => b.pattern !== pattern)
    .map(clonePlainBinding)
  updatePatch({ bindings: nextBindings })
}

function requestRemoveBinding(pattern: string): void {
  confirmResetDefaults.value = false
  confirmDeletePattern.value = confirmDeletePattern.value === pattern ? null : pattern
}

function requestResetDefaults(): void {
  confirmDeletePattern.value = null
  confirmResetDefaults.value = !confirmResetDefaults.value
}

function appendDirection(dir: GestureDirection): void {
  newPattern.value = normalizeGesturePattern(newPattern.value + dir)
}

function backspacePattern(): void {
  newPattern.value = newPattern.value.slice(0, -1)
}

function clearPattern(): void {
  newPattern.value = ''
  clearPadCanvas()
}

function saveNewBinding(): void {
  const pattern = normalizeGesturePattern(newPattern.value)
  if (!pattern) return
  const cleanedUrl = newAction.value === 'navCustom' ? sanitizeCustomUrl(newCustomUrl.value) : undefined
  if (newAction.value === 'navCustom' && !cleanedUrl) return

  const filtered = config.value.bindings
    .filter((b) => b.pattern !== pattern)
    .map(clonePlainBinding)
  const nextBinding =
    newAction.value === 'navCustom'
      ? { pattern, action: newAction.value, customUrl: cleanedUrl }
      : { pattern, action: newAction.value }
  updatePatch({ bindings: [...filtered, nextBinding] })
  newPattern.value = ''
  if (newAction.value === 'navCustom') {
    newCustomUrl.value = sanitizeCustomUrl(store.layout.currentUrl) ?? ''
  }
  clearPadCanvas()
}

function resetDefaults(): void {
  confirmResetDefaults.value = false
  confirmDeletePattern.value = null
  void store.resetGestureConfig()
  newPattern.value = ''
  clearPadCanvas()
}

function clearPadCanvas(): void {
  const canvas = padCanvas.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
}

function drawPadTrail(points: readonly GesturePoint[]): void {
  const canvas = padCanvas.value
  if (!canvas) return
  const dpr = window.devicePixelRatio || 1
  const rect = canvas.getBoundingClientRect()
  const targetW = Math.max(1, Math.round(rect.width * dpr))
  const targetH = Math.max(1, Math.round(rect.height * dpr))
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, rect.width, rect.height)
  if (points.length < 2) return

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = config.value.trailColor
  ctx.lineWidth = config.value.trailWidth
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y)
  }
  ctx.stroke()
}

function toPadLocalPoint(event: PointerEvent): GesturePoint {
  const canvas = padCanvas.value
  if (!canvas) return { x: 0, y: 0 }
  const rect = canvas.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function onPadPointerDown(event: PointerEvent): void {
  if (isModifierRecording.value) {
    // A click cancels a glide, mirroring the runtime behaviour.
    finishModifierRecording(false)
  }
  if (event.button !== 2) return
  const canvas = padCanvas.value
  if (!canvas) return
  canvas.setPointerCapture(event.pointerId)
  isRecordingPad.value = true
  padRecognizer.start(toPadLocalPoint(event))
  clearPadCanvas()
}

function isPadModifierHeld(event: PointerEvent): boolean {
  const trigger = config.value.modifierTrigger
  if (!isMacPlatform.value || trigger === 'off') return false
  // Mirror the native rule exactly: the trigger modifier must be alone. Cmd/Shift held
  // with it means the user is composing a shortcut, not gliding.
  if (event.metaKey || event.shiftKey) return false
  return trigger === 'alt' ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey
}

/** Any modifier that disqualifies the selected trigger (i.e. an added combo key). */
function isPadComboModifierHeld(event: PointerEvent): boolean {
  const trigger = config.value.modifierTrigger
  if (trigger === 'off') return false
  if (event.metaKey || event.shiftKey) return true
  return trigger === 'alt' ? event.ctrlKey : event.altKey
}

function onPadPointerMove(event: PointerEvent): void {
  if (isRecordingPad.value) {
    const res = padRecognizer.move(toPadLocalPoint(event))
    if (res.active) {
      drawPadTrail(res.points)
      if (res.pattern) {
        newPattern.value = res.pattern
      }
    }
    return
  }

  // macOS hover recording: modifier held, no button pressed (single-finger glide).
  if (event.buttons !== 0) {
    if (isModifierRecording.value) finishModifierRecording(false)
    return
  }
  if (!isPadModifierHeld(event)) {
    // Releasing the trigger commits what was drawn; adding a combo key cancels it,
    // matching how the runtime aborts a glide the moment a sibling modifier appears.
    if (isModifierRecording.value) {
      finishModifierRecording(!isPadComboModifierHeld(event))
    }
    return
  }

  const point = toPadLocalPoint(event)
  if (!isModifierRecording.value) {
    isModifierRecording.value = true
    modifierRecognizer.start(point)
    clearPadCanvas()
    return
  }
  const res = modifierRecognizer.move(point)
  if (res.active) {
    drawPadTrail(res.points)
    if (res.pattern) {
      newPattern.value = res.pattern
    }
  }
}

function finishModifierRecording(commit: boolean): void {
  if (!isModifierRecording.value) return
  isModifierRecording.value = false
  const res = modifierRecognizer.finish()
  if (commit && res.active && res.pattern) {
    newPattern.value = res.pattern
  }
}

function onModifierKeyUp(event: KeyboardEvent): void {
  if (!isModifierRecording.value) return
  const trigger = config.value.modifierTrigger
  // Only the currently selected trigger ends a recording; releasing the sibling key is
  // not this gesture's business.
  if ((trigger === 'alt' && event.key === 'Alt') || (trigger === 'control' && event.key === 'Control')) {
    finishModifierRecording(true)
  }
}

/**
 * A glide recorded on the pad must never outlive its trigger: leaving the pad, losing
 * window focus, switching the trigger key, or turning gestures off drops the partial
 * trail instead of merging it into the next attempt.
 */
function onPadPointerLeave(): void {
  finishModifierRecording(true)
}

function cancelPadRecording(): void {
  if (!isRecordingPad.value) return
  isRecordingPad.value = false
  padRecognizer.reset()
}

function onSettingsWindowBlur(): void {
  cancelPadRecording()
  finishModifierRecording(false)
}

watch(
  () => [config.value.modifierTrigger, config.value.enabled],
  () => {
    finishModifierRecording(false)
  },
)

function onPadPointerEnd(event: PointerEvent): void {
  if (!isRecordingPad.value) return
  isRecordingPad.value = false
  const canvas = padCanvas.value
  if (canvas && canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId)
  }
  const res = padRecognizer.finish(toPadLocalPoint(event))
  if (res.active && res.pattern) {
    newPattern.value = res.pattern
  }
}

onMounted(() => {
  window.addEventListener('keyup', onModifierKeyUp, true)
  window.addEventListener('blur', onSettingsWindowBlur)
})

onBeforeUnmount(() => {
  isRecordingPad.value = false
  padRecognizer.reset()
  modifierRecognizer.reset()
  isModifierRecording.value = false
  window.removeEventListener('keyup', onModifierKeyUp, true)
  window.removeEventListener('blur', onSettingsWindowBlur)
})
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12.5px]">
    <!-- macOS-only: the gesture source is a native NSEvent monitor. -->
    <TrackpadSwipeCard v-if="isMacPlatform" />

    <!-- General & Visual Options -->
    <UiCard>
      <UiCardHeader :title="t('gestures.title')">
        <template #icon><MousePointer2 class="w-4 h-4 text-sys-blue" /></template>
        <template #actions>
          <UiToggleSwitch
            :model-value="config.enabled"
            :aria-label="t('gestures.enableAria')"
            @update:model-value="updatePatch({ enabled: $event })"
          />
        </template>
      </UiCardHeader>

      <p class="text-[12px] text-label-tertiary leading-relaxed">
        {{ isMacPlatform ? t('gestures.introMac') : t('gestures.intro') }}
      </p>

      <div class="flex flex-col hairline-t pt-1">
        <!-- macOS-only: the glide source is the native NSEvent monitor. -->
        <div
          v-if="isMacPlatform"
          class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 hairline-b"
          :class="config.enabled ? '' : 'opacity-60'"
          data-testid="gesture-modifier-trigger"
        >
          <div class="space-y-0.5 flex-1 min-w-[160px] pr-1">
            <div class="text-[13px] font-medium text-label-primary leading-snug">
              {{ t('gestures.modifierTrigger') }}
            </div>
            <div class="text-[12px] text-label-tertiary leading-relaxed">
              {{ t('gestures.modifierTriggerHint') }}
            </div>
          </div>
          <UiSegmentedControl
            class="max-w-full ml-auto"
            size="xs"
            :model-value="config.modifierTrigger"
            :options="modifierOptions"
            :disabled="!config.enabled"
            @update:model-value="
              updatePatch({ modifierTrigger: $event as GestureModifierTrigger })
            "
          />
        </div>

        <UiSettingRow
          :label="t('gestures.showTrail')"
          :model-value="config.showTrail"
          @update:model-value="updatePatch({ showTrail: $event })"
        />
        <UiSettingRow
          :label="t('gestures.showHint')"
          :model-value="config.showHint"
          @update:model-value="updatePatch({ showHint: $event })"
        />

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 py-2.5 hairline-b text-[12.5px] text-label-primary">
          <span class="font-medium shrink-0">{{ t('gestures.trailColor') }}</span>
          <div class="flex flex-wrap items-center gap-1.5 ml-auto">
            <button
              v-for="color in PRESET_COLORS"
              :key="color"
              type="button"
              class="w-4 h-4 rounded-full border transition-transform cursor-pointer"
              :class="
                config.trailColor === color
                  ? 'ring-2 ring-sky-500 ring-offset-1 scale-110 border-white'
                  : 'border-black/20 hover:scale-105'
              "
              :style="{ backgroundColor: color }"
              :title="color"
              @click="updatePatch({ trailColor: color })"
            />
            <input
              type="color"
              :value="config.trailColor"
              class="w-5 h-5 rounded bg-transparent border-0 p-0 cursor-pointer"
              :title="t('gestures.customColorTip')"
              @input="updatePatch({ trailColor: ($event.target as HTMLInputElement).value })"
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-2.5 text-[12.5px] text-label-primary">
          <span class="font-medium tnum shrink-0">{{ t('gestures.trailWidth', { width: config.trailWidth }) }}</span>
          <input
            type="range"
            min="1"
            max="8"
            step="1"
            :value="config.trailWidth"
            class="ui-range w-28 min-w-0 ml-auto"
            @input="updatePatch({ trailWidth: Number(($event.target as HTMLInputElement).value) })"
          />
        </div>
      </div>
    </UiCard>

    <!-- Existing Bindings -->
    <UiCard>
      <UiCardHeader :title="t('gestures.bindingsTitle')">
        <template #actions>
          <UiButton
            size="xs"
            variant="desktop"
            data-testid="gestures-reset-defaults-btn"
            :title="t('gestures.resetTip')"
            @click="requestResetDefaults"
          >
            <template #icon><RotateCcw class="w-3.5 h-3.5" /></template>
            {{ t('gestures.resetBtn') }}
          </UiButton>
        </template>
      </UiCardHeader>

      <UiInsetPanel
        v-if="confirmResetDefaults"
        data-testid="gestures-reset-confirm"
        tone="amber"
        class="flex flex-col gap-2 text-[12px] animate-fade-soft"
      >
        <div class="font-semibold">{{ t('gestures.confirmResetTitle') }}</div>
        <p class="opacity-90 leading-snug">{{ t('gestures.confirmResetDesc') }}</p>
        <div class="flex items-center justify-end gap-2">
          <UiButton size="xs" variant="desktop" @click="confirmResetDefaults = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton size="xs" variant="danger" @click="resetDefaults">
            {{ t('gestures.confirmResetBtn') }}
          </UiButton>
        </div>
      </UiInsetPanel>

      <div v-if="config.bindings.length === 0" class="text-[12px] text-label-tertiary py-3 text-center">
        {{ t('gestures.emptyBindings') }}
      </div>

      <div v-else class="flex flex-col gap-2">
        <UiInsetPanel
          v-for="binding in config.bindings"
          :key="binding.pattern"
          borderless
          class="flex flex-col gap-2 px-3 py-2.5"
        >
          <div class="flex items-center gap-2">
            <UiBadge variant="blue" mono class="min-w-[66px] justify-center tracking-wider" :title="binding.pattern">
              {{ formatGestureArrows(binding.pattern) }}
            </UiBadge>

            <select
              :value="binding.action"
              class="ui-select flex-1 min-w-0 rounded-lg px-2.5 py-1 text-[12px] cursor-pointer"
              @change="
                changeBindingAction(
                  binding.pattern,
                  ($event.target as HTMLSelectElement).value as GestureActionId,
                )
              "
            >
              <option v-for="act in localizedGestureActions" :key="act.id" :value="act.id">
                {{ act.label }}
              </option>
            </select>

            <template v-if="confirmDeletePattern === binding.pattern">
              <UiButton
                size="xs"
                variant="danger"
                data-testid="gesture-delete-confirm-btn"
                class="shrink-0"
                @click="removeBinding(binding.pattern)"
              >
                {{ t('gestures.confirmDeleteBtn') }}
              </UiButton>
              <UiButton
                size="xs"
                variant="desktop"
                class="shrink-0"
                @click="confirmDeletePattern = null"
              >
                {{ t('common.cancel') }}
              </UiButton>
            </template>
            <button
              v-else
              type="button"
              data-testid="gesture-delete-btn"
              class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-sys-red hover:bg-sys-redBg transition-colors cursor-pointer shrink-0"
              :title="t('gestures.deleteTip')"
              :aria-label="t('gestures.deleteTip')"
              @click="requestRemoveBinding(binding.pattern)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>

          <UiCompoundField
            v-if="binding.action === 'navCustom'"
            :class="isBindingDraftInvalid(binding.pattern) ? '!border-rose-500/70' : ''"
          >
            <input
              v-model="urlDrafts[binding.pattern]"
              type="text"
              placeholder="https://game.granbluefantasy.jp/#..."
              class="flex-1 px-2 py-0.5 font-mono text-[12px]"
              @blur="commitBindingUrl(binding.pattern)"
              @keydown.enter="commitBindingUrl(binding.pattern)"
            />
            <UiButton
              size="xs"
              variant="desktop"
              class="shrink-0 whitespace-nowrap"
              :title="t('gestures.setCurrentPageTip', { url: store.layout.currentUrl })"
              @click="useCurrentUrlForBinding(binding.pattern)"
            >
              <template #icon><MapPin class="w-3 h-3 text-sys-blue" /></template>
              {{ t('gestures.setCurrentPage') }}
            </UiButton>
          </UiCompoundField>
          <div
            v-if="binding.action === 'navCustom' && isBindingDraftInvalid(binding.pattern)"
            class="pl-1 text-[11px] text-sys-red"
          >
            {{ t('gestures.invalidUrl') }}
          </div>
        </UiInsetPanel>
      </div>
    </UiCard>

    <!-- Add / Record Custom Binding -->
    <UiCard>
      <UiCardHeader :title="t('gestures.addTitle')">
        <template #badge>
          <UiBadge v-if="newPattern" variant="blue" mono>
            {{ formatGestureArrows(newPattern) }}
          </UiBadge>
        </template>
      </UiCardHeader>

      <!-- Direction keypad -->
      <div class="flex items-center gap-1.5">
        <button
          v-for="dir in [
            { id: 'L' as GestureDirection, arrow: '←' },
            { id: 'R' as GestureDirection, arrow: '→' },
            { id: 'U' as GestureDirection, arrow: '↑' },
            { id: 'D' as GestureDirection, arrow: '↓' },
          ]"
          :key="dir.id"
          type="button"
          class="ui-control flex-1 py-1.5 rounded-lg font-bold text-sm cursor-pointer active:scale-95"
          @click="appendDirection(dir.id)"
        >
          {{ dir.arrow }}
        </button>
        <UiButton size="sm" variant="desktop" :title="t('gestures.backspaceTip')" @click="backspacePattern">
          <template #icon><Delete class="w-3.5 h-3.5" /></template>
        </UiButton>
        <UiButton size="sm" variant="desktop" @click="clearPattern">{{ t('gestures.clearBtn') }}</UiButton>
      </div>

      <!-- Live Right-Button Recording Pad -->
      <div
        class="relative h-24 rounded-xl inset-panel border border-dashed border-[var(--control-border)] flex items-center justify-center overflow-hidden select-none"
        @contextmenu.prevent
      >
        <canvas
          ref="padCanvas"
          class="absolute inset-0 w-full h-full cursor-crosshair"
          @pointerdown="onPadPointerDown"
          @pointermove="onPadPointerMove"
          @pointerup="onPadPointerEnd"
          @pointercancel="onPadPointerEnd"
          @lostpointercapture="onPadPointerEnd"
          @pointerleave="onPadPointerLeave"
        />
        <span class="pointer-events-none text-[12px] text-label-tertiary text-center px-3">
          {{
            newPattern
              ? t('gestures.recordedLabel', { arrows: formatGestureArrows(newPattern) })
              : padPlaceholder
          }}
        </span>
      </div>

      <div class="flex items-center gap-2">
        <select
          v-model="newAction"
          class="ui-select flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
        >
          <option v-for="act in localizedGestureActions" :key="act.id" :value="act.id">
            {{ act.label }} — {{ act.description }}
          </option>
        </select>

        <UiButton variant="primary" class="shrink-0 whitespace-nowrap" :disabled="!canSaveNew" @click="saveNewBinding">
          <template #icon><Plus class="w-3.5 h-3.5" /></template>
          {{ existingBindingForNew ? t('gestures.overwriteBtn') : t('gestures.addBtn') }}
        </UiButton>
      </div>

      <div v-if="newAction === 'navCustom'" class="flex flex-col gap-1">
        <UiCompoundField :class="newCustomUrl.trim() && !newCustomUrlValid ? '!border-rose-500/70' : ''">
          <input
            v-model="newCustomUrl"
            type="text"
            placeholder="https://game.granbluefantasy.jp/#..."
            class="flex-1 px-2 py-0.5 font-mono text-[12px]"
          />
          <UiButton
            size="xs"
            variant="desktop"
            class="shrink-0 whitespace-nowrap"
            :title="t('gestures.fillCurrentPageTip', { url: store.layout.currentUrl })"
            @click="useCurrentUrlForNew"
          >
            <template #icon><MapPin class="w-3 h-3 text-sys-blue" /></template>
            {{ t('gestures.setCurrentPage') }}
          </UiButton>
        </UiCompoundField>
        <div class="text-[11px] text-label-tertiary truncate px-0.5" :title="store.layout.currentUrl">
          {{ t('gestures.currentPageLabel', { url: store.layout.currentUrl }) }}
        </div>
      </div>
    </UiCard>
  </div>
</template>
