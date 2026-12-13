import { MAX_SUB_AGENTS, findPresetCouncil, parseCouncilConfig } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import {
  addAgent,
  addOutRule,
  addScopeItem,
  addSubAgent,
  blankCouncil,
  copyOfCouncil,
  normaliseDraft,
  removeAgent,
  removeScopeItem,
  renameAgent,
  renameTag,
  setAgentModel,
  setAt,
  setCouncilModel,
  setHeadInstructions,
  setHeadModel,
  setHeadName,
  setWebSearch,
  setSubAgentModel,
  toggleSubAgentTag,
  toggleWatch,
  type CouncilDraft,
} from './council-draft';

const valid = (d: CouncilDraft) => parseCouncilConfig(normaliseDraft(d));
const strategy = () => structuredClone<CouncilDraft>(findPresetCouncil('strategy-council')!);

describe('council draft operations', () => {
  it('starts a new council valid, and stays valid as members are added', () => {
    let draft = blankCouncil();
    expect(valid(draft)).toMatchObject({ ok: true });
    for (let i = 0; i < 10; i += 1) draft = addAgent(draft);
    expect(draft.agents).toHaveLength(12);
    expect(valid(draft)).toMatchObject({ ok: true });
  });

  it('adds members to a preset without id, tag or sub-agent collisions', () => {
    const draft = addAgent(addAgent(strategy()));
    expect(valid(draft)).toMatchObject({ ok: true });
  });

  it('removes a member along with deferrals to it and watches on its tags', () => {
    const draft = strategy();
    const security = draft.agents.findIndex((a) => a.id === 'security');
    const next = removeAgent(draft, security);
    expect(next.agents.map((a) => a.id)).not.toContain('security');
    expect(next.agents.flatMap((a) => a.scope.out.map((r) => r.deferTo))).not.toContain('security');
    expect(next.agents.flatMap((a) => a.watches).some((t) => t.startsWith('sec.'))).toBe(false);
    expect(valid(next)).toMatchObject({ ok: true });
  });

  it('repoints deferrals when a member id changes', () => {
    const draft = strategy();
    const i = draft.agents.findIndex((a) => a.id === 'economics');
    const next = renameAgent(draft, i, 'finance');
    expect(next.agents[i]!.id).toBe('finance');
    expect(next.agents.flatMap((a) => a.scope.out.map((r) => r.deferTo))).toContain('finance');
    expect(valid(next)).toMatchObject({ ok: true });
  });

  it('follows a renamed tag into sub-agents and other members’ watches', () => {
    const draft = strategy();
    const i = draft.agents.findIndex((a) => a.id === 'security');
    const k = draft.agents[i]!.scope.in.findIndex((s) => s.tag === 'sec.access');
    const next = renameTag(draft, i, k, 'sec.identity');
    const all = JSON.stringify(next);
    expect(all).not.toContain('"sec.access"');
    expect(all).toContain('"sec.identity"');
    expect(valid(next)).toMatchObject({ ok: true });
  });

  it('removes a scope item from sub-agents and watches too', () => {
    const draft = strategy();
    const i = draft.agents.findIndex((a) => a.id === 'security');
    const k = draft.agents[i]!.scope.in.findIndex((s) => s.tag === 'sec.access');
    const next = removeScopeItem(draft, i, k);
    expect(JSON.stringify(next)).not.toContain('"sec.access"');
  });

  it('adds scope items, rules, watches and sub-agents that validate', () => {
    let draft = blankCouncil();
    draft = addScopeItem(draft, 0);
    expect(draft.agents[0]!.scope.in[1]!.tag).toBe('m1.item1');
    draft = addOutRule(draft, 0);
    expect(draft.agents[0]!.scope.out[0]!.deferTo).toBe(draft.agents[1]!.id);
    draft = toggleWatch(draft, 1, 'm1.item1');
    draft = addSubAgent(draft, 0);
    draft = toggleSubAgentTag(draft, 0, 2, 'm1.item1');
    expect(draft.agents[0]!.subAgents[2]!.scopeTags).toEqual(['m1.main', 'm1.item1']);
    expect(valid(draft)).toMatchObject({ ok: true });

    draft = toggleWatch(draft, 1, 'm1.item1');
    expect(draft.agents[1]!.watches).toEqual([]);
  });

  it('caps sub-agents at the maximum', () => {
    let draft = blankCouncil();
    for (let i = 0; i < 6; i += 1) draft = addSubAgent(draft, 0);
    expect(draft.agents[0]!.subAgents).toHaveLength(MAX_SUB_AGENTS);
  });

  it('copies a council under a fresh id', () => {
    const copy = copyOfCouncil(
      findPresetCouncil('strategy-council')!,
      new Set(['strategy-council-copy']),
    );
    expect(copy.id).toBe('strategy-council-copy-2');
    expect(copy.name).toBe('Strategy Council (copy)');
    expect(valid(copy)).toMatchObject({ ok: true });
  });

  it('cleans signal lists typed as comma-separated text', () => {
    let draft = blankCouncil();
    draft = setAt(draft, ['agents', 0, 'scope', 'in', 0, 'signals'], ['SSO', ' mfa ', '', ' ']);
    expect(normaliseDraft(draft).agents[0]!.scope.in[0]!.signals).toEqual(['sso', 'mfa']);
  });

  it('sets nested values immutably', () => {
    const draft = blankCouncil();
    const next = setAt(draft, ['agents', 1, 'name'], 'Renamed');
    expect(next.agents[1]!.name).toBe('Renamed');
    expect(draft.agents[1]!.name).toBe('Member 2');
    expect(next.agents[0]).toBe(draft.agents[0]);
    expect(Array.isArray(next.agents)).toBe(true);
  });
});

describe('model choices', () => {
  it('sets and clears models at every level, leaving no empty or null fields behind', () => {
    let draft = setCouncilModel(strategy(), 'member', 'anthropic/claude-haiku-5.5');
    draft = setCouncilModel(draft, 'subAgent', 'google/gemini-3.8-flash');
    draft = setAgentModel(draft, 0, 'openai/gpt-5.5-mini');
    draft = setSubAgentModel(draft, 0, 1, 'vendor/tiny');
    expect(draft.models).toEqual({
      member: 'anthropic/claude-haiku-5.5',
      subAgent: 'google/gemini-3.8-flash',
    });
    expect(draft.agents[0]!.model).toBe('openai/gpt-5.5-mini');
    expect(draft.agents[0]!.subAgents[1]!.model).toBe('vendor/tiny');
    expect(valid(draft)).toMatchObject({ ok: true });

    draft = setCouncilModel(draft, 'member', null);
    expect(draft.models).toEqual({ subAgent: 'google/gemini-3.8-flash' });
    draft = setCouncilModel(draft, 'subAgent', null);
    draft = setAgentModel(draft, 0, null);
    draft = setSubAgentModel(draft, 0, 1, null);
    expect('models' in draft).toBe(false);
    expect('model' in draft.agents[0]!).toBe(false);
    expect('model' in draft.agents[0]!.subAgents[1]!).toBe(false);
    expect(valid(draft)).toMatchObject({ ok: true });
  });
});

describe('web search', () => {
  it('sets the mode, and drops the setting when it is off', () => {
    const base = strategy();
    const draft = setWebSearch(base, 'sub_agents');
    expect(draft.web).toEqual({ search: 'sub_agents' });
    expect(valid(draft)).toMatchObject({ ok: true });
    expect(JSON.stringify(setWebSearch(draft, 'off'))).toBe(JSON.stringify(base));
  });
});

describe('Head of Council', () => {
  it('sets each field, and drops the whole block once nothing is customised', () => {
    const base = strategy();
    expect('head' in base).toBe(false);
    let draft = setHeadName(base, 'Chair');
    draft = setHeadInstructions(draft, 'Push for a decision.');
    draft = setHeadModel(draft, 'anthropic/claude-haiku-5.5');
    expect(draft.head).toEqual({
      name: 'Chair',
      instructions: 'Push for a decision.',
      model: 'anthropic/claude-haiku-5.5',
    });
    expect(valid(draft)).toMatchObject({ ok: true });
    expect(base).not.toHaveProperty('head');

    draft = setHeadName(draft, '');
    expect(draft.head).toEqual({
      instructions: 'Push for a decision.',
      model: 'anthropic/claude-haiku-5.5',
    });
    draft = setHeadInstructions(draft, null);
    draft = setHeadModel(draft, null);
    expect('head' in draft).toBe(false);
    expect(JSON.stringify(draft)).toBe(JSON.stringify(base));
  });

  it('leaves validation of the values to the schema', () => {
    const result = valid(setHeadName(strategy(), 'x'.repeat(61)));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.map((i) => i.path)).toEqual(['head.name']);
  });
});
