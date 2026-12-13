import {
  AssistantConversationSchema,
  AssistantConversationSummarySchema,
  AssistantProposalDecisionResponseSchema,
  AssistantStatusSchema,
  SendAssistantMessageResponseSchema,
  type AssistantPageContext,
  type AssistantProposal,
  type CouncilConfig,
} from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LlmAssistantBrain } from '../src/assistant/llm-brain.js';
import type { LlmClient, LlmRequest, LlmResponse } from '../src/engine/llm/types.js';
import { resetDatabase, signUp, startApp } from './harness.js';

let app: NestFastifyApplication;
/** The signed-in user every request runs as (the assistant needs an account). */
let cookie: string;

const HOME: AssistantPageContext = { route: '/' };

const post = (url: string, payload?: object, as = cookie) =>
  app.inject({ method: 'POST', url, headers: { cookie: as }, ...(payload ? { payload } : {}) });
const get = (url: string, as = cookie) =>
  app.inject({ method: 'GET', url, headers: { cookie: as } });

async function newConversation(): Promise<string> {
  const res = await post('/api/assistant/conversations');
  expect(res.statusCode).toBe(201);
  return AssistantConversationSchema.parse(res.json()).id;
}

async function send(id: string, text: string, context: AssistantPageContext = HOME) {
  const res = await post(`/api/assistant/conversations/${id}/messages`, { text, context });
  expect(res.statusCode, res.body).toBe(200);
  return SendAssistantMessageResponseSchema.parse(res.json());
}

/** Sends `text` and returns the one proposal it must create. */
async function propose(id: string, text: string, context: AssistantPageContext = HOME) {
  const turn = await send(id, text, context);
  expect(turn.proposals, turn.messages[1]?.text).toHaveLength(1);
  const proposal = turn.proposals[0]!;
  expect(turn.messages[1]?.proposalId).toBe(proposal.id);
  return proposal;
}

async function decide(proposal: AssistantProposal, action: 'confirm' | 'reject') {
  return post(`/api/assistant/proposals/${proposal.id}/${action}`);
}

async function confirmed(proposal: AssistantProposal): Promise<AssistantProposal> {
  const res = await decide(proposal, 'confirm');
  expect(res.statusCode, res.body).toBe(200);
  return AssistantProposalDecisionResponseSchema.parse(res.json()).proposal;
}

async function conversation(id: string) {
  const res = await get(`/api/assistant/conversations/${id}`);
  expect(res.statusCode).toBe(200);
  return AssistantConversationSchema.parse(res.json());
}

async function council(id: string): Promise<CouncilConfig | null> {
  const res = await get(`/api/councils/${id}`);
  return res.statusCode === 200 ? res.json<{ config: CouncilConfig }>().config : null;
}

// Reset once: sessions started from chat keep persisting in the background, so truncating
// between tests would race with their writes. Every test uses its own conversation and names.
beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
  ({ cookie } = await signUp(app, 'assistant-user@example.com'));
});
afterAll(async () => {
  await app.close();
});

describe('/api/assistant', () => {
  it('reports the rule brain in mock mode', async () => {
    const res = await get('/api/assistant/status');
    expect(AssistantStatusSchema.parse(res.json())).toEqual({
      brain: 'rules',
      provider: 'mock',
      model: null,
    });
  });

  it('runs a conversation lifecycle: create, title from first message, list, load, delete', async () => {
    const titled = await post('/api/assistant/conversations', { title: 'Planning' });
    expect(titled.json()).toMatchObject({ title: 'Planning', messages: [], proposals: [] });

    const id = await newConversation();
    expect((await conversation(id)).title).toBe('New conversation');

    const turn = await send(id, 'List councils');
    expect(turn.messages.map((m) => [m.seq, m.role])).toEqual([
      [1, 'user'],
      [2, 'assistant'],
    ]);
    expect(turn.messages[1]?.text).toContain('strategy-council · Strategy Council');
    expect(turn.messages[1]?.trace).toHaveLength(1);
    expect(turn.messages[1]?.trace[0]).toMatchObject({ tool: 'list_councils', ok: true });
    expect(turn.messages[1]?.trace[0]?.summary).toMatch(/^Listed \d+ councils$/);
    expect(turn.proposals).toEqual([]);

    const loaded = await conversation(id);
    expect(loaded.title).toBe('List councils');
    expect(loaded.messages).toHaveLength(2);

    await send(id, 'help');
    expect((await conversation(id)).title).toBe('List councils');

    const list = await get('/api/assistant/conversations');
    const summaries = AssistantConversationSummarySchema.array().parse(list.json());
    expect(summaries[0]?.id).toBe(id);

    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/assistant/conversations/${id}`,
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(204);
    const gone = await get(`/api/assistant/conversations/${id}`);
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toEqual({
      error: 'CONVERSATION_NOT_FOUND',
      message: `No conversation "${id}"`,
    });
  });

  it('validates message bodies and unknown conversations', async () => {
    const id = await newConversation();
    const empty = await post(`/api/assistant/conversations/${id}/messages`, {
      text: '   ',
      context: HOME,
    });
    expect(empty.statusCode).toBe(422);
    expect(empty.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
    const noContext = await post(`/api/assistant/conversations/${id}/messages`, { text: 'hi' });
    expect(noContext.statusCode).toBe(422);
    const unknown = await post('/api/assistant/conversations/nope/messages', {
      text: 'hi',
      context: HOME,
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: 'CONVERSATION_NOT_FOUND' });
  });

  it('creates a council by chat, and only after confirming', async () => {
    const id = await newConversation();
    const proposal = await propose(
      id,
      'Create a council called Launch Review with members Legal, Finance and Operations',
    );
    expect(proposal).toMatchObject({ kind: 'create_council', status: 'pending', councilId: null });
    expect(await council('launch-review')).toBeNull();

    const applied = await confirmed(proposal);
    expect(applied).toMatchObject({
      status: 'applied',
      councilId: 'launch-review',
      result: { councilId: 'launch-review' },
    });
    expect(applied.decidedAt).not.toBeNull();
    expect((await council('launch-review'))?.agents.map((a) => a.name)).toEqual([
      'Legal',
      'Finance',
      'Operations',
    ]);

    const loaded = await conversation(id);
    expect(loaded.messages.at(-1)).toMatchObject({
      seq: 3,
      role: 'assistant',
      proposalId: proposal.id,
    });
    expect(loaded.messages.at(-1)?.text).toMatch(/^Created council “Launch Review”\./);
    expect(loaded.proposals.map((p) => p.status)).toEqual(['applied']);
  });

  it('a create proposal whose id was taken meanwhile is created under a free id', async () => {
    const id = await newConversation();
    const proposal = await propose(id, 'create a council called Twin Board with members A and B');
    const first = await propose(id, 'create a council called Twin Board with members C and D');
    expect(first.after?.id).toBe(proposal.after?.id);
    await confirmed(first);
    const second = await confirmed(proposal);
    expect(second.status).toBe('applied');
    expect(second.result?.councilId).toBe(`${proposal.after?.id}-2`);
    expect((await council(`${proposal.after?.id}-2`))?.name).toBe('Twin Board');
  });

  it('adds a member with sub-agents to the council on the page', async () => {
    const id = await newConversation();
    await confirmed(
      await propose(id, 'create a council called Product Board with members Design and Data'),
    );
    const here: AssistantPageContext = {
      route: '/councils/product-board',
      councilId: 'product-board',
    };
    const proposal = await propose(
      id,
      'add member Legal with sub-agents Contract Reviewer and Privacy Checker',
      here,
    );
    expect(proposal.kind).toBe('edit_council');
    expect(proposal.diff?.membersAdded.map((m) => m.name)).toEqual(['Legal']);
    expect(proposal.baseUpdatedAt).not.toBeNull();

    await confirmed(proposal);
    const updated = await council('product-board');
    expect(updated?.agents.find((a) => a.name === 'Legal')?.subAgents.map((s) => s.name)).toEqual([
      'Contract Reviewer',
      'Privacy Checker',
    ]);
  });

  it('marks a proposal stale when the council changed before confirming', async () => {
    const id = await newConversation();
    await confirmed(
      await propose(id, 'create a council called Stale Board with members North and South'),
    );
    const proposal = await propose(id, 'rename Stale Board to Fresh Board');

    const current = (await council('stale-board'))!;
    const put = await app.inject({
      method: 'PUT',
      url: '/api/councils/stale-board',
      headers: { cookie },
      payload: { ...current, description: 'Edited in the editor meanwhile.' },
    });
    expect(put.statusCode).toBe(200);

    const res = await decide(proposal, 'confirm');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'PROPOSAL_STALE' });
    expect((await council('stale-board'))?.name).toBe('Stale Board');
    const loaded = await conversation(id);
    expect(loaded.proposals.find((p) => p.id === proposal.id)?.status).toBe('stale');
    expect(loaded.messages.at(-1)?.text).toMatch(/changed after I proposed this/);
  });

  it('rejects a proposal, and refuses to decide it twice', async () => {
    const id = await newConversation();
    const proposal = await propose(
      id,
      'create a council called Never Board with members X1 and X2',
    );
    const res = await decide(proposal, 'reject');
    expect(res.statusCode).toBe(200);
    expect(AssistantProposalDecisionResponseSchema.parse(res.json()).proposal.status).toBe(
      'rejected',
    );
    expect((await conversation(id)).messages.at(-1)?.text).toBe('Okay, I discarded that change.');
    expect(await council('never-board')).toBeNull();

    for (const action of ['confirm', 'reject'] as const) {
      const again = await decide(proposal, action);
      expect(again.statusCode).toBe(409);
      expect(again.json()).toEqual({
        error: 'PROPOSAL_DECIDED',
        message: 'This proposal was already decided (rejected).',
      });
    }
    const unknown = await post('/api/assistant/proposals/nope/confirm');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: 'PROPOSAL_NOT_FOUND' });
  });

  it('confirming twice: the second is PROPOSAL_DECIDED', async () => {
    const id = await newConversation();
    const proposal = await propose(id, 'create a council called Once Board with members P1 and P2');
    const [a, b] = await Promise.all([decide(proposal, 'confirm'), decide(proposal, 'confirm')]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
  });

  it('deletes a council by chat', async () => {
    const id = await newConversation();
    await confirmed(
      await propose(id, 'create a council called Doomed Board with members Q1 and Q2'),
    );
    const proposal = await propose(id, 'delete council Doomed Board');
    expect(proposal.kind).toBe('delete_council');
    expect(await council('doomed-board')).not.toBeNull();
    await confirmed(proposal);
    expect(await council('doomed-board')).toBeNull();
  });

  it('starts a session from chat', async () => {
    const id = await newConversation();
    const proposal = await propose(id, 'start a debate with strategy about pricing tiers');
    expect(proposal.session).toEqual({
      councilId: 'strategy-council',
      mode: 'debate',
      prompt: 'pricing tiers',
    });
    const applied = await confirmed(proposal);
    const sessionId = applied.result?.sessionId;
    expect(sessionId).toBeTruthy();
    const session = await get(`/api/sessions/${sessionId}`);
    expect(session.statusCode).toBe(200);
    expect(session.json()).toMatchObject({
      session: { councilId: 'strategy-council', mode: 'debate' },
    });
    expect((await conversation(id)).messages.at(-1)?.text).toMatch(
      /^Started Open Debate with “Strategy Council”/,
    );

    const listed = await send(id, 'list sessions');
    expect(listed.messages[1]?.text).toContain(`/sessions/${sessionId}/replay`);
  });

  it('refuses to edit presets, without a proposal', async () => {
    const id = await newConversation();
    const turn = await send(id, 'add member Legal to Strategy Council');
    expect(turn.proposals).toEqual([]);
    expect(turn.messages[1]?.text).toMatch(/built-in council and is read-only/);
    expect(turn.messages[1]?.trace[0]).toMatchObject({ tool: 'propose_council_edit', ok: false });
  });

  it('serialises concurrent messages in one conversation', async () => {
    const id = await newConversation();
    await Promise.all(['help', 'list councils', 'recent sessions'].map((text) => send(id, text)));
    const loaded = await conversation(id);
    expect(loaded.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(loaded.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
  });
});

describe('/api/assistant accounts', () => {
  it('needs an account for conversations but tells guests which brain answers', async () => {
    expect((await get('/api/assistant/status', '')).statusCode).toBe(200);
    for (const res of [
      await post('/api/assistant/conversations', undefined, ''),
      await get('/api/assistant/conversations', ''),
    ]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: 'AUTH_REQUIRED' });
    }
  });

  it("keeps each user's conversations, proposals and councils to themselves", async () => {
    const { cookie: other } = await signUp(app, 'assistant-other@example.com');
    const id = await newConversation();
    const proposal = await propose(
      id,
      'create a council called Private Board with members Alpha and Beta',
    );

    expect((await get(`/api/assistant/conversations/${id}`, other)).statusCode).toBe(404);
    const theirs = await get('/api/assistant/conversations', other);
    expect(theirs.json<{ id: string }[]>().map((c) => c.id)).not.toContain(id);
    const stolen = await post(`/api/assistant/proposals/${proposal.id}/confirm`, undefined, other);
    expect(stolen.statusCode).toBe(404);
    expect(stolen.json()).toMatchObject({ error: 'PROPOSAL_NOT_FOUND' });
    const send = await post(
      `/api/assistant/conversations/${id}/messages`,
      {
        text: 'hi',
        context: HOME,
      },
      other,
    );
    expect(send.statusCode).toBe(404);

    await confirmed(proposal);
    expect(await council('private-board')).not.toBeNull();
    expect((await get('/api/councils/private-board', other)).statusCode).toBe(404);

    // The other user's assistant cannot find, edit or delete it either.
    const otherChat = AssistantConversationSchema.parse(
      (await post('/api/assistant/conversations', undefined, other)).json(),
    ).id;
    const reply = await post(
      `/api/assistant/conversations/${otherChat}/messages`,
      {
        text: 'delete council Private Board',
        context: HOME,
      },
      other,
    );
    const turn = SendAssistantMessageResponseSchema.parse(reply.json());
    expect(turn.proposals).toEqual([]);
    expect(turn.messages[1]?.text).toMatch(/couldn't find a council/i);
  });

  it('starts sessions from chat as the signed-in user', async () => {
    const id = await newConversation();
    const applied = await confirmed(await propose(id, 'start a debate with strategy about hiring'));
    const sessionId = applied.result?.sessionId;
    expect(sessionId).toBeDefined();
    const mine = await get('/api/sessions');
    expect(mine.json<{ id: string; ownerId: string }[]>().map((s) => s.id)).toContain(sessionId);
    expect((await get(`/api/sessions/${sessionId}`, '')).statusCode).toBe(404);
  });
});

describe('/api/assistant with a live-model brain', () => {
  let llmApp: NestFastifyApplication;

  /** Proposes a debate, whatever is asked. */
  const client: LlmClient = {
    provider: 'anthropic',
    models: { council: 'scripted-council', subAgent: 'scripted-sub' },
    complete: (_request: LlmRequest): Promise<LlmResponse> =>
      Promise.resolve({
        text: JSON.stringify({
          say: 'I prepared a debate for you to review.',
          tool: 'propose_session',
          argumentsJson: JSON.stringify({
            councilId: 'design-council',
            mode: 'debate',
            prompt: 'Dark mode by default?',
          }),
        }),
        model: 'scripted-council',
        usage: { inputTokens: 1, outputTokens: 1 },
        cached: false,
      }),
  };

  beforeAll(async () => {
    llmApp = await startApp({ assistantBrain: new LlmAssistantBrain(client) });
  });
  afterAll(async () => {
    await llmApp.close();
  });

  it('reports the llm brain and creates proposals through the same API', async () => {
    const status = await llmApp.inject({ method: 'GET', url: '/api/assistant/status' });
    expect(status.json()).toEqual({
      brain: 'llm',
      provider: 'anthropic',
      model: 'scripted-council',
    });

    const created = await llmApp.inject({
      method: 'POST',
      url: '/api/assistant/conversations',
      headers: { cookie },
    });
    const id = created.json<{ id: string }>().id;
    const res = await llmApp.inject({
      method: 'POST',
      url: `/api/assistant/conversations/${id}/messages`,
      headers: { cookie },
      payload: { text: 'Let the design council debate dark mode', context: HOME },
    });
    const turn = SendAssistantMessageResponseSchema.parse(res.json());
    expect(turn.messages[1]?.text).toBe('I prepared a debate for you to review.');
    expect(turn.proposals[0]).toMatchObject({ kind: 'start_session', councilId: 'design-council' });
  });
});
