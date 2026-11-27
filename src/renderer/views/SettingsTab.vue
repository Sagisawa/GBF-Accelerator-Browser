<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Delete, MapPin, MousePointer2, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import {
  formatGestureArrows,
  GESTURE_ACTIONS,
  GestureRecognizer,
  normalizeGesturePattern,
  sanitizeCustomUrl,
  type GestureActionId,
  type GestureDirection,
  type GesturePoint,
} from '@shared/gestures'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

const PRESET_COLORS = ['#38bdf8', '#34d399', '#a78bfa', '#f472b6', '#fbbf24', '#f87171']

// Mouse Gestures state
const newPattern = ref('')
const newAction = ref<GestureActionId>('navCustom')
const newCustomUrl = ref('')
const urlDrafts = reactive<Record<string, string>>({})
const padCanvas = ref<HTMLCanvasElement | null>(null)
const isRecordingPad = ref(false)

const padRecognizer = new GestureRecognizer({
  activationDistancePx: 10,
  stepDistancePx: 22,
})

const config = computed(() => store.gestureConfig)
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
  const nextBindings = config.value.bindings
    .filter((b) => b.pattern !== pattern)
    .map(clonePlainBinding)
  updatePatch({ bindings: nextBindings })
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
  if (event.button !== 2) return
  const canvas = padCanvas.value
  if (!canvas) return
  canvas.setPointerCapture(event.pointerId)
  isRecordingPad.value = true
  padRecognizer.start(toPadLocalPoint(event))
  clearPadCanvas()
}

function onPadPointerMove(event: PointerEvent): void {
  if (!isRecordingPad.value) return
  const res = padRecognizer.move(toPadLocalPoint(event))
  if (res.active) {
    drawPadTrail(res.points)
    if (res.pattern) {
      newPattern.value = res.pattern
    }
  }
}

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

onBeforeUnmount(() => {
  padRecognizer.reset()
})
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <!-- General & Visual Options (Mouse Gestures) -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <MousePointer2 class="w-4 h-4 text-sky-400" />
          <span>鼠标手势</span>
        </div>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            :checked="config.enabled"
            class="accent-sky-500"
            @change="updatePatch({ enabled: ($event.target as HTMLInputElement).checked })"
          />
          <span>{{ config.enabled ? '已启用' : '已关闭' }}</span>
        </label>
      </div>

      <p class="text-[11px] text-slate-400 leading-relaxed">
        在游戏区域按住鼠标右键滑动触发方向手势；轨迹浮层独立渲染，不修改游戏页面任何 DOM 或样式。
      </p>

      <div class="flex flex-col gap-1.5 text-[11px] text-slate-300 border-t border-slate-800/80 pt-2">
        <label class="flex items-center justify-between cursor-pointer">
          <span>显示鼠标轨迹线</span>
          <input
            type="checkbox"
            :checked="config.showTrail"
            class="accent-sky-500"
            @change="updatePatch({ showTrail: ($event.target as HTMLInputElement).checked })"
          />
        </label>
        <label class="flex items-center justify-between cursor-pointer">
          <span>显示方向与动作提示框</span>
          <input
            type="checkbox"
            :checked="config.showHint"
            class="accent-sky-500"
            @change="updatePatch({ showHint: ($event.target as HTMLInputElement).checked })"
          />
        </label>

        <div class="flex items-center justify-between gap-2 pt-0.5">
          <span>轨迹颜色</span>
          <div class="flex items-center gap-1.5">
            <button
              v-for="color in PRESET_COLORS"
              :key="color"
              type="button"
              class="w-4 h-4 rounded-full border transition-transform cursor-pointer"
              :class="
                config.trailColor === color
                  ? 'border-white scale-110'
                  : 'border-slate-700 hover:scale-105'
              "
              :style="{ backgroundColor: color }"
              :title="color"
              @click="updatePatch({ trailColor: color })"
            />
            <input
              type="color"
              :value="config.trailColor"
              class="w-5 h-5 rounded bg-transparent border-0 p-0 cursor-pointer"
              title="自定义颜色"
              @input="updatePatch({ trailColor: ($event.target as HTMLInputElement).value })"
            />
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 pt-0.5">
          <span>轨迹粗细 ({{ config.trailWidth }}px)</span>
          <input
            type="range"
            min="1"
            max="8"
            step="1"
            :value="config.trailWidth"
            class="w-28 accent-sky-500 cursor-pointer"
            @input="updatePatch({ trailWidth: Number(($event.target as HTMLInputElement).value) })"
          />
        </div>
      </div>
    </section>

    <!-- Existing Bindings -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <span class="font-semibold text-slate-100">手势动作映射</span>
        <button
          type="button"
          class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-100 flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
          title="恢复默认手势配置"
          @click="resetDefaults"
        >
          <RotateCcw class="w-3 h-3" />
          <span>恢复默认</span>
        </button>
      </div>

      <div v-if="config.bindings.length === 0" class="text-[11px] text-slate-500 py-3 text-center">
        暂无手势绑定，可在下方添加或点击“恢复默认”。
      </div>

      <div v-else class="flex flex-col gap-1.5">
        <div
          v-for="binding in config.bindings"
          :key="binding.pattern"
          class="flex flex-col gap-1.5 bg-slate-950/75 border border-slate-800/90 rounded-md px-2 py-1.5"
        >
          <div class="flex items-center gap-2">
            <div
              class="min-w-[62px] px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/25 text-sky-300 font-bold text-center tracking-wider shrink-0"
              :title="binding.pattern"
            >
              {{ formatGestureArrows(binding.pattern) }}
            </div>

            <select
              :value="binding.action"
              class="flex-1 min-w-0 bg-slate-900 border border-slate-700/80 rounded px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-sky-500 cursor-pointer"
              @change="
                changeBindingAction(
                  binding.pattern,
                  ($event.target as HTMLSelectElement).value as GestureActionId,
                )
              "
            >
              <option v-for="act in GESTURE_ACTIONS" :key="act.id" :value="act.id">
                {{ act.label }}
              </option>
            </select>

            <button
              type="button"
              class="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
              title="删除该手势"
              @click="removeBinding(binding.pattern)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>

          <div v-if="binding.action === 'navCustom'" class="flex items-center gap-1.5 pl-1">
            <input
              v-model="urlDrafts[binding.pattern]"
              type="text"
              placeholder="https://game.granbluefantasy.jp/#..."
              class="flex-1 min-w-0 bg-slate-900 border rounded px-2 py-1 font-mono text-[11px] text-slate-100 focus:outline-none"
              :class="
                isBindingDraftInvalid(binding.pattern)
                  ? 'border-rose-500/70 focus:border-rose-400'
                  : 'border-slate-700/80 focus:border-sky-500'
              "
              @blur="commitBindingUrl(binding.pattern)"
              @keydown.enter="commitBindingUrl(binding.pattern)"
            />
            <button
              type="button"
              class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
              :title="`设为当前页: ${store.layout.currentUrl}`"
              @click="useCurrentUrlForBinding(binding.pattern)"
            >
              <MapPin class="w-3 h-3" />
              <span>设为当前页</span>
            </button>
          </div>
          <div
            v-if="binding.action === 'navCustom' && isBindingDraftInvalid(binding.pattern)"
            class="pl-1 text-[10px] text-rose-400"
          >
            请输入有效的 http:// 或 https:// 网址
          </div>
        </div>
      </div>
    </section>

    <!-- Add / Record Custom Binding -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between">
        <span class="font-semibold text-slate-100">新增 / 修改手势</span>
        <span v-if="newPattern" class="font-bold text-sky-300 tracking-wider">
          {{ formatGestureArrows(newPattern) }}
        </span>
      </div>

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
          class="flex-1 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-sm transition-colors cursor-pointer"
          @click="appendDirection(dir.id)"
        >
          {{ dir.arrow }}
        </button>
        <button
          type="button"
          class="px-2 py-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
          title="退格"
          @click="backspacePattern"
        >
          <Delete class="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          class="px-2 py-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
          @click="clearPattern"
        >
          清空
        </button>
      </div>

      <!-- Live Right-Button Recording Pad -->
      <div
        class="relative h-24 rounded-md bg-slate-950/90 border border-dashed border-slate-700 flex items-center justify-center overflow-hidden select-none"
        @contextmenu.prevent
      >
        <canvas
          ref="padCanvas"
          class="absolute inset-0 w-full h-full cursor-crosshair"
          @pointerdown="onPadPointerDown"
          @pointermove="onPadPointerMove"
          @pointerup="onPadPointerEnd"
          @pointercancel="onPadPointerEnd"
        />
        <span class="pointer-events-none text-[11px] text-slate-500 text-center px-3">
          {{
            newPattern
              ? `已录制：${formatGestureArrows(newPattern)}`
              : '按住鼠标右键在此区域划动可直接录制方向（如 ↓ →）'
          }}
        </span>
      </div>

      <div class="flex items-center gap-2">
        <select
          v-model="newAction"
          class="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none focus:border-sky-500 cursor-pointer"
        >
          <option v-for="act in GESTURE_ACTIONS" :key="act.id" :value="act.id">
            {{ act.label }} — {{ act.description }}
          </option>
        </select>

        <button
          type="button"
          :disabled="!canSaveNew"
          class="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0"
          @click="saveNewBinding"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>{{ existingBindingForNew ? '覆盖更新' : '添加' }}</span>
        </button>
      </div>

      <div v-if="newAction === 'navCustom'" class="flex flex-col gap-1">
        <div class="flex items-center gap-1.5">
          <input
            v-model="newCustomUrl"
            type="text"
            placeholder="https://game.granbluefantasy.jp/#..."
            class="flex-1 min-w-0 bg-slate-950 border rounded px-2 py-1.5 font-mono text-[11px] text-slate-100 focus:outline-none"
            :class="
              newCustomUrl.trim() && !newCustomUrlValid
                ? 'border-rose-500/70 focus:border-rose-400'
                : 'border-slate-800 focus:border-sky-500'
            "
          />
          <button
            type="button"
            class="px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
            :title="`填入当前页: ${store.layout.currentUrl}`"
            @click="useCurrentUrlForNew"
          >
            <MapPin class="w-3 h-3" />
            <span>设为当前页</span>
          </button>
        </div>
        <div class="text-[10px] text-slate-500 truncate" :title="store.layout.currentUrl">
          当前页：{{ store.layout.currentUrl }}
        </div>
      </div>
    </section>
  </div>
</template>
