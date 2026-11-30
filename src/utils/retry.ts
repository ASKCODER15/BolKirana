export async function withExponentialRetry<T>(
  operation: () => Promise<T>,
  options: { maxRetries: number; baseDelayMs: number; signal?: AbortSignal },
): Promise<T> {
  let retries = 0;
  while (true) {
    if (options.signal?.aborted) throw options.signal.reason ?? new Error('Operation cancelled.');
    try {
      return await operation();
    } catch (error) {
      if (options.signal?.aborted || retries >= options.maxRetries) throw error;
      const delayMs = options.baseDelayMs * 2 ** retries++;
      await new Promise<void>((resolve, reject) => {
        const signal = options.signal;
        const cleanup = () => signal?.removeEventListener('abort', onAbort);
        const timer = setTimeout(() => { cleanup(); resolve(); }, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          cleanup();
          reject(signal?.reason ?? new Error('Operation cancelled.'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
}
