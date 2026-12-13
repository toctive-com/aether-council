import {
  canChallenge,
  findPresetCouncil,
  reduceEvents,
  type AgentEntry,
  type CouncilEvent,
  type EventOfType,
  type SessionMode,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import type { CouncilEngine } from '../engine/types.js';
import { MockCouncilEngine, type MockEngineOptions } from '../mock/mock-engine.js';
import type { LinkReader } from '../web/link-reader.js';
import { createInstantClock } from './clock.js';
import {
  COMMAND_RULES,
  CouncilSession,
  SessionCommandError,
  type CouncilSessionOptions,
} from './council-session.js';

const council = findPresetCouncil('strategy-council')!;
const PROMPT = 'Should we rebuild our checkout as microservices before Black Friday?';
const ZERO_TIMING = { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 };

function createSession(
  mode: SessionMode,
  options: Partial<CouncilSessionOptions> & { mock?: MockEngineOptions } = {},
): CouncilSession {
  const { mock, ...rest } = options;
  return new CouncilSession({
    council,
    mode,
    prompt: PROMPT,
    engine: new MockCouncilEngine({ slipRate: 0, ...mock }),
    sessionId: 'sess-1',
    seed: 42,
    clock: createInstantClock(),
    timing: ZERO_TIMING,
    ...rest,
  });
}

const ofType = <T extends CouncilEvent['type']>(events: readonly CouncilEvent[], type: T) =>
  events.filter((e): e is EventOfType<T> => e.type === type);

const phases = (events: readonly CouncilEvent[]) =>
  ofType(events, 'session:phase').map((e) => e.payload.phase);

async function runRound(mode: SessionMode, options: Parameters<typeof createSession>[1] = {}) {
  const session = createSession(mode, options);
  await session.start();
  return session;
}

describe('council round', () => {
  it('runs a problem round: every squad reports, every agent speaks once, then a cited summary', async () => {
    const session = await runRound('problem');
    const events = session.events();

    expect(session.status).toBe('awaiting_user');
    expect(phases(events)).toEqual([
      'dispatch',
      'subagents',
      'round',
      'synthesis',
      'awaiting_user',
    ]);
    const subCount = council.agents.reduce((n, a) => n + a.subAgents.length, 0);
    expect(ofType(events, 'subagent:working')).toHaveLength(subCount);
    expect(ofType(events, 'subagent:completed')).toHaveLength(subCount);

    const starts = ofType(events, 'agent:speaking_start');
    expect(starts.map((e) => e.payload.councilAgentId)).toEqual(council.agents.map((a) => a.id));
    expect(starts.every((e) => e.payload.turnKind === 'position')).toBe(true);

    const view = session.view;
    expect(view.anomalies).toEqual([]);
    expect(view.seqGap).toBeNull();
    expect(view.activeSpeaker).toBeNull();
    const cited = new Set(view.summary!.chair.flatMap((p) => p.messageIds));
    for (const id of cited) expect(view.messageIndex[id]).toBeDefined();
  });

  it('streams exactly the validated text, word by word', async () => {
    const session = await runRound('problem');
    const events = session.events();
    for (const message of ofType(events, 'agent:message')) {
      const tokens = ofType(events, 'agent:token').filter(
        (t) => t.payload.messageId === message.payload.messageId,
      );
      expect(tokens.map((t) => t.payload.delta).join('')).toBe(message.payload.text);
      expect(message.payload.claims.length).toBeGreaterThan(0);
    }
  });

  it('cites only sub-agents of the speaker that have reported', async () => {
    const session = await runRound('problem');
    for (const message of ofType(session.events(), 'agent:message')) {
      const own = council.agents
        .find((a) => a.id === message.payload.councilAgentId)!
        .subAgents.map((s) => s.id);
      for (const id of message.payload.citationsToSubAgents) expect(own).toContain(id);
    }
  });

  it('turns slips into audited violations plus deferrals to the owner', async () => {
    const session = await runRound('problem', { mock: { slipRate: 1, deferralRate: 0 } });
    const events = session.events();
    const violations = ofType(events, 'agent:scope_violation');
    expect(violations).toHaveLength(council.agents.length);
    expect(violations.every((v) => v.payload.action === 'dropped')).toBe(true);
    const deferrals = ofType(events, 'agent:deferral');
    expect(deferrals).toHaveLength(council.agents.length);
    for (const message of ofType(events, 'agent:message')) {
      expect(message.payload.text).toContain('Outside my scope — deferring to');
    }
  });

  it('runs a debate with gate-approved challenges, each answered by the target', async () => {
    const session = await runRound('debate');
    const events = session.events();
    expect(phases(events)).toEqual([
      'dispatch',
      'subagents',
      'round',
      'cross_exam',
      'synthesis',
      'awaiting_user',
    ]);

    const challenges = ofType(events, 'crossexam:challenge');
    expect(challenges.length).toBeGreaterThan(0);
    expect(challenges.length).toBeLessThanOrEqual(3);
    expect(new Set(challenges.map((c) => c.payload.challengerId)).size).toBe(challenges.length);

    const view = session.view;
    const index = (id: string) => view.transcript[view.messageIndex[id]!] as AgentEntry;
    for (const c of challenges) {
      const { challengerId, targetAgentId, intersectingTag } = c.payload;
      expect(
        canChallenge(session.index, challengerId, {
          agentId: targetAgentId,
          scopeTag: intersectingTag,
        }).allowed,
      ).toBe(true);
      const challengeTurn = view.transcript.find(
        (e): e is AgentEntry =>
          e.kind === 'agent' &&
          e.turnKind === 'challenge' &&
          e.inReplyToMessageId === c.payload.targetMessageId,
      )!;
      expect(challengeTurn.agentId).toBe(challengerId);
      const ownTags = session.index.agent(challengerId)!.scope.in.map((s) => s.tag);
      for (const tag of challengeTurn.scopeTags) expect(ownTags).toContain(tag);
      const defense = view.transcript.find(
        (e): e is AgentEntry =>
          e.kind === 'agent' &&
          e.turnKind === 'defense' &&
          e.inReplyToMessageId === challengeTurn.messageId,
      )!;
      expect(defense.agentId).toBe(targetAgentId);
      expect(index(c.payload.targetMessageId).agentId).toBe(targetAgentId);
    }
    expect(view.summary!.chair.some((p) => p.text.includes('challenged'))).toBe(true);
  });

  it('lets each agent challenge at most once, even when it could challenge everyone', async () => {
    const greedy = structuredClone(council);
    for (const agent of greedy.agents) agent.watches = [];
    const execution = greedy.agents.find((a) => a.id === 'execution')!;
    execution.watches = greedy.agents
      .filter((a) => a.id !== 'execution')
      .flatMap((a) => a.scope.in.map((i) => i.tag));
    const session = await runRound('debate', { council: greedy });
    const challenges = ofType(session.events(), 'crossexam:challenge');
    expect(challenges.map((c) => c.payload.challengerId)).toEqual(['execution']);
  });

  it('runs a goal round: lane contributions, linking, and an acyclic owner-pure plan', async () => {
    const session = await runRound('goal');
    const events = session.events();
    expect(phases(events)).toEqual([
      'dispatch',
      'subagents',
      'round',
      'linking',
      'synthesis',
      'awaiting_user',
    ]);
    expect(
      ofType(events, 'agent:speaking_start').every(
        (e) => e.payload.turnKind === 'plan_contribution',
      ),
    ).toBe(true);

    const plan = session.view.plan!;
    expect(plan.issues).toEqual([]);
    expect(plan.lanes.map((l) => l.ownerAgentId)).toEqual(council.agents.map((a) => a.id));
    const allSteps = plan.lanes.flatMap((l) => l.steps);
    expect(plan.order).toHaveLength(allSteps.length);
    for (const lane of plan.lanes) {
      const ownTags = session.index.agent(lane.ownerAgentId)!.scope.in.map((s) => s.tag);
      for (const s of lane.steps) {
        expect(s.ownerAgentId).toBe(lane.ownerAgentId);
        expect(ownTags).toContain(s.scopeTag);
      }
    }
    expect(allSteps.some((s) => s.dependsOn.length > 0)).toBe(true);
    expect(plan.criticalPath.length).toBeGreaterThan(1);
  });

  it('is fully deterministic for the same seed', async () => {
    const a = await runRound('debate');
    const b = await runRound('debate');
    expect(b.events()).toEqual(a.events());
  });

  it('produces a log that rebuilds the same view from scratch', async () => {
    const session = await runRound('goal');
    expect(reduceEvents(session.events())).toEqual(session.view);
  });
});

describe('pacing', () => {
  it('starts paused and advances one beat per step', async () => {
    const session = createSession('problem', { pacing: { paused: true } });
    const done = session.start();
    await new Promise((r) => setImmediate(r));
    expect(session.events().map((e) => e.type)).toEqual([
      'session:started',
      'session:pacing',
      'session:phase',
    ]);
    expect(phases(session.events())).toEqual(['dispatch']);

    session.step();
    await new Promise((r) => setImmediate(r));
    expect(phases(session.events())).toEqual(['dispatch', 'subagents']);
    expect(ofType(session.events(), 'subagent:completed')).toHaveLength(0);

    session.step();
    await new Promise((r) => setImmediate(r));
    expect(ofType(session.events(), 'subagent:completed')).toHaveLength(1);

    session.setPacing({ paused: false, speed: 1.5 });
    await done;
    expect(ofType(session.events(), 'session:pacing').map((e) => e.payload)).toEqual([
      { speed: 1, paused: true },
      { speed: 1.5, paused: true },
      { speed: 1.5, paused: false },
    ]);
    expect(session.status).toBe('awaiting_user');
  });
});

describe('spotlight discussion', () => {
  it('lets the spotlighted agent answer while listeners raise hands on their own slices', async () => {
    const session = await runRound('problem');
    session.spotlight('security');
    expect(session.view.spotlightAgentId).toBe('security');
    expect(session.view.phase).toBe('spotlight');

    await session.sendUserMessage(
      'Should we add a review gate and MFA on admin login before the launch date?',
    );
    const events = session.events();
    const user = ofType(events, 'user:message').at(-1)!;
    expect(user.payload).toMatchObject({ targetAgentId: 'security', mentions: [] });

    const reply = ofType(events, 'agent:speaking_start').at(-1)!;
    expect(reply.payload).toMatchObject({
      councilAgentId: 'security',
      turnKind: 'spotlight_reply',
      isSpotlightDiscussion: true,
    });

    const pings = ofType(events, 'agent:domain_ping');
    expect(pings.length).toBeGreaterThan(0);
    expect(pings.every((p) => p.payload.councilAgentId !== 'security')).toBe(true);
    expect(pings.every((p) => p.payload.triggeringMessageId === reply.payload.messageId)).toBe(
      true,
    );
    expect(session.status).toBe('awaiting_user');
  });

  it('invites a raised hand to speak on its slice, and dismisses another', async () => {
    const session = await runRound('problem');
    session.spotlight('security');
    await session.sendUserMessage(
      'Should we add a review gate and MFA on admin login before the launch date?',
    );
    const raised = session.index.agentIds.filter((id) => session.view.agents[id]?.pendingPing);
    expect(raised.length).toBeGreaterThan(0);

    const [first, second] = raised;
    await session.invite(first!);
    const invited = ofType(session.events(), 'agent:speaking_start').at(-1)!;
    expect(invited.payload).toMatchObject({
      councilAgentId: first,
      turnKind: 'invited',
      isSpotlightDiscussion: true,
    });
    expect(session.view.agents[first!]?.pendingPing).toBeNull();

    if (second) {
      session.dismissPing(second);
      expect(ofType(session.events(), 'agent:ping_resolved').at(-1)!.payload).toEqual({
        councilAgentId: second,
        resolution: 'dismissed',
      });
    }
    expect(() => session.invite(first!)).toThrow(SessionCommandError);
  });

  it('brackets every answer with session:exchange so clients know when the floor reopens', async () => {
    const session = await runRound('problem');
    session.spotlight('security');
    const before = session.events().length;
    const pending = session.sendUserMessage('What does SSO cost? @economics please weigh in.');
    expect(session.view.responding).toBe(true);
    await pending;

    const types = session
      .events()
      .slice(before)
      .map((e) => (e.type === 'session:exchange' ? `exchange:${e.payload.state}` : e.type));
    expect(types[0]).toBe('user:message');
    expect(types[1]).toBe('exchange:started');
    expect(types.at(-1)).toBe('exchange:settled');
    expect(types.filter((t) => t === 'agent:speaking_end')).toHaveLength(2);
    expect(session.view.responding).toBe(false);

    const raised = session.index.agentIds.find((id) => session.view.agents[id]?.pendingPing);
    if (raised) {
      const mark = session.events().length;
      await session.invite(raised);
      const after = session.events().slice(mark);
      expect(after.filter((e) => e.type === 'session:exchange').map((e) => e.payload)).toEqual([
        { state: 'started' },
        { state: 'settled' },
      ]);
    }
  });

  it('does not settle an exchange that a close cut short', async () => {
    const session = await runRound('problem');
    const pending = session.sendUserMessage('@all anything else?');
    await session.close();
    await pending;
    const exchanges = ofType(session.events(), 'session:exchange').map((e) => e.payload.state);
    expect(exchanges).toEqual(['started']);
    expect(session.events().at(-1)!.type).toBe('session:completed');
    expect(session.view.responding).toBe(false);
  });

  it('brings @mentioned agents in after the spotlighted agent', async () => {
    const session = await runRound('problem');
    session.spotlight('security');
    await session.sendUserMessage('What does SSO cost? @economics please weigh in.');
    const speakers = ofType(session.events(), 'agent:speaking_start')
      .slice(-2)
      .map((e) => [e.payload.councilAgentId, e.payload.turnKind]);
    expect(speakers).toEqual([
      ['security', 'spotlight_reply'],
      ['economics', 'invited'],
    ]);
  });

  it('defers out-of-scope spotlight questions instead of answering them', async () => {
    const session = await runRound('problem');
    session.spotlight('security');
    await session.sendUserMessage('What will the cloud budget and runway look like?');
    const deferral = ofType(session.events(), 'agent:deferral').at(-1)!;
    expect(deferral.payload).toMatchObject({ councilAgentId: 'security', toAgentId: 'economics' });
    const message = ofType(session.events(), 'agent:message').at(-1)!;
    expect(message.payload.claims).toEqual([]);
    expect(message.payload.text).toBe(
      'Outside my scope — deferring to Economics & Unit Cost on resource budget.',
    );
  });

  it('asks the whole council when there is no spotlight and no mention', async () => {
    const session = await runRound('problem');
    const before = ofType(session.events(), 'agent:speaking_start').length;
    await session.sendUserMessage('Anything else before we decide?');
    const replies = ofType(session.events(), 'agent:speaking_start').slice(before);
    expect(replies.map((e) => e.payload.councilAgentId)).toEqual(council.agents.map((a) => a.id));
    expect(replies.every((e) => !e.payload.isSpotlightDiscussion)).toBe(true);
  });

  it('expires raised hands when the spotlight is cleared', async () => {
    const session = await runRound('problem');
    session.spotlight('security');
    await session.sendUserMessage(
      'Should we add a review gate and MFA on admin login before the launch date?',
    );
    session.spotlight(null);
    expect(session.view.phase).toBe('awaiting_user');
    expect(
      session.index.agentIds.every((id) => session.view.agents[id]?.pendingPing === null),
    ).toBe(true);
    expect(
      ofType(session.events(), 'agent:ping_resolved').every(
        (e) => e.payload.resolution === 'expired',
      ),
    ).toBe(true);
  });
});

describe('command guards', () => {
  it('documents which statuses accept each command', () => {
    expect(COMMAND_RULES.message).toEqual(['awaiting_user']);
    expect(COMMAND_RULES.pacing).not.toContain('closed');
  });

  it('rejects commands that do not fit the current status', async () => {
    const session = createSession('problem', { pacing: { paused: true } });
    expect(() => session.sendUserMessage('hi')).toThrow(/Cannot message while the session is idle/);
    const running = session.start();
    expect(() => session.start()).toThrow(SessionCommandError);
    expect(() => session.spotlight('security')).toThrow(/while the session is running/);
    session.setPacing({ paused: false });
    await running;

    expect(() => session.spotlight('legal')).toThrow(
      expect.objectContaining({ code: 'UNKNOWN_AGENT' }),
    );
    expect(() => session.sendUserMessage('   ')).toThrow(
      expect.objectContaining({ code: 'EMPTY_MESSAGE' }),
    );
    expect(() => session.invite('product')).toThrow(
      expect.objectContaining({ code: 'NO_PENDING_PING' }),
    );
    expect(() => session.dismissPing('product')).toThrow(
      expect.objectContaining({ code: 'NO_PENDING_PING' }),
    );

    const busy = session.sendUserMessage('Anything else?');
    expect(() => session.sendUserMessage('again')).toThrow(/while the session is busy/);
    await busy;
  });

  it('rejects an empty prompt up front', () => {
    expect(() => createSession('problem', { prompt: '  ' })).toThrow(
      expect.objectContaining({ code: 'EMPTY_MESSAGE' }),
    );
  });
});

describe('failures and shutdown', () => {
  function failingEngine(failOn: keyof CouncilEngine, agentId: string): CouncilEngine {
    const mock = new MockCouncilEngine({ slipRate: 0 });
    return new Proxy(mock, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (prop !== failOn || typeof value !== 'function') return value;
        return (session: unknown, request: { agentId: string }, ...rest: unknown[]) =>
          request.agentId === agentId
            ? Promise.reject(new Error('provider timeout'))
            : (value as (...a: unknown[]) => unknown).call(target, session, request, ...rest);
      },
    });
  }

  it('skips an agent whose engine call fails and reports a recoverable error', async () => {
    const session = await runRound('problem', {
      engine: failingEngine('draftPosition', 'economics'),
    });
    const errors = ofType(session.events(), 'session:error');
    expect(errors.map((e) => e.payload)).toEqual([
      {
        code: 'ENGINE_ERROR',
        message: 'Economics & Unit Cost could not respond: provider timeout',
        recoverable: true,
      },
    ]);
    expect(
      ofType(session.events(), 'agent:speaking_start').map((e) => e.payload.councilAgentId),
    ).not.toContain('economics');
    expect(session.status).toBe('awaiting_user');
  });

  it('records a failed sub-agent honestly and never cites it', async () => {
    const session = await runRound('problem', { engine: failingEngine('runSubAgent', 'security') });
    const reports = ofType(session.events(), 'subagent:completed').filter(
      (e) => e.payload.councilAgentId === 'security',
    );
    expect(reports.every((e) => e.payload.findingSummary === 'No report: provider timeout')).toBe(
      true,
    );
    const security = ofType(session.events(), 'agent:message').find(
      (e) => e.payload.councilAgentId === 'security',
    )!;
    expect(security.payload.citationsToSubAgents).toEqual([]);
  });

  it('closes mid-round: cancels in-flight work and completes the session', async () => {
    const session = createSession('problem', { pacing: { paused: true } });
    const running = session.start();
    await new Promise((r) => setImmediate(r));
    await session.close();
    await running;
    expect(session.status).toBe('closed');
    expect(session.view.closed).toBe('completed');
    expect(session.events().at(-1)!.type).toBe('session:completed');
    await session.close();
    expect(() => session.setPacing({ speed: 2 })).toThrow(SessionCommandError);
  });

  it('closes a never-started session without emitting events', async () => {
    const session = createSession('problem');
    await session.close();
    expect(session.events()).toEqual([]);
    expect(session.status).toBe('closed');
  });
});

describe('links the user sends', () => {
  const PAGE = 'Checkout conversion fell 8% after the last redesign. Mobile users left first.';
  function fakeReader(pages: Record<string, string | null> = {}) {
    const reads: string[] = [];
    const reader: LinkReader = {
      read: (url) => {
        reads.push(url);
        const text = pages[url];
        return Promise.resolve(
          text === null
            ? { status: 'failed', error: 'The page was not found (404)' }
            : { status: 'read', title: `Title of ${new URL(url).pathname}`, text: text ?? PAGE },
        );
      },
    };
    return { reader, reads };
  }

  it('reads the prompt links before anyone works, and members cite them', async () => {
    const { reader, reads } = fakeReader({ 'https://example.com/missing': null });
    const session = await runRound('problem', {
      prompt: `${PROMPT} See https://example.com/report and https://example.com/missing.`,
      linkReader: reader,
    });
    const events = session.events();
    expect(reads).toEqual(['https://example.com/report', 'https://example.com/missing']);
    const sources = ofType(events, 'source:added');
    expect(sources.map((e) => [e.payload.sourceId, e.payload.status, e.payload.messageId])).toEqual(
      [
        ['src-1', 'read', null],
        ['src-2', 'failed', null],
      ],
    );
    // Before the sub-agents start: every agent starts from the pages.
    const firstWorking = events.findIndex((e) => e.type === 'subagent:working');
    expect(events.indexOf(sources[1]!)).toBeLessThan(firstWorking);

    const cited = ofType(events, 'agent:message').filter((e) => e.payload.citationsToSources);
    expect(cited).toHaveLength(council.agents.length);
    for (const message of cited) expect(message.payload.citationsToSources).toEqual(['src-1']);
    expect(cited[0]!.payload.text).toContain(
      'Checkout conversion fell 8% after the last redesign.',
    );
    expect(ofType(events, 'agent:scope_violation')).toEqual([]);
    expect(reduceEvents(events)?.anomalies).toEqual([]);
  });

  it('reads links in a floor message before the council answers, once per link', async () => {
    const { reader, reads } = fakeReader();
    const session = await runRound('problem', { linkReader: reader });
    await session.sendUserMessage('@security what about https://example.com/audit?');
    await session.sendUserMessage('@security and again https://example.com/audit');
    const events = session.events();
    const [source] = ofType(events, 'source:added');
    const [message] = ofType(events, 'user:message');
    expect(reads).toEqual(['https://example.com/audit']);
    expect(source?.payload).toMatchObject({
      sourceId: 'src-1',
      messageId: message?.payload.messageId,
    });
    const reply = ofType(events, 'agent:message').find(
      (e) => e.seq > source!.seq && e.payload.councilAgentId === 'security',
    );
    expect(reply?.payload.citationsToSources).toEqual(['src-1']);
  });

  it('reads links in a question to the Head of Council, which can cite them', async () => {
    const { reader } = fakeReader();
    const session = await runRound('problem', { linkReader: reader });
    await session.askHead('Have a look at https://example.com/brief');
    const events = session.events();
    const asked = ofType(events, 'head:asked')[0]!;
    expect(ofType(events, 'source:added')[0]?.payload.messageId).toBe(asked.payload.messageId);
    const sourceAt = events.findIndex((e) => e.type === 'source:added');
    expect(sourceAt).toBeLessThan(events.findIndex((e) => e.type === 'head:replied'));
  });

  it('caps the links read per message and tells the user', async () => {
    const { reader, reads } = fakeReader();
    const links = Array.from({ length: 7 }, (_, i) => `https://example.com/p${i}`).join(' ');
    const session = await runRound('problem', { linkReader: reader });
    await session.sendUserMessage(`Compare ${links}`);
    expect(reads).toHaveLength(5);
    const notice = ofType(session.events(), 'session:error').find(
      (e) => e.payload.code === 'LINKS_SKIPPED',
    );
    expect(notice?.payload).toMatchObject({ recoverable: true, message: /2 links were not read/ });
  });

  it('leaves links as text without a reader (guests)', async () => {
    const session = await runRound('problem', {
      prompt: `${PROMPT} https://example.com/report`,
    });
    expect(ofType(session.events(), 'source:added')).toEqual([]);
  });

  it('stops reading when the session closes', async () => {
    let release: () => void = () => {};
    const reader: LinkReader = {
      read: (_url, signal) =>
        new Promise((_resolve, reject) => {
          release = () => reject(signal?.reason as Error);
          signal?.addEventListener('abort', () => release());
        }),
    };
    const session = createSession('problem', {
      prompt: `${PROMPT} https://example.com/slow`,
      linkReader: reader,
    });
    const started = session.start();
    await session.close();
    await started;
    const events = session.events();
    expect(ofType(events, 'source:added')).toEqual([]);
    expect(events.at(-1)?.type).toBe('session:completed');
  });
});
