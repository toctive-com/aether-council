import type { ServerResponse } from 'node:http';
import type { CouncilEvent } from '@aether/shared';

/** One protocol event as an SSE frame; `id` is the seq so browsers resume with Last-Event-ID. */
export function formatEventFrame(event: CouncilEvent): string {
  return `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** Sent once the stream has nothing more to deliver, so clients close instead of reconnecting. */
export const END_FRAME = 'event: end\ndata: {}\n\n';

/**
 * Writes SSE frames to a raw response with backpressure: while the socket buffer is full,
 * frames queue in memory and drain in order on `drain`.
 */
export class SseConnection {
  private readonly queue: string[] = [];
  private waitingForDrain = false;
  private closed = false;

  constructor(private readonly res: ServerResponse) {
    res.on('drain', () => {
      this.waitingForDrain = false;
      this.pump();
    });
    res.on('close', () => {
      this.closed = true;
      this.queue.length = 0;
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Frames waiting for the socket; exposed for tests and slow-client limits. */
  get backlog(): number {
    return this.queue.length;
  }

  write(frame: string): void {
    if (this.closed) return;
    this.queue.push(frame);
    this.pump();
  }

  comment(text: string): void {
    this.write(`: ${text}\n\n`);
  }

  end(): void {
    if (this.closed) return;
    this.closed = true;
    this.res.end(this.queue.splice(0).join(''));
  }

  private pump(): void {
    while (!this.waitingForDrain && !this.closed && this.queue.length > 0) {
      const ok = this.res.write(this.queue.shift()!);
      if (!ok) this.waitingForDrain = true;
    }
  }
}
