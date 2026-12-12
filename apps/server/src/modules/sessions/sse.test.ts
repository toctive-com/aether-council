import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { createEventFactory } from '@aether/shared/testing';
import { describe, expect, it } from 'vitest';
import { END_FRAME, SseConnection, formatEventFrame } from './sse.js';

/** A response whose socket buffer is "full" until `drain()` is called. */
class FakeResponse extends EventEmitter {
  written: string[] = [];
  ended = false;
  full = false;
  write(chunk: string): boolean {
    this.written.push(chunk);
    return !this.full;
  }
  end(chunk?: string): void {
    if (chunk) this.written.push(chunk);
    this.ended = true;
  }
  destroyed = false;
  destroy(): void {
    this.destroyed = true;
    this.emit('close');
  }
  drain(): void {
    this.full = false;
    this.emit('drain');
  }
}

describe('SSE framing', () => {
  it('uses the event seq as the SSE id and JSON as data', () => {
    const event = createEventFactory().emit('session:phase', { phase: 'round' });
    expect(formatEventFrame(event)).toBe(`id: 1\ndata: ${JSON.stringify(event)}\n\n`);
    expect(END_FRAME).toBe('event: end\ndata: {}\n\n');
  });
});

describe('SseConnection', () => {
  it('queues frames while the socket is full and drains them in order', () => {
    const res = new FakeResponse();
    const conn = new SseConnection(res as unknown as ServerResponse);
    res.full = true;
    conn.write('a');
    conn.write('b');
    conn.write('c');
    expect(res.written).toEqual(['a']);
    expect(conn.backlog).toBe(2);
    res.drain();
    expect(res.written).toEqual(['a', 'b', 'c']);
    expect(conn.backlog).toBe(0);
  });

  it('flushes the backlog on end and ignores writes afterwards', () => {
    const res = new FakeResponse();
    const conn = new SseConnection(res as unknown as ServerResponse);
    res.full = true;
    conn.write('a');
    conn.write('b');
    conn.end();
    conn.write('late');
    expect(res.written).toEqual(['a', 'b']);
    expect(res.ended).toBe(true);
  });

  it('drops the backlog when the client disconnects', () => {
    const res = new FakeResponse();
    const conn = new SseConnection(res as unknown as ServerResponse);
    res.full = true;
    conn.write('a');
    conn.write('b');
    res.emit('close');
    expect(conn.isClosed).toBe(true);
    expect(conn.backlog).toBe(0);
    conn.comment('ping');
    expect(res.written).toEqual(['a']);
  });

  it('drops a client that falls too far behind, without an end frame', () => {
    const res = new FakeResponse();
    res.full = true;
    const conn = new SseConnection(res as unknown as ServerResponse, 100);
    conn.write('x'.repeat(40)); // handed to the full socket
    conn.write('y'.repeat(40));
    conn.write('z'.repeat(40));
    expect(conn.backlogBytes).toBe(80);
    expect(res.destroyed).toBe(false);
    conn.write('w'.repeat(40));
    expect(res.destroyed).toBe(true);
    expect(conn.isClosed).toBe(true);
    expect(conn.backlog).toBe(0);
    expect(res.written.join('')).not.toContain('event: end');
    conn.write('late');
    expect(res.written).toHaveLength(1);
  });

  it('counts queued bytes down as the socket drains', () => {
    const res = new FakeResponse();
    res.full = true;
    const conn = new SseConnection(res as unknown as ServerResponse, 1000);
    conn.write('a'.repeat(10));
    conn.write('é'.repeat(10)); // two bytes each
    expect(conn.backlogBytes).toBe(20);
    res.drain();
    expect(conn.backlogBytes).toBe(0);
  });
});
