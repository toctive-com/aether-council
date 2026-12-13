import { slugId, type CouncilConfig } from '@aether/shared';
import { and, asc, desc, eq, like, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from './db.js';
import { councils } from './schema.js';

export interface CouncilRecord {
  id: string;
  name: string;
  description: string;
  config: CouncilConfig;
  isPreset: boolean;
  /** Owning account; null for presets. */
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
}

type Row = typeof councils.$inferSelect;

/**
 * Row filter for an optimistic write. Records expose `updatedAt` at millisecond precision
 * (ISO strings), while Postgres stores microseconds, so the comparison truncates first.
 */
function whereVersion(id: string, expectedUpdatedAt: string | undefined): SQL | undefined {
  const byId = eq(councils.id, id);
  if (expectedUpdatedAt === undefined) return byId;
  return and(
    byId,
    sql`date_trunc('milliseconds', ${councils.updatedAt}) = ${expectedUpdatedAt}::timestamptz`,
  );
}

const toRecord = (row: Row): CouncilRecord => ({
  id: row.id,
  name: row.name,
  description: row.description,
  config: row.config,
  isPreset: row.isPreset,
  ownerId: row.ownerId,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** Persistence for council configurations. Configs must be validated before they reach here. */
export class CouncilsRepository {
  constructor(private readonly db: Database) {}

  /**
   * The councils a user can see (see auth/access.ts): presets plus their own; a guest
   * (null) sees presets only. Presets first, then the user's, each alphabetically.
   */
  async listVisible(userId: string | null): Promise<CouncilRecord[]> {
    const visible =
      userId === null
        ? eq(councils.isPreset, true)
        : or(eq(councils.isPreset, true), eq(councils.ownerId, userId));
    const rows = await this.db
      .select()
      .from(councils)
      .where(visible)
      .orderBy(desc(councils.isPreset), asc(councils.name));
    return rows.map(toRecord);
  }

  async get(id: string): Promise<CouncilRecord | null> {
    const [row] = await this.db.select().from(councils).where(eq(councils.id, id)).limit(1);
    return row ? toRecord(row) : null;
  }

  /** Inserts a new council owned by `ownerId`; returns null if the id is taken. */
  async create(config: CouncilConfig, ownerId: string): Promise<CouncilRecord | null> {
    const rows = await this.db
      .insert(councils)
      .values({ ...columns(config), isPreset: false, ownerId })
      .onConflictDoNothing({ target: councils.id })
      .returning();
    return rows[0] ? toRecord(rows[0]) : null;
  }

  /**
   * Replaces a council's config. With `expectedUpdatedAt` (a `CouncilRecord.updatedAt`
   * value) the write only happens if nobody saved the council since: null means the
   * council is gone or changed, and nothing was written.
   */
  async update(
    config: CouncilConfig,
    options: { expectedUpdatedAt?: string } = {},
  ): Promise<CouncilRecord | null> {
    const rows = await this.db
      .update(councils)
      .set({ ...columns(config), updatedAt: new Date() })
      .where(whereVersion(config.id, options.expectedUpdatedAt))
      .returning();
    return rows[0] ? toRecord(rows[0]) : null;
  }

  /** Deletes a council; with `expectedUpdatedAt`, only the version the caller saw. */
  async delete(id: string, options: { expectedUpdatedAt?: string } = {}): Promise<boolean> {
    const rows = await this.db
      .delete(councils)
      .where(whereVersion(id, options.expectedUpdatedAt))
      .returning({ id: councils.id });
    return rows.length > 0;
  }

  /**
   * A council id derived from `text` that no council uses yet (ids are global across
   * accounts): `launch-review`, else `launch-review-2`, … A hint, not a reservation —
   * `create` still reports a lost race as a taken id.
   */
  async freeId(text: string): Promise<string> {
    const wanted = slugId(text, new Set(), 'council');
    // Every candidate slugId can produce starts with the first part of `wanted`.
    const prefix = wanted.slice(0, 24);
    const rows = await this.db
      .select({ id: councils.id })
      .from(councils)
      .where(like(councils.id, `${prefix}%`));
    return slugId(wanted, new Set(rows.map((r) => r.id)), 'council');
  }

  /** Inserts or refreshes the built-in councils so code changes to presets reach the database. */
  async seedPresets(presets: readonly CouncilConfig[]): Promise<void> {
    for (const config of presets) {
      await this.db
        .insert(councils)
        .values({ ...columns(config), isPreset: true })
        .onConflictDoUpdate({
          target: councils.id,
          set: { ...columns(config), isPreset: true, updatedAt: new Date() },
        });
    }
  }
}

function columns(config: CouncilConfig) {
  return {
    id: config.id,
    name: config.name,
    description: config.description,
    config,
    schemaVersion: config.schemaVersion,
  };
}
