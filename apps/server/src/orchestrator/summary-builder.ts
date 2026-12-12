import type {
  AgentEntry,
  CitedPoint,
  CouncilIndex,
  CouncilSummary,
  SessionView,
} from '@aether/shared';

const MAX_POINT = 400;
const MAX_POINTS_PER_AGENT = 4;

const clip = (text: string) =>
  text.length > MAX_POINT ? `${text.slice(0, MAX_POINT - 1)}…` : text;

/**
 * Deterministic summary (PLAN §2.7): every point restates transcript content and cites
 * the message ids it comes from. Nothing is invented, so nothing needs a citation check.
 */
export function buildSummary(index: CouncilIndex, view: SessionView): CouncilSummary {
  const agentEntries = view.transcript.filter(
    (e): e is AgentEntry => e.kind === 'agent' && !e.streaming && e.claims.length > 0,
  );

  const sections = index.agentIds
    .map((ownerAgentId) => ({
      ownerAgentId,
      points: agentEntries
        .filter((e) => e.agentId === ownerAgentId)
        .flatMap((e) => e.claims.map((c) => ({ text: clip(c.text), messageIds: [e.messageId] })))
        .slice(0, MAX_POINTS_PER_AGENT),
    }))
    .filter((s) => s.points.length > 0);

  const chair: CitedPoint[] = [];

  for (const agentId of index.agentIds) {
    const lead = agentEntries.find(
      (e) =>
        e.agentId === agentId && (e.turnKind === 'position' || e.turnKind === 'plan_contribution'),
    );
    if (lead) {
      chair.push({
        text: clip(`${index.agent(agentId)?.name ?? agentId}: ${lead.claims[0]!.text}`),
        messageIds: [lead.messageId],
      });
    }
  }

  for (const entry of view.transcript) {
    if (entry.kind !== 'challenge') continue;
    const challenge = agentEntries.find(
      (e) =>
        e.turnKind === 'challenge' &&
        e.agentId === entry.challengerId &&
        e.inReplyToMessageId === entry.targetMessageId,
    );
    const defense = challenge
      ? agentEntries.find(
          (e) => e.turnKind === 'defense' && e.inReplyToMessageId === challenge.messageId,
        )
      : undefined;
    const label = index.scopeItem(entry.intersectingTag)?.label ?? entry.intersectingTag;
    const challenger = index.agent(entry.challengerId)?.name ?? entry.challengerId;
    const target = index.agent(entry.targetAgentId)?.name ?? entry.targetAgentId;
    const ids = [entry.targetMessageId, challenge?.messageId, defense?.messageId].filter(
      (id): id is string => id !== undefined,
    );
    chair.push({
      text: clip(
        defense
          ? `${challenger} challenged ${target} on ${label}; ${target} answered and held the position.`
          : `${challenger} challenged ${target} on ${label}.`,
      ),
      messageIds: ids,
    });
  }

  const deferrals = new Map<string, Set<string>>();
  for (const entry of view.transcript) {
    if (entry.kind !== 'deferral') continue;
    const set = deferrals.get(entry.toAgentId) ?? new Set<string>();
    set.add(entry.messageId);
    deferrals.set(entry.toAgentId, set);
  }
  for (const [toAgentId, ids] of deferrals) {
    const name = index.agent(toAgentId)?.name ?? toAgentId;
    chair.push({
      text: `${ids.size} turn${ids.size === 1 ? '' : 's'} deferred topics to ${name}.`,
      messageIds: [...ids],
    });
  }

  return { sections, chair };
}
