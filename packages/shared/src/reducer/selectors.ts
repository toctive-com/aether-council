import type { AgentId } from '../schema/ids.js';
import type {
  AgentStatus,
  PingView,
  SessionView,
  SubAgentView,
  TranscriptEntry,
} from './session-view.js';

/**
 * Derives an agent's HUD status. Precedence: speaking > flagged (hand raised) >
 * consulting sub-agents > listening (someone else holds the floor or the spotlight) > idle.
 */
export function selectAgentStatus(view: SessionView, agentId: AgentId): AgentStatus {
  const runtime = view.agents[agentId];
  if (!runtime) return 'idle';
  if (view.activeSpeaker?.agentId === agentId) return 'speaking';
  if (runtime.pendingPing !== null) return 'flagged';
  if (Object.values(runtime.subAgents).some((s) => s.status === 'working')) return 'consulting';
  const floorHeldByOther =
    (view.activeSpeaker !== null && view.activeSpeaker.agentId !== agentId) ||
    (view.spotlightAgentId !== null && view.spotlightAgentId !== agentId);
  return floorHeldByOther ? 'listening' : 'idle';
}

export function selectAgentStatuses(view: SessionView): Record<AgentId, AgentStatus> {
  const out: Record<AgentId, AgentStatus> = {};
  for (const agent of view.council.agents) out[agent.id] = selectAgentStatus(view, agent.id);
  return out;
}

/** Sub-agents of one council agent, in council-config order. */
export function selectSubAgents(view: SessionView, agentId: AgentId): SubAgentView[] {
  const runtime = view.agents[agentId];
  const config = view.council.agents.find((a) => a.id === agentId);
  if (!runtime || !config) return [];
  return config.subAgents.flatMap((s) => {
    const sub = runtime.subAgents[s.id];
    return sub ? [sub] : [];
  });
}

export interface PendingPing extends PingView {
  readonly agentId: AgentId;
}

/** Raised hands, oldest first, so the HUD can queue invitations fairly. */
export function selectPendingPings(view: SessionView): PendingPing[] {
  return view.council.agents
    .flatMap((a) => {
      const ping = view.agents[a.id]?.pendingPing;
      return ping ? [{ agentId: a.id, ...ping }] : [];
    })
    .sort((a, b) => a.seq - b.seq);
}

/** The transcript drawer tabs: All Council, Selected Agent + Sub-Agents, Goal Plan. */
export type TranscriptFilter =
  | { readonly kind: 'all' }
  | { readonly kind: 'agent'; readonly agentId: AgentId }
  | { readonly kind: 'plan' };

/**
 * "all" hides raw sub-agent findings (they surface through citations); "agent" shows
 * everything that involves the agent, including its squad's findings; "plan" shows plan
 * contributions only.
 */
export function selectTranscript(
  view: SessionView,
  filter: TranscriptFilter,
): readonly TranscriptEntry[] {
  switch (filter.kind) {
    case 'all':
      return view.transcript.filter((e) => e.kind !== 'finding');
    case 'plan':
      return view.transcript.filter(
        (e) => e.kind === 'agent' && e.turnKind === 'plan_contribution',
      );
    case 'agent':
      return view.transcript.filter((e) => involvesAgent(e, filter.agentId));
  }
}

function involvesAgent(e: TranscriptEntry, agentId: AgentId): boolean {
  switch (e.kind) {
    case 'user':
      return (
        e.targetAgentId === agentId || e.mentions.includes(agentId) || e.mentions.includes('all')
      );
    case 'agent':
    case 'finding':
    case 'ping':
      return e.agentId === agentId;
    case 'deferral':
      return e.agentId === agentId || e.toAgentId === agentId;
    case 'challenge':
      return e.challengerId === agentId || e.targetAgentId === agentId;
    case 'head_directive':
      return e.targetAgentIds.includes(agentId);
    case 'head_action':
      return e.agentId === agentId;
  }
}

/** True while the orchestrator still produces events for this session. */
export function selectIsLive(view: SessionView): boolean {
  return view.closed === null;
}

/**
 * True when the user may act: the opening round is over (`awaiting_user` or `spotlight`),
 * the council is not answering a message or invitation, and the session is still open.
 * Mirrors the server's `awaiting_user` command status.
 */
export function selectFloorOpen(view: SessionView): boolean {
  return (
    view.closed === null &&
    !view.responding &&
    view.activeSpeaker === null &&
    (view.phase === 'awaiting_user' || view.phase === 'spotlight')
  );
}
