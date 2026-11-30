import { describe, expect, it, vi } from 'vitest'
import { retryAsync } from '@main/asyncRetry'

describe('retryAsync', () => {
  it('returns the first successful result after transient failures', async () => {
    let calls = 0
    const result = await retryAsync(
      async () => {
        calls += 1
        if (calls < 3) throw new Error(`fail-${calls}`)
        return 'ok'
      },
      { attempts: 3, delaysMs: [1] },
    )
    expect(result).toBe('ok')
    expect(calls).toBe(3)
  })

  it('rethrows the last error after exhausting attempts', async () => {
    const task = vi.fn(async () => {
      throw new Error('boom')
    })
    await expect(retryAsync(task, { attempts: 2, delaysMs: [1] })).rejects.toThrow('boom')
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('reports each failed attempt with its index', async () => {
    const onError = vi.fn()
    await expect(
      retryAsync(
        async () => {
          throw new Error('nope')
        },
        { attempts: 2, delaysMs: [1], onError },
      ),
    ).rejects.toThrow('nope')
    expect(onError.mock.calls.map((call) => call[1])).toEqual([1, 2])
  })
})
