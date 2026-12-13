import {
  parseCouncilEvent,
  type CouncilEvent,
  type ProviderKind,
  type SessionMode,
} from '@aether/shared';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Database } from './db.js';
import { sessionEvents, sessions, type StoredSessionStatus } from './schema.js';

export interface SessionRecord {
  id: string;
  councilId: string;
  councilName: string;
  mode: SessionMode;
  prompt: string;
  seed: number;
  providerKind: ProviderKind;
  /** The account that started it; null for a guest session (reachable by link only). */
  ownerId: string | null;
  status: StoredSessionStatus;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

type Row = typeof sessions.$inferSelect;

const toRecord = (row: Row): SessionRecord => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export type NewSession = Omit<SessionRecord, 'status' | 'lastSeq' | 'createdAt' | 'updatedAt'>;

/** Session metadata plus the append-only event log. */
export class SessionsRepository {
  constructor(private readonly db: Database) {}

  async create(session: NewSession): Promise<SessionRecord> {
    const [row] = await this.db
      .insert(sessions)
      .values({ ...session, status: 'running', lastSeq: 0 })
      .returning();
    return toRecord(row!);
  }

  async get(id: string): Promise<SessionRecord | null> {
    const [row] = await this.db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    return row ? toRecord(row) : null;
  }

  /** One account's sessions, newest first. Guest sessions are never listed. */
  async listRecent(ownerId: string, limit: number): Promise<SessionRecord[]> {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.ownerId, ownerId))
      .orderBy(desc(sessions.createdAt))
      .limit(limit);
    return rows.map(toRecord);
  }

  /**
   * Appends a contiguous batch of events and advances `last_seq` in one transaction.
   * Rejects if the batch does not continue exactly where the log ends, so a lost or
   * reordered write can never leave a gap.
   */
  async appendEvents(
    sessionId: string,
    events: readonly CouncilEvent[],
    status?: StoredSessionStatus,
  ): Promise<void> {
    if (events.length === 0) return;
    const first = events[0]!.seq;
    const last = events.at(-1)!.seq;
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(sessions)
        .set({ lastSeq: last, updatedAt: new Date(), ...(status ? { status } : {}) })
        .where(and(eq(sessions.id, sessionId), eq(sessions.lastSeq, first - 1)))
        .returning({ id: sessions.id });
      if (updated.length === 0) {
        throw new Error(
          `Event batch ${first}..${last} does not continue the log of session ${sessionId}`,
        );
      }
      await tx.insert(sessionEvents).values(
        events.map((e) => ({
          sessionId,
          seq: e.seq,
          type: e.type,
          ts: new Date(e.ts),
          payload: e.payload,
        })),
      );
    });
  }

  async setStatus(sessionId: string, status: StoredSessionStatus): Promise<void> {
    await this.db
      .update(sessions)
      .set({ status, updatedAt: new Date() })
      .where(eq(sessions.id, sessionId));
  }

  /** Marks sessions left `running`/`awaiting_user` by a previous process as interrupted. */
  async markInterrupted(): Promise<number> {
    const rows = await this.db
      .update(sessions)
      .set({ status: 'interrupted', updatedAt: sql`now()` })
      .where(inArray(sessions.status, ['running', 'awaiting_user']))
      .returning({ id: sessions.id });
    return rows.length;
  }

  /** Events with `seq > afterSeq`, validated back into protocol events. */
  async eventsSince(sessionId: string, afterSeq = 0): Promise<CouncilEvent[]> {
    const rows = await this.db
      .select()
      .from(sessionEvents)
      .where(and(eq(sessionEvents.sessionId, sessionId), gt(sessionEvents.seq, afterSeq)))
      .orderBy(asc(sessionEvents.seq));
    return rows.map((r) =>
      parseCouncilEvent({
        seq: r.seq,
        sessionId: r.sessionId,
        ts: r.ts.toISOString(),
        type: r.type,
        payload: r.payload,
      }),
    );
  }
}
