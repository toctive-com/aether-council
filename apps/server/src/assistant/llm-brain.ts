import {
  ASSISTANT_STEP_JSON_SCHEMA,
  AssistantStepSchema,
  type AssistantStep,
  type AssistantToolTrace,
} from '@aether/shared';
import { Logger } from '@nestjs/common';
import { BudgetedLlmClient } from '../engine/llm/budget.js';
import {
  UNSUPPORTED_PARAMETERS_HINT,
  describeLlmFailure,
  isUnsupportedParametersError,
} from '../engine/llm/errors.js';
import { parseStructured } from '../engine/llm/json.js';
import { LlmError, type LlmClient } from '../engine/llm/types.js';
import {
  REVIEW_HINT,
  mentionsReview,
  type AssistantBrain,
  type AssistantBrainInput,
  type AssistantTurn,
} from './brain.js';
import { buildSystemPrompt, buildUserPrompt, type StepRecord } from './prompt.js';
import { toTrace, toolFailure, type ToolOutcome } from './tools.js';

/**
 * The assistant on a live model: an action loop over the engine's single-turn,
 * schema-constrained completion. Each step is one {@link AssistantStep}; read tools feed
 * their result into the next step, a proposal or `tool: "none"` ends the turn.
 */

export interface LlmAssistantBrainOptions {
  /** Model calls per user message (excluding repair retries). */
  maxSteps?: number;
  /** Output cap per call; thinking tokens count against it on reasoning models. */
  maxTokens?: number;
  /** Fresh tokens one user message may spend across all its steps. */
  turnTokenBudget?: number;
  /** Characters of earlier conversation included in each prompt (newest kept). */
  historyBudgetChars?: number;
  /** Per-call timeout. */
  callTimeoutMs?: number;
  /** Longest reply shown to the user. */
  maxSayChars?: number;
}

/** Where failed model calls are reported (a Nest `Logger` by default). */
export interface AssistantBrainLogger {
  warn(message: string): void;
}

export const LLM_BRAIN_DEFAULTS: Required<LlmAssistantBrainOptions> = {
  maxSteps: 6,
  maxTokens: 8_000,
  turnTokenBudget: 150_000,
  historyBudgetChars: 12_000,
  callTimeoutMs: 90_000,
  maxSayChars: 2_000,
};

/** Longest `argumentsJson` echoed back to the model in later steps. */
const MAX_ECHOED_ARGS = 4_000;

const clip = (text: string, max: number) => {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export const INVALID_REPLY_MESSAGE =
  "Sorry, the model's reply came back in a shape I couldn't use, twice. Please try again, perhaps phrased differently.";

/** What the user reads when a model call fails; never a stack trace. */
export function friendlyLlmError(error: unknown, provider: string): string {
  if (error instanceof LlmError) {
    switch (error.code) {
      case 'BUDGET_EXCEEDED':
        return "I've used this message's token budget, so I stopped here. Try a smaller request, or send another message to continue.";
      case 'REFUSAL':
        return 'The model declined to help with that request. Try rephrasing it.';
      case 'TRUNCATED':
        return "The model's reply was cut off by its length limit. Try asking for less at once.";
      case 'REPLAY_MISS':
        return "Replay mode is on (LLM_REPLAY=1) and there is no cached answer for this message, so I can't reply. Turn replay off to talk to the model.";
      case 'EMPTY_RESPONSE':
      case 'INVALID_OUTPUT':
        return 'The model returned an empty or unusable reply. Please try again.';
    }
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return 'The model took too long to answer, so I stopped waiting. Please try again.';
  }
  if (isUnsupportedParametersError(error)) {
    return `The provider (${provider}) found no endpoint for this model that accepts the request. ${UNSUPPORTED_PARAMETERS_HINT}`;
  }
  return `I couldn't reach the language model (${provider}). Please try again in a moment.`;
}

type ParsedArgs = { ok: true; value: unknown } | { ok: false; message: string };

function parseArguments(json: string): ParsedArgs {
  const text = json.trim() === '' ? '{}' : json;
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'not JSON' };
  }
}

export class LlmAssistantBrain implements AssistantBrain {
  readonly kind = 'llm' as const;
  readonly provider: string;
  readonly model: string;
  private readonly options: Required<LlmAssistantBrainOptions>;

  constructor(
    private readonly client: LlmClient,
    options: LlmAssistantBrainOptions = {},
    private readonly logger: AssistantBrainLogger = new Logger('AssistantLlm'),
  ) {
    this.provider = client.provider;
    this.model = client.models.council;
    this.options = { ...LLM_BRAIN_DEFAULTS, ...options };
  }

  async run(input: AssistantBrainInput): Promise<AssistantTurn> {
    const { maxSteps, historyBudgetChars, maxSayChars } = this.options;
    const llm = new BudgetedLlmClient(this.client, this.options.turnTokenBudget);
    const system = buildSystemPrompt(input.councils, input.context, maxSteps);
    const steps: StepRecord[] = [];
    const trace: AssistantToolTrace[] = [];
    const done = (text: string, proposal: AssistantTurn['proposal'] = null): AssistantTurn => ({
      text,
      trace,
      proposal,
    });

    try {
      for (let n = 0; n < maxSteps; n += 1) {
        const user = buildUserPrompt(input.history, input.text, steps, historyBudgetChars);
        const step = await this.nextStep(llm, system, user, input.signal);
        if (step === null) return done(INVALID_REPLY_MESSAGE);
        const say = clip(step.say, maxSayChars);

        if (step.tool === 'none') {
          return done(say || "I'm not sure how to help with that. Could you rephrase it?");
        }

        const args = parseArguments(step.argumentsJson);
        const outcome: ToolOutcome = args.ok
          ? await input.tools.run(step.tool, args.value)
          : toolFailure(
              step.tool,
              `argumentsJson is not valid JSON (${args.message}). Send the arguments as one JSON object string.`,
              [],
              `Invalid arguments for ${step.tool}`,
            );
        trace.push(toTrace(outcome));

        if (outcome.ok && outcome.proposal) {
          const text = say || `I prepared a proposal: ${outcome.proposal.summary}.`;
          return done(mentionsReview(text) ? text : `${text}\n${REVIEW_HINT}`, outcome.proposal);
        }
        steps.push({
          say,
          tool: step.tool,
          argumentsJson: clip(step.argumentsJson, MAX_ECHOED_ARGS),
          observation: outcome.observation,
        });
      }
      const last = steps.at(-1)?.say;
      return done(
        `I couldn't finish this within ${maxSteps} steps, so I stopped.${last ? ` Where I got to: ${last}` : ''} Try asking for one thing at a time.`,
      );
    } catch (error) {
      // The user reads a friendly sentence; the operator needs the real cause. The summary
      // names the provider, model, error class, HTTP status and a redacted message, never
      // the prompt. Cancellations and the turn budget running out are expected outcomes.
      const budget = error instanceof LlmError && error.code === 'BUDGET_EXCEEDED';
      if (!input.signal?.aborted && !budget) {
        this.logger.warn(describeLlmFailure('Assistant model call', this, error));
      }
      return done(friendlyLlmError(error, this.provider));
    }
  }

  /**
   * One model call, parsed as a step. A reply that is not a valid step gets one repair
   * retry with the parse error; null when that fails too. Other errors propagate.
   */
  private async nextStep(
    llm: LlmClient,
    system: string,
    user: string,
    signal: AbortSignal | undefined,
  ): Promise<AssistantStep | null> {
    const send = (prompt: string) => {
      const timeout = AbortSignal.timeout(this.options.callTimeoutMs);
      return llm.complete({
        tier: 'council',
        system,
        user: prompt,
        schema: { name: 'assistant_step', json: ASSISTANT_STEP_JSON_SCHEMA },
        maxTokens: this.options.maxTokens,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    };
    const first = await send(user);
    try {
      return parseStructured(first.text, AssistantStepSchema);
    } catch (error) {
      if (!(error instanceof LlmError) || error.code !== 'INVALID_OUTPUT') throw error;
      const retry = await send(
        `${user}\n\nYour previous reply could not be used. ${error.message}. Reply again with only the JSON object {"say", "tool", "argumentsJson"}.`,
      );
      try {
        return parseStructured(retry.text, AssistantStepSchema);
      } catch (retryError) {
        if (retryError instanceof LlmError && retryError.code === 'INVALID_OUTPUT') return null;
        throw retryError;
      }
    }
  }
}
