import {
  findPresetCouncil,
  indexCouncil,
  type CouncilEvent,
  type EventOfType,
  type SessionMode,
} from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { createInstantClock } from '../orchestrator/clock.js';
import { CouncilSession } from '../orchestrator/council-session.js';
import { BudgetedLlmClient } from './llm/budget.js';
import type { LlmClient, LlmRequest, LlmResponse } from './llm/types.js';
import { LlmCouncilEngine } from './llm-engine.js';

const council = findPresetCouncil('strategy-council')!;
const PROMPT = 'Should we add SSO and MFA on admin login before the launch date?';

/** Reads the agent's own tags and sub-agent ids back out of our system prompt. */
function ownTags(system: string): string[] {
  const section =
    system.split('You may only make claims tagged with one of your own scope tags:')[1] ?? '';
  return [...section.split('\n\n')[0]!.matchAll(/^- ([a-z0-9.-]+):/gm)].map((m) => m[1]!);
}
function ownSubAgents(system: string): string[] {
  const section = system.split('Your private sub-agents')[1] ?? '';
  return [...section.split('\n\n')[0]!.matchAll(/^- "([a-z0-9-]+)"/gm)].map((m) => m[1]!);
}
function quotedIds(block: string): string[] {
  return [...block.matchAll(/^- "([a-z0-9-]+)"/gm)].map((m) => m[1]!);
}

type Script = (request: LlmRequest) => unknown;

/**
 * A fake model that answers every schema sensibly from the prompt it was given. `overrides`
 * can replace answers per call to simulate bad output.
 */
/** An override returns `undefined` to let the default answer through. */
function fakeModel(overrides: ((request: LlmRequest, call: number) => unknown)[] = []) {
  const requests: LlmRequest[] = [];
  const answer: Script = (r) => {
    const tags = ownTags(r.system);
    const subs = ownSubAgents(r.system);
    switch (r.schema.name) {
      case 'subagent_finding':
        return {
          findingSummary: 'MFA enrolment is a dependency before launch.',
          severity: 'notable',
        };
      case 'council_turn':
        if (r.user.includes('The user now says to you')) {
          // Spotlight replies touch every own tag, so watched tags get claimed and listeners react.
          return {
            claims: tags.map((t) => ({
              text: `On ${t}: this becomes a dependency before the launch date.`,
              scopeTag: t,
              citationsToSubAgents: [],
              citationsToSources: [],
            })),
            deferrals: [],
          };
        }
        return {
          claims: [
            {
              text: `From my lane, the ${tags[0]} angle needs a decision before the launch date.`,
              scopeTag: tags[0],
              citationsToSubAgents: subs.slice(0, 1),
              citationsToSources: [],
            },
          ],
          deferrals: [],
        };
      case 'plan_steps':
        return {
          steps: tags.slice(0, 2).map((t) => ({
            title: `Settle ${t}`,
            scopeTag: t,
            acceptanceCriteria: ['Owner signs off'],
            citationsToSubAgents: [],
          })),
        };
      case 'plan_links': {
        // Chain own steps; also cite one unknown id, which the engine must drop.
        const own = quotedIds(r.user.split('Your steps:')[1]!.split('Other members’ steps:')[0]!);
        return {
          links: own.map((id, i) => ({
            stepId: id,
            dependsOn: i === 0 ? ['ghost-step'] : [own[i - 1]!],
          })),
        };
      }
      case 'ping_review': {
        const ids = quotedIds(r.user.split('Flagged listeners:')[1]!);
        return {
          decisions: ids.map((id, i) => ({
            councilAgentId: id,
            raise: i === 0,
            reasonInScope: 'This changes my plan directly.',
          })),
        };
      }
      default:
        throw new Error(`unexpected schema ${r.schema.name}`);
    }
  };
  const client: LlmClient = {
    provider: 'openrouter',
    models: { council: 'vendor/big', subAgent: 'vendor/small' },
    complete(request): Promise<LlmResponse> {
      requests.push(request);
      const call = requests.length;
      const override = overrides.map((o) => o(request, call)).find((v) => v !== undefined);
      const body = override ?? answer(request);
      return Promise.resolve({
        text: typeof body === 'string' ? body : JSON.stringify(body),
        model: request.tier === 'council' ? 'vendor/big' : 'vendor/small',
        usage: { inputTokens: 100, outputTokens: 50 },
        cached: false,
      });
    },
  };
  return { client, requests };
}

async function run(
  mode: SessionMode,
  llm: LlmClient,
  warnings: string[] = [],
  config: typeof council = council,
) {
  const session = new CouncilSession({
    council: config,
    mode,
    prompt: PROMPT,
    engine: new LlmCouncilEngine(llm, { warn: (m) => warnings.push(m) }),
    sessionId: 's',
    seed: 1,
    clock: createInstantClock(),
    timing: { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 },
  });
  await session.start();
  return session;
}

const ofType = <T extends CouncilEvent['type']>(events: readonly CouncilEvent[], type: T) =>
  events.filter((e): e is EventOfType<T> => e.type === type);

describe('LlmCouncilEngine', () => {
  it.each(['problem', 'debate', 'goal'] as const)(
    'drives a full %s round with valid, in-scope output',
    async (mode) => {
      const { client, requests } = fakeModel();
      const session = await run(mode, client);
      const events = session.events();

      expect(session.status).toBe('awaiting_user');
      expect(ofType(events, 'session:started')[0]!.payload.provider).toEqual({
        kind: 'openrouter',
        councilModel: 'vendor/big',
        subAgentModel: 'vendor/small',
      });
      expect(ofType(events, 'session:error')).toEqual([]);
      expect(ofType(events, 'agent:scope_violation')).toEqual([]);
      expect(requests.filter((r) => r.tier === 'subagent')).toHaveLength(18);
      if (mode === 'goal') expect(session.view.plan!.issues).toEqual([]);
      if (mode === 'debate')
        expect(ofType(events, 'crossexam:challenge').length).toBeGreaterThan(0);
    },
  );

  it('isolates sub-agents: they see only the prompt and their own task', async () => {
    const { client, requests } = fakeModel();
    await run('problem', client);
    const sub = requests.find((r) => r.tier === 'subagent' && r.system.includes('Threat Modeler'))!;
    expect(sub.system).toContain('reports privately to Security & Risk');
    expect(sub.user).toContain(PROMPT);
    for (const other of [
      'Architecture & Systems',
      'Product & Scope',
      'Latency & Bottleneck Analyst',
    ]) {
      expect(sub.system + sub.user).not.toContain(other);
    }
  });

  it('repairs a scope violation once with the guardrail feedback', async () => {
    let poisoned = false;
    const { client, requests } = fakeModel([
      (r) => {
        if (
          poisoned ||
          r.schema.name !== 'council_turn' ||
          !r.system.startsWith('You are Security & Risk')
        )
          return undefined;
        poisoned = true;
        return {
          claims: [
            {
              text: 'Launch slips two weeks.',
              scopeTag: 'exec.milestones',
              citationsToSubAgents: [],
              citationsToSources: [],
            },
          ],
          deferrals: [],
        };
      },
    ]);
    const session = await run('problem', client);
    const retry = requests.find((r) =>
      r.user.includes('Your previous answer broke the council scope rules'),
    )!;
    expect(retry.user).toContain('"exec.milestones" belongs to Execution & Delivery');
    const violations = ofType(session.events(), 'agent:scope_violation');
    expect(violations.map((v) => [v.payload.councilAgentId, v.payload.action])).toEqual([
      ['security', 'repaired'],
    ]);
    const security = ofType(session.events(), 'agent:message').find(
      (m) => m.payload.councilAgentId === 'security',
    )!;
    expect(security.payload.scopeTags.every((t) => t.startsWith('sec.'))).toBe(true);
  });

  it('retries once on malformed JSON, then reports a recoverable error', async () => {
    const { client } = fakeModel([
      (r) =>
        r.system.startsWith('You are Economics & Unit Cost') && r.schema.name === 'council_turn'
          ? 'not json'
          : undefined,
    ]);
    const session = await run('problem', client);
    const errors = ofType(session.events(), 'session:error').map((e) => e.payload);
    expect(errors).toEqual([
      expect.objectContaining({
        code: 'ENGINE_ERROR',
        recoverable: true,
        message: expect.stringContaining('Economics & Unit Cost could not respond') as string,
      }),
    ]);
    expect(session.status).toBe('awaiting_user');
  });

  it('logs a failed call with provider, model and status, and hints at unsupported parameters', async () => {
    const { client } = fakeModel([
      (r) => {
        if (
          r.system.startsWith('You are Economics & Unit Cost') &&
          r.schema.name === 'council_turn'
        )
          throw Object.assign(
            new Error('404 No endpoints found that can handle the requested parameters.'),
            { name: 'NotFoundError', status: 404 },
          );
        return undefined;
      },
    ]);
    const warnings: string[] = [];
    const session = await run('problem', client, warnings);
    expect(warnings).toEqual([
      'Council council_turn call failed (openrouter/vendor/big): NotFoundError status 404: 404 No endpoints found that can handle the requested parameters.',
    ]);
    const [error] = ofType(session.events(), 'session:error').map((e) => e.payload.message);
    expect(error).toContain('Economics & Unit Cost could not respond: 404 No endpoints found');
    expect(error).toContain('leave LLM_TEMPERATURE unset');
  });

  it('does not log the session budget running out', async () => {
    const { client } = fakeModel();
    const warnings: string[] = [];
    await run('problem', new BudgetedLlmClient(client, 2_000), warnings);
    expect(warnings).toEqual([]);
  });

  it('lets tier-2 review drop and reword raised hands, never add them', async () => {
    const { client, requests } = fakeModel();
    const session = await run('problem', client);
    session.spotlight('security');
    await session.sendUserMessage('Should we require MFA on admin login before the launch date?');
    const review = requests.find((r) => r.schema.name === 'ping_review')!;
    const flagged = quotedIds(review.user.split('Flagged listeners:')[1]!);
    expect(flagged.length).toBeGreaterThan(1); // tier 1 proposed several listeners
    const pings = ofType(session.events(), 'agent:domain_ping');
    expect(pings.map((p) => p.payload.councilAgentId)).toEqual([flagged[0]]); // review kept one
    expect(pings[0]!.payload.reasonInScope).toBe('This changes my plan directly.');
  });

  it('keeps tier-1 hands when the review fails', async () => {
    const { client } = fakeModel([
      (r) => (r.schema.name === 'ping_review' ? 'garbage' : undefined),
    ]);
    const session = await run('problem', client);
    session.spotlight('security');
    await session.sendUserMessage('Should we require MFA on admin login before the launch date?');
    const errors = ofType(session.events(), 'session:error').map((e) => e.payload.message);
    expect(errors).toEqual([
      expect.stringContaining('Hand-raise review failed; using keyword matches'),
    ]);
    expect(ofType(session.events(), 'agent:domain_ping').length).toBeGreaterThan(1);
  });

  it('stops spending once the session budget is exhausted', async () => {
    const { client } = fakeModel();
    const session = await run('problem', new BudgetedLlmClient(client, 2_000));
    const errors = ofType(session.events(), 'session:error');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.payload.recoverable)).toBe(true);
    expect(errors.some((e) => e.payload.message.includes('Session token budget exhausted'))).toBe(
      true,
    );
    expect(session.status).toBe('awaiting_user');
  });

  it("sends each member's and sub-agent's chosen model, and inherits when none is chosen", async () => {
    const config = structuredClone(council);
    config.models = { member: 'vendor/member-default', subAgent: 'vendor/sub-default' };
    const [chosen, inherited] = config.agents;
    chosen!.model = 'vendor/chosen-member';
    chosen!.subAgents[0]!.model = 'vendor/chosen-sub';
    const { client, requests } = fakeModel();
    await run('problem', client, [], config);

    // A member's own calls are the ones whose prompt lists its own scope tags.
    const modelsOfMember = (agent: typeof chosen) =>
      new Set(
        requests
          .filter(
            (r) =>
              r.schema.name === 'council_turn' &&
              ownTags(r.system).includes(agent!.scope.in[0]!.tag),
          )
          .map((r) => r.model),
      );
    expect(modelsOfMember(chosen)).toEqual(new Set(['vendor/chosen-member']));
    expect(modelsOfMember(inherited)).toEqual(new Set(['vendor/member-default']));
    const subModels = new Set(
      requests.filter((r) => r.schema.name === 'subagent_finding').map((r) => r.model),
    );
    expect(subModels).toEqual(new Set(['vendor/chosen-sub', 'vendor/sub-default']));
  });

  it('leaves the model unset when the council names none (the client default applies)', async () => {
    const { client, requests } = fakeModel();
    await run('problem', client);
    expect(requests.every((r) => r.model === undefined)).toBe(true);
  });
});

describe('web search', () => {
  const index = indexCouncil(council);
  const SHARED = 'https://pages.example/shared';
  const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const subName = (r: LlmRequest) => /You are (.+?), a specialist/.exec(r.system)?.[1] ?? 'x';

  /** Pages the fake search finds: a page every sub-agent finds, plus one per caller. */
  const pagesFor = (r: LlmRequest) =>
    r.tier === 'subagent'
      ? [
          { url: SHARED, title: 'Shared page', content: 'MFA is due before launch.' },
          { url: `https://pages.example/${slug(subName(r))}`, title: subName(r), content: '' },
        ]
      : [
          {
            url: `https://pages.example/member-${ownTags(r.system)[0]}`,
            title: 'Member page',
            content: 'SSO rollout notes.',
          },
          { url: 'https://pages.example/uncited', title: 'Not cited', content: 'Noise.' },
        ];

  /** The fake model, able to search, citing what it finds. */
  function searchingModel(overrides: ((r: LlmRequest, call: number) => unknown)[] = []) {
    const { client, requests } = fakeModel([
      ...overrides,
      (r) =>
        r.schema.name === 'subagent_finding_searched'
          ? {
              findingSummary: 'The shared page says MFA is due before launch.',
              severity: 'notable',
              // Cited in another spelling of the same URL: it is normalised before matching.
              sourceUrls: ['https://PAGES.example/shared'],
            }
          : undefined,
      (r) => {
        if (r.schema.name !== 'council_turn' || !r.webSearch) return undefined;
        const tag = ownTags(r.system)[0]!;
        return {
          claims: [
            {
              text: `From my lane, the page I found settles the ${tag} question before launch.`,
              scopeTag: tag,
              citationsToSubAgents: [],
              citationsToSources: [`https://pages.example/member-${tag}`],
            },
          ],
          deferrals: [],
        };
      },
    ]);
    const searching: LlmClient = {
      provider: client.provider,
      models: client.models,
      supportsWebSearch: true,
      async complete(request) {
        const res = await client.complete(request);
        return request.webSearch ? { ...res, webSources: pagesFor(request) } : res;
      },
    };
    return { client: searching, requests };
  }

  const withSearch = (search: 'sub_agents' | 'everyone') => ({
    ...structuredClone(council),
    web: { search },
  });

  it('lets sub-agents search, and their pages become sources of their member', async () => {
    const { client, requests } = searchingModel();
    const session = await run('problem', client, [], withSearch('sub_agents'));
    const events = session.events();

    expect(ofType(events, 'session:error')).toEqual([]);
    expect(ofType(events, 'session:started')[0]!.payload.provider.webSearch).toBe('sub_agents');
    const subCalls = requests.filter((r) => r.tier === 'subagent');
    expect(subCalls.length).toBeGreaterThan(0);
    for (const r of subCalls.filter((r) => r.schema.name.startsWith('subagent_finding'))) {
      expect(r.webSearch).toEqual({ maxResults: 4 });
      expect(r.schema.name).toBe('subagent_finding_searched');
    }
    // Members do not search in this mode.
    expect(requests.filter((r) => r.tier === 'council' && r.webSearch)).toEqual([]);

    const sources = session.view.sources;
    expect(sources.every((s) => s.origin === 'search' && s.foundBy?.subAgentId)).toBe(true);
    // The page every sub-agent found is one source per member, not one per sub-agent.
    const shared = sources.filter((s) => s.url === `${SHARED}`);
    expect(shared).toHaveLength(council.agents.length);
    expect(new Set(shared.map((s) => s.foundBy!.councilAgentId)).size).toBe(council.agents.length);

    for (const completed of ofType(events, 'subagent:completed')) {
      const { councilAgentId, sourceIds } = completed.payload;
      const own = shared.find((s) => s.foundBy!.councilAgentId === councilAgentId)!;
      expect(sourceIds).toEqual([own.sourceId]);
    }

    // Members read their squad's pages and see which finding rests on which page.
    const position = requests.find((r) => r.schema.name === 'council_turn')!;
    expect(position.user).toContain('found by your sub-agent');
    expect(position.user).toMatch(/\(from pages src-\d+\)/);
    expect(position.user).toContain('MFA is due before launch.');
  });

  it('lets members search for their positions and cite what they found', async () => {
    const { client, requests } = searchingModel();
    const session = await run('problem', client, [], withSearch('everyone'));
    const events = session.events();

    expect(ofType(events, 'session:error')).toEqual([]);
    const positionCalls = requests.filter((r) => r.schema.name === 'council_turn');
    expect(positionCalls.every((r) => r.webSearch?.maxResults === 4)).toBe(true);
    expect(positionCalls[0]!.user).toContain('A web search ran for this turn');

    const memberSources = session.view.sources.filter((s) => s.foundBy?.subAgentId === null);
    // Only the pages a turn cites become sources.
    expect(memberSources.map((s) => s.url).some((u) => u.endsWith('/uncited'))).toBe(false);
    for (const message of ofType(events, 'agent:message')) {
      const cited = message.payload.citationsToSources ?? [];
      expect(cited).toHaveLength(1);
      const source = session.view.sources.find((s) => s.sourceId === cited[0])!;
      expect(source.foundBy).toEqual({
        councilAgentId: message.payload.councilAgentId,
        subAgentId: null,
      });
      // The source exists before the message that cites it.
      expect(
        events.findIndex(
          (e) => e.type === 'source:added' && e.payload.sourceId === source.sourceId,
        ),
      ).toBeLessThan(events.indexOf(message));
    }
  });

  it('does not search again when retrying malformed JSON, and lists the pages instead', async () => {
    let broke = false;
    const { client, requests } = searchingModel([
      (r) => {
        if (broke || r.schema.name !== 'subagent_finding_searched') return undefined;
        broke = true;
        return 'not json';
      },
    ]);
    const session = await run('problem', client, [], withSearch('sub_agents'));
    expect(ofType(session.events(), 'session:error')).toEqual([]);
    const first = requests.findIndex((r) => r.schema.name === 'subagent_finding_searched');
    const retry = requests
      .slice(first + 1)
      .find((r) => r.system === requests[first]!.system && r.user.includes('could not be used'))!;
    expect(retry.webSearch).toBeUndefined();
    expect(retry.user).toContain(
      `Your web search found these pages (cite one by its exact URL):\n- Shared page — ${SHARED}`,
    );
  });

  it('gives a guardrail repair the pages the first attempt found, so it can still cite them', async () => {
    let poisoned = false;
    const { client, requests } = searchingModel([
      (r) => {
        if (poisoned || r.schema.name !== 'council_turn' || !r.webSearch) return undefined;
        if (!ownTags(r.system).includes(index.agent('security')!.scope.in[0]!.tag))
          return undefined;
        poisoned = true;
        return {
          claims: [
            {
              text: 'From my lane, this needs a decision before launch.',
              scopeTag: 'no.such-tag',
              citationsToSubAgents: [],
              citationsToSources: [],
            },
          ],
          deferrals: [],
        };
      },
      (r) => {
        if (!r.user.includes('Answer again') || r.schema.name !== 'council_turn') return undefined;
        const tag = ownTags(r.system)[0]!;
        const url = /https:\/\/pages\.example\/member-[^\s:]+/.exec(r.user)?.[0];
        return {
          claims: [
            {
              text: `From my lane, the page I found settles the ${tag} question before launch.`,
              scopeTag: tag,
              citationsToSubAgents: [],
              citationsToSources: url ? [url] : [],
            },
          ],
          deferrals: [],
        };
      },
    ]);
    const session = await run('problem', client, [], withSearch('everyone'));
    const repair = requests.find((r) => r.user.includes('Answer again'))!;
    expect(repair.webSearch).toBeUndefined();
    expect(repair.user).toContain('Your web search found these pages');
    const message = ofType(session.events(), 'agent:message').find(
      (m) => m.payload.councilAgentId === 'security',
    )!;
    const [cited] = message.payload.citationsToSources ?? [];
    const source = session.view.sources.find((s) => s.sourceId === cited)!;
    expect(source.foundBy).toEqual({ councilAgentId: 'security', subAgentId: null });
  });

  it('works without search, and says so, when the provider cannot search', async () => {
    const { client, requests } = fakeModel();
    const session = await run('problem', client, [], withSearch('everyone'));
    const events = session.events();
    expect(ofType(events, 'session:error').map((e) => e.payload)).toEqual([
      expect.objectContaining({ code: 'WEB_SEARCH_UNAVAILABLE', recoverable: true }),
    ]);
    expect(ofType(events, 'session:started')[0]!.payload.provider).not.toHaveProperty('webSearch');
    expect(requests.some((r) => r.webSearch)).toBe(false);
    expect(session.status).toBe('awaiting_user');
  });
});
