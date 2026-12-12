/** Time source for the orchestrator. Injected so tests run instantly and deterministically. */
export interface Clock {
  /** Current time as an ISO-8601 string (event timestamps). */
  now(): string;
  /** Resolves after `ms`, or rejects with the signal's reason when aborted. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** The signal's reason as an Error, so rejections always carry a stack and a message. */
export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  const message = typeof reason === 'string' ? reason : 'The operation was aborted';
  return new DOMException(message, 'AbortError');
}

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
  sleep(ms, signal) {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortError(signal!));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  },
};

/**
 * Clock for tests and instant replays: sleeps resolve immediately and time advances by a
 * fixed step per reading, so timestamps stay strictly increasing and reproducible.
 */
export function createInstantClock(startMs = Date.UTC(2026, 11, 12, 10), stepMs = 10): Clock {
  let t = startMs;
  return {
    now() {
      t += stepMs;
      return new Date(t).toISOString();
    },
    sleep(_ms, signal) {
      return signal?.aborted ? Promise.reject(abortError(signal)) : Promise.resolve();
    },
  };
}
