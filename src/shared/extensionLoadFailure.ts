/**
 * Generic (extension-agnostic) description of an MV3 load failure.
 *
 * Lives in `shared` on purpose: Tarou, custom unpacked extensions and any future
 * host share one vocabulary. Nothing in this module may reference a specific
 * extension — product-specific wording belongs to the host's own i18n section.
 */
export type ExtensionLoadFailureCode =
  | 'MISSING_ICON'
  | 'MISSING_CONTENT_SCRIPT'
  | 'MISSING_BACKGROUND_SCRIPT'
  | 'MISSING_MANIFEST'
  | 'UNKNOWN'

export interface ExtensionLoadFailure {
  code: ExtensionLoadFailureCode
  /** Extension-relative path Chromium complained about, normalized with `/`. */
  file: string | null
  /** Whether `file` exists on disk; `true` hints at a corrupt/unreadable asset. */
  fileExists: boolean
  /** Other manifest-declared literal resources that are also absent (capped). */
  missingResources: string[]
}

export interface ExtensionLoadFailureMessage {
  key: string
  params?: Record<string, string>
}

/**
 * Maps a failure to a generic `extensionHost.*` translation key so hosts do not
 * re-implement the code → wording switch.
 */
export function describeExtensionLoadFailure(
  failure: ExtensionLoadFailure,
): ExtensionLoadFailureMessage {
  const file = failure.file ?? ''
  switch (failure.code) {
    case 'MISSING_ICON':
      return failure.fileExists
        ? { key: 'extensionHost.errIconUnreadable', params: { file } }
        : { key: 'extensionHost.errMissingIcon', params: { file } }
    case 'MISSING_CONTENT_SCRIPT':
      return { key: 'extensionHost.errMissingContentScript', params: { file } }
    case 'MISSING_BACKGROUND_SCRIPT':
      return { key: 'extensionHost.errMissingBackgroundScript', params: { file } }
    case 'MISSING_MANIFEST':
      return { key: 'extensionHost.errMissingManifest' }
    default:
      return { key: 'extensionHost.errLoadUnknown' }
  }
}
