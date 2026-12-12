import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, runMigrations, type DatabaseHandle } from '../src/persistence/db.js';
import { LlmCacheRepository } from '../src/persistence/llm-cache-repository.js';
import { TEST_DATABASE_URL } from './harness.js';

let handle: DatabaseHandle;
let repo: LlmCacheRepository;

beforeAll(async () => {
  handle = createDatabase(TEST_DATABASE_URL, { max: 2 });
  await runMigrations(handle.db);
  await handle.pool.query('truncate llm_cache');
  repo = new LlmCacheRepository(handle.db);
});
afterAll(async () => {
  await handle.close();
});

describe('LlmCacheRepository', () => {
  it('stores responses and keeps the first write for a key', async () => {
    const first = {
      text: '{"a":1}',
      model: 'vendor/big',
      usage: { inputTokens: 10, outputTokens: 2 },
    };
    expect(await repo.get('k1')).toBeNull();
    await repo.put('k1', 'openrouter', 'vendor/big', first);
    await repo.put('k1', 'openrouter', 'vendor/big', { ...first, text: '{"a":2}' });
    expect(await repo.get('k1')).toEqual(first);
  });
});
