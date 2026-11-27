<script setup lang="ts">
import { useId } from 'vue'

const uid = useId()
const gradId = `gbf-accel-brand-pink-${uid}`
const clipId = `gbf-accel-brand-clip-${uid}`
</script>

<template>
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 512 512"
    class="block select-none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="gradId" x1="10%" y1="5%" x2="85%" y2="90%">
        <stop offset="0%" stop-color="#ff80ab" />
        <stop offset="100%" stop-color="#fb7299" />
      </linearGradient>
      <clipPath :id="clipId">
        <circle cx="256" cy="256" r="232" />
      </clipPath>
    </defs>
    <g :clip-path="`url(#${clipId})`">
      <path d="M -20 -20 L 395 -20 L 245 256 L 90 532 L -20 532 Z" :fill="`url(#${gradId})`" />
      <path d="M 420 -20 L 532 -20 L 532 532 L 118 532 L 265 256 Z" :fill="`url(#${gradId})`" />
      <path
        d="M 380 -20 L 436 -20 L 292 224 L 368 224 L 132 532 L 76 532 L 220 288 L 144 288 Z"
        fill="#ffffff"
      />
    </g>
  </svg>
</template>
