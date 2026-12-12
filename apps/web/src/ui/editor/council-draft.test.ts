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
  setAt,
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
