import { z } from 'zod';
import { CouncilConfigSchema, WEB_SEARCH_MODES } from '../schema/council.js';
import {
  AgentIdSchema,
  MessageIdSchema,
  ScopeTagSchema,
  SessionIdSchema,
  SourceIdSchema,
  SubAgentIdSchema,
} from '../schema/ids.js';
import { CouncilSummarySchema, ExecutionPlanSchema } from '../schema/synthesis.js';

/* ------------------------------------------------------------------ enums */

/** What the user brought to the council (the HUD mode switcher). */
export const SESSION_MODES = ['problem', 'debate', 'goal'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const SESSION_PHASES = [
  'dispatch',
  'subagents',
  'round',
  'cross_exam',
  'linking',
  'synthesis',
  'awaiting_user',
  'spotlight',
] as const;
export type SessionPhase = (typeof SESSION_PHASES)[number];

export const PROVIDER_KINDS = ['mock', 'openrouter', 'openai', 'anthropic', 'gemini'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const TURN_KINDS = [
  'position',
  'challenge',
  'defense',
  'plan_contribution',
  'spotlight_reply',
  'invited',
] as const;
export type TurnKind = (typeof TURN_KINDS)[number];

/** Floor actions the Head of Council can take for the user (recorded as `head:acted`). */
export const HEAD_ACTIONS = [
  'spotlight',
  'end_spotlight',
  'invite',
  'dismiss',
  'pause',
  'resume',
] as const;
export type HeadAction = (typeof HEAD_ACTIONS)[number];

/** An answer to a question, or a summary of the session so far. */
export const HEAD_REPLY_KINDS = ['answer', 'summary'] as const;
export type HeadReplyKind = (typeof HEAD_REPLY_KINDS)[number];

export const SEVERITIES = ['info', 'notable', 'critical'] as const;

/** How a source entered the session: a link the user sent, or a page found by a web search. */
export const SOURCE_ORIGINS = ['link', 'search'] as const;
export type SourceOrigin = (typeof SOURCE_ORIGINS)[number];

export const SOURCE_STATUSES = ['read', 'failed'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/** Stored text per source; prompts use a smaller share of it. */
/** Longest URL a source may have; longer links are ignored when extracted (see normalizeUrl). */
export const MAX_SOURCE_URL = 2048;
export const MAX_SOURCE_TEXT = 20_000;
export type Severity = (typeof SEVERITIES)[number];

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

/* --------------------------------------------------------------- payloads */

/** A single scoped statement; the guardrail validates every claim before it is streamed. */
export const ClaimSchema = z.strictObject({
  text: z.string().trim().min(1).max(1200),
  scopeTag: ScopeTagSchema,
  citationsToSubAgents: z.array(SubAgentIdSchema),
  /** Sources the claim rests on; absent when it cites none (and in logs from before sources). */
  citationsToSources: z.array(SourceIdSchema).min(1).optional(),
});
export type Claim = z.infer<typeof ClaimSchema>;

const AgentMessagePayloadSchema = z
  .strictObject({
    councilAgentId: AgentIdSchema,
    messageId: MessageIdSchema,
    /** Full message text: the claims joined in order, exactly as streamed. */
    text: z.string(),
    claims: z.array(ClaimSchema),
    /** Distinct tags across `claims`, in first-seen order. */
    scopeTags: z.array(ScopeTagSchema),
    /** Distinct sub-agent citations across `claims`, in first-seen order. */
    citationsToSubAgents: z.array(SubAgentIdSchema),
    /** Distinct source citations across `claims`, in first-seen order; absent when none. */
    citationsToSources: z.array(SourceIdSchema).min(1).optional(),
  })
  .superRefine((m, ctx) => {
    const tags = unique(m.claims.map((c) => c.scopeTag));
    const cites = unique(m.claims.flatMap((c) => c.citationsToSubAgents));
    const sources = unique(m.claims.flatMap((c) => c.citationsToSources ?? []));
    if (!sameList(sources, m.citationsToSources ?? [])) {
      ctx.addIssue({
        code: 'custom',
        path: ['citationsToSources'],
        message: 'citationsToSources must equal the distinct claim source citations',
      });
    }
    if (!sameList(tags, m.scopeTags)) {
      ctx.addIssue({
        code: 'custom',
        path: ['scopeTags'],
        message: 'scopeTags must equal the distinct claim tags',
      });
    }
    if (!sameList(cites, m.citationsToSubAgents)) {
      ctx.addIssue({
        code: 'custom',
        path: ['citationsToSubAgents'],
        message: 'citationsToSubAgents must equal the distinct claim citations',
      });
    }
  });

function unique<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}
function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Builds a consistent `agent:message` payload from claims, so producers never hand-derive
 * fields. `spokenText` defaults to the claims joined; pass it when the turn also spoke
 * deferral lines, so the final text matches what was streamed.
 */
export function buildAgentMessagePayload(
  councilAgentId: string,
  messageId: string,
  claims: readonly Claim[],
  spokenText?: string,
): z.infer<typeof AgentMessagePayloadSchema> {
  const sources = unique(claims.flatMap((c) => c.citationsToSources ?? []));
  return {
    councilAgentId,
    messageId,
    text: spokenText ?? claims.map((c) => c.text).join(' '),
    claims: [...claims],
    scopeTags: unique(claims.map((c) => c.scopeTag)),
    citationsToSubAgents: unique(claims.flatMap((c) => c.citationsToSubAgents)),
    ...(sources.length > 0 ? { citationsToSources: sources } : {}),
  };
}

/* ----------------------------------------------------------------- events */

const envelope = {
  /** Monotonic per session, starting at 1. Doubles as the SSE event id. */
  seq: z.int().min(1),
  sessionId: SessionIdSchema,
  ts: z.iso.datetime(),
};

const event = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({ ...envelope, type: z.literal(type), payload });

export const SessionStartedEvent = event(
  'session:started',
  z.strictObject({
    mode: z.enum(SESSION_MODES),
    prompt: z.string().trim().min(1).max(4000),
    council: CouncilConfigSchema,
    seed: z.int().min(0),
    provider: z.strictObject({
      kind: z.enum(PROVIDER_KINDS),
      councilModel: z.string().optional(),
      subAgentModel: z.string().optional(),
      /** The Head of Council's model, when it differs from councilModel. */
      headModel: z.string().optional(),
      /** Who searches the web in this session; absent = nobody. */
      webSearch: z.enum(WEB_SEARCH_MODES).exclude(['off']).optional(),
    }),
  }),
);

export const SessionPhaseEvent = event(
  'session:phase',
  z.strictObject({ phase: z.enum(SESSION_PHASES) }),
);

export const SessionPacingEvent = event(
  'session:pacing',
  z.strictObject({ speed: z.number().min(MIN_SPEED).max(MAX_SPEED), paused: z.boolean() }),
);

export const SubAgentWorkingEvent = event(
  'subagent:working',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    subAgentId: SubAgentIdSchema,
    taskSummary: z.string().min(1).max(400),
  }),
);

export const SubAgentCompletedEvent = event(
  'subagent:completed',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    subAgentId: SubAgentIdSchema,
    findingSummary: z.string().min(1).max(800),
    severity: z.enum(SEVERITIES),
    /** Pages the sub-agent found and used; absent when it searched nothing. */
    sourceIds: z.array(SourceIdSchema).min(1).max(10).optional(),
  }),
);

export const AgentSpeakingStartEvent = event(
  'agent:speaking_start',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    messageId: MessageIdSchema,
    turnKind: z.enum(TURN_KINDS),
    isSpotlightDiscussion: z.boolean(),
    inReplyToMessageId: MessageIdSchema.optional(),
  }),
);

export const AgentTokenEvent = event(
  'agent:token',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    messageId: MessageIdSchema,
    delta: z.string().min(1),
  }),
);

export const AgentMessageEvent = event('agent:message', AgentMessagePayloadSchema);

export const AgentSpeakingEndEvent = event(
  'agent:speaking_end',
  z.strictObject({ councilAgentId: AgentIdSchema, messageId: MessageIdSchema }),
);

export const AgentDeferralEvent = event(
  'agent:deferral',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    messageId: MessageIdSchema,
    topic: z.string().min(1).max(240),
    toAgentId: AgentIdSchema,
  }),
);

export const AgentScopeViolationEvent = event(
  'agent:scope_violation',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    messageId: MessageIdSchema,
    attemptedTag: z.string().max(64),
    action: z.enum(['repaired', 'dropped']),
    detail: z.string().min(1).max(400),
  }),
);

export const AgentDomainPingEvent = event(
  'agent:domain_ping',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    reasonInScope: z.string().min(1).max(400),
    scopeTag: ScopeTagSchema,
    severity: z.enum(SEVERITIES),
    triggeredByAgentId: AgentIdSchema,
    triggeringMessageId: MessageIdSchema,
  }),
);

export const AgentPingResolvedEvent = event(
  'agent:ping_resolved',
  z.strictObject({
    councilAgentId: AgentIdSchema,
    resolution: z.enum(['invited', 'dismissed', 'expired']),
  }),
);

export const CrossExamChallengeEvent = event(
  'crossexam:challenge',
  z.strictObject({
    challengerId: AgentIdSchema,
    targetAgentId: AgentIdSchema,
    targetMessageId: MessageIdSchema,
    intersectingTag: ScopeTagSchema,
  }),
);

export const SpotlightChangedEvent = event(
  'spotlight:changed',
  z.strictObject({ councilAgentId: AgentIdSchema.nullable() }),
);

export const UserMessageEvent = event(
  'user:message',
  z.strictObject({
    messageId: MessageIdSchema,
    text: z.string().trim().min(1).max(4000),
    /** Agent the user is speaking to in spotlight mode; null for council-wide prompts. */
    targetAgentId: AgentIdSchema.nullable(),
    /** Resolved mentions: agent ids, or "all" for `@all`. */
    mentions: z.array(z.union([AgentIdSchema, z.literal('all')])),
  }),
);

/**
 * Brackets the council's answer to a user message or invitation: `started` when the user
 * hands over the floor, `settled` once every responder has finished and the floor is open
 * again. Lets clients tell "between two replies" from "waiting for you".
 */
export const SessionExchangeEvent = event(
  'session:exchange',
  z.strictObject({ state: z.enum(['started', 'settled']) }),
);

/* ----------------------------------------------------------- sources */

/** Who found a page: a member (`subAgentId` null) or one of its sub-agents. */
export const SourceFinderSchema = z.strictObject({
  councilAgentId: AgentIdSchema,
  subAgentId: SubAgentIdSchema.nullable(),
});

/**
 * A page the session read (a link the user sent) or found (a web search), with the text the
 * agents worked from. Failed reads are recorded too, so the user sees why a link was not used.
 */
export const SourceAddedEvent = event(
  'source:added',
  z
    .strictObject({
      sourceId: SourceIdSchema,
      url: z.url({ protocol: /^https?$/ }).max(MAX_SOURCE_URL),
      title: z.string().trim().max(300),
      /** Readable text of the page (empty when the read failed). */
      text: z.string().max(MAX_SOURCE_TEXT),
      origin: z.enum(SOURCE_ORIGINS),
      status: z.enum(SOURCE_STATUSES),
      /** Why a read failed, in words for the user. */
      error: z.string().trim().min(1).max(300).optional(),
      /** The user message or Head question a link came from; null = the session prompt. */
      messageId: MessageIdSchema.nullable(),
      /** Who found a search result; null for links the user sent. */
      foundBy: SourceFinderSchema.nullable(),
    })
    .superRefine((p, ctx) => {
      const issue = (path: string, message: string) =>
        ctx.addIssue({ code: 'custom', path: [path], message });
      if (p.origin === 'search' && p.foundBy === null)
        issue('foundBy', 'A search result names who found it');
      if (p.origin === 'link' && p.foundBy !== null)
        issue('foundBy', 'A link the user sent has no finder');
      if (p.origin === 'search' && p.messageId !== null)
        issue('messageId', 'A search result comes from no user message');
      if ((p.status === 'failed') !== (p.error !== undefined))
        issue('error', 'A failed read has an error, and only a failed read');
    }),
);

/* ---------------------------------------------------- Head of Council */

/** The user asks the Head of Council something in the private chat. */
export const HeadAskedEvent = event(
  'head:asked',
  z.strictObject({ messageId: MessageIdSchema, text: z.string().trim().min(1).max(4000) }),
);

/** The Head starts or stops working on a turn (the chat's typing indicator). */
export const HeadWorkingEvent = event('head:working', z.strictObject({ working: z.boolean() }));

/** The Head's reply in the private chat; citations name transcript messages. */
export const HeadRepliedEvent = event(
  'head:replied',
  z.strictObject({
    messageId: MessageIdSchema,
    /** The `head:asked` message this answers. */
    replyTo: MessageIdSchema,
    text: z.string().trim().min(1).max(8000),
    citations: z.array(MessageIdSchema).max(40),
    kind: z.enum(HEAD_REPLY_KINDS),
  }),
);

/** The Head addresses members in the public transcript; they answer as usual. */
export const HeadDirectedEvent = event(
  'head:directed',
  z.strictObject({
    messageId: MessageIdSchema,
    text: z.string().trim().min(1).max(4000),
    targetAgentIds: z.array(AgentIdSchema).min(1),
  }),
);

/** A floor action the Head took for the user, shown in the transcript. */
export const HeadActedEvent = event(
  'head:acted',
  z.strictObject({
    action: z.enum(HEAD_ACTIONS),
    /** The member acted on (spotlight, invite, dismiss); null otherwise. */
    councilAgentId: AgentIdSchema.nullable(),
    note: z.string().trim().min(1).max(400),
  }),
);

export const PlanSynthesizedEvent = event(
  'plan:synthesized',
  z.strictObject({ plan: ExecutionPlanSchema }),
);

export const SummarySynthesizedEvent = event(
  'summary:synthesized',
  z.strictObject({ summary: CouncilSummarySchema }),
);

export const SessionCompletedEvent = event('session:completed', z.strictObject({}));

export const SessionErrorEvent = event(
  'session:error',
  z.strictObject({
    code: z.string().min(1).max(64),
    message: z.string().min(1).max(1000),
    recoverable: z.boolean(),
  }),
);

export const CouncilEventSchema = z.discriminatedUnion('type', [
  SessionStartedEvent,
  SessionPhaseEvent,
  SessionPacingEvent,
  SubAgentWorkingEvent,
  SubAgentCompletedEvent,
  AgentSpeakingStartEvent,
  AgentTokenEvent,
  AgentMessageEvent,
  AgentSpeakingEndEvent,
  AgentDeferralEvent,
  AgentScopeViolationEvent,
  AgentDomainPingEvent,
  AgentPingResolvedEvent,
  CrossExamChallengeEvent,
  SpotlightChangedEvent,
  UserMessageEvent,
  SessionExchangeEvent,
  SourceAddedEvent,
  HeadAskedEvent,
  HeadWorkingEvent,
  HeadRepliedEvent,
  HeadDirectedEvent,
  HeadActedEvent,
  PlanSynthesizedEvent,
  SummarySynthesizedEvent,
  SessionCompletedEvent,
  SessionErrorEvent,
]);

export type CouncilEvent = z.infer<typeof CouncilEventSchema>;
export type CouncilEventType = CouncilEvent['type'];
export type EventOfType<T extends CouncilEventType> = Extract<CouncilEvent, { type: T }>;
export type EventPayload<T extends CouncilEventType> = EventOfType<T>['payload'];

/** Every event type, in protocol order. */
export const COUNCIL_EVENT_TYPES = CouncilEventSchema.options.map(
  (o) => o.shape.type.value,
) as readonly CouncilEventType[];

/** Parses an untrusted event (SSE frame, DB row, imported transcript). Throws a ZodError on mismatch. */
export function parseCouncilEvent(input: unknown): CouncilEvent {
  return CouncilEventSchema.parse(input);
}
