import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const __dirname = path.dirname(SCRIPT_PATH)
const ROOT_DIR = path.resolve(__dirname, '..')
const SRC_PATH = path.join(ROOT_DIR, 'native', 'win_snap.cc')
const OUT_DIR = path.join(ROOT_DIR, 'resources', 'native')
const OUT_PATH = path.join(OUT_DIR, 'win_snap.node')

if (process.platform !== 'win32') {
  process.exit(0)
}

if (!fs.existsSync(SRC_PATH)) {
  console.error(`[build-win-snap] Missing source: ${SRC_PATH}`)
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

function findMsvcVcvars64() {
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const vswhere = path.join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  if (!fs.existsSync(vswhere)) {
    return null
  }
  try {
    const installPath = execFileSync(
      vswhere,
      [
        '-latest',
        '-products',
        '*',
        '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property',
        'installationPath',
      ],
      { encoding: 'utf8' },
    ).trim()
    if (!installPath) return null
    const vcvars = path.join(installPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')
    return fs.existsSync(vcvars) ? vcvars : null
  } catch {
    return null
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true })
const tempBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'win-snap-build-'))

try {
  const vcvars64 = findMsvcVcvars64()
  if (vcvars64) {
    const batchPath = path.join(tempBuildDir, 'build.bat')
    const implibPath = path.join(tempBuildDir, 'win_snap.lib')
    const batchContent = [
      '@echo off',
      `call "${vcvars64}" >nul`,
      'if errorlevel 1 exit /b %errorlevel%',
      `cl.exe /nologo /LD /O2 /EHsc /W3 /MT /std:c++17 /DUNICODE /D_UNICODE "${SRC_PATH}" /Fe:"${OUT_PATH}" /link /IMPLIB:"${implibPath}" user32.lib comctl32.lib`,
      'if errorlevel 1 exit /b %errorlevel%',
    ].join('\r\n')
    fs.writeFileSync(batchPath, batchContent, 'utf8')
    execFileSync('cmd.exe', ['/d', '/c', batchPath], {
      cwd: tempBuildDir,
      stdio: 'inherit',
    })
  } else {
    execFileSync(
      'g++',
      [
        '-shared',
        '-std=c++17',
        '-O2',
        '-Wall',
        '-DUNICODE',
        '-D_UNICODE',
        SRC_PATH,
        '-o',
        OUT_PATH,
        '-luser32',
        '-lcomctl32',
        '-static-libgcc',
        '-static-libstdc++',
      ],
      { cwd: tempBuildDir, stdio: 'inherit' },
    )
  }
} finally {
  fs.rmSync(tempBuildDir, { recursive: true, force: true })
}

console.log(`[build-win-snap] Built Windows Snap Layouts addon: ${OUT_PATH}`)
