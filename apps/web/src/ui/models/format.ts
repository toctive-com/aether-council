import type { ModelInfo } from '@aether/shared';

/** How many matches a model picker renders at once; typing narrows the rest. */
export const MAX_SHOWN = 50;

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `$0.30` per million tokens; `free`; `?` when OpenRouter publishes no price. */
export function formatPrice(perMillion: number | null): string {
  if (perMillion === null) return '?';
  if (perMillion === 0) return 'free';
  // Sub-cent prices keep enough digits to tell models apart.
  return perMillion < 0.01 ? `$${perMillion.toPrecision(2)}` : usd.format(perMillion);
}

/** `1M`, `128K`, or null when unknown. */
export function formatContext(tokens: number | null): string | null {
  if (tokens === null || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${+(tokens / 1_000_000).toFixed(1)}M`;
  return `${Math.round(tokens / 1000)}K`;
}

/** One line under a model's name: prices in and out per million tokens, and context size. */
export function describeModel(model: ModelInfo): string {
  const prices = `${formatPrice(model.promptPricePerMillion)} in · ${formatPrice(model.completionPricePerMillion)} out per 1M tokens`;
  const context = formatContext(model.contextLength);
  return context ? `${prices} · ${context} context` : prices;
}

/** Every word of the query appears in the id or the name (case ignored). */
export function filterModels(models: readonly ModelInfo[], query: string): ModelInfo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...models];
  return models.filter((m) => {
    const text = `${m.id} ${m.name}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
