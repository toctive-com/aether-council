import { describe, expect, it } from 'vitest';
import {
  ARC_MAX,
  MAX_SEATS,
  TIER_GAP,
  layoutExtent,
  orbitLayout,
  seatLayout,
  tierCapacity,
  tierSizes,
} from './layout';

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z);

describe('seatLayout: single arc', () => {
  it('places a single agent straight across the dais from the user', () => {
    expect(seatLayout(1)).toEqual([expect.objectContaining({ x: 0, z: -1, tier: 0, radius: 1 })]);
  });

  it.each([2, 3, 6, ARC_MAX])('puts %i agents on one symmetric arc on the far side', (n) => {
    const seats = seatLayout(n);
    expect(seats).toHaveLength(n);
    for (const s of seats) {
      expect(s.tier).toBe(0);
      expect(Math.hypot(s.x, s.z)).toBeCloseTo(1, 5);
      expect(s.z).toBeLessThan(0.35); // far side of the dais, never behind the user
    }
    for (let i = 0; i < n; i += 1) {
      const mirror = seats[n - 1 - i]!;
      expect(seats[i]!.x).toBeCloseTo(-mirror.x, 5);
      expect(seats[i]!.z).toBeCloseTo(mirror.z, 5);
    }
  });
});

describe('seatLayout: tiered amphitheater', () => {
  it('grows row capacity outward', () => {
    const capacities = [0, 1, 2, 3, 4].map(tierCapacity);
    expect(capacities[0]).toBe(ARC_MAX);
    for (let i = 1; i < capacities.length; i += 1)
      expect(capacities[i]!).toBeGreaterThan(capacities[i - 1]!);
  });

  it.each([9, 12, 24, 40, MAX_SEATS])('seats %i agents in the fewest rows that fit', (n) => {
    const sizes = tierSizes(n);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(n);
    sizes.forEach((size, tier) => expect(size).toBeLessThanOrEqual(tierCapacity(tier)));
    // One row fewer would not have been enough.
    const fewer = sizes.slice(0, -1).reduce((sum, _, tier) => sum + tierCapacity(tier), 0);
    expect(fewer).toBeLessThan(n);

    const seats = seatLayout(n);
    expect(seats.map((s) => s.index)).toEqual(seats.map((_, i) => i));
    for (const s of seats) {
      expect(s.radius).toBeCloseTo(1 + s.tier * TIER_GAP, 6);
      expect(Math.hypot(s.x, s.z)).toBeCloseTo(s.radius, 5);
      expect(s.z).toBeLessThan(0.36 * s.radius); // every row stays on the far side
    }
  });

  it('keeps every pair of seats apart for every size from 2 to 64', () => {
    for (let n = 2; n <= MAX_SEATS; n += 1) {
      const seats = seatLayout(n);
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) expect(dist(seats[i]!, seats[j]!)).toBeGreaterThan(0.4);
      }
    }
  });

  it('reports the outermost radius for scaling', () => {
    expect(layoutExtent(seatLayout(6))).toBe(1);
    expect(layoutExtent(seatLayout(MAX_SEATS))).toBeCloseTo(
      1 + (tierSizes(MAX_SEATS).length - 1) * TIER_GAP,
      6,
    );
    expect(layoutExtent([])).toBe(1);
  });

  it('turns every seat to face the dais', () => {
    for (const s of seatLayout(30)) {
      const fx = Math.sin(s.facing);
      const fz = Math.cos(s.facing);
      expect((fx * -s.x + fz * -s.z) / s.radius).toBeCloseTo(1, 5);
    }
  });

  it('rejects invalid or oversized counts and handles an empty council', () => {
    expect(seatLayout(0)).toEqual([]);
    expect(() => seatLayout(-1)).toThrow(RangeError);
    expect(() => seatLayout(2.5)).toThrow(RangeError);
    expect(() => seatLayout(MAX_SEATS + 1)).toThrow(/at most 64/);
  });
});

describe('orbitLayout', () => {
  it('rings sub-agents close to their seat, on the side away from the dais', () => {
    const [seat] = seatLayout(1);
    const orbs = orbitLayout(3, seat!.angle);
    expect(orbs).toHaveLength(3);
    for (const o of orbs) expect(Math.hypot(o.x, o.z)).toBeCloseTo(0.16, 5);
    expect(orbs[1]!.z).toBeLessThan(0); // seat is at z=-1; "away from the dais" is further negative z
  });

  it('keeps orbs clear of the next row', () => {
    expect(0.16 * 2).toBeLessThan(TIER_GAP);
  });
});
