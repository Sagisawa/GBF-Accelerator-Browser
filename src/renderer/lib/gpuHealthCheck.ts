import { isPlaceholderZeroGpuDevice } from '@shared/gpuStatus'
import type {
  GpuStatusDevice,
  GpuStatusQueryOptions,
  GpuStatusSnapshot,
} from '@shared/types'
import type { HealthCheckItem } from './healthCheck'

export interface EvaluateGpuHealthParams {
  gpuStatus?: GpuStatusSnapshot | null
  gpuStatusError?: boolean
}

const SOFTWARE_RENDERER_RULES: ReadonlyArray<{ readonly pattern: RegExp; readonly label: string }> =
  [
    { pattern: /swiftshader/i, label: 'SwiftShader' },
    {
      pattern: /microsoft basic render driver|\bbasic render driver\b/i,
      label: 'Microsoft Basic Render Driver',
    },
    { pattern: /\bllvmpipe\b/i, label: 'llvmpipe' },
    { pattern: /\bsoftpipe\b/i, label: 'softpipe' },
    { pattern: /\bswangle\b/i, label: 'SwANGLE' },
  ]

const SOFTWARE_IMPL_PARTS_RE = /(?:angle=swiftshader|angle=d3d11-warp|gl=none|gl=swiftshader)/i
const BARE_ANGLE_VENDOR_RE = /^(?:nvidia|amd|ati|intel|apple|google|qualcomm|microsoft|arm)$/i
const BARE_ANGLE_BACKEND_RE =
  /^(?:d3d\d+.*|direct3d\d*.*|opengl.*|vulkan.*|metal.*|unspecified version)$/i
const MAX_GPU_LABEL_LENGTH = 80

const PCI_VENDOR_NAMES: Readonly<Record<number, string>> = {
  0x10de: 'NVIDIA',
  0x1002: 'AMD',
  0x1022: 'AMD',
  0x8086: 'Intel',
  0x106b: 'Apple',
  0x5143: 'Qualcomm',
  0x4d4f: 'Qualcomm',
}

function getValidGpuDevices(snapshot: GpuStatusSnapshot): GpuStatusDevice[] {
  return (snapshot.devices ?? []).filter((d) => !isPlaceholderZeroGpuDevice(d))
}

function identifyKnownSoftwareRendererName(text: string): string | null {
  for (const rule of SOFTWARE_RENDERER_RULES) {
    if (rule.pattern.test(text)) {
      return rule.label
    }
  }
  return null
}

function isMicrosoftWarpDevice(device: GpuStatusDevice): boolean {
  return device.vendorId === 0x1414 && device.deviceId === 0x008c
}

function isSoftwareGpuDevice(device: GpuStatusDevice): boolean {
  if (isMicrosoftWarpDevice(device)) return true
  if (
    typeof device.driverVendor === 'string' &&
    identifyKnownSoftwareRendererName(device.driverVendor) !== null
  ) {
    return true
  }
  if (
    typeof device.deviceString === 'string' &&
    identifyKnownSoftwareRendererName(device.deviceString) !== null
  ) {
    return true
  }
  return false
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '(') {
      depth += 1
    } else if (ch === ')' && depth > 0) {
      depth -= 1
    } else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(text.slice(start).trim())
  return parts.filter(Boolean)
}

function cleanGpuDeviceName(raw: string): string | null {
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (!collapsed) return null
  const knownSoftware = identifyKnownSoftwareRendererName(collapsed)
  if (knownSoftware) return knownSoftware
  const cleaned = collapsed
    .replace(/^ANGLE\s+\w+\s+Renderer\s*:\s*/i, '')
    .replace(/\s*\(0x[0-9a-f]+\)/gi, '')
    .replace(
      /\s+(?:Direct3D\d*|D3D\d+|OpenGL(?:\s+ES)?|Vulkan|Metal|vs_\d+_\d+|ps_\d+_\d+)\b.*$/i,
      '',
    )
    .replace(/\s+/g, ' ')
    .replace(/[\s,/-]+$/g, '')
    .trim()
  return cleaned ? cleaned.slice(0, MAX_GPU_LABEL_LENGTH) : null
}

function parseAngleRendererLabel(raw: string): string | null {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return null
  const knownSoftware = identifyKnownSoftwareRendererName(text)
  if (knownSoftware) return knownSoftware

  let candidate = text
  if (/^ANGLE\s*\(/i.test(text) && text.endsWith(')')) {
    const openIdx = text.indexOf('(')
    const inner = text.slice(openIdx + 1, -1).trim()
    const parts = splitTopLevelCommas(inner)
    if (parts.length >= 3) {
      candidate = parts[1]
    } else if (parts.length === 2) {
      candidate =
        BARE_ANGLE_VENDOR_RE.test(parts[0]) && !BARE_ANGLE_BACKEND_RE.test(parts[1])
          ? parts[1]
          : parts[0]
    } else if (parts.length === 1) {
      candidate = parts[0]
    }
  }
  return cleanGpuDeviceName(candidate)
}

function mapPciVendorLabel(device: GpuStatusDevice): string | null {
  if (typeof device.vendorId !== 'number') return null
  if (device.vendorId === 0x1414) {
    return device.deviceId === 0x008c ? 'Microsoft Basic Render Driver' : 'Microsoft'
  }
  return PCI_VENDOR_NAMES[device.vendorId] ?? null
}

function resolveGpuRendererLabel(
  snapshot: GpuStatusSnapshot,
  validDevices: ReadonlyArray<GpuStatusDevice>,
): string | null {
  const activeDevice = validDevices.find((d) => d.active === true)

  if (activeDevice?.deviceString && !/^ANGLE\s*\(/i.test(activeDevice.deviceString)) {
    const direct = cleanGpuDeviceName(activeDevice.deviceString)
    if (direct) return direct
  }

  if (snapshot.glRenderer) {
    const parsed = parseAngleRendererLabel(snapshot.glRenderer)
    if (parsed) return parsed
  }

  if (activeDevice?.deviceString) {
    const fromActiveAngle = parseAngleRendererLabel(activeDevice.deviceString)
    if (fromActiveAngle) return fromActiveAngle
  }

  // Fallback when `getGPUInfo('basic')` returns devices with `active: false` on all entries.
  const fallbackDevice =
    activeDevice ?? validDevices.find((d) => !isSoftwareGpuDevice(d)) ?? validDevices[0]
  if (!fallbackDevice) return null

  if (fallbackDevice.deviceString) {
    const parsed = parseAngleRendererLabel(fallbackDevice.deviceString)
    if (parsed) return parsed
  }
  const vendorLabel = mapPciVendorLabel(fallbackDevice)
  if (vendorLabel) return vendorLabel
  if (fallbackDevice.driverVendor) {
    return fallbackDevice.driverVendor.trim().slice(0, MAX_GPU_LABEL_LENGTH) || null
  }
  return null
}

export function formatGpuRendererLabel(
  snapshot: GpuStatusSnapshot | null | undefined,
): string | null {
  if (!snapshot) return null
  return resolveGpuRendererLabel(snapshot, getValidGpuDevices(snapshot))
}

function isSoftwareRenderingDetected(
  snapshot: GpuStatusSnapshot,
  validDevices: ReadonlyArray<GpuStatusDevice>,
): boolean {
  if (snapshot.glRenderer && identifyKnownSoftwareRendererName(snapshot.glRenderer) !== null) {
    return true
  }
  if (
    snapshot.infoLevel === 'complete' &&
    snapshot.glImplementationParts &&
    SOFTWARE_IMPL_PARTS_RE.test(snapshot.glImplementationParts)
  ) {
    return true
  }
  if (validDevices.length === 0) return false
  const activeDevices = validDevices.filter((d) => d.active === true)
  if (activeDevices.length > 0) {
    return activeDevices.some(isSoftwareGpuDevice)
  }
  // When no device is marked active (e.g. `basic` fallback), only flag software rendering if
  // every known adapter is software; avoids false positives from Windows' inactive WARP adapter.
  return validDevices.every(isSoftwareGpuDevice)
}

function isGpuFeatureEnabled(status: string | undefined): boolean {
  return typeof status === 'string' && status.startsWith('enabled')
}

function isGpuFeatureDegraded(status: string | undefined): boolean {
  return typeof status === 'string' && status.trim().length > 0 && !status.startsWith('enabled')
}

export function evaluateGpuHealth(params: EvaluateGpuHealthParams): HealthCheckItem {
  const { gpuStatus, gpuStatusError = false } = params

  if (gpuStatus == null) {
    if (gpuStatusError) {
      return {
        id: 'gpu',
        status: 'warn',
        titleKey: 'accelerator.healthCheck.gpuTitle',
        detailKey: 'accelerator.healthCheck.gpuUnavailable',
        fixActionId: 'refresh-gpu',
        fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
      }
    }
    return {
      id: 'gpu',
      status: 'pending',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: 'accelerator.healthCheck.gpuPending',
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixCheckGpu',
    }
  }

  // Ignore pre-init `getGPUFeatureStatus()` flags when `gpu-info-update` has not fired yet
  // and `'complete'` did not resolve, preventing false software warnings on early `'basic'` fallbacks.
  const featureStatus = gpuStatus.featureStatusReady ? gpuStatus.featureStatus : null
  const compositingStatus = featureStatus?.gpu_compositing
  const validDevices = getValidGpuDevices(gpuStatus)
  const rendererLabel = resolveGpuRendererLabel(gpuStatus, validDevices)
  const fullSoftwareFallback =
    isGpuFeatureDegraded(compositingStatus) ||
    isSoftwareRenderingDetected(gpuStatus, validDevices) ||
    (gpuStatus.gpuInfoUnavailable && !isGpuFeatureEnabled(compositingStatus))

  // Intentionally checks `2d_canvas` (GBF CreateJS battle animations) and `webgl`; omits
  // `rasterization` to avoid noisy false warnings on older driver blocklists.
  const degradedPipelines: string[] = []
  if (isGpuFeatureDegraded(featureStatus?.['2d_canvas'])) {
    degradedPipelines.push('2D Canvas')
  }
  if (isGpuFeatureDegraded(featureStatus?.webgl)) {
    degradedPipelines.push('WebGL')
  }

  const unacknowledgedCrashCount = Math.max(
    0,
    gpuStatus.gpuProcessCrashCount - Math.max(0, gpuStatus.acknowledgedCrashCount),
  )

  if (fullSoftwareFallback) {
    const softwareRendererLabel = rendererLabel
      ? identifyKnownSoftwareRendererName(rendererLabel)
      : null
    return {
      id: 'gpu',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: softwareRendererLabel
        ? 'accelerator.healthCheck.gpuSoftwareWithRenderer'
        : 'accelerator.healthCheck.gpuSoftware',
      detailParams: softwareRendererLabel ? { renderer: softwareRendererLabel } : undefined,
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
    }
  }

  if (degradedPipelines.length > 0) {
    const features = degradedPipelines.join(' / ')
    return {
      id: 'gpu',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: rendererLabel
        ? 'accelerator.healthCheck.gpuPartialWithRenderer'
        : 'accelerator.healthCheck.gpuPartial',
      detailParams: rendererLabel ? { features, renderer: rendererLabel } : { features },
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
    }
  }

  if (gpuStatus.infoLevel === 'basic') {
    // `'basic'` only enumerates OS adapters without confirming the active GL backend, so
    // SwiftShader (whose featureStatus can report all `enabled`) must never slip through as `pass`.
    return {
      id: 'gpu',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: rendererLabel
        ? 'accelerator.healthCheck.gpuBasicOnlyWithRenderer'
        : 'accelerator.healthCheck.gpuBasicOnly',
      detailParams: rendererLabel ? { renderer: rendererLabel } : undefined,
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
    }
  }

  if (gpuStatus.infoLevel !== 'complete' || !isGpuFeatureEnabled(compositingStatus)) {
    return {
      id: 'gpu',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: 'accelerator.healthCheck.gpuUnavailable',
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
    }
  }

  if (unacknowledgedCrashCount > 0) {
    return {
      id: 'gpu',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: rendererLabel
        ? 'accelerator.healthCheck.gpuCrashedWithRenderer'
        : 'accelerator.healthCheck.gpuCrashed',
      detailParams: rendererLabel
        ? { count: gpuStatus.gpuProcessCrashCount, renderer: rendererLabel }
        : { count: gpuStatus.gpuProcessCrashCount },
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
    }
  }

  if (gpuStatusError) {
    return {
      id: 'gpu',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.gpuTitle',
      detailKey: 'accelerator.healthCheck.gpuUnavailable',
      fixActionId: 'refresh-gpu',
      fixLabelKey: 'accelerator.healthCheck.fixRecheckGpu',
    }
  }

  return {
    id: 'gpu',
    status: 'pass',
    titleKey: 'accelerator.healthCheck.gpuTitle',
    detailKey: rendererLabel
      ? 'accelerator.healthCheck.gpuHealthyWithRenderer'
      : 'accelerator.healthCheck.gpuHealthy',
    detailParams: rendererLabel ? { renderer: rendererLabel } : undefined,
  }
}

/**
 * Checks whether a GPU snapshot confirms healthy hardware rendering once historical
 * crash counts are acknowledged (used to gate crash recovery acknowledgment).
 */
export function isGpuSnapshotHealthyForCrashAck(snapshot: GpuStatusSnapshot): boolean {
  return (
    evaluateGpuHealth({
      gpuStatus: {
        ...snapshot,
        acknowledgedCrashCount: snapshot.gpuProcessCrashCount,
      },
      gpuStatusError: false,
    }).status === 'pass'
  )
}

/**
 * Runs a forced GPU recheck and, if the latest snapshot confirms healthy hardware rendering
 * after previous GPU process crashes, persists the acknowledgment in the main process.
 */
export async function recheckGpuStatusWithCrashAck(
  fetchGpuStatus: (options?: GpuStatusQueryOptions) => Promise<GpuStatusSnapshot | null>,
): Promise<GpuStatusSnapshot | null> {
  const latest = await fetchGpuStatus({ force: true })
  if (!latest) return null
  if (
    latest.gpuProcessCrashCount > latest.acknowledgedCrashCount &&
    isGpuSnapshotHealthyForCrashAck(latest)
  ) {
    const acked = await fetchGpuStatus({ acknowledgeCrashCount: latest.gpuProcessCrashCount })
    return acked ?? latest
  }
  return latest
}
