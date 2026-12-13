import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildWsHandshakeResponse,
  consumeWsFrames,
  DEFAULT_MAX_WS_BUFFER_BYTES,
  encodeWsFrame,
  encodeWsTextFrame,
  WS_GUID,
} from '../../src/main/wsCodec'

function buildClientMaskedFrame(opcode: number, payload: Buffer, maskKey = Buffer.from([1, 2, 3, 4])): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 0x80 | len
  } else if (len <= 0xffff) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 0x80 | 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 0x80 | 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  const masked = Buffer.from(payload)
  for (let i = 0; i < masked.length; i += 1) {
    masked[i] ^= maskKey[i % 4]
  }
  return Buffer.concat([header, maskKey, masked])
}

describe('wsCodec', () => {
  it('builds a valid RFC 6455 Sec-WebSocket-Accept handshake response', () => {
    const key = 'dGhlIHNhbXBsZSBub25jZQ=='
    const expected = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64')
    const resp = buildWsHandshakeResponse(key)
    expect(resp).toContain('HTTP/1.1 101 Switching Protocols')
    expect(resp).toContain(`Sec-WebSocket-Accept: ${expected}`)
    expect(resp.endsWith('\r\n\r\n')).toBe(true)
  })

  it('encodes and decodes unmasked and masked small, 16-bit, and 64-bit frames across partial chunks', () => {
    const shortMsg = encodeWsTextFrame('hello')
    const mediumPayload = Buffer.from('a'.repeat(300), 'utf8')
    const mediumFrame = buildClientMaskedFrame(0x1, mediumPayload)
    const largePayload = Buffer.from('z'.repeat(70_000), 'utf8')
    const largeFrame = encodeWsFrame(0x1, largePayload)

    const combined = Buffer.concat([shortMsg, mediumFrame, largeFrame])
    const splitAt = 12
    const first = consumeWsFrames(Buffer.alloc(0), combined.subarray(0, splitAt))
    expect(first.overflow).toBe(false)
    expect(first.closed).toBe(false)
    expect(first.textMessages).toEqual(['hello'])
    expect(first.nextBuffer.length).toBeGreaterThan(0)

    const second = consumeWsFrames(first.nextBuffer, combined.subarray(splitAt))
    expect(second.overflow).toBe(false)
    expect(second.closed).toBe(false)
    expect(second.nextBuffer.length).toBe(0)
    expect(second.textMessages).toEqual([mediumPayload.toString('utf8'), largePayload.toString('utf8')])
  })

  it('handles ping and close control opcodes and rejects oversized frames or buffers', () => {
    const pingFrame = buildClientMaskedFrame(0x9, Buffer.from('heartbeat'))
    const closeFrame = buildClientMaskedFrame(0x8, Buffer.alloc(0))
    const pingRes = consumeWsFrames(Buffer.alloc(0), pingFrame)
    expect(pingRes.pingPayloads.map((b) => b.toString('utf8'))).toEqual(['heartbeat'])
    expect(pingRes.closed).toBe(false)

    const closeRes = consumeWsFrames(Buffer.alloc(0), closeFrame)
    expect(closeRes.closed).toBe(true)

    const tinyOverflow = consumeWsFrames(
      Buffer.alloc(0),
      encodeWsTextFrame('0123456789'),
      { maxFrameBytes: 5, maxBufferBytes: 100 },
    )
    expect(tinyOverflow.overflow).toBe(true)

    const bufferOverflow = consumeWsFrames(
      Buffer.alloc(DEFAULT_MAX_WS_BUFFER_BYTES),
      Buffer.from([0x81]),
    )
    expect(bufferOverflow.overflow).toBe(true)
  })
})
