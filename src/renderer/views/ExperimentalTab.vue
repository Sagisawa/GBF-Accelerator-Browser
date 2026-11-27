<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  FlaskConical,
  Keyboard,
  Minus,
  Monitor,
  Palette,
  Pin,
  Plus,
  Sparkles,
} from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ZOOM_FACTOR,
  type AppTheme,
  type WindowDockSide,
} from '@shared/types'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'

const store = useShellStore()

const THEME_OPTIONS: ReadonlyArray<{ value: AppTheme; label: string }> = [
  { value: 'dark', label: '深色模式' },
  { value: 'light', label: '浅色模式' },
]

const DOCK_SIDE_OPTIONS: ReadonlyArray<{ value: WindowDockSide; label: string }> = [
  { value: 'none', label: '自由' },
  { value: 'left', label: '吸左' },
  { value: 'right', label: '吸右' },
]

const zoomPercent = computed(() => Math.round((store.layout.gameZoomFactor ?? 1) * 100))
const recordingBossKey = ref(false)
const bossKeyHint = ref<string | null>(null)
const BOSS_KEY_PRESETS = ['Alt+Q', 'Ctrl+Shift+H', 'F9']

function eventToAccelerator(e: KeyboardEvent): string | null {
  const modifierCodes = new Set([
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'ShiftLeft',
    'ShiftRight',
    'MetaLeft',
    'MetaRight',
  ])
  if (modifierCodes.has(e.code)) return null

  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')

  let mainKey = ''
  if (/^Key([A-Z])$/.test(e.code)) {
    mainKey = e.code.slice(3)
  } else if (/^Digit([0-9])$/.test(e.code)) {
    mainKey = e.code.slice(5)
  } else if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    mainKey = e.code
  } else {
    const map: Record<string, string> = {
      Space: 'Space',
      Tab: 'Tab',
      Enter: 'Return',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Backquote: '`',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
    }
    mainKey = map[e.code] ?? ''
  }

  if (!mainKey) return null
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey)
  if (!isFunctionKey && mods.length === 0) {
    bossKeyHint.value = '请至少搭配 Ctrl / Alt / Shift 等修饰键（或使用 F1-F12）'
    return null
  }
  return [...mods, mainKey].join('+')
}

function onBossKeyRecordKeydown(e: KeyboardEvent): void {
  if (!recordingBossKey.value) return
  e.preventDefault()
  e.stopPropagation()
  if (e.code === 'Escape') {
    recordingBossKey.value = false
    bossKeyHint.value = null
    return
  }
  const acc = eventToAccelerator(e)
  if (!acc) return
  recordingBossKey.value = false
  bossKeyHint.value = null
  void store.updateBossKey({ accelerator: acc })
}

function applyBossKeyPreset(acc: string): void {
  recordingBossKey.value = false
  bossKeyHint.value = null
  void store.updateBossKey({ accelerator: acc })
}

const pendingAnimRiskConfirm = ref(false)

function onSkipRaidAnimSwitch(nextChecked: boolean): void {
  if (nextChecked) {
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
    <!-- Appearance Theme Card -->
    <UiCard>
      <UiCardHeader title="外观与主题">
        <template #icon><Palette class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="neutral">Liquid Glass</UiBadge>
        </template>
      </UiCardHeader>

      <div class="flex items-center justify-between gap-2 text-[11px]">
        <span class="text-label-secondary">界面配色方案</span>
        <UiSegmentedControl
          size="xs"
          :model-value="store.appSettings.theme"
          :options="THEME_OPTIONS"
          @update:model-value="store.setTheme($event as AppTheme)"
        />
      </div>
    </UiCard>

    <!-- Window Card -->
    <UiCard>
      <UiCardHeader title="窗口">
        <template #icon><Monitor class="w-4 h-4 text-sys-blue" /></template>
      </UiCardHeader>

      <div class="flex flex-col gap-2.5 text-[11px]">
        <div class="flex items-center justify-between gap-2">
          <span class="text-label-secondary font-medium tnum">游戏画面缩放 ({{ zoomPercent }}%)</span>
          <div class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5">
            <button
              type="button"
              class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95"
              @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) - 0.1))"
            >
              <Minus class="w-3 h-3" />
            </button>
            <button
              type="button"
              class="px-2 h-6 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
              @click="store.setGameZoom(DEFAULT_GAME_ZOOM_FACTOR)"
            >
              100%
            </button>
            <button
              type="button"
              class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95"
              @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) + 0.1))"
            >
              <Plus class="w-3 h-3" />
            </button>
          </div>
        </div>

        <UiSettingRow
          label="主窗口始终置顶 (Pin)"
          :model-value="store.layout.alwaysOnTop"
          @update:model-value="store.toggleAlwaysOnTop()"
        >
          <template #meta><Pin class="w-3.5 h-3.5 text-sys-blue" /></template>
        </UiSettingRow>

        <div class="flex items-center justify-between gap-2 pt-0.5">
          <span class="text-label-secondary font-medium shrink-0">伴随窗默认吸附</span>
          <div class="flex items-center gap-1.5">
            <UiSegmentedControl
              size="xs"
              :model-value="store.dockState.companionMode"
              :options="DOCK_SIDE_OPTIONS"
              @update:model-value="store.setCompanionDockMode($event as WindowDockSide)"
            />
            <UiButton
              size="xs"
              variant="desktop"
              title="关闭所有已打开的伴随窗"
              @click="store.closeAllCompanions()"
            >
              全部关闭
            </UiButton>
          </div>
        </div>
      </div>
    </UiCard>

    <!-- Boss Key Card -->
    <UiCard>
      <UiCardHeader title="老板键">
        <template #icon><Keyboard class="w-4 h-4 text-sys-blue" /></template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.appSettings.bossKey.enabled"
            aria-label="启用老板键"
            @update:model-value="store.updateBossKey({ enabled: $event })"
          />
        </template>
      </UiCardHeader>

      <div class="flex flex-col gap-2 text-[11px]">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="flex-1 px-2.5 py-1.5 rounded-lg border font-mono tnum text-left transition-all cursor-pointer"
            :class="
              recordingBossKey
                ? 'bg-sys-blueBg border-sky-500 text-sys-blue'
                : 'ui-input hover:border-sky-500/40'
            "
            @click="recordingBossKey = !recordingBossKey; bossKeyHint = null"
            @keydown="onBossKeyRecordKeydown"
          >
            {{
              recordingBossKey
                ? '请按下组合键（Esc 取消）...'
                : store.appSettings.bossKey.accelerator || '未设置'
            }}
          </button>
          <UiButton
            v-for="preset in BOSS_KEY_PRESETS"
            :key="preset"
            size="xs"
            variant="desktop"
            class="font-mono"
            @click="applyBossKeyPreset(preset)"
          >
            {{ preset }}
          </UiButton>
        </div>

        <div v-if="bossKeyHint" class="text-[10px] text-sys-amber">
          {{ bossKeyHint }}
        </div>
        <UiInsetPanel v-if="store.appSettings.bossKeyError" tone="rose" class="text-[11px]">
          热键冲突 / 注册失败：{{ store.appSettings.bossKeyError }}
        </UiInsetPanel>
        <UiInsetPanel
          v-else-if="store.appSettings.bossKey.enabled && store.appSettings.bossKeyRegistered"
          tone="emerald"
          class="text-[10px] font-mono"
        >
          已全局注册热键：{{ store.appSettings.bossKey.accelerator }}
        </UiInsetPanel>

        <UiSettingRow
          label="隐藏时自动静音游戏，恢复时还原"
          :model-value="store.appSettings.bossKey.muteOnHide"
          @update:model-value="store.updateBossKey({ muteOnHide: $event })"
        />
      </div>
    </UiCard>

    <!-- Onboarding Card -->
    <UiCard>
      <UiCardHeader title="引导">
        <template #icon><Sparkles class="w-4 h-4 text-sys-blue" /></template>
        <template #actions>
          <UiButton size="xs" variant="desktop" @click="store.completeOnboarding(false)">
            <template #icon><Sparkles class="w-3 h-3 text-sys-blue" /></template>
            重开首次引导
          </UiButton>
        </template>
      </UiCardHeader>
      <p class="text-[11px] text-label-tertiary leading-relaxed">
        快速确认加速缓存目录、上游代理模式与 Tarou 扩展解包目录。
      </p>
    </UiCard>

    <!-- Experimental Raid Animation CSS Card -->
    <UiCard>
      <UiCardHeader title="关闭展开动画（模拟旧版 Chrome）">
        <template #icon><FlaskConical class="w-4 h-4 text-sys-amber" /></template>
        <template #badge><UiBadge variant="amber">实验性</UiBadge></template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.layout.skipRaidAnimCss"
            aria-label="关闭展开动画"
            @update:model-value="onSkipRaidAnimSwitch"
          />
        </template>
      </UiCardHeader>

      <p class="text-[11px] text-label-tertiary leading-relaxed">
        默认关闭。用于模仿旧版 Chrome 跳过指令栏展开过渡的界面效果：仅对 <code class="font-mono text-label-secondary">game.granbluefantasy.jp</code> / <code class="font-mono text-label-secondary">gbf.game.mbga.jp</code> 通过 Chromium 用户样式层（<code class="font-mono text-label-secondary">cssOrigin: 'user'</code>）将指令栏（<code class="font-mono text-label-secondary">.cnt-raid .prt-command*</code>）展开过渡设为 <code class="font-mono text-label-secondary">0.001s</code>，不参与游戏逻辑或任何自动化操作。
      </p>

      <UiInsetPanel
        v-if="pendingAnimRiskConfirm && !store.layout.skipRaidAnimCss"
        tone="amber"
        class="flex flex-col gap-2 text-[11px] animate-fade-soft"
      >
        <div class="font-semibold">提示：确认开启关闭展开动画？</div>
        <p class="opacity-90 leading-relaxed">
          该选项仅模仿旧版 Chrome 关闭指令栏展开过渡的界面效果，不插入 DOM <code class="font-mono">&lt;style&gt;</code> 节点、不执行任何 JS，实际风险极低；但与旧版 Chrome 渲染特性不同，本方式会改写指令栏元素的 <code class="font-mono">getComputedStyle</code> 过渡时长与 <code class="font-mono">transitionend</code> 耗时，属于对页面样式层的干预，请确认理解并自行决定是否开启。
        </p>
        <div class="flex items-center justify-end gap-2">
          <UiButton size="xs" variant="desktop" @click="cancelEnableSkipRaidAnim">取消</UiButton>
          <UiButton size="xs" variant="primary" @click="confirmEnableSkipRaidAnim">确认开启</UiButton>
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-else-if="store.layout.skipRaidAnimCss"
        tone="amber"
        class="text-[11px]"
      >
        当前已开启模仿旧版 Chrome 关闭展开动画（仅影响指令栏展开过渡样式，风险极低；可随时关闭恢复）。
      </UiInsetPanel>
    </UiCard>
  </div>
</template>
