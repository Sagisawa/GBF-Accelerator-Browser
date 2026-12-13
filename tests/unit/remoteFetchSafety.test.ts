import { describe, expect, it, vi } from 'vitest'
import {
  fetchWithSafeRedirects,
  isBlockedRemoteHostname,
} from '../../src/main/userscripts/remoteFetch'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

describe('isBlockedRemoteHostname reserved ranges', () => {
  it('blocks multicast, reserved and IPv6 transition ranges', () => {
    expect(isBlockedRemoteHostname('224.0.0.1')).toBe(true)
    expect(isBlockedRemoteHostname('239.255.255.255')).toBe(true)
    expect(isBlockedRemoteHostname('240.0.0.1')).toBe(true)
    expect(isBlockedRemoteHostname('255.255.255.255')).toBe(true)
    expect(isBlockedRemoteHostname('ff02::1')).toBe(true)
    expect(isBlockedRemoteHostname('64:ff9b::7f00:1')).toBe(true)
    expect(isBlockedRemoteHostname('::ffff:0:7f00:1')).toBe(true)
    expect(isBlockedRemoteHostname('::ffff:0:192.168.1.5')).toBe(true)
  })

  it('still allows public addresses', () => {
    expect(isBlockedRemoteHostname('93.184.216.34')).toBe(false)
    expect(isBlockedRemoteHostname('2001:4860:4860::8888')).toBe(false)
  })
})

describe('fetchWithSafeRedirects DNS screening', () => {
  it('rejects a hostname that resolves to loopback before connecting', async () => {
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }))
    const lookup = async () => [{ address: '127.0.0.1', family: 4 }]
    await expect(
      fetchWithSafeRedirects(fetcher, 'https://rebind.example/icon.png', {}, { allowHttp: false, lookup }),
    ).rejects.toThrow(/Blocked redirect target/)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects a hostname resolving to a private address', async () => {
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }))
    const lookup = async () => [{ address: '10.0.0.7', family: 4 }]
    await expect(
      fetchWithSafeRedirects(fetcher, 'https://rebind.example/icon.png', {}, { allowHttp: false, lookup }),
    ).rejects.toThrow(/Blocked redirect target/)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('allows a public resolution and fetches once', async () => {
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }))
    const resp = await fetchWithSafeRedirects(
      fetcher,
      'https://cdn.example/icon.png',
      {},
      { allowHttp: false, lookup: publicLookup },
    )
    expect(resp.status).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('rejects an empty DNS answer and a failed lookup', async () => {
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }))
    await expect(
      fetchWithSafeRedirects(fetcher, 'https://cdn.example/x', {}, { allowHttp: false, lookup: async () => [] }),
    ).rejects.toThrow(/Blocked redirect target/)
    await expect(
      fetchWithSafeRedirects(fetcher, 'https://cdn.example/x', {}, {
        allowHttp: false,
        lookup: async () => {
          throw new Error('ENOTFOUND')
        },
      }),
    ).rejects.toThrow(/Blocked redirect target/)
  })
})

describe('fetchWithSafeRedirects redirect hygiene', () => {
  it('cancels the body of each redirect hop and screens the next host', async () => {
    const cancel = vi.fn(async () => {})
    const redirectResponse = {
      ok: false,
      status: 302,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'location' ? 'https://second.example/icon.png' : null,
      },
      body: { cancel },
    } as unknown as Response
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(redirectResponse)
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    const lookup = vi.fn(publicLookup)
    const resp = await fetchWithSafeRedirects(
      fetcher,
      'https://first.example/icon.png',
      {},
      { allowHttp: false, lookup },
    )
    expect(resp.status).toBe(200)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith('first.example')
    expect(lookup).toHaveBeenCalledWith('second.example')
  })

  it('refuses a cross-origin redirect when allowedOrigin is pinned', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://elsewhere.example/icon.png' },
        }),
    )
    await expect(
      fetchWithSafeRedirects(
        fetcher,
        'https://site.example/icon.png',
        {},
        { allowHttp: false, lookup: publicLookup, allowedOrigin: 'https://site.example' },
      ),
    ).rejects.toThrow(/Blocked redirect target/)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
