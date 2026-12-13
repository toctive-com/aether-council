import { findPresetCouncil, type HeadChatEntry } from '@aether/shared';
import { describe, expect, it, vi } from 'vitest';
import { LlmError, type LlmClient, type LlmRequest } from '../engine/llm/types.js';
import { MockCouncilEngine } from '../mock/mock-engine.js';
import { createInstantClock } from '../orchestrator/clock.js';
import { CouncilSession } from '../orchestrator/council-session.js';
import { LlmHeadBrain } from './llm-head.js';
import type { HeadBrain } from './types.js';

const council = findPresetCouncil('strategy-council')!;

type Step = {
  action: 'reply' | 'read_messages' | 'ask_members' | 'floor';
  text?: string | null;
  kind?: 'answer' | 'summary' | null;
  citations?: string[];
  agentIds?: string[];
  messageIds?: string[];
  floorAction?: string | null;
};

const step = (s: Step) =>
  JSON.stringify({
    text: null,
    kind: null,
    citations: [],
    agentIds: [],
    messageIds: [],
    floorAction: null,
    ...s,
  });

/** A model that answers each call with the next scripted reply (text, or an error to throw). */
function scripted(...replies: (string | Error)[]) {
  const calls: LlmRequest[] = [];
  const complete = vi.fn((request: LlmRequest) => {
    calls.push(request);
    const next = replies.shift();
    if (next === undefined) throw new Error('No more scripted replies');
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      text: next,
      model: 'big',
      usage: { inputTokens: 10, outputTokens: 5 },
      cached: false,
    });
  });
  const client: LlmClient = {
    provider: 'openrouter',
    models: { council: 'big', subAgent: 'small' },
    complete,
  };
  return { client, calls };
}

class EngineWithHead extends MockCouncilEngine {
  constructor(override readonly head: HeadBrain) {
    super({ slipRate: 0 });
  }
}

async function sessionWith(
  client: LlmClient,
  headConfig?: { model?: string; instructions?: string },
) {
  const warnings: string[] = [];
  const brain = new LlmHeadBrain(client, {}, { warn: (m) => warnings.push(m) });
  const session = new CouncilSession({
    council: headConfig ? { ...council, head: headConfig } : council,
    mode: 'problem',
    prompt: 'Should we rebuild checkout?',
    engine: new EngineWithHead(brain),
    sessionId: 'sess-llm-head',
    seed: 7,
    clock: createInstantClock(),
    timing: { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 },
  });
  await session.start();
  return { session, warnings };
}

const lastReply = (session: CouncilSession) =>
  session.view.head.chat.at(-1) as Extract<HeadChatEntry, { role: 'head' }>;

const firstMessage = (session: CouncilSession, agentId: string) =>
  session.view.transcript.find((e) => e.kind === 'agent' && e.agentId === agentId)!;

describe('LlmHeadBrain', () => {
  it('reads, then replies with citations; invented ids are dropped', async () => {
    const { client, calls } = scripted(
      step({ action: 'read_messages', agentIds: ['Security & Risk'] }),
      step({ action: 'reply', text: 'Security wants a review gate.', citations: ['msg-999'] }),
    );
    const { session } = await sessionWith(client, {
      model: 'vendor/head-model',
      instructions: 'Push for a decision.',
    });
    await session.askHead('What does security want?');
    const security = firstMessage(session, 'security');
    expect(lastReply(session)).toMatchObject({
      text: 'Security wants a review gate.',
      kind: 'answer',
      citations: [security.kind === 'agent' ? security.messageId : ''],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.model).toBe('vendor/head-model');
    expect(calls[0]!.system).toContain("The council's instructions for you: Push for a decision.");
    expect(calls[0]!.user).toContain('The user asks you: What does security want?');
    expect(calls[1]!.user).toMatch(/1\. read_messages Security & Risk\n {3}Result: \[msg-\d+\]/);
    expect(session.view.provider.headModel).toBe('vendor/head-model');
  });

  it('asks members and acts on the floor through the session', async () => {
    const { client, calls } = scripted(
      step({ action: 'floor', floorAction: 'spotlight', agentIds: ['product'] }),
      step({
        action: 'ask_members',
        text: 'Product, what is the smallest launch?',
        agentIds: ['product'],
      }),
      step({ action: 'reply', text: 'Product answered.', kind: 'summary' }),
    );
    const { session } = await sessionWith(client);
    await session.askHead('Start a 1-on-1 with product and ask about the smallest launch');
    expect(session.view.spotlightAgentId).toBe('product');
    const directive = session.view.transcript.find((e) => e.kind === 'head_directive');
    expect(directive).toMatchObject({ targetAgentIds: ['product'] });
    const answer = session.view.transcript.findLast((e) => e.kind === 'agent')!;
    expect(answer).toMatchObject({
      kind: 'agent',
      agentId: 'product',
      turnKind: 'spotlight_reply',
    });
    expect(lastReply(session)).toMatchObject({
      kind: 'summary',
      citations: [answer.kind === 'agent' ? answer.messageId : ''],
    });
    expect(calls[2]!.user).toMatch(
      /2\. ask_members product: Product, what is the smallest launch\?/,
    );
    expect(calls[2]!.user).toContain('in a 1-on-1 with Product & Scope');
  });

  it('feeds tool failures back instead of failing the turn', async () => {
    const { client, calls } = scripted(
      step({ action: 'ask_members', text: 'Hello?', agentIds: ['legal'] }),
      step({ action: 'floor', floorAction: 'invite', agentIds: ['security'] }),
      step({ action: 'reply', text: null }),
      step({ action: 'reply', text: 'Done.' }),
    );
    const { session } = await sessionWith(client);
    await session.askHead('Do things');
    expect(calls[1]!.user).toContain('Unknown member id(s): legal');
    expect(calls[2]!.user).toContain('has not raised a hand');
    expect(calls[3]!.user).toContain('A reply needs `text`.');
    expect(lastReply(session).text).toBe('Done.');
  });

  it('retries a malformed step once, then gives up politely', async () => {
    const { client } = scripted('not json', '{"also": "wrong"}');
    const { session } = await sessionWith(client);
    await session.askHead('Summarise');
    expect(lastReply(session).text).toMatch(/couldn't use, twice/);
    expect(session.view.head.working).toBe(false);
  });

  it('stops after the step limit', async () => {
    const reads = Array.from({ length: 6 }, () =>
      step({ action: 'read_messages', agentIds: ['product'] }),
    );
    const { client } = scripted(...reads);
    const { session } = await sessionWith(client);
    await session.askHead('Loop forever');
    expect(lastReply(session).text).toMatch(/^I couldn't finish this within 6 steps/);
  });

  it('explains a spent budget and reports other model failures to the operator', async () => {
    const budget = scripted(new LlmError('BUDGET_EXCEEDED', 'spent'));
    const first = await sessionWith(budget.client);
    await first.session.askHead('Summarise');
    expect(lastReply(first.session).text).toMatch(/used up my token budget/);
    expect(first.warnings).toEqual([]);

    const broken = scripted(new Error('socket hang up'));
    const second = await sessionWith(broken.client);
    await second.session.askHead('Summarise');
    expect(lastReply(second.session).text).toMatch(/couldn't reach the language model/);
    expect(second.warnings).toHaveLength(1);
  });
});
