import {
  rankScopeMatches,
  type AgentId,
  type Claim,
  type CouncilIndex,
  type EventPayload,
  type MessageId,
  type Severity,
} from '@aether/shared';

export type PingCandidate = EventPayload<'agent:domain_ping'>;

export interface PingDetectionInput {
  readonly index: CouncilIndex;
  readonly speakerId: AgentId;
  readonly messageId: MessageId;
  readonly claims: readonly Claim[];
  /** Listeners that must not be pinged (e.g. a hand already raised). */
  readonly suppress?: ReadonlySet<AgentId>;
  /** Distinct own-scope signals needed for a signal-only ping. Default 2. */
  readonly signalThreshold?: number;
  /** Pings below this severity are discarded. Default `info`. */
  readonly minSeverity?: Severity;
}

const SEVERITY_RANK: Record<Severity, number> = { info: 0, notable: 1, critical: 2 };
const MAX_REASON = 400;

/**
 * Tier-1 domain-ping detection (PLAN §2.4). Deterministic and cheap; runs on every
 * validated speaker message. For each listener it keeps the single strongest trigger:
 *
 * - critical: the claim's tag is one the listener watches AND the text hits the listener's own signals
 * - notable:  the claim's tag is one the listener watches
 * - info:     no watched tag, but the text hits at least `signalThreshold` signals of one listener scope item
 *
 * `scopeTag` on the result is the watched tag for watch-based pings, and the listener's own
 * matched tag for signal-only pings; either way it is a tag inside the listener's sphere.
 */
export function detectDomainPings(input: PingDetectionInput): PingCandidate[] {
  const { index, speakerId, messageId, claims } = input;
  const threshold = input.signalThreshold ?? 2;
  const minRank = SEVERITY_RANK[input.minSeverity ?? 'info'];
  const speaker = index.agent(speakerId);
  if (!speaker) throw new Error(`detectDomainPings: unknown speaker "${speakerId}"`);

  const out: PingCandidate[] = [];
  for (const listener of index.council.agents) {
    if (listener.id === speakerId || input.suppress?.has(listener.id)) continue;

    let best: PingCandidate | null = null;
    for (const claim of claims) {
      const [own] = rankScopeMatches(index, claim.text, { onlyAgents: [listener.id] });
      const watched = listener.watches.includes(claim.scopeTag);
      const claimLabel = index.scopeItem(claim.scopeTag)?.label ?? claim.scopeTag;
      const ownLabel = own ? (index.scopeItem(own.tag)?.label ?? own.tag) : '';

      let candidate: PingCandidate | null = null;
      if (watched && own) {
        candidate = ping(
          listener.id,
          claim.scopeTag,
          'critical',
          `${speaker.name} made a claim on ${claimLabel} that touches my ${ownLabel} (${own.hits.join(', ')}).`,
        );
      } else if (watched) {
        candidate = ping(
          listener.id,
          claim.scopeTag,
          'notable',
          `${speaker.name} made a claim on ${claimLabel}, which I watch for impact on my lane.`,
        );
      } else if (own && own.hits.length >= threshold) {
        candidate = ping(
          listener.id,
          own.tag,
          'info',
          `${speaker.name} mentioned ${own.hits.join(', ')}, which falls under my ${ownLabel}.`,
        );
      }
      if (
        candidate &&
        (best === null || SEVERITY_RANK[candidate.severity] > SEVERITY_RANK[best.severity])
      ) {
        best = candidate;
      }
    }
    if (best && SEVERITY_RANK[best.severity] >= minRank) out.push(best);
  }
  return out;

  function ping(
    councilAgentId: AgentId,
    scopeTag: string,
    severity: Severity,
    reason: string,
  ): PingCandidate {
    return {
      councilAgentId,
      scopeTag,
      severity,
      reasonInScope: reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason,
      triggeredByAgentId: speakerId,
      triggeringMessageId: messageId,
    };
  }
}
