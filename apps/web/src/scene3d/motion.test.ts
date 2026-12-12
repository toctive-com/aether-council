import { describe, expect, it } from 'vitest';
import {
  HEAD_HEIGHT,
  approachAngle,
  arcPoint,
  initialTier,
  orbPosition,
  tierForFactor,
  yawToward,
} from './motion';

const dist = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

describe('orbPosition', () => {
  it('rings the figure at head height, evenly spaced, and keeps turning', () => {
    const seat = [3, 0.3, -6] as const;
    const orbs = [0, 1, 2].map((i) => orbPosition(seat, 0, i, 3, 0));
    for (const o of orbs) {
      expect(dist(o, seat)).toBeCloseTo(1.15, 5);
      expect(o[1]).toBeGreaterThan(seat[1] + HEAD_HEIGHT - 0.1);
    }
    expect(dist(orbs[0]!, orbs[1]!)).toBeCloseTo(dist(orbs[1]!, orbs[2]!), 5);
    expect(orbPosition(seat, 0, 0, 3, 2)).not.toEqual(orbs[0]);
  });
});

describe('arcPoint', () => {
  it('starts and ends on the endpoints and bows upward in between', () => {
    const a = [0, 1, 0] as const;
    const b = [4, 1, 0] as const;
    expect(arcPoint(a, b, 0, 2)).toEqual([0, 1, 0]);
    expect(arcPoint(a, b, 1, 2)).toEqual([4, 1, 0]);
    expect(arcPoint(a, b, 0.5, 2)[1]).toBeCloseTo(2, 5);
    expect(arcPoint(a, b, 2, 2)).toEqual([4, 1, 0]);
  });
});

describe('yawToward / approachAngle', () => {
  it('faces +z at 0 and turns toward targets', () => {
    expect(yawToward([0, 0, 0], [0, 0, 5])).toBeCloseTo(0, 6);
    expect(yawToward([0, 0, 0], [5, 0, 0])).toBeCloseTo(Math.PI / 2, 6);
  });

  it('takes the short way round and never overshoots', () => {
    const near = approachAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(near).toBeCloseTo(Math.PI, 6);
    expect(approachAngle(0, 1, 1)).toBe(1);
    expect(approachAngle(0, 1, 2)).toBe(1);
  });
});

describe('quality tiers', () => {
  it('maps performance headroom to tiers', () => {
    expect(tierForFactor(1)).toBe('high');
    expect(tierForFactor(0.5)).toBe('medium');
    expect(tierForFactor(0.1)).toBe('low');
  });

  it('starts modest devices at medium and honours an explicit override', () => {
    expect(initialTier({ cores: 8, mobile: false }, null)).toBe('high');
    expect(initialTier({ cores: 8, mobile: true }, null)).toBe('medium');
    expect(initialTier({ cores: 2, mobile: false }, null)).toBe('medium');
    expect(initialTier({ cores: 8, mobile: false }, 'low')).toBe('low');
    expect(initialTier({ cores: 8, mobile: false }, 'ultra')).toBe('high');
  });
});
