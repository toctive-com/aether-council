/**
 * Slows password guessing: after `maxFailures` failed logins inside `windowMs` for one key
 * (an IP or an email), further attempts for that key are refused until the window passes.
 * In memory, so it resets on restart and is per instance — enough for a single-instance
 * deploy; a multi-instance deploy would move this to Postgres or Redis.
 */
export interface LoginThrottleOptions {
  maxFailures: number;
  windowMs: number;
  /** Entries kept at most; the oldest are dropped first so the map cannot grow unbounded. */
  maxKeys?: number;
  now?: () => number;
}

interface Entry {
  failures: number;
  windowStart: number;
}

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly maxKeys: number;

  constructor(private readonly options: LoginThrottleOptions) {
    this.now = options.now ?? Date.now;
    this.maxKeys = options.maxKeys ?? 10_000;
  }

  /** Milliseconds until the key may try again, or 0 when it may try now. */
  retryAfterMs(key: string): number {
    const entry = this.live(key);
    if (!entry || entry.failures < this.options.maxFailures) return 0;
    return entry.windowStart + this.options.windowMs - this.now();
  }

  /**
   * Admits an attempt for every key, or none: returns the milliseconds to wait when any key is
   * blocked, otherwise counts the attempt against each key at once and returns 0. Counting
   * before the (slow) password check means a burst of parallel guesses cannot all slip in
   * ahead of the first recorded failure; call `forgive` for a key when the attempt succeeds.
   */
  admit(keys: readonly string[]): number {
    const wait = Math.max(0, ...keys.map((key) => this.retryAfterMs(key)));
    if (wait > 0) return wait;
    for (const key of keys) this.recordFailure(key);
    return 0;
  }

  /** Takes back one counted attempt (one that `admit` counted and that succeeded). */
  forgive(key: string): void {
    const entry = this.live(key);
    if (!entry) return;
    entry.failures -= 1;
    if (entry.failures <= 0) this.entries.delete(key);
  }

  recordFailure(key: string): void {
    const entry = this.live(key);
    if (entry) {
      entry.failures += 1;
      return;
    }
    if (this.entries.size >= this.maxKeys) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, { failures: 1, windowStart: this.now() });
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private live(key: string): Entry | undefined {
    const entry = this.entries.get(key);
    if (entry && this.now() - entry.windowStart >= this.options.windowMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }
}
