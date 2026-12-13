import { findPresetCouncil, indexCouncil } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import {
  enforceScope,
  formatViolationsForRepair,
  type AgentDraft,
  type DraftClaim,
} from './scope-guardrail.js';

const index = indexCouncil(findPresetCouncil('strategy-council')!);

const claim = (scopeTag: string, text = 'A claim.', cites: string[] = []): DraftClaim => ({
  text,
  scopeTag,
  citationsToSubAgents: cites,
});
const draft = (claims: DraftClaim[], deferrals: AgentDraft['deferrals'] = []): AgentDraft => ({
  claims,
  deferrals,
});

describe('enforceScope: claims', () => {
  it('passes a clean in-scope draft, trimming text and de-duplicating citations', () => {
    const result = enforceScope(
      index,
      'security',
      draft([claim('sec.abuse', '  Rate-limit signup.  ', ['threat-modeler', 'threat-modeler'])]),
    );
    expect(result.clean).toBe(true);
    expect(result.claims).toEqual([
      {
        text: 'Rate-limit signup.',
        scopeTag: 'sec.abuse',
        citationsToSubAgents: ['threat-modeler'],
      },
    ]);
  });

  it("turns a claim on another agent's tag into a deferral to its owner", () => {
    const result = enforceScope(
      index,
      'security',
      draft([
        claim('exec.milestones', 'Launch slips two weeks.'),
        claim('exec.milestones', 'Again.'),
      ]),
    );
    expect(result.claims).toEqual([]);
    expect(result.deferrals).toEqual([
      { topic: 'Milestones', toAgentId: 'execution', via: 'foreign_claim' },
    ]);
    expect(result.violations.map((v) => [v.kind, v.action, v.attemptedTag])).toEqual([
      ['foreign_tag', 'dropped', 'exec.milestones'],
      ['foreign_tag', 'dropped', 'exec.milestones'],
    ]);
    expect(result.clean).toBe(false);
  });

  it.each([
    ['unknown tag', claim('legal.contracts'), 'unknown_tag'],
    ['empty text', claim('sec.abuse', '   '), 'empty_claim'],
  ])('drops a claim with an %s', (_, bad, kind) => {
    const result = enforceScope(index, 'security', draft([bad, claim('sec.access')]));
    expect(result.claims.map((c) => c.scopeTag)).toEqual(['sec.access']);
    expect(result.violations).toEqual([
      expect.objectContaining({ kind, action: 'dropped', claimIndex: 0 }),
    ]);
  });

  it.each([
    ['another squad', 'edge-case-hunter', 'foreign_citation', /reports to Product & Scope/],
    ['nobody', 'ghost', 'unknown_citation', /not a sub-agent/],
  ])('strips citations of %s but keeps the claim', (_, cited, kind, detail) => {
    const result = enforceScope(
      index,
      'security',
      draft([claim('sec.abuse', 'x', [cited, 'threat-modeler'])]),
    );
    expect(result.claims[0]?.citationsToSubAgents).toEqual(['threat-modeler']);
    expect(result.violations).toEqual([
      expect.objectContaining({
        kind,
        action: 'repaired',
        detail: expect.stringMatching(detail) as string,
      }),
    ]);
  });

  it('rejects citations of sub-agents that have not reported yet', () => {
    const result = enforceScope(
      index,
      'security',
      draft([claim('sec.compliance', 'x', ['compliance-policy-checker'])]),
      { availableCitations: new Set(['threat-modeler']) },
    );
    expect(result.claims[0]?.citationsToSubAgents).toEqual([]);
    expect(result.violations[0]?.kind).toBe('unavailable_citation');
  });

  it('keeps citations of sources the speaker can see and strips the rest', () => {
    const result = enforceScope(
      index,
      'security',
      draft([
        {
          ...claim('sec.abuse', 'Per the report.'),
          citationsToSources: ['src-1', 'src-1', 'src-2', 'https://elsewhere.test/'],
        },
        claim('sec.abuse', 'No sources.'),
      ]),
      { citableSources: new Set(['src-1']) },
    );
    expect(result.claims[0]?.citationsToSources).toEqual(['src-1']);
    expect(result.claims[1]).not.toHaveProperty('citationsToSources');
    expect(result.violations.map((v) => [v.kind, v.action, v.detail])).toEqual([
      ['unavailable_source', 'repaired', '"src-2" is not a source Security & Risk can cite'],
      [
        'unavailable_source',
        'repaired',
        '"https://elsewhere.test/" is not a source Security & Risk can cite',
      ],
    ]);
    expect(formatViolationsForRepair(index, 'security', result.violations)).toContain(
      'Cite only sources listed in the prompt',
    );
    const none = enforceScope(
      index,
      'security',
      draft([{ ...claim('sec.abuse'), citationsToSources: ['src-1'] }]),
    );
    expect(none.violations[0]?.kind).toBe('unavailable_source');
  });

  it('caps the number of claims per turn', () => {
    const result = enforceScope(
      index,
      'security',
      draft([claim('sec.abuse'), claim('sec.access'), claim('sec.threats')]),
      { maxClaims: 2 },
    );
    expect(result.claims).toHaveLength(2);
    expect(result.violations).toEqual([
      expect.objectContaining({ kind: 'claim_limit', claimIndex: 2 }),
    ]);
  });

  it('is deterministic', () => {
    const input = draft(
      [claim('exec.blockers', 'x'), claim('sec.abuse', 'y', ['ghost'])],
      [{ topic: 'tooling cost' }],
    );
    expect(enforceScope(index, 'security', input)).toEqual(enforceScope(index, 'security', input));
  });

  it('throws for an unknown speaker', () => {
    expect(() => enforceScope(index, 'legal', draft([]))).toThrow(/unknown agent "legal"/);
  });
});

describe('enforceScope: deferrals', () => {
  it('keeps explicit deferrals to real agents', () => {
    const result = enforceScope(
      index,
      'security',
      draft([], [{ topic: 'Rollout dates', toAgentId: 'execution' }]),
    );
    expect(result.deferrals).toEqual([
      { topic: 'Rollout dates', toAgentId: 'execution', via: 'explicit' },
    ]);
    expect(result.clean).toBe(true);
  });

  it('routes deferrals that name no target, without counting a violation', () => {
    const result = enforceScope(
      index,
      'security',
      draft([], [{ topic: 'Cost of the WAF licence', toAgentId: null }]),
    );
    expect(result.deferrals).toEqual([
      { topic: 'Cost of the WAF licence', toAgentId: 'economics', via: 'out_of_scope_rule' },
    ]);
    expect(result.clean).toBe(true);
  });

  it('reroutes deferrals to unknown agents when an owner exists', () => {
    const result = enforceScope(
      index,
      'security',
      draft([], [{ topic: 'Budget for tooling', toAgentId: 'finance' }]),
    );
    expect(result.deferrals[0]?.toAgentId).toBe('economics');
    expect(result.violations).toEqual([
      expect.objectContaining({ kind: 'deferral_unknown_target', action: 'repaired' }),
    ]);
  });

  it.each([
    ['to itself', { topic: 'Pen test scope', toAgentId: 'security' }, 'deferral_to_self'],
    [
      'to an unknown agent with no owner',
      { topic: 'Office plants', toAgentId: 'facilities' },
      'deferral_unknown_target',
    ],
    ['with no target and no owner', { topic: 'Office plants' }, 'deferral_unroutable'],
  ])('drops deferrals %s', (_, deferral, kind) => {
    const result = enforceScope(index, 'security', draft([], [deferral]));
    expect(result.deferrals).toEqual([]);
    expect(result.violations).toEqual([
      expect.objectContaining({ kind, action: 'dropped', deferralIndex: 0 }),
    ]);
  });
});

describe('formatViolationsForRepair', () => {
  it('lists each violation and restates the allowed tags and sub-agents', () => {
    const { violations } = enforceScope(
      index,
      'security',
      draft(
        [claim('exec.milestones'), claim('sec.abuse', 'x', ['ghost'])],
        [{ topic: 'x', toAgentId: 'security' }],
      ),
    );
    const text = formatViolationsForRepair(index, 'security', violations);
    expect(text).toContain('- claim 1: "exec.milestones" belongs to Execution & Delivery');
    expect(text).toContain('- claim 2: "ghost" is not a sub-agent in this council.');
    expect(text).toContain('- deferral 1: Deferred "x" to itself.');
    expect(text).toContain('Use only these scope tags: sec.threats, sec.access, sec.compliance');
    expect(text).toContain(
      'Cite only your own sub-agents: threat-modeler, access-data-guard, compliance-policy-checker.',
    );
  });
});
