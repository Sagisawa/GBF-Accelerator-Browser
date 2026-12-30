<script setup lang="ts">
import { computed, markRaw, onUnmounted, ref, shallowRef, watch } from 'vue'
import { CircleDot, Plus } from 'lucide-vue-next'
import {
  FLOATING_BALL_MAX_COUNT,
  type FloatingBallIconImageErrorCode,
} from '@shared/floatingBall'
import { useI18n } from '../i18n'
import type { FloatingBallCropRect } from '../lib/floatingBallCropGeometry'
import {
  decodeFloatingBallUploadBitmap,
  exportCropBoxFloatingBallPng,
  exportOriginalFloatingBallPng,
  FLOATING_BALL_UPLOAD_ACCEPT,
  inspectDirectGifUpload,
  inspectDirectPngUpload,
  type DecodedBitmapLike,
  type PrepareFloatingBallImageResult,
} from '../lib/floatingBallImagePrep'
import { useShellStore } from '../stores/shellStore'
import FloatingBallCard from '../components/ui/FloatingBallCard.vue'
import FloatingBallImageCropModal from '../components/ui/FloatingBallImageCropModal.vue'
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
const expandedIconBallId = ref<string | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const pendingUploadBallId = ref<string | null>(null)
const uploadingBallId = ref<string | null>(null)
const iconImageError = ref<{ ballId: string; message: string } | null>(null)
const cropSession = shallowRef<{ ballId: string; bitmap: DecodedBitmapLike } | null>(null)

let isUnmounted = false

const cropTargetBall = computed(() => {
  const session = cropSession.value
  if (!session) return null
  return balls.value.find((b) => b.id === session.ballId) ?? null
})

function closeCropSession(): void {
  const session = cropSession.value
  cropSession.value = null
  if (!session) return
  try {
    session.bitmap.close()
  } catch {
    // Ignore bitmap close errors
  }
}

watch(cropTargetBall, (target) => {
  if (cropSession.value && !target) {
    closeCropSession()
  }
})

watch(
  () => balls.value.map((b) => b.id),
  (ids) => {
    const idSet = new Set(ids)
    if (expandedIconBallId.value && !idSet.has(expandedIconBallId.value)) {
      expandedIconBallId.value = null
      iconImageError.value = null
    }
    if (confirmDeleteBallId.value && !idSet.has(confirmDeleteBallId.value)) {
      confirmDeleteBallId.value = null
    }
  },
)

onUnmounted(() => {
  isUnmounted = true
  closeCropSession()
})

function clearIconImageError(ballId: string): void {
  if (iconImageError.value?.ballId === ballId) {
    iconImageError.value = null
  }
}

function toggleIconEditor(ballId: string): void {
  iconImageError.value = null
  expandedIconBallId.value = expandedIconBallId.value === ballId ? null : ballId
}

function toggleDeleteConfirm(ballId: string): void {
  confirmDeleteBallId.value = confirmDeleteBallId.value === ballId ? null : ballId
}

function confirmDeleteBall(ballId: string): void {
  confirmDeleteBallId.value = null
  if (expandedIconBallId.value === ballId) {
    expandedIconBallId.value = null
  }
  clearIconImageError(ballId)
  if (pendingUploadBallId.value === ballId) {
    pendingUploadBallId.value = null
  }
  if (cropSession.value?.ballId === ballId) {
    closeCropSession()
  }
  void store.removeFloatingBall(ballId)
}

function formatIconImageError(code?: FloatingBallIconImageErrorCode): string {
  switch (code) {
    case 'tooLarge':
      return t('settings.floatingBall.iconImageErrTooLarge')
    case 'gifLimitExceeded':
      return t('settings.floatingBall.iconImageErrGifLimit')
    case 'unsupportedFormat':
      return t('settings.floatingBall.iconImageErrUnsupported')
    case 'encodeFailed':
      return t('settings.floatingBall.iconImageErrEncode')
    case 'notFound':
      return t('settings.floatingBall.iconImageErrNotFound')
    default:
      return t('settings.floatingBall.iconImageErrInvalid')
  }
}

function triggerBallImageUpload(ballId: string): void {
  if (uploadingBallId.value !== null || cropSession.value !== null) return
  clearIconImageError(ballId)
  pendingUploadBallId.value = ballId
  const input = fileInputRef.value
  if (input) {
    input.value = ''
    input.click()
  }
}

async function submitDirectIconImage(ballId: string, bytes: Uint8Array): Promise<void> {
  if (!balls.value.some((b) => b.id === ballId)) {
    iconImageError.value = { ballId, message: formatIconImageError('notFound') }
    return
  }
  const res = await store.setFloatingBallIconImage(ballId, bytes, {
    preserveAspect: true,
  })
  if (isUnmounted) return
  if (!res.ok) {
    iconImageError.value = { ballId, message: formatIconImageError(res.errorCode) }
  }
}

async function onBallImageFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  input.value = ''
  const ballId = pendingUploadBallId.value
  pendingUploadBallId.value = null
  if (!file || !ballId) return
  if (uploadingBallId.value !== null) return

  uploadingBallId.value = ballId
  clearIconImageError(ballId)

  try {
    const directGif = await inspectDirectGifUpload(file)
    if (isUnmounted) return
    if (directGif.kind === 'error') {
      iconImageError.value = { ballId, message: formatIconImageError(directGif.errorCode) }
      return
    }
    if (directGif.kind === 'directGif') {
      await submitDirectIconImage(ballId, directGif.bytes)
      return
    }

    if (directGif.kind === 'notGif') {
      const directPng = await inspectDirectPngUpload(file)
      if (isUnmounted) return
      if (directPng.eligible) {
        await submitDirectIconImage(ballId, directPng.bytes)
        return
      }
    }

    const decoded = await decodeFloatingBallUploadBitmap(file)
    if (isUnmounted) {
      if (decoded.ok) {
        try {
          decoded.bitmap.close()
        } catch {
          // Ignore bitmap close errors
        }
      }
      return
    }
    if (!decoded.ok) {
      iconImageError.value = { ballId, message: formatIconImageError(decoded.errorCode) }
      return
    }
    if (!balls.value.some((b) => b.id === ballId)) {
      decoded.bitmap.close()
      iconImageError.value = { ballId, message: formatIconImageError('notFound') }
      return
    }
    closeCropSession()
    cropSession.value = {
      ballId,
      bitmap: markRaw(decoded.bitmap),
    }
  } catch {
    if (!isUnmounted) {
      iconImageError.value = { ballId, message: formatIconImageError('invalidImage') }
    }
  } finally {
    if (!isUnmounted && uploadingBallId.value === ballId) {
      uploadingBallId.value = null
    }
  }
}

async function submitCroppedSessionImage(
  exportBitmap: (bitmap: DecodedBitmapLike) => Promise<PrepareFloatingBallImageResult>,
): Promise<void> {
  const session = cropSession.value
  if (!session || uploadingBallId.value !== null) return
  const { ballId, bitmap } = session

  uploadingBallId.value = ballId
  clearIconImageError(ballId)

  try {
    const exported = await exportBitmap(bitmap)
    if (isUnmounted) return
    if (!exported.ok) {
      iconImageError.value = { ballId, message: formatIconImageError(exported.errorCode) }
      closeCropSession()
      return
    }
    const res = await store.setFloatingBallIconImage(ballId, exported.bytes, {
      preserveAspect: true,
    })
    if (isUnmounted) return
    closeCropSession()
    if (!res.ok) {
      iconImageError.value = { ballId, message: formatIconImageError(res.errorCode) }
    }
  } catch {
    if (!isUnmounted) {
      closeCropSession()
      iconImageError.value = { ballId, message: formatIconImageError('invalidImage') }
    }
  } finally {
    if (!isUnmounted && uploadingBallId.value === ballId) {
      uploadingBallId.value = null
    }
  }
}

function onCropConfirm(rect: FloatingBallCropRect): void {
  void submitCroppedSessionImage((bitmap) => exportCropBoxFloatingBallPng(bitmap, rect))
}

function onCropUseOriginal(): void {
  void submitCroppedSessionImage((bitmap) => exportOriginalFloatingBallPng(bitmap))
}
</script>

<template>
  <div class="relative h-full overflow-hidden">
    <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125">
      <input
        ref="fileInputRef"
        type="file"
        :accept="FLOATING_BALL_UPLOAD_ACCEPT"
        data-testid="floating-ball-icon-file-input"
        class="hidden"
        @change="onBallImageFileChange"
      />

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

      <UiInsetPanel
        v-if="balls.length === 0"
        borderless
        class="text-fs-12 text-center py-4 text-label-tertiary"
      >
        {{ t('settings.floatingBall.emptyList') }}
      </UiInsetPanel>

      <!-- Individual Floating Ball Cards -->
      <FloatingBallCard
        v-for="ball in balls"
        :key="ball.id"
        :ball="ball"
        :icon-editor-open="expandedIconBallId === ball.id"
        :delete-confirm-open="confirmDeleteBallId === ball.id"
        :uploading="uploadingBallId === ball.id"
        :upload-disabled="uploadingBallId !== null"
        :image-error="iconImageError?.ballId === ball.id ? iconImageError.message : null"
        @toggle-icon-editor="toggleIconEditor"
        @request-image-upload="triggerBallImageUpload"
        @clear-image-error="clearIconImageError"
        @toggle-delete-confirm="toggleDeleteConfirm"
        @cancel-delete-confirm="confirmDeleteBallId = null"
        @confirm-delete="confirmDeleteBall"
      />
    </div>

    <FloatingBallImageCropModal
      v-if="cropSession && cropTargetBall"
      :bitmap="cropSession.bitmap"
      :ball-name="cropTargetBall.name"
      :ball-color="cropTargetBall.color"
      :ball-opacity="cropTargetBall.opacity"
      :ball-saved="Boolean(cropTargetBall.savedUrl)"
      :submitting="uploadingBallId === cropSession.ballId"
      @cancel="closeCropSession"
      @confirm="onCropConfirm"
      @use-original="onCropUseOriginal"
    />
  </div>
</template>
