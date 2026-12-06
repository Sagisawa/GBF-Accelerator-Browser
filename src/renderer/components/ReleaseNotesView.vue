<script setup lang="ts">
import { computed } from 'vue'
import { parseReleaseNotesBlocks } from '@shared/releaseNotes'

const props = defineProps<{
  notes: string | null
  emptyText?: string
}>()

const blocks = computed(() => parseReleaseNotesBlocks(props.notes))
</script>

<template>
  <div v-if="blocks.length === 0" class="text-[12px] text-label-tertiary leading-relaxed">
    {{ emptyText ?? '' }}
  </div>

  <div v-else class="flex flex-col gap-2 text-[12px] text-label-secondary leading-relaxed">
    <template v-for="(block, idx) in blocks" :key="idx">
      <h3
        v-if="block.type === 'heading'"
        class="m-0 text-label-primary tracking-tight leading-snug"
        :class="[
          idx > 0 ? 'pt-1.5' : '',
          block.level === 1
            ? 'text-[15px] font-bold'
            : block.level === 2
              ? 'text-[14px] font-bold'
              : 'text-[13px] font-semibold',
        ]"
      >
        {{ block.text }}
      </h3>

      <ul v-else-if="block.type === 'list'" class="flex flex-col gap-1.5 pl-0.5 m-0 list-none">
        <li
          v-for="(item, itemIdx) in block.items"
          :key="itemIdx"
          class="flex items-start gap-2 min-w-0"
        >
          <span
            class="w-1.5 h-1.5 rounded-full bg-sky-500/75 dark:bg-sky-400/80 shrink-0 mt-[7px]"
            aria-hidden="true"
          />
          <span class="min-w-0 break-words">
            <template v-for="(seg, segIdx) in item" :key="segIdx">
              <strong v-if="seg.type === 'bold'" class="font-semibold text-label-primary">{{
                seg.text
              }}</strong>
              <code v-else-if="seg.type === 'code'" class="code-chip">{{ seg.text }}</code>
              <template v-else>{{ seg.text }}</template>
            </template>
          </span>
        </li>
      </ul>

      <p v-else class="m-0 break-words">
        <template v-for="(seg, segIdx) in block.segments" :key="segIdx">
          <strong v-if="seg.type === 'bold'" class="font-semibold text-label-primary">{{
            seg.text
          }}</strong>
          <code v-else-if="seg.type === 'code'" class="code-chip">{{ seg.text }}</code>
          <template v-else>{{ seg.text }}</template>
        </template>
      </p>
    </template>
  </div>
</template>
