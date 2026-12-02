import {
  ALLOWED_USERSCRIPT_ORIGIN_PATTERNS,
  type UserscriptItem,
  type UserscriptMetadata,
  type UserscriptRunAt,
} from '@shared/userscripts'

const GBF_SAMPLE_TARGETS: ReadonlyArray<{ pattern: (typeof ALLOWED_USERSCRIPT_ORIGIN_PATTERNS)[number]; sampleUrl: string }> = [
  { pattern: 'https://game.granbluefantasy.jp/*', sampleUrl: 'https://game.granbluefantasy.jp/#mypage' },
  { pattern: 'https://gbf.game.mbga.jp/*', sampleUrl: 'https://gbf.game.mbga.jp/#mypage' },
  { pattern: 'https://steam.granbluefantasy.com/*', sampleUrl: 'https://steam.granbluefantasy.com/#mypage' },
]

function normalizeRunAt(raw: string | undefined): UserscriptRunAt {
  const val = (raw ?? '').trim().toLowerCase()
  if (val === 'document-start') return 'document-start'
  if (val === 'document-body') return 'document-body'
  if (val === 'document-idle') return 'document-idle'
  return 'document-end'
}

export function mapRunAtToMv3(runAt: UserscriptRunAt): 'document_start' | 'document_end' | 'document_idle' {
  if (runAt === 'document-start' || runAt === 'document-body') return 'document_start'
  if (runAt === 'document-idle') return 'document_idle'
  return 'document_end'
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function matchesUserscriptPattern(rawPattern: string, targetUrl: string): boolean {
  const pattern = rawPattern.trim()
  if (!pattern) return false
  if (pattern === '<all_urls>' || pattern === '*') return true

  // Regex @include / @exclude form: /pattern/flags
  if (pattern.length >= 2 && pattern.startsWith('/')) {
    const lastSlash = pattern.lastIndexOf('/')
    if (lastSlash > 0) {
      const body = pattern.slice(1, lastSlash)
      const flags = pattern.slice(lastSlash + 1)
      try {
        return new RegExp(body, flags).test(targetUrl)
      } catch {
        return false
      }
    }
  }

  // Standard Chrome match pattern: scheme://host/path
  const matchScheme = /^(https?|wss?|\*):\/\/([^/]+)(\/.*)$/i.exec(pattern)
  if (matchScheme) {
    try {
      const parsed = new URL(targetUrl)
      const scheme = matchScheme[1].toLowerCase()
      const hostPattern = matchScheme[2].toLowerCase()
      const pathPattern = matchScheme[3]

      const urlProtocol = parsed.protocol.replace(/:$/, '').toLowerCase()
      if (scheme === '*') {
        if (urlProtocol !== 'http' && urlProtocol !== 'https') return false
      } else if (scheme !== urlProtocol) {
        return false
      }

      const targetHost = parsed.hostname.toLowerCase()
      if (hostPattern !== '*') {
        if (hostPattern.startsWith('*.')) {
          const suffix = hostPattern.slice(2)
          if (targetHost !== suffix && !targetHost.endsWith(`.${suffix}`)) {
            return false
          }
        } else if (targetHost !== hostPattern) {
          return false
        }
      }

      const fullPath = `${parsed.pathname}${parsed.search}${parsed.hash}`
      const pathRegex = new RegExp(`^${pathPattern.split('*').map(escapeRegExp).join('.*')}$`)
      return pathRegex.test(fullPath) || pathRegex.test(`${parsed.pathname}${parsed.search}`)
    } catch {
      return false
    }
  }

  // Fallback glob matching for @include / @exclude
  const globRegex = new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`, 'i')
  return globRegex.test(targetUrl)
}

export function parseUserscriptMetadata(sourceText: string, fallbackName = 'Unnamed Script'): UserscriptMetadata {
  const blockMatch = /\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/m.exec(sourceText)
  const singles: Record<string, string> = {}
  const multis: Record<string, string[]> = {
    match: [],
    include: [],
    exclude: [],
    grant: [],
    connect: [],
    require: [],
  }

  if (blockMatch) {
    const lines = blockMatch[1].split(/\r?\n/)
    for (const line of lines) {
      const m = /^\s*\/\/\s*@([a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)?)\s+(.*)$/.exec(line)
      if (!m) continue
      const key = m[1].toLowerCase()
      const value = m[2].trim()
      if (!value) continue

      if (key in multis) {
        if (!multis[key].includes(value)) {
          multis[key].push(value)
        }
      } else if (!(key in singles)) {
        singles[key] = value
      }
    }
  }

  const name = singles['name:zh-cn'] || singles['name:zh'] || singles.name || fallbackName
  const version = singles.version || '0.0.0'
  const description = singles['description:zh-cn'] || singles['description:zh'] || singles.description || ''
  const author = singles.author || ''
  const namespace = singles.namespace || ''
  const grants = multis.grant.length > 0 ? multis.grant : ['none']

  return {
    name,
    version,
    description,
    author,
    namespace,
    matches: multis.match,
    includes: multis.include,
    excludes: multis.exclude,
    grants,
    connects: multis.connect,
    requires: multis.require,
    runAt: normalizeRunAt(singles['run-at']),
  }
}

export function resolveUserscriptGbfScope(meta: UserscriptMetadata): {
  effectiveMatches: string[]
  warnings: string[]
} {
  const positiveRules = [...meta.matches, ...meta.includes]
  const effectiveMatches: string[] = []

  for (const target of GBF_SAMPLE_TARGETS) {
    const excluded = meta.excludes.some((pat) => matchesUserscriptPattern(pat, target.sampleUrl))
    if (excluded) continue
    const included = positiveRules.some((pat) => matchesUserscriptPattern(pat, target.sampleUrl))
    if (included) {
      effectiveMatches.push(target.pattern)
    }
  }

  const warnings: string[] = []
  const hasNonGbfMatch = positiveRules.some((pat) => {
    const lower = pat.trim().toLowerCase()
    return (
      lower === '<all_urls>' ||
      lower === '*' ||
      (!lower.includes('granbluefantasy.jp') &&
        !lower.includes('gbf.game.mbga.jp') &&
        !lower.includes('steam.granbluefantasy.com'))
    )
  })
  if (hasNonGbfMatch && effectiveMatches.length > 0) {
    warnings.push('broadScopeRestricted')
  }
  if (meta.requires.length > 0) {
    warnings.push('remoteRequireIgnored')
  }
  if (meta.connects.some((c) => c.trim() === '*')) {
    warnings.push('broadConnect')
  }
  const usesXhr = meta.grants.some(
    (g) => g === 'GM_xmlhttpRequest' || g === 'GM.xmlHttpRequest',
  )
  if (usesXhr && meta.connects.length === 0) {
    warnings.push('noConnectWhitelist')
  }

  return { effectiveMatches, warnings }
}

export function buildConnectHostPermissions(scripts: UserscriptItem[]): string[] {
  const hosts = new Set<string>([...ALLOWED_USERSCRIPT_ORIGIN_PATTERNS, 'http://127.0.0.1/*'])
  let usesAnyXhr = false
  let allowAllHttp = false

  for (const item of scripts) {
    if (!item.enabled) continue
    const usesXhr = item.meta.grants.some(
      (g) => g === 'GM_xmlhttpRequest' || g === 'GM.xmlHttpRequest',
    )
    if (!usesXhr) continue
    usesAnyXhr = true

    for (const rawConnect of item.meta.connects) {
      const c = rawConnect.trim().toLowerCase()
      if (!c || c === 'localhost' || c === '127.0.0.1' || c === '::1') continue
      if (c === '*') {
        allowAllHttp = true
        continue
      }
      if (/^[a-z0-9.-]+$/i.test(c)) {
        hosts.add(`https://${c}/*`)
        hosts.add(`https://*.${c.replace(/^\*\./, '')}/*`)
      }
    }
  }

  if (usesAnyXhr) {
    hosts.add('https://*/*')
  }
  if (allowAllHttp) {
    hosts.add('http://*/*')
  }
  return Array.from(hosts)
}
