import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const __dirname = path.dirname(SCRIPT_PATH)
const ROOT_DIR = path.resolve(__dirname, '..')
const SRC_PATH = path.join(ROOT_DIR, 'native', 'mac_clip.mm')
const OUT_DIR = path.join(ROOT_DIR, 'resources', 'native')
const OUT_PATH = path.join(OUT_DIR, 'mac_clip.node')

if (process.platform !== 'darwin') {
  process.exit(0)
}

if (!fs.existsSync(SRC_PATH)) {
  console.error(`[build-mac-clip] Missing source: ${SRC_PATH}`)
  process.exit(1)
}

const force = process.argv.includes('--force')
if (!force && fs.existsSync(OUT_PATH)) {
  const srcStat = fs.statSync(SRC_PATH)
  const scriptStat = fs.statSync(SCRIPT_PATH)
  const outStat = fs.statSync(OUT_PATH)
  if (outStat.mtimeMs >= Math.max(srcStat.mtimeMs, scriptStat.mtimeMs)) {
    process.exit(0)
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true })
execFileSync(
  'clang++',
  [
    '-shared',
    '-std=c++17',
    '-fPIC',
    '-fobjc-arc',
    '-O2',
    '-mmacosx-version-min=12.0',
    '-arch',
    'arm64',
    '-arch',
    'x86_64',
    '-undefined',
    'dynamic_lookup',
    SRC_PATH,
    '-o',
    OUT_PATH,
    '-framework',
    'AppKit',
    '-framework',
    'QuartzCore',
  ],
  { stdio: 'inherit' },
)
console.log(`[build-mac-clip] Built universal macOS clip addon: ${OUT_PATH}`)
