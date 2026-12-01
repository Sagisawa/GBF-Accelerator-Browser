import type { AppLanguage } from './types'

export interface ReleaseNotesInlineSegment {
  type: 'text' | 'bold' | 'code'
  text: string
}

export type ReleaseNotesBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'list'; items: ReleaseNotesInlineSegment[][] }
  | { type: 'paragraph'; segments: ReleaseNotesInlineSegment[] }

/**
 * Splits a single line into plain text, **bold**, and `code` segments without
 * interpreting raw HTML, keeping rendering 100% XSS-safe.
 */
export function parseInlineSegments(text: string): ReleaseNotesInlineSegment[] {
  const segments: ReleaseNotesInlineSegment[] = []
  const tokenPattern = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`)/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: text.slice(lastIndex, match.index) })
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      segments.push({ type: 'bold', text: token.slice(2, -2) })
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      segments.push({ type: 'code', text: token.slice(1, -1) })
    } else {
      segments.push({ type: 'text', text: token })
    }
    lastIndex = tokenPattern.lastIndex
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', text: text.slice(lastIndex) })
  }

  if (segments.length === 0 && text.length > 0) {
    segments.push({ type: 'text', text })
  }
  return segments
}

export function parseReleaseNotesBlocks(raw: string | null | undefined): ReleaseNotesBlock[] {
  if (!raw) return []
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ReleaseNotesBlock[] = []
  let pendingList: ReleaseNotesInlineSegment[][] | null = null

  const flushList = () => {
    if (pendingList && pendingList.length > 0) {
      blocks.push({ type: 'list', items: pendingList })
    }
    pendingList = null
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      flushList()
      continue
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      flushList()
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3
      const text = headingMatch[2].replace(/\*\*([^*]+)\*\*/g, '$1').trim()
      if (text) {
        blocks.push({ type: 'heading', level, text })
      }
      continue
    }

    const listMatch = /^(?:[-*•]|(?:\d+\.))\s+(.+)$/.exec(trimmed)
    if (listMatch) {
      if (!pendingList) pendingList = []
      pendingList.push(parseInlineSegments(listMatch[1].trim()))
      continue
    }

    flushList()
    blocks.push({ type: 'paragraph', segments: parseInlineSegments(trimmed) })
  }

  flushList()
  return blocks
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIdx = 0
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024
    unitIdx += 1
  }
  const decimals = unitIdx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(decimals)} ${units[unitIdx]}`
}

export function formatReleaseDate(
  raw: string | null | undefined,
  language: AppLanguage,
): string | null {
  if (!raw || !raw.trim()) return null
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  const locale = language === 'zh' ? 'zh-CN' : language === 'ja' ? 'ja-JP' : 'en-US'
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}
