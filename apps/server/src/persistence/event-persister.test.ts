import type { CouncilEvent } from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { describe, expect, it, vi } from 'vitest';
import { EventPersister, statusAfter } from './event-persister.js';
import type { SessionsRepository } from './sessions-repository.js';

function fakeRepository(fail = false) {
  const batches: { seqs: number[]; status: string | undefined }[] = [];
  const repo = {
    appendEvents: vi.fn(async (_id: string, events: readonly CouncilEvent[], status?: string) => {
      await new Promise((r) => setTimeout(r, 1));
      if (fail) throw new Error('db down');
      batches.push({ seqs: events.map((e) => e.seq), status });
    }),
  };
  return { repo: repo as unknown as SessionsRepository, batches, appendEvents: repo.appendEvents };
}

function phases(n: number) {
  const f = createEventFactory();
  return Array.from({ length: n }, () => f.emit('session:phase', { phase: 'round' }));
}

describe('EventPersister', () => {
  it('batches by size and keeps batches in order', async () => {
    const { repo, batches } = fakeRepository();
    const persister = new EventPersister('s', repo, { maxBatch: 3, maxDelayMs: 1000 });
    for (const e of phases(7)) persister.enqueue(e);
    await persister.flush();
    expect(batches.map((b) => b.seqs)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
  });

  it('flushes after the delay when the batch is not full', async () => {
    const { repo, batches } = fakeRepository();
    const persister = new EventPersister('s', repo, { maxBatch: 100, maxDelayMs: 5 });
    for (const e of phases(2)) persister.enqueue(e);
    await vi.waitFor(() => expect(batches).toHaveLength(1));
  });

  it('reports a failed write once, stops writing, and never leaks an unhandled rejection', async () => {
    const { repo, appendEvents } = fakeRepository(true);
    const onError = vi.fn();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const persister = new EventPersister('s', repo, { maxBatch: 2, maxDelayMs: 1, onError });
      for (const e of phases(6)) persister.enqueue(e);
      await expect(persister.flush()).rejects.toThrow('db down');
      await new Promise((r) => setTimeout(r, 20));
      expect(onError).toHaveBeenCalledTimes(1);
      expect(appendEvents).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('statusAfter', () => {
  const f = createEventFactory();
  it.each([
    [[f.emit('session:phase', { phase: 'round' })], 'running'],
    [[f.emit('session:phase', { phase: 'spotlight' })], 'awaiting_user'],
    [
      [
        f.emit('session:phase', { phase: 'awaiting_user' }),
        f.emit('agent:ping_resolved', { councilAgentId: 'a', resolution: 'expired' }),
      ],
      'awaiting_user',
    ],
    [[f.emit('session:error', { code: 'X', message: 'm', recoverable: true })], undefined],
    [[f.emit('session:error', { code: 'X', message: 'm', recoverable: false })], 'closed'],
    [[f.emit('session:completed', {})], 'closed'],
  ] as const)('%#', (events, expected) => {
    expect(statusAfter(events)).toBe(expected);
  });
});
