import { findPresetCouncil, type CouncilEvent } from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { describe, expect, it, vi } from 'vitest';
import { openSessionStream, type StreamStatus } from './session-stream';

/** Minimal EventSource double driven by the test. */
class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static last: FakeEventSource | null = null;
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, (() => void)[]>();
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  open() {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }
  send(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
}

function setup() {
  const batches: CouncilEvent[][] = [];
  const statuses: [StreamStatus, string | undefined][] = [];
  const pending: (() => void)[] = [];
  const stream = openSessionStream({
    sessionId: 'sess-1',
    afterSeq: 3,
    onEvents: (events) => batches.push(events),
    onStatus: (status, error) => statuses.push([status, error]),
    EventSourceImpl: FakeEventSource as unknown as typeof EventSource,
    schedule: (flush) => pending.push(flush),
  });
  const flush = () => pending.splice(0).forEach((f) => f());
  return { stream, source: FakeEventSource.last!, batches, statuses, flush };
}

const f = createEventFactory('sess-1');
const started = f.emit('session:started', {
  mode: 'problem',
  prompt: 'p',
  council: findPresetCouncil('strategy-council')!,
  seed: 1,
  provider: { kind: 'mock' },
});
const phase = f.emit('session:phase', { phase: 'round' });

describe('openSessionStream', () => {
  it('resumes after the given seq and reports the connection going live', () => {
    const { source, statuses } = setup();
    expect(source.url).toMatch(/\/api\/sessions\/sess-1\/stream\?after=3$/);
    source.open();
    expect(statuses.map(([s]) => s)).toEqual(['connecting', 'live']);
  });

  it('validates events and delivers them in one batch per frame', () => {
    const { source, batches, flush } = setup();
    source.send(started);
    source.send(phase);
    expect(batches).toEqual([]);
    flush();
    expect(batches).toEqual([[started, phase]]);
  });

  it('flushes and closes on the server end event', () => {
    const { source, batches, statuses } = setup();
    source.send(phase);
    source.emit('end');
    expect(batches).toEqual([[phase]]);
    expect(statuses.at(-1)?.[0]).toBe('ended');
    expect(source.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('reports reconnecting while the browser retries, and an error once it gives up', () => {
    const { source, statuses } = setup();
    source.onerror?.();
    expect(statuses.at(-1)?.[0]).toBe('reconnecting');
    source.readyState = FakeEventSource.CLOSED;
    source.onerror?.();
    expect(statuses.at(-1)).toEqual(['error', 'Lost the connection to the council server.']);
  });

  it('stops on an event it cannot understand instead of corrupting state', () => {
    const { source, statuses, batches, flush } = setup();
    source.send({ ...phase, type: 'agent:dance' });
    flush();
    expect(batches).toEqual([]);
    expect(statuses.at(-1)?.[0]).toBe('error');
    expect(source.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('ignores everything after close', () => {
    const { stream, source, batches, flush } = setup();
    const spy = vi.fn();
    stream.close();
    source.onmessage?.({ data: JSON.stringify(phase) } as MessageEvent<string>);
    flush();
    expect(batches).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
