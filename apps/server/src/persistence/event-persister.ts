import type { CouncilEvent } from '@aether/shared';
import type { StoredSessionStatus } from './schema.js';
import type { SessionsRepository } from './sessions-repository.js';

export interface EventPersisterOptions {
  /** Flush when this many events are waiting. */
  maxBatch?: number;
  /** Flush at most this long after the first waiting event. */
  maxDelayMs?: number;
  onError?: (error: unknown) => void;
}

/**
 * Write-behind persistence for one session's events. Token streams produce many small
 * events, so writes are batched; batches are written strictly in order (one in flight),
 * and each batch also records the session status implied by its last lifecycle event.
 */
export class EventPersister {
  private pending: CouncilEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private chain: Promise<void> = Promise.resolve();
  private failed: Error | null = null;
  private readonly maxBatch: number;
  private readonly maxDelayMs: number;

  constructor(
    private readonly sessionId: string,
    private readonly repository: SessionsRepository,
    private readonly options: EventPersisterOptions = {},
  ) {
    this.maxBatch = options.maxBatch ?? 100;
    this.maxDelayMs = options.maxDelayMs ?? 50;
  }

  enqueue(event: CouncilEvent): void {
    if (this.failed !== null) return; // the log is already broken; stop writing a partial tail
    this.pending.push(event);
    if (this.pending.length >= this.maxBatch) this.flushInBackground();
    else this.timer ??= setTimeout(() => this.flushInBackground(), this.maxDelayMs);
  }

  /** Background flushes report failures through `onError`; the rejection must not go unhandled. */
  private flushInBackground(): void {
    this.flush().catch(() => undefined);
  }

  /** Writes everything enqueued so far. Resolves when it is durable; rejects on a write failure. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const batch = this.pending;
    this.pending = [];
    if (batch.length > 0) {
      this.chain = this.chain.then(async () => {
        if (this.failed !== null) return;
        try {
          await this.repository.appendEvents(this.sessionId, batch, statusAfter(batch));
        } catch (error) {
          this.failed =
            error instanceof Error
              ? error
              : new Error('Persisting events failed', { cause: error });
          this.options.onError?.(this.failed);
        }
      });
    }
    return this.chain.then(() => {
      if (this.failed !== null) throw this.failed;
    });
  }
}

/** Status implied by the newest lifecycle event in a batch, if any. */
export function statusAfter(events: readonly CouncilEvent[]): StoredSessionStatus | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i]!;
    if (e.type === 'session:completed') return 'closed';
    if (e.type === 'session:error' && !e.payload.recoverable) return 'closed';
    if (e.type === 'session:phase')
      return e.payload.phase === 'awaiting_user' || e.payload.phase === 'spotlight'
        ? 'awaiting_user'
        : 'running';
  }
  return undefined;
}
