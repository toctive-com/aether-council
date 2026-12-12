import Anthropic from '@anthropic-ai/sdk';
import {
  LlmError,
  modelFor,
  type LlmClient,
  type LlmRequest,
  type LlmResponse,
  type ModelTier,
} from './types.js';

/** Models that accept server-side refusal fallbacks (`fallbacks: "default"`). */
const FALLBACK_MODELS = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-[12]|mythos-5-[12])$/;
/** Current-generation models that accept `output_config.effort`. */
const EFFORT_MODELS = /^claude-(opus|sonnet|haiku|fable|mythos)-5/;

const EFFORT: Record<ModelTier, 'low' | 'medium'> = { council: 'medium', subagent: 'low' };

export interface AnthropicClientOptions {
  /** null = SDK credential resolution (ANTHROPIC_API_KEY, auth token, `ant auth login` profile). */
  apiKey: string | null;
  models: { council: string; subAgent: string };
  /** Test seam: replaces the HTTP layer. */
  fetch?: typeof fetch;
}

/**
 * Claude via the official SDK. Structured output through `output_config.format`; thinking
 * stays at the model default (adaptive) and depth is set with effort. Sampling parameters
 * are not sent: current models reject them, so determinism comes from the response cache.
 */
export class AnthropicClient implements LlmClient {
  readonly provider = 'anthropic' as const;
  readonly models: { council: string; subAgent: string };
  private readonly client: Anthropic;

  constructor(options: AnthropicClientOptions) {
    this.models = options.models;
    this.client = new Anthropic({
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      maxRetries: 2,
      timeout: 180_000,
    });
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const model = modelFor(this, request.tier);
    const withFallbacks = FALLBACK_MODELS.test(model);
    const response = await this.client.beta.messages.create(
      {
        model,
        max_tokens: request.maxTokens,
        // Agent system prompts are stable per session: cache them across turns.
        system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: request.user }],
        output_config: {
          format: { type: 'json_schema', schema: request.schema.json },
          ...(EFFORT_MODELS.test(model) ? { effort: EFFORT[request.tier] } : {}),
        },
        // On a safety decline, the API re-runs the request on a suitable fallback model.
        ...(withFallbacks
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      },
      { ...(request.signal ? { signal: request.signal } : {}) },
    );

    if (response.stop_reason === 'refusal') {
      throw new LlmError('REFUSAL', `${model} declined the request`);
    }
    if (response.stop_reason === 'max_tokens') {
      throw new LlmError('TRUNCATED', `${model} hit the ${request.maxTokens}-token output limit`);
    }
    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    if (text.trim() === '') throw new LlmError('EMPTY_RESPONSE', `${model} returned no text`);
    return {
      text,
      model: response.model,
      usage: {
        inputTokens:
          response.usage.input_tokens +
          (response.usage.cache_creation_input_tokens ?? 0) +
          (response.usage.cache_read_input_tokens ?? 0),
        outputTokens: response.usage.output_tokens,
      },
      cached: false,
    };
  }
}
