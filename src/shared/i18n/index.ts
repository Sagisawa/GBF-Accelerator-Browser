import type { AppLanguage } from '@shared/types'
import type { TranslationSchema } from './types'
import { zh } from './zh'
import { ja } from './ja'
import { en } from './en'

export type { TranslationSchema } from './types'

const DICTIONARIES: Record<AppLanguage, TranslationSchema> = {
  zh,
  ja,
  en,
}

export function normalizeAppLanguage(raw: unknown): AppLanguage {
  if (raw === 'ja' || raw === 'en') return raw
  return 'zh'
}

export function getHtmlLangForLanguage(lang: AppLanguage): string {
  switch (lang) {
    case 'ja':
      return 'ja'
    case 'en':
      return 'en'
    default:
      return 'zh-CN'
  }
}

function resolveNestedKey(obj: unknown, keyPath: string): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  let current: unknown = obj
  for (const part of keyPath.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return typeof current === 'string' ? current : undefined
}

function interpolate(text: string, params?: Record<string, string | number>): string {
  if (!params) return text
  return text.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
  )
}

export function translate(
  lang: AppLanguage,
  keyPath: string,
  params?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[lang] ?? zh
  let text = resolveNestedKey(dict, keyPath)
  if (text === undefined && lang !== 'zh') {
    text = resolveNestedKey(zh, keyPath)
  }
  if (text === undefined) {
    return keyPath
  }
  return interpolate(text, params)
}

const CACHE_DIR_VALIDATION_KEY_MAP: Record<string, string> = {
  ERR_DIRECTORY_NOT_WRITABLE: 'accelerator.cacheDirErrNotWritable',
  CACHE_DIR_NOT_WRITABLE: 'accelerator.cacheDirErrNotWritable',
  ERR_DIRECTORY_NOT_READABLE: 'accelerator.cacheDirErrNotReadable',
  ERR_NOT_A_DIRECTORY: 'accelerator.cacheDirErrNotADirectory',
  ERR_CACHE_DIR_IN_INSTALL_DIR: 'accelerator.cacheDirErrInInstallDir',
  ERR_CACHE_DIR_IN_PORTABLE_MANAGED_DIR: 'accelerator.cacheDirErrInPortableManagedDir',
  ERR_CACHE_DIR_IN_PORTABLE_ROOT: 'accelerator.cacheDirErrInPortableRoot',
  ERR_SYSTEM_DIRECTORY: 'accelerator.cacheDirErrSystemDir',
  ERR_ROOT_DIRECTORY: 'accelerator.cacheDirErrRootDir',
  ERR_DRIVE_ROOT: 'accelerator.cacheDirErrRootDir',
  ERR_UNC_ROOT: 'accelerator.cacheDirErrRootDir',
  ERR_USER_PROTECTED_DIRECTORY: 'accelerator.cacheDirErrUserProtected',
  ERR_ANCESTOR_PROTECTED_DIRECTORY: 'accelerator.cacheDirErrUserProtected',
  CACHE_DIR_OPEN_FAILED: 'accelerator.cacheDirErrOpenFailed',
}

export function resolveCacheDirErrorKey(
  payload?: {
    code?: string
    validation_code?: string
    error?: string
    message?: string
  } | null,
): string | null {
  if (!payload) return null
  for (const code of [payload.validation_code, payload.code]) {
    if (code && CACHE_DIR_VALIDATION_KEY_MAP[code]) {
      return CACHE_DIR_VALIDATION_KEY_MAP[code]
    }
  }
  const msg = `${payload.message ?? ''} ${payload.error ?? ''}`
  for (const [code, key] of Object.entries(CACHE_DIR_VALIDATION_KEY_MAP)) {
    if (msg.includes(`(${code})`) || msg.includes(code)) {
      return key
    }
  }
  return null
}

export { zh, ja, en }
