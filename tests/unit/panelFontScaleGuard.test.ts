import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PANEL_FONT_SCALE_PRESETS } from '@shared/types'

const REPO_ROOT = path.resolve(__dirname, '../..')

/**
 * Views and components rendered strictly outside `.panel-font-scope`
 * (top window chrome, onboarding overlay, standalone update dialog).
 * Every other `.vue` file under `src/renderer/views` and `src/renderer/components`
 * is automatically guarded so newly added panel views cannot bypass `text-fs-*`.
 */
const NON_PANEL_CHROME_VUE_FILES = new Set<string>([
  'src/renderer/components/OnboardingOverlay.vue',
  'src/renderer/components/ui/DownloadPill.vue',
  'src/renderer/components/ui/ToolbarAddressBar.vue',
  'src/renderer/components/ui/ToolbarFloatingBallStrip.vue',
  'src/renderer/components/ui/ToolbarItemButton.vue',
  'src/renderer/components/ui/TopBookmarkStrip.vue',
  'src/renderer/components/ui/WindowCaptionButtons.vue',
  'src/renderer/views/TopAddressBar.vue',
  'src/renderer/views/TopBookmarkBar.vue',
  'src/renderer/views/TopToolbar.vue',
  'src/renderer/views/UpdateDialogApp.vue',
])

const REQUIRED_PANEL_FONT_VARS = [
  '--panel-fs-10',
  '--panel-fs-105',
  '--panel-fs-11',
  '--panel-fs-115',
  '--panel-fs-12',
  '--panel-fs-125',
  '--panel-fs-13',
  '--panel-fs-14',
  '--panel-fs-145',
  '--panel-fs-15',
  '--panel-fs-22',
  '--panel-fs-tab',
  '--panel-fs-subtab',
] as const

// Note: do NOT place `\b` after `]` — `]` is non-word, so `]\b` never matches before whitespace/quotes.
const UNSCALED_FONT_SIZE_RE =
  /\btext-\[\d+(?:\.\d+)?px\]|\btext-(?:2xs|xs|sm|base|lg|xl|2xl)\b|font-size:/

function collectVueFiles(relDir: string): string[] {
  const absDir = path.join(REPO_ROOT, relDir)
  const out: string[] = []
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const childRel = `${relDir}/${entry.name}`
    if (entry.isDirectory()) {
      out.push(...collectVueFiles(childRel))
    } else if (entry.isFile() && entry.name.endsWith('.vue')) {
      out.push(childRel)
    }
  }
  return out
}

function readCssWithImports(entryPath: string, seen = new Set<string>()): string {
  const absPath = path.resolve(entryPath)
  if (seen.has(absPath) || !fs.existsSync(absPath)) return ''
  seen.add(absPath)
  const raw = fs.readFileSync(absPath, 'utf8')
  return raw.replace(/@import\s+["'](\.[^"']+)["']\s*;/g, (_match, relImport: string) => {
    const childPath = path.resolve(path.dirname(absPath), relImport)
    return readCssWithImports(childPath, seen)
  })
}

describe('panelFontScale CSS tokens and view coverage guards', () => {
  it('defines whole-pixel font tokens in main.css for every non-100% preset tier', () => {
    const css = readCssWithImports(path.join(REPO_ROOT, 'src/renderer/assets/main.css'))
    const nonDefaultPercents = PANEL_FONT_SCALE_PRESETS.map((v) => Math.round(v * 100)).filter(
      (pct) => pct !== 100,
    )

    for (const pct of nonDefaultPercents) {
      const blockRegex = new RegExp(
        `\\.panel-font-scope\\[data-panel-font-scale="${pct}"\\]\\s*\\{([\\s\\S]*?)\\}`,
      )
      const match = css.match(blockRegex)
      expect(match, `missing CSS block for scale ${pct}%`).not.toBeNull()
      const body = match![1]

      for (const token of REQUIRED_PANEL_FONT_VARS) {
        const varRegex = new RegExp(`${token}:\\s*(\\d+(?:\\.\\d+)?)px;`)
        const varMatch = body.match(varRegex)
        expect(varMatch, `missing ${token} in ${pct}% block`).not.toBeNull()
        // Non-100% tiers must stay on whole pixels to avoid ClearType blur on Windows.
        expect(Number.isInteger(Number(varMatch![1]))).toBe(true)
      }
    }
  })

  it('auto-discovers all built-in panel views and keeps them free of unscaled hardcoded font sizes', () => {
    // Self-check the guard regex so arbitrary pixel classes cannot slip past silently.
    expect('class="text-[12px] text-label-primary"').toMatch(UNSCALED_FONT_SIZE_RE)
    expect('class="text-[11.5px]"').toMatch(UNSCALED_FONT_SIZE_RE)
    expect('class="text-xs font-medium"').toMatch(UNSCALED_FONT_SIZE_RE)
    expect('style="font-size: 13px"').toMatch(UNSCALED_FONT_SIZE_RE)
    expect('class="text-fs-12 text-sys-blue text-label-primary"').not.toMatch(UNSCALED_FONT_SIZE_RE)

    const discoveredFiles = [
      ...collectVueFiles('src/renderer/views'),
      ...collectVueFiles('src/renderer/components'),
    ]
      .filter((relPath) => !NON_PANEL_CHROME_VUE_FILES.has(relPath))
      .sort()

    expect(discoveredFiles.length).toBeGreaterThanOrEqual(27)
    expect(discoveredFiles).toContain('src/renderer/views/ToolPanelWorkspace.vue')
    expect(discoveredFiles).toContain('src/renderer/views/SettingsCenterTab.vue')

    for (const relPath of discoveredFiles) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8')
      expect(source, `${relPath} still contains an unscaled font size`).not.toMatch(
        UNSCALED_FONT_SIZE_RE,
      )
    }
  })
})
