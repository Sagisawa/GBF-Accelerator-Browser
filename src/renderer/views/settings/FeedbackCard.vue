<script setup lang="ts">
import { computed, onBeforeUnmount, ref, type Component } from 'vue'
import {
  Bug,
  Check,
  ClipboardCopy,
  Copy,
  ExternalLink,
  FileDown,
  FolderOpen,
  Lightbulb,
  Mail,
  MessageSquare,
  MessagesSquare,
  Users,
} from 'lucide-vue-next'
import type { FeedbackContactKind, FeedbackOpenTarget } from '@shared/feedback'
import { APP_FEEDBACK_EMAIL, APP_NGA_THREAD_URL, APP_QQ_GROUP_NUMBER } from '@shared/types'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'

interface ContactRowItem {
  id: FeedbackContactKind
  icon: Component
  label: string
  displayValue: string
  titleValue: string
  showChineseBadge: boolean
  copyTestId: string
  copyTip: string
  openTarget?: FeedbackOpenTarget
  openTestId?: string
  openTip?: string
}

const store = useShellStore()
const { t } = useI18n()

const isMac = computed(() => store.appMeta.platform === 'darwin')
const feedbackEmail = computed(() => store.appMeta.feedbackEmail || APP_FEEDBACK_EMAIL)
const qqGroupNumber = computed(() => store.appMeta.qqGroupNumber || APP_QQ_GROUP_NUMBER)
const ngaThreadUrl = computed(() => store.appMeta.ngaThreadUrl || APP_NGA_THREAD_URL)
const ngaThreadDisplay = computed(() => {
  try {
    const parsed = new URL(ngaThreadUrl.value)
    const tid = parsed.searchParams.get('tid')
    return tid ? `${parsed.host} · tid=${tid}` : parsed.host
  } catch {
    return ngaThreadUrl.value
  }
})
const showChineseBadge = computed(() => store.appSettings.language !== 'zh')

const contactRows = computed<ReadonlyArray<ContactRowItem>>(() => [
  {
    id: 'email',
    icon: Mail,
    label: t('settings.feedback.emailLabel'),
    displayValue: feedbackEmail.value,
    titleValue: feedbackEmail.value,
    showChineseBadge: false,
    copyTestId: 'feedback-copy-email-btn',
    copyTip: t('settings.feedback.copyEmailTip'),
    openTarget: 'email',
    openTestId: 'feedback-open-email-btn',
    openTip: t('settings.feedback.openEmailTip'),
  },
  {
    id: 'qq-group',
    icon: Users,
    label: t('settings.feedback.qqGroupLabel'),
    displayValue: qqGroupNumber.value,
    titleValue: qqGroupNumber.value,
    showChineseBadge: showChineseBadge.value,
    copyTestId: 'feedback-copy-qq-btn',
    copyTip: t('settings.feedback.copyQqGroupTip'),
  },
  {
    id: 'nga-thread',
    icon: MessagesSquare,
    label: t('settings.feedback.ngaThreadLabel'),
    displayValue: ngaThreadDisplay.value,
    titleValue: ngaThreadUrl.value,
    showChineseBadge: showChineseBadge.value,
    copyTestId: 'feedback-copy-nga-btn',
    copyTip: t('settings.feedback.copyNgaThreadTip'),
    openTarget: 'nga-thread',
    openTestId: 'feedback-open-nga-btn',
    openTip: t('settings.feedback.openNgaThreadTip'),
  },
])

type CopyTarget = 'summary' | FeedbackContactKind
const busy = ref(false)
const copiedTarget = ref<CopyTarget | null>(null)
const exportedPath = ref<string | null>(null)
const feedbackNotice = ref<{ tone: 'emerald' | 'rose'; text: string } | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

function markCopied(target: CopyTarget): void {
  copiedTarget.value = target
  if (copiedTimer) {
    clearTimeout(copiedTimer)
  }
  copiedTimer = setTimeout(() => {
    if (copiedTarget.value === target) {
      copiedTarget.value = null
    }
    copiedTimer = null
  }, 1600)
}

function getBaseFilename(filePath: string): string {
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}

function setErrorNotice(error?: string): void {
  feedbackNotice.value = {
    tone: 'rose',
    text: t('settings.feedback.errActionFailed', {
      error: error || t('common.unknownError'),
    }),
  }
}

async function runFeedbackResult<T extends { ok: boolean; canceled?: boolean; error?: string }>(
  action: () => Promise<T>,
  onSuccess?: (res: T) => void,
): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const res = await action()
    if (res.canceled) return
    if (!res.ok) {
      setErrorNotice(res.error)
      return
    }
    if (feedbackNotice.value?.tone === 'rose') {
      feedbackNotice.value = null
    }
    onSuccess?.(res)
  } catch (err) {
    setErrorNotice(err instanceof Error ? err.message : String(err))
  } finally {
    busy.value = false
  }
}

function handleOpenTarget(target: FeedbackOpenTarget): void {
  void runFeedbackResult(() => store.openFeedbackTarget(target))
}

function handleCopySummary(): void {
  void runFeedbackResult(
    () => store.copyFeedbackEnvSummary(),
    () => markCopied('summary'),
  )
}

function handleCopyContact(kind: FeedbackContactKind): void {
  void runFeedbackResult(
    () => store.copyFeedbackContact(kind),
    () => markCopied(kind),
  )
}

function handleExportDiagnostics(): void {
  void runFeedbackResult(
    () => store.exportFeedbackDiagnostics(),
    (res) => {
      if (!res.path) {
        setErrorNotice(res.error)
        return
      }
      exportedPath.value = res.path
      feedbackNotice.value = {
        tone: 'emerald',
        text: t('settings.feedback.exportedDiagnosticsMsg', {
          file: getBaseFilename(res.path),
        }),
      }
    },
  )
}

function handleRevealExportedDiagnostics(): void {
  void runFeedbackResult(() => store.revealFeedbackDiagnosticsFile())
}

onBeforeUnmount(() => {
  if (copiedTimer) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
})
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('settings.feedback.title')">
      <template #icon><MessageSquare class="w-4 h-4 text-sys-blue" /></template>
      <template #badge>
        <UiBadge variant="neutral">{{ t('settings.feedback.badgeLocalOnly') }}</UiBadge>
      </template>
    </UiCardHeader>

    <div class="flex flex-col gap-3 text-fs-12">
      <p class="text-fs-12 text-label-tertiary leading-relaxed">
        {{ t('settings.feedback.description') }}
      </p>

      <!-- Primary GitHub Actions -->
      <div class="flex flex-wrap items-center gap-2">
        <UiButton
          size="xs"
          variant="primary"
          :disabled="busy"
          data-testid="feedback-github-bug-btn"
          @click="handleOpenTarget('github-bug')"
        >
          <template #icon><Bug class="w-3.5 h-3.5" /></template>
          {{ t('settings.feedback.reportBugBtn') }}
        </UiButton>
        <UiButton
          size="xs"
          variant="desktop"
          :disabled="busy"
          data-testid="feedback-github-feature-btn"
          @click="handleOpenTarget('github-feature')"
        >
          <template #icon><Lightbulb class="w-3.5 h-3.5 text-sys-amber" /></template>
          {{ t('settings.feedback.featureRequestBtn') }}
        </UiButton>
      </div>

      <!-- Diagnostics & Environment Prep -->
      <div class="soft-tile rounded-xl p-3 flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="text-fs-13 font-semibold text-label-primary">
            {{ t('settings.feedback.prepTitle') }}
          </div>
          <UiBadge
            v-if="store.appSettings.debugMode"
            variant="green"
            data-testid="feedback-debug-active-badge"
          >
            {{ t('settings.feedback.debugActiveBadge') }}
          </UiBadge>
        </div>
        <p class="text-fs-11 text-label-tertiary leading-relaxed">
          {{ t('settings.feedback.prepHint') }}
        </p>

        <div
          data-settings-section="debug-mode"
          class="hairline-t pt-1.5 scroll-mt-2"
        >
          <UiSettingRow
            class="py-0.5"
            data-testid="feedback-debug-mode-row"
            :label="t('settings.debugMode.label')"
            :description="t('settings.debugMode.description')"
            :model-value="store.appSettings.debugMode"
            @update:model-value="store.patchGeneralSettings({ debugMode: $event })"
          />
        </div>

        <div class="hairline-t pt-2.5 flex flex-wrap items-center gap-2">
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="busy"
            data-testid="feedback-export-diagnostics-btn"
            @click="handleExportDiagnostics"
          >
            <template #icon><FileDown class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('settings.feedback.exportDiagnosticsBtn') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="busy"
            data-testid="feedback-copy-summary-btn"
            @click="handleCopySummary"
          >
            <template #icon>
              <Check v-if="copiedTarget === 'summary'" class="w-3.5 h-3.5 text-sys-green" />
              <ClipboardCopy v-else class="w-3.5 h-3.5 text-sys-blue" />
            </template>
            {{
              copiedTarget === 'summary'
                ? t('settings.feedback.copiedBtn')
                : t('settings.feedback.copySummaryBtn')
            }}
          </UiButton>
        </div>

        <UiInsetPanel
          v-if="feedbackNotice"
          :tone="feedbackNotice.tone"
          data-testid="feedback-notice"
          class="flex flex-col gap-2 text-fs-12 animate-fade-soft"
        >
          <div class="leading-snug break-all" :title="exportedPath ?? undefined">
            {{ feedbackNotice.text }}
          </div>
          <div
            v-if="feedbackNotice.tone === 'emerald' && exportedPath"
            class="flex flex-wrap items-center gap-2"
          >
            <UiButton
              size="xs"
              variant="desktop"
              :disabled="busy"
              data-testid="feedback-reveal-diagnostics-btn"
              @click="handleRevealExportedDiagnostics"
            >
              <template #icon><FolderOpen class="w-3.5 h-3.5 text-sys-blue" /></template>
              {{
                isMac
                  ? t('settings.feedback.revealInFinderBtn')
                  : t('settings.feedback.revealInFolderBtn')
              }}
            </UiButton>
          </div>
        </UiInsetPanel>
      </div>

      <!-- Direct Contacts: Email, QQ Group & NGA Thread -->
      <div class="soft-tile rounded-xl p-3 flex flex-col gap-2">
        <div
          v-for="(row, idx) in contactRows"
          :key="row.id"
          class="flex items-center justify-between gap-2 min-w-0"
          :class="idx > 0 ? 'hairline-t pt-2' : ''"
        >
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <component :is="row.icon" class="w-3.5 h-3.5 text-sys-blue shrink-0" />
            <span class="text-fs-12 font-medium text-label-secondary shrink-0">
              {{ row.label }}
            </span>
            <span
              class="font-mono text-fs-11 text-label-primary truncate select-text"
              :title="row.titleValue"
            >
              {{ row.displayValue }}
            </span>
            <UiBadge v-if="row.showChineseBadge" variant="neutral">
              {{ t('settings.feedback.chineseChannelBadge') }}
            </UiBadge>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button
              type="button"
              :data-testid="row.copyTestId"
              class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
              :disabled="busy"
              :title="
                copiedTarget === row.id ? t('settings.feedback.copiedBtn') : row.copyTip
              "
              :aria-label="row.copyTip"
              @click="handleCopyContact(row.id)"
            >
              <Check v-if="copiedTarget === row.id" class="w-3 h-3 text-sys-green" />
              <Copy v-else class="w-3 h-3" />
            </button>
            <button
              v-if="row.openTarget && row.openTip"
              type="button"
              :data-testid="row.openTestId"
              class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
              :disabled="busy"
              :title="row.openTip"
              :aria-label="row.openTip"
              @click="handleOpenTarget(row.openTarget)"
            >
              <ExternalLink class="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </UiCard>
</template>
