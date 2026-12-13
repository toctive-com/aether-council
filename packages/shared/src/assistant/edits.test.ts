import { describe, expect, it } from 'vitest';
import { PRESET_COUNCILS } from '../presets/index.js';
import {
  MAX_AGENTS,
  MAX_SUB_AGENTS,
  parseCouncilConfig,
  type CouncilAgent,
  type CouncilConfig,
} from '../schema/council.js';
import { deepFreeze } from '../testing/index.js';
import { buildCouncil, defaultCouncilDescription } from './defaults.js';
import {
  COUNCIL_EDIT_OPS,
  CouncilEditSchema,
  applyCouncilEdits,
  type ApplyCouncilEditsResult,
  type CouncilEdit,
} from './edits.js';
import type { NewMemberInput } from './inputs.js';

const strategy = deepFreeze(structuredClone(PRESET_COUNCILS[0] as CouncilConfig));
const frozenPresets = PRESET_COUNCILS.map((c) => deepFreeze(structuredClone(c)));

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

function smallCouncil(): CouncilConfig {
  const built = buildCouncil({
    name: 'Pair',
    members: [minimalMember('Alpha'), minimalMember('Beta')],
  });
  if (!built.ok) throw new Error(JSON.stringify(built.issues));
  return deepFreeze(built.council);
}

function applied(council: CouncilConfig, edits: CouncilEdit[]) {
  const result = applyCouncilEdits(council, edits);
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.issues)}`);
  expect(parseCouncilConfig(result.council).ok).toBe(true);
  return result;
}

function rejected(result: ApplyCouncilEditsResult) {
  if (result.ok) throw new Error('expected the edits to be rejected');
  return result.issues;
}

function agent(council: CouncilConfig, id: string): CouncilAgent {
  const found = council.agents.find((a) => a.id === id);
  if (!found) throw new Error(`no agent ${id}`);
  return found;
}

describe('CouncilEditSchema', () => {
  it('lists every op', () => {
    expect(COUNCIL_EDIT_OPS).toEqual([
      'rename_council',
      'set_description',
      'set_council_models',
      'set_head',
      'set_web_search',
      'add_member',
      'update_member',
      'remove_member',
      'add_lane',
      'remove_lane',
      'add_sub_agent',
      'update_sub_agent',
      'remove_sub_agent',
      'add_deferral',
      'remove_deferral',
      'set_watches',
    ]);
  });

  it('accepts well-formed edits and trims text', () => {
    const parsed = CouncilEditSchema.parse({ op: 'rename_council', name: '  New name ' });
    expect(parsed).toEqual({ op: 'rename_council', name: 'New name' });
    expect(
      CouncilEditSchema.safeParse({ op: 'add_member', member: minimalMember('Legal') }).success,
    ).toBe(true);
    expect(
      CouncilEditSchema.safeParse({ op: 'set_watches', memberId: 'economics', tags: [] }).success,
    ).toBe(true);
  });

  it.each([
    ['an unknown op', { op: 'explode' }],
    ['a missing field', { op: 'remove_member' }],
    ['an unknown key', { op: 'remove_member', memberId: 'x', force: true }],
    ['empty changes', { op: 'update_member', memberId: 'x', changes: {} }],
    ['a bad colour', { op: 'update_member', memberId: 'x', changes: { color: 'red' } }],
    [
      'a bad kind',
      { op: 'update_sub_agent', memberId: 'x', subAgentId: 'y', changes: { kind: 'x' } },
    ],
    ['too few sub-agents', { op: 'add_member', member: { ...minimalMember('L'), subAgents: [] } }],
    ['an empty reference', { op: 'remove_member', memberId: '  ' }],
  ])('rejects %s', (_, input) => {
    expect(CouncilEditSchema.safeParse(input).success).toBe(false);
  });
});

describe('applyCouncilEdits: general behaviour', () => {
  it('never mutates its input (frozen) and returns a new council', () => {
    const before = JSON.stringify(strategy);
    const result = applied(strategy, [
      { op: 'rename_council', name: 'Renamed' },
      { op: 'remove_member', memberId: 'economics' },
      { op: 'add_member', member: minimalMember('Legal') },
    ]);
    expect(JSON.stringify(strategy)).toBe(before);
    expect(result.council).not.toBe(strategy);
  });

  it('accepts an empty edit list and returns the same content', () => {
    const result = applied(strategy, []);
    expect(result.council).toEqual(strategy);
    expect(result.notes).toEqual([]);
  });

  it('stops at the first failing edit and prefixes its issue paths', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [
        { op: 'rename_council', name: 'Fine' },
        { op: 'remove_member', memberId: 'ghost' },
        { op: 'remove_member', memberId: 'also-ghost' },
      ]),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toBe('edits.1.memberId');
    expect(issues[0]?.message).toContain('No member matches "ghost"');
  });

  it('validates the final council and reports config paths', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [{ op: 'rename_council', name: 'x'.repeat(81) }]),
    );
    expect(issues).toEqual([
      { path: 'name', message: 'Council name must be at most 80 characters' },
    ]);
  });

  it.each(frozenPresets.map((c) => [c.id, c] as const))(
    'applies a full round of edits to the %s preset',
    (_, council) => {
      const [first, second] = council.agents;
      if (!first || !second) throw new Error('preset too small');
      const result = applied(council, [
        { op: 'rename_council', name: `${council.name} (mine)` },
        { op: 'set_description', description: 'Edited by the assistant.' },
        {
          op: 'add_member',
          member: minimalMember('Legal', {
            deferrals: [{ topic: 'Anything technical', to: first.name }],
            watches: [first.scope.in[0]?.tag ?? ''],
          }),
        },
        {
          op: 'update_member',
          memberId: first.name,
          changes: { roleTitle: 'Chief', shape: 'ring' },
        },
        { op: 'add_lane', memberId: first.id, lane: { label: 'Brand new lane' } },
        {
          op: 'add_deferral',
          memberId: second.id,
          topic: 'Contracts and legal exposure',
          to: 'legal',
        },
        { op: 'set_watches', memberId: second.id, tags: ['Legal basics'] },
        { op: 'remove_member', memberId: 'Legal' },
      ]);
      expect(result.council.name).toBe(`${council.name} (mine)`);
      expect(result.council.agents).toHaveLength(council.agents.length);
      expect(result.notes).toEqual([
        `${second.name} no longer defers to Legal on Contracts and legal exposure`,
        `${second.name} no longer watches Legal's "Legal basics" lane`,
      ]);
    },
  );
});

describe('rename_council and set_description', () => {
  it('trims and sets the values', () => {
    const { council } = applied(strategy, [
      { op: 'rename_council', name: '  Board  ' },
      { op: 'set_description', description: ' A board. ' },
    ]);
    expect(council).toMatchObject({ name: 'Board', description: 'A board.' });
  });
});

describe('add_member', () => {
  it('adds a generated member that can defer to and watch existing members', () => {
    const { council } = applied(strategy, [
      {
        op: 'add_member',
        member: minimalMember('Legal', {
          deferrals: [{ topic: 'Pricing', to: 'Economics & Unit Cost' }],
          watches: ['Compliance & policy'],
        }),
      },
    ]);
    const legal = agent(council, 'legal');
    expect(legal.scope.out).toEqual([{ topic: 'Pricing', deferTo: 'economics' }]);
    expect(legal.watches).toEqual(['sec.compliance']);
  });

  it('prefixes member issues with the member path', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [
        {
          op: 'add_member',
          member: minimalMember('Legal', { deferrals: [{ topic: 't', to: 'Nobody' }] }),
        },
      ]),
    );
    expect(issues[0]?.path).toBe('edits.0.member.deferrals.0.to');
  });

  it('rejects a duplicate member name', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [{ op: 'add_member', member: minimalMember('security & RISK') }]),
    );
    expect(issues[0]).toMatchObject({ path: 'edits.0.member.name' });
  });

  it(`grows a council to ${MAX_AGENTS} members and refuses the next`, () => {
    const edits: CouncilEdit[] = Array.from({ length: MAX_AGENTS - 2 }, (_, i) => ({
      op: 'add_member',
      member: minimalMember(`Seat ${i + 1}`),
    }));
    const { council } = applied(smallCouncil(), edits);
    expect(council.agents).toHaveLength(MAX_AGENTS);
    const colors = new Set(council.agents.map((a) => a.color));
    expect(colors.size).toBe(MAX_AGENTS);

    const issues = rejected(
      applyCouncilEdits(council, [{ op: 'add_member', member: minimalMember('One too many') }]),
    );
    expect(issues).toEqual([
      {
        path: 'edits.0.member',
        message: `The council already has ${MAX_AGENTS} members, the maximum; remove one before adding "One too many".`,
      },
    ]);
  });
});

describe('update_member', () => {
  it('updates fields by name reference and keeps the id', () => {
    const { council } = applied(strategy, [
      {
        op: 'update_member',
        memberId: 'SECURITY & risk',
        changes: {
          name: 'Security',
          roleTitle: 'CISO',
          scopeSummary: 'Threats only.',
          color: '#abcdef',
          shape: 'helix',
        },
      },
    ]);
    expect(agent(council, 'security')).toMatchObject({
      name: 'Security',
      roleTitle: 'CISO',
      color: '#abcdef',
      avatar: { shape: 'helix' },
      scope: { summary: 'Threats only.' },
    });
  });

  it('allows a case-only rename of the same member but not a clash with another', () => {
    applied(strategy, [
      { op: 'update_member', memberId: 'security', changes: { name: 'SECURITY & RISK' } },
    ]);
    const issues = rejected(
      applyCouncilEdits(strategy, [
        { op: 'update_member', memberId: 'security', changes: { name: 'economics & unit cost' } },
      ]),
    );
    expect(issues[0]?.path).toBe('edits.0.changes.name');
    expect(issues[0]?.message).toContain('Economics & Unit Cost');
  });

  it('reports an ambiguous name and asks for the id', () => {
    // Edits keep names unique; an ambiguity can only come from an imported council.
    const imported = structuredClone(smallCouncil());
    const [alpha, beta] = imported.agents;
    if (alpha) alpha.name = 'Twin';
    if (beta) beta.name = 'twin';
    const issues = rejected(
      applyCouncilEdits(imported, [{ op: 'remove_member', memberId: 'TWIN' }]),
    );
    expect(issues[0]?.message).toBe(
      '"TWIN" matches several members: Twin (alpha), twin (beta). Use the id instead.',
    );
  });
});

describe('remove_member', () => {
  it('cascades deferrals and watches and reports each one', () => {
    const { council, notes } = applied(strategy, [{ op: 'remove_member', memberId: 'economics' }]);
    expect(council.agents.map((a) => a.id)).not.toContain('economics');
    for (const other of council.agents) {
      expect(other.scope.out.every((r) => r.deferTo !== 'economics')).toBe(true);
      expect(other.watches.every((t) => !t.startsWith('econ.'))).toBe(true);
    }
    expect(notes).toEqual([
      'Architecture & Systems no longer defers to Economics & Unit Cost on Costs, pricing and budgets',
      'Product & Scope no longer defers to Economics & Unit Cost on Pricing models and margins',
      'Execution & Delivery no longer defers to Economics & Unit Cost on Budget and cost trade-offs',
      'Security & Risk no longer defers to Economics & Unit Cost on Cost of security tooling',
      'Architecture & Systems no longer watches Economics & Unit Cost\'s "Resource budget" lane',
      'Product & Scope no longer watches Economics & Unit Cost\'s "Pricing" lane',
      'Devil\'s Advocate no longer watches Economics & Unit Cost\'s "Return on investment" lane',
    ]);
  });

  it(`refuses to go below the minimum`, () => {
    const issues = rejected(
      applyCouncilEdits(smallCouncil(), [{ op: 'remove_member', memberId: 'alpha' }]),
    );
    expect(issues).toEqual([
      {
        path: 'edits.0.memberId',
        message: 'A council needs at least 2 members; add another member before removing Alpha.',
      },
    ]);
  });

  it('can remove a member after adding one to a minimal council', () => {
    const { council } = applied(smallCouncil(), [
      { op: 'add_member', member: minimalMember('Gamma') },
      { op: 'remove_member', memberId: 'alpha' },
    ]);
    expect(council.agents.map((a) => a.id)).toEqual(['beta', 'gamma']);
  });
});

describe('add_lane and remove_lane', () => {
  it('adds a lane with a generated tag and signals', () => {
    const { council } = applied(strategy, [
      { op: 'add_lane', memberId: 'economics', lane: { label: 'Vendor contracts' } },
      { op: 'add_lane', memberId: 'economics', lane: { label: 'Tax', signals: ['VAT', 'tax'] } },
    ]);
    expect(agent(council, 'economics').scope.in.slice(-2)).toEqual([
      {
        tag: 'economics.vendor-contracts',
        label: 'Vendor contracts',
        signals: ['vendor', 'contracts'],
      },
      { tag: 'economics.tax', label: 'Tax', signals: ['vat', 'tax'] },
    ]);
  });

  it('rejects a duplicate lane label', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [
        { op: 'add_lane', memberId: 'economics', lane: { label: 'pricing' } },
      ]),
    );
    expect(issues).toEqual([
      {
        path: 'edits.0.lane.label',
        message: 'Economics & Unit Cost already has a lane "Pricing".',
      },
    ]);
  });

  it('removes a lane by label and cascades to sub-agents and watchers', () => {
    const { council, notes } = applied(strategy, [
      { op: 'remove_lane', memberId: 'economics', tag: 'Pricing' },
    ]);
    const economics = agent(council, 'economics');
    expect(economics.scope.in.map((i) => i.tag)).not.toContain('econ.pricing');
    expect(economics.subAgents.find((s) => s.id === 'unit-economics-modeler')?.scopeTags).toEqual([
      'econ.margins',
    ]);
    expect(agent(council, 'product').watches).not.toContain('econ.pricing');
    expect(notes).toEqual([
      'Unit Economics Modeler no longer covers Economics & Unit Cost\'s "Pricing" lane',
      'Product & Scope no longer watches Economics & Unit Cost\'s "Pricing" lane',
    ]);
  });

  it('refuses to strand a sub-agent with no lanes', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [
        {
          op: 'update_sub_agent',
          memberId: 'economics',
          subAgentId: 'Unit Economics Modeler',
          changes: { lanes: ['econ.pricing'] },
        },
        { op: 'remove_lane', memberId: 'economics', tag: 'econ.pricing' },
      ]),
    );
    expect(issues).toEqual([
      {
        path: 'edits.1.tag',
        message:
          'Removing "Pricing" would leave "Unit Economics Modeler" with no lanes; give it another lane (update_sub_agent) or remove it first.',
      },
    ]);
  });

  it("refuses to remove a member's only lane", () => {
    const issues = rejected(
      applyCouncilEdits(smallCouncil(), [
        { op: 'remove_lane', memberId: 'alpha', tag: 'Alpha basics' },
      ]),
    );
    expect(issues[0]?.message).toBe(
      '"Alpha basics" is Alpha\'s only lane; add another lane before removing it.',
    );
  });

  it('reports an unknown lane with the valid ones', () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [{ op: 'remove_lane', memberId: 'economics', tag: 'Taxes' }]),
    );
    expect(issues[0]?.path).toBe('edits.0.tag');
    expect(issues[0]?.message).toContain('No lane of Economics & Unit Cost matches "Taxes"');
    expect(issues[0]?.message).toContain('Pricing (econ.pricing)');
  });
});

describe('sub-agent ops', () => {
  it('adds a sub-agent covering all lanes by default, with a unique id', () => {
    const { council } = applied(strategy, [
      {
        op: 'add_sub_agent',
        memberId: 'economics',
        subAgent: { name: 'Threat Modeler', task: 'Simulate a price war.' },
      },
    ]);
    const added = agent(council, 'economics').subAgents.at(-1);
    expect(added).toMatchObject({
      id: 'threat-modeler-2',
      name: 'Threat Modeler',
      kind: 'simulation',
      scopeTags: agent(strategy, 'economics').scope.in.map((i) => i.tag),
    });
  });

  it(`refuses a sub-agent beyond ${MAX_SUB_AGENTS}`, () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [
        { op: 'add_sub_agent', memberId: 'economics', subAgent: { name: 'Fourth', task: 'x' } },
        { op: 'add_sub_agent', memberId: 'economics', subAgent: { name: 'Fifth', task: 'x' } },
      ]),
    );
    expect(issues).toEqual([
      {
        path: 'edits.1.subAgent',
        message:
          'Economics & Unit Cost already has 4 sub-agents, the maximum; remove one before adding "Fifth".',
      },
    ]);
  });

  it('rejects a duplicate sub-agent name and unknown lanes', () => {
    expect(
      rejected(
        applyCouncilEdits(strategy, [
          {
            op: 'add_sub_agent',
            memberId: 'economics',
            subAgent: { name: 'cost driver estimator', task: 'x' },
          },
        ]),
      )[0]?.path,
    ).toBe('edits.0.subAgent.name');
    expect(
      rejected(
        applyCouncilEdits(strategy, [
          {
            op: 'add_sub_agent',
            memberId: 'economics',
            subAgent: { name: 'New', task: 'x', lanes: ['Latency'] },
          },
        ]),
      )[0]?.path,
    ).toBe('edits.0.subAgent.lanes.0');
  });

  it('updates a sub-agent by name and keeps its id', () => {
    const { council } = applied(strategy, [
      {
        op: 'update_sub_agent',
        memberId: 'economics',
        subAgentId: 'cost driver estimator',
        changes: {
          name: 'Cost Model',
          task: 'Model costs.',
          kind: 'simulation',
          lanes: ['Return on investment', 'Pricing'],
        },
      },
    ]);
    expect(agent(council, 'economics').subAgents[0]).toEqual({
      id: 'cost-driver-estimator',
      name: 'Cost Model',
      task: 'Model costs.',
      kind: 'simulation',
      scopeTags: ['econ.roi', 'econ.pricing'],
    });
  });

  it('rejects update clashes and unknown sub-agents', () => {
    expect(
      rejected(
        applyCouncilEdits(strategy, [
          {
            op: 'update_sub_agent',
            memberId: 'economics',
            subAgentId: 'cost-driver-estimator',
            changes: { name: 'Unit Economics Modeler' },
          },
        ]),
      )[0]?.path,
    ).toBe('edits.0.changes.name');
    const missing = rejected(
      applyCouncilEdits(strategy, [
        { op: 'remove_sub_agent', memberId: 'economics', subAgentId: 'Threat Modeler' },
      ]),
    );
    expect(missing[0]?.path).toBe('edits.0.subAgentId');
    expect(missing[0]?.message).toContain('No sub-agent of Economics & Unit Cost matches');
  });

  it('removes a sub-agent but not below the minimum', () => {
    const { council } = applied(strategy, [
      { op: 'remove_sub_agent', memberId: 'economics', subAgentId: 'budget-sensitivity-checker' },
    ]);
    expect(agent(council, 'economics').subAgents).toHaveLength(2);
    const issues = rejected(
      applyCouncilEdits(council, [
        { op: 'remove_sub_agent', memberId: 'economics', subAgentId: 'Cost Driver Estimator' },
      ]),
    );
    expect(issues).toEqual([
      {
        path: 'edits.0.subAgentId',
        message:
          'Economics & Unit Cost needs at least 2 sub-agents; add another before removing "Cost Driver Estimator".',
      },
    ]);
  });
});

describe('models', () => {
  it('sets and clears council, member and sub-agent models', () => {
    const council = smallCouncil();
    const alpha = council.agents[0]!;
    const set = applied(council, [
      { op: 'set_council_models', models: { member: 'anthropic/claude-haiku-5.5' } },
      { op: 'set_council_models', models: { subAgent: 'google/gemini-3.8-flash' } },
      { op: 'update_member', memberId: 'Alpha', changes: { model: ' openai/gpt-5.5-mini ' } },
      {
        op: 'update_sub_agent',
        memberId: 'Alpha',
        subAgentId: 'Alpha checker',
        changes: { model: 'vendor/tiny' },
      },
    ]).council;
    expect(set.models).toEqual({
      member: 'anthropic/claude-haiku-5.5',
      subAgent: 'google/gemini-3.8-flash',
    });
    expect(agent(set, alpha.id).model).toBe('openai/gpt-5.5-mini');
    expect(agent(set, alpha.id).subAgents[0]!.model).toBe('vendor/tiny');

    const cleared = applied(set, [
      { op: 'set_council_models', models: { member: null, subAgent: null } },
      { op: 'update_member', memberId: 'Alpha', changes: { model: null } },
      {
        op: 'update_sub_agent',
        memberId: 'Alpha',
        subAgentId: 'Alpha checker',
        changes: { model: null },
      },
    ]).council;
    expect('models' in cleared).toBe(false);
    expect('model' in agent(cleared, alpha.id)).toBe(false);
    expect('model' in agent(cleared, alpha.id).subAgents[0]!).toBe(false);
  });

  it('rejects malformed model ids and an empty model change', () => {
    expect(
      CouncilEditSchema.safeParse({ op: 'set_council_models', models: { member: 'bad id!' } })
        .success,
    ).toBe(false);
    expect(CouncilEditSchema.safeParse({ op: 'set_council_models', models: {} }).success).toBe(
      false,
    );
  });
});

describe('Head of Council', () => {
  it('sets and resets its name, instructions and model', () => {
    const council = smallCouncil();
    const set = applied(council, [
      {
        op: 'set_head',
        head: {
          name: ' Chief of Staff ',
          instructions: 'Push for a decision.',
          model: 'vendor/head',
        },
      },
    ]).council;
    expect(set.head).toEqual({
      name: 'Chief of Staff',
      instructions: 'Push for a decision.',
      model: 'vendor/head',
    });
    const renamedOnly = applied(set, [
      { op: 'set_head', head: { name: null, model: null } },
    ]).council;
    expect(renamedOnly.head).toEqual({ instructions: 'Push for a decision.' });
    const reset = applied(renamedOnly, [{ op: 'set_head', head: { instructions: null } }]).council;
    expect('head' in reset).toBe(false);
  });

  it('turns web search on for sub-agents or everyone, and off again', () => {
    const council = smallCouncil();
    const subs = applied(council, [{ op: 'set_web_search', search: 'sub_agents' }]).council;
    expect(subs.web).toEqual({ search: 'sub_agents' });
    const all = applied(subs, [{ op: 'set_web_search', search: 'everyone' }]).council;
    expect(all.web).toEqual({ search: 'everyone' });
    const off = applied(all, [{ op: 'set_web_search', search: 'off' }]).council;
    expect('web' in off).toBe(false);
    expect(CouncilEditSchema.safeParse({ op: 'set_web_search', search: 'always' }).success).toBe(
      false,
    );
  });

  it('rejects an empty change or an empty name', () => {
    expect(CouncilEditSchema.safeParse({ op: 'set_head', head: {} }).success).toBe(false);
    expect(CouncilEditSchema.safeParse({ op: 'set_head', head: { name: ' ' } }).success).toBe(
      false,
    );
  });
});

describe('deferrals and watches', () => {
  it('adds a deferral by member name', () => {
    const { council } = applied(strategy, [
      { op: 'add_deferral', memberId: 'contrarian', topic: 'Encryption', to: 'Security & Risk' },
    ]);
    expect(agent(council, 'contrarian').scope.out.at(-1)).toEqual({
      topic: 'Encryption',
      deferTo: 'security',
    });
  });

  it('re-targets an existing topic and notes it, but rejects an identical one', () => {
    const { council, notes } = applied(strategy, [
      {
        op: 'add_deferral',
        memberId: 'architecture',
        topic: 'costs, PRICING and budgets',
        to: 'product',
      },
    ]);
    expect(agent(council, 'architecture').scope.out[0]).toEqual({
      topic: 'Costs, pricing and budgets',
      deferTo: 'product',
    });
    expect(notes).toEqual([
      'Architecture & Systems now defers to Product & Scope on Costs, pricing and budgets (was Economics & Unit Cost)',
    ]);
    const issues = rejected(
      applyCouncilEdits(strategy, [
        {
          op: 'add_deferral',
          memberId: 'architecture',
          topic: 'Costs, pricing and budgets',
          to: 'economics',
        },
      ]),
    );
    expect(issues[0]?.path).toBe('edits.0.topic');
  });

  it('rejects self-deferral and unknown targets', () => {
    expect(
      rejected(
        applyCouncilEdits(strategy, [
          {
            op: 'add_deferral',
            memberId: 'economics',
            topic: 'Money',
            to: 'Economics & Unit Cost',
          },
        ]),
      )[0],
    ).toEqual({
      path: 'edits.0.to',
      message: 'Economics & Unit Cost cannot defer to itself; name the member who owns the topic.',
    });
    expect(
      rejected(
        applyCouncilEdits(strategy, [
          { op: 'add_deferral', memberId: 'economics', topic: 'Law', to: 'Legal' },
        ]),
      )[0]?.path,
    ).toBe('edits.0.to');
  });

  it('removes a deferral by case-insensitive topic', () => {
    const { council } = applied(strategy, [
      { op: 'remove_deferral', memberId: 'architecture', topic: 'COSTS, pricing and budgets' },
    ]);
    expect(agent(council, 'architecture').scope.out.map((r) => r.deferTo)).not.toContain(
      'economics',
    );
    const issues = rejected(
      applyCouncilEdits(strategy, [
        { op: 'remove_deferral', memberId: 'architecture', topic: 'Weather' },
      ]),
    );
    expect(issues[0]?.message).toContain(
      'has no deferral on "Weather". Its deferrals: "Costs, pricing and budgets"',
    );
  });

  it('sets, dedupes and clears watches by tag or label', () => {
    const { council } = applied(strategy, [
      { op: 'set_watches', memberId: 'contrarian', tags: ['Latency', 'arch.latency', 'econ.roi'] },
    ]);
    expect(agent(council, 'contrarian').watches).toEqual(['arch.latency', 'econ.roi']);
    const cleared = applied(strategy, [{ op: 'set_watches', memberId: 'contrarian', tags: [] }]);
    expect(agent(cleared.council, 'contrarian').watches).toEqual([]);
  });

  it("rejects watching one's own lane or an unknown lane", () => {
    const issues = rejected(
      applyCouncilEdits(strategy, [
        { op: 'set_watches', memberId: 'economics', tags: ['Pricing', 'Weather'] },
      ]),
    );
    expect(issues.map((i) => i.path)).toEqual(['edits.0.tags.0', 'edits.0.tags.1']);
    expect(issues[0]?.message).toContain('cannot watch its own lane "Pricing"');
  });
});

describe('generated descriptions', () => {
  const NOTE = 'The generated description now matches the new name and members';

  function trio(description?: string): CouncilConfig {
    const built = buildCouncil({
      name: 'Legal Desk',
      ...(description === undefined ? {} : { description }),
      members: [minimalMember('Contracts'), minimalMember('Privacy'), minimalMember('Litigation')],
    });
    if (!built.ok) throw new Error(JSON.stringify(built.issues));
    return deepFreeze(built.council);
  }

  it('starts from the roster-based default', () => {
    expect(trio().description).toBe(
      defaultCouncilDescription('Legal Desk', [
        { name: 'Contracts' },
        { name: 'Privacy' },
        { name: 'Litigation' },
      ]),
    );
    expect(trio().description).toBe(
      'Legal Desk: a council of 3 members — Contracts, Privacy, Litigation.',
    );
  });

  it.each<[string, CouncilEdit[], string]>([
    [
      'add_member',
      [{ op: 'add_member', member: minimalMember('Compliance') }],
      'Legal Desk: a council of 4 members — Contracts, Privacy, Litigation, Compliance.',
    ],
    [
      'remove_member',
      [{ op: 'remove_member', memberId: 'Privacy' }],
      'Legal Desk: a council of 2 members — Contracts, Litigation.',
    ],
    [
      'update_member (name)',
      [{ op: 'update_member', memberId: 'privacy', changes: { name: 'Data Protection' } }],
      'Legal Desk: a council of 3 members — Contracts, Data Protection, Litigation.',
    ],
    [
      'rename_council',
      [{ op: 'rename_council', name: 'Counsel' }],
      'Counsel: a council of 3 members — Contracts, Privacy, Litigation.',
    ],
  ])('regenerates it after %s and notes it', (_, edits, expected) => {
    const result = applied(trio(), edits);
    expect(result.council.description).toBe(expected);
    expect(result.notes).toContain(NOTE);
  });

  it('leaves it alone, without a note, when names and roster are unchanged', () => {
    const result = applied(trio(), [
      { op: 'update_member', memberId: 'privacy', changes: { roleTitle: 'DPO' } },
      { op: 'add_lane', memberId: 'privacy', lane: { label: 'Cookies' } },
    ]);
    expect(result.council.description).toBe(trio().description);
    expect(result.notes).not.toContain(NOTE);
  });

  it('never touches a description someone wrote', () => {
    const council = trio('Our in-house legal review desk.');
    const result = applied(council, [{ op: 'add_member', member: minimalMember('Compliance') }]);
    expect(result.council.description).toBe('Our in-house legal review desk.');
    expect(result.notes).not.toContain(NOTE);
  });

  it('keeps a description set by the same edits', () => {
    const result = applied(trio(), [
      { op: 'add_member', member: minimalMember('Compliance') },
      { op: 'set_description', description: 'Now with compliance.' },
    ]);
    expect(result.council.description).toBe('Now with compliance.');
    expect(result.notes).not.toContain(NOTE);
  });
});
