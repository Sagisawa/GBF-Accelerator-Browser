import { describe, expect, it, vi } from 'vitest'
import {
  inspectElementDetached,
  type InspectableWebContents,
} from '../../src/main/window/devToolsInspect'

function createMockInspectable(options?: {
  destroyed?: boolean
  opened?: boolean
}): {
  wc: InspectableWebContents
  order: string[]
  openDevTools: ReturnType<typeof vi.fn>
  inspectElement: ReturnType<typeof vi.fn>
} {
  const order: string[] = []
  let opened = options?.opened ?? false
  const destroyed = options?.destroyed ?? false

  const openDevTools = vi.fn(() => {
    order.push('openDevTools')
    opened = true
  })
  const inspectElement = vi.fn(() => {
    order.push('inspectElement')
  })

  const wc: InspectableWebContents = {
    isDestroyed: () => destroyed,
    isDevToolsOpened: () => opened,
    openDevTools,
    inspectElement,
  }

  return { wc, order, openDevTools, inspectElement }
}

describe('inspectElementDetached', () => {
  it('opens DevTools in detach mode before calling inspectElement when closed', () => {
    const mock = createMockInspectable({ opened: false })

    const result = inspectElementDetached(mock.wc, 120, 240)

    expect(result).toBe(true)
    expect(mock.openDevTools).toHaveBeenCalledTimes(1)
    expect(mock.openDevTools).toHaveBeenCalledWith({ mode: 'detach' })
    expect(mock.inspectElement).toHaveBeenCalledTimes(1)
    expect(mock.inspectElement).toHaveBeenCalledWith(120, 240)
    expect(mock.order).toEqual(['openDevTools', 'inspectElement'])
  })

  it('calls inspectElement directly without reopening when DevTools is already open', () => {
    const mock = createMockInspectable({ opened: true })

    const result = inspectElementDetached(mock.wc, 45, 90)

    expect(result).toBe(true)
    expect(mock.openDevTools).not.toHaveBeenCalled()
    expect(mock.inspectElement).toHaveBeenCalledTimes(1)
    expect(mock.inspectElement).toHaveBeenCalledWith(45, 90)
    expect(mock.order).toEqual(['inspectElement'])
  })

  it('returns false without calling DevTools APIs when webContents is missing or destroyed', () => {
    expect(inspectElementDetached(null, 10, 20)).toBe(false)
    expect(inspectElementDetached(undefined, 10, 20)).toBe(false)

    const destroyed = createMockInspectable({ destroyed: true, opened: false })
    expect(inspectElementDetached(destroyed.wc, 10, 20)).toBe(false)
    expect(destroyed.openDevTools).not.toHaveBeenCalled()
    expect(destroyed.inspectElement).not.toHaveBeenCalled()
  })
})
