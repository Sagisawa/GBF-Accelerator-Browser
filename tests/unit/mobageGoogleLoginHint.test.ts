import { EventEmitter } from 'node:events'
import type { BaseWindow, MessageBoxOptions, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import {
  attachMobageGoogleLoginObserver,
  inspectGoogleAuthUrlTarget,
  isGoogleSignInUrl,
  isMobageAuthHost,
  isMobageAuthUrl,
  isMobageGoogleFederateEntryUrl,
  MOBAGE_ACCOUNT_SETTING_URL,
  MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID,
  MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS,
  MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS,
  MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID,
  MobageGoogleLoginHintCoordinator,
  safeGetWebContentsUrl,
  shouldTriggerMobageGoogleLoginHint,
  type ShowMobageHelpDialogFn,
} from '../../src/main/mobageGoogleLoginHint'
import { translate } from '../../src/shared/i18n'

const FEDERATE_ENTRY_URL = 'https://connect.mobage.jp/federate/google?client_id=gbf_client_123'
const OAUTH_REDIRECT_URL =
  'https://accounts.google.com/o/oauth2/auth?client_id=gbf_client_123&redirect_uri=https%3A%2F%2Fconnect.mobage.jp%2Ffederate%2Fgoogle%2Fcallback&response_type=code'
const ACCOUNT_CHOOSER_URL =
  'https://accounts.google.com/v3/signin/accountchooser?redirect_uri=https%3A%2F%2Fconnect.mobage.jp%2Ffederate%2Fgoogle%2Fcallback&continue=https%3A%2F%2Faccounts.google.com%2Fsignin%2Foauth%2Fv3%2Fconsent&service=lso&flowName=GeneralOAuthFlow'
const IDENTIFIER_NO_REDIRECT_URL =
  'https://accounts.google.com/v3/signin/identifier?service=lso&flowName=GeneralOAuthFlow'
const CALLBACK_URL = 'https://connect.mobage.jp/federate/google/callback?code=secret-code&state=xyz'

class MockWebContents extends EventEmitter {
  currentUrl: string
  destroyed = false

  constructor(initialUrl = '') {
    super()
    this.currentUrl = initialUrl
  }

  getURL(): string {
    return this.currentUrl
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  asWebContents(): WebContents {
    return this as unknown as WebContents
  }

  emitDetails(
    event: 'did-start-navigation' | 'did-redirect-navigation',
    url: string,
    isMainFrame = true,
  ): void {
    this.currentUrl = url
    this.emit(event, {
      url,
      isMainFrame,
      isSameDocument: false,
    })
  }

  emitLegacyStart(event: 'did-start-navigation' | 'did-redirect-navigation', url: string, isMainFrame = true): void {
    this.currentUrl = url
    this.emit(event, {}, url, false, isMainFrame)
  }

  emitDidNavigate(url: string): void {
    this.currentUrl = url
    this.emit('did-navigate', {}, url, 200, 'OK')
  }
}

const DIALOG_TEXT = {
  title: translate('zh', 'mobageGoogleLoginHint.dialogTitle'),
  message: translate('zh', 'mobageGoogleLoginHint.dialogMessage'),
  detail: translate('zh', 'mobageGoogleLoginHint.dialogDetail'),
  openSettingsBtn: translate('zh', 'mobageGoogleLoginHint.openSettingsBtn'),
  closeBtn: translate('zh', 'mobageGoogleLoginHint.closeBtn'),
}

function makeAliveWindow(): BaseWindow {
  return { isDestroyed: () => false } as unknown as BaseWindow
}

function makeDestroyedWindow(): BaseWindow {
  return { isDestroyed: () => true } as unknown as BaseWindow
}

describe('mobageGoogleLoginHint URL classification', () => {
  it('exposes the exact constants defined by the spec', () => {
    expect(MOBAGE_ACCOUNT_SETTING_URL).toBe('https://connect.mobage.jp/account_setting')
    expect(MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID).toBe('mobage-google-login-hint')
    expect(MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID).toBe('mobage-google-login-hint-help')
    expect(MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS).toBe(12_000)
    expect(MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS).toBe(30_000)
  })

  it('classifies Mobage auth hosts strictly on domain boundaries', () => {
    expect(isMobageAuthHost('mobage.jp')).toBe(true)
    expect(isMobageAuthHost('connect.mobage.jp')).toBe(true)
    expect(isMobageAuthHost('sp.mbga.jp')).toBe(true)
    expect(isMobageAuthHost('CONNECT.MOBAGE.JP.:443')).toBe(true)
    expect(isMobageAuthHost('evil-mobage.jp')).toBe(false)
    expect(isMobageAuthHost('mobage.jp.evil.com')).toBe(false)
    expect(isMobageAuthHost('mbga.jp.evil.com')).toBe(false)
    expect(isMobageAuthHost('')).toBe(false)

    expect(isMobageAuthUrl('https://connect.mobage.jp/login')).toBe(true)
    expect(isMobageAuthUrl('http://sp.mbga.jp/login')).toBe(true)
    expect(isMobageAuthUrl('ftp://connect.mobage.jp/login')).toBe(false)
    expect(isMobageAuthUrl('about:blank')).toBe(false)
    expect(isMobageAuthUrl('not a url')).toBe(false)
  })

  it('matches only the federate entry and never the callback', () => {
    expect(isMobageGoogleFederateEntryUrl(FEDERATE_ENTRY_URL)).toBe(true)
    expect(isMobageGoogleFederateEntryUrl('https://connect.mobage.jp/federate/google')).toBe(true)
    expect(isMobageGoogleFederateEntryUrl('https://connect.mobage.jp/FEDERATE/Google/')).toBe(true)
    expect(isMobageGoogleFederateEntryUrl('https://connect.mobage.jp/federate/google/callback?code=abc')).toBe(false)
    expect(isMobageGoogleFederateEntryUrl(CALLBACK_URL)).toBe(false)
    expect(isMobageGoogleFederateEntryUrl('http://connect.mobage.jp/federate/google')).toBe(false)
    expect(isMobageGoogleFederateEntryUrl('https://evil.example.com/federate/google')).toBe(false)

    expect(shouldTriggerMobageGoogleLoginHint(FEDERATE_ENTRY_URL, { inMobageAuthFlow: false })).toBe(true)
    expect(shouldTriggerMobageGoogleLoginHint(CALLBACK_URL, { inMobageAuthFlow: true })).toBe(false)
  })

  it('matches Google sign-in paths and excludes non-login resources', () => {
    expect(isGoogleSignInUrl('https://accounts.google.com/o/oauth2/auth?client_id=x')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=x')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/v3/signin/identifier')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/v3/signin/accountchooser')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/signin/oauth/v3/consent')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/servicelogin')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/ServiceLogin?continue=x')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/accountchooser')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/interactive/login')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/login')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/?continue=https://example.com')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/?redirect_uri=https://example.com')).toBe(true)
    expect(isGoogleSignInUrl('https://accounts.google.com/?client_id=abc')).toBe(true)

    expect(isGoogleSignInUrl('https://accounts.google.com/')).toBe(false)
    expect(isGoogleSignInUrl('https://accounts.google.com/_/bscframe')).toBe(false)
    expect(isGoogleSignInUrl('https://accounts.google.com/favicon.ico')).toBe(false)
    expect(isGoogleSignInUrl('https://accounts.google.com/o/oauth2evil')).toBe(false)
    expect(isGoogleSignInUrl('https://mail.google.com/mail/')).toBe(false)
    expect(isGoogleSignInUrl('http://accounts.google.com/v3/signin/identifier')).toBe(false)
    expect(isGoogleSignInUrl('https://evil-accounts.google.com.phishing.example/v3/signin')).toBe(false)

    expect(shouldTriggerMobageGoogleLoginHint('https://accounts.google.com/_/bscframe', { inMobageAuthFlow: true })).toBe(false)
  })

  it('inspects Google auth redirect targets and never misclassifies service=lso', () => {
    expect(inspectGoogleAuthUrlTarget(OAUTH_REDIRECT_URL)).toBe('mobage')
    expect(inspectGoogleAuthUrlTarget(ACCOUNT_CHOOSER_URL)).toBe('mobage')
    expect(
      inspectGoogleAuthUrlTarget(
        `https://accounts.google.com/v3/signin/accountchooser?continue=${encodeURIComponent(
          `https://accounts.google.com/signin/oauth/v3/consent?redirect_uri=${encodeURIComponent('https://connect.mobage.jp/federate/google/callback')}`,
        )}&service=lso`,
      ),
    ).toBe('mobage')

    // Explicit consumer services (mail / youtube / drive / mail.google.com)
    expect(
      inspectGoogleAuthUrlTarget('https://accounts.google.com/v3/signin/identifier?service=mail'),
    ).toBe('other-explicit')
    expect(
      inspectGoogleAuthUrlTarget('https://accounts.google.com/servicelogin?service=youtube'),
    ).toBe('other-explicit')
    expect(
      inspectGoogleAuthUrlTarget(
        `https://accounts.google.com/v3/signin/accountchooser?continue=${encodeURIComponent('https://mail.google.com/mail/')}`,
      ),
    ).toBe('other-explicit')

    // `lso` alone is unknown (resolved by context), never other-explicit
    expect(inspectGoogleAuthUrlTarget(IDENTIFIER_NO_REDIRECT_URL)).toBe('unknown')
    expect(
      inspectGoogleAuthUrlTarget(
        `https://accounts.google.com/v3/signin/accountchooser?continue=${encodeURIComponent('https://accounts.google.com/signin/oauth/v3/consent')}&service=lso`,
      ),
    ).toBe('unknown')
    expect(
      shouldTriggerMobageGoogleLoginHint(
        'https://accounts.google.com/v3/signin/identifier?service=mail',
        { inMobageAuthFlow: true },
      ),
    ).toBe(false)
    expect(
      shouldTriggerMobageGoogleLoginHint(
        `https://accounts.google.com/v3/signin/accountchooser?continue=${encodeURIComponent('https://mail.google.com/mail/')}`,
        { inMobageAuthFlow: true },
      ),
    ).toBe(false)

    expect(shouldTriggerMobageGoogleLoginHint(OAUTH_REDIRECT_URL, { inMobageAuthFlow: false })).toBe(true)
    expect(shouldTriggerMobageGoogleLoginHint(ACCOUNT_CHOOSER_URL, { inMobageAuthFlow: false })).toBe(true)
    expect(shouldTriggerMobageGoogleLoginHint(IDENTIFIER_NO_REDIRECT_URL, { inMobageAuthFlow: true })).toBe(true)
    expect(shouldTriggerMobageGoogleLoginHint(IDENTIFIER_NO_REDIRECT_URL, { inMobageAuthFlow: false })).toBe(false)
  })

  it('limits service-based rejection to known consumer services and allows oauth/lso/unknown values', () => {
    for (const service of ['wise', 'writely', 'blogger', 'oz']) {
      const url = `https://accounts.google.com/v3/signin/identifier?service=${service}`
      expect(inspectGoogleAuthUrlTarget(url), service).toBe('other-explicit')
      expect(
        shouldTriggerMobageGoogleLoginHint(url, { inMobageAuthFlow: true }),
        service,
      ).toBe(false)
    }

    for (const service of ['lso', 'oauth', 'oauth2', 'future-oauth-flow']) {
      const url = `https://accounts.google.com/v3/signin/identifier?service=${service}`
      expect(inspectGoogleAuthUrlTarget(url), service).toBe('unknown')
      expect(
        shouldTriggerMobageGoogleLoginHint(url, { inMobageAuthFlow: true }),
        service,
      ).toBe(true)
      expect(
        shouldTriggerMobageGoogleLoginHint(url, { inMobageAuthFlow: false }),
        service,
      ).toBe(false)
    }
  })

  it('handles invalid URLs and i18n dictionaries cleanly', () => {
    expect(inspectGoogleAuthUrlTarget('')).toBe('unknown')
    expect(inspectGoogleAuthUrlTarget(':::bad-url')).toBe('unknown')
    expect(shouldTriggerMobageGoogleLoginHint('', { inMobageAuthFlow: true })).toBe(false)

    for (const lang of ['zh', 'en', 'ja'] as const) {
      expect(translate(lang, 'mobageGoogleLoginHint.toastTitle').length).toBeGreaterThan(0)
      expect(translate(lang, 'mobageGoogleLoginHint.dialogDetail')).toContain('1.')
      expect(translate(lang, 'mobageGoogleLoginHint.dialogDetail')).toContain('2.')
      expect(translate(lang, 'mobageGoogleLoginHint.dialogDetail')).toContain('3.')
      expect(translate(lang, 'mobageGoogleLoginHint.dialogDetail')).not.toContain('{')
    }
  })
})

describe('attachMobageGoogleLoginObserver', () => {
  it('inherits openerUrl across about:blank in auth popups and detects identifier without redirect_uri', () => {
    const wc = new MockWebContents('about:blank')
    const onDetected = vi.fn()
    attachMobageGoogleLoginObserver(wc.asWebContents(), {
      openerUrl: 'https://connect.mobage.jp/login',
      onDetected,
    })

    // Blank transition must preserve Mobage context without triggering.
    wc.emit('did-start-navigation', { url: 'about:blank', isMainFrame: true })
    wc.emitDetails('did-start-navigation', 'about:blank')
    wc.emitDidNavigate('about:blank')
    expect(onDetected).not.toHaveBeenCalled()

    wc.emitLegacyStart('did-start-navigation', IDENTIFIER_NO_REDIRECT_URL)
    expect(onDetected).toHaveBeenCalledTimes(1)
  })

  it('detects the real Mobage -> Google redirect chain on both details and positional event signatures', () => {
    const wc = new MockWebContents('https://connect.mobage.jp/login')
    const onDetected = vi.fn()
    attachMobageGoogleLoginObserver(wc.asWebContents(), { onDetected })

    wc.emitDetails('did-start-navigation', FEDERATE_ENTRY_URL)
    wc.emitDetails('did-redirect-navigation', OAUTH_REDIRECT_URL)
    wc.emitDetails('did-redirect-navigation', ACCOUNT_CHOOSER_URL)
    expect(onDetected).toHaveBeenCalledTimes(3) // Dedup/throttling belongs to the coordinator.

    // Pure-positional without details wrapper is also supported.
    wc.emit('did-start-navigation', IDENTIFIER_NO_REDIRECT_URL, false, true)
    expect(onDetected).toHaveBeenCalledTimes(4)
  })

  it('observes an already-matching URL at attach time and resets context on non-Mobage/non-Google hosts', () => {
    const initialWc = new MockWebContents(OAUTH_REDIRECT_URL)
    const onInitialDetected = vi.fn()
    attachMobageGoogleLoginObserver(initialWc.asWebContents(), { onDetected: onInitialDetected })
    expect(onInitialDetected).toHaveBeenCalledTimes(1)

    // Leaving Mobage for gbf.wiki / game.granbluefantasy.jp clears context.
    initialWc.emitDetails('did-start-navigation', 'https://gbf.wiki/Main_Page')
    onInitialDetected.mockClear()
    initialWc.emitDetails('did-start-navigation', IDENTIFIER_NO_REDIRECT_URL)
    expect(onInitialDetected).not.toHaveBeenCalled()

    // game.granbluefantasy.jp -> accounts.google.com is never Mobage context.
    const gbfWc = new MockWebContents('https://game.granbluefantasy.jp/#mypage')
    const onGbfDetected = vi.fn()
    attachMobageGoogleLoginObserver(gbfWc.asWebContents(), { onDetected: onGbfDetected })
    gbfWc.emitDetails('did-start-navigation', IDENTIFIER_NO_REDIRECT_URL)
    expect(onGbfDetected).not.toHaveBeenCalled()
  })

  it('drops same-document (SPA hash) navigations before URL parsing and without altering Mobage flow state', () => {
    const wc = new MockWebContents('https://connect.mobage.jp/login')
    const onDetected = vi.fn()
    attachMobageGoogleLoginObserver(wc.asWebContents(), { onDetected })

    // Electron 45 details.isSameDocument = true (e.g. GBF #hash changes) must be ignored.
    wc.emit('did-start-navigation', {
      url: FEDERATE_ENTRY_URL,
      isMainFrame: true,
      isSameDocument: true,
    })
    wc.emit('did-redirect-navigation', {
      url: OAUTH_REDIRECT_URL,
      isMainFrame: true,
      isSameDocument: true,
    })
    // Legacy positional isInPlace = true signatures must also be ignored.
    wc.emit('did-start-navigation', {}, FEDERATE_ENTRY_URL, true, true)
    wc.emit('did-start-navigation', FEDERATE_ENTRY_URL, true, true)
    // A same-document hash hop to a non-Mobage URL must not clear existing Mobage context.
    wc.emit('did-start-navigation', {
      url: 'https://game.granbluefantasy.jp/#raid_multi/12345',
      isMainFrame: true,
      isSameDocument: true,
    })
    expect(onDetected).not.toHaveBeenCalled()

    // Real cross-document navigation still triggers with the preserved context.
    wc.emitDetails('did-start-navigation', IDENTIFIER_NO_REDIRECT_URL)
    expect(onDetected).toHaveBeenCalledTimes(1)
  })

  it('ignores subframe navigations and honors shouldObserve / destroyed WebContents', () => {
    const wc = new MockWebContents('https://connect.mobage.jp/login')
    const onDetected = vi.fn()
    let allowObserve = false
    attachMobageGoogleLoginObserver(wc.asWebContents(), {
      onDetected,
      shouldObserve: () => allowObserve,
    })

    // Subframe to federate entry is ignored.
    wc.emitDetails('did-start-navigation', FEDERATE_ENTRY_URL, false)
    wc.emitLegacyStart('did-start-navigation', FEDERATE_ENTRY_URL, false)
    expect(onDetected).not.toHaveBeenCalled()

    // shouldObserve false short-circuits even main-frame federate entry.
    allowObserve = false
    wc.emitDetails('did-start-navigation', FEDERATE_ENTRY_URL)
    expect(onDetected).not.toHaveBeenCalled()

    allowObserve = true
    wc.emitDetails('did-start-navigation', FEDERATE_ENTRY_URL)
    expect(onDetected).toHaveBeenCalledTimes(1)

    // Leaving to non-Mobage while shouldObserve is false must NOT clear context: observer skips it.
    allowObserve = false
    wc.emitDetails('did-start-navigation', 'https://gbf.wiki/Main_Page')
    allowObserve = true
    // Google identifier relies on preserved Mobage context (gbf.wiki navigation was skipped).
    wc.emitDetails('did-start-navigation', IDENTIFIER_NO_REDIRECT_URL)
    expect(onDetected).toHaveBeenCalledTimes(2)

    wc.destroyed = true
    wc.emitDetails('did-start-navigation', FEDERATE_ENTRY_URL)
    expect(onDetected).toHaveBeenCalledTimes(2)
  })

  it('safeGetWebContentsUrl tolerates missing methods, throws, and destroyed state', () => {
    expect(safeGetWebContentsUrl(null)).toBe('')
    expect(safeGetWebContentsUrl(undefined)).toBe('')
    expect(safeGetWebContentsUrl({})).toBe('')
    expect(safeGetWebContentsUrl({ isDestroyed: () => true, getURL: () => 'https://x' })).toBe('')
    expect(
      safeGetWebContentsUrl({
        getURL: () => {
          throw new Error('crashed')
        },
      }),
    ).toBe('')
    expect(safeGetWebContentsUrl({ getURL: () => 'https://connect.mobage.jp/login' })).toBe(
      'https://connect.mobage.jp/login',
    )
  })
})

describe('MobageGoogleLoginHintCoordinator', () => {
  it('delivers only one toast across a full OAuth redirect chain via 30s cooldown', () => {
    let nowMs = 100_000
    const coordinator = new MobageGoogleLoginHintCoordinator({
      now: () => nowMs,
      cooldownMs: MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS,
    })
    const wc = new MockWebContents('https://connect.mobage.jp/login')
    const deliverToast = vi.fn(() => true)
    attachMobageGoogleLoginObserver(wc.asWebContents(), {
      onDetected: () => {
        coordinator.notifyDetected(deliverToast)
      },
    })

    wc.emitDetails('did-start-navigation', FEDERATE_ENTRY_URL)
    wc.emitDetails('did-redirect-navigation', OAUTH_REDIRECT_URL)
    wc.emitDetails('did-redirect-navigation', ACCOUNT_CHOOSER_URL)
    wc.emitDidNavigate(ACCOUNT_CHOOSER_URL)
    expect(deliverToast).toHaveBeenCalledTimes(1)
    expect(coordinator.canNotify()).toBe(false)

    // Inside cooldown: ignored.
    nowMs += MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS - 1
    expect(coordinator.canNotify()).toBe(false)
    expect(coordinator.notifyDetected(deliverToast)).toBe(false)
    expect(deliverToast).toHaveBeenCalledTimes(1)

    // Past cooldown: allowed again (e.g. first toast hidden behind a small popup and missed).
    nowMs += 1
    expect(coordinator.canNotify()).toBe(true)
    expect(coordinator.notifyDetected(deliverToast)).toBe(true)
    expect(deliverToast).toHaveBeenCalledTimes(2)
  })

  it('does not consume cooldown when deliverToast fails to render', () => {
    const coordinator = new MobageGoogleLoginHintCoordinator({ now: () => 1_000 })
    const deliverToast = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)

    expect(coordinator.notifyDetected(deliverToast)).toBe(false)
    expect(coordinator.notifyDetected(deliverToast)).toBe(true)
    expect(deliverToast).toHaveBeenCalledTimes(2)
  })

  it('opens native dialog on action, launches account settings on button 0, and stops session toasts', async () => {
    let nowMs = 10_000
    const coordinator = new MobageGoogleLoginHintCoordinator({ now: () => nowMs })
    const deliverToast = vi.fn(() => true)
    expect(coordinator.notifyDetected(deliverToast)).toBe(true)

    const parent = makeAliveWindow()
    const showDialogFn = vi.fn<ShowMobageHelpDialogFn>(async () => ({ response: 0 }))
    const openExternalFn = vi.fn(async (_url: string) => {})

    const opened = await coordinator.openHelpDialog({
      parentWindow: parent,
      text: DIALOG_TEXT,
      showDialogFn,
      openExternalFn,
    })
    expect(opened).toBe(true)
    expect(showDialogFn).toHaveBeenCalledTimes(1)
    expect(showDialogFn.mock.calls[0]).toEqual([
      parent,
      {
        type: 'info',
        noLink: true,
        title: DIALOG_TEXT.title,
        message: DIALOG_TEXT.message,
        detail: DIALOG_TEXT.detail,
        buttons: [DIALOG_TEXT.openSettingsBtn, DIALOG_TEXT.closeBtn],
        defaultId: 0,
        cancelId: 1,
      },
    ])
    expect(openExternalFn).toHaveBeenCalledWith(MOBAGE_ACCOUNT_SETTING_URL)

    // Once the user has seen help, no automatic toast for the rest of the session (past cooldown too).
    nowMs += 10 * MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS
    expect(coordinator.notifyDetected(deliverToast)).toBe(false)
    expect(deliverToast).toHaveBeenCalledTimes(1)
  })

  it('does not open external URL on cancel button and still suppresses future session toasts', async () => {
    const coordinator = new MobageGoogleLoginHintCoordinator({ now: () => 0 })
    const showDialogFn = vi.fn<ShowMobageHelpDialogFn>(async () => ({ response: 1 }))
    const openExternalFn = vi.fn(async (_url: string) => {})
    const deliverToast = vi.fn(() => true)

    expect(
      await coordinator.openHelpDialog({
        text: DIALOG_TEXT,
        showDialogFn,
        openExternalFn,
      }),
    ).toBe(true)
    expect(openExternalFn).not.toHaveBeenCalled()
    expect(coordinator.notifyDetected(deliverToast)).toBe(false)
  })

  it('falls back to an unparented dialog when parentWindow is destroyed or missing', async () => {
    const coordinator = new MobageGoogleLoginHintCoordinator()
    const showDialogFn = vi.fn<ShowMobageHelpDialogFn>(async () => ({ response: 1 }))
    const openExternalFn = vi.fn(async (_url: string) => {})

    await coordinator.openHelpDialog({
      parentWindow: makeDestroyedWindow(),
      text: DIALOG_TEXT,
      showDialogFn,
      openExternalFn,
    })
    expect(showDialogFn.mock.calls[0]).toHaveLength(1)
    expect((showDialogFn.mock.calls[0][0] as MessageBoxOptions).cancelId).toBe(1)

    await coordinator.openHelpDialog({
      parentWindow: null,
      text: DIALOG_TEXT,
      showDialogFn,
      openExternalFn,
    })
    expect(showDialogFn.mock.calls[1]).toHaveLength(1)
  })

  it('guards dialogInFlight re-entrancy and suppresses toasts while the dialog is open', async () => {
    const coordinator = new MobageGoogleLoginHintCoordinator({ now: () => 0 })
    let resolveDialog: (value: { response: number }) => void = () => {}
    const pendingDialog = new Promise<{ response: number }>((resolve) => {
      resolveDialog = resolve
    })
    const showDialogFn = vi.fn<ShowMobageHelpDialogFn>(() => pendingDialog)
    const openExternalFn = vi.fn(async (_url: string) => {})
    const deliverToast = vi.fn(() => true)

    const first = coordinator.openHelpDialog({ text: DIALOG_TEXT, showDialogFn, openExternalFn })
    expect(coordinator.notifyDetected(deliverToast)).toBe(false)

    const second = await coordinator.openHelpDialog({
      text: DIALOG_TEXT,
      showDialogFn,
      openExternalFn,
    })
    expect(second).toBe(false)
    expect(showDialogFn).toHaveBeenCalledTimes(1)

    resolveDialog({ response: 0 })
    expect(await first).toBe(true)
    expect(openExternalFn).toHaveBeenCalledWith(MOBAGE_ACCOUNT_SETTING_URL)
    expect(coordinator.notifyDetected(deliverToast)).toBe(false)
  })

  it('catches openExternalFn and showDialogFn errors and logs redacted diagnostic events only', async () => {
    const diagnostics: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
    const coordinator = new MobageGoogleLoginHintCoordinator({
      onDiagnostic: (entry) => {
        diagnostics.push({ category: entry.category, event: entry.event, data: entry.data })
      },
    })
    const sensitiveText = 'token=SECRET_CREDENTIAL user=private-user@example.com'
    const openExternalFn = vi.fn(async () => {
      throw new Error(`open failed https://evil.example.com/?${sensitiveText}`)
    })
    const okDialog = vi.fn<ShowMobageHelpDialogFn>(async () => ({ response: 0 }))

    await expect(
      coordinator.openHelpDialog({
        text: DIALOG_TEXT,
        showDialogFn: okDialog,
        openExternalFn,
      }),
    ).resolves.toBe(true)

    expect(diagnostics).toEqual([
      {
        category: 'error',
        event: 'mobage-google-login-hint-open-settings-failed',
        data: { action: 'open-external' },
      },
    ])

    diagnostics.length = 0
    const failingDialog = vi.fn<ShowMobageHelpDialogFn>(async () => {
      throw new Error(`dialog failed https://accounts.google.com/?${sensitiveText}`)
    })
    await expect(
      coordinator.openHelpDialog({
        text: DIALOG_TEXT,
        showDialogFn: failingDialog,
        openExternalFn,
      }),
    ).resolves.toBe(false)

    expect(diagnostics).toEqual([
      {
        category: 'error',
        event: 'mobage-google-login-hint-dialog-failed',
        data: { action: 'show-dialog' },
      },
    ])
    expect(JSON.stringify(diagnostics)).not.toContain('SECRET_CREDENTIAL')
    expect(JSON.stringify(diagnostics)).not.toContain('evil.example.com')
    expect(JSON.stringify(diagnostics)).not.toContain('private-user')

    // dialogInFlight was reset in finally: subsequent attempts are still handled.
    expect(
      await coordinator.openHelpDialog({
        text: DIALOG_TEXT,
        showDialogFn: okDialog,
        openExternalFn,
      }),
    ).toBe(true)
  })
})
