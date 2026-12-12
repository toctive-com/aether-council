import { parseSessionArchive } from '../src/modules/export/renderers/index.js';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL, resetDatabase, startApp, waitFor } from './harness.js';

let app: NestFastifyApplication;
let sessionId: string;

beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
  const res = await app.inject({
    method: 'POST',
    url: '/api/sessions',
    payload: {
      councilId: 'strategy-council',
      mode: 'goal',
      prompt: 'Launch a paid tier for EU customers in Q3',
      seed: 9,
    },
  });
  sessionId = res.json<{ session: { id: string } }>().session.id;
  await waitFor(async () => {
    const d = (await app.inject({ method: 'GET', url: `/api/sessions/${sessionId}` })).json<{
      status: string;
    }>();
    return d.status === 'awaiting_user' ? true : undefined;
  });
});
afterAll(async () => {
  await app.close();
});

const exportAs = (format?: string) =>
  app.inject({
    method: 'GET',
    url: `/api/sessions/${sessionId}/export${format ? `?format=${format}` : ''}`,
  });

describe('GET /api/sessions/:id/export', () => {
  it('defaults to a re-loadable JSON archive', async () => {
    const res = await exportAs();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="strategy-council-goal-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.json"$/,
    );
    const archive = parseSessionArchive(res.body);
    expect(archive.session.id).toBe(sessionId);
    expect(archive.events.at(-1)!.type).toBe('session:phase');
  });

  it('renders a Markdown report with the execution plan', async () => {
    const res = await exportAs('md');
    expect(res.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(res.body).toContain('# Strategy Council: Goal & execution plan');
    expect(res.body).toContain('## Execution plan');
  });

  it('renders a self-contained HTML transcript', async () => {
    const res = await exportAs('html');
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body.startsWith('<!doctype html>')).toBe(true);
    expect(res.body).not.toMatch(/<script src=|<link[^>]+href="http/);
  });

  it('exports stored sessions after a restart, and rejects bad input', async () => {
    // Let the first process finish its write-behind batches before the "restart"; otherwise
    // its last batch can overwrite the interrupted status the second process sets on boot.
    const { view } = (await app.inject({ method: 'GET', url: `/api/sessions/${sessionId}` })).json<{
      view: { lastSeq: number };
    }>();
    await waitFor(async () => {
      const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
      await client.connect();
      try {
        const { rows } = await client.query<{ last_seq: number }>(
          'select last_seq from sessions where id = $1',
          [sessionId],
        );
        return rows[0]?.last_seq === view.lastSeq ? true : undefined;
      } finally {
        await client.end();
      }
    });
    const second = await startApp();
    try {
      const res = await waitFor(async () => {
        const r = await second.inject({
          method: 'GET',
          url: `/api/sessions/${sessionId}/export?format=md`,
        });
        return r.statusCode === 200 && r.body.includes('## Execution plan') ? r : undefined;
      });
      expect(res.body).toContain('`interrupted`');
    } finally {
      await second.close();
    }
    expect((await exportAs('pdf')).statusCode).toBe(422);
    expect(
      (await app.inject({ method: 'GET', url: '/api/sessions/missing/export' })).statusCode,
    ).toBe(404);
  });
});
