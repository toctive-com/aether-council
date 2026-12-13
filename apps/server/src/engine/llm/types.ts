import type { ProviderKind } from '@aether/shared';

export type ModelTier = 'council' | 'subagent';

/** One single-turn, schema-constrained completion. Prompts embed any history as text. */
export interface LlmRequest {
  readonly tier: ModelTier;
  /** A specific model for this call; unset = the client's model for `tier`. */
  readonly model?: string;
  readonly system: string;
  readonly user: string;
  /** JSON Schema the reply must match (strict object shapes, no optional properties). */
  readonly schema: { readonly name: string; readonly json: Record<string, unknown> };
  readonly maxTokens: number;
  /** Forwarded where the provider supports it, for best-effort reproducibility. */
  readonly seed?: number;
  /** Search the web once before answering; only for clients with `supportsWebSearch`. */
  readonly webSearch?: WebSearchRequest;
  readonly signal?: AbortSignal;
}

export interface WebSearchRequest {
  /** Pages to fetch for the model (the provider's search engine picks them). */
  readonly maxResults: number;
}

/** A page a web search put in front of the model. */
export interface WebSource {
  readonly url: string;
  readonly title: string;
  /** The page text the provider passed to the model (may be an excerpt, or empty). */
  readonly content: string;
}

export interface LlmUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface LlmResponse {
  /** Raw model text; the engine parses and validates it. */
  readonly text: string;
  /** Model that actually answered (may differ after a provider-side fallback). */
  readonly model: string;
  readonly usage: LlmUsage;
  /** True when served from the response cache (no tokens spent). */
  readonly cached: boolean;
  /** Pages a web search found for this call (`request.webSearch`), in the provider's order. */
  readonly webSources?: readonly WebSource[];
}

export interface LlmClient {
  readonly provider: Exclude<ProviderKind, 'mock'>;
  readonly models: { readonly council: string; readonly subAgent: string };
  /** Whether `request.webSearch` is honoured. Absent = no. */
  readonly supportsWebSearch?: boolean;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export type LlmErrorCode =
  'REFUSAL' | 'TRUNCATED' | 'EMPTY_RESPONSE' | 'INVALID_OUTPUT' | 'REPLAY_MISS' | 'BUDGET_EXCEEDED';

/** A provider answered, but not with something usable. Transport errors stay as the SDK's own types. */
export class LlmError extends Error {
  override readonly name = 'LlmError';
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export const modelFor = (client: Pick<LlmClient, 'models'>, tier: ModelTier) =>
  tier === 'council' ? client.models.council : client.models.subAgent;

/** The model a request runs on: its own, else the client's model for its tier. */
export const modelOf = (client: Pick<LlmClient, 'models'>, request: LlmRequest) =>
  request.model ?? modelFor(client, request.tier);
