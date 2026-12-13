import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SessionView } from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockCouncilEngine } from '../src/mock/mock-engine.js';
import { systemClock, type Clock } from '../src/orchestrator/clock.js';
import { TEST_DATABASE_URL, resetDatabase, signUp, startApp, waitFor } from './harness.js';

let app: NestFastifyApplication;

interface Detail {
  session: { id: string; status: string; lastSeq: number; councilName: string };
  status: string;
  live: boolean;
  view: SessionView | null;
  readsLinks: boolean;
}

const post = (url: string, payload?: object) =>
  app.inject({ method: 'POST', url, ...(payload ? { payload } : {}) });
const detail = async (id: string) =>
  (await app.inject({ method: 'GET', url: `/api/sessions/${id}` })).json<Detail>();

async function createSession(payload: object = {}): Promise<string> {
  const res = await post('/api/sessions', {
    councilId: 'strategy-council',
    mode: 'problem',
    prompt: 'Should we rebuild our checkout as microservices before Black Friday?',
    seed: 42,
    ...payload,
  });
  expect(res.statusCode).toBe(201);
  return res.json<Detail>().session.id;
}

const awaitingUser = (id: string) =>
  waitFor(async () => {
    const d = await detail(id);
    return d.status === 'awaiting_user' ? d : undefined;
  });

async function storedEvents(id: string): Promise<{ seq: number; type: string }[]> {
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ seq: number; type: string }>(
      'select seq, type from session_events where session_id = $1 order by seq',
      [id],
    );
    return rows;
  } finally {
    await client.end();
  }
}

// Reset once: sessions keep persisting in the background after a test's assertions finish,
// so truncating between tests would race with their writes. Every test uses its own sessions.
beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('session lifecycle', () => {
  it('runs a round to awaiting_user and persists every event in order', async () => {
    const id = await createSession();
    const done = await awaitingUser(id);
    expect(done.live).toBe(true);
    expect(done.view?.summary).not.toBeNull();
    expect(done.session.councilName).toBe('Strategy Council');

    const stored = await waitFor(async () => {
      const rows = await storedEvents(id);
      return rows.length === done.view!.lastSeq ? rows : undefined;
    });
    expect(stored.map((r) => r.seq)).toEqual(stored.map((_, i) => i + 1));
    expect(stored[0]!.type).toBe('session:started');

    // A guest's session is reachable by its link but never listed.
    const list = await app.inject({ method: 'GET', url: '/api/sessions' });
    expect(list.json()).toEqual([]);
  });

  it('serves the 1-on-1 spotlight: spotlight, message, invite, dismiss, close', async () => {
    const id = await createSession();
    await awaitingUser(id);

    expect((await post(`/api/sessions/${id}/spotlight`, { agentId: 'security' })).statusCode).toBe(
      204,
    );
    const sent = await post(`/api/sessions/${id}/messages`, {
      text: 'Should we add a review gate and MFA on admin login before the launch date?',
    });
    expect(sent.statusCode).toBe(202);
    const after = await awaitingUser(id);
    const raised = Object.entries(after.view!.agents)
      .filter(([, a]) => a.pendingPing)
      .map(([agentId]) => agentId);
    expect(raised.length).toBeGreaterThan(0);

    expect((await post(`/api/sessions/${id}/invite`, { agentId: raised[0] })).statusCode).toBe(202);
    await awaitingUser(id);
    if (raised[1])
      expect((await post(`/api/sessions/${id}/dismiss`, { agentId: raised[1] })).statusCode).toBe(
        204,
      );

    expect((await post(`/api/sessions/${id}/close`)).statusCode).toBe(204);
    const closed = await detail(id);
    expect(closed).toMatchObject({ live: false, status: 'closed' });
    expect(closed.view?.closed).toBe('completed');
    expect((await post(`/api/sessions/${id}/messages`, { text: 'hello?' })).json()).toMatchObject({
      error: 'SESSION_NOT_LIVE',
    });
  });

  it('lets the user ask the Head of Council, who can address members', async () => {
    const id = await createSession();
    await awaitingUser(id);
    const replied = (count: number) =>
      waitFor(async () => {
        const d = await detail(id);
        const replies = d.view!.head.chat.filter((m) => m.role === 'head');
        return replies.length >= count && !d.view!.head.working ? d : undefined;
      });

    expect((await post(`/api/sessions/${id}/head`, { text: 'Summarise so far' })).statusCode).toBe(
      202,
    );
    const summarised = await replied(1);
    expect(summarised.view!.head.latestSummary?.citations.length).toBeGreaterThan(0);

    expect(
      (await post(`/api/sessions/${id}/head`, { text: 'ask security about the launch date' }))
        .statusCode,
    ).toBe(202);
    const asked = await replied(2);
    await awaitingUser(id);
    expect(asked.view!.transcript.some((e) => e.kind === 'head_directive')).toBe(true);
    expect((await post(`/api/sessions/${id}/head`, { text: ' ' })).statusCode).toBe(422);

    // The persister writes in batches; wait until the Head's events are all stored.
    const types = await waitFor(async () => {
      const head = (await storedEvents(id)).map((e) => e.type).filter((t) => t.startsWith('head:'));
      return head.length >= 9 ? head : undefined;
    });
    expect(types).toEqual([
      'head:asked',
      'head:working',
      'head:replied',
      'head:working',
      'head:asked',
      'head:working',
      'head:directed',
      'head:replied',
      'head:working',
    ]);
    await post(`/api/sessions/${id}/close`);
  });

  it('pauses, steps and resumes through the pacing endpoint', async () => {
    const id = await createSession({ pacing: { paused: true } });
    const started = await detail(id);
    expect(started.view!.pacing).toEqual({ speed: 1, paused: true });
    expect(started.view!.phase).toBe('dispatch');

    expect((await post(`/api/sessions/${id}/pacing`, { step: true })).statusCode).toBe(204);
    await waitFor(async () => ((await detail(id)).view!.lastSeq >= 3 ? true : undefined));
    expect((await post(`/api/sessions/${id}/pacing`, { speed: 2, paused: false })).statusCode).toBe(
      204,
    );
    const done = await awaitingUser(id);
    expect(done.view!.pacing).toEqual({ speed: 2, paused: false });
  });
});

describe('session errors', () => {
  it.each([
    [
      'unknown council',
      { councilId: 'nope', mode: 'problem', prompt: 'x' },
      404,
      'COUNCIL_NOT_FOUND',
    ],
    [
      'empty prompt',
      { councilId: 'strategy-council', mode: 'problem', prompt: '   ' },
      422,
      'VALIDATION_FAILED',
    ],
    [
      'unknown mode',
      { councilId: 'strategy-council', mode: 'vote', prompt: 'x' },
      422,
      'VALIDATION_FAILED',
    ],
    [
      'oversized seed',
      { councilId: 'strategy-council', mode: 'goal', prompt: 'x', seed: 2 ** 40 },
      422,
      'VALIDATION_FAILED',
    ],
  ])('rejects %s', async (_, payload, status, error) => {
    const res = await post('/api/sessions', payload);
    expect(res.statusCode).toBe(status);
    expect(res.json<{ error: string }>().error).toBe(error);
  });

  it('maps command errors to 404 / 409 / 422', async () => {
    expect(
      (await post('/api/sessions/missing/spotlight', { agentId: 'security' })).statusCode,
    ).toBe(404);

    const id = await createSession({ pacing: { paused: true } });
    const busy = await post(`/api/sessions/${id}/spotlight`, { agentId: 'security' });
    expect(busy.statusCode).toBe(409);
    expect(busy.json()).toEqual({
      error: 'INVALID_STATE',
      message: 'Cannot spotlight while the session is running',
    });
    await post(`/api/sessions/${id}/pacing`, { paused: false });
    await awaitingUser(id);

    expect(
      (await post(`/api/sessions/${id}/spotlight`, { agentId: 'legal' })).json(),
    ).toMatchObject({
      error: 'UNKNOWN_AGENT',
    });
    expect((await post(`/api/sessions/${id}/invite`, { agentId: 'product' })).statusCode).toBe(409);
    expect((await post(`/api/sessions/${id}/messages`, { text: '  ' })).statusCode).toBe(422);
    expect((await post(`/api/sessions/${id}/pacing`, {})).statusCode).toBe(422);
  });
});

describe('restart', () => {
  it('marks sessions left live by a previous process as interrupted and serves them read-only', async () => {
    const id = await createSession();
    await awaitingUser(id);
    await waitFor(async () =>
      (await storedEvents(id)).length === (await detail(id)).view!.lastSeq ? true : undefined,
    );

    const second = await startApp(); // a fresh process: empty registry, same database
    try {
      const res = await second.inject({ method: 'GET', url: `/api/sessions/${id}` });
      const stored = res.json<Detail>();
      expect(stored).toMatchObject({ live: false, status: 'interrupted' });
      expect(stored.view?.summary).not.toBeNull();
      const cmd = await second.inject({
        method: 'POST',
        url: `/api/sessions/${id}/spotlight`,
        payload: { agentId: 'security' },
      });
      expect(cmd.json()).toMatchObject({ error: 'SESSION_NOT_LIVE' });
    } finally {
      await second.close();
    }
  });
});

describe('ending badly', () => {
  it('still releases a session whose event log can no longer be written', async () => {
    const id = await createSession();
    await awaitingUser(id);
    await waitFor(async () =>
      (await storedEvents(id)).length === (await detail(id)).view!.lastSeq ? true : undefined,
    );
    // Break the stored log's continuity, as a lost write would: the next batch is refused.
    const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    try {
      await client.query('update sessions set last_seq = 0 where id = $1', [id]);
    } finally {
      await client.end();
    }

    const close = await post(`/api/sessions/${id}/close`);
    expect(close.statusCode).toBe(204);
    expect((await detail(id)).live).toBe(false);
    const cmd = await post(`/api/sessions/${id}/spotlight`, { agentId: 'security' });
    expect(cmd.json()).toMatchObject({ error: 'SESSION_NOT_LIVE' });
    // Closing again is a no-op, not a repeat of the failure.
    expect((await post(`/api/sessions/${id}/close`)).statusCode).toBe(204);
  });

  it('answers SESSION_NOT_LIVE once a session has failed fatally, and releases it', async () => {
    // Every pacing wait fails: the round dies with an unexpected (fatal) orchestrator error.
    const failingClock: Clock = {
      now: () => systemClock.now(),
      sleep: () => Promise.reject(new Error('clock broke')),
    };
    const broken = await startApp({ clock: failingClock });
    try {
      const res = await broken.inject({
        method: 'POST',
        url: '/api/sessions',
        payload: { councilId: 'strategy-council', mode: 'problem', prompt: 'Will it hold?' },
      });
      expect(res.statusCode).toBe(201);
      const id = res.json<Detail>().session.id;
      const ended = await waitFor(async () => {
        const d = (
          await broken.inject({ method: 'GET', url: `/api/sessions/${id}` })
        ).json<Detail>();
        return d.live ? undefined : d;
      });
      expect(ended.view?.closed).toBe('error');
      expect(ended.view?.lastError?.code).toBe('ORCHESTRATOR_ERROR');
      const cmd = await broken.inject({
        method: 'POST',
        url: `/api/sessions/${id}/messages`,
        payload: { text: 'Hello?' },
      });
      expect(cmd.statusCode).toBe(409);
      expect(cmd.json()).toMatchObject({ error: 'SESSION_NOT_LIVE' });
    } finally {
      await broken.close();
    }
  });
});

describe('session ownership', () => {
  const as = (cookie: string) => ({ cookie });
  const start = (cookie: string, councilId = 'strategy-council') =>
    app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: as(cookie),
      payload: { councilId, mode: 'problem', prompt: 'Ownership check', seed: 1 },
    });

  it("lists a user's own sessions and hides them from everyone else", async () => {
    const ann = await signUp(app, 'sessions-ann@example.com');
    const bob = await signUp(app, 'sessions-bob@example.com');
    const created = await start(ann.cookie);
    expect(created.statusCode).toBe(201);
    const id = created.json<Detail>().session.id;
    expect(created.json<{ session: { ownerId: string } }>().session.ownerId).toBe(ann.userId);

    const annList = await app.inject({
      method: 'GET',
      url: '/api/sessions',
      headers: as(ann.cookie),
    });
    expect(annList.json<{ id: string }[]>().map((s) => s.id)).toContain(id);
    const bobList = await app.inject({
      method: 'GET',
      url: '/api/sessions',
      headers: as(bob.cookie),
    });
    expect(bobList.json<{ id: string }[]>().map((s) => s.id)).not.toContain(id);

    // Every way in answers 404 for someone else, exactly like an unknown id.
    for (const [cookie, expected] of [
      [bob.cookie, 404],
      ['', 404],
      [ann.cookie, 200],
    ] as const) {
      const headers = cookie ? as(cookie) : {};
      expect(
        (await app.inject({ method: 'GET', url: `/api/sessions/${id}`, headers })).statusCode,
      ).toBe(expected);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/sessions/${id}/export?format=json`,
            headers,
          })
        ).statusCode,
      ).toBe(expected === 200 ? 200 : 404);
    }
    for (const cookie of [bob.cookie, '']) {
      const headers = cookie ? as(cookie) : {};
      const res = await app.inject({
        method: 'POST',
        url: `/api/sessions/${id}/messages`,
        headers,
        payload: { text: 'hijack' },
      });
      expect(res.statusCode).toBe(404);
      const head = await app.inject({
        method: 'POST',
        url: `/api/sessions/${id}/head`,
        headers,
        payload: { text: 'summarise' },
      });
      expect(head.statusCode).toBe(404);
      const stream = await app.inject({
        method: 'GET',
        url: `/api/sessions/${id}/stream`,
        headers,
      });
      expect(stream.statusCode).toBe(404);
      const close = await app.inject({ method: 'POST', url: `/api/sessions/${id}/close`, headers });
      expect(close.statusCode).toBe(404);
    }
    await app.inject({ method: 'POST', url: `/api/sessions/${id}/close`, headers: as(ann.cookie) });
  });

  it("refuses to run someone else's council, and guests may run templates only", async () => {
    const ann = await signUp(app, 'sessions-owner@example.com');
    const bob = await signUp(app, 'sessions-other@example.com');
    const council = (
      await app.inject({
        method: 'POST',
        url: '/api/councils/strategy-council/clone',
        headers: as(ann.cookie),
        payload: { name: 'Ann Private Strategy' },
      })
    ).json<{ id: string }>();
    expect((await start(bob.cookie, council.id)).statusCode).toBe(404);
    expect((await start('', council.id)).statusCode).toBe(404);
    const own = await start(ann.cookie, council.id);
    expect(own.statusCode).toBe(201);
    await app.inject({
      method: 'POST',
      url: `/api/sessions/${own.json<Detail>().session.id}/close`,
      headers: as(ann.cookie),
    });
  });
});

describe('which engine a session gets', () => {
  async function withSpyEngine(env: Record<string, string>) {
    const calls: number[] = [];
    const spied = await startApp({
      env,
      engineFactory: (context) => {
        calls.push(context.agentCount);
        return new MockCouncilEngine();
      },
    });
    const payload = { councilId: 'strategy-council', mode: 'problem', prompt: 'Which?', seed: 3 };
    const start = (cookie?: string) =>
      spied.inject({
        method: 'POST',
        url: '/api/sessions',
        payload,
        ...(cookie ? { headers: { cookie } } : {}),
      });
    return { app: spied, calls, start };
  }

  it('guests always run on the offline demo engine, never the configured one', async () => {
    const { app: spied, calls, start } = await withSpyEngine({ PLATFORM_KEY_FOR_USERS: 'true' });
    try {
      expect((await start()).statusCode).toBe(201);
      expect(calls).toEqual([]);
      const { cookie } = await signUp(spied, 'platform-user@example.com');
      expect((await start(cookie)).statusCode).toBe(201);
      expect(calls).toEqual([6]);
    } finally {
      await spied.close();
    }
  });

  it('signed-in users without a key get the demo unless the operator shares the platform', async () => {
    const { app: spied, calls, start } = await withSpyEngine({});
    try {
      const { cookie } = await signUp(spied, 'keyless-user@example.com');
      const res = await start(cookie);
      expect(res.statusCode).toBe(201);
      expect(res.json<{ session: { providerKind: string } }>().session.providerKind).toBe('mock');
      expect(calls).toEqual([]);
    } finally {
      await spied.close();
    }
  });
});

describe('links in a session', () => {
  it('reads links for signed-in users only, and never private addresses unless allowed', async () => {
    const page = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<html><head><title>Study</title></head><body><p>Conversion fell 8%.</p></body></html>',
      );
    });
    await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/study`;
    const local = await startApp({ env: { WEB_FETCH_ALLOW_PRIVATE: 'true' } });
    try {
      const run = async (target: NestFastifyApplication, cookie?: string) => {
        const res = await target.inject({
          method: 'POST',
          url: '/api/sessions',
          payload: {
            councilId: 'strategy-council',
            mode: 'problem',
            prompt: `Read ${url}`,
            seed: 5,
          },
          ...(cookie ? { headers: { cookie } } : {}),
        });
        expect(res.statusCode).toBe(201);
        const id = res.json<Detail>().session.id;
        return waitFor(async () => {
          const d = (
            await target.inject({
              method: 'GET',
              url: `/api/sessions/${id}`,
              ...(cookie ? { headers: { cookie } } : {}),
            })
          ).json<Detail>();
          return d.status === 'awaiting_user' ? d : undefined;
        });
      };

      const { cookie } = await signUp(local, 'links-user@example.com');
      const signedIn = await run(local, cookie);
      // The page tells its composers whether links are read, from the session, not the viewer.
      expect(signedIn.readsLinks).toBe(true);
      const read = signedIn.view!;
      expect(read.sources.map((s) => [s.sourceId, s.status, s.title, s.text])).toEqual([
        ['src-1', 'read', 'Study', 'Conversion fell 8%.'],
      ]);
      expect(
        read.transcript.some((e) => e.kind === 'agent' && e.citationsToSources.length > 0),
      ).toBe(true);

      const guest = await run(local); // a guest: links stay text
      expect(guest.readsLinks).toBe(false);
      expect(guest.view!.sources).toEqual([]);

      // The default server refuses private addresses, and says why.
      const strict = await signUp(app, 'links-strict@example.com');
      const refused = (await run(app, strict.cookie)).view!;
      expect(refused.sources[0]).toMatchObject({
        status: 'failed',
        error: expect.stringMatching(/private or local network/) as unknown,
      });
    } finally {
      await local.close();
      await new Promise<void>((resolve) => page.close(() => resolve()));
    }
  });
});
