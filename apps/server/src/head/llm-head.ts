import { Logger } from '@nestjs/common';
import type { HeadChatEntry } from '@aether/shared';
import { friendlyLlmError } from '../assistant/llm-brain.js';
import { describeLlmFailure } from '../engine/llm/errors.js';
import { parseStructured } from '../engine/llm/json.js';
import { OUTPUTS, type HeadStep } from '../engine/llm/output-schemas.js';
import { LlmError, type LlmClient } from '../engine/llm/types.js';
import { resolveMember } from './digest.js';
import type {
  HeadBrain,
  HeadReplyDraft,
  HeadToolResult,
  HeadTools,
  HeadTurnInput,
} from './types.js';

/**
 * The Head of Council on a live model: an action loop over single-turn, schema-constrained
 * completions. Each step either replies to the user or uses one tool; tool observations
 * feed the next step. The session digest is rebuilt every step, so the model sees what its
 * own actions changed.
 */

export interface LlmHeadBrainOptions {
  /** Model calls per question (excluding repair retries). */
  maxSteps?: number;
  /** Output cap per call; thinking tokens count against it on reasoning models. */
  maxTokens?: number;
  /** Characters of earlier chat included in each prompt (newest kept). */
  chatBudgetChars?: number;
  callTimeoutMs?: number;
}

export const LLM_HEAD_DEFAULTS: Required<LlmHeadBrainOptions> = {
  maxSteps: 6,
  maxTokens: 6_000,
  chatBudgetChars: 6_000,
  callTimeoutMs: 90_000,
};

const MAX_OBSERVATION = 6_000;

const clip = (text: string, max: number) => {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

interface StepRecord {
  readonly step: HeadStep;
  readonly observation: string;
}

export function headSystemPrompt(input: HeadTurnInput, maxSteps: number): string {
  const council = input.index.council;
  return [
    `You are ${input.headName}, the head of the council "${council.name}". You run this council session for the user: you answer their questions about it, summarise it, put questions to members and run the floor when they ask. You talk to the user in a private chat that members never see.`,
    '',
    'Rules:',
    '- Base every statement about the session on the transcript. Put the ids of the messages you rely on (like "msg-12") in `citations`. Never invent what a member said.',
    '- Pages the user linked to, and pages found by web searches, are listed under Sources with ids like "src-3". When you rely on one, read it if needed and cite its id. You cannot open new links yourself; links the user sends you are read before your turn.',
    '- You have no lane of your own: do not give expert opinions on the subject. You may point out agreements, conflicts and gaps, and suggest who to ask or what to do next.',
    '- Members answer only within their lanes. When you ask, address the members whose lanes cover the question, or everyone when it concerns the whole council.',
    '- Act on the floor (1-on-1s, raised hands, pause, resume) only when the user asks, or when it is needed to do what they asked. You cannot close the session.',
    '- Reply in the language the user writes in. Be concise: short paragraphs or bullet lists.',
    ...(input.instructions
      ? ['', `The council's instructions for you: ${input.instructions}`]
      : []),
    '',
    `Each reply is one JSON step. You have at most ${maxSteps} steps for this question; the last must be "reply". Actions:`,
    '- "reply": your answer to the user. `text` = the answer; `kind` = "summary" when it summarises the session, otherwise "answer"; `citations` = message ids.',
    '- "read_messages": full text of messages or sources. `agentIds` = [one member id] for everything that member said, or `messageIds` = the message or source ids to read.',
    '- "ask_members": `text` = the question exactly as you will say it in the transcript (address them directly); `agentIds` = member ids, or ["all"] for the whole council. Their answers come back as the observation. Only possible while the floor is open.',
    '- "floor": `floorAction` = "spotlight" (start a 1-on-1), "end_spotlight", "invite" (let a member with a raised hand speak), "dismiss" (lower a raised hand), "pause" or "resume"; `agentIds` = [the member id] for spotlight, invite and dismiss.',
    'Set the fields an action does not use to null or [].',
  ].join('\n');
}

function chatBlock(chat: readonly HeadChatEntry[], headName: string, budget: number): string {
  const lines = chat.map((m) =>
    m.role === 'user' ? `User: ${m.text}` : `${headName} (you): ${m.text}`,
  );
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    if (used + line.length > budget) break;
    used += line.length;
    kept.unshift(line);
  }
  return kept.join('\n');
}

export function headUserPrompt(
  input: HeadTurnInput,
  digest: string,
  steps: readonly StepRecord[],
  chatBudgetChars: number,
): string {
  const chat = chatBlock(input.chat, input.headName, chatBudgetChars);
  return [
    'The session now:',
    digest,
    ...(chat ? ['', 'Your chat with the user so far:', chat] : []),
    '',
    `The user asks you: ${input.question}`,
    ...(steps.length > 0
      ? [
          '',
          'What you have done for this question so far:',
          ...steps.map(
            (s, i) =>
              `${i + 1}. ${s.step.action}${s.step.agentIds.length > 0 ? ` ${s.step.agentIds.join(', ')}` : ''}${
                s.step.floorAction ? ` ${s.step.floorAction}` : ''
              }${s.step.text ? `: ${clip(s.step.text, 400)}` : ''}\n   Result: ${s.observation}`,
          ),
        ]
      : []),
    '',
    'Reply with the next step as JSON.',
  ].join('\n');
}

export class LlmHeadBrain implements HeadBrain {
  readonly kind = 'llm' as const;
  readonly provider: string;
  readonly model: string;
  private readonly options: Required<LlmHeadBrainOptions>;

  constructor(
    private readonly client: LlmClient,
    options: LlmHeadBrainOptions = {},
    private readonly logger: { warn(message: string): void } = new Logger('HeadLlm'),
  ) {
    this.provider = client.provider;
    this.model = client.models.council;
    this.options = { ...LLM_HEAD_DEFAULTS, ...options };
  }

  async turn(input: HeadTurnInput, tools: HeadTools): Promise<HeadReplyDraft> {
    const { maxSteps, chatBudgetChars } = this.options;
    const system = headSystemPrompt(input, maxSteps);
    const steps: StepRecord[] = [];
    const gathered = new Set<string>();
    const answer = (text: string): HeadReplyDraft => ({
      text,
      citations: [...gathered],
      kind: 'answer',
    });

    try {
      for (let n = 0; n < maxSteps; n += 1) {
        const user = headUserPrompt(input, tools.digest(), steps, chatBudgetChars);
        const step = await this.nextStep(system, user, input);
        if (step === null) {
          return answer(
            "Sorry, the model's reply came back in a shape I couldn't use, twice. Please ask again.",
          );
        }
        if (step.action === 'reply') {
          const text = step.text?.trim();
          if (text) {
            return {
              text,
              citations: [...new Set([...step.citations, ...gathered])],
              kind: step.kind ?? 'answer',
            };
          }
          steps.push({ step, observation: 'A reply needs `text`.' });
          continue;
        }
        const result = await this.useTool(step, input, tools);
        if (result.ok) for (const id of result.citations) gathered.add(id);
        steps.push({ step, observation: clip(result.observation, MAX_OBSERVATION) });
      }
      const last = steps.at(-1)?.observation;
      return answer(
        `I couldn't finish this within ${maxSteps} steps, so I stopped.${last ? ` Where I got to: ${clip(last, 1_500)}` : ''}`,
      );
    } catch (error) {
      if (input.signal?.aborted) throw error;
      const budget = error instanceof LlmError && error.code === 'BUDGET_EXCEEDED';
      if (!budget) this.logger.warn(describeLlmFailure('Head of Council model call', this, error));
      return answer(
        budget
          ? "I've used up my token budget for this session, so I can't answer more questions here. The council itself can continue."
          : friendlyLlmError(error, this.provider),
      );
    }
  }

  private async useTool(
    step: HeadStep,
    input: HeadTurnInput,
    tools: HeadTools,
  ): Promise<HeadToolResult> {
    const members = (): { ids: string[]; unknown: string[] } => {
      const ids: string[] = [];
      const unknown: string[] = [];
      for (const ref of step.agentIds) {
        const id = input.index.agent(ref) ? ref : resolveMember(input.index, ref);
        if (id) ids.push(id);
        else unknown.push(ref);
      }
      return { ids: [...new Set(ids)], unknown };
    };
    const unknownMembers = (refs: readonly string[]): HeadToolResult => ({
      ok: false,
      observation: `Unknown member id(s): ${refs.join(', ')}. Use the ids from the member list.`,
    });

    switch (step.action) {
      case 'read_messages': {
        if (step.agentIds.length > 0) {
          const { ids, unknown } = members();
          if (unknown.length > 0 || ids.length === 0) return unknownMembers(unknown);
          return tools.readMessages({ agentId: ids[0]! });
        }
        return tools.readMessages({ messageIds: step.messageIds });
      }
      case 'ask_members': {
        const question = step.text?.trim();
        if (!question)
          return { ok: false, observation: 'ask_members needs the question in `text`.' };
        if (step.agentIds.some((a) => a.toLowerCase() === 'all')) {
          return tools.askMembers('all', question);
        }
        const { ids, unknown } = members();
        if (unknown.length > 0) return unknownMembers(unknown);
        if (ids.length === 0) {
          return { ok: false, observation: 'ask_members needs `agentIds`: member ids or ["all"].' };
        }
        return tools.askMembers(ids, question);
      }
      case 'floor': {
        if (step.floorAction === null) {
          return { ok: false, observation: 'floor needs `floorAction`.' };
        }
        const needsMember = ['spotlight', 'invite', 'dismiss'].includes(step.floorAction);
        if (!needsMember) return tools.act(step.floorAction, null);
        const { ids, unknown } = members();
        if (unknown.length > 0) return unknownMembers(unknown);
        if (ids.length !== 1) {
          return {
            ok: false,
            observation: `${step.floorAction} needs exactly one member id in \`agentIds\`.`,
          };
        }
        return tools.act(step.floorAction, ids[0]!);
      }
      case 'reply':
        return { ok: false, observation: 'Unexpected reply step.' };
    }
  }

  /** One model call parsed as a step; one repair retry on a malformed reply, null after that. */
  private async nextStep(
    system: string,
    user: string,
    input: HeadTurnInput,
  ): Promise<HeadStep | null> {
    const send = (prompt: string) => {
      const timeout = AbortSignal.timeout(this.options.callTimeoutMs);
      return this.client.complete({
        tier: 'council',
        ...(input.model ? { model: input.model } : {}),
        system,
        user: prompt,
        schema: { name: OUTPUTS.headStep.name, json: OUTPUTS.headStep.json },
        maxTokens: this.options.maxTokens,
        signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
      });
    };
    const first = await send(user);
    try {
      return parseStructured(first.text, OUTPUTS.headStep.schema);
    } catch (error) {
      if (!(error instanceof LlmError) || error.code !== 'INVALID_OUTPUT') throw error;
      const retry = await send(
        `${user}\n\nYour previous reply could not be used. ${error.message}. Reply again with only the JSON step.`,
      );
      try {
        return parseStructured(retry.text, OUTPUTS.headStep.schema);
      } catch (retryError) {
        if (retryError instanceof LlmError && retryError.code === 'INVALID_OUTPUT') return null;
        throw retryError;
      }
    }
  }
}
