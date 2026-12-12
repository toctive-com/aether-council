import type { ServerResponse } from 'node:http';
import type { CouncilEvent } from '@aether/shared';

/** One protocol event as an SSE frame; `id` is the seq so browsers resume with Last-Event-ID. */
export function formatEventFrame(event: CouncilEvent): string {
  return `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** Sent once the stream has nothing more to deliver, so clients close instead of reconnecting. */
export const END_FRAME = 'event: end\ndata: {}\n\n';

/**
 * Most memory one connection may hold for a client that is not reading. Far above a full replay
 * of a 64-member session; a client this far behind is dropped and resumes with Last-Event-ID.
 */
export const DEFAULT_MAX_QUEUED_BYTES = 32 * 1024 * 1024;

/**
 * Writes SSE frames to a raw response with backpressure: while the socket buffer is full,
 * frames queue in memory and drain in order on `drain`. Past `maxQueuedBytes` the socket is
 * destroyed (no `end` frame), so the browser's EventSource reconnects from its last event.
 */
export class SseConnection {
  private readonly queue: string[] = [];
  private queuedBytes = 0;
  private waitingForDrain = false;
  private closed = false;

  constructor(
    private readonly res: ServerResponse,
    private readonly maxQueuedBytes = DEFAULT_MAX_QUEUED_BYTES,
  ) {
    res.on('drain', () => {
      this.waitingForDrain = false;
      this.pump();
    });
    res.on('close', () => {
      this.closed = true;
      this.clearQueue();
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Frames waiting for the socket; exposed for tests and slow-client limits. */
  get backlog(): number {
    return this.queue.length;
  }

  /** Bytes waiting for the socket. */
  get backlogBytes(): number {
    return this.queuedBytes;
  }

  write(frame: string): void {
    if (this.closed) return;
    this.queue.push(frame);
    this.queuedBytes += Buffer.byteLength(frame);
    if (this.queuedBytes > this.maxQueuedBytes) {
      this.closed = true;
      this.clearQueue();
      this.res.destroy();
      return;
    }
    this.pump();
  }

  comment(text: string): void {
    this.write(`: ${text}\n\n`);
  }

  end(): void {
    if (this.closed) return;
    this.closed = true;
    const rest = this.queue.join('');
    this.clearQueue();
    this.res.end(rest);
  }

  private clearQueue(): void {
    this.queue.length = 0;
    this.queuedBytes = 0;
  }

  private pump(): void {
    while (!this.waitingForDrain && !this.closed && this.queue.length > 0) {
      const frame = this.queue.shift()!;
      this.queuedBytes -= Buffer.byteLength(frame);
      const ok = this.res.write(frame);
      if (!ok) this.waitingForDrain = true;
    }
  }
}
