import { describe, expect, it } from 'vitest';
import { KeyedQueue } from './keyed-queue.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('KeyedQueue', () => {
  it('runs tasks for one key in order, one at a time', async () => {
    const queue = new KeyedQueue();
    const log: string[] = [];
    const task = (name: string) => async () => {
      log.push(`start ${name}`);
      await tick();
      log.push(`end ${name}`);
      return name;
    };
    const results = await Promise.all([queue.run('a', task('1')), queue.run('a', task('2'))]);
    expect(results).toEqual(['1', '2']);
    expect(log).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('runs different keys concurrently and survives failures', async () => {
    const queue = new KeyedQueue();
    const log: string[] = [];
    const slow = queue.run('a', async () => {
      await tick();
      log.push('a');
    });
    const fast = queue.run('b', () => {
      log.push('b');
      return Promise.resolve();
    });
    await Promise.all([slow, fast]);
    expect(log).toEqual(['b', 'a']);

    const failing = queue.run('c', () => Promise.reject(new Error('boom')));
    const after = queue.run('c', () => Promise.resolve('next'));
    await expect(failing).rejects.toThrow('boom');
    await expect(after).resolves.toBe('next');
    await tick();
    expect(queue.size).toBe(0);
  });
});
