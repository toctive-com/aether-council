import { describe, expect, it } from 'vitest';
import { findPresetCouncil } from '../presets/index.js';
import { CouncilConfigSchema } from '../schema/council.js';
import { indexCouncil } from '../schema/council-index.js';
import { formatDeferralLine, resolveDeferral } from './deferral.js';
import { canChallenge, challengeCandidates, intersectionMatrix } from './intersections.js';
import { agentHandles, parseMentions, suggestMentions, toHandle } from './mentions.js';
import { matchSignals, rankScopeMatches } from './signals.js';

const strategy = indexCouncil(findPresetCouncil('strategy-council')!);

describe('matchSignals', () => {
  it.each([
    [
      'plural suffix',
      'Our services need horizontal growth',
      ['service', 'horizontal'],
      ['service', 'horizontal'],
    ],
    ['whole words only', 'The authority approved it', ['auth'], []],
    ['case-insensitive', 'GDPR applies here', ['gdpr'], ['gdpr']],
    [
      'flexible whitespace',
      'a single  point of\nfailure',
      ['single point of failure'],
      ['single point of failure'],
    ],
    ['regex characters', 'an N+1 query in the p99 path', ['n+1', 'p99'], ['n+1', 'p99']],
    ['multi-word with digits', 'we need SOC 2 first', ['soc 2'], ['soc 2']],
    [
      'distinct, in listed order',
      'latency latency bottleneck',
      ['bottleneck', 'latency', 'latency'],
      ['bottleneck', 'latency'],
    ],
  ])('%s', (_, text, signals, expected) => {
    expect(matchSignals(text, signals)).toEqual(expected);
  });
});

describe('rankScopeMatches', () => {
  it('ranks scope items by distinct signal hits', () => {
    const ranked = rankScopeMatches(strategy, 'The p99 latency is a bottleneck under load');
    expect(ranked[0]).toEqual({
      tag: 'arch.latency',
      ownerAgentId: 'architecture',
      hits: ['latency', 'p99', 'bottleneck'],
    });
    expect(ranked.map((m) => m.tag)).toContain('arch.scalability');
  });

  it('honours onlyAgents and excludeAgents', () => {
    const text = 'MFA on login, and the budget runway';
    expect(
      rankScopeMatches(strategy, text, { onlyAgents: ['security'] }).map((m) => m.tag),
    ).toEqual(['sec.access']);
    expect(
      rankScopeMatches(strategy, text, { excludeAgents: ['security'] }).map((m) => m.tag),
    ).toEqual(['econ.resource-budget']);
  });

  it('returns nothing for text outside every domain', () => {
    expect(rankScopeMatches(strategy, 'The weather in Paris is mild')).toEqual([]);
  });
});

describe('mentions', () => {
  it('derives handles from id, name, role title and first name word', () => {
    expect(toHandle("Devil's Advocate")).toBe('devils-advocate');
    expect(toHandle('Architecture & Systems')).toBe('architecture-systems');
    expect(agentHandles(strategy.agent('contrarian')!)).toEqual([
      'contrarian',
      'devils-advocate',
      'devils',
    ]);
  });

  it('resolves ids, names and @all with exact spans', () => {
    const text = '@security what about @Product-Lead and @all?';
    const parsed = parseMentions(strategy, text);
    expect(parsed.mentions).toEqual(['security', 'product', 'all']);
    expect(parsed.spans.map((s) => text.slice(s.start, s.end))).toEqual([
      '@security',
      '@Product-Lead',
      '@all',
    ]);
    expect(parsed.unresolved).toEqual([]);
  });

  it.each([
    ['name handle', '@devils-advocate, is this naive?', ['contrarian']],
    ['possessive', "@security's view?", ['security']],
    ['trailing words joined by hyphens', '@product-please weigh in', ['product']],
    ['duplicates collapse', '@economics and again @Economist', ['economics']],
    ['e-mail addresses are not mentions', 'mail bob@security.com', []],
  ])('%s', (_, text, expected) => {
    expect(parseMentions(strategy, text).mentions).toEqual(expected);
  });

  it('reports unknown handles', () => {
    expect(parseMentions(strategy, 'ask @legal and @legal').unresolved).toEqual(['legal']);
  });

  it('never lets a secondary handle shadow an agent id or resolve ambiguously', () => {
    const council = structuredClone(findPresetCouncil('strategy-council')!);
    council.agents[1]!.name = 'Security Product'; // product's first word now collides with the "security" id
    council.agents[3]!.roleTitle = 'Delivery Lead'; // economics now shares execution's role-title handle
    const index = indexCouncil(CouncilConfigSchema.parse(council));
    expect(parseMentions(index, '@security').mentions).toEqual(['security']);
    const ambiguous = parseMentions(index, '@delivery-lead');
    expect(ambiguous.mentions).toEqual([]);
    expect(ambiguous.unresolved).toEqual(['delivery-lead']);
  });

  it('suggests completions by handle prefix', () => {
    expect(suggestMentions(strategy, 'sec').map((s) => s.mention)).toEqual(['security']);
    expect(suggestMentions(strategy, 'a').map((s) => s.mention)).toEqual(['all', 'architecture']);
    expect(suggestMentions(strategy, 'devils')[0]).toEqual({
      mention: 'contrarian',
      handle: 'contrarian',
      label: "Devil's Advocate",
    });
  });
});

describe('cross-examination gate', () => {
  it.each([
    ['a watcher may challenge the watched tag', 'execution', 'security', 'sec.controls', true],
    ['a non-watched tag is out of scope', 'execution', 'security', 'sec.access', false],
    ['an agent cannot challenge itself', 'security', 'security', 'sec.controls', false],
    ['the speaker must own the tag', 'execution', 'product', 'sec.controls', false],
    ['unknown challengers are refused', 'legal', 'security', 'sec.controls', false],
  ] as const)('%s', (_, challenger, speaker, tag, allowed) => {
    expect(canChallenge(strategy, challenger, { agentId: speaker, scopeTag: tag }).allowed).toBe(
      allowed,
    );
  });

  it('explains refusals', () => {
    const decision = canChallenge(strategy, 'execution', {
      agentId: 'security',
      scopeTag: 'sec.access',
    });
    expect(decision).toEqual({
      allowed: false,
      reason: 'Execution & Delivery does not watch "sec.access"; the claim is outside its scope',
    });
  });

  it('lists every allowed challenge for a message in council order', () => {
    const candidates = challengeCandidates(strategy, {
      agentId: 'security',
      claims: [
        { scopeTag: 'sec.controls' },
        { scopeTag: 'sec.data-privacy' },
        { scopeTag: 'sec.compliance' },
      ],
    });
    expect(candidates).toEqual([
      { challengerId: 'architecture', claimIndex: 1, intersectingTag: 'sec.data-privacy' },
      { challengerId: 'product', claimIndex: 2, intersectingTag: 'sec.compliance' },
      { challengerId: 'execution', claimIndex: 0, intersectingTag: 'sec.controls' },
    ]);
  });

  it('builds the watcher → owner intersection matrix', () => {
    const matrix = intersectionMatrix(strategy);
    expect(matrix.execution).toEqual({
      security: ['sec.controls'],
      architecture: ['arch.topology'],
      product: ['prod.priority'],
    });
    expect(Object.keys(matrix)).toEqual(strategy.agentIds);
  });
});

describe('deferral routing', () => {
  it('uses the canonical wording', () => {
    expect(formatDeferralLine('Security & Risk')).toBe(
      'Outside my scope — deferring to Security & Risk.',
    );
    expect(formatDeferralLine('Economics & Unit Cost', 'Resource budget.')).toBe(
      'Outside my scope — deferring to Economics & Unit Cost on resource budget.',
    );
    expect(formatDeferralLine('Security & Risk', 'MFA rollout')).toBe(
      'Outside my scope — deferring to Security & Risk on MFA rollout.',
    );
  });

  it("prefers the agent's own out-of-scope rules", () => {
    expect(
      resolveDeferral(strategy, 'architecture', 'What will the infrastructure costs be?'),
    ).toEqual({
      toAgentId: 'economics',
      via: 'out_of_scope_rule',
      ruleTopic: 'Costs, pricing and budgets',
    });
  });

  it("falls back to other agents' scope signals", () => {
    expect(resolveDeferral(strategy, 'architecture', 'MFA for the admin login')).toEqual({
      toAgentId: 'security',
      via: 'signals',
      matchedSignals: ['login', 'mfa'],
    });
  });

  it('never routes to the deferring agent itself', () => {
    const route = resolveDeferral(strategy, 'security', 'MFA for the admin login');
    expect(route?.toAgentId).not.toBe('security');
  });

  it('returns null when nobody owns the topic or the agent is unknown', () => {
    expect(resolveDeferral(strategy, 'architecture', 'The weather in Paris')).toBeNull();
    expect(resolveDeferral(strategy, 'legal', 'costs')).toBeNull();
  });
});
