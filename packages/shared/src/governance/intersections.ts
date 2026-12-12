import type { CouncilIndex } from '../schema/council-index.js';
import type { AgentId, ScopeTag } from '../schema/ids.js';

export type ChallengeDecision =
  | { readonly allowed: true; readonly intersectingTag: ScopeTag }
  | { readonly allowed: false; readonly reason: string };

/**
 * Cross-examination gate (PLAN §2.3): `challengerId` may challenge a claim only when the
 * claim's tag belongs to the speaker and the challenger watches that tag.
 */
export function canChallenge(
  index: CouncilIndex,
  challengerId: AgentId,
  claim: { readonly agentId: AgentId; readonly scopeTag: ScopeTag },
): ChallengeDecision {
  const challenger = index.agent(challengerId);
  if (!challenger) return { allowed: false, reason: `Unknown agent "${challengerId}"` };
  if (challengerId === claim.agentId) {
    return { allowed: false, reason: 'An agent cannot challenge its own claim' };
  }
  const owner = index.tagOwner(claim.scopeTag);
  if (owner !== claim.agentId) {
    return {
      allowed: false,
      reason: `Tag "${claim.scopeTag}" is not owned by the speaker "${claim.agentId}"`,
    };
  }
  if (!challenger.watches.includes(claim.scopeTag)) {
    return {
      allowed: false,
      reason: `${challenger.name} does not watch "${claim.scopeTag}"; the claim is outside its scope`,
    };
  }
  return { allowed: true, intersectingTag: claim.scopeTag };
}

export interface ChallengeCandidate {
  readonly challengerId: AgentId;
  readonly claimIndex: number;
  readonly intersectingTag: ScopeTag;
}

/**
 * Every (challenger, claim) pair the gate allows for one message, in council order then
 * claim order. The orchestrator picks from these; it never invents other pairs.
 */
export function challengeCandidates(
  index: CouncilIndex,
  message: {
    readonly agentId: AgentId;
    readonly claims: readonly { readonly scopeTag: ScopeTag }[];
  },
): ChallengeCandidate[] {
  const out: ChallengeCandidate[] = [];
  for (const challengerId of index.agentIds) {
    message.claims.forEach((claim, claimIndex) => {
      const decision = canChallenge(index, challengerId, {
        agentId: message.agentId,
        scopeTag: claim.scopeTag,
      });
      if (decision.allowed) {
        out.push({ challengerId, claimIndex, intersectingTag: decision.intersectingTag });
      }
    });
  }
  return out;
}

/**
 * watcher → owner → watched tags. Drives the "who can cross-examine whom" view and docs.
 * Only non-empty intersections are listed.
 */
export function intersectionMatrix(
  index: CouncilIndex,
): Record<AgentId, Record<AgentId, ScopeTag[]>> {
  const matrix: Record<AgentId, Record<AgentId, ScopeTag[]>> = {};
  for (const agent of index.council.agents) {
    const row: Record<AgentId, ScopeTag[]> = {};
    for (const tag of agent.watches) {
      const owner = index.tagOwner(tag);
      if (owner === undefined) continue;
      (row[owner] ??= []).push(tag);
    }
    matrix[agent.id] = row;
  }
  return matrix;
}
