import { describe, expect, it } from 'vitest';
import { findPresetCouncil } from '../presets/index.js';
import type { ExecutionPlan } from '../schema/synthesis.js';
import { createEventFactory } from '../testing/index.js';
import {
  COUNCIL_EVENT_TYPES,
  CouncilEventSchema,
  buildAgentMessagePayload,
  parseCouncilEvent,
  type CouncilEvent,
} from './protocol.js';

const council = findPresetCouncil('strategy-council')!;

const plan: ExecutionPlan = {
  goal: 'Launch the beta',
  lanes: [
    {
      ownerAgentId: 'execution',
      steps: [
        {
          id: 'staff-team',
          ownerAgentId: 'execution',
          title: 'Staff the launch team',
          scopeTag: 'exec.capacity',
          acceptanceCriteria: ['Two engineers allocated'],
          dependsOn: [],
          citationsToSubAgents: ['risk-blocker-tracker'],
        },
      ],
    },
  ],
  order: ['staff-team'],
  criticalPath: ['staff-team'],
  issues: [],
};

/** One valid event of every type, in protocol order. */
function sampleEvents(): CouncilEvent[] {
  const f = createEventFactory();
  return [
    f.emit('session:started', {
      mode: 'goal',
      prompt: 'Launch the beta in six weeks',
      council,
      seed: 42,
      provider: { kind: 'mock' },
    }),
    f.emit('session:phase', { phase: 'subagents' }),
    f.emit('session:pacing', { speed: 1.5, paused: false }),
    f.emit('subagent:working', {
      councilAgentId: 'security',
      subAgentId: 'threat-modeler',
      taskSummary: 'Map entry points',
    }),
    f.emit('subagent:completed', {
      councilAgentId: 'security',
      subAgentId: 'threat-modeler',
      findingSummary: 'Public signup is the main abuse vector',
      severity: 'notable',
    }),
    f.emit('agent:speaking_start', {
      councilAgentId: 'security',
      messageId: 'm1',
      turnKind: 'position',
      isSpotlightDiscussion: false,
    }),
    f.emit('agent:token', { councilAgentId: 'security', messageId: 'm1', delta: 'Rate-limit ' }),
    f.emit(
      'agent:message',
      buildAgentMessagePayload('security', 'm1', [
        {
          text: 'Rate-limit signup.',
          scopeTag: 'sec.abuse',
          citationsToSubAgents: ['threat-modeler'],
        },
      ]),
    ),
    f.emit('agent:speaking_end', { councilAgentId: 'security', messageId: 'm1' }),
    f.emit('agent:deferral', {
      councilAgentId: 'security',
      messageId: 'm1',
      topic: 'Schedule impact of the review',
      toAgentId: 'execution',
    }),
    f.emit('agent:scope_violation', {
      councilAgentId: 'security',
      messageId: 'm1',
      attemptedTag: 'exec.milestones',
      action: 'dropped',
      detail: 'Claimed a launch date',
    }),
    f.emit('agent:domain_ping', {
      councilAgentId: 'execution',
      reasonInScope: 'A security review adds a dependency before launch',
      scopeTag: 'sec.controls',
      severity: 'notable',
      triggeredByAgentId: 'security',
      triggeringMessageId: 'm1',
    }),
    f.emit('agent:ping_resolved', { councilAgentId: 'execution', resolution: 'invited' }),
    f.emit('crossexam:challenge', {
      challengerId: 'execution',
      targetAgentId: 'security',
      targetMessageId: 'm1',
      intersectingTag: 'sec.controls',
    }),
    f.emit('spotlight:changed', { councilAgentId: 'security' }),
    f.emit('user:message', {
      messageId: 'u1',
      text: 'How strict should the rate limit be?',
      targetAgentId: 'security',
      mentions: [],
    }),
    f.emit('session:exchange', { state: 'started' }),
    f.emit('head:asked', { messageId: 'h1', text: 'Where do Security and Execution disagree?' }),
    f.emit('head:working', { working: true }),
    f.emit('head:replied', {
      messageId: 'h2',
      replyTo: 'h1',
      text: 'On the launch date: Security wants a review first.',
      citations: ['m1'],
      kind: 'answer',
    }),
    f.emit('head:directed', {
      messageId: 'h3',
      text: 'Execution, can the review fit before the launch?',
      targetAgentIds: ['execution'],
    }),
    f.emit('head:acted', {
      action: 'spotlight',
      councilAgentId: 'execution',
      note: 'Started a 1-on-1 with Execution',
    }),
    f.emit('source:added', {
      sourceId: 'src-1',
      url: 'https://example.com/report',
      title: 'Market report',
      text: 'Demand grew 12% last year.',
      origin: 'link',
      status: 'read',
      messageId: null,
      foundBy: null,
    }),
    f.emit('plan:synthesized', { plan }),
    f.emit('summary:synthesized', {
      summary: { sections: [], chair: [{ text: 'Rate-limit signup.', messageIds: ['m1'] }] },
    }),
    f.emit('session:completed', {}),
    f.emit('session:error', {
      code: 'BUDGET',
      message: 'Token budget exceeded',
      recoverable: true,
    }),
  ];
}

describe('council event protocol', () => {
  it('defines exactly the documented event types', () => {
    expect([...COUNCIL_EVENT_TYPES].sort()).toEqual(
      [
        'session:started',
        'session:phase',
        'session:pacing',
        'subagent:working',
        'subagent:completed',
        'agent:speaking_start',
        'agent:token',
        'agent:message',
        'agent:speaking_end',
        'agent:deferral',
        'agent:scope_violation',
        'agent:domain_ping',
        'agent:ping_resolved',
        'crossexam:challenge',
        'spotlight:changed',
        'user:message',
        'session:exchange',
        'head:asked',
        'head:working',
        'head:replied',
        'head:directed',
        'head:acted',
        'source:added',
        'plan:synthesized',
        'summary:synthesized',
        'session:completed',
        'session:error',
      ].sort(),
    );
  });

  it('accepts a valid event of every type and round-trips it through JSON', () => {
    const events = sampleEvents();
    expect(new Set(events.map((e) => e.type)).size).toBe(COUNCIL_EVENT_TYPES.length);
    for (const e of events) {
      expect(parseCouncilEvent(JSON.parse(JSON.stringify(e)))).toEqual(e);
    }
  });

  it('rejects unknown event types', () => {
    const e = { ...sampleEvents()[1]!, type: 'agent:dance' };
    expect(CouncilEventSchema.safeParse(e).success).toBe(false);
  });

  it('rejects unexpected payload keys', () => {
    const e = sampleEvents()[1]!;
    const bad = { ...e, payload: { ...e.payload, extra: true } };
    expect(CouncilEventSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects non-positive sequence numbers and non-ISO timestamps', () => {
    const e = sampleEvents()[1]!;
    expect(CouncilEventSchema.safeParse({ ...e, seq: 0 }).success).toBe(false);
    expect(CouncilEventSchema.safeParse({ ...e, ts: 'yesterday' }).success).toBe(false);
  });

  it('rejects pacing outside the supported speed range', () => {
    const e = sampleEvents()[2]!;
    expect(
      CouncilEventSchema.safeParse({ ...e, payload: { speed: 10, paused: false } }).success,
    ).toBe(false);
  });

  it('rejects agent messages whose summary fields disagree with their claims', () => {
    const msg = sampleEvents().find((e) => e.type === 'agent:message')!;
    const bad = { ...msg, payload: { ...msg.payload, scopeTags: ['sec.access'] } };
    const result = CouncilEventSchema.safeParse(bad);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['payload', 'scopeTags']);
  });
});

describe('buildAgentMessagePayload', () => {
  it('joins claim text and lists distinct tags and citations in first-seen order', () => {
    const payload = buildAgentMessagePayload('security', 'm9', [
      { text: 'First.', scopeTag: 'sec.abuse', citationsToSubAgents: ['threat-modeler'] },
      {
        text: 'Second.',
        scopeTag: 'sec.access',
        citationsToSubAgents: ['access-data-guard', 'threat-modeler'],
      },
      { text: 'Third.', scopeTag: 'sec.abuse', citationsToSubAgents: [] },
    ]);
    expect(payload.text).toBe('First. Second. Third.');
    expect(payload.scopeTags).toEqual(['sec.abuse', 'sec.access']);
    expect(payload.citationsToSubAgents).toEqual(['threat-modeler', 'access-data-guard']);
  });
});

describe('sources', () => {
  const base = {
    sourceId: 'src-2',
    url: 'https://example.com/a',
    title: 'A page',
    text: 'Some text',
    origin: 'link' as const,
    status: 'read' as const,
    messageId: null,
    foundBy: null,
  };
  const event = (payload: Record<string, unknown>) => ({
    seq: 3,
    sessionId: 's',
    ts: '2026-12-13T10:00:00.000Z',
    type: 'source:added',
    payload: { ...base, ...payload },
  });

  it('accepts a link the user sent and a page a sub-agent found', () => {
    expect(() => parseCouncilEvent(event({}))).not.toThrow();
    expect(() =>
      parseCouncilEvent(
        event({
          origin: 'search',
          foundBy: { councilAgentId: 'security', subAgentId: 'threat-modeler' },
        }),
      ),
    ).not.toThrow();
    expect(() =>
      parseCouncilEvent(event({ status: 'failed', text: '', error: 'The page timed out' })),
    ).not.toThrow();
  });

  it('rejects inconsistent sources', () => {
    expect(() => parseCouncilEvent(event({ origin: 'search' }))).toThrow(/names who found it/);
    expect(() =>
      parseCouncilEvent(event({ foundBy: { councilAgentId: 'security', subAgentId: null } })),
    ).toThrow(/no finder/);
    expect(() => parseCouncilEvent(event({ status: 'failed' }))).toThrow(/failed read/);
    expect(() => parseCouncilEvent(event({ error: 'nope' }))).toThrow(/failed read/);
    expect(() => parseCouncilEvent(event({ url: 'ftp://example.com/a' }))).toThrow();
    expect(() => parseCouncilEvent(event({ sourceId: 'source-1' }))).toThrow(/src-3/);
  });

  it('keeps claim source citations and the message list in step', () => {
    const payload = buildAgentMessagePayload('security', 'm1', [
      {
        text: 'Demand is up.',
        scopeTag: 'sec.access',
        citationsToSubAgents: [],
        citationsToSources: ['src-1'],
      },
      {
        text: 'Again.',
        scopeTag: 'sec.access',
        citationsToSubAgents: [],
        citationsToSources: ['src-1', 'src-2'],
      },
    ]);
    expect(payload.citationsToSources).toEqual(['src-1', 'src-2']);
    const none = buildAgentMessagePayload('security', 'm2', [
      { text: 'No sources.', scopeTag: 'sec.access', citationsToSubAgents: [] },
    ]);
    expect(none).not.toHaveProperty('citationsToSources');
    const message = (p: unknown) => ({
      seq: 4,
      sessionId: 's',
      ts: '2026-12-13T10:00:00.000Z',
      type: 'agent:message',
      payload: p,
    });
    expect(() => parseCouncilEvent(message(payload))).not.toThrow();
    expect(() => parseCouncilEvent(message({ ...payload, citationsToSources: ['src-2'] }))).toThrow(
      /distinct claim source citations/,
    );
  });
});
