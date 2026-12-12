import { MAX_SPEED, MIN_SPEED } from '@aether/shared';
import { abortError, type Clock } from './clock.js';

export interface Pacing {
  readonly speed: number;
  readonly paused: boolean;
}

/**
 * Server-side presentation clock (PLAN D7). The orchestrator calls `beat()` before every
 * observable unit of work (a sub-agent result, a speaking turn), `delay()` for pacing
 * inside a unit (token drip), and `whenRunnable()` before starting engine work.
 *
 * While paused, `step()` grants one credit; exactly one `beat()` consumes it, and the
 * delays inside that stepped beat run until the next `beat()` call pauses again. Because
 * engine calls wait in `whenRunnable()`, pausing really stops LLM spend.
 */
export class BeatGate {
  private paused: boolean;
  private credits = 0;
  private inSteppedBeat = false;
  private currentSpeed: number;
  private readonly waiters = new Set<() => void>();

  constructor(
    private readonly clock: Clock,
    initial: Partial<Pacing> = {},
    private readonly onChange: (pacing: Pacing) => void = () => {},
  ) {
    this.currentSpeed = clampSpeed(initial.speed ?? 1);
    this.paused = initial.paused ?? false;
  }

  get pacing(): Pacing {
    return { speed: this.currentSpeed, paused: this.paused };
  }

  setSpeed(speed: number): void {
    const next = clampSpeed(speed);
    if (next === this.currentSpeed) return;
    this.currentSpeed = next;
    this.onChange(this.pacing);
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.inSteppedBeat = false;
    this.onChange(this.pacing);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.credits = 0;
    this.inSteppedBeat = false;
    this.onChange(this.pacing);
    this.release();
  }

  /** Releases exactly one beat while paused. No-op while running. */
  step(): void {
    if (!this.paused) return;
    this.credits += 1;
    this.release();
  }

  /** Waits until the next beat may start; while paused, consumes one step credit. */
  async beat(signal?: AbortSignal): Promise<void> {
    this.inSteppedBeat = false;
    while (this.paused && this.credits === 0) await this.wait(signal);
    if (this.paused) {
      this.credits -= 1;
      this.inSteppedBeat = true;
    }
  }

  /** Waits while paused, unless a stepped beat is in progress. Use before engine calls. */
  async whenRunnable(signal?: AbortSignal): Promise<void> {
    while (this.paused && !this.inSteppedBeat && this.credits === 0) await this.wait(signal);
  }

  /** Pacing delay inside a beat, scaled by speed; waits out any pause first. */
  async delay(ms: number, signal?: AbortSignal): Promise<void> {
    while (this.paused && !this.inSteppedBeat) await this.wait(signal);
    await this.clock.sleep(ms / this.currentSpeed, signal);
  }

  private wait(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolve, reject) => {
      const done = () => {
        signal?.removeEventListener('abort', onAbort);
        this.waiters.delete(done);
        resolve();
      };
      const onAbort = () => {
        this.waiters.delete(done);
        reject(abortError(signal!));
      };
      this.waiters.add(done);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private release(): void {
    for (const waiter of [...this.waiters]) waiter();
  }
}

function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) throw new RangeError(`Speed must be a finite number, got ${speed}`);
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
}
