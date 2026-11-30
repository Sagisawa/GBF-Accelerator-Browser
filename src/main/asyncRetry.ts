export interface RetryOptions {
  attempts?: number
  delaysMs?: number[]
  onError?: (error: unknown, attempt: number) => void
}

const DEFAULT_DELAYS = [300, 900, 1800]

/** Retries an async task with a short backoff; rethrows the last error. */
export async function retryAsync<T>(task: () => Promise<T>, options?: RetryOptions): Promise<T> {
  const attempts = Math.max(1, options?.attempts ?? 3)
  const delays = options?.delaysMs?.length ? options.delaysMs : DEFAULT_DELAYS
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      lastError = error
      options?.onError?.(error, attempt)
      if (attempt < attempts) {
        const delay = delays[Math.min(attempt - 1, delays.length - 1)]
        await new Promise<void>((resolve) => setTimeout(resolve, delay))
      }
    }
  }
  throw lastError
}
