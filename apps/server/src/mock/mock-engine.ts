import {
  extractLinks,
  rankScopeMatches,
  sourceDomain,
  type AgentId,
  type CouncilAgent,
  type ScopeItem,
  type ScopeTag,
  type Severity,
  type SourceView,
  type SubAgent,
  type SubAgentId,
} from '@aether/shared';
import type { AgentDraft, DraftClaim, DraftDeferral } from '../agents/scope-guardrail.js';
import type {
  CouncilEngine,
  EngineSession,
  FindingRecord,
  PlanStepDraft,
  PriorClaim,
  ReplyTrigger,
  StepLinks,
  StepRef,
  SubAgentFinding,
} from '../engine/types.js';
import {
  CHALLENGE_TEMPLATES,
  CLAIM_TEMPLATES,
  CONSEQUENCE_TEMPLATES,
  CRITERIA_TEMPLATES,
  DEFENSE_TEMPLATES,
  ESTIMATE_UNITS,
  FINDING_TEMPLATES,
  ISSUE_TEMPLATES,
  MODE_PREFIX,
  PING_REPLY_TEMPLATES,
  REPLY_TEMPLATES,
  SLIP_TEMPLATES,
  STEP_VERBS,
  fill,
} from './phrase-banks.js';
import { RuleHeadBrain } from '../head/rule-head.js';
import type { HeadBrain } from '../head/types.js';
import { createRng, type Rng } from './seeded-rng.js';
import { extractFocus } from './topic.js';

export interface MockEngineOptions {
  /** Probability that a position strays onto another agent's tag (exercises the guardrail). */
  slipRate?: number;
  /** Probability that a position includes an explicit deferral. */
  deferralRate?: number;
}

const DEFAULTS: Required<MockEngineOptions> = { slipRate: 0.15, deferralRate: 0.6 };
const SEVERITY_RANK: Record<Severity, number> = { info: 0, notable: 1, critical: 2 };

/** "Prioritisation & MVP" → "prioritisation & MVP": lower-cases words but keeps acronyms. */
export function lowerLabel(label: string): string {
  return label
    .split(' ')
    .map((w) => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase()))
    .join(' ');
}

/**
 * Deterministic, offline council engine. Output depends only on (seed, prompt, council,
 * request), never on call order or wall-clock time, so a session replays identically.
 */
export class MockCouncilEngine implements CouncilEngine {
  readonly kind = 'mock' as const;
  readonly repairAttempts = 0;
  /** The fixed-command demo Head of Council. */
  readonly head: HeadBrain = new RuleHeadBrain();
  private readonly options: Required<MockEngineOptions>;

  constructor(options: MockEngineOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  /*
   * Public surface. Builders are synchronous; Promise.try turns any thrown error into a
   * rejection, so callers see the same async contract as a real provider.
   */

  runSubAgent(...[session, request]: Parameters<CouncilEngine['runSubAgent']>) {
    return Promise.try(() => this.buildFinding(session, request));
  }

  draftPosition(...[session, request]: Parameters<CouncilEngine['draftPosition']>) {
    return Promise.try(() => this.buildPosition(session, request));
  }

  draftChallenge(...[session, request]: Parameters<CouncilEngine['draftChallenge']>) {
    return Promise.try(() => this.buildChallenge(session, request));
  }

  draftDefense(...[session, request]: Parameters<CouncilEngine['draftDefense']>) {
    return Promise.try(() => this.buildDefense(session, request));
  }

  draftReply(...[session, request]: Parameters<CouncilEngine['draftReply']>) {
    return Promise.try(() => this.buildReply(session, request));
  }

  draftPlanSteps(...[session, request]: Parameters<CouncilEngine['draftPlanSteps']>) {
    return Promise.try(() => this.buildPlanSteps(session, request));
  }

  linkPlanSteps(...[session, request]: Parameters<CouncilEngine['linkPlanSteps']>) {
    return Promise.try(() => this.buildLinks(session, request));
  }

  /* ------------------------------------------------------------- builders */

  private buildFinding(
    session: EngineSession,
    request: { agentId: AgentId; subAgentId: SubAgentId },
  ): SubAgentFinding {
    const { agent, sub } = this.subAgentOf(session, request.agentId, request.subAgentId);
    const rng = this.rng(session, 'finding', sub.id);
    const item = this.itemFor(agent, rng.pick(sub.scopeTags));
    const focus = this.focus(session, rng);
    const severity = this.severityFor(session, item, rng);
    const lo = rng.int(2, 12);
    const total = rng.int(5, 12);
    const text = fill(rng.pick(FINDING_TEMPLATES[sub.kind]), {
      label: lowerLabel(item.label),
      focus,
      issue: this.issue(session, sub.id, item),
      n: rng.int(2, 5),
      total,
      pass: rng.int(1, total - 1),
      pct: rng.int(40, 85),
      lo,
      hi: lo + rng.int(2, 10),
      unit: rng.pick(ESTIMATE_UNITS),
    });
    return { findingSummary: text, severity };
  }

  private buildPosition(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[] },
  ): AgentDraft {
    const agent = this.agent(session, request.agentId);
    const rng = this.rng(session, 'position', agent.id);
    const focus = this.focus(session, rng);
    const items = this.primaryItems(session, agent, rng, rng.int(2, 3));

    const claims: DraftClaim[] = items.map((item, i) => {
      const support = this.supportFor(agent, item.tag, request.findings);
      const severity = support.severity ?? this.severityFor(session, item, rng);
      const body = fill(rng.pick(CLAIM_TEMPLATES[severity]), {
        label: lowerLabel(item.label),
        focus,
        issue: this.issue(session, support.citations[0] ?? agent.id, item),
      });
      const prefix = i === 0 ? rng.pick(MODE_PREFIX[session.mode][severity]) : '';
      return {
        text: prefix ? `${prefix} ${body}` : body,
        scopeTag: item.tag,
        citationsToSubAgents: support.citations,
      };
    });

    const fromPrompt = session.sources.filter((s) => s.origin === 'link' && s.messageId === null);
    const sourceClaim = this.sourceClaim(fromPrompt, items[0]);
    if (sourceClaim) claims.push(sourceClaim);

    const deferrals: DraftDeferral[] = [];
    if (agent.scope.out.length > 0 && rng.chance(this.options.deferralRate)) {
      const rule = this.mostRelevantRule(session, agent, rng);
      deferrals.push({ topic: rule.topic, toAgentId: rule.deferTo });
    }

    if (agent.scope.out.length > 0 && rng.chance(this.options.slipRate)) {
      const foreign = this.agent(session, rng.pick(agent.scope.out).deferTo);
      const foreignItem = rng.pick(foreign.scope.in);
      claims.push({
        text: fill(rng.pick(SLIP_TEMPLATES), {
          foreignLabel: lowerLabel(foreignItem.label),
          focus,
        }),
        scopeTag: foreignItem.tag,
        citationsToSubAgents: [],
      });
    }
    return { claims, deferrals };
  }

  private buildChallenge(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[]; target: PriorClaim },
  ): AgentDraft {
    const agent = this.agent(session, request.agentId);
    const target = this.agent(session, request.target.agentId);
    const rng = this.rng(session, 'challenge', agent.id, request.target.messageId);
    const own = this.bestOwnItem(session, agent, request.target.claim.text, rng);
    const support = this.supportFor(agent, own.tag, request.findings);
    const watched = session.index.scopeItem(request.target.claim.scopeTag);
    const text = fill(rng.pick(CHALLENGE_TEMPLATES), {
      targetName: target.name,
      watchedLabel: lowerLabel(watched?.label ?? request.target.claim.scopeTag),
      ownLabel: lowerLabel(own.label),
      consequence: this.consequence(session, rng, support.citations[0] ?? agent.id, own),
    });
    return {
      claims: [{ text, scopeTag: own.tag, citationsToSubAgents: support.citations }],
      deferrals: [],
    };
  }

  private buildDefense(
    session: EngineSession,
    request: {
      agentId: AgentId;
      findings: readonly FindingRecord[];
      original: PriorClaim;
      challenge: PriorClaim;
    },
  ): AgentDraft {
    const agent = this.agent(session, request.agentId);
    const challenger = this.agent(session, request.challenge.agentId);
    const rng = this.rng(session, 'defense', agent.id, request.challenge.messageId);
    const item = this.itemFor(agent, request.original.claim.scopeTag);
    const challengerItem = session.index.scopeItem(request.challenge.claim.scopeTag);
    const citations = request.original.claim.citationsToSubAgents.filter((id) =>
      request.findings.some((f) => f.subAgentId === id),
    );
    const text = fill(rng.pick(DEFENSE_TEMPLATES), {
      challengerName: challenger.name,
      challengerLabel: lowerLabel(challengerItem?.label ?? request.challenge.claim.scopeTag),
      label: lowerLabel(item.label),
      issue: this.issue(session, citations[0] ?? agent.id, item),
    });
    return {
      claims: [{ text, scopeTag: item.tag, citationsToSubAgents: citations }],
      deferrals: [],
    };
  }

  /** The mock ignores `history`; real providers use it as the agent's awareness buffer. */
  private buildReply(
    session: EngineSession,
    request: Parameters<CouncilEngine['draftReply']>[1],
  ): AgentDraft {
    const agent = this.agent(session, request.agentId);
    return request.trigger.kind === 'user'
      ? this.replyToUser(session, agent, request.findings, request.trigger.text)
      : this.replyToPing(session, agent, request.findings, request.trigger);
  }

  private buildPlanSteps(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[] },
  ): PlanStepDraft[] {
    const agent = this.agent(session, request.agentId);
    const rng = this.rng(session, 'plan', agent.id);
    const focus = this.focus(session, rng);
    const items = this.primaryItems(session, agent, rng, rng.int(2, 3));
    return items.map((item) => {
      const sub =
        agent.subAgents.find((s) => s.scopeTags.includes(item.tag)) ?? agent.subAgents[0]!;
      const support = this.supportFor(agent, item.tag, request.findings);
      const values = {
        label: lowerLabel(item.label),
        role: lowerLabel(agent.roleTitle),
        phrase: this.secondaryPhrase(session, rng),
      };
      return {
        title: `${rng.pick(STEP_VERBS[sub.kind])} ${lowerLabel(item.label)} for ${focus}`,
        scopeTag: item.tag,
        acceptanceCriteria: rng
          .shuffle(CRITERIA_TEMPLATES)
          .slice(0, 2)
          .map((t) => fill(t, values)),
        citationsToSubAgents: support.citations,
      };
    });
  }

  /**
   * Chains the agent's own steps in order, and makes its first step depend on steps of
   * agents it watches that sit earlier in council order. Edges only point backwards in
   * council order, so mock plans are always acyclic.
   */
  private buildLinks(
    session: EngineSession,
    request: {
      agentId: AgentId;
      ownSteps: readonly StepRef[];
      otherSteps: readonly StepRef[];
    },
  ): StepLinks[] {
    const agent = this.agent(session, request.agentId);
    const order = session.index.agentIds;
    const myRank = order.indexOf(agent.id);
    const upstream = agent.watches.flatMap((tag) => {
      const owner = session.index.tagOwner(tag);
      if (owner === undefined || order.indexOf(owner) >= myRank) return [];
      const step =
        request.otherSteps.find((s) => s.ownerAgentId === owner && s.scopeTag === tag) ??
        request.otherSteps.find((s) => s.ownerAgentId === owner);
      return step ? [step.id] : [];
    });
    return request.ownSteps.map((step, i) => ({
      stepId: step.id,
      dependsOn: i === 0 ? [...new Set(upstream)] : [request.ownSteps[i - 1]!.id],
    }));
  }

  /* -------------------------------------------------------------- replies */

  private replyToUser(
    session: EngineSession,
    agent: CouncilAgent,
    findings: readonly FindingRecord[],
    text: string,
  ): AgentDraft {
    const rng = this.rng(session, 'reply', agent.id, text);
    const own = rankScopeMatches(session.index, text, { onlyAgents: [agent.id] });
    const foreign = rankScopeMatches(session.index, text, { excludeAgents: [agent.id] });

    const deferrals: DraftDeferral[] = [];
    const topForeign = foreign[0];
    if (topForeign && (own.length === 0 || topForeign.hits.length > own[0]!.hits.length)) {
      const item = session.index.scopeItem(topForeign.tag);
      deferrals.push({ topic: item?.label ?? topForeign.tag, toAgentId: topForeign.ownerAgentId });
    }
    // Strictly out of scope: answer only with the deferral, never with borrowed analysis.
    if (own.length === 0 && deferrals.length > 0) return { claims: [], deferrals };

    const items =
      own.length > 0
        ? own.slice(0, 2).map((m) => this.itemFor(agent, m.tag))
        : this.primaryItems(session, agent, rng, 1);
    const claims = items.map((item): DraftClaim => {
      const support = this.supportFor(agent, item.tag, findings);
      return {
        text: fill(rng.pick(REPLY_TEMPLATES), {
          label: lowerLabel(item.label),
          issue: this.issue(session, support.citations[0] ?? agent.id, item),
        }),
        scopeTag: item.tag,
        citationsToSubAgents: support.citations,
      };
    });
    // Links in this very message: the user wants them looked at.
    const sent = new Set(extractLinks(text));
    const sourceClaim = this.sourceClaim(
      session.sources.filter((s) => s.origin === 'link' && sent.has(s.url)),
      items[0],
    );
    if (sourceClaim) claims.push(sourceClaim);
    return { claims, deferrals };
  }

  private replyToPing(
    session: EngineSession,
    agent: CouncilAgent,
    findings: readonly FindingRecord[],
    trigger: Extract<ReplyTrigger, { kind: 'ping' }>,
  ): AgentDraft {
    const rng = this.rng(session, 'ping-reply', agent.id, trigger.triggeringClaim.messageId);
    const ownTag = agent.scope.in.some((s) => s.tag === trigger.scopeTag) ? trigger.scopeTag : null;
    const item = ownTag
      ? this.itemFor(agent, ownTag)
      : this.bestOwnItem(session, agent, trigger.triggeringClaim.claim.text, rng);
    const support = this.supportFor(agent, item.tag, findings);
    const speaker = this.agent(session, trigger.triggeringClaim.agentId);
    return {
      claims: [
        {
          text: fill(rng.pick(PING_REPLY_TEMPLATES), {
            ownLabel: lowerLabel(item.label),
            speakerName: speaker.name,
            consequence: this.consequence(session, rng, support.citations[0] ?? agent.id, item),
          }),
          scopeTag: item.tag,
          citationsToSubAgents: support.citations,
        },
      ],
      deferrals: [],
    };
  }

  /* -------------------------------------------------------------- helpers */

  private rng(session: EngineSession, ...parts: (string | number)[]): Rng {
    return createRng(session.seed, session.index.council.id, session.prompt, ...parts);
  }

  private agent(session: EngineSession, id: AgentId): CouncilAgent {
    const agent = session.index.agent(id);
    if (!agent) throw new Error(`MockCouncilEngine: unknown agent "${id}"`);
    return agent;
  }

  private subAgentOf(session: EngineSession, agentId: AgentId, subAgentId: SubAgentId) {
    const agent = this.agent(session, agentId);
    const sub = agent.subAgents.find((s) => s.id === subAgentId);
    if (!sub)
      throw new Error(`MockCouncilEngine: "${subAgentId}" is not a sub-agent of "${agentId}"`);
    return { agent, sub };
  }

  private itemFor(agent: CouncilAgent, tag: ScopeTag): ScopeItem {
    return agent.scope.in.find((s) => s.tag === tag) ?? agent.scope.in[0]!;
  }

  private focus(session: EngineSession, rng: Rng): string {
    const { primary, phrases } = extractFocus(session.prompt);
    return rng.chance(0.7) ? primary : rng.pick(phrases);
  }

  /** In-scope items the prompt touches first (strongest signal match), then seeded picks. */
  private primaryItems(
    session: EngineSession,
    agent: CouncilAgent,
    rng: Rng,
    count: number,
  ): ScopeItem[] {
    const matched = rankScopeMatches(session.index, session.prompt, { onlyAgents: [agent.id] }).map(
      (m) => this.itemFor(agent, m.tag),
    );
    const rest = rng.shuffle(agent.scope.in.filter((s) => !matched.includes(s)));
    return [...matched, ...rest].slice(0, Math.min(count, agent.scope.in.length));
  }

  private bestOwnItem(
    session: EngineSession,
    agent: CouncilAgent,
    text: string,
    rng: Rng,
  ): ScopeItem {
    const [match] = rankScopeMatches(session.index, text, { onlyAgents: [agent.id] });
    return match ? this.itemFor(agent, match.tag) : this.primaryItems(session, agent, rng, 1)[0]!;
  }

  /** Severity leans higher when the prompt actually touches the scope item. */
  private severityFor(session: EngineSession, item: ScopeItem, rng: Rng): Severity {
    const touched = rankScopeMatches(session.index, session.prompt).some((m) => m.tag === item.tag);
    return rng.weighted<Severity>(
      touched
        ? [
            ['info', 0.3],
            ['notable', 0.45],
            ['critical', 0.25],
          ]
        : [
            ['info', 0.6],
            ['notable', 0.35],
            ['critical', 0.05],
          ],
    );
  }

  /**
   * The concrete issue a sub-agent (or agent) attaches to a scope item. Keyed only by
   * session, source and tag, so a claim quoting a finding names the same issue.
   */
  private issue(session: EngineSession, sourceId: string, item: ScopeItem): string {
    const rng = this.rng(session, 'issue', sourceId, item.tag);
    return fill(rng.pick(ISSUE_TEMPLATES), { phrase: this.secondaryPhrase(session, rng) });
  }

  /** A key phrase other than the primary focus when the prompt has one, for variety. */
  private secondaryPhrase(session: EngineSession, rng: Rng): string {
    const { phrases } = extractFocus(session.prompt);
    return rng.pick(phrases.length > 1 ? phrases.slice(1) : phrases);
  }

  private consequence(session: EngineSession, rng: Rng, sourceId: string, item: ScopeItem): string {
    return fill(rng.pick(CONSEQUENCE_TEMPLATES), { issue: this.issue(session, sourceId, item) });
  }

  /**
   * A claim quoting the first readable page among `sources`, so the demo shows link reading
   * end to end. The mock cannot reason about the page; it quotes its opening sentence.
   */
  private sourceClaim(
    sources: readonly SourceView[],
    item: ScopeItem | undefined,
  ): DraftClaim | null {
    const source = sources.find((s) => s.status === 'read');
    if (!source || !item) return null;
    const name = source.title || sourceDomain(source.url);
    return {
      text: `The page you shared, "${name}", bears on ${lowerLabel(item.label)}: "${openingSentence(source.text, source.title)}"`,
      scopeTag: item.tag,
      citationsToSubAgents: [],
      citationsToSources: [source.sourceId],
    };
  }

  /** Own sub-agents that reported on `tag`, strongest finding first. */
  private supportFor(
    agent: CouncilAgent,
    tag: ScopeTag,
    findings: readonly FindingRecord[],
  ): { citations: SubAgentId[]; severity: Severity | null } {
    const subs = new Map<SubAgentId, SubAgent>(agent.subAgents.map((s) => [s.id, s]));
    const relevant = findings
      .filter((f) => subs.get(f.subAgentId)?.scopeTags.includes(tag))
      .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    return {
      citations: relevant.map((f) => f.subAgentId),
      severity: relevant[0]?.severity ?? null,
    };
  }

  private mostRelevantRule(session: EngineSession, agent: CouncilAgent, rng: Rng) {
    const ranked = rankScopeMatches(session.index, session.prompt, { excludeAgents: [agent.id] });
    for (const match of ranked) {
      const rule = agent.scope.out.find((r) => r.deferTo === match.ownerAgentId);
      if (rule) return rule;
    }
    return rng.pick(agent.scope.out);
  }
}

/** The first sentence of a page's text, at most 160 characters. */
/** The page's first sentence, skipping a heading that repeats its title. */
function openingSentence(text: string, title: string): string {
  const lines = text
    .split(/\n+/u)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 1 && lines[0] === title.trim()) lines.shift();
  const flat = lines.join(' ').replace(/\s+/gu, ' ');
  const end = flat.search(/[.!?](\s|$)/u);
  const sentence = end > 0 ? flat.slice(0, end + 1) : flat;
  return sentence.length > 160 ? `${sentence.slice(0, 159)}…` : sentence;
}
