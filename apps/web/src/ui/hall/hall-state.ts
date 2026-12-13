import {
  DEFAULT_HEAD_NAME,
  selectAgentStatus,
  selectSubAgents,
  type AgentId,
  type AgentStatus,
  type CouncilAgent,
  type PingView,
  type SessionMode,
  type SessionPhase,
  type SessionView,
  type SubAgentStatus,
  type SubAgentView,
} from '@aether/shared';
import { layoutExtent, seatLayout, type Seat } from '../../scene3d/layout';

/** Everything the hall needs to draw one seat, independent of how the state was obtained. */
export interface HallAgentState {
  status: AgentStatus;
  subAgents: readonly SubAgentView[];
  pendingPing: PingView | null;
}

/** Derives per-agent hall state from a session view using the shared selectors (selectAgentStatus, selectSubAgents). */
export function hallAgentsFromView(view: SessionView): Record<AgentId, HallAgentState> {
  const out: Record<AgentId, HallAgentState> = {};
  for (const agent of view.council.agents) {
    out[agent.id] = {
      status: selectAgentStatus(view, agent.id),
      subAgents: selectSubAgents(view, agent.id),
      pendingPing: view.agents[agent.id]?.pendingPing ?? null,
    };
  }
  return out;
}

/** State for an agent with no session behind it (preview): idle, with an idle squad. */
export function idleHallAgent(agent: CouncilAgent): HallAgentState {
  return {
    status: 'idle',
    subAgents: agent.subAgents.map((s) => ({
      id: s.id,
      status: 'idle',
      taskSummary: null,
      findingSummary: null,
      severity: null,
      sourceIds: [],
    })),
    pendingPing: null,
  };
}

/** Up to two initials from an agent name, skipping connectors like "&": "Security & Risk" → "SR". */
export function agentInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const letters = (w: string) => Array.from(w.replace(/[^\p{L}\p{N}]/gu, ''));
  if (words.length === 0) return '?';
  if (words.length === 1) return letters(words[0]!).slice(0, 2).join('').toUpperCase();
  return words
    .slice(0, 2)
    .map((w) => letters(w)[0] ?? '')
    .join('')
    .toUpperCase();
}

/** Shortens text to `max` characters with an ellipsis, cutting on code points. */
export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max
    ? text
    : `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

/**
 * Greedy word wrap into at most `maxLines` lines of about `width` characters; the last line
 * is truncated with an ellipsis if text remains. A lone "&" stays with the preceding word.
 */
export function wrapLabel(text: string, width: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  let i = 0;
  for (; i < words.length; i += 1) {
    const word = words[i]!;
    const candidate = current ? `${current} ${word}` : word;
    if (current && Array.from(candidate).length > width) {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    } else {
      current = candidate;
    }
  }
  const rest = [current, ...words.slice(i + 1)].filter(Boolean).join(' ');
  if (rest) lines.push(truncate(rest, width + 2));
  return lines;
}

export const STATUS_LABELS: Readonly<Record<AgentStatus, string>> = {
  idle: 'idle',
  consulting: 'consulting sub-agents',
  speaking: 'speaking',
  listening: 'listening',
  flagged: 'hand raised',
};

export const SUB_AGENT_STATUS_LABELS: Readonly<Record<SubAgentStatus, string>> = {
  idle: 'idle',
  working: 'working',
  done: 'done',
};

export const MODE_LABELS: Readonly<Record<SessionMode, string>> = {
  problem: 'Problem',
  debate: 'Debate',
  goal: 'Goal',
};

export const PHASE_LABELS: Readonly<Record<SessionPhase, string>> = {
  dispatch: 'Convening',
  subagents: 'Sub-agents working',
  round: 'Council round',
  cross_exam: 'Cross-examination',
  linking: 'Linking plan',
  synthesis: 'Synthesis',
  awaiting_user: 'Awaiting you',
  spotlight: 'Spotlight',
};

/** Hall caption for a phase; `null` means a static preview with no session behind it. */
export function phaseLabel(phase: SessionPhase | null): string {
  return phase === null ? 'Preview' : PHASE_LABELS[phase];
}

/**
 * Accessible description of a seat, e.g.
 * "Security & Risk, Security Officer — speaking; 3 sub-agents, 1 working".
 */
export function describeSeat(
  agent: Pick<CouncilAgent, 'name' | 'roleTitle'>,
  state: HallAgentState,
): string {
  const total = state.subAgents.length;
  const working = state.subAgents.filter((s) => s.status === 'working').length;
  const done = state.subAgents.filter((s) => s.status === 'done').length;
  const squad = [`${total} sub-agent${total === 1 ? '' : 's'}`];
  if (working > 0) squad.push(`${working} working`);
  if (done > 0) squad.push(`${done} done`);
  const ping = state.pendingPing ? `; hand raised: ${state.pendingPing.reasonInScope}` : '';
  return `${agent.name}, ${agent.roleTitle} — ${STATUS_LABELS[state.status]}; ${squad.join(', ')}${ping}`;
}

/**
 * The Head of Council as the hall shows it: a session-level agent that presides from the dais
 * and is not a member (no seat, no lane). `active` while it works on a question or addresses
 * the members.
 */
export interface HallHead {
  name: string;
  active: boolean;
}

/** The Head's accent (gold), shared by the 2D marker and the 3D crown; distinct from status hues. */
/** Mirrors `--color-head` in styles/app.css (the 3D scene needs a literal colour). */
export const HEAD_COLOR = '#e6c48f';

/** Accessible name of the Head marker, e.g. "Head of Council (Head of Council) · working". */
export function describeHead(head: HallHead): string {
  // "(Head of Council)" explains a custom name; repeated after the default name it is noise.
  const role = head.name === DEFAULT_HEAD_NAME ? '' : ' (Head of Council)';
  return `${head.name}${role}${head.active ? ' · working' : ''}`;
}

/* ---------------------------------------------------------------------------------------------
 * Hall geometry, in SVG user units. The floor plane from `seatLayout` (dais at the origin,
 * x right, z toward the user) maps to SVG with z as y (down = the user's side), scaled so the
 * outermost amphitheater row fits a 1000-unit-wide viewBox. Seat, ring and orb sizes shrink
 * with density, down to a tappable minimum.
 * ------------------------------------------------------------------------------------------- */

export const VIEW_WIDTH = 1000;
/** Floor scale for a single arc: the inner row sits at 38% of the width. */
const SINGLE_ROW_SCALE = 380;
/** Room kept between the outermost seat centre and the side edges. */
const EDGE_PAD = 80;
export const MAX_SEAT_R = 40;
/** Smallest seat radius: about 26 CSS px across at 1280 px wide, before the hit margin. */
export const MIN_SEAT_R = 12;

/** Sizes of one seat's drawing, all derived from the seat radius. */
export interface HallDims {
  seatR: number;
  statusR: number;
  selectR: number;
  focusR: number;
  /** Distance from the seat centre to its sub-agent orbs. */
  orbitPx: number;
  orbR: number;
  /** Seat radius relative to the largest seat, for scaling strokes and badges. */
  k: number;
  daisR: number;
}

export interface HallSeat extends Seat {
  /** Seat centre in SVG units. */
  px: number;
  py: number;
}

export interface HallGeometry {
  seats: HallSeat[];
  /** SVG units per layout unit. */
  scale: number;
  tiers: number;
  /** Radius (SVG units) of each amphitheater row. */
  rowRadii: number[];
  /** Angular extent (radians) of each row's floor step: its seats plus a seat's width each side. */
  rowArcs: { radius: number; from: number; to: number }[];
  dims: HallDims;
  view: { x: number; y: number; w: number; h: number };
  /** Names fit under seats only on a single arc; denser halls show initials. */
  showCaptions: boolean;
  /** Outer edge of the floor's tick band. */
  floorOuter: number;
  /** Baseline of the "YOU" marker on the user's side. */
  youY: number;
  /**
   * The Head's medallion, centred on the dais rim on the user's side (null without a Head).
   * The mode and phase captions move down to make room for its name (`headCaptionShift`).
   */
  head: { y: number; r: number } | null;
}

/** How far the mode and phase captions move down to fit the Head's name line. */
export const headCaptionShift = (compact: boolean) => (compact ? 36 : 28);

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function hallGeometry(count: number, withHead = false): HallGeometry {
  const layout = seatLayout(count);
  const extent = layoutExtent(layout);
  const tiers = layout.reduce((max, s) => Math.max(max, s.tier + 1), 0);
  const scale =
    tiers <= 1
      ? SINGLE_ROW_SCALE
      : Math.min(SINGLE_ROW_SCALE, (VIEW_WIDTH / 2 - EDGE_PAD) / extent);

  // Pitch: the tightest chord between row neighbours, and the gap between rows.
  let chord = Infinity;
  for (let i = 1; i < layout.length; i += 1) {
    const a = layout[i - 1]!;
    const b = layout[i]!;
    if (a.tier === b.tier) chord = Math.min(chord, Math.hypot(a.x - b.x, a.z - b.z) * scale);
  }
  const rowRadii = Array.from({ length: tiers }, (_, t) => {
    const seat = layout.find((s) => s.tier === t);
    return (seat?.radius ?? 1) * scale;
  });
  const rowGap = tiers > 1 ? rowRadii[1]! - rowRadii[0]! : Infinity;
  // A seat's orbs reach ~2.3 seat radii outward and sideways; leave room for the neighbour's ring.
  const seatR = clamp(Math.min(rowGap / 3.6, chord / 4.6), MIN_SEAT_R, MAX_SEAT_R);
  const dims: HallDims = {
    seatR,
    statusR: seatR * 1.25,
    selectR: seatR * 1.475,
    focusR: seatR * 1.65,
    orbitPx: seatR * 2.05,
    orbR: seatR * 0.2125,
    k: seatR / MAX_SEAT_R,
    daisR: clamp(scale * 0.42, 56, 92),
  };

  const seats = layout.map((s) => ({ ...s, px: s.x * scale, py: s.z * scale }));
  const rowArcs = rowRadii.map((radius, t) => {
    const angles = layout.filter((s) => s.tier === t).map((s) => s.angle);
    const pad = (seatR * 1.7) / radius;
    return { radius, from: Math.min(...angles) - pad, to: Math.max(...angles) + pad };
  });
  const reach = dims.orbitPx + dims.orbR + 2;
  const outer = (rowRadii.at(-1) ?? scale) + reach;
  const top = -(outer + 28);
  const lowestSeat = seats.reduce((max, s) => Math.max(max, s.py), -Infinity);
  const captionBottom = dims.daisR + 80 + (withHead ? headCaptionShift(true) : 0);
  const bottom = Math.max(lowestSeat + reach + 24, captionBottom + 125);

  return {
    seats,
    scale,
    tiers,
    rowRadii,
    rowArcs,
    dims,
    view: { x: -VIEW_WIDTH / 2, y: top, w: VIEW_WIDTH, h: bottom - top },
    showCaptions: tiers <= 1,
    floorOuter: outer + 7,
    youY: bottom - 33,
    head: withHead ? { y: dims.daisR + 26, r: 15 } : null,
  };
}
