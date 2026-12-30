#!/usr/bin/env node
/**
 * Build artifact budget & sandbox preload invariant checker (Tier L0).
 *
 * Scans `out/` and prints categorized bundle sizes (Main / Preload / Renderer JS / CSS / Fonts / Native)
 * so regressions in bundle bloat or sandbox preload chunk splitting are caught early in CI.
 * Note: This checks static build artifact budgets only; for runtime startup, proxy cache
 * acceleration, and multi-window memory benchmarks, run `pnpm bench:runtime` / `pnpm test:soak`.
 *
 * Usage:
 *   pnpm build && pnpm bundle:budget
 *   pnpm build && pnpm perf:baseline      # backward-compatible alias
 *   node scripts/perf-baseline.mjs --json
 *   node scripts/perf-baseline.mjs --check
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT_DIR, 'out')
const NATIVE_DIR = path.join(ROOT_DIR, 'resources', 'native')

const EXPECTED_PRELOAD_COUNT = 11
const BUDGET_LIMITS_KB = {
  mainIndexKb: 3200,
  rendererJsKb: 3000,
  rendererCssKb: 450,
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return []
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkFiles(full))
    } else {
      files.push({
        path: full,
        rel: path.relative(ROOT_DIR, full).replace(/\\/g, '/'),
        size: fs.statSync(full).size,
      })
    }
  }
  return files
}

function toKb(bytes) {
  return Number((bytes / 1024).toFixed(1))
}

function sumBytes(files, pred) {
  let total = 0
  for (const f of files) {
    if (!pred || pred(f)) total += f.size
  }
  return total
}

if (!fs.existsSync(OUT_DIR)) {
  console.error('[bundle:budget] Missing `out/` directory. Run `pnpm build` first.')
  process.exit(1)
}

const mainFiles = walkFiles(path.join(OUT_DIR, 'main'))
const preloadFiles = walkFiles(path.join(OUT_DIR, 'preload'))
const rendererFiles = walkFiles(path.join(OUT_DIR, 'renderer'))
const nativeFiles = walkFiles(NATIVE_DIR).filter((f) => f.path.endsWith('.node'))

const preloadJsFiles = preloadFiles.filter((f) => f.path.endsWith('.js'))
const preloadChunksDirExists = fs.existsSync(path.join(OUT_DIR, 'preload', 'chunks'))
const mainIndexFile = mainFiles.find((f) => f.rel === 'out/main/index.js')

const report = {
  platform: process.platform,
  arch: process.arch,
  main: {
    fileCount: mainFiles.length,
    indexKb: mainIndexFile ? toKb(mainIndexFile.size) : 0,
    totalKb: toKb(sumBytes(mainFiles)),
  },
  preload: {
    jsCount: preloadJsFiles.length,
    expectedJsCount: EXPECTED_PRELOAD_COUNT,
    chunksDirExists: preloadChunksDirExists,
    totalKb: toKb(sumBytes(preloadJsFiles)),
  },
  renderer: {
    jsCount: rendererFiles.filter((f) => f.path.endsWith('.js')).length,
    jsKb: toKb(sumBytes(rendererFiles, (f) => f.path.endsWith('.js'))),
    cssCount: rendererFiles.filter((f) => f.path.endsWith('.css')).length,
    cssKb: toKb(sumBytes(rendererFiles, (f) => f.path.endsWith('.css'))),
    fontCount: rendererFiles.filter((f) => f.path.endsWith('.woff2')).length,
    fontKb: toKb(sumBytes(rendererFiles, (f) => f.path.endsWith('.woff2'))),
    totalKb: toKb(sumBytes(rendererFiles)),
  },
  native: nativeFiles.map((f) => ({
    file: path.basename(f.path),
    sizeKb: toKb(f.size),
  })),
  topOutFilesKb: [...mainFiles, ...preloadFiles, ...rendererFiles]
    .sort((a, b) => b.size - a.size)
    .slice(0, 8)
    .map((f) => ({ file: f.rel, sizeKb: toKb(f.size) })),
}

const args = new Set(process.argv.slice(2))
const failures = []
if (!mainIndexFile) {
  failures.push('Missing out/main/index.js build artifact')
}
if (preloadChunksDirExists) {
  failures.push('out/preload/chunks/ must not exist (sandbox single-file preload invariant)')
}
if (preloadJsFiles.length !== EXPECTED_PRELOAD_COUNT) {
  failures.push(
    `Expected ${EXPECTED_PRELOAD_COUNT} standalone preloads, found ${preloadJsFiles.length}`,
  )
}
if (args.has('--check')) {
  if (report.main.indexKb > BUDGET_LIMITS_KB.mainIndexKb) {
    failures.push(
      `out/main/index.js (${report.main.indexKb} KB) exceeds budget (${BUDGET_LIMITS_KB.mainIndexKb} KB)`,
    )
  }
  if (report.renderer.jsKb > BUDGET_LIMITS_KB.rendererJsKb) {
    failures.push(
      `renderer JS (${report.renderer.jsKb} KB) exceeds budget (${BUDGET_LIMITS_KB.rendererJsKb} KB)`,
    )
  }
  if (report.renderer.cssKb > BUDGET_LIMITS_KB.rendererCssKb) {
    failures.push(
      `renderer CSS (${report.renderer.cssKb} KB) exceeds budget (${BUDGET_LIMITS_KB.rendererCssKb} KB)`,
    )
  }
}

if (args.has('--json')) {
  console.log(JSON.stringify({ ...report, budgetLimitsKb: BUDGET_LIMITS_KB, failures }, null, 2))
} else {
  console.log('[bundle:budget] Build Artifact Budget Summary (static footprint, not runtime perf)')
  console.log(
    `  Main:     ${report.main.indexKb} KB (index.js) / ${report.main.totalKb} KB total (${report.main.fileCount} files)`,
  )
  console.log(
    `  Preload:  ${report.preload.jsCount}/${report.preload.expectedJsCount} standalone files, chunks=${report.preload.chunksDirExists}, ${report.preload.totalKb} KB`,
  )
  console.log(
    `  Renderer: JS ${report.renderer.jsKb} KB (${report.renderer.jsCount}), CSS ${report.renderer.cssKb} KB (${report.renderer.cssCount}), Fonts ${report.renderer.fontKb} KB (${report.renderer.fontCount})`,
  )
  if (report.native.length > 0) {
    console.log(
      `  Native:   ${report.native.map((n) => `${n.file}=${n.sizeKb} KB`).join(', ')}`,
    )
  }
  console.log('  Largest out/ files:')
  for (const item of report.topOutFilesKb.slice(0, 5)) {
    console.log(`    - ${String(item.sizeKb).padStart(7)} KB  ${item.file}`)
  }
}

if (failures.length > 0) {
  for (const msg of failures) {
    console.error(`[bundle:budget] FAIL: ${msg}`)
  }
  process.exit(1)
}
