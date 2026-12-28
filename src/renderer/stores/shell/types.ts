import type { LogEntry } from '@shared/types'

export type ShellLogEntry = LogEntry & { readonly _seq: number }

export interface GoTelemetrySummary {
  enabled?: boolean
  total_requests?: number
  reused_connections?: number
  new_connections?: number
  reuse_rate_percent?: number
  retry_count?: number
  percentiles?: {
    p50_ms?: number
    p95_ms?: number
    p99_ms?: number
    avg_ms?: number
    samples?: number
  }
}

export interface GoAuditProgress {
  scanned?: number
  healthy?: number
  corrupted?: number
}

export interface GoSlimProgress {
  current_idx?: number
  total_dirs?: number
  deleted_files?: number
  freed_bytes?: number
}

export interface GoLastSlimResult {
  status?: string
  cancelled?: boolean
  deleted_dirs?: number
  freed_bytes?: number
}

export interface GoCacheTaskStatus {
  is_auditing?: boolean
  is_slimming?: boolean
  is_scanning?: boolean
  is_clearing_category?: boolean
  is_boosting?: boolean
  active_task_id?: string | number
  audit_progress?: GoAuditProgress | null
  last_audit_result?: GoAuditProgress | null
  slim_progress?: GoSlimProgress | null
  last_slim_result?: GoLastSlimResult | null
}

export interface CacheFeedback {
  tone: 'emerald' | 'sky' | 'amber' | 'rose'
  text: string
}

export type MigrateStandardMode = 'migrate' | 'switch_only' | 'overwrite'

export interface MigrateStandardResult {
  ok: boolean
  newDir?: string
  conflict?: boolean
  targetDir?: string
  backupDir?: string
  error?: string
}

export interface GoRuntimeStatus {
  version?: string
  managed?: boolean
  platform?: string
  proxy_running?: boolean
  listen_port?: number
  control_port?: number
  upstream_proxy?: string
  direct_mode?: boolean
  uptime_seconds?: number
  is_auditing?: boolean
  is_slimming?: boolean
  is_auditing_cache?: boolean
  is_slimming_cache?: boolean
  is_boosting_cache?: boolean
  active_task_id?: string | number
  requests?: {
    total_apis?: number
    total_assets?: number
    total_hits?: number
    ram_hits?: number
    disk_hits?: number
    cache_misses?: number
    prefetch_requests?: number
    prefetch_reused?: number
    api_retries?: number
  }
  cache?: {
    ram_items?: number
    ram_mb?: number
    cache_dir?: string
    is_standard_dir?: boolean
  }
  telemetry?: GoTelemetrySummary
  last_error?: string
}

export interface GoConfig {
  upstream_proxy: string
  direct_mode: boolean
  cache_dir: string
  enable_ram_cache: boolean
  ram_cache_max_mb: number
  enable_prefetch: boolean
  enable_ram_warmup?: boolean
  ram_warmup_max_items?: number
  shimakaze_mode: boolean
  verify_upstream_tls: boolean
}

export interface UpstreamCandidate {
  url: string
  name: string
}

export interface UpstreamDetectResult {
  ok: boolean
  found: boolean
  primary: string
  candidates: UpstreamCandidate[]
  error?: string
}

export interface LatencyTestResult {
  ok: boolean
  target?: string
  route_desc?: string
  cold_ms?: number
  warm_min_ms?: number
  warm_mid_ms?: number
  warm_max_ms?: number
  warm_samples?: number[]
  error?: string
}

export function formatByteSize(bytes: number): string {
  const safe = typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  if (safe < 1024) return `${safe} B`
  const kb = safe / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

