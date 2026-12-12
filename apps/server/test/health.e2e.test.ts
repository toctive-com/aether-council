import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEB_ORIGIN, startApp } from './harness.js';

describe('GET /api/health', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await startApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports the service and its database as healthy', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', service: 'AetherCouncil', database: 'ok' });
  });

  it('allows the configured web origin via CORS', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: WEB_ORIGIN },
    });
    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
  });
});
