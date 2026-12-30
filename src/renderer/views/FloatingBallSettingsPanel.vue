<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  CircleDot,
  Info,
  Keyboard,
  Navigation,
  Plus,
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
  FLOATING_BALL_MAX_COUNT,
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
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiConfirmAction from '../components/ui/UiConfirmAction.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiRange from '../components/ui/UiRange.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'
import VectorShapeSvg from '../components/ui/VectorShapeSvg.vue'

const store = useShellStore()
const { t } = useI18n()

const balls = computed(() => store.floatingBallState.balls)
const displayModeOptions = computed(() => [
  { value: 'overlay', label: t('settings.floatingBall.displayModeOverlay') },
  { value: 'toolbar', label: t('settings.floatingBall.displayModeToolbar') },
])
const activeCount = computed(() => balls.value.filter((b) => b.enabled).length)
const canAddMore = computed(() => balls.value.length < FLOATING_BALL_MAX_COUNT)
const confirmDeleteBallId = ref<string | null>(null)
const capturingBallId = ref<string | null>(null)
const expandedIconBallId = ref<string | null>(null)
const iconTextDraft = ref('')
const lastSubmittedIconText = ref<string | null>(null)
const focusedIconTextBallId = ref<string | null>(null)
const composingIconTextBallId = ref<string | null>(null)

function clearExpandedIconState(): void {
  expandedIconBallId.value = null
  iconTextDraft.value = ''
  lastSubmittedIconText.value = null
  focusedIconTextBallId.value = null
  composingIconTextBallId.value = null
}

watch(
  () => {
    const id = expandedIconBallId.value
    if (!id) return null
    const found = balls.value.find((b) => b.id === id)
    return found ? (found.iconText ?? '') : undefined
  },
  (nextText) => {
    const id = expandedIconBallId.value
    if (!id || nextText === null) return
    if (nextText === undefined) {
      clearExpandedIconState()
      return
    }
    if (composingIconTextBallId.value === id || focusedIconTextBallId.value === id) return
    iconTextDraft.value = nextText
    lastSubmittedIconText.value = sanitizeFloatingBallIconText(nextText)
  },
)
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

function getConflictingBookmarkName(keymap: string): string | null {
  const cleaned = keymap.trim()
  if (!cleaned) return null
  const conflict = store.bookmarkState.list.find(
    (item) => item.keymap.trim() === cleaned && item.url && item.url !== 'none',
  )
  return conflict ? conflict.name : null
}

function startKeyCapture(ballId: string, event: MouseEvent): void {
  if (capturingBallId.value === ballId) {
    capturingBallId.value = null
    return
  }
  capturingBallId.value = ballId
  const el = event.currentTarget
  if (el instanceof HTMLElement) {
    el.focus()
  }
}

function stopKeyCapture(ballId: string): void {
  if (capturingBallId.value === ballId) {
    capturingBallId.value = null
  }
}

function clearBallKeymap(ballId: string): void {
  if (capturingBallId.value === ballId) {
    capturingBallId.value = null
  }
  void store.updateFloatingBall(ballId, { keymap: '' })
}

function onBallKeyCaptureKeyDown(ballId: string, event: KeyboardEvent): void {
  if (capturingBallId.value !== ballId) return
  event.preventDefault()
  event.stopPropagation()
  if (event.code === 'Escape') {
    capturingBallId.value = null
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
  capturingBallId.value = null
  void store.updateFloatingBall(ballId, { keymap: formatted })
}

function onBallKeyCaptureMouseDown(ballId: string, event: MouseEvent): void {
  if (capturingBallId.value !== ballId) return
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
  capturingBallId.value = null
  void store.updateFloatingBall(ballId, { keymap: formatted })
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
      (capturingBallId.value !== null ||
        suppressRightClickUntilRelease ||
        Date.now() <= suppressNextContextMenuUntil))
  ) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function onBallKeyCaptureContextMenu(ballId: string, event: MouseEvent): void {
  if (
    capturingBallId.value === ballId ||
    suppressRightClickUntilRelease ||
    Date.now() <= suppressNextContextMenuUntil
  ) {
    suppressNextContextMenuUntil = 0
    event.preventDefault()
    event.stopPropagation()
  }
}

function requestDeleteBall(ballId: string): void {
  confirmDeleteBallId.value = confirmDeleteBallId.value === ballId ? null : ballId
}

function confirmDeleteBall(ballId: string): void {
  confirmDeleteBallId.value = null
  if (expandedIconBallId.value === ballId) {
    clearExpandedIconState()
  }
  void store.removeFloatingBall(ballId)
}

function buildGlassPreviewStyle(ball: FloatingBallItem): Record<string, string> {
  const { r, g, b } = hexToRgb(ball.color)
  const alpha = ball.opacity
  return {
    background: `radial-gradient(circle at 28% 18%, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 58%), linear-gradient(155deg, rgba(${r}, ${g}, ${b}, ${(alpha * 0.46).toFixed(3)}), rgba(15, 23, 42, ${(alpha * 0.56).toFixed(3)}))`,
    borderColor: ball.savedUrl
      ? `rgba(${r}, ${g}, ${b}, 0.7)`
      : 'rgba(255, 255, 255, 0.28)',
    boxShadow: ball.savedUrl
      ? `0 4px 12px -2px rgba(${r}, ${g}, ${b}, 0.42), inset 0 1px 1px rgba(255,255,255,0.42)`
      : '0 4px 10px -3px rgba(0,0,0,0.35), inset 0 1px 1px rgba(255,255,255,0.35)',
    opacity: String(Math.max(0.55, alpha)),
  }
}

function onBallDisplayModeChange(ballId: string, value: string): void {
  const displayMode: FloatingBallDisplayMode = value === 'toolbar' ? 'toolbar' : 'overlay'
  void store.updateFloatingBall(ballId, { displayMode })
}

function onNameChange(ball: FloatingBallItem, event: Event): void {
  const value = (event.target as HTMLInputElement).value.trim()
  if (!value || value === ball.name) {
    ;(event.target as HTMLInputElement).value = ball.name
    return
  }
  void store.updateFloatingBall(ball.id, { name: value })
}

const PRESET_ICON_TILES: ReadonlyArray<{
  id: FloatingBallIconId
  shapes: readonly BookmarkIconSvgShape[] | null
}> = FLOATING_BALL_ICON_IDS.map((id) => ({
  id,
  shapes: getFloatingBallIconSvgShapes(id),
}))

interface BallCardViewModel {
  ball: FloatingBallItem
  visual: FloatingBallVisual
  iconShapes: readonly BookmarkIconSvgShape[]
  sizePx: number
  glassPreviewStyle: Record<string, string>
}

const ballCards = computed<BallCardViewModel[]>(() =>
  balls.value.map((ball) => {
    const visual = resolveFloatingBallVisual(ball)
    return {
      ball,
      visual,
      iconShapes: visual.kind === 'icon' ? (getFloatingBallIconSvgShapes(visual.icon) ?? []) : [],
      sizePx: resolveFloatingBallSize(ball.size),
      glassPreviewStyle: buildGlassPreviewStyle(ball),
    }
  }),
)

function getIconTileAriaLabel(iconId: FloatingBallIconId): string {
  return iconId === DEFAULT_FLOATING_BALL_ICON
    ? t('settings.floatingBall.iconDefault')
    : t(`common.iconNames.${iconId}`)
}

function isIconTileSelected(visual: FloatingBallVisual, iconId: FloatingBallIconId): boolean {
  if (visual.kind === 'text') return false
  if (iconId === DEFAULT_FLOATING_BALL_ICON) return visual.kind === 'default'
  return visual.kind === 'icon' && visual.icon === iconId
}

function toggleIconPicker(ball: FloatingBallItem): void {
  if (expandedIconBallId.value === ball.id) {
    clearExpandedIconState()
    return
  }
  expandedIconBallId.value = ball.id
  const initial = ball.iconText ?? ''
  iconTextDraft.value = initial
  lastSubmittedIconText.value = sanitizeFloatingBallIconText(initial)
  focusedIconTextBallId.value = null
  composingIconTextBallId.value = null
}

function selectBallPresetIcon(ballId: string, iconId: FloatingBallIconId): void {
  if (expandedIconBallId.value === ballId) {
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
  }
  if (composingIconTextBallId.value === ballId) {
    composingIconTextBallId.value = null
  }
  void store.updateFloatingBall(ballId, { icon: iconId, iconText: '' })
}

function resetBallIcon(ballId: string): void {
  if (expandedIconBallId.value === ballId) {
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
  }
  if (composingIconTextBallId.value === ballId) {
    composingIconTextBallId.value = null
  }
  void store.updateFloatingBall(ballId, { icon: DEFAULT_FLOATING_BALL_ICON, iconText: '' })
}

function commitBallIconText(ball: FloatingBallItem, inputEl: HTMLInputElement): void {
  const cleaned = sanitizeFloatingBallIconText(inputEl.value)
  iconTextDraft.value = cleaned
  if (inputEl.value !== cleaned) {
    inputEl.value = cleaned
  }
  const baseline =
    expandedIconBallId.value === ball.id && lastSubmittedIconText.value !== null
      ? lastSubmittedIconText.value
      : sanitizeFloatingBallIconText(ball.iconText)
  if (cleaned === baseline) return
  if (expandedIconBallId.value === ball.id) {
    lastSubmittedIconText.value = cleaned
  }
  if (cleaned) {
    void store.updateFloatingBall(ball.id, { icon: DEFAULT_FLOATING_BALL_ICON, iconText: cleaned })
  } else {
    void store.updateFloatingBall(ball.id, { iconText: '' })
  }
}

function onIconTextFocus(ballId: string): void {
  focusedIconTextBallId.value = ballId
}

function onIconTextInput(ball: FloatingBallItem, event: Event): void {
  const inputEl = event.target as HTMLInputElement
  if (composingIconTextBallId.value === ball.id) {
    iconTextDraft.value = inputEl.value
    return
  }
  commitBallIconText(ball, inputEl)
}

function onIconTextCompositionStart(ballId: string): void {
  composingIconTextBallId.value = ballId
}

function onIconTextCompositionEnd(ball: FloatingBallItem, event: Event): void {
  if (composingIconTextBallId.value === ball.id) {
    composingIconTextBallId.value = null
  }
  commitBallIconText(ball, event.target as HTMLInputElement)
}

function onIconTextBlur(ball: FloatingBallItem, event: Event): void {
  const wasComposing = composingIconTextBallId.value === ball.id
  if (focusedIconTextBallId.value === ball.id) {
    focusedIconTextBallId.value = null
  }
  if (wasComposing) {
    composingIconTextBallId.value = null
    const committed =
      expandedIconBallId.value === ball.id && lastSubmittedIconText.value !== null
        ? lastSubmittedIconText.value
        : sanitizeFloatingBallIconText(ball.iconText)
    iconTextDraft.value = committed
    const inputEl = event.target as HTMLInputElement
    if (inputEl.value !== committed) {
      inputEl.value = committed
    }
    return
  }
  commitBallIconText(ball, event.target as HTMLInputElement)
}

function clearBallIconText(ballId: string): void {
  const hadCommittedText =
    (expandedIconBallId.value === ballId && Boolean(lastSubmittedIconText.value)) ||
    Boolean(balls.value.find((b) => b.id === ballId)?.iconText)
  if (expandedIconBallId.value === ballId) {
    iconTextDraft.value = ''
    lastSubmittedIconText.value = ''
  }
  if (composingIconTextBallId.value === ballId) {
    composingIconTextBallId.value = null
  }
  if (hadCommittedText) {
    void store.updateFloatingBall(ballId, { iconText: '' })
  }
}

function onBallSizeChange(ballId: string, nextSize: number): void {
  void store.updateFloatingBall(ballId, { size: nextSize })
}

function resetBallSize(ballId: string): void {
  void store.updateFloatingBall(ballId, { size: FLOATING_BALL_SIZE_PX })
}
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125">
    <!-- Master Control Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.floatingBall.title')">
        <template #icon><CircleDot class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="blue" mono>
            {{
              t('settings.floatingBall.countBadge', {
                enabled: activeCount,
                total: balls.length,
              })
            }}
          </UiBadge>
        </template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.floatingBallState.enabled"
            :aria-label="t('settings.floatingBall.ariaLabel')"
            @update:model-value="store.setFloatingBallEnabled($event)"
          />
        </template>
      </UiCardHeader>

      <p class="text-fs-12 text-label-tertiary leading-relaxed">
        {{ t('settings.floatingBall.description') }}
      </p>

      <div class="flex flex-col hairline-t">
        <UiSettingRow
          :label="t('settings.floatingBall.reloadOnSameUrlLabel')"
          :description="t('settings.floatingBall.reloadOnSameUrlDesc')"
          :model-value="store.floatingBallState.reloadOnSameUrl"
          @update:model-value="store.setFloatingBallReloadOnSameUrl($event)"
        />
        <div class="flex items-center justify-between gap-2 pt-2.5">
          <span class="text-fs-115 font-mono tnum text-label-tertiary">
            {{ balls.length }} / {{ FLOATING_BALL_MAX_COUNT }}
          </span>
          <UiButton
            size="sm"
            variant="primary"
            :disabled="!canAddMore"
            @click="store.addFloatingBall()"
          >
            <template #icon><Plus class="w-3.5 h-3.5" /></template>
            {{ t('settings.floatingBall.addBtn') }}
          </UiButton>
        </div>
      </div>
    </UiCard>

    <UiInsetPanel v-if="balls.length === 0" borderless class="text-fs-12 text-center py-4 text-label-tertiary">
      {{ t('settings.floatingBall.emptyList') }}
    </UiInsetPanel>

    <!-- Individual Floating Ball Cards -->
    <UiCard
      v-for="{ ball, visual, iconShapes, sizePx, glassPreviewStyle } in ballCards"
      :key="ball.id"
    >
      <div class="flex items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <!-- Mini iOS AssistiveTouch Liquid Glass Live Preview -->
          <div
            :data-testid="`floating-ball-preview-${ball.id}`"
            class="shrink-0 w-9 h-9 rounded-[11px] border flex items-center justify-center backdrop-blur-md transition-all"
            :style="glassPreviewStyle"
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
              v-else
              class="w-6 h-6 rounded-md flex items-center justify-center border font-bold leading-none whitespace-nowrap transition-all"
              :class="[
                ball.savedUrl
                  ? 'bg-white/18 border-white/55 text-white opacity-100'
                  : 'bg-white/8 border-dashed border-white/40 text-white/70 opacity-70',
                visual.isCompactTwoChar
                  ? 'text-fs-105'
                  : 'text-fs-13',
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
            @change="onNameChange(ball, $event)"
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

      <!-- Display Position, Tint Color & Density -->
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
            @update:model-value="onBallDisplayModeChange(ball.id, $event)"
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
              @update:model-value="onBallSizeChange(ball.id, $event)"
            />
            <span
              :data-testid="`floating-ball-size-value-${ball.id}`"
              class="w-9 text-right font-mono tnum text-label-secondary shrink-0"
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
              @click="resetBallSize(ball.id)"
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
                :aria-expanded="expandedIconBallId === ball.id"
                :aria-label="t('settings.floatingBall.iconLabel')"
                class="h-7 rounded-lg px-2.5 ui-control inline-flex items-center gap-1.5 cursor-pointer text-label-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                @click="toggleIconPicker(ball)"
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
                  v-else
                  class="min-w-[14px] text-center font-bold leading-none whitespace-nowrap"
                  :class="visual.isCompactTwoChar ? 'text-fs-11' : 'text-fs-12'"
                >
                  {{ visual.text }}
                </span>
                <ChevronDown
                  class="w-3.5 h-3.5 shrink-0 text-label-tertiary transition-transform duration-150"
                  :class="expandedIconBallId === ball.id ? 'rotate-180' : ''"
                />
              </button>
              <button
                v-if="visual.kind !== 'default'"
                type="button"
                :data-testid="`floating-ball-icon-reset-${ball.id}`"
                class="w-7 h-7 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                :title="t('settings.floatingBall.iconResetTip')"
                :aria-label="t('settings.floatingBall.iconResetTip')"
                @click="resetBallIcon(ball.id)"
              >
                <RotateCcw class="w-3 h-3" />
              </button>
            </div>
          </div>

          <UiInsetPanel
            v-if="expandedIconBallId === ball.id"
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
                  @focus="onIconTextFocus(ball.id)"
                  @input="onIconTextInput(ball, $event)"
                  @compositionstart="onIconTextCompositionStart(ball.id)"
                  @compositionend="onIconTextCompositionEnd(ball, $event)"
                  @blur="onIconTextBlur(ball, $event)"
                />
                <button
                  v-if="iconTextDraft || ball.iconText"
                  type="button"
                  :data-testid="`floating-ball-icon-text-clear-${ball.id}`"
                  class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                  :title="t('settings.floatingBall.iconTextClearTip')"
                  :aria-label="t('settings.floatingBall.iconTextClearTip')"
                  @mousedown.prevent
                  @click="clearBallIconText(ball.id)"
                >
                  <X class="w-3 h-3" />
                </button>
              </div>
              <p class="text-fs-11 text-label-tertiary leading-snug">
                {{ t('settings.floatingBall.iconTextHint') }}
              </p>
            </div>

            <div class="grid grid-cols-6 gap-1">
              <button
                v-for="tile in PRESET_ICON_TILES"
                :key="tile.id"
                type="button"
                :data-testid="`floating-ball-icon-option-${ball.id}-${tile.id}`"
                :aria-pressed="isIconTileSelected(visual, tile.id)"
                :aria-label="getIconTileAriaLabel(tile.id)"
                class="h-7 rounded-lg flex items-center justify-center border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                :class="
                  isIconTileSelected(visual, tile.id)
                    ? 'bg-sky-500/15 border-sky-500/60 text-sky-600 dark:text-sky-300'
                    : 'border-transparent text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                "
                @click="selectBallPresetIcon(ball.id, tile.id)"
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
                  capturingBallId === ball.id
                    ? 'bg-sky-500/15 border-sky-500 text-sky-600 dark:text-sky-300 font-semibold'
                    : ball.keymap
                      ? 'ui-control text-label-primary font-medium'
                      : 'ui-control text-label-tertiary hover:text-label-secondary'
                "
                :title="t('settings.floatingBall.shortcutHint')"
                @click="startKeyCapture(ball.id, $event)"
                @blur="stopKeyCapture(ball.id)"
                @keydown="onBallKeyCaptureKeyDown(ball.id, $event)"
                @keyup="onBallKeyCaptureKeyUp($event)"
                @mousedown="onBallKeyCaptureMouseDown(ball.id, $event)"
                @mouseup="onBallKeyCaptureMouseUp($event)"
                @contextmenu="onBallKeyCaptureContextMenu(ball.id, $event)"
              >
                {{
                  capturingBallId === ball.id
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
                @click="clearBallKeymap(ball.id)"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
          </div>
          <p
            v-if="ball.keymap && getConflictingBookmarkName(ball.keymap)"
            :data-testid="`floating-ball-shortcut-conflict-${ball.id}`"
            class="text-fs-11 text-amber-600 dark:text-amber-400 leading-snug inline-flex items-center gap-1 justify-end"
          >
            <AlertTriangle class="w-3 h-3 shrink-0" />
            <span>
              {{
                t('settings.floatingBall.shortcutConflictBookmark', {
                  name: getConflictingBookmarkName(ball.keymap) ?? '',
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
            @click="requestDeleteBall(ball.id)"
          >
            <template #icon><Trash2 class="w-3 h-3" /></template>
            {{ t('settings.floatingBall.deleteBtn') }}
          </UiButton>
        </div>
      </div>

      <UiConfirmAction
        :open="confirmDeleteBallId === ball.id"
        tone="rose"
        :description="t('settings.floatingBall.deleteConfirmDesc', { name: ball.name || t('settings.floatingBall.defaultName') })"
        :confirm-label="t('settings.floatingBall.confirmDeleteBtn')"
        confirm-testid="floating-ball-delete-confirm"
        confirm-variant="danger"
        @cancel="confirmDeleteBallId = null"
        @confirm="confirmDeleteBall(ball.id)"
      />
    </UiCard>
  </div>
</template>
