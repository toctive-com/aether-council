import { eq } from 'drizzle-orm';
import type { Database } from './db.js';
import { llmCache } from './schema.js';

export type CachedLlmResponse = (typeof llmCache.$inferSelect)['response'];

export class LlmCacheRepository {
  constructor(private readonly db: Database) {}

  async get(key: string): Promise<CachedLlmResponse | null> {
    const [row] = await this.db
      .select({ response: llmCache.response })
      .from(llmCache)
      .where(eq(llmCache.key, key))
      .limit(1);
    return row?.response ?? null;
  }

  /** First write wins: a cached response is never replaced, so replays stay stable. */
  async put(
    key: string,
    provider: string,
    model: string,
    response: CachedLlmResponse,
  ): Promise<void> {
    await this.db
      .insert(llmCache)
      .values({ key, provider, model, response })
      .onConflictDoNothing({ target: llmCache.key });
  }
}
