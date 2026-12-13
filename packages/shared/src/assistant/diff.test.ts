import { describe, expect, it } from 'vitest';
import { PRESET_COUNCILS } from '../presets/index.js';
import type { CouncilConfig } from '../schema/council.js';
import { deepFreeze } from '../testing/index.js';
import { CouncilDiffSchema, diffCouncils, isEmptyDiff } from './diff.js';
import { applyCouncilEdits, type CouncilEdit } from './edits.js';

const strategy = deepFreeze(structuredClone(PRESET_COUNCILS[0] as CouncilConfig));

function edited(edits: CouncilEdit[]): CouncilConfig {
  const result = applyCouncilEdits(strategy, edits);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.council;
}

const legal = {
  name: 'Legal',
  roleTitle: 'Counsel',
  scopeSummary: 'Contracts and liability.',
  lanes: [{ label: 'Contracts' }],
  subAgents: [
    { name: 'Contract Reader', task: 'Read contracts.' },
    { name: 'Liability Checker', task: 'Check liability.' },
  ],
  deferrals: [{ topic: 'Pricing', to: 'economics' }],
};

describe('diffCouncils', () => {
  it('describes a creation as every member added', () => {
    const diff = diffCouncils(null, strategy);
    expect(diff.kind).toBe('create');
    expect(diff.councilId).toBe('strategy-council');
    expect(diff.fields).toEqual([
      { field: 'name', before: null, after: 'Strategy Council' },
      { field: 'description', before: null, after: strategy.description },
    ]);
    expect(diff.membersAdded.map((m) => m.id)).toEqual(strategy.agents.map((a) => a.id));
    expect(diff.membersAdded[0]).toEqual({
      id: 'architecture',
      name: 'Architecture & Systems',
      roleTitle: 'Systems Architect',
      color: '#4f8cff',
      shape: 'obelisk',
    });
    expect(diff.membersRemoved).toEqual([]);
    expect(diff.membersChanged).toEqual([]);
    expect(CouncilDiffSchema.parse(diff)).toEqual(diff);
  });

  it('describes a deletion as every member removed', () => {
    const diff = diffCouncils(strategy, null);
    expect(diff.kind).toBe('delete');
    expect(diff.fields[0]).toEqual({ field: 'name', before: 'Strategy Council', after: null });
    expect(diff.membersRemoved).toHaveLength(strategy.agents.length);
    expect(diff.membersAdded).toEqual([]);
  });

  it('throws when given nothing to compare', () => {
    expect(() => diffCouncils(null, null)).toThrow('at least one council');
  });

  it('is empty for identical councils, regardless of member order', () => {
    expect(isEmptyDiff(diffCouncils(strategy, strategy))).toBe(true);
    const reordered = { ...strategy, agents: [...strategy.agents].reverse() };
    expect(isEmptyDiff(diffCouncils(strategy, reordered))).toBe(true);
    expect(isEmptyDiff(diffCouncils(null, strategy))).toBe(false);
  });

  it("reports the Head of Council's settings as council fields", () => {
    const after = edited([
      { op: 'set_head', head: { name: 'Chief of Staff', model: 'vendor/head' } },
    ]);
    expect(diffCouncils(strategy, after).fields).toEqual([
      { field: 'headName', before: null, after: 'Chief of Staff' },
      { field: 'headModel', before: null, after: 'vendor/head' },
    ]);
  });

  it('reports the web search setting as a council field (null when off)', () => {
    const on = edited([{ op: 'set_web_search', search: 'everyone' }]);
    expect(diffCouncils(strategy, on).fields).toEqual([
      { field: 'webSearch', before: null, after: 'Sub-agents and members search' },
    ]);
    expect(diffCouncils(on, strategy).fields).toEqual([
      { field: 'webSearch', before: 'Sub-agents and members search', after: null },
    ]);
  });

  it('reports council fields, added members and the cascade of a removal', () => {
    const after = edited([
      { op: 'rename_council', name: 'Board' },
      { op: 'add_member', member: legal },
      { op: 'remove_member', memberId: 'economics' },
    ]);
    const diff = diffCouncils(strategy, after);
    expect(diff.kind).toBe('edit');
    expect(diff.fields).toEqual([{ field: 'name', before: 'Strategy Council', after: 'Board' }]);
    expect(diff.membersAdded.map((m) => m.id)).toEqual(['legal']);
    expect(diff.membersRemoved.map((m) => m.id)).toEqual(['economics']);

    const architecture = diff.membersChanged.find((m) => m.id === 'architecture');
    expect(architecture?.deferralsRemoved).toEqual([
      {
        topic: 'Costs, pricing and budgets',
        deferTo: 'economics',
        deferToName: 'Economics & Unit Cost',
      },
    ]);
    expect(architecture?.watchesRemoved).toEqual([
      { tag: 'econ.resource-budget', ownerId: 'economics', label: 'Resource budget' },
    ]);
    // Legal deferred to economics, which was then removed: the cascade is in the notes,
    // and Legal itself appears as added (without the deferral), not as changed.
    expect(diff.membersChanged.map((m) => m.id)).not.toContain('legal');
    expect(CouncilDiffSchema.parse(diff)).toEqual(diff);
  });

  it('reports member field, lane, sub-agent, deferral and watch changes', () => {
    const after = edited([
      {
        op: 'update_member',
        memberId: 'economics',
        changes: { roleTitle: 'CFO', color: '#ABCDEF', shape: 'ring' },
      },
      { op: 'add_lane', memberId: 'economics', lane: { label: 'Tax' } },
      { op: 'remove_lane', memberId: 'economics', tag: 'econ.pricing' },
      {
        op: 'add_sub_agent',
        memberId: 'economics',
        subAgent: { name: 'Tax Checker', task: 'Check tax.', lanes: ['Tax'] },
      },
      {
        op: 'update_sub_agent',
        memberId: 'economics',
        subAgentId: 'cost-driver-estimator',
        changes: { task: 'Estimate every cost.', kind: 'check' },
      },
      { op: 'remove_sub_agent', memberId: 'economics', subAgentId: 'budget-sensitivity-checker' },
      { op: 'add_deferral', memberId: 'economics', topic: 'Data retention', to: 'security' },
      { op: 'remove_deferral', memberId: 'economics', topic: 'Technical feasibility' },
      { op: 'set_watches', memberId: 'economics', tags: ['arch.scalability', 'Latency'] },
    ]);
    const diff = diffCouncils(strategy, after);
    const economics = diff.membersChanged.find((m) => m.id === 'economics');
    expect(economics?.fields).toEqual([
      { field: 'roleTitle', before: 'Economist', after: 'CFO' },
      { field: 'color', before: '#c792ea', after: '#abcdef' },
      { field: 'shape', before: 'crown', after: 'ring' },
    ]);
    expect(economics?.lanesAdded).toEqual([{ tag: 'economics.tax', label: 'Tax' }]);
    expect(economics?.lanesRemoved).toEqual([{ tag: 'econ.pricing', label: 'Pricing' }]);
    expect(economics?.subAgentsAdded).toEqual([
      { id: 'tax-checker', name: 'Tax Checker', kind: 'check', scopeTags: ['economics.tax'] },
    ]);
    expect(economics?.subAgentsRemoved.map((s) => s.id)).toEqual(['budget-sensitivity-checker']);
    expect(economics?.subAgentsChanged).toEqual([
      {
        id: 'cost-driver-estimator',
        name: 'Cost Driver Estimator',
        fields: [
          {
            field: 'task',
            before: strategy.agents[3]?.subAgents[0]?.task,
            after: 'Estimate every cost.',
          },
          { field: 'kind', before: 'estimate', after: 'check' },
        ],
      },
      {
        id: 'unit-economics-modeler',
        name: 'Unit Economics Modeler',
        fields: [
          { field: 'scopeTags', before: 'econ.pricing, econ.margins', after: 'econ.margins' },
        ],
      },
    ]);
    expect(economics?.deferralsAdded).toEqual([
      { topic: 'Data retention', deferTo: 'security', deferToName: 'Security & Risk' },
    ]);
    expect(economics?.deferralsRemoved.map((d) => d.topic)).toEqual(['Technical feasibility']);
    expect(economics?.watchesAdded).toEqual([
      { tag: 'arch.latency', ownerId: 'architecture', label: 'Latency' },
    ]);
    expect(economics?.watchesRemoved.map((w) => w.tag)).toEqual(['exec.capacity', 'prod.priority']);

    // The removed lane cascades to Product's watches.
    const product = diff.membersChanged.find((m) => m.id === 'product');
    expect(product?.watchesRemoved).toEqual([
      { tag: 'econ.pricing', ownerId: 'economics', label: 'Pricing' },
    ]);
    expect(CouncilDiffSchema.parse(diff)).toEqual(diff);
  });

  it('reports lane label and signal changes and voice changes', () => {
    const after = structuredClone(strategy);
    const economics = after.agents[3];
    const lane = economics?.scope.in[0];
    if (!economics || !lane) throw new Error('missing');
    const signalsBefore = lane.signals.join(', ');
    lane.label = 'Costs';
    lane.signals = ['cost'];
    economics.voice = { rate: 1.2, pitch: 1, voiceHint: 'Daniel' };
    const change = diffCouncils(strategy, after).membersChanged[0];
    expect(change?.lanesChanged).toEqual([
      {
        tag: 'econ.costs',
        label: 'Costs',
        fields: [
          { field: 'label', before: 'Cost drivers', after: 'Costs' },
          {
            field: 'signals',
            before: signalsBefore,
            after: 'cost',
          },
        ],
      },
    ]);
    expect(change?.fields.find((f) => f.field === 'voice')?.after).toBe(
      'rate 1.2, pitch 1, voice "Daniel"',
    );
  });

  it('treats a re-targeted deferral as one removal and one addition', () => {
    const after = edited([
      {
        op: 'add_deferral',
        memberId: 'architecture',
        topic: 'Costs, pricing and budgets',
        to: 'product',
      },
    ]);
    const change = diffCouncils(strategy, after).membersChanged[0];
    expect(change?.deferralsRemoved.map((d) => d.deferTo)).toEqual(['economics']);
    expect(change?.deferralsAdded.map((d) => d.deferTo)).toEqual(['product']);
  });
});
