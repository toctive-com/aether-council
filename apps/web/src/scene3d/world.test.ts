import { describe, expect, it } from 'vitest';
import { DAIS_RADIUS, INNER_RADIUS, cameraPose, rowHeight, worldExtent, worldSeats } from './world';

describe('worldSeats', () => {
  it('scales the shared layout and raises outer rows like an auditorium', () => {
    const seats = worldSeats(40);
    for (const s of seats) {
      expect(Math.hypot(s.position[0], s.position[2])).toBeCloseTo(s.radius * INNER_RADIUS, 4);
      expect(s.position[1]).toBeCloseTo(rowHeight(s.tier), 6);
      expect(Math.hypot(s.position[0], s.position[2])).toBeGreaterThan(DAIS_RADIUS + 2);
    }
    const tiers = [...new Set(seats.map((s) => s.tier))];
    expect(tiers.length).toBeGreaterThan(1);
    expect(rowHeight(1)).toBeGreaterThan(rowHeight(0));
  });
});

describe('cameraPose', () => {
  it('backs the overview off as councils grow, always from the user side looking across', () => {
    const small = cameraPose('overview', worldSeats(6), null);
    const large = cameraPose('overview', worldSeats(64), null);
    expect(large.position[2]).toBeGreaterThan(small.position[2]);
    expect(large.position[1]).toBeGreaterThan(small.position[1]);
    for (const pose of [small, large]) {
      expect(pose.position[2]).toBeGreaterThan(0);
      expect(pose.target[2]).toBeLessThan(0);
    }
    expect(worldExtent(worldSeats(64))).toBeGreaterThan(worldExtent(worldSeats(6)));
  });

  it('frames the focused seat from the dais side, and falls back to the overview without one', () => {
    const seats = worldSeats(6);
    const seat = seats[0]!;
    const pose = cameraPose('focus', seats, seat);
    const toSeat = Math.hypot(pose.target[0] - seat.position[0], pose.target[2] - seat.position[2]);
    expect(toSeat).toBeLessThan(0.5);
    expect(Math.hypot(pose.position[0], pose.position[2])).toBeLessThan(
      Math.hypot(seat.position[0], seat.position[2]),
    );
    expect(cameraPose('focus', seats, null)).toEqual(cameraPose('overview', seats, null));
  });

  it('looks at the dais for the table preset', () => {
    expect(cameraPose('table', worldSeats(6), null).target).toEqual([0, 1.6, 0]);
  });
});
