import type { LatencyTestResult } from '../stores/shellStore'

export type CandidateLatencyEntry =
  | { status: 'testing' }
  | { status: 'done'; result: LatencyTestResult }

export interface LatencySummary {
  ok: boolean
  warmMs: number | null
  coldMs: number | null
  primaryMs: number | null
  tone: 'green' | 'amber' | 'red'
}

export function summarizeLatencyResult(res: LatencyTestResult): LatencySummary {
  const samples = Array.isArray(res.warm_samples)
    ? res.warm_samples
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .map((v) => Math.round(v))
        .sort((a, b) => a - b)
    : []

  const warmMs =
    typeof res.warm_mid_ms === 'number' && Number.isFinite(res.warm_mid_ms)
      ? Math.round(res.warm_mid_ms)
      : samples.length > 0
        ? samples[Math.floor(samples.length / 2)]
        : typeof res.warm_min_ms === 'number' && Number.isFinite(res.warm_min_ms)
          ? Math.round(res.warm_min_ms)
          : null

  const coldMs =
    typeof res.cold_ms === 'number' && Number.isFinite(res.cold_ms)
      ? Math.round(res.cold_ms)
      : null

  const primaryMs = warmMs ?? coldMs
  const ok = Boolean(res.ok && !res.error && primaryMs !== null)

  let tone: 'green' | 'amber' | 'red' = 'red'
  if (ok && primaryMs !== null) {
    if (primaryMs <= 250) {
      tone = 'green'
    } else if (primaryMs <= 600) {
      tone = 'amber'
    }
  }

  return {
    ok,
    warmMs,
    coldMs,
    primaryMs,
    tone,
  }
}
