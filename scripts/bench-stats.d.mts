export function round1(value: number): number
export function round2(value: number): number
export function percentile(values: readonly number[], p: number): number | null

export interface SampleSummary {
  count: number
  p50: number | null
  p95: number | null
  min: number | null
  max: number | null
}

export function summarizeSamples(values: readonly number[]): SampleSummary
export function computeLinearSlope(
  points: ReadonlyArray<{ x: number; y: number }>,
): number | null

export const HIGHER_IS_BETTER_METRICS: ReadonlySet<string>

export interface BaselineEntry {
  id?: string
  recordedAt?: string
  appVersion?: string
  platform: string
  arch: string
  metrics: Record<string, number>
}

export interface BaselineDocument {
  schemaVersion: number
  entries: BaselineEntry[]
}

export function findLatestBaselineEntry(
  baselineDoc: BaselineDocument | null | undefined,
  platform: string,
  arch: string,
): BaselineEntry | null

export interface MetricComparisonRow {
  metric: string
  previous: number | null
  current: number
  delta: number | null
  deltaPct: number | null
  status: 'ok' | 'warn' | 'new'
}

export interface MetricComparisonResult {
  rows: MetricComparisonRow[]
  warningCount: number
}

export function compareMetricMaps(
  currentMetrics: Record<string, number>,
  previousMetrics: Record<string, number> | null | undefined,
  options?: { warnThresholdPct?: number; minAbsDelta?: number },
): MetricComparisonResult

export function formatComparisonTable(
  comparison: MetricComparisonResult,
  baselineMeta?: {
    id?: string
    recordedAt?: string
    appVersion?: string
    platform?: string
    arch?: string
  } | null,
): string
