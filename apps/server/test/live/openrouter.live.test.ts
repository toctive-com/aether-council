import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { findPresetCouncil, type CouncilEvent, type EventOfType } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../../src/config.js';
import { createEngineFactory } from '../../src/engine/engine-factory.js';
import type { LlmResponseStore } from '../../src/engine/llm/caching-client.js';
import { createOpenRouterClient } from '../../src/engine/llm/openai-compatible-client.js';
import { OUTPUTS } from '../../src/engine/llm/output-schemas.js';
import { parseStructured } from '../../src/engine/llm/json.js';
import { createInstantClock } from '../../src/orchestrator/clock.js';
import { CouncilSession } from '../../src/orchestrator/council-session.js';

/*
 * Opt-in smoke test against the real OpenRouter API. Spends real tokens (bounded by the
 * session budget). Run with: pnpm test:live  (needs OPENROUTER_API_KEY, COUNCIL_MODEL and
 * SUBAGENT_MODEL in the environment or the repo-root .env).
 */
const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const enabled =
  process.env.LIVE_LLM === '1' &&
  Boolean(
    process.env.OPENROUTER_API_KEY && process.env.COUNCIL_MODEL && process.env.SUBAGENT_MODEL,
  );

const memoryStore = (): LlmResponseStore => {
  const map = new Map<string, Awaited<ReturnType<LlmResponseStore['get']>>>();
  return {
    get: (k) => Promise.resolve(map.get(k) ?? null),
    put: (k, _p, _m, r) => (map.set(k, r), Promise.resolve()),
  };
};

const ofType = <T extends CouncilEvent['type']>(events: readonly CouncilEvent[], type: T) =>
  events.filter((e): e is EventOfType<T> => e.type === type);

describe.skipIf(!enabled)('live: OpenRouter', () => {
  it('searches the web once and returns the pages it found', { timeout: 120_000 }, async () => {
    const client = createOpenRouterClient({
      apiKey: process.env.OPENROUTER_API_KEY!,
      baseURL: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1',
      appName: 'AetherCouncil live test',
      models: { council: process.env.COUNCIL_MODEL!, subAgent: process.env.SUBAGENT_MODEL! },
      // Claude 5 models on OpenRouter reject a temperature, so none is sent.
      temperature: null,
    });
    const res = await client.complete({
      tier: 'subagent',
      system: 'You are a research sub-agent. Reply with JSON only, matching the provided schema.',
      user: 'What does the HTTP 418 status code mean? Return one finding and list the URLs of the pages it relies on in sourceUrls.',
      schema: { name: OUTPUTS.searchedFinding.name, json: OUTPUTS.searchedFinding.json },
      maxTokens: 2000,
      webSearch: { maxResults: 2 },
    });
    const finding = parseStructured(res.text, OUTPUTS.searchedFinding.schema);
    expect(finding.findingSummary.length).toBeGreaterThan(0);
    expect(res.webSources?.length).toBeGreaterThan(0);
    for (const page of res.webSources ?? []) expect(page.url).toMatch(/^https?:\/\//);
  });

  it('runs a full problem round with in-scope, cited claims', { timeout: 600_000 }, async () => {
    const config = loadServerConfig({
      ...process.env,
      LLM_PROVIDER: 'openrouter',
      SESSION_TOKEN_BUDGET: process.env.SESSION_TOKEN_BUDGET ?? '250000',
    });
    const council = findPresetCouncil('strategy-council')!;
    const session = new CouncilSession({
      council,
      mode: 'problem',
      prompt:
        'Should a 12-person SaaS startup rebuild its checkout as microservices six weeks before Black Friday?',
      engine: createEngineFactory(
        config.llm,
        memoryStore(),
      )({
        agentCount: council.agents.length,
        subAgentCount: council.agents.reduce((n, a) => n + a.subAgents.length, 0),
      }),
      seed: 7,
      clock: createInstantClock(),
      timing: { tokenDelayMs: 0, subAgentDelayMs: 0, turnGapMs: 0 },
    });
    await session.start();
    const events = session.events();

    const fatal = ofType(events, 'session:error').filter((e) => !e.payload.recoverable);
    expect(fatal).toEqual([]);
    expect(session.status).toBe('awaiting_user');

    const messages = ofType(events, 'agent:message');
    const speakers = new Set(
      messages.filter((m) => m.payload.claims.length > 0).map((m) => m.payload.councilAgentId),
    );
    expect(speakers.size).toBeGreaterThanOrEqual(4);
    for (const m of messages) {
      const own = council.agents
        .find((a) => a.id === m.payload.councilAgentId)!
        .scope.in.map((s) => s.tag);
      for (const tag of m.payload.scopeTags) expect(own).toContain(tag);
    }

    const recoverable = ofType(events, 'session:error').map((e) => e.payload.message);
    const violations = ofType(events, 'agent:scope_violation').map(
      (v) => `${v.payload.councilAgentId}: ${v.payload.detail}`,
    );
    process.stdout.write(
      [
        `speakers=${speakers.size}/6, messages=${messages.length}, violations=${violations.length}, recoverable errors=${recoverable.length}`,
        ...violations.map((v) => `  violation ${v}`),
        ...recoverable.map((e) => `  error ${e}`),
        ...messages
          .slice(0, 2)
          .map((m) => `  ${m.payload.councilAgentId}: ${m.payload.text.slice(0, 200)}`),
      ].join('\n') + '\n',
    );
  });
});
