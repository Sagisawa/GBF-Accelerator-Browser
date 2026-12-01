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

/** A mouse-down preparation is reused only for clicks inside this window. */
export const RAID_ID_PREPARE_TTL_MS = 1500

interface PreparedClipboard {
  text: string
  at: number
}

/** Route that hosts the "参戦ID入力" form. */
const RAID_ID_INPUT_HASH_PREFIX = '#quest/assist_entry_id'

/** Ignore repeated clicks inside this window (ms) to avoid double paste. */
export const RAID_ID_PASTE_COOLDOWN_MS = 400

export type RaidIdPasteResult =
  | 'pasted'
  | 'not-raid-page'
  | 'invalid-clipboard'
  | 'cooldown'
  | 'destroyed'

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
  private readonly prepared = new Map<number, PreparedClipboard>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * Called on a trusted mouse-down, before the click, so the async clipboard read
   * no longer sits on the critical path when the user releases the button.
   */
  async prepare(params: {
    senderId: number
    readClipboardText: () => string | Promise<string>
  }): Promise<void> {
    const { senderId, readClipboardText } = params
    const startedAt = this.now()
    for (const [id, entry] of this.prepared) {
      if (startedAt - entry.at > RAID_ID_PREPARE_TTL_MS) this.prepared.delete(id)
    }
    try {
      const raw = await readClipboardText()
      if (extractRaidIdFromClipboard(raw)) {
        this.prepared.set(senderId, { text: raw, at: startedAt })
      }
    } catch {
      // Clipboard unavailable; the click handler will fall back to a fresh read.
    }
  }

  async tryPaste(params: {
    target: RaidIdPasteTarget
    /** Electron's clipboard read is asynchronous; sync readers are accepted too (tests). */
    readClipboardText: () => string | Promise<string>
    /** WebContents id used to consume a mouse-down preparation, when available. */
    senderId?: number
  }): Promise<RaidIdPasteResult> {
    const { target, readClipboardText, senderId } = params
    if (target.isDestroyed()) return 'destroyed'
    if (!isRaidIdInputPageUrl(target.getURL())) return 'not-raid-page'

    if (this.inFlight || this.now() - this.lastPasteAt < RAID_ID_PASTE_COOLDOWN_MS) {
      return 'cooldown'
    }

    this.inFlight = true
    try {
      let raw: unknown
      const cached = senderId === undefined ? undefined : this.prepared.get(senderId)
      if (cached && this.now() - cached.at <= RAID_ID_PREPARE_TTL_MS) {
        raw = cached.text
      } else {
        if (senderId !== undefined) this.prepared.delete(senderId)
        try {
          raw = await readClipboardText()
        } catch {
          return 'invalid-clipboard'
        }
      }
      if (senderId !== undefined) this.prepared.delete(senderId)
      const raidId = extractRaidIdFromClipboard(raw)
      if (!raidId) return 'invalid-clipboard'

      // The page may have navigated or closed while the clipboard was being read.
      if (target.isDestroyed()) return 'destroyed'
      if (!isRaidIdInputPageUrl(target.getURL())) return 'not-raid-page'

      this.lastPasteAt = this.now()
      if (raw === raidId) {
        // Clean clipboard: use the exact same native command as the context-menu "Paste".
        target.paste()
      } else {
        // Clipboard carries surrounding whitespace/newlines: insert only the validated ID.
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
