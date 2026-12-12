/**
 * Seat layout for the council hall, shared by the 2D fallback and the 3D scene.
 *
 * Coordinates are on the floor plane: the dais is at the origin, `x` points right and `z`
 * points toward the viewer (the user's side). Seats always sit across the dais from the
 * user, facing them:
 * - up to `ARC_MAX` agents share one arc at radius 1;
 * - larger councils (up to `MAX_SEATS`) form a tiered amphitheater: concentric rows of
 *   arcs, each row further out, with more seats in outer rows. Agents are spread across
 *   the rows in proportion to row capacity, inner rows first.
 * Consumers scale by `layoutExtent(seats)` (the outermost radius) to fit their viewport.
 */
export const ARC_MAX = 8;
export const MAX_SEATS = 64;

const ARC_STEP_DEG = 30;
const ARC_MAX_SPAN_DEG = 200;
/** Spacing between amphitheater rows, in units of the inner radius. */
export const TIER_GAP = 0.42;
/** Minimum chord between neighbouring seats in a row (same units). */
const MIN_CHORD = 0.49; // matches the 8-seat arc, so the inner row equals ARC_MAX

export interface Seat {
  index: number;
  /** Row of the amphitheater, 0 = innermost. */
  tier: number;
  /** Distance from the dais centre. */
  radius: number;
  /** Polar angle on the floor plane, radians; -π/2 is straight across the dais from the user. */
  angle: number;
  x: number;
  z: number;
  /** Rotation (radians, around the vertical axis) that turns the seat to face the dais. */
  facing: number;
}

const toRad = (deg: number) => (deg * Math.PI) / 180;
const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** How many seats fit in row `tier` of the amphitheater without crowding. */
export function tierCapacity(tier: number): number {
  const radius = 1 + tier * TIER_GAP;
  return Math.floor((toRad(ARC_MAX_SPAN_DEG) * radius) / MIN_CHORD) + 1;
}

/** Seats per row for `count` agents: fewest rows that fit, filled in proportion to capacity. */
export function tierSizes(count: number): number[] {
  if (count <= ARC_MAX) return count === 0 ? [] : [count];
  const capacities: number[] = [];
  let total = 0;
  while (total < count) {
    capacities.push(tierCapacity(capacities.length));
    total += capacities.at(-1)!;
  }
  // Proportional split with largest-remainder rounding, never exceeding a row's capacity.
  const exact = capacities.map((c) => (c / total) * count);
  const sizes = exact.map((e, i) => Math.min(Math.floor(e), capacities[i]!));
  let missing = count - sizes.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, r: e - Math.floor(e) }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; missing > 0; k = (k + 1) % order.length) {
    const { i } = order[k]!;
    if (sizes[i]! < capacities[i]!) {
      sizes[i]! += 1;
      missing -= 1;
    }
  }
  return sizes;
}

export function seatLayout(count: number): Seat[] {
  if (!Number.isInteger(count) || count < 0)
    throw new RangeError(`seatLayout needs a non-negative integer, got ${count}`);
  if (count > MAX_SEATS)
    throw new RangeError(`seatLayout supports at most ${MAX_SEATS} seats, got ${count}`);

  const seats: Seat[] = [];
  tierSizes(count).forEach((size, tier) => {
    const radius = 1 + tier * TIER_GAP;
    const span =
      count <= ARC_MAX ? Math.min(ARC_MAX_SPAN_DEG, ARC_STEP_DEG * (size - 1)) : ARC_MAX_SPAN_DEG;
    // Stagger alternate rows by half a step so outer seats look between inner ones.
    const step = size > 1 ? span / (size - 1) : 0;
    const start = -90 - span / 2;
    for (let i = 0; i < size; i += 1) {
      const angle = size === 1 ? -Math.PI / 2 : toRad(start + step * i);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      seats.push({
        index: seats.length,
        tier,
        radius,
        angle,
        x: round(x),
        z: round(z),
        facing: Math.atan2(-x, -z),
      });
    }
  });
  return seats;
}

/** Outermost seat radius (at least 1), for scaling the layout into a viewport. */
export function layoutExtent(seats: readonly Seat[]): number {
  return seats.reduce((max, s) => Math.max(max, s.radius), 1);
}

/**
 * Positions of a seat's private sub-agents: a small fan around the seat on the side away
 * from the dais. Offsets are relative to the seat, in layout units. Rows are `TIER_GAP`
 * apart, so the default radius keeps orbs clear of the next row.
 */
export function orbitLayout(
  count: number,
  seatAngle: number,
  radius = 0.16,
): { x: number; z: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const a = seatAngle + ((i - (count - 1) / 2) * Math.PI) / 3.2; // fanned around the outward direction
    return { x: round(Math.cos(a) * radius), z: round(Math.sin(a) * radius) };
  });
}
