import { describe, expect, it } from 'vitest'
import { redactDiagnosticsText, redactUrlForDiagnostics } from '@shared/diagnostics'

describe('diagnostics redaction', () => {
  it('keeps host and path but drops OAuth query credentials', () => {
    expect(
      redactUrlForDiagnostics(
        'https://steamcommunity.com/openid/login?openid.mode=checkid_setup&code=secret123&state=abc',
      ),
    ).toBe('https://steamcommunity.com/openid/login')
  })

  it('keeps short non-sensitive hashes and redacts long or structured hashes', () => {
    expect(redactUrlForDiagnostics('https://game.granbluefantasy.jp/#mypage')).toBe(
      'https://game.granbluefantasy.jp/#mypage',
    )
    expect(redactUrlForDiagnostics('https://game.granbluefantasy.jp/#profile/123456789012345678901')).toBe(
      'https://game.granbluefantasy.jp/#<redacted>',
    )
  })

  it('redacts token-like assignments in free text', () => {
    expect(
      redactDiagnosticsText('request failed access_token=abc123 state=xyz retry=true', 500),
    ).toBe('request failed access_token=<redacted> state=<redacted> retry=true')
  })

  it('handles malformed URLs without throwing', () => {
    expect(redactUrlForDiagnostics('not-a-url')).toBe('<invalid-url>')
  })
})
