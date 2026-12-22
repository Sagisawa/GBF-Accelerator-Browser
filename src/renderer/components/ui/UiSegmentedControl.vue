<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: ReadonlyArray<{ value: string; label: string }>
    size?: 'xs' | 'sm'
    disabled?: boolean
  }>(),
  {
    size: 'sm',
    disabled: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string, event: MouseEvent]
}>()

const containerRef = ref<HTMLElement | null>(null)
const buttonRefs = new Map<string, HTMLButtonElement>()
const pill = ref<{ x: number; width: number; ready: boolean; animate: boolean }>({
  x: 0,
  width: 0,
  ready: false,
  animate: false,
})
let lastActiveValue: string | undefined
let resizeObserver: ResizeObserver | null = null

const activeIndex = computed(() => props.options.findIndex((opt) => opt.value === props.modelValue))

function setButtonRef(value: string, el: unknown): void {
  const prev = buttonRefs.get(value)
  if (prev === el) return
  if (prev) {
    resizeObserver?.unobserve(prev)
  }
  if (el instanceof HTMLButtonElement) {
    buttonRefs.set(value, el)
    resizeObserver?.observe(el)
  } else {
    buttonRefs.delete(value)
  }
}

function updatePill(animate: boolean): void {
  const container = containerRef.value
  const btn = activeIndex.value >= 0 ? buttonRefs.get(props.modelValue) : undefined
  if (!container || !btn || btn.offsetWidth <= 0) {
    pill.value = { x: 0, width: 0, ready: false, animate: false }
    lastActiveValue = undefined
    return
  }
  const valueChanged = lastActiveValue !== undefined && lastActiveValue !== props.modelValue
  const shouldAnimate = animate && pill.value.ready && valueChanged
  lastActiveValue = props.modelValue
  pill.value = {
    x: btn.offsetLeft,
    width: btn.offsetWidth,
    ready: true,
    animate: shouldAnimate,
  }
}

watch(
  containerRef,
  async (el) => {
    resizeObserver?.disconnect()
    resizeObserver = null
    if (!el) {
      pill.value = { x: 0, width: 0, ready: false, animate: false }
      lastActiveValue = undefined
      return
    }
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        updatePill(false)
      })
      resizeObserver.observe(el)
      for (const btn of buttonRefs.values()) {
        resizeObserver.observe(btn)
      }
    }
    await nextTick()
    updatePill(false)
  },
  { flush: 'post' },
)

watch(
  [() => props.modelValue, () => props.options, () => props.size],
  async () => {
    await nextTick()
    updatePill(true)
  },
  { flush: 'post', deep: true },
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div
    ref="containerRef"
    class="relative inset-panel rounded-full p-0.5 flex items-center select-none max-w-full overflow-hidden"
  >
    <div
      v-if="pill.ready"
      class="liquid-pill absolute top-0.5 bottom-0.5 left-0 rounded-full pointer-events-none z-0"
      :class="
        pill.animate
          ? 'transition-[transform,width] duration-[240ms] ease-fluid'
          : ''
      "
      :style="{
        width: `${pill.width}px`,
        transform: `translate3d(${pill.x}px, 0, 0)`,
      }"
      aria-hidden="true"
    />
    <button
      v-for="opt in options"
      :key="opt.value"
      :ref="(el) => setButtonRef(opt.value, el)"
      type="button"
      :disabled="disabled"
      :title="opt.label"
      :data-label="opt.label"
      class="ui-segmented-btn relative z-10 flex-auto min-w-0 rounded-full transition-colors duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis text-center disabled:opacity-50"
      :class="[
        size === 'xs' ? 'px-2 py-1 text-fs-11' : 'px-2.5 py-1.5 text-fs-12',
        props.modelValue === opt.value
          ? 'text-sys-blue font-bold'
          : 'text-label-secondary hover:text-label-primary font-medium',
      ]"
      @click="emit('update:modelValue', opt.value, $event)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>
