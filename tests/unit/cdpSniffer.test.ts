import { describe, expect, it } from 'vitest'
import { CdpNetworkTracker } from '@main/cdpSniffer'

describe('CdpNetworkTracker 4-stage lifecycle', () => {
  it('tracks dynamic GBF JSON POST requests through requestWillBeSent -> responseReceived -> loadingFinished', () => {
    const tracker = new CdpNetworkTracker()
    const accepted = tracker.onRequestWillBeSent(
      {
        requestId: 'req-1',
        request: {
          url: 'https://game.granbluefantasy.jp/rest/multiraid/normal_attack_result.json?_=123',
          method: 'POST',
          postData: '{"raid_id":123456}',
        },
      },
      1000,
    )

    expect(accepted).toBe(true)
    expect(tracker.pendingCount).toBe(1)

    const respOk = tracker.onResponseReceived({
      requestId: 'req-1',
      response: {
        status: 200,
        mimeType: 'application/json; charset=utf-8',
      },
    })
    expect(respOk).toBe(true)

    const finished = tracker.onLoadingFinished('req-1')
    expect(finished).not.toBeNull()
    expect(finished?.postData).toBe('{"raid_id":123456}')
    expect(finished?.status).toBe(200)
    expect(tracker.pendingCount).toBe(0)
  })

  it('ignores static assets, third-party domains, and drops non-JSON MIME responses', () => {
    const tracker = new CdpNetworkTracker()

    expect(
      tracker.onRequestWillBeSent({
        requestId: 'static-1',
        request: { url: 'https://prd-game-a1-granbluefantasy.akamaized.net/assets/img/foo.png' },
      }),
    ).toBe(false)

    expect(
      tracker.onRequestWillBeSent({
        requestId: 'static-2',
        request: { url: 'https://game.granbluefantasy.jp/assets/app.js' },
      }),
    ).toBe(false)

    expect(
      tracker.onRequestWillBeSent({
        requestId: 'ext-1',
        request: { url: 'https://accounts.google.com/o/oauth2/auth' },
      }),
    ).toBe(false)

    expect(
      tracker.onRequestWillBeSent({
        requestId: 'img-api',
        request: { url: 'https://game.granbluefantasy.jp/rest/image/dynamic' },
      }),
    ).toBe(true)
    expect(
      tracker.onResponseReceived({
        requestId: 'img-api',
        response: { status: 200, mimeType: 'image/webp' },
      }),
    ).toBe(false)
    expect(tracker.pendingCount).toBe(0)
  })

  it('cleans up failed requests and expired TTL entries', () => {
    const tracker = new CdpNetworkTracker({ ttlMs: 1000 })
    tracker.onRequestWillBeSent(
      {
        requestId: 'req-old',
        request: { url: 'https://game.granbluefantasy.jp/rest/raid/start.json' },
      },
      100,
    )
    tracker.onRequestWillBeSent(
      {
        requestId: 'req-fail',
        request: { url: 'https://game.granbluefantasy.jp/rest/raid/start.json' },
      },
      5000,
    )
    // req-old expired on the second insert (5000 - 100 > 1000)
    expect(tracker.pendingCount).toBe(1)
    tracker.onLoadingFailed('req-fail')
    expect(tracker.pendingCount).toBe(0)
  })

  it('parses Socket.IO 42 frames and ignores heartbeat/control frames', () => {
    const tracker = new CdpNetworkTracker()

    expect(tracker.parseWsFrame('wss://ws.game.granbluefantasy.jp', '2')).toBeNull()
    expect(tracker.parseWsFrame('wss://ws.game.granbluefantasy.jp', '3')).toBeNull()
    expect(tracker.parseWsFrame('wss://ws.game.granbluefantasy.jp', '40')).toBeNull()
    expect(tracker.parseWsFrame('wss://ws.game.granbluefantasy.jp', '42{invalid')).toBeNull()

    const valid = tracker.parseWsFrame(
      'wss://ws.game.granbluefantasy.jp/socket.io/?EIO=4',
      '42["bossUpdate",{"param":{"boss1_hp":95000000}}]',
      12345,
    )
    expect(valid).toEqual({
      kind: 'ws',
      timestamp: 12345,
      url: 'wss://ws.game.granbluefantasy.jp/socket.io/?EIO=4',
      eventName: 'bossUpdate',
      payload: { param: { boss1_hp: 95000000 } },
    })

    const namespaced = tracker.parseWsFrame(
      'wss://ws.game.granbluefantasy.jp',
      '42/raid,["sync",{"turn":4}]',
      12346,
    )
    expect(namespaced?.eventName).toBe('sync')
    expect(namespaced?.payload).toEqual({ turn: 4 })
  })
})
