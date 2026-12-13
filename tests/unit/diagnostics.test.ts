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

describe('diagnostics redaction (Wave 2)', () => {
  it('redacts proxy credentials, bearer tokens, cookies and JSON secrets', () => {
    expect(redactDiagnosticsText('upstream socks5://user:pass@127.0.0.1:1080 failed', 500)).toBe(
      'upstream socks5://<redacted>@127.0.0.1:1080 failed',
    )
    expect(redactDiagnosticsText('Authorization: Bearer abc.def.ghi', 500)).toBe(
      'Authorization: Bearer <redacted>',
    )
    expect(redactDiagnosticsText('Cookie: SID=abc; secret=x', 500)).toBe('Cookie: <redacted>')
    expect(redactDiagnosticsText('Set-Cookie: SID=abc', 500)).toBe('Set-Cookie: <redacted>')
    expect(redactDiagnosticsText('{"token":"abc123","keep":"ok"}', 500)).toBe(
      '{"token":"<redacted>","keep":"ok"}',
    )
    expect(redactDiagnosticsText('{"password":"x","authorization":"Bearer y"}', 500)).toBe(
      '{"password":"<redacted>","authorization":"<redacted>"}',
    )
  })
})
