/**
 * Formats a byte count into a compact human-readable string (e.g. `1.4 MB`).
 */
export function formatDownloadBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIdx = 0
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024
    unitIdx += 1
  }
  const decimals = unitIdx === 0 ? 0 : value >= 100 ? 0 : 1
  return `${value.toFixed(decimals)} ${units[unitIdx]}`
}

/**
 * Computes download percentage in [0, 100], or `null` when totalBytes is unknown.
 */
export function computeDownloadPercent(receivedBytes: number, totalBytes: number): number | null {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null
  if (!Number.isFinite(receivedBytes) || receivedBytes <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((receivedBytes / totalBytes) * 100)))
}
