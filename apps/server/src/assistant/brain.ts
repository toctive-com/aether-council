import type {
  AssistantBrainKind,
  AssistantMessage,
  AssistantPageContext,
  AssistantProposal,
  AssistantToolTrace,
} from '@aether/shared';
import type { AssistantToolbox } from './tools.js';

/** One council as brains see it in their context: enough to resolve names to ids. */
export interface CouncilBrief {
  id: string;
  name: string;
  memberCount: number;
  isPreset: boolean;
}

export interface AssistantBrainInput {
  /** Earlier messages of the conversation, oldest first (without the new user message). */
  history: readonly AssistantMessage[];
  /** The new user message. */
  text: string;
  /** Where the user is, so "this council" resolves. */
  context: AssistantPageContext;
  /** Every council, presets first. */
  councils: readonly CouncilBrief[];
  /** Tools bound to this conversation. */
  tools: AssistantToolbox;
  signal?: AbortSignal;
}

/** The assistant's reply for one user message. */
export interface AssistantTurn {
  text: string;
  /** Every tool the brain ran, in order. */
  trace: AssistantToolTrace[];
  /** The proposal this turn created; a turn creates at most one. */
  proposal: AssistantProposal | null;
}

/**
 * Turns one user message into one assistant reply, using the tools. Brains never throw for
 * model or input problems: they answer with an honest, human message instead.
 */
export interface AssistantBrain {
  readonly kind: AssistantBrainKind;
  /** `mock` for the rule brain, else the LLM provider. */
  readonly provider: string;
  /** The model answering, or null for the rule brain. */
  readonly model: string | null;
  run(input: AssistantBrainInput): Promise<AssistantTurn>;
}

/** Appended to every reply that presents a proposal. */
export const REVIEW_HINT =
  'Nothing has changed yet: review the proposal card, then press Confirm to apply it or Reject to discard it.';

/** True when a reply already tells the user to review or confirm the proposal. */
export const mentionsReview = (text: string): boolean => /\b(review|confirm)/i.test(text);
