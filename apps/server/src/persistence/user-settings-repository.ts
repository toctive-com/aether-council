import { eq } from 'drizzle-orm';
import type { Database } from './db.js';
import { userSettings } from './schema.js';

/** A user's stored LLM settings; the key stays sealed here. */
export interface StoredUserSettings {
  openrouterKeySealed: string | null;
  openrouterKeyLast4: string | null;
  openrouterKeySavedAt: string | null;
  defaultMemberModel: string | null;
  defaultSubAgentModel: string | null;
}

const EMPTY: StoredUserSettings = {
  openrouterKeySealed: null,
  openrouterKeyLast4: null,
  openrouterKeySavedAt: null,
  defaultMemberModel: null,
  defaultSubAgentModel: null,
};

/** One row per user, created on first write; a user without a row has empty settings. */
export class UserSettingsRepository {
  constructor(private readonly db: Database) {}

  async get(userId: string): Promise<StoredUserSettings> {
    const [row] = await this.db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1);
    if (!row) return EMPTY;
    return {
      openrouterKeySealed: row.openrouterKeySealed,
      openrouterKeyLast4: row.openrouterKeyLast4,
      openrouterKeySavedAt: row.openrouterKeySavedAt?.toISOString() ?? null,
      defaultMemberModel: row.defaultMemberModel,
      defaultSubAgentModel: row.defaultSubAgentModel,
    };
  }

  async setDefaultModels(
    userId: string,
    models: { member: string | null; subAgent: string | null },
  ): Promise<void> {
    const values = {
      defaultMemberModel: models.member,
      defaultSubAgentModel: models.subAgent,
      updatedAt: new Date(),
    };
    await this.db
      .insert(userSettings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: userSettings.userId, set: values });
  }

  /** Saves (sealed, last4) or clears (null) the OpenRouter key. */
  async setOpenRouterKey(
    userId: string,
    key: { sealed: string; last4: string } | null,
  ): Promise<void> {
    const values = {
      openrouterKeySealed: key?.sealed ?? null,
      openrouterKeyLast4: key?.last4 ?? null,
      openrouterKeySavedAt: key ? new Date() : null,
      updatedAt: new Date(),
    };
    await this.db
      .insert(userSettings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: userSettings.userId, set: values });
  }
}
