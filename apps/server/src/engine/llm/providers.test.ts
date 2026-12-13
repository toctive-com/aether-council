import { describe, expect, it } from 'vitest';
import { AnthropicClient } from './anthropic-client.js';
import { GeminiClient, type GeminiModels } from './gemini-client.js';
import { OpenAiCompatibleClient, createOpenRouterClient } from './openai-compatible-client.js';
import { LlmError, type LlmRequest } from './types.js';

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** A fetch that records the request and answers with `reply`. */
function fakeFetch(reply: unknown, status = 200) {
  const calls: Captured[] = [];
  const fn = ((input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({
      url,
      headers: new Headers(init?.headers),
      body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >,
    });
    return Promise.resolve(
      new Response(JSON.stringify(reply), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }) as typeof fetch;
  return { fn, calls };
}

const request = (overrides: Partial<LlmRequest> = {}): LlmRequest => ({
  tier: 'council',
  system: 'You are a test.',
  user: 'Say something.',
  schema: {
    name: 'council_turn',
    json: { type: 'object', properties: {}, additionalProperties: false },
  },
  maxTokens: 1000,
  seed: 42,
  ...overrides,
});

const openAiReply = (content: string | null, extra: Record<string, unknown> = {}) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion',
  created: 1,
  model: 'vendor/big-model',
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content, refusal: null },
      finish_reason: 'stop',
      ...extra,
    },
  ],
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
});

describe('OpenRouter / OpenAI-compatible client', () => {
  const models = { council: 'vendor/big-model', subAgent: 'vendor/small-model' };

  it('sends a strict json_schema request routed to schema-capable providers', async () => {
    const { fn, calls } = fakeFetch(openAiReply('{"ok":true}'));
    const client = createOpenRouterClient({
      apiKey: 'sk-or',
      baseURL: 'https://openrouter.ai/api/v1',
      appName: 'AetherCouncil',
      models,
      temperature: 0,
      fetch: fn,
    });
    const res = await client.complete(request());

    const [call] = calls;
    expect(call!.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(call!.headers.get('x-title')).toBe('AetherCouncil');
    expect(call!.headers.get('authorization')).toBe('Bearer sk-or');
    expect(call!.body).toMatchObject({
      model: 'vendor/big-model',
      messages: [
        { role: 'system', content: 'You are a test.' },
        { role: 'user', content: 'Say something.' },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'council_turn', strict: true } },
      max_completion_tokens: 1000,
      temperature: 0,
      provider: { require_parameters: true },
    });
    // With require_parameters a seed would rule out every endpoint that lacks one (all of
    // Anthropic's), so OpenRouter never gets it.
    expect(call!.body).not.toHaveProperty('seed');
    expect(res).toEqual({
      text: '{"ok":true}',
      model: 'vendor/big-model',
      usage: { inputTokens: 120, outputTokens: 30 },
      cached: false,
    });
  });

  it('uses the sub-agent model for the sub-agent tier and omits a null temperature', async () => {
    const { fn, calls } = fakeFetch(openAiReply('{}'));
    const client = new OpenAiCompatibleClient({
      provider: 'openai',
      apiKey: 'k',
      baseURL: 'http://local/v1',
      models,
      temperature: null,
      fetch: fn,
    });
    await client.complete(request({ tier: 'subagent' }));
    expect(calls[0]!.body.model).toBe('vendor/small-model');
    expect(calls[0]!.body).not.toHaveProperty('temperature');
    expect(calls[0]!.body).not.toHaveProperty('provider');
    // Plain OpenAI-compatible servers still get the seed.
    expect(calls[0]!.body.seed).toBe(42);
  });

  it("sends a request's own model instead of the tier default", async () => {
    const { fn, calls } = fakeFetch(openAiReply('{}'));
    const client = new OpenAiCompatibleClient({
      provider: 'openai',
      apiKey: 'k',
      baseURL: 'http://local/v1',
      models,
      temperature: null,
      fetch: fn,
    });
    await client.complete(request({ tier: 'subagent', model: 'vendor/picked' }));
    expect(calls[0]!.body.model).toBe('vendor/picked');
  });

  it.each([
    [
      'a refusal',
      {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: null, refusal: 'No.' },
            finish_reason: 'stop',
          },
        ],
      },
      'REFUSAL',
    ],
    [
      'a truncated reply',
      {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '{"a":', refusal: null },
            finish_reason: 'length',
          },
        ],
      },
      'TRUNCATED',
    ],
    [
      'an empty reply',
      {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '  ', refusal: null },
            finish_reason: 'stop',
          },
        ],
      },
      'EMPTY_RESPONSE',
    ],
    ['no choices', { choices: [] }, 'EMPTY_RESPONSE'],
  ])('maps %s to an LlmError', async (_, patch, code) => {
    const { fn } = fakeFetch({ ...openAiReply('x'), ...patch });
    const client = new OpenAiCompatibleClient({
      provider: 'openai',
      apiKey: 'k',
      models,
      temperature: 0,
      fetch: fn,
    });
    await expect(client.complete(request())).rejects.toMatchObject({ name: 'LlmError', code });
  });
});

const anthropicReply = (overrides: Record<string, unknown> = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: '{"claims":[],' },
    { type: 'text', text: '"deferrals":[]}' },
  ],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 100,
    output_tokens: 40,
    cache_creation_input_tokens: 500,
    cache_read_input_tokens: 0,
  },
  ...overrides,
});

describe('OpenRouter web search', () => {
  const models = { council: 'vendor/big-model', subAgent: 'vendor/small-model' };
  const openRouter = (fn: typeof fetch) =>
    createOpenRouterClient({
      apiKey: 'sk-or',
      baseURL: 'https://openrouter.ai/api/v1',
      appName: 'AetherCouncil',
      models,
      temperature: 0,
      fetch: fn,
    });
  const citation = (url: string, title: string, content?: string) => ({
    type: 'url_citation',
    url_citation: {
      url,
      title,
      start_index: 0,
      end_index: 10,
      ...(content !== undefined ? { content } : {}),
    },
  });
  const searchedReply = (annotations: unknown) => {
    const reply = openAiReply('{"ok":true}');
    (reply.choices[0]!.message as Record<string, unknown>).annotations = annotations;
    return reply;
  };

  it('can search, and adds the web plugin only to requests that ask for it', async () => {
    const { fn, calls } = fakeFetch(openAiReply('{}'));
    const client = openRouter(fn);
    expect(client.supportsWebSearch).toBe(true);

    await client.complete(request());
    expect(calls[0]!.body).not.toHaveProperty('plugins');

    await client.complete(request({ webSearch: { maxResults: 3 } }));
    expect(calls[1]!.body.plugins).toEqual([{ id: 'web', engine: 'exa', max_results: 3 }]);
    // Search keeps the structured-output routing.
    expect(calls[1]!.body.provider).toEqual({ require_parameters: true });
  });

  it('returns the pages the search found, once per URL', async () => {
    const { fn } = fakeFetch(
      searchedReply([
        citation('https://a.example/one', 'One', 'Text of one'),
        citation('https://b.example/two', 'Two'),
        citation('https://a.example/one', 'One again', 'Repeated'),
        { type: 'file', file: {} },
        { type: 'url_citation' },
      ]),
    );
    const res = await openRouter(fn).complete(request({ webSearch: { maxResults: 4 } }));
    expect(res.webSources).toEqual([
      { url: 'https://a.example/one', title: 'One', content: 'Text of one' },
      { url: 'https://b.example/two', title: 'Two', content: '' },
    ]);
    expect(res.text).toBe('{"ok":true}');
  });

  it('reports no pages when the request did not search or nothing was found', async () => {
    const { fn } = fakeFetch(searchedReply([citation('https://a.example/', 'A', 'x')]));
    expect(await openRouter(fn).complete(request())).not.toHaveProperty('webSources');
    const { fn: empty } = fakeFetch(openAiReply('{}'));
    const res = await openRouter(empty).complete(request({ webSearch: { maxResults: 4 } }));
    expect(res).not.toHaveProperty('webSources');
  });

  it('other OpenAI-compatible servers cannot search and never get the plugin', async () => {
    const { fn, calls } = fakeFetch(openAiReply('{}'));
    const client = new OpenAiCompatibleClient({
      provider: 'openai',
      apiKey: 'k',
      baseURL: 'http://local/v1',
      models,
      temperature: null,
      fetch: fn,
    });
    expect(client.supportsWebSearch).toBe(false);
    await client.complete(request({ webSearch: { maxResults: 4 } }));
    expect(calls[0]!.body).not.toHaveProperty('plugins');
  });
});

describe('Anthropic client', () => {
  const models = { council: 'claude-opus-5-5', subAgent: 'claude-haiku-5-5' };

  it('requests structured output with effort, prompt caching and refusal fallbacks', async () => {
    const { fn, calls } = fakeFetch(anthropicReply());
    const client = new AnthropicClient({ apiKey: 'sk-ant', models, fetch: fn });
    const res = await client.complete(request());

    const [call] = calls;
    expect(call!.url).toMatch(/\/v1\/messages(\?beta=true)?$/);
    expect(call!.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(call!.body).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 1000,
      system: [{ type: 'text', text: 'You are a test.', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: 'Say something.' }],
      output_config: {
        format: { type: 'json_schema', schema: request().schema.json },
        effort: 'medium',
      },
      fallbacks: 'default',
    });
    expect(call!.body).not.toHaveProperty('temperature');
    expect(call!.body).not.toHaveProperty('thinking');
    expect(res).toEqual({
      text: '{"claims":[],"deferrals":[]}',
      model: 'claude-opus-5-5',
      usage: { inputTokens: 600, outputTokens: 40 },
      cached: false,
    });
  });

  it('runs sub-agents on the small model at low effort, without fallbacks it does not support', async () => {
    const { fn, calls } = fakeFetch(anthropicReply({ model: 'claude-haiku-5-5' }));
    const client = new AnthropicClient({ apiKey: 'sk-ant', models, fetch: fn });
    await client.complete(request({ tier: 'subagent' }));
    expect(calls[0]!.body).toMatchObject({
      model: 'claude-haiku-5-5',
      output_config: { effort: 'low' },
    });
    expect(calls[0]!.body).not.toHaveProperty('fallbacks');
    expect(calls[0]!.headers.get('anthropic-beta') ?? '').not.toContain('server-side-fallback');
  });

  it.each([
    ['refusal', 'REFUSAL'],
    ['max_tokens', 'TRUNCATED'],
  ])('maps stop_reason %s to an LlmError', async (stop_reason, code) => {
    const { fn } = fakeFetch(anthropicReply({ stop_reason }));
    const client = new AnthropicClient({ apiKey: 'sk-ant', models, fetch: fn });
    await expect(client.complete(request())).rejects.toMatchObject({ code });
  });
});

describe('Gemini client', () => {
  function stub(response: unknown) {
    const calls: unknown[] = [];
    const sdkModels: GeminiModels = {
      generateContent: ((params: unknown) => {
        calls.push(params);
        return Promise.resolve(response);
      }) as GeminiModels['generateContent'],
    };
    return { sdkModels, calls };
  }
  const ok = {
    text: '{"ok":true}',
    modelVersion: 'gemini-test-001',
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 },
  };

  it('requests JSON constrained by the schema', async () => {
    const { sdkModels, calls } = stub(ok);
    const client = new GeminiClient({
      apiKey: 'g',
      models: { council: 'gemini-big', subAgent: 'gemini-small' },
      temperature: 0,
      sdkModels,
    });
    const res = await client.complete(request());
    expect(calls[0]).toMatchObject({
      model: 'gemini-big',
      contents: 'Say something.',
      config: {
        systemInstruction: 'You are a test.',
        responseMimeType: 'application/json',
        responseJsonSchema: request().schema.json,
        maxOutputTokens: 1000,
        temperature: 0,
        seed: 42,
      },
    });
    expect(res).toEqual({
      text: '{"ok":true}',
      model: 'gemini-test-001',
      usage: { inputTokens: 80, outputTokens: 20 },
      cached: false,
    });
  });

  it.each([
    ['a safety stop', { ...ok, candidates: [{ finishReason: 'SAFETY' }] }, 'REFUSAL'],
    ['a blocked prompt', { ...ok, promptFeedback: { blockReason: 'OTHER' } }, 'REFUSAL'],
    ['a token-limit stop', { ...ok, candidates: [{ finishReason: 'MAX_TOKENS' }] }, 'TRUNCATED'],
    ['an empty reply', { ...ok, text: '' }, 'EMPTY_RESPONSE'],
  ])('maps %s to an LlmError', async (_, response, code) => {
    const client = new GeminiClient({
      apiKey: 'g',
      models: { council: 'a', subAgent: 'b' },
      temperature: 0,
      sdkModels: stub(response).sdkModels,
    });
    const error = await client.complete(request()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({ code });
  });
});
