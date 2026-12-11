import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_MAX_SAFE_PORT_ATTEMPTS,
  isChromiumUnsafePort,
  pickSafePort,
} from '@main/extensionBridge/netPorts'

describe('extension bridge safe port selection', () => {
  it('flags Chromium restricted ports that break fetch and WebSocket handshakes', () => {
    for (const port of [6000, 6665, 6666, 6667, 6668, 6669, 10080, 5060]) {
      expect(isChromiumUnsafePort(port)).toBe(true)
    }
    for (const port of [0, 8124, 41234, 65535]) {
      expect(isChromiumUnsafePort(port)).toBe(false)
    }
  })

  it('rebinds when listen(0) hands out a restricted port', async () => {
    const ports = [6000, 6666, 41234]
    const listenOnce = vi.fn(async () => ports.shift() as number)
    const close = vi.fn(async () => {})

    await expect(pickSafePort({ listenOnce, close })).resolves.toBe(41234)
    expect(listenOnce).toHaveBeenCalledTimes(3)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('gives up after the bounded retry budget instead of spinning', async () => {
    const listenOnce = vi.fn(async () => 10080)
    const close = vi.fn(async () => {})

    await expect(pickSafePort({ listenOnce, close, maxAttempts: 3 })).rejects.toThrow(
      'could not bind a Chromium-safe port after 3 attempts',
    )
    expect(listenOnce).toHaveBeenCalledTimes(3)
    expect(close).toHaveBeenCalledTimes(3)
  })

  it('keeps the default retry budget finite', () => {
    expect(DEFAULT_MAX_SAFE_PORT_ATTEMPTS).toBeGreaterThan(0)
    expect(DEFAULT_MAX_SAFE_PORT_ATTEMPTS).toBeLessThanOrEqual(16)
  })
})
