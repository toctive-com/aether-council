import { PRESET_COUNCILS, findPresetCouncil, type CouncilConfig } from '@aether/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, runMigrations, type DatabaseHandle } from '../src/persistence/db.js';
import { CouncilsRepository } from '../src/persistence/councils-repository.js';
import { UsersRepository } from '../src/persistence/users-repository.js';
import { TEST_DATABASE_URL, resetDatabase } from './harness.js';

let handle: DatabaseHandle;
let repo: CouncilsRepository;
let users: UsersRepository;
let ann: string;
let bob: string;

function council(name: string, id = 'versioned'): CouncilConfig {
  return { ...structuredClone(findPresetCouncil('strategy-council')!), id, name };
}

async function user(email: string): Promise<string> {
  const created = await users.create({
    id: `id-${email}`,
    email,
    displayName: email,
    passwordHash: 'scrypt$x',
  });
  return created!.id;
}

beforeAll(async () => {
  await resetDatabase();
  handle = createDatabase(TEST_DATABASE_URL, { max: 2 });
  await runMigrations(handle.db);
  repo = new CouncilsRepository(handle.db);
  users = new UsersRepository(handle.db);
  await repo.seedPresets(PRESET_COUNCILS);
});
beforeEach(async () => {
  await resetDatabase();
  ann = await user('ann@example.com');
  bob = await user('bob@example.com');
});
afterAll(async () => {
  await handle.close();
});

describe('CouncilsRepository optimistic writes', () => {
  it('updates when the expected version matches, including a freshly inserted row', async () => {
    // Inserts get now() with microseconds; records expose milliseconds.
    const created = (await repo.create(council('First'), ann))!;
    const updated = await repo.update(council('Second'), { expectedUpdatedAt: created.updatedAt });
    expect(updated?.name).toBe('Second');
  });

  it('writes nothing when the council was saved since the version the caller saw', async () => {
    const created = (await repo.create(council('First'), ann))!;
    await new Promise((r) => setTimeout(r, 5));
    await repo.update(council('Editor save'));
    expect(
      await repo.update(council('Stale'), { expectedUpdatedAt: created.updatedAt }),
    ).toBeNull();
    expect(await repo.delete('versioned', { expectedUpdatedAt: created.updatedAt })).toBe(false);
    expect((await repo.get('versioned'))?.name).toBe('Editor save');
  });

  it('deletes the version the caller saw, and unconditional writes still work', async () => {
    const created = (await repo.create(council('First'), ann))!;
    expect(await repo.delete('versioned', { expectedUpdatedAt: created.updatedAt })).toBe(true);
    expect(await repo.get('versioned')).toBeNull();
    await repo.create(council('Again'), ann);
    expect((await repo.update(council('Plain')))?.name).toBe('Plain');
  });
});

describe('CouncilsRepository ownership', () => {
  it('records the owner and lists presets plus own councils only', async () => {
    await repo.create(council('Ann one', 'ann-one'), ann);
    await repo.create(council('Bob one', 'bob-one'), bob);
    const presetIds = PRESET_COUNCILS.map((c) => c.id).sort();
    expect((await repo.listVisible(ann)).map((c) => c.id)).toEqual([...presetIds, 'ann-one']);
    expect((await repo.listVisible(null)).map((c) => c.id)).toEqual(presetIds);
    expect((await repo.get('bob-one'))?.ownerId).toBe(bob);
    expect((await repo.get('strategy-council'))?.ownerId).toBeNull();
  });

  it('keeps presets ownerless when they are re-seeded', async () => {
    await repo.seedPresets(PRESET_COUNCILS);
    expect((await repo.get('design-council'))?.ownerId).toBeNull();
  });

  it('finds a free id across every account, keeping within the id length limit', async () => {
    expect(await repo.freeId('Launch Review')).toBe('launch-review');
    await repo.create(council('x', 'launch-review'), bob);
    await repo.create(council('x', 'launch-review-2'), ann);
    expect(await repo.freeId('launch-review')).toBe('launch-review-3');
    const long = 'a'.repeat(48);
    await repo.create(council('x', long), ann);
    const free = await repo.freeId(long);
    expect(free).toBe(`${'a'.repeat(46)}-2`);
  });

  it('deleting an account deletes its councils', async () => {
    await repo.create(council('Ann one', 'ann-one'), ann);
    await handle.pool.query('delete from users where id = $1', [ann]);
    expect(await repo.get('ann-one')).toBeNull();
  });
});

describe('UsersRepository.claimUnownedIfFirst', () => {
  it('gives pre-account data to the first account only', async () => {
    await resetDatabase();
    await handle.pool.query(
      `insert into councils (id, name, description, config, schema_version, is_preset)
       values ('legacy', 'Legacy', 'd', $1, 1, false)`,
      [JSON.stringify(council('Legacy', 'legacy'))],
    );
    const first = await user('first@example.com');
    expect(await users.claimUnownedIfFirst(first)).toBe(true);
    expect((await repo.get('legacy'))?.ownerId).toBe(first);
    expect((await repo.get('strategy-council'))?.ownerId).toBeNull();

    const second = await user('second@example.com');
    expect(await users.claimUnownedIfFirst(second)).toBe(false);
  });
});
