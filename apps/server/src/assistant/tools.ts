import {
  ASSISTANT_READ_TOOLS,
  AssistantToolArgsSchemas,
  MAX_AGENTS,
  MIN_AGENTS,
  NewCouncilInputSchema,
  NewMemberInputSchema,
  applyCouncilEdits,
  buildCouncil,
  diffCouncils,
  headNameOf,
  WEB_SEARCH_LABELS,
  webSearchModeOf,
  isEmptyDiff,
  listForHumans,
  slugId,
  type AssistantProposal,
  type AssistantTool,
  type AssistantToolArgs,
  type AssistantToolTrace,
  type ConfigIssue,
  type CouncilConfig,
  type CouncilEdit,
  type ModelInfo,
  type SessionMode,
} from '@aether/shared';
import { z } from 'zod';
import type { CouncilRecord } from '../persistence/councils-repository.js';
import type { ProposalDraft } from '../persistence/assistant-repository.js';
import { explain, KNOWLEDGE_TOPICS } from './knowledge.js';
import { MODE_LABELS, appLinks } from './links.js';

/**
 * The assistant's tools. Read tools answer immediately; proposal tools validate a write
 * exactly like the API would and store it as a pending proposal for the user to confirm.
 * Invalid arguments never create a proposal: they come back as an error observation that
 * lists every issue (`path: message`), so the brain can repair them.
 */

/* ------------------------------------------------------------------ ports */

/** A session as the assistant reports it. */
export interface AssistantSessionInfo {
  id: string;
  councilId: string;
  councilName: string;
  mode: SessionMode;
  prompt: string;
  /** Stored status: running, awaiting_user, closed or interrupted. */
  status: string;
  /** Whether the session is still held live in memory (can be continued). */
  live: boolean;
  createdAt: string;
}

/** Read access the tools need; the service backs it with the repositories. */
export interface AssistantDataSource {
  listCouncils(): Promise<CouncilRecord[]>;
  getCouncil(id: string): Promise<CouncilRecord | null>;
  listSessions(limit: number): Promise<AssistantSessionInfo[]>;
  getSession(id: string): Promise<AssistantSessionInfo | null>;
  /** OpenRouter models that can run a council; rejects when the catalogue is unreachable. */
  listModels(): Promise<ModelInfo[]>;
}

/** Where proposal tools store what they propose (bound to the current conversation). */
export interface ProposalStore {
  create(draft: ProposalDraft): Promise<AssistantProposal>;
}

export interface ToolContext {
  readonly data: AssistantDataSource;
  readonly proposals: ProposalStore;
}

/* --------------------------------------------------------------- outcomes */

interface OutcomeBase {
  readonly tool: AssistantTool;
  /** One line for the message trace, e.g. "Read Strategy Council (6 members)". */
  readonly summary: string;
  /** What the brain reads next: compact, human-readable text. */
  readonly observation: string;
}

export interface ToolSuccess extends OutcomeBase {
  readonly ok: true;
  /** Set by proposal tools. */
  readonly proposal: AssistantProposal | null;
}

export interface ToolFailure extends OutcomeBase {
  readonly ok: false;
  /** One sentence for people, without issue paths. */
  readonly message: string;
  readonly issues: readonly ConfigIssue[];
}

export type ToolOutcome = ToolSuccess | ToolFailure;

export const toTrace = (outcome: ToolOutcome): AssistantToolTrace => ({
  tool: outcome.tool,
  ok: outcome.ok,
  summary: outcome.summary,
});

export const isReadTool = (tool: AssistantTool): boolean =>
  (ASSISTANT_READ_TOOLS as readonly AssistantTool[]).includes(tool);

/* ---------------------------------------------------------------- helpers */

const DEFAULT_SESSION_LIMIT = 10;
const PROMPT_EXCERPT = 120;

const excerpt = (text: string, max = PROMPT_EXCERPT) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const read = (tool: AssistantTool, summary: string, observation: string): ToolSuccess => ({
  ok: true,
  tool,
  summary,
  observation,
  proposal: null,
});

/** An error observation: the message, then every issue as `path: message`. */
export function toolFailure(
  tool: AssistantTool,
  message: string,
  issues: readonly ConfigIssue[] = [],
  summary = `${message.replace(/\.$/, '')}`,
): ToolFailure {
  const lines = issues.map((i) => `- ${i.path || '(arguments)'}: ${i.message}`);
  return {
    ok: false,
    tool,
    summary: excerpt(summary, 160),
    message,
    issues,
    observation: [`Error: ${message}`, ...lines].join('\n'),
  };
}

function zodIssues(error: z.ZodError, prefix: readonly (string | number)[] = []): ConfigIssue[] {
  return error.issues.map((i) => ({
    path: [...prefix, ...i.path.map(String)].join('.'),
    message: i.message,
  }));
}

/** Prefixes issue paths, e.g. buildCouncil's `members.0.name` → `council.members.0.name`. */
const prefixed = (issues: readonly ConfigIssue[], prefix: string): ConfigIssue[] =>
  issues.map((i) => ({ path: i.path ? `${prefix}.${i.path}` : prefix, message: i.message }));

function councilLine(record: CouncilRecord): string {
  const preset = record.isPreset ? ' · built-in (read-only)' : '';
  return `- ${record.id} · ${record.name} · ${plural(record.config.agents.length, 'member')}${preset}`;
}

/** Compact, complete-enough description of a council for the brain and for people. */
export function describeCouncil(record: Pick<CouncilRecord, 'isPreset' | 'config'>): string {
  const { config } = record;
  const lines = [
    `${config.name} (${config.id})${record.isPreset ? ' · built-in, read-only' : ''} · ${plural(config.agents.length, 'member')}`,
    config.description,
    ...(config.models?.member || config.models?.subAgent
      ? [
          `Models: members ${config.models.member ?? '(inherited)'} · sub-agents ${config.models.subAgent ?? '(inherited)'}`,
        ]
      : []),
    `Head of Council: ${headNameOf(config)} · model ${config.head?.model ?? '(inherited from members)'}${
      config.head?.instructions ? ` · instructions: ${config.head.instructions}` : ''
    }`,
    `Web search: ${WEB_SEARCH_LABELS[webSearchModeOf(config)]}`,
    `Open: ${appLinks.council(config.id)}${record.isPreset ? '' : ` · Edit: ${appLinks.councilEditor(config.id)}`}`,
  ];
  config.agents.forEach((agent, i) => {
    lines.push(
      `${i + 1}. ${agent.name} (${agent.id}) — ${agent.roleTitle}${agent.model ? ` · model ${agent.model}` : ''}`,
    );
    lines.push(
      `   Lanes: ${agent.scope.in.map((item) => `${item.label} [${item.tag}]`).join(', ')}`,
    );
    lines.push(
      `   Sub-agents: ${agent.subAgents.map((s) => `${s.name} (${s.id}, ${s.kind}${s.model ? `, model ${s.model}` : ''})`).join(', ')}`,
    );
    if (agent.scope.out.length > 0) {
      lines.push(
        `   Defers: ${agent.scope.out.map((rule) => `${rule.topic} → ${rule.deferTo}`).join('; ')}`,
      );
    }
    if (agent.watches.length > 0) lines.push(`   Watches: ${agent.watches.join(', ')}`);
  });
  return lines.join('\n');
}

/** Longest model list one `list_models` call returns. */
const MAX_LISTED_MODELS = 40;

const price = (perMillion: number | null) =>
  perMillion === null ? '?' : perMillion === 0 ? 'free' : `$${+perMillion.toFixed(4)}`;

function modelLine(model: ModelInfo): string {
  const context = model.contextLength
    ? ` · ${Math.round(model.contextLength / 1000)}K context`
    : '';
  return `- ${model.id} · ${model.name} · ${price(model.promptPricePerMillion)} / ${price(model.completionPricePerMillion)}${context}`;
}

function sessionLines(session: AssistantSessionInfo): string[] {
  return [
    `- ${session.id} · ${session.councilName} (${session.councilId}) · ${MODE_LABELS[session.mode]} · ${session.status}${session.live ? ', live' : ''} · started ${session.createdAt}`,
    `  Prompt: ${excerpt(session.prompt)}`,
    `  Open: ${appLinks.session(session.id)} · Replay: ${appLinks.replay(session.id)}`,
  ];
}

/** "No council "x". Councils: a (A), b (B)." — so the brain or the user can pick a real one. */
async function unknownCouncil(
  tool: AssistantTool,
  ctx: ToolContext,
  id: string,
  path = 'councilId',
): Promise<ToolFailure> {
  const councils = await ctx.data.listCouncils();
  const known = listForHumans(councils.map((c) => `${c.name} (${c.id})`));
  return toolFailure(tool, `There is no council "${id}". Councils: ${known}.`, [
    { path, message: `Unknown council "${id}"` },
  ]);
}

function readOnlyFailure(tool: AssistantTool, record: CouncilRecord, action: string): ToolFailure {
  return toolFailure(
    tool,
    `"${record.name}" is a built-in council and is read-only, so I can't ${action} it. I can propose a copy instead (propose_council with basedOn "${record.id}") and change the copy.`,
    [{ path: 'councilId', message: 'Built-in councils are read-only (PRESET_READ_ONLY)' }],
  );
}

async function propose(
  tool: AssistantTool,
  ctx: ToolContext,
  draft: ProposalDraft,
): Promise<ToolSuccess> {
  const proposal = await ctx.proposals.create(draft);
  const notes = draft.notes.length > 0 ? `\nNotes: ${draft.notes.join('; ')}` : '';
  return {
    ok: true,
    tool,
    summary: `Proposed: ${draft.summary}`,
    observation: `Proposal ${proposal.id} is ready for the user to review: ${draft.summary}.${notes}\nNothing has changed yet; the user must press Confirm on the proposal card.`,
    proposal,
  };
}

/* ------------------------------------------------------- propose_council */

/**
 * `propose_council` arguments as the server accepts them. Identical to the shared schema,
 * except that `council.members` may hold fewer than two members when `basedOn` is set
 * (they are appended to the copied council's members).
 */
export const ProposeCouncilArgsSchema = z.strictObject({
  council: NewCouncilInputSchema.extend({
    members: z
      .array(NewMemberInputSchema)
      .max(MAX_AGENTS, `A council can have at most ${MAX_AGENTS} members`),
  }),
  basedOn: AssistantToolArgsSchemas.propose_council.shape.basedOn,
});
type ProposeCouncilArgs = z.infer<typeof ProposeCouncilArgsSchema>;

/** Maps edit paths of the copy (rename, description, add_member…) back onto the input. */
function copyIssues(issues: readonly ConfigIssue[], memberOffset: number): ConfigIssue[] {
  return issues.map((issue) => {
    const match = /^edits\.(\d+)(?:\.(.*))?$/.exec(issue.path);
    if (!match) return issue; // config paths of the final council
    const index = Number(match[1]);
    const rest = match[2] ?? '';
    if (index < memberOffset) {
      return { path: index === 0 ? 'council.name' : 'council.description', message: issue.message };
    }
    const member = rest.replace(/^member\.?/, '');
    return {
      path: `council.members.${index - memberOffset}${member ? `.${member}` : ''}`,
      message: issue.message,
    };
  });
}

async function proposeCouncil(args: ProposeCouncilArgs, ctx: ToolContext): Promise<ToolOutcome> {
  const tool = 'propose_council';
  const { council: input, basedOn } = args;
  const existing = await ctx.data.listCouncils();
  const taken = new Set(existing.map((c) => c.id));
  if (input.id !== undefined && taken.has(input.id)) {
    return toolFailure(tool, `A council with id "${input.id}" already exists.`, [
      { path: 'council.id', message: 'Choose another id, or leave id out to generate one' },
    ]);
  }
  const id = input.id ?? slugId(input.name, taken, 'council');

  let council: CouncilConfig;
  const notes: string[] = [];
  let summary = `Create council “${input.name.trim()}” with ${plural(input.members.length, 'member')}`;

  if (basedOn !== undefined) {
    const base = existing.find((c) => c.id === basedOn);
    if (!base) return unknownCouncil(tool, ctx, basedOn, 'basedOn');
    const edits: CouncilEdit[] = [
      { op: 'rename_council', name: input.name },
      ...(input.description !== undefined
        ? [{ op: 'set_description' as const, description: input.description }]
        : []),
      ...input.members.map((member) => ({ op: 'add_member' as const, member })),
    ];
    const memberOffset = edits.length - input.members.length;
    const result = applyCouncilEdits({ ...base.config, id }, edits);
    if (!result.ok) {
      return toolFailure(
        tool,
        'The new council would be invalid. Fix these and call propose_council again.',
        copyIssues(result.issues, memberOffset),
        'Could not propose the council copy',
      );
    }
    council = result.council;
    notes.push(...result.notes);
    notes.push(
      `Copied from “${base.name}” (${plural(base.config.agents.length, 'member')})${input.members.length > 0 ? `, plus ${plural(input.members.length, 'new member')}` : ''}`,
    );
    summary = `Create council “${council.name}” as a copy of “${base.name}” with ${plural(council.agents.length, 'member')}`;
  } else {
    if (input.members.length < MIN_AGENTS) {
      return toolFailure(tool, `A council needs at least ${MIN_AGENTS} members.`, [
        {
          path: 'council.members',
          message: `List at least ${MIN_AGENTS} members, or set basedOn to copy an existing council`,
        },
      ]);
    }
    const result = buildCouncil({ ...input, id });
    if (!result.ok) {
      return toolFailure(
        tool,
        'The new council would be invalid. Fix these and call propose_council again.',
        prefixed(result.issues, 'council'),
        'Could not propose the new council',
      );
    }
    council = result.council;
  }

  return propose(tool, ctx, {
    kind: 'create_council',
    summary,
    councilId: null,
    before: null,
    after: council,
    baseUpdatedAt: null,
    diff: diffCouncils(null, council),
    notes,
    session: null,
  });
}

/* --------------------------------------------------------------- handlers */

type Handler<T extends AssistantTool> = (
  args: T extends 'propose_council' ? ProposeCouncilArgs : AssistantToolArgs<T>,
  ctx: ToolContext,
) => Promise<ToolOutcome>;

const handlers: { [T in AssistantTool]: Handler<T> } = {
  async list_councils(_args, ctx) {
    const councils = await ctx.data.listCouncils();
    if (councils.length === 0) return read('list_councils', 'Listed 0 councils', 'No councils.');
    return read(
      'list_councils',
      `Listed ${plural(councils.length, 'council')}`,
      [`${plural(councils.length, 'council')}:`, ...councils.map(councilLine)].join('\n'),
    );
  },

  async get_council(args, ctx) {
    const record = await ctx.data.getCouncil(args.councilId);
    if (!record) return unknownCouncil('get_council', ctx, args.councilId);
    return read(
      'get_council',
      `Read ${record.name} (${plural(record.config.agents.length, 'member')})`,
      describeCouncil(record),
    );
  },

  async list_sessions(args, ctx) {
    const sessions = await ctx.data.listSessions(args.limit ?? DEFAULT_SESSION_LIMIT);
    if (sessions.length === 0) {
      return read('list_sessions', 'Listed 0 sessions', 'No sessions yet.');
    }
    return read(
      'list_sessions',
      `Listed ${plural(sessions.length, 'recent session')}`,
      [
        `${plural(sessions.length, 'session')}, newest first:`,
        ...sessions.flatMap(sessionLines),
      ].join('\n'),
    );
  },

  async get_session(args, ctx) {
    const session = await ctx.data.getSession(args.sessionId);
    if (!session) {
      return toolFailure('get_session', `There is no session "${args.sessionId}".`, [
        { path: 'sessionId', message: 'Unknown session; list_sessions shows recent ones' },
      ]);
    }
    const exports = (['json', 'md', 'html'] as const)
      .map((format) => `${format}: ${appLinks.exportFile(session.id, format)}`)
      .join(' · ');
    return read(
      'get_session',
      `Read session with ${session.councilName} (${MODE_LABELS[session.mode]})`,
      [
        ...sessionLines(session).map((line) => line.replace(/^- /, '')),
        `  Full prompt: ${excerpt(session.prompt, 1000)}`,
        `  Downloads: ${exports}`,
      ].join('\n'),
    );
  },

  async list_models(args, ctx) {
    let models: ModelInfo[];
    try {
      models = await ctx.data.listModels();
    } catch {
      return toolFailure(
        'list_models',
        'The model list cannot be loaded right now (OpenRouter is unreachable). A full model id such as "anthropic/claude-haiku-5.5" can still be used.',
      );
    }
    const words = (args.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const matches = models.filter((m) => {
      const text = `${m.id} ${m.name}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const query = args.query ? ` matching "${args.query}"` : '';
    if (matches.length === 0)
      return read('list_models', `Listed 0 models${query}`, `No model${query}.`);
    const more =
      matches.length > MAX_LISTED_MODELS
        ? [`…and ${matches.length - MAX_LISTED_MODELS} more; narrow the query.`]
        : [];
    return read(
      'list_models',
      `Listed ${plural(matches.length, 'model')}${query}`,
      [
        `${plural(matches.length, 'model')}${query} (US dollars per million tokens, in / out):`,
        ...matches.slice(0, MAX_LISTED_MODELS).map(modelLine),
        ...more,
      ].join('\n'),
    );
  },

  explain(args) {
    const { sections } = explain(args.topic);
    const outcome =
      sections.length === 0
        ? read(
            'explain',
            `Looked up “${excerpt(args.topic, 60)}”: no match`,
            `No section matches "${args.topic}". Topics I can explain: ${KNOWLEDGE_TOPICS.join('; ')}.`,
          )
        : read(
            'explain',
            `Looked up: ${sections.map((s) => s.title).join('; ')}`,
            sections.map((s) => `## ${s.title}\n${s.text}`).join('\n\n'),
          );
    return Promise.resolve(outcome);
  },

  propose_council: proposeCouncil,

  async propose_council_edit(args, ctx) {
    const tool = 'propose_council_edit';
    const record = await ctx.data.getCouncil(args.councilId);
    if (!record) return unknownCouncil(tool, ctx, args.councilId);
    if (record.isPreset) return readOnlyFailure(tool, record, 'edit');
    const result = applyCouncilEdits(record.config, args.edits);
    if (!result.ok) {
      return toolFailure(
        tool,
        `These edits can't be applied to “${record.name}”. Fix these and call propose_council_edit again.`,
        result.issues,
        `Could not propose the edit to ${record.name}`,
      );
    }
    const diff = diffCouncils(record.config, result.council);
    if (isEmptyDiff(diff)) {
      return toolFailure(tool, `These edits would not change “${record.name}”.`, [
        { path: 'edits', message: 'The council would stay exactly the same' },
      ]);
    }
    return propose(tool, ctx, {
      kind: 'edit_council',
      summary: args.summary.trim(),
      councilId: record.id,
      before: record.config,
      after: result.council,
      baseUpdatedAt: record.updatedAt,
      diff,
      notes: result.notes,
      session: null,
    });
  },

  async propose_council_delete(args, ctx) {
    const tool = 'propose_council_delete';
    const record = await ctx.data.getCouncil(args.councilId);
    if (!record) return unknownCouncil(tool, ctx, args.councilId);
    if (record.isPreset) return readOnlyFailure(tool, record, 'delete');
    return propose(tool, ctx, {
      kind: 'delete_council',
      summary: `Delete council “${record.name}”`,
      councilId: record.id,
      before: record.config,
      after: null,
      baseUpdatedAt: record.updatedAt,
      diff: diffCouncils(record.config, null),
      notes: ['Past sessions with this council stay viewable, replayable and exportable'],
      session: null,
    });
  },

  async propose_session(args, ctx) {
    const tool = 'propose_session';
    const record = await ctx.data.getCouncil(args.councilId);
    if (!record) return unknownCouncil(tool, ctx, args.councilId);
    return propose(tool, ctx, {
      kind: 'start_session',
      summary: `Start ${MODE_LABELS[args.mode]} with “${record.name}”: ${excerpt(args.prompt, 80)}`,
      councilId: record.id,
      before: null,
      after: null,
      baseUpdatedAt: null,
      diff: null,
      notes: [],
      session: { councilId: record.id, mode: args.mode, prompt: args.prompt },
    });
  },
};

/** The schema `args` are validated with before a handler runs. */
const argSchema = (tool: AssistantTool): z.ZodType =>
  tool === 'propose_council' ? ProposeCouncilArgsSchema : AssistantToolArgsSchemas[tool];

/**
 * Validates `args` for `tool` and runs it. Never throws for bad input: invalid arguments
 * come back as a failure listing every issue. Infrastructure errors (database) propagate.
 */
export async function runAssistantTool(
  tool: AssistantTool,
  args: unknown,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const parsed = argSchema(tool).safeParse(args);
  if (!parsed.success) {
    return toolFailure(
      tool,
      `The arguments for ${tool} are invalid. Fix these and call it again.`,
      zodIssues(parsed.error),
      `Invalid arguments for ${tool}`,
    );
  }
  const handler = handlers[tool] as (args: unknown, ctx: ToolContext) => Promise<ToolOutcome>;
  return handler(parsed.data, ctx);
}

/** Tools bound to one conversation's context; what brains call. */
export interface AssistantToolbox {
  run(tool: AssistantTool, args: unknown): Promise<ToolOutcome>;
}

export const createToolbox = (ctx: ToolContext): AssistantToolbox => ({
  run: (tool, args) => runAssistantTool(tool, args, ctx),
});
