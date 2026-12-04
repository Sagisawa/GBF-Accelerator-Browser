export const ALLOWED_USERSCRIPT_ORIGIN_PATTERNS = [
  'https://game.granbluefantasy.jp/*',
  'https://gbf.game.mbga.jp/*',
  'https://steam.granbluefantasy.com/*',
] as const

export const EXCLUDED_USERSCRIPT_AUTH_PATTERNS = [
  'https://*.mobage.jp/*',
  'https://mobage.jp/*',
  'https://connect.mobage.jp/*',
  'https://*.gree.net/*',
  'https://gree.net/*',
  'https://*.gree.jp/*',
  'https://gree.jp/*',
] as const

export type UserscriptRunAt =
  | 'document-start'
  | 'document-body'
  | 'document-end'
  | 'document-idle'

export interface UserscriptMetadata {
  name: string
  version: string
  description: string
  author: string
  namespace: string
  matches: string[]
  includes: string[]
  excludes: string[]
  grants: string[]
  connects: string[]
  requires: string[]
  runAt: UserscriptRunAt
}

export interface CachedUserscriptRequire {
  url: string
  fileName: string
  sizeBytes: number
}

export interface UserscriptItem {
  id: string
  fileName: string
  sourcePath: string | null
  sourceUrl?: string | null
  enabled: boolean
  meta: UserscriptMetadata
  effectiveMatches: string[]
  warnings: string[]
  cachedRequires?: CachedUserscriptRequire[]
  storageGeneration?: number
  sizeBytes: number
  updatedAt: number
}

export interface UserscriptHostStatus {
  masterEnabled: boolean
  clipboardReadEnabled: boolean
  loaded: boolean
  extensionId: string | null
  scripts: UserscriptItem[]
  error: string | null
}

export interface ImportUserscriptResult {
  ok: boolean
  canceled?: boolean
  item?: UserscriptItem
  status: UserscriptHostStatus
  error?: string
}

export interface UserscriptActionResult {
  ok: boolean
  status: UserscriptHostStatus
  error?: string
}

export interface UserscriptMenuCommand {
  scriptId: string
  scriptName: string
  pageId: string
  menuId: string
  caption: string
  title: string
  accessKey: string
  updatedAt: number
}
