import { z } from 'zod';
import { SESSION_MODES } from '../events/protocol.js';
import { CouncilConfigSchema } from '../schema/council.js';
import { CouncilIdSchema, SessionIdSchema } from '../schema/ids.js';
import { CouncilDiffSchema } from './diff.js';
import { CouncilEditSchema } from './edits.js';
import { NewCouncilInputSchema } from './inputs.js';

/**
 * Contracts between the web client, the server's assistant module and the LLM that drives
 * it. Reads run immediately; every write becomes a proposal the user confirms or rejects.
 */

/* ------------------------------------------------------------ page context */

/** Where the user is when they ask, so "add a member to this council" resolves. */
export const AssistantPageContextSchema = z.strictObject({
  route: z.string().trim().min(1).max(512),
  councilId: CouncilIdSchema.optional(),
  sessionId: SessionIdSchema.optional(),
});
export type AssistantPageContext = z.infer<typeof AssistantPageContextSchema>;

/* ------------------------------------------------------------------ tools */

export const ASSISTANT_TOOLS = [
  'list_councils',
  'get_council',
  'list_sessions',
  'get_session',
  'list_models',
  'explain',
  'propose_council',
  'propose_council_edit',
  'propose_council_delete',
  'propose_session',
] as const;
export type AssistantTool = (typeof ASSISTANT_TOOLS)[number];

/** Tools that only read; everything else produces a proposal. */
export const ASSISTANT_READ_TOOLS = [
  'list_councils',
  'get_council',
  'list_sessions',
  'get_session',
  'list_models',
  'explain',
] as const satisfies readonly AssistantTool[];

export const MAX_SESSION_LIST_LIMIT = 50;

/** Session prompt bounds, identical to the sessions API. */
const SessionPromptSchema = z.string().trim().min(1, 'The prompt is empty').max(4000);

/** Argument schema per tool; the server validates `argumentsJson` against these. */
export const AssistantToolArgsSchemas = {
  list_councils: z.strictObject({}),
  get_council: z.strictObject({ councilId: CouncilIdSchema }),
  list_sessions: z.strictObject({
    limit: z.int().min(1).max(MAX_SESSION_LIST_LIMIT).optional(),
  }),
  get_session: z.strictObject({ sessionId: SessionIdSchema }),
  /** Models that can run a council; `query` filters by words in the id or name. */
  list_models: z.strictObject({ query: z.string().trim().max(100).optional() }),
  explain: z.strictObject({ topic: z.string().trim().min(1).max(200) }),
  propose_council: z.strictObject({
    council: NewCouncilInputSchema,
    /** Id of an existing council (e.g. a preset) the design is based on, for the summary. */
    basedOn: CouncilIdSchema.optional(),
  }),
  propose_council_edit: z.strictObject({
    councilId: CouncilIdSchema,
    edits: z.array(CouncilEditSchema).min(1, 'List at least one edit'),
    /** One sentence the proposal card shows, e.g. "Add a Legal member". */
    summary: z.string().trim().min(1).max(280),
  }),
  propose_council_delete: z.strictObject({ councilId: CouncilIdSchema }),
  propose_session: z.strictObject({
    councilId: CouncilIdSchema,
    mode: z.enum(SESSION_MODES),
    prompt: SessionPromptSchema,
  }),
} as const satisfies Record<AssistantTool, z.ZodType>;

export type AssistantToolArgs<T extends AssistantTool> = z.infer<
  (typeof AssistantToolArgsSchemas)[T]
>;

/* ------------------------------------------------------------- LLM step */

export const ASSISTANT_STEP_TOOLS = ['none', ...ASSISTANT_TOOLS] as const;
export type AssistantStepTool = (typeof ASSISTANT_STEP_TOOLS)[number];

/**
 * One step of the assistant's action loop, as the model returns it. Shape-only (no length
 * limits), like the engine's other model outputs: the server clamps `say` and validates
 * `argumentsJson` against the tool's schema, feeding errors back to the model.
 */
export const AssistantStepSchema = z.strictObject({
  say: z.string(),
  tool: z.enum(ASSISTANT_STEP_TOOLS),
  argumentsJson: z.string(),
});
export type AssistantStep = z.infer<typeof AssistantStepSchema>;

/**
 * Strict JSON Schema for {@link AssistantStepSchema}: every property required, no extra
 * properties, no optional fields — the subset all four providers' structured outputs accept.
 */
export const ASSISTANT_STEP_JSON_SCHEMA = {
  type: 'object',
  properties: {
    say: {
      type: 'string',
      description: 'What to tell the user now. Plain text, short.',
    },
    tool: {
      type: 'string',
      enum: [...ASSISTANT_STEP_TOOLS],
      description: 'The tool to call next, or "none" when the reply is complete.',
    },
    argumentsJson: {
      type: 'string',
      description: 'The tool arguments as a JSON object string; "{}" when tool is "none".',
    },
  },
  required: ['say', 'tool', 'argumentsJson'],
  additionalProperties: false,
} as const;

/* -------------------------------------------------------------- proposals */

export const ASSISTANT_PROPOSAL_KINDS = [
  'create_council',
  'edit_council',
  'delete_council',
  'start_session',
] as const;
export type AssistantProposalKind = (typeof ASSISTANT_PROPOSAL_KINDS)[number];

/** `pending` until the user decides; `stale` if the council changed after it was proposed. */
export const ASSISTANT_PROPOSAL_STATUSES = [
  'pending',
  'applied',
  'rejected',
  'stale',
  'failed',
] as const;
export type AssistantProposalStatus = (typeof ASSISTANT_PROPOSAL_STATUSES)[number];

const OpaqueIdSchema = z.string().min(1).max(64);
const TimestampSchema = z.iso.datetime();

export const AssistantProposalSchema = z.strictObject({
  id: OpaqueIdSchema,
  conversationId: OpaqueIdSchema,
  kind: z.enum(ASSISTANT_PROPOSAL_KINDS),
  status: z.enum(ASSISTANT_PROPOSAL_STATUSES),
  summary: z.string(),
  /** The council created, edited, deleted or convened; null only before a create is applied. */
  councilId: CouncilIdSchema.nullable(),
  before: CouncilConfigSchema.nullable(),
  after: CouncilConfigSchema.nullable(),
  /** `updatedAt` of `before` when proposed; confirm compares it to detect staleness. */
  baseUpdatedAt: TimestampSchema.nullable(),
  diff: CouncilDiffSchema.nullable(),
  /** Cascades the edit caused, in plain language. */
  notes: z.array(z.string()),
  session: z
    .strictObject({
      councilId: CouncilIdSchema,
      mode: z.enum(SESSION_MODES),
      prompt: SessionPromptSchema,
    })
    .nullable(),
  result: z
    .strictObject({
      councilId: CouncilIdSchema.optional(),
      sessionId: SessionIdSchema.optional(),
      error: z.string().optional(),
    })
    .nullable(),
  createdAt: TimestampSchema,
  decidedAt: TimestampSchema.nullable(),
});
export type AssistantProposal = z.infer<typeof AssistantProposalSchema>;

/* --------------------------------------------------------------- messages */

export const AssistantToolTraceSchema = z.strictObject({
  tool: z.enum(ASSISTANT_TOOLS),
  ok: z.boolean(),
  /** One line for the UI, e.g. "Read Strategy Council (6 members)". */
  summary: z.string(),
});
export type AssistantToolTrace = z.infer<typeof AssistantToolTraceSchema>;

export const AssistantMessageSchema = z.strictObject({
  /** Position in the conversation, starting at 1. */
  seq: z.int().min(1),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  createdAt: TimestampSchema,
  proposalId: OpaqueIdSchema.nullable(),
  trace: z.array(AssistantToolTraceSchema),
});
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;

/* ----------------------------------------------------------- conversations */

export const AssistantConversationSummarySchema = z.strictObject({
  id: OpaqueIdSchema,
  title: z.string(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type AssistantConversationSummary = z.infer<typeof AssistantConversationSummarySchema>;

export const AssistantConversationSchema = AssistantConversationSummarySchema.extend({
  messages: z.array(AssistantMessageSchema),
  proposals: z.array(AssistantProposalSchema),
});
export type AssistantConversation = z.infer<typeof AssistantConversationSchema>;

/* ------------------------------------------------------- request/response */

/** Body of `POST /api/assistant/conversations`; the title defaults to the first message. */
export const CreateAssistantConversationBodySchema = z.strictObject({
  title: z.string().trim().min(1, 'The title is empty').max(120).optional(),
});
export type CreateAssistantConversationBody = z.infer<typeof CreateAssistantConversationBodySchema>;

/** Which brain answers: the deterministic interpreter (demo mode) or the configured LLM. */
export const ASSISTANT_BRAIN_KINDS = ['rules', 'llm'] as const;
export type AssistantBrainKind = (typeof ASSISTANT_BRAIN_KINDS)[number];

/** `GET /api/assistant/status`, for the UI's badge. `model` is null for the rule brain. */
export const AssistantStatusSchema = z.strictObject({
  brain: z.enum(ASSISTANT_BRAIN_KINDS),
  provider: z.string(),
  model: z.string().nullable(),
});
export type AssistantStatus = z.infer<typeof AssistantStatusSchema>;

export const MAX_ASSISTANT_MESSAGE_LENGTH = 4000;

export const SendAssistantMessageBodySchema = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1, 'The message is empty')
    .max(
      MAX_ASSISTANT_MESSAGE_LENGTH,
      `A message can be at most ${MAX_ASSISTANT_MESSAGE_LENGTH} characters`,
    ),
  context: AssistantPageContextSchema,
});
export type SendAssistantMessageBody = z.infer<typeof SendAssistantMessageBodySchema>;

/** The turn's new messages (user then assistant) and every proposal it created or updated. */
export const SendAssistantMessageResponseSchema = z.strictObject({
  messages: z.array(AssistantMessageSchema),
  proposals: z.array(AssistantProposalSchema),
});
export type SendAssistantMessageResponse = z.infer<typeof SendAssistantMessageResponseSchema>;

/** Returned by confirm and reject: the proposal in its decided state. */
export const AssistantProposalDecisionResponseSchema = z.strictObject({
  proposal: AssistantProposalSchema,
});
export type AssistantProposalDecisionResponse = z.infer<
  typeof AssistantProposalDecisionResponseSchema
>;

/* ------------------------------------------------------------------ errors */

export const ASSISTANT_ERROR_CODES = [
  'PROPOSAL_NOT_FOUND',
  'PROPOSAL_DECIDED',
  'PROPOSAL_STALE',
  'PRESET_READ_ONLY',
  'ASSISTANT_UNAVAILABLE',
  'CONVERSATION_NOT_FOUND',
] as const;
export type AssistantErrorCode = (typeof ASSISTANT_ERROR_CODES)[number];
