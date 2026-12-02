import crypto from 'node:crypto'

export const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
export const DEFAULT_MAX_WS_FRAME_BYTES = 4 * 1024 * 1024
export const DEFAULT_MAX_WS_BUFFER_BYTES = DEFAULT_MAX_WS_FRAME_BYTES + 64

export function buildWsHandshakeResponse(secWebSocketKey: string): string {
  const accept = crypto.createHash('sha1').update(`${secWebSocketKey}${WS_GUID}`).digest('base64')
  return [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ].join('\r\n')
}

export function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len <= 0xffff) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

export function encodeWsTextFrame(text: string): Buffer {
  return encodeWsFrame(0x1, Buffer.from(text, 'utf8'))
}

export interface ConsumeWsFramesResult {
  nextBuffer: Buffer
  overflow: boolean
  closed: boolean
  pingPayloads: Buffer[]
  textMessages: string[]
}

/**
 * Incrementally decodes complete RFC 6455 WebSocket frames from an incoming byte buffer.
 */
export function consumeWsFrames(
  currentBuffer: Buffer,
  chunk: Buffer,
  options?: { maxFrameBytes?: number; maxBufferBytes?: number },
): ConsumeWsFramesResult {
  const maxFrameBytes = options?.maxFrameBytes ?? DEFAULT_MAX_WS_FRAME_BYTES
  const maxBufferBytes = options?.maxBufferBytes ?? maxFrameBytes + 64
  const pingPayloads: Buffer[] = []
  const textMessages: string[] = []

  if (currentBuffer.length + chunk.length > maxBufferBytes) {
    return {
      nextBuffer: Buffer.alloc(0),
      overflow: true,
      closed: false,
      pingPayloads,
      textMessages,
    }
  }

  let buf: Buffer = currentBuffer.length === 0 ? chunk : Buffer.concat([currentBuffer, chunk])

  while (buf.length >= 2) {
    const opcode = buf[0] & 0x0f
    const masked = (buf[1] & 0x80) !== 0
    let payloadLen = buf[1] & 0x7f
    let offset = 2
    if (payloadLen === 126) {
      if (buf.length < 4) break
      payloadLen = buf.readUInt16BE(2)
      offset = 4
    } else if (payloadLen === 127) {
      if (buf.length < 10) break
      const bigLen = buf.readBigUInt64BE(2)
      if (bigLen > BigInt(maxFrameBytes) || bigLen > BigInt(Number.MAX_SAFE_INTEGER)) {
        return {
          nextBuffer: Buffer.alloc(0),
          overflow: true,
          closed: false,
          pingPayloads,
          textMessages,
        }
      }
      payloadLen = Number(bigLen)
      offset = 10
    }
    if (payloadLen > maxFrameBytes) {
      return {
        nextBuffer: Buffer.alloc(0),
        overflow: true,
        closed: false,
        pingPayloads,
        textMessages,
      }
    }
    const maskLen = masked ? 4 : 0
    if (buf.length < offset + maskLen + payloadLen) break

    const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen))
    if (masked) {
      const mask = buf.subarray(offset, offset + 4)
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] ^= mask[i % 4]
      }
    }
    buf = buf.subarray(offset + maskLen + payloadLen)

    if (opcode === 0x8) {
      return {
        nextBuffer: Buffer.alloc(0),
        overflow: false,
        closed: true,
        pingPayloads,
        textMessages,
      }
    }
    if (opcode === 0x9) {
      pingPayloads.push(payload)
    } else if (opcode === 0x1) {
      textMessages.push(payload.toString('utf8'))
    }
  }

  return {
    nextBuffer: buf,
    overflow: false,
    closed: false,
    pingPayloads,
    textMessages,
  }
}
