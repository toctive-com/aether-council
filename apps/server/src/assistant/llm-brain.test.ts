import {
  ASSISTANT_STEP_JSON_SCHEMA,
  ASSISTANT_TOOLS,
  AssistantToolArgsSchemas,
  COUNCIL_EDIT_OPS,
  CouncilEditSchema,
  type AssistantMessage,
  type AssistantStep,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { FakeWorld, T0 } from '../../test/assistant-fixtures.js';
import {
  LlmError,
  type LlmClient,
  type LlmRequest,
  type LlmResponse,
} from '../engine/llm/types.js';
import { REVIEW_HINT } from './brain.js';
import { INVALID_REPLY_MESSAGE, LlmAssistantBrain, friendlyLlmError } from './llm-brain.js';
import { EDIT_DOCS, TOOL_DOCS, boundedHistory, buildSystemPrompt } from './prompt.js';
import { ProposeCouncilArgsSchema } from './tools.js';

type Reply = string | Error | ((request: LlmRequest) => string);

/** Plays back scripted replies in order; the last one repeats. Records every request. */
class ScriptedClient implements LlmClient {
  readonly provider = 'openrouter' as const;
  readonly models = { council: 'test/council', subAgent: 'test/sub' };
  readonly requests: LlmRequest[] = [];

  constructor(
    private readonly replies: Reply[],
    private readonly usage = { inputTokens: 10, outputTokens: 10 },
  ) {}

  complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const reply = this.replies[Math.min(this.requests.length - 1, this.replies.length - 1)];
    if (reply instanceof Error) return Promise.reject(reply);
    const text = typeof reply === 'function' ? reply(request) : (reply ?? '');
    return Promise.resolve({ text, model: this.models.council, usage: this.usage, cached: false });
  }
}

const step = (tool: AssistantStep['tool'], args: object = {}, say = ''): string =>
  JSON.stringify({ say, tool, argumentsJson: JSON.stringify(args) });

const legal = {
  name: 'Legal',
  roleTitle: 'Counsel',
  scopeSummary: 'Owns contracts.',
  lanes: [{ label: 'Contracts' }],
  subAgents: [
    { name: 'Clause Checker', task: 'Check clauses.' },
    { name: 'Risk Reviewer', task: 'Review risks.' },
  ],
};

async function run(replies: Reply[], text = 'Add a Legal member to My Council', options = {}) {
  const client = new ScriptedClient(replies);
  const world = new FakeWorld();
  const warnings: string[] = [];
  const brain = new LlmAssistantBrain(client, options, { warn: (m) => warnings.push(m) });
  const turn = await brain.run(
    world.input(text, { route: '/councils/my-council', councilId: 'my-council' }),
  );
  return { client, world, turn, warnings };
}

describe('LlmAssistantBrain', () => {
  it('reports itself as the llm brain on the council model', () => {
    const brain = new LlmAssistantBrain(new ScriptedClient([]));
    expect([brain.kind, brain.provider, brain.model]).toEqual([
      'llm',
      'openrouter',
      'test/council',
    ]);
  });

  it('reads, then proposes: the observation feeds the next step and the turn ends at the proposal', async () => {
    const { client, world, turn } = await run([
      step('get_council', { councilId: 'my-council' }, 'Let me look at the council.'),
      step(
        'propose_council_edit',
        {
          councilId: 'my-council',
          edits: [{ op: 'add_member', member: legal }],
          summary: 'Add a Legal member',
        },
        'I prepared a proposal to add Legal. Please review the card.',
      ),
    ]);
    expect(client.requests).toHaveLength(2);
    const [first, second] = client.requests;
    expect(first?.tier).toBe('council');
    expect(first?.schema).toEqual({ name: 'assistant_step', json: ASSISTANT_STEP_JSON_SCHEMA });
    expect(first?.signal).toBeInstanceOf(AbortSignal);
    expect(first?.system).toContain('CURRENT PAGE: route /councils/my-council, council my-council');
    expect(first?.user).toContain('NEW USER MESSAGE\nAdd a Legal member to My Council');
    expect(second?.user).toContain(
      'Step 1: you said "Let me look at the council." and called get_council',
    );
    expect(second?.user).toContain('My Council (my-council) · 6 members');

    expect(world.proposals).toHaveLength(1);
    expect(turn.proposal).toBe(world.proposals[0]);
    expect(turn.text).toBe('I prepared a proposal to add Legal. Please review the card.');
    expect(turn.trace.map((t) => [t.tool, t.ok])).toEqual([
      ['get_council', true],
      ['propose_council_edit', true],
    ]);
  });

  it('adds the review hint when the reply does not mention reviewing', async () => {
    const { turn } = await run([
      step('propose_council_delete', { councilId: 'my-council' }, 'Done, I deleted it!'),
    ]);
    expect(turn.text).toBe(`Done, I deleted it!\n${REVIEW_HINT}`);
    const silent = await run([step('propose_council_delete', { councilId: 'my-council' })]);
    expect(silent.turn.text).toBe(
      `I prepared a proposal: Delete council “My Council”.\n${REVIEW_HINT}`,
    );
  });

  it('repairs an unusable reply once', async () => {
    const { client, turn } = await run(['not json at all', step('none', {}, 'Hello!')]);
    expect(client.requests).toHaveLength(2);
    expect(client.requests[1]?.user).toContain('Your previous reply could not be used.');
    expect(turn.text).toBe('Hello!');
  });

  it('apologises when the repair fails too', async () => {
    const { client, turn } = await run(['nope', '{"say": 1}']);
    expect(client.requests).toHaveLength(2);
    expect(turn).toEqual({ text: INVALID_REPLY_MESSAGE, trace: [], proposal: null });
  });

  it('feeds invalid tool arguments back as issues and accepts the corrected call', async () => {
    const { client, world, turn } = await run([
      step('propose_session', { councilId: 'strategy-council', mode: 'chat', prompt: 'Pricing?' }),
      step(
        'propose_session',
        { councilId: 'strategy-council', mode: 'debate', prompt: 'Pricing?' },
        'Review the session proposal.',
      ),
    ]);
    expect(client.requests[1]?.user).toContain(
      'Error: The arguments for propose_session are invalid.',
    );
    expect(client.requests[1]?.user).toContain('- mode: ');
    expect(turn.trace.map((t) => t.ok)).toEqual([false, true]);
    expect(world.proposals[0]?.session?.mode).toBe('debate');
  });

  it('reports argumentsJson that is not JSON', async () => {
    const { client, turn } = await run([
      JSON.stringify({ say: '', tool: 'get_council', argumentsJson: '{councilId: x' }),
      step('none', {}, 'Sorry about that.'),
    ]);
    expect(client.requests[1]?.user).toContain('Error: argumentsJson is not valid JSON');
    expect(turn.trace).toEqual([
      { tool: 'get_council', ok: false, summary: 'Invalid arguments for get_council' },
    ]);
    expect(turn.text).toBe('Sorry about that.');
  });

  it('stops after the step cap with a helpful message', async () => {
    const { client, turn } = await run([step('list_councils', {}, 'Still looking.')], 'x', {
      maxSteps: 3,
    });
    expect(client.requests).toHaveLength(3);
    expect(turn.trace).toHaveLength(3);
    expect(turn.text).toBe(
      "I couldn't finish this within 3 steps, so I stopped. Where I got to: Still looking. Try asking for one thing at a time.",
    );
    expect(turn.proposal).toBeNull();
  });

  it('uses six steps by default', async () => {
    const { client } = await run([step('list_councils')]);
    expect(client.requests).toHaveLength(6);
  });

  it.each([
    ['REFUSAL', 'The model declined to help with that request. Try rephrasing it.'],
    [
      'TRUNCATED',
      "The model's reply was cut off by its length limit. Try asking for less at once.",
    ],
    ['REPLAY_MISS', 'Replay mode is on (LLM_REPLAY=1)'],
  ] as const)('turns LlmError %s into a friendly message', async (code, text) => {
    const { turn } = await run([new LlmError(code, 'raw provider detail')]);
    expect(turn.text).toContain(text);
    expect(turn.text).not.toContain('raw provider detail');
    expect(turn.proposal).toBeNull();
  });

  it('stops when the turn budget is spent, keeping the trace so far', async () => {
    const client = new ScriptedClient([step('list_councils')], {
      inputTokens: 600,
      outputTokens: 0,
    });
    const world = new FakeWorld();
    const warnings: string[] = [];
    const turn = await new LlmAssistantBrain(
      client,
      { turnTokenBudget: 1000 },
      { warn: (m) => warnings.push(m) },
    ).run(world.input('hi'));
    expect(warnings).toEqual([]);
    expect(client.requests).toHaveLength(2);
    expect(turn.trace.map((t) => t.tool)).toEqual(['list_councils', 'list_councils']);
    expect(turn.text).toBe(friendlyLlmError(new LlmError('BUDGET_EXCEEDED', ''), 'openrouter'));
    expect(turn.text).toMatch(/token budget/);
  });

  it('turns transport failures and timeouts into friendly messages', async () => {
    const down = await run([new Error('ECONNREFUSED')]);
    expect(down.turn.text).toBe(
      "I couldn't reach the language model (openrouter). Please try again in a moment.",
    );
    const timeout = new Error('timed out');
    timeout.name = 'TimeoutError';
    const slow = await run([timeout]);
    expect(slow.turn.text).toMatch(/took too long/);
  });

  it('logs the underlying failure for the operator, without the prompt', async () => {
    const failure = Object.assign(
      new Error('503 Upstream overloaded for key sk-or-v1-secret1234'),
      {
        name: 'InternalServerError',
        status: 503,
      },
    );
    const { turn, warnings, client } = await run([failure]);
    expect(turn.text).toMatch(/couldn't reach the language model/);
    expect(warnings).toEqual([
      'Assistant model call failed (openrouter/test/council): InternalServerError status 503: 503 Upstream overloaded for key [redacted]',
    ]);
    expect(warnings[0]).not.toContain(client.requests[0]!.system.slice(0, 40));
  });

  it('logs nothing when the turn is cancelled', async () => {
    const client = new ScriptedClient([new Error('aborted')]);
    const warnings: string[] = [];
    const controller = new AbortController();
    controller.abort();
    await new LlmAssistantBrain(client, {}, { warn: (m) => warnings.push(m) }).run({
      ...new FakeWorld().input('hi'),
      signal: controller.signal,
    });
    expect(warnings).toEqual([]);
  });

  it("explains OpenRouter's 404 for unsupported parameters", async () => {
    const noEndpoints = Object.assign(
      new Error('404 No endpoints found that can handle the requested parameters.'),
      { name: 'NotFoundError', status: 404 },
    );
    const { turn, warnings } = await run([noEndpoints]);
    expect(turn.text).toMatch(/no endpoint for this model/);
    expect(turn.text).toMatch(/temperature \(leave LLM_TEMPERATURE unset\)/);
    expect(turn.text).toMatch(/structured JSON-schema outputs/);
    expect(warnings[0]).toMatch(/NotFoundError status 404/);
  });

  it('clamps what it says', async () => {
    const { turn } = await run([step('none', {}, 'x'.repeat(5000))]);
    expect(turn.text).toHaveLength(2000);
    expect(turn.text.endsWith('…')).toBe(true);
    const short = await run([step('none', {}, 'y'.repeat(50))], 'hi', { maxSayChars: 10 });
    expect(short.turn.text).toBe(`${'y'.repeat(9)}…`);
  });

  it('includes earlier conversation within the history budget, newest kept', async () => {
    const history: AssistantMessage[] = Array.from({ length: 40 }, (_, i) => ({
      seq: i + 1,
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: `message-${i + 1} ${'z'.repeat(80)}`,
      createdAt: T0,
      proposalId: null,
      trace: i === 39 ? [{ tool: 'list_councils', ok: true, summary: 'Listed 4 councils' }] : [],
    }));
    const client = new ScriptedClient([step('none', {}, 'ok')]);
    await new LlmAssistantBrain(client, { historyBudgetChars: 1000 }).run({
      ...new FakeWorld().input('next'),
      history,
    });
    const user = client.requests[0]?.user ?? '';
    expect(user).toContain('message-40');
    expect(user).toContain('[tools: Listed 4 councils]');
    expect(user).not.toContain('message-1 ');
    expect(user).toMatch(/\(\d+ earlier messages omitted\)/);
  });
});

describe('boundedHistory', () => {
  const msg = (seq: number, text: string): AssistantMessage => ({
    seq,
    role: 'user',
    text,
    createdAt: T0,
    proposalId: null,
    trace: [],
  });

  it('keeps everything that fits, newest last', () => {
    expect(boundedHistory([msg(1, 'a'), msg(2, 'b')], 1000)).toEqual({
      lines: ['User: a', 'User: b'],
      omitted: 0,
    });
  });

  it('drops the oldest and clips a newest message that alone is too long', () => {
    expect(boundedHistory([msg(1, 'a'.repeat(50)), msg(2, 'b')], 20)).toEqual({
      lines: ['User: b'],
      omitted: 1,
    });
    const clipped = boundedHistory([msg(1, 'a'), msg(2, 'c'.repeat(100))], 20);
    expect(clipped.omitted).toBe(1);
    expect(clipped.lines).toHaveLength(1);
    expect(clipped.lines[0]).toHaveLength(20);
  });
});

describe('system prompt', () => {
  const world = new FakeWorld();
  const system = buildSystemPrompt(world.briefs(), { route: '/' }, 6);

  it('documents every tool and every edit operation', () => {
    for (const tool of ASSISTANT_TOOLS) expect(system).toContain(`- ${tool}: `);
    for (const op of COUNCIL_EDIT_OPS) expect(system).toContain(`- ${op} `);
  });

  it('has examples that are valid arguments', () => {
    for (const tool of ASSISTANT_TOOLS) {
      const schema =
        tool === 'propose_council' ? ProposeCouncilArgsSchema : AssistantToolArgsSchemas[tool];
      expect(schema.safeParse(TOOL_DOCS[tool].example).success, tool).toBe(true);
    }
    for (const op of COUNCIL_EDIT_OPS) {
      expect(CouncilEditSchema.safeParse(EDIT_DOCS[op].example).success, op).toBe(true);
    }
  });

  it('states the confirm model, the rules and the councils', () => {
    expect(system).toContain('You can only PROPOSE changes');
    expect(system).toContain('Never say a council was created');
    expect(system).toContain('Built-in councils are read-only');
    expect(system).toContain(
      '- strategy-council: Strategy Council (6 members, built-in, read-only)',
    );
    expect(system).toContain('- my-council: My Council (6 members)');
    expect(system).toContain('At most 6 steps per message');
  });
});
