import { describe, expect, it } from 'vitest';
import { isAssistantPath, pageContextFor } from './page-context';
import { suggestionsFor } from './suggestions';

describe('pageContextFor', () => {
  it('names the council or session the page shows', () => {
    expect(pageContextFor('/councils/strategy-council')).toEqual({
      route: '/councils/strategy-council',
      councilId: 'strategy-council',
    });
    expect(pageContextFor('/councils/legal-review/edit')).toEqual({
      route: '/councils/legal-review/edit',
      councilId: 'legal-review',
    });
    expect(pageContextFor('/sessions/abc-123/replay')).toEqual({
      route: '/sessions/abc-123/replay',
      sessionId: 'abc-123',
    });
  });

  it('sends only the route elsewhere, and drops ids that cannot exist', () => {
    expect(pageContextFor('/')).toEqual({ route: '/' });
    expect(pageContextFor('/councils')).toEqual({ route: '/councils' });
    expect(pageContextFor('/councils/new')).toEqual({ route: '/councils/new' });
    expect(pageContextFor('/councils/Not%20A%20Slug')).toEqual({
      route: '/councils/Not%20A%20Slug',
    });
    expect(pageContextFor('/councils/%E0%A4%A')).toEqual({ route: '/councils/%E0%A4%A' });
  });

  it('recognises the full assistant page', () => {
    expect(isAssistantPath('/assistant')).toBe(true);
    expect(isAssistantPath('/assistant/')).toBe(true);
    expect(isAssistantPath('/assistants')).toBe(false);
  });
});

describe('suggestionsFor', () => {
  it('suggests demo commands, about this council on its page', () => {
    expect(suggestionsFor('rules', { route: '/' })).toContain('list councils');
    expect(suggestionsFor('rules', { route: '/councils/x', councilId: 'x' })).toContain(
      'add a member Compliance to this council',
    );
  });

  it('suggests natural requests for an AI brain', () => {
    expect(suggestionsFor('llm', { route: '/' })).toContain(
      'Design a council to review product launches',
    );
  });
});
