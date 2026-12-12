import { findPresetCouncil, type CouncilConfig } from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, startApp } from './harness.js';

let app: NestFastifyApplication;

/** A user council derived from a preset under a new id. */
function customCouncil(id = 'my-council'): CouncilConfig {
  const council = structuredClone(findPresetCouncil('strategy-council')!);
  return { ...council, id, name: 'My Council' };
}

beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
});
beforeEach(resetDatabase);
afterAll(async () => {
  await app.close();
});

describe('/api/councils', () => {
  it('lists the three presets first', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil('aaa-first-alphabetically'),
    });
    const res = await app.inject({ method: 'GET', url: '/api/councils' });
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
    const res = await app.inject({ method: 'GET', url: '/api/councils/strategy-council' });
    expect(res.json<{ config: CouncilConfig }>().config.agents).toHaveLength(6);
    const missing = await app.inject({ method: 'GET', url: '/api/councils/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'COUNCIL_NOT_FOUND', message: 'No council "nope"' });
    expect((await app.inject({ method: 'GET', url: '/api/councils/Bad Id' })).statusCode).toBe(422);
  });

  it('creates, updates and deletes a user council', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil(),
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ id: 'my-council', isPreset: false });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/councils',
      payload: customCouncil(),
    });
    expect(duplicate.statusCode).toBe(409);

    const renamed = { ...customCouncil(), name: 'Renamed' };
    const updated = await app.inject({
      method: 'PUT',
      url: '/api/councils/my-council',
      payload: renamed,
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ name: 'Renamed' });

    const deleted = await app.inject({ method: 'DELETE', url: '/api/councils/my-council' });
    expect(deleted.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/councils/my-council' })).statusCode).toBe(
      404,
    );
  });

  it('rejects invalid configs with field-level issues', async () => {
    const bad = customCouncil();
    bad.agents[0]!.watches = ['arch.latency'];
    const res = await app.inject({ method: 'POST', url: '/api/councils', payload: bad });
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
    const ok = await app.inject({
      method: 'POST',
      url: '/api/councils/validate',
      payload: customCouncil(),
    });
    expect(ok.json()).toEqual({ ok: true, issues: [] });
    const bad = await app.inject({
      method: 'POST',
      url: '/api/councils/validate',
      payload: { name: 'x' },
    });
    expect(bad.statusCode).toBe(200);
    expect(bad.json<{ ok: boolean; issues: unknown[] }>().issues.length).toBeGreaterThan(0);
    expect((await app.inject({ method: 'GET', url: '/api/councils/my-council' })).statusCode).toBe(
      404,
    );
  });

  it('protects presets and refuses id changes', async () => {
    const preset = findPresetCouncil('strategy-council')!;
    const edit = await app.inject({
      method: 'PUT',
      url: '/api/councils/strategy-council',
      payload: preset,
    });
    expect(edit.statusCode).toBe(403);
    expect(edit.json<{ error: string }>().error).toBe('PRESET_READ_ONLY');
    expect(
      (await app.inject({ method: 'DELETE', url: '/api/councils/strategy-council' })).statusCode,
    ).toBe(403);

    await app.inject({ method: 'POST', url: '/api/councils', payload: customCouncil() });
    const moved = await app.inject({
      method: 'PUT',
      url: '/api/councils/my-council',
      payload: customCouncil('other-id'),
    });
    expect(moved.statusCode).toBe(422);
  });
});
