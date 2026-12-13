import { describe, expect, it } from 'vitest';
import { safeRedirect } from './auth';

describe('safeRedirect', () => {
  it('follows same-site paths', () => {
    expect(safeRedirect('/councils/new?from=startup-launch')).toBe(
      '/councils/new?from=startup-launch',
    );
    expect(safeRedirect('/settings')).toBe('/settings');
  });

  it('refuses other sites and falls back to the councils page', () => {
    for (const target of [undefined, '', 'https://evil.example', '//evil.example', '/\\evil'])
      expect(safeRedirect(target)).toBe('/councils');
  });
});
