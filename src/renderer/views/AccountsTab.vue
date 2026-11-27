<script setup lang="ts">
import { ref } from 'vue'
import {
  ArrowLeftRight,
  Check,
  Edit3,
  ExternalLink,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next'
import {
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
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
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
  </div>
</template>
