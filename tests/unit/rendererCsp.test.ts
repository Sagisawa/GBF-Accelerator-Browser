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

describe('renderer entry Content-Security-Policy', () => {
  it('discovers every renderer entry html file', () => {
    expect(htmlEntries.length).toBeGreaterThanOrEqual(12)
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

  it('keeps HarmonyOS Sans CJK fallback in Windows monospace, en UI, and diagnostics stacks', () => {
    const mainCss = fs.readFileSync(path.join(rendererDir, 'assets', 'main.css'), 'utf8')
    const winRootBlock = /html\.platform-win\s*\{([\s\S]*?)\}/.exec(mainCss)?.[1] ?? ''
    const winEnBlock = /html\.platform-win\[lang="en"\]\s*\{([\s\S]*?)\}/.exec(mainCss)?.[1] ?? ''
    const diagnosticsHtml = fs.readFileSync(path.join(rendererDir, 'diagnostics.html'), 'utf8')

    expect(winRootBlock).toMatch(/--font-mono:[^;]*"HarmonyOS Sans"/)
    expect(winEnBlock).toMatch(/--font-sans:[^;]*"HarmonyOS Sans"/)
    expect(diagnosticsHtml).toMatch(/font-family:[^;]*"HarmonyOS Sans"/)
  })
})
