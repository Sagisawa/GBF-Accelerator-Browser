import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getRawFs } from './rawFs'

export const REQUIRED_MAC_HOST_TOOLS = [
  '/bin/sh',
  '/usr/bin/rsync',
  '/usr/bin/codesign',
  '/usr/libexec/PlistBuddy',
  '/usr/bin/plutil',
  '/usr/bin/open',
  '/usr/bin/unzip',
] as const

const CONTROL_CHAR_RE = /[\0\r\n]/
const SAFE_APP_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const SHA256_LOWER_HEX_RE = /^[0-9a-f]{64}$/
const VOLUMES_PREFIX_RE = /^\/volumes(?:\/|$)/i
const APP_TRANSLOCATION_RE = /(?:^|\/)apptranslocation(?:\/|$)/i

export interface MacAppBundlePatchableDeps {
  existsSyncFn?: (p: string) => boolean
  accessWritableFn?: (dirPath: string) => boolean
}

export interface MacPortableSwapperOptions {
  pid: number
  appBundleDir: string
  stagedResourcesDir: string
  stagingDir: string
  exeName: string
  engineRelPath: string
  appVersion: string
  asarHeaderSha256: string
}

function defaultAccessWritable(dirPath: string): boolean {
  try {
    const rawFs = getRawFs()
    rawFs.accessSync(dirPath, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

function normalizePosixDirPath(rawPath: string): string {
  const normalized = path.posix.normalize(rawPath)
  if (normalized.length > 1 && normalized.endsWith('/')) {
    return normalized.slice(0, -1)
  }
  return normalized
}

function isSafeSingleSegmentName(name: string): boolean {
  return Boolean(
    name &&
      name !== '.' &&
      name !== '..' &&
      !name.includes('/') &&
      !name.includes('\\') &&
      !CONTROL_CHAR_RE.test(name),
  )
}

function isSafeEngineRelPath(relPath: string): boolean {
  if (!relPath || relPath.startsWith('/') || relPath.includes('\\') || CONTROL_CHAR_RE.test(relPath)) {
    return false
  }
  if (!relPath.toLowerCase().startsWith('engine/')) {
    return false
  }
  const segments = relPath.split('/')
  return segments.length >= 2 && segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
}

function isValidAppBundlePath(rawPath: string): string | null {
  if (!rawPath || CONTROL_CHAR_RE.test(rawPath) || !path.posix.isAbsolute(rawPath)) {
    return null
  }
  const bundleDir = normalizePosixDirPath(rawPath)
  if (bundleDir === '/' || !bundleDir.toLowerCase().endsWith('.app')) {
    return null
  }
  const baseName = path.posix.basename(bundleDir)
  if (!baseName || baseName.length <= 4) {
    return null
  }
  return bundleDir
}

function isPathInsideOrEqual(parentDir: string, candidatePath: string): boolean {
  const rel = path.posix.relative(parentDir, candidatePath)
  return rel === '' || (!rel.startsWith('..') && !path.posix.isAbsolute(rel))
}

/**
 * Resolves the enclosing `<App>.app` directory from a macOS Electron executable path
 * (`<App>.app/Contents/MacOS/<exeName>`). Returns `null` if the layout does not match.
 */
export function resolveMacAppBundleDir(execPath: string): string | null {
  if (!execPath || CONTROL_CHAR_RE.test(execPath) || !path.posix.isAbsolute(execPath)) {
    return null
  }
  const normalizedExec = normalizePosixDirPath(execPath)
  const exeName = path.posix.basename(normalizedExec)
  if (!isSafeSingleSegmentName(exeName)) {
    return null
  }
  const macOsDir = path.posix.dirname(normalizedExec)
  if (path.posix.basename(macOsDir) !== 'MacOS') {
    return null
  }
  const contentsDir = path.posix.dirname(macOsDir)
  if (path.posix.basename(contentsDir) !== 'Contents') {
    return null
  }
  const bundleDir = path.posix.dirname(contentsDir)
  return isValidAppBundlePath(bundleDir)
}

/** Checks whether all required macOS system tools for in-place patching exist. */
export function hasRequiredMacHostTools(
  existsSyncFn: (p: string) => boolean = (p) => getRawFs().existsSync(p),
): boolean {
  return REQUIRED_MAC_HOST_TOOLS.every((toolPath) => existsSyncFn(toolPath))
}

/** Validates macOS swapper arguments and confirms required host tools exist before shutdown. */
export function assertMacSwapperReady(
  options: MacPortableSwapperOptions,
  existsSyncFn?: (p: string) => boolean,
): void {
  validateMacSwapperOptions(options)
  if (!hasRequiredMacHostTools(existsSyncFn)) {
    throw new Error('Required macOS system tools for in-place update are missing')
  }
}

/**
 * Fail-closed gate deciding whether a macOS `.app` bundle can be patched in place.
 * Never writes probe files inside `_CodeSignature/` or modifies bundle mtimes.
 */
export function isMacAppBundlePatchable(
  appBundleDir: string,
  exeName: string,
  deps?: MacAppBundlePatchableDeps,
): boolean {
  const bundleDir = isValidAppBundlePath(appBundleDir)
  if (!bundleDir || !isSafeSingleSegmentName(exeName)) {
    return false
  }
  if (VOLUMES_PREFIX_RE.test(bundleDir) || APP_TRANSLOCATION_RE.test(bundleDir)) {
    return false
  }

  const existsSyncFn = deps?.existsSyncFn ?? ((p: string) => getRawFs().existsSync(p))
  const accessWritableFn = deps?.accessWritableFn ?? defaultAccessWritable

  const requiredBundleFiles = [
    path.posix.join(bundleDir, 'Contents', 'Info.plist'),
    path.posix.join(bundleDir, 'Contents', 'MacOS', exeName),
    path.posix.join(
      bundleDir,
      'Contents',
      'Frameworks',
      'Electron Framework.framework',
      'Electron Framework',
    ),
    path.posix.join(bundleDir, 'Contents', 'Resources', 'app.asar'),
    path.posix.join(bundleDir, 'Contents', '_CodeSignature', 'CodeResources'),
  ]
  if (!requiredBundleFiles.every((filePath) => existsSyncFn(filePath))) {
    return false
  }

  if (!hasRequiredMacHostTools(existsSyncFn)) {
    return false
  }

  const writableDirs = [
    path.posix.join(bundleDir, 'Contents'),
    path.posix.join(bundleDir, 'Contents', 'MacOS'),
    path.posix.join(bundleDir, 'Contents', 'Resources'),
    path.posix.join(bundleDir, 'Contents', '_CodeSignature'),
  ]
  return writableDirs.every((dirPath) => accessWritableFn(dirPath))
}

function assertSafeAbsPosixPath(rawPath: string, label: string): string {
  if (!rawPath || CONTROL_CHAR_RE.test(rawPath) || !path.posix.isAbsolute(rawPath)) {
    throw new Error(`${label} must be a non-empty absolute POSIX path`)
  }
  return normalizePosixDirPath(rawPath)
}

/** Validates every argument passed to the detached macOS swapper shell script before shutdown. */
export function validateMacSwapperOptions(options: MacPortableSwapperOptions): void {
  if (!Number.isInteger(options.pid) || options.pid <= 0) {
    throw new Error('Invalid process PID')
  }
  const bundleDir = assertSafeAbsPosixPath(options.appBundleDir, 'appBundleDir')
  if (!isValidAppBundlePath(bundleDir)) {
    throw new Error('appBundleDir must point to a valid .app bundle')
  }
  if (VOLUMES_PREFIX_RE.test(bundleDir) || APP_TRANSLOCATION_RE.test(bundleDir)) {
    throw new Error('appBundleDir must not be on /Volumes or AppTranslocation')
  }
  const stagedResourcesDir = assertSafeAbsPosixPath(
    options.stagedResourcesDir,
    'stagedResourcesDir',
  )
  const stagingDir = assertSafeAbsPosixPath(options.stagingDir, 'stagingDir')
  if (isPathInsideOrEqual(bundleDir, stagingDir)) {
    throw new Error('stagingDir must be located outside appBundleDir')
  }
  if (isPathInsideOrEqual(path.posix.join(bundleDir, 'Contents', 'Resources'), stagedResourcesDir)) {
    throw new Error('stagedResourcesDir must differ from bundle Contents/Resources')
  }
  if (isPathInsideOrEqual(bundleDir, stagedResourcesDir)) {
    throw new Error('stagedResourcesDir must be located outside appBundleDir')
  }
  if (!isSafeSingleSegmentName(options.exeName)) {
    throw new Error('Invalid executable name')
  }
  if (!isSafeEngineRelPath(options.engineRelPath)) {
    throw new Error('Invalid engineRelPath')
  }
  if (!SAFE_APP_VERSION_RE.test(options.appVersion)) {
    throw new Error('Invalid appVersion')
  }
  if (!SHA256_LOWER_HEX_RE.test(options.asarHeaderSha256)) {
    throw new Error('Invalid asarHeaderSha256')
  }
}

/**
 * Builds the static POSIX `/bin/sh` swap/resign/rollback script with zero path interpolation.
 * All dynamic values arrive via positional arguments `"$1".."$8"`.
 */
export function buildMacPortableSwapScript(): string {
  return [
    '#!/bin/sh',
    'set -eu',
    'umask 022',
    '',
    'TARGET_PID="$1"',
    'APP_BUNDLE_DIR="$2"',
    'STAGED_RESOURCES="$3"',
    'STAGING_DIR="$4"',
    'EXE_NAME="$5"',
    'ENGINE_REL="$6"',
    'APP_VERSION="$7"',
    'ASAR_HEADER_SHA256="$8"',
    '',
    'SELF_SCRIPT="$0"',
    'CONTENTS_DIR="$APP_BUNDLE_DIR/Contents"',
    'RES_DIR="$CONTENTS_DIR/Resources"',
    'MACOS_DIR="$CONTENTS_DIR/MacOS"',
    'SIG_DIR="$CONTENTS_DIR/_CodeSignature"',
    'INFO_PLIST="$CONTENTS_DIR/Info.plist"',
    'BACKUP_DIR="$STAGING_DIR/_update_backup"',
    'ENT_PLIST="$BACKUP_DIR/entitlements.plist"',
    'SWAP_LOG="$STAGING_DIR/_swap.log"',
    'SWAP_STARTED=0',
    '',
    'cleanup_and_rollback() {',
    '  exit_code=$?',
    '  set +eu',
    '  if [ "$exit_code" -ne 0 ]; then',
    '    echo "macOS portable update failed with exit code $exit_code"',
    '    if [ "$SWAP_STARTED" -eq 1 ] && [ -d "$BACKUP_DIR" ]; then',
    '      echo "Rolling back Resources, Info.plist, MacOS/$EXE_NAME, and _CodeSignature..."',
    '      if [ -d "$BACKUP_DIR/Resources" ]; then',
    '        /usr/bin/rsync -a --delete "$BACKUP_DIR/Resources/" "$RES_DIR/"',
    '      fi',
    '      if [ -f "$BACKUP_DIR/Info.plist" ]; then',
    '        /bin/cp -p "$BACKUP_DIR/Info.plist" "$INFO_PLIST.rollback" && /bin/mv -f "$INFO_PLIST.rollback" "$INFO_PLIST" || /bin/rm -f "$INFO_PLIST.rollback"',
    '      fi',
    '      if [ -f "$BACKUP_DIR/MacOS/$EXE_NAME" ]; then',
    '        /bin/cp -p "$BACKUP_DIR/MacOS/$EXE_NAME" "$MACOS_DIR/$EXE_NAME.rollback" && /bin/mv -f "$MACOS_DIR/$EXE_NAME.rollback" "$MACOS_DIR/$EXE_NAME" || /bin/rm -f "$MACOS_DIR/$EXE_NAME.rollback"',
    '      fi',
    '      if [ -d "$BACKUP_DIR/_CodeSignature" ]; then',
    '        /usr/bin/rsync -a --delete "$BACKUP_DIR/_CodeSignature/" "$SIG_DIR/"',
    '      fi',
    '    fi',
    '    log_dir="${HOME:-/tmp}/Library/Logs"',
    '    /bin/mkdir -p "$log_dir" 2>/dev/null || true',
    '    err_log="$log_dir/gbf-mac-update-error.log"',
    '    {',
    '      echo "=== $(/bin/date -u "+%Y-%m-%dT%H:%M:%SZ") macOS update failed (exit=$exit_code) ==="',
    '      if [ -f "$SWAP_LOG" ]; then',
    '        /bin/cat "$SWAP_LOG"',
    '      fi',
    '    } >>"$err_log" 2>/dev/null || true',
    '  fi',
    '  /bin/rm -f "$SELF_SCRIPT" 2>/dev/null || true',
    '  exit "$exit_code"',
    '}',
    'trap cleanup_and_rollback EXIT',
    '',
    '/bin/mkdir -p "$STAGING_DIR"',
    'exec >"$SWAP_LOG" 2>&1',
    '',
    'i=0',
    'while [ "$i" -lt 120 ]; do',
    '  if ! kill -0 "$TARGET_PID" 2>/dev/null; then',
    '    break',
    '  fi',
    '  /bin/sleep 0.25',
    '  i=$((i + 1))',
    'done',
    '',
    'j=0',
    'ENGINE_PREFIX="$RES_DIR/engine/"',
    'while [ "$j" -lt 60 ]; do',
    '  if ! /bin/ps -axo pid=,command= | GBF_ENGINE_PFX="$ENGINE_PREFIX" /usr/bin/awk -v self="$$" \'BEGIN { pfx = ENVIRON["GBF_ENGINE_PFX"]; if (pfx == "") exit 1 } $1 != self && index($0, pfx) > 0 { found=1; exit } END { exit (found ? 0 : 1) }\'; then',
    '    break',
    '  fi',
    '  /bin/sleep 0.25',
    '  j=$((j + 1))',
    'done',
    '/bin/sleep 0.5',
    '',
    'test -f "$STAGED_RESOURCES/app.asar"',
    'test -f "$STAGED_RESOURCES/$ENGINE_REL"',
    'test -f "$INFO_PLIST"',
    'test -f "$MACOS_DIR/$EXE_NAME"',
    '',
    '/bin/rm -rf "$BACKUP_DIR"',
    '/bin/mkdir -p "$BACKUP_DIR/MacOS"',
    '/usr/bin/rsync -a "$RES_DIR/" "$BACKUP_DIR/Resources/"',
    '/usr/bin/rsync -a "$SIG_DIR/" "$BACKUP_DIR/_CodeSignature/"',
    '/bin/cp -p "$INFO_PLIST" "$BACKUP_DIR/Info.plist"',
    '/bin/cp -p "$MACOS_DIR/$EXE_NAME" "$BACKUP_DIR/MacOS/$EXE_NAME"',
    '',
    '/usr/bin/codesign -d --xml --entitlements - "$APP_BUNDLE_DIR" >"$ENT_PLIST" 2>/dev/null || true',
    '',
    'SWAP_STARTED=1',
    '/usr/bin/rsync -a --delete --exclude=\'/app-update.yml\' --exclude=\'/*.lproj\' "$STAGED_RESOURCES/" "$RES_DIR/"',
    '/bin/chmod 755 "$RES_DIR/$ENGINE_REL"',
    '',
    '/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$INFO_PLIST"',
    '/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $APP_VERSION" "$INFO_PLIST"',
    'if /usr/libexec/PlistBuddy -c "Print :ElectronAsarIntegrity:Resources/app.asar:hash" "$INFO_PLIST" >/dev/null 2>&1; then',
    '  /usr/libexec/PlistBuddy -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $ASAR_HEADER_SHA256" "$INFO_PLIST"',
    'fi',
    '',
    'if ! /usr/bin/codesign --verify --strict "$RES_DIR/$ENGINE_REL" >/dev/null 2>&1; then',
    '  /usr/bin/codesign --force --sign - "$RES_DIR/$ENGINE_REL"',
    'fi',
    'for node_bin in "$RES_DIR/native/"*.node; do',
    '  [ -f "$node_bin" ] || continue',
    '  if ! /usr/bin/codesign --verify --strict "$node_bin" >/dev/null 2>&1; then',
    '    /usr/bin/codesign --force --sign - "$node_bin"',
    '  fi',
    'done',
    '',
    'if [ -s "$ENT_PLIST" ] && /usr/bin/plutil -lint "$ENT_PLIST" >/dev/null 2>&1; then',
    '  /usr/bin/codesign --force --sign - --entitlements "$ENT_PLIST" "$APP_BUNDLE_DIR"',
    'else',
    '  /usr/bin/codesign --force --sign - "$APP_BUNDLE_DIR"',
    'fi',
    '',
    '/usr/bin/xattr -dr com.apple.quarantine "$APP_BUNDLE_DIR" 2>/dev/null || true',
    '/usr/bin/codesign --verify --deep --strict "$APP_BUNDLE_DIR"',
    '',
    'SWAP_STARTED=0',
    '/usr/bin/touch "$APP_BUNDLE_DIR" 2>/dev/null || true',
    '/usr/bin/open -n "$APP_BUNDLE_DIR"',
    '/bin/rm -rf "$STAGING_DIR" 2>/dev/null || true',
    '',
  ].join('\n')
}

export function launchMacPortableSwapper(options: MacPortableSwapperOptions): string {
  validateMacSwapperOptions(options)
  const scriptContent = buildMacPortableSwapScript()
  const scriptPath = path.join(
    os.tmpdir(),
    `gbf-mac-update-${options.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.sh`,
  )
  fs.writeFileSync(scriptPath, scriptContent, { encoding: 'utf8', mode: 0o700, flag: 'wx' })

  const args = [
    scriptPath,
    String(options.pid),
    normalizePosixDirPath(options.appBundleDir),
    normalizePosixDirPath(options.stagedResourcesDir),
    normalizePosixDirPath(options.stagingDir),
    options.exeName,
    options.engineRelPath,
    options.appVersion,
    options.asarHeaderSha256,
  ]

  try {
    const child = spawn('/bin/sh', args, {
      detached: true,
      stdio: 'ignore',
    })
    child.on?.('error', () => {})
    if (!child.pid) {
      throw new Error('Failed to launch macOS portable updater (missing child PID)')
    }
    child.unref()
    return scriptPath
  } catch (err) {
    try {
      fs.rmSync(scriptPath, { force: true })
    } catch {
      // Best-effort cleanup when spawning fails synchronously
    }
    throw err
  }
}
