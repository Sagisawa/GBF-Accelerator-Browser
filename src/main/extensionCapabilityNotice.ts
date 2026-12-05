import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'
import {
  capabilityGapToastKey,
  type ExtensionCapabilityGap,
} from '@shared/extensionCapability'

export interface CapabilityNoticeTarget {
  extensionId: string | null
  extensionName: string | null
  version: string | null
  gaps: readonly ExtensionCapabilityGap[]
}

function noticeKey(target: CapabilityNoticeTarget): string | null {
  if (!target.extensionId) return null
  return `${target.extensionId}@${target.version ?? 'unknown'}`
}

/**
 * Session-scoped de-duplication for capability-gap notices.
 *
 * Keyed by extension id + version, so re-mounting or reloading the same build stays quiet while
 * an upgrade or a different account can announce again. Deliberately in-memory: a warning about
 * the currently loaded build does not need to survive a restart, and avoiding a new config file
 * keeps this from touching any persisted state.
 */
export class CapabilityNoticeTracker {
  private readonly notified = new Set<string>()

  /** First target that still needs a notice, or null when everything is already announced. */
  pick(targets: readonly CapabilityNoticeTarget[]): CapabilityNoticeTarget | null {
    for (const target of targets) {
      const key = noticeKey(target)
      if (!key || target.gaps.length === 0 || this.notified.has(key)) continue
      return target
    }
    return null
  }

  /** Call only after the notice was actually delivered, so a failed toast is retried later. */
  mark(target: CapabilityNoticeTarget): void {
    const key = noticeKey(target)
    if (key) this.notified.add(key)
  }
}

/**
 * Compose the transient notice for one extension. The detail text is looked up per gap, so a
 * future gap only needs its own copy. Kept to one short line on purpose: the top toast is a
 * single-line pill with ellipsis, so a long sentence would be cut off mid-way.
 */
export function formatCapabilityNotice(
  language: AppLanguage,
  target: CapabilityNoticeTarget,
): { title: string; message: string } | null {
  if (target.gaps.length === 0) return null

  const detail = target.gaps
    .map((gap) => {
      const key = capabilityGapToastKey(gap)
      const text = translate(language, key)
      return text === key ? translate(language, 'extensionHost.capabilityGapNoticeLatest') : text
    })
    .join(' / ')

  const name = target.extensionName?.trim() ?? ''
  const version = target.version?.trim() ?? ''
  const message =
    name && version
      ? translate(language, 'extensionHost.capabilityGapNotice', { name, version, detail })
      : detail

  return {
    title: translate(language, 'extensionHost.capabilityGapNoticeTitle'),
    message,
  }
}
