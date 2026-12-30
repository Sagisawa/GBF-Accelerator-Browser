<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ImagePlus,
  Info,
  Keyboard,
  Navigation,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-vue-next'
import {
  describeKeyboardKey,
  describeMouseButton,
  formatBookmarkKeymapLabel,
  RIGHT_CLICK_KEYMAP,
} from '@shared/bookmarks'
import type { BookmarkIconSvgShape } from '@shared/bookmarkIcons'
import {
  DEFAULT_FLOATING_BALL_ICON,
  FLOATING_BALL_ICON_IDS,
  FLOATING_BALL_MAX_OPACITY,
  FLOATING_BALL_MAX_SIZE_PX,
  FLOATING_BALL_MIN_OPACITY,
  FLOATING_BALL_MIN_SIZE_PX,
  FLOATING_BALL_PRESET_COLORS,
  FLOATING_BALL_SIZE_PX,
  FLOATING_BALL_SIZE_STEP_PX,
  formatFloatingBallUrlLabel,
  getFloatingBallIconSvgShapes,
  hexToRgb,
  resolveFloatingBallSize,
  resolveFloatingBallVisual,
  sanitizeFloatingBallIconText,
  type FloatingBallDisplayMode,
  type FloatingBallIconId,
  type FloatingBallItem,
  type FloatingBallVisual,
} from '@shared/floatingBall'
import { useI18n } from '../../i18n'
import { applyOpaqueBallImageInlineFit } from '../../lib/floatingBallImageFit'
import { useShellStore } from '../../stores/shellStore'
import UiButton from './UiButton.vue'
import UiCard from './UiCard.vue'
import UiConfirmAction from './UiConfirmAction.vue'
import UiInsetPanel from './UiInsetPanel.vue'
import UiRange from './UiRange.vue'
import UiSegmentedControl from './UiSegmentedControl.vue'
import UiToggleSwitch from './UiToggleSwitch.vue'
import VectorShapeSvg from './VectorShapeSvg.vue'

const PRESET_ICON_TILES: ReadonlyArray<{
  id: FloatingBallIconId
  shapes: readonly BookmarkIconSvgShape[] | null
}> = FLOATING_BALL_ICON_IDS.map((id) => ({
  id,
  shapes: getFloatingBallIconSvgShapes(id),
}))

const props = defineProps<{
  ball: FloatingBallItem
  iconEditorOpen: boolean
  deleteConfirmOpen: boolean
  uploading: boolean
  uploadDisabled: boolean
  imageError: string | null
}>()

const emit = defineEmits<{
  'toggle-icon-editor': [ballId: string]
  'request-image-upload': [ballId: string]
  'clear-image-error': [ballId: string]
  'toggle-delete-confirm': [ballId: string]
  'cancel-delete-confirm': []
  'confirm-delete': [ballId: string]
}>()

const store = useShellStore()
const { t } = useI18n()

const displayModeOptions = computed(() => [
  { value: 'overlay', label: t('settings.floatingBall.displayModeOverlay') },
  { value: 'toolbar', label: t('settings.floatingBall.displayModeToolbar') },
])

const ballIcon = computed(() => props.ball.icon)
const ballIconText = computed(() => props.ball.iconText)
const ballIconImage = computed(() => props.ball.iconImage)
const visual = computed<FloatingBallVisual>(() =>
  resolveFloatingBallVisual({
    icon: ballIcon.value,
    iconText: ballIconText.value,
    iconImage: ballIconImage.value,
  }),
)
const iconShapes = computed<readonly BookmarkIconSvgShape[]>(() =>
  visual.value.kind === 'icon' ? (getFloatingBallIconSvgShapes(visual.value.icon) ?? []) : [],
)
const sizePx = computed(() => resolveFloatingBallSize(props.ball.size))

const glassPreviewStyle = computed<Record<string, string>>(() => {
  const { r, g, b } = hexToRgb(props.ball.color)
  const alpha = props.ball.opacity
  return {
    background: `radial-gradient(circle at 28% 18%, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 58%), linear-gradient(155deg, rgba(${r}, ${g}, ${b}, ${(alpha * 0.46).toFixed(3)}), rgba(15, 23, 42, ${(alpha * 0.56).toFixed(3)}))`,
    borderColor: props.ball.savedUrl
      ? `rgba(${r}, ${g}, ${b}, 0.7)`
      : 'rgba(255, 255, 255, 0.28)',
    boxShadow: props.ball.savedUrl
      ? `0 4px 12px -2px rgba(${r}, ${g}, ${b}, 0.42), inset 0 1px 1px rgba(255,255,255,0.42)`
      : '0 4px 10px -3px rgba(0,0,0,0.35), inset 0 1px 1px rgba(255,255,255,0.35)',
    opacity: String(Math.max(0.55, alpha)),
  }
})

const imagePreviewStyle = computed<Record<string, string>>(() => {
  const { r, g, b } = hexToRgb(props.ball.color)
  if (props.ball.savedUrl) {
    return {
      opacity: '1',
      filter: `drop-shadow(0 2px 5px rgba(0, 0, 0, 0.34)) drop-shadow(0 0 5px rgba(${r}, ${g}, ${b}, 0.68))`,
    }
  }
  return {
    opacity: '0.62',
    filter: 'saturate(0.65) drop-shadow(0 1px 4px rgba(0, 0, 0, 0.28))',
  }
})

const conflictingBookmarkName = computed<string | null>(() => {
  const cleaned = props.ball.keymap.trim()
  if (!cleaned) return null
  const conflict = store.bookmarkState.list.find(
    (item) => item.keymap.trim() === cleaned && item.url && item.url !== 'none',
  )
  return conflict ? conflict.name : null
})

// IME-safe icon text draft (scoped strictly to this card)
const iconTextDraft = ref('')
const lastSubmittedIconText = ref<string | null>(null)
const focusedIconText = ref(false)
const composingIconText = ref(false)

watch(
  () => props.iconEditorOpen,
  (open) => {
    if (open) {
      const initial = props.ball.iconText ?? ''
      iconTextDraft.value = initial
      lastSubmittedIconText.value = sanitizeFloatingBallIconText(initial)
    } else {
      iconTextDraft.value = ''
      lastSubmittedIconText.value = null
    }
    focusedIconText.value = false
    composingIconText.value = false
  },
  { immediate: true },
)

watch(
  () => props.ball.iconText ?? '',
  (nextText) => {
    if (!props.iconEditorOpen || composingIconText.value || focusedIconText.value) return
    iconTextDraft.value = nextText
    lastSubmittedIconText.value = sanitizeFloatingBallIconText(nextText)
  },
)

watch(
  () => props.ball.iconImage ?? '',
  (nextImage) => {
    if (!nextImage || !props.iconEditorOpen) return
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
    composingIconText.value = false
  },
)

// Shortcut key capture + right-click contextmenu guard
const capturingShortcut = ref(false)
let suppressRightClickUntilRelease = false
let suppressNextContextMenuUntil = 0
let detachRightClickReleaseListener: (() => void) | null = null

function clearRightClickReleaseListener(): void {
  detachRightClickReleaseListener?.()
  detachRightClickReleaseListener = null
}

function armRightClickContextMenuGuard(): void {
  clearRightClickReleaseListener()
  suppressRightClickUntilRelease = true
  suppressNextContextMenuUntil = Date.now() + 400
  const onWindowMouseUp = (ev: MouseEvent) => {
    if (ev.button !== 2) return
    clearRightClickReleaseListener()
    suppressRightClickUntilRelease = false
    suppressNextContextMenuUntil = Date.now() + 400
  }
  window.addEventListener('mouseup', onWindowMouseUp, { capture: true })
  detachRightClickReleaseListener = () => {
    window.removeEventListener('mouseup', onWindowMouseUp, { capture: true })
  }
}

onUnmounted(() => {
  clearRightClickReleaseListener()
  suppressRightClickUntilRelease = false
  suppressNextContextMenuUntil = 0
})

function formatKeymapLabel(keymap: string): string {
  return formatBookmarkKeymapLabel(keymap, store.appSettings.language)
}

function startKeyCapture(event: MouseEvent): void {
  if (capturingShortcut.value) {
    capturingShortcut.value = false
    return
  }
  capturingShortcut.value = true
  const el = event.currentTarget
  if (el instanceof HTMLElement) {
    el.focus()
  }
}

function stopKeyCapture(): void {
  capturingShortcut.value = false
}

function clearBallKeymap(): void {
  capturingShortcut.value = false
  void store.updateFloatingBall(props.ball.id, { keymap: '' })
}

function onBallKeyCaptureKeyDown(event: KeyboardEvent): void {
  if (!capturingShortcut.value) return
  event.preventDefault()
  event.stopPropagation()
  if (event.code === 'Escape') {
    capturingShortcut.value = false
    return
  }
  const formatted = describeKeyboardKey({
    key: event.key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
  })
  if (!formatted) return
  capturingShortcut.value = false
  void store.updateFloatingBall(props.ball.id, { keymap: formatted })
}

function onBallKeyCaptureMouseDown(event: MouseEvent): void {
  if (!capturingShortcut.value) return
  const formatted = describeMouseButton(
    {
      button: event.button,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
    },
    { allowRightClick: true },
  )
  if (!formatted) {
    if (event.button === 2) {
      armRightClickContextMenuGuard()
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  if (event.button === 2) {
    armRightClickContextMenuGuard()
  }
  event.preventDefault()
  event.stopPropagation()
  capturingShortcut.value = false
  void store.updateFloatingBall(props.ball.id, { keymap: formatted })
}

function onBallKeyCaptureKeyUp(event: KeyboardEvent): void {
  if (event.code === 'Space' || event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
  }
}

function onBallKeyCaptureMouseUp(event: MouseEvent): void {
  if (
    event.button === 1 ||
    event.button === 3 ||
    event.button === 4 ||
    (event.button === 2 &&
      (capturingShortcut.value ||
        suppressRightClickUntilRelease ||
        Date.now() <= suppressNextContextMenuUntil))
  ) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function onBallKeyCaptureContextMenu(event: MouseEvent): void {
  if (
    capturingShortcut.value ||
    suppressRightClickUntilRelease ||
    Date.now() <= suppressNextContextMenuUntil
  ) {
    suppressNextContextMenuUntil = 0
    event.preventDefault()
    event.stopPropagation()
  }
}

function onBallDisplayModeChange(value: string): void {
  const displayMode: FloatingBallDisplayMode = value === 'toolbar' ? 'toolbar' : 'overlay'
  void store.updateFloatingBall(props.ball.id, { displayMode })
}

function onNameChange(event: Event): void {
  const value = (event.target as HTMLInputElement).value.trim()
  if (!value || value === props.ball.name) {
    ;(event.target as HTMLInputElement).value = props.ball.name
    return
  }
  void store.updateFloatingBall(props.ball.id, { name: value })
}

function getIconTileAriaLabel(iconId: FloatingBallIconId): string {
  return iconId === DEFAULT_FLOATING_BALL_ICON
    ? t('settings.floatingBall.iconDefault')
    : t(`common.iconNames.${iconId}`)
}

function isIconTileSelected(iconId: FloatingBallIconId): boolean {
  if (visual.value.kind === 'text' || visual.value.kind === 'image') return false
  if (iconId === DEFAULT_FLOATING_BALL_ICON) return visual.value.kind === 'default'
  return visual.value.kind === 'icon' && visual.value.icon === iconId
}

function selectBallPresetIcon(iconId: FloatingBallIconId): void {
  if (props.iconEditorOpen) {
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
  }
  composingIconText.value = false
  emit('clear-image-error', props.ball.id)
  void store.updateFloatingBall(props.ball.id, { icon: iconId, iconText: '' })
}

function resetBallIcon(): void {
  if (props.iconEditorOpen) {
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
  }
  composingIconText.value = false
  emit('clear-image-error', props.ball.id)
  void store.updateFloatingBall(props.ball.id, {
    icon: DEFAULT_FLOATING_BALL_ICON,
    iconText: '',
  })
}

function clearBallIconImage(): void {
  emit('clear-image-error', props.ball.id)
  void store.updateFloatingBall(props.ball.id, { iconImage: '' })
}

function commitBallIconText(inputEl: HTMLInputElement): void {
  const cleaned = sanitizeFloatingBallIconText(inputEl.value)
  iconTextDraft.value = cleaned
  if (inputEl.value !== cleaned) {
    inputEl.value = cleaned
  }
  const baseline =
    props.iconEditorOpen && lastSubmittedIconText.value !== null
      ? lastSubmittedIconText.value
      : sanitizeFloatingBallIconText(props.ball.iconText)
  if (cleaned === baseline) return
  if (props.iconEditorOpen) {
    lastSubmittedIconText.value = cleaned
  }
  if (cleaned) {
    emit('clear-image-error', props.ball.id)
    void store.updateFloatingBall(props.ball.id, {
      icon: DEFAULT_FLOATING_BALL_ICON,
      iconText: cleaned,
    })
  } else {
    void store.updateFloatingBall(props.ball.id, { iconText: '' })
  }
}

function onIconTextFocus(): void {
  focusedIconText.value = true
}

function onIconTextInput(event: Event): void {
  const inputEl = event.target as HTMLInputElement
  if (composingIconText.value) {
    iconTextDraft.value = inputEl.value
    return
  }
  commitBallIconText(inputEl)
}

function onIconTextCompositionStart(): void {
  composingIconText.value = true
}

function onIconTextCompositionEnd(event: Event): void {
  composingIconText.value = false
  commitBallIconText(event.target as HTMLInputElement)
}

function onIconTextBlur(event: Event): void {
  const wasComposing = composingIconText.value
  focusedIconText.value = false
  if (wasComposing) {
    composingIconText.value = false
    const committed =
      props.iconEditorOpen && lastSubmittedIconText.value !== null
        ? lastSubmittedIconText.value
        : sanitizeFloatingBallIconText(props.ball.iconText)
    iconTextDraft.value = committed
    const inputEl = event.target as HTMLInputElement
    if (inputEl.value !== committed) {
      inputEl.value = committed
    }
    return
  }
  commitBallIconText(event.target as HTMLInputElement)
}

function clearBallIconText(): void {
  const hadCommittedText =
    (props.iconEditorOpen && Boolean(lastSubmittedIconText.value)) || Boolean(props.ball.iconText)
  if (props.iconEditorOpen) {
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
  }
  composingIconText.value = false
  if (hadCommittedText) {
    void store.updateFloatingBall(props.ball.id, { iconText: '' })
  }
}

function onBallSizeChange(nextSize: number): void {
  void store.updateFloatingBall(props.ball.id, { size: nextSize })
}

function resetBallSize(): void {
  void store.updateFloatingBall(props.ball.id, { size: FLOATING_BALL_SIZE_PX })
}
</script>

<template>
  <UiCard>
    <div class="flex items-center justify-between gap-2.5">
      <div class="flex items-center gap-2.5 min-w-0 flex-1">
        <!-- Live Floating Ball Preview (frameless for custom image, liquid glass for others) -->
        <div
          :data-testid="`floating-ball-preview-${ball.id}`"
          class="shrink-0 w-9 h-9 flex items-center justify-center transition-all"
          :class="visual.kind === 'image' ? '' : 'rounded-[11px] border backdrop-blur-md'"
          :style="
            visual.kind === 'image'
              ? { opacity: String(Math.max(0.55, ball.opacity)) }
              : glassPreviewStyle
          "
        >
          <div
            v-if="visual.kind === 'default'"
            class="w-6 h-6 rounded-full bg-white/15 border border-white/20 flex items-center justify-center"
          >
            <div
              class="w-3 h-3 rounded-full transition-all"
              :class="
                ball.savedUrl
                  ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]'
                  : 'bg-white/45 border border-dashed border-white/60'
              "
            />
          </div>
          <div
            v-else-if="visual.kind === 'icon'"
            class="w-6 h-6 rounded-md flex items-center justify-center border transition-all"
            :class="
              ball.savedUrl
                ? 'bg-white/18 border-white/55 text-white opacity-100'
                : 'bg-white/8 border-dashed border-white/40 text-white/70 opacity-70'
            "
          >
            <VectorShapeSvg :shapes="iconShapes" stroke-width="2" class="w-3.5 h-3.5 shrink-0" />
          </div>
          <div
            v-else-if="visual.kind === 'image'"
            :data-testid="`floating-ball-preview-image-${ball.id}`"
            class="w-9 h-9 flex items-center justify-center transition-all"
          >
            <img
              :key="visual.imageUrl"
              :src="visual.imageUrl"
              :alt="t('settings.floatingBall.iconImageAlt')"
              draggable="false"
              class="object-contain block pointer-events-none select-none"
              :class="
                visual.isOpaque
                  ? 'max-w-full max-h-full w-auto h-auto rounded-[8px]'
                  : 'w-full h-full'
              "
              :style="imagePreviewStyle"
              @load="applyOpaqueBallImageInlineFit($event, visual.isOpaque)"
            />
          </div>
          <div
            v-else
            class="w-6 h-6 rounded-md flex items-center justify-center border font-bold leading-none whitespace-nowrap transition-all"
            :class="[
              ball.savedUrl
                ? 'bg-white/18 border-white/55 text-white opacity-100'
                : 'bg-white/8 border-dashed border-white/40 text-white/70 opacity-70',
              visual.isCompactTwoChar ? 'text-fs-105' : 'text-fs-13',
            ]"
          >
            {{ visual.text }}
          </div>
        </div>

        <input
          type="text"
          :value="ball.name"
          maxlength="24"
          :placeholder="t('settings.floatingBall.namePlaceholder')"
          class="ui-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-fs-12 font-semibold"
          @change="onNameChange"
        />
      </div>

      <UiToggleSwitch
        :model-value="ball.enabled"
        :aria-label="t('settings.floatingBall.toggleBallAria')"
        @update:model-value="store.updateFloatingBall(ball.id, { enabled: $event })"
      />
    </div>

    <!-- Saved URL Display -->
    <UiInsetPanel
      :tone="ball.savedUrl ? 'sky' : 'neutral'"
      borderless
      class="text-fs-12 font-mono break-all px-3 py-2"
    >
      {{
        ball.savedUrl
          ? t('settings.floatingBall.savedLabel', {
              target: formatFloatingBallUrlLabel(ball.savedUrl),
            })
          : t('settings.floatingBall.emptyLabel')
      }}
    </UiInsetPanel>

    <!-- Display Position, Tint Color, Density, Size, Icon & Shortcut -->
    <div class="flex flex-col gap-2.5 text-fs-12">
      <div class="flex items-center justify-between gap-2">
        <span class="text-label-secondary shrink-0">
          {{ t('settings.floatingBall.displayModeLabel') }}
        </span>
        <UiSegmentedControl
          :data-testid="`floating-ball-display-mode-${ball.id}`"
          size="xs"
          class="shrink-0"
          :model-value="ball.displayMode"
          :options="displayModeOptions"
          @update:model-value="onBallDisplayModeChange"
        />
      </div>

      <div class="flex items-center justify-between gap-2">
        <span class="text-label-secondary shrink-0">
          {{
            ball.displayMode === 'toolbar'
              ? t('settings.floatingBall.colorLabelToolbar')
              : t('settings.floatingBall.colorLabel')
          }}
        </span>
        <div class="flex items-center gap-1.5 flex-wrap justify-end">
          <button
            v-for="preset in FLOATING_BALL_PRESET_COLORS"
            :key="preset"
            type="button"
            class="w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-110 border"
            :class="
              ball.color.toLowerCase() === preset.toLowerCase()
                ? 'ring-2 ring-sky-400 ring-offset-1 ring-offset-transparent border-white/80 scale-110'
                : 'border-white/30 opacity-85 hover:opacity-100'
            "
            :style="{ backgroundColor: preset }"
            :title="preset"
            @click="store.updateFloatingBall(ball.id, { color: preset })"
          />
          <input
            type="color"
            :value="ball.color"
            :title="t('settings.floatingBall.customColorTip')"
            class="w-5 h-5 rounded-md bg-transparent border-0 p-0 cursor-pointer"
            @input="
              store.updateFloatingBall(ball.id, {
                color: ($event.target as HTMLInputElement).value,
              })
            "
          />
        </div>
      </div>

      <div v-if="ball.displayMode !== 'toolbar'" class="flex items-center justify-between gap-2">
        <span class="text-label-secondary shrink-0">{{ t('settings.floatingBall.opacityLabel') }}</span>
        <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[200px]">
          <UiRange
            :min="FLOATING_BALL_MIN_OPACITY"
            :max="FLOATING_BALL_MAX_OPACITY"
            :step="0.02"
            :model-value="ball.opacity"
            class="flex-1 min-w-0"
            @update:model-value="store.updateFloatingBall(ball.id, { opacity: $event })"
          />
          <span class="w-9 text-right font-mono tnum text-label-secondary">
            {{ Math.round(ball.opacity * 100) }}%
          </span>
        </div>
      </div>

      <div v-if="ball.displayMode !== 'toolbar'" class="flex items-center justify-between gap-2">
        <span class="text-label-secondary shrink-0">{{ t('settings.floatingBall.sizeLabel') }}</span>
        <div class="flex items-center gap-1.5 flex-1 min-w-0 max-w-[200px]">
          <UiRange
            :data-testid="`floating-ball-size-range-${ball.id}`"
            :aria-label="t('settings.floatingBall.sizeLabel')"
            :min="FLOATING_BALL_MIN_SIZE_PX"
            :max="FLOATING_BALL_MAX_SIZE_PX"
            :step="FLOATING_BALL_SIZE_STEP_PX"
            :model-value="sizePx"
            class="flex-1 min-w-0"
            @update:model-value="onBallSizeChange"
          />
          <span
            :data-testid="`floating-ball-size-value-${ball.id}`"
            class="w-11 text-right font-mono tnum text-label-secondary shrink-0"
          >
            {{ sizePx }}px
          </span>
          <button
            v-if="sizePx !== FLOATING_BALL_SIZE_PX"
            type="button"
            :data-testid="`floating-ball-size-reset-${ball.id}`"
            class="w-5 h-5 shrink-0 rounded-md ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer"
            :title="t('settings.floatingBall.sizeResetTip')"
            :aria-label="t('settings.floatingBall.sizeResetTip')"
            @click="resetBallSize"
          >
            <RotateCcw class="w-2.5 h-2.5" />
          </button>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-label-secondary shrink-0">{{ t('settings.floatingBall.iconLabel') }}</span>
          <div class="flex items-center gap-1.5 justify-end">
            <button
              type="button"
              :data-testid="`floating-ball-icon-toggle-${ball.id}`"
              :aria-expanded="iconEditorOpen"
              :aria-label="t('settings.floatingBall.iconLabel')"
              class="h-7 rounded-lg px-2.5 ui-control inline-flex items-center gap-1.5 cursor-pointer text-label-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
              @click="emit('toggle-icon-editor', ball.id)"
            >
              <svg
                v-if="visual.kind === 'default'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                class="w-3.5 h-3.5 shrink-0"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" />
              </svg>
              <VectorShapeSvg
                v-else-if="visual.kind === 'icon'"
                :shapes="iconShapes"
                class="w-3.5 h-3.5 shrink-0"
              />
              <span
                v-else-if="visual.kind === 'image'"
                :data-testid="`floating-ball-icon-thumb-${ball.id}`"
                class="w-4 h-4 shrink-0 inline-flex items-center justify-center"
              >
                <img
                  :key="visual.imageUrl"
                  :src="visual.imageUrl"
                  alt=""
                  draggable="false"
                  class="object-contain block pointer-events-none select-none"
                  :class="
                    visual.isOpaque
                      ? 'max-w-full max-h-full w-auto h-auto rounded-[3px]'
                      : 'w-full h-full'
                  "
                  @load="applyOpaqueBallImageInlineFit($event, visual.isOpaque)"
                />
              </span>
              <span
                v-else
                class="min-w-[14px] text-center font-bold leading-none whitespace-nowrap"
                :class="visual.isCompactTwoChar ? 'text-fs-11' : 'text-fs-12'"
              >
                {{ visual.text }}
              </span>
              <ChevronDown
                class="w-3.5 h-3.5 shrink-0 text-label-tertiary transition-transform duration-150"
                :class="iconEditorOpen ? 'rotate-180' : ''"
              />
            </button>
            <button
              v-if="visual.kind !== 'default'"
              type="button"
              :data-testid="`floating-ball-icon-reset-${ball.id}`"
              class="w-7 h-7 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
              :title="t('settings.floatingBall.iconResetTip')"
              :aria-label="t('settings.floatingBall.iconResetTip')"
              @click="resetBallIcon"
            >
              <RotateCcw class="w-3 h-3" />
            </button>
          </div>
        </div>

        <UiInsetPanel
          v-if="iconEditorOpen"
          :data-testid="`floating-ball-icon-editor-${ball.id}`"
          class="p-2 flex flex-col gap-2 animate-fade-soft"
        >
          <div class="flex flex-col gap-1">
            <div class="flex items-center gap-1.5">
              <input
                type="text"
                :data-testid="`floating-ball-icon-text-input-${ball.id}`"
                :value="iconTextDraft"
                maxlength="32"
                :placeholder="t('settings.floatingBall.iconTextPlaceholder')"
                class="ui-input min-w-0 flex-1 rounded-lg px-2 py-1 text-fs-12"
                @focus="onIconTextFocus"
                @input="onIconTextInput"
                @compositionstart="onIconTextCompositionStart"
                @compositionend="onIconTextCompositionEnd"
                @blur="onIconTextBlur"
              />
              <button
                v-if="iconTextDraft || ball.iconText"
                type="button"
                :data-testid="`floating-ball-icon-text-clear-${ball.id}`"
                class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                :title="t('settings.floatingBall.iconTextClearTip')"
                :aria-label="t('settings.floatingBall.iconTextClearTip')"
                @mousedown.prevent
                @click="clearBallIconText"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
            <p class="text-fs-11 text-label-tertiary leading-snug">
              {{ t('settings.floatingBall.iconTextHint') }}
            </p>
          </div>

          <div class="flex flex-col gap-1 pt-1.5 hairline-t">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-fs-115 text-label-secondary shrink-0">
                {{ t('settings.floatingBall.iconImageLabel') }}
              </span>
              <div class="flex items-center gap-1 justify-end min-w-0">
                <UiButton
                  size="xs"
                  variant="desktop"
                  :data-testid="`floating-ball-icon-image-upload-${ball.id}`"
                  :disabled="uploadDisabled"
                  @click="emit('request-image-upload', ball.id)"
                >
                  <template #icon><ImagePlus class="w-3 h-3 text-sys-blue" /></template>
                  {{
                    uploading
                      ? t('settings.floatingBall.iconImageUploading')
                      : visual.kind === 'image'
                        ? t('settings.floatingBall.iconImageReplaceBtn')
                        : t('settings.floatingBall.iconImageUploadBtn')
                  }}
                </UiButton>
                <button
                  v-if="visual.kind === 'image'"
                  type="button"
                  :data-testid="`floating-ball-icon-image-clear-${ball.id}`"
                  class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                  :title="t('settings.floatingBall.iconImageClearTip')"
                  :aria-label="t('settings.floatingBall.iconImageClearTip')"
                  @click="clearBallIconImage"
                >
                  <X class="w-3 h-3" />
                </button>
              </div>
            </div>
            <p class="text-fs-11 text-label-tertiary leading-snug">
              {{ t('settings.floatingBall.iconImageHint') }}
            </p>
            <p
              v-if="visual.kind === 'image' && visual.isAnimated"
              :data-testid="`floating-ball-icon-gif-perf-hint-${ball.id}`"
              class="text-fs-11 text-amber-700 dark:text-amber-300 leading-snug flex items-start gap-1.5 rounded-lg px-2 py-1.5 bg-amber-500/10 dark:bg-amber-400/10"
            >
              <AlertTriangle class="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>{{ t('settings.floatingBall.iconImageGifPerfHint') }}</span>
            </p>
            <p
              v-if="imageError"
              :data-testid="`floating-ball-icon-image-error-${ball.id}`"
              class="text-fs-11 text-rose-600 dark:text-rose-400 leading-snug"
              role="alert"
            >
              {{ imageError }}
            </p>
          </div>

          <div class="grid grid-cols-6 gap-1">
            <button
              v-for="tile in PRESET_ICON_TILES"
              :key="tile.id"
              type="button"
              :data-testid="`floating-ball-icon-option-${ball.id}-${tile.id}`"
              :aria-pressed="isIconTileSelected(tile.id)"
              :aria-label="getIconTileAriaLabel(tile.id)"
              class="h-7 rounded-lg flex items-center justify-center border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
              :class="
                isIconTileSelected(tile.id)
                  ? 'bg-sky-500/15 border-sky-500/60 text-sky-600 dark:text-sky-300'
                  : 'border-transparent text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
              "
              @click="selectBallPresetIcon(tile.id)"
            >
              <svg
                v-if="!tile.shapes"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                class="w-3.5 h-3.5 shrink-0"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" />
              </svg>
              <VectorShapeSvg v-else :shapes="tile.shapes" class="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>
        </UiInsetPanel>
      </div>

      <div class="flex flex-col gap-1">
        <div class="flex items-center justify-between gap-2">
          <span class="text-label-secondary shrink-0 inline-flex items-center gap-1">
            <Keyboard class="w-3.5 h-3.5 text-sys-blue/80" />
            {{ t('settings.floatingBall.shortcutLabel') }}
          </span>
          <div class="flex items-center gap-1.5 flex-1 min-w-0 max-w-[200px] justify-end">
            <button
              type="button"
              :data-testid="`floating-ball-shortcut-btn-${ball.id}`"
              class="min-w-0 flex-1 rounded-lg px-2.5 py-1 text-fs-115 font-mono text-center border transition-colors cursor-pointer truncate focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50"
              :class="
                capturingShortcut
                  ? 'bg-sky-500/15 border-sky-500 text-sky-600 dark:text-sky-300 font-semibold'
                  : ball.keymap
                    ? 'ui-control text-label-primary font-medium'
                    : 'ui-control text-label-tertiary hover:text-label-secondary'
              "
              :title="t('settings.floatingBall.shortcutHint')"
              @click="startKeyCapture"
              @blur="stopKeyCapture"
              @keydown="onBallKeyCaptureKeyDown"
              @keyup="onBallKeyCaptureKeyUp"
              @mousedown="onBallKeyCaptureMouseDown"
              @mouseup="onBallKeyCaptureMouseUp"
              @contextmenu="onBallKeyCaptureContextMenu"
            >
              {{
                capturingShortcut
                  ? t('settings.floatingBall.shortcutRecording')
                  : ball.keymap
                    ? formatKeymapLabel(ball.keymap)
                    : t('settings.floatingBall.shortcutUnbound')
              }}
            </button>
            <button
              v-if="ball.keymap"
              type="button"
              :data-testid="`floating-ball-shortcut-clear-${ball.id}`"
              class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer"
              :title="t('settings.floatingBall.shortcutClearTip')"
              :aria-label="t('settings.floatingBall.shortcutClearTip')"
              @click="clearBallKeymap"
            >
              <X class="w-3 h-3" />
            </button>
          </div>
        </div>
        <p
          v-if="ball.keymap && conflictingBookmarkName"
          :data-testid="`floating-ball-shortcut-conflict-${ball.id}`"
          class="text-fs-11 text-amber-600 dark:text-amber-400 leading-snug inline-flex items-center gap-1 justify-end"
        >
          <AlertTriangle class="w-3 h-3 shrink-0" />
          <span>
            {{
              t('settings.floatingBall.shortcutConflictBookmark', {
                name: conflictingBookmarkName,
              })
            }}
          </span>
        </p>
        <p
          v-if="ball.keymap === RIGHT_CLICK_KEYMAP"
          :data-testid="`floating-ball-shortcut-rightclick-hint-${ball.id}`"
          class="text-fs-11 text-label-secondary leading-snug flex items-start gap-1.5 rounded-lg px-2 py-1.5 bg-sky-500/8 dark:bg-sky-400/10"
        >
          <Info class="w-3.5 h-3.5 shrink-0 mt-0.5 text-sys-blue" />
          <span>
            {{
              store.gestureConfig.enabled
                ? t('settings.floatingBall.shortcutRightClickWithGestures')
                : t('settings.floatingBall.shortcutRightClickDirect')
            }}
          </span>
        </p>
      </div>
    </div>

    <!-- Actions -->
    <div class="flex flex-wrap items-center justify-between gap-1.5 pt-1 hairline-t">
      <div class="flex flex-wrap items-center gap-1">
        <UiButton size="xs" variant="desktop" @click="store.saveCurrentFloatingBallUrl(ball.id)">
          <template #icon><Bookmark class="w-3 h-3 text-sys-blue" /></template>
          {{ t('settings.floatingBall.saveCurrentBtn') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="primary"
          :disabled="!ball.savedUrl"
          @click="store.navigateFloatingBall(ball.id)"
        >
          <template #icon><Navigation class="w-3 h-3" /></template>
          {{ t('settings.floatingBall.goSavedBtn') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="desktop"
          :disabled="!ball.savedUrl"
          @click="store.clearFloatingBallUrl(ball.id)"
        >
          {{ t('settings.floatingBall.clearBtn') }}
        </UiButton>
        <UiButton
          v-if="ball.displayMode !== 'toolbar'"
          size="xs"
          variant="desktop"
          @click="store.resetFloatingBallPosition(ball.id)"
        >
          <template #icon><RotateCcw class="w-3 h-3" /></template>
          {{ t('settings.floatingBall.resetPosBtn') }}
        </UiButton>
      </div>

      <div class="flex items-center gap-1 ml-auto">
        <UiButton
          size="xs"
          variant="danger"
          data-testid="floating-ball-delete-btn"
          :title="t('settings.floatingBall.deleteBtn')"
          @click="emit('toggle-delete-confirm', ball.id)"
        >
          <template #icon><Trash2 class="w-3 h-3" /></template>
          {{ t('settings.floatingBall.deleteBtn') }}
        </UiButton>
      </div>
    </div>

    <UiConfirmAction
      :open="deleteConfirmOpen"
      tone="rose"
      :description="
        t('settings.floatingBall.deleteConfirmDesc', {
          name: ball.name || t('settings.floatingBall.defaultName'),
        })
      "
      :confirm-label="t('settings.floatingBall.confirmDeleteBtn')"
      confirm-testid="floating-ball-delete-confirm"
      confirm-variant="danger"
      @cancel="emit('cancel-delete-confirm')"
      @confirm="emit('confirm-delete', ball.id)"
    />
  </UiCard>
</template>
