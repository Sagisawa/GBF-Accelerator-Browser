<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import {
  AlertTriangle,
  Bookmark,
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
import {
  FLOATING_BALL_MAX_COUNT,
  FLOATING_BALL_MAX_OPACITY,
  FLOATING_BALL_MIN_OPACITY,
  FLOATING_BALL_PRESET_COLORS,
  formatFloatingBallUrlLabel,
  hexToRgb,
  type FloatingBallDisplayMode,
  type FloatingBallItem,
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
    <UiCard v-for="ball in balls" :key="ball.id">
      <div class="flex items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <!-- Mini iOS AssistiveTouch Liquid Glass Live Preview -->
          <div
            class="shrink-0 w-9 h-9 rounded-[11px] border flex items-center justify-center backdrop-blur-md transition-all"
            :style="buildGlassPreviewStyle(ball)"
          >
            <div class="w-6 h-6 rounded-full bg-white/15 border border-white/20 flex items-center justify-center">
              <div
                class="w-3 h-3 rounded-full transition-all"
                :class="
                  ball.savedUrl
                    ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]'
                    : 'bg-white/45 border border-dashed border-white/60'
                "
              />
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
