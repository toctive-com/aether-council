import {
  CouncilConfigSchema,
  PRESET_COUNCILS,
  SESSION_MODES,
  challengeCandidates,
  findPresetCouncil,
  indexCouncil,
  type CouncilConfig,
  type SessionMode,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { enforceScope, type AgentDraft } from '../agents/scope-guardrail.js';
import type { EngineSession, FindingRecord, PriorClaim, StepRef } from '../engine/types.js';
import { MockCouncilEngine, lowerLabel } from './mock-engine.js';

const PROMPT = 'Should we rebuild our checkout as microservices before Black Friday?';

function session(
  council: CouncilConfig,
  mode: SessionMode = 'problem',
  seed = 42,
  prompt = PROMPT,
): EngineSession {
  return { index: indexCouncil(council), prompt, mode, seed, sources: [], webSearch: 'off' };
}

const strategy = findPresetCouncil('strategy-council')!;

/** Runs every sub-agent, position, plan step and link for a session, like a full mock round. */
async function runCouncil(engine: MockCouncilEngine, s: EngineSession) {
  const findings = new Map<string, FindingRecord[]>();
  const positions = new Map<string, AgentDraft>();
  const steps: (StepRef & {
    acceptanceCriteria: readonly string[];
    citations: readonly string[];
  })[] = [];

  for (const agent of s.index.council.agents) {
    const own: FindingRecord[] = [];
    for (const sub of agent.subAgents) {
      const f = await engine.runSubAgent(s, {
        agentId: agent.id,
        subAgentId: sub.id,
        taskSummary: sub.task,
      });
      own.push({ ...f, subAgentId: sub.id });
    }
    findings.set(agent.id, own);
    positions.set(agent.id, await engine.draftPosition(s, { agentId: agent.id, findings: own }));
    const drafts = await engine.draftPlanSteps(s, { agentId: agent.id, findings: own });
    drafts.forEach((d, i) =>
      steps.push({
        id: `${agent.id}-s${i + 1}`,
        ownerAgentId: agent.id,
        title: d.title,
        scopeTag: d.scopeTag,
        acceptanceCriteria: d.acceptanceCriteria,
        citations: d.citationsToSubAgents,
      }),
    );
  }

  const links = new Map<string, readonly string[]>();
  for (const agent of s.index.council.agents) {
    const result = await engine.linkPlanSteps(s, {
      agentId: agent.id,
      ownSteps: steps.filter((st) => st.ownerAgentId === agent.id),
      otherSteps: steps.filter((st) => st.ownerAgentId !== agent.id),
    });
    for (const l of result) links.set(l.stepId, l.dependsOn);
  }
  return { findings, positions, steps, links };
}

function isAcyclic(links: Map<string, readonly string[]>): boolean {
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 'done') return true;
    if (state.get(id) === 'visiting') return false;
    state.set(id, 'visiting');
    const ok = (links.get(id) ?? []).every(visit);
    state.set(id, 'done');
    return ok;
  };
  return [...links.keys()].every(visit);
}

describe('MockCouncilEngine: full rounds', () => {
  const cases = PRESET_COUNCILS.flatMap((council) =>
    SESSION_MODES.map((mode) => [council.id, mode, council] as const),
  );

  it.each(cases)('%s / %s stays in scope and within protocol limits', async (_, mode, council) => {
    const s = session(council, mode);
    const engine = new MockCouncilEngine({ slipRate: 0 });
    const { findings, positions, steps, links } = await runCouncil(engine, s);

    for (const agent of council.agents) {
      for (const f of findings.get(agent.id)!) {
        expect(f.findingSummary.length).toBeGreaterThan(20);
        expect(f.findingSummary.length).toBeLessThanOrEqual(800);
        expect(f.findingSummary).not.toMatch(/\{[A-Za-z]+\}/);
      }
      const draft = positions.get(agent.id)!;
      const available = new Set(findings.get(agent.id)!.map((f) => f.subAgentId));
      const result = enforceScope(s.index, agent.id, draft, { availableCitations: available });
      expect(result.violations).toEqual([]);
      expect(result.claims.length).toBeGreaterThanOrEqual(2);
      for (const claim of result.claims) {
        expect(claim.text.length).toBeLessThanOrEqual(1200);
        expect(claim.text).not.toMatch(/\{[A-Za-z]+\}/);
      }
    }

    for (const step of steps) {
      const owner = s.index.agent(step.ownerAgentId)!;
      expect(owner.scope.in.map((i) => i.tag)).toContain(step.scopeTag);
      expect(step.title.length).toBeLessThanOrEqual(160);
      expect(step.acceptanceCriteria).toHaveLength(2);
    }
    const ids = new Set(steps.map((st) => st.id));
    for (const deps of links.values()) for (const d of deps) expect(ids).toContain(d);
    expect(isAcyclic(links)).toBe(true);
  });

  it('only cites sub-agents that reported, strongest finding first', async () => {
    const s = session(strategy);
    const { findings, positions } = await runCouncil(new MockCouncilEngine({ slipRate: 0 }), s);
    for (const agent of strategy.agents) {
      const own = new Set(findings.get(agent.id)!.map((f) => f.subAgentId));
      for (const claim of positions.get(agent.id)!.claims) {
        for (const c of claim.citationsToSubAgents) expect(own).toContain(c);
      }
    }
  });

  it('works for a minimal custom council', async () => {
    const custom = CouncilConfigSchema.parse({
      schemaVersion: 1,
      id: 'tiny',
      name: 'Tiny',
      description: 'Two agents.',
      agents: [
        {
          id: 'alpha',
          name: 'Alpha',
          roleTitle: 'Lead',
          color: '#111111',
          avatar: { shape: 'orb' },
          scope: {
            summary: 'A',
            in: [{ tag: 'a.one', label: 'One', signals: ['one'] }],
            out: [{ topic: 'Two things', deferTo: 'beta' }],
          },
          watches: ['b.two'],
          subAgents: [
            { id: 'a1', name: 'A1', task: 't', kind: 'check', scopeTags: ['a.one'] },
            { id: 'a2', name: 'A2', task: 't', kind: 'estimate', scopeTags: ['a.one'] },
          ],
        },
        {
          id: 'beta',
          name: 'Beta',
          roleTitle: 'Lead',
          color: '#222222',
          avatar: { shape: 'ring' },
          scope: { summary: 'B', in: [{ tag: 'b.two', label: 'Two', signals: ['two'] }], out: [] },
          watches: [],
          subAgents: [
            { id: 'b1', name: 'B1', task: 't', kind: 'draft', scopeTags: ['b.two'] },
            { id: 'b2', name: 'B2', task: 't', kind: 'simulation', scopeTags: ['b.two'] },
          ],
        },
      ],
    });
    const s = session(custom, 'goal', 1, 'Ship version two');
    const { positions, steps, links } = await runCouncil(new MockCouncilEngine({ slipRate: 0 }), s);
    expect(positions.get('alpha')!.claims.map((c) => c.scopeTag)).toEqual(['a.one']);
    expect(steps.map((st) => st.id)).toEqual(['alpha-s1', 'beta-s1']);
    expect(links.get('alpha-s1')).toEqual([]);
    expect(isAcyclic(links)).toBe(true);
  });
});

describe('MockCouncilEngine: determinism', () => {
  it('replays identically for the same seed and prompt', async () => {
    const s = session(strategy, 'debate');
    const a = await runCouncil(new MockCouncilEngine(), s);
    const b = await runCouncil(new MockCouncilEngine(), s);
    expect(b).toEqual(a);
  });

  it('changes with the seed and with the prompt', async () => {
    const base = await runCouncil(new MockCouncilEngine(), session(strategy, 'problem', 1));
    const otherSeed = await runCouncil(new MockCouncilEngine(), session(strategy, 'problem', 2));
    const otherPrompt = await runCouncil(
      new MockCouncilEngine(),
      session(strategy, 'problem', 1, 'Raise prices for the pro tier'),
    );
    expect(otherSeed.positions).not.toEqual(base.positions);
    expect(otherPrompt.positions).not.toEqual(base.positions);
  });

  it('does not depend on the order sub-agents run in', async () => {
    const s = session(strategy);
    const engine = new MockCouncilEngine();
    const subs = strategy.agents[0]!.subAgents;
    const forward = await Promise.all(
      subs.map((sub) =>
        engine.runSubAgent(s, { agentId: 'architecture', subAgentId: sub.id, taskSummary: '' }),
      ),
    );
    const backward = await Promise.all(
      [...subs]
        .reverse()
        .map((sub) =>
          engine.runSubAgent(s, { agentId: 'architecture', subAgentId: sub.id, taskSummary: '' }),
        ),
    );
    expect(backward.reverse()).toEqual(forward);
  });

  it('mentions the prompt’s key phrases', async () => {
    const s = session(strategy);
    const { findings } = await runCouncil(new MockCouncilEngine(), s);
    const text = [...findings.values()]
      .flat()
      .map((f) => f.findingSummary)
      .join(' ');
    expect(text).toContain('rebuild checkout');
    expect(text).toMatch(/microservices|Black Friday/);
  });
});

describe('MockCouncilEngine: scope behaviour', () => {
  it('slips onto a foreign tag at slipRate 1, which the guardrail turns into a deferral', async () => {
    const s = session(strategy);
    const engine = new MockCouncilEngine({ slipRate: 1, deferralRate: 0 });
    for (const agent of strategy.agents) {
      const draft = await engine.draftPosition(s, { agentId: agent.id, findings: [] });
      const result = enforceScope(s.index, agent.id, draft);
      expect(result.violations.map((v) => v.kind)).toEqual(['foreign_tag']);
      expect(result.deferrals).toEqual([expect.objectContaining({ via: 'foreign_claim' })]);
      expect(agent.scope.out.map((r) => r.deferTo)).toContain(result.deferrals[0]!.toAgentId);
    }
  });

  it('adds explicit deferrals only when deferralRate allows it', async () => {
    const s = session(strategy);
    for (const [rate, expected] of [
      [0, 0],
      [1, 1],
    ] as const) {
      const engine = new MockCouncilEngine({ slipRate: 0, deferralRate: rate });
      const draft = await engine.draftPosition(s, { agentId: 'security', findings: [] });
      expect(draft.deferrals).toHaveLength(expected);
    }
  });

  it('prefers the out-of-scope rule whose owner the prompt touches', async () => {
    const s = session(strategy, 'problem', 42, 'What does MFA on admin login cost us in budget?');
    const draft = await new MockCouncilEngine({ slipRate: 0, deferralRate: 1 }).draftPosition(s, {
      agentId: 'architecture',
      findings: [],
    });
    expect(draft.deferrals[0]?.toAgentId).toBe('security');
  });
});

describe('MockCouncilEngine: replies', () => {
  const s = session(strategy);
  const engine = new MockCouncilEngine();
  const reply = (agentId: string, text: string) =>
    engine.draftReply(s, { agentId, findings: [], trigger: { kind: 'user', text }, history: [] });

  it('answers in-scope questions with claims on the matched tags', async () => {
    const draft = await reply('security', 'Do we need MFA on admin login?');
    expect(draft.claims.map((c) => c.scopeTag)).toEqual(['sec.access']);
    expect(draft.deferrals).toEqual([]);
    expect(draft.claims[0]!.text).toContain(lowerLabel('Authentication & access'));
  });

  it('answers out-of-scope questions with a deferral only', async () => {
    const draft = await reply('security', 'What will the cloud budget and runway look like?');
    expect(draft).toEqual({
      claims: [],
      deferrals: [{ topic: 'Resource budget', toAgentId: 'economics' }],
    });
  });

  it('answers the in-scope part of a mixed question and defers the rest', async () => {
    const draft = await reply(
      'security',
      'Is SSO enough, and what is the budget, runway and funding for it?',
    );
    expect(draft.claims.map((c) => c.scopeTag)).toEqual(['sec.access']);
    expect(draft.deferrals).toEqual([{ topic: 'Resource budget', toAgentId: 'economics' }]);
  });

  it('answers a general question from its primary lane', async () => {
    const draft = await reply('product', 'What do you think overall?');
    expect(draft.claims).toHaveLength(1);
    expect(enforceScope(s.index, 'product', draft).clean).toBe(true);
  });

  it('speaks to an invited ping on its own tag when the ping names one', async () => {
    const triggeringClaim: PriorClaim = {
      agentId: 'product',
      messageId: 'm1',
      claim: {
        text: 'Users want p99 latency under 200ms.',
        scopeTag: 'prod.user-value',
        citationsToSubAgents: [],
      },
    };
    const draft = await engine.draftReply(s, {
      agentId: 'architecture',
      findings: [],
      trigger: { kind: 'ping', reasonInScope: 'r', scopeTag: 'arch.latency', triggeringClaim },
      history: [],
    });
    expect(draft.claims[0]?.scopeTag).toBe('arch.latency');
    expect(draft.claims[0]?.text).toMatch(/latency|Product & Scope/);
  });
});

describe('MockCouncilEngine: cross-examination', () => {
  const s = session(strategy, 'debate');
  const engine = new MockCouncilEngine();
  const original: PriorClaim = {
    agentId: 'security',
    messageId: 'm1',
    claim: {
      text: 'Add a security review gate before the launch date.',
      scopeTag: 'sec.controls',
      citationsToSubAgents: ['access-data-guard'],
    },
  };

  it('challenges only from its own lane, on a gate-approved claim', async () => {
    const [candidate] = challengeCandidates(s.index, {
      agentId: 'security',
      claims: [original.claim],
    });
    expect(candidate?.challengerId).toBe('execution');
    const draft = await engine.draftChallenge(s, {
      agentId: 'execution',
      findings: [],
      target: original,
    });
    const result = enforceScope(s.index, 'execution', draft);
    expect(result.clean).toBe(true);
    expect(result.claims[0]!.scopeTag).toBe('exec.milestones');
    expect(result.claims[0]!.text).toContain('Security & Risk');
  });

  it('defends on the original tag and cites only available findings', async () => {
    const challenge: PriorClaim = {
      agentId: 'execution',
      messageId: 'm2',
      claim: {
        text: 'This pushes the milestone.',
        scopeTag: 'exec.milestones',
        citationsToSubAgents: [],
      },
    };
    const findings: FindingRecord[] = [
      { subAgentId: 'threat-modeler', findingSummary: 'x', severity: 'info' },
    ];
    const draft = await engine.draftDefense(s, {
      agentId: 'security',
      findings,
      original,
      challenge,
    });
    expect(draft.claims[0]).toMatchObject({ scopeTag: 'sec.controls', citationsToSubAgents: [] });
    expect(draft.claims[0]!.text).toContain('Execution & Delivery');
  });
});

describe('MockCouncilEngine: errors', () => {
  const s = session(strategy);
  const engine = new MockCouncilEngine();

  it('reports bad input as rejections, never synchronous throws', async () => {
    await expect(engine.draftPosition(s, { agentId: 'legal', findings: [] })).rejects.toThrow(
      /unknown agent "legal"/,
    );
    await expect(
      engine.runSubAgent(s, {
        agentId: 'security',
        subAgentId: 'edge-case-hunter',
        taskSummary: '',
      }),
    ).rejects.toThrow(/not a sub-agent of "security"/);
  });
});
