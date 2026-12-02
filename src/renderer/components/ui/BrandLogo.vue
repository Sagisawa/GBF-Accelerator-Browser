<script setup lang="ts">
import { useId } from 'vue'
import NightcapLayer from './NightcapLayer.vue'

const uid = useId()
const gradId = `gbf-accel-brand-pink-${uid}`
const clipId = `gbf-accel-brand-clip-${uid}`

const darkBgId = `gbf-accel-dark-bg-${uid}`
const darkBoltId = `gbf-accel-dark-bolt-${uid}`
const darkRimId = `gbf-accel-dark-rim-${uid}`
const darkGlowId = `gbf-accel-dark-glow-${uid}`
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

      <radialGradient :id="darkBgId" cx="24%" cy="18%" r="90%">
        <stop offset="0%" stop-color="#1d3254" />
        <stop offset="50%" stop-color="#101b30" />
        <stop offset="100%" stop-color="#070c17" />
      </radialGradient>
      <linearGradient :id="darkBoltId" x1="75%" y1="0%" x2="20%" y2="100%">
        <stop offset="0%" stop-color="#7dd3fc" />
        <stop offset="45%" stop-color="#818cf8" />
        <stop offset="100%" stop-color="#fb7299" />
      </linearGradient>
      <linearGradient :id="darkRimId" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="rgba(125,211,252,0.68)" />
        <stop offset="50%" stop-color="rgba(129,140,248,0.25)" />
        <stop offset="100%" stop-color="rgba(251,114,153,0.58)" />
      </linearGradient>
      <filter :id="darkGlowId" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="0" stdDeviation="19" flood-color="#38bdf8" flood-opacity="0.52" />
      </filter>
    </defs>

    <!-- Shared circular disc stage that smoothly morphs & cross-fades between light and dark -->
    <g class="brand-disc-stage">
      <g class="brand-light-layer" :clip-path="`url(#${clipId})`">
        <path d="M -20 -20 L 395 -20 L 245 256 L 90 532 L -20 532 Z" :fill="`url(#${gradId})`" />
        <path d="M 420 -20 L 532 -20 L 532 532 L 118 532 L 265 256 Z" :fill="`url(#${gradId})`" />
        <path
          d="M 380 -20 L 436 -20 L 292 224 L 368 224 L 132 532 L 76 532 L 220 288 L 144 288 Z"
          fill="#ffffff"
        />
      </g>

      <g class="brand-dark-layer">
        <g :clip-path="`url(#${clipId})`">
          <rect x="0" y="0" width="512" height="512" :fill="`url(#${darkBgId})`" />
          <path
            d="M 380 -20 L 436 -20 L 292 224 L 368 224 L 132 532 L 76 532 L 220 288 L 144 288 Z"
            :fill="`url(#${darkBoltId})`"
            :filter="`url(#${darkGlowId})`"
          />
        </g>
        <circle
          cx="256"
          cy="256"
          r="228.5"
          fill="none"
          :stroke="`url(#${darkRimId})`"
          stroke-width="8.37"
        />
      </g>
    </g>

    <NightcapLayer />
  </svg>
</template>
