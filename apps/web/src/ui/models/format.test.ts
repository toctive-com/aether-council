import type { ModelInfo } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { describeModel, filterModels, formatContext, formatPrice } from './format';

const model = (id: string, name: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  name,
  vendor: id.split('/')[0]!,
  contextLength: 128_000,
  promptPricePerMillion: 0.3,
  completionPricePerMillion: 2.5,
  ...extra,
});

describe('model formatting', () => {
  it('formats prices per million tokens', () => {
    expect(formatPrice(0.3)).toBe('$0.30');
    expect(formatPrice(15)).toBe('$15.00');
    expect(formatPrice(0)).toBe('free');
    expect(formatPrice(null)).toBe('?');
    expect(formatPrice(0.0042)).toBe('$0.0042');
  });

  it('formats context sizes', () => {
    expect(formatContext(1_048_576)).toBe('1M');
    expect(formatContext(2_000_000)).toBe('2M');
    expect(formatContext(128_000)).toBe('128K');
    expect(formatContext(null)).toBeNull();
  });

  it('describes a model in one line', () => {
    expect(describeModel(model('a/b', 'B'))).toBe(
      '$0.30 in · $2.50 out per 1M tokens · 128K context',
    );
    expect(describeModel(model('a/b', 'B', { contextLength: null }))).toBe(
      '$0.30 in · $2.50 out per 1M tokens',
    );
  });

  it('filters on every word, in the id or the name', () => {
    const models = [
      model('anthropic/claude-haiku-5.5', 'Anthropic: Claude Haiku 5.5'),
      model('google/gemini-3.8-flash', 'Google: Gemini 3.8 Flash'),
    ];
    expect(filterModels(models, '').map((m) => m.id)).toHaveLength(2);
    expect(filterModels(models, 'HAIKU').map((m) => m.vendor)).toEqual(['anthropic']);
    expect(filterModels(models, 'google flash').map((m) => m.vendor)).toEqual(['google']);
    expect(filterModels(models, 'google haiku')).toEqual([]);
  });
});
