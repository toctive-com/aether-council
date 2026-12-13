import type {
  AgentId,
  CouncilIndex,
  HeadAction,
  HeadChatEntry,
  HeadReplyKind,
  MessageId,
  SessionView,
} from '@aether/shared';

/**
 * The Head of Council: a session-level agent the user talks to in a private chat. A brain
 * decides what to do with one question; the session lends it tools that read the session,
 * address members and run the floor. Everything it does becomes events in the session log.
 */

/** What a tool call tells the brain (and, for the live model, the next prompt). */
export type HeadToolResult =
  | {
      readonly ok: true;
      readonly observation: string;
      /** Transcript messages the observation rests on (member answers, quoted messages). */
      readonly citations: readonly MessageId[];
    }
  | { readonly ok: false; readonly observation: string };

/** Who to ask: members by id, or everyone. */
export type HeadAudience = readonly AgentId[] | 'all';

export interface HeadTools {
  /** A compact description of the session as it stands, with message ids to cite. */
  digest(): string;
  /** Full text of transcript messages, by member or by id. */
  readMessages(request: {
    readonly agentId?: AgentId;
    readonly messageIds?: readonly MessageId[];
  }): HeadToolResult;
  /** A cited summary of everything said so far, built from the transcript itself. */
  summary(): { readonly text: string; readonly citations: readonly MessageId[] };
  /** Puts a question to members in the transcript; resolves once they have answered. */
  askMembers(audience: HeadAudience, question: string): Promise<HeadToolResult>;
  /** Takes a floor action for the user (recorded in the transcript). */
  act(action: HeadAction, agentId: AgentId | null): Promise<HeadToolResult>;
}

export interface HeadTurnInput {
  readonly index: CouncilIndex;
  /** The session as it was when the question arrived; tools read the live state. */
  readonly view: SessionView;
  readonly headName: string;
  /** The council's extra guidance for its Head, if any. */
  readonly instructions?: string;
  /** The model the council asks for; unset = the client's member model. */
  readonly model?: string;
  readonly question: string;
  /** The chat before this question, oldest first. */
  readonly chat: readonly HeadChatEntry[];
  readonly signal?: AbortSignal;
}

export interface HeadReplyDraft {
  readonly text: string;
  readonly citations: readonly MessageId[];
  readonly kind: HeadReplyKind;
}

export interface HeadBrain {
  /** `rules`: the fixed-command demo Head; `llm`: a live model. */
  readonly kind: 'rules' | 'llm';
  turn(input: HeadTurnInput, tools: HeadTools): Promise<HeadReplyDraft>;
}
