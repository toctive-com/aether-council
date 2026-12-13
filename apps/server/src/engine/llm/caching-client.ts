import { createHash } from 'node:crypto';
import type { CachedLlmResponse } from '../../persistence/llm-cache-repository.js';
import { LlmError, modelOf, type LlmClient, type LlmRequest, type LlmResponse } from './types.js';

export interface LlmResponseStore {
  get(key: string): Promise<CachedLlmResponse | null>;
  put(key: string, provider: string, model: string, response: CachedLlmResponse): Promise<void>;
}

export interface CachingOptions {
  /** Serve only from the cache; a miss throws REPLAY_MISS instead of calling the provider. */
  replay: boolean;
  /** Part of the key: a different temperature is a different request. */
  temperature: number | null;
  onStoreError?: (error: unknown) => void;
}

/** sha256 over everything that determines a response. Prompt versions change the key by construction. */
export function cacheKey(
  client: Pick<LlmClient, 'provider' | 'models'>,
  request: LlmRequest,
  temperature: number | null,
): string {
  const material = JSON.stringify({
    v: 1,
    provider: client.provider,
    model: modelOf(client, request),
    system: request.system,
    user: request.user,
    schema: request.schema,
    maxTokens: request.maxTokens,
    seed: request.seed ?? null,
    temperature,
    // Only when set, so keys of requests without search are unchanged.
    ...(request.webSearch ? { webSearch: request.webSearch } : {}),
  });
  return createHash('sha256').update(material).digest('hex');
}

/**
 * Response cache in front of a provider (PLAN §2.6). Hosted LLMs are not bit-reproducible,
 * so reproducibility comes from serving the same response for the same request.
 */
export class CachingLlmClient implements LlmClient {
  readonly provider: LlmClient['provider'];
  readonly models: LlmClient['models'];
  readonly supportsWebSearch: boolean;

  constructor(
    private readonly inner: LlmClient,
    private readonly store: LlmResponseStore,
    private readonly options: CachingOptions,
  ) {
    this.provider = inner.provider;
    this.models = inner.models;
    this.supportsWebSearch = inner.supportsWebSearch === true;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const key = cacheKey(this.inner, request, this.options.temperature);
    const hit = await this.store.get(key);
    if (hit) return { ...hit, cached: true };
    if (this.options.replay) {
      throw new LlmError(
        'REPLAY_MISS',
        `No cached response for this ${request.tier} request (LLM_REPLAY=1)`,
      );
    }
    const response = await this.inner.complete(request);
    const { text, model, usage, webSources } = response;
    await this.store
      .put(key, this.inner.provider, modelOf(this.inner, request), {
        text,
        model,
        usage,
        ...(webSources ? { webSources: [...webSources] } : {}),
      })
      .catch((error: unknown) => this.options.onStoreError?.(error));
    return response;
  }
}
