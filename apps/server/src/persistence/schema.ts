import type {
  AssistantProposal,
  AssistantProposalKind,
  AssistantProposalStatus,
  AssistantToolTrace,
  CouncilConfig,
  ProviderKind,
  SessionMode,
} from '@aether/shared';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/** Lifecycle as persisted. `interrupted` marks sessions that were live when the server stopped. */
export type StoredSessionStatus = 'running' | 'awaiting_user' | 'closed' | 'interrupted';

export const councils = pgTable(
  'councils',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    config: jsonb('config').$type<CouncilConfig>().notNull(),
    schemaVersion: integer('schema_version').notNull(),
    /** Built-in councils are re-seeded on boot and cannot be edited or deleted through the API. */
    isPreset: boolean('is_preset').notNull().default(false),
    /** The account that owns the council; null for presets (shared templates). */
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('councils_owner_idx').on(t.ownerId)],
);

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
    /** The account that started the session; null for a guest (reachable by its link only). */
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<StoredSessionStatus>().notNull(),
    lastSeq: integer('last_seq').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sessions_created_at_idx').on(t.createdAt),
    index('sessions_owner_created_idx').on(t.ownerId, t.createdAt),
  ],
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
    .$type<{
      text: string;
      model: string;
      usage: { inputTokens: number; outputTokens: number };
      /** Pages a web search found (requests with `webSearch` only). */
      webSources?: { url: string; title: string; content: string }[];
    }>()
    .notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------------------------------------------------------------- assistant */

/** One assistant chat. `title` stays null until the first message names it. */
export const assistantConversations = pgTable(
  'assistant_conversations',
  {
    id: text('id').primaryKey(),
    /** Null only for chats from before accounts existed (claimed by the first account). */
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    title: text('title'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('assistant_conversations_updated_at_idx').on(t.updatedAt),
    index('assistant_conversations_owner_idx').on(t.ownerId),
  ],
);

/** Chat messages in order; `(conversation_id, seq)` is the identity. */
export const assistantMessages = pgTable(
  'assistant_messages',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => assistantConversations.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    text: text('text').notNull(),
    /** Tools the assistant ran for this message, one line each. */
    toolTrace: jsonb('tool_trace').$type<AssistantToolTrace[]>().notNull().default([]),
    /** The proposal this message presented, if any (not a foreign key: proposals cascade too). */
    proposalId: text('proposal_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.seq] })],
);

/** What a proposal would do, as the card shows it; everything but its lifecycle columns. */
export type AssistantProposalPayload = Pick<
  AssistantProposal,
  'summary' | 'councilId' | 'before' | 'after' | 'diff' | 'notes' | 'session'
>;

/** A validated write waiting for the user: pending → applied | rejected | stale | failed. */
export const assistantProposals = pgTable(
  'assistant_proposals',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => assistantConversations.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<AssistantProposalKind>().notNull(),
    payload: jsonb('payload').$type<AssistantProposalPayload>().notNull(),
    /** `updated_at` of the council when proposed; confirm compares it to detect staleness. */
    baseUpdatedAt: timestamp('base_updated_at', { withTimezone: true }),
    status: text('status').$type<AssistantProposalStatus>().notNull(),
    result: jsonb('result').$type<NonNullable<AssistantProposal['result']>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [index('assistant_proposals_conversation_idx').on(t.conversationId)],
);

/* --------------------------------------------------------------------- auth */

/** One account. `email` is stored lower-cased; the unique index makes it the login name. */
export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    /** Self-describing scrypt hash (`scrypt$N$r$p$salt$hash`); see auth/password.ts. */
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_idx').on(t.email)],
);

/**
 * A signed-in browser. `id` is the SHA-256 of the cookie token, so a database leak does not
 * hand out live sessions.
 */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auth_sessions_user_idx').on(t.userId),
    index('auth_sessions_expires_at_idx').on(t.expiresAt),
  ],
);

/**
 * Per-account LLM settings. The OpenRouter key is stored sealed (auth/secret-box.ts, bound
 * to the user id); `openrouter_key_last4` is all that is ever shown back.
 */
export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  openrouterKeySealed: text('openrouter_key_sealed'),
  openrouterKeyLast4: text('openrouter_key_last4'),
  openrouterKeySavedAt: timestamp('openrouter_key_saved_at', { withTimezone: true }),
  defaultMemberModel: text('default_member_model'),
  defaultSubAgentModel: text('default_sub_agent_model'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
