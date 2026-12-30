/**
 * Pure statistical & baseline comparison utilities shared by
 * `scripts/bench-runtime.mjs` and `scripts/e2e-soak.mjs`.
 */

export function round1(value) {
  return Number(value.toFixed(1))
}

export function round2(value) {
  return Number(value.toFixed(2))
}

/**
 * Linearly interpolated percentile (`p` in [0, 100]) over a numeric sample list.
 * Returns `null` when no finite numbers are present.
 */
export function percentile(values, p) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (nums.length === 0) return null
  if (nums.length === 1) return round1(nums[0])
  const clampedP = Math.max(0, Math.min(100, p))
  const rank = (clampedP / 100) * (nums.length - 1)
  const low = Math.floor(rank)
  const high = Math.ceil(rank)
  if (low === high) return round1(nums[low])
  const weight = rank - low
  return round1(nums[low] * (1 - weight) + nums[high] * weight)
}

export function summarizeSamples(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (nums.length === 0) {
    return { count: 0, p50: null, p95: null, min: null, max: null }
  }
  return {
    count: nums.length,
    p50: percentile(nums, 50),
    p95: percentile(nums, 95),
    min: round1(nums[0]),
    max: round1(nums[nums.length - 1]),
  }
}

/**
 * Ordinary least-squares slope `dy / dx` for `(x, y)` series.
 * Returns `null` when fewer than 2 points exist or `x` has zero variance.
 */
export function computeLinearSlope(points) {
  const valid = points.filter(
    (pt) =>
      pt &&
      typeof pt.x === 'number' &&
      Number.isFinite(pt.x) &&
      typeof pt.y === 'number' &&
      Number.isFinite(pt.y),
  )
  if (valid.length < 2) return null
  const n = valid.length
  let sumX = 0
  let sumY = 0
  for (const pt of valid) {
    sumX += pt.x
    sumY += pt.y
  }
  const meanX = sumX / n
  const meanY = sumY / n
  let num = 0
  let den = 0
  for (const pt of valid) {
    const dx = pt.x - meanX
    num += dx * (pt.y - meanY)
    den += dx * dx
  }
  if (den === 0) return null
  return num / den
}

/**
 * Metrics where HIGHER values are better (e.g. speedup ratio, reclaimed MB).
 * All other metrics default to LOWER-is-better (latency ms, memory MB, wakeups).
 */
export const HIGHER_IS_BETTER_METRICS = new Set([
  'accel.ramSpeedupRatio',
  'accel.diskSpeedupRatio',
  'multiwindow.hibernateReclaimedMb',
  'multiwindow.hibernateReclaimedProcesses',
])

/**
 * Finds the most recent baseline entry matching `(platform, arch)`.
 */
export function findLatestBaselineEntry(baselineDoc, platform, arch) {
  const entries = Array.isArray(baselineDoc?.entries) ? baselineDoc.entries : []
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]
    if (entry && entry.platform === platform && entry.arch === arch) {
      return entry
    }
  }
  return null
}

/**
 * Compares flat numeric metric maps (`currentMetrics` vs `previousMetrics`).
 * Marks advisory regression warnings when a metric regresses by more than
 * `warnThresholdPct` (default 15%) and exceeds a small noise floor `minAbsDelta`.
 */
export function compareMetricMaps(
  currentMetrics,
  previousMetrics,
  options = {},
) {
  const warnThresholdPct = options.warnThresholdPct ?? 15
  const minAbsDelta = options.minAbsDelta ?? 10
  const keys = Array.from(
    new Set([...Object.keys(previousMetrics ?? {}), ...Object.keys(currentMetrics ?? {})]),
  )
  const rows = []
  let warningCount = 0

  for (const key of keys) {
    const curr = currentMetrics?.[key]
    const prev = previousMetrics?.[key]
    if (typeof curr !== 'number' || !Number.isFinite(curr)) continue
    if (typeof prev !== 'number' || !Number.isFinite(prev)) {
      rows.push({
        metric: key,
        previous: null,
        current: round2(curr),
        delta: null,
        deltaPct: null,
        status: 'new',
      })
      continue
    }

    const delta = round2(curr - prev)
    const deltaPct = prev === 0 ? null : round1(((curr - prev) / Math.abs(prev)) * 100)
    const higherIsBetter = HIGHER_IS_BETTER_METRICS.has(key)
    const regressed = higherIsBetter ? delta < 0 : delta > 0
    const absDelta = Math.abs(delta)
    const absPct = deltaPct !== null ? Math.abs(deltaPct) : 0
    const floor = key.endsWith('Ratio') ? 0.25 : minAbsDelta
    const warn = regressed && absDelta >= floor && absPct >= warnThresholdPct
    if (warn) warningCount += 1

    rows.push({
      metric: key,
      previous: round2(prev),
      current: round2(curr),
      delta,
      deltaPct,
      status: warn ? 'warn' : 'ok',
    })
  }

  return { rows, warningCount }
}

export function formatComparisonTable(comparison, baselineMeta = null) {
  const lines = []
  if (baselineMeta) {
    lines.push(
      `Baseline comparison vs ${baselineMeta.id ?? baselineMeta.appVersion ?? 'previous'} (${baselineMeta.recordedAt ?? 'unknown date'}, ${baselineMeta.platform}/${baselineMeta.arch}):`,
    )
  }
  const metricWidth = Math.max(26, ...comparison.rows.map((r) => r.metric.length))
  lines.push(
    `  ${'Metric'.padEnd(metricWidth)}  ${'Prev'.padStart(10)}  ${'Curr'.padStart(10)}  ${'Delta'.padStart(10)}  ${'Delta%'.padStart(9)}  Status`,
  )
  lines.push(`  ${'-'.repeat(metricWidth + 53)}`)
  for (const row of comparison.rows) {
    const prevText = row.previous === null ? '--' : String(row.previous)
    const currText = String(row.current)
    const deltaText =
      row.delta === null ? '--' : `${row.delta >= 0 ? '+' : ''}${row.delta}`
    const pctText =
      row.deltaPct === null ? '--' : `${row.deltaPct >= 0 ? '+' : ''}${row.deltaPct}%`
    const statusText = row.status === 'warn' ? 'WARN' : row.status === 'new' ? 'NEW' : 'OK'
    lines.push(
      `  ${row.metric.padEnd(metricWidth)}  ${prevText.padStart(10)}  ${currText.padStart(10)}  ${deltaText.padStart(10)}  ${pctText.padStart(9)}  ${statusText}`,
    )
  }
  return lines.join('\n')
}
