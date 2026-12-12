import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PRESET_COUNCILS } from '../presets/index.js';
import type { CouncilConfig } from '../schema/council.js';
import { diffCouncils } from './diff.js';
import {
  ASSISTANT_ERROR_CODES,
  ASSISTANT_READ_TOOLS,
  ASSISTANT_STEP_JSON_SCHEMA,
  ASSISTANT_TOOLS,
  AssistantConversationSchema,
  AssistantMessageSchema,
  AssistantPageContextSchema,
  AssistantProposalDecisionResponseSchema,
  AssistantProposalSchema,
  AssistantStatusSchema,
  AssistantStepSchema,
  AssistantToolArgsSchemas,
  CreateAssistantConversationBodySchema,
  SendAssistantMessageBodySchema,
  SendAssistantMessageResponseSchema,
  type AssistantProposal,
} from './protocol.js';

const strategy = PRESET_COUNCILS[0] as CouncilConfig;
const now = '2026-12-12T10:00:00.000Z';

const member = (name: string) => ({
  name,
  roleTitle: 'Lead',
  scopeSummary: 'Things.',
  lanes: [{ label: 'Things' }],
  subAgents: [
    { name: `${name} A`, task: 'a' },
    { name: `${name} B`, task: 'b' },
  ],
});

function proposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return {
    id: 'p1',
    conversationId: 'c1',
    kind: 'edit_council',
    status: 'pending',
    summary: 'Rename the council',
    councilId: strategy.id,
    before: strategy,
    after: { ...strategy, name: 'Board' },
    baseUpdatedAt: now,
    diff: diffCouncils(strategy, { ...strategy, name: 'Board' }),
    notes: [],
    session: null,
    result: null,
    createdAt: now,
    decidedAt: null,
    ...overrides,
  };
}

describe('page context', () => {
  it('accepts a route with optional ids and rejects bad ids', () => {
    expect(AssistantPageContextSchema.safeParse({ route: '/' }).success).toBe(true);
    expect(
      AssistantPageContextSchema.safeParse({
        route: '/councils/strategy-council',
        councilId: 'strategy-council',
        sessionId: 'abc',
      }).success,
    ).toBe(true);
    expect(AssistantPageContextSchema.safeParse({ route: '' }).success).toBe(false);
    expect(AssistantPageContextSchema.safeParse({ route: '/', councilId: 'Bad Id' }).success).toBe(
      false,
    );
    expect(AssistantPageContextSchema.safeParse({ route: '/', extra: 1 }).success).toBe(false);
  });
});

describe('tool argument schemas', () => {
  it('has exactly one schema per tool, and read tools are a subset', () => {
    expect(Object.keys(AssistantToolArgsSchemas).sort()).toEqual([...ASSISTANT_TOOLS].sort());
    for (const tool of ASSISTANT_READ_TOOLS) expect(ASSISTANT_TOOLS).toContain(tool);
  });

  const good: [keyof typeof AssistantToolArgsSchemas, unknown][] = [
    ['list_councils', {}],
    ['get_council', { councilId: 'strategy-council' }],
    ['list_sessions', {}],
    ['list_sessions', { limit: 10 }],
    ['get_session', { sessionId: 's-1' }],
    ['explain', { topic: 'spotlight mode' }],
    ['propose_council', { council: { name: 'Pair', members: [member('A1'), member('B1')] } }],
    [
      'propose_council',
      {
        council: { name: 'Copy', members: [member('A1'), member('B1')] },
        basedOn: 'strategy-council',
      },
    ],
    [
      'propose_council_edit',
      {
        councilId: 'strategy-council',
        edits: [{ op: 'remove_member', memberId: 'economics' }],
        summary: 'Drop economics',
      },
    ],
    ['propose_council_delete', { councilId: 'my-council' }],
    ['propose_session', { councilId: 'strategy-council', mode: 'debate', prompt: 'Rust or Go?' }],
  ];
  it.each(good)('accepts %s %j', (tool, args) => {
    expect(AssistantToolArgsSchemas[tool].safeParse(args).success).toBe(true);
  });

  const bad: [keyof typeof AssistantToolArgsSchemas, unknown][] = [
    ['list_councils', { extra: true }],
    ['get_council', {}],
    ['list_sessions', { limit: 0 }],
    ['list_sessions', { limit: 500 }],
    ['explain', { topic: '' }],
    ['propose_council', { council: { name: 'Solo', members: [member('A1')] } }],
    ['propose_council_edit', { councilId: 'x1', edits: [], summary: 'nothing' }],
    ['propose_council_edit', { councilId: 'x1', edits: [{ op: 'nope' }], summary: 'bad op' }],
    ['propose_council_edit', { councilId: 'x1', edits: [{ op: 'remove_member', memberId: 'a' }] }],
    ['propose_session', { councilId: 'x1', mode: 'chat', prompt: 'hi' }],
    ['propose_session', { councilId: 'x1', mode: 'goal', prompt: '   ' }],
    ['propose_session', { councilId: 'x1', mode: 'goal', prompt: 'x'.repeat(4001) }],
  ];
  it.each(bad)('rejects %s %j', (tool, args) => {
    expect(AssistantToolArgsSchemas[tool].safeParse(args).success).toBe(false);
  });
});

describe('assistant step', () => {
  it('accepts a well-formed step and rejects unknown tools or missing fields', () => {
    expect(
      AssistantStepSchema.safeParse({ say: 'Hi', tool: 'none', argumentsJson: '{}' }).success,
    ).toBe(true);
    expect(
      AssistantStepSchema.safeParse({ say: 'Hi', tool: 'drop_tables', argumentsJson: '{}' })
        .success,
    ).toBe(false);
    expect(AssistantStepSchema.safeParse({ say: 'Hi', tool: 'none' }).success).toBe(false);
  });

  it('has a strict JSON schema consistent with the zod schema', () => {
    const schema = ASSISTANT_STEP_JSON_SCHEMA;
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual(
      Object.keys(AssistantStepSchema.shape).sort(),
    );
    expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
    expect(schema.properties.tool.enum).toEqual(['none', ...ASSISTANT_TOOLS]);
    expect(schema.properties.tool.enum).toEqual(AssistantStepSchema.shape.tool.options);

    // Same structure as zod's own conversion, ignoring descriptions and the $schema marker.
    const generated = z.toJSONSchema(AssistantStepSchema) as Record<string, unknown>;
    const stripDescriptions = (value: unknown): unknown =>
      JSON.parse(
        JSON.stringify(value, (key, v: unknown) => (key === 'description' ? undefined : v)),
      );
    const { $schema: _ignored, ...rest } = generated;
    expect(stripDescriptions(schema)).toEqual(stripDescriptions(rest));
  });
});

describe('proposals, messages and conversations', () => {
  it('accepts an edit proposal with a diff', () => {
    expect(AssistantProposalSchema.safeParse(proposal()).success).toBe(true);
  });

  it('accepts a start-session proposal and an applied create', () => {
    expect(
      AssistantProposalSchema.safeParse(
        proposal({
          kind: 'start_session',
          before: null,
          after: null,
          baseUpdatedAt: null,
          diff: null,
          session: { councilId: strategy.id, mode: 'goal', prompt: 'Ship v2' },
        }),
      ).success,
    ).toBe(true);
    expect(
      AssistantProposalSchema.safeParse(
        proposal({
          kind: 'create_council',
          status: 'applied',
          before: null,
          baseUpdatedAt: null,
          diff: diffCouncils(null, strategy),
          result: { councilId: strategy.id },
          decidedAt: now,
        }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ['an unknown status', { status: 'maybe' }],
    ['an unknown kind', { kind: 'rename' }],
    ['an invalid council', { after: { ...strategy, agents: [] } }],
    ['a bad timestamp', { createdAt: 'yesterday' }],
    ['an unknown result key', { result: { councilId: 'x1', extra: 1 } }],
  ])('rejects a proposal with %s', (_, overrides) => {
    expect(AssistantProposalSchema.safeParse({ ...proposal(), ...overrides }).success).toBe(false);
  });

  const message = {
    seq: 1,
    role: 'assistant',
    text: 'Here is the change.',
    createdAt: now,
    proposalId: 'p1',
    trace: [{ tool: 'get_council', ok: true, summary: 'Read Strategy Council' }],
  };

  it('accepts messages and rejects bad roles, seq or trace tools', () => {
    expect(AssistantMessageSchema.safeParse(message).success).toBe(true);
    expect(AssistantMessageSchema.safeParse({ ...message, role: 'system' }).success).toBe(false);
    expect(AssistantMessageSchema.safeParse({ ...message, seq: 0 }).success).toBe(false);
    expect(
      AssistantMessageSchema.safeParse({
        ...message,
        trace: [{ tool: 'none', ok: true, summary: '' }],
      }).success,
    ).toBe(false);
  });

  it('accepts a conversation with messages and proposals', () => {
    expect(
      AssistantConversationSchema.safeParse({
        id: 'c1',
        title: 'New council',
        createdAt: now,
        updatedAt: now,
        messages: [message],
        proposals: [proposal()],
      }).success,
    ).toBe(true);
  });

  it('validates send bodies and responses', () => {
    const body = SendAssistantMessageBodySchema.parse({
      text: '  list councils ',
      context: { route: '/' },
    });
    expect(body.text).toBe('list councils');
    expect(
      SendAssistantMessageBodySchema.safeParse({ text: '   ', context: { route: '/' } }).success,
    ).toBe(false);
    expect(
      SendAssistantMessageBodySchema.safeParse({ text: 'x'.repeat(4001), context: { route: '/' } })
        .success,
    ).toBe(false);
    expect(SendAssistantMessageBodySchema.safeParse({ text: 'hi' }).success).toBe(false);
    expect(
      SendAssistantMessageResponseSchema.safeParse({ messages: [message], proposals: [] }).success,
    ).toBe(true);
    expect(
      AssistantProposalDecisionResponseSchema.safeParse({ proposal: proposal() }).success,
    ).toBe(true);
  });

  it('lists the error codes later phases rely on', () => {
    expect(ASSISTANT_ERROR_CODES).toEqual([
      'PROPOSAL_NOT_FOUND',
      'PROPOSAL_DECIDED',
      'PROPOSAL_STALE',
      'PRESET_READ_ONLY',
      'ASSISTANT_UNAVAILABLE',
      'CONVERSATION_NOT_FOUND',
    ]);
  });
});

describe('conversation body and status', () => {
  it('accepts an empty body or a trimmed title, and rejects blanks and extra keys', () => {
    expect(CreateAssistantConversationBodySchema.parse({})).toEqual({});
    expect(CreateAssistantConversationBodySchema.parse({ title: '  Plans ' })).toEqual({
      title: 'Plans',
    });
    expect(CreateAssistantConversationBodySchema.safeParse({ title: '  ' }).success).toBe(false);
    expect(CreateAssistantConversationBodySchema.safeParse({ name: 'x' }).success).toBe(false);
  });

  it('describes the brain for the UI badge', () => {
    expect(AssistantStatusSchema.parse({ brain: 'rules', provider: 'mock', model: null })).toEqual({
      brain: 'rules',
      provider: 'mock',
      model: null,
    });
    expect(
      AssistantStatusSchema.safeParse({ brain: 'magic', provider: 'x', model: null }).success,
    ).toBe(false);
  });
});
