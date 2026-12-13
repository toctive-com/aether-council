import OpenAI from 'openai';
import { LlmError, modelOf, type LlmClient, type LlmRequest, type LlmResponse } from './types.js';

export interface OpenAiCompatibleOptions {
  provider: 'openai' | 'openrouter';
  apiKey: string;
  baseURL?: string;
  models: { council: string; subAgent: string };
  temperature: number | null;
  /** Extra headers (OpenRouter app attribution). */
  headers?: Record<string, string>;
  /** Extra body fields (OpenRouter `provider` routing preferences). */
  extraBody?: Record<string, unknown>;
  /**
   * Forward `request.seed` (best-effort reproducibility). Default true. Off for OpenRouter:
   * with `require_parameters` a seed becomes a hard requirement, and models whose providers
   * do not take one (Anthropic's, for example) then have no endpoint at all (404).
   */
  sendSeed?: boolean;
  /** Test seam: replaces the HTTP layer. */
  fetch?: typeof fetch;
}

/**
 * OpenAI Chat Completions client; also serves OpenRouter and local OpenAI-compatible servers
 * (Ollama, LM Studio, vLLM) through `baseURL`. Uses `response_format: json_schema` (strict).
 */
export class OpenAiCompatibleClient implements LlmClient {
  readonly provider: 'openai' | 'openrouter';
  readonly models: { council: string; subAgent: string };
  private readonly client: OpenAI;

  constructor(private readonly options: OpenAiCompatibleOptions) {
    this.provider = options.provider;
    this.models = options.models;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      ...(options.headers ? { defaultHeaders: options.headers } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      timeout: 120_000,
      maxRetries: 2,
    });
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const model = modelOf(this, request);
    const body = {
      model,
      messages: [
        { role: 'system' as const, content: request.system },
        { role: 'user' as const, content: request.user },
      ],
      response_format: {
        type: 'json_schema' as const,
        json_schema: { name: request.schema.name, strict: true, schema: request.schema.json },
      },
      max_completion_tokens: request.maxTokens,
      ...(this.options.temperature !== null ? { temperature: this.options.temperature } : {}),
      ...(request.seed !== undefined && this.options.sendSeed !== false
        ? { seed: request.seed }
        : {}),
      ...this.options.extraBody,
    };
    const completion = await this.client.chat.completions.create(body, {
      ...(request.signal ? { signal: request.signal } : {}),
    });

    const choice = completion.choices[0];
    if (!choice) throw new LlmError('EMPTY_RESPONSE', `${model} returned no choices`);
    if (choice.message.refusal)
      throw new LlmError('REFUSAL', `${model} declined: ${choice.message.refusal}`);
    if (choice.finish_reason === 'length') {
      throw new LlmError('TRUNCATED', `${model} hit the ${request.maxTokens}-token output limit`);
    }
    const text = choice.message.content ?? '';
    if (text.trim() === '')
      throw new LlmError('EMPTY_RESPONSE', `${model} returned an empty message`);
    return {
      text,
      model: completion.model || model,
      usage: {
        inputTokens: completion.usage?.prompt_tokens ?? 0,
        outputTokens: completion.usage?.completion_tokens ?? 0,
      },
      cached: false,
    };
  }
}

/** OpenRouter: the OpenAI-compatible client, routed only to providers that honour the schema. */
export function createOpenRouterClient(options: {
  apiKey: string;
  baseURL: string;
  appName: string;
  models: { council: string; subAgent: string };
  temperature: number | null;
  fetch?: typeof fetch;
}): OpenAiCompatibleClient {
  return new OpenAiCompatibleClient({
    provider: 'openrouter',
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    models: options.models,
    temperature: options.temperature,
    headers: { 'X-Title': options.appName },
    // Without require_parameters OpenRouter may route to a provider that ignores response_format.
    extraBody: { provider: { require_parameters: true } },
    // ...which would also make `seed` mandatory and rule out every Anthropic endpoint.
    // Re-runs stay reproducible through the response cache, which keys on the seed.
    sendSeed: false,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
}
