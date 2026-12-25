import vm from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildPlayAudioScript,
  EXTENSION_AUDIO_COLD_PREROLL_SEC,
  EXTENSION_AUDIO_IDLE_SUSPEND_MS,
} from '../../src/main/extensionAudioPlayer'

interface RecordedStart {
  startAt: number
  volume: number
  buffer: { id: number; duration: number }
  triggerEnded: () => void
  disconnected: () => boolean
}

function createWebAudioSandbox(options?: {
  initialState?: 'running' | 'suspended'
  decodeShouldFail?: boolean
  omitAudioContext?: boolean
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
}) {
  const starts: RecordedStart[] = []
  const htmlAudioPlays: Array<{ src: string; volume: number }> = []
  const decodeCalls: number[] = []
  let resumeCalls = 0
  let suspendCalls = 0
  let nextBufferId = 1
  let currentCtx: MockAudioContext | null = null

  class MockGainNode {
    gain = { value: 1 }
    disconnected = false
    connect = vi.fn()
    disconnect = vi.fn(() => {
      this.disconnected = true
    })
  }

  class MockBufferSourceNode {
    buffer: { id: number; duration: number } | null = null
    onended: (() => void) | null = null
    connectedGain: MockGainNode | null = null
    disconnected = false
    connect = vi.fn((dest: MockGainNode) => {
      this.connectedGain = dest
    })
    disconnect = vi.fn(() => {
      this.disconnected = true
    })
    start = vi.fn((when = 0) => {
      const gain = this.connectedGain
      starts.push({
        startAt: when,
        volume: gain?.gain.value ?? 1,
        buffer: this.buffer!,
        triggerEnded: () => {
          this.onended?.()
        },
        disconnected: () => this.disconnected && Boolean(gain?.disconnected),
      })
    })
  }

  class MockAudioContext {
    state: 'running' | 'suspended' | 'closed' = options?.initialState ?? 'running'
    currentTime = 0
    destination = {}
    constructor() {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      currentCtx = this
    }
    resume = vi.fn(async () => {
      resumeCalls += 1
      this.state = 'running'
    })
    suspend = vi.fn(async () => {
      suspendCalls += 1
      this.state = 'suspended'
    })
    decodeAudioData = vi.fn(async (buf: ArrayBuffer) => {
      decodeCalls.push(buf.byteLength)
      if (options?.decodeShouldFail) {
        throw new Error('decode failed')
      }
      return { id: nextBufferId++, duration: 0.4 }
    })
    createBufferSource = vi.fn(() => new MockBufferSourceNode())
    createGain = vi.fn(() => new MockGainNode())
  }

  class MockHtmlAudio {
    src: string
    volume = 1
    constructor(src: string) {
      this.src = src
    }
    play = vi.fn(async () => {
      htmlAudioPlays.push({ src: this.src, volume: this.volume })
    })
  }

  const sandboxGlobals: Record<string, unknown> = {
    Audio: MockHtmlAudio,
    atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
    Uint8Array,
    Map,
    Promise,
    Symbol,
    Math,
    Error,
    setTimeout,
    clearTimeout,
    fetch:
      options?.fetchImpl ??
      vi.fn(async () => {
        throw new Error('unexpected fetch')
      }),
  }
  if (!options?.omitAudioContext) {
    sandboxGlobals.AudioContext = MockAudioContext
  }
  const ctxObj = vm.createContext(sandboxGlobals)
  sandboxGlobals.globalThis = ctxObj

  const runScript = (script: string): Promise<string> => vm.runInContext(script, ctxObj)

  return {
    runScript,
    starts,
    htmlAudioPlays,
    decodeCalls,
    getResumeCalls: () => resumeCalls,
    getSuspendCalls: () => suspendCalls,
    getCtx: () => currentCtx,
    getFetch: () => sandboxGlobals.fetch as ReturnType<typeof vi.fn>,
  }
}

const SAMPLE_DATA_URL = `data:audio/mpeg;base64,${Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]).toString('base64')}`

afterEach(() => {
  vi.useRealTimers()
})

describe('extensionAudioPlayer (Web Audio cold-start pre-roll + idle suspend)', () => {
  it('applies cold-start silence pre-roll on fresh AudioContext, plays warm triggers immediately, and auto-suspends after idle', async () => {
    vi.useFakeTimers()
    const env = createWebAudioSandbox({ initialState: 'running' })
    const key = 'https://prd-game-a-granbluefantasy.akamaized.net/assets/sound/se/treasure_se_6.mp3'

    // 1. Very first notification: fresh AudioContext starts running (under userGesture=true),
    // yet must still apply cold-start pre-roll and decode data URL without calling fetch().
    const mode1 = await env.runScript(buildPlayAudioScript(SAMPLE_DATA_URL, 0.7, key))
    expect(mode1).toBe('webaudio-cold')
    expect(env.getFetch()).not.toHaveBeenCalled()
    expect(env.decodeCalls).toEqual([6])
    expect(env.starts).toHaveLength(1)
    expect(env.starts[0]!.startAt).toBeCloseTo(EXTENSION_AUDIO_COLD_PREROLL_SEC, 5)
    expect(env.starts[0]!.volume).toBe(0.7)

    // 2. Concurrent trigger arriving before pre-roll completes aligns to warmAt instead of jumping ahead
    env.getCtx()!.currentTime = 0.03
    const modeOverlap = await env.runScript(buildPlayAudioScript(SAMPLE_DATA_URL, 0.5, key))
    expect(modeOverlap).toBe('webaudio-warm')
    expect(env.decodeCalls).toHaveLength(1) // decoded AudioBuffer cache hit
    expect(env.starts[1]!.startAt).toBeCloseTo(EXTENSION_AUDIO_COLD_PREROLL_SEC, 5)

    // 3. Rapid consecutive trigger once warmed starts immediately at currentTime (0ms delay)
    env.getCtx()!.currentTime = 0.6
    env.starts[0]!.triggerEnded()
    env.starts[1]!.triggerEnded()
    expect(env.starts[0]!.disconnected()).toBe(true)

    const mode2 = await env.runScript(buildPlayAudioScript(SAMPLE_DATA_URL, 0.9, key))
    expect(mode2).toBe('webaudio-warm')
    expect(env.decodeCalls).toHaveLength(1)
    expect(env.starts[2]!.startAt).toBeCloseTo(0.6, 5)
    expect(env.starts[2]!.volume).toBe(0.9)

    // Still active: idle suspend must not fire while playing
    await vi.advanceTimersByTimeAsync(EXTENSION_AUDIO_IDLE_SUSPEND_MS - 100)
    expect(env.getSuspendCalls()).toBe(0)

    // Once playback ends and stays idle past threshold, AudioContext suspends to release audio stream
    env.starts[2]!.triggerEnded()
    await vi.advanceTimersByTimeAsync(EXTENSION_AUDIO_IDLE_SUSPEND_MS + 50)
    expect(env.getSuspendCalls()).toBe(1)
    expect(env.getCtx()!.state).toBe('suspended')

    // 4. Next trigger after silence resumes AudioContext, re-applies pre-roll, and reuses decoded buffer
    env.getCtx()!.currentTime = 12.0
    const mode3 = await env.runScript(buildPlayAudioScript(SAMPLE_DATA_URL, 0.65, key))
    expect(mode3).toBe('webaudio-cold')
    expect(env.getResumeCalls()).toBe(1)
    expect(env.decodeCalls).toHaveLength(1)
    expect(env.starts[3]!.startAt).toBeCloseTo(12.0 + EXTENSION_AUDIO_COLD_PREROLL_SEC, 5)
    expect(env.starts[3]!.volume).toBe(0.65)
  })

  it('fetches remote HTTPS audio in extension contexts and falls back to HTMLAudioElement if fetch/decode/AudioContext fails', async () => {
    const remoteUrl = 'https://cdn.example.com/se/drop.mp3'

    // Remote HTTPS succeeds via fetch -> Web Audio
    const okFetch = vi.fn(async () => new Response(Buffer.from([0x49, 0x44, 0x33, 0x03]), { status: 200 }))
    const okEnv = createWebAudioSandbox({ fetchImpl: okFetch })
    const res1 = await okEnv.runScript(buildPlayAudioScript(remoteUrl, 0.4))
    expect(res1).toBe('webaudio-cold')
    expect(okFetch).toHaveBeenCalledWith(remoteUrl, { credentials: 'omit' })
    expect(okEnv.starts).toHaveLength(1)
    expect(okEnv.htmlAudioPlays).toHaveLength(0)

    // Fetch failure (e.g. non-CORS host) falls back gracefully to HTMLAudioElement
    const corsFailEnv = createWebAudioSandbox({
      fetchImpl: vi.fn(async () => {
        throw new TypeError('CORS blocked')
      }),
    })
    const res2 = await corsFailEnv.runScript(buildPlayAudioScript(remoteUrl, 0.8))
    expect(res2).toBe('html-audio')
    expect(corsFailEnv.htmlAudioPlays).toEqual([{ src: remoteUrl, volume: 0.8 }])

    // Decode failure falls back to HTMLAudioElement
    const decodeFailEnv = createWebAudioSandbox({ decodeShouldFail: true })
    const res3 = await decodeFailEnv.runScript(buildPlayAudioScript(SAMPLE_DATA_URL, 0.55))
    expect(res3).toBe('html-audio')
    expect(decodeFailEnv.htmlAudioPlays).toEqual([{ src: SAMPLE_DATA_URL, volume: 0.55 }])

    // Missing AudioContext falls back to HTMLAudioElement
    const noCtxEnv = createWebAudioSandbox({ omitAudioContext: true })
    const res4 = await noCtxEnv.runScript(buildPlayAudioScript(SAMPLE_DATA_URL, 1.8))
    expect(res4).toBe('html-audio')
    expect(noCtxEnv.htmlAudioPlays).toEqual([{ src: SAMPLE_DATA_URL, volume: 1 }])
  })
})
