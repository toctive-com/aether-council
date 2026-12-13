import type {
  AgentId,
  Claim,
  EventPayload,
  CouncilIndex,
  MessageId,
  ProviderKind,
  ScopeTag,
  SessionMode,
  Severity,
  SourceId,
  SourceView,
  StepId,
  SubAgentId,
  WebSearchMode,
} from '@aether/shared';
import type { AgentDraft } from '../agents/scope-guardrail.js';
import type { HeadBrain } from '../head/types.js';

/** Session facts every engine call receives. */
export interface EngineSession {
  readonly index: CouncilIndex;
  readonly prompt: string;
  readonly mode: SessionMode;
  readonly seed: number;
  /**
   * Every source in the session so far. Engines show each member only those it can see
   * (`canSeeSource`) and sub-agents only the user's links; the guardrail enforces the same.
   */
  readonly sources: readonly SourceView[];
  /**
   * Who searches the web this session: sub-agents only, or sub-agents and members (positions
   * and replies to the user). Already 'off' when the engine cannot search.
   */
  readonly webSearch: WebSearchMode;
}

/** A page a web search found, as the provider returned it. */
export interface FoundPage {
  readonly url: string;
  readonly title: string;
  /** The text the provider gave the model: the page or an excerpt (may be empty). */
  readonly content: string;
}

/** A member's draft, with the pages its own web search found (when it searched). */
export interface EngineDraft extends AgentDraft {
  readonly foundPages?: readonly FoundPage[];
}

export interface CallOptions {
  readonly signal?: AbortSignal;
}

/** Present on retries: the guardrail's feedback on the previous draft (repair loop). */
export interface Repairable {
  readonly repairFeedback?: string;
}

export interface SubAgentFinding {
  readonly findingSummary: string;
  readonly severity: Severity;
  /** Pages the sub-agent's web search found (when it searched). */
  readonly foundPages?: readonly FoundPage[];
  /** URLs of found pages the finding rests on. */
  readonly citedUrls?: readonly string[];
}

export interface FindingRecord {
  readonly subAgentId: SubAgentId;
  readonly findingSummary: string;
  readonly severity: Severity;
  /** Sources the finding rests on (pages the sub-agent found). */
  readonly sourceIds?: readonly SourceId[];
}

/** A validated claim already in the transcript, addressed by message. */
export interface PriorClaim {
  readonly agentId: AgentId;
  readonly messageId: MessageId;
  readonly claim: Claim;
}

/** One line of the shared transcript as an agent's awareness buffer presents it. */
export interface AwarenessLine {
  readonly speaker: string;
  readonly text: string;
}

export type ReplyTrigger =
  | {
      readonly kind: 'user';
      readonly text: string;
      /** Who is speaking when it is not the user: the Head of Council's name. */
      readonly from?: string;
    }
  | {
      readonly kind: 'ping';
      readonly reasonInScope: string;
      readonly scopeTag: ScopeTag;
      readonly triggeringClaim: PriorClaim;
    };

/** A plan step before the orchestrator assigns ids and dependency edges. */
export interface PlanStepDraft {
  readonly title: string;
  readonly scopeTag: string;
  readonly acceptanceCriteria: readonly string[];
  readonly citationsToSubAgents: readonly string[];
}

export interface StepRef {
  readonly id: StepId;
  readonly ownerAgentId: AgentId;
  readonly title: string;
  readonly scopeTag: ScopeTag;
}

export interface StepLinks {
  readonly stepId: StepId;
  readonly dependsOn: readonly StepId[];
}

/**
 * What the orchestrator asks of a reasoning backend. Implemented by the deterministic mock
 * engine and, later, by the LLM providers. Every draft goes through the scope guardrail
 * afterwards, so implementations may be wrong; they must not be trusted.
 */
export interface CouncilEngine {
  readonly kind: ProviderKind;
  /**
   * How many times the orchestrator may re-ask for a draft that broke scope rules.
   * Deterministic engines use 0: a retry would reproduce the same draft.
   */
  readonly repairAttempts: number;
  /**
   * The Head of Council's brain for this session. The mock engine has the fixed-command demo
   * Head; a live engine has one on its own token budget. Absent = the demo Head.
   */
  readonly head?: HeadBrain;
  /** Whether sub-agents and members can search the web (`EngineSession.webSearch`). */
  readonly webSearch?: boolean;
  /** Models behind each tier, recorded on `session:started`. Absent for the mock engine. */
  readonly models?: { readonly councilModel: string; readonly subAgentModel: string };

  /**
   * Tier-2 hand-raise review (PLAN §2.4): given tier-1 candidates for one speaker message,
   * returns the ones that genuinely touch each listener's lane, optionally with a better
   * reason. Optional: without it, tier-1 candidates are used as they are.
   */
  confirmPings?(
    session: EngineSession,
    request: {
      speakerId: AgentId;
      claims: readonly PriorClaim[];
      candidates: readonly EventPayload<'agent:domain_ping'>[];
    },
    options?: CallOptions,
  ): Promise<EventPayload<'agent:domain_ping'>[]>;

  runSubAgent(
    session: EngineSession,
    request: { agentId: AgentId; subAgentId: SubAgentId; taskSummary: string },
    options?: CallOptions,
  ): Promise<SubAgentFinding>;

  draftPosition(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[] } & Repairable,
    options?: CallOptions,
  ): Promise<EngineDraft>;

  draftChallenge(
    session: EngineSession,
    request: {
      agentId: AgentId;
      findings: readonly FindingRecord[];
      target: PriorClaim;
    } & Repairable,
    options?: CallOptions,
  ): Promise<AgentDraft>;

  draftDefense(
    session: EngineSession,
    request: {
      agentId: AgentId;
      findings: readonly FindingRecord[];
      original: PriorClaim;
      challenge: PriorClaim;
    } & Repairable,
    options?: CallOptions,
  ): Promise<AgentDraft>;

  draftReply(
    session: EngineSession,
    request: {
      agentId: AgentId;
      findings: readonly FindingRecord[];
      trigger: ReplyTrigger;
      history: readonly AwarenessLine[];
    } & Repairable,
    options?: CallOptions,
  ): Promise<EngineDraft>;

  draftPlanSteps(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[] } & Repairable,
    options?: CallOptions,
  ): Promise<PlanStepDraft[]>;

  /** Adds dependency edges from the agent's own steps only (PLAN §2.7 pass 2). */
  linkPlanSteps(
    session: EngineSession,
    request: { agentId: AgentId; ownSteps: readonly StepRef[]; otherSteps: readonly StepRef[] },
    options?: CallOptions,
  ): Promise<StepLinks[]>;
}
