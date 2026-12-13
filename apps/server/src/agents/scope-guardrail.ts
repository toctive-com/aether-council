import {
  resolveDeferral,
  type AgentId,
  type Claim,
  type CouncilIndex,
  type SourceId,
  type SubAgentId,
} from '@aether/shared';

/** A claim as produced by a provider, before governance. */
export interface DraftClaim {
  text: string;
  scopeTag: string;
  citationsToSubAgents: readonly string[];
  /** Source ids (`src-N`) the claim rests on; the orchestrator has already mapped URLs to ids. */
  citationsToSources?: readonly string[];
}

/** A deferral as produced by a provider; the target may be missing or wrong. */
export interface DraftDeferral {
  topic: string;
  toAgentId?: string | null;
}

export interface AgentDraft {
  claims: readonly DraftClaim[];
  deferrals: readonly DraftDeferral[];
}

export type ViolationKind =
  | 'empty_claim'
  | 'unknown_tag'
  | 'foreign_tag'
  | 'unknown_citation'
  | 'foreign_citation'
  | 'unavailable_citation'
  | 'unavailable_source'
  | 'claim_limit'
  | 'deferral_to_self'
  | 'deferral_unknown_target'
  | 'deferral_unroutable';

export interface GuardrailViolation {
  readonly kind: ViolationKind;
  /** Whether the offending item was removed entirely or kept after a fix (e.g. a stripped citation). */
  readonly action: 'dropped' | 'repaired';
  readonly claimIndex?: number;
  readonly deferralIndex?: number;
  /** The tag the claim tried to use (for the audit event). */
  readonly attemptedTag?: string;
  readonly detail: string;
}

export type DeferralSource = 'explicit' | 'out_of_scope_rule' | 'signals' | 'foreign_claim';

export interface ResolvedDeferral {
  readonly topic: string;
  readonly toAgentId: AgentId;
  readonly via: DeferralSource;
}

export interface GuardrailResult {
  /** Claims that passed, with citations filtered to the speaker's own completed sub-agents. */
  readonly claims: readonly Claim[];
  readonly deferrals: readonly ResolvedDeferral[];
  readonly violations: readonly GuardrailViolation[];
  /** True when the draft needed no changes. */
  readonly clean: boolean;
}

export interface GuardrailOptions {
  /** Sub-agents that have reported this session; citing any other is rejected. Omit to allow all own sub-agents. */
  availableCitations?: ReadonlySet<SubAgentId>;
  /** Maximum claims per turn; extra claims are dropped. */
  maxClaims?: number;
  /** Sources the speaker can see and that were read; citing any other is rejected. Omit = none. */
  citableSources?: ReadonlySet<SourceId>;
}

export const DEFAULT_MAX_CLAIMS = 8;
const MAX_TOPIC_LENGTH = 240;

/**
 * Enforces single-responsibility boundaries on a provider draft (PLAN §2.2). Deterministic:
 * the same draft always yields the same result. Claims on another agent's tag are not
 * silently kept; they become deferrals to the tag's owner.
 */
export function enforceScope(
  index: CouncilIndex,
  agentId: AgentId,
  draft: AgentDraft,
  options: GuardrailOptions = {},
): GuardrailResult {
  const agent = index.agent(agentId);
  if (!agent) throw new Error(`enforceScope: unknown agent "${agentId}"`);

  const maxClaims = options.maxClaims ?? DEFAULT_MAX_CLAIMS;
  const ownTags = new Set(agent.scope.in.map((s) => s.tag));
  const violations: GuardrailViolation[] = [];
  const claims: Claim[] = [];
  const deferrals: ResolvedDeferral[] = [];

  const addDeferral = (d: ResolvedDeferral) => {
    const duplicate = deferrals.some((x) => x.toAgentId === d.toAgentId && x.topic === d.topic);
    if (!duplicate) deferrals.push(d);
  };

  draft.claims.forEach((raw, claimIndex) => {
    const text = raw.text.trim();
    const tag = raw.scopeTag.trim();

    if (text.length === 0) {
      violations.push({
        kind: 'empty_claim',
        action: 'dropped',
        claimIndex,
        attemptedTag: tag,
        detail: 'Claim has no text',
      });
      return;
    }

    const owner = index.tagOwner(tag);
    if (owner === undefined) {
      violations.push({
        kind: 'unknown_tag',
        action: 'dropped',
        claimIndex,
        attemptedTag: tag,
        detail: `"${tag}" is not a scope tag in this council`,
      });
      return;
    }
    if (!ownTags.has(tag)) {
      const label = index.scopeItem(tag)?.label ?? tag;
      const ownerName = index.agent(owner)?.name ?? owner;
      violations.push({
        kind: 'foreign_tag',
        action: 'dropped',
        claimIndex,
        attemptedTag: tag,
        detail: `"${tag}" belongs to ${ownerName}; the claim was replaced by a deferral`,
      });
      addDeferral({ topic: label, toAgentId: owner, via: 'foreign_claim' });
      return;
    }

    if (claims.length >= maxClaims) {
      violations.push({
        kind: 'claim_limit',
        action: 'dropped',
        claimIndex,
        attemptedTag: tag,
        detail: `More than ${maxClaims} claims in one turn`,
      });
      return;
    }

    const citations: SubAgentId[] = [];
    for (const cited of raw.citationsToSubAgents) {
      const citedOwner = index.subAgentOwner(cited);
      let problem: Pick<GuardrailViolation, 'kind' | 'detail'> | null = null;
      if (citedOwner === undefined) {
        problem = {
          kind: 'unknown_citation',
          detail: `"${cited}" is not a sub-agent in this council`,
        };
      } else if (citedOwner !== agentId) {
        problem = {
          kind: 'foreign_citation',
          detail: `"${cited}" reports to ${index.agent(citedOwner)?.name ?? citedOwner}, not ${agent.name}`,
        };
      } else if (options.availableCitations && !options.availableCitations.has(cited)) {
        problem = {
          kind: 'unavailable_citation',
          detail: `"${cited}" has not reported findings yet`,
        };
      }
      if (problem) {
        violations.push({ ...problem, action: 'repaired', claimIndex, attemptedTag: tag });
      } else if (!citations.includes(cited)) {
        citations.push(cited);
      }
    }
    const sources: SourceId[] = [];
    for (const cited of raw.citationsToSources ?? []) {
      if (!options.citableSources?.has(cited)) {
        violations.push({
          kind: 'unavailable_source',
          action: 'repaired',
          claimIndex,
          attemptedTag: tag,
          detail: `"${cited.slice(0, 120)}" is not a source ${agent.name} can cite`,
        });
      } else if (!sources.includes(cited)) {
        sources.push(cited);
      }
    }
    claims.push({
      text,
      scopeTag: tag,
      citationsToSubAgents: citations,
      ...(sources.length > 0 ? { citationsToSources: sources } : {}),
    });
  });

  draft.deferrals.forEach((raw, deferralIndex) => {
    const topic = raw.topic.trim().slice(0, MAX_TOPIC_LENGTH);
    if (topic.length === 0) return;
    const target = raw.toAgentId ?? null;

    if (target === agentId) {
      violations.push({
        kind: 'deferral_to_self',
        action: 'dropped',
        deferralIndex,
        detail: `Deferred "${topic}" to itself`,
      });
      return;
    }
    if (target !== null && index.agent(target)) {
      addDeferral({ topic, toAgentId: target, via: 'explicit' });
      return;
    }

    const route = resolveDeferral(index, agentId, topic);
    if (target !== null) {
      violations.push({
        kind: 'deferral_unknown_target',
        action: route ? 'repaired' : 'dropped',
        deferralIndex,
        detail: route
          ? `Unknown agent "${target}"; rerouted to ${route.toAgentId}`
          : `Unknown agent "${target}" and no owner found for "${topic}"`,
      });
    } else if (!route) {
      violations.push({
        kind: 'deferral_unroutable',
        action: 'dropped',
        deferralIndex,
        detail: `No council member owns "${topic}"`,
      });
    }
    if (route) addDeferral({ topic, toAgentId: route.toAgentId, via: route.via });
  });

  return { claims, deferrals, violations, clean: violations.length === 0 };
}

/**
 * Feedback for a provider retry (the repair loop in Phase 6). Lists each violation with
 * the rule it broke, and restates the agent's allowed tags and sub-agents.
 */
export function formatViolationsForRepair(
  index: CouncilIndex,
  agentId: AgentId,
  violations: readonly GuardrailViolation[],
): string {
  const agent = index.agent(agentId);
  if (!agent) throw new Error(`formatViolationsForRepair: unknown agent "${agentId}"`);
  const lines = violations.map((v) => {
    const where =
      v.claimIndex !== undefined
        ? `claim ${v.claimIndex + 1}`
        : v.deferralIndex !== undefined
          ? `deferral ${v.deferralIndex + 1}`
          : 'response';
    return `- ${where}: ${v.detail}.`;
  });
  return [
    'Your previous answer broke the council scope rules:',
    ...lines,
    `Use only these scope tags: ${agent.scope.in.map((s) => s.tag).join(', ')}.`,
    `Cite only your own sub-agents: ${agent.subAgents.map((s) => s.id).join(', ')}.`,
    ...(violations.some((v) => v.kind === 'unavailable_source')
      ? [
          'Cite only sources listed in the prompt, by their id (src-N) or the URL of a page you found.',
        ]
      : []),
    'For anything outside your scope, add a deferral to the owning agent instead of a claim.',
  ].join('\n');
}
