import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, createSession, getSession, sessionCommands } from './api';

const respond = (status: number, body?: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

afterEach(() => vi.restoreAllMocks());

const urlOf = (input: unknown) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;

describe('api client', () => {
  it('posts JSON and returns the parsed body', async () => {
    const spy = respond(201, { session: { id: 's1' } });
    await expect(
      createSession({ councilId: 'strategy-council', mode: 'goal', prompt: 'x' }),
    ).resolves.toEqual({ session: { id: 's1' } });
    const [url, init] = spy.mock.calls[0]!;
    expect(urlOf(url)).toMatch(/\/api\/sessions$/);
    expect(init).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
    expect(JSON.parse(init?.body as string)).toEqual({
      councilId: 'strategy-council',
      mode: 'goal',
      prompt: 'x',
    });
  });

  it('resolves 202/204 commands without a body', async () => {
    respond(202);
    await expect(sessionCommands.message('s1', 'hi')).resolves.toBeUndefined();
  });

  it('maps server errors to ApiRequestError with code and field issues', async () => {
    respond(422, {
      error: 'VALIDATION_FAILED',
      message: 'The request is invalid',
      issues: [{ path: 'prompt', message: 'The prompt is empty' }],
    });
    const error = await createSession({ councilId: 'x', mode: 'goal', prompt: '' }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 422,
      code: 'VALIDATION_FAILED',
      issues: [{ path: 'prompt', message: 'The prompt is empty' }],
    });
  });

  it('reports an unreachable server as NETWORK_ERROR', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    await expect(getSession('s1')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('encodes ids in paths', async () => {
    const spy = respond(200, {});
    await getSession('a/b');
    expect(urlOf(spy.mock.calls[0]![0])).toMatch(/\/sessions\/a%2Fb$/);
  });
});
