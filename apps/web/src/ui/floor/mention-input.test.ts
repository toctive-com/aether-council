import { findPresetCouncil, indexCouncil } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { activeMentionQuery, applyMention, previewResponders } from './mention-input';

const index = indexCouncil(findPresetCouncil('strategy-council')!);

describe('activeMentionQuery', () => {
  it('finds the mention being typed at the caret', () => {
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(activeMentionQuery('ask @eco', 8)).toEqual({ start: 4, query: 'eco' });
    expect(activeMentionQuery('(@sec', 5)).toEqual({ start: 1, query: 'sec' });
  });

  it('ignores e-mail addresses, finished mentions and text after the caret', () => {
    expect(activeMentionQuery('mail a@b.co', 11)).toBeNull();
    expect(activeMentionQuery('@economics please', 17)).toBeNull();
    expect(activeMentionQuery('hi @eco', 2)).toBeNull();
  });
});

describe('applyMention', () => {
  it('replaces the partial handle and moves the caret past a trailing space', () => {
    const text = 'what does @eco think';
    const q = activeMentionQuery(text, 14)!;
    expect(applyMention(text, q, 14, 'economics')).toEqual({
      text: 'what does @economics think',
      caret: 20,
    });
  });

  it('swallows the rest of a half-typed handle after the caret', () => {
    const q = activeMentionQuery('@ecxx', 2)!;
    expect(applyMention('@ecxx', q, 2, 'economics')).toEqual({ text: '@economics ', caret: 11 });
  });
});

describe('previewResponders', () => {
  it('puts the spotlighted member first, then mentions', () => {
    expect(previewResponders(index, 'security', 'cost? @economics').responders).toEqual([
      'security',
      'economics',
    ]);
  });

  it('expands @all and falls back to the whole council', () => {
    expect(previewResponders(index, null, '@all go').responders).toEqual(index.agentIds);
    expect(previewResponders(index, null, 'go').responders).toEqual(index.agentIds);
  });

  it('reports handles that match nobody', () => {
    expect(previewResponders(index, 'security', '@legal?').unresolved).toEqual(['legal']);
  });
});
