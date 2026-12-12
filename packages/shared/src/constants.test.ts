import { describe, expect, it } from 'vitest';
import { API_PREFIX, APP_NAME } from './index.js';

describe('shared constants', () => {
  it('exposes the product name and API prefix', () => {
    expect(APP_NAME).toBe('AetherCouncil');
    expect(API_PREFIX).toBe('/api');
  });
});
