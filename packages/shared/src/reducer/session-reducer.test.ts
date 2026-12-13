import { beforeEach, describe, expect, it } from 'vitest';
import { buildAgentMessagePayload, type CouncilEvent } from '../events/protocol.js';
import { findPresetCouncil } from '../presets/index.js';
import { createEventFactory, deepFreeze, type EventFactory } from '../testing/index.js';
import {
  selectAgentStatus,
  selectAgentStatuses,
  selectIsLive,
  selectFloorOpen,
  selectPendingPings,
  selectSubAgents,
  selectTranscript,
} from './selectors.js';
import { SessionReducerError, applyEvent, reduceEvents } from './session-reducer.js';
import { selectSource, sourcesVisibleTo } from '../sources/links.js';
import type { SessionView } from './session-view.js';

const council = findPresetCouncil('strategy-council')!;

let f: EventFactory;
let state: SessionView;

/** Applies events one by one, freezing every intermediate state to prove immutability. */
function apply(...events: CouncilEvent[]): SessionView {
  for (const e of events) state = deepFreeze(applyEvent(state, e));
  return state;
}

function start(mode: 'problem' | 'debate' | 'goal' = 'problem') {
  f = createEventFactory();
  state = deepFreeze(
    applyEvent(
      null,
      f.emit('session:started', {
        mode,
        prompt: 'Should we rebuild checkout?',
        council,
        seed: 7,
        provider: { kind: 'mock' },
      }),
    ),
  );
}

function speak(
  agentId: string,
  messageId: string,
  text: string,
  scopeTag: string,
  cites: string[] = [],
) {
  return [
    f.emit('agent:speaking_start', {
      councilAgentId: agentId,
      messageId,
      turnKind: 'position',
      isSpotlightDiscussion: false,
    }),
    f.emit('agent:token', { councilAgentId: agentId, messageId, delta: text }),
    f.emit(
      'agent:message',
      buildAgentMessagePayload(agentId, messageId, [
        { text, scopeTag, citationsToSubAgents: cites },
      ]),
    ),
    f.emit('agent:speaking_end', { councilAgentId: agentId, messageId }),
  ];
}

beforeEach(() => start());

describe('session start', () => {
  it('builds the initial view from session:started', () => {
    expect(state.mode).toBe('problem');
    expect(state.phase).toBe('dispatch');
    expect(state.pacing).toEqual({ speed: 1, paused: false });
    expect(state.lastSeq).toBe(1);
    expect(Object.keys(state.agents)).toEqual(council.agents.map((a) => a.id));
    expect(selectSubAgents(state, 'security').map((s) => [s.id, s.status])).toEqual([
      ['threat-modeler', 'idle'],
      ['access-data-guard', 'idle'],
      ['compliance-policy-checker', 'idle'],
    ]);
    expect(Object.values(selectAgentStatuses(state))).toEqual(Array(6).fill('idle'));
    expect(selectIsLive(state)).toBe(true);
  });

  it('refuses to start from anything but session:started', () => {
    const other = createEventFactory();
    other.emit('session:started', {
      mode: 'problem',
      prompt: 'x',
      council,
      seed: 1,
      provider: { kind: 'mock' },
    });
    expect(() => applyEvent(null, other.emit('session:phase', { phase: 'round' }))).toThrow(
      SessionReducerError,
    );
  });

  it('refuses events from another session', () => {
    const other = createEventFactory('other-session');
    other.skip(5);
    expect(() => applyEvent(state, other.emit('session:phase', { phase: 'round' }))).toThrow(
      /other-session/,
    );
  });

  it('returns null for an empty log', () => {
    expect(reduceEvents([])).toBeNull();
  });
});

describe('sub-agent consultation', () => {
  it('marks the parent as consulting while a sub-agent works and records the finding', () => {
    apply(
      f.emit('session:phase', { phase: 'subagents' }),
      f.emit('subagent:working', {
        councilAgentId: 'architecture',
        subAgentId: 'latency-bottleneck-analyst',
        taskSummary: 'Trace the checkout path',
      }),
    );
    expect(state.phase).toBe('subagents');
    expect(selectAgentStatus(state, 'architecture')).toBe('consulting');
    expect(selectAgentStatus(state, 'product')).toBe('idle');

    apply(
      f.emit('subagent:completed', {
        councilAgentId: 'architecture',
        subAgentId: 'latency-bottleneck-analyst',
        findingSummary: 'Payment call dominates p99',
        severity: 'critical',
      }),
    );
    const sub = selectSubAgents(state, 'architecture')[0]!;
    expect(sub).toMatchObject({
      status: 'done',
      findingSummary: 'Payment call dominates p99',
      severity: 'critical',
    });
    expect(selectAgentStatus(state, 'architecture')).toBe('idle');
    expect(state.transcript.at(-1)).toMatchObject({
      kind: 'finding',
      subAgentId: 'latency-bottleneck-analyst',
    });
  });

  it('records an anomaly for unknown sub-agents instead of crashing', () => {
    apply(
      f.emit('subagent:working', {
        councilAgentId: 'architecture',
        subAgentId: 'ghost',
        taskSummary: 'x',
      }),
    );
    expect(state.anomalies.at(-1)?.message).toMatch(/Unknown sub-agent architecture\/ghost/);
  });
});

describe('speaking turns', () => {
  it('streams tokens into a draft entry, then finalises it', () => {
    apply(
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:token', { councilAgentId: 'product', messageId: 'm1', delta: 'Users ' }),
      f.emit('agent:token', {
        councilAgentId: 'product',
        messageId: 'm1',
        delta: 'abandon carts.',
      }),
    );
    expect(selectAgentStatus(state, 'product')).toBe('speaking');
    expect(selectAgentStatus(state, 'security')).toBe('listening');
    expect(state.transcript.at(-1)).toMatchObject({
      kind: 'agent',
      text: 'Users abandon carts.',
      streaming: true,
    });

    apply(
      f.emit(
        'agent:message',
        buildAgentMessagePayload('product', 'm1', [
          {
            text: 'Users abandon carts at payment.',
            scopeTag: 'prod.user-value',
            citationsToSubAgents: ['user-journey-critic'],
          },
        ]),
      ),
    );
    expect(state.transcript.at(-1)).toMatchObject({
      text: 'Users abandon carts at payment.',
      streaming: false,
      scopeTags: ['prod.user-value'],
      citationsToSubAgents: ['user-journey-critic'],
    });
    expect(state.activeSpeaker).toEqual({ agentId: 'product', messageId: 'm1' });

    apply(f.emit('agent:speaking_end', { councilAgentId: 'product', messageId: 'm1' }));
    expect(state.activeSpeaker).toBeNull();
    expect(Object.values(selectAgentStatuses(state))).toEqual(Array(6).fill('idle'));
    expect(state.anomalies).toEqual([]);
  });

  it('closes a draft that ends without a final message', () => {
    apply(
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:speaking_end', { councilAgentId: 'product', messageId: 'm1' }),
    );
    expect(state.transcript.at(-1)).toMatchObject({ streaming: false, text: '' });
  });

  it('flags protocol violations as anomalies', () => {
    apply(...speak('product', 'm1', 'Done.', 'prod.user-value'));
    apply(
      f.emit('agent:token', { councilAgentId: 'product', messageId: 'm1', delta: 'late' }),
      f.emit('agent:token', { councilAgentId: 'security', messageId: 'nope', delta: 'x' }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'security',
        messageId: 'm2',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'economics',
        messageId: 'm3',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'economics',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
    );
    expect(state.anomalies.map((a) => a.message)).toEqual([
      'Token for finished message m1',
      'No message nope from security',
      'economics started speaking while security was still speaking',
      'Message m1 already exists',
    ]);
    expect(state.transcript.find((e) => e.kind === 'agent' && e.messageId === 'm1')).toMatchObject({
      text: 'Done.',
    });
  });
});

describe('governance events', () => {
  it('records deferrals and challenges in the transcript and violations in the audit log', () => {
    apply(
      ...speak('security', 'm1', 'Require MFA for admins.', 'sec.access', ['access-data-guard']),
      f.emit('agent:deferral', {
        councilAgentId: 'security',
        messageId: 'm1',
        topic: 'When the MFA rollout fits the schedule',
        toAgentId: 'execution',
      }),
      f.emit('crossexam:challenge', {
        challengerId: 'execution',
        targetAgentId: 'security',
        targetMessageId: 'm1',
        intersectingTag: 'sec.controls',
      }),
      f.emit('agent:scope_violation', {
        councilAgentId: 'security',
        messageId: 'm1',
        attemptedTag: 'exec.milestones',
        action: 'dropped',
        detail: 'Set a launch date',
      }),
    );
    expect(state.transcript.map((e) => e.kind)).toEqual(['agent', 'deferral', 'challenge']);
    expect(state.violations).toEqual([
      expect.objectContaining({
        agentId: 'security',
        attemptedTag: 'exec.milestones',
        action: 'dropped',
      }),
    ]);
  });

  it('raises and clears hands, oldest ping first', () => {
    apply(
      ...speak('security', 'm1', 'Add a security review gate.', 'sec.controls'),
      f.emit('agent:domain_ping', {
        councilAgentId: 'execution',
        reasonInScope: 'The review gate adds a dependency',
        scopeTag: 'sec.controls',
        severity: 'notable',
        triggeredByAgentId: 'security',
        triggeringMessageId: 'm1',
      }),
      f.emit('agent:domain_ping', {
        councilAgentId: 'architecture',
        reasonInScope: 'Gate touches deploy topology',
        scopeTag: 'sec.controls',
        severity: 'info',
        triggeredByAgentId: 'security',
        triggeringMessageId: 'm1',
      }),
    );
    expect(selectAgentStatus(state, 'execution')).toBe('flagged');
    expect(selectPendingPings(state).map((p) => p.agentId)).toEqual(['execution', 'architecture']);

    apply(f.emit('agent:ping_resolved', { councilAgentId: 'execution', resolution: 'invited' }));
    expect(selectAgentStatus(state, 'execution')).toBe('idle');
    expect(selectPendingPings(state).map((p) => p.agentId)).toEqual(['architecture']);
    expect(state.transcript.filter((e) => e.kind === 'ping')).toHaveLength(2);
  });
});

describe('spotlight discussion', () => {
  it('puts every other agent in listening state while one agent holds the spotlight', () => {
    apply(
      f.emit('session:phase', { phase: 'spotlight' }),
      f.emit('spotlight:changed', { councilAgentId: 'economics' }),
      f.emit('user:message', {
        messageId: 'u1',
        text: 'What does the cheapest option cost?',
        targetAgentId: 'economics',
        mentions: [],
      }),
    );
    expect(state.spotlightAgentId).toBe('economics');
    expect(selectAgentStatus(state, 'economics')).toBe('idle');
    expect(selectAgentStatus(state, 'product')).toBe('listening');

    apply(f.emit('spotlight:changed', { councilAgentId: null }));
    expect(selectAgentStatus(state, 'product')).toBe('idle');
  });

  it('closes the floor while the council answers and reopens it once the exchange settles', () => {
    apply(f.emit('session:phase', { phase: 'awaiting_user' }));
    expect(state.responding).toBe(false);
    expect(selectFloorOpen(state)).toBe(true);

    apply(
      f.emit('user:message', {
        messageId: 'u1',
        text: '@all thoughts?',
        targetAgentId: null,
        mentions: ['all'],
      }),
      f.emit('session:exchange', { state: 'started' }),
    );
    expect(state.responding).toBe(true);
    expect(selectFloorOpen(state)).toBe(false);

    apply(f.emit('session:exchange', { state: 'settled' }));
    expect(selectFloorOpen(state)).toBe(true);

    apply(f.emit('session:completed', {}));
    expect(selectFloorOpen(state)).toBe(false);
  });

  it('keeps the floor closed while the opening round is still running', () => {
    apply(f.emit('session:phase', { phase: 'round' }));
    expect(selectFloorOpen(state)).toBe(false);
  });

  it('records an anomaly when spotlighting an unknown agent', () => {
    apply(f.emit('spotlight:changed', { councilAgentId: 'legal' }));
    expect(state.spotlightAgentId).toBeNull();
    expect(state.anomalies).toHaveLength(1);
  });
});

describe('transcript filters', () => {
  beforeEach(() => {
    start('goal');
    apply(
      f.emit('subagent:working', {
        councilAgentId: 'security',
        subAgentId: 'threat-modeler',
        taskSummary: 't',
      }),
      f.emit('subagent:completed', {
        councilAgentId: 'security',
        subAgentId: 'threat-modeler',
        findingSummary: 'f',
        severity: 'info',
      }),
      ...speak('security', 'm1', 'Threat model signup.', 'sec.threats', ['threat-modeler']),
      f.emit('agent:speaking_start', {
        councilAgentId: 'execution',
        messageId: 'p1',
        turnKind: 'plan_contribution',
        isSpotlightDiscussion: false,
      }),
      f.emit(
        'agent:message',
        buildAgentMessagePayload('execution', 'p1', [
          { text: 'Week 1: staff the team.', scopeTag: 'exec.capacity', citationsToSubAgents: [] },
        ]),
      ),
      f.emit('agent:speaking_end', { councilAgentId: 'execution', messageId: 'p1' }),
      f.emit('agent:deferral', {
        councilAgentId: 'product',
        messageId: 'p1',
        topic: 'x',
        toAgentId: 'security',
      }),
      f.emit('user:message', {
        messageId: 'u1',
        text: '@all thoughts?',
        targetAgentId: null,
        mentions: ['all'],
      }),
    );
  });

  it('"all" shows everything except raw sub-agent findings', () => {
    expect(selectTranscript(state, { kind: 'all' }).map((e) => e.kind)).toEqual([
      'agent',
      'agent',
      'deferral',
      'user',
    ]);
  });

  it('"agent" shows the agent, its squad, deferrals to it and messages addressed to it', () => {
    expect(
      selectTranscript(state, { kind: 'agent', agentId: 'security' }).map((e) => e.kind),
    ).toEqual(['finding', 'agent', 'deferral', 'user']);
  });

  it('"plan" shows plan contributions only', () => {
    const plan = selectTranscript(state, { kind: 'plan' });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ messageId: 'p1', turnKind: 'plan_contribution' });
  });
});

describe('stream integrity', () => {
  it('ignores replayed events, returning the same state object', () => {
    const events = speak('product', 'm1', 'Hi.', 'prod.user-value');
    apply(...events);
    const before = state;
    for (const e of events) expect(applyEvent(state, e)).toBe(before);
  });

  it('records the first sequence gap so the client can resync', () => {
    f.skip(3);
    apply(f.emit('session:phase', { phase: 'round' }));
    expect(state.seqGap).toEqual({ expected: 2, received: 5 });
    f.skip(2);
    apply(f.emit('session:phase', { phase: 'synthesis' }));
    expect(state.seqGap).toEqual({ expected: 2, received: 5 });
    expect(state.phase).toBe('synthesis');
  });

  it('rebuilds the same view from the full log as from incremental application', () => {
    const log: CouncilEvent[] = [];
    f = createEventFactory();
    log.push(
      f.emit('session:started', {
        mode: 'debate',
        prompt: 'p',
        council,
        seed: 1,
        provider: { kind: 'mock' },
      }),
      f.emit('session:pacing', { speed: 1.5, paused: true }),
      ...speak('contrarian', 'm1', 'This assumes demand.', 'devil.assumptions', [
        'premise-challenger',
      ]),
    );
    let incremental: SessionView | null = null;
    for (const e of log) incremental = applyEvent(incremental, e);
    expect(reduceEvents(log)).toEqual(incremental);
    expect(incremental?.pacing).toEqual({ speed: 1.5, paused: true });
  });
});

describe('session end', () => {
  it('keeps the session open on recoverable errors and closes it on fatal ones', () => {
    apply(f.emit('session:error', { code: 'RATE_LIMIT', message: 'Slow down', recoverable: true }));
    expect(state.closed).toBeNull();
    expect(state.lastError?.code).toBe('RATE_LIMIT');

    apply(f.emit('session:error', { code: 'PROVIDER_DOWN', message: 'Gone', recoverable: false }));
    expect(state.closed).toBe('error');
    expect(selectIsLive(state)).toBe(false);
  });

  it('stores the plan and summary and closes on completion', () => {
    apply(
      f.emit('plan:synthesized', {
        plan: { goal: 'g', lanes: [], order: [], criticalPath: [], issues: [] },
      }),
      f.emit('summary:synthesized', { summary: { sections: [], chair: [] } }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('session:completed', {}),
    );
    expect(state.plan?.goal).toBe('g');
    expect(state.summary).toEqual({ sections: [], chair: [] });
    expect(state.closed).toBe('completed');
    expect(state.activeSpeaker).toBeNull();
  });

  it('marks a message cut short when the session closes mid-turn', () => {
    apply(
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('agent:token', { councilAgentId: 'product', messageId: 'm1', delta: 'Half a ' }),
      f.emit('session:completed', {}),
    );
    const entry = state.transcript.at(-1);
    expect(entry).toMatchObject({
      kind: 'agent',
      text: 'Half a ',
      streaming: false,
      cutShort: true,
    });
    expect(state.activeSpeaker).toBeNull();
  });

  it('a fatal error also cuts the turn short and hands back the floor', () => {
    apply(
      f.emit('session:exchange', { state: 'started' }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'spotlight_reply',
        isSpotlightDiscussion: true,
      }),
      f.emit('session:error', { code: 'BOOM', message: 'Crashed', recoverable: false }),
    );
    expect(state.transcript.at(-1)).toMatchObject({ streaming: false, cutShort: true });
    expect(state.responding).toBe(false);
    expect(state.closed).toBe('error');
  });

  it('a recoverable error leaves the speaker streaming', () => {
    apply(
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit('session:error', { code: 'SLOW', message: 'Retrying', recoverable: true }),
    );
    expect(state.activeSpeaker?.messageId).toBe('m1');
    expect(state.transcript.at(-1)).toMatchObject({ streaming: true });
  });

  it('flags a duplicate session:started', () => {
    apply(
      f.emit('session:started', {
        mode: 'goal',
        prompt: 'again',
        council,
        seed: 2,
        provider: { kind: 'mock' },
      }),
    );
    expect(state.prompt).toBe('Should we rebuild checkout?');
    expect(state.anomalies[0]?.message).toMatch(/Duplicate session:started/);
  });
});

describe('Head of Council', () => {
  const ask = (messageId: string, text: string) => f.emit('head:asked', { messageId, text });
  const reply = (
    messageId: string,
    replyTo: string,
    kind: 'answer' | 'summary',
    citations: string[] = [],
  ) => f.emit('head:replied', { messageId, replyTo, text: `Reply ${messageId}`, citations, kind });

  it('starts with an empty private chat', () => {
    expect(state.head).toEqual({ working: false, chat: [], latestSummary: null });
  });

  it('keeps the private chat out of the transcript and pins the latest summary', () => {
    apply(...speak('security', 'm1', 'Rate-limit signup.', 'sec.controls'));
    apply(
      ask('h1', 'Summarise so far'),
      f.emit('head:working', { working: true }),
      reply('h2', 'h1', 'summary', ['m1']),
      f.emit('head:working', { working: false }),
    );
    expect(state.transcript.map((e) => e.kind)).toEqual(['agent']);
    expect(state.head.working).toBe(false);
    expect(state.head.chat.map((m) => [m.role, m.messageId])).toEqual([
      ['user', 'h1'],
      ['head', 'h2'],
    ]);
    expect(state.head.latestSummary).toMatchObject({
      messageId: 'h2',
      citations: ['m1'],
      transcriptLength: 1,
    });

    apply(ask('h3', 'Who disagrees?'), reply('h4', 'h3', 'answer'));
    expect(state.head.chat).toHaveLength(4);
    expect(state.head.latestSummary?.messageId).toBe('h2');
  });

  it('flags a reply to an unknown question or a reused id', () => {
    apply(reply('h2', 'h1', 'answer'));
    expect(state.head.chat).toEqual([]);
    expect(state.anomalies[0]?.message).toMatch(/unknown question h1/);
    apply(ask('h1', 'A'), ask('h1', 'B'));
    expect(state.head.chat).toHaveLength(1);
    expect(state.anomalies[1]?.message).toMatch(/h1 already exists/);
  });

  it("puts directives and actions in the transcript, and in the members' filters", () => {
    apply(
      f.emit('head:directed', {
        messageId: 'h5',
        text: 'Execution, can the review fit before launch?',
        targetAgentIds: ['execution'],
      }),
      f.emit('head:acted', {
        action: 'spotlight',
        councilAgentId: 'security',
        note: 'Started a 1-on-1 with Security',
      }),
      f.emit('head:acted', { action: 'pause', councilAgentId: null, note: 'Paused the session' }),
    );
    expect(state.transcript.map((e) => e.kind)).toEqual([
      'head_directive',
      'head_action',
      'head_action',
    ]);
    expect(state.messageIndex['h5']).toBe(0);
    expect(selectTranscript(state, { kind: 'all' })).toHaveLength(3);
    const forExecution = selectTranscript(state, { kind: 'agent', agentId: 'execution' });
    expect(forExecution.map((e) => e.kind)).toEqual(['head_directive']);
    const forSecurity = selectTranscript(state, { kind: 'agent', agentId: 'security' });
    expect(forSecurity.map((e) => e.kind)).toEqual(['head_action']);
  });

  it('flags directives and actions naming unknown members', () => {
    apply(
      f.emit('head:directed', { messageId: 'h6', text: 'Hello', targetAgentIds: ['nobody'] }),
      f.emit('head:acted', { action: 'invite', councilAgentId: 'ghost', note: 'Invited Ghost' }),
    );
    expect(state.transcript).toEqual([]);
    expect(state.anomalies.map((a) => a.message)).toEqual([
      'Unknown agent nobody',
      'Unknown agent ghost',
    ]);
  });

  it('stops working when the session closes', () => {
    apply(ask('h1', 'Summarise'), f.emit('head:working', { working: true }));
    apply(f.emit('session:completed', {}));
    expect(state.head.working).toBe(false);
  });
});

describe('sources', () => {
  const link = (sourceId: string, messageId: string | null = null) =>
    f.emit('source:added', {
      sourceId,
      url: `https://example.com/${sourceId}`,
      title: `Page ${sourceId}`,
      text: 'Demand grew 12% last year.',
      origin: 'link',
      status: 'read',
      messageId,
      foundBy: null,
    });

  it('lists sources in arrival order with who found them', () => {
    apply(
      link('src-1'),
      f.emit('source:added', {
        sourceId: 'src-2',
        url: 'https://example.com/found',
        title: 'Found page',
        text: 'A result',
        origin: 'search',
        status: 'read',
        messageId: null,
        foundBy: { councilAgentId: 'security', subAgentId: 'threat-modeler' },
      }),
      f.emit('source:added', {
        sourceId: 'src-3',
        url: 'https://example.com/broken',
        title: '',
        text: '',
        origin: 'link',
        status: 'failed',
        error: 'The page could not be reached',
        messageId: null,
        foundBy: null,
      }),
    );
    expect(state.sources.map((s) => [s.sourceId, s.origin, s.status, s.error])).toEqual([
      ['src-1', 'link', 'read', null],
      ['src-2', 'search', 'read', null],
      ['src-3', 'link', 'failed', 'The page could not be reached'],
    ]);
    expect(state.transcript).toHaveLength(0);
    expect(sourcesVisibleTo(state, 'security').map((s) => s.sourceId)).toEqual([
      'src-1',
      'src-2',
      'src-3',
    ]);
    expect(sourcesVisibleTo(state, 'execution').map((s) => s.sourceId)).toEqual(['src-1', 'src-3']);
    expect(selectSource(state, 'src-2')?.title).toBe('Found page');
  });

  it('records source citations on findings and messages', () => {
    apply(
      link('src-1'),
      f.emit('subagent:working', {
        councilAgentId: 'security',
        subAgentId: 'threat-modeler',
        taskSummary: 'Threat model',
      }),
      f.emit('subagent:completed', {
        councilAgentId: 'security',
        subAgentId: 'threat-modeler',
        findingSummary: 'Demand is up.',
        severity: 'info',
        sourceIds: ['src-1'],
      }),
      f.emit('agent:speaking_start', {
        councilAgentId: 'security',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit(
        'agent:message',
        buildAgentMessagePayload('security', 'm1', [
          {
            text: 'The report shows demand.',
            scopeTag: 'sec.access',
            citationsToSubAgents: [],
            citationsToSources: ['src-1'],
          },
        ]),
      ),
    );
    const finding = state.transcript.find((e) => e.kind === 'finding');
    expect(finding?.kind === 'finding' && finding.sourceIds).toEqual(['src-1']);
    expect(selectSubAgents(state, 'security')[0]?.sourceIds).toEqual(['src-1']);
    const message = state.transcript.find((e) => e.kind === 'agent');
    expect(message?.kind === 'agent' && message.citationsToSources).toEqual(['src-1']);
    expect(state.anomalies).toEqual([]);
  });

  it('flags duplicates and citations of unknown sources', () => {
    apply(link('src-1'), link('src-1'));
    apply(
      f.emit('agent:speaking_start', {
        councilAgentId: 'security',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit(
        'agent:message',
        buildAgentMessagePayload('security', 'm1', [
          {
            text: 'Cites a ghost.',
            scopeTag: 'sec.access',
            citationsToSubAgents: [],
            citationsToSources: ['src-9'],
          },
        ]),
      ),
    );
    expect(state.sources).toHaveLength(1);
    expect(state.anomalies.map((a) => a.message)).toEqual([
      'Source src-1 already exists',
      'Unknown source src-9',
    ]);
  });
});
