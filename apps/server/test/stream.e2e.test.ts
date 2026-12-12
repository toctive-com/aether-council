import type { CouncilEvent } from '@aether/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEB_ORIGIN, resetDatabase, startApp, waitFor } from './harness.js';

let app: NestFastifyApplication;
let baseUrl: string;

interface Frame {
  id?: string;
  event?: string;
  data?: string;
}

/** Minimal SSE parser: complete frames only (a trailing partial frame is ignored); comments skipped. */
function parseFrames(text: string): Frame[] {
  const complete = text.slice(0, text.lastIndexOf('\n\n') + 2);
  return complete
    .split('\n\n')
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const frame: Frame = {};
      for (const line of block.split('\n')) {
        const [field, ...rest] = line.split(': ');
        const value = rest.join(': ');
        if (field === 'id' || field === 'event' || field === 'data') frame[field] = value;
      }
      return frame;
    })
    .filter((f) => f.id !== undefined || f.event !== undefined);
}

const eventsOf = (frames: Frame[]) =>
  frames.filter((f) => f.id !== undefined).map((f) => JSON.parse(f.data!) as CouncilEvent);

async function createSession(payload: object = {}): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/sessions',
    payload: {
      councilId: 'strategy-council',
      mode: 'debate',
      prompt: 'Should we rebuild checkout?',
      seed: 7,
      ...payload,
    },
  });
  return res.json<{ session: { id: string } }>().session.id;
}

const status = async (id: string) =>
  (await app.inject({ method: 'GET', url: `/api/sessions/${id}` })).json<{
    status: string;
    view: { lastSeq: number };
  }>();

beforeAll(async () => {
  await resetDatabase();
  app = await startApp();
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});
afterAll(async () => {
  await app.close();
});

describe('GET /api/sessions/:id/stream', () => {
  it('replays a closed session in full, then sends an end event', async () => {
    const id = await createSession();
    await waitFor(async () => ((await status(id)).status === 'awaiting_user' ? true : undefined));
    await app.inject({ method: 'POST', url: `/api/sessions/${id}/close` });

    const res = await app.inject({
      method: 'GET',
      url: `/api/sessions/${id}/stream`,
      headers: { origin: WEB_ORIGIN },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    const frames = parseFrames(res.body);
    const events = eventsOf(frames);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events.at(-1)!.type).toBe('session:completed');
    expect(frames.at(-1)).toEqual({ event: 'end', data: '{}' });
    expect(
      frames
        .filter((f) => f.id)
        .every((f) => f.id === String((JSON.parse(f.data!) as CouncilEvent).seq)),
    ).toBe(true);
  });

  it('resumes after Last-Event-ID (or ?after=) without duplicates', async () => {
    const id = await createSession();
    await waitFor(async () => ((await status(id)).status === 'awaiting_user' ? true : undefined));
    await app.inject({ method: 'POST', url: `/api/sessions/${id}/close` });

    const byHeader = eventsOf(
      parseFrames(
        (
          await app.inject({
            method: 'GET',
            url: `/api/sessions/${id}/stream`,
            headers: { 'last-event-id': '40' },
          })
        ).body,
      ),
    );
    expect(byHeader[0]!.seq).toBe(41);
    const byQuery = eventsOf(
      parseFrames(
        (await app.inject({ method: 'GET', url: `/api/sessions/${id}/stream?after=40` })).body,
      ),
    );
    expect(byQuery).toEqual(byHeader);

    const bad = await app.inject({ method: 'GET', url: `/api/sessions/${id}/stream?after=-1` });
    expect(bad.statusCode).toBe(422);
    expect(
      (await app.inject({ method: 'GET', url: '/api/sessions/missing/stream' })).statusCode,
    ).toBe(404);
  });

  it('tails a live session over a real socket, then reconnects mid-session with no gaps', async () => {
    const id = await createSession({ pacing: { paused: true } });
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/sessions/${id}/stream`, { signal: controller.signal });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (predicate: (events: CouncilEvent[]) => boolean) => {
      while (!predicate(eventsOf(parseFrames(text)))) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      return eventsOf(parseFrames(text));
    };

    const initial = await readUntil((events) => events.length >= 3);
    expect(initial.map((e) => e.type)).toEqual([
      'session:started',
      'session:pacing',
      'session:phase',
    ]);

    await app.inject({
      method: 'POST',
      url: `/api/sessions/${id}/pacing`,
      payload: { paused: false },
    });
    const partial = await readUntil((events) => events.length >= 30);
    controller.abort();
    const lastSeen = partial.at(-1)!.seq;

    await waitFor(async () => ((await status(id)).status === 'awaiting_user' ? true : undefined));
    await app.inject({ method: 'POST', url: `/api/sessions/${id}/close` });
    const rest = eventsOf(
      parseFrames(
        (
          await app.inject({
            method: 'GET',
            url: `/api/sessions/${id}/stream`,
            headers: { 'last-event-id': String(lastSeen) },
          })
        ).body,
      ),
    );
    const all = [...partial, ...rest].map((e) => e.seq);
    expect(all).toEqual(all.map((_, i) => i + 1));
    expect(rest.at(-1)!.type).toBe('session:completed');
  });

  it('serves a stored session from the database after a restart', async () => {
    const id = await createSession();
    await waitFor(async () => ((await status(id)).status === 'awaiting_user' ? true : undefined));
    const expected = (await status(id)).view.lastSeq;
    const second = await startApp();
    try {
      // Give write-behind persistence a moment, then read from the new process.
      const events = await waitFor(async () => {
        const body = (await second.inject({ method: 'GET', url: `/api/sessions/${id}/stream` }))
          .body;
        const parsed = eventsOf(parseFrames(body));
        return parsed.length === expected ? parsed : undefined;
      });
      expect(events.at(-1)!.payload).toEqual({ phase: 'awaiting_user' });
    } finally {
      await second.close();
    }
  });
});
