import type { SourceView } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { foundPageSource, pagesByUrl, resolveSourceRefs } from './found-pages.js';

const source = (overrides: Partial<SourceView>): SourceView => ({
  seq: 1,
  ts: '2026-01-01T00:00:00.000Z',
  sourceId: 'src-1',
  url: 'https://docs.example/guide',
  title: 'Guide',
  text: 'Text',
  origin: 'link',
  status: 'read',
  error: null,
  messageId: null,
  foundBy: null,
  ...overrides,
});

const draft = (citationsToSources: string[]) => ({
  claims: [{ text: 't', scopeTag: 'x', citationsToSubAgents: [], citationsToSources }],
  deferrals: [],
});

describe('found pages', () => {
  it('keys pages by normalised URL and drops ones that are not web pages', () => {
    const pages = pagesByUrl([
      { url: 'https://Docs.Example/guide#part', title: 'A', content: '' },
      { url: 'https://docs.example/guide', title: 'B', content: '' },
      { url: 'ftp://files.example/x', title: 'C', content: '' },
    ]);
    expect([...pages.keys()]).toEqual(['https://docs.example/guide']);
    expect(pages.get('https://docs.example/guide')!.title).toBe('A');
    expect(pagesByUrl(undefined).size).toBe(0);
  });

  it('resolves citations to known sources, found pages, or leaves them for the guardrail', () => {
    const visible = [
      source({}),
      source({ sourceId: 'src-2', url: 'https://x.example/', status: 'failed' }),
    ];
    const found = pagesByUrl([{ url: 'https://new.example/page', title: 'New', content: 'c' }]);
    const out = resolveSourceRefs(
      draft([
        'src-9',
        'https://docs.example/guide#intro', // a link the user sent: reuses its id
        'https://NEW.example/page', // just found: kept as its normalised URL
        'https://x.example/', // failed read: not citable
        'not a url',
        'src-1',
      ]),
      visible,
      found,
    );
    expect(out.claims[0]!.citationsToSources).toEqual([
      'src-9',
      'src-1',
      'https://new.example/page',
      'https://x.example/',
      'not a url',
    ]);
  });

  it('builds a valid search source, clipped to the protocol limits', () => {
    const fields = foundPageSource('https://a.example/', {
      url: 'https://a.example/',
      title: ` ${'T'.repeat(400)} `,
      content: 'x'.repeat(25_000),
    });
    expect(fields).toMatchObject({ origin: 'search', status: 'read', messageId: null });
    expect(fields.title.length).toBe(300);
    expect(fields.text.length).toBe(20_000);
  });
});
