import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../..')

interface TransparentFramelessViolation {
  file: string
  line: number
  ctor: string
  reason: string
}

interface TransparentFramelessFinding {
  file: string
  line: number
  ctor: string
  minimizableText: string | null
  violation: string | null
}

function collectTsFiles(relDir: string): string[] {
  const absDir = path.join(REPO_ROOT, relDir)
  const out: string[] = []
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const childRel = `${relDir}/${entry.name}`
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(childRel))
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(childRel)
    }
  }
  return out
}

function getPropertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }
  return null
}

function findObjectProperty(
  obj: ts.ObjectLiteralExpression,
  targetKey: string,
): ts.ObjectLiteralElementLike | null {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
      if (getPropertyNameText(prop.name) === targetKey) {
        return prop
      }
    }
  }
  return null
}

function scanSourceForTransparentFramelessWindows(
  relPath: string,
  sourceText: string,
): TransparentFramelessFinding[] {
  const sf = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const findings: TransparentFramelessFinding[] = []

  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const ctor = node.expression.text
      if (
        (ctor === 'BrowserWindow' || ctor === 'BaseWindow') &&
        node.arguments &&
        node.arguments.length >= 1 &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const opts = node.arguments[0]
        const transparentProp = findObjectProperty(opts, 'transparent')
        const frameProp = findObjectProperty(opts, 'frame')
        const isTransparentTrue =
          transparentProp !== null &&
          ts.isPropertyAssignment(transparentProp) &&
          transparentProp.initializer.kind === ts.SyntaxKind.TrueKeyword
        const isFrameFalse =
          frameProp !== null &&
          ts.isPropertyAssignment(frameProp) &&
          frameProp.initializer.kind === ts.SyntaxKind.FalseKeyword

        if (isTransparentTrue && isFrameFalse) {
          const minimizableProp = findObjectProperty(opts, 'minimizable')
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
          let minimizableText: string | null = null
          let violation: string | null = null

          if (!minimizableProp) {
            violation = 'missing explicit minimizable (must keep true on win32)'
          } else if (
            ts.isPropertyAssignment(minimizableProp) &&
            minimizableProp.initializer.kind === ts.SyntaxKind.FalseKeyword
          ) {
            minimizableText = 'false'
            violation = 'hardcoded minimizable: false'
          } else if (ts.isPropertyAssignment(minimizableProp)) {
            minimizableText = minimizableProp.initializer.getText(sf).trim()
            if (!/\bwin32\b/.test(minimizableText) && minimizableProp.initializer.kind !== ts.SyntaxKind.TrueKeyword) {
              violation = `minimizable (${minimizableText}) does not explicitly allow win32`
            }
          } else {
            minimizableText = minimizableProp.getText(sf).trim()
          }

          findings.push({
            file: relPath,
            line: line + 1,
            ctor,
            minimizableText,
            violation,
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return findings
}

describe('Windows transparent frameless overlay minimizable guard', () => {
  it('detects unsafe minimizable configurations via TypeScript AST self-check', () => {
    const sample = `
      new BrowserWindow({ transparent: true, frame: false, minimizable: false, alwaysOnTop: true })
      new BrowserWindow({ transparent: true, frame: false })
      new BaseWindow({ transparent: true, frame: false, minimizable: false })
      new BrowserWindow({ transparent: true, frame: false, minimizable: isMac })
      new BrowserWindow({ transparent: true, frame: false, minimizable: process.platform === 'win32' })
      new BrowserWindow({ transparent: true, frame: false, minimizable: true })
      new BrowserWindow({ transparent: true, frame: true, minimizable: false })
      new BaseWindow({ frame: false, minimizable: false, opacity: 0 })
    `
    const findings = scanSourceForTransparentFramelessWindows('sample.ts', sample)
    expect(findings).toHaveLength(6)
    expect(findings.filter((f) => f.violation !== null).map((f) => f.ctor)).toEqual([
      'BrowserWindow',
      'BrowserWindow',
      'BaseWindow',
      'BrowserWindow',
    ])
  })

  it('keeps minimizable enabled on win32 for all transparent frameless windows in src/main', () => {
    const files = collectTsFiles('src/main').sort()
    const allFindings: TransparentFramelessFinding[] = []
    const violations: TransparentFramelessViolation[] = []

    for (const relPath of files) {
      const sourceText = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8')
      const findings = scanSourceForTransparentFramelessWindows(relPath, sourceText)
      for (const finding of findings) {
        allFindings.push(finding)
        if (finding.violation) {
          violations.push({
            file: finding.file,
            line: finding.line,
            ctor: finding.ctor,
            reason: finding.violation,
          })
        }
      }
    }

    const guardedFiles = new Set(allFindings.map((f) => f.file))
    expect(allFindings.length).toBeGreaterThanOrEqual(3)
    expect(guardedFiles.has('src/main/transparentOverlayWindow.ts')).toBe(true)
    expect(guardedFiles.has('src/main/bookmarkOverflowMenuWindow.ts')).toBe(true)
    expect(guardedFiles.has('src/main/tabOverflowMenuWindow.ts')).toBe(true)
    expect(violations).toEqual([])
  })
})
