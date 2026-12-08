import { isGBFGamePageHost } from '@shared/types'

/**
 * Built-in "click raid ID input -> native paste" helper.
 *
 * Safety model (see AGENTS.md P0):
 * - The renderer-side trigger lives in the sandboxed isolated-world preload and only forwards a
 *   *trusted* (hardware) click on an empty text input; it never touches the DOM or main world.
 * - The main process re-validates the sender URL and clipboard content, then issues
 *   Chromium's native edit command (`webContents.paste()`, identical to the context-menu "Paste").
 * - No `sendInputEvent`, no CDP `Input.dispatch*`, no `.click()`, never submits the join button.
 * - Platform neutral: no hard-coded Ctrl/Cmd+V; `webContents.paste()` and `clipboard.readText()`
 *   behave the same on Windows and macOS (including the macOS overlay `WebContentsView` layout).
 */

/** GBF raid IDs are 8 characters; the page states they are case-insensitive. */
const RAID_ID_RE = /^[0-9A-Za-z]{8}$/

const MAX_CLIPBOARD_LENGTH = 1000

/** Route that hosts the "参戦ID入力" form. */
const RAID_ID_INPUT_HASH_PREFIX = '#quest/assist_entry_id'

/** Ignore repeated triggers (e.g. mousedown/focus + click) inside this window (ms). */
export const RAID_ID_PASTE_COOLDOWN_MS = 400

export type RaidIdPasteResult =
  | 'pasted'
  | 'not-raid-page'
  | 'invalid-clipboard'
  | 'cooldown'
  | 'destroyed'

/** Minimal shape of an Electron `clipboard.read()` item (one MIME list per item). */
export interface ClipboardItemTypes {
  types: readonly string[]
}

/**
 * True only when every clipboard item carries plain text and nothing else.
 *
 * Rewriting a clipboard that also holds `text/html` / `text/rtf` would destroy the user's
 * copied content, so callers must fall back to `insertText` in that case
 * (see docs/p0-exceptions.md §③).
 */
export function isPlainTextOnlyClipboardItems(
  items: readonly ClipboardItemTypes[],
): boolean {
  if (items.length === 0) return false
  return items.every(
    (item) =>
      item.types.length > 0 &&
      item.types.every((fmt) => fmt.toLowerCase().split(';', 1)[0].trim() === 'text/plain'),
  )
}

export interface RaidIdPasteTarget {
  isDestroyed(): boolean
  getURL(): string
  paste(): void
  insertText(text: string): Promise<void> | void
}

export function isRaidIdInputPageUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (!isGBFGamePageHost(parsed.hostname)) return false
    const hash = parsed.hash
    if (!hash.startsWith(RAID_ID_INPUT_HASH_PREFIX)) return false
    const next = hash.charAt(RAID_ID_INPUT_HASH_PREFIX.length)
    return next === '' || next === '/' || next === '?'
  } catch {
    return false
  }
}

/** Returns the raid ID only when the clipboard contains exactly one 8-character ID. */
export function extractRaidIdFromClipboard(text: unknown): string | null {
  if (typeof text !== 'string') return null
  if (text.length === 0 || text.length > MAX_CLIPBOARD_LENGTH) return null
  const trimmed = text.trim()
  return RAID_ID_RE.test(trimmed) ? trimmed : null
}

export class RaidIdAutoPaster {
  private lastPasteAt = 0
  private inFlight = false

  constructor(private readonly now: () => number = () => Date.now()) {}

  async tryPaste(params: {
    target: RaidIdPasteTarget
    /** Reads the live OS clipboard text atomically right before validation & paste. */
    readClipboardText: () => string | Promise<string>
    /** Optional writer used to trim surrounding whitespace on plain-text clipboards before native paste(). */
    writeClipboardText?: (text: string) => Promise<void> | void
    /** Optional check ensuring trimming will not clobber non-text clipboard formats (e.g. images). */
    canTrimClipboard?: () => Promise<boolean> | boolean
  }): Promise<RaidIdPasteResult> {
    const { target, readClipboardText, writeClipboardText, canTrimClipboard } = params
    if (target.isDestroyed()) return 'destroyed'
    if (!isRaidIdInputPageUrl(target.getURL())) return 'not-raid-page'

    if (this.inFlight || this.now() - this.lastPasteAt < RAID_ID_PASTE_COOLDOWN_MS) {
      return 'cooldown'
    }

    this.inFlight = true
    try {
      let raw: unknown
      try {
        raw = await readClipboardText()
      } catch {
        return 'invalid-clipboard'
      }
      const raidId = extractRaidIdFromClipboard(raw)
      if (!raidId) return 'invalid-clipboard'

      // The page may have navigated or closed while the clipboard was being read.
      if (target.isDestroyed()) return 'destroyed'
      if (!isRaidIdInputPageUrl(target.getURL())) return 'not-raid-page'

      if (raw === raidId) {
        // Clean clipboard: use the exact same native command as the context-menu "Paste".
        this.lastPasteAt = this.now()
        target.paste()
        return 'pasted'
      }

      // Clipboard carries surrounding whitespace/newlines: normalize plain text and prefer native paste().
      let canTrim = Boolean(writeClipboardText)
      if (canTrim && canTrimClipboard) {
        try {
          canTrim = Boolean(await canTrimClipboard())
        } catch {
          // A failing capability probe must never block the paste; fall back to insertText.
          canTrim = false
        }
        // Probing the clipboard is async: re-validate the target before touching it.
        if (target.isDestroyed()) return 'destroyed'
        if (!isRaidIdInputPageUrl(target.getURL())) return 'not-raid-page'
      }

      let trimmedIntoClipboard = false
      if (writeClipboardText && canTrim) {
        try {
          await writeClipboardText(raidId)
          trimmedIntoClipboard = true
        } catch {
          trimmedIntoClipboard = false
        }
        // Writing the clipboard is async too: re-validate the target regardless of whether
        // the write succeeded or threw (the fallback insertText must not hit a new page).
        if (target.isDestroyed()) return 'destroyed'
        if (!isRaidIdInputPageUrl(target.getURL())) return 'not-raid-page'
      }

      this.lastPasteAt = this.now()
      if (trimmedIntoClipboard) {
        target.paste()
      } else {
        try {
          await target.insertText(raidId)
        } catch {
          // Target went away mid-insert; nothing to recover.
        }
      }
      return 'pasted'
    } finally {
      this.inFlight = false
    }
  }
}
