export const EXTENSION_AUDIO_COLD_PREROLL_SEC = 0.14
export const EXTENSION_AUDIO_IDLE_SUSPEND_MS = 5000
export const EXTENSION_AUDIO_MAX_DECODED_BUFFERS = 16

/**
 * Builds an isolated renderer-side playback script for extension alert sounds.
 *
 * Uses Web Audio API (`AudioContext` + cached `AudioBuffer`) with a short silence
 * pre-roll whenever the audio context is freshly created or resumed from idle so
 * Chromium's `AudioOutputStream` and the OS audio mixer wake before sample #0,
 * preventing clipped attack transients on short SE clips. After playback completes
 * and remains idle, the context suspends itself so steady-state CPU/audio-stream
 * usage drops back to zero. Falls back to `HTMLAudioElement` if Web Audio is
 * unavailable or decoding/fetching fails (e.g. non-CORS remote URLs).
 */
export function buildPlayAudioScript(
  audioSrc: string,
  volume = 1,
  cacheKey?: string,
): string {
  const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
  const safeKey = typeof cacheKey === 'string' && cacheKey.trim() ? cacheKey.trim() : audioSrc
  const srcJson = JSON.stringify(audioSrc)
  const keyJson = JSON.stringify(safeKey)

  return `(() => {
  const SRC = ${srcJson};
  const VOL = ${safeVolume};
  const KEY = ${keyJson};
  const COLD_PREROLL_SEC = ${EXTENSION_AUDIO_COLD_PREROLL_SEC};
  const IDLE_SUSPEND_MS = ${EXTENSION_AUDIO_IDLE_SUSPEND_MS};
  const MAX_DECODED_BUFFERS = ${EXTENSION_AUDIO_MAX_DECODED_BUFFERS};
  const PLAYER_KEY = Symbol.for('gbf.host.extAudioPlayer');

  const fallbackHtmlAudio = (src, vol) => {
    try {
      const a = new Audio(src);
      a.volume = vol;
      void a.play().catch(() => {});
    } catch {}
  };

  let player = globalThis[PLAYER_KEY];
  if (!player) {
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    let ctx = null;
    let warmAt = 0;
    let activeCount = 0;
    let idleTimer = null;
    let suspending = false;
    const decodedBuffers = new Map();
    const decodePromises = new Map();

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const scheduleIdleSuspend = () => {
      clearIdleTimer();
      if (activeCount > 0 || !ctx || ctx.state !== 'running') return;
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (activeCount > 0 || !ctx || ctx.state !== 'running') return;
        suspending = true;
        warmAt = 0;
        const targetCtx = ctx;
        void targetCtx.suspend().catch(() => {}).finally(() => {
          if (ctx === targetCtx) suspending = false;
        });
      }, IDLE_SUSPEND_MS);
    };

    const decodeBase64DataUrl = (dataUrl) => {
      const comma = dataUrl.indexOf(',');
      if (comma === -1) throw new Error('Invalid data URL');
      const bin = atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes.buffer;
    };

    const loadBuffer = (targetCtx, src, key) => {
      const cached = decodedBuffers.get(key);
      if (cached) {
        decodedBuffers.delete(key);
        decodedBuffers.set(key, cached);
        return Promise.resolve(cached);
      }
      const inFlight = decodePromises.get(key);
      if (inFlight) return inFlight;

      let task = null;
      task = (async () => {
        let arrayBuf;
        if (src.startsWith('data:')) {
          arrayBuf = decodeBase64DataUrl(src);
        } else {
          const resp = await fetch(src, { credentials: 'omit' });
          if (!resp.ok) throw new Error('Audio fetch failed: ' + resp.status);
          arrayBuf = await resp.arrayBuffer();
        }
        const decoded = await targetCtx.decodeAudioData(arrayBuf);
        if (ctx === targetCtx) {
          if (decodedBuffers.size >= MAX_DECODED_BUFFERS) {
            const oldestKey = decodedBuffers.keys().next().value;
            if (oldestKey !== undefined) decodedBuffers.delete(oldestKey);
          }
          decodedBuffers.set(key, decoded);
        }
        return decoded;
      })().finally(() => {
        if (decodePromises.get(key) === task) {
          decodePromises.delete(key);
        }
      });

      decodePromises.set(key, task);
      return task;
    };

    player = {
      play(src, vol, key) {
        if (!AudioCtx) {
          fallbackHtmlAudio(src, vol);
          return Promise.resolve('html-audio');
        }
        let targetCtx = ctx;
        const isFresh = !targetCtx || targetCtx.state === 'closed';
        if (isFresh) {
          try {
            targetCtx = new AudioCtx();
          } catch {
            fallbackHtmlAudio(src, vol);
            return Promise.resolve('html-audio');
          }
          ctx = targetCtx;
          decodedBuffers.clear();
          decodePromises.clear();
          warmAt = 0;
          suspending = false;
        }

        clearIdleTimer();
        activeCount += 1;
        let finished = false;
        let safetyTimer = null;
        let activeSource = null;
        let activeGain = null;
        const finish = () => {
          if (finished) return;
          finished = true;
          if (safetyTimer !== null) {
            clearTimeout(safetyTimer);
            safetyTimer = null;
          }
          try { activeSource && activeSource.disconnect(); } catch {}
          try { activeGain && activeGain.disconnect(); } catch {}
          activeSource = null;
          activeGain = null;
          activeCount = Math.max(0, activeCount - 1);
          if (activeCount === 0) scheduleIdleSuspend();
        };

        const wasCold = isFresh || targetCtx.state !== 'running' || suspending;
        const needsResume = targetCtx.state !== 'running' || suspending;
        const resumePromise = (needsResume ? targetCtx.resume() : Promise.resolve()).then(() => {
          if (ctx === targetCtx && wasCold) {
            warmAt = Math.max(warmAt, targetCtx.currentTime + COLD_PREROLL_SEC);
          }
        });

        return Promise.all([loadBuffer(targetCtx, src, key), resumePromise])
          .then(([audioBuffer]) => {
            if (ctx !== targetCtx || targetCtx.state !== 'running') {
              finish();
              fallbackHtmlAudio(src, vol);
              return 'html-audio';
            }
            const source = targetCtx.createBufferSource();
            source.buffer = audioBuffer;
            const gain = targetCtx.createGain();
            gain.gain.value = vol;
            source.connect(gain);
            gain.connect(targetCtx.destination);
            activeSource = source;
            activeGain = gain;

            const now = targetCtx.currentTime;
            const startAt = Math.max(now, warmAt);
            const leadInSec = Math.max(0, startAt - now);
            source.onended = finish;
            safetyTimer = setTimeout(
              finish,
              Math.ceil((leadInSec + (audioBuffer.duration || 0) + 1) * 1000),
            );
            source.start(startAt);
            return wasCold ? 'webaudio-cold' : 'webaudio-warm';
          })
          .catch(() => {
            finish();
            fallbackHtmlAudio(src, vol);
            return 'html-audio';
          });
      },
      getDebugState() {
        return {
          state: ctx ? ctx.state : 'none',
          activeCount,
          cachedCount: decodedBuffers.size,
          warmAt,
        };
      },
    };
    globalThis[PLAYER_KEY] = player;
  }

  return player.play(SRC, VOL, KEY);
})()`
}
