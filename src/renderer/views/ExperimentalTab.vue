<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowLeftRight,
  Check,
  Edit3,
  ExternalLink,
  FlaskConical,
  Keyboard,
  Minus,
  Monitor,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ZOOM_FACTOR,
  PROFILE_PRESET_COLORS,
  type ProfileInfo,
  type WindowDockSide,
} from '@shared/types'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

const DOCK_SIDE_OPTIONS: Array<{ value: WindowDockSide; label: string }> = [
  { value: 'none', label: '自由' },
  { value: 'left', label: '吸左' },
  { value: 'right', label: '吸右' },
]

// Multi-Profile state
const newProfileName = ref('')
const newProfileColor = ref<string>(PROFILE_PRESET_COLORS[0] ?? '#38bdf8')
const editingProfileId = ref<string | null>(null)
const editProfileName = ref('')
const editProfileColor = ref('#38bdf8')
const confirmDeleteProfileId = ref<string | null>(null)
const profileFeedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null)

function setProfileFeedback(type: 'ok' | 'err', text: string): void {
  profileFeedback.value = { type, text }
}

function getProfileDockSide(profileId: string): WindowDockSide {
  return (
    store.dockState.placements[`profile:${profileId}`]?.dockSide ??
    store.dockState.placements[`profileWindow:${profileId}`]?.dockSide ??
    store.dockState.placements[profileId]?.dockSide ??
    store.dockState.profileWindowMode ??
    'none'
  )
}

async function handleCreateProfile(): Promise<void> {
  const name = newProfileName.value.trim()
  if (!name) {
    setProfileFeedback('err', '请输入账号名称')
    return
  }
  const res = await store.createProfile({ name, color: newProfileColor.value })
  if (!res.ok) {
    setProfileFeedback('err', res.error || '新建账号失败')
    return
  }
  newProfileName.value = ''
  setProfileFeedback('ok', `已创建账号「${res.profile?.name ?? name}」`)
}

function startEditProfile(profile: ProfileInfo): void {
  editingProfileId.value = profile.id
  editProfileName.value = profile.name
  editProfileColor.value = profile.color
  confirmDeleteProfileId.value = null
}

function cancelEditProfile(): void {
  editingProfileId.value = null
}

async function commitEditProfile(profileId: string): Promise<void> {
  const name = editProfileName.value.trim()
  if (!name) {
    setProfileFeedback('err', '账号名称不能为空')
    return
  }
  const res = await store.renameProfile({
    id: profileId,
    name,
    color: editProfileColor.value,
  })
  if (!res.ok) {
    setProfileFeedback('err', res.error || '更新账号失败')
    return
  }
  editingProfileId.value = null
  setProfileFeedback('ok', `已更新账号「${name}」`)
}

async function handleSwitchProfile(profile: ProfileInfo): Promise<void> {
  const res = await store.switchProfile(profile.id)
  if (!res.ok) {
    setProfileFeedback('err', res.error || '切换账号失败')
  }
}

async function handleOpenProfile(profile: ProfileInfo): Promise<void> {
  const res = await store.openProfile(profile.id)
  if (!res.ok) {
    setProfileFeedback('err', res.error || '打开账号窗口失败')
  }
}

async function handleDeleteProfile(profile: ProfileInfo): Promise<void> {
  if (profile.isDefault || profile.isRunning) return
  if (confirmDeleteProfileId.value !== profile.id) {
    confirmDeleteProfileId.value = profile.id
    return
  }
  const res = await store.deleteProfile(profile.id)
  confirmDeleteProfileId.value = null
  if (!res.ok) {
    setProfileFeedback('err', res.error || '删除账号失败')
    return
  }
  setProfileFeedback('ok', `已删除账号「${profile.name}」`)
}

async function handleProfileDockChange(profileId: string, dockSide: WindowDockSide): Promise<void> {
  await store.setProfileWindowDockMode({ profileId, dockSide })
}

// Window & Boss Key state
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

// Experimental Raid Animation CSS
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
    <!-- Multi-Profile Management Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Users class="w-4 h-4 text-sky-400" />
          <span>多账号 Profile 隔离管理</span>
        </div>
        <span class="text-[10px] text-slate-500">共用 Go 缓存 · 独立登录态</span>
      </div>

      <div class="flex flex-col gap-1.5">
        <div
          v-for="p in store.profiles"
          :key="p.id"
          class="rounded-md bg-slate-950/80 border border-slate-800/90 p-2 flex flex-col gap-1.5"
        >
          <template v-if="editingProfileId === p.id">
            <div class="flex items-center gap-1.5">
              <input
                v-model="editProfileName"
                type="text"
                maxlength="24"
                class="flex-1 min-w-0 bg-slate-900 border border-sky-500/60 rounded px-2 py-1 text-[11px] text-slate-100 focus:outline-none"
                @keydown.enter="commitEditProfile(p.id)"
                @keydown.esc="cancelEditProfile"
              />
              <button
                type="button"
                class="p-1 rounded bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                title="保存"
                @click="commitEditProfile(p.id)"
              >
                <Check class="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                class="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                title="取消"
                @click="cancelEditProfile"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
            <div class="flex items-center gap-1.5">
              <button
                v-for="c in PROFILE_PRESET_COLORS"
                :key="c"
                type="button"
                class="w-3.5 h-3.5 rounded-full border cursor-pointer"
                :class="editProfileColor === c ? 'border-white scale-110' : 'border-slate-700'"
                :style="{ backgroundColor: c }"
                @click="editProfileColor = c"
              />
            </div>
          </template>

          <template v-else>
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  :style="{ backgroundColor: p.color }"
                />
                <span class="font-medium text-slate-100 truncate">{{ p.name }}</span>
                <span
                  v-if="p.isDefault"
                  class="px-1 py-0.2 rounded bg-slate-800 text-slate-300 text-[10px] shrink-0"
                >
                  默认
                </span>
                <span
                  v-if="p.id === store.layout.profileId"
                  class="px-1 py-0.2 rounded bg-sky-500/20 border border-sky-500/30 text-sky-300 text-[10px] shrink-0"
                >
                  当前
                </span>
                <span
                  v-else-if="p.isRunning"
                  class="px-1 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] shrink-0"
                >
                  运行中
                </span>
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  class="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                  title="重命名 / 换色"
                  @click="startEditProfile(p)"
                >
                  <Edit3 class="w-3 h-3" />
                </button>
                <button
                  v-if="confirmDeleteProfileId === p.id"
                  type="button"
                  class="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] cursor-pointer"
                  @click="handleDeleteProfile(p)"
                >
                  确认删除
                </button>
                <button
                  v-if="confirmDeleteProfileId === p.id"
                  type="button"
                  class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] cursor-pointer"
                  @click="confirmDeleteProfileId = null"
                >
                  取消
                </button>
                <button
                  v-else
                  type="button"
                  :disabled="p.isDefault || p.isRunning"
                  class="p-1 rounded transition-colors"
                  :class="
                    p.isDefault || p.isRunning
                      ? 'text-slate-600 cursor-not-allowed'
                      : 'text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer'
                  "
                  :title="
                    p.isDefault
                      ? '默认主账号受保护，不可删除'
                      : p.isRunning
                        ? '请先关闭该账号窗口后再删除'
                        : '删除该账号配置与独立缓存'
                  "
                  @click="handleDeleteProfile(p)"
                >
                  <Trash2 class="w-3 h-3" />
                </button>
              </div>
            </div>

            <div class="flex items-center justify-between gap-1.5 text-[10px]">
              <div class="flex items-center gap-1">
                <button
                  v-if="p.id !== store.layout.profileId"
                  type="button"
                  class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
                  @click="handleSwitchProfile(p)"
                >
                  <ArrowLeftRight class="w-2.5 h-2.5" />
                  <span>{{ p.isRunning ? '聚焦' : '切换' }}</span>
                </button>
                <button
                  v-if="p.id !== store.layout.profileId"
                  type="button"
                  class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 flex items-center gap-1 cursor-pointer"
                  @click="handleOpenProfile(p)"
                >
                  <ExternalLink class="w-2.5 h-2.5" />
                  <span>{{ p.isRunning ? '唤醒窗口' : '新窗口' }}</span>
                </button>
              </div>

              <!-- Dock side selector for secondary profile window -->
              <div v-if="!p.isDefault" class="flex items-center gap-0.5 bg-slate-900 rounded p-0.5 border border-slate-800">
                <button
                  v-for="opt in DOCK_SIDE_OPTIONS"
                  :key="opt.value"
                  type="button"
                  class="px-1.5 py-0.5 rounded transition-colors cursor-pointer"
                  :class="
                    getProfileDockSide(p.id) === opt.value
                      ? 'bg-sky-600/25 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                  @click="handleProfileDockChange(p.id, opt.value)"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- Create New Profile -->
      <div class="border-t border-slate-800/80 pt-2 flex flex-col gap-1.5">
        <div class="flex items-center gap-1.5">
          <input
            v-model="newProfileName"
            type="text"
            maxlength="24"
            placeholder="新账号名称（如：小号1）"
            class="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-sky-500"
            @keydown.enter="handleCreateProfile"
          />
          <button
            type="button"
            class="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
            @click="handleCreateProfile"
          >
            <Plus class="w-3 h-3" />
            <span>新建</span>
          </button>
        </div>
        <div class="flex items-center gap-1.5">
          <span class="text-[10px] text-slate-500">色标:</span>
          <button
            v-for="c in PROFILE_PRESET_COLORS"
            :key="c"
            type="button"
            class="w-3.5 h-3.5 rounded-full border cursor-pointer"
            :class="newProfileColor === c ? 'border-white scale-110' : 'border-slate-700'"
            :style="{ backgroundColor: c }"
            @click="newProfileColor = c"
          />
        </div>
      </div>

      <div
        v-if="profileFeedback"
        class="text-[11px] rounded px-2 py-1 border"
        :class="
          profileFeedback.type === 'err'
            ? 'text-rose-300 bg-rose-950/50 border-rose-800/60'
            : 'text-sky-300 bg-sky-950/40 border-sky-800/50'
        "
      >
        {{ profileFeedback.text }}
      </div>
    </section>

    <!-- Window Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center gap-1.5 font-semibold text-slate-100">
        <Monitor class="w-4 h-4 text-sky-400" />
        <span>窗口</span>
      </div>

      <div class="flex flex-col gap-2 text-[11px]">
        <div class="flex items-center justify-between gap-2">
          <span class="text-slate-300">游戏画面缩放 ({{ zoomPercent }}%)</span>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
              @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) - 0.1))"
            >
              <Minus class="w-3 h-3" />
            </button>
            <button
              type="button"
              class="px-2 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono cursor-pointer"
              @click="store.setGameZoom(DEFAULT_GAME_ZOOM_FACTOR)"
            >
              100%
            </button>
            <button
              type="button"
              class="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
              @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) + 0.1))"
            >
              <Plus class="w-3 h-3" />
            </button>
          </div>
        </div>

        <label class="flex items-center justify-between cursor-pointer text-slate-300">
          <span class="flex items-center gap-1.5">
            <Pin class="w-3.5 h-3.5 text-sky-400" />
            <span>主窗口始终置顶 (Pin)</span>
          </span>
          <input
            type="checkbox"
            :checked="store.layout.alwaysOnTop"
            class="accent-sky-500"
            @change="store.toggleAlwaysOnTop()"
          />
        </label>

        <div class="flex items-center justify-between gap-2">
          <span class="text-slate-300">伴随窗默认吸附</span>
          <div class="flex items-center gap-1">
            <button
              v-for="opt in DOCK_SIDE_OPTIONS"
              :key="opt.value"
              type="button"
              class="px-1.5 py-0.5 rounded border text-[10px] cursor-pointer"
              :class="
                store.dockState.companionMode === opt.value
                  ? 'bg-sky-600/20 border-sky-500/50 text-sky-200'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              "
              @click="store.setCompanionDockMode(opt.value)"
            >
              {{ opt.label }}
            </button>
            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] cursor-pointer"
              title="关闭所有已打开的伴随窗"
              @click="store.closeAllCompanions()"
            >
              全部关闭
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Onboarding Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Sparkles class="w-4 h-4 text-sky-400" />
          <span>引导</span>
        </div>
        <button
          type="button"
          class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 text-[11px] cursor-pointer shrink-0"
          @click="store.completeOnboarding(false)"
        >
          <Sparkles class="w-3 h-3 text-sky-400" />
          <span>重开首次引导</span>
        </button>
      </div>
      <p class="text-[11px] text-slate-400 leading-relaxed">
        快速确认加速缓存目录、上游代理模式与 Tarou 扩展解包目录。
      </p>
    </section>

    <!-- Boss Key Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Keyboard class="w-4 h-4 text-sky-400" />
          <span>老板键</span>
        </div>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            :checked="store.appSettings.bossKey.enabled"
            class="accent-sky-500"
            @change="store.updateBossKey({ enabled: ($event.target as HTMLInputElement).checked })"
          />
          <span>{{ store.appSettings.bossKey.enabled ? '已启用' : '已关闭' }}</span>
        </label>
      </div>

      <div class="flex flex-col gap-2 text-[11px]">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="flex-1 px-2.5 py-1.5 rounded border font-mono text-left transition-colors cursor-pointer"
            :class="
              recordingBossKey
                ? 'bg-sky-950/60 border-sky-500 text-sky-200'
                : 'bg-slate-950 border-slate-800 text-slate-100 hover:border-slate-700'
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
          <button
            v-for="preset in BOSS_KEY_PRESETS"
            :key="preset"
            type="button"
            class="px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono text-[10px] cursor-pointer shrink-0"
            @click="applyBossKeyPreset(preset)"
          >
            {{ preset }}
          </button>
        </div>

        <div v-if="bossKeyHint" class="text-[10px] text-amber-300">
          {{ bossKeyHint }}
        </div>
        <div
          v-if="store.appSettings.bossKeyError"
          class="text-[11px] text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded px-2 py-1"
        >
          热键冲突 / 注册失败：{{ store.appSettings.bossKeyError }}
        </div>
        <div
          v-else-if="store.appSettings.bossKey.enabled && store.appSettings.bossKeyRegistered"
          class="text-[10px] text-emerald-300"
        >
          已全局注册热键：{{ store.appSettings.bossKey.accelerator }}
        </div>

        <label class="flex items-center justify-between cursor-pointer text-slate-300">
          <span>老板键隐藏时自动静音游戏，恢复时还原</span>
          <input
            type="checkbox"
            :checked="store.appSettings.bossKey.muteOnHide"
            class="accent-sky-500"
            @change="store.updateBossKey({ muteOnHide: ($event.target as HTMLInputElement).checked })"
          />
        </label>
      </div>
    </section>

    <!-- Experimental Raid Animation CSS Card -->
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
