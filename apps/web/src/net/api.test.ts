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

const ssr = vi.hoisted(() => ({
  getRequestHeader: vi.fn<(name: string) => string | undefined>(),
  appendResponseHeader: vi.fn<(name: string, value: string) => void>(),
}));
vi.mock('@tanstack/react-start/server', () => ssr);

describe('during server-side rendering', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    ssr.getRequestHeader.mockReset();
    ssr.appendResponseHeader.mockReset();
  });

  it("forwards the browser's cookie and passes a renewed session cookie back", async () => {
    vi.stubEnv('SSR', true);
    ssr.getRequestHeader.mockReturnValue('aether_session=old');
    const headers = new Headers({ 'content-type': 'application/json' });
    headers.append('set-cookie', 'aether_session=old; Path=/; HttpOnly; Max-Age=2592000');
    headers.append('set-cookie', 'tracking=1; Path=/');
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 's1' }), { status: 200, headers }));

    await getSession('s1');

    expect(spy.mock.calls[0]![1]?.headers).toMatchObject({ cookie: 'aether_session=old' });
    expect(ssr.appendResponseHeader.mock.calls).toEqual([
      ['set-cookie', 'aether_session=old; Path=/; HttpOnly; Max-Age=2592000'],
    ]);
  });

  it('passes nothing back in the browser', async () => {
    vi.stubEnv('SSR', false);
    const headers = new Headers({ 'set-cookie': 'aether_session=x; Path=/' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({}), { status: 200, headers }),
    );
    await getSession('s1');
    expect(ssr.appendResponseHeader).not.toHaveBeenCalled();
    expect(ssr.getRequestHeader).not.toHaveBeenCalled();
  });
});
