import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildFeedbackEnvironmentSummary,
  buildFeedbackMailtoUrl,
  buildFeedbackNgaThreadUrl,
  buildGitHubBugReportUrl,
  buildGitHubFeatureRequestUrl,
  formatFeedbackOsDescription,
  formatFeedbackVersionLine,
  getFeedbackContactValue,
  GITHUB_BUG_ENGINE_MODE_OPTIONS,
  GITHUB_BUG_GAME_ENTRY_OPTIONS,
  GITHUB_BUG_PLATFORM_OPTIONS,
  GITHUB_FEATURE_PLATFORM_OPTIONS,
  isAllowedFeedbackExternalUrl,
  isFeedbackContactKind,
  isFeedbackOpenTarget,
  resolveFeatureTargetPlatformOption,
  resolveFeedbackDistribution,
  resolveFeedbackEngineModeOption,
  resolveFeedbackGameEntryOption,
  resolveFeedbackPlatformOption,
  type FeedbackEnvironmentInput,
} from '@shared/feedback'
import {
  APP_FEEDBACK_EMAIL,
  APP_NGA_THREAD_URL,
  APP_QQ_GROUP_NUMBER,
  APP_REPO_URL,
} from '@shared/types'

const SAMPLE_ENV: FeedbackEnvironmentInput = {
  appVersion: '1.10.0',
  distribution: 'win-portable',
  platform: 'win32',
  arch: 'x64',
  osRelease: '10.0.26100',
  osVersion: '10.0.26100',
  displayScaleFactor: 1.5,
  electronVersion: '45.8.3',
  chromiumVersion: '156.0.0.0',
  gameEntry: 'web',
  engineMode: 'spawned',
  managedProxyMode: 'system',
  tarouLoaded: true,
  customExtensionsLoadedCount: 1,
  userscriptsEnabledCount: 2,
  recentCrashCount: 1,
  debugModeEnabled: false,
}

describe('shared/feedback builders and GitHub template alignment', () => {
  it('aligns with .github/ISSUE_TEMPLATE/bug_report.yml and feature_request.yml prefillable input fields', () => {
    const repoRoot = process.cwd()
    const bugYaml = fs.readFileSync(
      path.join(repoRoot, '.github', 'ISSUE_TEMPLATE', 'bug_report.yml'),
      'utf8',
    )
    const featureYaml = fs.readFileSync(
      path.join(repoRoot, '.github', 'ISSUE_TEMPLATE', 'feature_request.yml'),
      'utf8',
    )

    // Avoid default title prefixes that cause GitHub's React form autofocus caret to land before the prefix
    expect(bugYaml).not.toMatch(/^title:/m)
    expect(featureYaml).not.toMatch(/^title:/m)

    // GitHub Issue Forms only support URL query prefilling for `input` / `textarea`, not `dropdown`
    for (const id of ['platform', 'version', 'game_entry', 'engine_mode']) {
      expect(bugYaml).toMatch(new RegExp(`- type: input\\r?\\n\\s+id: ${id}\\b`))
    }
    expect(featureYaml).toMatch(/- type: input\r?\n\s+id: target_platform\b/)
  })

  it('resolves distribution, platform, game entry, engine mode, and feature target platform', () => {
    expect(
      resolveFeedbackDistribution({
        isPackaged: false,
        platform: 'win32',
        arch: 'x64',
        isWindowsPortable: true,
      }),
    ).toBe('dev')
    expect(
      resolveFeedbackDistribution({
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
        isWindowsPortable: false,
      }),
    ).toBe('win-installer')
    expect(
      resolveFeedbackDistribution({
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
        isWindowsPortable: true,
      }),
    ).toBe('win-portable')
    expect(
      resolveFeedbackDistribution({
        isPackaged: true,
        platform: 'darwin',
        arch: 'arm64',
      }),
    ).toBe('mac-arm64')
    expect(
      resolveFeedbackDistribution({
        isPackaged: true,
        platform: 'darwin',
        arch: 'x64',
      }),
    ).toBe('mac-x64')
    expect(
      resolveFeedbackDistribution({
        isPackaged: true,
        platform: 'linux',
        arch: 'x64',
      }),
    ).toBe('dev')

    expect(resolveFeedbackPlatformOption('win-installer')).toBe(
      GITHUB_BUG_PLATFORM_OPTIONS['win-installer'],
    )
    expect(resolveFeedbackGameEntryOption('web')).toBe(GITHUB_BUG_GAME_ENTRY_OPTIONS.web)
    expect(resolveFeedbackGameEntryOption('steam')).toBe(GITHUB_BUG_GAME_ENTRY_OPTIONS.steam)
    expect(resolveFeedbackGameEntryOption('gree')).toBe(GITHUB_BUG_GAME_ENTRY_OPTIONS.gree)
    expect(resolveFeedbackGameEntryOption(null)).toBe(GITHUB_BUG_GAME_ENTRY_OPTIONS.na)

    expect(resolveFeedbackEngineModeOption('spawned')).toBe(GITHUB_BUG_ENGINE_MODE_OPTIONS.spawned)
    expect(resolveFeedbackEngineModeOption('attached')).toBe(
      GITHUB_BUG_ENGINE_MODE_OPTIONS.attached,
    )
    expect(resolveFeedbackEngineModeOption('unavailable')).toBe(
      GITHUB_BUG_ENGINE_MODE_OPTIONS.unavailable,
    )
    expect(resolveFeedbackEngineModeOption(undefined)).toBe(GITHUB_BUG_ENGINE_MODE_OPTIONS.unknown)

    expect(resolveFeatureTargetPlatformOption('win32')).toBe(GITHUB_FEATURE_PLATFORM_OPTIONS.win32)
    expect(resolveFeatureTargetPlatformOption('darwin')).toBe(
      GITHUB_FEATURE_PLATFORM_OPTIONS.darwin,
    )
    expect(resolveFeatureTargetPlatformOption('linux')).toBe(GITHUB_FEATURE_PLATFORM_OPTIONS.both)
  })

  it('formats Windows 10/11 and macOS version lines with single-parenthesis DPI details', () => {
    expect(formatFeedbackVersionLine(SAMPLE_ENV)).toBe(
      'v1.10.0 / Windows 11 (10.0.26100, 150% DPI)',
    )
    expect(
      formatFeedbackOsDescription({
        platform: 'win32',
        arch: 'x64',
        osRelease: '10.0.19045',
        osVersion: '10.0.19045',
        displayScaleFactor: 1.25,
      }),
    ).toBe('Windows 10 (10.0.19045, 125% DPI)')
    expect(
      formatFeedbackOsDescription({
        platform: 'darwin',
        arch: 'arm64',
        osRelease: '24.3.0',
        osVersion: '15.3.1',
        displayScaleFactor: 2,
      }),
    ).toBe('macOS 15.3.1 (arm64, 200% DPI)')
    expect(
      formatFeedbackOsDescription({
        platform: 'darwin',
        arch: 'x64',
        osRelease: '23.6.0',
        osVersion: null,
        displayScaleFactor: null,
      }),
    ).toBe('macOS (Darwin 23.6.0, x64)')
  })

  it('builds prefilled GitHub bug & feature URLs and concise environment summary', () => {
    const bugUrl = buildGitHubBugReportUrl(SAMPLE_ENV)
    expect(isAllowedFeedbackExternalUrl(bugUrl)).toBe(true)
    const parsedBug = new URL(bugUrl)
    expect(`${parsedBug.origin}${parsedBug.pathname}`).toBe(`${APP_REPO_URL}/issues/new`)
    expect(parsedBug.searchParams.get('template')).toBe('bug_report.yml')
    expect(parsedBug.searchParams.get('platform')).toBe(
      GITHUB_BUG_PLATFORM_OPTIONS['win-portable'],
    )
    expect(parsedBug.searchParams.get('version')).toBe(
      'v1.10.0 / Windows 11 (10.0.26100, 150% DPI)',
    )
    expect(parsedBug.searchParams.get('game_entry')).toBe(GITHUB_BUG_GAME_ENTRY_OPTIONS.web)
    expect(parsedBug.searchParams.get('engine_mode')).toBe(GITHUB_BUG_ENGINE_MODE_OPTIONS.spawned)

    const featureUrl = buildGitHubFeatureRequestUrl({ platform: 'darwin' })
    expect(isAllowedFeedbackExternalUrl(featureUrl)).toBe(true)
    const parsedFeature = new URL(featureUrl)
    expect(parsedFeature.searchParams.get('template')).toBe('feature_request.yml')
    expect(parsedFeature.searchParams.get('target_platform')).toBe(
      GITHUB_FEATURE_PLATFORM_OPTIONS.darwin,
    )

    const summary = buildFeedbackEnvironmentSummary(SAMPLE_ENV)
    expect(summary).toContain('GBF Accelerator Browser v1.10.0 (Windows Portable)')
    expect(summary).toContain('Electron 45.8.3 / Chromium 156.0.0.0')
    expect(summary).toContain('entry=web | engine=spawned | proxy=system')
    expect(summary).toContain('Tarou=on, CustomExt=1, Userscripts=2')
    expect(summary).toContain('recentCrashes=1')
  })

  it('builds bounded mailto URL and enforces strict external URL whitelist', () => {
    const mailto = buildFeedbackMailtoUrl(SAMPLE_ENV)
    expect(mailto.startsWith(`mailto:${APP_FEEDBACK_EMAIL}?subject=`)).toBe(true)
    expect(mailto.length).toBeLessThanOrEqual(1800)
    expect(isAllowedFeedbackExternalUrl(mailto)).toBe(true)

    // Multi-byte CJK and emoji surrogate pairs are safely clamped within MAX_MAILTO_URL_LENGTH
    const longCjkMailto = buildFeedbackMailtoUrl({
      ...SAMPLE_ENV,
      osVersion: '中文系统描述'.repeat(120),
    })
    expect(longCjkMailto.length).toBeLessThanOrEqual(1800)
    expect(isAllowedFeedbackExternalUrl(longCjkMailto)).toBe(true)

    const longEmojiMailto = buildFeedbackMailtoUrl({
      ...SAMPLE_ENV,
      osVersion: '🎉'.repeat(200),
    })
    expect(longEmojiMailto.length).toBeLessThanOrEqual(1800)
    expect(isAllowedFeedbackExternalUrl(longEmojiMailto)).toBe(true)

    expect(getFeedbackContactValue('email')).toBe(APP_FEEDBACK_EMAIL)
    expect(getFeedbackContactValue('qq-group')).toBe(APP_QQ_GROUP_NUMBER)
    expect(getFeedbackContactValue('nga-thread')).toBe(APP_NGA_THREAD_URL)
    expect(buildFeedbackNgaThreadUrl()).toBe(APP_NGA_THREAD_URL)
    expect(isAllowedFeedbackExternalUrl(APP_NGA_THREAD_URL)).toBe(true)
    expect(isFeedbackContactKind('email')).toBe(true)
    expect(isFeedbackContactKind('qq-group')).toBe(true)
    expect(isFeedbackContactKind('nga-thread')).toBe(true)
    expect(isFeedbackContactKind('other')).toBe(false)

    expect(isFeedbackOpenTarget('github-bug')).toBe(true)
    expect(isFeedbackOpenTarget('github-feature')).toBe(true)
    expect(isFeedbackOpenTarget('email')).toBe(true)
    expect(isFeedbackOpenTarget('nga-thread')).toBe(true)
    expect(isFeedbackOpenTarget('other')).toBe(false)

    // Strict whitelist rejects arbitrary URLs, hash fragments, other repos, other NGA threads, other email recipients, or non-https schemes
    expect(isAllowedFeedbackExternalUrl('https://evil.example/issues/new')).toBe(false)
    expect(isAllowedFeedbackExternalUrl('https://github.com/other/repo/issues/new')).toBe(false)
    expect(isAllowedFeedbackExternalUrl(`${APP_REPO_URL}/pulls`)).toBe(false)
    expect(isAllowedFeedbackExternalUrl('https://ngabbs.com/read.php?tid=99999999')).toBe(false)
    expect(isAllowedFeedbackExternalUrl(`${APP_NGA_THREAD_URL}&extra=1`)).toBe(false)
    expect(isAllowedFeedbackExternalUrl(`${APP_NGA_THREAD_URL}#frag`)).toBe(false)
    expect(isAllowedFeedbackExternalUrl(`${mailto}#frag`)).toBe(false)
    expect(isAllowedFeedbackExternalUrl('mailto:other@example.com?subject=hi')).toBe(false)
    expect(isAllowedFeedbackExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedFeedbackExternalUrl('file:///C:/Windows/System32/calc.exe')).toBe(false)
    expect(isAllowedFeedbackExternalUrl('')).toBe(false)
  })
})
