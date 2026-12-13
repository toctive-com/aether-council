import type { AuthUser } from '@aether/shared';
import { and, eq, gt, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Database } from './db.js';
import { assistantConversations, authSessions, councils, sessions, users } from './schema.js';

type UserRow = typeof users.$inferSelect;

/** A user with the password hash; never leaves the auth module. */
export interface UserCredentials {
  user: AuthUser;
  passwordHash: string;
}

export const toAuthUser = (row: UserRow): AuthUser => ({
  id: row.id,
  email: row.email,
  displayName: row.displayName,
  createdAt: row.createdAt.toISOString(),
});

/** Accounts and their signed-in sessions. Emails arrive already lower-cased. */
export class UsersRepository {
  constructor(private readonly db: Database) {}

  /** Inserts a user; returns null when the email is taken. */
  async create(input: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<AuthUser | null> {
    const [row] = await this.db.insert(users).values(input).onConflictDoNothing().returning();
    return row ? toAuthUser(row) : null;
  }

  async findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
    const [row] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ? { user: toAuthUser(row), passwordHash: row.passwordHash } : null;
  }

  async findCredentialsById(id: string): Promise<UserCredentials | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ? { user: toAuthUser(row), passwordHash: row.passwordHash } : null;
  }

  /**
   * Data from before accounts existed has no owner. The first account to be created claims
   * it (councils that are not presets, sessions, assistant chats), so an existing install
   * keeps its work. Does nothing once a second account exists. Returns whether it claimed.
   */
  async claimUnownedIfFirst(userId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(users);
      if (row?.n !== 1) return false;
      await tx
        .update(councils)
        .set({ ownerId: userId })
        .where(and(isNull(councils.ownerId), eq(councils.isPreset, false)));
      await tx.update(sessions).set({ ownerId: userId }).where(isNull(sessions.ownerId));
      await tx
        .update(assistantConversations)
        .set({ ownerId: userId })
        .where(isNull(assistantConversations.ownerId));
      return true;
    });
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, id));
  }

  /* ------------------------------------------------------------ sessions */

  async createSession(input: { id: string; userId: string; expiresAt: Date }): Promise<void> {
    await this.db.insert(authSessions).values(input);
  }

  /** The unexpired session's user, with its expiry; null when unknown or expired. */
  async findSession(id: string): Promise<{ user: AuthUser; expiresAt: Date } | null> {
    const [row] = await this.db
      .select({ user: users, expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .innerJoin(users, eq(users.id, authSessions.userId))
      .where(and(eq(authSessions.id, id), gt(authSessions.expiresAt, new Date())))
      .limit(1);
    return row ? { user: toAuthUser(row.user), expiresAt: row.expiresAt } : null;
  }

  async renewSession(id: string, expiresAt: Date): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ expiresAt, lastSeenAt: new Date() })
      .where(eq(authSessions.id, id));
  }

  async deleteSession(id: string): Promise<void> {
    await this.db.delete(authSessions).where(eq(authSessions.id, id));
  }

  /** Signs a user out everywhere, except the session `keep`; returns how many ended. */
  async deleteSessionsOfUser(userId: string, keep?: string): Promise<number> {
    const removed = await this.db
      .delete(authSessions)
      .where(
        keep === undefined
          ? eq(authSessions.userId, userId)
          : and(eq(authSessions.userId, userId), ne(authSessions.id, keep)),
      )
      .returning({ id: authSessions.id });
    return removed.length;
  }

  /** Housekeeping: drops expired sessions; returns how many. */
  async deleteExpiredSessions(now = new Date()): Promise<number> {
    const removed = await this.db
      .delete(authSessions)
      .where(lte(authSessions.expiresAt, now))
      .returning({ id: authSessions.id });
    return removed.length;
  }
}
