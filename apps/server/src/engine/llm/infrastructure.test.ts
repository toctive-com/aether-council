import { describe, expect, it, vi } from 'vitest';
import { BudgetedLlmClient } from './budget.js';
import { CachingLlmClient, cacheKey, type LlmResponseStore } from './caching-client.js';
import { extractJson, parseStructured } from './json.js';
import { OUTPUTS } from './output-schemas.js';
import { LlmError, type LlmClient, type LlmRequest } from './types.js';

const request = (overrides: Partial<LlmRequest> = {}): LlmRequest => ({
  tier: 'council',
  system: 's',
  user: 'u',
  schema: { name: 'x', json: {} },
  maxTokens: 100,
  ...overrides,
});

function fakeClient(text = '{}', usage = { inputTokens: 10, outputTokens: 5 }) {
  const complete = vi.fn((_: LlmRequest) =>
    Promise.resolve({ text, model: 'm', usage, cached: false }),
  );
  const client: LlmClient = {
    provider: 'openrouter',
    models: { council: 'big', subAgent: 'small' },
    complete,
  };
  return { client, complete };
}

function memoryStore(): LlmResponseStore & { size: () => number } {
  const map = new Map<string, Awaited<ReturnType<LlmResponseStore['get']>>>();
  return {
    get: (k) => Promise.resolve(map.get(k) ?? null),
    put: (k, _p, _m, r) => {
      if (!map.has(k)) map.set(k, r);
      return Promise.resolve();
    },
    size: () => map.size,
  };
}

describe('structured output schemas', () => {
  it('produce strict JSON Schemas without a $schema key', () => {
    for (const spec of Object.values(OUTPUTS)) {
      expect(spec.json).not.toHaveProperty('$schema');
      expect(spec.json).toMatchObject({ type: 'object', additionalProperties: false });
      expect(spec.json.required).toEqual(Object.keys(spec.json.properties as object));
    }
  });
});

describe('extractJson / parseStructured', () => {
  it.each([
    ['bare JSON', '{"a":1}'],
    ['fenced JSON', 'Here you go:\n```json\n{"a":1}\n```'],
    ['JSON in prose', 'Sure! {"a":1} Hope that helps.'],
  ])('reads %s', (_, text) => {
    expect(extractJson(text)).toEqual({ a: 1 });
  });

  it('rejects text without a JSON object', () => {
    expect(() => extractJson('no json here')).toThrow(LlmError);
  });

  it('explains schema mismatches', () => {
    expect(() => parseStructured('{"findingSummary": 3}', OUTPUTS.finding.schema)).toThrow(
      /did not match the schema: findingSummary: .*severity/,
    );
  });
});

describe('CachingLlmClient', () => {
  it('serves repeats from the cache and keys on everything that matters', async () => {
    const { client, complete } = fakeClient('{"a":1}');
    const store = memoryStore();
    const cached = new CachingLlmClient(client, store, { replay: false, temperature: 0 });

    const first = await cached.complete(request());
    const second = await cached.complete(request());
    expect(first.cached).toBe(false);
    expect(second).toMatchObject({ text: '{"a":1}', cached: true });
    expect(complete).toHaveBeenCalledTimes(1);

    await cached.complete(request({ tier: 'subagent' }));
    await cached.complete(request({ user: 'other' }));
    expect(complete).toHaveBeenCalledTimes(3);
    expect(store.size()).toBe(3);
    expect(cacheKey(client, request(), 0)).not.toBe(cacheKey(client, request(), 0.7));
    // A chosen model is a different request; naming the tier default explicitly is the same.
    expect(cacheKey(client, request({ model: 'vendor/other' }), 0)).not.toBe(
      cacheKey(client, request(), 0),
    );
    expect(cacheKey(client, request({ model: client.models.council }), 0)).toBe(
      cacheKey(client, request(), 0),
    );
  });

  it('keys searching requests apart and replays the pages they found', async () => {
    const webSources = [{ url: 'https://a.example/', title: 'A', content: 'Text' }];
    const complete = vi.fn((_: LlmRequest) =>
      Promise.resolve({
        text: '{}',
        model: 'm',
        usage: { inputTokens: 1, outputTokens: 1 },
        cached: false,
        webSources,
      }),
    );
    const inner: LlmClient = {
      provider: 'openrouter',
      models: { council: 'big', subAgent: 'small' },
      supportsWebSearch: true,
      complete,
    };
    const cached = new CachingLlmClient(inner, memoryStore(), { replay: false, temperature: 0 });
    expect(cached.supportsWebSearch).toBe(true);

    const searching = request({ webSearch: { maxResults: 4 } });
    expect(cacheKey(inner, searching, 0)).not.toBe(cacheKey(inner, request(), 0));
    expect(cacheKey(inner, searching, 0)).not.toBe(
      cacheKey(inner, request({ webSearch: { maxResults: 2 } }), 0),
    );

    await cached.complete(searching);
    const replayed = await cached.complete(searching);
    expect(replayed).toMatchObject({ cached: true, webSources });
    expect(complete).toHaveBeenCalledOnce();
  });

  it('never calls the provider in replay mode', async () => {
    const { client, complete } = fakeClient();
    const cached = new CachingLlmClient(client, memoryStore(), { replay: true, temperature: 0 });
    await expect(cached.complete(request())).rejects.toMatchObject({ code: 'REPLAY_MISS' });
    expect(complete).not.toHaveBeenCalled();
  });

  it('still answers when storing fails', async () => {
    const { client } = fakeClient('{"a":1}');
    const onStoreError = vi.fn();
    const store: LlmResponseStore = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new Error('disk full')),
    };
    const cached = new CachingLlmClient(client, store, {
      replay: false,
      temperature: 0,
      onStoreError,
    });
    await expect(cached.complete(request())).resolves.toMatchObject({ text: '{"a":1}' });
    expect(onStoreError).toHaveBeenCalledOnce();
  });
});

describe('BudgetedLlmClient', () => {
  it('counts fresh tokens and blocks once the budget is spent', async () => {
    const { client } = fakeClient('{}', { inputTokens: 60, outputTokens: 40 });
    const budgeted = new BudgetedLlmClient(client, 150);
    await budgeted.complete(request());
    await budgeted.complete(request());
    expect(budgeted.spentTokens).toBe(200);
    await expect(budgeted.complete(request())).rejects.toMatchObject({
      code: 'BUDGET_EXCEEDED',
      message: expect.stringContaining('200 of 150 tokens') as string,
    });
  });

  it('does not charge cache hits', async () => {
    const client: LlmClient = {
      provider: 'openrouter',
      models: { council: 'a', subAgent: 'b' },
      complete: () =>
        Promise.resolve({
          text: '{}',
          model: 'a',
          usage: { inputTokens: 999, outputTokens: 999 },
          cached: true,
        }),
    };
    const budgeted = new BudgetedLlmClient(client, 1);
    await budgeted.complete(request());
    await budgeted.complete(request());
    expect(budgeted.spentTokens).toBe(0);
  });
  it('can search exactly when the client it wraps can', () => {
    const { client } = fakeClient();
    expect(new BudgetedLlmClient(client, 1).supportsWebSearch).toBe(false);
    expect(new BudgetedLlmClient({ ...client, supportsWebSearch: true }, 1).supportsWebSearch).toBe(
      true,
    );
  });
});
