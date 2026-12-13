import { CouncilEventSchema, type CouncilEvent } from '@aether/shared';
import { sessionStreamUrl } from './api';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'ended' | 'error';

export interface SessionStreamOptions {
  sessionId: string;
  /** Last seq the client already has; the server replays everything after it. */
  afterSeq: number;
  onEvents: (events: CouncilEvent[]) => void;
  onStatus: (status: StreamStatus, error?: string) => void;
  /** Test seams. */
  EventSourceImpl?: typeof EventSource;
  schedule?: (flush: () => void) => void;
}

export interface SessionStream {
  close(): void;
}

const nextFrame = (flush: () => void) =>
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(flush)
    : setTimeout(flush, 16);

/**
 * Subscribes to a session's SSE stream. Events are validated against the protocol and
 * delivered in batches (one per animation frame), so a token flood causes one render per
 * frame. The browser's EventSource reconnects with Last-Event-ID on its own; the server's
 * final `end` event closes the stream for good.
 */
export function openSessionStream(options: SessionStreamOptions): SessionStream {
  const Source = options.EventSourceImpl ?? EventSource;
  const schedule = options.schedule ?? nextFrame;
  // Credentials: sessions are private, and in development the API is on another origin.
  const source = new Source(sessionStreamUrl(options.sessionId, options.afterSeq), {
    withCredentials: true,
  });
  let buffer: CouncilEvent[] = [];
  let scheduled = false;
  let closed = false;

  const flush = () => {
    scheduled = false;
    if (buffer.length === 0 || closed) return;
    const batch = buffer;
    buffer = [];
    options.onEvents(batch);
  };

  options.onStatus('connecting');
  source.onopen = () => options.onStatus('live');
  source.onmessage = (message: MessageEvent<string>) => {
    let parsed: CouncilEvent;
    try {
      parsed = CouncilEventSchema.parse(JSON.parse(message.data));
    } catch {
      options.onStatus(
        'error',
        'The server sent an event this client does not understand. Reload the page.',
      );
      close();
      return;
    }
    buffer.push(parsed);
    if (!scheduled) {
      scheduled = true;
      schedule(flush);
    }
  };
  source.addEventListener('end', () => {
    flush();
    options.onStatus('ended');
    close();
  });
  source.onerror = () => {
    if (closed) return;
    if (source.readyState === Source.CLOSED) {
      options.onStatus('error', 'Lost the connection to the council server.');
      close();
    } else {
      options.onStatus('reconnecting');
    }
  };

  function close() {
    if (closed) return;
    flush();
    closed = true;
    source.close();
  }

  return { close };
}
