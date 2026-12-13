import { describe, expect, it } from 'vitest';
import { extractLinks, normalizeUrl, sourceDomain } from './links.js';

describe('extractLinks', () => {
  it('finds http(s) links in running text, in order, without duplicates', () => {
    expect(
      extractLinks(
        'Read https://example.com/report and http://news.example.org/a?b=1, then https://example.com/report again.',
      ),
    ).toEqual(['https://example.com/report', 'http://news.example.org/a?b=1']);
  });

  it('drops sentence punctuation and unbalanced closing brackets', () => {
    expect(extractLinks('See (https://example.com/a). Or https://example.com/b!')).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
    expect(extractLinks('https://en.wikipedia.org/wiki/Mercury_(planet)')).toEqual([
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ]);
    expect(extractLinks('[the report](https://example.com/r)')).toEqual(['https://example.com/r']);
  });

  it('ignores other schemes and text without links', () => {
    expect(extractLinks('ftp://example.com and mailto:a@b.c and example.com')).toEqual([]);
  });

  it('works next to Arabic text', () => {
    expect(extractLinks('اقرأ https://example.com/ar، من فضلك')).toEqual([
      'https://example.com/ar%D8%8C',
    ]);
  });
});

describe('normalizeUrl', () => {
  it('drops fragments and refuses credentials and other schemes', () => {
    expect(normalizeUrl('https://Example.com/a#part')).toBe('https://example.com/a');
    expect(normalizeUrl('https://user:pw@example.com/')).toBeNull();
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
});

describe('sourceDomain', () => {
  it('shows the host without www', () => {
    expect(sourceDomain('https://www.nodejs.org/en/blog')).toBe('nodejs.org');
  });
});
