import { findPresetCouncil, type CouncilConfig } from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, signUp, startApp } from './harness.js';

let app: NestFastifyApplication;
/** Signed-in user the tests act as unless they pass their own `cookie` header. */
let cookie: string;

type InjectOptions = Parameters<NestFastifyApplication['inject']>[0] & object;
const inject = (options: InjectOptions & { headers?: Record<string, string> }) =>
  app.inject({ ...options, headers: { cookie, ...options.headers } });

/** A user council derived from a preset under a new id. */
function customCouncil(id = 'my-council'): CouncilConfig {
  const council = structuredClone(findPresetCouncil('strategy-council')!);
  return { ...council, id, name: 'My Council' };
}

beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
});
beforeEach(async () => {
  await resetDatabase();
  ({ cookie } = await signUp(app));
});
afterAll(async () => {
  await app.close();
});

describe('/api/councils', () => {
  it('lists the three presets first', async () => {
    await inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil('aaa-first-alphabetically'),
    });
    const res = await inject({ method: 'GET', url: '/api/councils' });
    expect(res.statusCode).toBe(200);
    const list = res.json<{ id: string; isPreset: boolean; agentCount: number }[]>();
    expect(list.map((c) => c.id)).toEqual([
      'design-council',
      'programming-council',
      'strategy-council',
      'aaa-first-alphabetically',
    ]);
    expect(list[0]).toMatchObject({ isPreset: true, agentCount: 6 });
  });

  it('returns a full council config by id, and 404 for unknown ids', async () => {
    const res = await inject({ method: 'GET', url: '/api/councils/strategy-council' });
    expect(res.json<{ config: CouncilConfig }>().config.agents).toHaveLength(6);
    const missing = await inject({ method: 'GET', url: '/api/councils/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'COUNCIL_NOT_FOUND', message: 'No council "nope"' });
    expect((await inject({ method: 'GET', url: '/api/councils/Bad Id' })).statusCode).toBe(422);
  });

  it('creates, updates and deletes a user council', async () => {
    const created = await inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil(),
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ id: 'my-council', isPreset: false });

    const duplicate = await inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil(),
    });
    expect(duplicate.statusCode).toBe(409);

    const renamed = { ...customCouncil(), name: 'Renamed' };
    const updated = await inject({
      method: 'PUT',
      url: '/api/councils/my-council',
      payload: renamed,
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ name: 'Renamed' });

    const deleted = await inject({ method: 'DELETE', url: '/api/councils/my-council' });
    expect(deleted.statusCode).toBe(204);
    expect((await inject({ method: 'GET', url: '/api/councils/my-council' })).statusCode).toBe(404);
  });

  it('rejects invalid configs with field-level issues', async () => {
    const bad = customCouncil();
    bad.agents[0]!.watches = ['arch.latency'];
    const res = await inject({ method: 'POST', url: '/api/councils', payload: bad });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({
      error: 'VALIDATION_FAILED',
      message: 'The council configuration is invalid',
      issues: [
        { path: 'agents.0.watches.0', message: 'An agent cannot watch its own tag "arch.latency"' },
      ],
    });
  });

  it('validates without saving', async () => {
    const ok = await inject({
      method: 'POST',
      url: '/api/councils/validate',
      payload: customCouncil(),
    });
    expect(ok.json()).toEqual({ ok: true, issues: [] });
    const bad = await inject({
      method: 'POST',
      url: '/api/councils/validate',
      payload: { name: 'x' },
    });
    expect(bad.statusCode).toBe(200);
    expect(bad.json<{ ok: boolean; issues: unknown[] }>().issues.length).toBeGreaterThan(0);
    expect((await inject({ method: 'GET', url: '/api/councils/my-council' })).statusCode).toBe(404);
  });

  it('protects presets and refuses id changes', async () => {
    const preset = findPresetCouncil('strategy-council')!;
    const edit = await inject({
      method: 'PUT',
      url: '/api/councils/strategy-council',
      payload: preset,
    });
    expect(edit.statusCode).toBe(403);
    expect(edit.json<{ error: string }>().error).toBe('PRESET_READ_ONLY');
    expect(
      (await inject({ method: 'DELETE', url: '/api/councils/strategy-council' })).statusCode,
    ).toBe(403);

    await inject({ method: 'POST', url: '/api/councils', payload: customCouncil() });
    const moved = await inject({
      method: 'PUT',
      url: '/api/councils/my-council',
      payload: customCouncil('other-id'),
    });
    expect(moved.statusCode).toBe(422);
  });
});

describe('/api/councils ownership', () => {
  const create = (as: string, id: string) =>
    inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil(id),
      headers: { cookie: as },
    });

  it('needs an account to create, change or delete; guests see templates only', async () => {
    expect((await create('', 'guest-council')).statusCode).toBe(401);
    await create(cookie, 'mine');
    const guest = await inject({ method: 'GET', url: '/api/councils', headers: { cookie: '' } });
    expect(guest.json<{ isPreset: boolean }[]>().every((c) => c.isPreset)).toBe(true);
    expect(
      (await inject({ method: 'GET', url: '/api/councils/mine', headers: { cookie: '' } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await inject({ method: 'DELETE', url: '/api/councils/mine', headers: { cookie: '' } }))
        .statusCode,
    ).toBe(401);
  });

  it("hides other people's councils behind 404 for reads and writes", async () => {
    const bob = await signUp(app, 'bob@example.com');
    const mine = await create(cookie, 'mine');
    expect(mine.json()).toMatchObject({ ownerId: expect.any(String) as string, isPreset: false });

    const bobs = await inject({
      method: 'GET',
      url: '/api/councils',
      headers: { cookie: bob.cookie },
    });
    expect(bobs.json<{ id: string }[]>().map((c) => c.id)).not.toContain('mine');
    for (const res of [
      await inject({ method: 'GET', url: '/api/councils/mine', headers: { cookie: bob.cookie } }),
      await inject({
        method: 'PUT',
        url: '/api/councils/mine',
        payload: { ...customCouncil('mine'), name: 'Stolen' },
        headers: { cookie: bob.cookie },
      }),
      await inject({
        method: 'DELETE',
        url: '/api/councils/mine',
        headers: { cookie: bob.cookie },
      }),
      await inject({
        method: 'POST',
        url: '/api/councils/mine/clone',
        headers: { cookie: bob.cookie },
      }),
    ]) {
      expect(res.statusCode).toBe(404);
    }
    expect((await inject({ method: 'GET', url: '/api/councils/mine' })).json()).toMatchObject({
      name: 'My Council',
    });
  });

  it('answers a taken id (even one held by another account) with a free suggestion', async () => {
    const bob = await signUp(app, 'bob@example.com');
    await create(bob.cookie, 'shared-name');
    const res = await create(cookie, 'shared-name');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'COUNCIL_EXISTS',
      message: 'The council id "shared-name" is already taken',
      issues: [{ path: 'id', message: '"shared-name" is taken; try "shared-name-2"' }],
    });
  });

  it('clones a template into an editable council the user owns', async () => {
    const first = await inject({ method: 'POST', url: '/api/councils/strategy-council/clone' });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      id: 'strategy-council-copy',
      name: 'Strategy Council (copy)',
      isPreset: false,
    });
    const second = await inject({ method: 'POST', url: '/api/councils/strategy-council/clone' });
    expect(second.json<{ id: string }>().id).toBe('strategy-council-copy-2');

    const named = await inject({
      method: 'POST',
      url: '/api/councils/strategy-council/clone',
      payload: { name: 'Launch Review' },
    });
    expect(named.json()).toMatchObject({ id: 'launch-review', name: 'Launch Review' });
    expect(named.json<{ config: { agents: unknown[] } }>().config.agents).toHaveLength(6);

    const edited = await inject({
      method: 'PUT',
      url: '/api/councils/launch-review',
      payload: { ...named.json<{ config: CouncilConfig }>().config, description: 'Mine now.' },
    });
    expect(edited.statusCode).toBe(200);
    expect(
      (
        await inject({
          method: 'POST',
          url: '/api/councils/strategy-council/clone',
          headers: { cookie: '' },
        })
      ).statusCode,
    ).toBe(401);
  });
});
