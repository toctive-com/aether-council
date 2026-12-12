import type { CouncilEventType, EventOfType, EventPayload } from '../events/protocol.js';

export interface EventFactory {
  /** Builds the next event with an auto-incremented `seq` and a strictly increasing timestamp. */
  emit<T extends CouncilEventType>(type: T, payload: EventPayload<T>): EventOfType<T>;
  /** Skips `n` sequence numbers, to simulate events lost in transit. */
  skip(n: number): void;
  readonly sessionId: string;
}

/** Test helper for building well-formed event streams (shared by shared, server and web tests). */
export function createEventFactory(
  sessionId = 'session-test',
  startMs = Date.UTC(2026, 11, 12, 10, 0, 0),
): EventFactory {
  let seq = 0;
  let clock = startMs;
  return {
    sessionId,
    emit(type, payload) {
      seq += 1;
      clock += 100;
      return { seq, sessionId, ts: new Date(clock).toISOString(), type, payload } as EventOfType<
        typeof type
      >;
    },
    skip(n) {
      seq += n;
    },
  };
}

/** Recursively freezes a value so tests catch any accidental mutation by the reducer. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}
