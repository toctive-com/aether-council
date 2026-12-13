import {
  type AgentId,
  type AgentStatus,
  type CouncilAgent,
  type CouncilConfig,
  type SessionMode,
  type SessionPhase,
  type Severity,
  type SubAgentStatus,
} from '@aether/shared';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { orbitLayout } from '../../scene3d/layout';
import {
  MODE_LABELS,
  STATUS_LABELS,
  SUB_AGENT_STATUS_LABELS,
  HEAD_COLOR,
  agentInitials,
  describeHead,
  describeSeat,
  hallGeometry,
  headCaptionShift,
  idleHallAgent,
  phaseLabel,
  truncate,
  wrapLabel,
  type HallAgentState,
  type HallDims,
  type HallGeometry,
  type HallHead,
  type HallSeat,
} from './hall-state';

export type { HallAgentState, HallHead } from './hall-state';

export interface Hall2DProps {
  council: CouncilConfig;
  /** Per-agent state; agents missing from the record render as idle with idle sub-agents (preview mode). */
  agents: Readonly<Record<AgentId, HallAgentState>>;
  mode: SessionMode;
  /** Current session phase, or null for a preview with no session. */
  phase: SessionPhase | null;
  activeSpeakerId: AgentId | null;
  spotlightAgentId: AgentId | null;
  selectedAgentId: AgentId | null;
  onSelectAgent: (agentId: AgentId | null) => void;
  /** The Head of Council, drawn as a medallion on the dais; omitted, the hall shows none. */
  head?: HallHead | undefined;
  className?: string;
}

/** Containers narrower than this (CSS px) drop seat captions and enlarge text. */
const COMPACT_BELOW_PX = 560;

const STATUS_COLOR: Readonly<Record<AgentStatus, string>> = {
  idle: 'var(--color-status-idle)',
  consulting: 'var(--color-status-consulting)',
  speaking: 'var(--color-status-speaking)',
  listening: 'var(--color-status-listening)',
  flagged: 'var(--color-status-flagged)',
};

const SEVERITY_COLOR: Readonly<Record<Severity, string>> = {
  info: 'var(--color-severity-info)',
  notable: 'var(--color-severity-notable)',
  critical: 'var(--color-severity-critical)',
};

const SUB_STATUS_COLOR: Readonly<Record<SubAgentStatus, string>> = {
  idle: 'var(--color-status-idle)',
  working: 'var(--color-status-consulting)',
  done: 'var(--color-success)',
};

interface PlacedSeat {
  agent: CouncilAgent;
  state: HallAgentState;
  seat: HallSeat;
  x: number;
  y: number;
}

type ViewBox = HallGeometry['view'];

const fmt = (n: number) => Math.round(n * 100) / 100;

/** SVG arc path on a circle around the dais, from angle `a0` to `a1` (radians, clockwise). */
function arcPath(r: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const p = (a: number) => `${fmt(Math.cos(a) * r)} ${fmt(Math.sin(a) * r)}`;
  return `M ${p(a0)} A ${fmt(r)} ${fmt(r)} 0 ${large} 1 ${p(a1)}`;
}

/**
 * Top-down SVG view of the council hall: seats on an arc (or a tiered amphitheater above 8
 * agents) around the topic core, with status rings, sub-agent orbs, speaker beams and
 * hover/focus tooltips. It is the WebGL fallback and renders a static preview when `phase`
 * is null.
 */
export function Hall2D(props: Hall2DProps): JSX.Element {
  const {
    council,
    agents,
    mode,
    phase,
    activeSpeakerId,
    spotlightAgentId,
    selectedAgentId,
    head,
    className,
  } = props;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const rootRef = useRef<HTMLDivElement>(null);
  const compact = useIsCompact(rootRef);
  const [hoveredId, setHoveredId] = useState<AgentId | null>(null);
  const [focusedId, setFocusedId] = useState<AgentId | null>(null);

  const hasHead = head !== undefined;
  const geometry = useMemo(
    () => hallGeometry(council.agents.length, hasHead),
    [council.agents.length, hasHead],
  );
  const { view, dims } = geometry;
  const showCaptions = geometry.showCaptions && !compact;

  const seats: PlacedSeat[] = council.agents.map((agent, i) => {
    const seat = geometry.seats[i]!;
    return {
      agent,
      state: agents[agent.id] ?? idleHallAgent(agent),
      seat,
      x: seat.px,
      y: seat.py,
    };
  });
  const byId = new Map(seats.map((s) => [s.agent.id, s]));
  const speaker = activeSpeakerId !== null ? byId.get(activeSpeakerId) : undefined;
  const spotlit =
    speaker === undefined && spotlightAgentId !== null ? byId.get(spotlightAgentId) : undefined;
  const floorHolder = speaker ?? spotlit;
  const selected = selectedAgentId !== null ? byId.get(selectedAgentId) : undefined;
  const live = phase !== null;

  const tooltipId = `${uid}-tooltip`;
  const tooltipSeat = byId.get(hoveredId ?? focusedId ?? '');

  // Without captions, the speaker and the selected agent still get a name callout.
  const callouts = showCaptions
    ? []
    : [...new Set([speaker, selected].filter((s): s is PlacedSeat => s !== undefined))];

  const toggle = (id: AgentId) => props.onSelectAgent(selectedAgentId === id ? null : id);

  const onFloorClick = () => {
    if (selectedAgentId !== null) props.onSelectAgent(null);
  };

  const focusSeat = (index: number) => {
    const buttons = rootRef.current?.querySelectorAll<SVGGElement>('[data-hall-seat]');
    if (!buttons || buttons.length === 0) return;
    const n = buttons.length;
    buttons[((index % n) + n) % n]?.focus();
  };

  return (
    <div
      ref={rootRef}
      data-testid="hall-2d"
      data-mode={mode}
      data-phase={phase ?? 'preview'}
      data-tiers={geometry.tiers}
      className={`relative w-full select-none ${className ?? ''}`}
      style={{ aspectRatio: `${fmt(view.w)} / ${fmt(view.h)}` }}
    >
      <svg
        role="group"
        aria-label={`${council.name} hall — ${MODE_LABELS[mode]}, ${phaseLabel(phase)}`}
        width="100%"
        height="100%"
        viewBox={`${fmt(view.x)} ${fmt(view.y)} ${fmt(view.w)} ${fmt(view.h)}`}
        preserveAspectRatio="xMidYMid meet"
        className="block h-full w-full overflow-visible font-display"
        onClick={onFloorClick}
      >
        <HallDefs uid={uid} />
        <rect
          x={view.x}
          y={view.y}
          width={view.w}
          height={view.h}
          fill="transparent"
          data-testid="hall-floor"
        />
        <Floor uid={uid} geometry={geometry} seats={seats} compact={compact} />

        {floorHolder && (
          <Beam
            id={`${uid}-beam`}
            x={floorHolder.x}
            y={floorHolder.y}
            halfWidth={dims.seatR + 14 * dims.k}
            strength={speaker ? 1 : 0.5}
            color={speaker ? 'var(--color-status-speaking)' : 'var(--color-accent)'}
          />
        )}

        <Dais
          uid={uid}
          mode={mode}
          phase={phase}
          live={live}
          compact={compact}
          r={dims.daisR}
          captionShift={hasHead ? headCaptionShift(compact) : 0}
        />
        {head && geometry.head && (
          <HeadMarker head={head} y={geometry.head.y} r={geometry.head.r} compact={compact} />
        )}

        {seats.map((s) => (
          <SeatView
            key={s.agent.id}
            uid={uid}
            placed={s}
            dims={dims}
            scale={geometry.scale}
            compact={compact}
            showCaption={showCaptions}
            selected={selectedAgentId === s.agent.id}
            facing={
              s.state.status === 'listening' && floorHolder && floorHolder !== s
                ? Math.atan2(floorHolder.y - s.y, floorHolder.x - s.x)
                : null
            }
            describedBy={tooltipSeat === s ? tooltipId : undefined}
            onToggle={() => toggle(s.agent.id)}
            onMove={(delta) => focusSeat(s.seat.index + delta)}
            onMoveTo={(edge) => focusSeat(edge === 'first' ? 0 : seats.length - 1)}
            onHover={(on) =>
              setHoveredId((cur) => (on ? s.agent.id : cur === s.agent.id ? null : cur))
            }
            onFocusChange={(on) =>
              setFocusedId((cur) => (on ? s.agent.id : cur === s.agent.id ? null : cur))
            }
          />
        ))}

        {callouts.map((s) => (
          <NameCallout
            key={s.agent.id}
            placed={s}
            dims={dims}
            view={view}
            compact={compact}
            speaking={s === speaker}
          />
        ))}
      </svg>

      {tooltipSeat && (
        <SeatTooltip id={tooltipId} placed={tooltipSeat} view={view} clearance={dims.focusR} />
      )}
    </div>
  );
}

/** Tracks whether the hall is rendered narrower than `COMPACT_BELOW_PX`. */
function useIsCompact(ref: RefObject<HTMLDivElement | null>): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = (width: number) => setCompact(width > 0 && width < COMPACT_BELOW_PX);
    measure(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) measure(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return compact;
}

/* ------------------------------------------------------------------------------------------- */

function HallDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <radialGradient id={`${uid}-floor`}>
        <stop offset="0%" style={{ stopColor: 'var(--color-hall-glow)', stopOpacity: 0.95 }} />
        <stop offset="70%" style={{ stopColor: 'var(--color-hall-glow)', stopOpacity: 0.35 }} />
        <stop offset="100%" style={{ stopColor: 'var(--color-hall)', stopOpacity: 0 }} />
      </radialGradient>
      <radialGradient id={`${uid}-core`}>
        <stop offset="0%" style={{ stopColor: 'var(--color-accent)', stopOpacity: 0.55 }} />
        <stop offset="45%" style={{ stopColor: 'var(--color-accent-strong)', stopOpacity: 0.18 }} />
        <stop offset="100%" style={{ stopColor: 'var(--color-accent-strong)', stopOpacity: 0 }} />
      </radialGradient>
      <radialGradient id={`${uid}-speak`}>
        <stop
          offset="40%"
          style={{ stopColor: 'var(--color-status-speaking)', stopOpacity: 0.5 }}
        />
        <stop offset="100%" style={{ stopColor: 'var(--color-status-speaking)', stopOpacity: 0 }} />
      </radialGradient>
      <filter id={`${uid}-glow`} x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="6" />
      </filter>
    </defs>
  );
}

/**
 * Architectural floor inlay: concentric rings, a stepped band for each amphitheater row,
 * a tick band and faint radials toward each seat.
 */
function Floor({
  uid,
  geometry,
  seats,
  compact,
}: {
  uid: string;
  geometry: HallGeometry;
  seats: PlacedSeat[];
  compact: boolean;
}) {
  const { dims, rowArcs, scale, floorOuter, youY } = geometry;
  const ticks = Array.from({ length: 72 }, (_, i) => (i * Math.PI * 2) / 72);
  const line = { stroke: 'var(--color-line)' };
  const dense = seats.length > 16;
  const band = dims.seatR * 2.9;
  return (
    <g aria-hidden="true" pointerEvents="none">
      <circle r={floorOuter + 20} fill={`url(#${uid}-floor)`} />
      <circle r={dims.daisR + 48} fill="none" style={line} strokeWidth={1.5} opacity={0.9} />
      <circle r={scale * 0.55} fill="none" style={line} strokeWidth={1} opacity={0.5} />
      <circle
        r={scale * 0.76}
        fill="none"
        style={line}
        strokeWidth={1}
        opacity={0.4}
        strokeDasharray="2 10"
      />
      <circle r={floorOuter + 6} fill="none" style={line} strokeWidth={1} opacity={0.35} />

      {/* amphitheater steps: a faint band per row with crisp edges */}
      {rowArcs.map(({ radius: r, from, to }, t) => (
        <g key={t} data-testid="row-arc">
          <path
            d={arcPath(r, from, to)}
            fill="none"
            style={{ stroke: 'var(--color-panel-raised)' }}
            strokeWidth={band}
            strokeLinecap="butt"
            opacity={0.32}
          />
          <path
            d={arcPath(r + band / 2, from, to)}
            fill="none"
            style={line}
            strokeWidth={1}
            opacity={0.55}
          />
          <path
            d={arcPath(r - band / 2, from, to)}
            fill="none"
            style={line}
            strokeWidth={1}
            opacity={0.35}
            strokeDasharray="1 5"
          />
        </g>
      ))}

      {ticks.map((a, i) => {
        const inner = floorOuter - (i % 6 === 0 ? 12 : 6);
        return (
          <line
            key={i}
            x1={fmt(Math.cos(a) * inner)}
            y1={fmt(Math.sin(a) * inner)}
            x2={fmt(Math.cos(a) * floorOuter)}
            y2={fmt(Math.sin(a) * floorOuter)}
            style={line}
            strokeWidth={i % 6 === 0 ? 1.5 : 1}
            opacity={0.45}
          />
        );
      })}
      {seats.map((s) => {
        const ux = Math.cos(s.seat.angle);
        const uy = Math.sin(s.seat.angle);
        const from = dims.daisR + 48;
        const to = s.seat.radius * scale - dims.focusR - 4;
        if (to <= from) return null;
        return (
          <line
            key={s.agent.id}
            x1={fmt(ux * from)}
            y1={fmt(uy * from)}
            x2={fmt(ux * to)}
            y2={fmt(uy * to)}
            style={line}
            strokeWidth={dense ? 1 : 1.25}
            opacity={dense ? 0.4 : 0.7}
          />
        );
      })}

      <g opacity={0.8}>
        <path
          d={`M -70 ${fmt(youY - 32)} Q 0 ${fmt(youY - 54)} 70 ${fmt(youY - 32)}`}
          fill="none"
          style={{ stroke: 'var(--color-accent)' }}
          strokeWidth={2}
          strokeLinecap="round"
          opacity={0.55}
        />
        <text
          y={fmt(youY)}
          textAnchor="middle"
          fontSize={compact ? 24 : 15}
          letterSpacing={5}
          style={{ fill: 'var(--color-faint)' }}
        >
          YOU
        </text>
      </g>
    </g>
  );
}

/** Soft light cone from the topic core to a seat. */
function Beam({
  id,
  x,
  y,
  halfWidth,
  strength,
  color,
}: {
  id: string;
  x: number;
  y: number;
  halfWidth: number;
  strength: number;
  color: string;
}) {
  const len = Math.hypot(x, y) || 1;
  const px = -y / len;
  const py = x / len;
  const near = 8;
  const points = [
    [px * near, py * near],
    [x + px * halfWidth, y + py * halfWidth],
    [x - px * halfWidth, y - py * halfWidth],
    [-px * near, -py * near],
  ]
    .map(([a, b]) => `${fmt(a!)},${fmt(b!)}`)
    .join(' ');
  return (
    <g aria-hidden="true" pointerEvents="none" data-testid="hall-beam">
      <defs>
        <linearGradient
          id={id}
          gradientUnits="userSpaceOnUse"
          x1={0}
          y1={0}
          x2={fmt(x)}
          y2={fmt(y)}
        >
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.05 * strength }} />
          <stop offset="70%" style={{ stopColor: color, stopOpacity: 0.26 * strength }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 0.36 * strength }} />
        </linearGradient>
      </defs>
      <polygon points={points} fill={`url(#${id})`} />
      <line
        x1={0}
        y1={0}
        x2={fmt(x)}
        y2={fmt(y)}
        style={{ stroke: color }}
        strokeWidth={1.5}
        opacity={0.35 * strength}
        strokeDasharray="1 7"
        strokeLinecap="round"
      />
    </g>
  );
}

/** The topic core: its silhouette follows the session mode; the caption shows mode and phase. */
function Dais({
  uid,
  mode,
  phase,
  live,
  compact,
  r,
  captionShift,
}: {
  uid: string;
  mode: SessionMode;
  phase: SessionPhase | null;
  live: boolean;
  compact: boolean;
  r: number;
  /** Room left under the dais for the Head's name. */
  captionShift: number;
}) {
  const pulse = live ? 'motion-safe:animate-[pulse-soft_4.8s_ease-in-out_infinite]' : '';
  return (
    <g pointerEvents="none">
      <g aria-hidden="true">
        <circle r={r + 26} style={{ fill: 'var(--color-hall)' }} opacity={0.65} />
        <circle
          r={r + 26}
          fill="none"
          style={{ stroke: 'var(--color-line-strong)' }}
          strokeWidth={1.5}
        />
        <circle
          r={r + 16}
          fill="none"
          style={{ stroke: 'var(--color-line)' }}
          strokeWidth={1}
          strokeDasharray="3 6"
        />
        <circle r={r + 22} fill={`url(#${uid}-core)`} className={pulse} />
        <g className={pulse} data-testid="hall-core" data-mode={mode}>
          <CoreShape mode={mode} uid={uid} r={r - 18} />
        </g>
      </g>
      <text
        y={r + captionShift + (compact ? 62 : 54)}
        textAnchor="middle"
        fontSize={compact ? 22 : 14}
        letterSpacing={4}
        style={{ fill: 'var(--color-faint)' }}
      >
        {MODE_LABELS[mode].toUpperCase()}
      </text>
      <text
        y={r + captionShift + (compact ? 100 : 80)}
        textAnchor="middle"
        fontSize={compact ? 32 : 20}
        fontWeight={600}
        letterSpacing={compact ? 2 : 2.5}
        style={{
          fill: live ? 'var(--color-ink)' : 'var(--color-muted)',
          fontVariant: 'small-caps',
        }}
        data-testid="hall-phase"
      >
        {phaseLabel(phase)}
      </text>
    </g>
  );
}

/**
 * The Head of Council: a gold crown medallion on the dais rim facing the user, with its name
 * underneath. It is not a seat (the Head is addressed from its own panel), so it is an image
 * with a text alternative rather than a button. While the Head works it glows and pulses.
 */
function HeadMarker({
  head,
  y,
  r,
  compact,
}: {
  head: HallHead;
  y: number;
  r: number;
  compact: boolean;
}) {
  const gold = { stroke: HEAD_COLOR };
  const s = r / 15;
  const crown = [
    [-7, 4],
    [-7, -3],
    [-3.5, 0.5],
    [0, -6],
    [3.5, 0.5],
    [7, -3],
    [7, 4],
  ]
    .map(([px, py]) => `${fmt(px! * s)},${fmt(y + py! * s)}`)
    .join(' ');
  return (
    <g
      role="img"
      aria-label={describeHead(head)}
      data-testid="hall-head"
      data-active={head.active ? 'true' : 'false'}
      pointerEvents="none"
    >
      {head.active && (
        <circle
          cy={fmt(y)}
          r={fmt(r + 7)}
          fill="none"
          style={gold}
          strokeWidth={2}
          opacity={0.55}
          className="motion-safe:animate-pulse-soft"
          data-testid="hall-head-halo"
        />
      )}
      <circle
        cy={fmt(y)}
        r={fmt(r)}
        style={{ fill: 'var(--color-panel-solid)', ...gold }}
        strokeWidth={head.active ? 2 : 1.25}
        strokeOpacity={head.active ? 1 : 0.6}
      />
      <polygon
        points={crown}
        fill={HEAD_COLOR}
        fillOpacity={head.active ? 0.95 : 0.45}
        style={gold}
        strokeWidth={1}
        strokeLinejoin="round"
      />
      <text
        y={fmt(y + r + (compact ? 21 : 13))}
        textAnchor="middle"
        fontSize={compact ? 20 : 12}
        fontWeight={600}
        letterSpacing={compact ? 1 : 1.5}
        fill={HEAD_COLOR}
        fillOpacity={head.active ? 1 : 0.7}
      >
        {truncate(head.name, 28)}
      </text>
    </g>
  );
}

function CoreShape({ mode, uid, r }: { mode: SessionMode; uid: string; r: number }) {
  const glow = `url(#${uid}-glow)`;
  switch (mode) {
    case 'problem': {
      // Faceted gem: hexagon outline, inner triangle facets and spokes.
      const hex = Array.from({ length: 6 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        return [Math.cos(a) * r, Math.sin(a) * r] as const;
      });
      const pts = hex.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
      const tri = [0, 2, 4]
        .map((i) => `${fmt(hex[i]![0] * 0.5)},${fmt(hex[i]![1] * 0.5)}`)
        .join(' ');
      const accent = { stroke: 'var(--color-accent)' };
      const fill = { fill: 'var(--color-accent-strong)', ...accent };
      return (
        <g>
          <polygon
            points={pts}
            style={fill}
            fillOpacity={0.12}
            strokeWidth={6}
            opacity={0.5}
            filter={glow}
          />
          <polygon points={pts} style={fill} fillOpacity={0.16} strokeWidth={2} />
          {hex.map(([x, y], i) => (
            <line
              key={i}
              x1={0}
              y1={0}
              x2={fmt(x)}
              y2={fmt(y)}
              style={accent}
              strokeWidth={1}
              opacity={0.45}
            />
          ))}
          <polygon
            points={tri}
            style={{ fill: 'var(--color-accent)', ...accent }}
            fillOpacity={0.28}
            strokeWidth={1.5}
          />
        </g>
      );
    }
    case 'debate': {
      // Two opposed lobes pressing against a contested seam.
      const lobe = r * 0.62;
      const off = r * 0.42;
      const left = { fill: 'var(--color-accent-strong)', stroke: 'var(--color-accent)' };
      const right = {
        fill: 'var(--color-status-consulting)',
        stroke: 'var(--color-status-consulting)',
      };
      return (
        <g>
          <circle
            cx={-off}
            r={lobe}
            style={left}
            fillOpacity={0.2}
            strokeWidth={6}
            opacity={0.45}
            filter={glow}
          />
          <circle
            cx={off}
            r={lobe}
            style={right}
            fillOpacity={0.14}
            strokeWidth={6}
            opacity={0.45}
            filter={glow}
          />
          <circle cx={-off} r={lobe} style={left} fillOpacity={0.2} strokeWidth={2} />
          <circle cx={off} r={lobe} style={right} fillOpacity={0.14} strokeWidth={2} />
          <line
            x1={0}
            y1={-lobe - 10}
            x2={0}
            y2={lobe + 10}
            style={{ stroke: 'var(--color-ink)' }}
            strokeWidth={1.5}
            opacity={0.55}
            strokeDasharray="4 5"
          />
          <circle cx={-off} r={5} style={{ fill: 'var(--color-accent)' }} />
          <circle cx={off} r={5} style={{ fill: 'var(--color-status-consulting)' }} />
        </g>
      );
    }
    case 'goal': {
      // Lattice: a diamond scaffold with a grid of nodes converging on a target.
      const d = r * 0.95;
      const steps = [-0.5, 0, 0.5];
      const diamond = `0,${fmt(-d)} ${fmt(d)},0 0,${fmt(d)} ${fmt(-d)},0`;
      const green = { stroke: 'var(--color-success)' };
      const fill = { fill: 'var(--color-success)', ...green };
      return (
        <g>
          <polygon
            points={diamond}
            style={fill}
            fillOpacity={0.08}
            strokeWidth={6}
            opacity={0.45}
            filter={glow}
          />
          <polygon points={diamond} style={fill} fillOpacity={0.1} strokeWidth={2} />
          {steps.map((t) => (
            <g key={t} style={green} strokeWidth={1} opacity={0.55}>
              {/* lines parallel to each diamond edge */}
              <line
                x1={fmt(-d / 2 + t * d)}
                y1={fmt(-d / 2 - t * d)}
                x2={fmt(d / 2 + t * d)}
                y2={fmt(d / 2 - t * d)}
              />
              <line
                x1={fmt(d / 2 + t * d)}
                y1={fmt(-d / 2 + t * d)}
                x2={fmt(-d / 2 + t * d)}
                y2={fmt(d / 2 + t * d)}
              />
            </g>
          ))}
          {steps.flatMap((u) =>
            steps.map((v) => (
              <circle
                key={`${u}:${v}`}
                cx={fmt((u - v) * d)}
                cy={fmt((u + v) * d)}
                r={u === 0 && v === 0 ? 6 : 3.5}
                style={{ fill: 'var(--color-success)' }}
                opacity={u === 0 && v === 0 ? 1 : 0.8}
              />
            )),
          )}
        </g>
      );
    }
  }
}

/* ------------------------------------------------------------------------------------------- */

interface SeatViewProps {
  uid: string;
  placed: PlacedSeat;
  dims: HallDims;
  /** SVG units per layout unit, to convert orbit offsets. */
  scale: number;
  compact: boolean;
  showCaption: boolean;
  selected: boolean;
  /** Direction (radians, SVG space) toward whoever holds the floor, for listening seats. */
  facing: number | null;
  describedBy: string | undefined;
  onToggle: () => void;
  onMove: (delta: number) => void;
  onMoveTo: (edge: 'first' | 'last') => void;
  onHover: (on: boolean) => void;
  onFocusChange: (on: boolean) => void;
}

function SeatView({
  uid,
  placed,
  dims,
  scale,
  compact,
  showCaption,
  selected,
  facing,
  describedBy,
  onToggle,
  onMove,
  onMoveTo,
  onHover,
  onFocusChange,
}: SeatViewProps) {
  const { agent, state, seat, x, y } = placed;
  const { seatR, statusR, selectR, focusR, orbR, k } = dims;
  const status = state.status;
  const color = agent.color;

  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    onToggle();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    switch (e.key) {
      case 'Enter':
      case ' ':
      case 'Spacebar':
        e.preventDefault();
        onToggle();
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        e.preventDefault();
        onMove(1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault();
        onMove(-1);
        break;
      case 'Home':
        e.preventDefault();
        onMoveTo('first');
        break;
      case 'End':
        e.preventDefault();
        onMoveTo('last');
        break;
    }
  };

  const orbs = orbitLayout(state.subAgents.length, seat.angle, dims.orbitPx / scale);

  return (
    <g
      transform={`translate(${fmt(x)} ${fmt(y)})`}
      role="button"
      tabIndex={0}
      // Without a caption the monogram is the only visible label, so the name must contain
      // it for speech-input users ("click PS"); WCAG 2.5.3 label in name.
      aria-label={
        showCaption
          ? describeSeat(agent, state)
          : `${agentInitials(agent.name)}, ${describeSeat(agent, state)}`
      }
      aria-pressed={selected}
      aria-describedby={describedBy}
      data-hall-seat=""
      data-captioned={showCaption || undefined}
      data-agent-id={agent.id}
      data-status={status}
      data-selected={selected || undefined}
      className="group cursor-pointer"
      // The global :focus-visible outline would box the seat; the dashed focus ring replaces it.
      style={{ outline: 'none' }}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
    >
      {/* generous hit area */}
      <circle r={selectR + 4} fill="transparent" />

      {status === 'speaking' && (
        <circle
          r={statusR + 26 * k}
          fill={`url(#${uid}-speak)`}
          className="motion-safe:animate-pulse-soft"
          pointerEvents="none"
        />
      )}

      {/* sub-agent working arcs (below the orbs and the seat) */}
      {state.subAgents.map((sub, i) => {
        if (sub.status !== 'working') return null;
        const o = orbs[i]!;
        return (
          <WorkArc
            key={`arc-${sub.id}`}
            ox={o.x * scale}
            oy={o.z * scale}
            statusR={statusR}
            orbR={orbR}
            k={k}
          />
        );
      })}

      {/* seat body */}
      <circle r={seatR} style={{ fill: 'var(--color-panel-solid)' }} />
      <circle
        r={seatR}
        fill={color}
        fillOpacity={0.16}
        stroke={color}
        strokeWidth={Math.max(1.5, 2.5 * k)}
      />
      <circle r={seatR * 0.82} fill="none" stroke={color} strokeOpacity={0.35} strokeWidth={1} />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fmt(seatR * (compact ? 0.85 : 0.6))}
        fontWeight={650}
        letterSpacing={0.5 * k}
        fill={color}
        aria-hidden="true"
      >
        {agentInitials(agent.name)}
      </text>

      <StatusRing status={status} r={statusR} k={k} />

      {facing !== null && (
        <g
          transform={`rotate(${fmt((facing * 180) / Math.PI)})`}
          pointerEvents="none"
          data-testid="facing-notch"
        >
          <path
            d={`M ${fmt(statusR + 2 * k)} ${fmt(-8 * k)} L ${fmt(statusR + 15 * k)} 0 L ${fmt(statusR + 2 * k)} ${fmt(8 * k)} Z`}
            style={{ fill: 'var(--color-status-listening)' }}
          />
        </g>
      )}

      {/* selection and focus rings: accent and focus colours, outside the status ring */}
      {selected && (
        <g pointerEvents="none" data-testid="selection-ring">
          <circle
            r={selectR}
            fill="none"
            style={{ stroke: 'var(--color-accent-strong)' }}
            strokeWidth={Math.max(3, 6 * k)}
            opacity={0.25}
          />
          <circle
            r={selectR}
            fill="none"
            style={{ stroke: 'var(--color-accent)' }}
            strokeWidth={Math.max(1.75, 2.5 * k)}
          />
        </g>
      )}
      <circle
        r={focusR}
        fill="none"
        style={{ stroke: 'var(--color-focus)' }}
        strokeWidth={Math.max(1.5, 2 * k)}
        strokeDasharray={`${fmt(5 * k + 1)} ${fmt(4 * k + 1)}`}
        pointerEvents="none"
        className="opacity-0 transition-opacity group-focus-visible:opacity-100"
      />

      {state.subAgents.map((sub, i) => {
        const o = orbs[i]!;
        return (
          <SubAgentOrb
            key={sub.id}
            x={o.x * scale}
            y={o.z * scale}
            r={orbR}
            status={sub.status}
            severity={sub.severity}
            color={color}
          />
        );
      })}

      {status === 'flagged' && (
        <g
          transform={`translate(${fmt(statusR * 0.72)} ${fmt(-statusR * 0.72)})`}
          pointerEvents="none"
          data-testid="hand-badge"
        >
          <circle
            r={fmt(Math.max(8, 16 * k))}
            style={{ fill: 'var(--color-status-flagged)', stroke: 'var(--color-hall)' }}
            strokeWidth={Math.max(1.5, 2.5 * k)}
          />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={fmt(Math.max(9, 18 * k))}
            aria-hidden="true"
          >
            ✋
          </text>
        </g>
      )}

      {showCaption && (
        <SeatCaption agent={agent} status={status} angle={seat.angle} statusR={statusR} />
      )}
    </g>
  );
}

function StatusRing({ status, r, k }: { status: AgentStatus; r: number; k: number }) {
  const stroke = { stroke: STATUS_COLOR[status] };
  const w = (n: number) => Math.max(n * 0.55, n * k);
  switch (status) {
    case 'idle':
      return (
        <circle
          r={r}
          fill="none"
          style={stroke}
          strokeWidth={Math.max(1, 1.5 * k)}
          opacity={0.55}
          pointerEvents="none"
        />
      );
    case 'consulting':
      return (
        <circle
          r={r}
          fill="none"
          style={{ ...stroke, transformBox: 'fill-box', transformOrigin: 'center' }}
          strokeWidth={w(3)}
          strokeDasharray={`${fmt(7 * k + 1)} ${fmt(7 * k + 1)}`}
          strokeLinecap="round"
          className="motion-safe:animate-spin-slow"
          pointerEvents="none"
        />
      );
    case 'speaking':
      return (
        <g pointerEvents="none">
          <circle
            r={r}
            fill="none"
            style={stroke}
            strokeWidth={w(9)}
            opacity={0.3}
            className="motion-safe:animate-pulse-soft"
          />
          <circle r={r} fill="none" style={stroke} strokeWidth={w(3.5)} />
        </g>
      );
    case 'listening':
      return (
        <circle
          r={r}
          fill="none"
          style={stroke}
          strokeWidth={w(2)}
          opacity={0.85}
          pointerEvents="none"
        />
      );
    case 'flagged':
      return (
        <g pointerEvents="none">
          <circle r={r} fill="none" style={stroke} strokeWidth={w(7)} opacity={0.22} />
          <circle r={r} fill="none" style={stroke} strokeWidth={w(3)} />
        </g>
      );
  }
}

/** Faint curved arc from the seat's ring out to a working sub-agent orb. */
function WorkArc({
  ox,
  oy,
  statusR,
  orbR,
  k,
}: {
  ox: number;
  oy: number;
  statusR: number;
  orbR: number;
  k: number;
}) {
  const len = Math.hypot(ox, oy) || 1;
  const ux = ox / len;
  const uy = oy / len;
  const back = -0.65; // start a little around the ring so the arc reads as a curve
  const sx = (ux * Math.cos(back) - uy * Math.sin(back)) * statusR;
  const sy = (ux * Math.sin(back) + uy * Math.cos(back)) * statusR;
  const ex = ox - ux * (orbR + 2);
  const ey = oy - uy * (orbR + 2);
  const cx = ux * (len + 6 * k) + uy * 14 * k;
  const cy = uy * (len + 6 * k) - ux * 14 * k;
  return (
    <path
      d={`M ${fmt(sx)} ${fmt(sy)} Q ${fmt(cx)} ${fmt(cy)} ${fmt(ex)} ${fmt(ey)}`}
      fill="none"
      style={{ stroke: 'var(--color-status-consulting)' }}
      strokeWidth={Math.max(1, 1.5 * k)}
      strokeDasharray="2 4"
      strokeLinecap="round"
      opacity={0.6}
      pointerEvents="none"
      data-testid="work-arc"
    />
  );
}

function SubAgentOrb({
  x,
  y,
  r,
  status,
  severity,
  color,
}: {
  x: number;
  y: number;
  r: number;
  status: SubAgentStatus;
  severity: Severity | null;
  color: string;
}) {
  return (
    <g
      transform={`translate(${fmt(x)} ${fmt(y)})`}
      pointerEvents="none"
      data-testid="sub-agent-orb"
      data-status={status}
    >
      {status === 'idle' && (
        <circle
          r={fmt(r * 0.88)}
          style={{ fill: 'var(--color-hall)' }}
          stroke={color}
          strokeOpacity={0.45}
          strokeWidth={Math.max(1, r * 0.18)}
        />
      )}
      {status === 'working' && (
        <>
          <circle
            r={fmt(r * 1.45)}
            style={{ fill: 'var(--color-status-consulting)' }}
            opacity={0.18}
          />
          <circle
            r={fmt(r)}
            style={{ fill: 'var(--color-status-consulting)' }}
            className="motion-safe:animate-pulse-soft"
          />
        </>
      )}
      {status === 'done' && (
        <>
          <circle r={fmt(r)} fill={color} stroke="rgb(255 255 255 / 0.35)" strokeWidth={1} />
          {severity && (
            <circle
              cx={fmt(r * 0.7)}
              cy={fmt(-r * 0.7)}
              r={fmt(Math.max(2, r * 0.42))}
              style={{ fill: SEVERITY_COLOR[severity], stroke: 'var(--color-hall)' }}
              strokeWidth={1.25}
              data-severity={severity}
            />
          )}
        </>
      )}
    </g>
  );
}

/**
 * Name and status/role caption for single-arc halls. It sits on the dais side of the seat,
 * which `orbitLayout` keeps free of orbs (they fan within ±90° of the outward direction).
 */
function SeatCaption({
  agent,
  status,
  angle,
  statusR,
}: {
  agent: CouncilAgent;
  status: AgentStatus;
  angle: number;
  statusR: number;
}) {
  const ix = -Math.cos(angle);
  const iy = -Math.sin(angle);
  const side = Math.abs(ix) > 0.6;
  const gap = statusR + (side ? 24 : 16);
  const anchor = side ? (ix > 0 ? 'start' : 'end') : 'middle';
  const bx = ix * gap;
  const by = iy * gap;
  const nameLines = wrapLabel(agent.name, 16, 2);
  const lineHeight = 21;
  const blockHeight = nameLines.length * lineHeight + 19;
  const top = side ? by - blockHeight / 2 : iy >= 0 ? by - 4 : by - blockHeight;
  const secondary =
    status === 'idle' ? truncate(agent.roleTitle, 22) : STATUS_LABELS[status].toUpperCase();
  const halo = { paintOrder: 'stroke', stroke: 'var(--color-hall)' } as const;
  return (
    <g pointerEvents="none" aria-hidden="true" data-testid="seat-caption">
      <text
        x={fmt(bx)}
        y={fmt(top + 17)}
        textAnchor={anchor}
        fontSize={19}
        fontWeight={600}
        style={{ fill: 'var(--color-ink)', ...halo }}
        strokeWidth={4}
        strokeOpacity={0.85}
      >
        {nameLines.map((line, i) => (
          <tspan key={i} x={fmt(bx)} dy={i === 0 ? 0 : lineHeight}>
            {line}
          </tspan>
        ))}
      </text>
      <text
        x={fmt(bx)}
        y={fmt(top + nameLines.length * lineHeight + 14)}
        textAnchor={anchor}
        fontSize={status === 'idle' ? 14 : 12.5}
        letterSpacing={status === 'idle' ? 0.3 : 1.8}
        fontWeight={status === 'idle' ? 400 : 600}
        style={{ fill: status === 'idle' ? 'var(--color-muted)' : STATUS_COLOR[status], ...halo }}
        strokeWidth={4}
        strokeOpacity={0.85}
      >
        {secondary}
      </text>
    </g>
  );
}

/**
 * Name tag for the speaker or the selected agent when seats show initials only. Drawn above
 * everything on the dais side of the seat and kept inside the viewBox.
 */
function NameCallout({
  placed,
  dims,
  view,
  compact,
  speaking,
}: {
  placed: PlacedSeat;
  dims: HallDims;
  view: ViewBox;
  compact: boolean;
  speaking: boolean;
}) {
  const { agent, x, y, seat } = placed;
  const name = truncate(agent.name, 26);
  const fontSize = compact ? 24 : 17;
  const height = fontSize * 1.65;
  const width = Array.from(name).length * fontSize * 0.58 + fontSize * 1.4;
  const ix = -Math.cos(seat.angle);
  const iy = -Math.sin(seat.angle);
  const half = width / 2;
  // Centre the tag just past the focus ring: its edge along the inward direction touches it.
  const edge = Math.min(
    half / Math.max(Math.abs(ix), 1e-6),
    height / 2 / Math.max(Math.abs(iy), 1e-6),
  );
  const dist = dims.focusR + 6 + edge;
  const cx = Math.min(Math.max(x + ix * dist, view.x + half + 6), view.x + view.w - half - 6);
  const cy = Math.min(
    Math.max(y + iy * dist, view.y + height / 2 + 4),
    view.y + view.h - height / 2 - 4,
  );
  const accent = speaking ? 'var(--color-status-speaking)' : 'var(--color-accent)';
  return (
    <g
      transform={`translate(${fmt(cx)} ${fmt(cy)})`}
      pointerEvents="none"
      aria-hidden="true"
      data-testid="name-callout"
      data-agent-id={agent.id}
    >
      <rect
        x={fmt(-half)}
        y={fmt(-height / 2)}
        width={fmt(width)}
        height={fmt(height)}
        rx={fmt(height / 2)}
        style={{ fill: 'var(--color-panel-solid)', stroke: accent }}
        strokeWidth={1.5}
        fillOpacity={0.92}
      />
      <circle cx={fmt(-half + fontSize * 0.7)} r={fmt(fontSize * 0.22)} fill={agent.color} />
      <text
        x={fmt(fontSize * 0.25)}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight={600}
        style={{ fill: 'var(--color-ink)' }}
      >
        {name}
      </text>
    </g>
  );
}

/* ------------------------------------------------------------------------------------------- */

/** HTML tooltip over the SVG, positioned in percentages so it tracks the seat at any size. */
function SeatTooltip({
  id,
  placed,
  view,
  clearance,
}: {
  id: string;
  placed: PlacedSeat;
  view: ViewBox;
  clearance: number;
}) {
  const { agent, state, x, y } = placed;
  const xPct = ((x - view.x) / view.w) * 100;
  const yPct = ((y - view.y) / view.h) * 100;
  const clearPct = ((clearance + 6) / view.h) * 100;
  const below = yPct < 55;
  const width = 'min(18rem, 100% - 16px)';
  const style: CSSProperties = {
    width,
    left: `clamp(8px, calc(${fmt(xPct)}% - ${width} / 2), calc(100% - 8px - ${width}))`,
    ...(below ? { top: `${fmt(yPct + clearPct)}%` } : { bottom: `${fmt(100 - yPct + clearPct)}%` }),
  };
  const configured = new Map(agent.subAgents.map((s) => [s.id, s]));
  const working = state.subAgents.filter((s) => s.status === 'working').length;

  return (
    <div
      id={id}
      role="tooltip"
      data-testid="hall-tooltip"
      data-agent-id={agent.id}
      className="panel pointer-events-none absolute z-10 px-3.5 py-3 text-left text-sm text-ink"
      style={style}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ background: agent.color }}
        />
        <span className="font-display font-semibold leading-tight">{agent.name}</span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted">
        <span>{agent.roleTitle}</span>
        <span
          className="font-semibold uppercase tracking-wider"
          style={{ color: STATUS_COLOR[state.status] }}
        >
          {STATUS_LABELS[state.status]}
        </span>
      </div>
      <p className="mt-2 text-[0.8125rem] leading-snug text-ink/90">{agent.scope.summary}</p>

      {state.pendingPing && (
        <p className="mt-2 rounded-md border border-status-flagged/40 bg-status-flagged/10 px-2 py-1.5 text-xs leading-snug text-status-flagged">
          <span aria-hidden>✋ </span>
          <span className="font-semibold">Hand raised:</span> {state.pendingPing.reasonInScope}
        </p>
      )}

      <div className="mt-2.5 border-t border-line pt-2">
        <div className="mb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-faint">
          {state.subAgents.length} sub-agent{state.subAgents.length === 1 ? '' : 's'}
          {working > 0 ? ` · ${working} working` : ''}
        </div>
        <ul className="space-y-0.5">
          {state.subAgents.map((sub) => (
            <li key={sub.id} className="flex items-center gap-2 text-xs">
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full"
                style={{
                  background:
                    sub.severity && sub.status === 'done'
                      ? SEVERITY_COLOR[sub.severity]
                      : SUB_STATUS_COLOR[sub.status],
                }}
              />
              <span className="min-w-0 flex-1 truncate text-muted">
                {configured.get(sub.id)?.name ?? sub.id}
              </span>
              <span className="shrink-0" style={{ color: SUB_STATUS_COLOR[sub.status] }}>
                {SUB_AGENT_STATUS_LABELS[sub.status]}
                {sub.status === 'done' && sub.severity ? ` · ${sub.severity}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
