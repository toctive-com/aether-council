import type { Vec3 } from './world';

/** Height of a member's "head" (top of the figure) above its row. */
export const HEAD_HEIGHT = 1.9;
const ORB_RADIUS = 1.15;
const ORB_SPEED = 0.35;

/**
 * Where a member's private sub-agents orbit: evenly spaced on a ring around the figure, slowly
 * turning, each bobbing a little out of phase. `seatIndex` offsets the phase so neighbouring
 * squads do not move in lockstep.
 */
export function orbPosition(
  seat: Vec3,
  seatIndex: number,
  orbIndex: number,
  orbCount: number,
  time: number,
): Vec3 {
  const angle =
    (orbIndex * 2 * Math.PI) / Math.max(1, orbCount) + time * ORB_SPEED + seatIndex * 0.7;
  return [
    seat[0] + Math.cos(angle) * ORB_RADIUS,
    seat[1] + HEAD_HEIGHT + Math.sin(time * 1.3 + orbIndex + seatIndex) * 0.08,
    seat[2] + Math.sin(angle) * ORB_RADIUS,
  ];
}

/** Point `u` (0..1) on a quadratic arc from `a` to `b`, bowed upward by `lift`. */
export function arcPoint(a: Vec3, b: Vec3, u: number, lift: number): Vec3 {
  const t = Math.min(1, Math.max(0, u));
  const c: Vec3 = [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) + lift, (a[2] + b[2]) / 2];
  const k0 = (1 - t) * (1 - t);
  const k1 = 2 * (1 - t) * t;
  const k2 = t * t;
  return [
    k0 * a[0] + k1 * c[0] + k2 * b[0],
    k0 * a[1] + k1 * c[1] + k2 * b[1],
    k0 * a[2] + k1 * c[2] + k2 * b[2],
  ];
}

/** Rotation about the vertical axis that turns an object at `from` (facing +z at 0) toward `to`. */
export function yawToward(from: Vec3, to: Vec3): number {
  return Math.atan2(to[0] - from[0], to[2] - from[2]);
}

/** Moves `current` toward `target` by fraction `k`, the short way round the circle. */
export function approachAngle(current: number, target: number, k: number): number {
  let diff = (target - current) % (2 * Math.PI);
  if (diff > Math.PI) diff -= 2 * Math.PI;
  if (diff < -Math.PI) diff += 2 * Math.PI;
  return current + diff * Math.min(1, Math.max(0, k));
}

export type QualityTier = 'high' | 'medium' | 'low';

export const QUALITY: Record<
  QualityTier,
  { dpr: [number, number]; shadows: boolean; bloom: boolean }
> = {
  high: { dpr: [1, 2], shadows: true, bloom: true },
  medium: { dpr: [1, 1.5], shadows: true, bloom: false },
  low: { dpr: [1, 1], shadows: false, bloom: false },
};

/** Tier from drei PerformanceMonitor's factor (0 = struggling, 1 = plenty of headroom). */
export function tierForFactor(factor: number): QualityTier {
  if (factor >= 0.7) return 'high';
  if (factor >= 0.35) return 'medium';
  return 'low';
}

/** Starting tier before any frames are measured: modest hardware and phones start at medium. */
export function initialTier(
  device: { cores?: number | undefined; mobile: boolean },
  override: string | null,
): QualityTier {
  if (override === 'high' || override === 'medium' || override === 'low') return override;
  if (device.mobile || (device.cores ?? 8) < 4) return 'medium';
  return 'high';
}
