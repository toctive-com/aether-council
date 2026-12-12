import type {
  AgentId,
  Claim,
  CouncilIndex,
  MessageId,
  ProviderKind,
  ScopeTag,
  SessionMode,
  Severity,
  StepId,
  SubAgentId,
} from '@aether/shared';
import type { AgentDraft } from '../agents/scope-guardrail.js';

/** Session facts every engine call receives. */
export interface EngineSession {
  readonly index: CouncilIndex;
  readonly prompt: string;
  readonly mode: SessionMode;
  readonly seed: number;
}

export interface CallOptions {
  readonly signal?: AbortSignal;
}

export interface SubAgentFinding {
  readonly findingSummary: string;
  readonly severity: Severity;
}

export interface FindingRecord extends SubAgentFinding {
  readonly subAgentId: SubAgentId;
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
  | { readonly kind: 'user'; readonly text: string }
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

  runSubAgent(
    session: EngineSession,
    request: { agentId: AgentId; subAgentId: SubAgentId; taskSummary: string },
    options?: CallOptions,
  ): Promise<SubAgentFinding>;

  draftPosition(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[] },
    options?: CallOptions,
  ): Promise<AgentDraft>;

  draftChallenge(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[]; target: PriorClaim },
    options?: CallOptions,
  ): Promise<AgentDraft>;

  draftDefense(
    session: EngineSession,
    request: {
      agentId: AgentId;
      findings: readonly FindingRecord[];
      original: PriorClaim;
      challenge: PriorClaim;
    },
    options?: CallOptions,
  ): Promise<AgentDraft>;

  draftReply(
    session: EngineSession,
    request: {
      agentId: AgentId;
      findings: readonly FindingRecord[];
      trigger: ReplyTrigger;
      history: readonly AwarenessLine[];
    },
    options?: CallOptions,
  ): Promise<AgentDraft>;

  draftPlanSteps(
    session: EngineSession,
    request: { agentId: AgentId; findings: readonly FindingRecord[] },
    options?: CallOptions,
  ): Promise<PlanStepDraft[]>;

  /** Adds dependency edges from the agent's own steps only (PLAN §2.7 pass 2). */
  linkPlanSteps(
    session: EngineSession,
    request: { agentId: AgentId; ownSteps: readonly StepRef[]; otherSteps: readonly StepRef[] },
    options?: CallOptions,
  ): Promise<StepLinks[]>;
}
