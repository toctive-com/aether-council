import type { CouncilEvent, EventOfType } from '../events/protocol.js';
import type { AgentId, SubAgentId } from '../schema/ids.js';
import type {
  AgentEntry,
  AgentRuntime,
  Anomaly,
  SessionView,
  SubAgentView,
  TranscriptEntry,
} from './session-view.js';

export const DEFAULT_PACING = { speed: 1, paused: false } as const;
const MAX_ANOMALIES = 50;

export class SessionReducerError extends Error {
  override readonly name = 'SessionReducerError';
}

/**
 * Pure, immutable reducer from council events to a session view. The server uses it for
 * snapshots and exports; the client uses it for live UI state. Events at or below `lastSeq`
 * are ignored, so replaying after an SSE reconnect is idempotent.
 */
export function applyEvent(state: SessionView | null, event: CouncilEvent): SessionView {
  if (state === null) {
    if (event.type !== 'session:started') {
      throw new SessionReducerError(`First event must be session:started, got ${event.type}`);
    }
    return initialView(event);
  }
  if (event.sessionId !== state.sessionId) {
    throw new SessionReducerError(
      `Event for session ${event.sessionId} applied to session ${state.sessionId}`,
    );
  }
  if (event.seq <= state.lastSeq) return state;

  let next: SessionView = { ...state, lastSeq: event.seq };
  if (event.seq !== state.lastSeq + 1 && state.seqGap === null) {
    next = { ...next, seqGap: { expected: state.lastSeq + 1, received: event.seq } };
  }
  return reduce(next, event);
}

/** Folds a full event log; returns null for an empty log. */
export function reduceEvents(events: Iterable<CouncilEvent>): SessionView | null {
  let state: SessionView | null = null;
  for (const e of events) state = applyEvent(state, e);
  return state;
}

function initialView(e: EventOfType<'session:started'>): SessionView {
  const agents: Record<AgentId, AgentRuntime> = {};
  for (const agent of e.payload.council.agents) {
    const subAgents: Record<SubAgentId, SubAgentView> = {};
    for (const sub of agent.subAgents) {
      subAgents[sub.id] = {
        id: sub.id,
        status: 'idle',
        taskSummary: null,
        findingSummary: null,
        severity: null,
        sourceIds: [],
      };
    }
    agents[agent.id] = { subAgents, pendingPing: null };
  }
  return {
    sessionId: e.sessionId,
    startedAt: e.ts,
    mode: e.payload.mode,
    prompt: e.payload.prompt,
    seed: e.payload.seed,
    provider: e.payload.provider,
    council: e.payload.council,
    lastSeq: e.seq,
    phase: 'dispatch',
    pacing: DEFAULT_PACING,
    agents,
    activeSpeaker: null,
    spotlightAgentId: null,
    responding: false,
    transcript: [],
    messageIndex: {},
    plan: null,
    summary: null,
    head: { working: false, chat: [], latestSummary: null },
    sources: [],
    violations: [],
    closed: null,
    lastError: null,
    seqGap: e.seq === 1 ? null : { expected: 1, received: e.seq },
    anomalies: [],
  };
}

function reduce(s: SessionView, e: CouncilEvent): SessionView {
  switch (e.type) {
    case 'session:started':
      return anomaly(s, e.seq, 'Duplicate session:started ignored');

    case 'session:phase':
      return { ...s, phase: e.payload.phase };

    case 'session:pacing':
      return { ...s, pacing: { speed: e.payload.speed, paused: e.payload.paused } };

    case 'subagent:working':
      return updateSubAgent(s, e.seq, e.payload.councilAgentId, e.payload.subAgentId, () => ({
        status: 'working',
        taskSummary: e.payload.taskSummary,
        findingSummary: null,
        severity: null,
        sourceIds: [],
      }));

    case 'subagent:completed': {
      const { councilAgentId, subAgentId, findingSummary, severity } = e.payload;
      const sourceIds = e.payload.sourceIds ?? [];
      const updated = updateSubAgent(s, e.seq, councilAgentId, subAgentId, () => ({
        status: 'done',
        findingSummary,
        severity,
        sourceIds,
      }));
      if (updated.anomalies !== s.anomalies) return updated;
      const unknown = sourceIds.find((id) => !s.sources.some((x) => x.sourceId === id));
      return append(
        unknown === undefined ? updated : anomaly(updated, e.seq, `Unknown source ${unknown}`),
        {
          kind: 'finding',
          seq: e.seq,
          ts: e.ts,
          agentId: councilAgentId,
          subAgentId,
          findingSummary,
          severity,
          sourceIds,
        },
      );
    }

    case 'agent:speaking_start': {
      const p = e.payload;
      if (!(p.councilAgentId in s.agents))
        return anomaly(s, e.seq, `Unknown agent ${p.councilAgentId}`);
      if (p.messageId in s.messageIndex)
        return anomaly(s, e.seq, `Message ${p.messageId} already exists`);
      let next = s;
      if (s.activeSpeaker !== null) {
        next = anomaly(
          next,
          e.seq,
          `${p.councilAgentId} started speaking while ${s.activeSpeaker.agentId} was still speaking`,
        );
      }
      next = append(next, {
        kind: 'agent',
        seq: e.seq,
        ts: e.ts,
        messageId: p.messageId,
        agentId: p.councilAgentId,
        turnKind: p.turnKind,
        isSpotlightDiscussion: p.isSpotlightDiscussion,
        inReplyToMessageId: p.inReplyToMessageId ?? null,
        text: '',
        streaming: true,
        claims: [],
        scopeTags: [],
        citationsToSubAgents: [],
        citationsToSources: [],
      });
      return { ...next, activeSpeaker: { agentId: p.councilAgentId, messageId: p.messageId } };
    }

    case 'agent:token':
      return updateAgentEntry(s, e.seq, e.payload.messageId, e.payload.councilAgentId, (entry) =>
        entry.streaming
          ? { text: entry.text + e.payload.delta }
          : `Token for finished message ${entry.messageId}`,
      );

    case 'agent:message': {
      const p = e.payload;
      const unknown = (p.citationsToSources ?? []).find(
        (id) => !s.sources.some((x) => x.sourceId === id),
      );
      const checked = unknown === undefined ? s : anomaly(s, e.seq, `Unknown source ${unknown}`);
      return updateAgentEntry(checked, e.seq, p.messageId, p.councilAgentId, () => ({
        text: p.text,
        streaming: false,
        claims: p.claims,
        scopeTags: p.scopeTags,
        citationsToSubAgents: p.citationsToSubAgents,
        citationsToSources: p.citationsToSources ?? [],
      }));
    }

    case 'agent:speaking_end': {
      const p = e.payload;
      const next = updateAgentEntry(s, e.seq, p.messageId, p.councilAgentId, (entry) =>
        entry.streaming ? { streaming: false } : null,
      );
      const isActive =
        next.activeSpeaker?.messageId === p.messageId &&
        next.activeSpeaker.agentId === p.councilAgentId;
      return isActive ? { ...next, activeSpeaker: null } : next;
    }

    case 'agent:deferral':
      return append(s, {
        kind: 'deferral',
        seq: e.seq,
        ts: e.ts,
        agentId: e.payload.councilAgentId,
        messageId: e.payload.messageId,
        topic: e.payload.topic,
        toAgentId: e.payload.toAgentId,
      });

    case 'agent:scope_violation':
      return {
        ...s,
        violations: [
          ...s.violations,
          {
            seq: e.seq,
            agentId: e.payload.councilAgentId,
            messageId: e.payload.messageId,
            attemptedTag: e.payload.attemptedTag,
            action: e.payload.action,
            detail: e.payload.detail,
          },
        ],
      };

    case 'agent:domain_ping': {
      const { councilAgentId: agentId, ...ping } = e.payload;
      const runtime = s.agents[agentId];
      if (!runtime) return anomaly(s, e.seq, `Unknown agent ${agentId}`);
      const withPing = {
        ...s,
        agents: { ...s.agents, [agentId]: { ...runtime, pendingPing: { ...ping, seq: e.seq } } },
      };
      return append(withPing, { kind: 'ping', seq: e.seq, ts: e.ts, agentId, ...ping });
    }

    case 'agent:ping_resolved': {
      const runtime = s.agents[e.payload.councilAgentId];
      if (!runtime) return anomaly(s, e.seq, `Unknown agent ${e.payload.councilAgentId}`);
      if (runtime.pendingPing === null) return s;
      return {
        ...s,
        agents: { ...s.agents, [e.payload.councilAgentId]: { ...runtime, pendingPing: null } },
      };
    }

    case 'crossexam:challenge':
      return append(s, { kind: 'challenge', seq: e.seq, ts: e.ts, ...e.payload });

    case 'spotlight:changed': {
      const id = e.payload.councilAgentId;
      if (id !== null && !(id in s.agents)) return anomaly(s, e.seq, `Unknown agent ${id}`);
      return { ...s, spotlightAgentId: id };
    }

    case 'user:message':
      return append(s, { kind: 'user', seq: e.seq, ts: e.ts, ...e.payload });

    case 'session:exchange':
      return { ...s, responding: e.payload.state === 'started' };

    case 'source:added': {
      const p = e.payload;
      if (s.sources.some((x) => x.sourceId === p.sourceId))
        return anomaly(s, e.seq, `Source ${p.sourceId} already exists`);
      if (p.foundBy !== null && !(p.foundBy.councilAgentId in s.agents))
        return anomaly(s, e.seq, `Unknown agent ${p.foundBy.councilAgentId}`);
      const source = {
        seq: e.seq,
        ts: e.ts,
        sourceId: p.sourceId,
        url: p.url,
        title: p.title,
        text: p.text,
        origin: p.origin,
        status: p.status,
        error: p.error ?? null,
        messageId: p.messageId,
        foundBy: p.foundBy,
      };
      return { ...s, sources: [...s.sources, source] };
    }

    case 'head:asked': {
      const { messageId, text } = e.payload;
      if (s.head.chat.some((m) => m.messageId === messageId))
        return anomaly(s, e.seq, `Head chat message ${messageId} already exists`);
      return {
        ...s,
        head: {
          ...s.head,
          chat: [...s.head.chat, { role: 'user', seq: e.seq, ts: e.ts, messageId, text }],
        },
      };
    }

    case 'head:working':
      return { ...s, head: { ...s.head, working: e.payload.working } };

    case 'head:replied': {
      const p = e.payload;
      if (s.head.chat.some((m) => m.messageId === p.messageId))
        return anomaly(s, e.seq, `Head chat message ${p.messageId} already exists`);
      if (!s.head.chat.some((m) => m.role === 'user' && m.messageId === p.replyTo))
        return anomaly(s, e.seq, `Head reply to unknown question ${p.replyTo}`);
      const reply = { role: 'head' as const, seq: e.seq, ts: e.ts, ...p };
      return {
        ...s,
        head: {
          ...s.head,
          chat: [...s.head.chat, reply],
          latestSummary:
            p.kind === 'summary'
              ? { ...reply, transcriptLength: s.transcript.length }
              : s.head.latestSummary,
        },
      };
    }

    case 'head:directed': {
      const p = e.payload;
      if (p.messageId in s.messageIndex)
        return anomaly(s, e.seq, `Message ${p.messageId} already exists`);
      const unknown = p.targetAgentIds.find((id) => !(id in s.agents));
      if (unknown !== undefined) return anomaly(s, e.seq, `Unknown agent ${unknown}`);
      return append(s, { kind: 'head_directive', seq: e.seq, ts: e.ts, ...p });
    }

    case 'head:acted': {
      const { action, councilAgentId, note } = e.payload;
      if (councilAgentId !== null && !(councilAgentId in s.agents))
        return anomaly(s, e.seq, `Unknown agent ${councilAgentId}`);
      return append(s, {
        kind: 'head_action',
        seq: e.seq,
        ts: e.ts,
        action,
        agentId: councilAgentId,
        note,
      });
    }

    case 'plan:synthesized':
      return { ...s, plan: e.payload.plan };

    case 'summary:synthesized':
      return { ...s, summary: e.payload.summary };

    case 'session:completed':
      return {
        ...cutShortActiveSpeech(s),
        closed: 'completed',
        responding: false,
        head: { ...s.head, working: false },
      };

    case 'session:error':
      return e.payload.recoverable
        ? { ...s, lastError: e.payload }
        : {
            ...cutShortActiveSpeech(s),
            lastError: e.payload,
            closed: 'error',
            responding: false,
            head: { ...s.head, working: false },
          };
  }
}

/* ---------------------------------------------------------------- helpers */

/** The session ended mid-turn: stop the active message streaming and mark its text partial. */
function cutShortActiveSpeech(s: SessionView): SessionView {
  const active = s.activeSpeaker;
  if (!active) return s;
  const index = s.messageIndex[active.messageId];
  const entry = index === undefined ? undefined : s.transcript[index];
  if (index === undefined || entry?.kind !== 'agent' || !entry.streaming) {
    return { ...s, activeSpeaker: null };
  }
  const transcript = [...s.transcript];
  transcript[index] = { ...entry, streaming: false, cutShort: true };
  return { ...s, transcript, activeSpeaker: null };
}

function anomaly(s: SessionView, seq: number, message: string): SessionView {
  const entry: Anomaly = { seq, message };
  const anomalies =
    s.anomalies.length >= MAX_ANOMALIES
      ? [...s.anomalies.slice(1), entry]
      : [...s.anomalies, entry];
  return { ...s, anomalies };
}

function append(s: SessionView, entry: TranscriptEntry): SessionView {
  const transcript = [...s.transcript, entry];
  const hasMessageId =
    entry.kind === 'agent' || entry.kind === 'user' || entry.kind === 'head_directive';
  return {
    ...s,
    transcript,
    messageIndex: hasMessageId
      ? { ...s.messageIndex, [entry.messageId]: transcript.length - 1 }
      : s.messageIndex,
  };
}

function updateSubAgent(
  s: SessionView,
  seq: number,
  agentId: AgentId,
  subAgentId: SubAgentId,
  patch: () => Partial<Omit<SubAgentView, 'id'>>,
): SessionView {
  const runtime = s.agents[agentId];
  const sub = runtime?.subAgents[subAgentId];
  if (!runtime || !sub) return anomaly(s, seq, `Unknown sub-agent ${agentId}/${subAgentId}`);
  return {
    ...s,
    agents: {
      ...s.agents,
      [agentId]: {
        ...runtime,
        subAgents: { ...runtime.subAgents, [subAgentId]: { ...sub, ...patch() } },
      },
    },
  };
}

/**
 * Applies `patch` to an agent entry. The patch returns the changes, `null` for "no change",
 * or a string describing why the event is invalid for this entry (recorded as an anomaly).
 */
function updateAgentEntry(
  s: SessionView,
  seq: number,
  messageId: string,
  agentId: AgentId,
  patch: (entry: AgentEntry) => Partial<AgentEntry> | string | null,
): SessionView {
  const index = s.messageIndex[messageId];
  const entry = index === undefined ? undefined : s.transcript[index];
  if (index === undefined || entry?.kind !== 'agent' || entry.agentId !== agentId) {
    return anomaly(s, seq, `No message ${messageId} from ${agentId}`);
  }
  const changes = patch(entry);
  if (changes === null) return s;
  if (typeof changes === 'string') return anomaly(s, seq, changes);
  const transcript = s.transcript.slice();
  transcript[index] = { ...entry, ...changes };
  return { ...s, transcript };
}
