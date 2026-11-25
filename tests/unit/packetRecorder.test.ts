import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PacketRecorder, sanitizePayload, sanitizeUrl } from '@main/packetRecorder'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('packetRecorder sanitization and recording', () => {
  it('redacts sensitive query parameters while preserving quest/game params', () => {
    const cleaned = sanitizeUrl(
      'https://game.granbluefantasy.jp/rest/multiraid/start.json?uid=99887766&t=17000000&quest_id=305321',
    )
    const u = new URL(cleaned)
    expect(u.searchParams.get('uid')).toBe('REDACTED')
    expect(u.searchParams.get('t')).toBe('17000000')
    expect(u.searchParams.get('quest_id')).toBe('305321')
  })

  it('recursively redacts sensitive fields and preserves battle/drop payload', () => {
    const input = {
      uid: 12345678,
      viewer_id: '87654321',
      access_token: 'secret-token',
      nested: {
        owner_id: '112233',
        boss1_hp: '500000000',
        quest_id: '305321',
      },
      treasure: [{ item_id: 215, count: 1 }],
      queryStringBody: 'uid=99999&turn=3',
    }

    const sanitized = sanitizePayload(input)
    expect(sanitized.uid).toBe('[REDACTED]')
    expect(sanitized.viewer_id).toBe('[REDACTED]')
    expect(sanitized.access_token).toBe('[REDACTED]')
    expect(sanitized.nested.owner_id).toBe('[REDACTED]')
    expect(sanitized.nested.boss1_hp).toBe('500000000')
    expect(sanitized.nested.quest_id).toBe('305321')
    expect(sanitized.treasure).toEqual([{ item_id: 215, count: 1 }])
    expect(sanitized.queryStringBody).toContain('uid=REDACTED')
    expect(sanitized.queryStringBody).toContain('turn=3')
  })

  it('writes sanitized HTTP and WS packets to disk only while recording is active', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-rec-'))
    tempDirs.push(root)

    const recorder = new PacketRecorder(root)
    recorder.ingestHttp({
      kind: 'http',
      timestamp: 1000,
      method: 'GET',
      url: 'https://game.granbluefantasy.jp/user/status?uid=11111',
      status: 200,
      mimeType: 'application/json',
      requestData: null,
      responseData: { uid: 11111, ap: 99 },
    })

    expect(recorder.getStatus().httpCount).toBe(0)
    expect(recorder.getStatus().recentEvents.length).toBe(1)

    const started = recorder.start()
    expect(started.recording).toBe(true)
    expect(started.sessionDir).not.toBeNull()

    recorder.ingestHttp({
      kind: 'http',
      timestamp: 2000,
      method: 'POST',
      url: 'https://game.granbluefantasy.jp/rest/raid/start.json?uid=11111',
      status: 200,
      mimeType: 'application/json',
      requestData: { viewer_id: '22222', quest_id: '305321' },
      responseData: { boss: [{ hp: 100000 }] },
    })
    recorder.ingestWs({
      kind: 'ws',
      timestamp: 2100,
      url: 'wss://ws.game.granbluefantasy.jp',
      eventName: 'bossUpdate',
      payload: { param: { boss1_hp: 90000 } },
    })

    const stopped = recorder.stop()
    expect(stopped.recording).toBe(false)
    expect(stopped.httpCount).toBe(1)
    expect(stopped.wsCount).toBe(1)

    const files = fs.readdirSync(stopped.sessionDir!).sort()
    expect(files.length).toBe(2)
    const content = JSON.parse(fs.readFileSync(path.join(stopped.sessionDir!, files[0]), 'utf8'))
    expect(content.requestData.viewer_id).toBe('[REDACTED]')
    expect(content.requestData.quest_id).toBe('305321')
  })
})
