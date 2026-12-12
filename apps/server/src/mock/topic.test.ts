import { describe, expect, it } from 'vitest';
import { extractFocus } from './topic.js';

describe('extractFocus', () => {
  it.each([
    [
      'Should we rebuild our checkout as microservices before Black Friday?',
      ['rebuild checkout', 'microservices', 'Black Friday'],
    ],
    ['Launch a paid tier for EU customers in Q3', ['launch paid tier', 'EU customers', 'Q3']],
    ['Is GraphQL worth it for our mobile app?', ['GraphQL worth', 'mobile app']],
    ['Migrate the payments service to Postgres 18', ['migrate payments service', 'Postgres 18']],
    ['Black Friday traffic plan', ['Black Friday traffic']],
  ])('%s', (prompt, phrases) => {
    const focus = extractFocus(prompt);
    expect(focus.phrases).toEqual(phrases);
    expect(focus.primary).toBe(phrases[0]);
  });

  it('caps phrases at three words', () => {
    expect(extractFocus('quarterly revenue forecast model accuracy').phrases).toEqual([
      'quarterly revenue forecast',
      'model accuracy',
    ]);
  });

  it('falls back when the prompt has no content words', () => {
    expect(extractFocus('Should we?')).toEqual({
      primary: 'this proposal',
      phrases: ['this proposal'],
    });
  });
});
