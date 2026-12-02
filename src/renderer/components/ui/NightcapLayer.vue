<script setup lang="ts">
import { useId } from 'vue'

const uid = useId()
const capBodyId = `gbf-nightcap-body-${uid}`
const capBrimId = `gbf-nightcap-brim-${uid}`
const capPomId = `gbf-nightcap-pom-${uid}`
const capShadowId = `gbf-nightcap-shadow-${uid}`
</script>

<template>
  <g class="brand-nightcap-wrap">
    <defs>
      <linearGradient :id="capBodyId" x1="75%" y1="15%" x2="10%" y2="85%">
        <stop offset="0%" stop-color="#38bdf8" />
        <stop offset="48%" stop-color="#6366f1" />
        <stop offset="100%" stop-color="#312e81" />
      </linearGradient>
      <linearGradient :id="capBrimId" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#f8fafc" />
        <stop offset="55%" stop-color="#e0f2fe" />
        <stop offset="100%" stop-color="#bae6fd" />
      </linearGradient>
      <radialGradient :id="capPomId" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="65%" stop-color="#e0f2fe" />
        <stop offset="100%" stop-color="#93c5fd" />
      </radialGradient>
      <filter :id="capShadowId" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#020617" flood-opacity="0.55" />
      </filter>
    </defs>

    <g transform="translate(18, 12) rotate(-12 260 220)" :filter="`url(#${capShadowId})`">
      <g class="brand-nightcap-motion">
        <path
          d="M 380 144 C 362 80, 320 42, 260 38 C 194 34, 114 68, 84 136 C 74 158, 78 180, 92 188 C 110 194, 128 168, 146 148 Z"
          :fill="`url(#${capBodyId})`"
        />
        <path
          d="M 192 64 C 234 50, 286 60, 318 94"
          fill="none"
          stroke="rgba(186,230,253,0.34)"
          stroke-width="7"
          stroke-linecap="round"
        />
        <path
          class="brand-nightcap-star"
          d="M 225 68 L 231 82 L 245 88 L 231 94 L 225 108 L 219 94 L 205 88 L 219 82 Z"
          fill="#fde68a"
          opacity="0.96"
        />
        <circle cx="176" cy="96" r="5.5" fill="#bae6fd" opacity="0.88" />
        <circle cx="92" cy="188" r="30" :fill="`url(#${capPomId})`" />
        <path
          d="M 116 142 C 176 116, 336 116, 396 142 C 410 148, 410 170, 394 176 C 328 154, 180 154, 118 176 C 102 170, 102 148, 116 142 Z"
          :fill="`url(#${capBrimId})`"
        />
        <path
          d="M 122 173 C 184 152, 326 152, 390 173"
          fill="none"
          stroke="rgba(56,189,248,0.35)"
          stroke-width="4"
          stroke-linecap="round"
        />
      </g>
    </g>
  </g>
</template>
