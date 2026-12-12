import type { CouncilConfig } from '@aether/shared';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { Database } from './db.js';
import { councils } from './schema.js';

export interface CouncilRecord {
  id: string;
  name: string;
  description: string;
  config: CouncilConfig;
  isPreset: boolean;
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
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** Persistence for council configurations. Configs must be validated before they reach here. */
export class CouncilsRepository {
  constructor(private readonly db: Database) {}

  async list(): Promise<CouncilRecord[]> {
    // Presets first, then user councils, each alphabetically.
    const rows = await this.db
      .select()
      .from(councils)
      .orderBy(desc(councils.isPreset), asc(councils.name));
    return rows.map(toRecord);
  }

  async get(id: string): Promise<CouncilRecord | null> {
    const [row] = await this.db.select().from(councils).where(eq(councils.id, id)).limit(1);
    return row ? toRecord(row) : null;
  }

  /** Inserts a new council; returns null if the id is taken. */
  async create(config: CouncilConfig): Promise<CouncilRecord | null> {
    const rows = await this.db
      .insert(councils)
      .values({ ...columns(config), isPreset: false })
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
