import type { SessionMode, SessionPhase } from '@aether/shared';
import { layoutExtent, seatLayout, type Seat } from './layout';

/**
 * World-space placement for the 3D hall. The 2D/3D shared `seatLayout` is normalised to an
 * inner radius of 1; the 3D hall scales it by `INNER_RADIUS` metres and raises each
 * amphitheater row like a stepped auditorium.
 */
export const INNER_RADIUS = 7;
export const TIER_RISE = 0.55;
export const BASE_HEIGHT = 0.3;
export const DAIS_RADIUS = 3.2;

export type Vec3 = readonly [number, number, number];

export interface WorldSeat extends Seat {
  /** Top of the row the podium stands on. */
  position: Vec3;
}

export const rowHeight = (tier: number) => BASE_HEIGHT + tier * TIER_RISE;

export function worldSeats(count: number): WorldSeat[] {
  return seatLayout(count).map((seat) => ({
    ...seat,
    position: [seat.x * INNER_RADIUS, rowHeight(seat.tier), seat.z * INNER_RADIUS] as const,
  }));
}

/** Outermost seat distance in metres. */
export const worldExtent = (seats: readonly Seat[]) => layoutExtent(seats) * INNER_RADIUS;

export type CameraPreset = 'overview' | 'focus' | 'table';

export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

/**
 * Camera poses for the presets, sized to the hall so large councils still fit:
 * - overview: from the user's side, high enough to see every row over the dais;
 * - table: close on the dais and the topic core;
 * - focus: between the dais and the focused seat, framing that member with the council behind.
 */
export function cameraPose(
  preset: CameraPreset,
  seats: readonly WorldSeat[],
  focus: WorldSeat | null,
): CameraPose {
  const extent = Math.max(worldExtent(seats), INNER_RADIUS);
  if (preset === 'table') return { position: [0, 5.2, 8.5], target: [0, 1.6, 0] };
  if (preset === 'focus' && focus) {
    const [x, y, z] = focus.position;
    const dir = Math.hypot(x, z) || 1;
    const ux = x / dir;
    const uz = z / dir;
    // Stand 60% of the way from the dais to the seat, back toward the user's side, a little high.
    return {
      position: [x * 0.4, y + 3.2, z * 0.4 + 3.5],
      target: [x - ux * 0.2, y + 1.4, z - uz * 0.2],
    };
  }
  // The rows sweep about ±extent sideways; at fov 42° and a 16:10 frame the horizontal
  // half-angle is ~31°, so the camera needs to stand roughly 1.6 x extent from the target.
  return {
    position: [0, 3.5 + extent * 0.85, 4 + extent * 1.3],
    target: [0, 0.9, -extent * 0.38],
  };
}

/** Topic-core colour per phase (hex), echoing the HUD status tokens. */
export const PHASE_COLOR: Record<SessionPhase | 'preview', string> = {
  preview: '#7c86ff',
  dispatch: '#8b93c9',
  subagents: '#56c2f0',
  round: '#9aa3ff',
  cross_exam: '#f5a524',
  linking: '#5fd39b',
  synthesis: '#c792ea',
  awaiting_user: '#e8eaf4',
  spotlight: '#ffd27a',
};

export const MODE_CORE: Record<SessionMode, 'facets' | 'duel' | 'lattice'> = {
  problem: 'facets',
  debate: 'duel',
  goal: 'lattice',
};
