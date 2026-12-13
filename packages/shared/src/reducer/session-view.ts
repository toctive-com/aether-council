import type {
  Claim,
  HeadAction,
  HeadReplyKind,
  ProviderKind,
  SessionMode,
  SessionPhase,
  Severity,
  TurnKind,
} from '../events/protocol.js';
import type { CouncilConfig } from '../schema/council.js';
import type { AgentId, MessageId, ScopeTag, SessionId, SubAgentId } from '../schema/ids.js';
import type { CouncilSummary, ExecutionPlan } from '../schema/synthesis.js';

/** Visual/HUD status of a council agent. Always derived (see `selectAgentStatus`), never stored. */
export type AgentStatus = 'idle' | 'consulting' | 'speaking' | 'listening' | 'flagged';

export type SubAgentStatus = 'idle' | 'working' | 'done';

export interface SubAgentView {
  readonly id: SubAgentId;
  readonly status: SubAgentStatus;
  readonly taskSummary: string | null;
  readonly findingSummary: string | null;
  readonly severity: Severity | null;
}

export interface PingView {
  readonly reasonInScope: string;
  readonly scopeTag: ScopeTag;
  readonly severity: Severity;
  readonly triggeredByAgentId: AgentId;
  readonly triggeringMessageId: MessageId;
  readonly seq: number;
}

/** Runtime facts about one council agent. */
export interface AgentRuntime {
  readonly subAgents: Readonly<Record<SubAgentId, SubAgentView>>;
  readonly pendingPing: PingView | null;
}

interface EntryBase {
  readonly seq: number;
  readonly ts: string;
}

export interface UserEntry extends EntryBase {
  readonly kind: 'user';
  readonly messageId: MessageId;
  readonly text: string;
  readonly targetAgentId: AgentId | null;
  /** Resolved mentions: agent ids, or "all" for `@all`. */
  readonly mentions: readonly string[];
}

export interface AgentEntry extends EntryBase {
  readonly kind: 'agent';
  readonly messageId: MessageId;
  readonly agentId: AgentId;
  readonly turnKind: TurnKind;
  readonly isSpotlightDiscussion: boolean;
  readonly inReplyToMessageId: MessageId | null;
  /** Grows with each token while `streaming`; replaced by the final text on `agent:message`. */
  readonly text: string;
  readonly streaming: boolean;
  /** The session ended while this message was still streaming: `text` is partial. */
  readonly cutShort?: boolean;
  readonly claims: readonly Claim[];
  readonly scopeTags: readonly ScopeTag[];
  readonly citationsToSubAgents: readonly SubAgentId[];
}

export interface FindingEntry extends EntryBase {
  readonly kind: 'finding';
  readonly agentId: AgentId;
  readonly subAgentId: SubAgentId;
  readonly findingSummary: string;
  readonly severity: Severity;
}

export interface DeferralEntry extends EntryBase {
  readonly kind: 'deferral';
  readonly agentId: AgentId;
  readonly messageId: MessageId;
  readonly topic: string;
  readonly toAgentId: AgentId;
}

export interface ChallengeEntry extends EntryBase {
  readonly kind: 'challenge';
  readonly challengerId: AgentId;
  readonly targetAgentId: AgentId;
  readonly targetMessageId: MessageId;
  readonly intersectingTag: ScopeTag;
}

export interface PingEntry extends EntryBase, Omit<PingView, 'seq'> {
  readonly kind: 'ping';
  readonly agentId: AgentId;
}

/** The Head of Council addressing members in the transcript (`head:directed`). */
export interface HeadDirectiveEntry extends EntryBase {
  readonly kind: 'head_directive';
  readonly messageId: MessageId;
  readonly text: string;
  readonly targetAgentIds: readonly AgentId[];
}

/** A floor action the Head of Council took (`head:acted`). */
export interface HeadActionEntry extends EntryBase {
  readonly kind: 'head_action';
  readonly action: HeadAction;
  readonly agentId: AgentId | null;
  readonly note: string;
}

export type TranscriptEntry =
  | UserEntry
  | AgentEntry
  | FindingEntry
  | DeferralEntry
  | ChallengeEntry
  | PingEntry
  | HeadDirectiveEntry
  | HeadActionEntry;

/** One message of the private chat between the user and the Head of Council. */
export type HeadChatEntry =
  | {
      readonly role: 'user';
      readonly seq: number;
      readonly ts: string;
      readonly messageId: MessageId;
      readonly text: string;
    }
  | {
      readonly role: 'head';
      readonly seq: number;
      readonly ts: string;
      readonly messageId: MessageId;
      readonly replyTo: MessageId;
      readonly text: string;
      /** Transcript messages the reply rests on. */
      readonly citations: readonly MessageId[];
      readonly kind: HeadReplyKind;
    };

export type HeadReply = Extract<HeadChatEntry, { role: 'head' }>;

/** The Head of Council's side of the session. */
export interface HeadView {
  /** True while the Head works on a turn. */
  readonly working: boolean;
  readonly chat: readonly HeadChatEntry[];
  /** The most recent summary the Head gave, with the transcript length it covered. */
  readonly latestSummary: (HeadReply & { readonly transcriptLength: number }) | null;
}

export interface ScopeViolationRecord {
  readonly seq: number;
  readonly agentId: AgentId;
  readonly messageId: MessageId;
  readonly attemptedTag: string;
  readonly action: 'repaired' | 'dropped';
  readonly detail: string;
}

/** Something in the stream that should not happen with a correct producer; kept for diagnostics. */
export interface Anomaly {
  readonly seq: number;
  readonly message: string;
}

export interface SessionView {
  readonly sessionId: SessionId;
  readonly startedAt: string;
  readonly mode: SessionMode;
  readonly prompt: string;
  readonly seed: number;
  readonly provider: {
    readonly kind: ProviderKind;
    readonly councilModel?: string | undefined;
    readonly subAgentModel?: string | undefined;
    readonly headModel?: string | undefined;
  };
  readonly council: CouncilConfig;
  readonly lastSeq: number;
  readonly phase: SessionPhase;
  readonly pacing: { readonly speed: number; readonly paused: boolean };
  readonly agents: Readonly<Record<AgentId, AgentRuntime>>;
  readonly activeSpeaker: { readonly agentId: AgentId; readonly messageId: MessageId } | null;
  readonly spotlightAgentId: AgentId | null;
  /** True while the council answers a user message or invitation (`session:exchange`). */
  readonly responding: boolean;
  readonly transcript: readonly TranscriptEntry[];
  /** Position of each agent/user message in `transcript`, for O(1) token appends. */
  readonly messageIndex: Readonly<Record<MessageId, number>>;
  readonly plan: ExecutionPlan | null;
  readonly summary: CouncilSummary | null;
  /** The Head of Council's private chat with the user. */
  readonly head: HeadView;
  readonly violations: readonly ScopeViolationRecord[];
  readonly closed: 'completed' | 'error' | null;
  readonly lastError: {
    readonly code: string;
    readonly message: string;
    readonly recoverable: boolean;
  } | null;
  /** First sequence gap seen; the client should resync from `expected` when set. */
  readonly seqGap: { readonly expected: number; readonly received: number } | null;
  readonly anomalies: readonly Anomaly[];
}
