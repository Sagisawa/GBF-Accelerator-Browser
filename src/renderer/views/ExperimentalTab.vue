<script setup lang="ts">
import { ref } from 'vue'
import { FlaskConical } from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()
const pendingAnimRiskConfirm = ref(false)

function onSkipRaidAnimToggle(event: Event): void {
  const input = event.target as HTMLInputElement
  if (input.checked) {
    input.checked = false
    pendingAnimRiskConfirm.value = true
    return
  }
  pendingAnimRiskConfirm.value = false
  void store.setSkipRaidAnimCss(false)
}

async function confirmEnableSkipRaidAnim(): Promise<void> {
  pendingAnimRiskConfirm.value = false
  await store.setSkipRaidAnimCss(true)
}

function cancelEnableSkipRaidAnim(): void {
  pendingAnimRiskConfirm.value = false
}
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <FlaskConical class="w-4 h-4 text-amber-400" />
          <span>关闭展开动画（模拟旧版 Chrome）</span>
          <span class="px-1.5 py-0.2 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-medium text-amber-300">
            实验性
          </span>
        </div>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none shrink-0">
          <input
            type="checkbox"
            :checked="store.layout.skipRaidAnimCss"
            class="accent-sky-500"
            @change="onSkipRaidAnimToggle"
          />
          <span>{{ store.layout.skipRaidAnimCss ? '已开启' : '已关闭' }}</span>
        </label>
      </div>

      <p class="text-[11px] text-slate-400 leading-relaxed">
        默认关闭。用于模仿旧版 Chrome 跳过指令栏展开过渡的界面效果：仅对 <code class="font-mono text-slate-300">game.granbluefantasy.jp</code> / <code class="font-mono text-slate-300">gbf.game.mbga.jp</code> 通过 Chromium 用户样式层（<code class="font-mono text-slate-300">cssOrigin: 'user'</code>）将指令栏（<code class="font-mono text-slate-300">.cnt-raid .prt-command*</code>）展开过渡设为 <code class="font-mono text-slate-300">0.001s</code>，不参与游戏逻辑或任何自动化操作。
      </p>

      <div
        v-if="pendingAnimRiskConfirm && !store.layout.skipRaidAnimCss"
        class="rounded-md bg-amber-950/50 border border-amber-500/40 p-2.5 flex flex-col gap-2 text-[11px] text-amber-100"
      >
        <div class="font-medium text-amber-300">提示：确认开启关闭展开动画？</div>
        <p class="text-amber-100/90 leading-relaxed">
          该选项仅模仿旧版 Chrome 关闭指令栏展开过渡的界面效果，不插入 DOM <code class="font-mono">&lt;style&gt;</code> 节点、不执行任何 JS，实际风险极低；但与旧版 Chrome 渲染特性不同，本方式会改写指令栏元素的 <code class="font-mono">getComputedStyle</code> 过渡时长与 <code class="font-mono">transitionend</code> 耗时，属于对页面样式层的干预，请确认理解并自行决定是否开启。
        </p>
        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
            @click="cancelEnableSkipRaidAnim"
          >
            取消
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium transition-colors cursor-pointer"
            @click="confirmEnableSkipRaidAnim"
          >
            确认开启
          </button>
        </div>
      </div>

      <div
        v-else-if="store.layout.skipRaidAnimCss"
        class="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-800/50 rounded px-2 py-1.5"
      >
        当前已开启模仿旧版 Chrome 关闭展开动画（仅影响指令栏展开过渡样式，风险极低；可随时关闭恢复）。
      </div>
    </section>
  </div>
</template>
