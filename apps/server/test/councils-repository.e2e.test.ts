import { findPresetCouncil, type CouncilConfig } from '@aether/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, runMigrations, type DatabaseHandle } from '../src/persistence/db.js';
import { CouncilsRepository } from '../src/persistence/councils-repository.js';
import { TEST_DATABASE_URL, resetDatabase } from './harness.js';

let handle: DatabaseHandle;
let repo: CouncilsRepository;

function council(name: string): CouncilConfig {
  return { ...structuredClone(findPresetCouncil('strategy-council')!), id: 'versioned', name };
}

beforeAll(async () => {
  await resetDatabase();
  handle = createDatabase(TEST_DATABASE_URL, { max: 2 });
  await runMigrations(handle.db);
  repo = new CouncilsRepository(handle.db);
});
beforeEach(resetDatabase);
afterAll(async () => {
  await handle.close();
});

describe('CouncilsRepository optimistic writes', () => {
  it('updates when the expected version matches, including a freshly inserted row', async () => {
    // Inserts get now() with microseconds; records expose milliseconds.
    const created = (await repo.create(council('First')))!;
    const updated = await repo.update(council('Second'), { expectedUpdatedAt: created.updatedAt });
    expect(updated?.name).toBe('Second');
  });

  it('writes nothing when the council was saved since the version the caller saw', async () => {
    const created = (await repo.create(council('First')))!;
    await new Promise((r) => setTimeout(r, 5));
    await repo.update(council('Editor save'));
    expect(
      await repo.update(council('Stale'), { expectedUpdatedAt: created.updatedAt }),
    ).toBeNull();
    expect(await repo.delete('versioned', { expectedUpdatedAt: created.updatedAt })).toBe(false);
    expect((await repo.get('versioned'))?.name).toBe('Editor save');
  });

  it('deletes the version the caller saw, and unconditional writes still work', async () => {
    const created = (await repo.create(council('First')))!;
    expect(await repo.delete('versioned', { expectedUpdatedAt: created.updatedAt })).toBe(true);
    expect(await repo.get('versioned')).toBeNull();
    await repo.create(council('Again'));
    expect((await repo.update(council('Plain')))?.name).toBe('Plain');
  });
});
