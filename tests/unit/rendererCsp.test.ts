import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const rendererDir = path.resolve(process.cwd(), 'src/renderer')

const CSP_PATTERNS = [
  /http-equiv="Content-Security-Policy"[^>]*?content="([^"]+)"/i,
  /content="([^"]+)"[^>]*?http-equiv="Content-Security-Policy"/i,
]

function readCsp(htmlFile: string): string {
  const html = fs.readFileSync(path.join(rendererDir, htmlFile), 'utf8')
  for (const pattern of CSP_PATTERNS) {
    const match = pattern.exec(html)
    if (match?.[1]) return match[1].trim()
  }
  throw new Error(`Missing Content-Security-Policy meta tag in ${htmlFile}`)
}

function readEntryScript(htmlFile: string): string | null {
  const html = fs.readFileSync(path.join(rendererDir, htmlFile), 'utf8')
  const match = /<script[^>]*type="module"[^>]*src="(?:\.\/|\/)([^"]+)"/i.exec(html)
  return match?.[1] ? match[1].trim() : null
}

function importsEmbeddedPlatformFonts(entryScript: string): boolean {
  const sourcePath = path.join(rendererDir, entryScript)
  if (!fs.existsSync(sourcePath)) return false
  return /from\s+['"]virtual:platform-fonts['"]|import\s+['"]virtual:platform-fonts['"]/.test(
    fs.readFileSync(sourcePath, 'utf8'),
  )
}

function setsPlatformClass(entryScript: string): boolean {
  const sourcePath = path.join(rendererDir, entryScript)
  if (!fs.existsSync(sourcePath)) return false
  const src = fs.readFileSync(sourcePath, 'utf8')
  return (
    /applyPlatformClass\s*\(/.test(src) ||
    (src.includes('platform-mac') && src.includes('platform-win'))
  )
}

const htmlEntries = fs
  .readdirSync(rendererDir)
  .filter((file) => file.endsWith('.html'))
  .sort()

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

describe('renderer entry Content-Security-Policy', () => {
  it('discovers every renderer entry html file', () => {
    expect(htmlEntries.length).toBeGreaterThanOrEqual(11)
    expect(htmlEntries).toContain('index.html')
    expect(htmlEntries).toContain('toolPanel.html')
    for (const htmlFile of htmlEntries) {
      expect(readEntryScript(htmlFile), htmlFile).toBeTruthy()
    }
  })

  it('keeps a self-only default-src and script-src without eval or wildcards', () => {
    for (const htmlFile of htmlEntries) {
      const csp = readCsp(htmlFile)
      expect(csp, htmlFile).toContain("default-src 'self'")
      expect(csp, htmlFile).toContain("script-src 'self'")
      expect(csp, htmlFile).not.toContain('unsafe-eval')
      expect(csp, htmlFile).not.toContain('script-src *')
    }
  })

  it('allows data: fonts and wires virtual:platform-fonts + platform classes across every entry', () => {
    for (const htmlFile of htmlEntries) {
      const entryScript = readEntryScript(htmlFile)
      expect(entryScript, htmlFile).toBeTruthy()
      expect(readCsp(htmlFile), htmlFile).toContain("font-src 'self' data:")
      expect(importsEmbeddedPlatformFonts(entryScript!), `${htmlFile} -> ${entryScript}`).toBe(true)
      expect(setsPlatformClass(entryScript!), `${htmlFile} -> ${entryScript}`).toBe(true)
    }
  })

  it('allows data: media playback in main shell and tool panel without opening remote media-src', () => {
    for (const htmlFile of ['index.html', 'toolPanel.html']) {
      const csp = readCsp(htmlFile)
      expect(csp, htmlFile).toContain("media-src 'self' data:")
      expect(csp, htmlFile).not.toMatch(/media-src[^;]*https?:/i)
      expect(csp, htmlFile).not.toMatch(/media-src[^;]*\*/i)
    }
  })

  it('allows strictly self/data img-src in gameSurfaceOverlay and shell surfaces without remote or blob origins', () => {
    for (const htmlFile of [
      'gameSurfaceOverlay.html',
      'index.html',
      'toolPanel.html',
      'companionTitlebar.html',
    ]) {
      const csp = readCsp(htmlFile)
      expect(csp, htmlFile).toContain("img-src 'self' data:")
      expect(csp, htmlFile).not.toMatch(/img-src[^;]*https?:/i)
      expect(csp, htmlFile).not.toMatch(/img-src[^;]*blob:/i)
      expect(csp, htmlFile).not.toMatch(/img-src[^;]*\*/i)
    }
  })

  it('keeps HarmonyOS Sans CJK fallback in Windows monospace, en UI, and diagnostics stacks', () => {
    const mainCss = readCssWithImports(path.join(rendererDir, 'assets', 'main.css'))
    const winRootBlock = /html\.platform-win\s*\{([\s\S]*?)\}/.exec(mainCss)?.[1] ?? ''
    const winEnBlock = /html\.platform-win\[lang="en"\]\s*\{([\s\S]*?)\}/.exec(mainCss)?.[1] ?? ''
    const diagnosticsHtml = fs.readFileSync(path.join(rendererDir, 'diagnostics.html'), 'utf8')

    expect(winRootBlock).toMatch(/--font-mono:[^;]*"HarmonyOS Sans"/)
    expect(winEnBlock).toMatch(/--font-sans:[^;]*"HarmonyOS Sans"/)
    expect(diagnosticsHtml).toMatch(/font-family:[^;]*"HarmonyOS Sans"/)
  })
})
