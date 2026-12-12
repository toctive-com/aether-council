import { describe, expect, it } from 'vitest';
import { PRESET_COUNCILS } from '../presets/index.js';
import {
  AVATAR_SHAPES,
  MAX_AGENTS,
  parseCouncilConfig,
  type CouncilConfig,
} from '../schema/council.js';
import { AgentIdSchema, ScopeTagSchema } from '../schema/ids.js';
import { deepFreeze } from '../testing/index.js';
import {
  MEMBER_PALETTE,
  buildCouncil,
  buildMember,
  buildSubAgent,
  defaultSignals,
  inferSubAgentKind,
  laneTag,
  normalizeSignals,
  pickColor,
  pickShape,
  slugId,
} from './defaults.js';
import { NewCouncilInputSchema, type NewMemberInput } from './inputs.js';
import { listForHumans, resolveReference } from './resolve.js';

const strategy = deepFreeze(structuredClone(PRESET_COUNCILS[0] as CouncilConfig));

/** The smallest valid member input: one lane, two sub-agents, nothing else. */
function minimalMember(name: string, extra: Partial<NewMemberInput> = {}): NewMemberInput {
  return {
    name,
    roleTitle: `${name} lead`,
    scopeSummary: `Everything about ${name}.`,
    lanes: [{ label: `${name} basics` }],
    subAgents: [
      { name: `${name} checker`, task: 'Check the basics.' },
      { name: `${name} drafter`, task: 'Draft the basics.' },
    ],
    ...extra,
  };
}

function expectOk<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

function expectIssues<T extends { ok: boolean }>(result: T) {
  if (result.ok) throw new Error('expected issues');
  return (result as unknown as { issues: { path: string; message: string }[] }).issues;
}

describe('slugId', () => {
  it('kebab-cases display text', () => {
    expect(slugId('Product & Scope', new Set())).toBe('product-scope');
    expect(slugId('  Économie  Générale ', new Set())).toBe('economie-generale');
  });

  it('adds -2, -3 … for taken ids', () => {
    expect(slugId('Legal', new Set(['legal']))).toBe('legal-2');
    expect(slugId('Legal', new Set(['legal', 'legal-2']))).toBe('legal-3');
  });

  it('never returns a reserved id', () => {
    expect(slugId('All', new Set())).toBe('all-2');
  });

  it('pads text that is too short, empty or starts with a digit', () => {
    expect(slugId('A', new Set(), 'member')).toBe('a-member');
    expect(slugId('!!!', new Set(), 'member')).toBe('member');
    expect(slugId('42 things', new Set(), 'member')).toBe('member-42-things');
  });

  it('stays within 48 characters, including the uniqueness suffix', () => {
    const long = 'Very long member name that keeps going and going forever';
    const first = slugId(long, new Set());
    const second = slugId(long, new Set([first]));
    for (const id of [first, second]) {
      expect(id.length).toBeLessThanOrEqual(48);
      expect(AgentIdSchema.safeParse(id).success).toBe(true);
    }
    expect(second.endsWith('-2')).toBe(true);
  });
});

describe('laneTag', () => {
  it('uses the first segment of the member id as the domain', () => {
    expect(laneTag('product-scope', 'Data privacy', new Set())).toBe('product.data-privacy');
  });

  it('is unique and always valid', () => {
    const taken = new Set(['legal.contracts']);
    expect(laneTag('legal', 'Contracts', taken)).toBe('legal.contracts-2');
    expect(laneTag('legal', '123', new Set())).toBe('legal.lane-123');
    expect(laneTag('legal', '???', new Set())).toBe('legal.lane');
    const long = laneTag('averyveryverylongdomain', 'x'.repeat(100), new Set());
    expect(ScopeTagSchema.safeParse(long).success).toBe(true);
  });
});

describe('signals', () => {
  it('derives distinct lowercase words, dropping stopwords', () => {
    expect(defaultSignals('Pricing and Unit Economics')).toEqual(['pricing', 'unit', 'economics']);
    expect(defaultSignals('Risk, risk & RISK')).toEqual(['risk']);
  });

  it('always returns at least one signal', () => {
    expect(defaultSignals('Of the')).toEqual(['of', 'the']);
    expect(defaultSignals('X')).toEqual(['general']);
  });

  it('normalises provided signals', () => {
    expect(normalizeSignals([' Latency ', 'latency', 'p', 'P99'])).toEqual(['latency', 'p99']);
  });
});

describe('colours and silhouettes', () => {
  it('offers at least 16 distinct palette colours', () => {
    expect(new Set(MEMBER_PALETTE).size).toBeGreaterThanOrEqual(16);
  });

  it('picks the first unused palette colour, case-insensitively', () => {
    expect(pickColor([])).toBe(MEMBER_PALETTE[0]);
    expect(pickColor([MEMBER_PALETTE[0].toUpperCase()])).toBe(MEMBER_PALETTE[1]);
  });

  it('falls back to a deterministic hue rotation past the palette', () => {
    const used: string[] = [...MEMBER_PALETTE];
    for (let i = 0; i < 40; i += 1) {
      const color = pickColor(used);
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(used).not.toContain(color);
      used.push(color);
    }
    expect(pickColor([...MEMBER_PALETTE])).toBe(pickColor([...MEMBER_PALETTE]));
  });

  it('picks the least-used silhouette', () => {
    expect(pickShape([])).toBe('obelisk');
    expect(pickShape(['obelisk', 'orb'])).toBe('prism');
    expect(pickShape([...AVATAR_SHAPES, 'obelisk'])).toBe('orb');
  });
});

describe('inferSubAgentKind', () => {
  it.each([
    ['Load Simulator', 'Run it.', 'simulation'],
    ['Cost Estimator', 'Size it.', 'estimate'],
    ['Spec Writer', 'Put it on paper.', 'draft'],
    ['Reviewer', 'Look at it.', 'check'],
    ['Helper', 'Forecast demand next year.', 'estimate'],
    ['Helper', 'Does things.', 'check'],
  ] as const)('%s / %s → %s', (name, task, kind) => {
    expect(inferSubAgentKind(name, task)).toBe(kind);
  });
});

describe('resolveReference', () => {
  const items = [
    { id: 'legal', name: 'Legal' },
    { id: 'ops', name: 'Twin' },
    { id: 'ops-2', name: 'twin' },
  ];
  const keys = {
    id: (i: (typeof items)[number]) => i.id,
    name: (i: (typeof items)[number]) => i.name,
    noun: 'member',
  };

  it('matches ids exactly, then case-insensitively, then names', () => {
    expect(resolveReference(items, 'legal', keys)).toMatchObject({
      ok: true,
      value: { id: 'legal' },
    });
    expect(resolveReference(items, 'OPS-2', keys)).toMatchObject({
      ok: true,
      value: { id: 'ops-2' },
    });
    expect(resolveReference(items, ' LEGAL ', keys)).toMatchObject({
      ok: true,
      value: { id: 'legal' },
    });
  });

  it('reports ambiguity instead of guessing', () => {
    const result = resolveReference(items, 'TWIN', keys);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('matches several members');
      expect(result.message).toContain('Twin (ops)');
      expect(result.message).toContain('Use the id');
    }
  });

  it('lists valid choices on a miss', () => {
    const result = resolveReference(items, 'Finance', keys);
    expect(result).toEqual({
      ok: false,
      message:
        'No member matches "Finance". Valid members: Legal (legal), Twin (ops), twin (ops-2).',
    });
    expect(resolveReference([], 'x', keys)).toEqual({
      ok: false,
      message: 'There is no member to match "x".',
    });
  });

  it('bounds long lists', () => {
    expect(listForHumans(['a', 'b', 'c'], 2)).toBe('a, b and 1 more');
    expect(listForHumans([])).toBe('none');
  });
});

describe('buildMember', () => {
  it('builds a valid member with generated defaults against an existing council', () => {
    const { member } = expectOk(buildMember(minimalMember('Legal'), strategy));
    expect(member.id).toBe('legal');
    expect(member.scope.in).toEqual([
      { tag: 'legal.legal-basics', label: 'Legal basics', signals: ['legal', 'basics'] },
    ]);
    expect(member.subAgents.map((s) => [s.id, s.kind, s.scopeTags])).toEqual([
      ['legal-checker', 'check', ['legal.legal-basics']],
      ['legal-drafter', 'draft', ['legal.legal-basics']],
    ]);
    expect(strategy.agents.map((a) => a.color)).not.toContain(member.color);
    expect(member.scope.out).toEqual([]);
    expect(member.watches).toEqual([]);
    const council = { ...strategy, agents: [...strategy.agents, member] };
    expect(parseCouncilConfig(council).ok).toBe(true);
  });

  it('keeps explicit id, colour, shape and signals', () => {
    const { member } = expectOk(
      buildMember(
        minimalMember('Legal', {
          id: 'counsel',
          color: '#123456',
          shape: 'ring',
          lanes: [{ label: 'Contracts', signals: ['Contract', 'NDA'] }],
        }),
        strategy,
      ),
    );
    expect(member).toMatchObject({ id: 'counsel', color: '#123456', avatar: { shape: 'ring' } });
    expect(member.scope.in[0]).toEqual({
      tag: 'counsel.contracts',
      label: 'Contracts',
      signals: ['contract', 'nda'],
    });
  });

  it('resolves sub-agent lanes, deferrals and watches by name, label or id', () => {
    const { member } = expectOk(
      buildMember(
        minimalMember('Legal', {
          lanes: [{ label: 'Contracts' }, { label: 'Compliance' }],
          subAgents: [
            { name: 'Contract Reader', task: 'Read contracts.', lanes: ['contracts'] },
            {
              name: 'Compliance Mapper',
              task: 'Map rules.',
              lanes: ['legal.compliance', 'CONTRACTS'],
            },
          ],
          deferrals: [
            { topic: 'Pricing', to: 'economics' },
            { topic: 'Delivery dates', to: 'execution & delivery' },
          ],
          watches: ['sec.data-privacy', 'margins & UNIT economics'],
        }),
        strategy,
      ),
    );
    expect(member.subAgents.map((s) => s.scopeTags)).toEqual([
      ['legal.contracts'],
      ['legal.compliance', 'legal.contracts'],
    ]);
    expect(member.scope.out).toEqual([
      { topic: 'Pricing', deferTo: 'economics' },
      { topic: 'Delivery dates', deferTo: 'execution' },
    ]);
    expect(member.watches).toEqual(['sec.data-privacy', 'econ.margins']);
  });

  it('rejects taken or reserved ids and duplicate names', () => {
    expect(
      expectIssues(buildMember(minimalMember('Legal', { id: 'economics' }), strategy)),
    ).toEqual([
      { path: 'id', message: 'The id "economics" is already used by another member or sub-agent.' },
    ]);
    expect(
      expectIssues(buildMember(minimalMember('Legal', { id: 'all' }), strategy))[0]?.message,
    ).toContain('reserved');
    expect(
      expectIssues(buildMember(minimalMember('economics & unit COST'), strategy))[0],
    ).toMatchObject({
      path: 'name',
    });
  });

  it('avoids sub-agent ids that collide with existing agent or sub-agent ids', () => {
    const { member } = expectOk(
      buildMember(
        minimalMember('Legal', {
          subAgents: [
            { name: 'Economics', task: 'Clash with an agent id.' },
            { name: 'Latency Bottleneck Analyst', task: 'Clash with a sub-agent id.' },
          ],
        }),
        strategy,
      ),
    );
    expect(member.subAgents.map((s) => s.id)).toEqual([
      'economics-2',
      'latency-bottleneck-analyst-2',
    ]);
  });

  it('reports unknown lanes, self-deferral, unknown members and own-lane watches with paths', () => {
    const issues = expectIssues(
      buildMember(
        minimalMember('Legal', {
          subAgents: [
            { name: 'A1', task: 'x', lanes: ['nope'] },
            { name: 'A2', task: 'y' },
          ],
          deferrals: [
            { topic: 'Self', to: 'legal' },
            { topic: 'Ghost', to: 'Ghost' },
            { topic: 'self', to: 'economics' },
          ],
          watches: ['Legal basics', 'nowhere.lane'],
        }),
        strategy,
      ),
    );
    expect(issues.map((i) => i.path)).toEqual([
      'subAgents.0.lanes.0',
      'deferrals.0.to',
      'deferrals.1.to',
      'deferrals.2.topic',
      'watches.0',
      'watches.1',
    ]);
    expect(issues[0]?.message).toContain('No lane of Legal matches "nope"');
    expect(issues[1]?.message).toBe(
      'Legal cannot defer to itself; name the member who owns the topic.',
    );
    expect(issues[2]?.message).toContain('Valid members: Architecture & Systems (architecture)');
    expect(issues[4]?.message).toContain('cannot watch its own lane');
    expect(issues[5]?.message).toContain('No lane of the other members matches "nowhere.lane"');
  });

  it('validates field limits of the built member', () => {
    const issues = expectIssues(
      buildMember(minimalMember('Legal', { roleTitle: 'x'.repeat(81) }), strategy),
    );
    expect(issues[0]?.path).toBe('roleTitle');
  });
});

describe('buildSubAgent', () => {
  it('builds a sub-agent with a council-wide unique id', () => {
    const economics = strategy.agents.find((a) => a.id === 'economics');
    if (!economics) throw new Error('missing economics');
    const { subAgent } = expectOk(
      buildSubAgent({ name: 'Economics', task: 'Estimate the price.' }, economics, strategy),
    );
    expect(subAgent.id).toBe('economics-2');
    expect(subAgent.kind).toBe('estimate');
    expect(subAgent.scopeTags).toEqual(economics.scope.in.map((i) => i.tag));
  });
});

describe('buildCouncil', () => {
  it('builds a valid council whose deferrals and watches reference members declared later', () => {
    const result = expectOk(
      buildCouncil({
        name: 'Launch Review',
        members: [
          minimalMember('Legal', {
            deferrals: [{ topic: 'Budgets', to: 'finance' }],
            watches: ['Finance basics'],
          }),
          minimalMember('Finance', { watches: ['legal.legal-basics'] }),
        ],
      }),
    );
    expect(result.council).toMatchObject({
      schemaVersion: 1,
      id: 'launch-review',
      name: 'Launch Review',
      description: 'Launch Review: a council of 2 members — Legal, Finance.',
    });
    expect(result.council.agents[0]?.scope.out).toEqual([{ topic: 'Budgets', deferTo: 'finance' }]);
    expect(result.council.agents[0]?.watches).toEqual(['finance.finance-basics']);
    expect(result.council.agents[1]?.watches).toEqual(['legal.legal-basics']);
  });

  it('keeps an explicit id and description', () => {
    const result = expectOk(
      buildCouncil({
        name: 'X',
        id: 'custom-id',
        description: 'Mine.',
        members: [minimalMember('A1'), minimalMember('B1')],
      }),
    );
    expect(result.council).toMatchObject({ id: 'custom-id', description: 'Mine.' });
  });

  it('builds a 64-member council from minimal inputs with unique ids, tags, colours and balanced shapes', () => {
    const members = Array.from({ length: MAX_AGENTS }, (_, i) => minimalMember(`Seat ${i + 1}`));
    const input = NewCouncilInputSchema.parse({ name: 'Grand Assembly', members });
    const { council } = expectOk(buildCouncil(input));
    expect(parseCouncilConfig(council).ok).toBe(true);
    expect(council.agents).toHaveLength(MAX_AGENTS);
    expect(council.description.length).toBeLessThanOrEqual(400);

    const ids = council.agents.flatMap((a) => [a.id, ...a.subAgents.map((s) => s.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    const tags = council.agents.flatMap((a) => a.scope.in.map((i) => i.tag));
    expect(new Set(tags).size).toBe(tags.length);
    const colors = council.agents.map((a) => a.color.toLowerCase());
    expect(new Set(colors).size).toBe(colors.length);
    const perShape = AVATAR_SHAPES.map(
      (shape) => council.agents.filter((a) => a.avatar.shape === shape).length,
    );
    expect(Math.max(...perShape) - Math.min(...perShape)).toBeLessThanOrEqual(1);
  });

  it('is deterministic', () => {
    const input = { name: 'Twice', members: [minimalMember('A1'), minimalMember('B1')] };
    expect(buildCouncil(input)).toEqual(buildCouncil(input));
  });

  it('rejects duplicate display names', () => {
    const issues = expectIssues(
      buildCouncil({ name: 'Dupes', members: [minimalMember('Legal'), minimalMember('legal')] }),
    );
    expect(issues).toEqual([
      {
        path: 'members.1.name',
        message: '"legal" is the same name as member 1; names must be unique.',
      },
    ]);
  });

  it('keeps generated ids clear of ids given explicitly later in the input', () => {
    const { council } = expectOk(
      buildCouncil({
        name: 'Explicit',
        members: [minimalMember('Legal'), minimalMember('Counsel', { id: 'legal' })],
      }),
    );
    expect(council.agents.map((a) => a.id)).toEqual(['legal-2', 'legal']);
  });

  it('separates near-identical names into unique ids', () => {
    const { council } = expectOk(
      buildCouncil({ name: 'Near', members: [minimalMember('Legal!'), minimalMember('Legal?')] }),
    );
    expect(council.agents.map((a) => a.id)).toEqual(['legal', 'legal-2']);
    expect(council.agents.map((a) => a.scope.in[0]?.tag)).toEqual([
      'legal.legal-basics',
      'legal.legal-basics-2',
    ]);
  });

  it('reports member issues with input paths', () => {
    const issues = expectIssues(
      buildCouncil({
        name: 'Broken',
        members: [
          minimalMember('A1', { deferrals: [{ topic: 't', to: 'nobody' }] }),
          minimalMember('B1'),
        ],
      }),
    );
    expect(issues[0]?.path).toBe('members.0.deferrals.0.to');
  });

  it('rejects explicit ids that clash inside the input', () => {
    const issues = expectIssues(
      buildCouncil({
        name: 'Clash',
        members: [minimalMember('A1', { id: 'same' }), minimalMember('B1', { id: 'same' })],
      }),
    );
    expect(issues).toEqual([
      {
        path: 'members.1.id',
        message: 'The id "same" is already used by another member or sub-agent.',
      },
    ]);
  });
});
