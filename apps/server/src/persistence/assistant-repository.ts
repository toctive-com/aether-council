import { randomUUID } from 'node:crypto';
import type {
  AssistantConversationSummary,
  AssistantMessage,
  AssistantProposal,
  AssistantProposalKind,
  AssistantProposalStatus,
  AssistantToolTrace,
} from '@aether/shared';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Database } from './db.js';
import {
  assistantConversations,
  assistantMessages,
  assistantProposals,
  type AssistantProposalPayload,
} from './schema.js';

/** Shown until the first user message gives the conversation a title. */
export const DEFAULT_CONVERSATION_TITLE = 'New conversation';

/** A stored conversation; `titled` is false while the default title is shown. */
export interface ConversationRecord extends AssistantConversationSummary {
  titled: boolean;
}

/** What the assistant wants to propose; the store adds identity and lifecycle. */
export interface ProposalDraft extends AssistantProposalPayload {
  kind: AssistantProposalKind;
  baseUpdatedAt: string | null;
}

export interface NewAssistantMessage {
  role: AssistantMessage['role'];
  text: string;
  trace?: readonly AssistantToolTrace[];
  proposalId?: string | null;
}

/** How a pending proposal is decided. `councilId` fills in a created council's id. */
export interface ProposalDecision {
  status: Exclude<AssistantProposalStatus, 'pending'>;
  result: NonNullable<AssistantProposal['result']> | null;
  councilId?: string;
}

type ConversationRow = typeof assistantConversations.$inferSelect;
type MessageRow = typeof assistantMessages.$inferSelect;
type ProposalRow = typeof assistantProposals.$inferSelect;

const toConversation = (row: ConversationRow): ConversationRecord => ({
  id: row.id,
  title: row.title ?? DEFAULT_CONVERSATION_TITLE,
  titled: row.title !== null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const toMessage = (row: MessageRow): AssistantMessage => ({
  seq: row.seq,
  role: row.role,
  text: row.text,
  createdAt: row.createdAt.toISOString(),
  proposalId: row.proposalId,
  trace: row.toolTrace,
});

const toProposal = (row: ProposalRow): AssistantProposal => ({
  id: row.id,
  conversationId: row.conversationId,
  kind: row.kind,
  status: row.status,
  summary: row.payload.summary,
  councilId: row.payload.councilId,
  before: row.payload.before,
  after: row.payload.after,
  baseUpdatedAt: row.baseUpdatedAt?.toISOString() ?? null,
  diff: row.payload.diff,
  notes: row.payload.notes,
  session: row.payload.session,
  result: row.result,
  createdAt: row.createdAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
});

/** Conversations, their messages and the proposals they produced. */
export class AssistantRepository {
  constructor(private readonly db: Database) {}

  /* ---------------------------------------------------------- conversations */

  async createConversation(ownerId: string, title: string | null): Promise<ConversationRecord> {
    const [row] = await this.db
      .insert(assistantConversations)
      .values({ id: randomUUID(), ownerId, title })
      .returning();
    return toConversation(row!);
  }

  /** One account's conversations, newest activity first. */
  async listConversations(ownerId: string): Promise<ConversationRecord[]> {
    const rows = await this.db
      .select()
      .from(assistantConversations)
      .where(eq(assistantConversations.ownerId, ownerId))
      .orderBy(desc(assistantConversations.updatedAt), desc(assistantConversations.createdAt));
    return rows.map(toConversation);
  }

  /** The conversation when `ownerId` owns it; null otherwise (others' chats do not exist). */
  async getConversation(id: string, ownerId: string): Promise<ConversationRecord | null> {
    const [row] = await this.db
      .select()
      .from(assistantConversations)
      .where(and(eq(assistantConversations.id, id), eq(assistantConversations.ownerId, ownerId)))
      .limit(1);
    return row ? toConversation(row) : null;
  }

  /** Bumps `updated_at`, and sets the title when one is given. */
  async touchConversation(id: string, title?: string): Promise<void> {
    await this.db
      .update(assistantConversations)
      .set({ updatedAt: new Date(), ...(title !== undefined ? { title } : {}) })
      .where(eq(assistantConversations.id, id));
  }

  /** Deletes an owned conversation with its messages and proposals; false when not found. */
  async deleteConversation(id: string, ownerId: string): Promise<boolean> {
    const rows = await this.db
      .delete(assistantConversations)
      .where(and(eq(assistantConversations.id, id), eq(assistantConversations.ownerId, ownerId)))
      .returning({ id: assistantConversations.id });
    return rows.length > 0;
  }

  /* --------------------------------------------------------------- messages */

  async listMessages(conversationId: string): Promise<AssistantMessage[]> {
    const rows = await this.db
      .select()
      .from(assistantMessages)
      .where(eq(assistantMessages.conversationId, conversationId))
      .orderBy(asc(assistantMessages.seq));
    return rows.map(toMessage);
  }

  /**
   * Appends a message at the next `seq`. The primary key rejects a duplicate seq, so two
   * concurrent appends can never interleave silently; callers serialise per conversation.
   */
  async appendMessage(
    conversationId: string,
    message: NewAssistantMessage,
  ): Promise<AssistantMessage> {
    const nextSeq = sql<number>`(select coalesce(max(${assistantMessages.seq}), 0) + 1 from ${assistantMessages} where ${assistantMessages.conversationId} = ${conversationId})`;
    const [row] = await this.db
      .insert(assistantMessages)
      .values({
        conversationId,
        seq: nextSeq,
        role: message.role,
        text: message.text,
        toolTrace: [...(message.trace ?? [])],
        proposalId: message.proposalId ?? null,
      })
      .returning();
    return toMessage(row!);
  }

  /* -------------------------------------------------------------- proposals */

  async createProposal(conversationId: string, draft: ProposalDraft): Promise<AssistantProposal> {
    const { kind, baseUpdatedAt, ...payload } = draft;
    const [row] = await this.db
      .insert(assistantProposals)
      .values({
        id: randomUUID(),
        conversationId,
        kind,
        payload,
        baseUpdatedAt: baseUpdatedAt === null ? null : new Date(baseUpdatedAt),
        status: 'pending',
        result: null,
      })
      .returning();
    return toProposal(row!);
  }

  async getProposal(id: string): Promise<AssistantProposal | null> {
    const [row] = await this.db
      .select()
      .from(assistantProposals)
      .where(eq(assistantProposals.id, id))
      .limit(1);
    return row ? toProposal(row) : null;
  }

  async listProposals(conversationId: string): Promise<AssistantProposal[]> {
    const rows = await this.db
      .select()
      .from(assistantProposals)
      .where(eq(assistantProposals.conversationId, conversationId))
      .orderBy(asc(assistantProposals.createdAt), asc(assistantProposals.id));
    return rows.map(toProposal);
  }

  /**
   * Moves a pending proposal to its decided state. Returns null when it is not pending any
   * more (someone decided it first), so a proposal is decided exactly once.
   */
  async decideProposal(id: string, decision: ProposalDecision): Promise<AssistantProposal | null> {
    const payload =
      decision.councilId === undefined
        ? undefined
        : sql`jsonb_set(${assistantProposals.payload}, '{councilId}', to_jsonb(${decision.councilId}::text))`;
    const rows = await this.db
      .update(assistantProposals)
      .set({
        status: decision.status,
        result: decision.result,
        decidedAt: new Date(),
        ...(payload ? { payload } : {}),
      })
      .where(and(eq(assistantProposals.id, id), eq(assistantProposals.status, 'pending')))
      .returning();
    return rows[0] ? toProposal(rows[0]) : null;
  }
}
