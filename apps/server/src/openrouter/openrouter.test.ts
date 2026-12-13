import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  CATALOG_TTL_MS,
  ModelCatalogService,
  canRunCouncils,
  toModelInfo,
} from './model-catalog.js';
import { FixtureOpenRouterApi, HttpOpenRouterApi, type OpenRouterApi } from './openrouter-api.js';

const FIXTURE = fileURLToPath(
  new URL('../../test/fixtures/openrouter-models.json', import.meta.url),
);

function fakeFetch(status: number, body: unknown = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: url instanceof Request ? url.url : url.toString(), init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe('HttpOpenRouterApi', () => {
  it('checks a key against /key with a bearer token', async () => {
    const { fn, calls } = fakeFetch(200, { data: { label: 'x' } });
    const api = new HttpOpenRouterApi('https://openrouter.test/api/v1/', fn);
    await expect(api.verifyKey('sk-or-v1-abc')).resolves.toBe('valid');
    expect(calls[0]!.url).toBe('https://openrouter.test/api/v1/key');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer sk-or-v1-abc');
  });

  it('reports a rejected key as invalid, and other failures as errors', async () => {
    await expect(
      new HttpOpenRouterApi('https://x', fakeFetch(401).fn).verifyKey('k'),
    ).resolves.toBe('invalid');
    await expect(
      new HttpOpenRouterApi('https://x', fakeFetch(502).fn).verifyKey('k'),
    ).rejects.toThrow(/502/);
  });

  it('reads the model list and rejects an unexpected shape', async () => {
    const ok = new HttpOpenRouterApi(
      'https://x',
      fakeFetch(200, { data: [{ id: 'a/b' }, { nope: 1 }] }).fn,
    );
    await expect(ok.listModels()).resolves.toEqual([{ id: 'a/b' }]);
    const odd = new HttpOpenRouterApi('https://x', fakeFetch(200, { models: [] }).fn);
    await expect(odd.listModels()).rejects.toThrow(/unexpected/);
  });
});

describe('model catalogue', () => {
  it('keeps only text models with structured outputs, priced per million tokens', async () => {
    const catalog = await new ModelCatalogService(new FixtureOpenRouterApi(FIXTURE)).catalog();
    expect(catalog.models.map((m) => m.id)).toEqual([
      'anthropic/claude-haiku-5.5',
      'openrouter/auto',
      'google/gemini-3.8-flash',
      'meta-llama/llama-4-maverick:free',
      'openai/gpt-5.2-mini',
    ]);
    const haiku = catalog.models[0]!;
    expect(haiku).toEqual({
      id: 'anthropic/claude-haiku-5.5',
      name: 'Anthropic: Claude Haiku 5.5',
      vendor: 'anthropic',
      contextLength: 200000,
      promptPricePerMillion: 1,
      completionPricePerMillion: 5,
    });
    const auto = catalog.models.find((m) => m.id === 'openrouter/auto')!;
    expect(auto.promptPricePerMillion).toBeNull();
    expect(catalog.models.find((m) => m.id.endsWith(':free'))!.promptPricePerMillion).toBe(0);
  });

  it('treats a missing price or name sensibly', () => {
    expect(toModelInfo({ id: 'v/m' })).toMatchObject({
      name: 'v/m',
      vendor: 'v',
      promptPricePerMillion: null,
    });
    expect(canRunCouncils({ id: 'v/m', supported_parameters: ['structured_outputs'] })).toBe(true);
  });

  it('caches for an hour and serves the old list when a refresh fails', async () => {
    let now = 0;
    const listModels = vi
      .fn<OpenRouterApi['listModels']>()
      .mockResolvedValueOnce([{ id: 'a/one', supported_parameters: ['structured_outputs'] }])
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce([{ id: 'a/two', supported_parameters: ['structured_outputs'] }]);
    const service = new ModelCatalogService({ listModels, verifyKey: vi.fn() }, () => now);

    expect((await service.catalog()).models.map((m) => m.id)).toEqual(['a/one']);
    now = CATALOG_TTL_MS - 1;
    await service.catalog();
    expect(listModels).toHaveBeenCalledTimes(1);

    now = CATALOG_TTL_MS + 1;
    expect((await service.catalog()).models.map((m) => m.id)).toEqual(['a/one']);
    expect((await service.catalog()).models.map((m) => m.id)).toEqual(['a/two']);
  });

  it('fails a cold start when OpenRouter is down', async () => {
    const api: OpenRouterApi = {
      listModels: () => Promise.reject(new Error('down')),
      verifyKey: vi.fn(),
    };
    await expect(new ModelCatalogService(api).catalog()).rejects.toThrow('down');
  });
});
