import type { CouncilConfig, ProviderKind, SessionMode } from '@aether/shared';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

/** Lifecycle as persisted. `interrupted` marks sessions that were live when the server stopped. */
export type StoredSessionStatus = 'running' | 'awaiting_user' | 'closed' | 'interrupted';

export const councils = pgTable('councils', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  config: jsonb('config').$type<CouncilConfig>().notNull(),
  schemaVersion: integer('schema_version').notNull(),
  /** Built-in councils are re-seeded on boot and cannot be edited or deleted through the API. */
  isPreset: boolean('is_preset').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    /** Not a foreign key: the council may be edited or deleted later; events keep the snapshot. */
    councilId: text('council_id').notNull(),
    councilName: text('council_name').notNull(),
    mode: text('mode').$type<SessionMode>().notNull(),
    prompt: text('prompt').notNull(),
    seed: integer('seed').notNull(),
    providerKind: text('provider_kind').$type<ProviderKind>().notNull(),
    status: text('status').$type<StoredSessionStatus>().notNull(),
    lastSeq: integer('last_seq').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_created_at_idx').on(t.createdAt)],
);

/** Append-only event log; `(session_id, seq)` is the identity and the SSE event id. */
export const sessionEvents = pgTable(
  'session_events',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.seq] })],
);

/**
 * Provider responses keyed by a hash of everything that determines them (provider, model,
 * prompts, schema, limits, seed, temperature). Makes LLM sessions replayable (LLM_REPLAY=1).
 */
export const llmCache = pgTable('llm_cache', {
  key: text('key').primaryKey(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  response: jsonb('response')
    .$type<{ text: string; model: string; usage: { inputTokens: number; outputTokens: number } }>()
    .notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
