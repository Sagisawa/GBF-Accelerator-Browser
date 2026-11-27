<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  FileCode2,
  FolderOpen,
  PanelLeft,
  Puzzle,
  RefreshCw,
} from 'lucide-vue-next'
import type { WindowDockSide } from '@shared/types'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'

const store = useShellStore()

const DOCK_MODE_OPTIONS: ReadonlyArray<{ value: WindowDockSide; label: string }> = [
  { value: 'none', label: '自由记忆' },
  { value: 'left', label: '吸附左侧' },
  { value: 'right', label: '吸附右侧' },
]

const scanSourceLabel = computed(() => {
  const src = store.tarouStatus.sourceSource
  if (!src || src === 'not-found') return '全盘默认路径未找到'
  if (src === 'saved-config') return '已保存目录'
  if (src === 'env:TAROU_EXTENSION_DIR') return '环境变量 TAROU_EXTENSION_DIR'
  if (src === 'default-drive-d') return '默认路径 D:\\Chrome-Extension-Tarou'
  if (src === 'bundled-extensions') return '内置目录 extensions/tarou'
  if (src.startsWith('scan:')) return `${src.slice(5)}:\\Chrome-Extension-Tarou`
  return src
})
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <UiCard>
      <UiCardHeader title="太郎插件兼容宿主 (MV3)">
        <template #icon><Puzzle class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge :variant="store.tarouStatus.loaded ? 'green' : 'amber'" dot>
            {{
              store.tarouStatus.loaded
                ? `已挂载 v${store.tarouStatus.version ?? '?'}`
                : store.tarouStatus.enabled
                  ? '未加载'
                  : '已禁用'
            }}
          </UiBadge>
        </template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.tarouStatus.enabled"
            aria-label="启用 Tarou 扩展"
            @update:model-value="store.setTarouEnabled($event)"
          />
        </template>
      </UiCardHeader>

      <!-- Rich Missing-Tarou Guidance Card -->
      <UiInsetPanel
        v-if="!store.tarouStatus.loaded"
        tone="amber"
        class="flex flex-col gap-2"
      >
        <div class="flex items-start gap-2">
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
          <div class="flex flex-col gap-0.5 min-w-0">
            <div class="font-semibold">
              {{ store.tarouStatus.enabled ? '未检测到已解包的 Tarou 扩展目录' : '当前已禁用 Tarou 扩展加载' }}
            </div>
            <div class="text-[11px] opacity-85">
              探测来源：<span class="font-mono">{{ scanSourceLabel }}</span>
            </div>
          </div>
        </div>

        <UiInsetPanel class="flex flex-col gap-1 text-[11px] text-label-secondary">
          <div class="flex items-center gap-1.5 font-semibold text-label-primary">
            <FileCode2 class="w-3.5 h-3.5 text-sys-blue shrink-0" />
            <span>目录结构要求（只读挂载，不修改原文件）</span>
          </div>
          <ul class="list-disc list-inside text-label-tertiary space-y-0.5 pl-0.5">
            <li>
              目录下须直接包含 <code class="font-mono text-label-primary">manifest.json</code> (MV3) 与
              <code class="font-mono text-label-primary">background.js</code>
            </li>
            <li>请先解压 <code class="font-mono text-label-secondary">.zip</code>，不要选择外层套娃目录</li>
            <li>默认自动探测 <code class="font-mono text-label-secondary">D:\Chrome-Extension-Tarou</code></li>
          </ul>
        </UiInsetPanel>
      </UiInsetPanel>

      <UiInsetPanel v-if="store.tarouStatus.error" tone="rose" class="text-[11px]">
        {{ store.tarouStatus.error }}
      </UiInsetPanel>

      <UiInsetPanel class="font-mono text-[11px] text-label-primary break-all">
        {{ store.tarouStatus.sourceDir || '未探测到 Tarou 解包目录' }}
      </UiInsetPanel>

      <div class="flex items-center gap-2">
        <UiButton
          class="flex-1"
          :variant="store.tarouStatus.loaded ? 'desktop' : 'primary'"
          @click="store.selectTarouDir()"
        >
          <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
          {{ store.tarouStatus.loaded ? '切换目录' : '选择 Tarou 解包目录' }}
        </UiButton>
        <UiButton variant="desktop" @click="store.reloadTarou()">
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          重载
        </UiButton>
      </div>

      <div v-if="store.tarouStatus.loaded" class="grid grid-cols-3 gap-1.5 pt-0.5">
        <UiButton size="xs" variant="desktop" @click="store.openTarouView('WindowPanel')">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          独立战斗窗
        </UiButton>
        <UiButton size="xs" variant="desktop" @click="store.openTarouView('ArtifactBox')">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          神器箱
        </UiButton>
        <UiButton size="xs" variant="desktop" @click="store.openTarouView('options')">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          插件设置
        </UiButton>
      </div>

      <!-- WindowPanel Dock Mode Selector when loaded -->
      <div
        v-if="store.tarouStatus.loaded"
        class="hairline-t pt-2.5 flex flex-col gap-2"
      >
        <div class="flex items-center gap-1.5 text-[11px] text-label-primary font-medium">
          <PanelLeft class="w-3.5 h-3.5 text-sys-blue" />
          <span>独立战斗窗 (WindowPanel) 吸附方式</span>
        </div>
        <UiSegmentedControl
          size="xs"
          :model-value="store.dockState.tarouPopupMode"
          :options="DOCK_MODE_OPTIONS"
          @update:model-value="store.setTarouPopupDockMode($event as WindowDockSide)"
        />
      </div>

      <UiButton
        v-if="store.tarouStatus.loaded && store.layout.tarouManageOpen"
        variant="primary"
        size="md"
        class="mt-1 w-full"
        @click="store.setTarouManageOpen(false)"
      >
        <template #icon><ArrowLeft class="w-3.5 h-3.5" /></template>
        返回太郎助手面板
      </UiButton>
    </UiCard>
  </div>
</template>
