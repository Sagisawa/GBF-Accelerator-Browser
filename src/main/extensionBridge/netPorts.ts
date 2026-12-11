/**
 * Ports Chromium refuses to connect to (`ERR_UNSAFE_PORT`). The bridge binds an ephemeral
 * port with `listen(0)`, and the kernel is free to hand out one of these, which makes the
 * renderer's `fetch`/WebSocket handshake fail even though the host itself is healthy.
 * Source: net/base/port_util.cc restricted port list.
 */
export const CHROMIUM_UNSAFE_PORTS: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6697, 10080,
])

export const DEFAULT_MAX_SAFE_PORT_ATTEMPTS = 8

export function isChromiumUnsafePort(port: number): boolean {
  return CHROMIUM_UNSAFE_PORTS.has(port)
}

/**
 * Binds until the OS hands out a port Chromium will actually connect to. `maxAttempts` bounds
 * the retry loop so a broken listener cannot spin forever during startup.
 */
export async function pickSafePort(options: {
  listenOnce: () => Promise<number>
  close: () => Promise<void>
  isUnsafe?: (port: number) => boolean
  maxAttempts?: number
}): Promise<number> {
  const isUnsafe = options.isUnsafe ?? isChromiumUnsafePort
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_SAFE_PORT_ATTEMPTS)
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const port = await options.listenOnce()
    if (!isUnsafe(port)) return port
    await options.close()
  }
  throw new Error(
    `ExtensionHostBridge could not bind a Chromium-safe port after ${maxAttempts} attempts`,
  )
}
