import type { GpuStatusDevice } from './types'

/**
 * Pure GPU metadata sanitization helpers shared by main and renderer without importing Electron.
 */
export function sanitizeGpuScalarString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned) return undefined
  return cleaned.slice(0, maxLength)
}

export function isPlaceholderZeroGpuDevice(device: GpuStatusDevice): boolean {
  return (
    !device.active &&
    !device.deviceString &&
    !device.driverVendor &&
    !device.driverVersion &&
    (device.vendorId === undefined || device.vendorId === 0) &&
    (device.deviceId === undefined || device.deviceId === 0)
  )
}
