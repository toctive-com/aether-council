import { describe, expect, it } from 'vitest';
import { createRng, hashString } from './seeded-rng.js';

const take = (rng: ReturnType<typeof createRng>, n: number) =>
  Array.from({ length: n }, () => rng.next());

describe('hashString', () => {
  it('is stable across runs and platforms', () => {
    expect(hashString('aether')).toBe(hashString('aether'));
    expect(hashString('aether')).not.toBe(hashString('aether', 1));
    expect(hashString('')).toBe(3338908027751811);
  });
});

describe('createRng', () => {
  it('produces the same stream for the same key and a different one for another key', () => {
    expect(take(createRng(42, 'a'), 5)).toEqual(take(createRng(42, 'a'), 5));
    expect(take(createRng(42, 'a'), 5)).not.toEqual(take(createRng(42, 'b'), 5));
    expect(take(createRng(42, 'a'), 5)).not.toEqual(take(createRng(43, 'a'), 5));
  });

  it('forks deterministically, independent of how much the parent consumed', () => {
    const fresh = createRng('root').fork('child');
    const used = createRng('root');
    take(used, 10);
    expect(take(used.fork('child'), 5)).toEqual(take(fresh, 5));
  });

  it('keeps next() in [0, 1) and int() inclusive', () => {
    const rng = createRng('range');
    const ints = new Set<number>();
    for (let i = 0; i < 2000; i += 1) {
      const x = rng.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      ints.add(rng.int(1, 4));
    }
    expect([...ints].sort()).toEqual([1, 2, 3, 4]);
    expect(() => rng.int(3, 1)).toThrow(RangeError);
  });

  it('never picks zero-weight entries and rejects all-zero weights', () => {
    const rng = createRng('weights');
    for (let i = 0; i < 500; i += 1) {
      expect(
        rng.weighted([
          ['never', 0],
          ['always', 1],
        ] as const),
      ).toBe('always');
    }
    expect(() => rng.weighted([['x', 0]] as const)).toThrow(RangeError);
  });

  it('shuffles into a permutation without mutating the input', () => {
    const input = [1, 2, 3, 4, 5, 6];
    const out = createRng('shuffle').shuffle(input);
    expect(out.slice().sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('refuses to pick from an empty list', () => {
    expect(() => createRng('x').pick([])).toThrow(RangeError);
  });
});
