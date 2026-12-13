import {
  agentHandles,
  formatDeferralLine,
  selectFloorOpen,
  sourceDomain,
  toHandle,
  type AgentEntry,
  type AgentId,
  type CouncilIndex,
  type MessageId,
  type SessionView,
  type SourceView,
  type TranscriptEntry,
  type TurnKind,
} from '@aether/shared';
import { buildSummary } from '../orchestrator/summary-builder.js';
import type { HeadToolResult } from './types.js';

/**
 * Plain-text views of a session for the Head of Council: the digest that opens every
 * prompt, full messages on request, and a cited summary built from the transcript alone.
 * All of it is derived from the session view, so it never drifts from the event log.
 */

export const DIGEST_BUDGET_CHARS = 12_000;
const LINE_MAX = 600;
const READ_MAX_CHARS = 8_000;

const TURN_LABELS: Readonly<Record<TurnKind, string>> = {
  position: 'position',
  challenge: 'challenge',
  defense: 'defense',
  plan_contribution: 'plan contribution',
  spotlight_reply: '1-on-1 reply',
  invited: 'reply',
};

const clip = (text: string, max: number) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const nameOf = (index: CouncilIndex, id: AgentId) => index.agent(id)?.name ?? id;

/** Where the session stands, in one sentence. */
export function floorState(index: CouncilIndex, view: SessionView): string {
  if (view.closed !== null) return 'The session has ended.';
  const paused = view.pacing.paused ? ' The session is paused.' : '';
  if (view.activeSpeaker || view.responding) {
    const speaker = view.activeSpeaker
      ? ` ${nameOf(index, view.activeSpeaker.agentId)} is speaking.`
      : '';
    const what =
      view.phase === 'awaiting_user' || view.phase === 'spotlight'
        ? 'Members are answering.'
        : 'The opening round is in progress.';
    return `${what}${speaker}${paused}`;
  }
  if (selectFloorOpen(view)) {
    const spotlight = view.spotlightAgentId
      ? `The floor is open, in a 1-on-1 with ${nameOf(index, view.spotlightAgentId)}.`
      : 'The floor is open: the opening round is over.';
    return `${spotlight}${paused}`;
  }
  return `The opening round is in progress (${view.phase.replace('_', ' ')}).${paused}`;
}

/** One transcript line with its message id, or null for entries the digest leaves out. */
export function describeEntry(
  index: CouncilIndex,
  entry: TranscriptEntry,
  headName: string,
  max = LINE_MAX,
): string | null {
  switch (entry.kind) {
    case 'agent':
      if (entry.text.length === 0) return null;
      return `[${entry.messageId}] ${nameOf(index, entry.agentId)} (${TURN_LABELS[entry.turnKind]}${
        entry.inReplyToMessageId ? `, replying to ${entry.inReplyToMessageId}` : ''
      }${entry.streaming ? ', still speaking' : ''}${
        entry.citationsToSources.length > 0 ? `, citing ${entry.citationsToSources.join(', ')}` : ''
      }): ${clip(entry.text, max)}`;
    case 'user': {
      const to = entry.targetAgentId ? nameOf(index, entry.targetAgentId) : 'the council';
      return `[${entry.messageId}] The user, to ${to}: ${clip(entry.text, max)}`;
    }
    case 'head_directive':
      return `[${entry.messageId}] ${headName} (you), to ${entry.targetAgentIds
        .map((id) => nameOf(index, id))
        .join(', ')}: ${clip(entry.text, max)}`;
    case 'head_action':
      return `- ${headName} (you): ${entry.note}`;
    case 'deferral':
      return `- ${nameOf(index, entry.agentId)}: ${formatDeferralLine(nameOf(index, entry.toAgentId), entry.topic)}`;
    case 'challenge':
      return `- ${nameOf(index, entry.challengerId)} challenged ${nameOf(index, entry.targetAgentId)} on ${entry.targetMessageId}.`;
    case 'ping':
      return `- ${nameOf(index, entry.agentId)} raised a hand (${entry.severity}) about ${entry.triggeringMessageId}: ${clip(entry.reasonInScope, 200)}`;
    case 'finding':
      return null;
  }
}

/** One source with its id, where it came from and the start of its text. */
export function describeSource(index: CouncilIndex, source: SourceView, max = 300): string {
  const origin =
    source.origin === 'link'
      ? 'a link the user sent'
      : source.foundBy
        ? `found by ${nameOf(index, source.foundBy.councilAgentId)}${
            source.foundBy.subAgentId
              ? `'s sub-agent ${index.subAgent(source.foundBy.subAgentId)?.name ?? source.foundBy.subAgentId}`
              : ''
          } in a web search`
        : 'found in a web search';
  const head = `[${source.sourceId}] ${source.title || sourceDomain(source.url)} — ${source.url} (${origin})`;
  return source.status === 'failed'
    ? `${head}: could not be read (${source.error ?? 'unknown error'}).`
    : `${head}: ${clip(source.text, max)}`;
}

/** The session at a glance: question, members and lanes, the floor, and the transcript. */
export function sessionDigest(
  index: CouncilIndex,
  view: SessionView,
  headName: string,
  budgetChars = DIGEST_BUDGET_CHARS,
): string {
  const members = index.council.agents.map((agent) => {
    const hand = view.agents[agent.id]?.pendingPing;
    return `- ${agent.id}: ${agent.name}, ${agent.roleTitle}. Lane: ${clip(agent.scope.summary, 200)}${
      hand ? ` Hand raised: ${clip(hand.reasonInScope, 160)}` : ''
    }`;
  });

  const lines = view.transcript.flatMap((e) => describeEntry(index, e, headName) ?? []);
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    if (used + line.length + 1 > budgetChars) {
      kept.unshift(`(${i + 1} earlier line(s) omitted; read them with read_messages.)`);
      break;
    }
    used += line.length + 1;
    kept.unshift(line);
  }

  return [
    `Council: ${index.council.name}. Mode: ${view.mode}. Question: ${clip(view.prompt, 1000)}`,
    floorState(index, view),
    '',
    'Members (id: name, role, lane):',
    ...members,
    '',
    'Transcript so far (oldest first):',
    ...(kept.length > 0 ? kept : ['(nothing said yet)']),
    ...(view.sources.length > 0
      ? [
          '',
          'Sources (pages read from the user’s links or found by web searches; read one in full with read_messages and its id):',
          ...view.sources.slice(-20).map((source) => describeSource(index, source)),
        ]
      : []),
  ].join('\n');
}

/** Full messages of one member, or the given message ids. */
export function readMessages(
  index: CouncilIndex,
  view: SessionView,
  headName: string,
  request: { readonly agentId?: AgentId; readonly messageIds?: readonly MessageId[] },
): HeadToolResult {
  const ids = new Set(request.messageIds ?? []);
  const sources = view.sources.filter((source) => ids.has(source.sourceId));
  if (request.agentId !== undefined && !index.agent(request.agentId)) {
    return { ok: false, observation: `There is no member "${request.agentId}".` };
  }
  if (request.agentId === undefined && ids.size === 0) {
    return { ok: false, observation: 'Name a member (agentId) or message ids to read.' };
  }
  const picked = view.transcript.filter((e) =>
    request.agentId !== undefined
      ? (e.kind === 'agent' && e.agentId === request.agentId) ||
        (e.kind === 'head_directive' && e.targetAgentIds.includes(request.agentId))
      : (e.kind === 'agent' || e.kind === 'user' || e.kind === 'head_directive') &&
        ids.has(e.messageId),
  );
  const lines: string[] = [];
  const citations: MessageId[] = [];
  let used = 0;
  for (const source of sources) {
    const line = describeSource(index, source, READ_MAX_CHARS);
    if (used + line.length > READ_MAX_CHARS * 2) break;
    used += line.length;
    lines.push(line);
    if (source.status === 'read') citations.push(source.sourceId);
  }
  for (const entry of picked) {
    const line = describeEntry(index, entry, headName, READ_MAX_CHARS);
    if (line === null) continue;
    if (used + line.length > READ_MAX_CHARS) {
      lines.push('(more messages omitted)');
      break;
    }
    used += line.length;
    lines.push(line);
    if (entry.kind === 'agent') citations.push(entry.messageId);
  }
  if (lines.length === 0) {
    return {
      ok: true,
      observation:
        request.agentId !== undefined
          ? `${nameOf(index, request.agentId)} has not spoken yet.`
          : 'No such messages.',
      citations: [],
    };
  }
  return { ok: true, observation: lines.join('\n'), citations };
}

/**
 * Where the council stands, restating transcript messages only: each member's lead points,
 * the cross-examination, and what was said since the opening round. Citations name every
 * message used.
 */
export function headSummary(
  index: CouncilIndex,
  view: SessionView,
): { text: string; citations: MessageId[] } {
  const summary = buildSummary(index, view);
  const citations = new Set<MessageId>();
  const cite = (ids: readonly MessageId[]) => {
    for (const id of ids) citations.add(id);
    return ids.map((id) => `[${id}]`).join(' ');
  };

  const lines: string[] = [];
  const leads = summary.sections.filter((s) => s.points.length > 0);
  if (leads.length === 0) {
    return {
      text: 'Nothing has been said yet: the members are still preparing their positions.',
      citations: [],
    };
  }
  lines.push('Where each member stands:');
  for (const section of leads) {
    const point = section.points[0]!;
    lines.push(`- ${nameOf(index, section.ownerAgentId)}: ${point.text} ${cite(point.messageIds)}`);
  }
  // The chair's other points: challenges (with whether they were answered) and deferrals.
  const exchanges = summary.chair.filter((p) => / challenged | deferred topics to /.test(p.text));
  if (exchanges.length > 0) {
    lines.push('', 'Points of contention:');
    for (const point of exchanges.slice(0, 6))
      lines.push(`- ${point.text} ${cite(point.messageIds)}`);
  }

  const opening = new Set(summary.sections.flatMap((s) => s.points.flatMap((p) => p.messageIds)));
  const later = view.transcript.filter(
    (e): e is AgentEntry =>
      e.kind === 'agent' &&
      !e.streaming &&
      e.claims.length > 0 &&
      (e.turnKind === 'spotlight_reply' || e.turnKind === 'invited') &&
      !opening.has(e.messageId),
  );
  if (later.length > 0) {
    lines.push('', 'Since the opening round:');
    for (const entry of later.slice(-8)) {
      lines.push(
        `- ${nameOf(index, entry.agentId)}: ${clip(entry.claims[0]!.text, 240)} ${cite([entry.messageId])}`,
      );
    }
  }
  const hands = index.agentIds.filter((id) => view.agents[id]?.pendingPing);
  if (hands.length > 0) {
    lines.push('', `Hands raised: ${hands.map((id) => nameOf(index, id)).join(', ')}.`);
  }
  return { text: lines.join('\n'), citations: [...citations] };
}

/** A member named by id, name, role or first name ("legal", "Security & Risk"), or null. */
export function resolveMember(index: CouncilIndex, ref: string): AgentId | null {
  const handle = toHandle(ref.replace(/^@/, ''));
  if (handle.length === 0) return null;
  for (const agent of index.council.agents) {
    if (agentHandles(agent).includes(handle)) return agent.id;
  }
  return null;
}
