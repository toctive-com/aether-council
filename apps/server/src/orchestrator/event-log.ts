import {
  CouncilEventSchema,
  applyEvent,
  type CouncilEvent,
  type CouncilEventType,
  type EventOfType,
  type EventPayload,
  type SessionView,
} from '@aether/shared';
import type { Clock } from './clock.js';

export type EventListener = (event: CouncilEvent) => void;

/**
 * Append-only event log for one session. Assigns `seq` and `ts`, validates every event
 * against the protocol (a malformed event is an orchestrator bug and throws), and keeps
 * the reduced view current so the orchestrator decides from the same state the UI shows.
 */
export class SessionEventLog {
  private readonly events: CouncilEvent[] = [];
  private readonly listeners = new Set<EventListener>();
  private currentView: SessionView | null = null;

  constructor(
    readonly sessionId: string,
    private readonly clock: Clock,
  ) {}

  append<T extends CouncilEventType>(type: T, payload: EventPayload<T>): EventOfType<T> {
    const candidate = {
      seq: this.events.length + 1,
      sessionId: this.sessionId,
      ts: this.clock.now(),
      type,
      payload,
    };
    const event = CouncilEventSchema.parse(candidate) as EventOfType<T>;
    this.currentView = applyEvent(this.currentView, event);
    this.events.push(event);
    for (const listener of this.listeners) listener(event);
    return event;
  }

  /** Current reduced view. Throws before `session:started`. */
  get view(): SessionView {
    if (!this.currentView) throw new Error('Session has not started');
    return this.currentView;
  }

  get length(): number {
    return this.events.length;
  }

  /** Events with `seq > afterSeq`, for SSE replay. */
  since(afterSeq = 0): readonly CouncilEvent[] {
    return this.events.slice(Math.max(0, afterSeq));
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
