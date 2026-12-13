import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { ModelCatalog, UserSettings } from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { KeyCheck, OpenRouterApi } from '../src/openrouter/openrouter-api.js';
import { TEST_DATABASE_URL, resetDatabase, signUp, startApp, waitFor } from './harness.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/openrouter-models.json', import.meta.url));
const SECRET = 'test-auth-secret-that-is-long-enough-1234';
const GOOD_KEY = 'sk-or-v1-good0000000000000000000000000000000abcd';
const BAD_KEY = 'sk-or-v1-bad00000000000000000000000000000000wxyz';

/** Captures chat-completion calls made on a user's key and fails them (no real model). */
interface FakeOpenRouter {
  server: Server;
  url: string;
  calls: { authorization: string | undefined; body: { model: string } }[];
}

async function startFakeOpenRouter(): Promise<FakeOpenRouter> {
  const calls: FakeOpenRouter['calls'] = [];
  const read = async (req: IncomingMessage) => {
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    return raw;
  };
  const server = createServer((req, res) => {
    void read(req).then((raw) => {
      calls.push({
        authorization: req.headers.authorization,
        body: JSON.parse(raw || '{}') as { model: string },
      });
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'fake OpenRouter: no model here', code: 400 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}/api/v1`, calls };
}

const fakeApi = (): OpenRouterApi => ({
  verifyKey: (key: string): Promise<KeyCheck> =>
    key === GOOD_KEY ? Promise.resolve('valid') : Promise.resolve('invalid'),
  listModels: () => Promise.reject(new Error('not used')),
});

let app: NestFastifyApplication;
let openRouter: FakeOpenRouter;
let cookie: string;
let userId: string;

beforeAll(async () => {
  await resetDatabase();
  openRouter = await startFakeOpenRouter();
  app = await startApp({
    env: { AUTH_SECRET: SECRET, MODELS_FIXTURE: FIXTURE, OPENROUTER_BASE_URL: openRouter.url },
    openRouterApi: fakeApi(),
  });
});
beforeEach(async () => {
  await resetDatabase();
  openRouter.calls.length = 0;
  ({ cookie, userId } = await signUp(app, 'keyholder@example.com'));
});
afterAll(async () => {
  await app.close();
  await new Promise((resolve) => openRouter.server.close(resolve));
});

const call = (
  method: 'GET' | 'PUT' | 'DELETE' | 'POST',
  url: string,
  payload?: object,
  as = cookie,
) =>
  app.inject({ method, url, headers: as ? { cookie: as } : {}, ...(payload ? { payload } : {}) });

describe('/api/models', () => {
  it('lists council-capable models for anyone, from the fixture in tests', async () => {
    const fixtureApp = await startApp({ env: { MODELS_FIXTURE: FIXTURE } });
    try {
      const res = await fixtureApp.inject({ method: 'GET', url: '/api/models' });
      expect(res.statusCode).toBe(200);
      const catalog = res.json<ModelCatalog>();
      expect(catalog.models).toHaveLength(5);
      expect(catalog.models.map((m) => m.id)).not.toContain('vendor/no-structured-output');
    } finally {
      await fixtureApp.close();
    }
  });

  it('answers 503 when OpenRouter cannot be reached and nothing is cached', async () => {
    const res = await call('GET', '/api/models');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: 'MODELS_UNAVAILABLE' });
  });
});

describe('/api/me/settings', () => {
  it('needs an account', async () => {
    expect((await call('GET', '/api/me/settings', undefined, '')).statusCode).toBe(401);
  });

  it('starts empty, in demo mode, with the server defaults shown', async () => {
    const settings = (await call('GET', '/api/me/settings')).json<UserSettings>();
    expect(settings).toEqual({
      openrouterKey: null,
      defaultModels: { member: null, subAgent: null },
      serverDefaults: { member: 'google/gemini-3.8-flash', subAgent: 'anthropic/claude-haiku-5.5' },
      llmAccess: 'demo',
      keyStorageAvailable: true,
    });
  });

  it('saves default models and validates them', async () => {
    const saved = await call('PUT', '/api/me/settings', {
      defaultModels: { member: 'openai/gpt-5.2-mini', subAgent: null },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<UserSettings>().defaultModels).toEqual({
      member: 'openai/gpt-5.2-mini',
      subAgent: null,
    });
    const bad = await call('PUT', '/api/me/settings', {
      defaultModels: { member: 'not a model', subAgent: null },
    });
    expect(bad.statusCode).toBe(422);
  });
});

describe('/api/me/openrouter-key', () => {
  it('verifies, stores sealed, and never returns the key', async () => {
    const res = await call('PUT', '/api/me/openrouter-key', { key: GOOD_KEY });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(GOOD_KEY);
    const settings = res.json<UserSettings>();
    expect(settings.openrouterKey).toMatchObject({ last4: 'abcd' });
    expect(settings.llmAccess).toBe('own-key');

    const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query<{ openrouter_key_sealed: string }>(
        'select openrouter_key_sealed from user_settings where user_id = $1',
        [userId],
      );
      expect(rows[0]?.openrouter_key_sealed).toMatch(/^v1\./);
      expect(rows[0]?.openrouter_key_sealed).not.toContain('good');
    } finally {
      await client.end();
    }
  });

  it('refuses a key OpenRouter rejects, or one that is malformed', async () => {
    const rejected = await call('PUT', '/api/me/openrouter-key', { key: BAD_KEY });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json()).toMatchObject({ issues: [{ path: 'key' }] });
    expect((await call('PUT', '/api/me/openrouter-key', { key: 'hello' })).statusCode).toBe(422);
    expect((await call('GET', '/api/me/settings')).json<UserSettings>().openrouterKey).toBeNull();
  });

  it('removes the key, back to demo mode', async () => {
    await call('PUT', '/api/me/openrouter-key', { key: GOOD_KEY });
    const res = await call('DELETE', '/api/me/openrouter-key');
    expect(res.json<UserSettings>()).toMatchObject({ openrouterKey: null, llmAccess: 'demo' });
  });

  it('cannot store keys when the server has no AUTH_SECRET', async () => {
    const noSecret = await startApp({ openRouterApi: fakeApi() });
    try {
      const { cookie: other } = await signUp(noSecret, 'nosecret@example.com');
      const res = await noSecret.inject({
        method: 'PUT',
        url: '/api/me/openrouter-key',
        headers: { cookie: other },
        payload: { key: GOOD_KEY },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: 'KEY_STORAGE_UNAVAILABLE' });
      const settings = await noSecret.inject({
        method: 'GET',
        url: '/api/me/settings',
        headers: { cookie: other },
      });
      expect(settings.json<UserSettings>().keyStorageAvailable).toBe(false);
    } finally {
      await noSecret.close();
    }
  });
});

describe('running on the user’s own key', () => {
  it("calls OpenRouter with the user's key and the council's chosen models", async () => {
    await call('PUT', '/api/me/openrouter-key', { key: GOOD_KEY });
    await call('PUT', '/api/me/settings', {
      defaultModels: { member: 'openai/gpt-5.2-mini', subAgent: 'vendor/user-sub-default' },
    });
    const clone = await call('POST', '/api/councils/strategy-council/clone', { name: 'Keyed' });
    const council = clone.json<{ id: string; config: Record<string, unknown> }>();
    const config = { ...council.config, models: { member: 'anthropic/claude-haiku-5.5' } };
    expect((await call('PUT', `/api/councils/${council.id}`, config)).statusCode).toBe(200);

    const started = await call('POST', '/api/sessions', {
      councilId: council.id,
      mode: 'problem',
      prompt: 'Run on my key',
      seed: 9,
    });
    expect(started.statusCode).toBe(201);
    expect(started.json<{ session: { providerKind: string } }>().session.providerKind).toBe(
      'openrouter',
    );

    // Sub-agents run first; wait until a member has drafted too.
    const memberModel = 'anthropic/claude-haiku-5.5';
    await waitFor(
      () =>
        Promise.resolve(openRouter.calls.some((c) => c.body.model === memberModel) || undefined),
      15_000,
    );
    expect(new Set(openRouter.calls.map((c) => c.authorization))).toEqual(
      new Set([`Bearer ${GOOD_KEY}`]),
    );
    // Members use the council's choice; sub-agents inherit the user's default; the user's
    // member default is overridden by the council and never used.
    expect(new Set(openRouter.calls.map((c) => c.body.model))).toEqual(
      new Set(['vendor/user-sub-default', memberModel]),
    );
    const id = started.json<{ session: { id: string } }>().session.id;
    await call('POST', `/api/sessions/${id}/close`);
  });

  it("answers the user's assistant with their key and default model", async () => {
    expect((await call('GET', '/api/assistant/status')).json()).toMatchObject({ brain: 'rules' });
    await call('PUT', '/api/me/openrouter-key', { key: GOOD_KEY });
    await call('PUT', '/api/me/settings', {
      defaultModels: { member: 'openai/gpt-5.2-mini', subAgent: null },
    });
    expect((await call('GET', '/api/assistant/status')).json()).toEqual({
      brain: 'llm',
      provider: 'openrouter',
      model: 'openai/gpt-5.2-mini',
    });
  });
});
