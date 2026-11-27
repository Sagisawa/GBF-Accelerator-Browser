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
    key in params ? String(params[key]) : match,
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

export { zh, ja, en }
