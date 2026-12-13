import type { ModelCatalog, ModelInfo } from '@aether/shared';
import type { OpenRouterApi, OpenRouterModel } from './openrouter-api.js';

/** How long a fetched list is served before OpenRouter is asked again. */
export const CATALOG_TTL_MS = 60 * 60 * 1000;

/** USD per token (OpenRouter's unit, as a decimal string) → USD per million tokens. */
function perMillion(price: string | null | undefined): number | null {
  if (price === null || price === undefined || price === '') return null;
  const value = Number(price);
  // Routers such as openrouter/auto publish -1: the price depends on the model chosen.
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 1_000_000 * 10_000) / 10_000;
}

/**
 * Councils need JSON-schema output (`response_format` with `strict`), and the OpenRouter
 * client asks for providers that honour it, so only models advertising structured outputs
 * and producing text can run a council.
 */
export function canRunCouncils(model: OpenRouterModel): boolean {
  const params = model.supported_parameters ?? [];
  const outputs = model.architecture?.output_modalities ?? ['text'];
  return params.includes('structured_outputs') && outputs.includes('text');
}

export function toModelInfo(model: OpenRouterModel): ModelInfo {
  return {
    id: model.id,
    name: model.name?.trim() || model.id,
    vendor: model.id.split('/')[0] ?? model.id,
    contextLength: model.context_length ?? null,
    promptPricePerMillion: perMillion(model.pricing?.prompt),
    completionPricePerMillion: perMillion(model.pricing?.completion),
  };
}

/**
 * OpenRouter's model list, filtered to what can run a council, cached for an hour. When a
 * refresh fails the previous list keeps being served; only a cold start can fail.
 */
export class ModelCatalogService {
  private cached: ModelCatalog | null = null;
  private fetchedAtMs = 0;
  private inFlight: Promise<ModelCatalog> | null = null;

  constructor(
    private readonly api: OpenRouterApi,
    private readonly now: () => number = Date.now,
  ) {}

  async catalog(): Promise<ModelCatalog> {
    if (this.cached && this.now() - this.fetchedAtMs < CATALOG_TTL_MS) return this.cached;
    this.inFlight ??= this.refresh().finally(() => (this.inFlight = null));
    try {
      return await this.inFlight;
    } catch (error) {
      if (this.cached) return this.cached;
      throw error;
    }
  }

  private async refresh(): Promise<ModelCatalog> {
    const models = (await this.api.listModels())
      .filter(canRunCouncils)
      .map(toModelInfo)
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    this.fetchedAtMs = this.now();
    this.cached = { models, fetchedAt: new Date(this.fetchedAtMs).toISOString() };
    return this.cached;
  }
}
