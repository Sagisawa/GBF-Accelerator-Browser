<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Bookmark,
  CircleDot,
  Navigation,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-vue-next'
import {
  FLOATING_BALL_MAX_COUNT,
  FLOATING_BALL_MAX_OPACITY,
  FLOATING_BALL_MIN_OPACITY,
  FLOATING_BALL_PRESET_COLORS,
  formatFloatingBallUrlLabel,
  hexToRgb,
  type FloatingBallItem,
} from '@shared/floatingBall'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const balls = computed(() => store.floatingBallState.balls)
const activeCount = computed(() => balls.value.filter((b) => b.enabled).length)
const canAddMore = computed(() => balls.value.length < FLOATING_BALL_MAX_COUNT)
const confirmDeleteBallId = ref<string | null>(null)

function handleDeleteBall(ballId: string): void {
  if (confirmDeleteBallId.value !== ballId) {
    confirmDeleteBallId.value = ballId
    return
  }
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
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12.5px]">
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

      <p class="text-[12px] text-label-tertiary leading-relaxed">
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
          <span class="text-[11.5px] font-mono tnum text-label-tertiary">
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

    <UiInsetPanel v-if="balls.length === 0" borderless class="text-[12px] text-center py-4 text-label-tertiary">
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
            class="ui-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold"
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
        class="text-[12px] font-mono break-all px-3 py-2"
      >
        {{
          ball.savedUrl
            ? t('settings.floatingBall.savedLabel', {
                target: formatFloatingBallUrlLabel(ball.savedUrl),
              })
            : t('settings.floatingBall.emptyLabel')
        }}
      </UiInsetPanel>

      <!-- Liquid Glass Tint Color & Density -->
      <div class="flex flex-col gap-2.5 text-[12px]">
        <div class="flex items-center justify-between gap-2">
          <span class="text-label-secondary shrink-0">{{ t('settings.floatingBall.colorLabel') }}</span>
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

        <div class="flex items-center justify-between gap-2">
          <span class="text-label-secondary shrink-0">{{ t('settings.floatingBall.opacityLabel') }}</span>
          <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[200px]">
            <input
              type="range"
              :min="FLOATING_BALL_MIN_OPACITY"
              :max="FLOATING_BALL_MAX_OPACITY"
              step="0.02"
              :value="ball.opacity"
              class="ui-range flex-1 min-w-0"
              @input="
                store.updateFloatingBall(ball.id, {
                  opacity: Number(($event.target as HTMLInputElement).value),
                })
              "
            />
            <span class="w-9 text-right font-mono tnum text-label-secondary">
              {{ Math.round(ball.opacity * 100) }}%
            </span>
          </div>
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
          <UiButton size="xs" variant="desktop" @click="store.resetFloatingBallPosition(ball.id)">
            <template #icon><RotateCcw class="w-3 h-3" /></template>
            {{ t('settings.floatingBall.resetPosBtn') }}
          </UiButton>
        </div>

        <div class="flex items-center gap-1 ml-auto">
          <template v-if="confirmDeleteBallId === ball.id">
            <UiButton
              size="xs"
              variant="desktop"
              @click="confirmDeleteBallId = null"
            >
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="danger"
              data-testid="floating-ball-delete-confirm"
              @click="handleDeleteBall(ball.id)"
            >
              {{ t('settings.floatingBall.confirmDeleteBtn') }}
            </UiButton>
          </template>
          <UiButton
            v-else
            size="xs"
            variant="danger"
            data-testid="floating-ball-delete-btn"
            :title="t('settings.floatingBall.deleteBtn')"
            @click="handleDeleteBall(ball.id)"
          >
            <template #icon><Trash2 class="w-3 h-3" /></template>
            {{ t('settings.floatingBall.deleteBtn') }}
          </UiButton>
        </div>
      </div>
    </UiCard>
  </div>
</template>
