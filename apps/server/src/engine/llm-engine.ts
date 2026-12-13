import {
  canSeeSource,
  memberModelOf,
  subAgentModelOf,
  type AgentId,
  type CouncilAgent,
  type EventPayload,
  type SubAgentId,
} from '@aether/shared';
import { Logger } from '@nestjs/common';
import type { z } from 'zod';
import type { AgentDraft } from '../agents/scope-guardrail.js';
import { prompts, type Evidence } from '../agents/prompt-builder.js';
import { LlmHeadBrain } from '../head/llm-head.js';
import type { HeadBrain } from '../head/types.js';
import { LlmError, type LlmClient, type ModelTier } from './llm/types.js';
import {
  UNSUPPORTED_PARAMETERS_HINT,
  describeLlmFailure,
  isUnsupportedParametersError,
} from './llm/errors.js';
import { parseStructured } from './llm/json.js';
import { OUTPUTS, type OutputSpec } from './llm/output-schemas.js';
import type {
  CallOptions,
  CouncilEngine,
  EngineDraft,
  EngineSession,
  FindingRecord,
  FoundPage,
  PlanStepDraft,
  StepLinks,
  SubAgentFinding,
} from './types.js';

/** Output caps per tier; thinking tokens count against them on reasoning models. */
const MAX_TOKENS: Record<ModelTier, number> = { council: 16_000, subagent: 8_000 };

/** Protocol length limits, applied after parsing so a verbose model can never break an event. */
const LIMITS = {
  finding: 800,
  claim: 1200,
  topic: 240,
  title: 160,
  criterion: 240,
  reason: 400,
} as const;

/** Pages one web search puts in front of the model. */
export const WEB_SEARCH_RESULTS = 4;

/** A parsed reply and the pages its web search found (empty without a search). */
interface Answer<T> {
  readonly value: T;
  readonly pages: readonly FoundPage[];
}

const clip = (text: string, max: number) => {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * CouncilEngine backed by any LlmClient. Owns prompting and output parsing; scope rules are
 * enforced afterwards by the guardrail, which may ask for one repair (`repairAttempts`).
 * A reply that is not valid JSON for the schema is retried once with the parse error.
 */
export class LlmCouncilEngine implements CouncilEngine {
  readonly kind: LlmClient['provider'];
  readonly repairAttempts = 1;
  readonly models: { councilModel: string; subAgentModel: string };
  readonly head: HeadBrain;
  readonly webSearch: boolean;

  /**
   * `headClient`, when given, runs the Head of Council on its own token budget; without it
   * the Head shares `llm` (and its budget) with the members.
   */
  constructor(
    private readonly llm: LlmClient,
    private readonly logger: { warn(message: string): void } = new Logger('LlmEngine'),
    headClient?: LlmClient,
  ) {
    this.head = new LlmHeadBrain(headClient ?? llm);
    this.kind = llm.provider;
    this.webSearch = llm.supportsWebSearch === true;
    this.models = { councilModel: llm.models.council, subAgentModel: llm.models.subAgent };
  }

  async runSubAgent(
    session: EngineSession,
    request: { agentId: AgentId; subAgentId: SubAgentId; taskSummary: string },
    options?: CallOptions,
  ): Promise<SubAgentFinding> {
    const agent = this.agent(session, request.agentId);
    const sub = agent.subAgents.find((s) => s.id === request.subAgentId);
    if (!sub) throw new Error(`"${request.subAgentId}" is not a sub-agent of "${agent.id}"`);
    const prompt = prompts.subAgent(
      session.index,
      agent,
      sub,
      session.mode,
      session.prompt,
      session.sources.filter((s) => s.origin === 'link'),
      this.searches(session, 'subagent'),
    );
    const model = subAgentModelOf(session.index.council, sub);
    if (!this.searches(session, 'subagent')) {
      const out = await this.ask('subagent', prompt, OUTPUTS.finding, session, options, model);
      return {
        findingSummary: clip(out.findingSummary, LIMITS.finding) || 'No finding reported.',
        severity: out.severity,
      };
    }
    const { value: out, pages } = await this.answer(
      'subagent',
      prompt,
      OUTPUTS.searchedFinding,
      session,
      options,
      model,
      true,
    );
    return {
      findingSummary: clip(out.findingSummary, LIMITS.finding) || 'No finding reported.',
      severity: out.severity,
      ...(pages.length > 0 ? { foundPages: pages, citedUrls: out.sourceUrls } : {}),
    };
  }

  async draftPosition(
    ...[session, request, options]: Parameters<CouncilEngine['draftPosition']>
  ): Promise<EngineDraft> {
    const agent = this.agent(session, request.agentId);
    // A repair re-asks with the guardrail's feedback; the first attempt's search is enough.
    const search = this.searches(session, 'council') && !request.repairFeedback;
    const prompt = prompts.position(
      session.index,
      agent,
      session.mode === 'goal' ? 'problem' : session.mode,
      session.prompt,
      evidence(session, request.agentId, request.findings, search),
      request.repairFeedback,
    );
    return this.draft(prompt, session, options, agent, search);
  }

  async draftChallenge(
    ...[session, request, options]: Parameters<CouncilEngine['draftChallenge']>
  ): Promise<AgentDraft> {
    const agent = this.agent(session, request.agentId);
    const prompt = prompts.challenge(
      session.index,
      agent,
      session.mode,
      session.prompt,
      evidence(session, request.agentId, request.findings),
      request.target,
      request.repairFeedback,
    );
    return this.draft(prompt, session, options, agent, false);
  }

  async draftDefense(
    ...[session, request, options]: Parameters<CouncilEngine['draftDefense']>
  ): Promise<AgentDraft> {
    const agent = this.agent(session, request.agentId);
    const prompt = prompts.defense(
      session.index,
      agent,
      session.mode,
      session.prompt,
      evidence(session, request.agentId, request.findings),
      request.original,
      request.challenge,
      request.repairFeedback,
    );
    return this.draft(prompt, session, options, agent, false);
  }

  async draftReply(
    ...[session, request, options]: Parameters<CouncilEngine['draftReply']>
  ): Promise<EngineDraft> {
    const agent = this.agent(session, request.agentId);
    const { trigger } = request;
    // Questions from the user (or the Head on the user's behalf) search; pings do not.
    const search =
      trigger.kind === 'user' && this.searches(session, 'council') && !request.repairFeedback;
    const prompt =
      trigger.kind === 'user'
        ? prompts.replyToUser(
            session.index,
            agent,
            session.mode,
            session.prompt,
            evidence(session, request.agentId, request.findings, search),
            request.history,
            trigger.text,
            request.repairFeedback,
            trigger.from,
          )
        : prompts.replyToPing(
            session.index,
            agent,
            session.mode,
            session.prompt,
            evidence(session, request.agentId, request.findings),
            request.history,
            trigger.reasonInScope,
            trigger.triggeringClaim,
            request.repairFeedback,
          );
    return this.draft(prompt, session, options, agent, search);
  }

  async draftPlanSteps(
    ...[session, request, options]: Parameters<CouncilEngine['draftPlanSteps']>
  ): Promise<PlanStepDraft[]> {
    const agent = this.agent(session, request.agentId);
    const prompt = prompts.planSteps(
      session.index,
      agent,
      session.prompt,
      evidence(session, request.agentId, request.findings),
      request.repairFeedback,
    );
    const out = await this.ask(
      'council',
      prompt,
      OUTPUTS.planSteps,
      session,
      options,
      memberModelOf(session.index.council, agent),
    );
    return out.steps.map((s) => ({
      title: clip(s.title, LIMITS.title),
      scopeTag: s.scopeTag,
      acceptanceCriteria: s.acceptanceCriteria
        .map((c) => clip(c, LIMITS.criterion))
        .filter((c) => c.length > 0),
      citationsToSubAgents: s.citationsToSubAgents,
    }));
  }

  async linkPlanSteps(
    ...[session, request, options]: Parameters<CouncilEngine['linkPlanSteps']>
  ): Promise<StepLinks[]> {
    const agent = this.agent(session, request.agentId);
    const prompt = prompts.links(
      session.index,
      agent,
      session.prompt,
      request.ownSteps,
      request.otherSteps,
    );
    const out = await this.ask(
      'council',
      prompt,
      OUTPUTS.links,
      session,
      options,
      memberModelOf(session.index.council, agent),
    );
    const known = new Set([...request.ownSteps, ...request.otherSteps].map((s) => s.id));
    // Unknown ids are dropped here; the plan builder still reports anything left dangling.
    return out.links.map((l) => ({
      stepId: l.stepId,
      dependsOn: l.dependsOn.filter((id) => known.has(id) && id !== l.stepId),
    }));
  }

  async confirmPings(
    session: EngineSession,
    request: {
      speakerId: AgentId;
      claims: Parameters<typeof prompts.pingReview>[2];
      candidates: readonly EventPayload<'agent:domain_ping'>[];
    },
    options?: CallOptions,
  ): Promise<EventPayload<'agent:domain_ping'>[]> {
    if (request.candidates.length === 0) return [];
    const speaker = this.agent(session, request.speakerId);
    const prompt = prompts.pingReview(session.index, speaker, request.claims, request.candidates);
    const out = await this.ask(
      'subagent',
      prompt,
      OUTPUTS.pingReview,
      session,
      options,
      // A council-level check, not one sub-agent's: the council's sub-agent default applies.
      session.index.council.models?.subAgent,
    );
    const decisions = new Map(out.decisions.map((d) => [d.councilAgentId, d]));
    return request.candidates.flatMap((c) => {
      const decision = decisions.get(c.councilAgentId);
      if (!decision?.raise) return [];
      const reason = clip(decision.reasonInScope, LIMITS.reason);
      return [{ ...c, reasonInScope: reason || c.reasonInScope }];
    });
  }

  /* ------------------------------------------------------------------ */

  /** Whether calls of this tier search the web in this session. */
  private searches(session: EngineSession, tier: ModelTier): boolean {
    if (!this.webSearch) return false;
    return tier === 'subagent' ? session.webSearch !== 'off' : session.webSearch === 'everyone';
  }

  /** A member's turn: one structured call, searching first when `search` is set. */
  private async draft(
    prompt: { system: string; user: string },
    session: EngineSession,
    options: CallOptions | undefined,
    agent: CouncilAgent,
    search: boolean,
  ): Promise<EngineDraft> {
    const { value, pages } = await this.answer(
      'council',
      prompt,
      OUTPUTS.draft,
      session,
      options,
      memberModelOf(session.index.council, agent),
      search,
    );
    const draft = toDraft(value);
    return pages.length > 0 ? { ...draft, foundPages: pages } : draft;
  }

  /** One structured call. `model` is the council's choice; unset = the client's tier default. */
  private async ask<S extends z.ZodType>(
    tier: ModelTier,
    prompt: { system: string; user: string },
    output: OutputSpec<S>,
    session: EngineSession,
    options: CallOptions | undefined,
    model: string | undefined,
  ): Promise<z.infer<S>> {
    return (await this.answer(tier, prompt, output, session, options, model, false)).value;
  }

  private async answer<S extends z.ZodType>(
    tier: ModelTier,
    prompt: { system: string; user: string },
    output: OutputSpec<S>,
    session: EngineSession,
    options: CallOptions | undefined,
    model: string | undefined,
    search: boolean,
  ): Promise<Answer<z.infer<S>>> {
    try {
      return await this.askOnce(tier, prompt, output, session, options, model, search);
    } catch (error) {
      throw this.reportFailure(error, tier, model, output.name, options);
    }
  }

  /**
   * Logs a failed call for the operator (the session only shows a short message) and adds a
   * hint to errors whose raw text would not tell the user what to change. Cancellations and
   * the session budget running out are expected, so they are not logged.
   */
  private reportFailure(
    error: unknown,
    tier: ModelTier,
    chosenModel: string | undefined,
    output: string,
    options: CallOptions | undefined,
  ): unknown {
    if (options?.signal?.aborted) return error;
    if (error instanceof LlmError && error.code === 'BUDGET_EXCEEDED') return error;
    const model =
      chosenModel ?? (tier === 'council' ? this.models.councilModel : this.models.subAgentModel);
    this.logger.warn(
      describeLlmFailure(`Council ${output} call`, { provider: this.kind, model }, error),
    );
    if (isUnsupportedParametersError(error)) {
      const message = error instanceof Error ? error.message : String(error);
      return new Error(`${message} ${UNSUPPORTED_PARAMETERS_HINT}`, { cause: error });
    }
    return error;
  }

  private async askOnce<S extends z.ZodType>(
    tier: ModelTier,
    prompt: { system: string; user: string },
    output: OutputSpec<S>,
    session: EngineSession,
    options: CallOptions | undefined,
    model: string | undefined,
    search: boolean,
  ): Promise<Answer<z.infer<S>>> {
    const send = (user: string, withSearch: boolean) =>
      this.llm.complete({
        tier,
        ...(model !== undefined ? { model } : {}),
        system: prompt.system,
        user,
        schema: { name: output.name, json: output.json },
        maxTokens: MAX_TOKENS[tier],
        seed: session.seed,
        ...(withSearch ? { webSearch: { maxResults: WEB_SEARCH_RESULTS } } : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
      });

    const first = await send(prompt.user, search);
    const pages = first.webSources ?? [];
    try {
      return { value: parseStructured(first.text, output.schema), pages };
    } catch (error) {
      if (!(error instanceof LlmError) || error.code !== 'INVALID_OUTPUT') throw error;
      // The retry only fixes the JSON, so it does not search again: the first search's pages
      // are listed in the prompt instead, so URLs the model cites still match them.
      const found = pages.length > 0 ? `\n\n${foundPagesNote(pages)}` : '';
      const retry = await send(
        `${prompt.user}${found}\n\nYour previous reply could not be used. ${error.message}. Reply again with only the JSON object.`,
        false,
      );
      return { value: parseStructured(retry.text, output.schema), pages };
    }
  }

  private agent(session: EngineSession, id: AgentId): CouncilAgent {
    const agent = session.index.agent(id);
    if (!agent) throw new Error(`Unknown agent "${id}"`);
    return agent;
  }
}

/** A member's findings plus the sources it can see. */
function evidence(
  session: EngineSession,
  agentId: AgentId,
  findings: readonly FindingRecord[],
  searching = false,
): Evidence {
  return {
    findings,
    sources: session.sources.filter((s) => canSeeSource(s, agentId)),
    ...(searching ? { searching } : {}),
  };
}

/** The pages a search found, for a retry that cannot search again. */
function foundPagesNote(pages: readonly FoundPage[]): string {
  return [
    'Your web search found these pages:',
    ...pages.map((p) => `- ${p.title || p.url} — ${p.url}: ${clip(p.content, 1200)}`),
  ].join('\n');
}

function toDraft(out: z.infer<typeof OUTPUTS.draft.schema>): AgentDraft {
  return {
    claims: out.claims.map((c) => ({
      text: clip(c.text, LIMITS.claim),
      scopeTag: c.scopeTag,
      citationsToSubAgents: c.citationsToSubAgents,
      ...(c.citationsToSources.length > 0 ? { citationsToSources: c.citationsToSources } : {}),
    })),
    deferrals: out.deferrals.map((d) => ({
      topic: clip(d.topic, LIMITS.topic),
      toAgentId: d.toAgentId,
    })),
  };
}
